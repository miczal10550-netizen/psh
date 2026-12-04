/* A student's own grades: their classes, the scores in each, and the
   settings for the GPA. All the arithmetic happens on the page
   (public/js/grades.js); the server only keeps the gradebook, one per
   account, and only that account can read it. A guest's gradebook is kept in
   their browser instead and never comes here. */
const express = require('express');
const { db, now } = require('../db');
const vault = require('../vault');

db.exec(`
CREATE TABLE IF NOT EXISTS grade_books (
  student_id INTEGER PRIMARY KEY,
  data       TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
`);

const router = express.Router();
const mine = (req, res, next) => (req.user && req.user.student_id && !req.user.preview ? next() : res.status(401).json({ error: 'Sign in to your account to save grades.' }));
const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };
const idv = (v) => text(v, 24).replace(/[^\w-]/g, '') || Math.random().toString(36).slice(2, 10);

/* Only what the page uses, within sensible sizes. */
function clean(d) {
  const b = d && typeof d === 'object' ? d : {};
  return {
    v: 1,
    scale: b.scale === 'plusminus' ? 'plusminus' : 'standard',
    classes: (Array.isArray(b.classes) ? b.classes : []).slice(0, 20).map((c) => ({
      id: idv(c.id),
      name: text(c.name, 60) || 'Class',
      level: ['regular', 'honors', 'ap'].includes(c.level) ? c.level : 'regular',
      credits: num(c.credits, 0, 10) ?? 1,
      manual: text(c.manual, 6),
      // The four terms: Semester 1 is terms 1 and 2, Semester 2 is terms 3 and 4. Each a percentage, or empty.
      terms: [0, 1, 2, 3].map((i) => text((Array.isArray(c.terms) ? c.terms : [])[i], 6)),
      // Which terms the class runs in (ticked). A class can be in some terms and not others.
      on: [0, 1, 2, 3].map((i) => !!(Array.isArray(c.on) ? c.on : [])[i]),
      mode: c.mode === 'weighted' ? 'weighted' : 'points',
      cats: (Array.isArray(c.cats) ? c.cats : []).slice(0, 10).map((k) => ({ id: idv(k.id), name: text(k.name, 40) || 'Category', weight: num(k.weight, 0, 100) ?? 0 })),
      scores: (Array.isArray(c.scores) ? c.scores : []).slice(0, 300).map((s) => ({
        id: idv(s.id), name: text(s.name, 60), cat: text(s.cat, 24), earned: num(s.earned, 0, 100000), possible: num(s.possible, 0, 100000),
      })),
      next: c.next && typeof c.next === 'object' ? {
        name: text(c.next.name, 60), cat: text(c.next.cat, 24), possible: num(c.next.possible, 0, 100000),
        earned: num(c.next.earned, 0, 100000), as: c.next.as === 'percent' ? 'percent' : 'points', worth: num(c.next.worth, 0, 100), target: text(c.next.target, 6),
      } : null,
    })),
  };
}

router.get('/', mine, (req, res) => {
  const row = db.prepare('SELECT data, updated_at FROM grade_books WHERE student_id = ?').get(req.user.student_id);
  /* Stored encrypted (vault.js): this device needs the account's key to read it. */
  const dek = vault.dekOf(req);
  const text = row ? vault.open(dek, row.data) : null;
  if (row && text === null) return res.status(423).json({ error: 'Type your password once to unlock your grades on this device.', locked: true });
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  res.json({ data, updatedAt: row ? row.updated_at : null });
});

router.put('/', mine, express.json({ limit: '300kb' }), (req, res) => {
  const data = clean((req.body || {}).data);
  const dek = vault.dekOf(req);
  if (!dek) return res.status(423).json({ error: 'Type your password once to unlock your account on this device, then save again.', locked: true });
  const json = vault.seal(dek, JSON.stringify(data));
  db.prepare('INSERT INTO grade_books (student_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(student_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .run(req.user.student_id, json, now());
  res.json({ ok: true });
});

module.exports = router;
