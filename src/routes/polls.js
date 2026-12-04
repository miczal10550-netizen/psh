/* Polls.

   Staff with the "Run polls" permission ask a question with a few answers.
   Everybody with an account chooses one. Nobody -- not the person who made
   the poll, not the owner, not somebody reading the database -- can tell who
   chose what, because that is never written down:

     poll_counts   how many times each answer was chosen       (no names)
     poll_voted    that somebody has voted in a poll            (no answer)

   (Since 2026-11-20 every vote is also kept with the voter's name in
   poll_votes, see below; these two stay as they were.) The two are never joined. "Somebody" in poll_voted is not even a name: it
   is a scramble of the account, the poll and a secret only this server has,
   so the same person is a different string in every poll. That is enough to
   stop a second vote and tells nothing else. A vote cannot be changed
   afterwards, for the same reason: the site does not know what it was. The
   browser that cast it remembers, only so it can show "you chose this". */
const express = require('express');
const crypto = require('crypto');
const { db, now, log, getSetting, setSetting } = require('../db');
const A = require('../auth');
const { can } = require('../permissions');

/* The record of every vote (the owner's call, 2026-11-20): who voted, for
   which answer, and when, kept in the database for good -- also after the
   poll is closed or deleted. No page shows it: the people running a poll
   still see totals only. A poll is never really deleted either: it is
   marked deleted (when, by whom) and hidden everywhere. */
db.exec(`
CREATE TABLE IF NOT EXISTS poll_votes (
  id          INTEGER PRIMARY KEY,
  poll_id     INTEGER NOT NULL,
  voter_who   TEXT NOT NULL,
  voter_name  TEXT NOT NULL DEFAULT '',
  username    TEXT NOT NULL DEFAULT '',
  option_id   TEXT NOT NULL,
  option_text TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  UNIQUE (poll_id, voter_who)
);
CREATE INDEX IF NOT EXISTS poll_votes_poll ON poll_votes (poll_id);
`);
for (const [col, def] of [['deleted_at', 'deleted_at TEXT'], ['deleted_by', "deleted_by TEXT NOT NULL DEFAULT ''"], ['closed_by', "closed_by TEXT NOT NULL DEFAULT ''"]]) {
  try { if (!db.prepare('PRAGMA table_info(polls)').all().some((c) => c.name === col)) db.exec(`ALTER TABLE polls ADD COLUMN ${def}`); } catch { /* already there */ }
}

const router = express.Router();
const bad = (res, error, field) => res.status(400).json({ error, field });
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/* Three permissions: view the polls and their totals, create (and close or
   reopen) them, delete them. Creating or deleting includes seeing them. */
const anyPoll = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (!['polls.view', 'polls.create', 'polls.delete'].some((p) => can(req.user, p))) return res.status(403).json({ error: 'Your role does not allow that.' });
  next();
};
const create = A.requirePerm('polls.create');
const remove = A.requirePerm('polls.delete');

function secret() {
  let s = getSetting('poll_secret', '');
  if (!s) { s = crypto.randomBytes(32).toString('hex'); setSetting('poll_secret', s); }
  return s;
}
/* Who is voting, as far as one poll is concerned. An account always can. A
   guest can only in a poll that is for guests too, and is known by the
   anonymous visitor cookie of their browser (one vote per browser). */
const voterOf = (req, pollId, p = null, res = null) => {
  let me = null;
  if (req.user) me = req.user.student_id ? `account:${req.user.student_id}` : req.user.staff_id ? `staff:${req.user.staff_id}` : null;
  else if (p && p.audience === 'all' && !p.channel_id && res) me = `guest:${A.visitorKey(req, res).key}`;
  return me ? crypto.createHmac('sha256', secret()).update(`${pollId}:${me}`).digest('hex') : null;
};
/* A poll started in a staff chat is only for the people who can see that chat. */
const chatOk = (req, p) => !p.channel_id || (() => { const h = require('./chat').helpers; return !!req.user && h.canSee(req.user, h.findChannel(p.channel_id)); })();

const SHOW = ['voted', 'closed', 'never'];   // when the people voting see the numbers
// A deleted poll is kept, but to everybody it is gone.
const find = (id) => db.prepare("SELECT * FROM polls WHERE id = ? AND status <> 'deleted'").get(idOf(id));
const countsOf = (pollId) => new Map(db.prepare('SELECT option_id, n FROM poll_counts WHERE poll_id = ?').all(pollId).map((r) => [r.option_id, r.n]));

function shape(p, req, { staff = false } = {}) {
  const options = JSON.parse(p.options || '[]');
  const voter = voterOf(req, p.id, p, req.res);
  const voted = !!voter && !!db.prepare('SELECT 1 FROM poll_voted WHERE poll_id = ? AND voter = ?').get(p.id, voter);
  const open = p.status === 'open';
  const numbers = staff || (p.show_results === 'voted' && (voted || !open)) || (p.show_results === 'closed' && !open);
  const counts = numbers ? countsOf(p.id) : null;
  const total = counts ? options.reduce((a, o) => a + (counts.get(o.id) || 0), 0) : null;
  return {
    id: p.id, question: p.question, open, showResults: p.show_results, audience: p.audience === 'all' ? 'all' : 'signed',
    createdAt: p.created_at, closedAt: p.closed_at || null, ...(staff ? { createdBy: p.created_by } : {}),
    options: options.map((o) => ({ id: o.id, text: o.text, ...(counts ? { votes: counts.get(o.id) || 0 } : {}) })),
    total, voted, canVote: open && !!voter && !voted, needsAccount: open && !voter,
    channelId: p.channel_id || null, mine: !!req.user && !!p.created_who && p.created_who === req.user.who,
  };
}

/* ------------------------------ for everybody ------------------------------ */
/* The open polls, and the ones closed in the last two weeks. */
router.get('/', (req, res) => {
  const since = new Date(Date.now() - 14 * 864e5).toISOString();
  const rows = db.prepare("SELECT * FROM polls WHERE channel_id IS NULL AND status <> 'deleted' AND (status = 'open' OR closed_at >= ?) ORDER BY status = 'open' DESC, id DESC LIMIT 40").all(since);
  res.json({ polls: rows.map((p) => shape(p, req)) });
});

/* One poll, as this reader sees it (a chat's poll is drawn inside its message). */
router.get('/:id(\\d+)', (req, res) => {
  const p = find(req.params.id);
  if (!p || !chatOk(req, p)) return res.status(404).json({ error: 'No such poll.' });
  res.json({ poll: shape(p, req) });
});

router.post('/:id/vote', (req, res) => {
  const p = find(req.params.id);
  if (!p || !chatOk(req, p)) return res.status(404).json({ error: 'No such poll.' });
  if (p.status !== 'open') return bad(res, 'This poll is closed.');
  const voter = voterOf(req, p.id, p, res);
  if (!voter) return res.status(401).json({ error: 'Sign in to your account to vote.' });
  if (p.channel_id) { const mu = require('./chat').helpers.muteOf(req.user); if (mu) return res.status(403).json({ error: 'You are muted.' }); }
  const option = String((req.body || {}).option || '');
  if (!JSON.parse(p.options).some((o) => o.id === option)) return bad(res, 'Choose one of the answers.');
  /* Both written together or not at all; and written apart, so there is
     nothing that says which answer went with which voter. */
  const done = db.transaction(() => {
    if (db.prepare('INSERT OR IGNORE INTO poll_voted (poll_id, voter) VALUES (?, ?)').run(p.id, voter).changes === 0) return false;
    db.prepare('INSERT INTO poll_counts (poll_id, option_id, n) VALUES (?, ?, 1) ON CONFLICT(poll_id, option_id) DO UPDATE SET n = n + 1').run(p.id, option);
    const acct = req.user && req.user.student_id ? db.prepare('SELECT username FROM students WHERE id = ?').get(req.user.student_id) : null;
    db.prepare('INSERT OR IGNORE INTO poll_votes (poll_id, voter_who, voter_name, username, option_id, option_text, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(p.id, req.user ? (req.user.who || `account:${req.user.student_id}`) : `guest:${voter.slice(0, 24)}`, req.user ? (req.user.display_name || '') : 'Guest', acct ? acct.username : '', option,
        (JSON.parse(p.options).find((o) => o.id === option) || {}).text || '', now());
    return true;
  })();
  if (!done) return bad(res, 'You have already voted in this poll.');
  res.json({ poll: shape(find(p.id), req) });
});

/* ------------------------------- for staff ------------------------------- */
router.get('/manage', anyPoll, (req, res) => {
  res.json({ polls: db.prepare("SELECT * FROM polls WHERE channel_id IS NULL AND status <> 'deleted' ORDER BY status = 'open' DESC, id DESC LIMIT 200").all().map((p) => shape(p, req, { staff: true })),
    can: { create: can(req.user, 'polls.create'), delete: can(req.user, 'polls.delete') } });
});

router.post('/', create, (req, res) => {
  const b = req.body || {};
  const question = clean(b.question, 200);
  const texts = (Array.isArray(b.options) ? b.options : []).map((t) => clean(t, 100)).filter(Boolean);
  const show = SHOW.includes(b.showResults) ? b.showResults : 'voted';
  const audience = b.audience === 'all' ? 'all' : 'signed';
  if (question.length < 3) return bad(res, 'Write the question.', 'question');
  if (texts.length < 2) return bad(res, 'Give at least two answers to choose from.', 'options');
  if (texts.length > 10) return bad(res, 'Ten answers is the most a poll can have.', 'options');
  if (new Set(texts.map((t) => t.toLowerCase())).size !== texts.length) return bad(res, 'Two of the answers are the same.', 'options');
  const options = texts.map((text, i) => ({ id: `o${i + 1}`, text }));
  const info = db.prepare('INSERT INTO polls (question, options, status, show_results, created_by, created_at, audience) VALUES (?, ?, \'open\', ?, ?, ?, ?)')
    .run(question, JSON.stringify(options), show, req.user.display_name, now(), audience);
  log(req.user, 'poll.created', `“${question}” — ${texts.join(' / ')} — for ${audience === 'all' ? 'signed-in people and guests' : 'signed-in people only'}`, req);
  res.status(201).json({ poll: shape(find(info.lastInsertRowid), req, { staff: true }) });
});

router.post('/:id/close', create, (req, res) => {
  const p = find(req.params.id);
  if (!p) return res.status(404).json({ error: 'No such poll.' });
  if (p.status === 'open') { db.prepare("UPDATE polls SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?").run(now(), req.user.display_name, p.id); log(req.user, 'poll.closed', `“${p.question}”`, req); }
  res.json({ poll: shape(find(p.id), req, { staff: true }) });
});
router.post('/:id/reopen', create, (req, res) => {
  const p = find(req.params.id);
  if (!p) return res.status(404).json({ error: 'No such poll.' });
  if (p.status !== 'open') { db.prepare("UPDATE polls SET status = 'open', closed_at = NULL WHERE id = ?").run(p.id); log(req.user, 'poll.reopened', `“${p.question}”`, req); }
  res.json({ poll: shape(find(p.id), req, { staff: true }) });
});
router.delete('/:id', remove, (req, res) => {
  const p = find(req.params.id);
  if (!p) return res.status(404).json({ error: 'No such poll.' });
  /* Kept, marked deleted: its votes and totals stay in the database. */
  db.prepare("UPDATE polls SET status = 'deleted', deleted_at = ?, deleted_by = ? WHERE id = ?").run(now(), req.user.display_name, p.id);
  log(req.user, 'poll.deleted', `“${p.question}”`, req);
  res.json({ ok: true });
});

/* How many polls are open: whether the Polls tab is in the top bar. */
router.openCount = () => { try { return db.prepare("SELECT COUNT(*) AS n FROM polls WHERE status = 'open' AND channel_id IS NULL").get().n; } catch { return 0; } };

module.exports = router;
