/* Personal data that only its owner can read.

   Grades, the planner's titles and notes, and the class names a student gives
   their blocks are stored encrypted. Each account has its own random key (the
   "data key"). That key is never stored as it is: only locked, three ways --
     dek_pw   locked with the account's password
     dek_pin  locked with its 6-digit recovery PIN
     sessions.dek   locked with that device's session cookie, which the
                    database only ever holds as a hash
   So the database on its own -- a backup, or somebody reading it -- has
   nothing that opens the data. The server opens it only while the person is
   signed in on a device, or as they type their password or PIN.

   The price, by design: somebody who forgets both their password and their
   PIN loses what was encrypted. Nobody, the owner included, can get it back.

   A stored value starting "enc1:" is encrypted; anything else is from before
   this and is read as it is, then encrypted the next time it is saved. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, DATA_DIR } = require('./db');

/* The server's own key (data/vault.key): one more lock on each account's data
   key, so a device that is signed in can always open its owner's data --
   nobody is ever asked to unlock, and nobody is signed out to get one. It is a
   file of its own, never in the database, never in a backup or an update file:
   the database and backups on their own still open nothing. */
let escrow = null;
function escrowKey() {
  if (escrow) return escrow;
  const file = path.join(DATA_DIR, 'vault.key');
  try { escrow = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64'); if (escrow.length === 32) return escrow; } catch { /* not made yet */ }
  escrow = crypto.randomBytes(32);
  fs.writeFileSync(file, escrow.toString('base64'), { mode: 0o600 });
  return escrow;
}

const PREFIX = 'enc1:';
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const newDek = () => crypto.randomBytes(32);

/* A key from something typed (password or PIN): slow on purpose. */
const slowKey = (secret, salt) => crypto.scryptSync(String(secret), salt, 32, { N: 16384, r: 8, p: 1 });
/* A key from a session cookie: it is already long and random, so a quick one is fine. */
const sessionKey = (token) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(token)), Buffer.alloc(0), Buffer.from('bell-session-dek'), 32));

function lock(key, plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function unlock(key, b64) {
  try {
    const buf = Buffer.from(String(b64), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
  } catch { return null; }
}

/* The data key, locked with a password or PIN: { s: salt, w: locked key }. */
const wrapWith = (secret, dek) => { const salt = crypto.randomBytes(16); return JSON.stringify({ s: salt.toString('base64'), w: lock(slowKey(secret, salt), dek) }); };
const unwrapWith = (secret, stored) => { try { const o = JSON.parse(stored); return unlock(slowKey(secret, Buffer.from(o.s, 'base64')), o.w); } catch { return null; } };

/* ---------------------------- values ---------------------------- */
const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);
const seal = (dek, text) => PREFIX + lock(dek, Buffer.from(String(text == null ? '' : text), 'utf8'));
/* -> the text; a value from before encryption as it is; null when it is
   encrypted and there is no key (or the wrong one). */
function open(dek, v) {
  if (!isSealed(v)) return v == null ? '' : v;
  if (!dek) return null;
  const out = unlock(dek, v.slice(PREFIX.length));
  return out ? out.toString('utf8') : null;
}

/* ---------------------------- keys ---------------------------- */
/* This device's key: from the session cookie; failing that (a device signed
   in before keys, or by a way that had none), from the server's lock -- and
   then the session keeps a copy. An account with no key at all gets one now,
   and what it had is encrypted under it. */
function dekOf(req) {
  if (!req || !req.user || !req.user.student_id || !req.sessionToken) return null;
  if (req._dek !== undefined) return req._dek;
  let dek = null;
  /* The owner's temporary test student: a key of its own (never the owner's), kept under the server's lock. */
  if (req.testing) {
    try { const student = db.prepare('SELECT id, dek_srv FROM students WHERE id = ?').get(req.user.student_id); dek = serverDek(student); if (!dek && student) { dek = newDek(); keepOnServer(student.id, dek); } } catch { dek = null; }
    req._dek = dek; return dek;
  }
  try {
    const row = db.prepare('SELECT dek FROM sessions WHERE token_hash = ?').get(hashToken(req.sessionToken));
    if (row && row.dek) dek = unlock(sessionKey(req.sessionToken), row.dek);
    if (dek) keepOnServer(req.user.student_id, dek);   // only fills it in if the server's lock has none yet
    if (!dek) {
      const student = db.prepare('SELECT id, dek_pw, dek_srv FROM students WHERE id = ?').get(req.user.student_id);
      dek = serverDek(student);
      if (!dek && student && !student.dek_pw) { dek = newDek(); keepOnServer(student.id, dek); sealAll(student.id, dek); }
      if (dek) attach(req.sessionToken, dek);
    }
  } catch { dek = null; }
  req._dek = dek;
  return dek;
}
/* Give a session (by its cookie) the key. */
function attach(token, dek) {
  if (!token || !dek) return;
  db.prepare('UPDATE sessions SET dek = ? WHERE token_hash = ?').run(lock(sessionKey(token), dek), hashToken(token));
}

/* Encrypt everything of this account's that is still stored as plain text. */
function sealAll(studentId, dek) {
  db.transaction(() => {
    const s = db.prepare('SELECT classes FROM students WHERE id = ?').get(studentId);
    if (s && s.classes && !isSealed(s.classes) && s.classes !== '{}') db.prepare('UPDATE students SET classes = ? WHERE id = ?').run(seal(dek, s.classes), studentId);
    try {
      const g = db.prepare('SELECT data FROM grade_books WHERE student_id = ?').get(studentId);
      if (g && g.data && !isSealed(g.data)) db.prepare('UPDATE grade_books SET data = ? WHERE student_id = ?').run(seal(dek, g.data), studentId);
    } catch { /* no gradebook table yet */ }
    for (const p of db.prepare('SELECT id, title, notes FROM planner_items WHERE student_id = ?').all(studentId)) {
      if (!isSealed(p.title) || (p.notes && !isSealed(p.notes))) {
        db.prepare('UPDATE planner_items SET title = ?, notes = ? WHERE id = ?').run(isSealed(p.title) ? p.title : seal(dek, p.title), !p.notes || isSealed(p.notes) ? p.notes : seal(dek, p.notes), p.id);
      }
    }
  })();
}
/* The key is gone for good (password and PIN both lost): what was encrypted
   cannot be read by anybody, so it is cleared rather than kept as noise. */
function dropSealed(studentId) {
  db.transaction(() => {
    const s = db.prepare('SELECT classes FROM students WHERE id = ?').get(studentId);
    if (s && isSealed(s.classes)) db.prepare("UPDATE students SET classes = '{}' WHERE id = ?").run(studentId);
    try { db.prepare("DELETE FROM grade_books WHERE student_id = ? AND data LIKE 'enc1:%'").run(studentId); } catch { /* fine */ }
    db.prepare("DELETE FROM planner_items WHERE student_id = ? AND title LIKE 'enc1:%'").run(studentId);
    try { db.prepare("DELETE FROM personal_docs WHERE student_id = ? AND data LIKE 'enc1:%'").run(studentId); } catch { /* no such table yet */ }
  })();
}

/* The key as the server's own lock keeps it, and keeping it there. */
const serverDek = (student) => (student && student.dek_srv ? unlock(escrowKey(), student.dek_srv) : null);
const keepOnServer = (studentId, dek) => { try { db.prepare("UPDATE students SET dek_srv = ? WHERE id = ? AND dek_srv = ''").run(lock(escrowKey(), dek), studentId); } catch { /* fine */ } };

/* Signed in with the right password: their key -- opened with the password,
   or else with the server's lock (a password changed some other way), or made
   now the first time, with everything they already had encrypted under it. */
function fromPassword(student, password) {
  let dek = student.dek_pw ? unwrapWith(password, student.dek_pw) : null;
  if (!dek) dek = serverDek(student);
  let fresh = false;
  if (!dek) { if (student.dek_pw) dropSealed(student.id); dek = newDek(); fresh = true; }
  db.prepare(`UPDATE students SET dek_pw = ?${fresh ? ", dek_pin = '', dek_ownpin = ''" : ''} WHERE id = ?`).run(wrapWith(password, dek), student.id);
  keepOnServer(student.id, dek);
  sealAll(student.id, dek);
  return dek;
}
const fromPin = (student, pin) => (student.dek_pin ? unwrapWith(pin, student.dek_pin) : null);
/* Lock the key with a new password, or with the PIN. */
const setPassword = (studentId, password, dek) => { db.prepare('UPDATE students SET dek_pw = ? WHERE id = ?').run(wrapWith(password, dek), studentId); keepOnServer(studentId, dek); };
const setPin = (studentId, pin, dek) => db.prepare('UPDATE students SET dek_pin = ? WHERE id = ?').run(wrapWith(pin, dek), studentId);

/* The 4-digit PIN of their own barcode also opens it, so signing in that way works too. */
const setOwnPin = (studentId, pin, dek) => db.prepare('UPDATE students SET dek_ownpin = ? WHERE id = ?').run(pin && dek ? wrapWith(pin, dek) : '', studentId);
const fromOwnPin = (student, pin) => (student.dek_ownpin ? unwrapWith(pin, student.dek_ownpin) : null);

module.exports = { escrowKey, serverDek, keepOnServer, setOwnPin, fromOwnPin, seal, open, isSealed, dekOf, attach, fromPassword, fromPin, setPassword, setPin, sealAll, dropSealed, newDek };
