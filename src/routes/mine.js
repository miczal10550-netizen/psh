/* A person's own things in My Stuff that are not the planner or grades:
   flashcard sets ("flash") and the focus checklist ("todo"). One account's,
   only ever seen by that account, and stored encrypted like the grades and
   planner (vault.js): the database holds only scrambled text.

     GET    /api/mine/:kind          -> { items: [{ id, data, updatedAt }] }
     PUT    /api/mine/:kind/:id      { data }  -> saves one (made if new)
     DELETE /api/mine/:kind/:id

   A guest keeps the same things in their browser instead; nothing comes here. */
const express = require('express');
const { db, now } = require('../db');
const vault = require('../vault');

db.exec(`
CREATE TABLE IF NOT EXISTS personal_docs (
  student_id INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  doc_id     TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (student_id, kind, doc_id)
);`);

const router = express.Router();
const KINDS = { flash: { max: 200, size: 200000 }, todo: { max: 20, size: 60000 }, attend: { max: 240, size: 30000 }, plantypes: { max: 1, size: 4000 } };   // attend: one document per month of Present / Tardy / Absent marks
const mine = (req, res, next) => (req.user && req.user.student_id && !req.user.preview ? next() : res.status(401).json({ error: 'Sign in to your account to keep these on it.' }));
const kindOf = (req, res) => { const k = KINDS[req.params.kind] ? req.params.kind : null; if (!k) res.status(404).json({ error: 'No such list.' }); return k; };
const idOk = (v) => /^[\w-]{1,40}$/.test(String(v || ''));
const LOCKED = (res) => res.status(423).json({ error: 'Type your password once to unlock your things on this device.', locked: true });

router.get('/:kind', mine, (req, res) => {
  const kind = kindOf(req, res); if (!kind) return;
  const dek = vault.dekOf(req);
  const rows = db.prepare('SELECT doc_id, data, updated_at FROM personal_docs WHERE student_id = ? AND kind = ? ORDER BY updated_at DESC').all(req.user.student_id, kind);
  const items = [];
  for (const r of rows) {
    const text = vault.open(dek, r.data);
    if (text === null) return LOCKED(res);
    try { items.push({ id: r.doc_id, data: JSON.parse(text), updatedAt: r.updated_at }); } catch { /* a broken one is skipped */ }
  }
  res.json({ items });
});

router.put('/:kind/:id', mine, express.json({ limit: '300kb' }), (req, res) => {
  const kind = kindOf(req, res); if (!kind) return;
  if (!idOk(req.params.id)) return res.status(400).json({ error: 'That is not a good name for it.' });
  const json = JSON.stringify((req.body || {}).data ?? null);
  if (json.length > KINDS[kind].size) return res.status(400).json({ error: 'That is too big to save. Split it into smaller sets.' });
  const exists = db.prepare('SELECT 1 FROM personal_docs WHERE student_id = ? AND kind = ? AND doc_id = ?').get(req.user.student_id, kind, req.params.id);
  if (!exists && db.prepare('SELECT COUNT(*) AS n FROM personal_docs WHERE student_id = ? AND kind = ?').get(req.user.student_id, kind).n >= KINDS[kind].max) {
    return res.status(400).json({ error: `You can keep up to ${KINDS[kind].max} of these. Delete some old ones first.` });
  }
  const dek = vault.dekOf(req);
  if (!dek) return LOCKED(res);
  const stamp = now();
  db.prepare(`INSERT INTO personal_docs (student_id, kind, doc_id, data, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(student_id, kind, doc_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`)
    .run(req.user.student_id, kind, req.params.id, vault.seal(dek, json), stamp);
  res.json({ ok: true, updatedAt: stamp });
});

router.delete('/:kind/:id', mine, (req, res) => {
  const kind = kindOf(req, res); if (!kind) return;
  db.prepare('DELETE FROM personal_docs WHERE student_id = ? AND kind = ? AND doc_id = ?').run(req.user.student_id, kind, String(req.params.id));
  res.json({ ok: true });
});

module.exports = router;
