/* Flags: staff chat messages that somebody should look at.

   Two ways a message gets flagged:

     automatically, right after it is sent or edited --
       spam        the same thing over and over, a burst of messages, a
                   wall of one letter, a pile of pings
       language    a word on the bad-words list (spelled with 0 for o, dots
                   between letters and so on still counts)
       mean        an insult aimed at somebody ("you're stupid", "shut up")
       rage bait   "cry about it", "stay mad", "nobody asked" and the like
       argument    two people going back and forth, at least one of them
                   being mean, inside a few minutes

     by hand -- anybody whose role may "Flag messages" right-clicks a message.

   Each flag keeps a copy of the words, so it still reads after the message
   is deleted. People who may "See flags" read them in Staff -> Flags; people
   who may "Handle flags" close them (dismissed, or dealt with) and choose
   what is checked. The owner's own messages are never checked. */
const express = require('express');
const { db, now, log, getSetting, setSetting } = require('./db');
const A = require('./auth');
const { can } = require('./permissions');

db.exec(`
CREATE TABLE IF NOT EXISTS chat_flags (
  id          INTEGER PRIMARY KEY,
  channel_id  INTEGER,
  message_id  INTEGER,
  message_ids TEXT NOT NULL DEFAULT '[]',
  who         TEXT NOT NULL DEFAULT '',
  author      TEXT NOT NULL DEFAULT '',
  others      TEXT NOT NULL DEFAULT '[]',
  reason      TEXT NOT NULL,
  severity    TEXT NOT NULL DEFAULT 'normal',
  detail      TEXT NOT NULL DEFAULT '',
  excerpt     TEXT NOT NULL DEFAULT '[]',
  reporter    TEXT NOT NULL DEFAULT 'auto',
  reporter_name TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open',
  outcome     TEXT NOT NULL DEFAULT '',
  handled_by  TEXT NOT NULL DEFAULT '',
  handled_at  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_flags_status ON chat_flags (status, id);
CREATE INDEX IF NOT EXISTS chat_flags_message ON chat_flags (message_id);
`);

const REASONS = {
  spam: 'Spam', language: 'Bad language', mean: 'Being mean', ragebait: 'Rage bait', argument: 'Argument', report: 'Reported',
};

/* ------------------------------- settings ------------------------------- */
const DEFAULTS = { spam: true, language: true, mean: true, ragebait: true, argument: true, dms: true, words: [], allow: [] };
const config = () => ({ ...DEFAULTS, ...(getSetting('flags_config', {}) || {}) });

/* ------------------------------- the words ------------------------------- */
/* Bad words: a match on a whole word, or for the ones marked * on any word
   that starts with it (so "fucking" counts but "Scunthorpe" never does). */
const BAD = [
  'fuck*', 'shit*', 'bitch*', 'cunt*', 'dick', 'dickhead', 'cock', 'pussy', 'asshole*', 'bastard*', 'whore*', 'slut*',
  'motherfuck*', 'bullshit', 'dumbass*', 'jackass', 'wanker*', 'twat*', 'prick', 'douche*', 'piss', 'pissed', 'damn', 'goddamn*',
  'nigga*', 'nigger*', 'faggot*', 'fag', 'fags', 'retard*', 'tranny', 'chink*', 'spic', 'spics', 'kike*', 'wetback*', 'beaner*',
  'stfu', 'gtfo', 'wtf', 'fk', 'fck*', 'fuk*', 'sh1t', 'btch', 'biatch',
];
/* The worst of them -- slurs, and telling somebody to harm themselves -- are high severity. */
const SEVERE = new Set(['nigga', 'nigger', 'faggot', 'fag', 'fags', 'retard', 'tranny', 'chink', 'spic', 'spics', 'kike', 'wetback', 'beaner', 'kys']);

/* Insults: on their own words, or after "you", "ur", "you're", "ur a". */
const INSULTS = ['stupid', 'idiot', 'dumb', 'moron', 'loser', 'trash', 'garbage', 'pathetic', 'clown', 'ugly', 'useless', 'worthless',
  'annoying', 'cringe', 'weirdo', 'freak', 'lame', 'braindead', 'npc', 'bozo', 'dork', 'noob', 'fatass', 'fat', 'disgusting', 'irrelevant'];
const HARSH = new Set(['idiot', 'moron', 'loser', 'bozo', 'clown', 'braindead', 'pathetic', 'worthless', 'useless', 'trash', 'fatass']);
const MEAN_PHRASES = ['shut up', 'shut the', 'kys', 'kill yourself', 'go die', 'nobody likes you', 'no one likes you', 'you suck', 'u suck',
  'ur bad', 'you are bad', 'get lost', 'go away', 'hate you', 'hate u', 'dont care about you', 'leave the server', 'you should leave', 'nobody cares about you'];
const BAIT_PHRASES = ['cry about it', 'stay mad', 'stay pressed', 'cope', 'seethe', 'mald', 'malding', 'nobody asked', 'no one asked', 'who asked',
  'ratio', 'skill issue', 'touch grass', 'cry more', 'mad?', 'cry harder', 'rent free', 'did i ask', 'L bozo', 'take the L', 'u mad', 'you mad'];

/* Lower case, the usual number-for-letter swaps undone, and a word spelled
   out with dots or spaces between its letters joined back up. */
function normal(text) {
  let t = String(text || '').toLowerCase()
    .replace(/<@[sr]:[^>]+>|<@everyone>|<#\d+>|<poll:\d+>/g, ' ')
    .replace(/[0]/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't')
    .replace(/(\w)\1{2,}/g, '$1$1');   // "fuuuuck" -> "fuuck"
  // "f.u.c.k" or "f u c k" -> "fuck" (single letters separated by dots, dashes, stars or single spaces)
  t = t.replace(/\b(?:[a-z][.\-*_ ]){2,}[a-z]\b/g, (m) => m.replace(/[.\-*_ ]/g, ''));
  return t;
}
const words = (t) => t.split(/[^a-z']+/).map((w) => w.replace(/'/g, '')).filter(Boolean);
const squash = (w) => w.replace(/(\w)\1+/g, '$1');   // "fuuck" -> "fuck", "shiit" -> "shit"

function badWordsIn(text, cfg) {
  const allow = new Set((cfg.allow || []).map((w) => String(w).toLowerCase()));
  const list = [...BAD, ...(cfg.words || []).map((w) => String(w).toLowerCase().trim()).filter(Boolean)];
  const found = new Set();
  for (const raw of words(normal(text))) {
    if (allow.has(raw)) continue;
    for (const w of [raw, squash(raw)]) {
      for (const entry of list) {
        const prefix = entry.endsWith('*'), root = prefix ? entry.slice(0, -1) : entry;
        if (prefix ? w.startsWith(root) : w === root) found.add(root);
      }
    }
  }
  return Array.from(found);
}
const has = (t, phrase) => new RegExp(`(^|[^a-z])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(t);
function meanIn(text) {
  const t = ` ${normal(text).replace(/'/g, '')} `;
  const hits = MEAN_PHRASES.filter((p) => has(t, p));
  const short = words(t).length <= 3;   // "ok loser", "bozo", "idiot lol": a jab on its own
  for (const w of INSULTS) {
    if (new RegExp(`(^|[^a-z])(you|u|ur|youre|your|ya|yo|ure)(( (a|an|so|such|r|are|is|really|very|being|acting|look|sound|literally|kinda|lowkey|actually|just|the|most|biggest|such a))){0,4} ${w}([^a-z]|$)`).test(t)
        || new RegExp(`(^|[^a-z])${w} (kid|boy|girl|dude|bro)`).test(t)
        || (short && HARSH.has(w) && new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(t))) hits.push(w);
  }
  return hits;
}
const baitIn = (text) => { const t = ` ${normal(text).replace(/'/g, '')} `; return BAIT_PHRASES.filter((p) => has(t, p.toLowerCase())); };
const shouting = (text) => { const letters = String(text).replace(/[^A-Za-z]/g, ''); return letters.length >= 12 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.75; };

/* ------------------------------- recording ------------------------------- */
const snippet = (body) => require('./routes/chat').helpers.plain(body).replace(/\s+/g, ' ').trim().slice(0, 300);
const line = (m) => ({ id: m.id, who: m.who, author: m.author, text: snippet(m.body), at: m.created_at });

function record({ c, msg, ids = null, reason, severity = 'normal', detail = '', lines, others = [], reporter = null }) {
  db.prepare(`INSERT INTO chat_flags (channel_id, message_id, message_ids, who, author, others, reason, severity, detail, excerpt, reporter, reporter_name, created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(c.id, msg.id, JSON.stringify(ids || [msg.id]), msg.who, msg.author, JSON.stringify(others), reason, severity, detail.slice(0, 300),
      JSON.stringify(lines || [line(msg)]), reporter ? reporter.who : 'auto', reporter ? reporter.display_name : '', now());
}
const openFlag = (sql, ...args) => !!db.prepare(`SELECT 1 FROM chat_flags WHERE ${sql} LIMIT 1`).get(...args);
const since = (ms) => new Date(Date.now() - ms).toISOString();

/* ------------------------------- checking ------------------------------- */
/* Called by the chat right after a message is sent or edited. Never throws
   into the chat: a check that goes wrong just does not flag. */
function check(c, messageId, user) {
  try {
    if (!c || !user || user.is_owner) return;
    const cfg = config();
    if (c.kind === 'dm' && !cfg.dms) return;
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(messageId);
    if (!msg || !msg.body) return;
    const body = msg.body;
    const dupe = (reason) => openFlag("message_id = ? AND reason = ? AND reporter = 'auto'", msg.id, reason);

    /* Spam. */
    if (cfg.spam && !openFlag("channel_id = ? AND who = ? AND reason = 'spam' AND created_at > ?", c.id, msg.who, since(2 * 60e3))) {
      const recent = db.prepare('SELECT * FROM chat_messages WHERE channel_id = ? AND who = ? AND created_at > ? ORDER BY id').all(c.id, msg.who, since(2 * 60e3));
      const burst = recent.filter((m) => m.created_at > since(15e3));
      const same = recent.filter((m) => normal(m.body).replace(/\W+/g, '') === normal(body).replace(/\W+/g, '') && normal(body).replace(/\W+/g, '').length > 0);
      const pings = (body.match(/<@(s|r):[^>]+>|<@everyone>/g) || []).length;
      const why = same.length >= 3 ? `the same message ${same.length} times in 2 minutes`
        : burst.length >= 6 ? `${burst.length} messages in 15 seconds`
        : /(.)\1{19,}/s.test(body.replace(/\s/g, '')) ? 'a wall of the same letter'
        : pings >= 5 ? `${pings} pings in one message` : '';
      if (why) {
        const set = same.length >= 3 ? same : burst.length >= 6 ? burst : [msg];
        record({ c, msg, ids: set.map((m) => m.id), reason: 'spam', detail: why, lines: set.slice(-6).map(line) });
      }
    }

    /* Bad language. */
    if (cfg.language && !dupe('language')) {
      const bad = badWordsIn(body, cfg);
      if (bad.length) record({ c, msg, reason: 'language', severity: bad.some((w) => SEVERE.has(w)) ? 'high' : 'normal', detail: `uses: ${bad.join(', ')}` });
    }

    const mean = cfg.mean || cfg.argument ? meanIn(body) : [];
    const bait = cfg.ragebait || cfg.argument ? baitIn(body) : [];

    /* Being mean, aimed at somebody. */
    if (cfg.mean && mean.length && !dupe('mean')) {
      record({ c, msg, reason: 'mean', severity: mean.some((w) => SEVERE.has(w) || /kill yourself|go die/.test(w)) ? 'high' : 'normal', detail: `“${mean.slice(0, 3).join('”, “')}”` });
    }
    /* Rage bait. */
    if (cfg.ragebait && bait.length && !dupe('ragebait')) record({ c, msg, reason: 'ragebait', detail: `“${bait.slice(0, 3).join('”, “')}”` });

    /* An argument: this person and one other going back and forth (at least
       two turns each) in the last five minutes, with something hostile in it. */
    if (cfg.argument) {
      const last = db.prepare('SELECT * FROM chat_messages WHERE channel_id = ? AND created_at > ? ORDER BY id DESC LIMIT 14').all(c.id, since(5 * 60e3)).reverse();
      const other = [...last].reverse().find((m) => m.who !== msg.who);
      if (other) {
        const pair = last.filter((m) => m.who === msg.who || m.who === other.who);
        let turns = 0;
        for (let i = 1; i < pair.length; i++) if (pair[i].who !== pair[i - 1].who) turns++;
        const heat = (m) => meanIn(m.body).length + baitIn(m.body).length + badWordsIn(m.body, cfg).length + (shouting(m.body) ? 1 : 0) + (/[!?]{3,}/.test(m.body) ? 1 : 0);
        const mine = pair.filter((m) => m.who === msg.who).reduce((a, m) => a + heat(m), 0);
        const theirs = pair.filter((m) => m.who === other.who).reduce((a, m) => a + heat(m), 0);
        const pairKey = JSON.stringify([msg.who, other.who].sort());
        if (turns >= 3 && mine + theirs >= 3 && mine >= 1 && theirs >= 1
            && !openFlag("channel_id = ? AND reason = 'argument' AND others = ? AND created_at > ?", c.id, pairKey, since(10 * 60e3))) {
          record({ c, msg, ids: pair.map((m) => m.id), reason: 'argument', detail: `${msg.author} and ${other.author}, ${turns + 1} back-and-forth messages`,
            lines: pair.slice(-8).map(line), others: [msg.who, other.who].sort() });
        }
      }
    }
  } catch (err) { console.error('  [flags] a check failed:', err.message); }
}

/* ---------------------------------- API ---------------------------------- */
const router = express.Router();
const bad = (res, error) => res.status(400).json({ error });
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const viewer = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (!can(req.user, 'flags.view') && !can(req.user, 'flags.manage')) return res.status(403).json({ error: 'Your role does not allow that.' });
  next();
};
const manage = A.requirePerm('flags.manage');

function personOf(who) {
  const m = /^staff:(\d+)$/.exec(who || '');
  const s = m ? A.findStaff(Number(m[1])) : null;
  if (!s) return { name: '', color: '', avatar: null, staffId: null };
  const v = A.staffViewer(s);
  return { name: s.name, color: v.color || '', avatar: A.avatarUrl(s), staffId: s.id };
}
function chatLabel(id) {
  const c = db.prepare('SELECT * FROM chat_channels WHERE id = ?').get(id);
  if (!c) return 'a deleted chat';
  if (c.kind === 'dm') {
    const names = db.prepare("SELECT s.name FROM chat_members m JOIN staff s ON s.id = CAST(m.ref AS INTEGER) WHERE m.channel_id = ? AND m.kind = 'staff'").all(c.id).map((r) => r.name);
    return `Direct message${names.length ? ` (${names.join(' and ')})` : ''}`;
  }
  return c.kind === 'group' ? `Group: ${c.name}` : `#${c.name}`;
}
const shape = (f) => ({
  id: f.id, channelId: f.channel_id, chat: chatLabel(f.channel_id), messageId: f.message_id,
  messageThere: !!db.prepare('SELECT 1 FROM chat_messages WHERE id = ?').get(f.message_id),
  who: f.who, author: f.author, person: personOf(f.who), reason: f.reason, reasonLabel: REASONS[f.reason] || f.reason,
  severity: f.severity, detail: f.detail, lines: JSON.parse(f.excerpt || '[]'),
  reporter: f.reporter === 'auto' ? null : f.reporter_name, status: f.status, outcome: f.outcome,
  handledBy: f.handled_by || null, handledAt: f.handled_at || null, createdAt: f.created_at,
});

router.get('/', viewer, (req, res) => {
  const handled = req.query.status === 'handled';
  const rows = db.prepare(`SELECT * FROM chat_flags WHERE status ${handled ? "<> 'open'" : "= 'open'"} ORDER BY id DESC LIMIT 200`).all();
  res.json({
    flags: rows.map(shape),
    counts: { open: db.prepare("SELECT COUNT(*) AS n FROM chat_flags WHERE status = 'open'").get().n, handled: db.prepare("SELECT COUNT(*) AS n FROM chat_flags WHERE status <> 'open'").get().n },
    can: { manage: can(req.user, 'flags.manage') },
  });
});

/* By hand: "Flag message" on a message somebody can see. */
router.post('/report', (req, res) => {
  if (!req.user || !can(req.user, 'flags.report')) return res.status(403).json({ error: 'Your role cannot flag messages.' });
  const h = require('./routes/chat').helpers;
  const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(idOf((req.body || {}).messageId));
  const c = msg ? h.findChannel(msg.channel_id) : null;
  if (!msg || !h.canSee(req.user, c)) return res.status(404).json({ error: 'No such message.' });
  if (msg.who === req.user.who) return bad(res, 'You cannot flag your own message.');
  if (openFlag("message_id = ? AND reporter = ? AND status = 'open'", msg.id, req.user.who)) return bad(res, 'You have already flagged this message.');
  if (!A.allowWithin(`flag:${req.user.who}`, 20, 10)) return res.status(429).json({ error: 'That is a lot of flags. Wait a few minutes.' });
  const kind = String((req.body || {}).kind || 'other');
  const kinds = { spam: 'Spam', language: 'Bad language', mean: 'Being mean', ragebait: 'Rage bait', argument: 'Argument', other: 'Something else' };
  const note = String((req.body || {}).note || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  record({ c, msg, reason: 'report', detail: `${kinds[kind] || kinds.other}${note ? ` — ${note}` : ''}`, reporter: req.user });
  res.status(201).json({ ok: true });
});

router.post('/:id/close', manage, (req, res) => {
  const f = db.prepare('SELECT * FROM chat_flags WHERE id = ?').get(idOf(req.params.id));
  if (!f) return res.status(404).json({ error: 'No such flag.' });
  const outcome = ['dismissed', 'handled'].includes((req.body || {}).outcome) ? req.body.outcome : 'handled';
  const note = String((req.body || {}).note || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  db.prepare('UPDATE chat_flags SET status = ?, outcome = ?, handled_by = ?, handled_at = ? WHERE id = ?')
    .run(outcome, note ? `${outcome}: ${note}` : outcome, req.user.display_name, now(), f.id);
  log(req.user, 'flag.closed', `${REASONS[f.reason] || f.reason} flag on ${f.author}'s message — ${outcome}${note ? ` (${note})` : ''}`, req);
  res.json({ flag: shape(db.prepare('SELECT * FROM chat_flags WHERE id = ?').get(f.id)) });
});
router.post('/:id/reopen', manage, (req, res) => {
  const f = db.prepare('SELECT * FROM chat_flags WHERE id = ?').get(idOf(req.params.id));
  if (!f) return res.status(404).json({ error: 'No such flag.' });
  db.prepare("UPDATE chat_flags SET status = 'open', outcome = '', handled_by = '', handled_at = NULL WHERE id = ?").run(f.id);
  res.json({ ok: true });
});

router.get('/settings', viewer, (req, res) => res.json({ settings: config() }));
router.put('/settings', manage, (req, res) => {
  const b = req.body || {}, cur = config();
  const list = (v) => Array.from(new Set((Array.isArray(v) ? v : String(v || '').split(/[\n,]+/)).map((w) => String(w).toLowerCase().trim().replace(/[^a-z0-9*' -]/g, '')).filter((w) => w.length >= 2))).slice(0, 300);
  const next = { ...cur };
  for (const k of ['spam', 'language', 'mean', 'ragebait', 'argument', 'dms']) if (k in b) next[k] = !!b[k];
  if ('words' in b) next.words = list(b.words);
  if ('allow' in b) next.allow = list(b.allow);
  setSetting('flags_config', next);
  log(req.user, 'flag.settings', 'what is flagged automatically was changed', req);
  res.json({ settings: next });
});

const openCount = () => { try { return db.prepare("SELECT COUNT(*) AS n FROM chat_flags WHERE status = 'open'").get().n; } catch { return 0; } };

module.exports = { router, check, openCount, _test: { badWordsIn, meanIn, baitIn, normal } };
