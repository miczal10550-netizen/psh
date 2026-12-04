/* A student's own planner: assignments, tests, quizzes and projects with the
   time they are due, which class they are for, and an optional reminder.

   Only the account that made an item can see it; staff cannot. A reminder is
   a notification sent to that account's devices at the time asked for (the
   minute tick below), once. */
const express = require('express');
const { db, now } = require('../db');
const vault = require('../vault');

const router = express.Router();
const bad = (res, error, field) => res.status(400).json({ error, field });
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const KINDS = ['assignment', 'homework', 'test', 'quiz', 'exam', 'final', 'project', 'essay', 'lab', 'presentation', 'reading', 'other'];
/* A type the student made themselves: only its id is kept here. Its name is theirs, kept encrypted with their other things (routes/mine.js, "plantypes"). */
const OWN_KIND = /^c-[a-z0-9]{4,12}$/;
const kindOk = (k) => KINDS.includes(k) || OWN_KIND.test(String(k || ''));
const REMIND = [0, 1, 15, 30, 60, 180, 1440, 2880];   // minutes before it is due; 0 is no reminder, 1 is "when it is due"
const MAX_ITEMS = 500;

const mine = (req, res, next) => (req.user && req.user.student_id && !req.user.preview ? next() : res.status(401).json({ error: 'Sign in to your account to use the planner.' }));
/* The title and notes are encrypted (vault.js); the rest -- kind, block, when it
   is due -- says nothing about anybody and stays plain, so reminders still work. */
const LOCKED = (res) => res.status(423).json({ error: 'Type your password once to unlock your planner on this device.', locked: true });
/* Points: { t: what it is out of, g: what was received }, either may be missing. */
const pointsOf = (r, dek) => { if (!r.points) return {}; try { return JSON.parse(vault.open(dek, r.points) || '{}') || {}; } catch { return {}; } };
const numOr = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const shape = (r, dek) => ({ points: numOr(pointsOf(r, dek).t), earned: numOr(pointsOf(r, dek).g), id: r.id, title: vault.open(dek, r.title), kind: r.kind, block: r.block, dueAt: r.due_at, remind: r.remind_min, notes: vault.open(dek, r.notes), done: !!r.done, doneAt: r.done_at || null, progress: r.done ? 100 : Math.max(0, Math.min(99, r.progress || 0)), createdAt: r.created_at });
const own = (req, id) => db.prepare('SELECT * FROM planner_items WHERE id = ? AND student_id = ?').get(idOf(id), req.user.student_id);

/* -> the points as text to keep ('' for none), or null after answering with what is wrong */
function readPoints(b, res) {
  const pts = {};
  for (const [key, field, word] of [['t', 'points', 'total points'], ['g', 'earned', 'points received']]) {
    const raw = b[field];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 100000) { bad(res, `The ${word} should be a number from 0 to 100,000.`, field); return null; }
    pts[key] = Math.round(n * 100) / 100;
  }
  if (pts.g !== undefined && pts.t === undefined) { bad(res, 'Put in the total points too, so the points received mean something.', 'points'); return null; }
  return Object.keys(pts).length ? JSON.stringify(pts) : '';
}

/* -> the fields to save, or null after answering with what is wrong */
function read(b, res) {
  const title = clean(b.title, 120);
  if (title.length < 1) { bad(res, 'Give it a name.', 'title'); return null; }
  const due = new Date(String(b.dueAt || ''));
  if (Number.isNaN(due.getTime())) { bad(res, 'Choose when it is due.', 'due'); return null; }
  if (Math.abs(due.getTime() - Date.now()) > 3 * 365 * 864e5) { bad(res, 'That date is too far away.', 'due'); return null; }
  const points = readPoints(b, res);
  if (points === null) return null;
  const remind = REMIND.includes(Number(b.remind)) ? Number(b.remind) : 0;
  const remindAt = remind ? new Date(due.getTime() - (remind === 1 ? 0 : remind * 60e3)).toISOString() : null;
  return {
    title, kind: kindOk(b.kind) ? b.kind : 'assignment', block: clean(b.block, 12),
    due_at: due.toISOString(), remind_min: remind, remind_at: remindAt,
    // A reminder whose time has already gone is not sent for a moment ago.
    reminded: remindAt && remindAt <= new Date().toISOString() ? 1 : 0,
    notes: clean(b.notes, 1000),
    points,
  };
}

router.get('/', mine, (req, res) => {
  const dek = vault.dekOf(req);
  const items = db.prepare('SELECT * FROM planner_items WHERE student_id = ? ORDER BY done, due_at').all(req.user.student_id).map((r) => shape(r, dek));
  if (items.some((i) => i.title === null)) return LOCKED(res);
  res.json({ items });
});

router.post('/', mine, (req, res) => {
  if (db.prepare('SELECT COUNT(*) AS n FROM planner_items WHERE student_id = ?').get(req.user.student_id).n >= MAX_ITEMS) return bad(res, `The planner holds up to ${MAX_ITEMS} items. Delete some finished ones first.`);
  const d = read(req.body || {}, res);
  if (!d) return;
  const dek = vault.dekOf(req);
  if (!dek) return LOCKED(res);
  d.title = vault.seal(dek, d.title); d.notes = d.notes ? vault.seal(dek, d.notes) : ''; d.points = d.points ? vault.seal(dek, d.points) : '';
  const info = db.prepare(`INSERT INTO planner_items (student_id, title, kind, block, due_at, remind_min, remind_at, reminded, notes, points, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(req.user.student_id, d.title, d.kind, d.block, d.due_at, d.remind_min, d.remind_at, d.reminded, d.notes, d.points, now());
  { const p = Math.max(0, Math.min(100, Math.round(Number((req.body || {}).progress) || 0))); if (p) db.prepare('UPDATE planner_items SET progress = ?, done = ?, done_at = ? WHERE id = ?').run(p, p >= 100 ? 1 : 0, p >= 100 ? now() : null, info.lastInsertRowid); }
  res.status(201).json({ item: shape(own(req, info.lastInsertRowid), dek) });
});

router.put('/:id', mine, (req, res) => {
  const r = own(req, req.params.id);
  if (!r) return res.status(404).json({ error: 'No such item.' });
  const b = req.body || {};
  /* How far along it is, on its own: 100% is finished, and finished is 100%. */
  const setProgress = (pct) => {
    const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    const done = p >= 100 ? 1 : 0;
    db.prepare('UPDATE planner_items SET progress = ?, done = ?, done_at = ? WHERE id = ?').run(p, done, done ? (r.done ? r.done_at : now()) : null, r.id);
  };
  /* The points on their own: the box that asks for them when something is finished. */
  if (b.points !== undefined && b.title === undefined && b.progress === undefined && b.done === undefined) {
    const points = readPoints(b, res);
    if (points === null) return;
    const dek = vault.dekOf(req);
    if (!dek) return LOCKED(res);
    db.prepare('UPDATE planner_items SET points = ? WHERE id = ?').run(points ? vault.seal(dek, points) : '', r.id);
    return res.json({ item: shape(own(req, r.id), dek) });
  }
  if (b.progress !== undefined && b.title === undefined) { setProgress(b.progress); return res.json({ item: shape(own(req, r.id), vault.dekOf(req)) }); }
  /* Ticking it off (or back) on its own. Un-ticking something at 100% puts it back to 0%. */
  if (b.done !== undefined && b.title === undefined) {
    setProgress(b.done ? 100 : (r.progress >= 100 ? 0 : r.progress));
    return res.json({ item: shape(own(req, r.id), vault.dekOf(req)) });
  }
  const d = read(b, res);
  if (!d) return;
  const dek = vault.dekOf(req);
  if (!dek) return LOCKED(res);
  d.title = vault.seal(dek, d.title); d.notes = d.notes ? vault.seal(dek, d.notes) : ''; d.points = d.points ? vault.seal(dek, d.points) : '';
  db.prepare('UPDATE planner_items SET title = ?, kind = ?, block = ?, due_at = ?, remind_min = ?, remind_at = ?, reminded = ?, notes = ?, points = ? WHERE id = ?')
    .run(d.title, d.kind, d.block, d.due_at, d.remind_min, d.remind_at, d.reminded, d.notes, d.points, r.id);
  if (b.progress !== undefined) setProgress(b.progress);
  res.json({ item: shape(own(req, r.id), dek) });
});

router.delete('/:id', mine, (req, res) => {
  const r = own(req, req.params.id);
  if (!r) return res.status(404).json({ error: 'No such item.' });
  db.prepare('DELETE FROM planner_items WHERE id = ?').run(r.id);
  res.json({ ok: true });
});

/* ------------------------------ reminders ------------------------------
   Every minute: anything whose reminder time has come, not done and not yet
   reminded, is sent to the devices of the account it belongs to. */
const KIND_WORD = { assignment: 'Assignment', homework: 'Homework', test: 'Test', quiz: 'Quiz', exam: 'Exam', final: 'Final exam', project: 'Project', essay: 'Essay', lab: 'Lab', presentation: 'Presentation', reading: 'Reading', other: 'Due' };
function tick() {
  const nowIso = new Date().toISOString();
  let rows;
  try { rows = db.prepare('SELECT * FROM planner_items WHERE reminded = 0 AND done = 0 AND remind_at IS NOT NULL AND remind_at <= ? LIMIT 200').all(nowIso); } catch { return; }
  if (!rows.length) return;
  const push = require('../push');
  for (const r of rows) {
    db.prepare('UPDATE planner_items SET reminded = 1 WHERE id = ?').run(r.id);
    const due = new Date(r.due_at), mins = Math.round((due - Date.now()) / 60000);
    const when = mins <= 0 ? 'due now' : mins < 60 ? `due in ${mins} min` : mins < 1440 ? `due in ${Math.round(mins / 60)} h` : `due in ${Math.round(mins / 1440)} days`;
    /* The title is encrypted and the server has no key here: the reminder says what kind of thing is due, and when. */
    const title = vault.isSealed(r.title) ? `${KIND_WORD[r.kind] || 'Something'} in your planner` : r.title;
    push.toPeople([`student:${r.student_id}`], { title: `${KIND_WORD[r.kind] || 'Due'}: ${title}`, body: `${when} — ${due.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`, url: '/planner', tag: `planner-${r.id}` }, '', true);
  }
}
if (!process.env.BELL_TRIAL) setInterval(() => { try { tick(); } catch { /* next minute */ } }, 60e3).unref();
router.tick = tick;

module.exports = router;
