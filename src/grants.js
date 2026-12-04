/* Person permissions: one member of staff may do one thing to certain other
   members of staff -- "Bob may mute Carl" -- without the general permission
   for it, and whatever their levels. Set by the owner in Staff → Person
   permissions. Nobody can be given anything over the owner.

   Each action matches the general permissions that already allow it, so the
   routes let somebody through when they have either one. */
const { db, now } = require('./db');
const { can } = require('./permissions');

db.exec(`
CREATE TABLE IF NOT EXISTS staff_grants (
  actor_id   INTEGER NOT NULL,
  action     TEXT NOT NULL,
  target_id  INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (actor_id, action, target_id)
);`);

const ACTIONS = {
  suspend: { label: 'Suspend them, and lift it', perms: ['staff.manage', 'staff.suspend'] },
  strike:  { label: 'Give and remove strikes', perms: ['staff.manage', 'staff.strike'] },
  mute:    { label: 'Mute them in the staff chat', perms: ['chat.manage', 'staff.mute'] },
  roles:   { label: 'Give and take their roles', perms: ['staff.roles', 'staff.manage'] },
  temp:    { label: 'Give temporary roles and permissions', perms: ['staff.temp'] },
  edit:    { label: 'Edit their name and email, switch them off', perms: ['staff.manage'] },
  remove:  { label: 'Remove them from staff', perms: ['staff.manage', 'staff.remove'] },
};

const has = (user, action, targetId) => {
  if (!user || !user.staff_id || !ACTIONS[action] || !targetId) return false;
  try { return !!db.prepare('SELECT 1 FROM staff_grants WHERE actor_id = ? AND action = ? AND target_id = ?').get(user.staff_id, action, Number(targetId)); } catch { return false; }
};
const mine = (user) => {
  if (!user || !user.staff_id) return [];
  try { return db.prepare('SELECT action, target_id AS target FROM staff_grants WHERE actor_id = ?').all(user.staff_id); } catch { return []; }
};

/* Express: through with the general permission (the route still checks
   levels), or with a person permission for this target (req.granted: the
   level check is skipped). `param` names where the target's staff id is. */
const allowOn = (action, param = 'id') => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (ACTIONS[action].perms.some((p) => can(req.user, p))) return next();
  if (has(req.user, action, req.params[param])) { req.granted = true; return next(); }
  res.status(403).json({ error: 'Your role does not allow that.' });
};

module.exports = { ACTIONS, has, mine, allowOn, now };
