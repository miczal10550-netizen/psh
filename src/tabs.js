/* Which tabs each person sees. Set in Staff → Tabs.

   Every tab is either shown to everybody or hidden from everybody, with a list
   of exceptions -- people (by their id, "student:5" / "staff:3") or groups
   ("group:guests", "group:students", "group:staff"). A hidden tab is left off
   the top bar, the phone menu and My Stuff, and its page cannot be opened.
   The owner always sees every tab, so nobody can lock the owner out. The
   countdown cannot be hidden: it is where everybody lands. */
const { getSetting } = require('./db');
const { can } = require('./permissions');

const TABS = [
  ['/schedule', 'Schedule', 'Top bar'],
  ['/calendar', 'Calendar', 'Top bar'],
  ['/clock', 'Clock', 'Top bar'],
  ['/announcements', 'Announcements', 'Top bar'],
  ['/polls', 'Polls', 'Top bar'],
  ['/lost-found', 'Lost & Found', 'Top bar'],
  ['/my-stuff', 'My Stuff', 'Top bar'],
  ['/planner', 'Planner', 'In My Stuff'],
  ['/grades', 'Grades', 'In My Stuff'],
  ['/flashcards', 'Flashcards', 'In My Stuff'],
  ['/focus', 'Focus', 'In My Stuff'],
  ['/attendance', 'Attendance', 'In My Stuff'],
  ['/support', 'Support', 'Top bar'],
  ['/apps', 'Staff Apps', 'Top bar'],
  ['/list-updates', 'List updates', 'Top bar'],
  ['/staff', 'Staff', 'Top bar'],
].map(([href, label, where]) => ({ href, label, where }));
const KNOWN = new Set(TABS.map((t) => t.href));

const rules = () => {
  const v = getSetting('tab_rules', {});
  const out = v && typeof v === 'object' ? { ...v } : {};
  if (out['/backpack'] && !out['/my-stuff']) out['/my-stuff'] = out['/backpack'];   // the tab's first address
  delete out['/backpack'];
  return out;
};

/* The groups somebody is in, plus themselves. */
function tokensOf(user) {
  if (!user) return ['group:guests'];
  const out = [user.who];
  out.push(user.staff_id && can(user, 'staff.access') ? 'group:staff' : 'group:students');
  return out;
}

/* -> the tab paths this person may not see. */
function hiddenFor(user) {
  if (user && user.is_owner && !user.preview) return [];
  const mine = new Set(tokensOf(user));
  const out = [];
  for (const [href, r] of Object.entries(rules())) {
    if (!KNOWN.has(href) || !r) continue;
    const listed = (Array.isArray(r.people) ? r.people : []).some((t) => mine.has(t));
    if (r.hidden ? !listed : listed) out.push(href);
  }
  /* Inside My Stuff: hiding My Stuff hides everything in it. */
  if (out.includes('/my-stuff')) for (const p of ['/planner', '/grades', '/flashcards', '/focus']) if (!out.includes(p)) out.push(p);
  return out;
}

/* Express: a hidden page sends the person to the countdown instead. */
const guard = (href) => (req, res, next) => (hiddenFor(req.user).includes(href) ? res.redirect('/') : next());

module.exports = { TABS, KNOWN, rules, hiddenFor, guard };
