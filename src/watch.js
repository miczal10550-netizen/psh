const { allSettings } = require('./db');
const { can } = require('./permissions');

/* Who is allowed to watch the countdown at all. The keys are the old ones in
   the database; the staff screen shows them as:
   public ("Open")          -- anybody, no account needed
   normal ("Accounts only") -- only somebody signed in to an account
   construction             -- the "back shortly" page, for the groups chosen */
/* Under construction, for whom: any of guests (not signed in), students
   (signed in, not staff) and staff. Those get the "back shortly" page; the
   rest see the site as if it were Open. The owner always sees the site, and
   the staff console itself always works, so it can be switched back. */
const AUDIENCES = ['guests', 'students', 'staff'];
const audienceOf = (user) => (!user ? 'guests' : can(user, 'staff.access') ? 'staff' : 'students');
function constructionFor() {
  const v = allSettings().construction_for;
  const list = Array.isArray(v) ? v.filter((x) => AUDIENCES.includes(x)) : [];
  return list.length ? list : ['guests', 'students'];
}

function watchState(req, { console = false } = {}) {
  const mode = allSettings().site_mode;
  if (mode === 'construction') {
    if (req.user && req.user.is_owner && !req.user.preview) return { allowed: true, reason: 'owner' };
    if (!console && constructionFor().includes(audienceOf(req.user))) return { allowed: false, reason: 'construction' };
    return { allowed: true, reason: 'public' };
  }
  if (mode === 'public') return { allowed: true, reason: 'public' };
  return req.user ? { allowed: true, reason: 'session' } : { allowed: false, reason: 'gate' };
}

const requireWatch = (req, res, next) => {
  const state = watchState(req);
  if (state.allowed) return next();
  res.status(state.reason === 'construction' ? 503 : 401)
    .json({ error: state.reason === 'construction' ? 'The site is under construction.' : 'Sign in to view this.' });
};

module.exports = { watchState, requireWatch, constructionFor, AUDIENCES };
