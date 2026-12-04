/* The discussion about one staff application.

   Two rooms for each application:
     applicant   staff and the applicant. The applicant sees it (on the Staff
                 Apps page) only while it is switched on and the discussion has
                 not ended. Muted, nobody can write in it but it can be read.
     staff       staff only, to talk about the applicant.

   Who may do what comes from their roles (the "Application discussions"
   permissions), and each discussion can say its own thing about a role or one
   person -- allow or deny -- the same way a chat can. The owner and anybody
   who manages discussions are not limited by those. Nobody on staff ever sees
   the discussion of their own application.

   Ending it closes both rooms: staff can still read them, nobody can write,
   and the applicant's chat disappears. It can be reopened. */
const express = require('express');
const { db, now, log } = require('../db');
const A = require('../auth');
const { can } = require('../permissions');

const router = express.Router();
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);

const PERMS = [
  { key: 'view', label: 'See this discussion', note: 'Open it and read the staff side.', global: 'apps.discuss' },
  { key: 'staff_write', label: 'Write in the staff side', note: 'Send messages other staff see.', global: 'apps.discuss_staff_write' },
  { key: 'applicant_read', label: 'Read the chat with the applicant', note: 'See what the applicant and staff say to each other.', global: 'apps.discuss_applicant_read' },
  { key: 'applicant_write', label: 'Write to the applicant', note: 'Send messages the applicant sees.', global: 'apps.discuss_applicant_write' },
  { key: 'edit_own', label: 'Edit their own messages', note: 'Silently: nothing marks the message as edited.', global: 'apps.discuss_edit_own' },
  { key: 'delete_own', label: 'Delete their own messages', note: 'Remove a message they sent here.', global: 'apps.discuss_delete_own' },
  { key: 'delete_any', label: 'Delete anybody’s messages', note: 'Remove any message here that they can read.', global: 'apps.discuss_delete_any' },
];
const PERM = Object.fromEntries(PERMS.map((p) => [p.key, p]));

const findApp = (id) => db.prepare('SELECT * FROM applications WHERE id = ?').get(idOf(id));
function stateOf(appId) {
  let row = db.prepare('SELECT * FROM app_discussions WHERE app_id = ?').get(appId);
  if (!row) { db.prepare('INSERT OR IGNORE INTO app_discussions (app_id) VALUES (?)').run(appId); row = db.prepare('SELECT * FROM app_discussions WHERE app_id = ?').get(appId); }
  return row;
}
const shapeState = (s) => ({ applicantOn: !!s.applicant_on, muted: !!s.muted, ended: !!s.ended_at, endedAt: s.ended_at || null, endedBy: s.ended_by || '', applicantEdit: !!s.applicant_edit, applicantDelete: !!s.applicant_delete, rev: s.rev || 0 });
const bump = (appId) => db.prepare('UPDATE app_discussions SET rev = rev + 1 WHERE app_id = ?').run(appId);

const isOwn = (user, app) => (!!app.staff_id && app.staff_id === user.staff_id) || (!!app.account_id && !!user.student_id && app.account_id === user.student_id);
const manages = (user, app) => !isOwn(user, app) && (user.is_owner || can(user, 'apps.discuss_manage'));
function overrideFor(user, app, perm) {
  const rows = db.prepare('SELECT kind, ref, value FROM app_disc_overrides WHERE app_id = ? AND perm = ?').all(app.id, perm);
  if (!rows.length) return null;
  const mine = rows.find((r) => r.kind === 'staff' && user.staff_id && r.ref === String(user.staff_id));
  if (mine) return mine.value;
  const roles = new Set(user.role_keys || [user.role_key]);
  const forRoles = rows.filter((r) => r.kind === 'role' && roles.has(r.ref));
  if (forRoles.some((r) => r.value === 'allow')) return 'allow';
  if (forRoles.some((r) => r.value === 'deny')) return 'deny';
  return null;
}
/* May this member of staff do this in this application's discussion? */
function dcan(user, app, perm) {
  if (!user || !app || !can(user, 'staff.access') || isOwn(user, app)) return false;
  if (manages(user, app)) return true;
  const one = (p) => { const said = overrideFor(user, app, p); return said ? said === 'allow' : can(user, PERM[p].global); };
  return one('view') && (perm === 'view' || one(perm));
}
const cansOf = (user, app) => ({ view: dcan(user, app, 'view'), staffWrite: dcan(user, app, 'staff_write'), applicantRead: dcan(user, app, 'applicant_read'),
  applicantWrite: dcan(user, app, 'applicant_write'), manage: manages(user, app),
  editOwn: dcan(user, app, 'edit_own'), deleteOwn: dcan(user, app, 'delete_own'), deleteAny: dcan(user, app, 'delete_any') });

/* Who the applicant is, as a name and as a "who". */
function applicantOf(app) {
  if (app.staff_id) { const s = A.findStaff(app.staff_id); return { who: `staff:${app.staff_id}`, name: s ? s.name : 'the applicant' }; }
  if (app.account_id) { const a = db.prepare('SELECT username FROM students WHERE id = ?').get(app.account_id); return { who: `student:${app.account_id}`, name: a ? a.username : 'the applicant' }; }
  return { who: '', name: app.name || 'the applicant' };
}
const shapeMsg = (m, me) => ({ id: m.id, author: m.author, fromApplicant: !!m.from_applicant, mine: m.who === me, body: m.body, createdAt: m.created_at });
const messages = (appId, room, after, me) => db.prepare('SELECT * FROM app_messages WHERE app_id = ? AND room = ? AND id > ? ORDER BY id LIMIT 300').all(appId, room, Math.max(0, after)).map((m) => shapeMsg(m, me));
const add = (appId, room, who, author, fromApplicant, body) => db.prepare('INSERT INTO app_messages (app_id, room, who, author, from_applicant, body, created_at) VALUES (?,?,?,?,?,?,?)')
  .run(appId, room, who, author, fromApplicant ? 1 : 0, body, now()).lastInsertRowid;
const push = (whos, message) => { try { require('../push').toPeople(whos.filter(Boolean), message, '', true); } catch { /* the page shows it anyway */ } };
/* The staff who can read a room, to tell them about a new message. */
function staffReaders(app, perm, exceptWho) {
  const out = [];
  for (const s of db.prepare('SELECT * FROM staff WHERE disabled = 0').all()) { const v = A.staffViewer(s); if (v.who !== exceptWho && dcan(v, app, perm)) out.push(v.who); }
  return out.slice(0, 60);
}

/* Whether the applicant is on the site right now: 'online', 'idle' (the site
   is open but they are not looking at it), 'dnd' or 'offline'. '' for an old
   application that belongs to no account. */
function presenceOf(app) {
  const who = applicantOf(app).who;
  if (!who) return '';
  try { return require('../presence').statusOf(who); } catch { return ''; }
}

/* ----- unread, for staff -----
   Each side of each discussion remembers how far each person has read it.
   Opening a side reads it. What somebody else wrote after that is unread:
   it is the number on the Applications section, on the application, on its
   Discussion tab, and on the side it was written in. */
const markRead = (appId, room, who) => {
  const newest = db.prepare('SELECT MAX(id) AS n FROM app_messages WHERE app_id = ? AND room = ?').get(appId, room).n || 0;
  db.prepare('INSERT INTO app_reads (app_id, room, who, last_id) VALUES (?,?,?,?) ON CONFLICT(app_id, room, who) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)').run(appId, room, who, newest);
};
function unreadOf(user, app) {
  const out = { applicant: 0, staff: 0 };
  if (!dcan(user, app, 'view')) return out;
  const st = db.prepare('SELECT ended_at FROM app_discussions WHERE app_id = ?').get(app.id);
  if (!st || st.ended_at) return out;                                  // nothing was ever said, or it has ended
  const n = (room) => db.prepare('SELECT COUNT(*) AS n FROM app_messages WHERE app_id = ? AND room = ? AND who <> ? AND id > COALESCE((SELECT last_id FROM app_reads WHERE app_id = ? AND room = ? AND who = ?), 0)')
    .get(app.id, room, user.who, app.id, room, user.who).n;
  out.staff = n('staff');
  if (dcan(user, app, 'applicant_read')) out.applicant = n('applicant');
  return out;
}
/* -> { byApp: { id: { applicant, staff } }, total } for everything this person can open. */
function unreadAll(user) {
  const byApp = {}; let total = 0;
  if (!user || !can(user, 'staff.access')) return { byApp, total };
  for (const app of db.prepare('SELECT a.* FROM applications a JOIN app_discussions d ON d.app_id = a.id WHERE d.ended_at IS NULL').all()) {
    const u = unreadOf(user, app);
    if (u.applicant || u.staff) { byApp[app.id] = u; total += u.applicant + u.staff; }
  }
  return { byApp, total };
}

/* ------------------------------ for the staff ------------------------------ */
router.get('/unread', A.requirePerm('staff.access'), (req, res) => {
  const out = unreadAll(req.user);
  /* With it, for whoever can open the applications: who of the applicants is here now. */
  out.presence = {};
  if (['apps.review', 'apps.decide', 'apps.mark', 'apps.discuss'].some((p) => can(req.user, p))) for (const app of db.prepare('SELECT * FROM applications ORDER BY updated_at DESC LIMIT 300').all()) out.presence[app.id] = presenceOf(app);
  res.json(out);
});

const staffOnly = A.requirePerm('staff.access');
const open = (req, res) => {
  const app = findApp(req.params.id);
  if (!app || !dcan(req.user, app, 'view')) { res.status(404).json({ error: 'No such discussion.' }); return null; }
  return app;
};
router.get('/:id', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  const n = (room) => db.prepare('SELECT COUNT(*) AS n FROM app_messages WHERE app_id = ? AND room = ?').get(app.id, room).n;
  res.json({ state: shapeState(stateOf(app.id)), can: cansOf(req.user, app), counts: { applicant: n('applicant'), staff: n('staff') },
    overrides: db.prepare('SELECT COUNT(*) AS n FROM app_disc_overrides WHERE app_id = ?').get(app.id).n });
});
router.get('/:id/messages', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  const room = req.query.room === 'applicant' ? 'applicant' : 'staff';
  if (room === 'applicant' && !dcan(req.user, app, 'applicant_read')) return res.status(403).json({ error: 'You cannot read the chat with the applicant.' });
  const list = messages(app.id, room, idOf(req.query.after), req.user.who);
  if (!req.user.preview) markRead(app.id, room, req.user.who);     // this side is on their screen: it is read
  res.json({ state: shapeState(stateOf(app.id)), can: cansOf(req.user, app), messages: list, unread: unreadOf(req.user, app) });
});
router.post('/:id/messages', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  const room = (req.body || {}).room === 'applicant' ? 'applicant' : 'staff';
  const st = stateOf(app.id);
  if (st.ended_at) return res.status(403).json({ error: 'This discussion has ended.' });
  if (room === 'applicant') {
    if (!dcan(req.user, app, 'applicant_write')) return res.status(403).json({ error: 'You cannot write to the applicant.' });
    if (!st.applicant_on) return res.status(403).json({ error: 'The applicant’s chat is off. Turn it on to write to them.' });
    if (st.muted) return res.status(403).json({ error: 'The applicant’s chat is muted.' });
  } else if (!dcan(req.user, app, 'staff_write')) return res.status(403).json({ error: 'You can read this discussion but not write in it.' });
  const body = clean((req.body || {}).body, 2000);
  if (!body) return res.status(400).json({ error: 'Write something first.' });
  if (!A.allowWithin(`appdisc:${req.user.who}`, 40, 1)) return res.status(429).json({ error: 'Slow down a little.' });
  const id = add(app.id, room, req.user.who, req.user.display_name, false, body);
  markRead(app.id, room, req.user.who);
  const who = applicantOf(app);
  if (room === 'applicant') push([who.who], { title: 'Staff wrote to you about your application', body: `${req.user.display_name}: ${body.slice(0, 160)}`, url: '/apps', tag: `appchat-${app.id}` });
  push(staffReaders(app, room === 'applicant' ? 'applicant_read' : 'view', req.user.who), { title: `${req.user.display_name} — ${who.name}’s application`, body: `${room === 'applicant' ? 'To the applicant' : 'Staff only'}: ${body.slice(0, 160)}`, url: '/staff#apps', tag: `appdisc-${app.id}` });
  res.status(201).json({ id });
});
/* One message, for whoever may read the room it is in. */
function theirMessage(req, res, app) {
  const m = db.prepare('SELECT * FROM app_messages WHERE id = ? AND app_id = ?').get(idOf(req.params.mid), app.id);
  if (!m || (m.room === 'applicant' && !dcan(req.user, app, 'applicant_read'))) { res.status(404).json({ error: 'No such message.' }); return null; }
  return m;
}
/* Edit: your own message only, and silently -- nothing marks it and nobody is
   told. Nobody can change what somebody else wrote. */
router.patch('/:id/messages/:mid', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  const m = theirMessage(req, res, app); if (!m) return;
  if (m.who !== req.user.who || m.from_applicant) return res.status(403).json({ error: 'You can only edit your own messages.' });
  if (!dcan(req.user, app, 'edit_own')) return res.status(403).json({ error: 'You are not allowed to edit messages in this discussion.' });
  if (stateOf(app.id).ended_at) return res.status(403).json({ error: 'This discussion has ended.' });
  const body = clean((req.body || {}).body, 2000);
  if (!body) return res.status(400).json({ error: 'A message cannot be empty. Delete it instead.' });
  if (body !== m.body) { db.prepare('UPDATE app_messages SET body = ? WHERE id = ?').run(body, m.id); bump(app.id); }
  res.json({ ok: true });
});
router.delete('/:id/messages/:mid', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  const m = theirMessage(req, res, app); if (!m) return;
  const own = m.who === req.user.who && !m.from_applicant;
  if (!(own && dcan(req.user, app, 'delete_own')) && !dcan(req.user, app, 'delete_any')) return res.status(403).json({ error: own ? 'You are not allowed to delete messages in this discussion.' : 'You can only delete your own messages.' });
  if (stateOf(app.id).ended_at && !manages(req.user, app)) return res.status(403).json({ error: 'This discussion has ended.' });
  db.prepare('DELETE FROM app_messages WHERE id = ?').run(m.id); bump(app.id);
  if (!own) log(req.user, 'app.discussion', `${applicantOf(app).name}’s application — deleted a message from ${m.author} (${m.room === 'applicant' ? 'the chat with the applicant' : 'the staff side'})`, req);
  res.json({ ok: true });
});

/* Applicant chat on or off, muted or not, ended or reopened. */
router.put('/:id/state', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  if (!manages(req.user, app)) return res.status(403).json({ error: 'Changing a discussion needs the “Manage discussions” permission.' });
  const b = req.body || {}, st = stateOf(app.id), who = applicantOf(app), did = [];
  let on = st.applicant_on, muted = st.muted, endedAt = st.ended_at, endedBy = st.ended_by;
  if (b.ended !== undefined && !!b.ended !== !!st.ended_at) { endedAt = b.ended ? now() : null; endedBy = b.ended ? req.user.display_name : ''; did.push(b.ended ? 'ended the discussion' : 'reopened the discussion'); }
  if (b.applicantOn !== undefined && !!b.applicantOn !== !!st.applicant_on) { on = b.applicantOn ? 1 : 0; did.push(on ? 'turned the applicant’s chat on' : 'turned the applicant’s chat off'); }
  if (b.muted !== undefined && !!b.muted !== !!st.muted) { muted = b.muted ? 1 : 0; did.push(muted ? 'muted the applicant’s chat' : 'unmuted the applicant’s chat'); }
  let aEdit = st.applicant_edit, aDel = st.applicant_delete;
  if (b.applicantEdit !== undefined && !!b.applicantEdit !== !!st.applicant_edit) { aEdit = b.applicantEdit ? 1 : 0; did.push(aEdit ? 'let the applicant edit their own messages' : 'stopped the applicant editing their messages'); }
  if (b.applicantDelete !== undefined && !!b.applicantDelete !== !!st.applicant_delete) { aDel = b.applicantDelete ? 1 : 0; did.push(aDel ? 'let the applicant delete their own messages' : 'stopped the applicant deleting their messages'); }
  if (did.length) {
    db.prepare('UPDATE app_discussions SET applicant_on = ?, muted = ?, ended_at = ?, ended_by = ?, applicant_edit = ?, applicant_delete = ? WHERE app_id = ?').run(on, muted, endedAt, endedBy, aEdit, aDel, app.id);
    log(req.user, 'app.discussion', `${who.name}’s application — ${did.join('; ')}`, req);
    if (on && !st.applicant_on && !endedAt) push([who.who], { title: 'Staff opened a chat with you', body: 'About your staff application. Open Staff Apps to read and answer.', url: '/apps', tag: `appchat-${app.id}` });
  }
  res.json({ state: shapeState(stateOf(app.id)), can: cansOf(req.user, app) });
});

/* What one discussion says about roles and people. */
router.get('/:id/overrides', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  if (!manages(req.user, app)) return res.status(403).json({ error: 'Setting who can do what in a discussion needs the “Manage discussions” permission.' });
  const by = new Map();
  for (const r of db.prepare('SELECT * FROM app_disc_overrides WHERE app_id = ?').all(app.id)) { const k = `${r.kind}:${r.ref}`; if (!by.has(k)) by.set(k, { kind: r.kind, ref: r.ref, perms: {} }); by.get(k).perms[r.perm] = r.value; }
  res.json({
    perms: PERMS.map(({ key, label, note }) => ({ key, label, note })), subjects: Array.from(by.values()),
    roles: db.prepare("SELECT key, name, color FROM roles WHERE key NOT IN ('owner', 'member') ORDER BY rank DESC").all(),
    staff: db.prepare('SELECT * FROM staff ORDER BY name').all().filter((s) => s.id !== app.staff_id).map((s) => { const v = A.staffViewer(s); return { id: s.id, name: s.name, color: v.color, avatar: A.avatarUrl(s), unaffected: v.is_owner || can(v, 'apps.discuss_manage'), disabled: !!s.disabled }; }),
  });
});
router.put('/:id/overrides', staffOnly, (req, res) => {
  const app = open(req, res); if (!app) return;
  if (!manages(req.user, app)) return res.status(403).json({ error: 'Setting who can do what in a discussion needs the “Manage discussions” permission.' });
  const input = Array.isArray((req.body || {}).subjects) ? req.body.subjects.slice(0, 80) : null;
  if (!input) return res.status(400).json({ error: 'Nothing to save.' });
  const roles = new Set(db.prepare("SELECT key FROM roles WHERE key NOT IN ('owner', 'member')").all().map((r) => r.key));
  const staff = new Set(db.prepare('SELECT id FROM staff').all().map((s) => String(s.id)));
  const rows = [];
  for (const sub of input) {
    const kind = sub && sub.kind === 'staff' ? 'staff' : 'role', ref = String((sub && sub.ref) || '');
    if (!(kind === 'staff' ? staff : roles).has(ref)) continue;
    for (const [perm, value] of Object.entries((sub && sub.perms) || {})) if (PERM[perm] && (value === 'allow' || value === 'deny')) rows.push({ kind, ref, perm, value });
  }
  db.transaction(() => {
    db.prepare('DELETE FROM app_disc_overrides WHERE app_id = ?').run(app.id);
    const ins = db.prepare('INSERT OR REPLACE INTO app_disc_overrides (app_id, kind, ref, perm, value) VALUES (?,?,?,?,?)');
    for (const r of rows) ins.run(app.id, r.kind, r.ref, r.perm, r.value);
  })();
  log(req.user, 'app.discussion', `${applicantOf(app).name}’s application — changed who can do what in its discussion (${rows.length} setting${rows.length === 1 ? '' : 's'})`, req);
  res.json({ ok: true, count: rows.length });
});

/* ----------------------------- for the applicant -----------------------------
   Used by the Staff Apps page (src/routes/site.js hands these the person's own
   application). The chat is there only while it is on and not ended. */
function applicantChat(app, user, after) {
  const st = stateOf(app.id);
  const on = !!st.applicant_on && !st.ended_at;
  if (!on) return { on: false, muted: false, messages: [], rev: st.rev || 0 };
  const list = messages(app.id, 'applicant', after, user.who);
  const newest = db.prepare("SELECT MAX(id) AS n FROM app_messages WHERE app_id = ? AND room = 'applicant'").get(app.id).n || 0;
  if (newest > st.applicant_read_id && !user.preview) db.prepare('UPDATE app_discussions SET applicant_read_id = ? WHERE app_id = ?').run(newest, app.id);
  return { on: true, muted: !!st.muted, messages: list, rev: st.rev || 0, canEdit: !!st.applicant_edit && !st.muted, canDelete: !!st.applicant_delete && !st.muted };
}
/* The applicant changing or removing one of their own messages, where staff allow it. */
function applicantChange(app, user, mid, text) {
  const st = stateOf(app.id);
  if (!st.applicant_on || st.ended_at) return { status: 404, error: 'There is no chat open on your application.' };
  if (st.muted) return { status: 403, error: 'The chat is muted for now.' };
  const m = db.prepare("SELECT * FROM app_messages WHERE id = ? AND app_id = ? AND room = 'applicant'").get(idOf(mid), app.id);
  if (!m || !m.from_applicant || m.who !== user.who) return { status: 404, error: 'No such message.' };
  if (text === null) {
    if (!st.applicant_delete) return { status: 403, error: 'Messages cannot be deleted in this chat.' };
    db.prepare('DELETE FROM app_messages WHERE id = ?').run(m.id);
  } else {
    if (!st.applicant_edit) return { status: 403, error: 'Messages cannot be edited in this chat.' };
    const body = clean(text, 2000);
    if (!body) return { status: 400, error: 'A message cannot be empty.' };
    db.prepare('UPDATE app_messages SET body = ? WHERE id = ?').run(body, m.id);
  }
  bump(app.id);
  return { status: 200 };
}
function applicantSay(app, user, text) {
  const st = stateOf(app.id);
  if (!st.applicant_on || st.ended_at) return { status: 404, error: 'There is no chat open on your application.' };
  if (st.muted) return { status: 403, error: 'The chat is muted for now. You can still read it.' };
  const body = clean(text, 2000);
  if (!body) return { status: 400, error: 'Write something first.' };
  if (!A.allowWithin(`appchat:${user.who}`, 30, 1)) return { status: 429, error: 'Slow down a little.' };
  const who = applicantOf(app);
  const id = add(app.id, 'applicant', user.who, who.name, true, body);
  db.prepare('UPDATE app_discussions SET applicant_read_id = ? WHERE app_id = ?').run(id, app.id);
  push(staffReaders(app, 'applicant_read', user.who), { title: `${who.name} wrote about their application`, body: body.slice(0, 160), url: '/staff#apps', tag: `appdisc-${app.id}` });
  return { status: 201, id };
}
/* Messages from staff the applicant has not seen (the number on the Staff Apps tab). */
function applicantUnread(app) {
  const st = db.prepare('SELECT * FROM app_discussions WHERE app_id = ?').get(app.id);
  if (!st || !st.applicant_on || st.ended_at) return 0;
  return db.prepare("SELECT COUNT(*) AS n FROM app_messages WHERE app_id = ? AND room = 'applicant' AND from_applicant = 0 AND id > ?").get(app.id, st.applicant_read_id).n;
}

module.exports = router;
module.exports.applicantChat = applicantChat;
module.exports.applicantSay = applicantSay;
module.exports.applicantChange = applicantChange;
module.exports.applicantUnread = applicantUnread;
module.exports.dcan = dcan;
module.exports.presenceOf = presenceOf;
module.exports.unreadAll = unreadAll;
