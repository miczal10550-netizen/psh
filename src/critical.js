/* Critical actions: a list the owner keeps of things staff can do that the
   owner wants to hear about the moment they happen (sending an update notice,
   posting an announcement, deleting an account...). Every change on the site
   already goes through the audit log (db.js log()); when one is on the list
   and was not done by the owner, the owner is notified at once with who did
   what. */

const CATALOG = [
  ['Site', 'site.notice', 'Send or clear an update notice'],
  ['Site', 'announce.posted', 'Post an announcement'],
  ['Site', 'announce.removed', 'Remove an announcement'],
  ['Site', 'announce.cleared', 'Clear all announcements'],
  ['Site', 'site.mode', 'Change the site mode'],
  ['Site', 'settings.updated', 'Change site settings'],
  ['Site', 'words.updated', 'Change the site text'],
  ['Site', 'poll.created', 'Start a poll'],
  ['Site', 'poll.deleted', 'Delete a poll'],
  ['Schedule', 'template.saved', 'Change a day template (bell times)'],
  ['Schedule', 'template.deleted', 'Delete a day template'],
  ['Schedule', 'calendar.updated', 'Change the calendar'],
  ['Schedule', 'calendar.cleared', 'Clear calendar days'],
  ['Staff', 'staff.created', 'Add somebody to staff'],
  ['Staff', 'staff.deleted', 'Remove somebody from staff'],
  ['Staff', 'staff.role_changed', 'Give or take a role'],
  ['Staff', 'staff.permissions', 'Change one person\'s permissions'],
  ['Staff', 'staff.temp', 'Give a temporary role or permission'],
  ['Staff', 'staff.strike', 'Give a strike'],
  ['Staff', 'staff.updated', 'Suspend, switch off or edit a member of staff'],
  ['Roles', 'role.created', 'Create a role'],
  ['Roles', 'role.updated', 'Edit a role (name, color, permissions)'],
  ['Roles', 'role.deleted', 'Delete a role'],
  ['Accounts', 'student.deleted', 'Delete an account'],
  ['Accounts', 'student.off', 'Disable an account'],
  ['Accounts', 'student.renamed', 'Rename an account'],
  ['Accounts', 'student.reset', 'Give an account a temporary password'],
  ['Accounts', 'account.logins', 'Switch signing in on or off for everybody'],
  ['Accounts', 'account.signout_all', 'Sign everybody out'],
  ['Applications', 'app.reviewed', 'Accept, decline or review a staff application'],
  ['Applications', 'app.open', 'Open or close staff applications'],
  ['Support', 'ticket.deleted', 'Delete a support ticket'],
  ['Chat', 'chat.channel_deleted', 'Delete a chat'],
  ['Chat', 'chat.message_deleted', 'Delete somebody else\'s chat message'],
  ['Chat', 'chat.muted', 'Mute a member of staff'],
  ['Server', 'server.restarted', 'Restart the server'],
  ['Server', 'server.stopped', 'Stop the server'],
  ['Server', 'update.installed', 'Install an update'],
  ['Server', 'backup.downloaded', 'Download a backup'],
  ['Server', 'lockdown.on', 'Start an emergency staff lockout'],
  ['Server', 'view.as', 'View the site as somebody else'],
].map(([group, key, label]) => ({ group, key, label }));
const LABEL = new Map(CATALOG.map((c) => [c.key, c.label]));

let cache = { at: 0, set: new Set() };
function chosen(db) {
  if (Date.now() - cache.at < 3000) return cache.set;
  let list = [];
  try { const row = db.prepare("SELECT value FROM settings WHERE key = 'critical_actions'").get(); list = row ? JSON.parse(row.value) : []; } catch { list = []; }
  cache = { at: Date.now(), set: new Set(Array.isArray(list) ? list : []) };
  return cache.set;
}
const forget = () => { cache.at = 0; };

/* Called by log() after every entry. Never throws. */
function check(db, actorUser, action, detail) {
  try {
    if (!actorUser || actorUser.is_owner) return;                 // the owner is not told about themselves
    if (!chosen(db).has(action)) return;
    const owners = db.prepare('SELECT id FROM staff WHERE locked = 1 AND disabled = 0').all().map((r) => `staff:${r.id}`);
    if (!owners.length) return;
    const who = actorUser.display_name || actorUser.username || 'Somebody';
    const what = LABEL.get(action) || action;
    require('./push').toPeople(owners, { title: `Critical action: ${who}`, body: `${what}${detail ? ` — ${String(detail).slice(0, 160)}` : ''}`, url: '/staff#critical', tag: `critical-${Date.now()}` }, '', true);
  } catch { /* the section's own list still shows it */ }
}

module.exports = { CATALOG, LABEL, check, forget };
