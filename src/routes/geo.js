/* Staff -> Locations: the city and state visitors are roughly in, and bans.
   See src/geo.js for what is kept. No route here returns an IP address or its
   fingerprint: there is no address stored to return. Each part has its own
   permission (src/permissions.js, "Locations"). */
const express = require('express');
const { db, log, getSetting } = require('../db');
const { can } = require('../permissions');
const A = require('../auth');
const geo = require('../geo');

const router = express.Router();
const PERMS = ['geo.names', 'geo.view', 'geo.people', 'geo.manage', 'geo.clear', 'geo.bans', 'geo.tempban', 'geo.ban', 'geo.banplace', 'geo.banstaff', 'geo.unban'];
const bad = (res, error, code = 400) => res.status(code).json({ error });
router.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (!PERMS.some((p) => can(req.user, p))) return res.status(403).json({ error: 'Your role does not allow that.' });
  next();
});
const addrName = (id) => { if (!id) return ''; const a = db.prepare('SELECT id, name FROM geo_addr WHERE id = ?').get(id); return a ? a.name || `Address ${a.id}` : ''; };
const shapeMove = (m) => ({ address: addrName(m.addr_id), id: m.id, name: m.who ? m.name || 'Account' : 'Guest', kind: m.kind, city: m.city, region: m.region, country: m.country, from: m.came_from, at: m.at });
const need = (...perms) => (req, res, next) => (perms.some((p) => can(req.user, p)) ? next() : res.status(403).json({ error: 'Your role does not allow that.' }));

router.get('/', (req, res) => {
  const u = req.user, out = { on: geo.isOn() };
  if (can(u, 'geo.manage')) { out.wanted = getSetting('geo_on', false) === true; out.file = geo.fileInfo(); }
  if (can(u, 'geo.view') || can(u, 'geo.people')) {
    /* One line per person: an account by its account, a guest by their browser; the place they were last in. */
    const rows = db.prepare('SELECT * FROM geo_places ORDER BY last_at DESC LIMIT 4000').all();
    const seen = new Map();
    for (const r of rows) {
      const key = r.who || `guest:${r.vid}`;
      if (!seen.has(key)) seen.set(key, { address: addrName(r.addr_id), ref: r.id, name: r.who ? r.name || 'Account' : 'Guest', kind: r.kind, city: r.city, region: r.region, country: r.country, lastAt: r.last_at });
    }
    const people = [...seen.values()];
    const tally = new Map();
    for (const p of people) { const k = `${p.city}\t${p.region}\t${p.country}`; const t = tally.get(k) || { city: p.city, region: p.region, country: p.country, people: 0, accounts: 0, guests: 0 }; t.people++; if (p.kind === 'guest') t.guests++; else t.accounts++; tally.set(k, t); }
    out.total = people.length;
    out.places = [...tally.values()].sort((a, b) => b.people - a.people).slice(0, 200);
    /* Every location anybody has been seen in (the last 90 days), not only where each person is now. */
    out.locations = db.prepare(`SELECT city, region, country, COUNT(DISTINCT CASE WHEN who = '' THEN 'g:' || vid ELSE who END) AS people,
        COUNT(DISTINCT CASE WHEN who = '' THEN NULL ELSE who END) AS accounts, COUNT(DISTINCT CASE WHEN who = '' THEN vid END) AS guests, MIN(first_at) AS firstAt, MAX(last_at) AS lastAt
      FROM geo_places GROUP BY country, region, city ORDER BY lastAt DESC LIMIT 500`).all();
    if (can(u, 'geo.people')) {
      out.people = people.slice(0, 600);
      out.history = db.prepare('SELECT * FROM geo_moves ORDER BY id DESC LIMIT 300').all().map(shapeMove);
      out.historyTotal = db.prepare('SELECT COUNT(*) AS n FROM geo_moves').get().n;
    }
  }
  /* The addresses themselves: never shown, only a number each and the name staff gave it. */
  if (can(u, 'geo.view') || can(u, 'geo.names') || can(u, 'geo.people')) {
    const names = can(u, 'geo.people');
    out.addresses = db.prepare('SELECT * FROM geo_addr ORDER BY last_at DESC LIMIT 400').all().map((a) => {
      const users = db.prepare("SELECT who, MAX(name) AS name, COUNT(DISTINCT vid) AS browsers FROM geo_places WHERE addr_id = ? GROUP BY who").all(a.id);
      const accounts = users.filter((x) => x.who), guests = users.filter((x) => !x.who).reduce((n, x) => n + x.browsers, 0);
      return { id: a.id, name: a.name, city: a.city, region: a.region, country: a.country, firstAt: a.first_at, lastAt: a.last_at, accounts: accounts.length, guests, who: names ? accounts.map((x) => x.name || 'Account').slice(0, 12) : null };
    });
  }
  if (can(u, 'geo.bans') || can(u, 'geo.unban')) out.bans = geo.listBans();
  res.json(out);
});

/* One person's history: every place they turned up in, newest first, and how long they were seen in each. ?ref= a row of the People list. */
router.get('/history', need('geo.people'), (req, res) => {
  const row = db.prepare('SELECT * FROM geo_places WHERE id = ?').get(Number(req.query.ref) || 0);
  if (!row) return bad(res, 'That person is no longer in the list.', 404);
  const mine = row.who ? ['who = ?', row.who] : ["vid = ? AND who = ''", row.vid];
  res.json({
    name: row.who ? row.name || 'Account' : 'Guest',
    moves: db.prepare(`SELECT * FROM geo_moves WHERE ${mine[0]} ORDER BY id DESC LIMIT 300`).all(mine[1]).map(shapeMove),
    places: db.prepare(`SELECT city, region, country, MIN(first_at) AS firstAt, MAX(last_at) AS lastAt FROM geo_places WHERE ${mine[0]} GROUP BY country, region, city ORDER BY lastAt DESC`).all(mine[1]),
  });
});

/* Give an address a name ("School Wi-Fi"), or take it away with an empty one. */
router.put('/addresses/:id', need('geo.names'), (req, res) => {
  const a = db.prepare('SELECT * FROM geo_addr WHERE id = ?').get(Number(req.params.id) || 0);
  if (!a) return bad(res, 'That address is no longer in the list.', 404);
  const name = String((req.body || {}).name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}|[0-9a-f]{1,4}:[0-9a-f:]{6,}/i.test(name)) return bad(res, 'A name cannot be an IP address. Addresses are not kept or shown anywhere on the site.');
  if (name && db.prepare('SELECT 1 FROM geo_addr WHERE lower(name) = lower(?) AND id <> ?').get(name, a.id)) return bad(res, `Another address is already called ${name}.`);
  db.prepare('UPDATE geo_addr SET name = ? WHERE id = ?').run(name, a.id);
  log(req.user, 'geo.name', name ? `Address ${a.id} is now called "${name}"${a.name ? ` (was "${a.name}")` : ''}` : `Address ${a.id} no longer has a name (was "${a.name}")`, req);
  res.json({ ok: true, name });
});

router.post('/download', need('geo.manage'), (req, res) => { geo.download(); geo.setOn(true); log(req.user, 'geo.download', 'location file download started; locations switched on', req); res.json({ ok: true }); });
router.post('/on', need('geo.manage'), (req, res) => { const on = !!(req.body || {}).on; geo.setOn(on); log(req.user, 'geo.switch', on ? 'locations switched on' : 'locations switched off', req); res.json({ ok: true, on: geo.isOn() }); });
router.delete('/records', need('geo.clear'), (req, res) => { geo.clear(); log(req.user, 'geo.clear', 'the list of locations was deleted', req); res.json({ ok: true }); });
router.delete('/file', need('geo.manage'), (req, res) => { geo.setOn(false); geo.removeFile(); log(req.user, 'geo.remove', 'location file removed; locations switched off', req); res.json({ ok: true }); });

/* Ban a person (a row of the list) or a place. { target, hours, reason, check }
   hours: how long, or nothing for a ban with no end. check: only say what it
   would do -- whether it would hold the person asking -- and change nothing. */
router.post('/bans', need('geo.ban', 'geo.tempban'), (req, res) => {
  const b = req.body || {}, u = req.user;
  const hours = b.hours === null || b.hours === undefined || b.hours === '' ? null : Number(b.hours);
  if (hours !== null && (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 366)) return bad(res, 'A ban for a while lasts from a part of an hour up to a year.');
  if (hours === null && !can(u, 'geo.ban')) return bad(res, 'Your role can only ban for a set time.', 403);
  if (hours !== null && !can(u, 'geo.tempban') && !can(u, 'geo.ban')) return bad(res, 'Your role does not allow that.', 403);
  const d = geo.describe(b.target);
  if (d.error) return bad(res, d.error);
  if (d.kind === 'place' && !can(u, 'geo.banplace')) return bad(res, 'Your role cannot ban a whole city or state.', 403);
  if (d.address && !can(u, 'geo.banplace')) return bad(res, 'Your role cannot ban a whole address.', 403);
  if (d.kind === 'person' && !d.address && !can(u, 'geo.people')) return bad(res, 'Your role does not allow that.', 403);
  if (d.kind === 'person' && d.who.startsWith('staff:')) {
    const target = db.prepare('SELECT locked FROM staff WHERE id = ?').get(Number(d.who.slice(6)) || 0);
    if (target && target.locked && !u.is_owner) return bad(res, 'Only the owner can ban the owner.', 403);
    if (!can(u, 'geo.banstaff')) return bad(res, 'Your role cannot ban a staff member.', 403);
  }
  const you = geo.wouldHold(d, req);
  if (b.check) return res.json({ label: d.label, kind: d.kind, includesYou: you, addresses: d.hashes.length });
  const ban = geo.addBan(d, hours, b.reason, u.display_name || u.username || 'staff');
  log(u, hours === null ? 'geo.ban' : 'geo.tempban', `${d.label}${d.kind === 'person' ? ` (last seen in ${[d.city, d.region].filter(Boolean).join(', ') || 'an unknown place'})` : ''}${hours === null ? '' : ` for ${hours} hour${hours === 1 ? '' : 's'}`}${ban.reason ? ` — ${ban.reason}` : ''}`, req);
  res.status(201).json({ ok: true, includesYou: you });
});
router.post('/bans/:id/lift', need('geo.unban'), (req, res) => {
  const b = geo.liftBan(req.params.id, req.user.display_name || req.user.username || 'staff');
  if (!b) return bad(res, 'That ban is already over.', 404);
  log(req.user, 'geo.unban', b.label, req);
  res.json({ ok: true });
});
router.post('/exempt/drop', need('geo.unban'), (req, res) => {
  const row = geo.dropExempt((req.body || {}).key);
  if (!row) return bad(res, 'That is no longer on the list.', 404);
  log(req.user, 'geo.exempt.drop', `${row.label} can be banned again`, req);
  res.json({ ok: true });
});

module.exports = router;
