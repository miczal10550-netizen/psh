/* Secret roles: a role given to a member of staff that nobody else can see.
   It gives its permissions, but it is kept apart from their ordinary roles, so
   it never shows anywhere others look -- their name's color, their title,
   the members list, a role's count of holders, the ladder -- and it does not
   change who outranks whom. Seen only by the owner, by the person who holds
   it, and by staff whose role has "See and give secret roles". */
const { db, now } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS staff_secret_roles (
  staff_id INTEGER NOT NULL, role_key TEXT NOT NULL, by_who TEXT NOT NULL DEFAULT '', at TEXT NOT NULL,
  PRIMARY KEY (staff_id, role_key)
)`);

const rolesOf = (staffId) => db.prepare(`SELECT r.* FROM staff_secret_roles s JOIN roles r ON r.key = s.role_key
  WHERE s.staff_id = ? ORDER BY r.rank DESC, r.name`).all(staffId);
const canSee = (viewer) => !!viewer && (viewer.is_owner || require('./permissions').can(viewer, 'roles.secret'));
/* What one viewer may see of one person's secret roles. */
const visibleTo = (viewer, staffId) => (canSee(viewer) || (viewer && viewer.staff_id === staffId) ? rolesOf(staffId) : null);
const give = (staffId, roleKey, by) => db.prepare('INSERT OR IGNORE INTO staff_secret_roles (staff_id, role_key, by_who, at) VALUES (?,?,?,?)').run(staffId, roleKey, by || '', now());
const take = (staffId, roleKey) => db.prepare('DELETE FROM staff_secret_roles WHERE staff_id = ? AND role_key = ?').run(staffId, roleKey).changes;
const shape = (r) => ({ key: r.key, name: r.name, color: r.color || '', rank: r.rank });

module.exports = { rolesOf, canSee, visibleTo, give, take, shape };
