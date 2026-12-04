/* What a browser should pop a notification up for.

   An open page asks every so often: "anything since message N and
   announcement M?". The answer is the things that are for this person --
   chat messages that ping them (in a direct message, every message does) and,
   for everybody, new announcements -- plus the newest N and M to ask from
   next time. A first call with no numbers gets only those, so turning
   notifications on does not replay the past. */

const express = require('express');
const { db, allSettings } = require('../db');
const { can } = require('../permissions');
const chat = require('./chat').helpers;
const push = require('../push');
const A = require('../auth');

const router = express.Router();
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const short = (t, n = 140) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

router.get('/', (req, res) => {
  const s = allSettings();
  const user = req.user;
  const watching = !!user || s.site_mode === 'public';
  const out = { chat: 0, ann: 0, items: [] };

  const annOn = watching && !!s.announcements_tab;
  if (annOn) out.ann = (db.prepare('SELECT MAX(id) AS n FROM announcements').get().n) || 0;
  const annAfter = idOf(req.query.ann);
  if (annOn && annAfter >= 0) {
    for (const a of db.prepare('SELECT * FROM announcements WHERE id > ? ORDER BY id LIMIT 5').all(annAfter)) {
      out.items.push({ kind: 'ann', id: a.id, title: a.title || 'New announcement', body: short(a.body), url: '/announcements' });
    }
  }

  if (user && !user.preview && can(user, 'chat.use')) {
    out.chat = (db.prepare('SELECT MAX(id) AS n FROM chat_messages').get().n) || 0;
    try { chat.markDelivered(user); } catch { /* fine */ }
    const after = idOf(req.query.chat);
    if (after >= 0) {
      /* The same rules the push side uses (see "who is told about a message"
         in chat.js): everything in a chat you left on "all messages", only
         pings where you chose that, nothing where you chose nothing. Your own
         messages are left to push, which knows which device sent them --
         except a message naming yourself, which always counts. */
      const staff = user.staff_id ? db.prepare('SELECT * FROM staff WHERE id = ?').get(user.staff_id) : null;
      const rows = staff ? db.prepare('SELECT * FROM chat_messages WHERE id > ? ORDER BY id LIMIT 60').all(after) : [];
      const seen = new Map();
      for (const m of rows) {
        if (!seen.has(m.channel_id)) seen.set(m.channel_id, db.prepare('SELECT * FROM chat_channels WHERE id = ?').get(m.channel_id));
        const c = seen.get(m.channel_id);
        if (!c || !chat.canSee(user, c)) continue;
        const mentions = db.prepare('SELECT kind, ref FROM chat_mentions WHERE message_id = ?').all(m.id);
        const kind = chat.wants(user, staff, c, m.who, mentions);
        if (!kind || kind === 'own') continue;
        const where = c.kind === 'dm' ? '' : c.kind === 'group' ? ` in ${c.name}` : ` in #${c.name}`;
        out.items.push({ kind: 'chat', id: m.id, channelId: c.id, self: m.who === user.who, ping: kind === 'ping', title: `${chat.nameNow(m.who, m.author)}${where}`, body: short(chat.plain(m.body)) || 'sent a file', url: '/staff#chat' });
        if (out.items.length >= 20) break;
      }
    }
  }
  res.json(out);
});

/* --------------------------- push subscriptions ---------------------------
   A browser that has allowed notifications hands over the address its push
   service gave it. From then on a ping or an announcement reaches it even
   when the site is not open. See src/push.js. */

router.get('/key', (req, res) => res.json({ key: push.publicKey() }));

router.post('/subscribe', (req, res) => {
  const s = allSettings();
  if (!req.user && s.site_mode !== 'public') return res.status(401).json({ error: 'You need to be signed in.' });
  if (!A.allowWithin(`pushsub:${A.visitorKey(req, res).key}`, 20, 10)) return res.status(429).json({ error: 'Slow down a little.' });
  const out = push.subscribe(req.user ? req.user.who : 'visitor', (req.body || {}).subscription, req.get('user-agent') || '');
  if (!out.ok) return res.status(400).json({ error: out.error });
  push.rememberOrigin(`${req.protocol}://${req.get('host')}`);
  res.json({ ok: true });
});

/* "Check notifications": send one real push to the device that is asking and
   say how the push service answered. */
router.post('/test', async (req, res) => {
  const s = allSettings();
  if (!req.user && s.site_mode !== 'public') return res.status(401).json({ error: 'You need to be signed in.' });
  if (!A.allowWithin(`pushtest:${A.visitorKey(req, res).key}`, 8, 5)) return res.status(429).json({ error: 'That is a lot of tests. Wait a few minutes.' });
  /* "Test it with the app shut": the same thing, half a minute later, so
     there is time to close the app first. */
  const later = Math.min(120, Math.max(0, Number((req.body || {}).delay) || 0));
  if (later) {
    const endpoint = (req.body || {}).endpoint;
    setTimeout(() => { push.test(endpoint, { title: 'It arrived with the app shut', body: 'Notifications reach this device even when the site is closed.', url: '/', tag: 'push-shut-test' }).catch(() => {}); }, later * 1000).unref();
    return res.json({ outcome: 'scheduled', seconds: later });
  }
  const out = await push.test((req.body || {}).endpoint, {
    title: 'Test 2 of 2: push works',
    body: 'This came through the push service, so it reaches this device even when the site is shut.',
    url: '/', tag: 'push-test',
  });
  res.json(out);
});

/* Turning notifications off, or signing out: this browser stops being sent to. */
router.post('/unsubscribe', (req, res) => {
  push.unsubscribe(String((req.body || {}).endpoint || ''));
  res.json({ ok: true });
});

/* The bell beside the profile: what is waiting for this member of staff. */
router.get('/bell', (req, res) => {
  const user = req.user;
  const items = [];
  if (user && user.staff_id && !user.preview) {
    if (can(user, 'passwords.manage')) {
      for (const q of require('./students').helpers.recoveryWaiting()) {
        const name = q.username || q.email || 'Somebody';
        items.push({ kind: 'recovery', id: q.id, count: Math.max(1, q.waiting), title: `${name} forgot their ${q.kind === 'both' ? 'username and password' : 'password'}`,
          body: q.waiting ? String(q.last || '').slice(0, 80) : 'New request. Open it to talk to them.', url: `/staff#students` });
      }
    }
    if (can(user, 'tickets.view')) {
      const n = db.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE (seen_by_staff = 0${user.is_owner ? ' OR seen_by_owner = 0' : ''}) AND status <> 'resolved'`).get().n;
      if (n) items.push({ kind: 'tickets', id: 0, count: n, title: `${n} support ticket${n === 1 ? '' : 's'} not read yet`, body: 'Open Tickets to read ' + (n === 1 ? 'it.' : 'them.'), url: '/staff#inbox' });
    }
  }
  res.json({ count: items.reduce((a, b) => a + b.count, 0), items });
});

/* The live countdown notification, for this device: on or off, with the lunch
   and class names the countdown on the page is using. */
router.put('/live', (req, res) => {
  const b = req.body || {};
  const row = db.prepare('SELECT * FROM push_subs WHERE endpoint = ?').get(String(b.endpoint || ''));
  if (!row) return res.status(404).json({ error: 'Turn notifications on for this device first.' });
  const on = b.on ? 1 : 0;
  const wave = ['A', 'B', 'C'].includes(b.wave) ? b.wave : 'A';
  /* Class names are personal and are kept encrypted (vault.js), so they are no
     longer copied here for the lock-screen countdown: it uses the block's own
     name instead. */
  const classes = '{}';
  db.prepare('UPDATE push_subs SET live = ?, live_wave = ?, live_classes = ? WHERE endpoint = ?').run(on, wave, classes, row.endpoint);
  if (on && b.show !== false) require('../live').nudge(row.endpoint);
  res.json({ ok: true, on: !!on });
});

module.exports = router;
