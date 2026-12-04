/* What an open page needs to know to keep itself current without anybody
   pressing reload. Every page already says "still here" every 25 seconds
   (src/presence.js); the answer to that carries these four stamps, and the
   page compares them with the ones it saw last time:

     build     the scripts, stylesheets and pages themselves   -> reload
     me        who you are and what your role allows           -> reload
     site      wording, tabs, site mode, names                 -> reload
     schedule  bell times, calendar, settings                  -> redraw in place

   A stamp is only ever compared for "is it different", so each is just a
   short hash. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, allSettings } = require('./db');

const ROOT = path.join(__dirname, '..');
const short = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);

/* Names, sizes and modified-times of everything a browser loads. Looked at
   again at most every five seconds -- a deploy is a handful of file writes,
   not something that needs catching to the millisecond. */
let cached = { at: 0, value: '' };
function buildStamp() {
  if (Date.now() - cached.at < 5000) return cached.value;
  const parts = [];
  for (const dir of ['public/js', 'public/css', 'views']) {
    try {
      for (const name of fs.readdirSync(path.join(ROOT, dir)).sort()) {
        const st = fs.statSync(path.join(ROOT, dir, name));
        parts.push(`${dir}/${name}:${st.size}:${Math.floor(st.mtimeMs)}`);
      }
    } catch { /* a missing folder is not this function's problem */ }
  }
  cached = { at: Date.now(), value: short(parts.join('|')) };
  return cached.value;
}

function meStamp(user) {
  if (!user) return 'nobody';
  return short([user.who, (user.role_keys || []).join(','), user.role_name, user.color || '', user.display_name, user.is_owner ? 1 : 0,
                [...(user.permissions || [])].sort().join(','), user.preview ? user.preview.target : ''].join('|'));
}

/* Asked on every page's heartbeat: worked out at most every 3 seconds. */
let siteCache = { at: 0, value: '' };
function siteStamp() {
  if (Date.now() - siteCache.at < 3000) return siteCache.value;
  siteCache = { at: Date.now(), value: siteStampNow() };
  return siteCache.value;
}
function siteStampNow() {
  const s = allSettings();
  /* Roles (name, color, order) and who holds which, with each person's name
     and picture: when any of that changes, every open page takes it up by
     itself instead of showing the old color or name until somebody reloads. */
  let people = '';
  try {
    people = JSON.stringify([
      db.prepare('SELECT key, name, color, rank FROM roles ORDER BY key').all(),
      db.prepare('SELECT id, name, disabled, substr(avatar, 1, 10) AS pic FROM staff ORDER BY id').all(),
      db.prepare('SELECT staff_id, role_key FROM staff_roles ORDER BY staff_id, role_key').all(),
    ]);
  } catch { /* an older database: leave it out */ }
  return short(JSON.stringify([s.words, s.announcements_tab, s.site_mode, s.site_name, s.school_name, s.tagline,
                               s.doc_url, s.doc_label, s.construction_note, s.ticket_categories, people]));
}

/* The pages are read fresh from disk on every visit, but the server's own
   code is only read when it starts. When that code has been changed since
   (an update was installed, or it was edited), new pages are talking to an
   old server and things that need both quietly fail. The owner is told. */
/* Compared with how the files looked when the server started (size and
   modified time), not with the clock: a file unpacked with a time in the
   future would otherwise look changed forever. */
const srcFiles = () => {
  const out = [path.join(ROOT, 'server.js')];
  for (const dir of ['src', 'src/routes']) {
    try { for (const name of fs.readdirSync(path.join(ROOT, dir))) if (name.endsWith('.js')) out.push(path.join(ROOT, dir, name)); } catch { /* not there */ }
  }
  return out;
};
const srcSig = () => srcFiles().map((f) => { try { const st = fs.statSync(f); return `${f}:${st.size}:${st.mtimeMs}`; } catch { return `${f}:gone`; } }).sort().join('|');
const BOOT_SRC = srcSig();
let srcCache = { at: 0, stale: false };
function serverStale() {
  if (Date.now() - srcCache.at < 5000) return srcCache.stale;
  srcCache = { at: Date.now(), stale: srcSig() !== BOOT_SRC };
  return srcCache.stale;
}

let annCache = { at: 0, value: [] };
const annIds = () => { if (Date.now() - annCache.at > 3000) annCache = { at: Date.now(), value: db.prepare('SELECT id FROM announcements ORDER BY id DESC LIMIT 50').all().map((r) => r.id) }; return annCache.value; };

/* Open polls. A guest is only counted the ones guests may vote in, so the
   number on the Polls tab is never for something they cannot answer. */
let pollCache = { at: 0, value: [] };
const pollRows = () => { if (Date.now() - pollCache.at > 3000) { try { pollCache = { at: Date.now(), value: db.prepare("SELECT id, audience FROM polls WHERE status = 'open' AND channel_id IS NULL ORDER BY id").all() }; } catch { pollCache = { at: Date.now(), value: [] }; } } return pollCache.value; };
const pollIds = (user) => pollRows().filter((r) => user || r.audience === 'all').map((r) => r.id);

/* The "what's new" pop-up a staff member sent to an audience. Test takes
   precedence for its targets (the owner, plus the staff who were chosen), so
   it can be tried out before going to everyone. Otherwise a signed-in visitor
   (students and staff) gets the "signed" one and everyone else the "guest" one.
   A notice stops being offered two weeks after it was sent, so a brand new
   visitor months later is not shown an old one. The page decides whether to
   actually show it, by whether this id has been seen on the device. */
function liveOf(n) {
  const live = n && n.live;
  if (!live || !live.id) return null;
  if (live.at && Date.now() - new Date(live.at).getTime() > 14 * 864e5) return null;
  const boxes = Array.isArray(live.boxes) ? live.boxes : [];
  const hasText = live.text && String(live.text).trim();
  const hasItems = boxes.some((b) => Array.isArray(b.items) && b.items.some((i) => i && String(i).trim()));
  if (!hasText && !hasItems) return null;
  return { id: live.id, text: live.text || '', title: live.title || '', boxes, ...(live.who ? { who: live.who } : {}) };
}
function noticeFor(user) {
  let w;
  try { w = JSON.parse(allSettings().whatsnew || '{}'); } catch { return null; }
  w = w || {};

  if (user) {
    const t = w.test;
    const isTarget = t && (user.is_owner || (Array.isArray(t.targets) && user.staff_id && t.targets.includes(user.staff_id)));
    if (isTarget) { const live = liveOf(t); if (live) return { ...live, audience: 'test' }; }
  }
  const live = liveOf(w[user ? 'signed' : 'guest']);
  /* The signed-in notice can be for students and/or staff, and/or certain people (Staff → Update notice). */
  if (live && user && live.who) {
    const isStaff = require('./permissions').can(user, 'staff.access');
    const mine = [user.staff_id ? `staff:${user.staff_id}` : null, user.student_id ? `student:${user.student_id}` : null].filter(Boolean);
    const groups = Array.isArray(live.who.groups) ? live.who.groups : ['students', 'staff'];
    const ok = groups.includes(isStaff ? 'staff' : 'students') || mine.some((m) => (live.who.people || []).includes(m));
    if (!ok) return null;
  }
  if (!live) return null;
  const { who, ...shown } = live;   // who it is for stays on the server
  return { ...shown, audience: user ? 'signed' : 'guest' };
}

function stamps(user) {
  const notice = noticeFor(user);
  return {
    ...(user && user.is_owner && !user.preview ? { restart: serverStale() } : {}),
    build: buildStamp(),
    me: meStamp(user),
    site: siteStamp(),
    schedule: allSettings().schedule_updated_at || '',
    // So the number next to Announcements updates without a reload.
    annIds: annIds(),
    pollIds: pollIds(user),
    tipIds: require('./tips').liveIds(),
    feat: require('./features').stampFor(user),
    // What they have seen or closed on another of their devices (src/seen.js).
    seen: require('./seen').stamp(user),
    // "Refresh everyone" was pressed: every open page reloads itself (Staff → Dashboard).
    refresh: String(allSettings().refresh_stamp || ''),
    ...(notice ? { notice } : {}),
  };
}

module.exports = { stamps, noticeFor, pollIds };
