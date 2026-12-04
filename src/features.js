/* Staff → Features: parts of the site's pages switched off, marked "Coming
   soon", hidden or renamed -- for everybody or only some people. Each rule
   points at one part of a page (picked in a preview) and is applied by the
   page itself as it draws (public/js/common.js, Features). It changes what
   the pages show and let you press; it is not a lock on the server (that is
   what permissions and Tabs are for). The owner always sees the real site.

   A rule: { id, page: '/path' | 'all', sel, text, name, state: on|off|soon|hidden,
             rename, soon, note, groups: [guests|students|staff], people: [who], except: [who] }
   Kept in the `feature_rules` setting. */
const { getSetting } = require('./db');
const { can } = require('./permissions');

const STATES = ['on', 'off', 'soon', 'hidden'];
const GROUPS = ['guests', 'students', 'staff'];
const WHO = /^(staff|student):\d+$/;
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

function clean(input) {
  const out = [], seen = new Set();
  for (const r of Array.isArray(input) ? input.slice(0, 300) : []) {
    if (!r || typeof r !== 'object') continue;
    let id = str(r.id, 24).replace(/[^\w-]/g, '');
    if (!id || seen.has(id)) id = Math.random().toString(36).slice(2, 10);
    seen.add(id);
    /* The part, as found on a computer and on a phone (the pages are laid out differently). */
    const sel = str(r.sel, 400), selPhone = str(r.selPhone, 400);
    if (!sel && !selPhone) continue;
    const devices = (Array.isArray(r.devices) ? r.devices : ['computer', 'phone']).filter((d) => ['computer', 'phone'].includes(d));
    const page = typeof r.page === 'string' && (r.page === 'all' || /^\/[\w/-]{0,40}$/.test(r.page)) ? r.page : 'all';
    const list = (v) => Array.from(new Set((Array.isArray(v) ? v : []).map(String).filter((x) => WHO.test(x)))).slice(0, 300);
    out.push({
      id, page, sel, selPhone, devices: devices.length ? Array.from(new Set(devices)) : ['computer'], text: str(r.text, 120), name: str(r.name, 80),
      state: STATES.includes(r.state) ? r.state : 'off',
      rename: str(r.rename, 80), soon: str(r.soon, 40) || 'Coming soon', note: str(r.note, 160),
      look: ['badge', 'tag', 'cover'].includes(r.look) ? r.look : 'auto',   // how Coming soon / Not available shows: picked by size, or chosen
      groups: Array.from(new Set((Array.isArray(r.groups) ? r.groups : GROUPS).filter((g) => GROUPS.includes(g)))),
      people: list(r.people), except: list(r.except),
    });
  }
  return out;
}
const list = () => clean(getSetting('feature_rules', []));

const groupOf = (user) => (!user ? 'guests' : can(user, 'staff.access') ? 'staff' : 'students');
const whoOf = (user) => [user && user.staff_id ? `staff:${user.staff_id}` : null, user && user.student_id ? `student:${user.student_id}` : null].filter(Boolean);

/* The rules that apply to this person. The owner is included only in what is
   set for everybody (all three groups) -- and never on the staff console's
   own page, so the owner can always come back and change it. (A preview
   "as" somebody else gets theirs.) */
function forUser(user) {
  const owner = user && user.is_owner && !user.preview;
  const g = groupOf(user), me = whoOf(user);
  return list().filter((r) => {
    if (owner) return r.groups.length === GROUPS.length && r.page !== '/staff' && !me.some((w) => r.except.includes(w));
    if (me.some((w) => r.except.includes(w))) return false;
    return r.groups.includes(g) || me.some((w) => r.people.includes(w));
  }).map(({ id, page, sel, selPhone, devices, text, state, rename, soon, note, look }) => ({ id, page, sel, selPhone, devices, text, state, rename, soon, note, look }));
}

/* A short fingerprint of this person's rules, sent with every heartbeat: when it
   changes, open pages fetch the new rules and redraw those parts in place. */
const stampFor = (user) => require('crypto').createHash('sha1').update(JSON.stringify(forUser(user))).digest('hex').slice(0, 12);

module.exports = { list, clean, forUser, stampFor, STATES, GROUPS };
