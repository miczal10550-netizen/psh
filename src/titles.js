/* What a member of staff is called, and the color of their name.

   Somebody can hold several roles, but they are listed under one heading and
   their name has one color. Three zones decide which:

   The order of the roles (Staff -> Roles) decides: the highest role a person
   holds is their heading and the color of their name. Move a role up or
   down there and the people holding it change with it.

   1. Leadership -- Owner, Head Administrator, Administrator, Jr. Admin,
      Moderator. Never combined.
   2. Operational -- Schedule Keeper, Calendar Helper and the three Support
      tiers. With no leadership role these combine: two or three of them
      together have a heading and a color of their own (below). Of two
      Support tiers held together only the higher counts.
   3. Entry -- Trainee, Applicant. Stand alone; any role from the zones above
      replaces them.

   A role that is in none of these (one the owner made up) is used as it is,
   by its place in the order of roles, when nothing above applies.

   The chain, top to bottom, is the order of the roles themselves (Staff ->
   Role ladder). This file never decides who outranks whom; it only names
   people and, for a support ticket, picks the tag beside their name. */

const LEADERSHIP = new Set(['owner', 'head-admin', 'admin', 'jr-admin', 'moderator']);
const SCHEDULE = 'scheduler', CALENDAR = 'calendar-helper';
const SUPPORT = ['senior-support', 'support', 'junior-support'];   // highest first
const ENTRY = ['trainee', 'applicant'];

/* The colors of the roles themselves, by key. Applied once to the roles (see
   db.js); after that a role's color is whatever the Roles page says. */
const ROLE_COLORS = {
  owner: '#991b1b', 'head-admin': '#ef4444', admin: '#f97316', 'jr-admin': '#f87171', moderator: '#eab308',
  scheduler: '#3b82f6', 'calendar-helper': '#0ea5e9', 'senior-support': '#10b981', support: '#22c55e', 'junior-support': '#84cc16',
  trainee: '#94a3b8', applicant: '#64748b',
};

/* Combined headings: [has Schedule Keeper, has Calendar Helper, support tier or ''] */
const COMBOS = {
  'S+C+senior-support': ['Operations Lead', '#4f46e5'],
  'S+C+support': ['Operations Coordinator', '#3b82f6'],
  'S+C+junior-support': ['Junior Operations Coordinator', '#0ea5e9'],
  'S+C': ['Senior Scheduler', '#2563eb'],
  'S+senior-support': ['Lead Operations Support', '#0284c7'],
  'S+support': ['Schedule & Support Specialist', '#0ea5e9'],
  'S+junior-support': ['Schedule Coordinator', '#38bdf8'],
  'C+senior-support': ['Calendar & Support Lead', '#14b8a6'],
  'C+support': ['Calendar & Support Helper', '#06b6d4'],
  'C+junior-support': ['Assistant Coordinator', '#2dd4bf'],
};

/* roles: [{ key, name, color }] as held, highest first.
   -> { title, color, key, order }   key: the role the heading stands for ('' for a combined one)
                                     order: where the heading sorts in a list (lower is higher up) */
function titleOf(roles) {
  const list = (roles || []).filter((r) => r.key !== 'member');
  const held = new Map(list.map((r) => [r.key, r]));
  /* Where a heading sorts in a list: Owner first, then by the role's place in
     the order of roles, whatever numbers the ranks happen to be. */
  const place = (r) => 2 - Math.max(Number(r.rank) || 0, 0) / 1000;
  const as = (r) => ({ title: r.name, color: r.color || '', key: r.key, order: place(r) });
  if (!list.length) return { title: '', color: '', key: '', order: 99 };
  if (list[0].key === 'owner') return as(list[0]);   // a role placed above Owner goes first, like any other

  /* The highest role held decides. The roles arrive highest first, in the
     order they are in on the Roles page -- so moving a role up or down there
     changes whose heading and color it is. */
  const top = list[0];
  const operational = (r) => r.key === SCHEDULE || r.key === CALENDAR || SUPPORT.includes(r.key);

  /* One exception, and only among the operational roles: somebody whose
     highest role is one of them, and who holds two or three kinds of them,
     goes by the combined heading for that mix. */
  if (operational(top)) {
    const s = held.has(SCHEDULE), c = held.has(CALENDAR), tier = SUPPORT.find((k) => held.has(k)) || '';
    const parts = [s ? 'S' : null, c ? 'C' : null, tier || null].filter(Boolean);
    if (parts.length >= 2) {
      const [title, color] = COMBOS[parts.join('+')];
      // The combined heading's name, in the color of the highest role they hold: whatever hex code that role has.
      return { title, color: top.color || color, key: '', order: place(top) - 0.001 * parts.length };
    }
    // Two Support tiers and nothing else: the higher of them, by the order of roles.
  }
  return as(top);
}

/* ------------------------------ the admin chain ------------------------------
   Which rung a role is: 'owner', 'head-admin', 'admin', 'jr-admin', 'support',
   or '' for anything else.

   Administrator and Jr. Admin are told apart by what the role is CALLED
   before what its key says: on this site the two were renamed into each
   other long ago (the role with the key "admin" is the one called Jr. Admin),
   and people are given roles by name. The key only decides when the name
   says nothing. */
const isHeadName = (n) => /\bhead\b.*\badmin/i.test(n || '');
const isJrName = (n) => /\b(jr|junior)\b\.?\s*admin/i.test(n || '');
const isAdminName = (n) => /^\s*admin(istrator)?s?\s*$/i.test(n || '');
function slotOf(role) {
  if (!role) return '';
  if (role.key === 'owner') return 'owner';
  if (role.key === 'head-admin' || isHeadName(role.name)) return 'head-admin';
  if (isJrName(role.name)) return 'jr-admin';
  if (isAdminName(role.name)) return 'admin';
  if (role.key === 'admin' || role.key === 'jr-admin') return role.key;
  if (SUPPORT.includes(role.key) || /\bsupport\b/i.test(role.name || '')) return 'support';
  return '';
}

/* The tag beside somebody's name on a support ticket. The highest of these
   they hold, whatever else they hold with it:
     Owner > Head Admin > Admin > Jr Admin > Support (any Support tier).
   -> { kind, text } or null when they hold none of them (the tag is then
   their usual heading). */
const BADGES = [['owner', 'Owner'], ['head-admin', 'Head Admin'], ['admin', 'Admin'], ['jr-admin', 'Jr Admin'], ['support', 'Support']];
function badgeOf(roles) {
  const slots = new Set((roles || []).map(slotOf));
  const hit = BADGES.find(([kind]) => slots.has(kind));
  return hit ? { kind: hit[0], text: hit[1] } : null;
}

/* Which part of the chain a role belongs to, for the small role hierarchy. */
function zoneOf(role) {
  const slot = slotOf(role);
  if (slot && slot !== 'support') return 'Leadership';
  if (LEADERSHIP.has(role.key)) return 'Leadership';
  if (role.key === SCHEDULE || role.key === CALENDAR) return 'Operations';
  if (slot === 'support') return 'Support';
  if (ENTRY.includes(role.key)) return 'Entry';
  return 'Other';
}

/* Which heading somebody is listed under in the members list. Their usual
   heading (titleOf) if the role behind it is shown as its own group; if not,
   the highest of their other roles that is -- the way a chat server lists you
   under your highest role that is "displayed separately". With none, Online.
   roles: as held, highest first, each with `hoist` (0 = not shown apart).
   -> { title, key, order } */
function memberGroup(roles, head) {
  const list = (roles || []).filter((r) => r.key !== 'member');
  const shown = (r) => r && r.hoist !== 0;
  const behind = head.key ? list.find((r) => r.key === head.key) : list[0];
  if (behind && shown(behind)) return { title: head.title, key: head.key, order: head.order };
  /* Worked out again from only the roles that are shown apart, by the same
     rules -- so two or three of those together still get their combined name
     ("Schedule & Support Specialist"). */
  const rest = list.filter((r) => r !== behind && shown(r));
  if (!rest.length) return { title: 'Online', key: '', order: 50 };
  const again = titleOf(rest);
  return { title: again.title, key: again.key, order: again.order };
}

module.exports = { titleOf, ROLE_COLORS, slotOf, badgeOf, zoneOf, memberGroup };
