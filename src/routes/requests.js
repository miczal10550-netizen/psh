/* List updates: staff write down updates they would like made to the site,
   and the owner works through them.

   Somebody with the "Use List updates" permission keeps a list of their own:
   each line is a name and a description. Saving sends the whole list. The
   owner sees every line from everybody, with who wrote it, and presses
   Update on a line once it is done -- which takes it off that person's list.
   Finished lines stay on the owner's side for a while as a record. */

const express = require('express');
const { db, now, log } = require('../db');
const A = require('../auth');

const router = express.Router();
const use = A.requirePerm('updates.list');

const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const MAX_ITEMS = 40;

const shape = (r) => ({ id: r.id, title: r.title, description: r.description, author: r.author, who: r.who,
                        createdAt: r.created_at, updatedAt: r.updated_at, doneAt: r.done_at, doneBy: r.done_by });
const mine = (user) => db.prepare('SELECT * FROM update_requests WHERE who = ? AND done_at IS NULL ORDER BY id').all(user.who).map(shape);

router.get('/mine', use, (req, res) => {
  res.json({ items: mine(req.user), canReview: !!req.user.is_owner });
});

/* The whole list at once: lines with an id are changed, lines without one are
   new, and lines that were on the list but are not sent any more are removed. */
router.put('/mine', use, (req, res) => {
  const input = Array.isArray((req.body || {}).items) ? req.body.items : null;
  if (!input) return res.status(400).json({ error: 'Nothing to save.' });
  if (input.length > MAX_ITEMS) return res.status(400).json({ error: `At most ${MAX_ITEMS} updates on your list at once.` });

  const rows = [];
  for (let i = 0; i < input.length; i++) {
    const title = clean(input[i] && input[i].title, 100).replace(/\s+/g, ' ');
    const description = clean(input[i] && input[i].description, 1000);
    if (!title && !description) continue;                       // an empty line is just dropped
    if (!title) return res.status(400).json({ error: 'Give every update a name.', row: i });
    rows.push({ id: idOf(input[i].id), title, description });
  }

  const before = new Map(db.prepare('SELECT * FROM update_requests WHERE who = ? AND done_at IS NULL').all(req.user.who).map((r) => [r.id, r]));
  let added = 0, changed = 0, removed = 0;
  db.transaction(() => {
    const kept = new Set();
    for (const r of rows) {
      const old = before.get(r.id);
      if (old) {
        kept.add(old.id);
        if (old.title !== r.title || old.description !== r.description) {
          db.prepare('UPDATE update_requests SET title = ?, description = ?, updated_at = ? WHERE id = ?').run(r.title, r.description, now(), old.id);
          changed += 1;
        }
      } else {
        db.prepare('INSERT INTO update_requests (who, author, title, description, created_at, updated_at) VALUES (?,?,?,?,?,?)')
          .run(req.user.who, req.user.display_name, r.title, r.description, now(), now());
        added += 1;
      }
    }
    for (const id of before.keys()) {
      if (!kept.has(id)) { db.prepare('DELETE FROM update_requests WHERE id = ?').run(id); removed += 1; }
    }
  })();

  const did = [added && `${added} added`, changed && `${changed} changed`, removed && `${removed} removed`].filter(Boolean);
  if (did.length) log(req.user, 'request.saved', `their update list — ${did.join(', ')}`, req);
  res.json({ items: mine(req.user), added, changed, removed });
});

/* ------------------------------ the owner's side ------------------------------ */

router.get('/all', A.requireOwner, (req, res) => {
  res.json({
    waiting: db.prepare('SELECT * FROM update_requests WHERE done_at IS NULL ORDER BY id').all().map(shape),
    done: db.prepare('SELECT * FROM update_requests WHERE done_at IS NOT NULL ORDER BY done_at DESC LIMIT 60').all().map(shape),
  });
});

/* How many are waiting -- the number beside the tab, for the owner. */
router.get('/count', (req, res) => {
  if (!req.user || !req.user.is_owner) return res.json({ waiting: 0 });
  res.json({ waiting: db.prepare('SELECT COUNT(*) AS n FROM update_requests WHERE done_at IS NULL').get().n });
});

/* "Update": this one is done. It leaves the writer's list. */
router.post('/:id/done', A.requireOwner, (req, res) => {
  const r = db.prepare('SELECT * FROM update_requests WHERE id = ?').get(idOf(req.params.id));
  if (!r) return res.status(404).json({ error: 'That update is no longer on the list.' });
  const undo = !!(req.body || {}).undo;
  db.prepare('UPDATE update_requests SET done_at = ?, done_by = ? WHERE id = ?').run(undo ? null : now(), undo ? null : req.user.display_name, r.id);
  log(req.user, undo ? 'request.reopened' : 'request.done', `“${r.title}” from ${r.author}`, req);
  res.json({ ok: true });
});

router.delete('/:id', A.requireOwner, (req, res) => {
  const r = db.prepare('SELECT * FROM update_requests WHERE id = ?').get(idOf(req.params.id));
  if (!r) return res.status(404).json({ error: 'That update is no longer on the list.' });
  db.prepare('DELETE FROM update_requests WHERE id = ?').run(r.id);
  log(req.user, 'request.deleted', `“${r.title}” from ${r.author}`, req);
  res.json({ ok: true });
});

module.exports = router;
