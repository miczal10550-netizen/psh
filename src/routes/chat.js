/* The staff chat. Chats, like the channels of a small Discord server:

     open chat     everybody with "Use the staff chat" is in it
     private chat  only the staff IDs and roles that were added to it, plus
                   anybody who can manage chats

   Pings: a message can notify a person (@Name), a role (@Role) or everyone
   who can see the chat (@everyone), and can link to another chat (#name).
   What is typed is turned into tokens when the message is saved --
   <@s:12>, <@r:support>, <@everyone>, <#5> -- so a ping keeps pointing at the
   right person after a rename, and the page draws the current name.

   A message can carry files (see "files" below). They live in
   data/uploads/chat/, never in the public folder, and are only handed to
   somebody who can see the chat they were sent in.

   Messages are polled, not pushed -- an open channel asks for anything newer
   than the last message it has every few seconds. */

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, now, log, DATA_DIR } = require('../db');
const A = require('../auth');
const { can } = require('../permissions');
const presence = require('../presence');
const push = require('../push');

const router = express.Router();
router.use(A.requirePerm('chat.use'));

/* ----------------------------- delivered and read -----------------------------
   Under a message you sent, the chat says how far it has got:

     Sent        it is on the server
     Delivered   the other person's device has been told about it -- their
                 app has asked the chat for news since, or a push for it
                 reached their phone
     Read        they have opened that chat since it was sent

   "Told about" is kept as one number per person: the newest message in the
   whole chat at the last moment one of their devices talked to it. Any
   message older than that, in a chat they can see, has been delivered. */
const told = new Map();   // who -> newest message id, as last written (saves a write on every request)
function markDelivered(user) {
  if (!user || user.preview || !user.staff_id) return;
  const newest = db.prepare('SELECT MAX(id) AS n FROM chat_messages').get().n || 0;
  if (told.get(user.who) === newest) return;
  told.set(user.who, newest);
  db.prepare('INSERT INTO chat_delivered (who, last_id) VALUES (?, ?) ON CONFLICT(who) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)').run(user.who, newest);
}
router.use((req, res, next) => { if (req.method === 'GET') { try { markDelivered(req.user); } catch { /* never worth failing a request over */ } } next(); });

/* A phone that was sent a push says so, with nothing open: the service worker
   calls this. */
router.post('/delivered', (req, res) => { try { markDelivered(req.user); } catch { /* fine */ } res.json({ ok: true }); });

/* For one chat: everybody else who can see it, and how far each has got. */
function receipts(c, user) {
  const out = [];
  const people = (c.kind === 'dm' || c.kind === 'group' || c.kind === 'thread')
    ? membersOf(c.id).filter((m) => m.kind === 'staff').map((m) => db.prepare('SELECT * FROM staff WHERE id = ? AND disabled = 0').get(Number(m.ref))).filter(Boolean)
    : db.prepare('SELECT * FROM staff WHERE disabled = 0 ORDER BY name').all();
  for (const s of people) {
    if (s.id === user.staff_id) continue;
    const viewer = A.staffViewer(s);
    if (!can(viewer, 'chat.use') || !canSee(viewer, c)) continue;
    const read = (db.prepare('SELECT last_id FROM chat_reads WHERE channel_id = ? AND who = ?').get(c.id, viewer.who) || {}).last_id || 0;
    const got = (db.prepare('SELECT last_id FROM chat_delivered WHERE who = ?').get(viewer.who) || {}).last_id || 0;
    out.push({ who: viewer.who, name: s.name, read, delivered: Math.max(read, got),
      // With no device set up, nothing can reach them until they next open the site.
      devices: db.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE who = ?').get(viewer.who).n });
    if (out.length >= 80) break;
  }
  return out;
}

const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const bad = (res, msg, field) => res.status(400).json({ error: msg, field });
const manage = A.requirePerm('chat.manage');

const membersOf = (channelId) => db.prepare('SELECT kind, ref FROM chat_members WHERE channel_id = ?').all(channelId);

/* ---------------------- permissions inside one chat ----------------------
   What somebody may do in the staff chat comes from their roles (and anything
   given to or taken from them personally). On top of that, each chat can say
   its own thing about a role or about one person: allow it here, or deny it
   here. Like the channel permissions of a Discord server:

     - what is said about the person themselves wins over everything;
     - otherwise, of what is said about the roles they hold, an "allow" on
       any of them wins over a "deny" on another;
     - with nothing said, their usual permission applies.

   The owner and anybody who manages chats are not affected -- otherwise a
   chat could be made that nobody is able to put right. Direct messages and
   groups have no such settings: they belong to the people in them. */
const CHAT_PERMS = [
  { key: 'view', label: 'See this chat', note: 'Whether it shows in their list at all.', global: null },
  { key: 'send', label: 'Send messages', note: 'Write here. Allowing it also lets them write in a read-only chat.', global: 'chat.send' },
  { key: 'history', label: 'Read older messages', note: 'Scroll back past the newest 80.', global: 'chat.history' },
  { key: 'attach', label: 'Attach files', note: 'Put pictures and files on their messages here.', global: 'chat.attach' },
  { key: 'react', label: 'Add reactions', note: 'Put an emoji on a message here.', global: 'chat.react' },
  { key: 'ping', label: 'Ping people and roles', note: 'Use @name and @role here.', global: 'chat.ping' },
  { key: 'ping_everyone', label: 'Ping @everyone', note: 'Notify everybody who can see this chat.', global: 'chat.ping_everyone' },
  { key: 'pin', label: 'Pin messages', note: 'Pin and unpin messages here.', global: 'chat.pin' },
  { key: 'delete_any', label: 'Delete other people’s messages', note: 'Remove anybody’s message here.', global: 'chat.delete_any' },
  { key: 'threads', label: 'See threads', note: 'See and read the threads in this chat.', global: 'chat.threads' },
  { key: 'thread_create', label: 'Create threads', note: 'Start a thread here, or from a message here.', global: 'chat.thread_create' },
  { key: 'thread_private', label: 'Create private threads', note: 'Start a thread here that only invited people see.', global: 'chat.thread_private' },
  { key: 'thread_send', label: 'Write in threads', note: 'Send messages in this chat’s threads.', global: 'chat.thread_send' },
  { key: 'thread_own', label: 'Run their own threads', note: 'Rename, close, invite to and kick from a thread they started here.', global: 'chat.thread_own' },
  { key: 'thread_invite', label: 'Invite people to threads', note: 'Add somebody to any thread here.', global: 'chat.thread_invite' },
  { key: 'thread_kick', label: 'Kick people from threads', note: 'Remove somebody from any thread here.', global: 'chat.thread_kick' },
  { key: 'thread_rename', label: 'Rename threads', note: 'Rename any thread here, and make it private or open.', global: 'chat.thread_rename' },
  { key: 'thread_lock', label: 'Lock and close threads', note: 'Lock, close and reopen any thread here.', global: 'chat.thread_lock' },
  { key: 'thread_delete', label: 'Delete threads', note: 'Delete any thread here and its messages.', global: 'chat.thread_delete' },
  { key: 'thread_see_private', label: 'See every private thread', note: 'Open private threads here without an invite.', global: 'chat.thread_see_private' },
];
const CHAT_PERM = Object.fromEntries(CHAT_PERMS.map((p) => [p.key, p]));

/* ------------------------------- threads -------------------------------
   A thread is a small chat inside a chat (kind 'thread', parent_id). An open
   thread can be read by everybody who sees its chat and may see threads; a
   private one only by the people invited to it. Its members are the people
   who joined it, wrote in it, or were invited: they are the ones told about
   new messages. Somebody kicked cannot open it until they are invited back.
   What a person may do in a thread comes from the chat it is in -- that
   chat's own permissions count for its threads too. */
const isThread = (c) => !!c && c.kind === 'thread';
const parentOf = (t) => (isThread(t) ? db.prepare('SELECT * FROM chat_channels WHERE id = ?').get(t.parent_id) : null);
const inThread = (user, t) => !!user.staff_id && !!db.prepare("SELECT 1 FROM chat_members WHERE channel_id = ? AND kind = 'staff' AND ref = ?").get(t.id, String(user.staff_id));
const kickedFrom = (user, t) => !!user.staff_id && !!db.prepare('SELECT 1 FROM chat_thread_kicks WHERE channel_id = ? AND staff_id = ?').get(t.id, user.staff_id);
const joinThread = (t, staffId) => db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?, 'staff', ?)").run(t.id, String(staffId));
/* invite | kick | rename | close | lock | delete -- the starter of a thread
   runs their own (all but lock and delete) when they have "Run their own threads". */
function threadCan(user, t, what) {
  const p = parentOf(t);
  if (!p) return false;
  const own = !!t.owner_who && t.owner_who === user.who && chanCan(user, p, 'thread_own');
  if (what === 'invite') return own || chanCan(user, p, 'thread_invite');
  if (what === 'kick') return own || chanCan(user, p, 'thread_kick');
  if (what === 'rename') return own || chanCan(user, p, 'thread_rename');
  if (what === 'close') return own || chanCan(user, p, 'thread_lock');
  if (what === 'lock') return chanCan(user, p, 'thread_lock');
  if (what === 'delete') return chanCan(user, p, 'thread_delete');
  return false;
}

function overrideFor(user, channel, perm) {
  if (!channel || (channel.kind && channel.kind !== 'chat')) return null;
  if (user.is_owner || can(user, 'chat.manage')) return null;
  const rows = db.prepare('SELECT kind, ref, value FROM chat_overrides WHERE channel_id = ? AND perm = ?').all(channel.id, perm);
  if (!rows.length) return null;
  const mine = rows.find((r) => r.kind === 'staff' && user.staff_id && r.ref === String(user.staff_id));
  if (mine) return mine.value;
  const roles = new Set(user.role_keys || [user.role_key]);
  const forRoles = rows.filter((r) => r.kind === 'role' && roles.has(r.ref));
  if (forRoles.some((r) => r.value === 'allow')) return 'allow';
  if (forRoles.some((r) => r.value === 'deny')) return 'deny';
  return null;
}
/* May this person do this, in this chat? */
function chanCan(user, channel, perm) {
  if (isThread(channel)) { const p = parentOf(channel); return !!p && chanCan(user, p, perm === 'send' ? 'thread_send' : perm); }
  const said = overrideFor(user, channel, perm);
  if (said) return said === 'allow';
  return can(user, CHAT_PERM[perm].global);
}

function canSee(user, channel) {
  if (!channel) return false;
  if (channel.kind === 'thread') {
    const p = parentOf(channel);
    if (!p || p.kind !== 'chat' || !canSee(user, p)) return false;
    if (user.is_owner) return true;
    if (!chanCan(user, p, 'threads') || kickedFrom(user, channel)) return false;
    return !channel.private || inThread(user, channel) || chanCan(user, p, 'thread_see_private');
  }
  if ((channel.kind || 'chat') === 'chat') {
    const said = overrideFor(user, channel, 'view');
    if (said) return said === 'allow';
  }
  const member = () => membersOf(channel.id).some((m) =>
    (m.kind === 'staff' && user.staff_id && String(user.staff_id) === m.ref) ||
    (m.kind === 'role' && (user.role_keys || [user.role_key]).includes(m.ref)));
  /* A direct message or a group belongs to the people in it and nobody else:
     not to chat managers, not to the owner. */
  if (channel.kind === 'dm' || channel.kind === 'group') return member();
  if (!channel.private || can(user, 'chat.manage')) return true;
  return member();
}

/* Reading a chat and writing in it are separate: a read-only chat takes
   messages only from people who manage chats -- and from anybody the chat's
   own permissions say may send here. */
const canWrite = (user, channel) => (isThread(channel)
  ? !channel.archived && (!channel.locked || threadCan(user, channel, 'lock'))      // a closed thread takes nothing; a locked one only from who may lock
  : !channel.read_only || can(user, 'chat.manage') || overrideFor(user, channel, 'send') === 'allow');
/* Muted (a timeout): nothing can be sent until it runs out, or ever if it
   has no end. The owner is never muted. */
function muteOf(user) {
  if (!user || !user.staff_id || user.is_owner) return null;
  const m = db.prepare('SELECT * FROM chat_mutes WHERE staff_id = ?').get(user.staff_id);
  if (!m) return null;
  if (m.until && m.until <= new Date().toISOString()) { db.prepare('DELETE FROM chat_mutes WHERE staff_id = ?').run(user.staff_id); return null; }
  return { until: m.until || null, reason: m.reason, by: m.muted_by };
}
const mutedSay = (m) => (m.until ? `You are muted until ${new Date(m.until).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : 'You are muted.');
const maySend = (user, channel) => chanCan(user, channel, 'send') && canWrite(user, channel) && !muteOf(user);

const findChannel = (id) => db.prepare('SELECT * FROM chat_channels WHERE id = ?').get(idOf(id));

/* Does a ping row point at this person? */
/* A role ping reaches anyone holding that role, whichever of their roles it is. */
const myRoles = (user) => (user.role_keys && user.role_keys.length ? user.role_keys : [user.role_key]);
const pingsMe = (user) => `(x.kind = 'everyone' OR (x.kind = 'role' AND x.ref IN (${myRoles(user).map(() => '?').join(',')})) OR (x.kind = 'staff' AND x.ref = ?))`;
const pingArgs = (user) => [...myRoles(user), String(user.staff_id || '')];

/* Where the chats begin for this reader. joinFloor: the newest message there
   was when they joined staff -- nothing up to it is unread or a ping for them.
   histFloor: the same line, when they may not read what came before it (the
   owner, anybody with the permission, and anybody it was ticked for, may). */
function floorsOf(user) {
  if (!user || user.is_owner || !user.staff_id) return { join: 0, hist: 0 };
  let st = null; try { st = db.prepare('SELECT chat_from_id, chat_see_before FROM staff WHERE id = ?').get(user.staff_id); } catch { /* older database */ }
  const join = st ? (st.chat_from_id || 0) : 0;
  return { join, hist: st && !st.chat_see_before && !can(user, 'chat.before_join') ? join : 0 };
}

function shapeChannel(c, user) {
  const read = db.prepare('SELECT last_id FROM chat_reads WHERE channel_id = ? AND who = ?').get(c.id, user.who);
  const lastRead = Math.max(read ? read.last_id : 0, floorsOf(user).join);
  /* A thread counts as unread only for the people in it. */
  const following = c.kind !== 'thread' || (!c.archived && inThread(user, c));
  const unread = !following ? 0 : db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ? AND id > ? AND who <> ?')
    .get(c.id, lastRead, user.who).n;
  // Of those, the ones that ping me.
  const pings = unread ? db.prepare(`SELECT COUNT(DISTINCT m.id) AS n FROM chat_messages m JOIN chat_mentions x ON x.message_id = m.id
    WHERE m.channel_id = ? AND m.id > ? AND m.who <> ? AND ${pingsMe(user)}`).get(c.id, lastRead, user.who, ...pingArgs(user)).n : 0;
  const members = c.private || c.kind !== 'chat' ? membersOf(c.id) : [];
  const kind = c.kind || 'chat';
  /* A direct message is named after the other person in it. */
  let other = null;
  if (kind === 'dm') {
    const ref = members.map((m) => m.ref).find((r) => r !== String(user.staff_id)) || String(user.staff_id);
    const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(ref));
    other = s ? { id: s.id, name: s.name } : { id: 0, name: 'Somebody who left' };
  }
  /* The newest message, for the line under the name in a phone's list. */
  const newest = db.prepare('SELECT id, who, author, body, created_at FROM chat_messages WHERE channel_id = ? AND id > ? ORDER BY id DESC LIMIT 1').get(c.id, floorsOf(user).hist);
  const last = newest ? newest.id : 0;
  let lastMessage = null;
  if (newest) {
    const words = plain(newest.body).replace(/\s+/g, ' ').trim();
    lastMessage = { author: newest.who === user.who ? 'You' : nameNow(newest.who, newest.author).split(' ')[0], text: words ? words.slice(0, 90) : 'sent a file', at: newest.created_at };
  }
  return {
    kind, other, last, lastMessage, mine: !!c.owner_who && c.owner_who === user.who,
    title: kind === 'dm' ? other.name : c.name,
    id: c.id, name: c.name, topic: c.topic, private: !!c.private, readOnly: !!c.read_only, unread, pings,
    // Whether this reader may write here: needs "Send messages", and in a read-only chat, "Manage chats".
    canSend: maySend(user, c),
    // What this reader may do in this particular chat.
    can: { attach: chanCan(user, c, 'attach'), react: chanCan(user, c, 'react'), history: chanCan(user, c, 'history'), pin: chanCan(user, c, 'pin'),
           deleteAny: chanCan(user, c, 'delete_any'), ping: chanCan(user, c, 'ping'), pingEveryone: chanCan(user, c, 'ping_everyone'),
           threads: kind === 'chat' && chanCan(user, c, 'threads'), threadCreate: kind === 'chat' && chanCan(user, c, 'threads') && chanCan(user, c, 'thread_create'),
           threadPrivate: kind === 'chat' && chanCan(user, c, 'thread_private'),
           threadInvite: kind === 'chat' && (chanCan(user, c, 'thread_own') || chanCan(user, c, 'thread_invite')) },
    thread: kind === 'thread' ? threadInfo(c, user) : null,
    notify: notifyMode(c.id, user.who),
    overrides: (c.kind || 'chat') === 'chat' ? db.prepare('SELECT COUNT(*) AS n FROM chat_overrides WHERE channel_id = ?').get(c.id).n : 0,
    staff: members.filter((m) => m.kind === 'staff').map((m) => Number(m.ref)),
    roles: members.filter((m) => m.kind === 'role').map((m) => m.ref),
  };
}

/* What the page needs to know about one thread. */
function threadInfo(t, user) {
  const p = parentOf(t) || { id: 0, name: 'a deleted chat' };
  const m = /^staff:(\d+)$/.exec(t.owner_who || '');
  const starter = m ? db.prepare('SELECT name FROM staff WHERE id = ?').get(Number(m[1])) : null;
  return {
    parentId: p.id, parentName: p.name, parentPrivate: !!p.private, rootMessageId: t.root_message_id || null,
    private: !!t.private, locked: !!t.locked, archived: !!t.archived, joined: inThread(user, t), mine: !!t.owner_who && t.owner_who === user.who,
    starter: starter ? starter.name : t.created_by, createdAt: t.created_at,
    members: db.prepare("SELECT COUNT(*) AS n FROM chat_members WHERE channel_id = ? AND kind = 'staff'").get(t.id).n,
    count: db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ?').get(t.id).n,
    lastAt: (db.prepare('SELECT created_at FROM chat_messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(t.id) || {}).created_at || t.created_at,
    can: { invite: threadCan(user, t, 'invite'), kick: threadCan(user, t, 'kick'), rename: threadCan(user, t, 'rename'), close: threadCan(user, t, 'close'),
           lock: threadCan(user, t, 'lock'), delete: threadCan(user, t, 'delete') },
  };
}

/* A direct message the reader closed stays off their list until something
   newer than what was there is said in it. */
const closedFor = (user, c) => {
  if (c.kind !== 'dm') return false;
  const row = db.prepare('SELECT last_id FROM chat_closed WHERE channel_id = ? AND who = ?').get(c.id, user.who);
  if (!row) return false;
  const newest = db.prepare('SELECT MAX(id) AS id FROM chat_messages WHERE channel_id = ?').get(c.id).id || 0;
  return newest <= row.last_id;
};
/* Threads are on somebody's list while they are in them and they are not
   closed; `open` is the one on screen, kept whatever it is. */
const visibleChannels = (user, open = -1) =>
  db.prepare('SELECT * FROM chat_channels ORDER BY sort, id').all().filter((c) => (c.kind !== 'thread' || c.id === open || (!c.archived && inThread(user, c))) && canSee(user, c) && !closedFor(user, c));

/* A stored message as plain words, for a notification. */
const plain = (body) => String(body || '').replace(/<@s:(\d+)>/g, (m, id) => { const s = db.prepare('SELECT name FROM staff WHERE id = ?').get(Number(id)); return `@${s ? s.name : 'someone'}`; })
  .replace(/<@r:([a-z0-9_-]+)>/g, (m, key) => { const r = db.prepare('SELECT name FROM roles WHERE key = ?').get(key); return `@${r ? r.name : 'role'}`; })
  .replace(/<@everyone>/g, '@everyone')
  .replace(/<#(\d+)>/g, (m, id) => { const c = db.prepare('SELECT name FROM chat_channels WHERE id = ?').get(Number(id)); return `#${c ? c.name : 'chat'}`; })
  .replace(/<thread:(\d+)>/g, (m, id) => { const c = db.prepare("SELECT name FROM chat_channels WHERE id = ? AND kind = 'thread'").get(Number(id)); return `started a thread: ${c ? c.name : 'deleted'}`; })
  .replace(/<poll:(\d+)>/g, (m, id) => { const p = db.prepare('SELECT question FROM polls WHERE id = ?').get(Number(id)); return `Poll: ${p ? p.question : 'deleted'}`; })
  .replace(/\u200b/g, '');

router.get('/channels', (req, res) => {
  const out = { channels: visibleChannels(req.user, idOf(req.query.open)).map((c) => shapeChannel(c, req.user)), me: req.user.who };

  /* The people and roles a manager can add to a private channel. */
  if (can(req.user, 'chat.manage')) {
    out.roster = {
      staff: db.prepare('SELECT id, name, role_key AS roleKey, disabled FROM staff ORDER BY name').all()
        .map((s) => ({ ...s, disabled: !!s.disabled })),
      roles: db.prepare("SELECT key, name FROM roles WHERE key NOT IN ('owner', 'member') ORDER BY rank DESC").all(),
    };
  }
  /* Names for drawing pings and for the @ and # suggestions. Everybody in the
     chat gets these: just names and roles, nothing else. */
  out.directory = {
    staff: db.prepare('SELECT * FROM staff ORDER BY name').all().map((s) => {
      const roles = A.rolesOfStaff(s);
      const head = require('../titles').titleOf(roles);
      return { id: s.id, name: s.name, off: !!s.disabled, role: head.title || (roles[0] ? roles[0].name : ''),
               roles: roles.map((r) => r.name), roleChips: roles.map((r) => ({ name: r.name, color: r.color || '' })),
               color: head.color || (roles[0] ? (roles[0].color || '') : ''),
               // For the list of members at the side: their heading, where it sorts, and whether they are here.
               title: head.title || (roles[0] ? roles[0].name : ''), titleKey: head.key, order: head.order,
               presence: require('../presence').statusOf(`staff:${s.id}`),
               avatar: A.avatarUrl(s), about: s.about || '', status: s.status || '',
               // Whether they can be written to: on, and allowed into the chat at all.
               chats: !s.disabled && can(A.staffViewer(s), 'chat.use') };
    }),
    roles: db.prepare("SELECT key, name, color FROM roles WHERE key <> 'member' ORDER BY rank DESC").all(),
  };
  /* What this person may do in the chat, so the page only offers what works. */
  out.can = {
    dm: can(req.user, 'chat.dm') && !!req.user.staff_id, group: can(req.user, 'chat.group') && !!req.user.staff_id,
    editOwn: can(req.user, 'chat.edit_own'), deleteOwn: can(req.user, 'chat.delete_own'), history: can(req.user, 'chat.history'),
    send: can(req.user, 'chat.send'), attach: can(req.user, 'chat.attach'), react: can(req.user, 'chat.react'),
    pin: can(req.user, 'chat.pin'), deleteAny: can(req.user, 'chat.delete_any'), manage: can(req.user, 'chat.manage'),
  };
  out.notifyOwn = req.user.staff_id ? !!(db.prepare('SELECT tell_own FROM staff WHERE id = ?').get(req.user.staff_id) || {}).tell_own : false;
  out.muted = muteOf(req.user);
  if (can(req.user, 'chat.manage')) {
    out.mutes = db.prepare("SELECT staff_id AS staffId, until, reason FROM chat_mutes WHERE until IS NULL OR until > ?").all(new Date().toISOString());
  }
  out.canPing = can(req.user, 'chat.ping');
  out.canPingEveryone = can(req.user, 'chat.ping_everyone');
  res.json(out);
});

/* Totals across every chat -- the numbers on the Chat tab. */
router.get('/unread', (req, res) => {
  const all = visibleChannels(req.user).map((c) => shapeChannel(c, req.user));
  res.json({ unread: all.reduce((n, c) => n + c.unread, 0), pings: all.reduce((n, c) => n + c.pings, 0) });
});

/* Turn what was typed into tokens, and say who it pings.

   "@Priya Support" has a space in it, so a ping cannot be found by splitting on
   spaces: at every @, the longest name that matches from there wins. Without
   the permission the text is left exactly as typed -- it reads the same but
   notifies nobody. A #name becomes a link only for a chat the writer can see,
   so naming a private chat does not confirm it exists. */
function resolvePings(text, user, channel = null) {
  // Anything already shaped like a token was typed by hand; defuse it.
  let body = text.replace(/<(?=[@#]|thread:)/g, '<\u200b');
  const mentions = new Map();

  const targets = [];
  const may = (perm, key) => (channel ? chanCan(user, channel, perm) : can(user, key));
  if (may('ping_everyone', 'chat.ping_everyone')) targets.push({ text: 'everyone', token: '<@everyone>', kind: 'everyone', ref: '' });
  if (may('ping', 'chat.ping')) {
    for (const r of db.prepare("SELECT key, name FROM roles WHERE key <> 'member'").all()) {
      targets.push({ text: r.name.toLowerCase(), token: `<@r:${r.key}>`, kind: 'role', ref: r.key });
    }
    for (const s of db.prepare('SELECT id, name FROM staff WHERE disabled = 0').all()) {
      targets.push({ text: s.name.toLowerCase(), token: `<@s:${s.id}>`, kind: 'staff', ref: String(s.id) });
    }
  }
  targets.sort((a, b) => b.text.length - a.text.length);

  if (targets.length) {
    let out = '';
    for (let i = 0; i < body.length; i++) {
      const startsWord = i === 0 || /[\s(\[{>,;:]/.test(body[i - 1]);
      if (body[i] === '@' && startsWord) {
        const rest = body.slice(i + 1).toLowerCase();
        const hit = targets.find((t) => rest.startsWith(t.text) && !/[a-z0-9_]/.test(rest[t.text.length] || ''));
        if (hit) {
          out += hit.token;
          mentions.set(`${hit.kind}:${hit.ref}`, hit);
          i += hit.text.length;
          continue;
        }
      }
      out += body[i];
    }
    body = out;
  }

  const visible = new Map(visibleChannels(user).filter((c) => (c.kind || 'chat') === 'chat').map((c) => [c.name, c.id]));
  body = body.replace(/(^|[\s(\[{>,;:])#([a-z0-9_-]{2,32})(?![a-z0-9_-])/gi, (m, lead, name) =>
    (visible.has(name.toLowerCase()) ? `${lead}<#${visible.get(name.toLowerCase())}>` : m));

  return { body, mentions: Array.from(mentions.values()) };
}

function readChannelBody(b, res) {
  const name = clean(b.name, 32).toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '');
  if (name.length < 2) { bad(res, 'Chat names are letters, numbers and dashes, at least two of them.', 'name'); return null; }
  return { name, topic: clean(b.topic, 140), private: b.private ? 1 : 0, readOnly: b.readOnly ? 1 : 0 };
}

function writeMembers(channelId, b) {
  const staff = Array.isArray(b.staff) ? b.staff.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const roles = Array.isArray(b.roles) ? b.roles.map(String) : [];
  const knownStaff = new Set(db.prepare('SELECT id FROM staff').all().map((s) => s.id));
  const knownRoles = new Set(db.prepare('SELECT key FROM roles').all().map((r) => r.key));

  db.prepare('DELETE FROM chat_members WHERE channel_id = ?').run(channelId);
  const add = db.prepare('INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?,?,?)');
  for (const id of staff) if (knownStaff.has(id)) add.run(channelId, 'staff', String(id));
  for (const key of roles) if (knownRoles.has(key)) add.run(channelId, 'role', key);
}

/* "added Sam, Priya; removed the Support role" for the log. */
function describeMembers(before, after) {
  const label = (m) => {
    if (m.kind === 'role') { const r = A.roleByKey(m.ref); return `the ${r ? r.name : m.ref} role`; }
    const s = A.findStaff(Number(m.ref)); return s ? s.name : `staff #${m.ref}`;
  };
  const key = (m) => `${m.kind}:${m.ref}`;
  const had = new Set(before.map(key)), has = new Set(after.map(key));
  const added = after.filter((m) => !had.has(key(m))).map(label);
  const removed = before.filter((m) => !has.has(key(m))).map(label);
  return [added.length ? `added ${added.join(', ')}` : '', removed.length ? `removed ${removed.join(', ')}` : ''].filter(Boolean).join('; ');
}

/* The order of the chats in everybody's list: { ids: [3, 1, 7] }, top first.
   Chats not named keep their place after the ones that are. */
router.put('/order', manage, (req, res) => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.map(Number).filter((n) => Number.isInteger(n)) : [];
  const chats = db.prepare("SELECT id FROM chat_channels WHERE COALESCE(kind, 'chat') = 'chat' ORDER BY sort, id").all().map((r) => r.id);
  const order = [...ids.filter((id, i) => chats.includes(id) && ids.indexOf(id) === i), ...chats.filter((id) => !ids.includes(id))];
  const set = db.prepare('UPDATE chat_channels SET sort = ? WHERE id = ?');
  db.transaction(() => order.forEach((id, i) => set.run(i + 1, id)))();
  log(req.user, 'chat.reordered', 'the order of the chats', req);
  res.json({ ok: true, order });
});

router.post('/channels', manage, (req, res) => {
  const b = req.body || {};
  const data = readChannelBody(b, res);
  if (!data) return;
  if (db.prepare("SELECT 1 FROM chat_channels WHERE name = ? AND kind = 'chat'").get(data.name)) return bad(res, 'There is already a chat with that name.', 'name');
  if (db.prepare("SELECT COUNT(*) AS n FROM chat_channels WHERE kind = 'chat'").get().n >= 40) return bad(res, 'Forty chats is the limit.');

  const create = db.transaction(() => {
    const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM chat_channels').get().n;
    const info = db.prepare('INSERT INTO chat_channels (name, topic, private, read_only, sort, created_at, created_by) VALUES (?,?,?,?,?,?,?)')
      .run(data.name, data.topic, data.private, data.readOnly, sort, now(), req.user.display_name);
    if (data.private) writeMembers(info.lastInsertRowid, b);
    return info.lastInsertRowid;
  });
  const id = create();
  const who = data.private ? describeMembers([], membersOf(id)) : '';
  log(req.user, 'chat.channel_created', `#${data.name}${data.private ? ' (private)' : ''}${who ? ` — ${who}` : ''}`, req);
  res.status(201).json({ channel: shapeChannel(findChannel(id), req.user) });
});

router.patch('/channels/:id', manage, (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'chat') return res.status(404).json({ error: 'No such chat.' });
  const b = req.body || {};
  const data = readChannelBody({ name: b.name === undefined ? c.name : b.name, topic: b.topic === undefined ? c.topic : b.topic,
                                 private: b.private === undefined ? c.private : b.private,
                                 readOnly: b.readOnly === undefined ? c.read_only : b.readOnly }, res);
  if (!data) return;
  const clash = db.prepare("SELECT id FROM chat_channels WHERE name = ? AND kind = 'chat'").get(data.name);
  if (clash && clash.id !== c.id) return bad(res, 'There is already a chat with that name.', 'name');

  const before = membersOf(c.id);
  db.transaction(() => {
    db.prepare('UPDATE chat_channels SET name = ?, topic = ?, private = ?, read_only = ? WHERE id = ?').run(data.name, data.topic, data.private, data.readOnly, c.id);
    if (!data.private) db.prepare('DELETE FROM chat_members WHERE channel_id = ?').run(c.id);
    else if (b.staff !== undefined || b.roles !== undefined) {
      writeMembers(c.id, {
        staff: b.staff !== undefined ? b.staff : before.filter((m) => m.kind === 'staff').map((m) => Number(m.ref)),
        roles: b.roles !== undefined ? b.roles : before.filter((m) => m.kind === 'role').map((m) => m.ref),
      });
    }
  })();

  const did = [];
  if (data.name !== c.name) did.push(`renamed #${c.name} → #${data.name}`);
  if (data.topic !== c.topic) did.push(`topic: “${c.topic}” → “${data.topic}”`);
  if (!!data.private !== !!c.private) did.push(data.private ? 'made private' : 'opened to everyone on staff');
  if (!!data.readOnly !== !!c.read_only) did.push(data.readOnly ? 'made read-only (only chat managers can write)' : 'opened for everybody to write in');
  const who = describeMembers(before, membersOf(c.id));
  if (who && data.private) did.push(who);
  if (did.length) log(req.user, 'chat.channel_updated', `#${data.name} — ${did.join('; ')}`, req);

  res.json({ channel: shapeChannel(findChannel(c.id), req.user) });
});

router.delete('/channels/:id', manage, (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'chat') return res.status(404).json({ error: 'No such chat.' });
  if (db.prepare("SELECT COUNT(*) AS n FROM chat_channels WHERE kind = 'chat'").get().n <= 1) return bad(res, 'Keep at least one chat.');
  const n = db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ?').get(c.id).n;
  dropFiles(db.prepare('SELECT * FROM chat_files WHERE channel_id = ?').all(c.id));
  for (const t of db.prepare("SELECT id FROM chat_channels WHERE kind = 'thread' AND parent_id = ?").all(c.id)) {
    dropFiles(db.prepare('SELECT * FROM chat_files WHERE channel_id = ?').all(t.id));
    db.prepare('DELETE FROM chat_channels WHERE id = ?').run(t.id);
  }
  db.prepare('DELETE FROM chat_overrides WHERE channel_id = ?').run(c.id);
  db.prepare('DELETE FROM chat_channels WHERE id = ?').run(c.id);
  log(req.user, 'chat.channel_deleted', `#${c.name} and its ${n} message${n === 1 ? '' : 's'}`, req);
  res.json({ ok: true });
});

/* --------------------------------- files ---------------------------------
   Sending a file is two steps: the page uploads it (it gets an id back), then
   sends the message naming the ids. Until a message claims it, an upload
   belongs to nobody and is thrown away after an hour.

   What keeps an upload from being dangerous:
     - it is stored under a random name with no extension, outside public/;
     - it is only ever sent back as a download, except real pictures (PNG,
       JPEG, GIF, WebP), videos (MP4, MOV, WebM) and sound, recognised by
       their first bytes and not by their name, which may be shown or played
       in the page. Any other kind of file can be sent; it is a download;
     - every answer says "do not guess the type" and "run nothing".
*/

const UPLOADS = path.join(DATA_DIR, 'uploads', 'chat');
const MAX_FILE = 50 * 1024 * 1024;
const MAX_PER_MESSAGE = 5;
const MAX_TOTAL = 1024 * 1024 * 1024;

function imageType(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function dropFiles(rows) {
  for (const f of rows) {
    try { fs.rmSync(path.join(UPLOADS, f.stored), { force: true }); } catch { /* already gone */ }
  }
  if (rows.length) db.prepare(`DELETE FROM chat_files WHERE id IN (${rows.map(() => '?').join(',')})`).run(...rows.map((f) => f.id));
}

/* Videos and sound, also by their first bytes: these may be played in the page. */
function mediaType(buf) {
  const pic = imageType(buf);
  if (pic) return pic;
  const s = (a, b) => buf.toString('latin1', a, b);
  if (buf.length > 12 && s(4, 8) === 'ftyp') { const brand = s(8, 12); return /^M4A|^M4B/.test(brand) ? 'audio/mp4' : /^qt/.test(brand) ? 'video/quicktime' : /^(heic|heix|mif1|avif)/.test(brand) ? '' : 'video/mp4'; }
  if (buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'video/webm';
  if (buf.length > 4 && s(0, 4) === 'OggS') return 'audio/ogg';
  if (buf.length > 12 && s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return 'audio/wav';
  if (buf.length > 3 && (s(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0))) return 'audio/mpeg';
  return '';
}

const shapeFile = (f) => ({ id: f.id, name: f.name, size: f.size, image: /^image\//.test(f.image), video: /^video\//.test(f.image), audio: /^audio\//.test(f.image) });

/* The file is written to disk as it arrives, never held whole in memory, so
   a video does not cost the server its size in RAM. */
router.post('/channels/:id/files', (req, res) => {
  const c = findChannel(req.params.id);
  if (!canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  if (!chanCan(req.user, c, 'attach')) return res.status(403).json({ error: 'You cannot attach files in this chat.' });
  if (!maySend(req.user, c)) return res.status(403).json({ error: 'You cannot write in this chat.' });
  if (!A.allowWithin(`chatfile:${req.user.who}`, 30, 5)) return res.status(429).json({ error: 'That is a lot of files. Wait a few minutes.' });
  const tooBig = () => res.status(413).json({ error: `That file is bigger than ${MAX_FILE / 1048576} MB.` });
  if (Number(req.get('content-length') || 0) > MAX_FILE) return tooBig();

  // Uploads nobody sent, older than an hour.
  dropFiles(db.prepare('SELECT * FROM chat_files WHERE message_id IS NULL AND created_at < ?').all(new Date(Date.now() - 36e5).toISOString()));
  const used = db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM chat_files').get().n;
  if (used + Number(req.get('content-length') || 0) > MAX_TOTAL) return res.status(507).json({ error: 'The chat’s file storage is full. Delete some old messages with files first.' });

  let name = '';
  try { name = decodeURIComponent(String(req.get('x-file-name') || '')); } catch { /* keep the fallback */ }
  name = name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(-120) || 'file';

  const stored = crypto.randomBytes(18).toString('hex');
  fs.mkdirSync(UPLOADS, { recursive: true });
  const full = path.join(UPLOADS, stored);
  const out = fs.createWriteStream(full);
  let size = 0, head = Buffer.alloc(0), done = false;
  const fail = (answer) => { if (done) return; done = true; req.unpipe(out); out.destroy(); fs.rm(full, { force: true }, () => {}); answer(); req.resume(); };
  req.on('data', (chunk) => {
    size += chunk.length;
    if (head.length < 64) head = Buffer.concat([head, chunk]).subarray(0, 64);
    if (size > MAX_FILE) fail(tooBig);
  });
  req.on('aborted', () => fail(() => {}));
  req.on('error', () => fail(() => {}));
  out.on('error', () => fail(() => res.status(500).json({ error: 'The server could not save that file. Its disk may be full.' })));
  out.on('finish', () => {
    if (done) return; done = true;
    if (!size) { fs.rm(full, { force: true }, () => {}); return bad(res, 'That file is empty.'); }
    if (db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM chat_files').get().n + size > MAX_TOTAL) { fs.rm(full, { force: true }, () => {}); return res.status(507).json({ error: 'The chat’s file storage is full. Delete some old messages with files first.' }); }
    const info = db.prepare('INSERT INTO chat_files (message_id, channel_id, who, name, size, image, stored, created_at) VALUES (NULL,?,?,?,?,?,?,?)')
      .run(c.id, req.user.who, name, size, mediaType(head), stored, now());
    res.status(201).json({ file: shapeFile(db.prepare('SELECT * FROM chat_files WHERE id = ?').get(info.lastInsertRowid)) });
  });
  req.pipe(out);
});

router.get('/files/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM chat_files WHERE id = ?').get(idOf(req.params.id));
  const c = f ? findChannel(f.channel_id) : null;
  // A file nobody sent yet can only be fetched by whoever uploaded it.
  if (!f || !canSee(req.user, c) || (!f.message_id && f.who !== req.user.who)) return res.status(404).json({ error: 'No such file.' });
  const full = path.join(UPLOADS, f.stored);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'That file is no longer on the server.' });

  const inline = !!f.image && !('download' in req.query);
  res.setHeader('Content-Type', inline ? f.image : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Accept-Ranges', 'bytes');
  /* A player asks for a video a piece at a time (and an iPhone will not play
     one at all unless the server can answer that way). */
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.get('range') || ''));
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, f.size - Number(range[2]));
    let end = range[1] && range[2] ? Math.min(Number(range[2]), f.size - 1) : f.size - 1;
    if (!(start <= end) || start >= f.size) { res.setHeader('Content-Range', `bytes */${f.size}`); return res.status(416).end(); }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${f.size}`);
    res.setHeader('Content-Length', String(end - start + 1));
    return fs.createReadStream(full, { start, end }).on('error', () => res.destroy()).pipe(res);
  }
  res.setHeader('Content-Length', String(f.size));
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
});

/* The files on each of these messages. */
function addFiles(rows) {
  if (!rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const by = new Map();
  for (const f of db.prepare(`SELECT * FROM chat_files WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids)) {
    if (!by.has(f.message_id)) by.set(f.message_id, []);
    by.get(f.message_id).push(shapeFile(f));
  }
  for (const r of rows) r.files = by.get(r.id) || [];
  return rows;
}

/* The reactions on each of these messages: [{ emoji, count, mine, names }]. */
function addReactions(rows, user) {
  if (!rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const by = new Map();
  for (const x of db.prepare(`SELECT * FROM chat_reactions WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at`).all(...ids)) {
    if (!by.has(x.message_id)) by.set(x.message_id, new Map());
    const m = by.get(x.message_id);
    if (!m.has(x.emoji)) m.set(x.emoji, { emoji: x.emoji, count: 0, mine: false, names: [] });
    const r = m.get(x.emoji);
    r.count += 1; r.names.push(nameNow(x.who, x.name)); if (x.who === user.who) r.mine = true;
  }
  for (const r of rows) r.reactions = by.has(r.id) ? Array.from(by.get(r.id).values()) : [];
  return rows;
}

/* Who is writing in a chat this moment. In memory only. */
const typing = new Map();   // channel id -> Map(who -> { name, at })
function typingIn(channelId, exceptWho) {
  const m = typing.get(channelId);
  if (!m) return [];
  /* Only while they are really typing: a page that is typing says so about
     every second and a half, and says when it stops; somebody silent for
     three and a half seconds has stopped, whatever their page said last. */
  const cutoff = Date.now() - 3500;
  for (const [who, t] of m) if (t.at < cutoff) m.delete(who);
  return Array.from(m.entries()).filter(([who]) => who !== exceptWho).map(([, t]) => t.name);
}
const touch = (id) => db.prepare('UPDATE chat_messages SET changed_at = ? WHERE id = ?').run(now(), id);

/* Reading and saving a chat's own permissions: for whoever manages chats. */
router.get('/channels/:id/overrides', manage, (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'chat') return res.status(404).json({ error: 'No such chat.' });
  const by = new Map();
  for (const r of db.prepare('SELECT * FROM chat_overrides WHERE channel_id = ?').all(c.id)) {
    const k = `${r.kind}:${r.ref}`;
    if (!by.has(k)) by.set(k, { kind: r.kind, ref: r.ref, perms: {} });
    by.get(k).perms[r.perm] = r.value;
  }
  res.json({
    perms: CHAT_PERMS.map(({ key, label, note }) => ({ key, label, note })),
    subjects: Array.from(by.values()),
    roles: db.prepare("SELECT key, name, color FROM roles WHERE key NOT IN ('owner', 'member') ORDER BY rank DESC").all(),
    staff: db.prepare('SELECT * FROM staff ORDER BY name').all().map((s) => {
      const v = A.staffViewer(s);
      return { id: s.id, name: s.name, color: v.color, avatar: A.avatarUrl(s), unaffected: v.is_owner || can(v, 'chat.manage'), disabled: !!s.disabled };
    }),
  });
});

router.put('/channels/:id/overrides', manage, (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'chat') return res.status(404).json({ error: 'No such chat.' });
  const input = Array.isArray((req.body || {}).subjects) ? req.body.subjects.slice(0, 80) : null;
  if (!input) return bad(res, 'Nothing to save.');
  const knownRoles = new Map(db.prepare("SELECT key, name FROM roles WHERE key NOT IN ('owner', 'member')").all().map((r) => [r.key, r.name]));
  const knownStaff = new Map(db.prepare('SELECT id, name FROM staff').all().map((s) => [String(s.id), s.name]));
  const rows = [];
  for (const sub of input) {
    const kind = sub && sub.kind === 'staff' ? 'staff' : 'role';
    const ref = String((sub && sub.ref) || '');
    const name = kind === 'staff' ? knownStaff.get(ref) : knownRoles.get(ref);
    if (!name) continue;
    for (const [perm, value] of Object.entries((sub && sub.perms) || {})) {
      if (CHAT_PERM[perm] && (value === 'allow' || value === 'deny')) rows.push({ kind, ref, perm, value, name });
    }
  }
  const before = db.prepare('SELECT * FROM chat_overrides WHERE channel_id = ?').all(c.id);
  db.transaction(() => {
    db.prepare('DELETE FROM chat_overrides WHERE channel_id = ?').run(c.id);
    const add = db.prepare('INSERT OR REPLACE INTO chat_overrides (channel_id, kind, ref, perm, value) VALUES (?,?,?,?,?)');
    for (const r of rows) add.run(c.id, r.kind, r.ref, r.perm, r.value);
  })();
  const key = (r) => `${r.kind}:${r.ref}:${r.perm}:${r.value}`;
  const had = new Set(before.map(key)), has = new Set(rows.map(key));
  const nameOf = (r) => (r.kind === 'staff' ? knownStaff.get(r.ref) : knownRoles.get(r.ref)) || 'somebody';
  const say = (r) => `${nameOf(r)}: ${r.value === 'allow' ? 'allowed' : 'denied'} “${CHAT_PERM[r.perm].label}”`;
  const added = rows.filter((r) => !had.has(key(r))).map(say), removed = before.filter((r) => !has.has(key(r))).map((r) => `${say(r)} removed`);
  if (added.length || removed.length) log(req.user, 'chat.channel_updated', `#${c.name} permissions — ${[...added, ...removed].slice(0, 12).join('; ')}${added.length + removed.length > 12 ? '; and more' : ''}`, req);
  res.json({ ok: true, count: rows.length });
});

/* ---------------------- direct messages and group chats ----------------------
   Both are chats that only the people in them can see. A direct message has
   exactly two people and every message in it notifies the other one. A group
   has whoever its starter put in it, and notifies only who is @-ed. */

const chatStaff = (id) => {
  const s = db.prepare('SELECT * FROM staff WHERE id = ? AND disabled = 0').get(Number(id));
  return s && can(A.staffViewer(s), 'chat.use') ? s : null;
};

router.post('/dm', A.requirePerm('chat.dm'), (req, res) => {
  if (!req.user.staff_id) return bad(res, 'Direct messages are between members of staff.');
  const other = chatStaff(idOf((req.body || {}).staffId));
  if (!other) return bad(res, 'That person cannot be messaged.');
  if (other.id === req.user.staff_id) return bad(res, 'That is you.');
  const key = [req.user.staff_id, other.id].sort((a, b) => a - b).join(':');
  let c = db.prepare("SELECT * FROM chat_channels WHERE kind = 'dm' AND dm_key = ?").get(key);
  if (!c) {
    const id = db.transaction(() => {
      const info = db.prepare("INSERT INTO chat_channels (name, topic, private, sort, created_at, created_by, kind, dm_key, owner_who) VALUES (?, '', 1, 0, ?, ?, 'dm', ?, ?)")
        .run(`dm:${key}`, now(), req.user.display_name, key, req.user.who);
      const add = db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?, 'staff', ?)");
      add.run(info.lastInsertRowid, String(req.user.staff_id)); add.run(info.lastInsertRowid, String(other.id));
      return info.lastInsertRowid;
    })();
    c = findChannel(id);
  }
  db.prepare('DELETE FROM chat_closed WHERE channel_id = ? AND who = ?').run(c.id, req.user.who);   // opening it puts it back on the list
  res.status(201).json({ channel: shapeChannel(c, req.user) });
});

/* Close: off my own list, nothing is deleted, the other person sees no
   difference. It comes back when either of us writes in it or I open it. */
router.post('/dm/:id/close', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'dm' || !canSee(req.user, c)) return res.status(404).json({ error: 'No such direct message.' });
  const newest = db.prepare('SELECT MAX(id) AS id FROM chat_messages WHERE channel_id = ?').get(c.id).id || 0;
  db.prepare('INSERT INTO chat_closed (channel_id, who, last_id) VALUES (?, ?, ?) ON CONFLICT(channel_id, who) DO UPDATE SET last_id = excluded.last_id').run(c.id, req.user.who, newest);
  res.json({ ok: true });
});

/* Delete: the conversation, its messages and its files go, for both people. */
router.delete('/dm/:id', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'dm' || !canSee(req.user, c)) return res.status(404).json({ error: 'No such direct message.' });
  const n = db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ?').get(c.id).n;
  const other = shapeChannel(c, req.user).other;
  dropFiles(db.prepare('SELECT * FROM chat_files WHERE channel_id = ?').all(c.id));
  db.prepare('DELETE FROM chat_channels WHERE id = ?').run(c.id);
  log(req.user, 'chat.channel_deleted', `the direct messages with ${other ? other.name : 'somebody'} (${n} message${n === 1 ? '' : 's'})`, req);
  res.json({ ok: true });
});

function groupBody(b, user, res) {
  const name = clean(b.name, 40).replace(/\s+/g, ' ');
  const ids = Array.from(new Set((Array.isArray(b.staff) ? b.staff : []).map(idOf).filter((n) => n > 0 && n !== user.staff_id)));
  const people = ids.map(chatStaff).filter(Boolean);
  if (!people.length) { bad(res, 'Add at least one other person.'); return null; }
  if (people.length > 24) { bad(res, 'A group holds up to 25 people.'); return null; }
  return { name: name || [user.display_name, ...people.map((p) => p.name)].join(', ').slice(0, 40), people };
}

router.post('/groups', A.requirePerm('chat.group'), (req, res) => {
  if (!req.user.staff_id) return bad(res, 'Group chats are between members of staff.');
  const data = groupBody(req.body || {}, req.user, res);
  if (!data) return;
  const id = db.transaction(() => {
    const info = db.prepare("INSERT INTO chat_channels (name, topic, private, sort, created_at, created_by, kind, owner_who) VALUES (?, '', 1, 0, ?, ?, 'group', ?)")
      .run(data.name, now(), req.user.display_name, req.user.who);
    const add = db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?, 'staff', ?)");
    add.run(info.lastInsertRowid, String(req.user.staff_id));
    for (const p of data.people) add.run(info.lastInsertRowid, String(p.id));
    return info.lastInsertRowid;
  })();
  res.status(201).json({ channel: shapeChannel(findChannel(id), req.user) });
});

/* The person who started a group renames it and chooses who is in it. */
router.patch('/groups/:id', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'group' || !canSee(req.user, c)) return res.status(404).json({ error: 'No such group.' });
  if (c.owner_who !== req.user.who) return res.status(403).json({ error: 'Only the person who started the group can change it.' });
  const data = groupBody({ name: (req.body || {}).name === undefined ? c.name : req.body.name, staff: (req.body || {}).staff }, req.user, res);
  if (!data) return;
  db.transaction(() => {
    db.prepare('UPDATE chat_channels SET name = ? WHERE id = ?').run(data.name, c.id);
    db.prepare('DELETE FROM chat_members WHERE channel_id = ?').run(c.id);
    const add = db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?, 'staff', ?)");
    add.run(c.id, String(req.user.staff_id));
    for (const p of data.people) add.run(c.id, String(p.id));
  })();
  res.json({ channel: shapeChannel(findChannel(c.id), req.user) });
});

/* ------------------------- who is in one chat -------------------------
   The members of the open chat, for the list at its side, with Invite and
   Remove for whoever may do them:
     a group     its starter adds and removes people
     a chat      somebody who manages chats does. A private chat's people are
                 the ones added to it; an open chat is everybody who can see
                 it, so removing somebody there (or somebody who is in through
                 a role) hides this one chat from that one person. */
const staffMember = (id) => db.prepare('SELECT * FROM staff WHERE id = ? AND disabled = 0').get(Number(id));
const mayRun = (user, c) => (c.kind === 'group' ? c.owner_who === user.who : (c.kind || 'chat') === 'chat' ? can(user, 'chat.manage') : false);
function chatPeople(c) {
  const everyone = db.prepare('SELECT * FROM staff WHERE disabled = 0 ORDER BY name').all();
  if (c.kind === 'thread') {
    const ids = new Set(membersOf(c.id).filter((m) => m.kind === 'staff').map((m) => Number(m.ref)));
    const p = parentOf(c);
    /* Who can be invited: anybody who sees the chat it is in and may see threads. Inviting somebody who was kicked lets them back in. */
    const fits = (s) => { const v = A.staffViewer(s); return can(v, 'chat.use') && !!p && canSee(v, p) && (v.is_owner || chanCan(v, p, 'threads')); };
    return { inside: everyone.filter((s) => ids.has(s.id)), outside: everyone.filter((s) => !ids.has(s.id) && fits(s)) };
  }
  if (c.kind === 'dm' || c.kind === 'group') {
    const ids = new Set(membersOf(c.id).filter((m) => m.kind === 'staff').map((m) => Number(m.ref)));
    return { inside: everyone.filter((s) => ids.has(s.id)), outside: c.kind === 'group' ? everyone.filter((s) => !ids.has(s.id) && can(A.staffViewer(s), 'chat.use')) : [] };
  }
  const usable = everyone.filter((s) => can(A.staffViewer(s), 'chat.use'));
  return { inside: usable.filter((s) => canSee(A.staffViewer(s), c)), outside: usable.filter((s) => !canSee(A.staffViewer(s), c)) };
}
const shapePerson = (s, c) => {
  const v = A.staffViewer(s);
  const g = require('../titles').memberGroup(A.rolesOfStaff(s), { title: v.title, key: v.title_key, order: v.title_order });
  return { id: s.id, name: s.name, title: g.title, titleKey: g.key, order: g.order, color: v.color, avatar: A.avatarUrl(s), status: s.status || '', about: s.about || '',
           roles: v.roles.map((r) => ({ name: r.name, color: r.color })), presence: require('../presence').statusOf(v.who), starter: (c.kind === 'group' || c.kind === 'thread') && c.owner_who === v.who };
};
router.get('/channels/:id/members', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || !canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  const { inside, outside } = chatPeople(c);
  const run = isThread(c) ? threadCan(req.user, c, 'invite') : mayRun(req.user, c);
  res.json({
    kind: c.kind || 'chat', private: !!c.private,
    members: inside.map((s) => shapePerson(s, c)),
    can: { invite: run && outside.length > 0, remove: isThread(c) ? threadCan(req.user, c, 'kick') : run },
    invitable: run ? outside.map((s) => ({ id: s.id, name: s.name, color: A.staffViewer(s).color, avatar: A.avatarUrl(s), title: A.staffViewer(s).title })) : [],
  });
});
router.post('/channels/:id/members', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || !canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  if (isThread(c)) return inviteToThread(req, res, c);
  if (!mayRun(req.user, c)) return res.status(403).json({ error: c.kind === 'group' ? 'Only the person who started the group can add people.' : 'You are not allowed to add people to this chat.' });
  const s = staffMember(idOf((req.body || {}).staffId));
  if (!s || !can(A.staffViewer(s), 'chat.use')) return bad(res, 'That person cannot be added.');
  if (c.kind === 'group') {
    if (membersOf(c.id).length >= 25) return bad(res, 'A group holds up to 25 people.');
    db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?, 'staff', ?)").run(c.id, String(s.id));
  } else {
    db.prepare("DELETE FROM chat_overrides WHERE channel_id = ? AND kind = 'staff' AND ref = ? AND perm = 'view' AND value = 'deny'").run(c.id, String(s.id));
    if (!canSee(A.staffViewer(s), c)) db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?, 'staff', ?)").run(c.id, String(s.id));
    log(req.user, 'chat.channel_updated', `#${c.name} — added ${s.name}`, req);
  }
  res.json({ ok: true });
});
router.delete('/channels/:id/members/:staffId', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || !canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  if (isThread(c)) return kickFromThread(req, res, c);
  if (!mayRun(req.user, c)) return res.status(403).json({ error: c.kind === 'group' ? 'Only the person who started the group can remove people.' : 'You are not allowed to remove people from this chat.' });
  const s = staffMember(idOf(req.params.staffId));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.id === req.user.staff_id) return bad(res, c.kind === 'group' ? 'To leave the group yourself, use Leave.' : 'You cannot remove yourself.');
  if (c.kind === 'group') {
    db.prepare("DELETE FROM chat_members WHERE channel_id = ? AND kind = 'staff' AND ref = ?").run(c.id, String(s.id));
  } else {
    const v = A.staffViewer(s);
    if (v.is_owner || can(v, 'chat.manage')) return bad(res, `${s.name} manages chats, so they see every chat and cannot be removed from one.`);
    db.prepare("DELETE FROM chat_members WHERE channel_id = ? AND kind = 'staff' AND ref = ?").run(c.id, String(s.id));
    // Still in, through a role or because the chat is open: this one chat is hidden from this one person.
    if (canSee(v, c)) db.prepare("INSERT OR REPLACE INTO chat_overrides (channel_id, kind, ref, perm, value) VALUES (?, 'staff', ?, 'view', 'deny')").run(c.id, String(s.id));
    log(req.user, 'chat.channel_updated', `#${c.name} — removed ${s.name}`, req);
  }
  res.json({ ok: true });
});

/* Anybody can walk out of a group. When the last person does, it is deleted;
   when its starter does, the longest-standing member takes it over. */
router.post('/groups/:id/leave', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'group' || !canSee(req.user, c)) return res.status(404).json({ error: 'No such group.' });
  db.prepare("DELETE FROM chat_members WHERE channel_id = ? AND kind = 'staff' AND ref = ?").run(c.id, String(req.user.staff_id));
  const left = membersOf(c.id);
  if (!left.length) {
    dropFiles(db.prepare('SELECT * FROM chat_files WHERE channel_id = ?').all(c.id));
    db.prepare('DELETE FROM chat_channels WHERE id = ?').run(c.id);
  } else if (c.owner_who === req.user.who) {
    db.prepare('UPDATE chat_channels SET owner_who = ? WHERE id = ?').run(`staff:${left[0].ref}`, c.id);
  }
  res.json({ ok: true });
});

/* ------------------------------ thread routes ------------------------------ */
const findThread = (id) => { const t = findChannel(id); return isThread(t) ? t : null; };
/* The message a thread hangs from -- the one it was started on, or the line
   announcing it -- is marked changed so open pages redraw its chip. */
function touchThread(t) {
  const stamp = now();
  if (t.root_message_id) db.prepare('UPDATE chat_messages SET changed_at = ? WHERE id = ?').run(stamp, t.root_message_id);
  db.prepare('UPDATE chat_messages SET changed_at = ? WHERE channel_id = ? AND body = ?').run(stamp, t.parent_id, `<thread:${t.id}>`);
}
/* A line in the thread saying what was done, written as the person who did it. */
function threadNote(t, user, body, mentions = []) {
  const info = db.prepare('INSERT INTO chat_messages (channel_id, who, author, role_name, body, created_at) VALUES (?,?,?,?,?,?)')
    .run(t.id, user.who, user.display_name, user.role_name, body, now());
  savePings(info.lastInsertRowid, mentions);
  db.prepare(`INSERT INTO chat_reads (channel_id, who, last_id) VALUES (?,?,?) ON CONFLICT(channel_id, who) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`).run(t.id, user.who, info.lastInsertRowid);
  if (mentions.length) { try { pushMessage(t, info.lastInsertRowid, user, body, mentions, ''); } catch { /* never worth failing over */ } }
  touchThread(t);
}
const threadName = (v) => clean(v, 60).replace(/\s+/g, ' ').replace(/[<>]/g, '');
const shapeThreadRow = (t, user) => ({ id: t.id, name: t.name, ...threadInfo(t, user) });

/* Every thread in a chat that this person can open: the open ones, then the closed. */
router.get('/channels/:id/threads', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'chat' || !canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  if (!chanCan(req.user, c, 'threads')) return res.status(403).json({ error: 'You cannot see threads in this chat.' });
  const all = db.prepare("SELECT * FROM chat_channels WHERE kind = 'thread' AND parent_id = ? ORDER BY archived, id DESC LIMIT 400").all(c.id).filter((t) => canSee(req.user, t));
  res.json({ threads: all.map((t) => shapeThreadRow(t, req.user)),
    can: { create: chanCan(req.user, c, 'thread_create'), private: chanCan(req.user, c, 'thread_private') } });
});

/* Start one: { name, private, messageId, staff: [ids to invite] }. */
router.post('/channels/:id/threads', (req, res) => {
  const c = findChannel(req.params.id);
  if (!c || c.kind !== 'chat' || !canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  if (!req.user.staff_id) return bad(res, 'Threads are started by members of staff.');
  if (!chanCan(req.user, c, 'threads') || !chanCan(req.user, c, 'thread_create')) return res.status(403).json({ error: 'You cannot start threads in this chat.' });
  { const m = muteOf(req.user); if (m) return res.status(403).json({ error: mutedSay(m) }); }
  const b = req.body || {};
  const priv = b.private ? 1 : 0;
  if (priv && !chanCan(req.user, c, 'thread_private')) return res.status(403).json({ error: 'You cannot start private threads in this chat.' });
  const name = threadName(b.name);
  if (!name) return bad(res, 'Give the thread a name.', 'name');
  let root = idOf(b.messageId);
  if (root >= 0) {
    const m = db.prepare('SELECT id, body FROM chat_messages WHERE id = ? AND channel_id = ?').get(root, c.id);
    if (!m) return bad(res, 'That message is not in this chat any more.');
    if (/^<thread:\d+>$/.test(m.body)) return bad(res, 'That line already is a thread.');
    const had = db.prepare("SELECT * FROM chat_channels WHERE kind = 'thread' AND root_message_id = ?").get(root);
    if (had) return canSee(req.user, had) ? res.json({ channel: shapeChannel(had, req.user), existed: true }) : bad(res, 'That message already has a thread.');
  } else root = -1;
  if (db.prepare("SELECT COUNT(*) AS n FROM chat_channels WHERE kind = 'thread' AND parent_id = ? AND archived = 0").get(c.id).n >= 200) return bad(res, 'This chat has 200 open threads. Close some first.');
  if (!A.allowWithin(`thread:${req.user.who}`, 10, 5)) return res.status(429).json({ error: 'That is a lot of threads. Wait a few minutes.' });

  const id = db.transaction(() => {
    const info = db.prepare("INSERT INTO chat_channels (name, topic, private, sort, created_at, created_by, kind, owner_who, parent_id, root_message_id) VALUES (?, '', ?, 0, ?, ?, 'thread', ?, ?, ?)")
      .run(name, priv, now(), req.user.display_name, req.user.who, c.id, root >= 0 ? root : null);
    db.prepare("INSERT OR IGNORE INTO chat_members (channel_id, kind, ref) VALUES (?, 'staff', ?)").run(info.lastInsertRowid, String(req.user.staff_id));
    return info.lastInsertRowid;
  })();
  const t = findChannel(id);
  /* An open thread that hangs from no message is announced in the chat, so people can find it. */
  if (!priv && root < 0) {
    const line = db.prepare('INSERT INTO chat_messages (channel_id, who, author, role_name, body, created_at) VALUES (?,?,?,?,?,?)').run(c.id, req.user.who, req.user.display_name, req.user.role_name, `<thread:${id}>`, now());
    db.prepare(`INSERT INTO chat_reads (channel_id, who, last_id) VALUES (?,?,?) ON CONFLICT(channel_id, who) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`).run(c.id, req.user.who, line.lastInsertRowid);
  }
  /* The people chosen at the start. */
  const invited = [];
  if (Array.isArray(b.staff) && threadCan(req.user, t, 'invite')) {
    const { outside } = chatPeople(t);
    for (const sid of Array.from(new Set(b.staff.map(idOf))).slice(0, 50)) {
      const s = outside.find((x) => x.id === sid);
      if (s) { joinThread(t, s.id); invited.push(s); }
    }
    if (invited.length) threadNote(t, req.user, `added ${invited.map((s) => `<@s:${s.id}>`).join(', ')} to the thread.`, invited.map((s) => ({ kind: 'staff', ref: String(s.id) })));
  }
  touchThread(t);
  log(req.user, 'chat.thread_created', `“${name}” in #${c.name}${priv ? ' (private)' : ''}${invited.length ? ` — invited ${invited.map((s) => s.name).join(', ')}` : ''}`, req);
  res.status(201).json({ channel: shapeChannel(t, req.user) });
});

/* One thread, for opening it from a link or the list of threads. */
router.get('/threads/:id', (req, res) => {
  const t = findThread(req.params.id);
  if (!t || !canSee(req.user, t)) return res.status(404).json({ error: 'No such thread.' });
  res.json({ channel: shapeChannel(t, req.user) });
});

/* Rename, private or open, lock, close: each needs its own permission. */
router.patch('/threads/:id', (req, res) => {
  const t = findThread(req.params.id);
  if (!t || !canSee(req.user, t)) return res.status(404).json({ error: 'No such thread.' });
  const b = req.body || {}, p = parentOf(t), did = [], said = [];
  const no = (what) => res.status(403).json({ error: `You are not allowed to ${what} this thread.` });
  let name = t.name, priv = t.private, locked = t.locked, archived = t.archived;
  if (b.name !== undefined && threadName(b.name) !== t.name) {
    if (!threadCan(req.user, t, 'rename')) return no('rename');
    name = threadName(b.name);
    if (!name) return bad(res, 'Give the thread a name.', 'name');
    did.push(`renamed “${t.name}” → “${name}”`); said.push(`renamed the thread to “${name}”`);
  }
  if (b.private !== undefined && !!b.private !== !!t.private) {
    if (!threadCan(req.user, t, 'rename')) return no('change who sees');
    if (b.private && !chanCan(req.user, p, 'thread_private')) return res.status(403).json({ error: 'You cannot make private threads in this chat.' });
    priv = b.private ? 1 : 0; did.push(priv ? 'made private' : 'opened to everybody in the chat'); said.push(priv ? 'made the thread private' : 'opened the thread to everybody in the chat');
  }
  if (b.locked !== undefined && !!b.locked !== !!t.locked) {
    if (!threadCan(req.user, t, 'lock')) return no(b.locked ? 'lock' : 'unlock');
    locked = b.locked ? 1 : 0; did.push(locked ? 'locked' : 'unlocked'); said.push(`${locked ? 'locked' : 'unlocked'} the thread`);
  }
  if (b.archived !== undefined && !!b.archived !== !!t.archived) {
    if (!threadCan(req.user, t, 'close')) return no(b.archived ? 'close' : 'reopen');
    /* A locked thread that was closed stays closed for everybody but who may lock. */
    if (!b.archived && t.locked && !threadCan(req.user, t, 'lock')) return no('reopen');
    archived = b.archived ? 1 : 0; did.push(archived ? 'closed' : 'reopened'); said.push(`${archived ? 'closed' : 'reopened'} the thread`);
  }
  if (!did.length) return res.json({ channel: shapeChannel(t, req.user) });
  db.prepare('UPDATE chat_channels SET name = ?, private = ?, locked = ?, archived = ? WHERE id = ?').run(name, priv, locked, archived, t.id);
  const after = findChannel(t.id);
  threadNote(after, req.user, `${said.join(', ')}.`);
  log(req.user, 'chat.thread_updated', `“${name}” in #${p ? p.name : 'chat'} — ${did.join('; ')}`, req);
  res.json({ channel: shapeChannel(after, req.user) });
});

router.delete('/threads/:id', (req, res) => {
  const t = findThread(req.params.id);
  if (!t || !canSee(req.user, t)) return res.status(404).json({ error: 'No such thread.' });
  if (!threadCan(req.user, t, 'delete')) return res.status(403).json({ error: 'You are not allowed to delete threads here.' });
  const p = parentOf(t);
  const n = db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ?').get(t.id).n;
  dropFiles(db.prepare('SELECT * FROM chat_files WHERE channel_id = ?').all(t.id));
  if (t.root_message_id) db.prepare('UPDATE chat_messages SET changed_at = ? WHERE id = ?').run(now(), t.root_message_id);
  db.prepare('DELETE FROM chat_messages WHERE channel_id = ? AND body = ?').run(t.parent_id, `<thread:${t.id}>`);
  db.prepare('DELETE FROM chat_channels WHERE id = ?').run(t.id);
  log(req.user, 'chat.thread_deleted', `“${t.name}” in #${p ? p.name : 'chat'} and its ${n} message${n === 1 ? '' : 's'}`, req);
  res.json({ ok: true });
});

/* Join an open thread (or one you can see); leave any. */
router.post('/threads/:id/join', (req, res) => {
  const t = findThread(req.params.id);
  if (!t || !canSee(req.user, t)) return res.status(404).json({ error: 'No such thread.' });
  if (!req.user.staff_id) return bad(res, 'Only members of staff join threads.');
  joinThread(t, req.user.staff_id);
  res.json({ channel: shapeChannel(t, req.user) });
});
router.post('/threads/:id/leave', (req, res) => {
  const t = findThread(req.params.id);
  if (!t || !canSee(req.user, t)) return res.status(404).json({ error: 'No such thread.' });
  db.prepare("DELETE FROM chat_members WHERE channel_id = ? AND kind = 'staff' AND ref = ?").run(t.id, String(req.user.staff_id || 0));
  res.json({ ok: true, gone: !canSee(req.user, t) });
});

/* Invite: into the thread, told about it with a ping, and let back in if they had been kicked. */
function inviteToThread(req, res, t) {
  if (!threadCan(req.user, t, 'invite')) return res.status(403).json({ error: 'You are not allowed to invite people to this thread.' });
  const s = chatPeople(t).outside.find((x) => x.id === idOf((req.body || {}).staffId));
  if (!s) return bad(res, 'That person cannot be added: they are in it already, or they cannot see this chat or its threads.');
  if (membersOf(t.id).length >= 100) return bad(res, 'A thread holds up to 100 people.');
  db.prepare('DELETE FROM chat_thread_kicks WHERE channel_id = ? AND staff_id = ?').run(t.id, s.id);
  joinThread(t, s.id);
  threadNote(t, req.user, `added <@s:${s.id}> to the thread.`, [{ kind: 'staff', ref: String(s.id) }]);
  log(req.user, 'chat.thread_updated', `“${t.name}” in #${(parentOf(t) || {}).name || 'chat'} — invited ${s.name}`, req);
  res.json({ ok: true });
}
/* Kick: out of the thread, and it stays shut to them until somebody invites them back. */
function kickFromThread(req, res, t) {
  if (!threadCan(req.user, t, 'kick')) return res.status(403).json({ error: 'You are not allowed to kick people from this thread.' });
  const s = staffMember(idOf(req.params.staffId));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.id === req.user.staff_id) return bad(res, 'To leave the thread yourself, use Leave thread.');
  const v = A.staffViewer(s);
  if (v.is_owner) return bad(res, 'The owner cannot be kicked from a thread.');
  /* Somebody running only their own thread cannot kick a person who is allowed to kick in every thread. */
  if (!chanCan(req.user, parentOf(t), 'thread_kick') && chanCan(v, parentOf(t), 'thread_kick')) return bad(res, `${s.name} can kick people from any thread, so the thread’s starter cannot kick them.`);
  db.prepare("DELETE FROM chat_members WHERE channel_id = ? AND kind = 'staff' AND ref = ?").run(t.id, String(s.id));
  db.prepare('INSERT OR REPLACE INTO chat_thread_kicks (channel_id, staff_id, kicked_by, kicked_at) VALUES (?,?,?,?)').run(t.id, s.id, req.user.display_name, now());
  threadNote(t, req.user, `kicked ${s.name} from the thread.`);
  log(req.user, 'chat.thread_updated', `“${t.name}” in #${(parentOf(t) || {}).name || 'chat'} — kicked ${s.name}`, req);
  res.json({ ok: true });
}

/* A message as the page gets it. A reply carries who and what it answers, as
   they are now; if that message has since been deleted, `replyGone` says so. */
const COLS = `m.id, m.who, m.author, m.role_name AS roleName, m.body, m.created_at AS createdAt,
              m.edited_at AS editedAt, m.pinned_at AS pinnedAt, m.pinned_by AS pinnedBy, m.reply_to AS replyTo, o.author AS replyAuthor, o.who AS replyWho, substr(o.body, 1, 200) AS replyBody`;
const FROM = 'FROM chat_messages m LEFT JOIN chat_messages o ON o.id = m.reply_to AND o.channel_id = m.channel_id';

/* Which of these ping the reader, so the page can mark them. */
/* Who somebody is today. A message keeps the name and role its writer had
   when it was sent, so that it still reads right if their staff ID is later
   deleted; while the staff ID exists, the page is given their name and top
   role as they are now. Renaming yourself therefore renames every message
   you ever sent, everywhere it is shown. */
function people() {
  const seen = new Map();
  return (who) => {
    const m = /^staff:(\d+)$/.exec(String(who || ''));
    if (!m) return null;
    if (!seen.has(m[1])) {
      const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(m[1]));
      const top = s ? A.rolesOfStaff(s)[0] : null;
      seen.set(m[1], s ? { name: s.name, role: top ? top.name : '' } : null);
    }
    return seen.get(m[1]);
  };
}
const nameNow = (who, kept) => { const p = people()(who); return p ? p.name : kept; };

function markPings(rows, user) {
  if (!rows.length) return rows;
  const lookup = people();
  for (const r of rows) {
    if (!r) continue;
    const p = lookup(r.who);
    if (p) { r.author = p.name; if (p.role) r.roleName = p.role; }
    const q = r.replyWho && r.replyAuthor !== null ? lookup(r.replyWho) : null;
    if (q) r.replyAuthor = q.name;
  }
  const ids = rows.map((r) => r.id);
  const mine = new Set(db.prepare(`SELECT DISTINCT x.message_id AS id FROM chat_mentions x
    WHERE x.message_id IN (${ids.map(() => '?').join(',')}) AND ${pingsMe(user)}`).all(...ids, ...pingArgs(user)).map((r) => r.id));
  const selfNamed = user.staff_id ? new Set(db.prepare(`SELECT message_id AS id FROM chat_mentions WHERE kind = 'staff' AND ref = ? AND message_id IN (${ids.map(() => '?').join(',')})`).all(String(user.staff_id), ...ids).map((r) => r.id)) : new Set();
  for (const r of rows) {
    // A ping of you by somebody else -- or by yourself, if you named yourself.
    r.pingsMe = mine.has(r.id) && (r.who !== user.who || selfNamed.has(r.id));
    r.replyGone = !!r.replyTo && r.replyAuthor === null;
  }
  return addThreads(addReactions(addFiles(rows), user), user);
}

/* The thread hanging off a message -- one started from it, or the line that
   announces a new thread -- for the chip under it. Only for who can open it. */
function addThreads(rows, user) {
  const live = rows.filter(Boolean);
  if (!live.length) return rows;
  const ids = live.map((r) => r.id);
  const by = new Map(db.prepare(`SELECT * FROM chat_channels WHERE kind = 'thread' AND root_message_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((t) => [t.root_message_id, t]));
  for (const r of live) {
    const said = /^<thread:(\d+)>$/.exec(r.body || '');
    const t = said ? db.prepare("SELECT * FROM chat_channels WHERE id = ? AND kind = 'thread'").get(Number(said[1])) : by.get(r.id);
    if (said) r.threadNote = true;
    if (!t || !canSee(user, t)) continue;
    const last = db.prepare('SELECT who, author, created_at FROM chat_messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(t.id);
    r.thread = { id: t.id, name: t.name, private: !!t.private, locked: !!t.locked, archived: !!t.archived,
      count: db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ?').get(t.id).n,
      lastAt: last ? last.created_at : null, lastBy: last ? nameNow(last.who, last.author) : null };
  }
  return rows;
}

/* ?after=<id> for what is new; without it, the latest 80. ?before=<id> pages
   back through older ones. ?edited=<stamp from the last answer> also returns
   messages changed since then, so an edit shows up for everybody. */
router.get('/channels/:id/messages', (req, res) => {
  const c = findChannel(req.params.id);
  if (!canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });

  const stamp = now();
  const after = idOf(req.query.after), before = idOf(req.query.before);
  if (before >= 0 && !chanCan(req.user, c, 'history')) return res.status(403).json({ error: 'You cannot read older messages in this chat.' });
  const floor = floorsOf(req.user).hist;   // messages at or before this are not theirs to read
  let rows;
  if (after >= 0) {
    rows = db.prepare(`SELECT ${COLS} ${FROM} WHERE m.channel_id = ? AND m.id > ? ORDER BY m.id LIMIT 200`).all(c.id, Math.max(after, floor));
  } else if (before >= 0) {
    rows = db.prepare(`SELECT ${COLS} ${FROM} WHERE m.channel_id = ? AND m.id < ? AND m.id > ? ORDER BY m.id DESC LIMIT 80`).all(c.id, before, floor).reverse();
  } else {
    rows = db.prepare(`SELECT ${COLS} ${FROM} WHERE m.channel_id = ? AND m.id > ? ORDER BY m.id DESC LIMIT 80`).all(c.id, floor).reverse();
  }

  /* Where this reader had got to, before this request moves it on: the page
     draws its "new" line there. */
  const readRow = db.prepare('SELECT last_id FROM chat_reads WHERE channel_id = ? AND who = ?').get(c.id, req.user.who);
  const lastRead = readRow ? readRow.last_id : 0;
  const more = after < 0 && rows.length ? !!db.prepare('SELECT 1 FROM chat_messages WHERE channel_id = ? AND id < ? AND id > ? LIMIT 1').get(c.id, rows[0].id, floor) : false;

  if (rows.length && !req.user.preview && before < 0) {
    db.prepare(`INSERT INTO chat_reads (channel_id, who, last_id) VALUES (?,?,?)
                ON CONFLICT(channel_id, who) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`)
      .run(c.id, req.user.who, rows[rows.length - 1].id);
  }
  markPings(rows, req.user);

  /* Ids still in the channel, so a deleted message disappears for everyone
     on their next poll without resending the lot. */
  const live = after >= 0
    ? db.prepare('SELECT id FROM chat_messages WHERE channel_id = ? AND id > ? ORDER BY id DESC LIMIT 300').all(c.id, floor).map((r) => r.id)
    : null;

  const since = clean(req.query.edited, 40);
  const edited = after >= 0 && since
    ? markPings(db.prepare(`SELECT ${COLS} ${FROM} WHERE m.channel_id = ? AND m.changed_at > ? AND m.id <= ? AND m.id > ? ORDER BY m.id LIMIT 200`).all(c.id, since, after, floor), req.user)
    : [];

  res.json({ receipts: receipts(c, req.user), messages: rows, live, edited, stamp, lastRead, more, typing: typingIn(c.id, req.user.who), online: Array.from(presence.onlineWho()) });
});

const oneMessage = (id, user) => markPings([db.prepare(`SELECT ${COLS} ${FROM} WHERE m.id = ?`).get(id)], user)[0];

function savePings(messageId, mentions) {
  db.prepare('DELETE FROM chat_mentions WHERE message_id = ?').run(messageId);
  const addPing = db.prepare('INSERT INTO chat_mentions (message_id, kind, ref) VALUES (?,?,?)');
  for (const m of mentions) addPing.run(messageId, m.kind, m.ref);
}

router.post('/channels/:id/messages', (req, res) => {
  const c = findChannel(req.params.id);
  if (!canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  if (!chanCan(req.user, c, 'send')) return res.status(403).json({ error: isThread(c) ? 'You can read threads here but not write in them.' : 'You can read this chat but not write in it.' });
  if (!canWrite(req.user, c)) return res.status(403).json({ error: isThread(c) ? (c.archived ? 'This thread is closed. It has to be reopened before anybody can write in it.' : 'This thread is locked.') : 'This chat is read-only. Only people who manage chats can write here.' });
  { const m = muteOf(req.user); if (m) return res.status(403).json({ error: mutedSay(m) }); }
  const typed = clean((req.body || {}).body, 4000);

  /* Files: uploaded by this person, to this chat, and not sent yet. */
  const wanted = Array.isArray((req.body || {}).files) ? Array.from(new Set(req.body.files.map(idOf).filter((n) => n >= 0))) : [];
  if (wanted.length > MAX_PER_MESSAGE) return bad(res, `At most ${MAX_PER_MESSAGE} files on one message.`);
  const files = wanted.map((id) => db.prepare('SELECT * FROM chat_files WHERE id = ? AND channel_id = ? AND who = ? AND message_id IS NULL').get(id, c.id, req.user.who));
  if (files.some((f) => !f)) return bad(res, 'One of those files did not finish uploading. Attach it again.');

  if (!typed && !files.length) return bad(res, 'Write something first.');
  if (!A.allowWithin(`chat:${req.user.who}`, 40, 1)) return res.status(429).json({ error: 'Slow down a little.' });

  /* A reply has to answer something that is in this same chat. */
  let replyTo = idOf((req.body || {}).replyTo);
  if (replyTo >= 0 && !db.prepare('SELECT 1 FROM chat_messages WHERE id = ? AND channel_id = ?').get(replyTo, c.id)) replyTo = -1;

  if (typing.has(c.id)) typing.get(c.id).delete(req.user.who);
  const { body, mentions } = resolvePings(typed, req.user, c);
  const info = db.prepare('INSERT INTO chat_messages (channel_id, who, author, role_name, body, created_at, reply_to) VALUES (?,?,?,?,?,?,?)')
    .run(c.id, req.user.who, req.user.display_name, req.user.role_name, body, now(), replyTo >= 0 ? replyTo : null);
  /* In a direct message every message is for the other person, @ or not. */
  if (c.kind === 'dm') {
    for (const m of membersOf(c.id)) {
      if (m.kind === 'staff' && m.ref !== String(req.user.staff_id) && !mentions.some((x) => x.kind === 'staff' && x.ref === m.ref)) mentions.push({ kind: 'staff', ref: m.ref });
    }
  }
  savePings(info.lastInsertRowid, mentions);
  /* Writing in a thread joins it, and so does being @-ed in one you can open.
     The message it hangs from is marked changed, so its count moves for everybody. */
  if (isThread(c)) {
    if (req.user.staff_id) joinThread(c, req.user.staff_id);
    for (const m of mentions) {
      if (m.kind !== 'staff') continue;
      const s = db.prepare('SELECT * FROM staff WHERE id = ? AND disabled = 0').get(Number(m.ref));
      if (s && canSee(A.staffViewer(s), c)) joinThread(c, s.id);
    }
    touchThread(c);
  }
  for (const f of files) db.prepare('UPDATE chat_files SET message_id = ? WHERE id = ?').run(info.lastInsertRowid, f.id);
  db.prepare(`INSERT INTO chat_reads (channel_id, who, last_id) VALUES (?,?,?)
              ON CONFLICT(channel_id, who) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`)
    .run(c.id, req.user.who, info.lastInsertRowid);
  try { pushMessage(c, info.lastInsertRowid, req.user, body, mentions, (req.body || {}).fromDevice); } catch { /* a notification that fails must never stop the message */ }
  // Spam, bad words, arguments: checked just after the answer goes out, so sending is never slower.
  { const id = info.lastInsertRowid, user = req.user; setImmediate(() => require('../flags').check(c, id, user)); }
  res.status(201).json({ id: info.lastInsertRowid });
});

/* ------------------------------- muting -------------------------------
   Somebody who manages chats can mute a member of staff they outrank: for a
   while, or until unmuted. Muted, they can still read everything; they cannot
   write, react, send files or start polls. */
const staffRankOf = (s) => { const top = A.rolesOfStaff(s)[0]; return top ? top.rank : 0; };
router.put('/mutes/:staffId', (req, res) => {
  const granted = !can(req.user, 'chat.manage') && !can(req.user, 'staff.mute') && require('../grants').has(req.user, 'mute', idOf(req.params.staffId));
  if (!can(req.user, 'chat.manage') && !can(req.user, 'staff.mute') && !granted) return res.status(403).json({ error: 'Only people who manage chats, or who may mute staff, can mute.' });
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(idOf(req.params.staffId));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.locked || A.staffViewer(s).is_owner) return res.status(403).json({ error: 'The owner cannot be muted.' });
  if (s.id === req.user.staff_id) return bad(res, 'You cannot mute yourself.');
  if (!granted && !A.outranks(req.user, staffRankOf(s))) return res.status(403).json({ error: 'That person is at or above your own level.' });
  const minutes = Number((req.body || {}).minutes);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 365 * 1440) return bad(res, 'Choose how long.');
  const until = minutes ? new Date(Date.now() + minutes * 60e3).toISOString() : null;
  const reason = clean((req.body || {}).reason, 200);
  db.prepare('INSERT INTO chat_mutes (staff_id, until, reason, muted_by, created_at) VALUES (?,?,?,?,?) ON CONFLICT(staff_id) DO UPDATE SET until = excluded.until, reason = excluded.reason, muted_by = excluded.muted_by, created_at = excluded.created_at')
    .run(s.id, until, reason, req.user.display_name, now());
  const span = !minutes ? 'until unmuted' : minutes < 60 ? `for ${minutes} minutes` : minutes < 1440 ? `for ${Math.round(minutes / 60)} hour${minutes === 60 ? '' : 's'}` : `for ${Math.round(minutes / 1440)} day${minutes === 1440 ? '' : 's'}`;
  log(req.user, 'chat.muted', `${s.name} — muted in the staff chat ${span}${reason ? `: ${reason}` : ''}`, req);
  res.json({ ok: true, until });
});
router.delete('/mutes/:staffId', (req, res) => {
  if (!can(req.user, 'chat.manage') && !can(req.user, 'staff.mute') && !require('../grants').has(req.user, 'mute', idOf(req.params.staffId))) return res.status(403).json({ error: 'Only people who manage chats can unmute.' });
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(idOf(req.params.staffId));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (db.prepare('DELETE FROM chat_mutes WHERE staff_id = ?').run(s.id).changes) log(req.user, 'chat.unmuted', `${s.name} — unmuted in the staff chat`, req);
  res.json({ ok: true });
});

/* ------------------------------ polls in a chat ------------------------------
   Anybody who may write in a chat can start a poll there. It is a message
   whose body is <poll:ID>; the poll itself is kept with the site's other
   polls (routes/polls.js), marked as belonging to this chat, so only the
   people who can see the chat can see it or vote. Pages show totals only; each vote is kept in poll_votes. */
router.post('/channels/:id/polls', (req, res) => {
  const c = findChannel(req.params.id);
  if (!canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  { const m = muteOf(req.user); if (m) return res.status(403).json({ error: mutedSay(m) }); }
  if (!maySend(req.user, c)) return res.status(403).json({ error: 'You cannot write in this chat.' });
  const b = req.body || {};
  const question = clean(b.question, 200).replace(/\s+/g, ' ');
  const texts = (Array.isArray(b.options) ? b.options : []).map((x) => clean(x, 100).replace(/\s+/g, ' ')).filter(Boolean);
  if (question.length < 2) return bad(res, 'Write the question.', 'question');
  if (texts.length < 2) return bad(res, 'Give at least two answers.', 'options');
  if (texts.length > 10) return bad(res, 'Ten answers is the most a poll can have.', 'options');
  if (new Set(texts.map((x) => x.toLowerCase())).size !== texts.length) return bad(res, 'Two of the answers are the same.', 'options');
  if (!A.allowWithin(`chatpoll:${req.user.who}`, 10, 10)) return res.status(429).json({ error: 'That is a lot of polls. Wait a few minutes.' });
  const options = texts.map((text, i) => ({ id: `o${i + 1}`, text }));
  const pollId = db.prepare("INSERT INTO polls (question, options, status, show_results, created_by, created_at, channel_id, created_who) VALUES (?, ?, 'open', 'voted', ?, ?, ?, ?)")
    .run(question, JSON.stringify(options), req.user.display_name, now(), c.id, req.user.who).lastInsertRowid;
  const body = `<poll:${pollId}>`;
  const info = db.prepare('INSERT INTO chat_messages (channel_id, who, author, role_name, body, created_at) VALUES (?,?,?,?,?,?)')
    .run(c.id, req.user.who, req.user.display_name, req.user.role_name, body, now());
  db.prepare(`INSERT INTO chat_reads (channel_id, who, last_id) VALUES (?,?,?) ON CONFLICT(channel_id, who) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`).run(c.id, req.user.who, info.lastInsertRowid);
  try { pushMessage(c, info.lastInsertRowid, req.user, body, [], (req.body || {}).fromDevice); } catch { /* never stops the poll */ }
  res.status(201).json({ id: info.lastInsertRowid, poll: pollId });
});
/* Closing a chat poll: whoever started it, or somebody who manages chats. */
router.post('/polls/:id/close', (req, res) => {
  const p = db.prepare('SELECT * FROM polls WHERE id = ? AND channel_id IS NOT NULL').get(idOf(req.params.id));
  const c = p ? findChannel(p.channel_id) : null;
  if (!p || !canSee(req.user, c)) return res.status(404).json({ error: 'No such poll.' });
  if (p.created_who !== req.user.who && !can(req.user, 'chat.manage')) return res.status(403).json({ error: 'Only whoever started the poll can close it.' });
  db.prepare("UPDATE polls SET status = 'closed', closed_at = ? WHERE id = ?").run(now(), p.id);
  res.json({ ok: true });
});

/* ------------------------- who is told about a message -------------------------
   Each person chooses, per chat: every message, only a ping of them, or
   nothing. With no choice made it is every message.

     a ping of you      (your name, a role you hold, @everyone; in a direct
                        message, every message is one) -- told unless you
                        chose "nothing" for that chat
     any other message  told if you chose "every message"
     your own message   your OTHER devices are told (so the phone knows what
                        you sent from the computer), unless you switched that
                        off; the device you sent it from is never told.
                        Naming yourself always tells all your devices.

   Only people signed in somewhere are sent to, so a device somebody has
   signed out of goes quiet. */
const MODES = ['all', 'mentions', 'none'];
const notifyMode = (channelId, who) => { const r = db.prepare('SELECT mode FROM chat_notify WHERE channel_id = ? AND who = ?').get(channelId, who); return r && MODES.includes(r.mode) ? r.mode : 'all'; };

/* -> 'ping' | 'message' | null : should this viewer hear about this message? */
function wants(viewer, staff, c, authorWho, mentions) {
  const named = mentions.some((m) => m.kind === 'staff' && m.ref === String(staff.id));
  const reached = named || mentions.some((m) => m.kind === 'everyone' || (m.kind === 'role' && (viewer.role_keys || []).includes(m.ref)));
  const mode = notifyMode(c.id, viewer.who);
  if (viewer.who === authorWho) {
    if (named) return 'ping';                                           // @yourself: always
    return staff.tell_own && mode === 'all' ? 'own' : null;           // what you sent, on your other devices
  }
  if (mode === 'none') return null;
  if (reached) return 'ping';
  return mode === 'all' ? 'message' : null;
}

function pushMessage(c, messageId, author, body, mentions, fromEndpoint) {
  const others = [], mine = [];
  for (const row of db.prepare("SELECT DISTINCT who FROM push_subs WHERE who LIKE 'staff:%'").all()) {
    const staff = db.prepare('SELECT * FROM staff WHERE id = ? AND disabled = 0').get(Number(row.who.slice(6)));
    if (!staff || !db.prepare('SELECT 1 FROM sessions WHERE staff_id = ? LIMIT 1').get(staff.id)) continue;
    const viewer = A.staffViewer(staff);
    if (!can(viewer, 'chat.use') || !canSee(viewer, c)) continue;
    const kind = wants(viewer, staff, c, author.who, mentions);
    if (isThread(c) && kind === 'message' && !inThread(viewer, c)) continue;
    if (kind === 'own') mine.push(viewer.who); else if (kind) others.push(viewer.who);
  }
  /* The header is who wrote it; the body is what they wrote, with the group
     or channel in front when it is not a direct message. */
  const where = c.kind === 'dm' ? '' : c.kind === 'group' ? `${c.name}: ` : isThread(c) ? `${c.name} (thread in #${(parentOf(c) || {}).name || 'chat'}): ` : `#${c.name}: `;
  const words = plain(body).replace(/\s+/g, ' ').trim();
  const message = { title: author.display_name, body: `${where}${words ? words.slice(0, 200) : 'sent a file'}`, url: '/staff#chat', tag: `chat-${messageId}` };
  push.toPeople(others, message);
  push.toPeople(mine, { ...message, title: `${author.display_name} (you)` }, String(fromEndpoint || ''), true);
}

/* Each person's own choice for a chat, and whether their own messages are
   announced on their other devices. */
router.put('/channels/:id/notify', (req, res) => {
  const c = findChannel(req.params.id);
  if (!canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  const mode = String((req.body || {}).mode || '');
  if (!MODES.includes(mode)) return bad(res, 'Choose all messages, only pings, or nothing.');
  if (mode === 'all') db.prepare('DELETE FROM chat_notify WHERE channel_id = ? AND who = ?').run(c.id, req.user.who);
  else db.prepare('INSERT INTO chat_notify (channel_id, who, mode) VALUES (?,?,?) ON CONFLICT(channel_id, who) DO UPDATE SET mode = excluded.mode').run(c.id, req.user.who, mode);
  res.json({ ok: true, mode });
});
router.put('/notify-own', (req, res) => {
  if (!req.user.staff_id) return bad(res, 'This is for members of staff.');
  const on = (req.body || {}).on ? 1 : 0;
  db.prepare('UPDATE staff SET tell_own = ? WHERE id = ?').run(on, req.user.staff_id);
  res.json({ ok: true, on: !!on });
});

/* Only the person who wrote a message can change what it says. Pings are
   worked out again from the new text. */
router.patch('/messages/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(idOf(req.params.id));
  const c = m ? findChannel(m.channel_id) : null;
  if (!m || !canSee(req.user, c)) return res.status(404).json({ error: 'No such message.' });
  if (m.who !== req.user.who) return res.status(403).json({ error: 'You can only edit your own messages.' });
  if (!can(req.user, 'chat.edit_own')) return res.status(403).json({ error: 'Your role cannot edit messages.' });
  if (!maySend(req.user, c)) return res.status(403).json({ error: 'You cannot write in this chat.' });
  const typed = clean((req.body || {}).body, 4000);
  const hasFiles = !!db.prepare('SELECT 1 FROM chat_files WHERE message_id = ?').get(m.id);
  if (!typed && !hasFiles) return bad(res, 'A message cannot be empty. Delete it instead.');

  const { body, mentions } = resolvePings(typed, req.user, c);
  if (body !== m.body) {
    db.prepare('UPDATE chat_messages SET body = ?, edited_at = ?, changed_at = ? WHERE id = ?').run(body, now(), now(), m.id);
    if (c.kind === 'dm') {
      for (const x of membersOf(c.id)) {
        if (x.kind === 'staff' && x.ref !== String(req.user.staff_id) && !mentions.some((y) => y.kind === 'staff' && y.ref === x.ref)) mentions.push({ kind: 'staff', ref: x.ref });
      }
    }
    savePings(m.id, mentions);
    { const user = req.user; setImmediate(() => require('../flags').check(c, m.id, user)); }   // an edit is checked too
  }
  res.json({ message: oneMessage(m.id, req.user) });
});

/* "Priya is typing": the page says so while somebody is writing. */
router.post('/channels/:id/typing', (req, res) => {
  const c = findChannel(req.params.id);
  if (!canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  if (!typing.has(c.id)) typing.set(c.id, new Map());
  if ((req.body || {}).stopped) typing.get(c.id).delete(req.user.who);
  else typing.get(c.id).set(req.user.who, { name: req.user.display_name, at: Date.now() });
  res.json({ ok: true });
});

/* Put an emoji on a message, or take your own off again. */
router.post('/messages/:id/react', (req, res) => {
  const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(idOf(req.params.id));
  const c = m ? findChannel(m.channel_id) : null;
  if (!m || !canSee(req.user, c)) return res.status(404).json({ error: 'No such message.' });
  if (!chanCan(req.user, c, 'react')) return res.status(403).json({ error: 'You cannot add reactions in this chat.' });
  { const mu = muteOf(req.user); if (mu) return res.status(403).json({ error: mutedSay(mu) }); }
  const emoji = String((req.body || {}).emoji || '');
  if (!/^[^\u0000-\u007f]{1,16}$/.test(emoji)) return bad(res, 'That is not an emoji.');
  if (!A.allowWithin(`react:${req.user.who}`, 60, 1)) return res.status(429).json({ error: 'Slow down a little.' });

  const had = db.prepare('DELETE FROM chat_reactions WHERE message_id = ? AND who = ? AND emoji = ?').run(m.id, req.user.who, emoji).changes;
  if (!had) {
    const kinds = db.prepare('SELECT COUNT(DISTINCT emoji) AS n FROM chat_reactions WHERE message_id = ? AND emoji <> ?').get(m.id, emoji).n;
    if (kinds >= 20) return bad(res, 'That message has enough different reactions already.');
    db.prepare('INSERT INTO chat_reactions (message_id, who, name, emoji, created_at) VALUES (?,?,?,?,?)').run(m.id, req.user.who, req.user.display_name, emoji, now());
  }
  touch(m.id);
  res.json({ message: oneMessage(m.id, req.user) });
});

/* Pinned messages: kept one click away at the top of the chat. Needs the
   "Pin messages" permission. */
router.post('/messages/:id/pin', (req, res) => {
  const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(idOf(req.params.id));
  const c = m ? findChannel(m.channel_id) : null;
  if (!m || !canSee(req.user, c)) return res.status(404).json({ error: 'No such message.' });
  if (!chanCan(req.user, c, 'pin')) return res.status(403).json({ error: 'You cannot pin messages in this chat.' });
  const pin = !!(req.body || {}).pinned;
  if (pin && db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ? AND pinned_at IS NOT NULL').get(c.id).n >= 50) {
    return bad(res, 'This chat already has 50 pinned messages. Unpin one first.');
  }
  db.prepare('UPDATE chat_messages SET pinned_at = ?, pinned_by = ? WHERE id = ?').run(pin ? now() : null, pin ? req.user.display_name : null, m.id);
  touch(m.id);
  res.json({ message: oneMessage(m.id, req.user) });
});

router.get('/channels/:id/pins', (req, res) => {
  const c = findChannel(req.params.id);
  if (!canSee(req.user, c)) return res.status(404).json({ error: 'No such chat.' });
  res.json({ canPin: true, pins: markPings(db.prepare(`SELECT ${COLS} ${FROM} WHERE m.channel_id = ? AND m.pinned_at IS NOT NULL ORDER BY m.pinned_at DESC`).all(c.id), req.user) });
});

/* Your own message, or anybody's if you manage channels. */
router.delete('/messages/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(idOf(req.params.id));
  const c = m ? findChannel(m.channel_id) : null;
  if (!m || !canSee(req.user, c)) return res.status(404).json({ error: 'No such message.' });
  const own = m.who === req.user.who;
  if (!own && !chanCan(req.user, c, 'delete_any')) return res.status(403).json({ error: 'You can only delete your own messages.' });
  if (own && !can(req.user, 'chat.delete_own') && !chanCan(req.user, c, 'delete_any')) return res.status(403).json({ error: 'Your role cannot delete messages.' });

  dropFiles(db.prepare('SELECT * FROM chat_files WHERE message_id = ?').all(m.id));
  db.prepare('DELETE FROM chat_reactions WHERE message_id = ?').run(m.id);
  db.prepare('DELETE FROM chat_messages WHERE id = ?').run(m.id);
  if (!own && c.kind === 'chat') log(req.user, 'chat.message_deleted', `a message from ${m.author} in #${c.name}`, req);
  res.json({ ok: true });
});

router.helpers = { muteOf, findChannel, canSee, visibleChannels, pingsMe, pingArgs, plain, nameNow, wants, markDelivered };
module.exports = router;
