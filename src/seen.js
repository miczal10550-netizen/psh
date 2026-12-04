/* What somebody has already seen or closed -- a pop-up put away, the newest
   announcement looked at, the polls seen, the notice read -- kept with their
   account, so closing something on one device closes it on all of them.

   Each device still keeps its own copy (so a guest, with no account, works as
   before); a signed-in device sends what changes here, and picks up what the
   person's other devices sent on its next heartbeat. Only these few keys are
   taken, and only short values. Nothing here says what anybody did, only what
   need not be shown to them again. */
const crypto = require('crypto');
const { db, now } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS seen_state (
  who        TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (who, key)
);`);

const KEY = /^(bell\.tip\.[A-Za-z0-9_-]{1,40}|bell\.tipseen\.[A-Za-z0-9_-]{1,40}|bell\.whatsnew\.seen\.[a-z]{1,20}|psh\.ann\.seen|bell\.polls\.seen|psh\.notice\.seen)$/;
const whoOf = (user) => (user && !user.preview && !user.testing && (user.staff_id || user.student_id) ? user.who : null);

function all(user) {
  const who = whoOf(user);
  if (!who) return null;
  const items = {};
  for (const r of db.prepare('SELECT key, value FROM seen_state WHERE who = ?').all(who)) items[r.key] = r.value;
  return { items, stamp: stamp(user) };
}
/* Changes whenever anything of theirs does: the heartbeat carries it. */
function stamp(user) {
  const who = whoOf(user);
  if (!who) return '';
  const r = db.prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM seen_state WHERE who = ?').get(who);
  return crypto.createHash('sha1').update(`${r.n}:${r.at || ''}`).digest('hex').slice(0, 10);
}
/* Two devices may both have something to say: the newest announcement seen is
   the higher number, the polls seen are both lists together, and a thing put
   away stays put away. */
function merge(key, old, value) {
  if (old == null) return value;
  if (key === 'psh.ann.seen' || key.startsWith('bell.whatsnew.seen.')) return String(Math.max(Number(old) || 0, Number(value) || 0));
  if (key === 'bell.polls.seen') { try { return JSON.stringify(Array.from(new Set([...JSON.parse(old), ...JSON.parse(value)])).slice(-200)); } catch { return value; } }
  if (key === 'psh.notice.seen') return old < value ? old : value;     // the first time it was read
  return value;
}
function put(user, key, value) {
  const who = whoOf(user);
  if (!who || typeof key !== 'string' || !KEY.test(key)) return false;
  const v = String(value == null ? '' : value).slice(0, 4000);
  if (!v) return false;
  const old = db.prepare('SELECT value FROM seen_state WHERE who = ? AND key = ?').get(who, key);
  const next = merge(key, old ? old.value : null, v);
  if (old && old.value === next) return true;
  if (!old && db.prepare('SELECT COUNT(*) AS n FROM seen_state WHERE who = ?').get(who).n >= 600) return false;
  db.prepare('INSERT INTO seen_state (who, key, value, updated_at) VALUES (?,?,?,?) ON CONFLICT(who, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(who, key, next, now());
  return true;
}

module.exports = { all, stamp, put };
