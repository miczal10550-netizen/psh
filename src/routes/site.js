/* The two visitor-facing extras: announcements, and the Staff Apps page an
   applicant fills in. The staff side of both lives in routes/admin.js. */

const express = require('express');
const { db, now, log, allSettings } = require('../db');
const A = require('../auth');
const { can } = require('../permissions');
const { requireWatch } = require('../watch');

const router = express.Router();
const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);

/* ------------------------------ announcements ------------------------------ */

router.get('/announcements', requireWatch, (req, res) => {
  res.json({
    tab: allSettings().announcements_tab !== false,
    items: db.prepare('SELECT id, title, body, author, created_at AS createdAt FROM announcements ORDER BY id DESC LIMIT 100').all(),
  });
});

/* ------------------------------- staff apps -------------------------------- */

/* A question is { label, type, options, required }.

     short   one line of text          long    a paragraph
     choice  pick one (circles)        checks  tick any (checkboxes)
     select  pick one from a dropdown

   Older databases hold plain strings; those read as paragraph questions. */
/* 'section' is not a question: it starts a new page of the form, with a title
   and an optional line of description. The applicant presses Next to reach it. */
const QUESTION_TYPES = ['short', 'long', 'choice', 'checks', 'select', 'section'];
const HAS_OPTIONS = new Set(['choice', 'checks', 'select']);

function normalizeQuestion(raw) {
  if (typeof raw === 'string') return raw.trim() ? { label: raw.trim().slice(0, 200), type: 'long', options: [], required: true } : null;
  if (!raw || typeof raw !== 'object') return null;
  const label = clean(raw.label, 200);
  if (!label) return null;
  const type = QUESTION_TYPES.includes(raw.type) ? raw.type : 'long';
  const options = HAS_OPTIONS.has(type) && Array.isArray(raw.options)
    ? Array.from(new Set(raw.options.map((o) => clean(o, 80)).filter(Boolean))).slice(0, 20) : [];
  if (type === 'section') return { label, type, options: [], required: false, note: clean(raw.note, 300) };
  return { label, type, options, required: raw.required !== false };
}

function questions() {
  const list = allSettings().app_questions;
  return (Array.isArray(list) ? list : []).map(normalizeQuestion).filter(Boolean).slice(0, 45);
}

/* One answer, checked against its question. -> { a: text for reading, v: the
   raw value for refilling the form } or throws a message for the applicant. */
function readAnswer(q, given) {
  if (q.type === 'checks') {
    const picked = (Array.isArray(given) ? given : []).map(String).filter((o) => q.options.includes(o));
    if (q.required && !picked.length) throw new Error(`Tick at least one for “${q.label}”.`);
    return { a: picked.join(', '), v: picked };
  }
  if (q.type === 'choice' || q.type === 'select') {
    const value = q.options.includes(String(given)) ? String(given) : '';
    if (q.required && !value) throw new Error(`Pick one for “${q.label}”.`);
    return { a: value, v: value };
  }
  const text = clean(given, q.type === 'short' ? 200 : 2000);
  if (q.required && !text) throw new Error(`Answer “${q.label}” before you send it.`);
  return { a: text, v: text };
}

function shapeApplication(row) {
  if (!row) return null;
  let answers = [];
  try { answers = JSON.parse(row.answers); } catch { answers = []; }
  return {
    id: row.id, status: row.status, note: row.note, answers, name: row.name || '', email: row.email || '',
    createdAt: row.created_at, updatedAt: row.updated_at, reviewedBy: row.reviewed_by || null, canReapply: !!row.can_reapply,
  };
}

/* Whose application is this? A member of staff's is on their staff row, an
   account's on the account. (Older ones, from before accounts, belong to the
   browser that sent them.) */
function myApplication(req, res, { create = false } = {}) {
  if (req.user.staff_id) return db.prepare('SELECT * FROM applications WHERE staff_id = ?').get(req.user.staff_id);
  if (req.user.student_id) return db.prepare('SELECT * FROM applications WHERE account_id = ?').get(req.user.student_id);
  if (!create && !A.hasThreadCookie(req)) return null;
  return db.prepare('SELECT * FROM applications WHERE owner_key = ?').get(A.threadKey(req, res));
}

/* Who may open Staff Apps: anybody given the tab, and -- while applications
   are open to everyone -- any signed-in account. A guest is sent to sign up. */
const appsOpen = () => allSettings().apps_open === true;
const mayApply = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Make an account or sign in to apply.' });
  if (!can(req.user, 'apps.access') && !appsOpen() && !myApplication(req, res)) return res.status(403).json({ error: 'Applications are not open right now.' });   // somebody who applied can always follow theirs
  next();
};

/* How many decisions on their application they have not seen (the number on the Staff Apps tab). */
router.get('/apps/news', (req, res) => {
  if (!req.user) return res.json({ news: 0 });
  const mine = myApplication(req, res);
  res.json({ news: (mine && mine.seen_by_applicant === 0 ? 1 : 0) + (mine ? require('./appdisc').applicantUnread(mine) : 0) });
});

/* The applicant's side of the chat staff opened on their application. It
   answers "not on" whenever staff have it switched off or ended, and the page
   then shows no chat at all. Open to whoever has an application, even when
   applications have since been closed. */
router.get('/apps/chat', (req, res) => {
  if (!req.user) return res.json({ on: false, muted: false, messages: [] });
  const mine = myApplication(req, res);
  if (!mine) return res.json({ on: false, muted: false, messages: [] });
  const after = /^\d{1,12}$/.test(String(req.query.after)) ? Number(req.query.after) : 0;
  res.json(require('./appdisc').applicantChat(mine, req.user, after));
});
router.post('/apps/chat', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Sign in first.' });
  const mine = myApplication(req, res);
  if (!mine) return res.status(404).json({ error: 'There is no chat open on your application.' });
  const out = require('./appdisc').applicantSay(mine, req.user, (req.body || {}).body);
  res.status(out.status).json(out.error ? { error: out.error } : { id: out.id });
});

router.patch('/apps/chat/:mid', (req, res) => {
  const mine = req.user ? myApplication(req, res) : null;
  if (!mine) return res.status(404).json({ error: 'No such message.' });
  const out = require('./appdisc').applicantChange(mine, req.user, req.params.mid, String((req.body || {}).body || ''));
  res.status(out.status).json(out.error ? { error: out.error } : { ok: true });
});
router.delete('/apps/chat/:mid', (req, res) => {
  const mine = req.user ? myApplication(req, res) : null;
  if (!mine) return res.status(404).json({ error: 'No such message.' });
  const out = require('./appdisc').applicantChange(mine, req.user, req.params.mid, null);
  res.status(out.status).json(out.error ? { error: out.error } : { ok: true });
});

router.get('/apps/mine', mayApply, (req, res) => {
  const mine = myApplication(req, res);
  if (mine && mine.seen_by_applicant === 0 && !req.user.preview) db.prepare('UPDATE applications SET seen_by_applicant = 1 WHERE id = ?').run(mine.id);
  res.json({
    intro: allSettings().app_intro || '',
    questions: questions(),
    application: shapeApplication(mine),
    /* One application each. Sent, it is locked: it cannot be changed or sent
       again unless staff give another chance. */
    canApply: !mine || !!mine.can_reapply,
    /* No name or email boxes of the site's own: the form is only the
       questions the owner wrote. If they want a name or email, they add it. */
    askName: false,
  });
});

router.put('/apps/mine', mayApply, (req, res) => {
  const b = req.body || {};
  const account = req.user.student_id ? db.prepare('SELECT username, email FROM students WHERE id = ?').get(req.user.student_id) : null;
  const shared = !req.user.staff_id && !account;

  let name = account ? account.username : '', email = account ? (account.email || '') : '';

  const existing = myApplication(req, res, { create: true });
  if (existing && !existing.can_reapply) {
    return res.status(409).json({ error: existing.status === 'declined'
      ? 'Your application was declined. You cannot send another unless staff give you another chance.'
      : 'You have already sent an application. It cannot be changed or sent again unless staff let you apply again.' });
  }

  const qs = questions();
  const given = Array.isArray(b.answers) ? b.answers : [];
  const answers = [];
  for (let i = 0; i < qs.length; i++) {
    if (qs[i].type === 'section') continue;   // a section has nothing to answer
    try { answers.push({ q: qs[i].label, ...readAnswer(qs[i], given[i]) }); }
    catch (err) { return res.status(400).json({ error: err.message, field: `a${i}` }); }
  }

  /* With no account behind them, a name and email are taken from the owner's
     own questions, if the form has ones that ask for them. */
  if (shared) {
    const pick = (re) => { const a = answers.find((x) => re.test(String(x.q || '')) && typeof x.a === 'string' && x.a.trim()); return a ? a.a.trim() : ''; };
    name = clean(pick(/\bname\b/i), 60) || 'Applicant';
    const e = clean(pick(/e-?mail/i), 120);
    email = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : '';
  }

  const stamp = now();
  const who = shared ? { ...req.user, username: name } : req.user;
  if (existing) {
    db.prepare("UPDATE applications SET answers = ?, name = ?, email = ?, updated_at = ?, status = 'submitted', note = '', can_reapply = 0 WHERE id = ?")
      .run(JSON.stringify(answers), name, email, stamp, existing.id);
    log(who, 'app.submitted', 'sent a staff application again (they were given another chance)', req);
  } else {
    if (!A.allowWithin(`app:${A.clientKey(req)}`, 60, 60)   /* one address is a whole school: this only stops a flood */) {
      return res.status(429).json({ error: 'A lot of applications have come from here in the last hour. Try again later.' });
    }
    db.prepare("INSERT INTO applications (staff_id, owner_key, account_id, name, email, answers, status, created_at, updated_at) VALUES (?,?,?,?,?,?, 'submitted', ?, ?)")
      .run(req.user.staff_id || null, shared ? A.threadKey(req, res) : null, !req.user.staff_id && account ? req.user.student_id : null, name, email, JSON.stringify(answers), stamp, stamp);
    log(who, 'app.submitted', 'sent a staff application', req);
  }
  res.json({ application: shapeApplication(myApplication(req, res)) });
});

module.exports = router;
module.exports.questions = questions;
module.exports.normalizeQuestion = normalizeQuestion;
module.exports.HAS_OPTIONS = HAS_OPTIONS;
module.exports.shapeApplication = shapeApplication;
module.exports.appsOpen = appsOpen;
