const crypto = require('crypto');
const express = require('express');
const { db, now, log, allSettings } = require('../db');
const vault = require('../vault');
const A = require('../auth');
const presence = require('../presence');
const { mergedWords } = require('../words');
const { stamps } = require('../build');

const router = express.Router();

const fail = (res, status, message, field) => res.status(status).json({ error: message, field });

router.post('/access', (req, res) => {
  const body = req.body || {};
  /* No password has a space in it, so one at either end is a phone's
     keyboard being helpful. */
  const password = typeof body.password === 'string' ? body.password.trim() : '';
  if (!password) return fail(res, 400, 'Enter the password.', 'password');
  if (password.length > 300) return fail(res, 400, 'That is too long to be a password.', 'password');

  const gate = A.signInGate(req, res, 'access');
  if (!gate.ok) return fail(res, 429, `Too many tries. Wait ${gate.seconds}s and try again.`);

  const words = mergedWords(allSettings().words);
  const match = A.identify(password);

  if (!match) {
    gate.fail();
    log(null, 'access.refused', 'wrong password', req);
    return fail(res, 401, words['gate.wrong'], 'password');
  }
  if (match.disabled) {
    log(null, 'access.refused', `staff ID switched off: ${match.disabled.name}`, req);
    return fail(res, 403, words['gate.off'], 'password');
  }

  gate.pass();
  const remember = !!body.remember;
  const agent = req.get('user-agent') || '';

  let viewer;
  if (match.staff) {
    viewer = A.staffViewer(match.staff);
    A.setSessionCookie(res, A.openSession({ staffId: match.staff.id, remember, agent }));
    db.prepare('UPDATE staff SET last_signin_at = ?, last_seen_at = ? WHERE id = ?').run(now(), now(), match.staff.id);
    log(viewer, 'access.signin', `staff ID · ${viewer.role_name}${remember ? ' · stays signed in' : ''}`, req);
  } else {
    viewer = A.accessViewer(match.level);
    A.setSessionCookie(res, A.openSession({ level: match.level, remember, agent }));
    log(viewer, 'access.signin', `${match.level} password${remember ? ' · stays signed in' : ''}`, req);
  }

  res.json({ user: A.publicUser(viewer) });
});

router.post('/logout', (req, res) => {
  /* "Log out" pressed inside a preview tab leaves the preview; it does not sign the owner out. */
  if (req.realUser && req.realUser.is_owner && req.get('x-view-as')) {
    const was = String(req.get('x-view-as'));
    if (was.startsWith('test:')) require('../testaccount').remove(was.slice(5));
    return res.json({ ok: true, leftPreview: true });
  }
  if (req.realUser) log(req.realUser, 'session.signout', '', req);
  A.destroySession(req.sessionToken);
  A.clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json({ user: A.publicUser(req.user) });
});

/* The owner looking at the site as a student, a role, or one staff member.
   It changes what the pages show and nothing else -- while it is on, the
   server refuses every change (see the guard in server.js), so nothing can be
   sent or saved in somebody else's name. */
router.post('/view-as', (req, res) => {
  if (!req.realUser) return fail(res, 401, 'You need to be signed in.');
  if (!req.realUser.is_owner) return fail(res, 403, 'Owner only.');

  /* A preview lives in the tab that started it: the tab keeps `target` and
     sends it with each request (x-view-as). Nothing is kept on the sign-in,
     so the owner's other tabs are not in the preview. */
  const T = require('../testaccount');
  const target = (req.body || {}).target;
  db.prepare('UPDATE sessions SET view_as = NULL WHERE token_hash = ?').run(req.session.token_hash);   // from before previews were per tab
  if (!target) {
    /* Leaving: the temporary test account goes, with everything made in it. */
    const was = String((req.body || {}).was || req.get('x-view-as') || '');
    if (was.startsWith('test:')) T.remove(was.slice(5));
    return res.json({ user: A.publicUser(req.realUser), target: null });
  }
  if (target === 'student') {
    const s = T.create();
    log(req.realUser, 'view.as', `a student — temporary test account ${s.username}`, req);
    return res.json({ target: `test:${s.id}`, label: s.username });
  }
  const preview = A.previewViewer(target);
  if (!preview) return fail(res, 400, 'There is nobody like that to view as.');
  log(req.realUser, 'view.as', preview.preview.label, req);
  res.json({ user: A.publicUser(preview), target: preview.preview.target });
});

/* ----------------------------- scan to sign in -----------------------------
   A staff ID has a sign-in code, shown as a barcode on My profile.
   Scanning it from the password page does not sign anybody in. It makes a
   request, and every browser already signed in on that staff ID pops up
   "this device wants to sign in". Only when somebody there presses Approve
   does the device that scanned get its session. A request lasts three
   minutes and can be answered once.

   So the code alone is worth nothing to somebody who photographs it: they
   would also need the owner of the ID to press Approve for them. */

const REQUEST_MS = 3 * 60e3;
const live = () => new Date(Date.now() - REQUEST_MS).toISOString();
const sweepRequests = () => db.prepare('DELETE FROM login_requests WHERE created_at < ?').run(new Date(Date.now() - 30 * 60e3).toISOString());

router.post('/scan', (req, res) => {
  const gate = A.signInGate(req, res, 'scan');
  if (!gate.ok) return fail(res, 429, `Too many tries. Wait ${gate.seconds}s and try again.`);
  // Twenty digits: the site's own sign-in barcode, read from it or typed in from under it.
  const raw = String((req.body || {}).code || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);
  const code = (/^(\d{20})$/.exec(raw.replace(/[\s-]/g, '')) || [])[1];
  let account = code ? db.prepare("SELECT * FROM students WHERE scan_code = ? AND scan_code <> ''").get(code) : null;
  /* Or a barcode of their own, saved on the account and switched on. It asks, exactly like the site's. */
  let viaOwn = false;
  if (!account && raw.length >= 6) {
    /* Matched loosely (spaces, dashes and capitals do not matter); a code saved before that still matches exactly. */
    const h = require('./students').helpers;
    account = db.prepare("SELECT * FROM students WHERE (own_code_hash = ? OR own_code_hash = ?) AND own_code_hash <> '' AND own_code_on = 1").get(h.ownHash(raw), h.ownHashOld(raw)) || null;
    viaOwn = !!account;
  }
  /* Their own barcode, with a PIN set: no waiting for approval -- the PIN is
     asked for next (POST /scan/pin). A ticket ties the two steps together
     for three minutes. */
  if (account && viaOwn && account.own_pin_hash && !account.disabled) {
    { const H = require('./students').helpers; if (H.loginsOff() && !H.isOwnerAccount(account)) return fail(res, 403, H.OFF_MESSAGE); }
    const lock = pinLocks.get(account.id);
    if (lock && lock.until > Date.now()) return fail(res, 429, `Too many wrong PINs. Try again in ${Math.ceil((lock.until - Date.now()) / 60e3)} minutes, or sign in with your password.`);
    const ticket = crypto.randomBytes(24).toString('base64url');
    pinTickets.set(ticket, { account: account.id, at: Date.now() });
    for (const [k, v] of pinTickets) if (Date.now() - v.at > REQUEST_MS) pinTickets.delete(k);
    return res.status(201).json({ pin: true, ticket, name: account.username });
  }
  { const H = require('./students').helpers; if (account && H.loginsOff() && !H.isOwnerAccount(account)) return fail(res, 403, H.OFF_MESSAGE); }
  if (!account || account.disabled) {
    gate.fail();
    log(null, 'access.refused', 'a scanned sign-in code that is not in use', req);
    return fail(res, 401, 'That is not a sign-in barcode in use on this site. Press Show on your profile again and scan the new one.');
  }
  sweepRequests();
  if (db.prepare("SELECT COUNT(*) AS n FROM login_requests WHERE student_id = ? AND status = 'pending' AND created_at > ?").get(account.id, live()).n >= 5) {
    return fail(res, 429, 'There are already several requests waiting for that account. Answer those first.');
  }
  const id = crypto.randomBytes(12).toString('hex'), pollKey = crypto.randomBytes(24).toString('base64url');
  /* Only a hash of the secret is kept: it is also what the data key is locked for, if the request is approved. */
  db.prepare("INSERT INTO login_requests (id, poll_key, staff_id, student_id, status, agent, ip, created_at) VALUES (?,?,0,?,'pending',?,'',?)")
    .run(id, crypto.createHash('sha256').update(pollKey).digest('hex'), account.id, String(req.get('user-agent') || '').slice(0, 200), now());
  log(null, 'access.scan', `a device scanned the sign-in code of ${account.username} and is waiting for approval`, req);
  res.status(201).json({ id, key: pollKey, name: account.username, seconds: REQUEST_MS / 1000 });
});

/* The PIN for somebody's own barcode. Five wrong ones in a row and PIN
   sign-in for that account is shut for fifteen minutes (four digits could
   otherwise be guessed); the password still works meanwhile. */
const pinTickets = new Map();   // ticket -> { account, at }
const handoff = new Map();      // approved request id -> { dek, at }: the data key, on its way to the device that scanned
const pinLocks = new Map();     // account id -> { fails, until }
router.post('/scan/pin', (req, res) => {
  const gate = A.signInGate(req, res, 'scanpin');
  if (!gate.ok) return fail(res, 429, `Too many tries. Wait ${gate.seconds}s and try again.`);
  const b = req.body || {};
  const t = pinTickets.get(String(b.ticket || ''));
  if (!t || Date.now() - t.at > REQUEST_MS) return fail(res, 404, 'That took too long. Scan your barcode again.');
  const account = db.prepare('SELECT * FROM students WHERE id = ?').get(t.account);
  if (!account || account.disabled || !account.own_pin_hash || !account.own_code_hash || account.own_code_on === 0) { pinTickets.delete(String(b.ticket)); return fail(res, 401, 'That barcode can no longer be used. Sign in with your password.'); }
  const lock = pinLocks.get(account.id) || { fails: 0, until: 0 };
  if (lock.until > Date.now()) return fail(res, 429, `Too many wrong PINs. Try again in ${Math.ceil((lock.until - Date.now()) / 60e3)} minutes, or sign in with your password.`);
  if (!/^\d{4}$/.test(String(b.pin || '')) || !require('./students').helpers.matches(String(b.pin), account.own_pin_hash)) {
    gate.fail();
    lock.fails += 1;
    if (lock.fails >= 5) { lock.until = Date.now() + 15 * 60e3; lock.fails = 0; pinTickets.delete(String(b.ticket)); log(null, 'access.refused', `five wrong PINs for the barcode of ${account.username}: PIN sign-in shut for 15 minutes`, req); }
    else log(null, 'access.refused', `a wrong PIN for the barcode of ${account.username}`, req);
    pinLocks.set(account.id, lock);
    return fail(res, 401, lock.until > Date.now() ? 'Too many wrong PINs. PIN sign-in is shut for 15 minutes; your password still works.' : `Wrong PIN. ${5 - lock.fails} ${5 - lock.fails === 1 ? 'try' : 'tries'} left.`);
  }
  pinTickets.delete(String(b.ticket)); pinLocks.delete(account.id); gate.pass();
  /* The barcode PIN also opens the data key. A PIN set before that cannot: it has to be set once more. */
  const dek = vault.fromOwnPin(account, String(b.pin)) || vault.serverDek(account);
  require('./students').helpers.signIn(req, res, account, true, dek);
  log(null, 'access.signin', `${account.username} · by scanning their own barcode and typing its PIN · stays signed in`, req);
  res.json({ status: 'approved' });
});

/* The device that scanned asks "well?" every couple of seconds. On a yes it
   is signed in by this very answer. */
router.get('/scan/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM login_requests WHERE id = ?').get(String(req.params.id));
  const key = String(req.query.key || '');
  if (!r || (r.poll_key !== crypto.createHash('sha256').update(key).digest('hex') && r.poll_key !== key)) return fail(res, 404, 'That request is gone. Scan again.');
  if (r.status === 'pending' && r.created_at < live()) return res.json({ status: 'expired' });
  if (r.status !== 'approved') return res.json({ status: r.status });

  const account = db.prepare('SELECT * FROM students WHERE id = ?').get(r.student_id);
  if (!account || account.disabled) return res.json({ status: 'denied' });
  /* The approving device handed over the data key (kept in memory for this). */
  const hand = handoff.get(r.id); handoff.delete(r.id);
  const dek = (hand && hand.dek) || vault.serverDek(account);
  db.prepare("UPDATE login_requests SET status = 'used' WHERE id = ?").run(r.id);
  require('./students').helpers.signIn(req, res, account, true, dek);
  log(null, 'access.signin', `${account.username} · by scanning the sign-in code, approved from another device · stays signed in`, req);
  res.json({ status: 'approved' });
});

/* Asked every few seconds by a browser signed in to an account: is anything
   waiting for my yes or no? */
router.get('/scan-requests', (req, res) => {
  const u = req.realUser;
  if (!u || !u.student_id) return res.json({ requests: [] });
  res.json({
    requests: db.prepare("SELECT id, agent, ip, created_at AS createdAt FROM login_requests WHERE student_id = ? AND status = 'pending' AND created_at > ? ORDER BY created_at")
      .all(u.student_id, live()).map((r) => ({ id: r.id, agent: r.agent, createdAt: r.createdAt })),   // the address is not sent: it is in Logs for the owner, not in this box
  });
});

router.post('/scan/:id/decide', (req, res) => {
  const u = req.realUser;
  if (!u || !u.student_id) return fail(res, 401, 'You need to be signed in to your account.');
  const r = db.prepare('SELECT * FROM login_requests WHERE id = ?').get(String(req.params.id));
  if (!r || r.student_id !== u.student_id) return fail(res, 404, 'That request is not for you, or it is gone.');
  if (r.status !== 'pending' || r.created_at < live()) return fail(res, 409, 'That request has already been answered or has run out.');
  const yes = !!(req.body || {}).approve;
  /* Approving hands this device's copy of the data key to the waiting device,
     so it can open grades and planner straight away. It waits in memory only
     -- never in the database -- for the minute or so until that device asks. */
  if (yes) {
    const dek = vault.dekOf(req);
    if (dek) handoff.set(r.id, { dek, at: Date.now() });
    for (const [k, v] of handoff) if (Date.now() - v.at > REQUEST_MS) handoff.delete(k);
  }
  db.prepare('UPDATE login_requests SET status = ?, decided_at = ? WHERE id = ?').run(yes ? 'approved' : 'denied', now(), r.id);
  log(u.staff_id ? u : null, yes ? 'access.scan_approved' : 'access.scan_denied', `${u.account || u.display_name}: a device asking to sign in by scanning their code (${String(r.agent).slice(0, 80) || 'unknown browser'})`, req);
  res.json({ ok: true });
});

/* "Goodbye": sent as a tab closes. */
/* Do Not Disturb, for whoever is signed in: { minutes } (0 = until switched off) or { off: true }. */
router.post('/dnd', (req, res) => {
  const u = req.realUser || req.user;
  if (!u || !u.who || !(u.staff_id || u.student_id)) return fail(res, 401, 'Sign in to set your status.');
  const D = require('../dnd');
  const b = req.body || {};
  if (b.off) return res.json({ dnd: D.clear(u.who) });
  const minutes = Math.max(0, Math.min(7 * 24 * 60, Math.round(Number(b.minutes) || 0)));
  res.json({ dnd: D.set(u.who, minutes) });
});

router.post('/bye', (req, res) => {
  try { presence.leaving(A.visitorKey(req, res).key); } catch { /* it times out by itself */ }
  res.status(204).end();
});

/* "Still here." Sent by every open page; see src/presence.js. The answer tells
   the page whether anything has changed since it loaded; see src/build.js. */
router.post('/ping', (req, res) => {
  const { key } = A.visitorKey(req, res);
  const body = req.body || {};
  presence.beat(key, req.realUser, body.page, req.session, !!body.away);
  /* Locations (src/geo.js), when the owner has switched it on: the city and state only; the address is not kept. */
  require('../geo').note(A.clientKey(req), key, req.realUser);
  /* The first beat from a freshly opened page counts as one page view (anonymous). */
  if (body.view) require('../stats').pageView(key, body.page, req.get('user-agent'), body.theme);
  /* The page says it has shown a "what's new" pop-up: count this browser as
     having seen it, once (the visitor id is the same anonymous one presence
     uses). */
  if (body.seenNotice && /^(guest|signed|test)$/.test(String(body.seenAudience || ''))) {
    try {
      db.prepare('INSERT OR IGNORE INTO notice_seen (notice_key, vid, at) VALUES (?, ?, ?)')
        .run(`${body.seenAudience}:${Number(body.seenNotice)}`, key, now());
    } catch { /* fine */ }
  }
  /* The account this browser was signed in to was switched off: say so, until
     the pop-up about it has been closed. */
  if (body.ackDisabled) { A.ackDisabledNotice(req); A.clearSessionCookie(res); }
  const disabled = !body.ackDisabled && !req.user && A.disabledNotice(req);
  res.json({ ok: true, ...stamps(req.user), ...(disabled ? { accountDisabled: true } : {}) });
});

module.exports = router;
