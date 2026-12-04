/* Student accounts.

   A student may make an account of their own: a username and a password,
   nothing else -- no email, no real name. It gives exactly what the shared
   student password gives, plus one thing that follows them from device to
   device: their own name for each block ("Algebra II" instead of "Block 1").

   The password is kept only as a scrypt hash. Staff can reset it or remove
   the account; nobody can read it.

   An account can only be made by somebody who can already see the site (it
   is public, or they came in with a password), so it is never a way round
   the gate. */
const express = require('express');
const crypto = require('crypto');
const vault = require('../vault');
const { db, log, now, allSettings } = require('../db');
const A = require('../auth');

const router = express.Router();
const bad = (res, error, field) => res.status(400).json({ error, field });

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,19}$/;
const RESERVED = /admin|owner|staff|moderator|support|pshbell|official|teacher|principal/i;
const keyOf = (name) => String(name).toLowerCase();

const hash = (password, salt = crypto.randomBytes(16).toString('hex')) =>
  `scrypt$${salt}$${crypto.scryptSync(String(password), salt, 32).toString('hex')}`;
function matches(password, stored) {
  const [kind, salt, want] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !want) return false;
  const got = crypto.scryptSync(String(password), salt, 32);
  const wanted = Buffer.from(want, 'hex');
  return got.length === wanted.length && crypto.timingSafeEqual(got, wanted);
}
/* What a password has to have. The sign-up page shows the same four as a
   checklist and ticks each one off as it is typed (public/js/account.js):
   8 or more characters, a letter, a number, and a special character. A
   password made before this rule keeps working; it is only checked when one
   is chosen. */
const PASSWORD_RULES = [
  [(p) => p.length >= 8, 'Use 8 or more characters for your password.'],
  [(p) => /\p{L}/u.test(p), 'Add at least one letter to your password.'],
  [(p) => /\p{N}/u.test(p), 'Add at least one number to your password.'],
  [(p) => /[^\p{L}\p{N}\s]/u.test(p), 'Add at least one special character to your password, like ! ? # or @.'],
];
const passwordProblem = (p) => {
  if (typeof p !== 'string') return PASSWORD_RULES[0][1];
  if (p.length > 200) return 'That password is too long.';
  const failed = PASSWORD_RULES.find(([test]) => !test(p));
  return failed ? failed[1] : null;
};

const TEMP_MINUTES = 5;
const open = () => true;   // there is no switch for new accounts any more
/* Signing in can be switched off for everybody but the owner (a critical switch, see /logins). */
const loginsOff = () => allSettings().logins_disabled === true;
const isOwnerAccount = (s) => !!(s && s.staff_id && (db.prepare('SELECT locked FROM staff WHERE id = ?').get(s.staff_id) || {}).locked);
const OFF_MESSAGE = 'Signing in is switched off at the moment. Try again later.';
const staffOf = (s) => (s && s.staff_id ? db.prepare('SELECT * FROM staff WHERE id = ?').get(s.staff_id) : null);
/* The session an account gets: with its staff row when it has roles. */
function signIn(req, res, s, remember, dek = null) {
  const staff = staffOf(s);
  if (req.sessionToken) A.destroySession(req.sessionToken);
  const session = A.openSession({ studentId: s.id, staffId: staff && !staff.disabled ? staff.id : null, remember, agent: req.get('user-agent') || '' });
  // This device gets the account's data key, so it can read its own grades, planner and class names.
  if (dek) vault.attach(session.token, dek);
  A.setSessionCookie(res, session);
  db.prepare('UPDATE students SET last_seen_at = ? WHERE id = ?').run(now(), s.id);
  if (staff) db.prepare('UPDATE staff SET last_signin_at = ?, last_seen_at = ? WHERE id = ?').run(now(), now(), staff.id);
}
/* Attach an account to a staff row (or take it off with null). */
function link(accountId, staffId) {
  db.prepare('UPDATE students SET staff_id = ? WHERE id = ?').run(staffId, accountId);
  db.prepare('UPDATE sessions SET staff_id = ? WHERE student_id = ?').run(staffId, accountId);
  if (staffId) db.prepare("UPDATE push_subs SET who = ? WHERE who = ?").run(`staff:${staffId}`, `student:${accountId}`);
}
const newScanCode = () => Array.from(crypto.randomBytes(20), (b) => b % 10).join('');
const mine = (req) => (req.user && req.user.student_id && !req.user.preview ? db.prepare('SELECT * FROM students WHERE id = ?').get(req.user.student_id) : null);

/* {"1": "Algebra II"}: keyed by a block's short name, as on the schedule. */
function cleanClasses(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw).slice(0, 40)) {
    const key = String(k).trim().slice(0, 12), name = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (key && name) out[key] = name;
  }
  return out;
}
/* Class names are encrypted (vault.js). Without this device's key they read as
   none, and the account is marked locked so the page can ask for the password. */
const classesOf = (s, dek) => { const t = vault.open(dek, s.classes || '{}'); try { return t === null ? {} : JSON.parse(t || '{}'); } catch { return {}; } };
const lockedFor = (s, dek) => vault.isSealed(s.classes) && !dek;
const shape = (s, dek = null) => ({ id: s.id, username: s.username, classes: classesOf(s, dek), locked: lockedFor(s, dek), createdAt: s.created_at, email: s.email || '', recoveryPinSet: !!s.recovery_pin_hash });

/* An email address: required at sign-up, and the only personal detail kept.
   First and last names are no longer collected or stored. */
const tidy = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function readEmail(b, res, required) {
  const email = tidy(b.email, 120).toLowerCase();
  if (!email) { if (required) { bad(res, 'Put your email address.', 'email'); return null; } return ''; }
  if (!EMAIL_RE.test(email)) { bad(res, 'That does not look like an email address.', 'email'); return null; }
  return email;
}

router.get('/open', (req, res) => res.json({ open: open() }));

router.post('/signup', (req, res) => {
  const b = req.body || {};
  if (loginsOff()) return res.status(403).json({ error: 'Signing in and signing up are switched off at the moment. Try again later.' });
  /* The owner, in on the old staff password, makes the account that replaces it. */
  const claim = req.user && req.user.staff_id && !req.user.student_id && req.user.is_owner && !req.user.preview ? req.user.staff_id : null;
  if (req.user && req.user.student_id) return bad(res, 'You already have an account and are signed in to it.');
  const username = String(b.username || '').trim();
  if (!NAME_RE.test(username)) return bad(res, 'A username is 3 to 20 letters, numbers, dots, dashes or underscores, and starts with a letter or number.', 'username');
  if (!claim && RESERVED.test(username)) return bad(res, 'That username is not allowed. Pick another.', 'username');
  // Email is required when making a new account; the owner claiming their account need not give one.
  const email = readEmail(b, res, !claim);
  if (email === null) return;
  const problem = passwordProblem(b.password);
  if (problem) return bad(res, problem, 'password');
  if (keyOf(b.password) === keyOf(username)) return bad(res, 'Do not use your username as your password.', 'password');
  if (!A.allowWithin(`signup:b:${A.visitorKey(req, res).key}`, 3, 60) || !A.allowWithin(`signup:a:${A.clientKey(req)}`, 40, 60)) return res.status(429).json({ error: 'Too many accounts made from here. Try again in an hour.' });
  if (db.prepare('SELECT 1 FROM students WHERE username_key = ?').get(keyOf(username))) return bad(res, 'That username is taken.', 'username');

  const info = db.prepare("INSERT INTO students (username, username_key, pass_hash, first_name, last_name, email, created_at, last_seen_at) VALUES (?,?,?,'','',?,?,?)").run(username, keyOf(username), hash(b.password), email, now(), now());
  if (claim) { link(info.lastInsertRowid, claim); log(req.user, 'account.owner', `the owner's sign-in is now the account ${username}; the old staff password no longer works`, req); }
  const dek = vault.newDek();
  vault.setPassword(info.lastInsertRowid, b.password, dek);
  signIn(req, res, db.prepare('SELECT * FROM students WHERE id = ?').get(info.lastInsertRowid), b.remember !== false, dek);
  log(null, 'student.signup', username, req);
  res.status(201).json({ account: shape(db.prepare('SELECT * FROM students WHERE id = ?').get(info.lastInsertRowid), dek) });
});

router.post('/login', (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim(), password = typeof b.password === 'string' ? b.password : '';
  if (!username || !password) return bad(res, 'Enter your username and password.');
  if (password.length > 200 || username.length > 40) return bad(res, 'That is too long.');
  const gate = A.signInGate(req, res, 'student');
  if (!gate.ok) return res.status(429).json({ error: `Too many tries. Wait ${gate.seconds}s and try again.` });
  const s = db.prepare('SELECT * FROM students WHERE username_key = ?').get(keyOf(username));
  // The hash is worked out either way, so a wrong username takes as long as a wrong password.
  const right = matches(password, s ? s.pass_hash : hash('x', '00'));
  /* A temporary password from staff. It works once and for five minutes, and
     it is spent the moment it is typed correctly. It does not sign anybody
     in: the answer carries a ticket for the "choose a new password" screen. */
  if (s && !right && !s.disabled && s.temp_hash) {
    const live = s.temp_expires > now();
    const temp = live && matches(password, s.temp_hash);
    if (!live) db.prepare("UPDATE students SET temp_hash = '', temp_expires = '' WHERE id = ?").run(s.id);
    if (temp && loginsOff() && !isOwnerAccount(s)) return res.status(403).json({ error: OFF_MESSAGE });
    if (temp) {
      gate.pass();
      const ticket = crypto.randomBytes(24).toString('base64url');
      db.prepare("UPDATE students SET temp_hash = '', temp_expires = '', change_hash = ?, change_expires = ? WHERE id = ?")
        .run(crypto.createHash('sha256').update(ticket).digest('hex'), new Date(Date.now() + 10 * 60e3).toISOString(), s.id);
      log(null, 'account.temp_used', `${s.username} used their temporary password; it no longer works`, req);
      return res.json({ change: true, username: s.username, ticket });
    }
    if (!live && s.temp_hash && matches(password, s.temp_hash)) { gate.fail(); return res.status(401).json({ error: 'That temporary password has run out. They last five minutes. Ask staff for a new one.' }); }
  }
  if (!s || !right) { gate.fail(); return res.status(401).json({ error: 'Wrong username or password.' }); }
  if (s.disabled) return res.status(403).json({ error: 'This account has been switched off by staff.' });
  if (loginsOff() && !isOwnerAccount(s)) return res.status(403).json({ error: OFF_MESSAGE });
  gate.pass();
  const dek = vault.fromPassword(s, password);
  signIn(req, res, s, b.remember !== false, dek);
  res.json({ account: shape(db.prepare('SELECT * FROM students WHERE id = ?').get(s.id), dek) });
});

/* The "choose a new password" screen, reached with a temporary password. */
router.post('/new-password', (req, res) => {
  const b = req.body || {};
  if (!A.allowWithin(`newpw:${A.visitorKey(req, res).key}`, 10, 15)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  const s = db.prepare('SELECT * FROM students WHERE username_key = ?').get(keyOf(String(b.username || '').trim()));
  const given = crypto.createHash('sha256').update(String(b.ticket || '')).digest('hex');
  if (!s || s.disabled || !s.change_hash || s.change_expires < now() || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(s.change_hash))) {
    return res.status(401).json({ error: 'That took too long, or the temporary password was already used. Ask staff for a new one.' });
  }
  const problem = passwordProblem(b.password);
  if (problem) return bad(res, problem, 'password');
  db.prepare("UPDATE students SET pass_hash = ?, change_hash = '', change_expires = '' WHERE id = ?").run(hash(b.password), s.id);
  /* Nobody is signed out. The data key carries across through the server's
     own lock (vault.js), so nothing they had is lost. */
  const freshDek = vault.fromPassword(db.prepare('SELECT * FROM students WHERE id = ?').get(s.id), b.password);
  for (const r of db.prepare('SELECT * FROM recovery_requests WHERE account_id = ?').all(s.id)) endRecovery(r, 'they chose a new password', req);
  signIn(req, res, db.prepare('SELECT * FROM students WHERE id = ?').get(s.id), true, freshDek);
  log(null, 'account.password', `${s.username} chose a new password after a temporary one`, req);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  const s = mine(req);
  res.json({ account: s ? shape(s, vault.dekOf(req)) : null, open: open(),
    // The owner is in on the old staff password and has not made their account yet.
    claim: !!(req.user && req.user.staff_id && !req.user.student_id && req.user.is_owner),
    // Nobody is the owner yet by account: the sign-in page shows the owner their way in.
    ownerSetup: !!db.prepare('SELECT 1 FROM staff WHERE locked = 1 AND disabled = 0 AND id NOT IN (SELECT staff_id FROM students WHERE staff_id IS NOT NULL)').get(),
    guests: allSettings().site_mode === 'public' });
});

/* The sign-in barcode: twenty digits another device can scan to ask to be
   signed in to this account. GET shows the current one; POST makes a new one. */
router.get('/scan', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  let code = s.scan_code;
  if (!/^\d{20}$/.test(code || '')) { code = newScanCode(); db.prepare('UPDATE students SET scan_code = ? WHERE id = ?').run(code, s.id); }
  res.json({ code });
});
router.post('/scan', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  const code = newScanCode();
  db.prepare('UPDATE students SET scan_code = ? WHERE id = ?').run(code, s.id);
  db.prepare("UPDATE login_requests SET status = 'denied' WHERE student_id = ? AND status = 'pending'").run(s.id);
  res.json({ code });
});

/* ------------------------- a barcode of their own -------------------------
   Any barcode they have -- a card, a sticker, a QR code -- can be saved to
   the account. Scanning it on the sign-in page then does what the site's own
   sign-in barcode does: it ASKS, and a device already signed in to the
   account has to approve. (A card's barcode is often just a number other
   people know, so by itself it must never let anybody in.) It can be
   switched off and on, replaced, or deleted. Only a hash of it is kept. */
/* A barcode of their own is kept as a hash of a tidied form -- no spaces or
   dashes, capitals for letters -- so the same card reads the same whether a
   camera read it or somebody typed what is printed under it ("abc 123" and
   "ABC-123" are one code). Codes saved before this were hashed as they were;
   those still match (see auth.js). */
const ownKey = (code) => String(code || '').replace(/[\s-]+/g, '').toUpperCase();
const ownHash = (code) => crypto.createHash('sha256').update(`own-code2:${ownKey(code)}`).digest('hex');
const ownHashOld = (code) => crypto.createHash('sha256').update(`own-code:${code}`).digest('hex');
const cleanOwn = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim();
const ownShape = (s) => ({ set: !!s.own_code_hash, on: !!s.own_code_hash && s.own_code_on !== 0, ending: s.own_code_tail || '', addedAt: s.own_code_at || null, pin: !!s.own_pin_hash });
router.get('/own-code', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  res.json({ barcode: ownShape(s) });
});
router.put('/own-code', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  const b = req.body || {};
  if (b.code !== undefined) {
    const code = cleanOwn(b.code);
    if (code.length < 6) return bad(res, 'That barcode is too short to be safe (under 6 characters). Use a different one.');
    if (code.length > 300) return bad(res, 'That barcode holds too much to save.');
    if (!A.allowWithin(`owncode:${s.id}`, 10, 10)) return res.status(429).json({ error: 'You have changed it a lot. Wait a few minutes.' });
    const codeHash = ownHash(code);
    if (ownKey(code).length < 6) return bad(res, 'That barcode is too short to be safe (under 6 characters). Use a different one.');
    const taken = db.prepare('SELECT id FROM students WHERE (own_code_hash = ? OR own_code_hash = ?) AND id <> ?').get(codeHash, ownHashOld(code), s.id) || db.prepare('SELECT id FROM students WHERE scan_code = ? AND id <> ?').get(code.replace(/[\s-]/g, ''), s.id);
    if (taken) return bad(res, 'That barcode cannot be used. Try a different one.');
    db.prepare('UPDATE students SET own_code_hash = ?, own_code_tail = ?, own_code_on = 1, own_code_at = ? WHERE id = ?').run(codeHash, code.slice(-4), new Date().toISOString(), s.id);
    require('../db').log(req.user, 'account.own_code', `${s.username} — saved a barcode of their own for scan to sign in`, req);
  }
  /* The PIN: four digits. With one set, scanning the barcode asks for it
     and signs in on the right PIN -- no second device needed. It is a way
     into the account, so setting, changing or removing it needs the
     account's password. '' removes it (scanning asks for approval again). */
  if (b.pin !== undefined) {
    const sure = ownPassword(req, b.password);
    if (!sure.ok) return res.status(sure.status).json({ error: sure.error, field: 'password' });
    const pin = String(b.pin);
    if (pin !== '' && !/^\d{4}$/.test(pin)) return bad(res, 'The PIN is four digits.', 'pin');
    if (/^(\d)\1{3}$/.test(pin) || ['1234', '4321', '0123'].includes(pin)) return bad(res, 'That PIN is too easy to guess. Pick another.', 'pin');
    db.prepare('UPDATE students SET own_pin_hash = ? WHERE id = ?').run(pin ? hash(pin) : '', s.id);
    /* The PIN also locks a copy of the data key, so signing in with the barcode opens grades and planner too. */
    vault.setOwnPin(s.id, pin, pin ? (vault.dekOf(req) || (matches(String(b.password || ''), s.pass_hash) ? vault.fromPassword(s, String(b.password)) : null)) : null);
    require('../db').log(req.user, 'account.own_code', `${s.username} — ${pin ? 'set a PIN for' : 'removed the PIN from'} their own barcode`, req);
  }
  if (b.on !== undefined) {
    if (!s.own_code_hash && b.code === undefined) return bad(res, 'There is no barcode saved yet.');
    db.prepare('UPDATE students SET own_code_on = ? WHERE id = ?').run(b.on ? 1 : 0, s.id);
    require('../db').log(req.user, 'account.own_code', `${s.username} — their own barcode switched ${b.on ? 'on' : 'off'}`, req);
  }
  res.json({ barcode: ownShape(db.prepare('SELECT * FROM students WHERE id = ?').get(s.id)) });
});
router.delete('/own-code', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  db.prepare("UPDATE students SET own_code_hash = '', own_code_tail = '', own_code_on = 1, own_code_at = NULL, own_pin_hash = '', dek_ownpin = '' WHERE id = ?").run(s.id);
  require('../db').log(req.user, 'account.own_code', `${s.username} — deleted their own barcode`, req);
  res.json({ barcode: { set: false, on: false, ending: '', addedAt: null, pin: false } });
});

/* Change the email later (the only personal detail kept). */
router.put('/details', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  const email = readEmail(req.body || {}, res, false);
  if (email === null) return;
  db.prepare('UPDATE students SET email = ? WHERE id = ?').run(email, s.id);
  res.json({ ok: true, email });
});

/* The 6-digit recovery PIN: set it, change it, see whether it is set. With it a
   forgotten password can be reset without staff (POST /reset-with-pin). It is
   stored only as a hash, so nobody -- staff included -- can read it back. */
const PIN_RE = /^\d{6}$/;
router.put('/recovery-pin', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  const pin = String((req.body || {}).pin || '').trim();
  if (!PIN_RE.test(pin)) return bad(res, 'A recovery PIN is exactly 6 digits.', 'pin');
  /* The PIN also locks a copy of the data key, so resetting the password with
     it keeps their grades and planner. That needs the key, from this device. */
  const dek = vault.dekOf(req);
  if (!dek) return res.status(423).json({ error: 'Type your password once to unlock your account on this device, then set the PIN.', locked: true });
  db.prepare('UPDATE students SET recovery_pin_hash = ?, recovery_pin_at = ? WHERE id = ?').run(hash(pin), now(), s.id);
  vault.setPin(s.id, pin, dek);
  log(req.user, 'account.recovery_pin', `${s.username} set their recovery PIN`, req);
  res.json({ ok: true, recoveryPinSet: true });
});

/* Reset a forgotten password with the recovery PIN. Identify by username or
   email, then the PIN, then the new password -- all in one go. Hard rate limit
   and a short lockout, because a 6-digit PIN is only a million guesses. */
router.post('/reset-with-pin', (req, res) => {
  const b = req.body || {};
  const who = tidy(b.username, 40);
  const email = tidy(b.email, 120).toLowerCase();
  const pin = String(b.pin || '').trim();
  if (!who && !email) return bad(res, 'Put your username or email.', 'username');
  if (!PIN_RE.test(pin)) return bad(res, 'Your recovery PIN is 6 digits.', 'pin');
  const vkey = A.visitorKey(req, res).key;
  if (!A.allowWithin(`pinreset:b:${vkey}`, 6, 15) || !A.allowWithin(`pinreset:a:${A.clientKey(req)}`, 30, 60)) {
    return res.status(429).json({ error: 'Too many tries. Wait a few minutes, or ask a member of staff.' });
  }
  const s = (who && db.prepare('SELECT * FROM students WHERE username_key = ?').get(keyOf(who)))
    || (email && db.prepare("SELECT * FROM students WHERE email <> '' AND lower(email) = ? ORDER BY id LIMIT 1").get(email))
    || null;
  const realHash = s && s.recovery_pin_hash ? s.recovery_pin_hash : hash('000000', '00');   // same work either way
  const right = s && s.recovery_pin_hash && !s.disabled && matches(pin, realHash);
  if (!right) {
    log(null, 'account.pin_reset', `a password reset by PIN was refused for ${s ? s.username : `“${who || email}”`}`, req);
    return res.status(401).json({ error: 'That username/email and PIN do not match. Check them, or ask a member of staff.' });
  }
  const problem = passwordProblem(b.password);
  if (problem) return bad(res, problem, 'password');
  db.prepare('UPDATE students SET pass_hash = ? WHERE id = ?').run(hash(b.password), s.id);
  /* Nobody is signed out. The PIN (or else the server's own lock) opens the
     data key, which is then locked with the new password: nothing is lost. */
  const dek = vault.fromPin(s, pin);
  if (dek) vault.setPassword(s.id, b.password, dek);
  else vault.fromPassword(db.prepare('SELECT * FROM students WHERE id = ?').get(s.id), b.password);
  for (const r of db.prepare('SELECT * FROM recovery_requests WHERE account_id = ?').all(s.id)) endRecovery(r, 'they reset it with their PIN', req);
  log(null, 'account.password', `${s.username} reset their password with their recovery PIN`, req);
  res.json({ ok: true, username: s.username });
});

/* ----------------- reset a forgotten password with a code by email -----------------
   For an account that has an email on it. They type the email; a 6-digit code
   is sent there from the site's own address (Staff -> Email); they type the
   code and a new password. The answer to "send" is the same whether or not an
   account has that email, so it cannot be used to find out who has one.
   Nobody is signed out; the data key is carried over as with any reset. */
const mail = require('../mail');
const CODE_MINUTES = 15;
const accountByEmail = (email) => db.prepare("SELECT * FROM students WHERE disabled = 0 AND is_test = 0 AND email <> '' AND lower(email) = ? ORDER BY (staff_id IS NOT NULL), id LIMIT 1").get(email);
router.get('/reset-email/ready', (req, res) => res.json({ ready: mail.ready() }));
router.post('/reset-email/send', async (req, res) => {
  if (!mail.ready()) return res.status(503).json({ error: 'Resetting by email is not set up on this site yet. Use your recovery PIN, or ask a member of staff.' });
  const email = readEmail(req.body || {}, res, true);
  if (email === null) return;
  if (!A.allowWithin(`mailcode:b:${A.visitorKey(req, res).key}`, 5, 30) || !A.allowWithin(`mailcode:a:${A.clientKey(req)}`, 30, 60) || !A.allowWithin(`mailcode:e:${email}`, 4, 30)) {
    return res.status(429).json({ error: 'Too many codes have been asked for. Wait half an hour, or ask a member of staff.' });
  }
  const s = accountByEmail(email);
  if (s) {
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    db.prepare('INSERT INTO email_codes (student_id, code_hash, expires_at, tries, sent_at) VALUES (?,?,?,0,?) ON CONFLICT(student_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0, sent_at = excluded.sent_at')
      .run(s.id, hash(code), new Date(Date.now() + CODE_MINUTES * 60000).toISOString(), now());
    const site = allSettings().site_name || 'the site';
    try {
      await mail.send({ to: s.email, subject: `${code} is your code to reset your password`,
        text: `Hello ${s.username},\n\nSomebody asked to reset the password of your account on ${site}.\n\nYour code is: ${code}\n\nType it on the site within ${CODE_MINUTES} minutes, then choose a new password. It works once.\n\nIf this was not you, do nothing: your password stays as it is.\n` });
      log(null, 'account.mail_code', `a password reset code was emailed to ${s.username}`, req);
    } catch (err) {
      db.prepare('DELETE FROM email_codes WHERE student_id = ?').run(s.id);
      log(null, 'account.mail_code', `a password reset code for ${s.username} could not be emailed — ${String(err.message).slice(0, 200)}`, req);
      return res.status(424).json({ error: 'The email could not be sent just now. Try again in a minute, use your recovery PIN, or ask a member of staff.' });
    }
  }
  res.json({ sent: true, minutes: CODE_MINUTES });
});
router.post('/reset-email/confirm', (req, res) => {
  const b = req.body || {};
  const email = readEmail(b, res, true);
  if (email === null) return;
  const code = String(b.code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return bad(res, 'The code is 6 digits.', 'code');
  if (!A.allowWithin(`mailtry:b:${A.visitorKey(req, res).key}`, 10, 15) || !A.allowWithin(`mailtry:a:${A.clientKey(req)}`, 40, 60)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  const s = accountByEmail(email);
  const row = s ? db.prepare('SELECT * FROM email_codes WHERE student_id = ?').get(s.id) : null;
  const live = row && row.expires_at > new Date().toISOString() && row.tries < 5;
  const right = matches(code, live ? row.code_hash : hash('000000', '00')) && !!live;   // the same work either way
  if (!right) {
    if (row) db.prepare('UPDATE email_codes SET tries = tries + 1 WHERE student_id = ?').run(s.id);
    return res.status(401).json({ error: row && !live ? 'That code has run out. Ask for a new one.' : 'That code is not right. Check the newest email from us.' });
  }
  const problem = passwordProblem(b.password);
  if (problem) return bad(res, problem, 'password');
  db.prepare('UPDATE students SET pass_hash = ? WHERE id = ?').run(hash(b.password), s.id);
  db.prepare('DELETE FROM email_codes WHERE student_id = ?').run(s.id);
  /* Nobody is signed out. The server's own lock opens the data key, which is then locked with the new password. */
  vault.fromPassword(db.prepare('SELECT * FROM students WHERE id = ?').get(s.id), b.password);
  for (const r of db.prepare('SELECT * FROM recovery_requests WHERE account_id = ?').all(s.id)) endRecovery(r, 'they reset it with a code by email', req);
  log(null, 'account.password', `${s.username} reset their password with a code sent to their email`, req);
  res.json({ ok: true, username: s.username });
});

/* Forgot your login.
     username          the email must match exactly one ordinary account; its
                       username is then shown.
     password / both   the self-service way is the recovery PIN
                       (POST /reset-with-pin). This stays as the fallback for
                       somebody who lost their PIN too: the request goes to
                       staff, who check it is really them and give a temporary
                       password. The answer is the same whether or not anything
                       matched, so it cannot be used to probe who has an account. */
router.post('/forgot', (req, res) => {
  const b = req.body || {};
  const kind = ['username', 'password', 'both'].includes(b.kind) ? b.kind : null;
  if (!kind) return bad(res, 'Choose what you forgot.');
  const email = readEmail(b, res, true);
  if (email === null) return;
  const username = tidy(b.username, 40);
  if (!A.allowWithin(`forgot:b:${A.visitorKey(req, res).key}`, 5, 60) || !A.allowWithin(`forgot:a:${A.clientKey(req)}`, 40, 60)) return res.status(429).json({ error: 'Too many tries from here. Try again in an hour, or ask a member of staff.' });

  if (kind === 'username') {
    const plain = db.prepare("SELECT * FROM students WHERE disabled = 0 AND email <> '' AND lower(email) = ? AND staff_id IS NULL").all(email);
    if (plain.length !== 1) return res.status(404).json({ error: 'No account matches that email. If you did not add your email, ask a member of staff.' });
    log(null, 'account.forgot', `username shown to somebody who gave the email of ${plain[0].username}`, req);
    return res.json({ username: plain[0].username });
  }
  sweepRecovery();
  if (db.prepare('SELECT COUNT(*) AS n FROM recovery_requests').get().n >= 300) return res.status(429).json({ error: 'There are too many requests waiting. Ask a member of staff in person.' });
  /* The person gets a secret back. With it, and only with it, this browser
     can read and write the conversation about this request. */
  const token = crypto.randomBytes(24).toString('base64url');
  /* Staff open the request already on the likeliest account: the username they
     gave, failing that the email, each only when it points at exactly one. */
  const one = (rows) => (rows.length === 1 ? rows[0] : null);
  let guess = null, matched = '';
  if (username) { guess = db.prepare('SELECT * FROM students WHERE username_key = ? AND disabled = 0').get(keyOf(username)) || null; if (guess) matched = 'username'; }
  if (!guess) { guess = one(db.prepare("SELECT * FROM students WHERE disabled = 0 AND email <> '' AND lower(email) = ?").all(email)); if (guess) matched = 'email'; }
  const info = db.prepare("INSERT INTO recovery_requests (kind, first_name, last_name, email, username, account_id, created_at, token_hash, matched) VALUES (?,'','',?,?,?,?,?,?)")
    .run(kind, email, username, guess ? guess.id : null, now(), sha(token), matched);
  res.json({ sent: true, id: info.lastInsertRowid, token });
});

/* ------------------- the conversation about a forgotten login -------------------
   The person's side. They are not signed in; the secret from their request
   is what lets them in. They never learn which member of staff is writing:
   every staff message reaches them as "Staff". */
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const sweepRecovery = () => {
  const old = new Date(Date.now() - 24 * 36e5).toISOString();
  for (const r of db.prepare('SELECT * FROM recovery_requests WHERE created_at < ?').all(old)) endRecovery(r, 'it was a day old', null);
};
function theirs(req, res) {
  const r = db.prepare('SELECT * FROM recovery_requests WHERE id = ?').get(Number(req.params.id) || 0);
  const token = String((req.body || {}).token || req.query.token || '');
  if (!r || !r.token_hash || !token || sha(token) !== r.token_hash) { res.status(404).json({ closed: true, error: 'This request is finished.' }); return null; }
  return r;
}
const talk = (requestId, after = 0) => db.prepare('SELECT * FROM recovery_messages WHERE request_id = ? AND id > ? ORDER BY id').all(requestId, after);
/* What was said goes to the log, without any temporary password in it, and
   the request and its conversation are deleted. */
function endRecovery(r, why, req) {
  const lines = talk(r.id).map((m) => `${m.from_staff ? (m.staff_name || 'Staff') : 'Them'}: ${m.code ? '[temporary password sent]' : m.body.replace(/\s+/g, ' ')}`);
  const who = r.username || r.email || 'somebody';
  log(null, 'account.recovery', `forgotten-login request from ${who} ended (${why})${lines.length ? ` — ${lines.join(' | ')}` : ' — nothing was said'}`.slice(0, 3000), req);
  db.prepare('DELETE FROM recovery_messages WHERE request_id = ?').run(r.id);
  db.prepare('DELETE FROM recovery_requests WHERE id = ?').run(r.id);
}
router.get('/recovery-chat/:id', (req, res) => {
  const r = theirs(req, res);
  if (!r) return;
  res.json({ messages: talk(r.id, Number(req.query.after) || 0).map((m) => ({ id: m.id, fromStaff: !!m.from_staff, body: m.body, code: !!m.code, at: m.created_at })) });
});
router.post('/recovery-chat/:id', (req, res) => {
  const r = theirs(req, res);
  if (!r) return;
  const body = tidy((req.body || {}).body, 500);
  if (!body) return bad(res, 'Write something first.');
  if (!A.allowWithin(`recchat:${r.id}`, 30, 10)) return res.status(429).json({ error: 'That is a lot of messages. Wait a moment.' });
  db.prepare('INSERT INTO recovery_messages (request_id, from_staff, body, created_at) VALUES (?,0,?,?)').run(r.id, body, now());
  res.status(201).json({ ok: true });
});
/* "Back to sign in": the conversation is over. */
router.post('/recovery-chat/:id/done', (req, res) => {
  const r = theirs(req, res);
  if (!r) return;
  endRecovery(r, 'the person went back to sign in', req);
  res.json({ ok: true });
});

/* ------------------------------ profile picture ------------------------------
   For an account with no roles (somebody with roles has a staff profile, and
   its picture, instead). Kept beside the staff ones under a random name, and
   only taken if its first bytes say it is a real PNG, JPEG, GIF or WebP. The
   account itself and staff can see it; nobody else. */
const fs = require('fs');
const path = require('path');
const AVATARS = path.join(require('../db').DATA_DIR, 'uploads', 'avatars');
const picUrl = (s) => (s && s.avatar ? `/api/students/avatar/${s.id}?v=${s.avatar.slice(0, 10)}` : null);
function pictureType(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}
function dropPicture(s) {
  if (s && /^[0-9a-f]{36}$/.test(s.avatar || '')) { try { fs.rmSync(path.join(AVATARS, s.avatar), { force: true }); } catch { /* gone */ } }
  if (s) db.prepare("UPDATE students SET avatar = '' WHERE id = ?").run(s.id);
}

/* ------------------------------ a background ------------------------------
   An account's own picture behind the countdown, or behind every page. Only
   that account is ever sent it. Up to 6 MB; the page makes it smaller first. */
const BACKGROUNDS = path.join(require('../db').DATA_DIR, 'uploads', 'backgrounds');
const dropBackground = (s) => { if (s && /^[0-9a-f]{36}$/.test(s.bg || '')) { try { fs.rmSync(path.join(BACKGROUNDS, s.bg), { force: true }); } catch { /* gone */ } } };
router.get('/background/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!req.user || req.user.student_id !== id) return res.status(404).json({ error: 'No picture.' });
  const s = db.prepare('SELECT bg FROM students WHERE id = ?').get(id);
  const full = s && /^[0-9a-f]{36}$/.test(s.bg || '') ? path.join(BACKGROUNDS, s.bg) : null;
  if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'No picture.' });
  const head = Buffer.alloc(16); const fd = fs.openSync(full, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  res.setHeader('Content-Type', pictureType(head) || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=604800');
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
});
router.post('/background', express.raw({ type: () => true, limit: 6 * 1024 * 1024 }), (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account to choose a background.' });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return bad(res, 'No picture arrived.');
  if (!pictureType(req.body)) return bad(res, 'That is not a picture this site can show. Use a PNG, JPEG, GIF or WebP.');
  if (!A.allowWithin(`studentbg:${s.id}`, 15, 10)) return res.status(429).json({ error: 'You have changed your background a lot. Wait a few minutes.' });
  dropBackground(s);
  const stored = crypto.randomBytes(18).toString('hex');
  fs.mkdirSync(BACKGROUNDS, { recursive: true });
  fs.writeFileSync(path.join(BACKGROUNDS, stored), req.body);
  db.prepare('UPDATE students SET bg = ? WHERE id = ?').run(stored, s.id);
  res.json({ background: { url: `/api/students/background/${s.id}?v=${stored.slice(0, 10)}`, scope: s.bg_scope === 'all' ? 'all' : 'countdown', dim: s.bg_dim } });
});
router.use('/background', (err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That picture is bigger than 6 MB.' });
  next(err);
});
router.put('/background', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account to choose a background.' });
  const b = req.body || {};
  const scope = b.scope === 'all' ? 'all' : 'countdown';
  const dim = Math.max(0, Math.min(85, Math.round(Number(b.dim)))); 
  db.prepare('UPDATE students SET bg_scope = ?, bg_dim = ? WHERE id = ?').run(scope, Number.isFinite(dim) ? dim : 45, s.id);
  res.json({ ok: true, scope, dim });
});
router.delete('/background', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  dropBackground(s);
  db.prepare("UPDATE students SET bg = '' WHERE id = ?").run(s.id);
  res.json({ ok: true });
});

router.get('/avatar/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!req.user || !(req.user.student_id === id || can(req.user, 'staff.access'))) return res.status(404).json({ error: 'No picture.' });
  const s = db.prepare('SELECT id, avatar FROM students WHERE id = ?').get(id);
  const full = s && /^[0-9a-f]{36}$/.test(s.avatar || '') ? path.join(AVATARS, s.avatar) : null;
  if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'No picture.' });
  const head = Buffer.alloc(16);
  const fd = fs.openSync(full, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  res.setHeader('Content-Type', pictureType(head) || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=604800');
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
});

router.post('/avatar', express.raw({ type: () => true, limit: 8 * 1024 * 1024 }), (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return bad(res, 'No picture arrived.');
  if (!pictureType(req.body)) return bad(res, 'That is not a picture this site can show. Use a PNG, JPEG, GIF or WebP.');
  // A moving GIF may be up to 8 MB; any other picture 2 MB.
  if (pictureType(req.body) !== 'image/gif' && req.body.length > 2 * 1024 * 1024) return res.status(413).json({ error: 'That picture is bigger than 2 MB. (A GIF can be up to 8 MB.)' });
  if (!A.allowWithin(`studentpic:${s.id}`, 10, 10)) return res.status(429).json({ error: 'You have changed your picture a lot. Wait a few minutes.' });
  dropPicture(s);
  const stored = crypto.randomBytes(18).toString('hex');
  fs.mkdirSync(AVATARS, { recursive: true });
  fs.writeFileSync(path.join(AVATARS, stored), req.body);
  db.prepare('UPDATE students SET avatar = ? WHERE id = ?').run(stored, s.id);
  res.json({ avatar: picUrl({ id: s.id, avatar: stored }) });
});
router.use('/avatar', (err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That picture is too big. A GIF can be up to 8 MB, any other picture 2 MB.' });
  next(err);
});
router.delete('/avatar', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  dropPicture(s);
  res.json({ ok: true });
});

router.put('/classes', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  const classes = cleanClasses((req.body || {}).classes);
  const dek = vault.dekOf(req);
  if (!dek) return res.status(423).json({ error: 'Type your password once to unlock your account on this device.', locked: true });
  db.prepare('UPDATE students SET classes = ? WHERE id = ?').run(Object.keys(classes).length ? vault.seal(dek, JSON.stringify(classes)) : '{}', s.id);
  res.json({ classes });
});

/* A device that was signed in without the password (a scanned barcode, or
   from before encryption) has no copy of the data key: the password unlocks it
   for this device. */
router.post('/unlock', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  if (!A.allowWithin(`unlock:${s.id}`, 8, 15)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  const password = String((req.body || {}).password || '');
  if (!matches(password, s.pass_hash)) return bad(res, 'That is not your password.', 'password');
  const dek = vault.fromPassword(s, password);
  vault.attach(req.sessionToken, dek);
  res.json({ ok: true });
});

router.put('/password', (req, res) => {
  const s = mine(req), b = req.body || {};
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  if (!A.allowWithin(`studentpw:${s.id}`, 8, 15)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  if (!matches(b.current, s.pass_hash)) return bad(res, 'That is not your current password.', 'current');
  const problem = passwordProblem(b.next);
  if (problem) return bad(res, problem, 'next');
  const dek = vault.fromPassword(s, b.current);   // opened with the old password...
  db.prepare('UPDATE students SET pass_hash = ? WHERE id = ?').run(hash(b.next), s.id);
  vault.setPassword(s.id, b.next, dek);            // ...and locked with the new one
  vault.attach(req.sessionToken, dek);
  /* Other devices stay signed in unless they ticked "sign out my other devices". */
  let out = 0;
  if (b.signOutOthers === true) out = db.prepare('DELETE FROM sessions WHERE student_id = ? AND token_hash != ?').run(s.id, req.session.token_hash).changes;
  res.json({ ok: true, signedOut: out });
});

router.post('/delete', (req, res) => {
  const s = mine(req);
  if (!s) return res.status(401).json({ error: 'Sign in to your account first.' });
  if (!A.allowWithin(`studentpw:${s.id}`, 8, 15)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  if (!matches((req.body || {}).password, s.pass_hash)) return bad(res, 'That is not your password.', 'password');
  if (s.staff_id) return bad(res, 'This account has roles on the site. Ask the owner to take them off before deleting it.');
  db.prepare('DELETE FROM sessions WHERE student_id = ?').run(s.id);
  db.prepare('DELETE FROM push_subs WHERE who = ?').run(`student:${s.id}`);
  dropPicture(s); dropBackground(s);
  try { db.prepare('DELETE FROM personal_docs WHERE student_id = ?').run(s.id); db.prepare('DELETE FROM planner_items WHERE student_id = ?').run(s.id); db.prepare('DELETE FROM grade_books WHERE student_id = ?').run(s.id); } catch { /* fine */ }
  db.prepare('DELETE FROM students WHERE id = ?').run(s.id);
  A.clearSessionCookie(res);
  log(null, 'student.deleted', `${s.username} (by themselves)`, req);
  res.json({ ok: true });
});

/* ------------------------------- for staff ------------------------------- */
/* Each thing staff can do to an account has a permission of its own; any one
   of them opens the list. The owner has them all. */
const ACCOUNT_PERMS = ['passwords.manage', 'accounts.rename', 'accounts.disable', 'accounts.delete'];
const { can } = require('../permissions');
const staffOnly = (req, res, next) => (req.user && ACCOUNT_PERMS.some((p) => can(req.user, p)) ? next() : res.status(req.user ? 403 : 401).json({ error: 'You are not allowed to open Accounts.' }));
const need = (perm) => A.requirePerm(perm);

/* A short stamp of everything the Accounts page shows: who has an account,
   what each is called, whether it is switched off, its roles and picture,
   and the forgotten-login requests. The page asks for this every few
   seconds and only fetches the whole list again when the stamp has changed,
   so the list and its numbers keep themselves current without anybody
   pressing reload -- and without sending 2000 accounts every time. */
router.get('/stamp', staffOnly, (req, res) => {
  const parts = [
    db.prepare('SELECT id, username, first_name, last_name, email, disabled, staff_id, substr(avatar, 1, 10) AS pic FROM students ORDER BY id').all(),
    db.prepare('SELECT s.id, s.name, s.disabled, substr(s.avatar, 1, 10) AS pic, s.locked FROM staff s ORDER BY s.id').all(),
    db.prepare('SELECT staff_id, role_key FROM staff_roles ORDER BY staff_id, role_key').all(),
    db.prepare('SELECT key, name, color, rank FROM roles ORDER BY key').all(),
    can(req.user, 'passwords.manage') ? db.prepare('SELECT r.id, r.account_id, r.seen_new, r.staff_seen_id, (SELECT MAX(m.id) FROM recovery_messages m WHERE m.request_id = r.id) AS last FROM recovery_requests r ORDER BY r.id').all() : [],
    loginsOff(),
  ];
  res.json({ stamp: crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 16), accounts: parts[0].length });
});

router.get('/', staffOnly, (req, res) => {
  res.json({
    open: open(), loginsDisabled: loginsOff(),
    recovery: !can(req.user, 'passwords.manage') ? [] : db.prepare('SELECT r.id, r.kind, r.email, r.username, r.account_id AS accountId, r.created_at AS createdAt, s.username AS account, r.matched, r.seen_new AS seen, (SELECT COUNT(*) FROM recovery_messages m WHERE m.request_id = r.id AND m.from_staff = 0 AND m.id > r.staff_seen_id) AS waiting FROM recovery_requests r LEFT JOIN students s ON s.id = r.account_id ORDER BY r.id DESC').all().map((q) => ({ ...q, seen: !!q.seen })),
    accounts: db.prepare('SELECT id, username, avatar, disabled, staff_id AS staffId, email, created_at AS createdAt, last_seen_at AS lastSeenAt FROM students WHERE is_test = 0 ORDER BY username_key LIMIT 2000').all().map((s) => {
      const staff = s.staffId ? db.prepare('SELECT * FROM staff WHERE id = ?').get(s.staffId) : null;
      const roles = staff ? A.rolesOfStaff(staff) : [];
      return { ...s, disabled: !!s.disabled, staffName: staff ? staff.name : null, roles: roles.map((r) => ({ name: r.name, color: r.color || '', rank: r.rank })), locked: !!(staff && staff.locked),
        // For the card: their picture and name color, when they have a staff profile.
        avatar: staff ? A.avatarUrl(staff) : picUrl(s), color: staff ? A.staffViewer(staff).color : '' };
    }),
  });
});

/* Two critical switches, for the owner only, each needing the owner's own
   password again:
     logins        nobody but the owner can sign in or sign up while it is off
     signout-all   every device except the one asking is signed out */
function ownerWithPassword(req, res) {
  const s = mine(req);
  if (!req.user.is_owner || !s) { res.status(403).json({ error: 'Only the owner can do this, signed in to their own account.' }); return null; }
  if (!A.allowWithin(`critical:${s.id}`, 8, 15)) { res.status(429).json({ error: 'Too many tries. Wait a few minutes.' }); return null; }
  if (!matches((req.body || {}).password, s.pass_hash)) { bad(res, 'That is not your password.', 'password'); return null; }
  return s;
}

/* "Type your password to go ahead", for the things that ask it: installing an
   update, stopping the server. It is the password of the account whoever is
   asking is signed in to. Somebody still signed in the old way, on the owner
   profile with no account attached yet, has no such password; the one that
   profile used to sign in with is accepted until they make their account.
   -> { ok: true } or { ok: false, status, error } */
function ownPassword(req, given) {
  const password = String(given == null ? '' : given);
  const who = req.user && (req.user.student_id ? `a${req.user.student_id}` : `s${req.user.staff_id}`);
  if (!who || !A.allowWithin(`critical:${who}`, 8, 15)) return { ok: false, status: 429, error: 'Too many tries. Wait a few minutes.' };
  const account = mine(req);
  if (account) return matches(password, account.pass_hash) ? { ok: true } : { ok: false, status: 403, error: 'That is not your password.' };
  const staff = req.user.staff_id ? db.prepare('SELECT password FROM staff WHERE id = ?').get(req.user.staff_id) : null;
  const same = (x, y) => { const p = crypto.createHash('sha256').update(String(x)).digest(), q = crypto.createHash('sha256').update(String(y)).digest(); return crypto.timingSafeEqual(p, q); };
  if (staff && staff.password && password && same(password, staff.password)) return { ok: true };
  return { ok: false, status: 403, error: 'That is not your password. If you have not made your account yet, do that first: press your picture at the top right, then “Make your account”.' };
}
router.put('/logins', A.requireOwner, (req, res) => {
  if (!ownerWithPassword(req, res)) return;
  const off = !!(req.body || {}).disabled;
  require('../db').setSetting('logins_disabled', off);
  log(req.user, 'account.logins', off ? 'signing in switched OFF for everybody but the owner' : 'signing in switched back on', req);
  res.json({ loginsDisabled: off });
});
router.post('/signout-all', A.requireOwner, (req, res) => {
  if (!ownerWithPassword(req, res)) return;
  const gone = db.prepare('DELETE FROM sessions WHERE token_hash != ?').run(req.session.token_hash).changes;
  db.prepare("UPDATE login_requests SET status = 'denied' WHERE status = 'pending'").run();
  log(req.user, 'account.signout_all', `everybody signed out (${gone} session${gone === 1 ? '' : 's'}); the owner's own device stayed in`, req);
  res.json({ ok: true, signedOut: gone });
});

/* A forgotten-login request has been dealt with. */
router.delete('/recovery/:id', need('passwords.manage'), (req, res) => {
  const r = db.prepare('SELECT * FROM recovery_requests WHERE id = ?').get(Number(req.params.id) || 0);
  if (r) endRecovery(r, `dismissed by ${req.user.display_name}`, req);
  res.json({ ok: true });
});

/* The staff side of the conversation. */
const request = (req, res) => {
  const r = db.prepare('SELECT * FROM recovery_requests WHERE id = ?').get(Number(req.params.id) || 0);
  if (!r) { res.status(404).json({ finished: true, error: 'That request is finished: the person went back to sign in, or it was dismissed.' }); return null; }
  return r;
};
const staffTalk = (r, after = 0) => talk(r.id, after).map((m) => ({ id: m.id, fromStaff: !!m.from_staff, staffName: m.staff_name, body: m.body, code: !!m.code, at: m.created_at }));
router.get('/recovery/:id/messages', need('passwords.manage'), (req, res) => {
  const r = request(req, res);
  if (!r) return;
  const all = talk(r.id);
  db.prepare('UPDATE recovery_requests SET seen_new = 1, staff_seen_id = ? WHERE id = ?').run(all.length ? all[all.length - 1].id : 0, r.id);
  res.json({ messages: staffTalk(r, Number(req.query.after) || 0) });
});
router.post('/recovery/:id/messages', need('passwords.manage'), (req, res) => {
  const r = request(req, res);
  if (!r) return;
  const body = tidy((req.body || {}).body, 500);
  if (!body) return bad(res, 'Write something first.');
  const info = db.prepare('INSERT INTO recovery_messages (request_id, from_staff, staff_name, body, created_at) VALUES (?,1,?,?,?)').run(r.id, req.user.display_name, body, now());
  db.prepare('UPDATE recovery_requests SET seen_new = 1, staff_seen_id = ? WHERE id = ?').run(info.lastInsertRowid, r.id);
  res.status(201).json({ ok: true });
});
/* Send the code: a temporary password for the account, put into the
   conversation so the person sees it on their screen. `accountId` chooses
   the account when the request did not match one by itself. */
router.post('/recovery/:id/code', need('passwords.manage'), (req, res) => {
  const r = request(req, res);
  if (!r) return;
  const s = db.prepare('SELECT * FROM students WHERE id = ?').get(Number((req.body || {}).accountId) || r.account_id || 0);
  if (!s) return bad(res, 'Choose which account this is first.', 'accountId');
  if (s.disabled) return bad(res, 'That account is switched off.');
  if (!above(req, res, s)) return;
  const made = tempPasswordFor(s);
  if (!r.account_id || r.account_id !== s.id) db.prepare('UPDATE recovery_requests SET account_id = ? WHERE id = ?').run(s.id, r.id);
  const text = r.kind === 'both' ? `Your username is ${s.username}. Your temporary password is ${made.password}` : `Your temporary password is ${made.password}`;
  const info = db.prepare('INSERT INTO recovery_messages (request_id, from_staff, staff_name, body, code, created_at) VALUES (?,1,?,?,1,?)').run(r.id, req.user.display_name, text, now());
  db.prepare('UPDATE recovery_requests SET seen_new = 1, staff_seen_id = ? WHERE id = ?').run(info.lastInsertRowid, r.id);
  log(req.user, 'student.reset', `${s.username} — a temporary password sent in their forgotten-login conversation, good for ${TEMP_MINUTES} minutes and one use`, req);
  res.json({ ok: true, username: s.username, minutes: TEMP_MINUTES, expiresAt: made.expires });
});

const find = (req) => db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id) || 0);
/* A temporary password: eight easy-to-read characters, good for five minutes
   and one use. The account's own password is not touched until the person
   has chosen a new one with it. */
function tempPasswordFor(s) {
  const letters = 'abcdefghjkmnpqrstuvwxyz', digits = '23456789';
  const pick = (set) => set[crypto.randomInt(set.length)];
  const password = Array.from({ length: 5 }, () => pick(letters)).join('') + Array.from({ length: 3 }, () => pick(digits)).join('');
  const expires = new Date(Date.now() + TEMP_MINUTES * 60e3).toISOString();
  db.prepare("UPDATE students SET temp_hash = ?, temp_expires = ?, change_hash = '', change_expires = '' WHERE id = ?").run(hash(password), expires, s.id);
  return { password, expires };
}
/* An account with roles can only be touched by somebody above it; the owner's by nobody else. */
function above(req, res, s) {
  const staff = staffOf(s);
  if (!staff) return true;
  if (staff.locked ? !(req.user.is_owner && req.user.staff_id === staff.id) : !A.outranks(req.user, A.staffViewer(staff).role_rank)) {
    res.status(403).json({ error: 'That account is at or above your own level.' });
    return false;
  }
  return true;
}

/* A new password, shown once to the member of staff to pass on. */
router.post('/:id/reset', need('passwords.manage'), (req, res) => {
  const s = find(req);
  if (!s) return res.status(404).json({ error: 'No such account.' });
  if (!above(req, res, s)) return;
  const { password, expires } = tempPasswordFor(s);
  log(req.user, 'student.reset', `${s.username} — a temporary password, good for ${TEMP_MINUTES} minutes and one use`, req);
  res.json({ password, minutes: TEMP_MINUTES, expiresAt: expires });
});

/* A new username. The password, classes, roles and everything else stay. */
router.put('/:id/username', need('accounts.rename'), (req, res) => {
  const s = find(req);
  if (!s) return res.status(404).json({ error: 'No such account.' });
  if (!above(req, res, s)) return;
  const username = String((req.body || {}).username || '').trim();
  if (!NAME_RE.test(username)) return bad(res, 'A username is 3 to 20 letters, numbers, dots, dashes or underscores, and starts with a letter or number.', 'username');
  if (!s.staff_id && RESERVED.test(username)) return bad(res, 'That username is not allowed. Pick another.', 'username');
  const clash = db.prepare('SELECT id FROM students WHERE username_key = ?').get(keyOf(username));
  if (clash && clash.id !== s.id) return bad(res, 'That username is taken.', 'username');
  db.prepare('UPDATE students SET username = ?, username_key = ? WHERE id = ?').run(username, keyOf(username), s.id);
  log(req.user, 'student.renamed', `${s.username} → ${username}`, req);
  res.json({ ok: true, username });
});

router.put('/:id', need('accounts.disable'), (req, res) => {
  const s = find(req);
  if (!s) return res.status(404).json({ error: 'No such account.' });
  if (!above(req, res, s)) return;
  if (staffOf(s) && staffOf(s).locked) return res.status(403).json({ error: 'The owner account cannot be switched off.' });
  const disabled = (req.body || {}).disabled ? 1 : 0;
  db.prepare('UPDATE students SET disabled = ? WHERE id = ?').run(disabled, s.id);
  if (disabled) {
    /* Remember which devices were signed in, so each is told why it was signed out. */
    const mark = db.prepare('INSERT OR REPLACE INTO disabled_notice (token_hash, at) VALUES (?, ?)');
    for (const row of db.prepare('SELECT token_hash FROM sessions WHERE student_id = ?').all(s.id)) mark.run(row.token_hash, now());
    db.prepare('DELETE FROM sessions WHERE student_id = ?').run(s.id);
  }
  log(req.user, disabled ? 'student.off' : 'student.on', s.username, req);
  res.json({ ok: true, disabled: !!disabled });
});

router.delete('/:id', need('accounts.delete'), (req, res) => {
  const s = find(req);
  if (!s) return res.status(404).json({ error: 'No such account.' });
  if (s.staff_id && staffOf(s)) return res.status(409).json({ error: 'This account has roles. Take its roles off first (Staff → Staff), then delete it.' });
  db.prepare('DELETE FROM sessions WHERE student_id = ?').run(s.id);
  db.prepare('DELETE FROM push_subs WHERE who = ?').run(`student:${s.id}`);
  dropPicture(s); dropBackground(s);
  try { db.prepare('DELETE FROM personal_docs WHERE student_id = ?').run(s.id); db.prepare('DELETE FROM planner_items WHERE student_id = ?').run(s.id); db.prepare('DELETE FROM grade_books WHERE student_id = ?').run(s.id); } catch { /* fine */ }
  db.prepare('DELETE FROM students WHERE id = ?').run(s.id);
  log(req.user, 'student.deleted', s.username, req);
  res.json({ ok: true });
});

/* For the bell: the forgotten-login requests that want a member of staff's eye. */
const recoveryWaiting = () => db.prepare(`SELECT r.id, r.username, r.email, r.kind, r.seen_new AS seen,
    (SELECT COUNT(*) FROM recovery_messages m WHERE m.request_id = r.id AND m.from_staff = 0 AND m.id > r.staff_seen_id) AS waiting,
    (SELECT body FROM recovery_messages m WHERE m.request_id = r.id AND m.from_staff = 0 ORDER BY m.id DESC LIMIT 1) AS last
  FROM recovery_requests r ORDER BY r.id DESC`).all().filter((q) => !q.seen || q.waiting > 0);
router.helpers = { ownHash, ownHashOld, signIn, link, staffOf, loginsOff, isOwnerAccount, OFF_MESSAGE, recoveryWaiting, ownPassword, matches };
module.exports = router;
