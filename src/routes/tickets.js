const express = require('express');
const { db, now, log, allSettings, setSetting } = require('../db');
const A = require('../auth');
const { can } = require('../permissions');

const router = express.Router();

/* open     waiting on staff
   waiting  staff answered, waiting on the person who wrote in
   resolved closed -- nobody can add to it until staff reopen it
   The keys are the old ones so nothing already in the database moves. */
const STATUSES = ['open', 'waiting', 'resolved'];
const PRIORITIES = ['low', 'normal', 'high'];

const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);

/* The "About" choices. Staff edit the list; a message filed under something
   that has since been removed keeps its key and shows as that key. */
function categories() {
  const list = allSettings().ticket_categories;
  const out = (Array.isArray(list) ? list : [])
    .filter((c) => c && typeof c.key === 'string' && typeof c.label === 'string' && c.key && c.label);
  return out.length ? out : [{ key: 'other', label: 'Something else' }];
}

function messagesFor(ticketId, { staff = false, after = 0, viewer = null } = {}) {
  return db.prepare(`
    SELECT id, body, from_staff AS fromStaff, internal, created_at AS createdAt, edited_at AS editedAt, author, who
    FROM ticket_messages WHERE ticket_id = ? AND id > ? ${staff ? '' : 'AND internal = 0'} ORDER BY id`)
    .all(ticketId, after)
    .map((m) => {
      /* A reply from staff carries who wrote it as they are now: name, top role, color. */
      let by = null;
      if (m.fromStaff) {
        const st = /^staff:\d+$/.test(m.who || '') ? staffById(Number(m.who.slice(6))) : db.prepare('SELECT * FROM staff WHERE name = ?').get(m.author || '');
        by = person(st);
      }
      const { who, ...rest } = m;
      return { ...rest, own: !!(staff && viewer && m.fromStaff && who && who === viewer.who), fromStaff: !!m.fromStaff, internal: !!m.internal, author: by ? by.name : (m.author || 'Anonymous'), role: by ? by.role : null, roleKey: by ? by.roleKey : null, badge: by ? by.badge : '', color: by ? by.color : null,
        profile: by && !m.internal ? { name: by.name, title: by.title, color: by.color, avatar: by.avatar, roles: by.roles, about: by.about, statusLine: by.statusLine, presence: by.status, badge: by.badge, tag: by.role } : null };
    });
}

function shapeTicket(t, { staff = false, viewer = null } = {}) {
  if (!t) return null;
  const last = db.prepare(`SELECT body, from_staff AS fromStaff FROM ticket_messages
    WHERE ticket_id = ? ${staff ? '' : 'AND internal = 0'} ORDER BY id DESC LIMIT 1`).get(t.id);
  return {
    id: t.id,
    subject: t.subject,
    category: t.category,
    status: t.status,
    priority: t.priority,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    closedAt: t.closed_at || null,
    closedBy: staff ? (t.closed_by || null) : null,
    seenByStaff: !!t.seen_by_staff && !(viewer && viewer.is_owner && t.seen_by_owner === 0),
    seenByUser: !!t.seen_by_user,
    from: { name: t.guest_name || 'Anonymous', contact: staff ? (t.contact || null) : null,
      // For staff: the account it was written from, with what that account has saved now.
      account: staff && t.account_id ? (() => {
        const a = db.prepare('SELECT username, email FROM students WHERE id = ?').get(t.account_id);
        return a ? { username: a.username, email: a.email } : null;
      })() : null },
    preview: last ? { text: last.body.slice(0, 90), fromStaff: !!last.fromStaff } : null,
    // Who is dealing with it. The person who wrote in sees the name and role too.
    takenBy: person(staffById(t.claimed_by)),
    ...(staff ? {
      helpers: helpersOf(t.id).map(person),
      canAnswer: mayAnswer(viewer, t),
      canTake: !!viewer && can(viewer, 'tickets.reply') && !t.claimed_by,
      canInvite: mayInvite(viewer, t),
      canRelease: !!viewer && !!t.claimed_by && (viewer.is_owner || t.claimed_by === viewer.staff_id || can(viewer, 'tickets.manage')),
    } : {}),
  };
}

/* ------------------------------ who answers ------------------------------
   A ticket is taken by one member of staff ("Take this ticket"). From then
   on only they answer it -- plus anybody they bring in, and the owner, who
   can always step in. Everybody with the permission can still read it. */
const presence = require('../presence');
const staffById = (id) => (id ? db.prepare('SELECT * FROM staff WHERE id = ?').get(id) : null);
/* Somebody on staff, as a ticket shows them. The tag beside their name is
   the capacity they answer in: Owner, Head Admin, Admin, Jr Admin, or Support
   for anybody holding a Support role with whatever else (titles.js). Those
   five are drawn lit; anybody holding none of them keeps their usual heading
   as a plain tag. */
function person(staff) {
  if (!staff) return null;
  const roles = A.rolesOfStaff(staff), v = A.staffViewer(staff);
  const badge = require('../titles').badgeOf(roles);
  return { id: staff.id, name: staff.name, role: badge ? badge.text : v.title, roleKey: v.title_key, badge: badge ? badge.kind : '',
    // For the card the person who wrote in can open: every role they hold, in its color, and what they say about themselves.
    roles: roles.filter((r) => r.key !== 'member').map((r) => ({ name: r.name, color: r.color || '' })), title: v.title, about: staff.about || '', statusLine: staff.status || '',
    roleKeys: roles.map((r) => r.key), color: v.color, avatar: A.avatarUrl(staff), status: presence.statusOf(`staff:${staff.id}`) };
}
const helpersOf = (ticketId) => db.prepare('SELECT staff_id FROM ticket_helpers WHERE ticket_id = ? ORDER BY created_at').all(ticketId).map((r) => staffById(r.staff_id)).filter((x) => x && !x.disabled);
const isHelper = (t, staffId) => !!db.prepare('SELECT 1 FROM ticket_helpers WHERE ticket_id = ? AND staff_id = ?').get(t.id, staffId);
/* May this viewer write in this ticket? */
function mayAnswer(user, t) {
  if (!user || !can(user, 'tickets.reply')) return false;
  if (can(user, 'tickets.reply_any')) return true;      // may write in any ticket, taken or not, without being brought in
  if (!t.claimed_by) return false;                       // nobody has taken it yet: take it first (the owner too)
  if (user.is_owner) return true;                        // once somebody has it, the owner can always step in
  return t.claimed_by === user.staff_id || isHelper(t, user.staff_id);
}
const mayInvite = (user, t) => !!user && !!t.claimed_by && (user.is_owner || t.claimed_by === user.staff_id);
/* Everybody who could be brought in: staff who may reply to tickets. */
const repliers = () => db.prepare('SELECT * FROM staff WHERE disabled = 0 ORDER BY name').all().filter((st) => can(A.staffViewer(st), 'tickets.reply'));

/* Notifications about tickets. They go out even when that person has the site
   open: a reply to your ticket is easy to miss in another section. */
const ownerWhos = () => db.prepare('SELECT id FROM staff WHERE locked = 1 AND disabled = 0').all().map((r) => `staff:${r.id}`);
const tell = (whos, message) => { try { require('../push').toPeople(whos.filter(Boolean), message, '', true); } catch { /* the inbox shows it */ } };
/* Unread, as this viewer sees it: for the owner a ticket is unread until the
   owner has opened it, whoever else already has. */
const unreadSql = (user) => (user && user.is_owner ? '(seen_by_staff = 0 OR seen_by_owner = 0)' : 'seen_by_staff = 0');

const findTicket = (id) => db.prepare('SELECT * FROM tickets WHERE id = ?').get(idOf(id));

/* A thread belongs to the browser that opened it. Clear your cookies and it
   is gone from your side, though staff still have it. */
/* Somebody signed in to an account also has every ticket that account
   opened, on any device, and keeps them when the cookie is gone. */
const accountOf = (req) => (req.user && req.user.student_id && !req.user.preview ? req.user.student_id : null);
const mine = (req, res, t) => !!t && ((!!t.session_hash && t.session_hash === A.threadKey(req, res)) || (!!t.account_id && t.account_id === accountOf(req)));

/* Writing to the staff follows the same door as the countdown: in public
   viewer mode anybody can, otherwise you type the password first. */
const canWriteIn = (req, res, next) => {
  if (req.user) return next();
  if (allSettings().site_mode === 'public') return next();
  res.status(401).json({ error: 'Type the password first, then you can write to the staff.' });
};

/* ========================= what the person writing sees ========================= */

router.get('/categories', canWriteIn, (req, res) => res.json({ categories: categories() }));

router.post('/tickets', canWriteIn, (req, res) => {
  const b = req.body || {};
  /* Somebody signed in to an account that already has a name or an email on
     it is not asked again: what the account says is used. */
  const account = req.user && req.user.student_id ? db.prepare('SELECT * FROM students WHERE id = ?').get(req.user.student_id) : null;
  /* Names are not kept on accounts any more: an account writes in under its
     username, staff under their staff name, and a guest under whatever they
     typed -- or "Anonymous", since the name is optional. */
  const name = req.user && req.user.staff_id ? clean(req.user.display_name, 60)
    : account ? clean(account.username, 60)
    : (clean(b.name, 60) || 'Anonymous');
  const contact = account && account.email ? account.email : clean(b.contact, 120);
  const subject = clean(b.subject, 120);
  const body = clean(b.body, 8000);
  const cats = categories();
  const category = cats.some((c) => c.key === b.category) ? b.category : cats[cats.length - 1].key;

  if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact)) {
    return res.status(400).json({ error: 'That does not look like an email address. Leave it empty if you would rather not give one.', field: 'contact' });
  }
  if (subject.length < 3) return res.status(400).json({ error: 'Give your message a subject.', field: 'subject' });
  if (body.length < 5) return res.status(400).json({ error: 'Write a bit more so we can actually help.', field: 'body' });

  /* Two limits. The first is per browser: five an hour. The second is per
     address, held in memory only, and is there because the first disappears
     the moment somebody stops sending the cookie. A whole school shares one
     address, so the second has to be loose (it was 8 an hour, which is one
     busy lunchtime). */
  const key = A.threadKey(req, res);
  const recent = db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE session_hash = ? AND created_at > ?')
    .get(key, new Date(Date.now() - 36e5).toISOString()).n;
  if (recent >= 5 || !A.allowWithin(`ticket:${A.clientKey(req)}`, 120, 60)) {
    return res.status(429).json({ error: 'You have sent a lot of messages in the last hour. Give it a bit.' });
  }

  const stamp = now();
  const create = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO tickets (session_hash, guest_name, contact, subject, category, status, priority, created_at, updated_at, seen_by_staff, seen_by_user, account_id, seen_by_owner)
      VALUES (?,?,?,?,?,'open','normal',?,?,0,1,?,0)`).run(key, name, contact, subject, category, stamp, stamp, account ? account.id : null);
    db.prepare('INSERT INTO ticket_messages (ticket_id, author, body, from_staff, created_at) VALUES (?,?,?,0,?)')
      .run(info.lastInsertRowid, name, body, stamp);
    return info.lastInsertRowid;
  });
  const id = create();
  /* The owner is told about every new ticket straight away. */
  tell(ownerWhos(), { title: `New support ticket: ${subject}`, body: `${name} · ${body.slice(0, 140)}`, url: '/staff#inbox', tag: `ticket-${id}` });

  res.status(201).json({ ticket: shapeTicket(findTicket(id)) });
});

router.get('/tickets', canWriteIn, (req, res) => {
  /* No cookie yet means no messages yet -- and no reason to hand out a cookie
     just because somebody opened the page. */
  const acct = accountOf(req);
  if (!A.hasThreadCookie(req) && !acct) return res.json({ tickets: [] });
  const key = A.hasThreadCookie(req) ? A.threadKey(req, res) : '-';
  const rows = db.prepare('SELECT * FROM tickets WHERE session_hash = ? OR (account_id IS NOT NULL AND account_id = ?) ORDER BY updated_at DESC LIMIT 100')
    .all(key, acct == null ? -1 : acct);
  res.json({ tickets: rows.map((t) => shapeTicket(t)) });
});

/* ?after=<message id> returns only what is new, which is what the open thread
   asks for every few seconds. */
router.get('/tickets/:id', canWriteIn, (req, res) => {
  const t = findTicket(req.params.id);
  if (!mine(req, res, t)) return res.status(404).json({ error: 'No such message.' });
  if (!req.user || !req.user.preview) db.prepare('UPDATE tickets SET seen_by_user = 1 WHERE id = ?').run(t.id);
  res.json({ ticket: shapeTicket(t), messages: messagesFor(t.id, { after: Math.max(0, idOf(req.query.after)) }) });
});

router.post('/tickets/:id/messages', canWriteIn, (req, res) => {
  const t = findTicket(req.params.id);
  if (!mine(req, res, t)) return res.status(404).json({ error: 'No such message.' });
  if (t.status === 'resolved') return res.status(409).json({ error: 'Staff closed this ticket. Open a new one if you need anything else.' });

  const body = clean((req.body || {}).body, 8000);
  if (!body) return res.status(400).json({ error: 'Write something first.' });
  if (!A.allowWithin(`reply:${t.session_hash}`, 30, 10)) {
    return res.status(429).json({ error: 'That is a lot of messages at once. Give it a minute.' });
  }

  const stamp = now();
  db.prepare('INSERT INTO ticket_messages (ticket_id, author, body, from_staff, created_at) VALUES (?,?,?,0,?)')
    .run(t.id, t.guest_name, body, stamp);
  db.prepare("UPDATE tickets SET updated_at = ?, seen_by_staff = 0, seen_by_owner = 0, status = 'open' WHERE id = ?").run(stamp, t.id);
  /* Whoever is dealing with it hears about the answer: the member of staff who
     took the ticket, and whoever replied last, however many others are in it. */
  const lastStaff = db.prepare("SELECT who FROM ticket_messages WHERE ticket_id = ? AND from_staff = 1 AND internal = 0 AND who <> '' ORDER BY id DESC LIMIT 1").get(t.id);
  tell([t.claimed_by ? `staff:${t.claimed_by}` : null, lastStaff ? lastStaff.who : null],
    { title: `${t.guest_name || 'Somebody'} replied: ${t.subject}`, body: body.slice(0, 160), url: '/staff#inbox', tag: `ticket-${t.id}` });

  res.status(201).json({ ticket: shapeTicket(findTicket(t.id)), messages: messagesFor(t.id) });
});

/* ================================ the staff inbox ================================ */

router.get('/inbox', A.requirePerm('tickets.view'), (req, res) => {
  const status = STATUSES.includes(req.query.status) ? req.query.status : null;
  const q = clean(req.query.q, 80);

  const where = [];
  const args = [];
  if (status) { where.push('t.status = ?'); args.push(status); }
  if (q) {
    where.push('(t.subject LIKE ? OR t.guest_name LIKE ? OR t.contact LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const sql = `SELECT t.* FROM tickets t ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY (t.status = 'resolved') ASC, t.seen_by_staff ASC,
             CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.updated_at DESC
    LIMIT 200`;

  const count = (clause) => db.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE ${clause}`).get().n;
  res.json({
    tickets: db.prepare(sql).all(...args).map((t) => shapeTicket(t, { staff: true, viewer: req.user })),
    categories: categories(),
    counts: {
      unread: count(unreadSql(req.user)),
      open: count("status = 'open'"),
      waiting: count("status = 'waiting'"),
      resolved: count("status = 'resolved'"),
    },
  });
});

router.get('/inbox/:id', A.requirePerm('tickets.view'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  if (!req.user.preview) db.prepare(`UPDATE tickets SET seen_by_staff = 1${req.user.is_owner ? ', seen_by_owner = 1' : ''} WHERE id = ?`).run(t.id);
  res.json({
    ticket: shapeTicket(findTicket(t.id), { staff: true, viewer: req.user }),
    messages: messagesFor(t.id, { staff: true, viewer: req.user, after: Math.max(0, idOf(req.query.after)) }),
  });
});

/* A reply goes to the person who wrote in. A note (`internal`) stays between
   staff: it is how two people talk a ticket over without the student seeing. */
router.post('/inbox/:id/messages', A.requirePerm('tickets.reply'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });

  if (!mayAnswer(req.user, t)) {
    return res.status(403).json({ error: t.claimed_by ? `${(staffById(t.claimed_by) || {}).name || 'Somebody else'} has taken this ticket. They can bring you in.` : 'Press “Take this ticket” first.' });
  }
  const b = req.body || {};
  const body = clean(b.body, 8000);
  if (!body) return res.status(400).json({ error: 'Write something first.' });
  const internal = !!b.internal;

  const stamp = now();
  db.prepare('INSERT INTO ticket_messages (ticket_id, author, body, from_staff, internal, created_at, who) VALUES (?,?,?,1,?,?,?)')
    .run(t.id, req.user.display_name, body, internal ? 1 : 0, stamp, req.user.who);

  if (internal) {
    db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(stamp, t.id);
    log(req.user, 'ticket.noted', `#${t.id} “${t.subject}”`, req);
  } else {
    const close = b.close && can(req.user, 'tickets.manage');
    db.prepare(`UPDATE tickets SET updated_at = ?, seen_by_user = 0, seen_by_staff = 1, status = ?,
                closed_at = ?, closed_by = ? WHERE id = ?`)
      .run(stamp, close ? 'resolved' : 'waiting', close ? stamp : null, close ? req.user.display_name : '', t.id);
    log(req.user, close ? 'ticket.closed' : 'ticket.replied', `#${t.id} “${t.subject}”${close ? ' — replied and closed' : ''}`, req);
    /* The person who wrote in hears about the answer on their devices (an
       account; a guest sees the number on Support when they come back). */
    if (t.account_id) {
      const acct = db.prepare('SELECT staff_id FROM students WHERE id = ?').get(t.account_id);
      if (acct) tell([acct.staff_id ? `staff:${acct.staff_id}` : `student:${t.account_id}`], { title: `Staff replied: ${t.subject}`, body: body.slice(0, 160), url: '/support', tag: `ticket-reply-${t.id}` });
    }
  }

  res.status(201).json({
    ticket: shapeTicket(findTicket(t.id), { staff: true, viewer: req.user }),
    messages: messagesFor(t.id, { staff: true, viewer: req.user }),
  });
});

/* Fix or take back one of your own replies. Only with the permission for it,
   and only your own -- nobody rewrites what somebody else said. */
const ownMessage = (req, res) => {
  const t = findTicket(req.params.id);
  const m = t && db.prepare('SELECT * FROM ticket_messages WHERE id = ? AND ticket_id = ?').get(idOf(req.params.mid), t.id);
  if (!m) { res.status(404).json({ error: 'No such message.' }); return null; }
  if (!m.from_staff || m.who !== req.user.who) { res.status(403).json({ error: 'You can only change your own messages.' }); return null; }
  return { t, m };
};
router.patch('/inbox/:id/messages/:mid', A.requirePerm('tickets.edit_own'), (req, res) => {
  const hit = ownMessage(req, res); if (!hit) return;
  const body = clean((req.body || {}).body, 8000);
  if (!body) return res.status(400).json({ error: 'Write something first.' });
  db.prepare('UPDATE ticket_messages SET body = ?, edited_at = ? WHERE id = ?').run(body, now(), hit.m.id);
  log(req.user, 'ticket.message_edited', `#${hit.t.id} “${hit.t.subject}” — edited their own message`, req);
  res.json({ messages: messagesFor(hit.t.id, { staff: true, viewer: req.user }) });
});
router.delete('/inbox/:id/messages/:mid', A.requirePerm('tickets.edit_own'), (req, res) => {
  const hit = ownMessage(req, res); if (!hit) return;
  db.prepare('DELETE FROM ticket_messages WHERE id = ?').run(hit.m.id);
  log(req.user, 'ticket.message_deleted', `#${hit.t.id} “${hit.t.subject}” — deleted their own message`, req);
  res.json({ messages: messagesFor(hit.t.id, { staff: true, viewer: req.user }) });
});

/* Take a ticket: from now on it is yours to answer. */
router.post('/inbox/:id/take', A.requirePerm('tickets.reply'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  if (!req.user.staff_id) return res.status(403).json({ error: 'Only staff can take a ticket.' });
  if (t.claimed_by && t.claimed_by !== req.user.staff_id) return res.status(409).json({ error: `${(staffById(t.claimed_by) || {}).name || 'Somebody'} has already taken it.` });
  db.prepare('UPDATE tickets SET claimed_by = ?, claimed_at = ? WHERE id = ?').run(req.user.staff_id, now(), t.id);
  log(req.user, 'ticket.taken', `#${t.id} “${t.subject}”`, req);
  res.json({ ticket: shapeTicket(findTicket(t.id), { staff: true, viewer: req.user }) });
});

/* Give it back, so somebody else can take it. */
router.post('/inbox/:id/release', A.requirePerm('tickets.reply'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  if (!t.claimed_by) return res.json({ ticket: shapeTicket(t, { staff: true, viewer: req.user }) });
  if (!(req.user.is_owner || t.claimed_by === req.user.staff_id || can(req.user, 'tickets.manage'))) return res.status(403).json({ error: 'Only whoever took it, or the owner, can give it back.' });
  db.prepare('UPDATE tickets SET claimed_by = NULL, claimed_at = NULL WHERE id = ?').run(t.id);
  db.prepare('DELETE FROM ticket_helpers WHERE ticket_id = ?').run(t.id);
  log(req.user, 'ticket.released', `#${t.id} “${t.subject}”`, req);
  res.json({ ticket: shapeTicket(findTicket(t.id), { staff: true, viewer: req.user }) });
});

/* Who could be brought in, with whether each is on the site right now. */
router.get('/inbox/:id/people', A.requirePerm('tickets.reply'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  const inAlready = new Set([t.claimed_by, ...helpersOf(t.id).map((h) => h.id)]);
  const list = repliers().filter((st) => !inAlready.has(st.id));
  const roles = new Map();
  for (const st of list) for (const r of A.rolesOfStaff(st)) roles.set(r.key, { key: r.key, name: r.name, color: r.color || '', count: (roles.get(r.key) ? roles.get(r.key).count : 0) + 1 });
  res.json({ people: list.map(person), roles: Array.from(roles.values()) });
});

/* Bring more staff in: named people, everybody with a role, or everybody who
   is on the site right now. Only people who may reply to tickets are added. */
router.post('/inbox/:id/invite', A.requirePerm('tickets.reply'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  if (!mayInvite(req.user, t)) return res.status(403).json({ error: t.claimed_by ? 'Only whoever took this ticket, or the owner, can bring others in.' : 'Take the ticket first.' });
  const b = req.body || {};
  const inAlready = new Set([t.claimed_by, ...helpersOf(t.id).map((h) => h.id)]);
  let pool = repliers().filter((st) => !inAlready.has(st.id));
  if (Array.isArray(b.staffIds)) { const ids = new Set(b.staffIds.map(Number)); pool = pool.filter((st) => ids.has(st.id)); }
  else if (typeof b.roleKey === 'string' && b.roleKey) pool = pool.filter((st) => A.rolesOfStaff(st).some((r) => r.key === b.roleKey));
  else if (b.online) pool = pool.filter((st) => presence.statusOf(`staff:${st.id}`) === 'online');
  else return res.status(400).json({ error: 'Choose who to bring in.' });
  if (!pool.length) return res.status(400).json({ error: b.online ? 'Nobody else who can reply is on the site right now.' : 'Nobody to add.' });
  const add = db.prepare('INSERT OR IGNORE INTO ticket_helpers (ticket_id, staff_id, added_by, created_at) VALUES (?,?,?,?)');
  for (const st of pool.slice(0, 50)) add.run(t.id, st.id, req.user.display_name, now());
  log(req.user, 'ticket.invited', `#${t.id} “${t.subject}” — brought in ${pool.map((st) => st.name).join(', ')}`, req);
  res.json({ ticket: shapeTicket(findTicket(t.id), { staff: true, viewer: req.user }), added: pool.map((st) => st.name) });
});
router.delete('/inbox/:id/helpers/:staffId', A.requirePerm('tickets.reply'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  const id = idOf(req.params.staffId);
  if (!(mayInvite(req.user, t) || id === req.user.staff_id)) return res.status(403).json({ error: 'Only whoever took this ticket, or the owner, can do that.' });
  db.prepare('DELETE FROM ticket_helpers WHERE ticket_id = ? AND staff_id = ?').run(t.id, id);
  res.json({ ticket: shapeTicket(findTicket(t.id), { staff: true, viewer: req.user }) });
});

router.patch('/inbox/:id', A.requirePerm('tickets.manage'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  const b = req.body || {};
  const stamp = now();
  const did = [];

  if (STATUSES.includes(b.status) && b.status !== t.status) {
    const closing = b.status === 'resolved';
    db.prepare('UPDATE tickets SET status = ?, closed_at = ?, closed_by = ?, seen_by_user = ? WHERE id = ?')
      .run(b.status, closing ? stamp : null, closing ? req.user.display_name : '', closing ? 0 : t.seen_by_user, t.id);
    did.push(closing ? 'closed' : t.status === 'resolved' ? 'reopened' : `marked ${b.status === 'open' ? 'open' : 'answered'}`);
  }
  if (PRIORITIES.includes(b.priority) && b.priority !== t.priority) {
    db.prepare('UPDATE tickets SET priority = ? WHERE id = ?').run(b.priority, t.id);
    did.push(`priority ${t.priority} → ${b.priority}`);
  }
  if (typeof b.category === 'string' && categories().some((c) => c.key === b.category) && b.category !== t.category) {
    db.prepare('UPDATE tickets SET category = ? WHERE id = ?').run(b.category, t.id);
    did.push(`about ${t.category} → ${b.category}`);
  }
  if (b.markUnread) { db.prepare('UPDATE tickets SET seen_by_staff = 0 WHERE id = ?').run(t.id); did.push('marked unread'); }

  if (did.length) {
    db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(stamp, t.id);
    const action = did[0] === 'closed' ? 'ticket.closed' : did[0] === 'reopened' ? 'ticket.reopened' : 'ticket.updated';
    log(req.user, action, `#${t.id} “${t.subject}” — ${did.join(', ')}`, req);
  }
  res.json({ ticket: shapeTicket(findTicket(t.id), { staff: true, viewer: req.user }) });
});

router.delete('/inbox/:id', A.requirePerm('tickets.manage'), (req, res) => {
  const t = findTicket(req.params.id);
  if (!t) return res.status(404).json({ error: 'No such message.' });
  db.prepare('DELETE FROM tickets WHERE id = ?').run(t.id);
  log(req.user, 'ticket.deleted', `#${t.id} “${t.subject}” from ${t.guest_name || 'Anonymous'}`, req);
  res.json({ ok: true });
});

/* The "About" list on the form. */
router.put('/categories', A.requirePerm('tickets.manage'), (req, res) => {
  const input = (req.body || {}).categories;
  if (!Array.isArray(input) || !input.length) return res.status(400).json({ error: 'Keep at least one choice.' });
  if (input.length > 20) return res.status(400).json({ error: 'That is more than 20 choices.' });

  const seen = new Set();
  const next = [];
  for (const raw of input) {
    const label = clean(raw && raw.label, 40);
    if (label.length < 2) return res.status(400).json({ error: 'Every choice needs a name.' });
    let key = clean(raw && raw.key, 24).toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!key) key = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'choice';
    while (seen.has(key)) key = `${key.slice(0, 21)}-${seen.size}`;
    seen.add(key);
    next.push({ key, label });
  }

  const before = categories().map((c) => c.label);
  setSetting('ticket_categories', next);
  const after = next.map((c) => c.label);
  const added = after.filter((l) => !before.includes(l));
  const removed = before.filter((l) => !after.includes(l));
  log(req.user, 'ticket.categories',
    [added.length ? `added ${added.join(', ')}` : '', removed.length ? `removed ${removed.join(', ')}` : ''].filter(Boolean).join('; ') || 'reordered', req);
  res.json({ categories: next });
});

module.exports = router;
