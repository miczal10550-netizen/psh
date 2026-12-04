const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const { TEMPLATES, DEFAULT_SETTINGS, DEFAULT_ROLES, ROLE_COLORS, STARTING_PASSWORDS, ACCESS_LEVELS } = require('./schedule-defaults');

const DATA_DIR = process.env.BELL_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'bell.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS roles (
  id           INTEGER PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  permissions  TEXT NOT NULL DEFAULT '[]',
  rank         INTEGER NOT NULL DEFAULT 0,
  system       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL,
  username_key  TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL,
  email_key     TEXT NOT NULL UNIQUE,
  password      TEXT NOT NULL,
  display_name  TEXT NOT NULL DEFAULT '',
  role_id       INTEGER NOT NULL REFERENCES roles(id),
  is_owner      INTEGER NOT NULL DEFAULT 0,
  lunch_wave    TEXT NOT NULL DEFAULT 'A',
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
  access_level TEXT,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  remember     INTEGER NOT NULL DEFAULT 0,
  agent        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS tickets (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  session_hash TEXT NOT NULL DEFAULT '',
  guest_name   TEXT NOT NULL DEFAULT '',
  contact      TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'other',
  status      TEXT NOT NULL DEFAULT 'open',
  priority    TEXT NOT NULL DEFAULT 'normal',
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  seen_by_staff INTEGER NOT NULL DEFAULT 0,
  seen_by_user  INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status, updated_at);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id         INTEGER PRIMARY KEY,
  ticket_id  INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author     TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  from_staff INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ticket_messages_ticket ON ticket_messages(ticket_id, id);

CREATE TABLE IF NOT EXISTS templates (
  key       TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  subtitle  TEXT NOT NULL DEFAULT '',
  color     TEXT NOT NULL DEFAULT '#8b5cf6',
  sort      INTEGER NOT NULL DEFAULT 0,
  segments  TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar (
  date         TEXT PRIMARY KEY,
  template_key TEXT NOT NULL,
  note         TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_history (
  id         INTEGER PRIMARY KEY,
  level      TEXT NOT NULL,
  password   TEXT NOT NULL,
  set_by     TEXT NOT NULL DEFAULT '',
  set_at     TEXT NOT NULL,
  retired_at TEXT
);
CREATE INDEX IF NOT EXISTS password_current ON password_history(level, retired_at);

CREATE TABLE IF NOT EXISTS audit (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor      TEXT NOT NULL DEFAULT '',
  level      TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  ip         TEXT NOT NULL DEFAULT '',
  agent      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_time ON audit(id DESC);

CREATE TABLE IF NOT EXISTS staff (
  id             INTEGER PRIMARY KEY,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL DEFAULT '',
  password       TEXT NOT NULL,
  role_key       TEXT NOT NULL,
  disabled       INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  created_by     TEXT NOT NULL DEFAULT '',
  password_set_at TEXT,
  last_signin_at TEXT,
  last_seen_at   TEXT
);

CREATE TABLE IF NOT EXISTS chat_channels (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  topic      TEXT NOT NULL DEFAULT '',
  private    INTEGER NOT NULL DEFAULT 0,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT ''
);

/* Who is let into a private channel: kind is 'staff' (ref = staff id) or
   'role' (ref = role key). Open channels ignore this table. */
CREATE TABLE IF NOT EXISTS chat_members (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL,
  PRIMARY KEY (channel_id, kind, ref)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  who        TEXT NOT NULL,
  author     TEXT NOT NULL,
  role_name  TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_channel ON chat_messages(channel_id, id);

/* Who a message pings: kind is 'staff' (ref = staff id), 'role' (ref = role
   key) or 'everyone'. */
CREATE TABLE IF NOT EXISTS chat_mentions (
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS chat_mentions_message ON chat_mentions(message_id);

/* A file attached to a chat message. The file itself is in data/uploads/chat/
   under "stored", a random name; "name" is what the sender called it. A row
   with no message_id was uploaded but not sent yet. */
CREATE TABLE IF NOT EXISTS chat_files (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER,
  channel_id INTEGER NOT NULL,
  who        TEXT NOT NULL,
  name       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  image      TEXT NOT NULL DEFAULT '',
  stored     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_files_message ON chat_files(message_id);

/* List updates: one line a member of staff would like done to the site.
   "who" is the writer; done_at is set when the owner presses Update. */
CREATE TABLE IF NOT EXISTS update_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  who         TEXT NOT NULL,
  author      TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  done_at     TEXT,
  done_by     TEXT
);
CREATE INDEX IF NOT EXISTS update_requests_who ON update_requests(who, done_at);

/* "This device wants to sign in": made when somebody scans a sign-in code,
   answered from a browser that is already signed in on that staff ID. */
CREATE TABLE IF NOT EXISTS login_requests (
  id         TEXT PRIMARY KEY,
  poll_key   TEXT NOT NULL,
  staff_id   INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',
  agent      TEXT NOT NULL DEFAULT '',
  ip         TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  decided_at TEXT
);

/* The newest chat message each person's devices have been told about, in any
   chat. With chat_reads (how far they have read in each chat) it is what the
   "Delivered" and "Read" under a message are worked out from. */
CREATE TABLE IF NOT EXISTS chat_delivered (
  who     TEXT PRIMARY KEY,
  last_id INTEGER NOT NULL DEFAULT 0
);

/* What each person wants to hear about from each chat: 'all' (every
   message), 'mentions' (only a ping of them) or 'none'. No row means 'all'. */
CREATE TABLE IF NOT EXISTS chat_notify (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  who        TEXT NOT NULL,
  mode       TEXT NOT NULL,
  PRIMARY KEY (channel_id, who)
);

/* Where to send a push notification: one row per browser that has allowed
   them. "who" is the staff ID ('staff:3'), or 'level:student' and so on. */
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint   TEXT PRIMARY KEY,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  who        TEXT NOT NULL,
  agent      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS push_subs_who ON push_subs(who);

/* Per-chat permissions: in this one chat, a role or a person is allowed or
   denied one thing, whatever their roles say everywhere else. kind is 'role'
   (ref = role key) or 'staff' (ref = staff id). */
CREATE TABLE IF NOT EXISTS chat_overrides (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL,
  perm       TEXT NOT NULL,
  value      TEXT NOT NULL,
  PRIMARY KEY (channel_id, kind, ref, perm)
);

/* An emoji somebody put on a chat message. One row per person per emoji. */
CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  who        TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT '',
  emoji      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, who, emoji)
);

-- A direct message somebody closed: off their own list until a newer message
-- than last_id arrives, or they open it again.
CREATE TABLE IF NOT EXISTS chat_closed (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  who        TEXT NOT NULL,
  last_id    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, who)
);

CREATE TABLE IF NOT EXISTS chat_reads (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  who        TEXT NOT NULL,
  last_id    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, who)
);

/* AUTOINCREMENT so an id is never handed out twice: a browser remembers the
   newest announcement it has seen by id, and clearing the list must not make
   the next one look old. */
CREATE TABLE IF NOT EXISTS announcements (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  author     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

/* An application belongs either to a staff ID, or -- for somebody in on the
   shared applicant password -- to the browser that sent it (owner_key, the
   same no-rights cookie a support ticket uses) with the name they gave. */
CREATE TABLE IF NOT EXISTS applications (
  id          INTEGER PRIMARY KEY,
  staff_id    INTEGER UNIQUE REFERENCES staff(id) ON DELETE CASCADE,
  owner_key   TEXT UNIQUE,
  name        TEXT NOT NULL DEFAULT '',
  email       TEXT NOT NULL DEFAULT '',
  answers     TEXT NOT NULL DEFAULT '[]',
  status      TEXT NOT NULL DEFAULT 'submitted',
  note        TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

/* One row per browser that has ever opened the site. The id is a random
   cookie, hashed. Each row also keeps the address the browser last came from
   and who it was last signed in as; only an owner sees those, and only while
   the console switch (logip=yes) is on. */
CREATE TABLE IF NOT EXISTS visitors (
  vid        TEXT PRIMARY KEY,
  first_seen TEXT NOT NULL,
  last_seen  TEXT NOT NULL,
  visits     INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS audit_action ON audit(action, id DESC);
`);

/* Muted in the staff chat: no messages, reactions, files or polls until
   `until` (an ISO time), or for good when it is empty. */
db.exec(`
CREATE TABLE IF NOT EXISTS chat_mutes (
  staff_id   INTEGER PRIMARY KEY,
  until      TEXT,
  reason     TEXT NOT NULL DEFAULT '',
  muted_by   TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`);

/* Strikes against members of staff (routes/admin.js); the third removes them from staff. */
db.exec(`
CREATE TABLE IF NOT EXISTS staff_strikes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id   INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  given_by   TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`);

/* A student's own planner: assignments, tests and their due times (routes/planner.js). */
db.exec(`
CREATE TABLE IF NOT EXISTS planner_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id  INTEGER NOT NULL,
  title       TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'assignment',
  block       TEXT NOT NULL DEFAULT '',
  due_at      TEXT NOT NULL,
  remind_min  INTEGER NOT NULL DEFAULT 0,
  remind_at   TEXT,
  reminded    INTEGER NOT NULL DEFAULT 0,
  notes       TEXT NOT NULL DEFAULT '',
  done        INTEGER NOT NULL DEFAULT 0,
  done_at     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS planner_student ON planner_items(student_id, due_at);
CREATE INDEX IF NOT EXISTS planner_remind ON planner_items(reminded, remind_at);
`);

/* Polls. What was chosen and who has voted are kept apart on purpose, with
   nothing joining them: see src/routes/polls.js. */
db.exec(`
CREATE TABLE IF NOT EXISTS polls (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  question     TEXT NOT NULL,
  options      TEXT NOT NULL DEFAULT '[]',
  status       TEXT NOT NULL DEFAULT 'open',
  show_results TEXT NOT NULL DEFAULT 'voted',
  created_by   TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  closed_at    TEXT
);
CREATE TABLE IF NOT EXISTS poll_counts (
  poll_id   INTEGER NOT NULL,
  option_id TEXT NOT NULL,
  n         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (poll_id, option_id)
);
CREATE TABLE IF NOT EXISTS poll_voted (
  poll_id INTEGER NOT NULL,
  voter   TEXT NOT NULL,
  PRIMARY KEY (poll_id, voter)
);
`);

/* How many different browsers opened the site on each day (the school's own
   day, not UTC). One row per day, counted as browsers arrive (presence.js),
   for the chart on the staff overview. It only knows the days since it began
   counting; nothing is made up for the days before. */
db.exec(`
CREATE TABLE IF NOT EXISTS daily_stats (
  day      TEXT PRIMARY KEY,
  browsers INTEGER NOT NULL DEFAULT 0
);
`);

const now = () => new Date().toISOString();

/* Older databases predate shared-password sessions. Sessions are throwaway --
   rebuilding the table just means everybody signs in again. */
(function migrate() {
  const cols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (cols.length && !cols.includes('access_level')) {
    db.exec(`
      DROP TABLE sessions;
      CREATE TABLE sessions (
        token_hash   TEXT PRIMARY KEY,
        user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
        access_level TEXT,
        created_at   TEXT NOT NULL,
        expires_at   TEXT NOT NULL,
        remember     INTEGER NOT NULL DEFAULT 0,
        agent        TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX sessions_user ON sessions(user_id);
    `);
    console.log('  [migrate] sessions rebuilt for shared-password access');
  }
})();

/* Support used to need an account. It runs on the browser session now. */
(function migrateTickets() {
  const cols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
  if (!cols.length) return;
  for (const [name, ddl] of [['session_hash', "ALTER TABLE tickets ADD COLUMN session_hash TEXT NOT NULL DEFAULT ''"],
                             ['guest_name', "ALTER TABLE tickets ADD COLUMN guest_name TEXT NOT NULL DEFAULT ''"],
                             ['contact', "ALTER TABLE tickets ADD COLUMN contact TEXT NOT NULL DEFAULT ''"]]) {
    if (!cols.includes(name)) { db.exec(ddl); console.log(`  [migrate] tickets.${name} added`); }
  }
  db.exec('CREATE INDEX IF NOT EXISTS tickets_session ON tickets(session_hash)');
})();

/* Older databases predate the richer audit rows. */
(function migrateAudit() {
  const cols = db.prepare('PRAGMA table_info(audit)').all().map((c) => c.name);
  if (!cols.length) return;
  for (const [name, ddl] of [['level', "ALTER TABLE audit ADD COLUMN level TEXT NOT NULL DEFAULT ''"],
                             ['ip', "ALTER TABLE audit ADD COLUMN ip TEXT NOT NULL DEFAULT ''"],
                             ['agent', "ALTER TABLE audit ADD COLUMN agent TEXT NOT NULL DEFAULT ''"]]) {
    if (!cols.includes(name)) { db.exec(ddl); console.log(`  [migrate] audit.${name} added`); }
  }
})();

/* Columns added after the first release. Each is added once, by name. */
function addColumns(table, list) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.length) return;
  for (const [name, ddl] of list) {
    if (!cols.includes(name)) { db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`); console.log(`  [migrate] ${table}.${name} added`); }
  }
}

/* Student accounts: a username a student made up and a password. Unlike the
   site's other passwords this one is never kept in a readable form -- only a
   scrypt hash of it -- because students pick it themselves and may well use
   the same one elsewhere. Staff can reset it; nobody can look it up.
   classes: {"1": "Algebra II", ...} -- the student's own name for each block. */
db.exec(`
CREATE TABLE IF NOT EXISTS students (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  username     TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  pass_hash    TEXT NOT NULL,
  classes      TEXT NOT NULL DEFAULT '{}',
  disabled     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT
);
`);

/* One kind of login. An account that has been given roles is linked to a
   staff row, which holds the roles, the profile and everything the chat and
   the logs know that person by; the account is how they sign in. */
/* "Forgot your login": somebody says who they are and what they lost. A
   forgotten password is never handed out by the site itself -- the request
   waits here for a member of staff, who checks it is really them. */
db.exec(`
CREATE TABLE IF NOT EXISTS recovery_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name  TEXT NOT NULL DEFAULT '',
  email      TEXT NOT NULL DEFAULT '',
  username   TEXT NOT NULL DEFAULT '',
  account_id INTEGER,
  created_at TEXT NOT NULL
);
`);
/* A forgotten-login request is also a short conversation between the person
   (who is not signed in: they hold a secret that came back with the request)
   and whichever staff answer it. It ends when the person goes back to sign
   in: what was said is written to the log and the conversation is deleted. */
addColumns('recovery_requests', [
  ['token_hash', "token_hash TEXT NOT NULL DEFAULT ''"],
  ['matched', "matched TEXT NOT NULL DEFAULT ''"],   // how account_id was found: all | username | email | name
  ['staff_seen_id', 'staff_seen_id INTEGER NOT NULL DEFAULT 0'],   // newest message staff have looked at; 0 = not opened at all
  ['seen_new', 'seen_new INTEGER NOT NULL DEFAULT 0'],             // staff have looked at the request itself
]);
db.exec(`
CREATE TABLE IF NOT EXISTS recovery_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  from_staff INTEGER NOT NULL DEFAULT 0,
  staff_name TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  code       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS recovery_messages_request ON recovery_messages(request_id, id);
`);
// How far along a planner item is, 0 to 100. 100 is finished.
addColumns('planner_items', [
  ['progress', 'progress INTEGER NOT NULL DEFAULT 0'],
  // What it is worth and what was received, both optional. Encrypted like the title: a mark is the student's own.
  ['points', "points TEXT NOT NULL DEFAULT ''"],
]);
// One-to-one calls: who called whom, and how it went (the call log), and voicemails left when nobody answered.
db.exec(`
  CREATE TABLE IF NOT EXISTS vc_log (
    id INTEGER PRIMARY KEY, caller TEXT NOT NULL, callee TEXT NOT NULL, video INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL, outcome TEXT NOT NULL DEFAULT 'ringing', seconds INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0, vm INTEGER
  );
  CREATE INDEX IF NOT EXISTS vc_log_callee ON vc_log (callee, id);
  CREATE INDEX IF NOT EXISTS vc_log_caller ON vc_log (caller, id);
  CREATE TABLE IF NOT EXISTS vc_voicemail (
    id INTEGER PRIMARY KEY, caller TEXT NOT NULL, callee TEXT NOT NULL, at TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0, mime TEXT NOT NULL DEFAULT 'audio/webm', audio BLOB NOT NULL, heard INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS vc_voicemail_callee ON vc_voicemail (callee, id);
`);
// A barcode of their own (a card, a sticker...) that asks to sign in like the site's sign-in barcode does.
// Only its hash is kept, with its last characters to show which one it is.
addColumns('students', [
  ['own_code_hash', "own_code_hash TEXT NOT NULL DEFAULT ''"],
  ['own_code_tail', "own_code_tail TEXT NOT NULL DEFAULT ''"],
  ['own_code_on', 'own_code_on INTEGER NOT NULL DEFAULT 1'],
  ['own_code_at', 'own_code_at TEXT'],
  // A 4-digit PIN for that barcode (hashed): with it, scanning the barcode asks for the PIN instead of for approval.
  ['own_pin_hash', "own_pin_hash TEXT NOT NULL DEFAULT ''"],
  // A 6-digit recovery PIN (hashed): the way to reset a forgotten password without staff.
  ['recovery_pin_hash', "recovery_pin_hash TEXT NOT NULL DEFAULT ''"],
  ['recovery_pin_at', 'recovery_pin_at TEXT'],
  // The account's data key, locked with its password and with its recovery PIN (vault.js).
  ['dek_pw', "dek_pw TEXT NOT NULL DEFAULT ''"],
  ['dek_pin', "dek_pin TEXT NOT NULL DEFAULT ''"],
  ['dek_ownpin', "dek_ownpin TEXT NOT NULL DEFAULT ''"],
  // The same key under the server's own lock (data/vault.key), so a signed-in device never has to unlock.
  ['dek_srv', "dek_srv TEXT NOT NULL DEFAULT ''"],
  // A temporary test account made for the owner's "View as a student" (src/testaccount.js).
  ['is_test', 'is_test INTEGER NOT NULL DEFAULT 0'],
]);
/* A ticket stays "unread" for the owner until the owner has opened it, even
   when another member of staff already has. Staff may fix their own replies. */
/* Devices that were signed in to an account when staff switched it off. The
   next time one of them talks to the site it is told so (a pop-up), instead of
   just finding itself signed out with no reason given. */
db.exec('CREATE TABLE IF NOT EXISTS disabled_notice (token_hash TEXT PRIMARY KEY, at TEXT NOT NULL)');
try { db.prepare('DELETE FROM disabled_notice WHERE at < ?').run(new Date(Date.now() - 60 * 864e5).toISOString()); } catch { /* fine */ }

/* First and last names are no longer kept for accounts: the ones older
   sign-ups gave are wiped, once. The staff table (staff names) is not touched. */
try { const r = db.prepare("UPDATE students SET first_name = '', last_name = '' WHERE first_name <> '' OR last_name <> ''").run(); if (r.changes) console.log(`  [migrate] removed the names saved on ${r.changes} account(s)`); db.prepare("UPDATE recovery_requests SET first_name = '', last_name = '' WHERE first_name <> '' OR last_name <> ''").run(); } catch { /* an older database */ }
/* Who a poll is for: 'signed' (accounts only; a guest sees it but must sign in
   to vote) or 'all' (guests vote too). */
try { addColumns('polls', [['audience', "audience TEXT NOT NULL DEFAULT 'signed'"]]); } catch { /* polls table arrives later in older layouts */ }
/* Staff chat history for somebody new. chat_from_id is the newest message
   there was when they joined: nothing before it counts as unread or as a ping
   for them. chat_see_before says whether they may read what came before it
   (existing staff: yes, as always). */
addColumns('staff', [['chat_from_id', 'chat_from_id INTEGER NOT NULL DEFAULT 0'], ['chat_see_before', 'chat_see_before INTEGER NOT NULL DEFAULT 1']]);
/* A staff application belongs to the account that sent it. Once sent it
   cannot be sent again unless staff allow it (can_reapply). */
addColumns('applications', [['account_id', 'account_id INTEGER'], ['can_reapply', 'can_reapply INTEGER NOT NULL DEFAULT 0'], ['seen_by_applicant', 'seen_by_applicant INTEGER NOT NULL DEFAULT 1']]);
/* Anonymous site stats, never tied to a person:
   site_stats   one counter per (day, kind, key): page views, views per minute
                of the day (peak times), views per kind of device.
   site_prefs   the last theme each browser used, by its anonymous visitor id,
                so "how many use dark mode" counts browsers, not page loads. */
db.exec(`CREATE TABLE IF NOT EXISTS site_stats (day TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind, key));
CREATE TABLE IF NOT EXISTS site_prefs (vid TEXT PRIMARY KEY, theme TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);`);
/* Class names used to be copied, in plain text, onto each device set up for
   the lock-screen countdown. They are personal, so those copies are cleared. */
try { db.prepare("UPDATE push_subs SET live_classes = '{}' WHERE live_classes NOT IN ('', '{}')").run(); } catch { /* an older database */ }
addColumns('tickets', [['seen_by_owner', 'seen_by_owner INTEGER NOT NULL DEFAULT 1']]);
addColumns('ticket_messages', [['edited_at', 'edited_at TEXT']]);
// Why and by whom somebody was suspended: shown to them.
addColumns('staff', [
  ['suspended_reason', "suspended_reason TEXT NOT NULL DEFAULT ''"],
  ['suspended_by', "suspended_by TEXT NOT NULL DEFAULT ''"],
  ['suspended_at', 'suspended_at TEXT'],
]);
addColumns('students', [
  // Optional, given at sign-up: only used to find the account again if the login is forgotten.
  ['first_name', "first_name TEXT NOT NULL DEFAULT ''"],
  ['last_name', "last_name TEXT NOT NULL DEFAULT ''"],
  ['email', "email TEXT NOT NULL DEFAULT ''"],
  // A profile picture: the name of a file in data/uploads/avatars.
  ['avatar', "avatar TEXT NOT NULL DEFAULT ''"],
  // A picture behind the pages (a file in data/uploads/backgrounds), where it shows, and how much it is darkened.
  ['bg', "bg TEXT NOT NULL DEFAULT ''"],
  ['bg_scope', "bg_scope TEXT NOT NULL DEFAULT 'countdown'"],
  ['bg_dim', 'bg_dim INTEGER NOT NULL DEFAULT 45'],
  // A temporary password staff gave out: good for five minutes and one use.
  // Using it does not sign anybody in; it earns a short-lived ticket to choose a new password.
  ['temp_hash', "temp_hash TEXT NOT NULL DEFAULT ''"],
  ['temp_expires', "temp_expires TEXT NOT NULL DEFAULT ''"],
  ['change_hash', "change_hash TEXT NOT NULL DEFAULT ''"],
  ['change_expires', "change_expires TEXT NOT NULL DEFAULT ''"],
  ['staff_id', 'staff_id INTEGER'],
  ['scan_code', "scan_code TEXT NOT NULL DEFAULT ''"],
]);
addColumns('login_requests', [
  ['student_id', 'student_id INTEGER'],
]);

/* When a push last got through to each device, and what went wrong if it did not. */
addColumns('push_subs', [
  ['last_ok_at', "last_ok_at TEXT NOT NULL DEFAULT ''"],
  ['last_fail_at', "last_fail_at TEXT NOT NULL DEFAULT ''"],
  ['last_fail', "last_fail TEXT NOT NULL DEFAULT ''"],
  // The live countdown notification: on for this device, with its lunch and class names.
  ['live', 'live INTEGER NOT NULL DEFAULT 0'],
  ['live_wave', "live_wave TEXT NOT NULL DEFAULT 'A'"],
  ['live_classes', "live_classes TEXT NOT NULL DEFAULT '{}'"],
]);

/* The owner's conversations with the assistant: kept so they can be opened
   again, until the owner deletes them. */
db.exec(`
CREATE TABLE IF NOT EXISTS ai_chats (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  who        TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    INTEGER NOT NULL,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  tools      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_messages_chat ON ai_messages(chat_id, id);
/* Files the owner attached to a question. message_id is empty until the question is asked. */
CREATE TABLE IF NOT EXISTS ai_files (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  who        TEXT NOT NULL,
  message_id INTEGER,
  name       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  mime       TEXT NOT NULL DEFAULT '',
  stored     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);

/* A chat's topic is written by the site and kept up to date, until the owner names it themselves. */
addColumns('ai_chats', [
  ['title_custom', 'title_custom INTEGER NOT NULL DEFAULT 0'],
]);

/* The account a support ticket was written from, if any; and who on staff
   has taken it. Once somebody has, only they (plus anyone they bring in, and
   the owner) answer it. */
addColumns('tickets', [
  ['account_id', 'account_id INTEGER'],
  ['claimed_by', 'claimed_by INTEGER'],
  ['claimed_at', 'claimed_at TEXT'],
]);
/* Which member of staff wrote a reply, so it shows their name, role and color as they are now. */
addColumns('ticket_messages', [
  ['who', "who TEXT NOT NULL DEFAULT ''"],
]);
db.exec(`
CREATE TABLE IF NOT EXISTS ticket_helpers (
  ticket_id  INTEGER NOT NULL,
  staff_id   INTEGER NOT NULL,
  added_by   TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (ticket_id, staff_id)
);
`);

addColumns('visitors', [
  ['ip', "ip TEXT NOT NULL DEFAULT ''"],
  ['who', "who TEXT NOT NULL DEFAULT ''"],
]);

/* How long each kind of visitor spends on each tab/section, in hourly
   buckets so the Viewers page can add up any window (the last hour, day, week,
   month, year, or all of it). It is anonymous: a bucket is just
   (hour, kind, tab) -> seconds, never tied to a person. `bucket` is the hour as
   a whole number (epoch milliseconds / 3,600,000).

   An earlier version kept one running total per (kind, tab) with no time. Those
   rows cannot be placed in an hour, so that throwaway analytics table is
   dropped first and rebuilt with the bucketed shape -- which must happen before
   the CREATE below, or the index on `bucket` would hit the old column-less
   table. This touches no account, staff, role or schedule data. */
(function dropOldTabTime() {
  try {
    const cols = db.prepare('PRAGMA table_info(tab_time)').all().map((c) => c.name);
    if (cols.length && !cols.includes('bucket')) { db.exec('DROP TABLE tab_time'); console.log('  [migrate] old tab_time dropped; rebuilding with hourly buckets'); }
  } catch { /* no table yet: the CREATE below makes it */ }
})();
db.exec(`
CREATE TABLE IF NOT EXISTS tab_time (
  bucket  INTEGER NOT NULL,
  kind    TEXT NOT NULL,
  tab     TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, kind, tab)
);
CREATE INDEX IF NOT EXISTS tab_time_bucket ON tab_time(bucket);`);

/* Which browsers have seen an "update notice" pop-up, so the staff screen can
   show how many people have seen it. One row per (notice, browser); the browser
   is the same anonymous visitor id presence uses, so it counts people roughly
   once each without naming anybody. notice_key is "audience:id". */
db.exec(`
CREATE TABLE IF NOT EXISTS notice_seen (
  notice_key TEXT NOT NULL,
  vid        TEXT NOT NULL,
  at         TEXT NOT NULL,
  PRIMARY KEY (notice_key, vid)
);`);

/* IP addresses are no longer collected (see addressOf). Wipe any that older
   databases still hold, once, so nothing is left behind on disk. This clears
   only addresses -- never any staff, role, schedule or account data. */
(function clearStoredAddresses() {
  for (const stmt of [
    "UPDATE audit SET ip = '' WHERE ip <> ''",
    "UPDATE visitors SET ip = '' WHERE ip <> ''",
    "UPDATE login_requests SET ip = '' WHERE ip <> ''",
  ]) {
    try { const r = db.prepare(stmt).run(); if (r.changes) console.log(`  [migrate] cleared ${r.changes} stored IP address(es)`); }
    catch { /* a table an older database has not grown yet */ }
  }
})();

addColumns('sessions', [
  // This device's copy of the account's data key, locked with its session cookie (vault.js).
  ['dek', "dek TEXT NOT NULL DEFAULT ''"],
  ['student_id', 'student_id INTEGER'],
  ['staff_id', 'staff_id INTEGER'],
  ['view_as', 'view_as TEXT'],
  ['last_seen_at', 'last_seen_at TEXT'],
]);
/* A role has a color, like a role on a chat server. Empty means none. */
addColumns('roles', [
  ['color', "color TEXT NOT NULL DEFAULT ''"],
]);

/* Somebody can hold several roles at once. What they may do is everything any
   of their roles allows; the highest one in the order is their "top role",
   which decides who outranks whom and what color their name is.
   staff.role_key is kept pointing at that top role, so older code and plain
   queries that only want one answer still get the right one. */
db.exec(`
CREATE TABLE IF NOT EXISTS staff_temp (
  id          INTEGER PRIMARY KEY,
  staff_id    INTEGER NOT NULL,
  kind        TEXT NOT NULL,            -- role_add, role_remove, perm_allow, perm_deny
  ref         TEXT NOT NULL,            -- the role key or the permission key
  until       TEXT NOT NULL,            -- when it goes back by itself
  by_name     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS staff_temp_staff ON staff_temp (staff_id, until);
CREATE TABLE IF NOT EXISTS staff_roles (
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  role_key TEXT NOT NULL,
  PRIMARY KEY (staff_id, role_key)
);
INSERT OR IGNORE INTO staff_roles (staff_id, role_key)
  SELECT s.id, s.role_key FROM staff s WHERE NOT EXISTS (SELECT 1 FROM staff_roles x WHERE x.staff_id = s.id);
`);

/* A locked staff ID can be looked at and given a new password by an owner,
   and that is all: no editing, no switching off, no deleting. */
addColumns('staff', [
  ['locked', 'locked INTEGER NOT NULL DEFAULT 0'],
  // A staff ID is also a profile: a picture (a file in data/uploads/avatars),
  // a line about themselves and a short status.
  ['avatar', "avatar TEXT NOT NULL DEFAULT ''"],
  ['avatar_at', "avatar_at TEXT NOT NULL DEFAULT ''"],
  ['about', "about TEXT NOT NULL DEFAULT ''"],
  ['status', "status TEXT NOT NULL DEFAULT ''"],
  // Permissions given to, or taken from, this one person on top of their roles.
  ['perms_allow', "perms_allow TEXT NOT NULL DEFAULT '[]'"],
  ['perms_deny', "perms_deny TEXT NOT NULL DEFAULT '[]'"],
  // What their sign-in code (the barcode on My profile) holds. Not a password:
  // scanning it only asks, and somebody already signed in has to say yes.
  ['scan_code', "scan_code TEXT NOT NULL DEFAULT ''"],
  // Whether a message they send is also announced on their own other devices.
  ['notify_own', 'notify_own INTEGER NOT NULL DEFAULT 1'],
  // Replaces notify_own, which started switched on: a person's own messages are
  // not announced on their other devices unless they ask for it.
  ['tell_own', 'tell_own INTEGER NOT NULL DEFAULT 0'],
  // Hidden: left out of the list of members down the side of the staff console.
  ['hidden', 'hidden INTEGER NOT NULL DEFAULT 0'],
  // The list of members is not shown to this person at all.
  ['no_members', 'no_members INTEGER NOT NULL DEFAULT 0'],
  // Suspended until this moment (an ISO time): no staff access until then, and it lifts by itself.
  ['suspended_until', 'suspended_until TEXT'],
]);

/* A read-only chat is one only chat managers can write in. kind is 'chat'
   (the ones in the list), 'dm' (two people; dm_key is their two staff ids)
   or 'group' (whoever its starter, owner_who, put in it). */
addColumns('chat_channels', [
  ['read_only', 'read_only INTEGER NOT NULL DEFAULT 0'],
  ['kind', "kind TEXT NOT NULL DEFAULT 'chat'"],
  ['dm_key', "dm_key TEXT NOT NULL DEFAULT ''"],
  ['owner_who', "owner_who TEXT NOT NULL DEFAULT ''"],
  /* A thread (kind 'thread') lives inside the chat parent_id. root_message_id is
     the message it was started from, if any. Locked: only people who may lock
     threads can write. Archived: closed, off the list until it is reopened.
     private = 1 on a thread means only the people invited to it see it. */
  ['parent_id', 'parent_id INTEGER'],
  ['root_message_id', 'root_message_id INTEGER'],
  ['locked', 'locked INTEGER NOT NULL DEFAULT 0'],
  ['archived', 'archived INTEGER NOT NULL DEFAULT 0'],
]);
/* Somebody kicked from a thread: they cannot open it until invited back. */
/* The discussion about one staff application. Two rooms: 'applicant' (staff
   and the applicant; shown to the applicant only while applicant_on is set
   and it has not ended) and 'staff' (staff only, about the applicant).
   muted: nobody can write in the applicant room. ended_at: both are closed. */
/* (Further down: applicant_edit / applicant_delete say whether the applicant may
   change or remove their own messages; rev goes up whenever a message is
   edited or deleted, so open pages know to read the room again.) */
db.exec(`CREATE TABLE IF NOT EXISTS app_discussions (
  app_id       INTEGER PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  applicant_on INTEGER NOT NULL DEFAULT 0,
  muted        INTEGER NOT NULL DEFAULT 0,
  ended_at     TEXT,
  ended_by     TEXT NOT NULL DEFAULT '',
  applicant_read_id INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS app_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id     INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  room       TEXT NOT NULL,
  who        TEXT NOT NULL,
  author     TEXT NOT NULL,
  from_applicant INTEGER NOT NULL DEFAULT 0,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS app_messages_app ON app_messages(app_id, room, id);
CREATE TABLE IF NOT EXISTS app_disc_overrides (
  app_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind   TEXT NOT NULL,
  ref    TEXT NOT NULL,
  perm   TEXT NOT NULL,
  value  TEXT NOT NULL,
  PRIMARY KEY (app_id, kind, ref, perm)
);`);
/* How far each member of staff has read each side of a discussion. */
db.exec(`CREATE TABLE IF NOT EXISTS app_reads (
  app_id  INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  room    TEXT NOT NULL,
  who     TEXT NOT NULL,
  last_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, room, who)
);`);
addColumns('app_discussions', [
  ['applicant_edit', 'applicant_edit INTEGER NOT NULL DEFAULT 0'],
  ['applicant_delete', 'applicant_delete INTEGER NOT NULL DEFAULT 0'],
  ['rev', 'rev INTEGER NOT NULL DEFAULT 0'],
]);
/* A 6-digit code emailed to somebody who forgot their password. Kept only as
   a hash; good for 15 minutes and five tries. One at a time for an account. */
db.exec(`CREATE TABLE IF NOT EXISTS email_codes (
  student_id INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  sent_at    TEXT NOT NULL
);`);
db.exec(`CREATE TABLE IF NOT EXISTS chat_thread_kicks (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  staff_id   INTEGER NOT NULL,
  kicked_by  TEXT NOT NULL DEFAULT '',
  kicked_at  TEXT NOT NULL,
  PRIMARY KEY (channel_id, staff_id)
);
CREATE INDEX IF NOT EXISTS chat_channels_parent ON chat_channels(parent_id);`);
/* Lunches sit inside a class block rather than replacing it: the big countdown
   stays on the class, and each lunch gets a small timer of its own. */
/* A chat message can be edited by its writer, and can answer another one. */
addColumns('chat_messages', [
  ['edited_at', 'edited_at TEXT'],
  ['reply_to', 'reply_to INTEGER'],
  ['changed_at', 'changed_at TEXT'],   // edit, reaction or pin: tells open pages to redraw it
  ['pinned_at', 'pinned_at TEXT'],
  ['pinned_by', 'pinned_by TEXT'],
]);

/* Whether people whose heading is this role are listed under it in the
   members list (on), or with everybody else under "Online" (off). */
addColumns('roles', [
  ['hoist', 'hoist INTEGER NOT NULL DEFAULT 1'],
  // Shown under another role in the members list, as a smaller sub-heading (that role's key; '' = its own heading).
  ['display_under', "display_under TEXT NOT NULL DEFAULT ''"],
  // Whether it is listed on the Role Ladder table. Taking it off the table leaves the role itself alone.
  ['on_ladder', 'on_ladder INTEGER NOT NULL DEFAULT 1'],
]);

/* A poll started inside a staff chat belongs to that chat (and to whoever started it). */
addColumns('polls', [
  ['channel_id', 'channel_id INTEGER'],
  ['created_who', "created_who TEXT NOT NULL DEFAULT ''"],
]);

addColumns('templates', [
  ['lunches', "lunches TEXT NOT NULL DEFAULT '[]'"],
]);
addColumns('tickets', [
  ['closed_at', 'closed_at TEXT'],
  ['closed_by', "closed_by TEXT NOT NULL DEFAULT ''"],
]);
addColumns('ticket_messages', [
  ['internal', 'internal INTEGER NOT NULL DEFAULT 0'],
]);

/* Applications were first tied to a staff ID and nothing else. SQLite cannot
   relax NOT NULL in place, so the table is rebuilt once. */
(function migrateApplications() {
  const cols = db.prepare('PRAGMA table_info(applications)').all();
  if (!cols.length || cols.some((c) => c.name === 'owner_key')) return;
  db.exec(`
    ALTER TABLE applications RENAME TO applications_old;
    CREATE TABLE applications (
      id          INTEGER PRIMARY KEY,
      staff_id    INTEGER UNIQUE REFERENCES staff(id) ON DELETE CASCADE,
      owner_key   TEXT UNIQUE,
      name        TEXT NOT NULL DEFAULT '',
      email       TEXT NOT NULL DEFAULT '',
      answers     TEXT NOT NULL DEFAULT '[]',
      status      TEXT NOT NULL DEFAULT 'submitted',
      note        TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    INSERT INTO applications (id, staff_id, answers, status, note, reviewed_by, created_at, updated_at)
      SELECT id, staff_id, answers, status, note, reviewed_by, created_at, updated_at FROM applications_old;
    DROP TABLE applications_old;
  `);
  console.log('  [migrate] applications can now belong to a browser as well as a staff ID');
})();

/* ---------- shared access passwords ---------- */

const PASSWORD_ALPHABET =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+-<=>?@[]^_{|}~';

/* Letters, numbers and symbols, drawn without modulo bias, and re-rolled until
   it actually contains one of each. The student password is 20 characters --
   it gets read out and typed by a class. Everything staff use is 50. */
const PASSWORD_LENGTH = { student: 20, applicant: 20, staff: 50 };

function generatePassword(length = 20) {
  const has = (re, s) => re.test(s);
  for (let attempt = 0; attempt < 40; attempt++) {
    let out = '';
    while (out.length < length) {
      for (const byte of crypto.randomBytes(length * 2)) {
        if (byte < 256 - (256 % PASSWORD_ALPHABET.length)) {
          out += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
          if (out.length === length) break;
        }
      }
    }
    if (has(/[a-z]/, out) && has(/[A-Z]/, out) && has(/[0-9]/, out) && has(/[^a-zA-Z0-9]/, out)) return out;
  }
  return null;
}

const currentPassword = (level) =>
  db.prepare('SELECT * FROM password_history WHERE level = ? AND retired_at IS NULL ORDER BY id DESC LIMIT 1').get(level);

function setPassword(level, password, setBy) {
  const change = db.transaction(() => {
    db.prepare('UPDATE password_history SET retired_at = ? WHERE level = ? AND retired_at IS NULL').run(now(), level);
    db.prepare('INSERT INTO password_history (level, password, set_by, set_at) VALUES (?,?,?,?)')
      .run(level, password, setBy || 'system', now());
  });
  change();
  return currentPassword(level);
}

/* ---------- settings ---------- */

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
  settingsCache = null;
}

/* Every setting, read and parsed. This is asked for many times on every
   request (the bell schedule, the calendar, the site's wording...), so it
   is kept in memory and read again only when a setting is written: here
   (setSetting) or by another program on the same database (data_version
   changes then). Reading and parsing all of it each time was a large part
   of the server's CPU. Callers get their own top-level copy. */
let settingsCache = null, settingsVersion = -1;
function allSettings() {
  let v = -1;
  try { v = db.pragma('data_version', { simple: true }); } catch { /* fine */ }
  if (!settingsCache || v !== settingsVersion) {
    const out = { ...DEFAULT_SETTINGS };
    for (const row of db.prepare('SELECT key, value FROM settings').all()) {
      try { out[row.key] = JSON.parse(row.value); } catch { /* keep default */ }
    }
    settingsCache = out; settingsVersion = v;
  }
  return { ...settingsCache };
}

/* ---------- audit ---------- */
/*
   Everything that changes state, plus every sign-in and every refused
   password, lands here. The owner's Logs page is the only thing that reads it
   in full. IP addresses are never recorded: a bell timer has no use for them
   and keeping them is a privacy red flag for a school. The `ip` column is kept
   only so old databases still open; nothing is ever written into it.
*/

/* IP addresses are deliberately not collected. This always returns a blank, so
   nothing that calls it (the audit log, login requests, the visitor list) ever
   stores an address. Rate-limiting still keys off the address in memory only
   (see auth.js clientKey); that is never written down. */
const addressOf = () => '';

function log(actorUser, action, detail = '', req = null) {
  db.prepare(`INSERT INTO audit (user_id, actor, level, action, detail, ip, agent, created_at)
              VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)`).run(
    actorUser ? (actorUser.username || 'system') : 'system',
    actorUser ? (actorUser.access_level || '') : '',
    action,
    String(detail || '').slice(0, 1500),
    addressOf(req),
    req ? String(req.get('user-agent') || '').slice(0, 200) : '',
    now(),
  );
  /* An action the owner marked as critical: the owner is told right away. */
  try { require('./critical').check(db, actorUser, action, detail); } catch { /* never in the way of the change itself */ }
}

/* "site name: “PSH” → “PSH Bell”; tagline: “…” → “…”" -- one line a person can
   read in the log to see exactly what a save changed. */
function describeChanges(before, after, labels) {
  const show = (v) => {
    if (v === null || v === undefined || v === '') return 'nothing';
    if (Array.isArray(v)) return v.join(', ');
    const text = String(v);
    return `“${text.length > 90 ? `${text.slice(0, 90)}…` : text}”`;
  };
  const out = [];
  for (const [key, label] of Object.entries(labels)) {
    if (!(key in after)) continue;
    const a = before[key], b = after[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    out.push(`${label}: ${show(a)} → ${show(b)}`);
  }
  return out.join('; ');
}

/* ---------- first-run seed ---------- */

function seed() {
  // A brand-new database starts from the role ladder as written; the one-time
  // top-ups further down are for sites that already had roles of their own.
  const fresh = !db.prepare('SELECT 1 FROM roles').get();
  const insertRole = db.prepare(
    'INSERT INTO roles (key, name, description, permissions, rank, system, color) VALUES (@key, @name, @description, @permissions, @rank, @system, @color)'
  );
  /* The starting roles and bell schedules are made once, on a brand-new
     site. After that the owner decides: one they delete stays deleted (this
     used to put every missing one back each time the server started, so a
     deleted role or schedule "came back by itself"). Only the three built-in
     roles the site cannot work without -- Owner, Applicant, Student -- are
     always there; they cannot be deleted anyway. */
  const freshTemplates = !db.prepare('SELECT 1 FROM templates').get();
  const seededBefore = getSetting('defaults_made', false) || !fresh;
  for (const r of DEFAULT_ROLES) {
    if (seededBefore && !r.system) continue;
    const exists = db.prepare('SELECT 1 FROM roles WHERE key = ?').get(r.key);
    if (!exists) insertRole.run({ ...r, color: ROLE_COLORS[r.key] || '', permissions: JSON.stringify(r.permissions) });
  }

  /* Once, when role colors arrive: roles that already existed get a starting
     color each, so the chat is not all one color until somebody picks. */
  if (!fresh && !getSetting('seeded_role_colors', false)) setSetting('seeded_role_colors', true);   // see "An update never changes" below
  if (!getSetting('seeded_role_colors', false)) {
    const spare = ['#c9783c', '#5b8def', '#b0569e', '#3fa796', '#a3a13a'];
    let n = 0;
    for (const role of db.prepare("SELECT id, key FROM roles WHERE color = '' AND key <> 'member' ORDER BY rank DESC").all()) {
      db.prepare('UPDATE roles SET color = ? WHERE id = ?').run(ROLE_COLORS[role.key] || spare[n++ % spare.length], role.id);
    }
    setSetting('seeded_role_colors', true);
  }

  const insertTpl = db.prepare(
    'INSERT INTO templates (key, name, subtitle, color, sort, segments, updated_at) VALUES (@key, @name, @subtitle, @color, @sort, @segments, @updated_at)'
  );
  if (freshTemplates && !getSetting('defaults_made', false)) {
    for (const t of TEMPLATES) {
      const exists = db.prepare('SELECT 1 FROM templates WHERE key = ?').get(t.key);
      if (!exists) insertTpl.run({ ...t, segments: JSON.stringify(t.segments), updated_at: now() });
    }
  }
  setSetting('defaults_made', true);

  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (!db.prepare('SELECT 1 FROM settings WHERE key = ?').get(k)) setSetting(k, v);
  }

  /* The shared student and applicant passwords are gone: everybody signs in
     with an account. Done once: the passwords (current and old) are deleted,
     and anybody still in on one is signed out. */
  if (!getSetting('role_passwords_gone', false)) {
    db.prepare('DELETE FROM password_history').run();
    db.prepare('DELETE FROM sessions WHERE staff_id IS NULL AND student_id IS NULL').run();
    setSetting('role_passwords_gone', true);
  }

  /* There is no shared owner password, so there must always be an owner staff
     ID to get in with. A brand-new site gets one called "Owner"; start the
     server with --show-passwords to read its password. */
  /* Only on a brand-new database: an update never adds staff to a site that has any. */
  if (!db.prepare('SELECT 1 FROM staff LIMIT 1').get()) {
    const made = db.prepare(`INSERT INTO staff (name, email, password, role_key, locked, created_at, created_by, password_set_at)
                VALUES ('Owner', '', ?, 'owner', 1, ?, 'first run', ?)`).run(generatePassword(PASSWORD_LENGTH.staff), now(), now());
    db.prepare("INSERT OR IGNORE INTO staff_roles (staff_id, role_key) VALUES (?, 'owner')").run(made.lastInsertRowid);
  }

  /* The shared admin and owner passwords are gone: staff sign in on their own
     ID. Every admin and owner password, current and past, is deleted from the
     history, and anybody who was in on one is signed out. Only done once an
     owner staff ID exists, which the lines above guarantee. */
  const retired = db.prepare(`DELETE FROM password_history
    WHERE level NOT IN (${ACCESS_LEVELS.map(() => '?').join(',')})`).run(...ACCESS_LEVELS).changes;
  /* Account sessions have neither a staff ID nor an access level of their own
     and must be left alone: this line used to sign every ordinary account
     out each time the server started. */
  const dropped = db.prepare(`DELETE FROM sessions WHERE staff_id IS NULL AND student_id IS NULL
    AND (access_level IS NULL OR access_level NOT IN (${ACCESS_LEVELS.map(() => '?').join(',')}))`).run(...ACCESS_LEVELS).changes;
  if (retired) {
    log(null, 'password.changed', `shared admin and owner passwords removed, with their history — staff sign in on their own ID; ${dropped} session${dropped === 1 ? '' : 's'} signed out`);
    try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* busy -- it folds in later */ }
    console.log(`  [migrate] removed ${retired} shared admin/owner password record(s)`);
  }

  /* Once, when the second lot of chat permissions arrived: everybody who
     could write keeps being able to edit and delete their own messages and
     gains direct messages and group chats; everybody who could read keeps
     being able to scroll back. */
  /* The owner role is dark red. Set once, so a color picked afterwards on
     the Roles page is kept. */
  /* The line under the school name used to end by shouting where the password
     was. Taken off once; whatever the tagline says otherwise is kept. */
  /* An update never changes what the owner set. These one-time tidy-ups
     (role colors, role order, the tagline) only apply to a brand-new site;
     on a site that already exists they are marked done and change nothing. */
  if (!fresh) for (const k of ['tagline_tidied', 'zone_role_colors', 'owner_dark_red', 'role_chain_fixed', 'seeded_role_colors']) if (!getSetting(k, false)) setSetting(k, true);
  if (!getSetting('tagline_tidied', false)) {
    const t = String(getSetting('tagline', '') || '');
    const cut = t.replace(/\s*PASSWORD IS AT THE INFO BELOW!*\s*/i, ' ').trim();
    if (cut !== t) setSetting('tagline', cut);
    setSetting('tagline_tidied', true);
  }
  /* Staff IDs with a password of their own are gone: everybody signs in with
     an account, and staff are accounts that were given roles. Done once: a
     copy of the database is set aside first (data/bell-before-accounts.db),
     then every staff ID except the locked owner's is removed. What they
     wrote in the chat stays, under their names. */
  /* (This used to remove every staff ID but the owner's when staff moved to
     accounts. The owner's rule since: installing an update never adds or
     removes staff. So now it only marks the switch as made and removes
     nobody; anybody left over is removed by hand from Staff, if at all.) */
  if (!getSetting('accounts_only', false)) setSetting('accounts_only', true);
  /* The role colors of the three-zone table (titles.js), applied once to
     the roles that exist. After this the Roles page decides, as always. */
  if (!getSetting('zone_role_colors', false)) {
    const { ROLE_COLORS: ZONE } = require('./titles');
    for (const [key, color] of Object.entries(ZONE)) db.prepare('UPDATE roles SET color = ? WHERE key = ?').run(color, key);
    setSetting('zone_role_colors', true);
    setSetting('owner_dark_red', true);
  }
  if (!getSetting('owner_dark_red', false)) {
    db.prepare("UPDATE roles SET color = '#8b1a1a' WHERE key = 'owner'").run();
    setSetting('owner_dark_red', true);
  }
  /* The chain of roles, put right once. Jr. Admin had ended up near the bottom
     of the order (under Support) because of how the two admin roles were
     renamed long ago; it belongs directly under Administrator. Only the
     order changes: what each role is allowed to do is left exactly as it is.
     Where Jr. Admin still had the very same color as Administrator it gets
     a light red of its own, so the two can be told apart. */
  if (!getSetting('role_chain_fixed', false)) {
    const { slotOf } = require('./titles');
    const middle = db.prepare("SELECT id, key, name, rank, color FROM roles WHERE key NOT IN ('owner', 'member') ORDER BY rank DESC, id").all();
    const admin = middle.find((r) => slotOf(r) === 'admin'), jr = middle.find((r) => slotOf(r) === 'jr-admin');
    if (admin && jr) {
      const order = middle.filter((r) => r !== jr);
      order.splice(order.indexOf(admin) + 1, 0, jr);
      const moved = order.map((r) => r.key).join() !== middle.map((r) => r.key).join();
      const recolor = (jr.color || '').toLowerCase() === (admin.color || '').toLowerCase();
      db.transaction(() => {
        if (moved) {
          // Numbered from the bottom up, the way moving a role on the Role ladder page does it.
          order.forEach((r, i) => db.prepare('UPDATE roles SET rank = ? WHERE id = ?').run(order.length - i, r.id));
          db.prepare("UPDATE roles SET rank = 100 WHERE key = 'owner'").run();
          db.prepare("UPDATE roles SET rank = 0 WHERE key = 'member'").run();
          // Everybody's top role, worked out again from the new order.
          for (const s of db.prepare('SELECT id, role_key FROM staff').all()) {
            const top = db.prepare('SELECT r.key FROM staff_roles sr JOIN roles r ON r.key = sr.role_key WHERE sr.staff_id = ? ORDER BY r.rank DESC, r.name LIMIT 1').get(s.id);
            if (top && top.key !== s.role_key) db.prepare('UPDATE staff SET role_key = ? WHERE id = ?').run(top.key, s.id);
          }
        }
        if (recolor) db.prepare("UPDATE roles SET color = '#f87171' WHERE id = ?").run(jr.id);
      })();
      if (moved) log(null, 'role.reordered', `${jr.name} moved to sit directly under ${admin.name} — top to bottom: Owner, ${order.map((r) => r.name).join(', ')}`);
      if (recolor) log(null, 'role.updated', `${jr.name} — color: ${jr.color || 'none'} → #f87171 (it had the same color as ${admin.name})`);
      if (moved) console.log(`  [migrate] role chain: ${jr.name} now sits under ${admin.name}`);
    }
    setSetting('role_chain_fixed', true);
  }
  /* Staff Manager is gone (the owner's call, 2026-11-19). Removed once: the
     role, and anybody's hold on it. Somebody whose only role it was is left
     with no role, so with no staff access; the log says who. */
  if (!getSetting('staff_manager_removed', false)) {
    const role = db.prepare("SELECT * FROM roles WHERE key = 'staff-manager'").get();
    /* Never takes a role away from anybody (an update does not change who is
       on staff): if somebody holds it, the role stays for the owner to deal with. */
    const held = role && db.prepare("SELECT 1 FROM staff_roles WHERE role_key = 'staff-manager' LIMIT 1").get();
    if (held) console.log('  [migrate] Staff Manager kept: somebody holds it. Delete it from Staff → Roles if you want it gone.');
    if (role && !held) {
      const alone = db.prepare(`SELECT s.name FROM staff s JOIN staff_roles a ON a.staff_id = s.id AND a.role_key = 'staff-manager'
        WHERE NOT EXISTS (SELECT 1 FROM staff_roles b WHERE b.staff_id = s.id AND b.role_key <> 'staff-manager')`).all().map((r) => r.name);
      db.transaction(() => {
        db.prepare("DELETE FROM staff_roles WHERE role_key = 'staff-manager'").run();
        db.prepare("DELETE FROM chat_members WHERE kind = 'role' AND ref = 'staff-manager'").run();
        db.prepare("DELETE FROM chat_overrides WHERE kind = 'role' AND ref = 'staff-manager'").run();
        db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
        for (const s of db.prepare("SELECT id FROM staff WHERE role_key = 'staff-manager'").all()) {
          const top = db.prepare('SELECT r.key FROM staff_roles sr JOIN roles r ON r.key = sr.role_key WHERE sr.staff_id = ? ORDER BY r.rank DESC LIMIT 1').get(s.id);
          db.prepare('UPDATE staff SET role_key = ? WHERE id = ?').run(top ? top.key : 'member', s.id);
        }
      })();
      log(null, 'role.deleted', `Staff Manager — removed${alone.length ? `; left with no role: ${alone.join(', ')}` : ''}`);
      console.log('  [migrate] the Staff Manager role was removed');
    }
    setSetting('staff_manager_removed', true);
  }
  /* "Run polls" became three permissions (view, create, delete). A role that
     had it gets all three, so nobody loses anything. */
  if (!getSetting('polls_split', false)) {
    for (const role of db.prepare('SELECT id, permissions FROM roles').all()) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { continue; }
      if (!Array.isArray(perms) || !perms.includes('polls.manage')) continue;
      const next = perms.filter((p) => p !== 'polls.manage');
      for (const p of ['polls.view', 'polls.create', 'polls.delete']) if (!next.includes(p)) next.push(p);
      db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(next), role.id);
    }
    setSetting('polls_split', true);
  }
  /* Voice chat got permissions of its own. A role that could use it keeps
     everything it could do (start calls, private ones, talk, video, screen,
     invite); moderating and joining every call are new and given to nobody. */
  if (!getSetting('vc_split', false)) {
    for (const role of db.prepare('SELECT id, permissions FROM roles').all()) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { continue; }
      if (!Array.isArray(perms) || !perms.includes('vc.use')) continue;
      const add = ['vc.start', 'vc.private', 'vc.speak', 'vc.video', 'vc.screen', 'vc.invite'].filter((p) => !perms.includes(p));
      if (add.length) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...perms, ...add]), role.id);
    }
    setSetting('vc_split', true);
  }
  /* Roles and staff got finer permissions. Whoever could edit roles can still
     view, create and delete them; whoever could manage staff can still view
     them, give and take roles, and make temporary changes. Nobody loses
     anything; the new ones can then be given on their own. */
  if (!getSetting('perm_split_2', false)) {
    const grow = (perms) => {
      const out = [...perms];
      if (perms.includes('roles.manage')) for (const p of ['roles.view', 'roles.create', 'roles.delete']) if (!out.includes(p)) out.push(p);
      if (perms.includes('staff.manage')) for (const p of ['staff.view', 'staff.roles', 'staff.temp']) if (!out.includes(p)) out.push(p);
      return out;
    };
    for (const role of db.prepare('SELECT id, permissions FROM roles').all()) {
      let perms = []; try { perms = JSON.parse(role.permissions); } catch { continue; }
      if (!Array.isArray(perms)) continue;
      const next = grow(perms); if (next.length !== perms.length) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(next), role.id);
    }
    try {
      for (const s of db.prepare("SELECT id, perms_allow FROM staff WHERE perms_allow IS NOT NULL AND perms_allow <> '[]'").all()) {
        let perms = []; try { perms = JSON.parse(s.perms_allow); } catch { continue; }
        if (!Array.isArray(perms)) continue;
        const next = grow(perms); if (next.length !== perms.length) db.prepare('UPDATE staff SET perms_allow = ? WHERE id = ?').run(JSON.stringify(next), s.id);
      }
    } catch { /* an older database without per-person permissions */ }
    setSetting('perm_split_2', true);
  }
  if (!getSetting('granted_chat_more', false)) {
    for (const role of (fresh ? [] : db.prepare("SELECT id, permissions FROM roles WHERE key NOT IN ('owner', 'member')").all())) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { perms = []; }
      if (!Array.isArray(perms)) continue;
      const add = [];
      if (perms.includes('chat.use')) add.push('chat.history');
      if (perms.includes('chat.send') || perms.includes('chat.use')) add.push('chat.edit_own', 'chat.delete_own', 'chat.dm', 'chat.group');
      const next = [...perms, ...add.filter((p) => !perms.includes(p))];
      if (next.length !== perms.length) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(next), role.id);
    }
    setSetting('granted_chat_more', true);
  }

  /* Once, when the chat permissions were split up: what "use the chat" and
     "manage chats" used to allow by themselves is handed to the roles that
     had them, so nobody loses anything they could do the day before. */
  /* Once, when application discussions arrive: a role that reviews applications
     can read both sides and write in the staff one; a role that accepts and
     declines can also write to the applicant and manage discussions. */
  if (!getSetting('granted_app_discuss', false)) {
    for (const role of (fresh ? [] : db.prepare("SELECT id, permissions FROM roles WHERE key NOT IN ('owner', 'member')").all())) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { perms = []; }
      if (!Array.isArray(perms)) continue;
      const add = [];
      if (perms.includes('apps.review') || perms.includes('apps.decide')) add.push('apps.discuss', 'apps.discuss_staff_write', 'apps.discuss_applicant_read');
      if (perms.includes('apps.decide')) add.push('apps.discuss_applicant_write', 'apps.discuss_manage');
      const next = [...perms, ...add.filter((p) => !perms.includes(p))];
      if (next.length !== perms.length) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(next), role.id);
    }
    setSetting('granted_app_discuss', true);
  }

  /* Once, when editing and deleting arrive in application discussions: whoever
     could write in them can edit and delete their own; whoever manages them
     can delete anybody's. */
  if (!getSetting('granted_app_discuss_edit', false)) {
    for (const role of (fresh ? [] : db.prepare("SELECT id, permissions FROM roles WHERE key NOT IN ('owner', 'member')").all())) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { perms = []; }
      if (!Array.isArray(perms)) continue;
      const add = [];
      if (perms.includes('apps.discuss_staff_write') || perms.includes('apps.discuss_applicant_write')) add.push('apps.discuss_edit_own', 'apps.discuss_delete_own');
      if (perms.includes('apps.discuss_manage')) add.push('apps.discuss_delete_any');
      const next = [...perms, ...add.filter((p) => !perms.includes(p))];
      if (next.length !== perms.length) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(next), role.id);
    }
    setSetting('granted_app_discuss_edit', true);
  }

  /* Once, when threads arrive: a role that can write in the chat can see,
     start, write in and run its own threads; a role that manages chats gets
     the rest. Roles themselves are not touched in any other way. */
  if (!getSetting('granted_chat_threads', false)) {
    for (const role of (fresh ? [] : db.prepare("SELECT id, permissions FROM roles WHERE key NOT IN ('owner', 'member')").all())) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { perms = []; }
      if (!Array.isArray(perms)) continue;
      const add = [];
      if (perms.includes('chat.use')) add.push('chat.threads');
      if (perms.includes('chat.send')) add.push('chat.thread_create', 'chat.thread_send', 'chat.thread_own');
      if (perms.includes('chat.manage')) add.push('chat.threads', 'chat.thread_create', 'chat.thread_send', 'chat.thread_own', 'chat.thread_private', 'chat.thread_invite', 'chat.thread_kick', 'chat.thread_rename', 'chat.thread_lock', 'chat.thread_delete', 'chat.thread_see_private');
      const next = [...perms, ...add.filter((p, i) => !perms.includes(p) && add.indexOf(p) === i)];
      if (next.length !== perms.length) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(next), role.id);
    }
    setSetting('granted_chat_threads', true);
  }

  if (!getSetting('granted_chat_split', false)) {
    for (const role of (fresh ? [] : db.prepare("SELECT id, permissions FROM roles WHERE key NOT IN ('owner', 'member')").all())) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { perms = []; }
      if (!Array.isArray(perms)) continue;
      const add = [];
      if (perms.includes('chat.use')) add.push('chat.send', 'chat.attach', 'chat.react');
      if (perms.includes('chat.manage')) add.push('chat.pin', 'chat.delete_any');
      const next = [...perms, ...add.filter((p) => !perms.includes(p))];
      if (next.length !== perms.length) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(next), role.id);
    }
    setSetting('granted_chat_split', true);
  }

  /* Once, when pings arrive: every role that can use the chat can ping people
     and roles. @everyone is not handed out -- that one is the owner's call. */
  if (!getSetting('granted_chat_ping', false)) {
    for (const role of (fresh ? [] :  db.prepare("SELECT id, permissions FROM roles WHERE key NOT IN ('owner', 'member')").all())) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { perms = []; }
      if (Array.isArray(perms) && perms.includes('chat.use') && !perms.includes('chat.ping')) {
        db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...perms, 'chat.ping']), role.id);
      }
    }
    setSetting('granted_chat_ping', true);
  }

  /* Once, when the staff chat first arrives: every role that can already open
     the staff console gets to use the chat, so it is not an empty room until
     somebody finds the tickbox. After that it is the owner's to change. */
  if (!getSetting('granted_chat_use', false)) {
    for (const role of (fresh ? [] :  db.prepare("SELECT id, permissions FROM roles WHERE key NOT IN ('owner', 'member')").all())) {
      let perms = [];
      try { perms = JSON.parse(role.permissions); } catch { perms = []; }
      if (Array.isArray(perms) && perms.includes('staff.access') && !perms.includes('chat.use')) {
        db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...perms, 'chat.use']), role.id);
      }
    }
    setSetting('granted_chat_use', true);
  }

  if (!db.prepare('SELECT 1 FROM chat_channels').get()) {
    db.prepare('INSERT INTO chat_channels (name, topic, private, sort, created_at, created_by) VALUES (?,?,0,0,?,?)')
      .run('general', 'Everybody on staff.', now(), 'first run');
  }
}
seed();

module.exports = {
  db, now, getSetting, setSetting, allSettings, log, describeChanges, DATA_DIR, addressOf,
  generatePassword, PASSWORD_LENGTH, currentPassword, setPassword,
};
