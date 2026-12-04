/* Do Not Disturb. Somebody switches it on for a while (15 minutes, an hour,
   ...) or until they switch it off. While it is on: their status shows as Do
   Not Disturb, the site sends them no notifications, and a call still reaches
   them but without a sound or a buzz. Kept per person (`who`: staff:ID or
   student:ID), so it holds on every device they use. */
const { db, now } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS dnd (
  who TEXT PRIMARY KEY, until TEXT NOT NULL DEFAULT '', at TEXT NOT NULL
)`);

/* -> { on, until }  (until: ISO time, or '' for "until I turn it off") */
function get(who) {
  if (!who) return { on: false, until: '' };
  const row = db.prepare('SELECT until FROM dnd WHERE who = ?').get(who);
  if (!row) return { on: false, until: '' };
  if (row.until && row.until <= new Date().toISOString()) { db.prepare('DELETE FROM dnd WHERE who = ?').run(who); return { on: false, until: '' }; }
  return { on: true, until: row.until };
}
const isOn = (who) => get(who).on;
/* minutes: how long; 0 = until switched off. */
function set(who, minutes) {
  const until = minutes > 0 ? new Date(Date.now() + minutes * 60e3).toISOString() : '';
  db.prepare('INSERT INTO dnd (who, until, at) VALUES (?,?,?) ON CONFLICT(who) DO UPDATE SET until = excluded.until, at = excluded.at').run(who, until, now());
  return { on: true, until };
}
const clear = (who) => { db.prepare('DELETE FROM dnd WHERE who = ?').run(who); return { on: false, until: '' }; };

module.exports = { get, isOn, set, clear };
