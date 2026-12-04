/* Lost & Found.

   Anybody -- a guest, a student, a member of staff -- can report something
   they found (what it is, its color, whether it has a name on it, where it
   is now, and at least two pictures) or something they lost. Reporting opens
   a chat with the staff who look after Lost & Found.

   A found item waits for staff. Approved, it is on the board for everybody,
   with its pictures and when it was found. Denied, it is kept off the board
   (and can be approved later). Somebody who recognises an item presses "This
   is mine", gives their name and email, and gets a chat with staff. When
   staff hand it over they mark it found: it moves to the board's Found list,
   where it can still be claimed by the real owner if the wrong person got it.

   A chat belongs to the browser it was started in (the same long cookie a
   support ticket uses), signed in or not. When staff close it, it is kept
   for staff under Closed -- with who it was and what they said -- and is gone
   for the person.

   The name written on an item is never shown on the board, only that it has
   one: staff use it to check a claim. */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, now, log, DATA_DIR } = require('../db');
const A = require('../auth');
const { can } = require('../permissions');

db.exec(`CREATE TABLE IF NOT EXISTS lf_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,                 -- 'found' (somebody found it) or 'lost' (somebody is missing it)
  what        TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '',
  name_on     TEXT NOT NULL DEFAULT '',
  place       TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',   -- found: pending | approved | denied | found.  lost: open | closed
  reporter_who   TEXT NOT NULL DEFAULT '',
  reporter_name  TEXT NOT NULL DEFAULT '',
  reporter_email TEXT NOT NULL DEFAULT '',
  decided_by  TEXT NOT NULL DEFAULT '',
  returned_to TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  decided_at  TEXT,
  returned_at TEXT
);
CREATE TABLE IF NOT EXISTS lf_photos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    INTEGER REFERENCES lf_items(id) ON DELETE CASCADE,
  owner_key  TEXT NOT NULL,
  secret     TEXT NOT NULL,
  type       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  stored     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lf_threads (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    INTEGER NOT NULL REFERENCES lf_items(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,                  -- 'finder' | 'loser' | 'claimant'
  owner_key  TEXT NOT NULL,
  who        TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL DEFAULT '',
  middle_name TEXT NOT NULL DEFAULT '',
  last_name  TEXT NOT NULL DEFAULT '',
  email      TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'open',   -- open | closed (closed: kept for staff, gone for the person)
  closed_by  TEXT NOT NULL DEFAULT '',
  closed_at  TEXT,
  created_at TEXT NOT NULL,
  person_seen_at TEXT,
  person_away INTEGER NOT NULL DEFAULT 0,
  person_read_id INTEGER NOT NULL DEFAULT 0,
  staff_read_id  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lf_threads_key ON lf_threads(owner_key, status);
CREATE TABLE IF NOT EXISTS lf_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  INTEGER NOT NULL REFERENCES lf_threads(id) ON DELETE CASCADE,
  from_staff INTEGER NOT NULL DEFAULT 0,
  who        TEXT NOT NULL DEFAULT '',
  author     TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lf_messages_thread ON lf_messages(thread_id, id);`);

const router = express.Router();
const UPLOADS = path.join(DATA_DIR, 'uploads', 'lostfound');
const MAX_PHOTO = 8 * 1024 * 1024, MAX_PHOTOS = 8, MAX_TOTAL = 600 * 1024 * 1024;
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const line = (v, max) => clean(v, max).replace(/\s+/g, ' ');
const bad = (res, error, field) => res.status(400).json({ error, field });
const emailOk = (v) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(v);
const any = (user, ...perms) => !!user && perms.some((p) => can(user, p));
const STAFF = ['lostfound.view', 'lostfound.chat', 'lostfound.approve', 'lostfound.found', 'lostfound.close', 'lostfound.delete'];
const isStaff = (user) => any(user, ...STAFF);
const keyOf = (req, res) => A.threadKey(req, res);
const tooMany = (req, res, what, max, minutes) => !A.allowWithin(`lf:${what}:${A.visitorKey(req, res).key}`, max, minutes) || !A.allowWithin(`lf:${what}:a:${A.clientKey(req)}`, max * 8, minutes);

/* ------------------------------- pictures ------------------------------- */
function imageType(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}
const dropPhotos = (rows) => { for (const p of rows) { fs.rm(path.join(UPLOADS, p.stored), { force: true }, () => {}); db.prepare('DELETE FROM lf_photos WHERE id = ?').run(p.id); } };
const photoUrl = (p) => `/api/lostfound/photo/${p.id}/${p.secret}`;
const photosOf = (itemId) => db.prepare('SELECT * FROM lf_photos WHERE item_id = ? ORDER BY id').all(itemId).map(photoUrl);

/* A picture is uploaded by itself, before the report is sent: the body of the
   request is the picture. Only real pictures are kept (told by their first
   bytes, not their name). One nobody attached is thrown away after an hour. */
router.post('/photos', (req, res) => {
  if (tooMany(req, res, 'photo', 30, 10)) return res.status(429).json({ error: 'That is a lot of pictures. Wait a few minutes.' });
  if (Number(req.get('content-length') || 0) > MAX_PHOTO) return res.status(413).json({ error: 'That picture is bigger than 8 MB.' });
  dropPhotos(db.prepare('SELECT * FROM lf_photos WHERE item_id IS NULL AND created_at < ?').all(new Date(Date.now() - 36e5).toISOString()));
  if (db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM lf_photos').get().n > MAX_TOTAL) return res.status(507).json({ error: 'Lost & Found has no room for more pictures right now. Tell a member of staff.' });
  const chunks = []; let size = 0, over = false;
  req.on('data', (c) => { size += c.length; if (size > MAX_PHOTO) { over = true; req.destroy(); } else chunks.push(c); });
  req.on('error', () => {});
  req.on('end', () => {
    if (over) return;
    const buf = Buffer.concat(chunks), type = imageType(buf);
    if (!type) return bad(res, 'That is not a picture this site can show. Use a JPEG, PNG, GIF or WebP.');
    const stored = crypto.randomBytes(18).toString('hex'), secret = crypto.randomBytes(12).toString('hex');
    try { fs.mkdirSync(UPLOADS, { recursive: true }); fs.writeFileSync(path.join(UPLOADS, stored), buf); }
    catch { return res.status(500).json({ error: 'The server could not save that picture.' }); }
    const info = db.prepare('INSERT INTO lf_photos (item_id, owner_key, secret, type, size, stored, created_at) VALUES (NULL,?,?,?,?,?,?)').run(keyOf(req, res), secret, type, buf.length, stored, now());
    res.status(201).json({ id: info.lastInsertRowid, url: photoUrl({ id: info.lastInsertRowid, secret }) });
  });
});
/* The address of a picture carries its own secret, and is only ever handed to somebody allowed to see it. */
router.get('/photo/:id/:secret', (req, res) => {
  const p = db.prepare('SELECT * FROM lf_photos WHERE id = ?').get(idOf(req.params.id));
  if (!p || p.secret !== req.params.secret) return res.status(404).end();
  const full = path.join(UPLOADS, p.stored);
  if (!fs.existsSync(full)) return res.status(404).end();
  res.set({ 'Content-Type': p.type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=86400' });
  fs.createReadStream(full).pipe(res);
});
/* The uploads this browser made and has not used yet. */
function takePhotos(req, res, ids) {
  const key = keyOf(req, res);
  const list = Array.from(new Set((Array.isArray(ids) ? ids : []).map(idOf))).slice(0, MAX_PHOTOS);
  return list.map((id) => db.prepare('SELECT * FROM lf_photos WHERE id = ? AND owner_key = ? AND item_id IS NULL').get(id, key)).filter(Boolean);
}

/* -------------------------------- telling -------------------------------- */
const push = (whos, message) => { try { require('../push').toPeople(Array.from(new Set(whos.filter(Boolean))), message, '', true); } catch { /* the page shows it anyway */ } };
function staffWhos(exceptWho) {
  const out = [];
  for (const s of db.prepare('SELECT * FROM staff WHERE disabled = 0').all()) { const v = A.staffViewer(s); if (v.who !== exceptWho && (v.is_owner || any(v, 'lostfound.view', 'lostfound.chat'))) out.push(v.who); }
  return out.slice(0, 80);
}
const tellStaff = (title, body, exceptWho) => push(staffWhos(exceptWho), { title, body: String(body).slice(0, 180), url: '/staff#lostfound', tag: 'lostfound' });

/* ------------------------------ what people see ------------------------------ */
const whoOf = (user) => (user && !user.preview && (user.staff_id || user.student_id) ? user.who : '');
const nameOfUser = (user) => (user && !user.preview ? user.display_name || user.username || '' : '');
function openThread(req, res, item, role, person = {}) {
  const info = db.prepare('INSERT INTO lf_threads (item_id, role, owner_key, who, first_name, middle_name, last_name, email, created_at, person_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(item.id, role, keyOf(req, res), whoOf(req.user), person.first || '', person.middle || '', person.last || '', person.email || '', now(), now());
  return info.lastInsertRowid;
}
/* On the board: no reporter, and not the name that is on it -- only that there is one. */
const shapeBoard = (it) => ({ id: it.id, what: it.what, color: it.color, hasName: !!it.name_on, place: it.place, notes: it.notes, foundAt: it.created_at,
  status: it.status, returnedAt: it.returned_at || null, photos: photosOf(it.id) });

function itemBody(b, res, { needPlace }) {
  const what = line(b.what, 80);
  if (what.length < 2) { bad(res, 'Say what it is: a water bottle, a hoodie, a charger…', 'what'); return null; }
  const place = line(b.place, 120);
  if (needPlace && place.length < 2) { bad(res, 'Say where it is now, so staff can get it.', 'place'); return null; }
  return { what, color: line(b.color, 40), nameOn: line(b.nameOn, 80), place, notes: clean(b.notes, 600) };
}
function personBody(b, res, { needEmail }) {
  const first = line(b.first, 40), middle = line(b.middle, 40), last = line(b.last, 40), email = line(b.email, 120).toLowerCase();
  if (!first) { bad(res, 'Type your first name.', 'first'); return null; }
  if (!last) { bad(res, 'Type your last name.', 'last'); return null; }
  if (needEmail && !emailOk(email)) { bad(res, 'Type an email address staff can reach you at.', 'email'); return null; }
  if (email && !emailOk(email)) { bad(res, 'That email does not look right.', 'email'); return null; }
  return { first, middle, last, email };
}

/* "I found something": what, color, name on it, where it is, at least two pictures. */
router.post('/found', (req, res) => {
  const b = req.body || {};
  const data = itemBody(b, res, { needPlace: true }); if (!data) return;
  const photos = takePhotos(req, res, b.photos);
  if (photos.length < 2) return bad(res, 'Add at least 2 pictures of it, from different sides.', 'photos');
  if (tooMany(req, res, 'report', 6, 60)) return res.status(429).json({ error: 'A lot of reports have come from here. Try again later, or tell a member of staff.' });
  const info = db.prepare("INSERT INTO lf_items (kind, what, color, name_on, place, notes, status, reporter_who, reporter_name, created_at) VALUES ('found',?,?,?,?,?,'pending',?,?,?)")
    .run(data.what, data.color, data.nameOn, data.place, data.notes, whoOf(req.user), nameOfUser(req.user), now());
  for (const p of photos) db.prepare('UPDATE lf_photos SET item_id = ? WHERE id = ?').run(info.lastInsertRowid, p.id);
  const item = db.prepare('SELECT * FROM lf_items WHERE id = ?').get(info.lastInsertRowid);
  const thread = openThread(req, res, item, 'finder');
  tellStaff('Lost & Found: something was found', `${data.what}${data.color ? `, ${data.color}` : ''} — ${data.place}. Waiting for you to approve it.`);
  res.status(201).json({ thread });
});
/* "I lost something": what it is, pictures if they have any, their name and email. */
router.post('/lost', (req, res) => {
  const b = req.body || {};
  const data = itemBody(b, res, { needPlace: false }); if (!data) return;
  const person = personBody(b, res, { needEmail: true }); if (!person) return;
  if (tooMany(req, res, 'report', 6, 60)) return res.status(429).json({ error: 'A lot of reports have come from here. Try again later, or tell a member of staff.' });
  const photos = takePhotos(req, res, b.photos);
  const info = db.prepare("INSERT INTO lf_items (kind, what, color, name_on, place, notes, status, reporter_who, reporter_name, reporter_email, created_at) VALUES ('lost',?,?,?,?,?,'open',?,?,?,?)")
    .run(data.what, data.color, data.nameOn, data.place, data.notes, whoOf(req.user), [person.first, person.middle, person.last].filter(Boolean).join(' '), person.email, now());
  for (const p of photos) db.prepare('UPDATE lf_photos SET item_id = ? WHERE id = ?').run(info.lastInsertRowid, p.id);
  const thread = openThread(req, res, db.prepare('SELECT * FROM lf_items WHERE id = ?').get(info.lastInsertRowid), 'loser', person);
  tellStaff('Lost & Found: somebody is missing something', `${person.first} ${person.last}: ${data.what}${data.color ? `, ${data.color}` : ''}`);
  res.status(201).json({ thread });
});

/* The board: what was found and is waiting for its owner, and what has been given back. */
router.get('/board', (req, res) => {
  /* A missing thing that turned up is on the Found list with the handed-in ones. */
  const rows = db.prepare("SELECT * FROM lf_items WHERE (kind = 'found' AND status IN ('approved', 'found')) OR (kind = 'lost' AND status = 'found') ORDER BY COALESCE(returned_at, created_at) DESC LIMIT 300").all();
  /* Missing things staff have put on the board, so somebody who comes across one can say so. */
  const missing = db.prepare("SELECT * FROM lf_items WHERE kind = 'lost' AND status = 'approved' ORDER BY id DESC LIMIT 200").all();
  res.json({ waiting: rows.filter((r) => r.status === 'approved').map(shapeBoard), found: rows.filter((r) => r.status === 'found').map(shapeBoard), missing: missing.map((it) => ({ ...shapeBoard(it), missing: true })) });
});
/* "This is mine": name and email, then a chat with staff. Works on an item already given back, too. */
router.post('/items/:id/claim', (req, res) => {
  const item = db.prepare("SELECT * FROM lf_items WHERE id = ? AND ((kind = 'found' AND status IN ('approved', 'found')) OR (kind = 'lost' AND status = 'found'))").get(idOf(req.params.id));
  if (!item) return res.status(404).json({ error: 'That item is not on the board any more.' });
  const person = personBody(req.body || {}, res, { needEmail: true }); if (!person) return;
  const key = keyOf(req, res);
  const had = db.prepare("SELECT id FROM lf_threads WHERE item_id = ? AND owner_key = ? AND role = 'claimant' AND status = 'open'").get(item.id, key);
  if (had) return res.json({ thread: had.id, existed: true });
  if (tooMany(req, res, 'claim', 8, 60)) return res.status(429).json({ error: 'A lot of claims have come from here. Try again later, or tell a member of staff.' });
  const thread = openThread(req, res, item, 'claimant', person);
  tellStaff(`Lost & Found: somebody says “${item.what}” is theirs`, `${person.first} ${person.last} (${person.email})${item.status === 'found' ? ' — it was already marked as given back' : ''}`);
  res.status(201).json({ thread });
});

/* "I found this item", on something reported missing: name and email, then a chat with staff. */
router.post('/items/:id/found-it', (req, res) => {
  const item = db.prepare("SELECT * FROM lf_items WHERE id = ? AND kind = 'lost' AND status = 'approved'").get(idOf(req.params.id));
  if (!item) return res.status(404).json({ error: 'That item is not on the board any more.' });
  const person = personBody(req.body || {}, res, { needEmail: true }); if (!person) return;
  const key = keyOf(req, res);
  const had = db.prepare("SELECT id FROM lf_threads WHERE item_id = ? AND owner_key = ? AND role = 'spotter' AND status = 'open'").get(item.id, key);
  if (had) return res.json({ thread: had.id, existed: true });
  if (tooMany(req, res, 'claim', 8, 60)) return res.status(429).json({ error: 'A lot of these have come from here. Try again later, or tell a member of staff.' });
  const thread = openThread(req, res, item, 'spotter', person);
  tellStaff(`Lost & Found: somebody says they found “${item.what}”`, `${person.first} ${person.last} (${person.email}) — it was reported missing by ${item.reporter_name || 'somebody'}`);
  res.status(201).json({ thread });
});

/* ---- the person's chats: the ones this browser started, while staff keep them open ---- */
const myThread = (req, res, id) => {
  if (!A.hasThreadCookie(req)) return null;
  return db.prepare("SELECT * FROM lf_threads WHERE id = ? AND owner_key = ? AND status = 'open'").get(idOf(id), keyOf(req, res)) || null;
};
const ROLE_SAY = { finder: 'You found', loser: 'You lost', claimant: 'You say this is yours', spotter: 'You say you found this' };
const staffHere = () => { try { const P = require('../presence'); return staffWhos('').some((w) => P.statusOf(w) === 'online') ? 'online' : staffWhos('').some((w) => P.statusOf(w) === 'idle') ? 'idle' : 'offline'; } catch { return 'offline'; } };
router.get('/mine', (req, res) => {
  if (!A.hasThreadCookie(req)) return res.json({ threads: [], unread: 0 });
  const rows = db.prepare("SELECT t.*, i.what, i.status AS item_status, i.kind FROM lf_threads t JOIN lf_items i ON i.id = t.item_id WHERE t.owner_key = ? AND t.status = 'open' ORDER BY t.id DESC LIMIT 30").all(keyOf(req, res));
  const threads = rows.map((t) => ({ id: t.id, what: t.what, role: t.role, say: ROLE_SAY[t.role] || '', itemStatus: t.item_status,
    unread: db.prepare('SELECT COUNT(*) AS n FROM lf_messages WHERE thread_id = ? AND from_staff = 1 AND id > ?').get(t.id, t.person_read_id).n }));
  res.json({ threads, unread: threads.reduce((n, t) => n + t.unread, 0) });
});
const shapeMsg = (m, mineIsStaff) => ({ id: m.id, fromStaff: !!m.from_staff, mine: mineIsStaff ? false : !m.from_staff, author: m.author, body: m.body, createdAt: m.created_at });
router.get('/threads/:id', (req, res) => {
  const t = myThread(req, res, req.params.id);
  if (!t) return res.status(404).json({ error: 'That chat is closed.' });
  const item = db.prepare('SELECT * FROM lf_items WHERE id = ?').get(t.item_id);
  const list = db.prepare('SELECT * FROM lf_messages WHERE thread_id = ? AND id > ? ORDER BY id LIMIT 300').all(t.id, Math.max(0, idOf(req.query.after))).map((m) => shapeMsg(m, false));
  const newest = db.prepare('SELECT MAX(id) AS n FROM lf_messages WHERE thread_id = ?').get(t.id).n || 0;
  db.prepare('UPDATE lf_threads SET person_seen_at = ?, person_away = ?, person_read_id = MAX(person_read_id, ?) WHERE id = ?').run(now(), req.query.away === '1' ? 1 : 0, req.query.away === '1' ? 0 : newest, t.id);
  res.json({ messages: list, staff: staffHere(), role: t.role, say: ROLE_SAY[t.role] || '',
    item: { what: item.what, color: item.color, place: item.place, status: item.status, kind: item.kind, photos: photosOf(item.id).slice(0, 4) } });
});
router.post('/threads/:id', (req, res) => {
  const t = myThread(req, res, req.params.id);
  if (!t) return res.status(404).json({ error: 'That chat is closed.' });
  const body = clean((req.body || {}).body, 1500);
  if (!body) return bad(res, 'Write something first.');
  if (tooMany(req, res, 'say', 30, 1)) return res.status(429).json({ error: 'Slow down a little.' });
  const author = [t.first_name, t.last_name].filter(Boolean).join(' ') || nameOfUser(req.user) || 'Guest';
  const info = db.prepare('INSERT INTO lf_messages (thread_id, from_staff, who, author, body, created_at) VALUES (?,0,?,?,?,?)').run(t.id, whoOf(req.user), author, body, now());
  db.prepare('UPDATE lf_threads SET person_seen_at = ?, person_away = 0, person_read_id = ? WHERE id = ?').run(now(), info.lastInsertRowid, t.id);
  const item = db.prepare('SELECT what FROM lf_items WHERE id = ?').get(t.item_id);
  tellStaff(`Lost & Found — ${author}`, `${item ? item.what : 'an item'}: ${body}`, whoOf(req.user));
  res.status(201).json({ id: info.lastInsertRowid });
});

/* ================================ for staff ================================ */
const need = (...perms) => (req, res, next) => (req.user && (req.user.is_owner || any(req.user, ...perms)) ? next() : res.status(req.user ? 403 : 401).json({ error: 'Your role does not allow that in Lost & Found.' }));
const staffAny = need(...STAFF);
/* Is the person in a chat on the site now? By when their chat last asked for news. */
function personState(t) {
  if (t.status !== 'open' || !t.person_seen_at) return 'offline';
  const ago = Date.now() - new Date(t.person_seen_at).getTime();
  if (ago < 15000) return t.person_away ? 'idle' : 'online';
  return ago < 90000 ? 'idle' : 'offline';
}
function personOf(t) {
  let account = '';
  const m = /^(staff|student):(\d+)$/.exec(t.who || '');
  if (m && m[1] === 'staff') { const s = A.findStaff(Number(m[2])); account = s ? `${s.name} (staff)` : ''; }
  if (m && m[1] === 'student') { const a = db.prepare('SELECT username FROM students WHERE id = ?').get(Number(m[2])); account = a ? `@${a.username}` : ''; }
  const full = [t.first_name, t.middle_name, t.last_name].filter(Boolean).join(' ');
  return { name: full || account || 'A guest', first: t.first_name, middle: t.middle_name, last: t.last_name, email: t.email, account: account || 'Not signed in (a guest)', signedIn: !!account };
}
const ROLE = { finder: 'Found it', loser: 'Lost it', claimant: 'Says it is theirs', spotter: 'Says they found it' };
function shapeThread(t) {
  const last = db.prepare('SELECT from_staff, author, body, created_at FROM lf_messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1').get(t.id);
  return { id: t.id, itemId: t.item_id, role: t.role, roleSay: ROLE[t.role] || t.role, status: t.status, closedBy: t.closed_by, closedAt: t.closed_at, createdAt: t.created_at, person: personOf(t), presence: personState(t),
    unread: t.status === 'open' ? db.prepare('SELECT COUNT(*) AS n FROM lf_messages WHERE thread_id = ? AND from_staff = 0 AND id > ?').get(t.id, t.staff_read_id).n : 0,
    count: db.prepare('SELECT COUNT(*) AS n FROM lf_messages WHERE thread_id = ?').get(t.id).n,
    last: last ? { text: `${last.from_staff ? 'Staff' : last.author}: ${last.body}`.slice(0, 90), at: last.created_at } : null };
}
const shapeItem = (it) => ({ id: it.id, kind: it.kind, what: it.what, color: it.color, nameOn: it.name_on, place: it.place, notes: it.notes, status: it.status,
  createdAt: it.created_at, decidedBy: it.decided_by, decidedAt: it.decided_at, returnedTo: it.returned_to, returnedAt: it.returned_at, photos: photosOf(it.id),
  reporter: { name: it.reporter_name, email: it.reporter_email } });
const canSet = (user) => ({ view: true, chat: user.is_owner || can(user, 'lostfound.chat'), approve: user.is_owner || can(user, 'lostfound.approve'), found: user.is_owner || can(user, 'lostfound.found'),
  close: user.is_owner || can(user, 'lostfound.close'), delete: user.is_owner || can(user, 'lostfound.delete') });

router.get('/staff', staffAny, (req, res) => {
  const items = db.prepare('SELECT * FROM lf_items ORDER BY id DESC LIMIT 600').all().map(shapeItem);
  const threads = db.prepare('SELECT * FROM lf_threads ORDER BY id DESC LIMIT 600').all().map(shapeThread);
  res.json({ items, threads, can: canSet(req.user) });
});
/* How much is waiting: found items to approve, and chats with something unread. For the number on the section. */
function waiting(user) {
  if (!user || !(user.is_owner || isStaff(user))) return 0;
  const pending = db.prepare("SELECT COUNT(*) AS n FROM lf_items WHERE kind = 'found' AND status = 'pending'").get().n;
  const unread = db.prepare("SELECT COUNT(*) AS n FROM lf_threads t WHERE t.status = 'open' AND EXISTS (SELECT 1 FROM lf_messages m WHERE m.thread_id = t.id AND m.from_staff = 0 AND m.id > t.staff_read_id)").get().n;
  const fresh = db.prepare("SELECT COUNT(*) AS n FROM lf_threads t WHERE t.status = 'open' AND t.staff_read_id = 0 AND t.role <> 'finder' AND NOT EXISTS (SELECT 1 FROM lf_messages m WHERE m.thread_id = t.id)").get().n;
  return pending + unread + fresh;
}
/* Approve, deny, back to waiting, given back -- and for a missing-item report, open or closed. */
router.patch('/staff/items/:id', staffAny, (req, res) => {
  const it = db.prepare('SELECT * FROM lf_items WHERE id = ?').get(idOf(req.params.id));
  if (!it) return res.status(404).json({ error: 'No such item.' });
  const want = String((req.body || {}).status || ''), c = canSet(req.user);
  const allowed = it.kind === 'found' ? ['pending', 'approved', 'denied', 'found'] : ['open', 'approved', 'found', 'closed'];   // a missing report: waiting, on the board as Missing, found (on the board's Found list), or closed
  if (!allowed.includes(want)) return bad(res, 'That is not something this report can be.');
  if (want === it.status) return res.json({ item: shapeItem(it) });
  if (want === 'found' || it.status === 'found' ? !c.found : !c.approve) return res.status(403).json({ error: want === 'found' || it.status === 'found' ? 'Marking an item as given back needs the “Mark items as found” permission.' : 'Approving and denying needs the “Approve and deny reports” permission.' });
  const to = want === 'found' ? line((req.body || {}).returnedTo, 120) : '';
  db.prepare('UPDATE lf_items SET status = ?, decided_by = ?, decided_at = ?, returned_to = ?, returned_at = ? WHERE id = ?')
    .run(want, req.user.display_name, now(), want === 'found' ? to : '', want === 'found' ? now() : null, it.id);
  const said = { approved: 'approved — it is on the board', denied: 'denied — it is not on the board', pending: 'put back to waiting', found: `marked as given back${to ? ` to ${to}` : ''}`, open: it.status === 'approved' ? 'taken off the board' : 'reopened', closed: it.status === 'found' ? 'removed from the board' : 'closed' }[want];
  log(req.user, 'lostfound.item', `“${it.what}” — ${said}`, req);
  /* The finder is told what became of it. */
  const finder = db.prepare("SELECT who FROM lf_threads WHERE item_id = ? AND role = 'finder' AND status = 'open' AND who <> ''").get(it.id);
  if (finder && it.kind === 'found' && (want === 'approved' || want === 'found')) push([finder.who], { title: 'Lost & Found', body: want === 'approved' ? `“${it.what}” is on the board now. Thank you for handing it in.` : `“${it.what}” was given back to its owner.`, url: '/lost-found', tag: `lf-item-${it.id}` });
  /* Somebody whose missing thing was found is told. */
  const loser = db.prepare("SELECT who FROM lf_threads WHERE item_id = ? AND role = 'loser' AND status = 'open' AND who <> ''").get(it.id);
  if (loser && it.kind === 'lost' && want === 'found') push([loser.who], { title: 'Lost & Found', body: `“${it.what}” was found. Open the chat to arrange getting it back.`, url: '/lost-found', tag: `lf-item-${it.id}` });
  res.json({ item: shapeItem(db.prepare('SELECT * FROM lf_items WHERE id = ?').get(it.id)) });
});
/* Remove an old post: the item, its pictures and its chats. */
router.delete('/staff/items/:id', need('lostfound.delete'), (req, res) => {
  const it = db.prepare('SELECT * FROM lf_items WHERE id = ?').get(idOf(req.params.id));
  if (!it) return res.status(404).json({ error: 'No such item.' });
  dropPhotos(db.prepare('SELECT * FROM lf_photos WHERE item_id = ?').all(it.id));
  db.prepare('DELETE FROM lf_items WHERE id = ?').run(it.id);
  log(req.user, 'lostfound.item', `“${it.what}” — removed, with its pictures and chats`, req);
  res.json({ ok: true });
});
router.get('/staff/threads/:id', staffAny, (req, res) => {
  const t = db.prepare('SELECT * FROM lf_threads WHERE id = ?').get(idOf(req.params.id));
  if (!t) return res.status(404).json({ error: 'No such chat.' });
  const list = db.prepare('SELECT * FROM lf_messages WHERE thread_id = ? AND id > ? ORDER BY id LIMIT 400').all(t.id, Math.max(0, idOf(req.query.after)))
    .map((m) => ({ ...shapeMsg(m, true), mine: !!m.from_staff && m.who === req.user.who }));
  const newest = db.prepare('SELECT MAX(id) AS n FROM lf_messages WHERE thread_id = ?').get(t.id).n || 0;
  if (!req.user.preview && t.status === 'open') db.prepare('UPDATE lf_threads SET staff_read_id = MAX(staff_read_id, ?) WHERE id = ?').run(Math.max(newest, 1), t.id);
  res.json({ thread: shapeThread(db.prepare('SELECT * FROM lf_threads WHERE id = ?').get(t.id)), messages: list, can: canSet(req.user) });
});
router.post('/staff/threads/:id', need('lostfound.chat'), (req, res) => {
  const t = db.prepare('SELECT * FROM lf_threads WHERE id = ?').get(idOf(req.params.id));
  if (!t) return res.status(404).json({ error: 'No such chat.' });
  if (t.status !== 'open') return res.status(403).json({ error: 'This chat is closed.' });
  const body = clean((req.body || {}).body, 1500);
  if (!body) return bad(res, 'Write something first.');
  const info = db.prepare('INSERT INTO lf_messages (thread_id, from_staff, who, author, body, created_at) VALUES (?,1,?,?,?,?)').run(t.id, req.user.who, req.user.display_name, body, now());
  db.prepare('UPDATE lf_threads SET staff_read_id = MAX(staff_read_id, ?) WHERE id = ?').run(info.lastInsertRowid, t.id);
  const item = db.prepare('SELECT what FROM lf_items WHERE id = ?').get(t.item_id);
  if (t.who) push([t.who], { title: 'Lost & Found: staff wrote to you', body: `${item ? `${item.what}: ` : ''}${body}`.slice(0, 180), url: `/lost-found#chat-${t.id}`, tag: `lf-${t.id}` });
  res.status(201).json({ id: info.lastInsertRowid });
});
/* Close: kept for staff under Closed, with who it was and everything said; gone for the person. */
router.post('/staff/threads/:id/close', need('lostfound.close'), (req, res) => {
  const t = db.prepare('SELECT * FROM lf_threads WHERE id = ?').get(idOf(req.params.id));
  if (!t) return res.status(404).json({ error: 'No such chat.' });
  if (t.status === 'open') {
    db.prepare("UPDATE lf_threads SET status = 'closed', closed_by = ?, closed_at = ? WHERE id = ?").run(req.user.display_name, now(), t.id);
    const item = db.prepare('SELECT what FROM lf_items WHERE id = ?').get(t.item_id), p = personOf(t);
    log(req.user, 'lostfound.chat', `closed the chat with ${p.name}${p.email ? ` <${p.email}>` : ''} (${p.account}) — ${ROLE[t.role] || t.role}: “${item ? item.what : 'an item'}”`, req);
  }
  res.json({ thread: shapeThread(db.prepare('SELECT * FROM lf_threads WHERE id = ?').get(t.id)) });
});

module.exports = router;
module.exports.waiting = waiting;
