const express = require('express');
const { db, now, log, describeChanges, setSetting, getSetting, allSettings, generatePassword, PASSWORD_LENGTH, currentPassword, setPassword } = require('../db');
const A = require('../auth');
const G = require('../grants');
const { PERMISSIONS, sanitizePermissions, can } = require('../permissions');
const { normalizeSegments, normalizeLunches, listTemplates, getTemplate, listCalendar } = require('../schedule');
const { ACCESS_LEVELS } = require('../schedule-defaults');
const { CATALOG, DEFAULTS } = require('../words');
const presence = require('../presence');
const site = require('./site');

/* Anything that changes what students see on the countdown stamps this, and
   the top bar reads it back as "Updated ...". */
const touchSchedule = () => setSetting('schedule_updated_at', now());

const router = express.Router();
/* Allowed when the person has any one of these permissions. */
const anyPerm = (...perms) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (!perms.some((p) => can(req.user, p))) return res.status(403).json({ error: 'Your role does not allow that.' });
  next();
};
const bad = (res, msg, field) => res.status(400).json({ error: msg, field });
const clean = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const idOf = (v) => (/^\d{1,12}$/.test(String(v)) ? Number(v) : -1);
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const { outranks } = A;

const PERM_LABEL = Object.fromEntries(PERMISSIONS.map((p) => [p.key, p.label]));

/* ================================== roles ================================= */
/*
   Roles sit in an order, top to bottom, like the role list on a chat server.
   A role higher up outranks one lower down. Nobody types a rank: dragging a
   role to a new place is how the order changes (PUT /roles/order). The `rank`
   number still exists underneath, worked out from the position, because
   comparing two numbers is the simplest way to ask "who outranks whom".
*/

/* A role color: one hex code, or a fade of up to five: "#ff0000,#00ccff". */
/* As many colors as wanted, and how the fade moves (none, on hover, always). */
const COLOR_RE = { test: (v) => typeof v === 'string' && v.length <= 2100 && /^#[0-9a-fA-F]{6}(~\d{1,3}(\.\d)?)?(,#[0-9a-fA-F]{6}(~\d{1,3}(\.\d)?)?)*(\^\d{2,3})?(@(none|hover|always)(:(none|always))?(\/(vslow|slow|normal|fast|vfast))?(\+(wave|shine))?)?$/.test(v) };

const shapeRole = (r) => ({
  id: r.id, key: r.key, name: r.name, description: r.description, rank: r.rank,
  color: r.color || '',
  hoist: r.hoist !== 0, onLadder: r.on_ladder !== 0, displayUnder: r.display_under || '',
  system: !!r.system,
  permissions: r.key === 'owner' ? ['*'] : A.rolePermissions(r),
  staff: db.prepare('SELECT COUNT(*) AS n FROM staff_roles WHERE role_key = ?').get(r.key).n,
});

/* The Role ladder's categories: the owner's own headings ("Leadership",
   "Support"...), in the owner's order, and which role is under which. Only a
   way of grouping the list -- who outranks whom is still the order of the
   roles. With none made, the dashboard keeps its built-in headings. */
function ladderGroups() {
  const v = getSetting('ladder_groups', null) || {};
  const cats = (Array.isArray(v.cats) ? v.cats : []).filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string').map((c) => ({ id: c.id, name: c.name }));
  const ids = new Set(cats.map((c) => c.id));
  const of = {};
  for (const [k, id] of Object.entries(v.of && typeof v.of === 'object' ? v.of : {})) if (ids.has(id)) of[k] = id;
  return { cats, of };
}
const allRoles = () => { const g = ladderGroups(); return db.prepare('SELECT * FROM roles ORDER BY rank DESC, name').all().map((r) => ({ ...shapeRole(r), category: g.of[r.key] || '' })); };

/* Reading the roles: whoever edits them, or was given the Role Ladder to look at. */
router.get('/roles', (req, res, next) => (req.user && ['roles.view', 'roles.manage', 'roles.create', 'roles.delete', 'open.ladder', 'staff.roles', 'staff.temp'].some((p) => can(req.user, p)) ? next() : res.status(req.user ? 403 : 401).json({ error: 'Your role does not allow that.' })), (req, res) => {
  res.json({ roles: allRoles(), catalog: PERMISSIONS, categories: ladderGroups().cats });
});
/* Save the categories and what is in them: { cats: [{ id, name }], of: { roleKey: catId } }.
   A category with no id is new. One left out is deleted; its roles go back to no category. */
router.put('/ladder/categories', A.requirePerm('roles.manage'), (req, res) => {
  const b = req.body || {};
  const before = ladderGroups();
  const cats = [], seen = new Set();
  for (const c of Array.isArray(b.cats) ? b.cats.slice(0, 30) : []) {
    const name = String((c && c.name) || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) continue;
    let id = c && typeof c.id === 'string' && /^[a-z0-9]{4,16}$/.test(c.id) && !seen.has(c.id) ? c.id : '';
    if (!id) id = require('crypto').randomBytes(5).toString('hex');
    seen.add(id); cats.push({ id, name });
  }
  const keys = new Set(db.prepare("SELECT key FROM roles WHERE key <> 'member'").all().map((r) => r.key));
  const of = {};
  for (const [k, id] of Object.entries(b.of && typeof b.of === 'object' ? b.of : before.of)) if (keys.has(k) && seen.has(id)) of[k] = id;
  setSetting('ladder_groups', { cats, of });
  const was = new Map(before.cats.map((c) => [c.id, c.name])), did = [];
  for (const c of cats) { if (!was.has(c.id)) did.push(`added the category “${c.name}”`); else if (was.get(c.id) !== c.name) did.push(`renamed “${was.get(c.id)}” → “${c.name}”`); }
  for (const c of before.cats) if (!seen.has(c.id)) did.push(`deleted the category “${c.name}”`);
  if (!did.length && JSON.stringify(before) !== JSON.stringify({ cats, of })) did.push('rearranged the categories or moved roles between them');
  if (did.length) log(req.user, 'role.updated', `Role ladder — ${did.join('; ')}`, req);
  res.json({ roles: allRoles(), categories: cats });
});

router.post('/roles', A.requirePerm('roles.create'), (req, res) => {
  const b = req.body || {};
  const key = String(b.key || '').trim().toLowerCase();
  const name = clean(b.name, 40);

  if (!/^[a-z][a-z0-9_-]{1,23}$/.test(key)) return bad(res, 'Role IDs are lowercase letters, numbers, dash or underscore.', 'key');
  if (name.length < 2) return bad(res, 'Give the role a name.', 'name');
  if (db.prepare('SELECT 1 FROM roles WHERE key = ?').get(key)) return res.status(409).json({ error: 'A role with that name already exists. Call it something slightly different.', field: 'name' });
  if (db.prepare('SELECT COUNT(*) AS n FROM roles').get().n >= 60) return bad(res, 'Sixty roles is the limit.');
  const color = COLOR_RE.test(b.color || '') ? b.color.toLowerCase() : '';

  const perms = sanitizePermissions(b.permissions);
  if (!req.user.is_owner && perms.some((p) => !can(req.user, p))) {
    return res.status(403).json({ error: 'You can only grant permissions you hold yourself.' });
  }

  /* A new role starts at the bottom, just above Student -- below whoever made
     it -- and is dragged up from there. */
  const info = db.prepare('INSERT INTO roles (key, name, description, permissions, rank, system, color) VALUES (?,?,?,?,0,0,?)')
    .run(key, name, clean(b.description, 300), JSON.stringify(perms), color);
  if (b.hoist === false) db.prepare('UPDATE roles SET hoist = 0 WHERE id = ?').run(info.lastInsertRowid);
  A.renumberRoles();
  log(req.user, 'role.created', `${name} — ${perms.length ? perms.map((p) => PERM_LABEL[p]).join(', ') : 'no permissions'}`, req);
  res.status(201).json({ role: shapeRole(db.prepare('SELECT * FROM roles WHERE id = ?').get(info.lastInsertRowid)) });
});

/* The whole order, top to bottom, as a list of role keys. Owner and Student
   are not in it: one is always first and the other always last.

   Somebody who is not the owner can only shuffle the roles beneath their own
   top role. Everything at or above them has to stay exactly where it is, and
   nothing from below can be lifted past it. */
/* Fade presets: named fades kept to use on any role, shared by everybody who
   edits roles. Kept as a setting; the site's own few are drawn by the page. */
router.get('/fade-presets', anyPerm('roles.view', 'roles.manage', 'roles.create'), (req, res) => {
  res.json({ presets: getSetting('fade_presets', []) || [] });
});
router.put('/fade-presets', A.requirePerm('roles.manage'), (req, res) => {
  const list = Array.isArray((req.body || {}).presets) ? req.body.presets : [];
  const clean2 = list.slice(0, 100).map((p) => ({ id: String(p.id || '').replace(/[^\w-]/g, '').slice(0, 24) || Math.random().toString(36).slice(2, 10), name: String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 40), color: String(p.color || '').toLowerCase() }))
    .filter((p) => p.name && COLOR_RE.test(p.color) && p.color.includes(','));
  setSetting('fade_presets', clean2);
  log(req.user, 'role.updated', `fade presets — ${clean2.length} kept`, req);
  res.json({ presets: clean2 });
});

router.put('/roles/order', A.requirePerm('roles.manage'), (req, res) => {
  const order = Array.isArray((req.body || {}).order) ? req.body.order.map(String) : null;
  /* The owner may move the Owner role too (so roles can sit above it); anybody else orders the others. */
  const withOwner = !!(order && order.includes('owner'));
  if (withOwner && !req.user.is_owner) return res.status(403).json({ error: 'Only the owner can move the Owner role.' });
  const current = db.prepare(`SELECT key, name, rank FROM roles WHERE key <> 'member' ${withOwner ? '' : "AND key <> 'owner'"} ORDER BY rank DESC, id`).all();
  if (!order || order.length !== current.length || new Set(order).size !== order.length || !current.every((r) => order.includes(r.key))) {
    return bad(res, 'That is not the full list of roles. Reload and try again.');
  }

  if (!req.user.is_owner) {
    const fixed = current.filter((r) => r.rank >= req.user.role_rank).map((r) => r.key);
    if (fixed.some((key, i) => order[i] !== key)) {
      return res.status(403).json({ error: 'You can only rearrange the roles below your own.' });
    }
  }

  const before = current.map((r) => r.key).join();
  if (order.join() !== before) {
    db.transaction(() => A.renumberRoles(order))();
    const name = Object.fromEntries(current.map((r) => [r.key, r.name]));
    log(req.user, 'role.reordered', `top to bottom: ${order.map((k) => name[k]).join(', ')}`, req);
  }
  res.json({ roles: allRoles() });
});

/* The Role Ladder table lists the roles; taking one off the table (or putting
   it back) only changes the table. The role, its people and permissions stay. */
router.put('/roles/:key/ladder', A.requirePerm('roles.manage'), (req, res) => {
  const role = db.prepare('SELECT * FROM roles WHERE key = ?').get(req.params.key);
  if (!role) return res.status(404).json({ error: 'No such role.' });
  if (!outranks(req.user, role.rank) || (role.key === 'owner' && !req.user.is_owner)) return res.status(403).json({ error: 'That role is at or above your own level.' });
  const on = (req.body || {}).on ? 1 : 0;
  if (on !== (role.on_ladder === 0 ? 0 : 1)) {
    db.prepare('UPDATE roles SET on_ladder = ? WHERE id = ?').run(on, role.id);
    log(req.user, 'role.updated', `${role.name} — ${on ? 'put back on' : 'taken off'} the Role Ladder table (the role itself is unchanged)`, req);
  }
  res.json({ roles: allRoles() });
});

/* "Show under another role": this role's heading in the members list goes,
   smaller, under that role's heading. One level only: a role that is itself
   under another cannot have roles under it, and the other way round. */
function setDisplayUnder(req, role, want) {
  if (want === undefined) return null;
  const to = String(want || '');
  if (to === (role.display_under || '')) return null;
  if (to) {
    const parent = db.prepare('SELECT * FROM roles WHERE key = ?').get(to);
    if (!parent || parent.key === role.key || ['member', 'applicant'].includes(parent.key)) return 'Pick another role to show it under.';
    if (parent.display_under) return `${parent.name} is itself shown under another role. Pick a role that has its own heading.`;
    if (db.prepare('SELECT 1 FROM roles WHERE display_under = ?').get(role.key)) return `Other roles are shown under ${role.name}, so it cannot go under another role itself.`;
  }
  db.prepare('UPDATE roles SET display_under = ? WHERE id = ?').run(to, role.id);
  const parentName = to ? (db.prepare('SELECT name FROM roles WHERE key = ?').get(to) || {}).name : '';
  log(req.user, 'role.updated', `${role.name} — ${to ? `shown under ${parentName} in the members list` : 'shown with its own heading in the members list again'}`, req);
  return null;
}

router.patch('/roles/:key', A.requirePerm('roles.manage'), (req, res) => {
  const role = db.prepare('SELECT * FROM roles WHERE key = ?').get(req.params.key);
  if (!role) return res.status(404).json({ error: 'No such role.' });
  const b = req.body || {};

  /* The Owner role's permissions are fixed, but its color is the owner's to pick. */
  if (role.key === 'owner') {
    if (!req.user.is_owner) return res.status(403).json({ error: 'The Owner role is fixed.' });
    const color = b.color === '' || COLOR_RE.test(b.color || '') ? String(b.color).toLowerCase() : role.color;
    if (color !== role.color) {
      db.prepare('UPDATE roles SET color = ? WHERE id = ?').run(color, role.id);
      log(req.user, 'role.updated', `Owner — color: ${role.color || 'none'} → ${color || 'none'}`, req);
    }
    if (b.hoist !== undefined && (b.hoist ? 1 : 0) !== (role.hoist === 0 ? 0 : 1)) {
      db.prepare('UPDATE roles SET hoist = ? WHERE id = ?').run(b.hoist ? 1 : 0, role.id);
      log(req.user, 'role.updated', `Owner — ${b.hoist ? 'shown as its own group' : 'no longer shown as its own group'} in the members list`, req);
    }
    { const err = setDisplayUnder(req, role, b.displayUnder); if (err) return bad(res, err); }
    return res.json({ role: shapeRole(db.prepare('SELECT * FROM roles WHERE id = ?').get(role.id)) });
  }
  if (!outranks(req.user, role.rank)) return res.status(403).json({ error: 'That role is at or above your own level.' });
  { const err = setDisplayUnder(req, role, b.displayUnder); if (err) return bad(res, err); }

  /* Check everything before writing anything, so a save either lands whole or
     not at all. */
  const next = { name: role.name, description: role.description, color: role.color || '' };
  let perms = A.rolePermissions(role);
  const before = [...perms];

  if (typeof b.name === 'string') {
    if (b.name.trim().length < 2) return bad(res, 'Give the role a name.', 'name');
    next.name = clean(b.name, 40);
  }
  if (typeof b.description === 'string') next.description = clean(b.description, 300);
  if (b.color !== undefined) {
    if (b.color !== '' && !COLOR_RE.test(b.color || '')) return bad(res, 'That is not a color.', 'color');
    next.color = String(b.color).toLowerCase();
  }
  if (Array.isArray(b.permissions)) {
    perms = sanitizePermissions(b.permissions);
    const added = perms.filter((p) => !before.includes(p));
    if (!req.user.is_owner && added.some((p) => !can(req.user, p))) {
      return res.status(403).json({ error: 'You can only grant permissions you hold yourself.' });
    }
    if (role.key === 'member' && perms.length) return bad(res, 'The Student role is what the student password gets. It cannot hold staff permissions.');
    if (role.key === 'applicant' && perms.includes('staff.access')) return bad(res, 'The Applicant role is what the shared applicant password gets, so it cannot open the staff console. Give a real applicant a staff ID with another role instead.');
  }

  db.prepare('UPDATE roles SET name = ?, description = ?, color = ?, permissions = ? WHERE id = ?')
    .run(next.name, next.description, next.color, JSON.stringify(perms), role.id);
  const hoistWas = role.hoist === 0 ? 0 : 1, hoist = b.hoist === undefined ? hoistWas : (b.hoist ? 1 : 0);
  if (hoist !== hoistWas) db.prepare('UPDATE roles SET hoist = ? WHERE id = ?').run(hoist, role.id);

  const did = [];
  const basics = describeChanges({ ...role, color: role.color || '' }, next, { name: 'name', color: 'color', description: 'description' });
  if (basics) did.push(basics);
  const added = perms.filter((p) => !before.includes(p)).map((p) => PERM_LABEL[p] || p);
  const removed = before.filter((p) => !perms.includes(p)).map((p) => PERM_LABEL[p] || p);
  if (added.length) did.push(`can now: ${added.join(', ')}`);
  if (removed.length) did.push(`can no longer: ${removed.join(', ')}`);
  if (hoist !== hoistWas) did.push(hoist ? 'shown as its own group in the members list' : 'no longer shown as its own group in the members list');
  if (did.length) log(req.user, 'role.updated', `${role.name} — ${did.join('; ')}`, req);

  res.json({ role: shapeRole(db.prepare('SELECT * FROM roles WHERE id = ?').get(role.id)) });
});

router.delete('/roles/:key', A.requirePerm('roles.delete'), (req, res) => {
  const role = db.prepare('SELECT * FROM roles WHERE key = ?').get(req.params.key);
  if (!role) return res.status(404).json({ error: 'No such role.' });
  if (role.system) return res.status(403).json({ error: 'Built-in roles cannot be deleted.' });
  if (!outranks(req.user, role.rank)) return res.status(403).json({ error: 'That role is at or above your own level.' });

  /* Somebody who holds other roles as well simply loses this one. Somebody for
     whom it is their only role would be left with nothing, so that is refused. */
  const only = db.prepare(`SELECT COUNT(*) AS n FROM staff_roles a WHERE a.role_key = ?
    AND NOT EXISTS (SELECT 1 FROM staff_roles b WHERE b.staff_id = a.staff_id AND b.role_key <> a.role_key)`).get(role.key).n;
  if (only) return bad(res, `${only} ${only === 1 ? 'person has' : 'people have'} this as their only role. Give them another role first.`);

  db.transaction(() => {
    db.prepare('DELETE FROM staff_roles WHERE role_key = ?').run(role.key);
    db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
    db.prepare("DELETE FROM chat_members WHERE kind = 'role' AND ref = ?").run(role.key);
    A.renumberRoles();
  })();
  log(req.user, 'role.deleted', role.name, req);
  res.json({ ok: true });
});

/* ================================ staff IDs ================================ */
/*
   One per person. A staff ID is a name, an email, a role and a password the
   server makes up -- 50 characters, and nobody chooses their own. Like the
   shared passwords it is kept as typed, so whoever manages staff can read it
   out to its owner. You can only see or change a staff ID whose role ranks
   below your own.

   A LOCKED staff ID (the owner's own) is different: nobody can edit it, switch
   it off or delete it, and only an owner can see its password or give it a
   new one.
*/

/* The owner is above everybody, whatever roles they hold or how roles are ordered. */
const staffRank = (s) => { if (s.locked) return 1e6; const top = A.rolesOfStaff(s)[0]; return top ? top.rank : 0; };

function shapeStaff(s, actor, online) {
  const roles = A.rolesOfStaff(s);
  const top = roles[0] || null;
  const manageable = s.locked ? !!actor.is_owner : outranks(actor, top ? top.rank : 0);
  return {
    id: s.id, name: s.name, email: s.email,
    // Every role they hold, highest first; roleKey/roleName/color are the top one.
    roles: roles.map((r) => ({ key: r.key, name: r.name, color: r.color || '', rank: r.rank })),
    roleKey: top ? top.key : s.role_key, roleName: top ? top.name : s.role_key, color: A.staffViewer(s).color, title: A.staffViewer(s).title,
    disabled: !!s.disabled, hidden: !!s.hidden, noMembers: !!s.no_members, seeBefore: !!s.chat_see_before,
    suspendedUntil: A.isSuspended(s) ? s.suspended_until : null,
    strikes: (() => { try { return strikesOf(s.id); } catch { return []; } })(), strikeLimit: STRIKE_LIMIT,
    createdAt: s.created_at, createdBy: s.created_by,
    passwordSetAt: s.password_set_at,
    lastSigninAt: s.last_signin_at, lastSeenAt: s.last_seen_at,
    online: online.has(`staff:${s.id}`),
    presence: presence.statusOf(`staff:${s.id}`),   // 'online' | 'idle' | 'offline'
    avatar: A.avatarUrl(s), about: s.about || '', status: s.status || '',
    // The devices the site can send this person a notification on while they have it shut.
    devices: require('../push').devicesOf(`staff:${s.id}`),
    locked: !!s.locked,
    /* Secret roles: only for those allowed to see them (and the person themself). */
    secretRoles: (() => { const v = require('../secret-roles').visibleTo(actor, s.id); return v ? v.map(require('../secret-roles').shape) : undefined; })(),
    // The account this person signs in with.
    account: (db.prepare('SELECT username FROM students WHERE staff_id = ?').get(s.id) || {}).username || null,
    // Full staff management (the staff page) needs "Add and manage staff";
    // roles and temporary changes only need to outrank them (touchable).
    manageable: manageable && can(actor, 'staff.manage'),
    touchable: manageable,
    password: manageable && can(actor, 'staff.manage') ? s.password : null,
    // Temporary changes still in force: roles added or taken away, permissions given or taken away.
    temp: (() => { try { return db.prepare('SELECT id, kind, ref, until, by_name AS by FROM staff_temp WHERE staff_id = ? AND until > ? ORDER BY until').all(s.id, new Date().toISOString()); } catch { return []; } })(),
  };
}

const assignableRoles = (actor) =>
  db.prepare("SELECT key, name, rank, color FROM roles WHERE key NOT IN ('owner', 'member') ORDER BY rank DESC, name").all()
    .filter((r) => outranks(actor, r.rank));

/* The roles asked for on a staff ID -> role rows, or null after answering the
   request with what was wrong. `roleKey` (one role) is still understood. */
function readRoles(b, res, actor) {
  const asked = Array.isArray(b.roleKeys) ? b.roleKeys.map(String) : (b.roleKey ? [String(b.roleKey)] : []);
  const keys = Array.from(new Set(asked));
  if (!keys.length) { bad(res, 'Pick at least one role.', 'roleKeys'); return null; }
  if (keys.length > 12) { bad(res, 'Twelve roles on one person is the limit.', 'roleKeys'); return null; }
  const roles = [];
  for (const key of keys) {
    const role = A.roleByKey(key);
    if (!role || role.key === 'owner' || role.key === 'member') { bad(res, 'One of those is not a role you can hand out.', 'roleKeys'); return null; }
    if (!outranks(actor, role.rank)) { res.status(403).json({ error: 'You can only hand out roles below your own.' }); return null; }
    roles.push(role);
  }
  return roles.sort((x, y) => y.rank - x.rank);
}

function writeRoles(staffId, roles) {
  db.prepare('DELETE FROM staff_roles WHERE staff_id = ?').run(staffId);
  for (const r of roles) db.prepare('INSERT OR IGNORE INTO staff_roles (staff_id, role_key) VALUES (?,?)').run(staffId, r.key);
  db.prepare('UPDATE staff SET role_key = ? WHERE id = ?').run(roles[0].key, staffId);
}

function freshPassword(length = PASSWORD_LENGTH.staff) {
  for (let i = 0; i < 20; i++) {
    const password = generatePassword(length);
    if (password && !A.passwordTaken(password)) return password;
  }
  return null;
}

function readStaffBody(b, res, current = {}) {
  const out = {};
  if (b.name !== undefined || !current.id) {
    out.name = clean(b.name, 60);
    if (out.name.length < 2) { bad(res, 'Put their name.', 'name'); return null; }
  }
  if (b.email !== undefined) {
    out.email = clean(b.email, 120);
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(out.email)) { bad(res, 'That does not look like an email address.', 'email'); return null; }
  }
  return out;
}

router.get('/staff', (req, res, next) => {
  /* The staff list: anybody who may see or manage staff, or who has a person permission over somebody. */
  if (req.user && G.mine(req.user).length) return next();
  return anyPerm('staff.view', 'staff.manage', 'staff.roles', 'staff.temp', 'staff.suspend', 'staff.strike', 'staff.remove')(req, res, next);
}, (req, res) => {
  const online = presence.onlineWho();
  res.json({
    staff: db.prepare('SELECT * FROM staff ORDER BY disabled, name').all().map((s) => shapeStaff(s, req.user, online)),
    roles: assignableRoles(req.user),
  });
});

/* Staff are accounts that were given roles. This gives an account its first
   roles: it makes the staff row that holds them (and the profile, and the
   name the chat and logs use) and attaches the account to it. */
router.post('/staff', A.requirePerm('staff.manage'), (req, res) => {
  const b = req.body || {};
  const account = db.prepare('SELECT * FROM students WHERE id = ?').get(idOf(b.accountId));
  if (!account) return bad(res, 'Choose the account to give roles to. They need to have made one first.', 'accountId');
  if (account.disabled) return bad(res, 'That account is switched off.', 'accountId');
  if (account.staff_id && A.findStaff(account.staff_id)) return bad(res, 'That account already has roles. Change them on its row.', 'accountId');
  if (!clean(b.name, 60)) b.name = account.username;
  const data = readStaffBody(b, res);
  if (!data) return;
  const roles = readRoles(b, res, req.user);
  if (!roles) return;
  if (db.prepare('SELECT COUNT(*) AS n FROM staff').get().n >= 300) return bad(res, 'Three hundred people on staff is the limit.');

  const password = freshPassword();
  if (!password) return res.status(500).json({ error: 'Could not make a password. Try again.' });

  const id = db.transaction(() => {
    const info = db.prepare(`INSERT INTO staff (name, email, password, role_key, created_at, created_by, password_set_at)
                             VALUES (?,?,?,?,?,?,?)`)
      .run(data.name, data.email || '', password, roles[0].key, now(), req.user.display_name, now());
    writeRoles(info.lastInsertRowid, roles);
    require('./students').helpers.link(account.id, info.lastInsertRowid);
    /* Where the staff chats begin for them: nothing before now is unread or a
       ping for them, and they only read it if the box was ticked. */
    const newest = (db.prepare('SELECT MAX(id) AS n FROM chat_messages').get() || {}).n || 0;
    db.prepare('UPDATE staff SET chat_from_id = ?, chat_see_before = ? WHERE id = ?').run(newest, b.seeBefore ? 1 : 0, info.lastInsertRowid);
    return info.lastInsertRowid;
  })();
  log(req.user, 'staff.created', `${data.name} (account ${account.username}) — ${roles.map((r) => r.name).join(', ')}`, req);
  res.status(201).json({ staff: shapeStaff(A.findStaff(id), req.user, presence.onlineWho()) });
});

router.patch('/staff/:id', G.allowOn('edit'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.locked) return res.status(403).json({ error: 'This is the owner’s own profile. It cannot be edited or switched off.' });
  if (!req.granted && !outranks(req.user, staffRank(s))) return res.status(403).json({ error: 'That person is at or above your own level.' });

  const b = req.body || {};
  const data = readStaffBody(b, res, s);
  if (!data) return;
  const next = { name: s.name, email: s.email, disabled: s.disabled, ...data };
  if (b.disabled !== undefined) next.disabled = b.disabled ? 1 : 0;

  const had = A.rolesOfStaff(s);
  let roles = null;
  if (b.roleKeys !== undefined || b.roleKey !== undefined) {
    /* Through only on an "edit" person permission: roles need their own. */
    if (req.granted && !G.ACTIONS.roles.perms.some((p) => can(req.user, p)) && !G.has(req.user, 'roles', s.id)) return res.status(403).json({ error: 'You may edit this person, but not change their roles.' });
    roles = readRoles(b, res, req.user);
    if (!roles) return;
  }

  db.transaction(() => {
    db.prepare('UPDATE staff SET name = ?, email = ?, disabled = ? WHERE id = ?').run(next.name, next.email, next.disabled, s.id);
    if (roles) writeRoles(s.id, roles);
    if (next.disabled) db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(s.id);
    /* Reading older chat messages, switched on or off for this one person.
       Off means from this moment on: what is there now is hidden from them. */
    if (b.seeBefore !== undefined && !!b.seeBefore !== !!s.chat_see_before) {
      if (b.seeBefore) db.prepare('UPDATE staff SET chat_see_before = 1 WHERE id = ?').run(s.id);
      else db.prepare('UPDATE staff SET chat_see_before = 0, chat_from_id = ? WHERE id = ?').run((db.prepare('SELECT MAX(id) AS n FROM chat_messages').get() || {}).n || 0, s.id);
    }
  })();

  const did = [];
  if (b.seeBefore !== undefined && !!b.seeBefore !== !!s.chat_see_before) did.push(b.seeBefore ? 'can read chat messages from before they joined' : 'can no longer read earlier chat messages');
  const basics = describeChanges(s, next, { name: 'name', email: 'email' });
  if (basics) did.push(basics);
  let rolesChanged = false;
  if (roles) {
    const gained = roles.filter((r) => !had.some((h) => h.key === r.key)).map((r) => r.name);
    const lost = had.filter((h) => !roles.some((r) => r.key === h.key)).map((h) => h.name);
    if (gained.length) did.push(`given: ${gained.join(', ')}`);
    if (lost.length) did.push(`taken away: ${lost.join(', ')}`);
    rolesChanged = !!(gained.length || lost.length);
  }
  if (!!next.disabled !== !!s.disabled) did.push(next.disabled ? 'switched off — signed out everywhere' : 'switched back on');
  if (did.length) {
    const action = rolesChanged ? 'staff.role_changed' : !!next.disabled !== !!s.disabled ? (next.disabled ? 'staff.disabled' : 'staff.enabled') : 'staff.updated';
    log(req.user, action, `${s.name} — ${did.join('; ')}`, req);
  }
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});

/* Hidden staff are left out of the list of members at the side. The owner can
   hide anybody, themselves included; other managers only people below them. */
router.put('/staff/:id/hidden', A.requirePerm('staff.manage'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (!req.user.is_owner && (s.locked || !outranks(req.user, staffRank(s)))) return res.status(403).json({ error: 'That person is at or above your own level.' });
  const b = req.body || {};
  if (b.hidden !== undefined) {
    const hidden = b.hidden ? 1 : 0;
    if (hidden !== (s.hidden ? 1 : 0)) {
      db.prepare('UPDATE staff SET hidden = ? WHERE id = ?').run(hidden, s.id);
      log(req.user, 'staff.updated', `${s.name} — ${hidden ? 'hidden from the list of members' : 'shown in the list of members again'}`, req);
    }
  }
  if (b.noMembers !== undefined) {
    const off = b.noMembers ? 1 : 0;
    if (off !== (s.no_members ? 1 : 0)) {
      db.prepare('UPDATE staff SET no_members = ? WHERE id = ?').run(off, s.id);
      log(req.user, 'staff.updated', `${s.name} — ${off ? 'the list of members is hidden from them' : 'can see the list of members again'}`, req);
    }
  }
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});

/* Suspend: no staff access for a set time. They stay signed in to their
   account as an ordinary one, and their roles come back by themselves when
   the time is up. hours = 0 lifts it now. */
router.put('/staff/:id/suspend', G.allowOn('suspend'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.locked) return res.status(403).json({ error: 'The owner cannot be suspended.' });
  if (!req.granted && !outranks(req.user, staffRank(s))) return res.status(403).json({ error: 'That person is at or above your own level.' });
  const hours = Number((req.body || {}).hours);
  if (!Number.isFinite(hours) || hours < 0 || hours > 24 * 365) return bad(res, 'Choose how long, up to a year.');
  const until = hours ? new Date(Date.now() + hours * 36e5).toISOString() : null;
  const why = clean((req.body || {}).reason, 200);
  db.prepare('UPDATE staff SET suspended_until = ?, suspended_reason = ?, suspended_by = ?, suspended_at = ? WHERE id = ?').run(until, until ? why : '', until ? req.user.display_name : '', until ? now() : null, s.id);
  const span = hours >= 48 ? `${Math.round(hours / 24)} days` : hours === 24 ? '1 day' : `${hours} hour${hours === 1 ? '' : 's'}`;
  /* They are told, on their devices. */
  if (until) { try { require('../push').toPeople([`staff:${s.id}`], { title: `You are suspended from staff for ${span}`, body: why ? `Reason: ${why}` : 'Open the Staff tab to see until when.', url: '/staff', tag: `suspend-${s.id}` }, '', true); } catch { /* the Staff tab tells them */ } }
  log(req.user, 'staff.updated', until ? `${s.name} — suspended for ${span}${why ? ` (reason: ${why})` : ''}` : `${s.name} — suspension lifted`, req);
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});

/* ------------------------------- strikes -------------------------------
   A strike is a warning on record, with the reason and who gave it. The
   third one removes the person from staff: their roles go, their account
   stays as an ordinary one (exactly like Remove from staff). Strikes can be
   taken back. Only somebody who outranks the person can give or take one. */
const STRIKE_LIMIT = 3;
const strikesOf = (staffId) => db.prepare('SELECT id, reason, given_by AS givenBy, created_at AS createdAt FROM staff_strikes WHERE staff_id = ? ORDER BY id').all(staffId);
function removeFromStaff(s) {
  db.transaction(() => {
    /* They stay signed in to their account -- only the staff part goes.
       (This used to sign them out everywhere: their open staff page then sent
       them to sign in, and from there to a "no access" page.) A session that
       has no account behind it is ended. */
    db.prepare('UPDATE sessions SET staff_id = NULL WHERE staff_id = ? AND student_id IS NOT NULL').run(s.id);
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(s.id);
    db.prepare('DELETE FROM push_subs WHERE who = ?').run(`staff:${s.id}`);
    db.prepare("DELETE FROM chat_members WHERE kind = 'staff' AND ref = ?").run(String(s.id));
    db.prepare('UPDATE students SET staff_id = NULL WHERE staff_id = ?').run(s.id);
    db.prepare('DELETE FROM staff_strikes WHERE staff_id = ?').run(s.id);
    db.prepare('DELETE FROM staff WHERE id = ?').run(s.id);
  })();
}
router.post('/staff/:id/strikes', G.allowOn('strike'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.locked) return res.status(403).json({ error: 'The owner cannot be given a strike.' });
  if (!req.granted && !outranks(req.user, staffRank(s))) return res.status(403).json({ error: 'That person is at or above your own level.' });
  const reason = clean((req.body || {}).reason, 300);
  if (reason.length < 3) return bad(res, 'Write the reason for the strike.', 'reason');
  db.prepare('INSERT INTO staff_strikes (staff_id, reason, given_by, created_at) VALUES (?, ?, ?, ?)').run(s.id, reason, req.user.display_name, now());
  const count = strikesOf(s.id).length;
  log(req.user, 'staff.strike', `${s.name} — strike ${count} of ${STRIKE_LIMIT}: ${reason}`, req);
  /* They are told: a notification on their devices now (also if the site is
     open), and the staff console shows it until they acknowledge it. */
  try {
    require('../push').toPeople([`staff:${s.id}`], { title: count >= STRIKE_LIMIT ? `Strike ${count} of ${STRIKE_LIMIT}: you were removed from staff` : `You were given a strike (${count} of ${STRIKE_LIMIT})`,
      body: `Reason: ${reason}`, url: '/staff#home', tag: `strike-${s.id}-${count}` }, '', true);
  } catch { /* the console tells them too */ }
  if (count >= STRIKE_LIMIT) {
    const roles = A.rolesOfStaff(s).map((r) => r.name).join(', ');
    removeFromStaff(s);
    log(req.user, 'staff.deleted', `${s.name} (${roles}) — removed from staff on reaching ${STRIKE_LIMIT} strikes`, req);
    return res.json({ removed: true, count });
  }
  res.json({ removed: false, count, staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});
router.delete('/staff/:id/strikes/:strikeId', G.allowOn('strike'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (!req.granted && !outranks(req.user, staffRank(s))) return res.status(403).json({ error: 'That person is at or above your own level.' });
  const st = db.prepare('SELECT * FROM staff_strikes WHERE id = ? AND staff_id = ?').get(idOf(req.params.strikeId), s.id);
  if (!st) return res.status(404).json({ error: 'No such strike.' });
  db.prepare('DELETE FROM staff_strikes WHERE id = ?').run(st.id);
  log(req.user, 'staff.strike_removed', `${s.name} — a strike taken back (${st.reason})`, req);
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});

/* Staff Activity: for each member of staff, how much they did in the last 7
   and 30 days -- tickets replied to, tickets taken and closed, chat messages --
   and when they were last on. Counted from what is already recorded. */
router.get('/staff-activity', A.requirePerm('staff.manage'), (req, res) => {
  const since = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const n = (sql, ...a) => { try { return db.prepare(sql).get(...a).n; } catch { return 0; } };
  const online = presence.onlineWho();
  res.json({
    people: db.prepare('SELECT * FROM staff WHERE disabled = 0 ORDER BY name').all().map((s) => {
      const who = `staff:${s.id}`, v = A.staffViewer(s);
      const count = (days) => ({
        replies: n("SELECT COUNT(*) AS n FROM ticket_messages WHERE who = ? AND from_staff = 1 AND internal = 0 AND created_at >= ?", who, since(days)),
        taken: n("SELECT COUNT(*) AS n FROM audit WHERE action = 'ticket.taken' AND actor = ? AND created_at >= ?", s.name, since(days)),
        closed: n("SELECT COUNT(*) AS n FROM audit WHERE action = 'ticket.closed' AND actor = ? AND created_at >= ?", s.name, since(days)),
        messages: n('SELECT COUNT(*) AS n FROM chat_messages WHERE who = ? AND created_at >= ?', who, since(days)),
      });
      return { id: s.id, name: s.name, color: v.color, title: v.title, avatar: A.avatarUrl(s), presence: presence.statusOf(who), online: online.has(who),
               lastSeenAt: s.last_seen_at, week: count(7), month: count(30) };
    }),
  });
});

/* A new password for one staff ID. Whoever was signed in on it is signed out. */
router.post('/staff/:id/password', A.requirePerm('staff.manage'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.locked && !req.user.is_owner) return res.status(403).json({ error: 'Only an owner can change that password.' });
  if (!outranks(req.user, staffRank(s))) return res.status(403).json({ error: 'That person is at or above your own level.' });

  const password = freshPassword();
  if (!password) return res.status(500).json({ error: 'Could not make a password. Try again.' });
  db.prepare('UPDATE staff SET password = ?, password_set_at = ? WHERE id = ?').run(password, now(), s.id);
  /* Everybody on the old password is out -- except the person doing it, if
     this is their own ID, who would otherwise be thrown out mid-click. */
  db.prepare('DELETE FROM sessions WHERE staff_id = ? AND token_hash <> ?').run(s.id, req.session ? req.session.token_hash : '');
  log(req.user, 'staff.password', `${s.name} — new password, signed out everywhere`, req);
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});

/* "My staff ID": anybody signed in on a staff ID can see their own details and
   password, and roll themselves a new one. Nothing here takes an id from the
   request -- it is always the ID the session belongs to. */
const mine = (req, res) => {
  const s = req.user.staff_id ? A.findStaff(req.user.staff_id) : null;
  if (!s) { res.status(404).json({ error: 'You are not signed in as a member of staff.' }); return null; }
  return s;
};
const shapeMine = (s) => {
  const roles = A.rolesOfStaff(s);
  return {
    id: s.id, name: s.name, email: s.email, roleName: roles.map((r) => r.name).join(', ') || s.role_key,
    roles: roles.map((r) => ({ key: r.key, name: r.name, color: r.color || '' })),
    password: s.password, passwordSetAt: s.password_set_at, createdAt: s.created_at, createdBy: s.created_by,
    lastSigninAt: s.last_signin_at, locked: !!s.locked, canRename: !!s.locked,
    avatar: A.avatarUrl(s), about: s.about || '', status: s.status || '',
    devices: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE staff_id = ?').get(s.id).n,
  };
};

router.get('/my-staff-id', A.requirePerm('staff.access'), (req, res) => {
  const s = mine(req, res);
  if (s) res.json({ staff: shapeMine(s) });
});

/* ------------------------------- profiles --------------------------------
   A staff ID is also a profile. Its holder chooses the picture, the status
   line and the "about me"; the name stays with whoever manages the ID.

   A picture is stored in data/uploads/avatars/ under a random name and is
   only accepted if its first bytes say it is a real PNG, JPEG, GIF or WebP.
   The page shrinks it to a small square before sending it.
*/

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('../db');
const AVATARS = path.join(DATA_DIR, 'uploads', 'avatars');
/* A moving GIF may be up to 8 MB; any other picture 2 MB. */
const MAX_AVATAR = 8 * 1024 * 1024;
const MAX_STILL = 2 * 1024 * 1024;

function pictureType(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function dropAvatar(s) {
  if (s.avatar && /^[0-9a-f]{36}$/.test(s.avatar)) { try { fs.rmSync(path.join(AVATARS, s.avatar), { force: true }); } catch { /* gone */ } }
  db.prepare("UPDATE staff SET avatar = '', avatar_at = '' WHERE id = ?").run(s.id);
}

/* Anybody on staff can see a staff picture. */
router.get('/avatar/:id', (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Sign in first.' })), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  const full = s && /^[0-9a-f]{36}$/.test(s.avatar || '') ? path.join(AVATARS, s.avatar) : null;
  if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'No picture.' });
  const head = Buffer.alloc(16);
  const fd = fs.openSync(full, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  res.setHeader('Content-Type', pictureType(head) || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=604800');
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
});

router.post('/my-profile/avatar', A.requirePerm('staff.access'), express.raw({ type: () => true, limit: MAX_AVATAR }), (req, res) => {
  const s = mine(req, res);
  if (!s) return;
  if (!Buffer.isBuffer(req.body) || !req.body.length) return bad(res, 'No picture arrived.');
  if (!pictureType(req.body)) return bad(res, 'That is not a picture this site can show. Use a PNG, JPEG, GIF or WebP.');
  if (pictureType(req.body) !== 'image/gif' && req.body.length > MAX_STILL) return res.status(413).json({ error: 'That picture is bigger than 2 MB. (A GIF can be up to 8 MB.)' });
  if (!A.allowWithin(`avatar:${req.user.who}`, 10, 10)) return res.status(429).json({ error: 'You have changed your picture a lot. Wait a few minutes.' });
  dropAvatar(s);
  const stored = crypto.randomBytes(18).toString('hex');
  fs.mkdirSync(AVATARS, { recursive: true });
  fs.writeFileSync(path.join(AVATARS, stored), req.body);
  db.prepare('UPDATE staff SET avatar = ?, avatar_at = ? WHERE id = ?').run(stored, now(), s.id);
  log(req.user, 'staff.profile', `${s.name} — new profile picture`, req);
  res.json({ staff: shapeMine(A.findStaff(s.id)) });
});
router.use('/my-profile/avatar', (err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That picture is too big. A GIF can be up to 8 MB, any other picture 2 MB.' });
  next(err);
});

router.delete('/my-profile/avatar', A.requirePerm('staff.access'), (req, res) => {
  const s = mine(req, res);
  if (!s) return;
  if (s.avatar) { dropAvatar(s); log(req.user, 'staff.profile', `${s.name} — removed their profile picture`, req); }
  res.json({ staff: shapeMine(A.findStaff(s.id)) });
});

router.put('/my-profile', A.requirePerm('staff.access'), (req, res) => {
  const s = mine(req, res);
  if (!s) return;
  const about = clean(req.body.about, 300), status = clean(req.body.status, 80).replace(/\s+/g, ' ');
  const did = describeChanges({ about: s.about || '', status: s.status || '' }, { about, status }, { status: 'status', about: 'about me' });
  if (did) {
    db.prepare('UPDATE staff SET about = ?, status = ? WHERE id = ?').run(about, status, s.id);
    log(req.user, 'staff.profile', `${s.name} — ${did}`, req);
  }
  res.json({ staff: shapeMine(A.findStaff(s.id)) });
});

/* Whoever manages a staff ID can take its picture, status and about-me down. */
router.delete('/staff/:id/profile', A.requirePerm('staff.manage'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  const top = A.rolesOfStaff(s)[0] || null;
  if (s.locked ? !req.user.is_owner : !outranks(req.user, top ? top.rank : 0)) return res.status(403).json({ error: 'That person ranks at or above your own role.' });
  dropAvatar(s);
  db.prepare("UPDATE staff SET about = '', status = '' WHERE id = ?").run(s.id);
  log(req.user, 'staff.profile', `${s.name} — picture, status and about-me cleared`, req);
  res.json({ ok: true });
});

/* The sign-in code behind the barcode on My profile: twenty random digits.
   Asking for it with "fresh" makes a new one each time -- which is what the
   page does every time Show is pressed, unless "keep the same barcode" is
   ticked. A new code makes every earlier barcode useless. */
const SCAN_CODE = /^\d{20}$/;
const newScanCode = () => Array.from(crypto.randomBytes(20), (b) => b % 10).join('');
router.get('/my-staff-id/scan', A.requirePerm('staff.access'), (req, res) => {
  const s = mine(req, res);
  if (!s) return;
  let code = s.scan_code;
  if (!SCAN_CODE.test(code || '')) { code = newScanCode(); db.prepare('UPDATE staff SET scan_code = ? WHERE id = ?').run(code, s.id); }
  res.json({ code });
});
router.post('/my-staff-id/scan', A.requirePerm('staff.access'), (req, res) => {
  const s = mine(req, res);
  if (!s) return;
  const code = newScanCode();
  db.prepare('UPDATE staff SET scan_code = ? WHERE id = ?').run(code, s.id);
  db.prepare("UPDATE login_requests SET status = 'denied' WHERE staff_id = ? AND status = 'pending'").run(s.id);
  // A new one on every Show would fill the log; only a deliberate "New barcode" is written down.
  if (!(req.body || {}).quiet) log(req.user, 'staff.scan_code', `${s.name} — made a new sign-in barcode; the old one no longer works`, req);
  res.json({ code });
});

/* ------------------------------ permissions ------------------------------
   One place to see and change what every role and every person may do.

   A person's permissions are what their roles allow, plus anything given to
   them alone, minus anything taken from them alone. Somebody who is not the
   owner can only give what they hold themselves, and only to people ranked
   below them.
*/
const permList = (text) => { try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? sanitizePermissions(v) : []; } catch { return []; } };

router.get('/permissions', A.requirePerm('roles.manage'), (req, res) => {
  const roles = db.prepare("SELECT * FROM roles WHERE key <> 'member' ORDER BY rank DESC, name").all();
  res.json({
    catalog: PERMISSIONS,
    mine: req.user.is_owner ? PERMISSIONS.map((p) => p.key) : req.user.permissions,
    roles: roles.map((r) => ({
      key: r.key, name: r.name, color: r.color || '', owner: r.key === 'owner',
      permissions: r.key === 'owner' ? PERMISSIONS.map((p) => p.key) : A.rolePermissions(r),
      editable: r.key !== 'owner' && (req.user.is_owner || outranks(req.user, r.rank)),
      people: db.prepare('SELECT COUNT(*) AS n FROM staff_roles WHERE role_key = ?').get(r.key).n,
    })),
    staff: db.prepare('SELECT * FROM staff ORDER BY name').all().map((s) => {
      const v = A.staffViewer(s);
      const top = v.roles[0] || null;
      const fromRoles = Array.from(new Set(A.rolesOfStaff(s).flatMap((r) => A.rolePermissions(r))));
      return {
        id: s.id, name: s.name, avatar: A.avatarUrl(s), color: v.color, owner: v.is_owner, disabled: !!s.disabled,
        roles: v.roles, fromRoles: v.is_owner ? PERMISSIONS.map((p) => p.key) : fromRoles,
        allow: permList(s.perms_allow), deny: permList(s.perms_deny),
        editable: !v.is_owner && !s.locked && (req.user.is_owner || outranks(req.user, v.role_rank)) && s.id !== req.user.staff_id,
      };
    }),
  });
});

/* --------------------- one role at a time, and for a while ---------------------
   Give somebody a role or take one away (Staff Members, or by clicking their
   profile anywhere in the console), and temporary changes: a role or a
   permission added or taken away until a time, after which it goes back by
   itself. Only roles below your own, only people below you, and only
   permissions you hold yourself. */
function canTouch(req, res, s) {
  if (!s) { res.status(404).json({ error: 'No such member of staff.' }); return false; }
  /* The owner's own roles are theirs to change; nobody else can touch them. */
  if (s.locked || A.staffViewer(s).is_owner) {
    if (req.user.is_owner && req.user.staff_id === s.id) return true;
    res.status(403).json({ error: 'Only the owner can change the owner\u2019s roles.' }); return false;
  }
  if (!req.granted && !outranks(req.user, staffRank(s))) { res.status(403).json({ error: 'That person is at or above your own level.' }); return false; }
  return true;
}
router.post('/staff/:id/roles', G.allowOn('roles'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id)); if (!canTouch(req, res, s)) return;
  const role = A.roleByKey(String((req.body || {}).key || ''));
  const self = req.user.is_owner && req.user.staff_id === s.id;
  if (!role || role.key === 'member' || (role.key === 'owner' && !self)) return bad(res, 'That is not a role you can hand out.');
  if (!outranks(req.user, role.rank)) return res.status(403).json({ error: 'You can only hand out roles below your own.' });
  const held = db.prepare('SELECT role_key FROM staff_roles WHERE staff_id = ?').all(s.id).map((r) => r.role_key);
  if (!held.includes(role.key)) {
    if (held.length >= 12) return bad(res, 'Twelve roles on one person is the limit.');
    db.prepare('INSERT OR IGNORE INTO staff_roles (staff_id, role_key) VALUES (?,?)').run(s.id, role.key);
    const top = A.rolesOfStaff(A.findStaff(s.id))[0]; if (top) db.prepare('UPDATE staff SET role_key = ? WHERE id = ?').run(top.key, s.id);
    log(req.user, 'staff.role_changed', `${s.name} — given: ${role.name}`, req);
  }
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});
router.delete('/staff/:id/roles/:key', G.allowOn('roles'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id)); if (!canTouch(req, res, s)) return;
  const role = A.roleByKey(String(req.params.key));
  if (!role) return res.status(404).json({ error: 'No such role.' });
  if (!outranks(req.user, role.rank)) return res.status(403).json({ error: 'You can only take away roles below your own.' });
  const held = db.prepare('SELECT role_key FROM staff_roles WHERE staff_id = ?').all(s.id).map((r) => r.role_key);
  if (held.includes(role.key)) {
    const self = req.user.is_owner && req.user.staff_id === s.id;
    if (held.length === 1 && !self) return bad(res, 'That is their only role. To take it away, remove them from staff instead.');
    db.prepare('DELETE FROM staff_roles WHERE staff_id = ? AND role_key = ?').run(s.id, role.key);
    // The owner can be left with no roles at all: they are still the owner.
    const top = held.length > 1 ? A.rolesOfStaff(A.findStaff(s.id))[0] : null;
    db.prepare('UPDATE staff SET role_key = ? WHERE id = ?').run(top ? top.key : 'member', s.id);
    log(req.user, 'staff.role_changed', `${s.name} — taken away: ${role.name}`, req);
  }
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});

/* ------------------------------ secret roles ------------------------------
   Given and taken away by the owner, or by staff with "See and give secret
   roles" -- only roles below their own, only to people below them. The log
   line is seen only by those who can see secret roles. */
const secretAllowed = (req, res) => { if (require('../secret-roles').canSee(req.user)) return true; res.status(403).json({ error: 'You cannot do that.' }); return false; };
router.get('/staff/:id/secret-roles', (req, res) => {
  if (!secretAllowed(req, res)) return;
  const S = require('../secret-roles');
  const s = A.findStaff(idOf(req.params.id)); if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  const held = S.rolesOf(s.id);
  const open = (s.locked || A.staffViewer(s).is_owner) ? !!req.user.is_owner : (req.user.is_owner || outranks(req.user, staffRank(s)));
  const choices = open ? db.prepare("SELECT key, name, rank, color FROM roles WHERE key NOT IN ('owner', 'member', 'applicant') ORDER BY rank DESC, name").all()
    .filter((r) => (req.user.is_owner || outranks(req.user, r.rank)) && !held.some((h) => h.key === r.key)) : [];
  res.json({ held: held.map(S.shape), choices, canChange: open });
});
router.post('/staff/:id/secret-roles', (req, res) => {
  if (!secretAllowed(req, res)) return;
  const S = require('../secret-roles');
  const s = A.findStaff(idOf(req.params.id)); if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (!req.user.is_owner && (s.locked || !outranks(req.user, staffRank(s)))) return res.status(403).json({ error: 'That person is at or above your own level.' });
  const role = A.roleByKey(String((req.body || {}).key || ''));
  if (!role || ['owner', 'member', 'applicant'].includes(role.key)) return bad(res, 'That is not a role you can give.');
  if (!req.user.is_owner && !outranks(req.user, role.rank)) return res.status(403).json({ error: 'You can only give roles below your own.' });
  S.give(s.id, role.key, req.user.display_name);
  log(req.user, 'staff.secret_role', `${s.name} — secretly given: ${role.name}`, req);
  res.json({ held: S.rolesOf(s.id).map(S.shape) });
});
router.delete('/staff/:id/secret-roles/:key', (req, res) => {
  if (!secretAllowed(req, res)) return;
  const S = require('../secret-roles');
  const s = A.findStaff(idOf(req.params.id)); if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (!req.user.is_owner && (s.locked || !outranks(req.user, staffRank(s)))) return res.status(403).json({ error: 'That person is at or above your own level.' });
  const role = A.roleByKey(String(req.params.key));
  if (role && S.take(s.id, role.key)) log(req.user, 'staff.secret_role', `${s.name} — secret role taken away: ${role.name}`, req);
  res.json({ held: S.rolesOf(s.id).map(S.shape) });
});

const TEMP_KINDS = { role_add: 'role given', role_remove: 'role taken away', perm_allow: 'permission given', perm_deny: 'permission taken away' };
router.post('/staff/:id/temp', G.allowOn('temp'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id)); if (!canTouch(req, res, s)) return;
  const b = req.body || {};
  const kind = String(b.kind || ''), ref = String(b.ref || '');
  if (!TEMP_KINDS[kind]) return bad(res, 'Choose what to change.');
  const hours = Number(b.hours);
  if (!Number.isFinite(hours) || hours < 0.25 || hours > 24 * 365) return bad(res, 'Choose how long: from 15 minutes up to a year.');
  let label = ref;
  if (kind.startsWith('role_')) {
    const role = A.roleByKey(ref);
    if (!role || role.key === 'owner' || role.key === 'member') return bad(res, 'That is not a role you can change.');
    if (!outranks(req.user, role.rank)) return res.status(403).json({ error: 'Only roles below your own.' });
    label = role.name;
  } else {
    const p = PERMISSIONS.find((x) => x.key === ref);
    if (!p) return bad(res, 'No such permission.');
    if (!req.user.is_owner && !can(req.user, ref)) return res.status(403).json({ error: 'You can only give or take permissions you hold yourself.' });
    label = p.label;
  }
  const until = new Date(Date.now() + hours * 36e5).toISOString();
  db.prepare('INSERT INTO staff_temp (staff_id, kind, ref, until, by_name, created_at) VALUES (?,?,?,?,?,?)').run(s.id, kind, ref, until, req.user.display_name, now());
  const span = hours < 1 ? `${Math.round(hours * 60)} minutes` : hours < 48 ? `${+hours.toFixed(1)} hours` : `${Math.round(hours / 24)} days`;
  log(req.user, 'staff.temp', `${s.name} — ${TEMP_KINDS[kind]} for ${span}: ${label}`, req);
  res.status(201).json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});
router.delete('/staff/:id/temp/:tid', A.requirePerm('staff.temp'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id)); if (!canTouch(req, res, s)) return;
  const t = db.prepare('SELECT * FROM staff_temp WHERE id = ? AND staff_id = ?').get(idOf(req.params.tid), s.id);
  if (t) { db.prepare('DELETE FROM staff_temp WHERE id = ?').run(t.id); log(req.user, 'staff.temp', `${s.name} — ended early: ${TEMP_KINDS[t.kind] || t.kind} (${t.ref})`, req); }
  res.json({ staff: shapeStaff(A.findStaff(s.id), req.user, presence.onlineWho()) });
});

router.put('/staff/:id/permissions', A.requirePerm('roles.manage'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  const v = A.staffViewer(s);
  if (v.is_owner || s.locked) return res.status(403).json({ error: 'An owner already has every permission.' });
  if (s.id === req.user.staff_id) return res.status(403).json({ error: 'You cannot change your own permissions.' });
  if (!req.user.is_owner && !outranks(req.user, v.role_rank)) return res.status(403).json({ error: 'That person ranks at or above your own role.' });

  const allow = sanitizePermissions((req.body || {}).allow), deny = sanitizePermissions((req.body || {}).deny).filter((p) => !allow.includes(p));
  const hadAllow = permList(s.perms_allow), hadDeny = permList(s.perms_deny);
  const touched = [...allow.filter((p) => !hadAllow.includes(p)), ...hadAllow.filter((p) => !allow.includes(p)),
                   ...deny.filter((p) => !hadDeny.includes(p)), ...hadDeny.filter((p) => !deny.includes(p))];
  if (!req.user.is_owner && touched.some((p) => !can(req.user, p))) {
    return res.status(403).json({ error: 'You can only give or take permissions you hold yourself.' });
  }
  db.prepare('UPDATE staff SET perms_allow = ?, perms_deny = ? WHERE id = ?').run(JSON.stringify(allow), JSON.stringify(deny), s.id);
  const did = [];
  const gave = allow.filter((p) => !hadAllow.includes(p)), ungave = hadAllow.filter((p) => !allow.includes(p));
  const took = deny.filter((p) => !hadDeny.includes(p)), untook = hadDeny.filter((p) => !deny.includes(p));
  if (gave.length) did.push(`given: ${gave.map((p) => PERM_LABEL[p]).join(', ')}`);
  if (ungave.length) did.push(`no longer given: ${ungave.map((p) => PERM_LABEL[p]).join(', ')}`);
  if (took.length) did.push(`taken away: ${took.map((p) => PERM_LABEL[p]).join(', ')}`);
  if (untook.length) did.push(`no longer taken away: ${untook.map((p) => PERM_LABEL[p]).join(', ')}`);
  if (did.length) log(req.user, 'staff.permissions', `${s.name} — ${did.join('; ')}`, req);
  res.json({ ok: true, allow, deny });
});

/* The locked owner ID cannot be edited from Staff IDs by anybody. Its holder,
   and nobody else, can change the name and email on it here. Everybody else's
   name is set by whoever manages their staff ID. */
router.put('/my-staff-id', A.requireOwner, (req, res) => {
  const s = mine(req, res);
  if (!s) return;
  if (!s.locked) return res.status(403).json({ error: 'Your name is set by whoever manages the staff.' });
  const data = readStaffBody({ name: req.body.name, email: req.body.email === undefined ? s.email : req.body.email }, res, s);
  if (!data) return;
  const did = describeChanges({ name: s.name, email: s.email || '' }, { name: data.name, email: data.email || '' }, { name: 'name', email: 'email' });
  if (did) {
    db.prepare('UPDATE staff SET name = ?, email = ? WHERE id = ?').run(data.name, data.email || '', s.id);
    log(req.user, 'staff.updated', `${s.name} — their own: ${did}`, req);
  }
  res.json({ staff: shapeMine(A.findStaff(s.id)) });
});

router.post('/my-staff-id/password', A.requirePerm('staff.access'), (req, res) => {
  const s = mine(req, res);
  if (!s) return;
  const password = freshPassword();
  if (!password) return res.status(500).json({ error: 'Could not make a password. Try again.' });
  db.prepare('UPDATE staff SET password = ?, password_set_at = ? WHERE id = ?').run(password, now(), s.id);
  /* Their other devices stay signed in: nobody is signed out without pressing Log out. */
  log(req.user, 'staff.password', `${s.name} — their own new password; other devices stay signed in`, req);
  res.json({ staff: shapeMine(A.findStaff(s.id)) });
});

router.delete('/staff/:id', G.allowOn('remove'), (req, res) => {
  const s = A.findStaff(idOf(req.params.id));
  if (!s) return res.status(404).json({ error: 'No such member of staff.' });
  if (s.locked) return res.status(403).json({ error: 'This is the owner’s own profile. It cannot be removed.' });
  if (!req.granted && !outranks(req.user, staffRank(s))) return res.status(403).json({ error: 'That person is at or above your own level.' });

  const held = A.rolesOfStaff(s).map((r) => r.name).join(', ');
  removeFromStaff(s);   // the account stays, signed in, as an ordinary one with no roles
  log(req.user, 'staff.deleted', `${s.name} (${held})`, req);
  res.json({ ok: true });
});

/* ================================ schedule ================================ */

router.get('/templates', A.requirePerm('schedule.edit'), (req, res) => res.json({ templates: listTemplates() }));

/* "Block 2 08:26–09:11 → 08:30–09:15; added Lunch 11:00–11:30" */
function describeSegments(before, after) {
  const key = (s) => `${s.name}|${s.wave || ''}`;
  const span = (s) => `${s.start}–${s.end}`;
  const was = new Map(before.map((s) => [key(s), s]));
  const is = new Map(after.map((s) => [key(s), s]));
  const out = [];
  for (const s of after) {
    const old = was.get(key(s));
    if (!old) out.push(`added ${s.name} ${span(s)}`);
    else if (span(old) !== span(s)) out.push(`${s.name} ${span(old)} → ${span(s)}`);
    else if (old.kind !== s.kind) out.push(`${s.name} is now ${s.kind}`);
  }
  for (const s of before) if (!is.has(key(s))) out.push(`removed ${s.name} ${span(s)}`);
  return out;
}

router.put('/templates/:key', A.requirePerm('schedule.edit'), (req, res) => {
  const b = req.body || {};
  const key = String(req.params.key).trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{1,23}$/.test(key)) return bad(res, 'Day IDs are lowercase letters, numbers, dash or underscore.', 'key');

  let segments;
  try { segments = normalizeSegments(b.segments || []); }
  catch (e) { return bad(res, e.message, 'segments'); }

  const name = clean(b.name, 60);
  if (name.length < 2) return bad(res, 'Give the day a name.', 'name');
  const color = /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#8b5cf6';
  const subtitle = clean(b.subtitle, 80);
  const sort = Number.isInteger(Number(b.sort)) ? Number(b.sort) : 99;

  const old = getTemplate(key);
  db.prepare(`
    INSERT INTO templates (key, name, subtitle, color, sort, segments, updated_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET name=excluded.name, subtitle=excluded.subtitle, color=excluded.color,
      sort=excluded.sort, segments=excluded.segments, updated_at=excluded.updated_at`)
    .run(key, name, subtitle, color, sort, JSON.stringify(segments), now());

  touchSchedule();
  if (!old) {
    log(req.user, 'template.created', `${name} — ${segments.length} block${segments.length === 1 ? '' : 's'}`, req);
  } else {
    const did = [];
    const basics = describeChanges(old, { name, subtitle, color }, { name: 'name', subtitle: 'subtitle', color: 'color' });
    if (basics) did.push(basics);
    did.push(...describeSegments(old.segments, segments));
    log(req.user, 'template.saved', `${name} — ${did.length ? did.join('; ') : 'saved with no changes'}`, req);
  }
  res.json({ template: getTemplate(key), updatedAt: allSettings().schedule_updated_at });
});

/* The lunches on one day type. Saved on their own, so editing the bell times
   never touches them and editing them never touches the bell times. */
router.put('/templates/:key/lunches', A.requirePerm('schedule.edit'), (req, res) => {
  const tpl = getTemplate(req.params.key);
  if (!tpl) return res.status(404).json({ error: 'No such day type.' });

  let lunches;
  try { lunches = normalizeLunches((req.body || {}).lunches || []); }
  catch (e) { return bad(res, e.message, 'lunches'); }

  const span = (l) => `${l.start}–${l.end}`;
  const was = new Map(tpl.lunches.map((l) => [l.name, l]));
  const names = new Set(lunches.map((l) => l.name));
  const did = [];
  for (const l of lunches) {
    const old = was.get(l.name);
    if (!old) did.push(`added ${l.name} ${span(l)}`);
    else if (span(old) !== span(l)) did.push(`${l.name} ${span(old)} → ${span(l)}`);
  }
  for (const l of tpl.lunches) if (!names.has(l.name)) did.push(`removed ${l.name} ${span(l)}`);

  if (did.length) {
    db.prepare('UPDATE templates SET lunches = ?, updated_at = ? WHERE key = ?').run(JSON.stringify(lunches), now(), tpl.key);
    touchSchedule();
    log(req.user, 'template.lunches', `${tpl.name} — ${did.join('; ')}`, req);
  }
  res.json({ template: getTemplate(tpl.key) });
});

router.delete('/templates/:key', A.requirePerm('schedule.edit'), (req, res) => {
  const key = req.params.key;
  const tpl = getTemplate(key);
  if (!tpl) return res.status(404).json({ error: 'No such day type.' });

  const week = allSettings().week || [];
  if (week.includes(key)) return res.status(400).json({ error: 'That day type is still used by the weekly pattern.' });
  const used = db.prepare('SELECT COUNT(*) AS n FROM calendar WHERE template_key = ?').get(key).n;
  if (used) return res.status(400).json({ error: `That day type is still set on ${used} date${used === 1 ? '' : 's'}.` });

  db.prepare('DELETE FROM templates WHERE key = ?').run(key);
  touchSchedule();
  log(req.user, 'template.deleted', tpl.name, req);
  res.json({ ok: true });
});

/* ================================ calendar ================================ */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/* A real day, not just the right shape: 2026-02-31 is not a date. */
function isDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

router.get('/calendar', A.requirePerm('calendar.edit'), (req, res) => res.json({ calendar: listCalendar() }));

router.put('/calendar', A.requirePerm('calendar.edit'), (req, res) => {
  const entries = Array.isArray((req.body || {}).entries) ? req.body.entries : [];
  if (entries.length > 400) return bad(res, 'Too many dates at once.');

  const names = new Map(listTemplates().map((t) => [t.key, t.name]));
  names.set('none', 'No school');

  for (const e of entries) {
    if (!isObject(e) || !isDate(e.date)) return bad(res, `"${isObject(e) ? e.date : e}" is not a date in YYYY-MM-DD form.`);
    if (!names.has(e.templateKey)) return bad(res, `"${e.templateKey}" is not a day type.`);
  }

  const existing = new Map(listCalendar().map((c) => [c.date, c]));
  const upsert = db.prepare(`INSERT INTO calendar (date, template_key, note) VALUES (?,?,?)
    ON CONFLICT(date) DO UPDATE SET template_key = excluded.template_key, note = excluded.note`);
  const changes = [];
  db.transaction(() => {
    for (const e of entries) {
      const note = clean(e.note, 120);
      const old = existing.get(e.date);
      if (old && old.templateKey === e.templateKey && old.note === note) continue;
      upsert.run(e.date, e.templateKey, note);
      changes.push(`${e.date}: ${old ? (names.get(old.templateKey) || old.templateKey) : 'not set'} → ${names.get(e.templateKey)}${note ? ` (“${note}”)` : ''}`);
    }
  })();

  if (changes.length) {
    touchSchedule();
    const shown = changes.slice(0, 12).join('; ');
    log(req.user, 'calendar.updated', changes.length > 12 ? `${shown}; and ${changes.length - 12} more` : shown, req);
  }
  res.json({ calendar: listCalendar(), updatedAt: allSettings().schedule_updated_at });
});

router.delete('/calendar/:date', A.requirePerm('calendar.edit'), (req, res) => {
  if (!isDate(req.params.date)) return bad(res, 'Not a date.');
  const old = db.prepare('SELECT * FROM calendar WHERE date = ?').get(req.params.date);
  if (old) {
    db.prepare('DELETE FROM calendar WHERE date = ?').run(req.params.date);
    touchSchedule();
    const tpl = getTemplate(old.template_key);
    log(req.user, 'calendar.cleared', `${req.params.date} — was ${tpl ? tpl.name : old.template_key === 'none' ? 'No school' : old.template_key}, back to the weekly pattern`, req);
  }
  res.json({ calendar: listCalendar() });
});

/* ================================ settings ================================ */

const SETTING_LABELS = {
  school_name: 'school name', site_name: 'site name', tagline: 'sign-in line', support_blurb: 'support text',
  heads_up_minutes: 'heads-up bell', tardy_minutes: 'tardy warning', passing_minutes: 'passing time',
  week: 'weekly pattern', notice_seconds: 'notice wait', notice_title: 'notice heading', notice_body: 'notice text',
  doc_label: 'document button', doc_url: 'document link',
};

router.get('/settings', A.requirePerm('settings.edit'), (req, res) => res.json({ settings: allSettings() }));

/* Class names: which blocks students may put their own class name on. */
router.get('/class-slots', A.requirePerm('settings.edit'), (req, res) => {
  res.json({ slots: require('../schedule').classSlots() });
});
router.put('/class-slots', A.requirePerm('settings.edit'), (req, res) => {
  const b = req.body || {};
  const slot = require('../schedule').classSlots().find((x) => x.short === String(b.short));
  if (!slot) return res.status(404).json({ error: 'No block with that short name is on the bell times.' });
  const picked = { ...(allSettings().class_slots || {}) };
  picked[slot.short] = !!b.on;
  setSetting('class_slots', picked);
  setSetting('schedule_updated_at', now());
  log(req.user, 'settings.updated', `Class names — ${slot.name} (${slot.short}): ${b.on ? 'students can name it' : 'students can no longer name it'}`, req);
  res.json({ slots: require('../schedule').classSlots() });
});

router.put('/settings', A.requirePerm('settings.edit'), (req, res) => {
  const b = req.body || {};
  const known = new Set(listTemplates().map((t) => t.key));
  known.add('none');

  /* Everything is checked first and written afterwards, so one bad field
     cannot leave half a form saved. */
  const next = {};
  if (typeof b.school_name === 'string') next.school_name = clean(b.school_name, 80) || 'Your High School';
  if (typeof b.site_name === 'string') next.site_name = clean(b.site_name, 40) || 'Bell';
  if (typeof b.tagline === 'string') next.tagline = clean(b.tagline, 140);
  if (typeof b.support_blurb === 'string') next.support_blurb = clean(b.support_blurb, 300);

  for (const [key, max] of [['heads_up_minutes', 60], ['tardy_minutes', 30], ['passing_minutes', 60], ['notice_seconds', 60]]) {
    if (b[key] === undefined) continue;
    const n = Number(b[key]);
    if (!Number.isInteger(n) || n < 0 || n > max) return bad(res, `${SETTING_LABELS[key]} must be a whole number between 0 and ${max}.`, key);
    next[key] = n;
  }

  if (b.week !== undefined) {
    if (!Array.isArray(b.week) || b.week.length !== 7) return bad(res, 'The weekly pattern needs all seven days.', 'week');
    for (const k of b.week) if (!known.has(k)) return bad(res, `"${k}" is not a day type.`, 'week');
    next.week = b.week;
  }

  if (typeof b.notice_title === 'string') next.notice_title = clean(b.notice_title, 80);
  if (typeof b.notice_body === 'string') next.notice_body = clean(b.notice_body, 1200);
  if (typeof b.doc_label === 'string') next.doc_label = clean(b.doc_label, 24) || 'Info';
  if (typeof b.doc_url === 'string') {
    const url = b.doc_url.trim();
    if (url && !/^https?:\/\//i.test(url)) return bad(res, 'The link has to start with http:// or https://', 'doc_url');
    next.doc_url = url.slice(0, 500);
  }

  const before = allSettings();
  const what = describeChanges(before, next, SETTING_LABELS);
  if (what) {
    db.transaction(() => { for (const [k, v] of Object.entries(next)) setSetting(k, v); })();
    touchSchedule();
    log(req.user, 'settings.updated', what, req);
  }
  res.json({ settings: allSettings() });
});

/* ============================= role passwords ============================= */
/*
   The two shared passwords: student and applicant. They are meant to be read
   out, so they are stored as typed rather than hashed -- a password nobody can
   look up is no use to the person who has to hand it out. Only
   'passwords.manage' can see them and every change is logged.

   There are no shared admin or owner passwords, and no record of the old ones.
*/

router.get('/passwords', A.requirePerm('passwords.manage'), (req, res) => {
  const current = ACCESS_LEVELS.map((level) => {
    const row = currentPassword(level);
    return {
      level,
      password: row ? row.password : null,
      setBy: row ? row.set_by : null,
      setAt: row ? row.set_at : null,
      editable: true,
      sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE access_level = ? AND staff_id IS NULL').get(level).n,
    };
  });

  const history = db.prepare(`
    SELECT level, password, set_by AS setBy, set_at AS setAt, retired_at AS retiredAt
    FROM password_history WHERE retired_at IS NOT NULL ORDER BY retired_at DESC LIMIT 200`).all()
    .filter((h) => ACCESS_LEVELS.includes(h.level));

  res.json({ current, history });
});

// A candidate the console can show before anyone commits to it.
router.get('/passwords/suggest', A.requirePerm('passwords.manage'), (req, res) => {
  const password = generatePassword(PASSWORD_LENGTH[req.query.level] || PASSWORD_LENGTH.staff);
  if (!password) return res.status(500).json({ error: 'Could not generate a password. Try again.' });
  res.json({ password });
});

router.put('/passwords/:level', A.requirePerm('passwords.manage'), (req, res) => {
  const level = req.params.level;
  if (!ACCESS_LEVELS.includes(level)) return res.status(404).json({ error: 'No such password.' });

  const b = req.body || {};
  const password = b.generate ? generatePassword(PASSWORD_LENGTH[level]) : (typeof b.password === 'string' ? b.password : '');

  if (!password) return bad(res, 'Enter a password.', 'password');
  if (password.length < 8) return bad(res, 'Use at least 8 characters.', 'password');
  if (password.length > 200) return bad(res, 'That is too long.', 'password');
  if (/\s/.test(password)) return bad(res, 'No spaces — people have to type this.', 'password');

  // Two doors sharing a password would make one of them unreachable.
  const clash = A.passwordTaken(password, { exceptLevel: level });
  if (clash) return bad(res, `That is already ${clash}.`, 'password');

  const saved = setPassword(level, password, req.user.display_name);
  /* Anyone holding the old password is out immediately -- except the person
     who just changed it, who would otherwise be thrown out mid-click. */
  const signedOut = db.prepare('DELETE FROM sessions WHERE access_level = ? AND staff_id IS NULL AND token_hash <> ?')
    .run(level, req.session ? req.session.token_hash : '').changes;

  log(req.user, 'password.changed', `${level} password — ${signedOut} session${signedOut === 1 ? '' : 's'} signed out`, req);
  res.json({ level, password: saved.password, setBy: saved.set_by, setAt: saved.set_at });
});

/* =============================== site mode =============================== */

const MODE_NAME = { public: 'Open', normal: 'Accounts only', construction: 'Under construction' };

router.get('/site-mode', A.requirePerm('site.mode'), (req, res) => {
  const s = allSettings();
  res.json({ mode: s.site_mode, note: s.construction_note, constructionFor: require('../watch').constructionFor() });
});

router.put('/site-mode', A.requirePerm('site.mode'), (req, res) => {
  const b = req.body || {};
  const s = allSettings();
  if (b.mode !== undefined && !MODE_NAME[b.mode]) return bad(res, 'Pick a mode that exists.', 'mode');

  if (b.mode !== undefined && b.mode !== s.site_mode) {
    setSetting('site_mode', b.mode);
    log(req.user, 'site.mode', `${MODE_NAME[s.site_mode] || s.site_mode} → ${MODE_NAME[b.mode]}`, req);
  }
  if (typeof b.note === 'string') {
    const note = clean(b.note, 400);
    if (note !== s.construction_note) {
      setSetting('construction_note', note);
      log(req.user, 'site.note', describeChanges(s, { construction_note: note }, { construction_note: '“back shortly” message' }), req);
    }
  }
  /* Who gets the "back shortly" page while it is under construction. */
  if (Array.isArray(b.constructionFor)) {
    const W = require('../watch');
    const list = W.AUDIENCES.filter((x) => b.constructionFor.includes(x));
    if (!list.length) return bad(res, 'Tick at least one group, or switch the site to Open instead.');
    const before = W.constructionFor();
    if (JSON.stringify(before) !== JSON.stringify(list)) {
      setSetting('construction_for', list);
      const say = { guests: 'guests', students: 'signed-in students', staff: 'staff' };
      log(req.user, 'site.mode', `under construction now for: ${list.map((x) => say[x]).join(', ')}`, req);
    }
  }
  const after = allSettings();
  res.json({ mode: after.site_mode, note: after.construction_note, constructionFor: require('../watch').constructionFor() });
});

/* =========================== update notice pop-up ========================== */
/* A staff member writes a short list of "what's new" for guests and another
   for signed-in people, and sends it. Every page in that audience shows it
   once as a pop-up and refreshes when the person closes it. Stored as one
   settings blob: { guest: {...}, signed: {...} }, each with its own id so
   sending to one audience does not re-show the other. */

const readNotice = () => { try { return JSON.parse(allSettings().whatsnew || '{}') || {}; } catch { return {}; } };
const AUDIENCES = ['guest', 'signed', 'test'];
const WHO = { guest: 'guests', signed: 'signed-in people', test: 'the test group' };

/* Tidy what the composer sent into the stored shape, dropping blank lines. */
function cleanNotice(b) {
  const raw = (Array.isArray(b.boxes) ? b.boxes : []).slice(0, 12).map((box) => ({
    title: clean(box && box.title, 120),
    items: (Array.isArray(box && box.items) ? box.items : []).map((i) => clean(i, 300)).filter(Boolean).slice(0, 40),
  })).filter((box) => box.title || box.items.length);
  /* Bullet points with no box title all belong together: the title-less boxes
     are merged into a single box, kept where the first one was. */
  const boxes = []; let bucket = null;
  for (const box of raw) {
    if (box.title) { boxes.push(box); continue; }
    if (!bucket) { bucket = { title: '', items: [] }; boxes.push(bucket); }
    bucket.items = bucket.items.concat(box.items).slice(0, 40);
  }
  return { title: clean(b.title, 140), text: clean(b.text, 2000), boxes };
}
const isEmpty = (c) => !c || (!c.title && !c.text && !(c.boxes || []).length);
const seenCount = (audience, id) => { try { return db.prepare('SELECT COUNT(*) AS n FROM notice_seen WHERE notice_key = ?').get(`${audience}:${id}`).n; } catch { return 0; } };

/* What the composer needs: each audience's saved draft and sent (live) notice
   with how many have seen it, the test group, and the staff it can be sent to. */
router.get('/notice', A.requirePerm('notice.send'), (req, res) => {
  const store = readNotice();
  const out = {};
  for (const a of AUDIENCES) {
    const n = store[a] || {};
    const live = n.live && n.live.id ? { ...n.live, seen: seenCount(a, n.live.id) } : null;
    /* Earlier notices for this audience, newest first, each with how many saw it. */
    const history = (Array.isArray(n.history) ? n.history : []).map((h) => ({ ...h, seen: seenCount(a, h.id) }));
    out[a] = { draft: n.draft || null, live, history, ...(a === 'test' ? { targets: Array.isArray(n.targets) ? n.targets : [] } : {}) };
  }
  const staff = db.prepare('SELECT id, name FROM staff WHERE locked = 0 AND disabled = 0 ORDER BY name').all();
  /* Everybody with an account, to pick certain people for the signed-in notice. */
  const people = db.prepare('SELECT s.id, s.username, s.staff_id AS staffId, st.name AS staffName FROM students s LEFT JOIN staff st ON st.id = s.staff_id WHERE s.disabled = 0 AND s.is_test = 0 ORDER BY s.username_key LIMIT 3000').all()
    .map((p) => ({ who: p.staffId ? `staff:${p.staffId}` : `student:${p.id}`, name: p.staffName || p.username, sub: p.staffId ? `@${p.username} · staff` : `@${p.username}` }));
  res.json({ notice: out, staff, people });
});

/* Save a draft (nobody sees it yet). For the test audience it also keeps which
   staff were chosen. */
router.post('/notice/save', A.requirePerm('notice.send'), (req, res) => {
  const b = req.body || {};
  if (!AUDIENCES.includes(b.audience)) return bad(res, 'Pick an audience.', 'audience');
  const store = readNotice();
  const n = store[b.audience] || {};
  n.draft = cleanNotice(b);
  if (b.audience === 'test') n.targets = (Array.isArray(b.targets) ? b.targets : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 200);
  /* Signed in: which groups, and which people besides. */
  if (b.audience === 'signed' && b.who) {
    const groups = (Array.isArray(b.who.groups) ? b.who.groups : []).filter((g) => ['students', 'staff'].includes(g));
    const people = Array.from(new Set((Array.isArray(b.who.people) ? b.who.people : []).map(String).filter((x) => /^(staff|student):\d+$/.test(x)))).slice(0, 500);
    if (!groups.length && !people.length) return bad(res, 'Choose who will see it: students, staff, or certain people.', 'who');
    n.draft.who = { groups, people };
  }
  store[b.audience] = n;
  setSetting('whatsnew', JSON.stringify(store));
  log(req.user, 'site.notice', `saved a draft update notice for ${WHO[b.audience]}`, req);
  res.json({ ok: true });
});

/* Send the saved draft: it becomes the live notice (new id, so it shows again
   even if something like it went out before), and the draft is cleared. */
router.post('/notice/send', A.requirePerm('notice.send'), (req, res) => {
  const b = req.body || {};
  if (!AUDIENCES.includes(b.audience)) return bad(res, 'Pick an audience.', 'audience');
  const store = readNotice();
  const n = store[b.audience] || {};
  if (isEmpty(n.draft)) return bad(res, 'Save something first — there is no draft to send.', 'draft');
  if (b.audience === 'test' && !(n.targets || []).length) return bad(res, 'Choose at least one staff member to test with (you always see it).', 'targets');

  const prevId = (n.live && Number(n.live.id)) || 0;
  /* What was showing until now goes into the history (the last 30 for each audience), with when it stopped. */
  if (n.live && n.live.id) n.history = [{ ...n.live, endedAt: now(), by: n.live.by || '' }].concat(Array.isArray(n.history) ? n.history : []).slice(0, 30);
  n.live = { ...n.draft, id: prevId + 1, at: now(), by: req.user.display_name || '' };
  n.draft = null;
  store[b.audience] = n;
  setSetting('whatsnew', JSON.stringify(store));

  const items = (n.live.boxes || []).reduce((a, x) => a + (x.items || []).length, 0);
  const whoSaid = n.live.who ? ` (${[...(n.live.who.groups || []), ...((n.live.who.people || []).length ? [`${n.live.who.people.length} chosen ${n.live.who.people.length === 1 ? 'person' : 'people'}`] : [])].join(', ')})` : '';
  log(req.user, 'site.notice', `sent an update notice to ${WHO[b.audience]}${whoSaid}${items ? ` (${items} item${items === 1 ? '' : 's'})` : ''}`, req);
  res.json({ ok: true });
});

/* Stop showing the live notice (and drop any draft) for one audience. */
router.post('/notice/clear', A.requirePerm('notice.send'), (req, res) => {
  const b = req.body || {};
  if (!AUDIENCES.includes(b.audience)) return bad(res, 'Pick an audience.', 'audience');
  const store = readNotice();
  const n = store[b.audience] || {};
  if (n.live && n.live.id) n.history = [{ ...n.live, endedAt: now(), stopped: true }].concat(Array.isArray(n.history) ? n.history : []).slice(0, 30);
  n.live = null; n.draft = null;
  store[b.audience] = n;
  setSetting('whatsnew', JSON.stringify(store));
  log(req.user, 'site.notice', `cleared the update notice for ${WHO[b.audience]}`, req);
  res.json({ ok: true });
});

/* =========================== person permissions =========================== */
/* Owner only: one member of staff may do one thing to certain others (src/grants.js). */
router.get('/grants', A.requireOwner, (req, res) => {
  const staff = db.prepare('SELECT id, name, locked FROM staff WHERE disabled = 0 ORDER BY name').all().map((x) => ({ id: x.id, name: x.name, owner: !!x.locked, color: A.staffViewer(A.findStaff(x.id)).color }));
  const rows = db.prepare('SELECT actor_id AS actor, action, target_id AS target, created_by AS by, created_at AS at FROM staff_grants ORDER BY actor_id, action').all();
  res.json({ actions: Object.entries(G.ACTIONS).map(([key, a]) => ({ key, label: a.label })), staff, grants: rows });
});
router.post('/grants', A.requireOwner, (req, res) => {
  const b = req.body || {};
  const actor = A.findStaff(idOf(b.actor));
  if (!actor || actor.locked) return bad(res, 'Choose who gets the permission (not the owner: they can do everything already).');
  const actions = (Array.isArray(b.actions) ? b.actions : []).filter((a) => G.ACTIONS[a]);
  const targets = (Array.isArray(b.targets) ? b.targets : []).map(Number).map((id) => A.findStaff(id)).filter((t) => t && !t.locked && t.id !== actor.id);
  if (!actions.length) return bad(res, 'Choose what they may do.');
  if (!targets.length) return bad(res, 'Choose who they may do it to (not themselves, and not the owner).');
  const add = db.prepare('INSERT OR IGNORE INTO staff_grants (actor_id, action, target_id, created_by, created_at) VALUES (?,?,?,?,?)');
  db.transaction(() => { for (const a of actions) for (const t of targets) add.run(actor.id, a, t.id, req.user.display_name, now()); })();
  log(req.user, 'staff.grant', `${actor.name} may now ${actions.map((a) => G.ACTIONS[a].label.toLowerCase()).join('; ')} — for ${targets.map((t) => t.name).join(', ')}`, req);
  res.json({ ok: true });
});
router.post('/grants/remove', A.requireOwner, (req, res) => {
  const b = req.body || {};
  const r = db.prepare('DELETE FROM staff_grants WHERE actor_id = ? AND action = ? AND target_id = ?').run(idOf(b.actor), String(b.action || ''), idOf(b.target));
  if (r.changes) { const a = A.findStaff(idOf(b.actor)), t = A.findStaff(idOf(b.target)); log(req.user, 'staff.grant_removed', `${a ? a.name : 'someone'} may no longer ${(G.ACTIONS[b.action] || { label: b.action }).label.toLowerCase()} — for ${t ? t.name : 'someone'}`, req); }
  res.json({ ok: true });
});

/* ================================== tabs ================================== */
/* Who sees each tab (src/tabs.js). The list of people to pick from is every
   account (a staff member under their staff id, the way they are signed in). */
/* New features (Staff → New features): what the updates added, and each one's status. */
router.get('/catalog', (req, res, next) => (req.user && (req.user.is_owner || can(req.user, 'features.manage') || can(req.user, 'open.updates')) ? next() : res.status(403).json({ error: 'Your role does not allow that.' })), (req, res) => {
  const C = require('../catalog');
  res.json({ entries: C.shaped(), dismissed: C.shapedDismissed(), all: C.shapedAll(), known: C.known() });
});
router.put('/catalog/:id', A.requirePerm('features.manage'), (req, res) => {
  const C = require('../catalog');
  const b = req.body || {};
  const status = C.setStatus(String(req.params.id), { state: b.state, look: b.look, soon: b.soon });
  if (!status) return res.status(404).json({ error: 'No such feature.' });
  C.markKnown([String(req.params.id)]);
  C.pin(String(req.params.id));   // changed: it is on the New features list for easy access
  const entry = C.everything().find((e) => e.id === req.params.id);
  const say = { on: 'normal', soon: 'coming soon', off: 'disabled', hidden: 'hidden' };
  log(req.user, 'features.updated', `${entry.name} — set to ${say[status.state]}`, req);
  res.json({ status });
});

/* Dismiss: off the New features list (and back to Normal). Restore puts it back on. */
router.post('/catalog/:id/dismiss', A.requirePerm('features.manage'), (req, res) => {
  const C = require('../catalog');
  const entry = C.everything().find((e) => e.id === req.params.id);
  if (!entry || !C.dismiss(entry.id)) return res.status(404).json({ error: 'No such feature.' });
  log(req.user, 'features.updated', `${entry.name} — dismissed from New features (back to normal)`, req);
  res.json({ ok: true });
});
router.post('/catalog/:id/restore', A.requirePerm('features.manage'), (req, res) => {
  const C = require('../catalog');
  if (!C.everything().some((e) => e.id === req.params.id)) return res.status(404).json({ error: 'No such feature.' });
  C.restore(String(req.params.id));
  res.json({ ok: true });
});

/* Features (Staff → Features): the whole list of rules, saved at once. */
router.get('/features', A.requirePerm('features.manage'), (req, res) => {
  const F = require('../features');
  const people = db.prepare('SELECT s.id, s.username, s.staff_id AS staffId, st.name AS staffName FROM students s LEFT JOIN staff st ON st.id = s.staff_id WHERE s.is_test = 0 ORDER BY s.username_key LIMIT 3000').all()
    .map((p) => ({ who: p.staffId ? `staff:${p.staffId}` : `student:${p.id}`, name: p.staffName || p.username, sub: p.staffId ? `@${p.username} · staff` : `@${p.username}` }));
  const pages = [{ href: '/', label: 'Countdown' }].concat(require('../tabs').TABS.map((t) => ({ href: t.href, label: t.label })));
  res.json({ rules: F.list(), people, pages });
});
router.put('/features', A.requirePerm('features.manage'), (req, res) => {
  const F = require('../features');
  const before = F.list();
  const rules = F.clean((req.body || {}).rules);
  setSetting('feature_rules', rules);
  const say = { on: 'normal', off: 'disabled', soon: 'coming soon', hidden: 'hidden' };
  const changed = rules.filter((r) => JSON.stringify(before.find((x) => x.id === r.id) || null) !== JSON.stringify(r)).map((r) => `${r.name || r.text || 'a part'} (${say[r.state]}${r.rename ? `, renamed “${r.rename}”` : ''})`);
  const removed = before.filter((r) => !rules.some((x) => x.id === r.id)).map((r) => r.name || r.text || 'a part');
  if (changed.length || removed.length) log(req.user, 'features.updated', [changed.length ? `set: ${changed.join('; ')}` : '', removed.length ? `back to normal: ${removed.join(', ')}` : ''].filter(Boolean).join(' · '), req);
  res.json({ rules });
});

/* Pop-ups (Staff → Pop-ups): the whole list, in order, saved at once. */
router.get('/tips', A.requirePerm('tips.manage'), (req, res) => {
  const T = require('../tips');
  /* The pages a pop-up can be put on, for the preview. */
  const pages = [{ href: '/', label: 'Countdown' }].concat(require('../tabs').TABS.map((t) => ({ href: t.href, label: t.label })));
  res.json({ tips: T.list(), stats: T.stats(), audiences: T.AUDIENCES, places: T.PLACES, pages });
});
router.put('/tips', A.requirePerm('tips.manage'), (req, res) => {
  const T = require('../tips');
  const before = T.list();
  const tips = T.clean((req.body || {}).tips);
  setSetting('tips', tips);
  const ids = new Set(before.map((t) => t.id));
  const added = tips.filter((t) => !ids.has(t.id)).length, removed = before.filter((t) => !tips.some((x) => x.id === t.id)).length;
  log(req.user, 'tips.updated', `pop-ups saved: ${tips.length} in all${added ? `, ${added} added` : ''}${removed ? `, ${removed} removed` : ''}`, req);
  res.json({ tips, stats: T.stats() });
});

router.get('/tabs', A.requirePerm('tabs.manage'), (req, res) => {
  const tabs = require('../tabs');
  const people = db.prepare('SELECT s.id, s.username, s.staff_id AS staffId, st.name AS staffName FROM students s LEFT JOIN staff st ON st.id = s.staff_id WHERE s.is_test = 0 ORDER BY s.username_key LIMIT 3000').all()
    .map((p) => ({ who: p.staffId ? `staff:${p.staffId}` : `student:${p.id}`, name: p.staffName || p.username, sub: p.staffId ? `@${p.username} · staff` : `@${p.username}` }));
  res.json({ tabs: tabs.TABS, rules: tabs.rules(), people });
});
router.put('/tabs', A.requirePerm('tabs.manage'), (req, res) => {
  const tabs = require('../tabs');
  const input = (req.body || {}).rules || {};
  const out = {};
  for (const [href, r] of Object.entries(input)) {
    if (!tabs.KNOWN.has(href) || !r) continue;
    const people = Array.from(new Set((Array.isArray(r.people) ? r.people : []).map(String).filter((t) => /^(student|staff):\d+$|^group:(guests|students|staff)$/.test(t)))).slice(0, 500);
    if (!r.hidden && !people.length) continue;   // shown to everybody: the default, nothing to keep
    out[href] = { hidden: !!r.hidden, people };
  }
  const before = tabs.rules();
  setSetting('tab_rules', out);
  const changed = tabs.TABS.filter((t) => JSON.stringify(before[t.href] || null) !== JSON.stringify(out[t.href] || null)).map((t) => t.label);
  if (changed.length) log(req.user, 'tabs.updated', `changed who sees: ${changed.join(', ')}`, req);
  res.json({ rules: out });
});

/* ============================ critical actions ============================ */
/* The list of actions the owner hears about straight away (src/critical.js),
   and the recent ones that were done. */
const critical = require('../critical');
const criticalList = () => { const v = getSetting('critical_actions', []); return Array.isArray(v) ? v : []; };
router.get('/critical', anyPerm('critical.view', 'critical.manage'), (req, res) => {
  try { setSetting(`critical_seen_${req.user.who}`, (db.prepare('SELECT MAX(id) AS n FROM audit').get() || {}).n || 0); } catch { /* fine */ }
  const chosen = criticalList();
  const names = ownerActors();
  const recent = chosen.length ? db.prepare(`SELECT id, actor, action, detail, created_at AS createdAt FROM audit
    WHERE action IN (${chosen.map(() => '?').join(',')}) AND ${notOwnerSql(names)} AND (action <> 'staff.secret_role' OR ?) ORDER BY id DESC LIMIT 40`).all(...chosen, ...names, require('../secret-roles').canSee(req.user) ? 1 : 0) : [];
  res.json({ catalog: critical.CATALOG, chosen, canEdit: can(req.user, 'critical.manage'),
    recent: recent.map((r) => ({ ...r, label: critical.LABEL.get(r.action) || r.action })) });
});
router.put('/critical', A.requirePerm('critical.manage'), (req, res) => {
  const known = new Set(critical.CATALOG.map((c) => c.key));
  const next = Array.from(new Set((Array.isArray((req.body || {}).chosen) ? req.body.chosen : []).filter((k) => known.has(k))));
  const before = criticalList();
  setSetting('critical_actions', next);
  critical.forget();
  const added = next.filter((k) => !before.includes(k)).map((k) => critical.LABEL.get(k));
  const removed = before.filter((k) => !next.includes(k)).map((k) => critical.LABEL.get(k));
  log(req.user, 'critical.updated', [added.length ? `added: ${added.join(', ')}` : '', removed.length ? `removed: ${removed.join(', ')}` : ''].filter(Boolean).join('; ') || 'no change', req);
  res.json({ chosen: next });
});

/* ============================== announcements ============================== */

const annPerm = A.requirePerm('announcements.manage');

router.post('/announcements', annPerm, (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 100);
  const body = clean(b.body, 3000);
  if (body.length < 2) return bad(res, 'Write the announcement first.', 'body');

  const info = db.prepare('INSERT INTO announcements (title, body, author, created_at) VALUES (?,?,?,?)')
    .run(title, body, req.user.display_name, now());
  log(req.user, 'announce.posted', title || `${body.slice(0, 80)}${body.length > 80 ? '…' : ''}`, req);
  /* Everybody who allowed notifications hears about it, site open or not --
     but only while the Announcements tab is showing, or they would be told
     about something they cannot open. */
  if (allSettings().announcements_tab) {
    try { require('../push').toEverybody({ title: title || 'New announcement', body: body.replace(/\s+/g, ' ').slice(0, 200), url: '/announcements', tag: `ann-${info.lastInsertRowid}` }); } catch { /* never stops the announcement */ }
  }
  res.status(201).json({ id: info.lastInsertRowid });
});

/* "Reset": every announcement gone, the page blank again. */
router.delete('/announcements', annPerm, (req, res) => {
  const n = db.prepare('DELETE FROM announcements').run().changes;
  log(req.user, 'announce.cleared', `${n} announcement${n === 1 ? '' : 's'} removed`, req);
  res.json({ ok: true, removed: n });
});

router.delete('/announcements/:id', annPerm, (req, res) => {
  const row = db.prepare('SELECT * FROM announcements WHERE id = ?').get(idOf(req.params.id));
  if (!row) return res.status(404).json({ error: 'No such announcement.' });
  db.prepare('DELETE FROM announcements WHERE id = ?').run(row.id);
  log(req.user, 'announce.removed', row.title || `${row.body.slice(0, 80)}${row.body.length > 80 ? '…' : ''}`, req);
  res.json({ ok: true });
});

router.put('/announcements/tab', annPerm, (req, res) => {
  const show = !!(req.body || {}).show;
  if (show !== (allSettings().announcements_tab !== false)) {
    setSetting('announcements_tab', show);
    log(req.user, 'announce.tab', show ? 'showed the Announcements tab' : 'hid the Announcements tab', req);
  }
  res.json({ show });
});

/* ================================== email ==================================
   The sending details for the site's own address (the password reset code).
   Owner only. The password is never sent back. */
router.get('/mail', A.requireOwner, (req, res) => res.json({ mail: require('../mail').shown() }));
router.put('/mail', A.requireOwner, (req, res) => {
  try { const out = require('../mail').save(req.body || {}); log(req.user, 'site.note', `email sending details (${out.host || 'none'}, from ${out.from || 'nobody'})`, req); res.json({ mail: out }); }
  catch (err) { res.status(400).json({ error: err.message }); }
});
router.post('/mail/test', A.requireOwner, async (req, res) => {
  const to = String((req.body || {}).to || '').trim().slice(0, 200);
  try { await require('../mail').send({ to, subject: 'A test from your site', text: 'This is a test. If you are reading it, the site can send email, and “Send a code to my email” works for a forgotten password.\n' }); res.json({ ok: true }); }
  catch (err) { res.status(424).json({ error: err.message }); }
});

/* ============================ staff applications ============================ */

const appPerm = anyPerm('apps.review', 'apps.decide', 'apps.mark', 'apps.discuss');
const appDecide = A.requirePerm('apps.decide');
const APP_STATUS = { submitted: 'new', reviewing: 'being reviewed', accepted: 'accepted', declined: 'declined' };

/* Who an application is from: the staff profile or the account it was sent
   from (or, for old ones, the name somebody typed). */
const applicantOf = (row) => {
  const staff = row.staff_id ? A.findStaff(row.staff_id) : null;
  if (staff) return { id: staff.id, name: staff.name, email: staff.email, roleName: (A.roleByKey(staff.role_key) || { name: staff.role_key }).name, hasId: true };
  const account = row.account_id ? db.prepare('SELECT username, email FROM students WHERE id = ?').get(row.account_id) : null;
  if (account) return { id: null, accountId: row.account_id, name: `@${account.username}`, email: account.email || '', roleName: 'account', hasId: false };
  return { id: null, name: row.name || 'No name given', email: row.email || '', roleName: 'applicant', hasId: false };
};
/* Tell the applicant, on every device they have notifications on. */
const tellApplicant = (row, message) => {
  const who = row.staff_id ? `staff:${row.staff_id}` : row.account_id ? `student:${row.account_id}` : null;
  if (who) { try { require('../push').toPeople([who], { url: '/apps', tag: `app-${row.id}`, ...message }, '', true); } catch { /* the Staff Apps page shows it */ } }
};

function listApplications() {
  return db.prepare('SELECT * FROM applications ORDER BY updated_at DESC').all()
    .map((row) => ({ ...site.shapeApplication(row), staff: applicantOf(row), presence: require('./appdisc').presenceOf(row) }));
}

router.get('/apps', appPerm, (req, res) => {
  const s = allSettings();
  res.json({
    applications: listApplications(),
    questions: site.questions(),
    intro: s.app_intro || '',
    open: s.apps_open === true,
    // Roles the reviewer could move an accepted applicant to.
    roles: can(req.user, 'staff.manage') ? assignableRoles(req.user) : [],
  });
});

/* Open applications to every account, or close them again (people who were
   given the Staff Apps tab keep it either way). */
router.put('/apps/open', appDecide, (req, res) => {
  const open = !!(req.body || {}).open;
  setSetting('apps_open', open);
  log(req.user, 'app.open', open ? 'opened staff applications to every account' : 'closed staff applications to everybody but those given the tab', req);
  res.json({ open });
});

router.patch('/apps/:id', appPerm, (req, res) => {
  const row = db.prepare('SELECT * FROM applications WHERE id = ?').get(idOf(req.params.id));
  if (!row) return res.status(404).json({ error: 'No such application.' });
  const staff = applicantOf(row);
  const b = req.body || {};

  const status = APP_STATUS[b.status] ? b.status : row.status;
  const deciding = status !== row.status && ['accepted', 'declined'].includes(status);
  if ((deciding || (status !== row.status && ['accepted', 'declined'].includes(row.status))) && !can(req.user, 'apps.decide')) {
    return res.status(403).json({ error: 'Accepting or declining an application needs the “Accept or decline applications” permission.' });
  }
  if (status === 'reviewing' && row.status !== 'reviewing' && !can(req.user, 'apps.mark') && !can(req.user, 'apps.decide')) {
    return res.status(403).json({ error: 'Marking an application as being reviewed needs the “Mark applications as being reviewed” permission.' });
  }
  const note = typeof b.note === 'string' ? clean(b.note, 1000) : row.note;
  db.prepare('UPDATE applications SET status = ?, note = ?, reviewed_by = ?, updated_at = ?, can_reapply = ?, seen_by_applicant = ? WHERE id = ?')
    .run(status, note, req.user.display_name, now(), deciding ? 0 : row.can_reapply, deciding ? 0 : row.seen_by_applicant, row.id);

  const did = [];
  if (status !== row.status) did.push(`${APP_STATUS[row.status] || row.status} → ${APP_STATUS[status]}`);
  if (note !== row.note) did.push(note ? `note: “${note.slice(0, 120)}”` : 'note removed');
  if (did.length) log(req.user, 'app.reviewed', `${staff.name} — ${did.join('; ')}`, req);
  /* The decision goes to the applicant straight away. */
  if (deciding) {
    tellApplicant(row, status === 'accepted'
      ? { title: 'Your staff application was accepted', body: note || 'Open Staff Apps to see it.' }
      : { title: 'Your staff application was declined', body: note || 'Open Staff Apps to see it.' });
  }

  res.json({ applications: listApplications() });
});

/* Another chance: the applicant may fill the form in and send it once more. */
router.post('/apps/:id/reapply', appDecide, (req, res) => {
  const row = db.prepare('SELECT * FROM applications WHERE id = ?').get(idOf(req.params.id));
  if (!row) return res.status(404).json({ error: 'No such application.' });
  db.prepare('UPDATE applications SET can_reapply = 1, seen_by_applicant = 0, reviewed_by = ?, updated_at = ? WHERE id = ?').run(req.user.display_name, now(), row.id);
  log(req.user, 'app.reapply', `${applicantOf(row).name} — given another chance to apply`, req);
  tellApplicant(row, { title: 'You can apply for staff again', body: 'Staff have given you another chance. Open Staff Apps to send a new application.' });
  res.json({ applications: listApplications() });
});

/* Removing an application lets that person send a fresh one. */
router.delete('/apps/:id', appDecide, (req, res) => {
  const row = db.prepare('SELECT * FROM applications WHERE id = ?').get(idOf(req.params.id));
  if (!row) return res.status(404).json({ error: 'No such application.' });
  db.prepare('DELETE FROM applications WHERE id = ?').run(row.id);
  log(req.user, 'app.removed', applicantOf(row).name, req);
  res.json({ applications: listApplications() });
});

router.put('/apps/questions', appPerm, (req, res) => {
  const b = req.body || {};
  if (!Array.isArray(b.questions)) return bad(res, 'Keep at least one question.');
  const list = [];
  for (const raw of b.questions) {
    const q = site.normalizeQuestion(raw);
    if (!q) return bad(res, 'Every question needs its wording.');
    if (site.HAS_OPTIONS.has(q.type) && q.options.length < 2) return bad(res, `“${q.label}” needs at least two choices.`);
    list.push(q);
  }
  const real = list.filter((q) => q.type !== 'section');
  if (!real.length) return bad(res, 'Keep at least one question.');
  if (real.length > 30) return bad(res, 'Thirty questions is the limit.');
  if (list.length - real.length > 15) return bad(res, 'Fifteen sections is the limit.');
  if (new Set(real.map((q) => q.label)).size !== real.length) return bad(res, 'Two questions have the same wording.');

  const before = site.questions();
  const s = allSettings();
  const intro = typeof b.intro === 'string' ? clean(b.intro, 600) : (s.app_intro || '');
  setSetting('app_questions', list);
  setSetting('app_intro', intro);

  const TYPE_NAME = { short: 'short text', long: 'paragraph', choice: 'pick one', checks: 'checkboxes', select: 'dropdown' };
  const was = new Map(before.map((q) => [q.label, q]));
  const labels = new Set(list.map((q) => q.label));
  const did = [];
  for (const q of list) {
    const old = was.get(q.label);
    if (!old) did.push(`added “${q.label}” (${TYPE_NAME[q.type]})`);
    else if (old.type !== q.type) did.push(`“${q.label}”: ${TYPE_NAME[old.type]} → ${TYPE_NAME[q.type]}`);
    else if (old.options.join('|') !== q.options.join('|')) did.push(`“${q.label}” choices: ${old.options.join(', ') || 'none'} → ${q.options.join(', ')}`);
    else if (old.required !== q.required) did.push(`“${q.label}” is now ${q.required ? 'required' : 'optional'}`);
  }
  for (const q of before) if (!labels.has(q.label)) did.push(`removed “${q.label}”`);
  if (intro !== (s.app_intro || '')) did.push('changed the intro');
  if (did.length) log(req.user, 'app.questions', did.join('; '), req);
  res.json({ questions: list, intro });
});

/* ================================ visitors ================================ */
/* How many are on the site, how many ever have been, and when each member of
   staff was last in. Counts only -- students are never listed one by one. */

/* The Viewers page.

   Three lists, all counted by browser:
     live      every browser with the site open right now, who it is and
               whether they are looking at it (online) or elsewhere (idle)
     visitors  every browser that has opened the site, newest first
     people    the staff, with where each one is

   The IP address of a browser is only ever included for the owner while the
   console switch (logip=yes) is on. Switching it off takes the addresses
   away and nothing else: the lists themselves are always there. */
/* ============================== the owner's assistant ==============================
   Owner only. See src/ai.js for what it can see and what never leaves the server. */
router.get('/ai', A.requireOwnerOr('open.ai'), (req, res) => {
  const ai = require('../ai');
  res.json({ key: ai.keyStatus(), model: ai.MODEL });
});
router.put('/ai/key', A.requireOwnerOr('open.ai'), (req, res) => {
  const ai = require('../ai');
  const key = String((req.body || {}).key || '').trim();
  if (key && (key.length < 20 || key.length > 400 || /\s/.test(key))) return bad(res, 'That does not look like an API key.', 'key');
  if (ai.keyStatus().source === 'environment') return bad(res, 'The key comes from the server\'s environment (ANTHROPIC_API_KEY). Change it there.', 'key');
  ai.saveKey(key);
  log(req.user, 'ai.key', key ? 'an Anthropic API key was saved for the assistant' : 'the assistant\'s API key was removed', req);
  res.json({ key: ai.keyStatus() });
});
/* The conversations. Each belongs to whoever started it (the owner), and is
   kept until they delete it. */
const aiChat = (req) => db.prepare('SELECT * FROM ai_chats WHERE id = ? AND who = ?').get(idOf(req.params.id), req.user.who);
const aiFiles = require('../ai-files');
const aiTurns = (chatId) => db.prepare('SELECT id, role, content, tools, created_at AS at FROM ai_messages WHERE chat_id = ? ORDER BY id').all(chatId)
  .map((m) => ({ id: m.id, role: m.role, content: m.content, tools: m.tools ? m.tools.split(',') : [], at: m.at,
    files: db.prepare('SELECT * FROM ai_files WHERE message_id = ? ORDER BY id').all(m.id).map(aiFiles.shape) }));
const dropAiFiles = (chatId) => { for (const f of db.prepare('SELECT f.* FROM ai_files f JOIN ai_messages m ON m.id = f.message_id WHERE m.chat_id = ?').all(chatId)) aiFiles.remove(f); };

/* Attach a file to the next question: it is uploaded first, then named in the question. */
router.post('/ai/files', A.requireOwnerOr('open.ai'), async (req, res) => {
  try { res.status(201).json({ file: aiFiles.shape(await aiFiles.receive(req, req.user.who)) }); }
  catch (err) { res.status(err.status || 500).json({ error: err.message || 'The upload failed.' }); }
});
router.get('/ai/files/:id', A.requireOwnerOr('open.ai'), (req, res) => {
  const f = db.prepare('SELECT * FROM ai_files WHERE id = ? AND who = ?').get(idOf(req.params.id), req.user.who);
  if (!f || !fs.existsSync(aiFiles.fullPath(f))) return res.status(404).json({ error: 'That file is gone.' });
  const inline = /^image\//.test(f.mime) && !('download' in req.query);
  res.setHeader('Content-Type', inline ? f.mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(aiFiles.fullPath(f)).on('error', () => res.destroy()).pipe(res);
});
router.get('/ai/chats', A.requireOwnerOr('open.ai'), (req, res) => {
  res.json({ chats: db.prepare('SELECT id, title, title_custom AS custom, updated_at AS updatedAt, (SELECT COUNT(*) FROM ai_messages m WHERE m.chat_id = c.id) AS messages FROM ai_chats c WHERE who = ? ORDER BY updated_at DESC LIMIT 200').all(req.user.who) });
});
router.get('/ai/chats/:id', A.requireOwnerOr('open.ai'), (req, res) => {
  const c = aiChat(req);
  if (!c) return res.status(404).json({ error: 'That conversation is gone.' });
  res.json({ chat: { id: c.id, title: c.title }, messages: aiTurns(c.id) });
});
router.delete('/ai/chats/:id', A.requireOwnerOr('open.ai'), (req, res) => {
  const c = aiChat(req);
  if (c) { dropAiFiles(c.id); db.prepare('DELETE FROM ai_messages WHERE chat_id = ?').run(c.id); db.prepare('DELETE FROM ai_chats WHERE id = ?').run(c.id); }
  res.json({ ok: true });
});
router.delete('/ai/chats', A.requireOwnerOr('open.ai'), (req, res) => {
  for (const c of db.prepare('SELECT id FROM ai_chats WHERE who = ?').all(req.user.who)) dropAiFiles(c.id);
  db.prepare('DELETE FROM ai_messages WHERE chat_id IN (SELECT id FROM ai_chats WHERE who = ?)').run(req.user.who);
  db.prepare('DELETE FROM ai_chats WHERE who = ?').run(req.user.who);
  res.json({ ok: true });
});

/* One answer: from the built-in assistant when there is no API key (nothing
   leaves the server, no cost), from the Claude model when there is, which is
   also given the conversation so far. */
async function aiAnswer(req, question, files, earlier) {
  const ai = require('../ai');
  if (!ai.keyStatus().set) {
    const local = require('../assistant-local');
    if (!files.length) return local.answer(question, earlier);
    /* It cannot read a file's meaning, so it says what each file is, then answers the question if it is one it knows. */
    const said = files.map((f) => aiFiles.describe(f)).join('\n\n');
    const rest = /^what (is|are) th(is|ese) files?\??$/i.test(question) ? null : local.answer(question, earlier);
    return { text: rest && !/^I did not find an answer/.test(rest.text) ? `${said}\n\n${rest.text}` : said, tools: rest ? rest.tools : [], usage: { input: 0, output: 0 }, builtIn: true };
  }
  const history = earlier.slice(-22).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content.slice(0, 6000) }));
  while (history.length && history[0].role !== 'user') history.shift();
  const out = await ai.ask([...history, { role: 'user', content: files.length ? [...aiFiles.forModel(files), { type: 'text', text: question }] : question }]);
  log(req.user, 'ai.asked', `a question to the assistant — ${out.usage.input} tokens in, ${out.usage.output} out${out.tools.length ? `; looked at ${out.tools.join(', ')}` : ''}`, req);
  return out;
}
const aiLimit = (req, res) => {
  if (require('../ai').keyStatus().set && !A.allowWithin(`ai:${req.user.who}`, 40, 60)) { res.status(429).json({ error: 'That is 40 questions in an hour. Each one costs money on your key, so there is a pause. Try again later.' }); return false; }
  return true;
};
/* The chat's topic follows what is being talked about, until the owner has named it. */
function aiRetitle(chatId, question, files) {
  const c = db.prepare('SELECT * FROM ai_chats WHERE id = ?').get(chatId);
  if (!c || c.title_custom) return c ? c.title : '';
  const title = require('../assistant-local').topic(question, files.map((f) => f.name));
  if (title !== c.title) db.prepare('UPDATE ai_chats SET title = ? WHERE id = ?').run(title, chatId);
  return title;
}

/* Ask a question: { question, chatId?, files? }. With no chatId a new
   conversation is started. Both the question and the answer are saved in it. */
router.post('/ai/ask', A.requireOwnerOr('open.ai'), async (req, res) => {
  const b = req.body || {};
  /* Files uploaded for this question, by this person, and not yet asked about. */
  const wanted = Array.isArray(b.files) ? Array.from(new Set(b.files.map(idOf).filter((n) => n >= 0))).slice(0, aiFiles.MAX_PER_QUESTION) : [];
  const files = wanted.map((id) => db.prepare('SELECT * FROM ai_files WHERE id = ? AND who = ? AND message_id IS NULL').get(id, req.user.who)).filter(Boolean);
  const question = String(b.question || '').slice(0, 4000).trim() || (files.length ? (files.length === 1 ? 'What is this file?' : 'What are these files?') : '');
  if (!question) return bad(res, 'Ask a question first.');
  if (!aiLimit(req, res)) return;

  let chat = b.chatId ? db.prepare('SELECT * FROM ai_chats WHERE id = ? AND who = ?').get(idOf(b.chatId), req.user.who) : null;
  if (b.chatId && !chat) return res.status(404).json({ error: 'That conversation is gone. Start a new one.' });
  try {
    const out = await aiAnswer(req, question, files, chat ? aiTurns(chat.id) : []);
    const stamp = now();
    if (!chat) {
      const info = db.prepare('INSERT INTO ai_chats (who, title, created_at, updated_at) VALUES (?,?,?,?)').run(req.user.who, '', stamp, stamp);
      chat = { id: info.lastInsertRowid };
    }
    const add = db.prepare('INSERT INTO ai_messages (chat_id, role, content, tools, created_at) VALUES (?,?,?,?,?)');
    const asked = add.run(chat.id, 'user', question, '', stamp);
    for (const f of files) db.prepare('UPDATE ai_files SET message_id = ? WHERE id = ?').run(asked.lastInsertRowid, f.id);
    const said = add.run(chat.id, 'assistant', out.text, (out.tools || []).join(','), stamp);
    db.prepare('UPDATE ai_chats SET updated_at = ? WHERE id = ?').run(stamp, chat.id);
    res.json({ ...out, chat: { id: chat.id, title: aiRetitle(chat.id, question, files) }, files: files.map(aiFiles.shape), questionId: asked.lastInsertRowid, answerId: said.lastInsertRowid });
  } catch (err) {
    res.status(err.status && err.status < 500 ? err.status : 424).json({ error: err.message || 'The assistant could not answer. Try again.', code: err.code || null });
  }
});

/* Edit a question that was already asked. Everything after it in the chat is
   thrown away, and the assistant answers the new wording. */
router.put('/ai/messages/:id', A.requireOwnerOr('open.ai'), async (req, res) => {
  const m = db.prepare('SELECT m.* FROM ai_messages m JOIN ai_chats c ON c.id = m.chat_id WHERE m.id = ? AND c.who = ? AND m.role = ?').get(idOf(req.params.id), req.user.who, 'user');
  if (!m) return res.status(404).json({ error: 'That message is gone.' });
  const question = String((req.body || {}).content || '').slice(0, 4000).trim();
  if (!question) return bad(res, 'Write the question first.', 'content');
  if (!aiLimit(req, res)) return;
  const files = db.prepare('SELECT * FROM ai_files WHERE message_id = ? ORDER BY id').all(m.id);
  const earlier = aiTurns(m.chat_id).filter((t) => t.id < m.id);
  try {
    const out = await aiAnswer(req, question, files, earlier);
    const stamp = now();
    db.transaction(() => {
      for (const f of db.prepare('SELECT f.* FROM ai_files f JOIN ai_messages x ON x.id = f.message_id WHERE x.chat_id = ? AND x.id > ?').all(m.chat_id, m.id)) aiFiles.remove(f);
      db.prepare('DELETE FROM ai_messages WHERE chat_id = ? AND id > ?').run(m.chat_id, m.id);
      db.prepare('UPDATE ai_messages SET content = ? WHERE id = ?').run(question, m.id);
      db.prepare('INSERT INTO ai_messages (chat_id, role, content, tools, created_at) VALUES (?,?,?,?,?)').run(m.chat_id, 'assistant', out.text, (out.tools || []).join(','), stamp);
      db.prepare('UPDATE ai_chats SET updated_at = ? WHERE id = ?').run(stamp, m.chat_id);
    })();
    const title = aiRetitle(m.chat_id, question, files);
    res.json({ chat: { id: m.chat_id, title }, messages: aiTurns(m.chat_id) });
  } catch (err) {
    res.status(err.status && err.status < 500 ? err.status : 424).json({ error: err.message || 'The assistant could not answer. Try again.', code: err.code || null });
  }
});

/* Name a chat yourself. From then on the site leaves its name alone; an empty
   name hands it back to the site. */
router.patch('/ai/chats/:id', A.requireOwnerOr('open.ai'), (req, res) => {
  const c = aiChat(req);
  if (!c) return res.status(404).json({ error: 'That conversation is gone.' });
  const title = clean((req.body || {}).title, 60);
  if (!title) {
    db.prepare('UPDATE ai_chats SET title_custom = 0 WHERE id = ?').run(c.id);
    const last = db.prepare("SELECT * FROM ai_messages WHERE chat_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1").get(c.id);
    return res.json({ chat: { id: c.id, title: last ? aiRetitle(c.id, last.content, db.prepare('SELECT * FROM ai_files WHERE message_id = ?').all(last.id)) : c.title, custom: false } });
  }
  db.prepare('UPDATE ai_chats SET title = ?, title_custom = 1 WHERE id = ?').run(title, c.id);
  res.json({ chat: { id: c.id, title, custom: true } });
});

/* Everybody on staff, for the member list down the side of the staff
   console: the heading they go by, their color, and whether they are here. */
router.get('/members', A.requirePerm('staff.access'), (req, res) => {
  const me = req.user.staff_id ? A.findStaff(req.user.staff_id) : null;
  if (me && me.no_members) return res.json({ off: true, members: [] });
  res.json({
    members: db.prepare('SELECT * FROM staff WHERE disabled = 0 AND hidden = 0 ORDER BY name').all().map((s) => {
      const v = A.staffViewer(s);
      /* Listed under their heading only if the role behind it says so ("Display
         role members separately"); otherwise with everybody else under Online. */
      const g = require('../titles').memberGroup(A.rolesOfStaff(s), { title: v.title, key: v.title_key, order: v.title_order });
      /* Their heading's role shown under another: the list puts it, smaller, under that one. */
      const headRole = g.key ? db.prepare('SELECT display_under FROM roles WHERE key = ?').get(g.key) : null;
      const parent = headRole && headRole.display_under ? db.prepare('SELECT key, name, color, rank FROM roles WHERE key = ?').get(headRole.display_under) : null;
      return { id: s.id, name: s.name, title: g.title, titleKey: g.key, order: g.order,
               under: parent ? { key: parent.key, name: parent.name, color: parent.color || '', rank: parent.rank } : null, color: v.color, avatar: A.avatarUrl(s),
               status: s.status || '', about: s.about || '', roles: v.roles.map((r) => ({ key: r.key, name: r.name, color: r.color, rank: r.rank })),
               presence: A.isSuspended(s) ? 'offline' : presence.statusOf(v.who), suspended: A.isSuspended(s),
               secretRoles: (() => { const sr = require('../secret-roles').visibleTo(req.user, s.id); return sr ? sr.map(require('../secret-roles').shape) : undefined; })() };
    }),
  });
});

router.get('/site-stats', A.requirePerm('viewers.view'), (req, res) => {
  const days = Number(req.query.days) > 0 ? Math.min(3650, Math.max(1, Math.ceil(Number(req.query.days)))) : 30;   // any length: the Custom button
  res.json(require('../stats').report(days));
});

router.get('/visitors', A.requirePerm('viewers.view'), (req, res) => {
  const now = presence.liveNow();
  const staffOf = (who) => (/^staff:\d+$/.test(who || '') ? A.findStaff(Number(who.slice(6))) : null);
  const colorOf = (st) => (st ? A.staffViewer(st).color : '');

  const live = now.map((r) => {
    const st = staffOf(r.who);
    return {
      name: r.name || null, role: st ? (A.rolesOfStaff(st)[0] || {}).name || '' : (r.who ? 'Student' : ''), color: colorOf(st),
      kind: st ? 'staff' : r.who ? 'account' : 'guest',
      // Their picture: a staff one, or the one an account without roles put on itself.
      avatar: st ? A.avatarUrl(st) : (() => { const m = /^student:(\d+)$/.exec(r.who || ''); const a = m && (db.prepare('SELECT avatar FROM students WHERE id = ?').get(Number(m[1])) || {}).avatar; return a ? `/api/students/avatar/${m[1]}?v=${a.slice(0, 10)}` : null; })(),
      status: presence.stateOf(r), page: r.page || '/',
    };
  }).sort((a, b) => (a.status === b.status ? 0 : a.status === 'online' ? -1 : 1) || String(a.name || '~').localeCompare(String(b.name || '~')));

  const people = db.prepare('SELECT * FROM staff ORDER BY name').all().map((st) => {
    const viewer = A.staffViewer(st);
    const here = now.filter((r) => r.who === viewer.who);
    const front = here.find((r) => presence.stateOf(r) === 'online') || here[0] || null;
    return {
      name: st.name, role: viewer.roles.map((r) => r.name).join(', '), color: viewer.color, avatar: A.avatarUrl(st), disabled: !!st.disabled,
      status: presence.statusOf(viewer.who), page: front ? front.page : null,
      lastSeenAt: st.last_seen_at, lastSigninAt: st.last_signin_at,
      devices: db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE staff_id = ?').get(st.id).n,
    };
  });

  const sum = presence.summary();
  res.json({
    counts: {
      online: live.filter((r) => r.status === 'online').length,
      idle: live.filter((r) => r.status === 'idle').length,
      staff: people.filter((p) => p.status !== 'offline').length,
      accounts: live.filter((r) => r.kind === 'account').length,
      guests: live.filter((r) => r.kind === 'guest').length,
      today: sum.today, week: sum.week, ever: sum.ever, visits: sum.visits,
    },
    countingSince: sum.countingSince,
    pages: sum.pages,
    // The "time spent" window: hours back from now, 0 = all time.
    tabTime: presence.tabTime(Number(req.query.hours) > 0 ? Math.min(87600, Number(req.query.hours)) : 0),   // any length: the Custom button
    live,
    visitors: presence.visitorList(400).map((v) => ({ who: v.who || '', firstSeen: v.firstSeen, lastSeen: v.lastSeen, visits: v.visits, online: v.online, page: v.page })),
    people,
  });
});

/* ================================= wording ================================= */
/* Owner only. Every word a visitor reads, with whatever has been changed. */

router.get('/words', A.requireOwnerOr('open.words'), (req, res) => {
  const overrides = allSettings().words;
  res.json({ catalog: CATALOG, overrides: isObject(overrides) ? overrides : {} });
});

router.put('/words', A.requireOwnerOr('open.words'), (req, res) => {
  const input = (req.body || {}).overrides;
  if (!isObject(input)) return bad(res, 'Nothing to save.');

  const current = allSettings().words;
  const before = isObject(current) ? current : {};
  const next = {};
  for (const [key, value] of Object.entries(input)) {
    if (!(key in DEFAULTS) || typeof value !== 'string') continue;
    const text = value.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (text && text !== DEFAULTS[key]) next[key] = text;
  }

  const did = [];
  for (const key of Object.keys(DEFAULTS)) {
    const was = before[key] || DEFAULTS[key], is = next[key] || DEFAULTS[key];
    if (was !== is) did.push(`“${was}” → “${is}”`);
  }
  if (did.length) {
    setSetting('words', next);
    const shown = did.slice(0, 10).join('; ');
    log(req.user, 'words.updated', did.length > 10 ? `${shown}; and ${did.length - 10} more` : shown, req);
  }
  res.json({ catalog: CATALOG, overrides: next });
});

/* ================================= view as ================================= */

router.get('/view-as', A.requireOwner, (req, res) => {
  res.json({
    roles: db.prepare("SELECT key, name, rank, permissions FROM roles WHERE key NOT IN ('owner', 'member') ORDER BY rank DESC, name").all()
      .map((r) => ({ key: r.key, name: r.name, color: r.color || '', permissions: A.rolePermissions(r).length })),
    staff: db.prepare('SELECT * FROM staff ORDER BY name').all()
      .map((s) => ({ id: s.id, name: s.name, disabled: !!s.disabled, roleName: A.rolesOfStaff(s).map((r) => r.name).join(', '), color: (A.rolesOfStaff(s)[0] || {}).color || '' })),
  });
});

/* ============================= the full log =============================== */
/* --------------------------------- server --------------------------------
   Owner only. Restart: this process ends with a code its keeper understands
   and a new one takes its place a second later; signed-in people stay signed
   in. Stop: it ends for good, and only the host's own panel can start it
   again -- so that one asks for the owner's password.
*/

const life = require('../lifecycle');
const os = require('os');

/* The share of the processor in use since the last time this was asked. The
   first call has nothing to compare with and returns null; the page asks every
   couple of seconds, so the next one has a real figure. Across all cores. */
let cpuMark = null;
function cpuBusyPct() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) { for (const v of Object.values(c.times)) total += v; idle += c.times.idle; }
  const prev = cpuMark; cpuMark = { idle, total };
  if (!prev) return null;
  const dTotal = total - prev.total, dIdle = idle - prev.idle;
  if (dTotal <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 100)));
}

const fileSize = (p) => { try { return fs.statSync(p).size; } catch { return 0; } };
function folderSize(dir) {
  let total = 0;
  try { for (const name of fs.readdirSync(dir)) { const p = path.join(dir, name); const st = fs.statSync(p); total += st.isDirectory() ? folderSize(p) : st.size; } } catch { /* gone */ }
  return total;
}
function diskUsage(dir) {
  try {
    const s = fs.statfsSync(dir);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;          // what a normal user can actually use
    return { total, free, used: total - free };
  } catch { return null; }
}

const serverStatus = () => {
  const mem = process.memoryUsage();
  const dbBytes = fileSize(path.join(DATA_DIR, 'bell.db')) + fileSize(path.join(DATA_DIR, 'bell.db-wal')) + fileSize(path.join(DATA_DIR, 'bell.db-shm'));
  const uploadsBytes = folderSize(path.join(DATA_DIR, 'uploads'));
  return {
    startedAt: new Date(life.BOOT).toISOString(),
    uptimeMs: Date.now() - life.BOOT,
    canRestart: life.supervised(),
    node: process.version,
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    updateWaiting: require('../updates').status().restart,
    memoryMb: Math.round(mem.rss / 1048576),   // kept for older callers
    memory: {
      rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external || 0,
      machineTotal: os.totalmem(), machineFree: os.freemem(), machineUsed: os.totalmem() - os.freemem(),
    },
    cpu: {
      cores: os.cpus().length,
      model: (os.cpus()[0] || {}).model || '',
      load: os.loadavg(),
      busyPct: cpuBusyPct(),
      site: require('../load').info(),   // this site's own share, and standby
    },
    storage: { ...(diskUsage(DATA_DIR) || {}), db: dbBytes, uploads: uploadsBytes },
  };
};

router.get('/server', A.requireOwnerOr('open.server'), (req, res) => res.json(serverStatus()));

/* Standby: on or off, and the two percents. Still answered while the site is paused (src/load.js lets it through). */
router.post('/server/standby', A.requireOwnerOr('open.server'), (req, res) => {
  const load = require('../load'); const b = req.body || {};
  const next = {};
  if (typeof b.on === 'boolean') next.on = b.on;
  if (b.pauseAt !== undefined) next.pauseAt = b.pauseAt;
  if (b.resumeBelow !== undefined) next.resumeBelow = b.resumeBelow;
  const out = load.set(next);
  if (out.error) return res.status(400).json({ error: out.error });
  log(req.user, 'standby.changed', load.describe(), req);
  res.json({ ok: true, site: out });
});

router.post('/server/restart', A.requireOwnerOr('open.server'), (req, res) => {
  if (!life.supervised()) {
    return res.status(409).json({ error: 'This server was started in a way that cannot restart itself. Restart it once from the host’s panel or console; after that this button works.' });
  }
  log(req.user, 'server.restarted', 'from the Server page', req);
  res.json({ ok: true, startedAt: new Date(life.BOOT).toISOString() });
  setTimeout(() => life.leave(life.RESTART), 250);
});

router.post('/server/stop', A.requireOwnerOr('open.server'), (req, res) => {
  /* Their own password: the account they are signed in to (see ownPassword).
     This used to look for a staff ID's password, and there are none any more,
     so nothing typed here was ever accepted. */
  const sure = require('./students').helpers.ownPassword(req, (req.body || {}).password);
  if (!sure.ok) return res.status(sure.status).json({ error: sure.error, field: 'password' });
  log(req.user, 'server.stopped', 'from the Server page', req);
  res.json({ ok: true });
  setTimeout(() => life.leave(0), 250);
});

/* -------------------------------- updates --------------------------------
   Owner only. One copy of the site makes an update file, the other installs
   it -- see src/updates.js. Installing replaces the site's own code, so it
   asks for the owner's staff ID password again: a browser left signed in is
   not enough to do it.
*/

const updates = require('../updates');

/* Does installing ask this person for a password? Only when they are signed
   in to an account, which is the password it would be. An owner still signed
   in the old way has no account password to give, so is not asked. */
const hasAccountPassword = (req) => !!(req.user && req.user.student_id && !req.user.preview);
router.get('/updates', A.requireOwnerOr('open.updates'), (req, res) => res.json({ ...updates.status(), needsPassword: hasAccountPassword(req) }));

/* The password is checked on its own, sent the same way signing in sends it,
   and answered with a pass that is good for five minutes and one install.
   (It used to travel in a header beside the file; this is the ordinary way.) */
const installPasses = new Map();   // pass -> { session, until }
router.post('/updates/pass', A.requireOwnerOr('open.updates'), (req, res) => {
  if (hasAccountPassword(req)) {
    const sure = require('./students').helpers.ownPassword(req, (req.body || {}).password);
    if (!sure.ok) {
      log(req.user, 'update.refused', 'wrong password given when installing an update', req);
      return res.status(sure.status).json({ error: sure.error, field: 'password' });
    }
  }
  const pass = crypto.randomBytes(18).toString('hex');
  installPasses.set(pass, { session: req.session.token_hash, until: Date.now() + 5 * 60e3 });
  for (const [k, v] of installPasses) if (v.until < Date.now()) installPasses.delete(k);
  res.json({ pass });
});


router.get('/updates/download', A.requireOwnerOr('open.updates'), (req, res) => {
  let made;
  try { made = updates.build(); } catch (err) { return res.status(409).json({ error: err.message }); }
  if (!made.files && !made.deleted) return res.status(409).json({ error: 'Nothing has changed since the last update.' });
  log(req.user, 'update.made', `version ${made.id} — ${made.files} file${made.files === 1 ? '' : 's'}${made.deleted ? `, ${made.deleted} to delete` : ''}`, req);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="psh-bell-${new Date().toISOString().slice(0, 10)}-${made.id}.pshupdate"`);
  res.setHeader('X-Update-Id', made.id);
  res.send(made.buffer);
});

/* The whole code as one zip, for putting it on the website by hand in the
   host's file manager (upload, unarchive over the site's files, restart)
   when the website cannot take an update file. No data/, no node_modules/. */
/* A full backup, straight to the computer that asked: the code and the whole
   database (src/backup.js). Their own password first, every time; one backup
   at a time; nothing kept on the server. */
let backupBusy = false;
router.post('/backup', A.requireOwnerOr('backup.download'), async (req, res) => {
  const sure = require('./students').helpers.ownPassword(req, (req.body || {}).password);
  if (!sure.ok) return res.status(sure.status).json({ error: sure.error, field: 'password' });
  if (backupBusy) return res.status(409).json({ error: 'A backup is being made right now. Try again in a moment.' });
  backupBusy = true;
  try {
    const made = await require('../backup').make(db);
    log(req.user, 'backup.downloaded', `a full backup — ${made.files} files, ${Math.round(made.buffer.length / 1024)} KB`, req);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="psh-bell-backup-${stamp}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(made.buffer);
  } catch (err) {
    res.status(500).json({ error: `The backup could not be made: ${err.message}` });
  } finally { backupBusy = false; }
});

router.get('/updates/zip', A.requireOwnerOr('open.updates'), (req, res) => {
  let made;
  try { made = updates.buildZip(); } catch (err) { return res.status(409).json({ error: err.message }); }
  log(req.user, 'update.made', `version ${made.id} — the whole code as a zip, ${made.files} files`, req);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="psh-bell-code-${new Date().toISOString().slice(0, 10)}-${made.id}.zip"`);
  res.setHeader('X-Update-Id', made.id);
  res.send(made.buffer);
});

router.post('/updates/confirm', A.requireOwnerOr('open.updates'), (req, res) => {
  try {
    const done = updates.confirm(clean(req.body.id, 40));
    log(req.user, 'update.confirmed', `version ${done.id} marked as installed on the website`, req);
    res.json(updates.status());
  } catch (err) { res.status(409).json({ error: err.message }); }
});

/* ----------------------------------- UI -----------------------------------
   The look of the site as a file of its own, and the beta: see src/ui.js.
   Installing, making the beta current and removing it replace what people
   are sent, so they take the same password pass as installing an update. */
const ui = require('../ui');
const takePass = (req) => {
  const key = String(req.get('x-install-pass') || '');
  const pass = installPasses.get(key);
  if (pass && pass.session === req.session.token_hash && pass.until >= Date.now()) { installPasses.delete(key); return true; }
  return !hasAccountPassword(req);
};
const uiPeople = () => {
  const ids = ui.invited();
  const rows = db.prepare('SELECT s.id, s.name, s.locked, s.disabled FROM staff s ORDER BY s.name COLLATE NOCASE').all();
  return rows.filter((r) => !r.locked).map((r) => ({ id: r.id, name: r.name, disabled: !!r.disabled, invited: ids.includes(r.id) }));
};
router.get('/ui', A.requireOwnerOr('open.updates'), (req, res) => res.json({ ...ui.status(), people: uiPeople(), needsPassword: hasAccountPassword(req), mode: ui.mode(req) ? 'beta' : 'current' }));
router.get('/ui/download', A.requireOwnerOr('open.updates'), (req, res) => {
  let made;
  try { made = ui.build(req.query.kind === 'beta' ? 'beta' : 'current'); } catch (err) { if (!(err instanceof ui.UiError)) throw err; return res.status(409).json({ error: err.message }); }
  log(req.user, 'ui.downloaded', `${made.kind} UI, version ${made.id}, ${made.files} files`, req);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="psh-ui-${made.kind}-${made.id}.pshui"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(made.buffer);
});
router.post('/ui/install', A.requireOwnerOr('open.updates'), express.raw({ type: () => true, limit: ui.MAX_PACKED }), (req, res) => {
  if (!takePass(req)) { log(req.user, 'update.refused', 'no password given when installing a UI file', req); return res.status(403).json({ error: 'Type your password first.', field: 'password' }); }
  try {
    let asVersion = '';
    try { asVersion = decodeURIComponent(String(req.get('x-ui-version') || '')); } catch { /* not what the page sends */ }
    const out = ui.apply(req.body, req.user.display_name || 'owner', asVersion);
    log(req.user, 'ui.installed', `${out.kind} UI, UI version ${out.version} (${out.id}), ${out.files} files`, req);
    res.json({ result: out, ...ui.status(), people: uiPeople() });
  } catch (err) {
    if (!(err instanceof ui.UiError)) throw err;
    log(req.user, 'update.refused', err.message.slice(0, 200), req);
    res.status(400).json({ error: err.message });
  }
});
router.post('/ui/promote', A.requireOwner, (req, res) => {
  if (!takePass(req)) return res.status(403).json({ error: 'Type your password first.', field: 'password' });
  try {
    const out = ui.promote(req.user.display_name || 'owner');
    log(req.user, 'ui.promoted', `the beta UI (version ${out.id}) was made the current UI for everybody: ${out.written} files changed`, req);
    res.json({ result: out, ...ui.status(), people: uiPeople() });
  } catch (err) { if (!(err instanceof ui.UiError)) throw err; res.status(409).json({ error: err.message }); }
});
router.post('/ui/clear', A.requireOwner, (req, res) => {
  const out = ui.clear(req.user.display_name || 'owner');
  log(req.user, 'ui.cleared', `the beta UI was removed (${out.files} files)`, req);
  res.json({ result: out, ...ui.status(), people: uiPeople() });
});
/* "Updated": the UI release waiting on this copy has been installed on the website. */
router.post('/ui/released', A.requireOwnerOr('open.updates'), (req, res) => {
  if (ui.released(req.user.display_name || 'owner')) log(req.user, 'ui.released', 'the UI release was marked as updated on the website', req);
  res.json({ ...ui.status(), people: uiPeople() });
});
/* Letting one person into the beta, or taking them out of it. */
router.post('/ui/people', A.requireOwnerOr('open.updates'), (req, res) => {
  const id = Number((req.body || {}).staffId); const inside = !!(req.body || {}).invited;
  const who = db.prepare('SELECT id, name, locked FROM staff WHERE id = ?').get(id);
  if (!who) return res.status(404).json({ error: 'That person is not on staff any more.' });
  if (who.locked) return res.status(400).json({ error: 'The owner is always in the beta.' });
  const ids = ui.invited().filter((x) => x !== id);
  if (inside) ids.push(id);
  ui.setInvited(ids);
  log(req.user, inside ? 'ui.invited' : 'ui.kicked', `${who.name} ${inside ? 'was invited to' : 'was taken out of'} the beta UI`, req);
  res.json({ people: uiPeople() });
});

router.post('/updates/install', A.requireOwnerOr('open.updates'),
  express.raw({ type: () => true, limit: updates.MAX_PACKED }),
  (req, res) => {
    /* The owner's own password, the account they are signed in to (see
       ownPassword in students.js). This used to look for a staff ID's
       password; when staff IDs were replaced by accounts there was no such
       password left to match, and every update was refused. */
    /* A pass from /updates/pass (the password was checked there), or, from
       a page of the older kind, the password itself in a header. */
    const pass = installPasses.get(String(req.get('x-install-pass') || ''));
    let sure = { ok: false, status: 403, error: 'That is not your password.' };
    if (pass && pass.session === req.session.token_hash && pass.until >= Date.now()) { installPasses.delete(String(req.get('x-install-pass'))); sure = { ok: true }; }
    else if (!hasAccountPassword(req)) sure = { ok: true };
    else {
      let given = '';
      try { given = decodeURIComponent(String(req.get('x-confirm-password') || '')); } catch { /* not what the page sends */ }
      sure = require('./students').helpers.ownPassword(req, given);
    }
    if (!sure.ok) {
      log(req.user, 'update.refused', 'wrong password given when installing an update', req);
      return res.status(sure.status).json({ error: sure.error, field: 'password' });
    }
    try {
      const out = updates.apply(req.body, req.user.display_name || 'owner');
      /* The version numbers chosen in the first box of the install: the third, or the second and third. */
      try {
        const chosen = JSON.parse(decodeURIComponent(String(req.get('x-version-numbers') || '')) || 'null');
        if (chosen && typeof chosen === 'object') out.version = require('../ui').setCodeNumbers({ second: chosen.second, third: chosen.third });
      } catch (err) { out.versionError = err.message; }
      /* What the owner ticked in the install checklist is held back as Coming soon
         before the new code starts, so nobody sees it early. The rest is simply there. */
      try {
        let held = [];
        try { held = JSON.parse(decodeURIComponent(String(req.get('x-hold') || '')) || '[]'); } catch { held = []; }
        const done = require('../catalog').hold(held);
        if (done.length) log(req.user, 'features.updated', `held back as coming soon when installing: ${done.join(', ')}`, req);
      } catch { /* the update itself is in; statuses can be set in New features */ }
      const what = [`${out.written.length} file${out.written.length === 1 ? '' : 's'} written`];
      if (out.removed.length) what.push(`${out.removed.length} removed`);
      what.push(out.install ? 'needs npm install and a restart' : out.restart ? 'needs a restart' : 'no restart needed');
      if (out.version) what.push(`site version is now ${out.version}`);
      log(req.user, 'update.installed', `version ${out.id} — ${what.join(', ')}`, req);
      res.json({ result: out, status: updates.status() });
    } catch (err) {
      if (!(err instanceof updates.UpdateError)) throw err;
      log(req.user, 'update.refused', err.message.slice(0, 200), req);
      res.status(400).json({ error: err.message });
    }
  });

/*
   Owner only, and deliberately not behind a permission a role could be given:
   this is the one place that shows every sign-in and every refused password.
   IP addresses are never recorded, so the log never has one to show.
*/

/* What the owner did is left out of every log: the log is for seeing what
   everybody else has been doing. Matched by the names the owner is logged
   under -- the owner profile's name, their account's username, and "owner"
   from before accounts. The owner can ask for their own back with ?own=1. */
function ownerActors() {
  const names = new Set(['owner', 'Owner']);
  try {
    for (const s of db.prepare('SELECT id, name FROM staff WHERE locked = 1').all()) {
      names.add(s.name);
      for (const a of db.prepare('SELECT username FROM students WHERE staff_id = ?').all(s.id)) names.add(a.username);
    }
  } catch { /* fine */ }
  return Array.from(names);
}
const notOwnerSql = (names) => `actor NOT IN (${names.map(() => '?').join(',')})`;

router.get('/logs', A.requireOwnerOr('open.logs'), (req, res) => {
  const where = [];
  const args = [];
  const ownerNames = ownerActors();
  if (!(req.user.is_owner && req.query.own === '1')) { where.push(notOwnerSql(ownerNames)); args.push(...ownerNames); }

  const q = clean(req.query.q, 80);
  if (q) {
    where.push('(actor LIKE ? OR action LIKE ? OR detail LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  /* ?group=access,session,password -> any action starting with one of those. */
  const groups = clean(req.query.group, 120).split(',').filter((g) => /^[a-z]{2,20}$/.test(g));
  if (groups.length) {
    where.push(`(${groups.map(() => 'action LIKE ?').join(' OR ')})`);
    args.push(...groups.map((g) => `${g}.%`));
  }

  const action = clean(req.query.action, 60);
  if (action) { where.push('action = ?'); args.push(action); }
  /* Secret roles leave no trace for anyone who cannot see them. */
  if (!require('../secret-roles').canSee(req.user)) where.push("action <> 'staff.secret_role'");

  const actor = clean(req.query.actor, 60);
  if (actor) { where.push('actor = ?'); args.push(actor); }

  // The page sends the start and end of a day in the viewer's own timezone.
  for (const [param, op] of [['since', '>='], ['until', '<=']]) {
    const d = new Date(String(req.query[param] || ''));
    if (req.query[param] && !Number.isNaN(d.getTime())) { where.push(`created_at ${op} ?`); args.push(d.toISOString()); }
  }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  const entries = db.prepare(`
    SELECT id, actor, level, action, detail, agent, created_at AS createdAt
    FROM audit ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);

  res.json({
    entries, limit, offset,
    total: db.prepare(`SELECT COUNT(*) AS n FROM audit ${clause}`).get(...args).n,
    // Everything that has ever been logged, so the filter lists build themselves.
    actions: db.prepare('SELECT action, COUNT(*) AS n FROM audit GROUP BY action ORDER BY n DESC').all().filter((a) => a.action !== 'staff.secret_role' || require('../secret-roles').canSee(req.user)),
    actors: db.prepare('SELECT actor, COUNT(*) AS n FROM audit GROUP BY actor ORDER BY n DESC LIMIT 60').all().filter((a) => (req.user.is_owner && req.query.own === '1') || !ownerNames.includes(a.actor)),
    oldest: (db.prepare('SELECT created_at AS at FROM audit ORDER BY id LIMIT 1').get() || {}).at || null,
  });
});

/* ================================== audit ================================= */
/* The version a role can be given: everything, less the owner's own actions. */

router.get('/audit', A.requirePerm('audit.view'), (req, res) => {
  /* Everything that was logged -- changes, sign-ins, all of it -- except what
     the owner did. IP addresses are never part of this list. */
  const names = ownerActors();
  res.json({
    entries: db.prepare(`SELECT id, actor, level, action, detail, created_at AS createdAt FROM audit
      WHERE ${notOwnerSql(names)} AND action <> 'ai.asked' AND (action <> 'staff.secret_role' OR ?)
      ORDER BY id DESC LIMIT 300`).all(...names, require('../secret-roles').canSee(req.user) ? 1 : 0),
  });
});

/* ================================ dashboard ================================
   Everything the Overview draws, in one answer. That page asks for it every
   few seconds while it is open, so each number on it is its live self and
   nobody presses reload. Every part is only there for somebody whose roles
   open the section it comes from; the rest is simply left out. */
router.get('/dashboard', A.requirePerm('staff.access'), (req, res) => {
  const u = req.user;
  const count = (sql, ...args) => db.prepare(sql).get(...args).n;
  const seesAccounts = ['passwords.manage', 'accounts.rename', 'accounts.disable', 'accounts.delete', 'staff.manage'].some((p) => can(u, p));
  const seesTickets = can(u, 'tickets.view'), seesViewers = can(u, 'viewers.view');
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  const live = presence.liveNow();

  /* The last 14 days as the school's clock has them, oldest first. */
  const DAYS = 14;
  const days = [];
  for (let i = DAYS - 1; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); days.push(d); }
  const from = days[0].toISOString();
  const perDay = (rows) => {
    const out = days.map(() => 0);
    for (const r of rows) { const at = new Date(r.at).getTime(); for (let i = days.length - 1; i >= 0; i--) if (at >= days[i].getTime()) { out[i]++; break; } }
    return out;
  };
  const series = [];
  if (seesViewers) {
    const b = presence.dailyBrowsers(DAYS);
    series.push({ key: 'visitors', label: 'Visitors', one: 'browser', many: 'browsers', values: b.days.map((x) => x.n), since: b.since });
    series.push({ key: 'signins', label: 'Sign-ins', one: 'sign-in', many: 'sign-ins', values: perDay(db.prepare("SELECT created_at AS at FROM audit WHERE action = 'access.signin' AND created_at >= ?").all(from)) });
  }
  if (seesAccounts) series.push({ key: 'accounts', label: 'New accounts', one: 'new account', many: 'new accounts', values: perDay(db.prepare('SELECT created_at AS at FROM students WHERE created_at >= ?').all(from)) });
  if (seesTickets) series.push({ key: 'tickets', label: 'Tickets', one: 'ticket opened', many: 'tickets opened', values: perDay(db.prepare('SELECT created_at AS at FROM tickets WHERE created_at >= ?').all(from)) });

  /* Unread in the staff chat, counted the plain way: everything newer than
     where this reader got to, in the chats they can see. */
  let chatUnread = 0;
  if (can(u, 'chat.use')) {
    try {
      for (const c of require('./chat').helpers.visibleChannels(u)) {
        const read = db.prepare('SELECT last_id FROM chat_reads WHERE channel_id = ? AND who = ?').get(c.id, u.who);
        chatUnread += count('SELECT COUNT(*) AS n FROM chat_messages WHERE channel_id = ? AND id > ? AND who <> ?', c.id, read ? read.last_id : 0, u.who);
      }
    } catch { /* the chat is not there on an older database */ }
  }

  const staffRows = db.prepare('SELECT id FROM staff WHERE disabled = 0').all();
  const hereWho = new Set(live.map((r) => r.who).filter(Boolean));
  const { zoneOf } = require('../titles');
  const sum = seesViewers ? presence.summary() : null;
  /* About how many visit in a day: the average of the full days counted so far,
     up to the last 30 (today is still going, so it is left out). Weekdays on
     their own too, since a school site is quiet at the weekend. */
  let perDayAbout = null;
  if (seesViewers) {
    const full = presence.dailyBrowsers(31).days.slice(0, -1).filter((x) => x.n !== null);
    const mean = (list) => (list.length ? Math.round(list.reduce((a, x) => a + x.n, 0) / list.length) : null);
    const weekdays = full.filter((x) => { const [y, m, dd] = x.day.split('-').map(Number); const wd = new Date(y, m - 1, dd, 12).getDay(); return wd >= 1 && wd <= 5; });
    perDayAbout = { days: full.length, average: mean(full), weekdays: mean(weekdays), busiest: full.length ? Math.max(...full.map((x) => x.n)) : null };
  }

  res.json({
    at: now(),
    kpis: {
      live: seesViewers ? { now: live.length, online: live.filter((r) => presence.stateOf(r) === 'online').length, idle: live.filter((r) => presence.stateOf(r) === 'idle').length } : null,
      visitors: seesViewers ? { today: sum.today, week: sum.week, ever: sum.ever, perDay: perDayAbout } : null,
      accounts: seesAccounts ? {
        total: count('SELECT COUNT(*) AS n FROM students WHERE is_test = 0'), week: count('SELECT COUNT(*) AS n FROM students WHERE is_test = 0 AND created_at >= ?', weekAgo),
        /* How many were made: today (since midnight here), and in the last 7, 30 and 365 days. */
        made: (() => { const since = (ms) => count('SELECT COUNT(*) AS n FROM students WHERE is_test = 0 AND created_at >= ?', new Date(ms).toISOString()); const mid = new Date(); mid.setHours(0, 0, 0, 0);
          return { today: since(mid.getTime()), week: since(Date.now() - 7 * 864e5), month: since(Date.now() - 30 * 864e5), year: since(Date.now() - 365 * 864e5) }; })(),
        staff: count('SELECT COUNT(*) AS n FROM students WHERE staff_id IS NOT NULL'), off: count('SELECT COUNT(*) AS n FROM students WHERE disabled = 1'),
      } : null,
      tickets: seesTickets ? {
        open: count("SELECT COUNT(*) AS n FROM tickets WHERE status <> 'resolved'"), total: count('SELECT COUNT(*) AS n FROM tickets'),
        untaken: count("SELECT COUNT(*) AS n FROM tickets WHERE status <> 'resolved' AND claimed_by IS NULL"), week: count('SELECT COUNT(*) AS n FROM tickets WHERE created_at >= ?', weekAgo),
      } : null,
      staff: { total: staffRows.length, here: staffRows.filter((s) => hereWho.has(`staff:${s.id}`)).length },
    },
    needs: {
      untakenTickets: seesTickets ? count("SELECT COUNT(*) AS n FROM tickets WHERE status <> 'resolved' AND claimed_by IS NULL") : 0,
      unreadTickets: seesTickets ? count(`SELECT COUNT(*) AS n FROM tickets WHERE seen_by_staff = 0${u.is_owner ? ' OR seen_by_owner = 0' : ''}`) : 0,
      recoveryWaiting: can(u, 'passwords.manage') ? count('SELECT COUNT(*) AS n FROM recovery_requests') : 0,
      newApps: can(u, 'apps.review') || can(u, 'apps.decide') ? count("SELECT COUNT(*) AS n FROM applications WHERE status = 'submitted'") : 0,
      openFlags: can(u, 'flags.view') || can(u, 'flags.manage') ? require('../flags').openCount() : 0,
      chatUnread,
    },
    days: days.map((d) => presence.localDay(d)),
    series,
    /* What changed lately, for somebody who may read the change log: the same
       entries as the Changes page, newest first. */
    feed: can(u, 'audit.view') ? (() => { const names = ownerActors(); return db.prepare(`SELECT id, actor, action, detail, created_at AS createdAt FROM audit
      WHERE ${notOwnerSql(names)} AND action <> 'ai.asked' AND (action <> 'staff.secret_role' OR ?)
      ORDER BY id DESC LIMIT 8`).all(...names, require('../secret-roles').canSee(u) ? 1 : 0); })() : null,
    /* The chain of roles, top to bottom, and how many people hold each. */
    chain: (() => {
      /* As the Role ladder has it: only the roles on its table, under the owner's own categories when there are any. */
      const g = ladderGroups(), at = new Map(g.cats.map((c, i) => [c.id, i]));
      const rows = db.prepare("SELECT key, name, color, rank FROM roles WHERE key <> 'member' AND on_ladder <> 0 ORDER BY rank DESC, name").all();
      if (g.cats.length) rows.sort((a, b) => (at.has(g.of[a.key]) ? at.get(g.of[a.key]) : 999) - (at.has(g.of[b.key]) ? at.get(g.of[b.key]) : 999) || b.rank - a.rank || a.name.localeCompare(b.name));
      return rows.map((r) => ({ ...r, zoneName: g.cats.length ? ((g.cats[at.get(g.of[r.key])] || {}).name || 'Other') : zoneOf(r) }));
    })().map((r) => ({
      key: r.key, name: r.name, color: r.color || '', zone: r.zoneName,
      holders: count('SELECT COUNT(*) AS n FROM staff_roles sr JOIN staff s ON s.id = sr.staff_id WHERE sr.role_key = ? AND s.disabled = 0', r.key),
      mine: (u.role_keys || []).includes(r.key),
    })),
    server: u.is_owner ? { upSeconds: Math.round(process.uptime()) } : null,
  });
});

/* The dashboard's graphs over any length of time: ?n=30&unit=d (m minutes,
   h hours, d days, w weeks, mo months, y years). The time is cut into at most
   62 bars -- minutes, hours, days, weeks, months or years, whichever fits --
   and each graph says how many things happened in each. */
router.get('/dashboard/series', A.requirePerm('staff.access'), (req, res) => {
  const u = req.user;
  const UNIT = { m: 60e3, h: 36e5, d: 864e5, w: 6048e5, mo: 30 * 864e5, y: 365 * 864e5 };
  const unit = UNIT[req.query.unit] ? req.query.unit : 'd';
  const n = Math.min(100000, Math.max(1, Math.round(Number(req.query.n) || 14)));
  const span = Math.min(n * UNIT[unit], 20 * UNIT.y);
  const FIXED = [[60e3, 'm'], [5 * 60e3, 'm'], [15 * 60e3, 'm'], [36e5, 'h'], [3 * 36e5, 'h'], [864e5, 'd'], [6048e5, 'w']];
  const fit = FIXED.find(([ms]) => span / ms <= 62);
  const starts = [];
  let kind, stepMs = 0;
  if (fit && fit[1] !== 'd' && fit[1] !== 'w') {
    [stepMs, kind] = fit;
    const end = Math.ceil(Date.now() / stepMs) * stepMs, count = Math.max(1, Math.ceil(span / stepMs));
    for (let i = count; i >= 1; i--) starts.push(new Date(end - i * stepMs));
  } else if (fit) {
    [stepMs, kind] = fit;
    const per = kind === 'w' ? 7 : 1, count = Math.max(1, Math.ceil(span / stepMs));
    for (let i = count - 1; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i * per - (per - 1)); starts.push(d); }
  } else if (span / UNIT.mo <= 62) {
    kind = 'mo';
    for (let i = Math.ceil(span / UNIT.mo) - 1; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(1); d.setMonth(d.getMonth() - i); starts.push(d); }
  } else {
    kind = 'y';
    for (let i = Math.ceil(span / UNIT.y) - 1; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setMonth(0, 1); d.setFullYear(d.getFullYear() - i); starts.push(d); }
  }
  const edges = starts.map((d) => d.getTime()), from = starts[0].toISOString();
  const bucket = (rows) => {
    const out = edges.map(() => 0);
    for (const r of rows) { const at = new Date(r.at).getTime(); let lo = 0, hi = edges.length - 1, hit = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (edges[mid] <= at) { hit = mid; lo = mid + 1; } else hi = mid - 1; } if (hit >= 0) out[hit]++; }
    return out;
  };
  const rowsOf = (sql, ...args) => { try { return db.prepare(sql).all(...args, from); } catch { return []; } };
  const seesAccounts = ['passwords.manage', 'accounts.rename', 'accounts.disable', 'accounts.delete', 'staff.manage'].some((p) => can(u, p));
  const series = [];
  if (can(u, 'viewers.view')) {
    if (kind === 'd') { const b = presence.dailyBrowsers(starts.length); series.push({ key: 'visitors', label: 'Visitors', one: 'browser', many: 'browsers', values: b.days.map((x) => x.n), since: b.since, note: 'Different browsers a day: one person on a phone and a computer is two.' }); }
    series.push({ key: 'signins', label: 'Sign-ins', one: 'sign-in', many: 'sign-ins', values: bucket(rowsOf("SELECT created_at AS at FROM audit WHERE action = 'access.signin' AND created_at >= ?")) });
  }
  if (seesAccounts) series.push({ key: 'accounts', label: 'New accounts', one: 'new account', many: 'new accounts', values: bucket(rowsOf('SELECT created_at AS at FROM students WHERE is_test = 0 AND created_at >= ?')) });
  if (can(u, 'tickets.view')) {
    series.push({ key: 'tickets', label: 'Tickets opened', one: 'ticket opened', many: 'tickets opened', values: bucket(rowsOf('SELECT created_at AS at FROM tickets WHERE created_at >= ?')) });
    series.push({ key: 'replies', label: 'Ticket messages', one: 'ticket message', many: 'ticket messages', values: bucket(rowsOf('SELECT created_at AS at FROM ticket_messages WHERE created_at >= ?')) });
  }
  if (can(u, 'chat.use')) series.push({ key: 'chat', label: 'Staff chat messages', one: 'message', many: 'messages', note: 'Every staff chat together; nothing about who wrote what.', values: bucket(rowsOf('SELECT created_at AS at FROM chat_messages WHERE created_at >= ?')) });
  if (can(u, 'apps.review') || can(u, 'apps.decide') || can(u, 'apps.mark')) series.push({ key: 'apps', label: 'Staff applications', one: 'application', many: 'applications', values: bucket(rowsOf('SELECT created_at AS at FROM applications WHERE created_at >= ?')) });
  if (can(u, 'audit.view')) { const names = ownerActors(); series.push({ key: 'changes', label: 'Changes made', one: 'change', many: 'changes', note: 'Lines in the change log.', values: bucket(rowsOf(`SELECT created_at AS at FROM audit WHERE ${notOwnerSql(names)} AND action NOT IN ('access.signin', 'ai.asked', 'staff.secret_role') AND created_at >= ?`, ...names)) }); }
  res.json({ step: kind, stepMs, starts: starts.map((d) => d.toISOString()), series: series.filter((s) => s.values.length === starts.length) });
});

/* "Refresh everyone": every open page reloads itself on its next heartbeat
   (a few seconds). Nobody is signed out and nothing is changed -- it is the
   same reload an installed update causes. */
router.post('/refresh-everyone', A.requireOwnerOr('site.refresh'), (req, res) => {
  if (!A.allowWithin(`refreshall:${req.user.who}`, 6, 5)) return res.status(429).json({ error: 'That was pressed a lot. Wait a few minutes.' });
  setSetting('refresh_stamp', `${Date.now()}`);
  log(req.user, 'site.refresh', 'refreshed the site for everyone', req);
  res.json({ ok: true, open: presence.liveNow().length });
});

/* Small header badge: how much needs attention. */
router.get('/overview', A.requirePerm('staff.access'), (req, res) => {
  const count = (sql, ...args) => db.prepare(sql).get(...args).n;
  const tickets = can(req.user, 'tickets.view');
  res.json({
    unreadTickets: tickets ? count(`SELECT COUNT(*) AS n FROM tickets WHERE seen_by_staff = 0${req.user.is_owner ? ' OR seen_by_owner = 0' : ''}`) : 0,
    openTickets: tickets ? count("SELECT COUNT(*) AS n FROM tickets WHERE status <> 'resolved'") : 0,
    totalTickets: tickets ? count('SELECT COUNT(*) AS n FROM tickets') : 0,
    // Open tickets nobody has taken yet, and forgotten-login requests still waiting.
    untakenTickets: tickets ? count("SELECT COUNT(*) AS n FROM tickets WHERE status <> 'resolved' AND claimed_by IS NULL") : 0,
    recoveryWaiting: can(req.user, 'passwords.manage') ? count('SELECT COUNT(*) AS n FROM recovery_requests') : 0,
    newApps: can(req.user, 'apps.review') || can(req.user, 'apps.decide') || can(req.user, 'apps.mark') ? count("SELECT COUNT(*) AS n FROM applications WHERE status = 'submitted'") : 0,
    /* Lost & Found: found items waiting to be approved, and chats with something new. */
    lostFound: (() => { try { return require('./lostfound').waiting(req.user); } catch { return 0; } })(),
    /* Messages in application discussions this person has not read. */
    appUnread: (() => { try { return require('./appdisc').unreadAll(req.user).total; } catch { return 0; } })(),
    openFlags: can(req.user, 'flags.view') || can(req.user, 'flags.manage') ? require('../flags').openCount() : 0,
    /* Missed calls and voicemails not looked at yet (Voice Chat). */
    /* The number on Voice Chat. Missed calls only count for somebody who can open the call
       log to see them (without "call history" there was a 1 that could never be looked at
       or cleared); a voicemail counts until its list has been looked at. */
    missedCalls: req.user.staff_id && can(req.user, 'vc.use') ? (() => { try { const me = req.user.who; return (can(req.user, 'vc.history') ? count("SELECT COUNT(*) AS n FROM vc_log WHERE callee = ? AND outcome = 'missed' AND seen = 0", me) : 0) + count('SELECT COUNT(*) AS n FROM vc_voicemail WHERE callee = ? AND heard = 0 AND noticed = 0', me); } catch { return 0; } })() : 0,
    /* Critical actions done since this person last opened that section. */
    newCritical: can(req.user, 'critical.view') || can(req.user, 'critical.manage') ? (() => {
      try {
        const chosen = getSetting('critical_actions', []); if (!Array.isArray(chosen) || !chosen.length) return 0;
        const seen = Number(getSetting(`critical_seen_${req.user.who}`, 0)) || 0, names = ownerActors();
        return count(`SELECT COUNT(*) AS n FROM audit WHERE id > ? AND action IN (${chosen.map(() => '?').join(',')}) AND ${notOwnerSql(names)}`, seen, ...chosen, ...names);
      } catch { return 0; }
    })() : 0,
    // Their own strikes: shown to them, with the reasons.
    myStrikes: req.user.staff_id ? strikesOf(req.user.staff_id) : [], strikeLimit: STRIKE_LIMIT,
    staffIds: can(req.user, 'staff.manage') ? count('SELECT COUNT(*) AS n FROM staff WHERE disabled = 0') : null,
    viewingNow: can(req.user, 'viewers.view') ? presence.liveNow().length : null,
    datesSet: count("SELECT COUNT(*) AS n FROM calendar WHERE date >= date('now', 'localtime')"),
  });
});

module.exports = router;
