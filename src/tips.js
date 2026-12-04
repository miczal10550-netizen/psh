/* The little "New:" pop-ups (Staff → Pop-ups). Each has a title, a line of
   text, who sees it (guests, students, staff), where it sits on the page, and
   whether it is on. They are shown one at a time, in the order the list is
   in; closing one (on that device) brings up the next. Kept in the `tips`
   setting. */
const crypto = require('crypto');
const { db, getSetting, now } = require('./db');

/* Who has seen or closed each pop-up, to count people (not page loads). Only
   a hash is kept for each person or device, so nobody can be read back. */
db.exec(`CREATE TABLE IF NOT EXISTS tip_views (
  tip_id TEXT NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (tip_id, who, kind)
)`);
/* Which group they were in (staff, students, guests), for the counts. Older rows have none. */
try { db.exec("ALTER TABLE tip_views ADD COLUMN aud TEXT NOT NULL DEFAULT ''"); } catch { /* already there */ }
const whoKey = (user, device) => crypto.createHash('sha256').update(user && user.student_id ? `student:${user.student_id}` : user && user.staff_id ? `staff:${user.staff_id}` : `device:${String(device || '').slice(0, 64)}`).digest('hex').slice(0, 32);
function record(tipId, kind, user, device) {
  if (!['seen', 'closed'].includes(kind) || !list().some((t) => t.id === tipId)) return false;
  if (!user && !/^[\w-]{8,64}$/.test(String(device || ''))) return false;
  db.prepare('INSERT OR IGNORE INTO tip_views (tip_id, who, kind, at, aud) VALUES (?,?,?,?,?)').run(tipId, whoKey(user, device), kind, now(), audienceOf(user));
  return true;
}
function stats() {
  const out = {};
  /* Per pop-up: seen and closed, in all and by group: { seen, closed, by: { seen: { staff, students, guests, other }, closed: {...} } } */
  const blank = () => ({ staff: 0, students: 0, guests: 0, other: 0 });
  for (const r of db.prepare('SELECT tip_id, kind, aud, COUNT(*) AS n FROM tip_views GROUP BY tip_id, kind, aud').all()) {
    const o = (out[r.tip_id] = out[r.tip_id] || { seen: 0, closed: 0, by: { seen: blank(), closed: blank() } });
    o[r.kind] += r.n;
    o.by[r.kind][AUDIENCES.includes(r.aud) ? r.aud : 'other'] += r.n;
  }
  return out;
}
/* The ones that are on right now, for the heartbeat: a pop-up switched off
   (or killed) disappears from pages that already have it open. */
const liveIds = () => list().filter((t) => t.on).map((t) => t.id);
const { can } = require('./permissions');

const AUDIENCES = ['guests', 'students', 'staff'];
/* The little pointer on the box: which edge, and where along it. */
const ARROWS = ['none', 'top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right', 'left-top', 'left-middle', 'left-bottom', 'right-top', 'right-middle', 'right-bottom'];
const PLACES = ['profile', 'bottom-right', 'bottom-left', 'top', 'custom'];   // custom: dragged to a spot on the page (pos, in % of the screen)

function clean(input) {
  const out = [];
  const seen = new Set();
  for (const t of Array.isArray(input) ? input.slice(0, 50) : []) {
    if (!t || typeof t !== 'object') continue;
    let id = String(t.id || '').replace(/[^\w-]/g, '').slice(0, 24);
    if (!id || seen.has(id)) id = Math.random().toString(36).slice(2, 10);
    seen.add(id);
    const title = String(t.title || '').trim().slice(0, 80);
    const body = String(t.body || '').trim().slice(0, 300);
    if (!title && !body) continue;
    const audience = (Array.isArray(t.audience) ? t.audience : AUDIENCES).filter((a) => AUDIENCES.includes(a));
    /* Which pages it shows on: a list (none = every page). Older ones had one page, or 'all'. */
    const okPath = (v) => typeof v === 'string' && /^\/[\w/-]{0,40}$/.test(v);
    const pages = Array.from(new Set((Array.isArray(t.pages) ? t.pages : okPath(t.page) ? [t.page] : []).filter(okPath))).slice(0, 40);
    const page = pages.length === 1 ? pages[0] : 'all';   // kept for older pages of the site
    const num = (v) => Math.max(0, Math.min(100, Math.round(Number(v) * 10) / 10 || 0));
    const place = PLACES.includes(t.place) ? t.place : 'profile';
    const spot = (p) => {
      if (!p) return null;
      const out = { x: num(p.x), y: num(p.y) };
      if (['l', 'c', 'r'].includes(p.ax) && ['t', 'm', 'b'].includes(p.ay)) Object.assign(out, { ax: p.ax, ay: p.ay, dx: Math.max(-5000, Math.min(5000, Math.round(Number(p.dx) || 0))), dy: Math.max(-5000, Math.min(5000, Math.round(Number(p.dy) || 0))) });
      return out;
    };
    const pos = place === 'custom' ? spot(t.pos) : null;
    /* Its own spot on a phone, moved separately; none = the computer spot. */
    const posPhone = place === 'custom' ? spot(t.posPhone) : null;
    const arrow = ARROWS.includes(t.arrow) ? t.arrow : place === 'profile' ? 'top-right' : 'none';   // before there was a choice: the profile one pointed up at the button
    out.push({ id, title, body, audience: audience.length ? Array.from(new Set(audience)) : AUDIENCES.slice(), place, pos, posPhone, page, pages, arrow, on: t.on !== false });
  }
  return out;
}
const list = () => clean(getSetting('tips', []));
const audienceOf = (user) => (!user ? 'guests' : can(user, 'staff.access') ? 'staff' : 'students');
const forUser = (user) => { const who = audienceOf(user); return list().filter((t) => t.on && t.audience.includes(who)).map(({ id, title, body, place, pos, posPhone, page, pages, arrow }) => ({ id, title, body, place, pos, posPhone, page, pages, arrow })); };

module.exports = { ARROWS, list, clean, forUser, record, stats, liveIds, AUDIENCES, PLACES };
