/* Voice chat for staff: calls with voice, video and screen sharing.

   The sound and pictures go straight from browser to browser (WebRTC). The
   server only keeps the list of calls -- who is in each, who is invited,
   whose microphone, camera or screen is on, the call's settings -- and
   passes the short "how to reach me" messages between browsers so they can
   connect. Nothing said or shown in a call goes through the server or is
   recorded.

   Permissions (src/permissions.js), each on its own:
     vc.use       see public calls and the ones you are invited to, and join
     vc.start     start calls              vc.private   start private ones
     vc.speak     talk (without it you join muted and stay muted)
     vc.video     turn your camera on      vc.screen    share your screen
     vc.invite    invite people into a call you are in
     vc.moderate  in any call: mute people, turn off their camera or screen,
                  remove them, make hosts, change the call's settings, end it
     vc.join_any  see and join every call, private ones too
   The owner has all of them. Whoever starts a call is its host: they can do
   in that call what vc.moderate allows. Joining is the same for everybody:
   the people in a call can always see who is in it.

   A call's settings (host or moderator): name, public or private, whether
   video and screen sharing are allowed, who may invite (everybody in it, or
   hosts only), mute people when they join, locked (nobody new can join),
   and how many people it holds.

   Calls live in memory: a call ends when the last person leaves (or a host
   ends it), and a server restart ends all of them. Somebody whose page stops
   checking in for 20 seconds is taken out of the call. Sound and video go
   browser to browser, so muting by a host is carried out by the person's own
   page; removing somebody is enforced here: they are cut off and cannot send
   anything into the call again. */
const express = require('express');
const crypto = require('crypto');
const { db, log, getSetting, setSetting, DATA_DIR } = require('../db');
const fs = require('fs');
const path = require('path');
const A = require('../auth');
const { can } = require('../permissions');

const router = express.Router();
const bad = (res, error) => res.status(400).json({ error });
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const GONE_MS = 20e3, BG_GONE_MS = 120e3, MAX_PEOPLE = 16;

const calls = new Map();

/* Calls outlive a restart. They live in memory, so every two seconds (while
   there are any) they are written to a small file; when the server starts --
   after an update is installed, say -- calls from a file under three minutes
   old are picked up again, with everybody still in them. The sound and
   pictures go from browser to browser and never stopped; each page finds the
   call still there when the server answers again. Ringing is not kept. */
const KEEP_FILE = path.join(DATA_DIR, 'vc-calls.json');
let keptSome = false;
function keepCalls() {
  try {
    const list = Array.from(calls.values()).filter((c) => !c.test && c.members.size);
    if (!list.length) { if (keptSome) { keptSome = false; fs.rmSync(KEEP_FILE, { force: true }); } return; }
    const out = list.map((c) => ({ ...c, signals: [], hosts: [...c.hosts], cohosts: [...c.cohosts], declined: [...(c.declined || [])], removed: [...c.removed], admitted: [...c.admitted],
      members: [...c.members], invited: [], waiting: [], logIds: [...(c.logIds || [])], answered: [...(c.answered || [])] }));
    fs.writeFileSync(`${KEEP_FILE}.tmp`, JSON.stringify({ at: Date.now(), calls: out })); fs.renameSync(`${KEEP_FILE}.tmp`, KEEP_FILE);
    keptSome = true;
  } catch { /* the next write will do */ }
}
function pickUpCalls() {
  try {
    const kept = JSON.parse(fs.readFileSync(KEEP_FILE, 'utf8'));
    fs.rmSync(KEEP_FILE, { force: true });
    if (!kept || Date.now() - kept.at > 3 * 60e3) return;
    for (const c of kept.calls || []) {
      calls.set(c.id, { ...c, hosts: new Set(c.hosts), cohosts: new Set(c.cohosts), declined: new Set(c.declined), removed: new Set(c.removed), admitted: new Set(c.admitted),
        /* Everybody gets a minute to find the server again before they count as gone. */
        members: new Map(c.members.map(([who, m]) => [who, { ...m, seen: Date.now() + 40e3, recording: false }])),
        invited: new Map(), waiting: new Map(), signals: [], seq: (c.seq || 0) + 1000,
        logIds: new Map(c.logIds || []), answered: new Map(c.answered || []) });
    }
  } catch { /* no calls were going */ }
}
pickUpCalls();
setInterval(keepCalls, 2000).unref();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, keepCalls);
const use = (req, res, next) => (req.user && req.user.staff_id && can(req.user, 'vc.use') ? next() : res.status(403).json({ error: 'Your role cannot use voice chat.' }));

/* A meeting's own settings, for that session (hosts change them in it):
     video / screen   people may use their camera / share their screen
     invite           who may call people in: everyone | hosts
     muteOnJoin       people join muted          unmute   people may unmute themselves
     locked           nobody new can join        waiting  new people wait until a host lets them in
     chat             who may write in the meeting chat: everyone | hosts | off
     hands            people may raise their hand
     record           who may record: hosts | everyone | off
     roomsChoose      with breakout rooms open, people may pick their own room
     max              how many people it holds */
const DEFAULTS = { video: true, screen: true, invite: 'everyone', muteOnJoin: false, unmute: true, locked: false, waiting: false, chat: 'everyone', hands: true, record: 'hosts', roomsChoose: false, max: 12 };
/* Host: started it, was made one, or may moderate any call. Co-host: a
   host's helper -- may mute, turn cameras off, lower hands, let people in,
   clear chat messages and remove people, but not change the settings, end
   the meeting, or make hosts. */
const isCo = (user, c) => isHost(user, c) || c.cohosts.has(user.who);
const full = (user) => user.is_owner || can(user, 'vc.moderate');
const isHost = (user, c) => user.is_owner || c.hosts.has(user.who) || can(user, 'vc.moderate');
const mayIn = (user, c, perm) => {
  if (!can(user, perm)) return false;
  if (perm !== 'vc.speak') return true;
  const m = c.members.get(user.who) || {};
  return !m.forcedMute && (c.settings.unmute || m.allowTalk || isCo(user, c));
};

function personOf(who) {
  if (who === 'test') return { who: 'test', name: 'Test Call', color: '', avatar: null };
  const m = /^staff:(\d+)$/.exec(who || '');
  const s = m ? A.findStaff(Number(m[1])) : null;
  if (!s) return { who, name: 'Someone', color: '', avatar: null };
  const v = A.staffViewer(s);
  return { who, id: s.id, name: s.name, color: v.color || '', avatar: A.avatarUrl(s) };
}
const canSee = (user, c) => c.privacy === 'public' || user.is_owner || can(user, 'vc.join_any') || c.startedBy === user.who || c.members.has(user.who) || c.invited.has(user.who);

function sweep() {
  const t = Date.now();
  for (const c of calls.values()) {
    let dropped = false;
    /* Somebody whose phone has the call in the background (another app in front, screen off) checks in less often: they get two minutes, not twenty seconds. */
    for (const [who, m] of c.members) if (t - m.seen > (m.bg ? BG_GONE_MS : GONE_MS)) { c.members.delete(who); dropped = true; }
    /* A call is over once nobody is left to talk to (a closed page, a lost connection). */
    if (dropped && c.oneToOne && callOver(c)) { logLength(c); calls.delete(c.id); continue; }
    ensureHost(c);
    c.signals = c.signals.filter((s) => t - s.at < 60e3);
    for (const [who, at] of c.waiting) if (t - at > 15e3) c.waiting.delete(who);   // stopped waiting
    if (!c.members.size && t - c.startedAt > (c.test ? 10 * 60e3 : 30e3)) calls.delete(c.id);
  }
}
setInterval(sweep, 5e3).unref();

function shape(c, user) {
  const host = isHost(user, c), co = isCo(user, c);
  const mine = c.members.get(user.who) || {};
  return {
    id: c.id, name: c.name, mode: c.mode || 'voice', privacy: c.privacy, test: !!c.test, oneToOne: !!c.oneToOne, declined: Array.from(c.declined || []).map((w) => personOf(w).name), startedAt: new Date(c.startedAt).toISOString(), startedBy: c.startedBy,
    settings: c.settings,
    members: Array.from(c.members.entries()).map(([who, m]) => ({ ...personOf(who), mic: m.mic, deaf: !!m.deaf, cam: m.cam, screen: m.screen, joinedAt: m.joinedAt, host: c.hosts.has(who), cohost: c.cohosts.has(who) && !c.hosts.has(who), forcedMute: !!m.forcedMute,
      hand: m.hand || 0, room: m.room || '', recording: !!m.recording })),
    rooms: c.rooms,
    /* People waiting to be let in: only the hosts and co-hosts see them. */
    waiting: co ? Array.from(c.waiting.keys()).map(personOf) : [],
    invited: Array.from(c.invited.keys()).filter((w) => !c.members.has(w)).map(personOf),
    inIt: c.members.has(user.who), invitedMe: c.invited.has(user.who) && !c.members.has(user.who),
    /* What this person may do in this call right now. */
    me: {
      host,
      speak: mayIn(user, c, 'vc.speak'),
      video: can(user, 'vc.video') && (c.settings.video || host),
      screen: can(user, 'vc.screen') && (c.settings.screen || host),
      invite: host || (can(user, 'vc.invite') && c.settings.invite === 'everyone'),
      forcedMute: !!mine.forcedMute,
      cohost: co && !host, co,
      /* Hosts may always write and raise a hand; everybody else needs the role permission and the meeting to allow it. */
      chat: c.settings.chat !== 'off' && (co || (c.settings.chat === 'everyone' && can(user, 'vc.chat'))),
      hand: co || (c.settings.hands && can(user, 'vc.hand')),
      record: c.settings.record !== 'off' && (full(user) || (can(user, 'vc.record') && (c.settings.record === 'everyone' || co))),
      rooms: host && (full(user) || can(user, 'vc.rooms')),
      promote: host && (full(user) || can(user, 'vc.cohost')),
      pickRoom: co || (c.settings.roomsChoose && c.rooms.length > 0),
      room: mine.room || '',
    },
  };
}

/* How browsers find each other.

   STUN (free, Google's) only works when two devices can reach each other
   directly. School Wi-Fi and phone networks often block that, and then a call
   hangs on "Connecting..." or one side hears nothing. A TURN server relays the
   sound and video through itself, so every call connects -- which is what
   Discord does with its own servers. Set it in Voice Chat -> Connection (owner):
     manual      TURN servers typed in: { urls, username, credential }
     cloudflare  Cloudflare Realtime TURN: a key id and API token; short-lived
                 logins are made here, so the token never reaches a browser
     metered     Metered.ca: the app's domain and API key, same idea
   Short-lived logins are kept for a few hours and fetched again before they run out. */
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
let iceCache = { at: 0, list: null, err: '' };
const turnConfig = () => { const v = getSetting('vc_turn', null); return v && typeof v === 'object' ? v : { kind: 'none' }; };
async function refreshTurn() {
  const t = turnConfig();
  try {
    if (t.kind === 'cloudflare' && t.keyId && t.token) {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(t.keyId)}/credentials/generate-ice-servers`, {
        method: 'POST', headers: { Authorization: `Bearer ${t.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ttl: 86400 }) });
      if (!r.ok) throw new Error(`Cloudflare said ${r.status}`);
      const d = await r.json();
      const list = Array.isArray(d.iceServers) ? d.iceServers : d.iceServers ? [d.iceServers] : [];
      iceCache = { at: Date.now(), list: [...STUN, ...list], err: '' };
    } else if (t.kind === 'metered' && t.domain && t.apiKey) {
      const host = String(t.domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const r = await fetch(`https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(t.apiKey)}`);
      if (!r.ok) throw new Error(`Metered said ${r.status}`);
      const list = await r.json();
      iceCache = { at: Date.now(), list: [...STUN, ...(Array.isArray(list) ? list : [])], err: '' };
    } else iceCache = { at: Date.now(), list: null, err: '' };
  } catch (err) { iceCache = { at: Date.now(), list: iceCache.list, err: String(err.message || err) }; }
}
function iceServers() {
  const t = turnConfig();
  if (t.kind === 'manual' && Array.isArray(t.servers) && t.servers.length) return [...STUN, ...t.servers];
  const legacy = getSetting('vc_ice', null);
  if (Array.isArray(legacy) && legacy.length) return legacy;
  if ((t.kind === 'cloudflare' || t.kind === 'metered') && Date.now() - iceCache.at > 6 * 36e5) refreshTurn();   // in the background
  return iceCache.list || STUN;
}
refreshTurn();
setInterval(refreshTurn, 6 * 36e5).unref();

/* Owner: see and set the TURN relay. Secrets are never sent back, only whether they are set. */
router.get('/turn', (req, res) => {
  if (!req.user || !req.user.is_owner) return res.status(403).json({ error: 'Owner only.' });
  const t = turnConfig();
  res.json({ kind: t.kind || 'none', keyId: t.keyId || '', tokenSet: !!t.token, domain: t.domain || '', apiKeySet: !!t.apiKey,
    servers: (t.servers || []).map((x) => ({ urls: x.urls, username: x.username || '', credentialSet: !!x.credential })),
    relaying: (iceServers() || []).some((x) => [].concat(x.urls || []).some((u) => /^turns?:/.test(u))), error: iceCache.err });
});
router.put('/turn', async (req, res) => {
  if (!req.user || !req.user.is_owner) return res.status(403).json({ error: 'Owner only.' });
  const b = req.body || {}, old = turnConfig();
  const kind = ['none', 'manual', 'cloudflare', 'metered'].includes(b.kind) ? b.kind : 'none';
  const t = { kind };
  if (kind === 'cloudflare') { t.keyId = clean(b.keyId, 120); t.token = clean(b.token, 400) || old.token || ''; if (!t.keyId || !t.token) return bad(res, 'Put the TURN key id and its API token.'); }
  if (kind === 'metered') { t.domain = clean(b.domain, 160); t.apiKey = clean(b.apiKey, 400) || old.apiKey || ''; if (!t.domain || !t.apiKey) return bad(res, 'Put the Metered app domain and API key.'); }
  if (kind === 'manual') {
    const oldCred = new Map((old.servers || []).map((x) => [JSON.stringify(x.urls), x.credential]));
    t.servers = (Array.isArray(b.servers) ? b.servers : []).slice(0, 6).map((x) => {
      const urls = String(x.urls || '').split(/[\s,]+/).map((u) => u.trim()).filter((u) => /^(turns?|stun):/.test(u)).slice(0, 6);
      return urls.length ? { urls, username: clean(x.username, 200), credential: clean(x.credential, 400) || oldCred.get(JSON.stringify(urls)) || '' } : null;
    }).filter(Boolean);
    if (!t.servers.length) return bad(res, 'Put at least one turn: address.');
  }
  setSetting('vc_turn', t);
  iceCache = { at: 0, list: null, err: '' };
  await refreshTurn();
  log(req.user, 'vc.turn', `call relay set to ${kind}`, req);
  if (iceCache.err) return res.status(400).json({ error: `Saved, but the relay could not be reached: ${iceCache.err}. Check the key.` });
  res.json({ ok: true, relaying: (iceServers() || []).some((x) => [].concat(x.urls || []).some((u) => /^turns?:/.test(u))) });
});

router.get('/', use, (req, res) => {
  sweep();
  const list = Array.from(calls.values()).filter((c) => canSee(req.user, c)).sort((a, b) => b.startedAt - a.startedAt);
  res.json({
    calls: list.map((c) => shape(c, req.user)),
    /* Calls ringing for this person: who is calling, voice or video, since when. */
    invites: list.filter((c) => c.invited.has(req.user.who) && !c.members.has(req.user.who)).map((c) => {
      const inv = c.invited.get(req.user.who); const from = personOf(inv.by);
      return { id: c.id, name: c.name, by: from.name, from, video: c.mode === 'video' || Array.from(c.members.values()).some((m) => m.cam), at: inv.at, test: !!c.test, silent: require('../dnd').isOn(req.user.who) };   // Do Not Disturb: shown, not rung
    }),
    ice: iceServers(),
    can: { chat: can(req.user, 'vc.chat'), hand: can(req.user, 'vc.hand'), record: can(req.user, 'vc.record'), history: can(req.user, 'vc.history'), start: can(req.user, 'vc.start'), private: can(req.user, 'vc.private'), speak: can(req.user, 'vc.speak'), video: can(req.user, 'vc.video'), screen: can(req.user, 'vc.screen') },
  });
});

const readSettings = (b, cur = DEFAULTS) => ({
  video: b.video === undefined ? cur.video : !!b.video,
  screen: b.screen === undefined ? cur.screen : !!b.screen,
  invite: b.invite === 'hosts' ? 'hosts' : b.invite === 'everyone' ? 'everyone' : cur.invite,
  muteOnJoin: b.muteOnJoin === undefined ? cur.muteOnJoin : !!b.muteOnJoin,
  locked: b.locked === undefined ? cur.locked : !!b.locked,
  unmute: b.unmute === undefined ? cur.unmute : !!b.unmute,
  waiting: b.waiting === undefined ? cur.waiting : !!b.waiting,
  chat: ['everyone', 'hosts', 'off'].includes(b.chat) ? b.chat : cur.chat,
  hands: b.hands === undefined ? cur.hands : !!b.hands,
  record: ['hosts', 'everyone', 'off'].includes(b.record) ? b.record : cur.record,
  roomsChoose: b.roomsChoose === undefined ? cur.roomsChoose : !!b.roomsChoose,
  max: b.max === undefined ? cur.max : Math.max(2, Math.min(MAX_PEOPLE, Math.round(Number(b.max) || cur.max))),
});

router.post('/', use, (req, res) => {
  if (!can(req.user, 'vc.start')) return res.status(403).json({ error: 'Your role cannot start calls.' });
  const b = req.body || {};
  /* The name is optional: left empty, the meeting is named after whoever starts it ("Michael's Meeting"), with a number when that one is already going. */
  let name = clean(b.name, 60);
  if (name.length < 2) {
    const first = String(req.user.display_name || 'Staff').trim().split(/\s+/)[0].slice(0, 30) || 'Staff';
    const base = `${first}\u2019s Meeting`, taken = new Set(Array.from(calls.values()).map((c) => c.name));
    name = base; for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`;
  }
  if (!['public', 'private'].includes(b.privacy)) return bad(res, 'Choose public or private.');
  if (b.privacy === 'private' && !can(req.user, 'vc.private')) return res.status(403).json({ error: 'Your role cannot start private calls.' });
  if (Array.from(calls.values()).filter((c) => c.startedBy === req.user.who).length >= 3) return bad(res, 'You have three calls going already.');
  const id = crypto.randomBytes(6).toString('hex');
  /* oneToOne: a Call (ringing one person or a few), not a Meeting. A call has
     no host: nobody can end it for the others or run it. It keeps going while
     two or more are in it, and ends once only one is left with nobody else
     still being rung. */
  const isCall = b.kind === 'call';
  calls.set(id, { id, name, privacy: b.privacy, mode: b.mode === 'video' ? 'video' : 'voice', oneToOne: isCall, declined: new Set(), startedBy: req.user.who, startedAt: Date.now(), settings: readSettings(isCall ? { invite: 'everyone' } : (b.settings || {})),
    logIds: new Map(), answered: new Map(),
    hosts: isCall ? new Set() : new Set([req.user.who]), members: new Map(), invited: new Map(), removed: new Set(), signals: [], seq: 0, ...EXTRAS() });
  log(req.user, 'vc.started', `${b.privacy} call “${name}”`, req);
  res.status(201).json({ call: shape(calls.get(id), req.user) });
});

/* What a meeting has beyond a call: co-hosts, its chat, breakout rooms, the waiting room. */
const EXTRAS = () => ({ cohosts: new Set(), chat: [], chatV: 0, chatId: 0, rooms: [], waiting: new Map(), admitted: new Set() });
/* One host at a time. The Host tag is one person's: giving it to somebody
   moves it (whoever had it becomes a co-host). When the host is gone and
   people are still in the meeting, it passes on by itself -- to a co-host
   first, otherwise to whoever has been in longest. Whoever started the
   meeting gets it back when they rejoin. (The owner, and roles that may
   moderate any call, can always do what a host can, with or without the tag.) */
function giveHost(c, who) {
  for (const old of c.hosts) if (old !== who && c.members.has(old)) c.cohosts.add(old);
  c.hosts = new Set([who]); c.cohosts.delete(who);
}
function ensureHost(c) {
  if (c.oneToOne || c.test || !c.members.size) return;
  if (Array.from(c.hosts).some((w) => c.members.has(w))) return;
  const here = Array.from(c.members.entries()).sort((a, b) => String(a[1].joinedAt).localeCompare(String(b[1].joinedAt))).map(([w]) => w);
  const next = here.find((w) => c.cohosts.has(w)) || here[0];
  giveHost(c, next);
  c.signals.push({ seq: ++c.seq, at: Date.now(), from: next, to: next, type: 'mod', data: { action: 'host', by: 'The meeting' } });
}
const find = (req, res) => {
  const c = calls.get(String(req.params.id));
  if (!c || !canSee(req.user, c)) { res.status(404).json({ error: 'That call has ended.' }); return null; }
  return c;
};
const announce = (c, from, type, data = null) => { c.signals.push({ seq: ++c.seq, at: Date.now(), from, to: '*', type, data }); };

/* ------------------------------ a test call ------------------------------
   Calls yourself: every device you are signed in on rings like a real call
   -- a notification on the computer, a ringing call on the phone -- and keeps
   ringing until you answer or decline, for up to two minutes. Answering opens a call with nobody else in it, which lasts
   until you hang up. */
/* Ringing somebody's devices. A web notification sounds once, so while the
   call is ringing it is sent again every 2 seconds (each one vibrates for
   about that long): one continuous ring. It stops the moment they answer or
   decline, the caller gives up, or the time is up -- and a last message then
   takes the ringing notification away, leaving "Missed call" if nobody
   answered. Sent even when they have the site open somewhere else: a call is
   meant to ring every device. */
const RING_EVERY = 2000;
/* The call log: a one-to-one call is written down when it starts ringing, and how it went when the ringing stops. */
const stamp = () => new Date().toISOString();
/* One line per person rung, so calling three people logs three calls. */
function logOutcome(c, how, who) {
  const id = c.logIds && c.logIds.get(who);
  if (!id) return;
  db.prepare("UPDATE vc_log SET outcome = ? WHERE id = ? AND outcome = 'ringing'").run(how, id);
  if (how === 'answered') { c.answeredAt = c.answeredAt || Date.now(); c.answered.set(who, Date.now()); }
}
function logLength(c) {
  if (!c.answered) return;
  for (const [who, at] of c.answered) { const id = c.logIds.get(who); if (id) db.prepare('UPDATE vc_log SET seconds = ? WHERE id = ?').run(Math.round((Date.now() - at) / 1000), id); }
}
/* Is this call finished? Nobody in it, or one person alone with nobody else still ringing. */
function callOver(c) {
  if (!c.members.size) return true;
  if (c.members.size > 1) return false;
  const stillRinging = Array.from(ringing.keys()).some((k) => k.startsWith(`${c.id}:`));
  return !stillRinging && !!c.answeredAt;
}
const ringing = new Map();   // `${call id}:${who}` -> timer
function ringLoop(c, who, ring, maxMs) {
  const key = `${c.id}:${who}`;
  clearInterval(ringing.get(key));
  const since = (c.invited.get(who) || {}).at, started = Date.now();
  const push = (msg) => { try { require('../push').toPeople([who], msg, '', true); } catch { /* the page rings too */ } };
  const stop = (how) => {
    clearInterval(ringing.get(key)); ringing.delete(key); stoppers.delete(key);
    logOutcome(c, how, who);
    push({ kind: 'callend', how, callId: c.id, tag: ring.tag, title: how === 'missed' ? `Missed call from ${ring.from}` : ring.title, body: how === 'missed' ? ring.body : '', url: '/staff#vc' });
  };
  const tick = () => {
    const live = calls.get(c.id) === c;
    if (c.declined && c.declined.has(who)) return stop('declined');                // also when declining ended the call (a test call)
    if (live && c.members.has(who)) return stop('answered');                       // picked up on one device: the others go quiet
    const inv = live && c.invited.get(who);
    if (!inv || inv.at !== since) return stop(live ? 'declined' : 'missed');        // the caller hung up, or the call is over
    if (Date.now() - started >= maxMs) return stop('missed');
    push(ring);
  };
  tick();
  const timer = setInterval(tick, RING_EVERY); timer.unref();
  ringing.set(key, timer);
  stoppers.set(key, stop);
}
/* Answered or declined: every other device stops ringing at once, not at the next 2-second beat. */
const stoppers = new Map();
function stopRing(c, who, how) { const key = `${c.id}:${who}`; const stop = stoppers.get(key); if (stop && ringing.has(key)) stop(how); stoppers.delete(key); }
function ringTest(c, who) {
  ringLoop(c, who, { kind: 'call', callId: c.id, video: c.mode === 'video', from: 'Test Call', title: 'Test Call is calling you', body: `${c.mode === 'video' ? 'Video call' : 'Voice call'} · a test`, url: `/staff?answer=${c.id}#vc`, tag: `vc-${c.id}` }, 2 * 60e3);
}
/* delay (seconds, up to 60): the call starts ringing that much later, so
   there is time to lock the phone or close the site and see it arrive. */
const pendingTests = new Map();   // who -> timer
router.post('/test', use, (req, res) => {
  const who = req.user.who;
  for (const c of calls.values()) if (c.test && c.startedBy === who) calls.delete(c.id);   // one test call at a time
  clearTimeout(pendingTests.get(who)); pendingTests.delete(who);
  const mode = (req.body || {}).mode === 'video' ? 'video' : 'voice';
  const delay = Math.max(0, Math.min(60, Number((req.body || {}).delay) || 0));
  const start = () => {
    pendingTests.delete(who);
    const id = crypto.randomBytes(6).toString('hex');
    const c = { id, name: 'Test call', privacy: 'private', mode, test: true, startedBy: who, startedAt: Date.now(), settings: readSettings({}), declined: new Set(),
      hosts: new Set([who]), members: new Map(), invited: new Map([[who, { by: 'test', at: Date.now() }]]), removed: new Set(), signals: [], seq: 0, ...EXTRAS() };
    calls.set(id, c);
    ringTest(c, who);
    return id;
  };
  if (delay) { pendingTests.set(who, setTimeout(start, delay * 1000)); return res.status(202).json({ mode, delay }); }
  res.status(201).json({ id: start(), mode });
});

router.post('/:id/join', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  const host = isHost(req.user, c);
  if (c.removed.has(req.user.who) && !c.invited.has(req.user.who) && !host) return res.status(403).json({ error: 'You were removed from this call.' });
  if (c.settings.locked && !host && !c.members.has(req.user.who)) return res.status(403).json({ error: 'This call is locked. Nobody new can join.' });
  if (!c.members.has(req.user.who) && c.members.size >= c.settings.max) return bad(res, `This call is full (${c.settings.max} people).`);
  /* The waiting room: somebody new waits until a host or co-host lets them in. People who were invited walk in. */
  if (c.settings.waiting && !isCo(req.user, c) && !c.members.has(req.user.who) && !c.invited.has(req.user.who) && !c.admitted.has(req.user.who)) {
    c.waiting.set(req.user.who, Date.now());
    return res.status(202).json({ waiting: true, name: c.name });
  }
  c.waiting.delete(req.user.who);
  const b = req.body || {};
  const others = Array.from(c.members.keys()).filter((w) => w !== req.user.who);
  const forcedMute = !host && c.settings.muteOnJoin;
  const speak = can(req.user, 'vc.speak') && !forcedMute;
  /* Coming back (the page was refreshed, or the site was updated): they are still in it, as they were -- their room, their hand, muted by a host or not. */
  const was = c.members.get(req.user.who);
  if (was) Object.assign(was, { seen: Date.now(), mic: mayIn(req.user, c, 'vc.speak') && b.mic !== false, cam: !!b.cam && can(req.user, 'vc.video') && (c.settings.video || host), screen: false, recording: false });
  else c.members.set(req.user.who, { seen: Date.now(), joinedAt: new Date().toISOString(), mic: speak && b.mic !== false, cam: !!b.cam && can(req.user, 'vc.video') && (c.settings.video || host), screen: false, forcedMute, hand: 0, room: '', recording: false, allowTalk: false });
  c.invited.delete(req.user.who); c.removed.delete(req.user.who);
  /* Whoever started the meeting is its host again when they come back. */
  if (req.user.who === c.startedBy && !c.oneToOne && !c.test && !c.hosts.has(req.user.who)) giveHost(c, req.user.who);
  ensureHost(c);
  stopRing(c, req.user.who, 'answered');   // their other devices stop ringing now
  res.json({ call: shape(c, req.user), others, seq: c.seq });
});

/* The page is going away -- maybe a refresh, maybe for good. They stay in the
   call for 15 more seconds: a refreshed page is back well within that and
   carries on; a closed one is then taken out as usual. */
router.post('/:id/away', use, (req, res) => {
  const c = calls.get(String(req.params.id));
  const m = c && c.members.get(req.user.who);
  if (m) m.seen = Math.min(m.seen, Date.now() - GONE_MS + 15e3);
  res.json({ ok: true });
});

router.post('/:id/leave', use, (req, res) => {
  const c = calls.get(String(req.params.id));
  const had = c ? c.members.size : 0;
  if (c && c.members.delete(req.user.who)) { announce(c, req.user.who, 'bye'); ensureHost(c); }
  if (c && c.test && !c.members.size) calls.delete(c.id);   // a test call is over when you hang up
  /* A call goes on while two or more are in it. It is over once one person is
     left alone -- or the caller hangs up before anybody answered, which stops
     the ringing everywhere. */
  if (c && c.oneToOne && had >= 1 && (callOver(c) || (!c.answeredAt && req.user.who === c.startedBy))) {
    logLength(c);
    if (!c.answeredAt) for (const who of Array.from(c.invited.keys())) logOutcome(c, 'missed', who);
    calls.delete(c.id);
  }
  res.json({ ok: true });
});

/* Microphone, camera and screen: what the others see on the tiles. Only
   what this person is allowed is accepted. */
router.put('/:id/me', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  const m = c.members.get(req.user.who);
  if (!m) return res.status(409).json({ error: 'You are not in this call.' });
  const b = req.body || {}, me = shape(c, req.user).me;
  if ('mic' in b) m.mic = !!b.mic && me.speak;
  if ('cam' in b) m.cam = !!b.cam && me.video;
  if ('screen' in b) m.screen = !!b.screen && me.screen;
  if ('hand' in b) m.hand = b.hand && me.hand ? (m.hand || Date.now()) : 0;
  if ('bg' in b) m.bg = !!b.bg;
  if ('deaf' in b) m.deaf = !!b.deaf;   // deafened: hears nobody (and is muted)   // the call is in the background on their device
  /* Recording is never quiet: everybody in the meeting is told, and sees who is recording. */
  if ('recording' in b) {
    const on = !!b.recording && me.record;
    if (on !== !!m.recording) {
      m.recording = on;
      /* The REC badge always shows (m.recording above); the owner's start/stop
         does not pop an alert on the others' screens, but is still seen. */
      if (!req.user.is_owner) announce(c, req.user.who, 'rec', { on, by: req.user.display_name });
      log(req.user, on ? 'vc.record_start' : 'vc.record_stop', `the meeting “${c.name}”`, req);
    }
  }
  m.seen = Date.now();
  res.json({ me: shape(c, req.user).me });
});

router.post('/:id/signal', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  if (!c.members.has(req.user.who)) return res.status(409).json({ error: 'You are not in this call.' });
  const b = req.body || {};
  const to = String(b.to || '');
  if (!c.members.has(to)) return res.json({ ok: false });
  const type = ['offer', 'answer', 'ice'].includes(b.type) ? b.type : null;
  if (!type) return bad(res, 'Unknown message.');
  const data = JSON.stringify(b.data || null);
  if (data.length > 64e3) return bad(res, 'Too big.');
  c.signals.push({ seq: ++c.seq, at: Date.now(), from: req.user.who, to, type, data: JSON.parse(data) });
  if (c.signals.length > 2000) c.signals.splice(0, c.signals.length - 2000);
  res.json({ ok: true });
});

/* With ?wait=1 the answer is held for up to a second, and sent the moment
   something new arrives for this person (a connection message, somebody
   joining or leaving, a chat line). Connection set-up and changes then go
   through at once instead of on the next once-a-second check. */
const HOLD_MS = 1000;
router.get('/:id/poll', use, async (req, res) => {
  const id = String(req.params.id), who = req.user.who;
  const after = Number(req.query.after) || 0;
  if (String(req.query.wait) === '1') {
    const c0 = calls.get(id);
    if (c0 && c0.members.has(who)) {
      const mine = (c) => c.signals.some((x) => x.seq > after && (x.to === who || (x.to === '*' && x.from !== who)));
      const mark = (c) => `${c.members.size}:${c.chatV}:${c.ended ? 1 : 0}`;
      const start = mark(c0);
      const until = Date.now() + HOLD_MS;
      let closed = false; req.on('close', () => { closed = true; });
      while (Date.now() < until && !closed) {
        const c = calls.get(id);
        if (!c || !c.members.has(who) || mine(c) || mark(c) !== start) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      if (closed) return;
    }
  }
  const c = calls.get(id);
  if (!c) return res.json({ ended: true, gone: true });
  if (!c.members.has(who)) return res.json({ gone: true, removed: c.removed.has(who) });
  c.members.get(who).seen = Date.now();
  res.json({
    call: shape(c, req.user),
    signals: c.signals.filter((s) => s.seq > after && (s.to === req.user.who || (s.to === '*' && s.from !== req.user.who))),
    seq: c.seq,
    /* The meeting chat, sent again whenever it changed: what was written in this person's room, and to everybody. */
    chatV: c.chatV,
    chat: String(req.query.cs) === `${c.chatV}:${c.members.get(req.user.who).room || ''}` ? undefined
      : c.chat.filter((x) => x.room === '*' || x.room === (c.members.get(req.user.who).room || '')).slice(-150),
  });
});

/* ------------------------------ meeting chat ------------------------------
   Kept with the meeting, in memory: it is gone when the meeting ends. */
router.post('/:id/chat', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  const m = c.members.get(req.user.who);
  if (!m) return res.status(409).json({ error: 'You are not in this call.' });
  const me = shape(c, req.user).me;
  if (!me.chat) return res.status(403).json({ error: c.settings.chat === 'off' ? 'Chat is turned off in this meeting.' : c.settings.chat === 'hosts' ? 'Only the hosts can write in this meeting.' : 'Your role cannot write in meeting chat.' });
  const text = String((req.body || {}).text == null ? '' : req.body.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 1000);
  if (!text) return bad(res, 'Write something first.');
  if (!A.allowWithin(`vcchat:${req.user.who}`, 20, 0.5)) return res.status(429).json({ error: 'Slow down a little.' });
  const p = personOf(req.user.who);
  /* A host can write to every breakout room at once. */
  c.chat.push({ id: ++c.chatId, at: Date.now(), who: req.user.who, name: p.name, color: p.color, text, room: (req.body || {}).all && me.co ? '*' : (m.room || '') });
  if (c.chat.length > 400) c.chat.splice(0, c.chat.length - 400);
  c.chatV += 1;
  res.status(201).json({ ok: true });
});
router.delete('/:id/chat/:mid', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  const i = c.chat.findIndex((x) => x.id === Number(req.params.mid));
  if (i < 0) return res.json({ ok: true });
  if (!isCo(req.user, c) && c.chat[i].who !== req.user.who) return res.status(403).json({ error: 'Only hosts can remove other people’s messages.' });
  c.chat.splice(i, 1); c.chatV += 1;
  res.json({ ok: true });
});

/* ------------------------------ waiting room ------------------------------ */
router.get('/:id/waiting', use, (req, res) => {
  const c = calls.get(String(req.params.id));
  if (!c) return res.json({ ended: true });
  if (c.removed.has(req.user.who)) return res.json({ denied: true });
  if (c.admitted.has(req.user.who) || !c.settings.waiting) return res.json({ admitted: true });
  c.waiting.set(req.user.who, Date.now());
  res.json({ waiting: true });
});
router.post('/:id/admit', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  if (!isCo(req.user, c)) return res.status(403).json({ error: 'Only hosts and co-hosts can let people in.' });
  const b = req.body || {};
  const list = b.all ? Array.from(c.waiting.keys()) : [String(b.who || '')].filter((w) => c.waiting.has(w));
  for (const who of list) { c.waiting.delete(who); if (b.ok === false) c.removed.add(who); else { c.admitted.add(who); c.removed.delete(who); } }
  res.json({ call: shape(c, req.user) });
});

/* ------------------------------ breakout rooms ------------------------------
   The meeting split into smaller rooms. People in a room hear, see and chat
   with that room only (each person's page stops sending its sound and
   picture to the other rooms). Hosts and co-hosts can walk between rooms. */
router.post('/:id/rooms', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  const me = shape(c, req.user).me, b = req.body || {}, mine = c.members.get(req.user.who);
  if (!mine) return res.status(409).json({ error: 'You are not in this call.' });
  const told = (who, room) => c.signals.push({ seq: ++c.seq, at: Date.now(), from: req.user.who, to: who, type: 'mod', data: { action: 'room', by: req.user.display_name, room: room ? (c.rooms.find((r) => r.id === room) || {}).name : '' } });
  const exists = (id) => id === '' || c.rooms.some((r) => r.id === id);
  switch (String(b.action || '')) {
    case 'open': {
      if (!me.rooms) return res.status(403).json({ error: 'Only a host whose role can make breakout rooms can do that.' });
      const names = (Array.isArray(b.names) ? b.names : []).map((n) => clean(n, 30)).filter(Boolean).slice(0, 8);
      const n = names.length || Math.max(1, Math.min(8, Math.round(Number(b.count) || 2)));
      c.rooms = Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, name: names[i] || `Room ${i + 1}` }));
      for (const m of c.members.values()) m.room = '';
      if (b.assign === 'auto') {
        /* Everybody but the hosts, spread evenly. */
        const people = Array.from(c.members.keys()).filter((w) => !c.hosts.has(w) && !c.cohosts.has(w));
        people.forEach((w, i) => { c.members.get(w).room = c.rooms[i % n].id; told(w, c.rooms[i % n].id); });
      }
      log(req.user, 'vc.rooms', `${n} breakout room${n === 1 ? '' : 's'} in “${c.name}”`, req);
      break;
    }
    case 'close':
      if (!me.rooms) return res.status(403).json({ error: 'Only a host whose role can make breakout rooms can do that.' });
      for (const [w, m] of c.members) { if (m.room) told(w, ''); m.room = ''; }
      c.rooms = [];
      break;
    case 'move': {
      if (!me.rooms && !me.co) return res.status(403).json({ error: 'Only hosts can move people.' });
      const m = c.members.get(String(b.who || '')), room = String(b.room || '');
      if (!m || !exists(room)) return bad(res, 'That person or room is not there.');
      m.room = room; told(String(b.who), room);
      break;
    }
    case 'go': {
      const room = String(b.room || '');
      if (!exists(room)) return bad(res, 'That room is not there.');
      if (!me.pickRoom) return res.status(403).json({ error: 'The host puts people in rooms in this meeting.' });
      mine.room = room;
      break;
    }
    default: return bad(res, 'Unknown action.');
  }
  announce(c, req.user.who, 'rooms');
  res.json({ call: shape(c, req.user) });
});

/* Everybody at once (hosts and co-hosts): mute all, lower every hand, turn the cameras off, let everybody talk. */
router.post('/:id/all', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  if (!isCo(req.user, c)) return res.status(403).json({ error: 'Only hosts and co-hosts can do that.' });
  const action = String((req.body || {}).action || '');
  if (!['mute', 'unmute', 'lowerhands', 'camsoff'].includes(action)) return bad(res, 'Unknown action.');
  for (const [who, m] of c.members) {
    if (who === req.user.who || c.hosts.has(who)) { if (action === 'lowerhands') m.hand = 0; continue; }
    if (action === 'mute') { m.forcedMute = true; m.allowTalk = false; m.mic = false; }
    if (action === 'unmute') { m.forcedMute = false; m.allowTalk = true; }
    if (action === 'lowerhands') m.hand = 0;
    if (action === 'camsoff') m.cam = false;
    if (action !== 'lowerhands') c.signals.push({ seq: ++c.seq, at: Date.now(), from: req.user.who, to: who, type: 'mod', data: { action: action === 'camsoff' ? 'camoff' : action, by: req.user.display_name } });
  }
  res.json({ call: shape(c, req.user) });
});

router.post('/:id/invite', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  if (!c.members.has(req.user.who)) return res.status(403).json({ error: 'Join the call first.' });
  if (!shape(c, req.user).me.invite) return res.status(403).json({ error: c.settings.invite === 'hosts' ? 'Only the hosts can invite people to this call.' : 'Your role cannot invite people.' });
  const ids = (Array.isArray((req.body || {}).staff) ? req.body.staff : []).map(Number).filter((n) => Number.isInteger(n)).slice(0, 20);
  const named = [];
  for (const id of ids) {
    const s = A.findStaff(id);
    if (!s || s.disabled) continue;
    const v = A.staffViewer(s);
    if (!can(v, 'vc.use') || c.members.has(v.who)) continue;
    c.invited.set(v.who, { by: req.user.who, at: Date.now() }); named.push(s.name);
    /* Their devices are called: on a phone the notification vibrates or
       sounds the way the phone is set (sound, vibrate or silent), with Answer
       and Decline; on a computer it arrives without a sound (sw.js). */
    const video = c.mode === 'video' || Array.from(c.members.values()).some((m) => m.cam);
    if (c.oneToOne && !c.test && c.logIds && !c.logIds.has(v.who)) c.logIds.set(v.who, db.prepare('INSERT INTO vc_log (caller, callee, video, at) VALUES (?,?,?,?)').run(req.user.who, v.who, video ? 1 : 0, stamp()).lastInsertRowid);
    ringLoop(c, v.who, { kind: 'call', callId: c.id, video, from: req.user.display_name, title: `${req.user.display_name} is calling you`, body: `${video ? 'Video call' : 'Voice call'} · ${c.name}`, url: `/staff?answer=${c.id}#vc`, tag: `vc-${c.id}` }, 45e3);
  }
  res.json({ invited: named, call: shape(c, req.user) });
});
router.post('/:id/decline', use, (req, res) => {
  const c = calls.get(String(req.params.id));
  if (c && c.invited.delete(req.user.who) && c.declined) c.declined.add(req.user.who);   // the caller is told
  if (c) stopRing(c, req.user.who, 'declined');
  if (c && c.test && !c.members.size) calls.delete(c.id);
  res.json({ ok: true });
});

/* ------------------------------ hosting ------------------------------ */
const hostOnly = (req, res, c) => { if (!isHost(req.user, c)) { res.status(403).json({ error: 'Only the call’s hosts (and people who may moderate calls) can do that.' }); return false; } return true; };

router.put('/:id/settings', use, (req, res) => {
  const c = find(req, res); if (!c || !hostOnly(req, res, c)) return;
  const b = req.body || {};
  if (b.name !== undefined) { const n = clean(b.name, 60); if (n.length < 2) return bad(res, 'Give the call a name.'); c.name = n; }
  if (b.privacy !== undefined) {
    if (!['public', 'private'].includes(b.privacy)) return bad(res, 'Choose public or private.');
    if (b.privacy === 'private' && c.privacy !== 'private' && !can(req.user, 'vc.private') && !req.user.is_owner) return res.status(403).json({ error: 'Your role cannot make calls private.' });
    c.privacy = b.privacy;
  }
  c.settings = readSettings(b.settings || {}, c.settings);
  announce(c, req.user.who, 'settings');
  res.json({ call: shape(c, req.user) });
});

router.post('/:id/moderate', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  if (!isCo(req.user, c)) return res.status(403).json({ error: 'Only the call’s hosts and co-hosts can do that.' });
  const b = req.body || {};
  const who = String(b.who || ''), action = String(b.action || '');
  const host = isHost(req.user, c), me = shape(c, req.user).me;
  /* A co-host cannot act on a host, or hand out host and co-host. */
  if (!host && c.hosts.has(who)) return res.status(403).json({ error: 'A co-host cannot do that to a host.' });
  /* Handing the Host tag on is always the tagged host's to do (leaving, say); setting co-hosts needs the role permission. */
  if (['host', 'unhost', 'cohost', 'uncohost'].includes(action) && !me.promote && !(action === 'host' && c.hosts.has(req.user.who))) return res.status(403).json({ error: 'Only a host whose role can set hosts and co-hosts can do that.' });
  const m = c.members.get(who);
  if (!m) return bad(res, 'They are not in the call.');
  const them = personOf(who);
  if (who !== req.user.who && /^staff:\d+$/.test(who)) {
    const s = A.findStaff(Number(who.slice(6)));
    if (s && (s.locked || A.staffViewer(s).is_owner) && !req.user.is_owner && !['host', 'cohost'].includes(action)) return res.status(403).json({ error: 'The owner cannot be moderated.' });
  }
  switch (action) {
    case 'mute': m.forcedMute = true; m.allowTalk = false; m.mic = false; break;
    case 'unmute': m.forcedMute = false; m.allowTalk = true; break;
    case 'lowerhand': m.hand = 0; break;
    case 'cohost': c.cohosts.add(who); break;
    case 'uncohost': c.cohosts.delete(who); break;
    case 'camoff': m.cam = false; m.forceCamOff = Date.now(); break;
    /* Turn their camera and microphone off at once (one press). */
    case 'offboth': m.cam = false; m.forceCamOff = Date.now(); m.forcedMute = true; m.allowTalk = false; m.mic = false; break;
    /* A camera or a microphone can only be ASKED on, never forced: the person
       gets the request and turns it on themselves. 'want' says which. */
    case 'ask': if (!b.want || (!b.want.cam && !b.want.mic)) return bad(res, 'Ask for the camera, the microphone, or both.'); m.allowTalk = m.allowTalk || !!b.want.mic; if (b.want.mic) m.forcedMute = false; break;
    case 'screenoff': m.screen = false; m.forceScreenOff = Date.now(); break;
    case 'host': giveHost(c, who); break;
    case 'unhost': return bad(res, 'A meeting always has one host. Make somebody else the host instead.');
    case 'remove':
      if (who === req.user.who) return bad(res, 'Use Leave to leave.');
      c.members.delete(who); c.removed.add(who); c.invited.delete(who); c.admitted.delete(who); c.cohosts.delete(who);
      announce(c, who, 'bye'); ensureHost(c);
      log(req.user, 'vc.removed', `${them.name} from the call “${c.name}”`, req);
      break;
    default: return bad(res, 'Unknown action.');
  }
  /* The person told, on their next check: their page turns the mic,
     camera or screen off. */
  c.signals.push({ seq: ++c.seq, at: Date.now(), from: req.user.who, to: who, type: 'mod', data: { action, by: req.user.display_name, want: action === 'ask' ? { cam: !!b.want.cam, mic: !!b.want.mic } : undefined } });
  res.json({ call: shape(c, req.user) });
});

router.post('/:id/end', use, (req, res) => {
  const c = find(req, res); if (!c) return;
  if (c.oneToOne && !full(req.user)) return res.status(403).json({ error: 'A call has no host: hang up to leave it. It goes on for the others.' });
  if (!hostOnly(req, res, c)) return;
  calls.delete(c.id);
  log(req.user, 'vc.ended', `the call “${c.name}” for everybody`, req);
  res.json({ ok: true });
});

/* ------------------------------ call log and voicemail ------------------------------
   Recent one-to-one calls, to and from this person, with the missed ones
   marked; and voicemails: when a voice call is not answered or is declined,
   the caller can leave a message of up to a minute. It is kept here until
   the person it was for deletes it (the 30 newest per person are kept). */
const VM_MAX = 1.5 * 1024 * 1024, VM_SECONDS = 60, VM_KEEP = 30;
router.get('/history', use, (req, res) => {
  const me = req.user.who;
  /* The call log (with the missed calls) needs the permission; voicemail left for them comes through either way. */
  const seesLog = can(req.user, 'vc.history');
  const rows = seesLog ? db.prepare("SELECT * FROM vc_log WHERE (caller = ? OR callee = ?) AND outcome <> 'ringing' ORDER BY id DESC LIMIT 40").all(me, me) : [];
  const vms = db.prepare('SELECT id, caller, at, seconds, heard FROM vc_voicemail WHERE callee = ? ORDER BY id DESC').all(me);
  res.json({
    calls: rows.map((r) => ({ id: r.id, out: r.caller === me, person: personOf(r.caller === me ? r.callee : r.caller), video: !!r.video, at: r.at, outcome: r.outcome, seconds: r.seconds, fresh: r.callee === me && r.outcome === 'missed' && !r.seen, voicemail: !!r.vm })),
    voicemail: vms.map((v) => ({ id: v.id, from: personOf(v.caller), at: v.at, seconds: v.seconds, heard: !!v.heard })),
    missed: rows.filter((r) => r.callee === me && r.outcome === 'missed' && !r.seen).length,
    unheard: vms.filter((v) => !v.heard).length,
  });
});
/* Voice Chat was opened: everything waiting there has been looked at, so its number goes.
   (Missed calls are marked for everybody, so nobody is left with one they cannot clear.) */
try { db.exec('ALTER TABLE vc_voicemail ADD COLUMN noticed INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ }
router.post('/history/seen', use, (req, res) => {
  db.prepare("UPDATE vc_log SET seen = 1 WHERE callee = ? AND seen = 0").run(req.user.who);
  db.prepare('UPDATE vc_voicemail SET noticed = 1 WHERE callee = ? AND noticed = 0').run(req.user.who);
  res.json({ ok: true });
});
/* Leave a voicemail: only right after a voice call of yours to them was not answered or was declined, one per call. */
router.post('/voicemail', use, express.raw({ type: () => true, limit: VM_MAX }), (req, res) => {
  const to = `staff:${Number(req.query.to) || 0}`;
  /* Their latest call to this person has to be the one that went unanswered. */
  const last = db.prepare("SELECT * FROM vc_log WHERE caller = ? AND callee = ? AND outcome <> 'ringing' ORDER BY id DESC LIMIT 1").get(req.user.who, to);
  const call = last && !last.video && ['missed', 'declined'].includes(last.outcome) && !last.vm && last.at > new Date(Date.now() - 5 * 60e3).toISOString() ? last : null;
  if (!call) return res.status(403).json({ error: 'A voicemail can be left right after a voice call that was not answered.' });
  const audio = Buffer.isBuffer(req.body) ? req.body : null;
  if (!audio || audio.length < 800) return bad(res, 'Nothing was recorded.');
  const mime = /^audio\/(webm|mp4|ogg|mpeg|aac|x-m4a)/.test(String(req.get('content-type') || '')) ? String(req.get('content-type')).split(';')[0] : 'audio/webm';
  const seconds = Math.max(1, Math.min(VM_SECONDS, Math.round(Number(req.query.seconds) || 1)));
  const id = db.prepare('INSERT INTO vc_voicemail (caller, callee, at, seconds, mime, audio) VALUES (?,?,?,?,?,?)').run(req.user.who, to, stamp(), seconds, mime, audio).lastInsertRowid;
  db.prepare('UPDATE vc_log SET vm = ? WHERE id = ?').run(id, call.id);
  db.prepare('DELETE FROM vc_voicemail WHERE callee = ? AND id NOT IN (SELECT id FROM vc_voicemail WHERE callee = ? ORDER BY id DESC LIMIT ?)').run(to, to, VM_KEEP);
  try { require('../push').toPeople([to], { title: `Voicemail from ${req.user.display_name}`, body: `${seconds} second${seconds === 1 ? '' : 's'} · open Voice Chat to listen`, url: '/staff#vc', tag: `vm-${id}` }, '', true); } catch { /* it is in their list */ }
  res.status(201).json({ ok: true });
});
router.get('/voicemail/:id/audio', use, (req, res) => {
  const v = db.prepare('SELECT * FROM vc_voicemail WHERE id = ?').get(Number(req.params.id));
  if (!v || (v.callee !== req.user.who && v.caller !== req.user.who)) return res.status(404).json({ error: 'That voicemail is gone.' });
  if (v.callee === req.user.who && !v.heard) db.prepare('UPDATE vc_voicemail SET heard = 1 WHERE id = ?').run(v.id);
  res.set({ 'content-type': v.mime, 'content-length': v.audio.length, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }).end(v.audio);
});
router.delete('/voicemail/:id', use, (req, res) => {
  db.prepare('DELETE FROM vc_voicemail WHERE id = ? AND callee = ?').run(Number(req.params.id), req.user.who);
  res.json({ ok: true });
});

router.get('/people', use, (req, res) => {
  const out = db.prepare('SELECT * FROM staff WHERE disabled = 0 ORDER BY name').all()
    .filter((s) => can(A.staffViewer(s), 'vc.use') && `staff:${s.id}` !== req.user.who)
    .map((s) => personOf(`staff:${s.id}`));
  res.json({ people: out });
});

module.exports = router;
