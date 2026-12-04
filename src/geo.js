/* Locations: roughly where the site's visitors are -- a city and a state.

   How it works, and what it keeps:
   - When a browser checks in, its IP address is looked up in a location file
     kept on this server (data/geo/city.mmdb). Nothing is sent to anybody else:
     the lookup happens here.
   - Only the answer is written down: the city, the state and the country,
     against the account's name or "Guest". The IP address itself is never
     written to the database, a log or a file, and no page or route returns
     one -- the owner cannot see them either. It is held in memory just long
     enough to avoid looking the same address up twice.
   - So that somebody can be banned, a scrambled fingerprint of the address is
     kept beside the browser or account it came from (geo_ips). It is made
     with a key that only this server has (data/vault.key, which is not in the
     database or in a backup), so the address cannot be read back from it; it
     can only be compared with the fingerprint of the next visitor.
   - Bans (the second half of this file): a person -- their account, their
     browser and every address they were seen on -- or everybody in a city or
     a state, for good or until a time. A banned visitor gets a page saying so
     and nothing else, except the sign-in page.
   - It is off until the owner downloads the location file (Staff -> Locations),
     and can be switched off again; the list can be deleted at any time.

   The file is the free "IP to City Lite" database from DB-IP (db-ip.com),
   used under CC BY 4.0, which asks for the credit shown on the page. It is a
   MaxMind-format (.mmdb) file; the small reader below reads it straight off
   the disk, so its ~130 MB never sits in memory.

   A city from an IP address is approximate: it is where the internet provider
   says the connection comes out, which for a school network or a phone on
   mobile data can be a different town. */
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const net = require('net');
const crypto = require('crypto');
const { db, now, getSetting, setSetting } = require('./db');

const DIR = path.join(process.env.BELL_DATA_DIR || path.join(__dirname, '..', 'data'), 'geo');
const FILE = path.join(DIR, 'city.mmdb');

db.exec(`
CREATE TABLE IF NOT EXISTS geo_places (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  vid       TEXT NOT NULL,              -- the browser (its random cookie), never an address
  who       TEXT NOT NULL DEFAULT '',   -- the account, '' for a guest
  name      TEXT NOT NULL DEFAULT '',
  kind      TEXT NOT NULL DEFAULT 'guest',
  country   TEXT NOT NULL DEFAULT '',
  region    TEXT NOT NULL DEFAULT '',
  city      TEXT NOT NULL DEFAULT '',
  first_at  TEXT NOT NULL,
  last_at   TEXT NOT NULL,
  UNIQUE (vid, who, country, region, city)
);
CREATE INDEX IF NOT EXISTS geo_places_last ON geo_places(last_at);
CREATE TABLE IF NOT EXISTS geo_moves (   -- the history: one line each time somebody turns up somewhere new
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  vid       TEXT NOT NULL,
  who       TEXT NOT NULL DEFAULT '',
  name      TEXT NOT NULL DEFAULT '',
  kind      TEXT NOT NULL DEFAULT 'guest',
  country   TEXT NOT NULL DEFAULT '',
  region    TEXT NOT NULL DEFAULT '',
  city      TEXT NOT NULL DEFAULT '',
  came_from TEXT NOT NULL DEFAULT '',   -- where they were before, in words; '' the first time
  at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS geo_moves_at ON geo_moves(at);
CREATE TABLE IF NOT EXISTS geo_ips (
  hash    TEXT NOT NULL,                -- a keyed fingerprint of the address, not the address
  vid     TEXT NOT NULL,
  who     TEXT NOT NULL DEFAULT '',
  last_at TEXT NOT NULL,
  PRIMARY KEY (hash, vid, who)
);
CREATE TABLE IF NOT EXISTS geo_addr (     -- one line per address seen, known only by a number and the name staff give it
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  hash     TEXT NOT NULL UNIQUE,         -- the fingerprint, never the address
  name     TEXT NOT NULL DEFAULT '',     -- e.g. "School Wi-Fi"
  country  TEXT NOT NULL DEFAULT '',
  region   TEXT NOT NULL DEFAULT '',
  city     TEXT NOT NULL DEFAULT '',
  first_at TEXT NOT NULL,
  last_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS geo_bans (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,             -- person | place
  label      TEXT NOT NULL DEFAULT '',
  who        TEXT NOT NULL DEFAULT '',  -- person: the account, '' for a guest
  vid        TEXT NOT NULL DEFAULT '',  -- person: the browser
  hashes     TEXT NOT NULL DEFAULT '[]',-- person: the fingerprints of their addresses
  country    TEXT NOT NULL DEFAULT '',
  region     TEXT NOT NULL DEFAULT '',
  city       TEXT NOT NULL DEFAULT '',  -- place: '' means the whole state
  reason     TEXT NOT NULL DEFAULT '',
  until      TEXT,                      -- null: until somebody lifts it
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  lifted_at  TEXT,
  lifted_by  TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS geo_exempt (
  key        TEXT PRIMARY KEY,          -- who:<account> or ip:<fingerprint>: never held back by a ban
  label      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`);

for (const [table, col] of [['geo_places', 'addr_id INTEGER'], ['geo_moves', 'addr_id INTEGER']]) { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col}`); } catch { /* already there */ } }

/* ------------------------------ the .mmdb reader ------------------------------ */
let reader = null;   // { fd, nodeCount, recordSize, ipVersion, treeSize, dataStart, built, v4Start }
function closeReader() { if (reader) { try { fs.closeSync(reader.fd); } catch { /* gone */ } reader = null; } }

/* Reads through one small window at a time, so decoding a record is a handful of disk reads. */
function source(fd, size) {
  let win = null, winAt = -1;
  return (pos, n) => {
    if (pos < 0 || pos + n > size) throw new Error('past the end of the location file');
    if (!win || pos < winAt || pos + n > winAt + win.length) {
      const len = Math.min(size - pos, Math.max(4096, n));
      win = Buffer.allocUnsafe(len); winAt = pos;
      fs.readSync(fd, win, 0, len, pos);
    }
    return win.subarray(pos - winAt, pos - winAt + n);
  };
}
/* One value of the data section at pos -> [value, where the next one starts]. */
function decode(read, pos, base, depth = 0) {
  if (depth > 12) throw new Error('location file nested too deep');
  const ctrl = read(pos++, 1)[0];
  let type = ctrl >> 5;
  if (type === 1) {   // a pointer to a value elsewhere
    const ss = (ctrl >> 3) & 3, low = ctrl & 7, b = read(pos, ss + 1); pos += ss + 1;
    const at = ss === 0 ? (low << 8) | b[0] : ss === 1 ? 2048 + ((low << 16) | (b[0] << 8) | b[1]) : ss === 2 ? 526336 + ((low << 24) | (b[0] << 16) | (b[1] << 8) | b[2]) : b.readUInt32BE(0);
    return [decode(read, base + at, base, depth + 1)[0], pos];
  }
  if (type === 0) type = read(pos++, 1)[0] + 7;
  let size = ctrl & 31;
  if (size === 29) size = 29 + read(pos++, 1)[0];
  else if (size === 30) { size = 285 + read(pos, 2).readUInt16BE(0); pos += 2; }
  else if (size === 31) { const b = read(pos, 3); size = 65821 + ((b[0] << 16) | (b[1] << 8) | b[2]); pos += 3; }
  switch (type) {
    case 2: return [read(pos, size).toString('utf8'), pos + size];
    case 3: return [read(pos, 8).readDoubleBE(0), pos + 8];
    case 4: return [null, pos + size];                       // bytes: not needed
    case 5: case 6: case 9: case 10: { let v = 0; for (const x of read(pos, size)) v = v * 256 + x; return [v, pos + size]; }
    case 8: return [size ? read(pos, size).readIntBE(0, size) : 0, pos + size];
    case 7: { const out = {}; for (let i = 0; i < size; i++) { let k, v; [k, pos] = decode(read, pos, base, depth + 1); [v, pos] = decode(read, pos, base, depth + 1); out[k] = v; } return [out, pos]; }
    case 11: { const out = []; for (let i = 0; i < size; i++) { let v; [v, pos] = decode(read, pos, base, depth + 1); out.push(v); } return [out, pos]; }
    case 14: return [size !== 0, pos];
    case 15: return [read(pos, 4).readFloatBE(0), pos + 4];
    default: throw new Error(`location file has a value this cannot read (type ${type})`);
  }
}
function openReader(file = FILE) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 131072), tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    const at = tail.lastIndexOf(Buffer.from('\xab\xcd\xefMaxMind.com', 'latin1'));
    if (at < 0) throw new Error('that is not a location file');
    const metaStart = at + 14;
    const meta = decode((p, n) => tail.subarray(p, p + n), metaStart, metaStart)[0];
    const nodeCount = meta.node_count, recordSize = meta.record_size;
    if (!nodeCount || ![24, 28, 32].includes(recordSize)) throw new Error('that location file is a kind this cannot read');
    const treeSize = (nodeCount * recordSize * 2) / 8;
    const r = { fd, size, read: source(fd, size), nodeCount, recordSize, ipVersion: meta.ip_version, treeSize, dataStart: treeSize + 16, built: meta.build_epoch ? new Date(meta.build_epoch * 1000).toISOString() : null, v4Start: 0 };
    if (r.ipVersion === 6) { let node = 0; for (let i = 0; i < 96 && node < nodeCount; i++) node = child(r, node, 0); r.v4Start = node; }
    return r;
  } catch (err) { try { fs.closeSync(fd); } catch { /* fine */ } throw err; }
}
function child(r, node, bit) {
  const bytes = (r.recordSize * 2) / 8, b = r.read(node * bytes, bytes);
  if (r.recordSize === 24) return bit ? (b[3] << 16) | (b[4] << 8) | b[5] : (b[0] << 16) | (b[1] << 8) | b[2];
  if (r.recordSize === 28) return bit ? (((b[3] & 0x0f) << 24) | (b[4] << 16) | (b[5] << 8) | b[6]) >>> 0 : (((b[3] & 0xf0) << 20) | (b[0] << 16) | (b[1] << 8) | b[2]) >>> 0;
  return bit ? b.readUInt32BE(4) : b.readUInt32BE(0);
}
/* The 16 bytes of an IPv6 address, or the 4 of an IPv4 one; null when it is neither. */
function ipBytes(ip) {
  ip = String(ip || '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) ip = mapped[1];
  if (net.isIPv4(ip)) return Buffer.from(ip.split('.').map(Number));
  if (!net.isIPv6(ip)) return null;
  let [head, tail] = ip.split('::');
  const groups = (s) => (s ? s.split(':') : []).flatMap((g) => (g.includes('.') ? (() => { const p = g.split('.').map(Number); return [((p[0] << 8) | p[1]).toString(16), ((p[2] << 8) | p[3]).toString(16)]; })() : [g]));
  const h = groups(head), t = tail === undefined ? [] : groups(tail);
  const all = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  if (all.length !== 8) return null;
  const out = Buffer.alloc(16); all.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16) || 0, i * 2));
  return out;
}
/* Addresses that are not out on the internet: this computer, a home or school network's own range. */
function isPrivate(bytes) {
  if (bytes.length === 4) { const [a, b] = bytes; return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127); }
  return bytes.every((x, i) => (i < 15 ? x === 0 : x <= 1)) || (bytes[0] & 0xfe) === 0xfc || (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80);
}
/* -> { country, region, city } for an address, null when it cannot be placed. */
function lookup(ip) {
  const bytes = ipBytes(ip);
  if (!bytes || isPrivate(bytes)) return null;
  if (!reader) { if (!fs.existsSync(FILE)) return null; reader = openReader(); }
  const r = reader;
  let node = 0;
  if (bytes.length === 4) { if (r.ipVersion === 6) node = r.v4Start; } else if (r.ipVersion === 4) return null;
  for (let i = 0; i < bytes.length * 8 && node < r.nodeCount; i++) node = child(r, node, (bytes[i >> 3] >> (7 - (i & 7))) & 1);
  if (node <= r.nodeCount) return null;
  const rec = decode(r.read, node - r.nodeCount + r.treeSize, r.dataStart)[0] || {};
  const en = (o) => (o && o.names && (o.names.en || Object.values(o.names)[0])) || '';
  const place = { country: en(rec.country) || (rec.country && rec.country.iso_code) || '', region: en((rec.subdivisions || [])[0]), city: en(rec.city) };
  return place.country || place.region || place.city ? place : null;
}

/* The fingerprint of an address: the same address always gives the same one, and it cannot be turned back. '' for an address that is not out on the internet. */
let hashKey = null;
function hashOf(ip) {
  const bytes = ipBytes(ip);
  if (!bytes || isPrivate(bytes)) return '';
  if (!hashKey) hashKey = crypto.createHmac('sha256', require('./vault').escrowKey()).update('locations: address fingerprints').digest();
  return crypto.createHmac('sha256', hashKey).update(bytes).digest('hex').slice(0, 32);
}
const saveIp = db.prepare('INSERT INTO geo_ips (hash, vid, who, last_at) VALUES (?,?,?,?) ON CONFLICT(hash, vid, who) DO UPDATE SET last_at = excluded.last_at');

/* --------------------------------- recording --------------------------------- */
const isOn = () => getSetting('geo_on', false) === true && fs.existsSync(FILE);
/* What was last written for a browser, so the same thing is not looked up and written on every check-in. In memory only. */
const lately = new Map();   // vid -> { ip, who, at }
const AGAIN = 30 * 60e3;
let upsertStmt = null;
const upsert = { run: (...a) => (upsertStmt || (upsertStmt = db.prepare(`INSERT INTO geo_places (vid, who, name, kind, country, region, city, first_at, last_at, addr_id) VALUES (?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(vid, who, country, region, city) DO UPDATE SET last_at = excluded.last_at, name = excluded.name, kind = excluded.kind, addr_id = excluded.addr_id`))).run(...a) };
function note(ip, vid, user) {
  try {
    if (!vid || !isOn()) return;
    const who = user ? String(user.who || '') : '';
    const was = lately.get(vid);
    if (was && was.ip === ip && was.who === who && Date.now() - was.at < AGAIN) return;
    if (lately.size > 5000) lately.clear();
    lately.set(vid, { ip, who, at: Date.now() });
    const hash = hashOf(ip);
    if (hash) saveIp.run(hash, String(vid).slice(0, 80), who, now());
    const place = lookup(ip);
    /* The address gets a number the first time it is seen; staff can give it a name. */
    let addrId = null;
    if (hash) {
      db.prepare(`INSERT INTO geo_addr (hash, country, region, city, first_at, last_at) VALUES (?,?,?,?,?,?)
        ON CONFLICT(hash) DO UPDATE SET last_at = excluded.last_at, country = CASE WHEN excluded.country <> '' THEN excluded.country ELSE country END, region = CASE WHEN excluded.country <> '' THEN excluded.region ELSE region END, city = CASE WHEN excluded.country <> '' THEN excluded.city ELSE city END`)
        .run(hash, place ? place.country : '', place ? place.region : '', place ? place.city : '', now(), now());
      addrId = db.prepare('SELECT id FROM geo_addr WHERE hash = ?').get(hash).id;
    }
    if (!place) return;
    const kind = !user ? 'guest' : who.startsWith('staff:') ? 'staff' : 'student';
    /* History: a line when this is the first place they are seen in, or a different one from last time. */
    const v = String(vid).slice(0, 80), name = user ? String(user.display_name || '').slice(0, 80) : '';
    const last = who ? db.prepare('SELECT country, region, city FROM geo_places WHERE who = ? ORDER BY last_at DESC, id DESC LIMIT 1').get(who) : db.prepare("SELECT country, region, city FROM geo_places WHERE vid = ? AND who = '' ORDER BY last_at DESC, id DESC LIMIT 1").get(v);
    if (!last || last.country !== place.country || last.region !== place.region || last.city !== place.city) {
      db.prepare('INSERT INTO geo_moves (vid, who, name, kind, country, region, city, came_from, at, addr_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(v, who, name, kind, place.country, place.region, place.city, last ? [last.city, last.region, last.country].filter(Boolean).join(', ') : '', now(), addrId);
    }
    upsert.run(String(vid).slice(0, 80), who, user ? String(user.display_name || '').slice(0, 80) : '', kind, place.country, place.region, place.city, now(), now(), addrId);
  } catch (err) { /* a broken location file must never get in the way of the site */ if (!note.said) { note.said = true; console.warn('[locations]', err.message); } }
}
/* Old rows go: a place somebody was in three months ago says nothing about now. */
function sweep() { try { const old = new Date(Date.now() - 90 * 864e5).toISOString(); db.prepare('DELETE FROM geo_places WHERE last_at < ?').run(old); db.prepare('DELETE FROM geo_ips WHERE last_at < ?').run(old); db.prepare('DELETE FROM geo_moves WHERE at < ?').run(old); db.prepare("DELETE FROM geo_addr WHERE last_at < ? AND name = ''").run(old); } catch { /* next time */ } }
setInterval(sweep, 6 * 36e5).unref();

/* ------------------------------ the location file ------------------------------ */
const job = { running: false, bytes: 0, error: '', doneAt: null };
function fileInfo() {
  let have = false, size = 0, built = null, error = '';
  try { const st = fs.statSync(FILE); have = true; size = st.size; if (!reader) reader = openReader(); built = reader.built; } catch (err) { if (have) error = err.message; }
  return { have, size, built, downloading: job.running, downloaded: job.bytes, error: job.error || error };
}
function fetchTo(url, dest, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'bell-site' }, timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 4) { res.resume(); return resolve(fetchTo(new URL(res.headers.location, url).toString(), dest, hops + 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(Object.assign(new Error(`the download answered ${res.statusCode}`), { status: res.statusCode })); }
      const out = fs.createWriteStream(dest), unzip = zlib.createGunzip();
      res.on('data', (d) => { job.bytes += d.length; });
      const fail = (err) => { out.destroy(); reject(err); };
      res.on('error', fail); unzip.on('error', fail); out.on('error', fail);
      out.on('finish', resolve);
      res.pipe(unzip).pipe(out);
    });
    req.on('timeout', () => req.destroy(new Error('the download stopped answering')));
    req.on('error', reject);
  });
}
/* Fetch this month's file (last month's if this month's is not out yet), check it reads, then swap it in. */
async function download() {
  if (job.running) return;
  Object.assign(job, { running: true, bytes: 0, error: '' });
  const tmp = `${FILE}.part`;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const d = new Date(), months = [0, 1, 2].map((back) => { const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)); return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`; });
    let got = false, last;
    for (const m of months) {
      try { job.bytes = 0; await fetchTo(`https://download.db-ip.com/free/dbip-city-lite-${m}.mmdb.gz`, tmp); got = true; break; } catch (err) { last = err; if (err.status !== 404) break; }
    }
    if (!got) throw last || new Error('nothing to download');
    const test = openReader(tmp); fs.closeSync(test.fd);   // it reads: safe to use
    closeReader();
    fs.renameSync(tmp, FILE);
    lately.clear(); note.said = false;
    job.doneAt = now();
  } catch (err) {
    job.error = `Could not get the location file: ${err.message}.`;
    try { fs.unlinkSync(tmp); } catch { /* none */ }
  } finally { job.running = false; }
}
function removeFile() { closeReader(); try { fs.unlinkSync(FILE); } catch { /* none */ } lately.clear(); }

/* ----------------------------------- bans -----------------------------------
   Kept in memory and read again whenever one changes, so asking "is this
   visitor banned?" on every request costs a look in a small list. */
let bans = null, exempt = null;
const forget = () => { bans = null; exempt = null; verdicts.clear(); };
const verdicts = new Map();   // "address|account|browser" -> { ban, at }
const places = new Map();     // address -> place, in memory only
function load() {
  if (bans) return;
  bans = db.prepare('SELECT * FROM geo_bans WHERE lifted_at IS NULL').all().map((b) => { let h = []; try { h = JSON.parse(b.hashes) || []; } catch { h = []; } return { ...b, set: new Set(h) }; });
  exempt = new Set(db.prepare('SELECT key FROM geo_exempt').all().map((r) => r.key));
}
const live = (b) => !b.until || b.until > new Date().toISOString();
const samePlace = (b, p) => !!p && !!b.region && b.country === p.country && b.region === p.region && (!b.city || b.city === p.city);
function placeOf(ip) {
  if (places.has(ip)) return places.get(ip);
  let p = null; try { p = lookup(ip); } catch { p = null; }
  if (places.size > 5000) places.clear();
  places.set(ip, p);
  return p;
}
/* Does this ban hold this visitor? */
const holds = (b, v) => (b.kind === 'place' ? samePlace(b, v.place) : (!!b.who && b.who === v.who) || (!!b.vid && b.vid === v.vid) || (!!v.hash && b.set.has(v.hash)));
/* -> the ban that holds this visitor, or null. */
function banFor(ip, who, vid) {
  load();
  if (!bans.length) return null;
  const key = `${ip}|${who}|${vid}`, had = verdicts.get(key);
  if (had && Date.now() - had.at < 20000) return had.ban && live(had.ban) ? had.ban : null;
  const hash = hashOf(ip);
  let found = null;
  if (!(who && exempt.has(`who:${who}`)) && !(hash && exempt.has(`ip:${hash}`))) {
    const v = { who, vid, hash, place: null, placed: false };
    for (const b of bans) {
      if (!live(b)) continue;
      if (b.kind === 'place' && !v.placed) { v.place = placeOf(ip); v.placed = true; }
      if (!holds(b, v)) continue;
      found = b;
      /* A banned person on a new address: that address is theirs too from now on. */
      if (b.kind === 'person' && hash && !b.set.has(hash) && b.set.size < 60) { b.set.add(hash); try { db.prepare('UPDATE geo_bans SET hashes = ? WHERE id = ?').run(JSON.stringify([...b.set]), b.id); } catch { /* next time */ } }
      break;
    }
  }
  if (verdicts.size > 8000) verdicts.clear();
  verdicts.set(key, { ban: found, at: Date.now() });
  return found;
}
/* The browser, the way the rest of the site names it: a hash of its cookie, '' when it has none yet. */
function browserOf(req) { const A = require('./auth'), raw = String((req.cookies || {})[A.VISITOR_COOKIE] || ''); return /^[a-f0-9]{32,96}$/.test(raw) ? A.hashToken(raw) : ''; }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* Everything but the sign-in page, its two requests and plain files (styles, scripts, pictures) is held back. */
const OPEN_PATHS = new Set(['/signin', '/api/standby', '/api/ui/version', '/api/config', '/api/students/login', '/api/auth/access', '/api/auth/logout']);
function gate(req, res, next) {
  try {
    load();
    if (!bans.length || OPEN_PATHS.has(req.path) || (!req.path.startsWith('/api/') && /\.[a-z0-9]{2,5}$/i.test(req.path))) return next();
    const u = req.realUser || req.user || null;
    const ban = banFor(String(req.get('cf-connecting-ip') || req.ip || ''), u ? String(u.who || '') : '', browserOf(req));
    if (!ban) return next();
    /* The same words for a ban with an end and one without: somebody banned for a while is not told that it is only for a while, or when it ends. */
    const reason = ban.reason ? ` Reason: ${ban.reason}` : '';
    res.setHeader('Cache-Control', 'no-store');
    if (req.path.startsWith('/api/')) return res.status(403).json({ banned: true, error: `You have been banned from this site.${reason}` });
    res.status(403).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Not available</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:#0f1014;color:#f2f2f0;font:17px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:460px}h1{margin:0 0 12px;font-size:24px}p{margin:0 0 10px}a{color:#f2f2f0}@media (prefers-color-scheme:light){body{background:#f6f6f4;color:#17181c}a{color:#17181c}}</style></head>
<body><main><h1>You cannot use this site</h1><p>${ban.kind === 'place' ? 'The site is not available where you are.' : 'You have been banned from this site.'}${esc(reason)}</p><p>If you think this is a mistake and you have an account, you can still <a href="/signin">sign in</a>.</p></main></body></html>`);
  } catch (err) { next(); }   // a fault in here must never take the site down
}

const HOURS_MAX = 24 * 366;
/* What a ban would be, from what was asked: -> { ban fields } or { error }. `ref` is a row of the list (a person as last seen). */
function describe(target) {
  if (target && target.type === 'place') {
    const country = String(target.country || '').slice(0, 80), region = String(target.region || '').slice(0, 80), city = String(target.city || '').slice(0, 80);
    if (!country || !region) return { error: 'A place needs a state to be banned. A whole country cannot be banned from here.' };
    return { kind: 'place', label: city ? `Everybody in ${city}, ${region}` : `Everybody in ${region}`, who: '', vid: '', hashes: [], country, region, city };
  }
  if (target && target.type === 'address') {
    const a = db.prepare('SELECT * FROM geo_addr WHERE id = ?').get(Number(target.id) || 0);
    if (!a) return { error: 'That address is no longer in the list.' };
    return { kind: 'person', label: `Everybody on ${a.name || `Address ${a.id}`}`, who: '', vid: '', hashes: [a.hash], country: a.country, region: a.region, city: a.city, address: true };
  }
  const row = db.prepare('SELECT * FROM geo_places WHERE id = ?').get(Number(target && target.ref) || 0);
  if (!row) return { error: 'That person is no longer in the list.' };
  const hashes = (row.who ? db.prepare('SELECT DISTINCT hash FROM geo_ips WHERE who = ?').all(row.who) : db.prepare("SELECT DISTINCT hash FROM geo_ips WHERE vid = ? AND who = ''").all(row.vid)).map((r) => r.hash).slice(0, 60);
  return { kind: 'person', label: row.who ? row.name || 'Account' : 'Guest', who: row.who, vid: row.who ? '' : row.vid, hashes, country: row.country, region: row.region, city: row.city, staff: row.kind === 'staff' };
}
/* Would it hold the person asking for it? */
function wouldHold(d, req) {
  const u = req.realUser || req.user || null, ip = String(req.get('cf-connecting-ip') || req.ip || '');
  const v = { who: u ? String(u.who || '') : '', vid: browserOf(req), hash: hashOf(ip), place: d.kind === 'place' ? placeOf(ip) : null };
  return holds({ ...d, set: new Set(d.hashes) }, v);
}
function addBan(d, hours, reason, by) {
  const h = Number(hours);
  const until = Number.isFinite(h) && h > 0 ? new Date(Date.now() + Math.min(h, HOURS_MAX) * 36e5).toISOString() : null;
  const info = db.prepare('INSERT INTO geo_bans (kind, label, who, vid, hashes, country, region, city, reason, until, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(d.kind, d.label, d.who, d.vid, JSON.stringify(d.hashes), d.country, d.region, d.city, String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 200), until, now(), by);
  forget();
  return db.prepare('SELECT * FROM geo_bans WHERE id = ?').get(info.lastInsertRowid);
}
function liftBan(id, by) {
  const b = db.prepare('SELECT * FROM geo_bans WHERE id = ? AND lifted_at IS NULL').get(Number(id) || 0);
  if (!b) return null;
  db.prepare('UPDATE geo_bans SET lifted_at = ?, lifted_by = ? WHERE id = ?').run(now(), by, b.id);
  forget();
  return b;
}
const shapeBan = (b) => { let n = 0; try { n = (JSON.parse(b.hashes) || []).length; } catch { n = 0; } return { id: b.id, kind: b.kind, label: b.label, guest: b.kind === 'person' && !b.who, address: b.kind === 'person' && !b.who && !b.vid, addresses: n, country: b.country, region: b.region, city: b.city, reason: b.reason, until: b.until, createdAt: b.created_at, by: b.created_by, liftedAt: b.lifted_at, liftedBy: b.lifted_by, over: !!b.lifted_at || (!!b.until && b.until <= new Date().toISOString()) }; };
function listBans() {
  const rows = db.prepare('SELECT * FROM geo_bans ORDER BY id DESC LIMIT 300').all().map(shapeBan);
  return { active: rows.filter((b) => !b.over), past: rows.filter((b) => b.over).slice(0, 30), exempt: db.prepare("SELECT key, label, created_at FROM geo_exempt WHERE key LIKE 'who:%' ORDER BY created_at DESC").all().filter((r, i, all) => all.findIndex((x) => x.label === r.label) === i).map((r) => ({ key: r.key, label: r.label, at: r.created_at })) };
}
function dropExempt(key) {
  const row = db.prepare('SELECT * FROM geo_exempt WHERE key = ?').get(String(key));
  if (!row) return null;
  db.prepare('DELETE FROM geo_exempt WHERE key = ? OR label = ?').run(row.key, row.label);   // their addresses went in under the same label
  forget();
  return row;
}
/* The way back in, typed into the server's own console: "unbanip <username or email>".
   Lifts every ban on that person and makes them (and the addresses they have
   been seen on) impossible to hold back, including by a ban on their city or
   state. -> lines to print. */
function rescue(nameOrEmail) {
  const q = String(nameOrEmail || '').trim().toLowerCase();
  if (!q) return ['Type: unbanip <username or email>'];
  const whos = new Set(), names = [];
  for (const s of db.prepare('SELECT id, username, staff_id FROM students WHERE username_key = ? OR lower(email) = ?').all(q, q)) { whos.add(`student:${s.id}`); if (s.staff_id) whos.add(`staff:${s.staff_id}`); names.push(s.username); }
  for (const s of db.prepare('SELECT id, name FROM staff WHERE lower(name) = ? OR lower(email) = ?').all(q, q)) { whos.add(`staff:${s.id}`); names.push(s.name); for (const a of db.prepare('SELECT id FROM students WHERE staff_id = ?').all(s.id)) whos.add(`student:${a.id}`); }
  if (!whos.size) return [`Nobody has the username or email "${nameOrEmail}". Nothing was changed.`];
  const label = `${[...new Set(names)].join(' / ')} (from the console)`;
  const hashes = new Set();
  for (const w of whos) for (const r of db.prepare('SELECT DISTINCT hash FROM geo_ips WHERE who = ?').all(w)) hashes.add(r.hash);
  let lifted = 0;
  for (const b of db.prepare("SELECT * FROM geo_bans WHERE lifted_at IS NULL AND kind = 'person'").all()) {
    let h = []; try { h = JSON.parse(b.hashes) || []; } catch { h = []; }
    if (whos.has(b.who) || h.some((x) => hashes.has(x))) { db.prepare('UPDATE geo_bans SET lifted_at = ?, lifted_by = ? WHERE id = ?').run(now(), 'server console', b.id); lifted++; }
  }
  const keep = db.prepare('INSERT OR REPLACE INTO geo_exempt (key, label, created_at) VALUES (?,?,?)');
  for (const w of whos) keep.run(`who:${w}`, label, now());
  for (const h of hashes) keep.run(`ip:${h}`, label, now());
  forget();
  return [`${[...new Set(names)].join(' / ')}: ${lifted} ban${lifted === 1 ? '' : 's'} lifted.`, 'They can no longer be held back by any ban, including one on their city or state (Staff → Locations shows this under "Never banned" and can undo it).', hashes.size ? '' : 'No address is on record for them yet: if the site still says banned, open /signin and sign in, and it will let them through.'].filter(Boolean);
}

module.exports = { note, lookup, isOn, fileInfo, download, removeFile, gate, describe, wouldHold, addBan, liftBan, listBans, dropExempt, rescue,
  setOn: (on) => { setSetting('geo_on', !!on); lately.clear(); },
  clear: () => { db.prepare('DELETE FROM geo_places').run(); db.prepare('DELETE FROM geo_ips').run(); db.prepare('DELETE FROM geo_moves').run(); db.prepare("DELETE FROM geo_addr WHERE name = ''").run(); lately.clear(); } };
