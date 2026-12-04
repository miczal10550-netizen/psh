/*
   The look of the site, moved on its own and tried out before everybody gets it.

   "The UI" is the pages and what they load: everything under public/ and
   views/. A copy of the site holds up to two of them:

     current   public/ and views/. What everybody sees.
     beta      beta/public/ and beta/views/. A new look being tried. Only the
               owner sees it, and the people the owner lets in (invited one by
               one, or holding the "See the beta UI" permission) -- and each of
               them only while they have switched themselves to beta mode.

   The beta is laid over the current UI: a file the beta has is used, a file
   it does not have comes from the current UI. An empty beta looks exactly
   like the current UI.

   A UI file (.pshui) carries one of the two from the copy where the code is
   written to the website, the way an update file carries code:
     a beta file     replaces the website's beta. Nobody else sees a change.
     a current file  replaces the website's current UI, for everybody.
   It never carries server code, so installing one never needs a restart, and
   like an update it never touches data/.

   "Make the beta the current UI" is the last step: the beta's files are
   written over the current UI and the beta is emptied.
*/

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const updates = require('./updates');

const ROOT = path.join(__dirname, '..');
const BETA = path.join(ROOT, 'beta');
const DIR = path.join(process.env.BELL_DATA_DIR || path.join(ROOT, 'data'), 'updates');
const STATE = path.join(DIR, 'ui.json');
const TOPS = ['public', 'views'];
const COOKIE = 'bell_ui';
const MAX_PACKED = updates.MAX_PACKED;
const MAX_UNPACKED = 150 * 1024 * 1024;
const MAX_FILES = 3000;

class UiError extends Error {}
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const versionOf = (m) => sha(JSON.stringify(Object.keys(m).sort().map((k) => [k, m[k]]))).slice(0, 12);

/* A path a UI file may name: an ordinary update path, and under public/ or views/ only. */
const uiPath = (p) => updates.safePath(p) && TOPS.includes(String(p).split('/')[0]) && String(p).split('/').length > 1;

function readState() {
  try { const s = JSON.parse(fs.readFileSync(STATE, 'utf8')); if (s && typeof s === 'object') return { beta: null, current: null, history: [], ...s }; } catch { /* first time */ }
  return { beta: null, current: null, history: [] };
}
function writeState(s) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = `${STATE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, STATE);
}
function remember(s, entry) { s.history = [{ at: new Date().toISOString(), ...entry }, ...(s.history || [])].slice(0, 20); }

function walk(dir, rel, out) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = `${rel}/${e.name}`;
    if (e.isSymbolicLink() || e.name.startsWith('.')) continue;
    if (e.isDirectory()) walk(path.join(dir, e.name), r, out);
    else if (e.isFile() && uiPath(r)) out.push(r);
  }
}
/* The files of one of the two, as paths from the top of a UI: public/css/app.css, views/staff.html. */
function filesOf(kind) {
  const base = kind === 'beta' ? BETA : ROOT, out = [];
  for (const top of TOPS) walk(path.join(base, top), top, out);
  return out.sort();
}
const fullPath = (kind, p) => path.join(kind === 'beta' ? BETA : ROOT, p);

/* ------------------------------ who sees it ------------------------------ */

function invited() {
  try { const v = require('./db').getSetting('ui_beta_staff', []); return Array.isArray(v) ? v.map(Number).filter(Boolean) : []; } catch { return []; }
}
function setInvited(ids) { require('./db').setSetting('ui_beta_staff', [...new Set(ids.map(Number).filter(Boolean))]); }

/* May this person switch to the beta? The owner; somebody invited; a role with the permission. */
function access(user) {
  if (!user || user.preview) return false;
  if (user.is_owner) return true;
  if (!user.staff_id) return false;
  try { if (require('./db').can(user, 'ui.beta')) return true; } catch { /* no such permission on an older database */ }
  return invited().includes(Number(user.staff_id));
}
/* Is this request to be answered with the beta? They are allowed, and have switched to it. */
/* The previewer shows a page in one UI or the other whatever this browser is switched to:
   ?ui=beta or ?ui=current on the page's address says which. Access is checked the same either way. */
const asked = (req) => { const q = req && req.query && req.query.ui; return q === 'beta' || q === 'current' ? q : ''; };
const wants = (req) => (asked(req) ? asked(req) === 'beta' : !!(req && req.cookies && req.cookies[COOKIE] === 'beta'));
const mode = (req) => wants(req) && access(req.user);

let seen = { at: 0, n: 0 };
function betaCount() {
  if (Date.now() - seen.at > 3000) seen = { at: Date.now(), n: filesOf('beta').length };
  return seen.n;
}
/* The beta's own copy of a file, or null when it has none (then the current one is used). */
function betaFile(top, rel) {
  const clean = String(rel).replace(/^\/+/, '');
  if (!uiPath(`${top}/${clean}`)) return null;
  const full = path.join(BETA, top, clean);
  try { return fs.statSync(full).isFile() ? full : null; } catch { return null; }
}

/* --------------------------- making a UI file ---------------------------- */

function build(kind) {
  if (kind !== 'beta' && kind !== 'current') throw new UiError('Choose the beta UI or the current UI.');
  const paths = filesOf(kind);
  if (!paths.length) throw new UiError(kind === 'beta' ? 'There is no beta UI on this copy yet, so there is nothing to download.' : 'This copy has no UI files.');
  const files = paths.map((p) => ({ path: p, data: fs.readFileSync(fullPath(kind, p)) }));
  const manifest = {};
  for (const f of files) manifest[f.path] = sha(f.data);
  const id = versionOf(manifest);
  const doc = { format: 'psh-ui', v: 1, kind, id, made: new Date().toISOString(), manifest,
    files: files.map((f) => ({ path: f.path, data: f.data.toString('base64') })) };
  return { id, kind, files: files.length, buffer: zlib.gzipSync(JSON.stringify(doc), { level: 9 }) };
}

/* --------------------------- installing one ------------------------------ */

function unpack(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new UiError('No file arrived.');
  if (buffer.length > MAX_PACKED) throw new UiError('That file is too big to be a UI file.');
  let doc;
  try { doc = JSON.parse(zlib.gunzipSync(buffer, { maxOutputLength: MAX_UNPACKED }).toString('utf8')); }
  catch { throw new UiError('That is not a UI file, or it was damaged on the way.'); }
  if (doc && doc.format === 'psh-update') throw new UiError('That is an update file (code). Install it under Updates, not here.');
  if (!doc || doc.format !== 'psh-ui' || doc.v !== 1 || (doc.kind !== 'beta' && doc.kind !== 'current')) throw new UiError('That is not a UI file this version understands.');
  if (!Array.isArray(doc.files) || !doc.manifest || typeof doc.manifest !== 'object') throw new UiError('The UI file is incomplete.');
  if (!doc.files.length || doc.files.length > MAX_FILES) throw new UiError('The UI file lists no files, or too many.');
  const files = [];
  for (const f of doc.files) {
    if (!f || !uiPath(f.path) || typeof f.data !== 'string') throw new UiError(`The UI file names a file it may not touch: ${String(f && f.path).slice(0, 80)}. A UI file only holds pages, styles and page scripts.`);
    const data = Buffer.from(f.data, 'base64');
    if (sha(data) !== doc.manifest[f.path]) throw new UiError(`${f.path} does not match its checksum. Download the UI file again.`);
    files.push({ path: f.path, data });
  }
  if (Object.keys(doc.manifest).length !== files.length || versionOf(doc.manifest) !== doc.id) throw new UiError('The UI file does not match its own version stamp.');
  return { doc, files };
}

/* Old files are set aside before they are replaced, the way an update does it. */
function setAside(label, olds) {
  if (!olds.length) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(DIR, 'replaced', `${stamp}-ui-${label}`);
  for (const f of olds) { const to = path.join(backup, f.path); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, f.old); }
  try {
    const kept = fs.readdirSync(path.join(DIR, 'replaced')).sort();
    for (const name of kept.slice(0, -5)) fs.rmSync(path.join(DIR, 'replaced', name), { recursive: true, force: true });
  } catch { /* nothing to tidy */ }
}

/* Write files over the current UI: staged beside their targets first, then swapped in. */
function writeCurrent(files, label) {
  const write = [];
  for (const f of files) {
    const full = path.join(ROOT, f.path);
    let old = null;
    try { if (fs.lstatSync(full).isSymbolicLink()) throw new UiError(`${f.path} is not an ordinary file here. Nothing was changed.`); old = fs.readFileSync(full); } catch (err) { if (err instanceof UiError) throw err; }
    if (old && old.equals(f.data)) continue;
    write.push({ ...f, full, old });
  }
  setAside(label, write.filter((f) => f.old));
  const staged = [];
  try {
    for (const f of write) { fs.mkdirSync(path.dirname(f.full), { recursive: true }); const tmp = `${f.full}.${process.pid}.tmp`; fs.writeFileSync(tmp, f.data); staged.push([tmp, f.full]); }
  } catch (err) {
    for (const [tmp] of staged) fs.rmSync(tmp, { force: true });
    throw new UiError(`Could not write the new files (${err.code || err.message}). Nothing was changed.`);
  }
  for (const [tmp, full] of staged) fs.renameSync(tmp, full);
  return write.map((f) => f.path);
}

/* Replace the whole beta: built beside it, then swapped in, so nobody is served half of one. */
function writeBeta(files) {
  const next = `${BETA}.next`, gone = `${BETA}.gone`;
  fs.rmSync(next, { recursive: true, force: true }); fs.rmSync(gone, { recursive: true, force: true });
  try {
    for (const f of files) { const to = path.join(next, f.path); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, f.data); }
  } catch (err) {
    fs.rmSync(next, { recursive: true, force: true });
    throw new UiError(`Could not write the beta UI (${err.code || err.message}). Nothing was changed.`);
  }
  try { fs.renameSync(BETA, gone); } catch { /* there was no beta */ }
  fs.renameSync(next, BETA);
  fs.rmSync(gone, { recursive: true, force: true });
  seen.at = 0;
}

function apply(buffer, by, asVersion) {
  const { doc, files } = unpack(buffer);
  /* Installing a UI can change the first number of the version, and only that one. */
  let first = null;
  if (asVersion !== undefined && asVersion !== null && String(asVersion).trim() !== '') {
    first = part(asVersion);
    if (first === null) throw new UiError(`The first number of the version is a whole number from 0 to ${MAX_PART}. Nothing was changed.`);
  }
  const s = readState();
  let written;
  if (doc.kind === 'beta') { writeBeta(files); written = files.map((f) => f.path); }
  else written = writeCurrent(files, `current-${doc.id}`);
  if (first !== null) {
    if (doc.kind === 'beta') setVersion([first, 0, 0], 'ui_beta_version');
    else setVersion([first, 0, 0]);   // a UI went in: the second and third numbers start again at 0
  }
  const entry = { id: doc.id, at: new Date().toISOString(), by, made: doc.made, files: files.length, written: written.length };
  s[doc.kind] = entry;
  remember(s, { what: doc.kind === 'beta' ? 'beta installed' : 'current installed', id: doc.id, by, files: written.length });
  writeState(s);
  return { kind: doc.kind, id: doc.id, files: files.length, written: written.length, version: versionLabel(doc.kind === 'beta') };
}

/* The beta becomes what everybody sees; then there is no beta. */
function promote(by) {
  const paths = filesOf('beta');
  if (!paths.length) throw new UiError('There is no beta UI on this copy to make current.');
  const files = paths.map((p) => ({ path: p, data: fs.readFileSync(fullPath('beta', p)) }));
  const s = readState();
  const id = s.beta ? s.beta.id : versionOf(Object.fromEntries(files.map((f) => [f.path, sha(f.data)])));
  const written = writeCurrent(files, `promoted-${id}`);
  fs.rmSync(BETA, { recursive: true, force: true }); seen.at = 0;
  s.current = { id, at: new Date().toISOString(), by, files: files.length, written: written.length, fromBeta: true };
  s.beta = null;
  remember(s, { what: 'beta made current', id, by, files: written.length });
  writeState(s);
  return { id, files: files.length, written: written.length };
}

/* The site's version: three numbers, 2.4.1.
     first    the look. Only installing a UI can change it.
     second   } code updates: whoever installs one on Updates chooses the
     third    } third number, or the second and third.
   It is kept with each copy's own data (so installing a file never changes
   it behind the owner's back); a copy that has never been given one starts
   from public/ui-version.json. Anybody may see it, signed in or not. */
const VERSION_FILE = path.join(ROOT, 'public', 'ui-version.json');
const MAX_PART = 9999;
const part = (v) => { const n = Number(String(v == null ? '' : v).trim()); return String(v).trim() !== '' && Number.isInteger(n) && n >= 0 && n <= MAX_PART ? n : null; };
const parts = (text) => { const m = String(text == null ? '' : text).trim().split('.').map(part); return [m[0] == null ? 1 : m[0], m[1] == null ? 0 : m[1], m[2] == null ? 0 : m[2]]; };
let seed = { mtimeMs: -1, v: { parts: [1, 0, 0], at: '' } };
function fromFile() {
  try {
    const { mtimeMs } = fs.statSync(VERSION_FILE);
    if (mtimeMs !== seed.mtimeMs) { const d = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8')); seed = { mtimeMs, v: { parts: parts(d.version), at: String(d.at || '').slice(0, 30) } }; }
  } catch { /* no file: 1.0.0 */ }
  return seed.v;
}
function stored(key) {
  try { const v = require('./db').getSetting(key, null); if (v && Array.isArray(v.parts) && v.parts.length === 3 && v.parts.every((n) => part(n) !== null)) return { parts: v.parts.map(Number), at: String(v.at || '') }; } catch { /* no database */ }
  return null;
}
function version() {
  const v = stored('ui_version') || fromFile();
  return { version: v.parts.join('.'), parts: v.parts, at: v.at };
}
function setVersion(p, key = 'ui_version') {
  require('./db').setSetting(key, { parts: p, at: new Date().toISOString().slice(0, 10) });
  return p.join('.');
}
/* What a page shows: "2.4.1", or "3.0.0 beta" for somebody looking at the beta. */
function versionLabel(beta) {
  if (!(beta && betaCount() > 0)) return version().version;
  const own = stored('ui_beta_version');
  return `${own ? own.parts.join('.') : version().version} beta`;
}
/* An update was installed: the third number, or the second and third, as chosen. The first never moves here. */
function setCodeNumbers(next = {}) {
  const cur = version().parts;
  const second = next.second === undefined || next.second === null || next.second === '' ? cur[1] : part(next.second);
  const third = next.third === undefined || next.third === null || next.third === '' ? cur[2] : part(next.third);
  if (second === null || third === null) throw new UiError(`Each number of the version is a whole number from 0 to ${MAX_PART}.`);
  return setVersion([cur[0], second, third]);
}

/* A release: on the copy where the look is made, the finished beta becomes the
   current UI and is flagged as waiting to go to the website. The UI page then
   lights up "Download current UI" until the owner marks it as updated there.
   Run as `node src/ui.js release`. */
function release(by) {
  const out = promote(by);
  /* A new look: the first number goes up one, the other two start again. */
  const next = setVersion([Math.min(MAX_PART, version().parts[0] + 1), 0, 0]);
  out.version = next;
  const s = readState();
  s.release = { id: out.id, version: next, at: new Date().toISOString(), files: out.written };
  remember(s, { what: 'UI release made ready', id: out.id, by, files: out.written });
  writeState(s);
  return out;
}
/* "Updated": the release is on the website now. */
function released(by) {
  const s = readState();
  if (!s.release) return false;
  remember(s, { what: 'UI release marked as updated', id: s.release.id, by });
  s.release = null; writeState(s);
  return true;
}

function clear(by) {
  const n = filesOf('beta').length;
  fs.rmSync(BETA, { recursive: true, force: true }); seen.at = 0;
  const s = readState(); s.beta = null; remember(s, { what: 'beta removed', by, files: n }); writeState(s);
  return { files: n };
}

function status() {
  const s = readState();
  const beta = filesOf('beta');
  return { beta: { files: beta.length, list: beta.slice(0, 400), installed: s.beta }, current: { files: filesOf('current').length, installed: s.current }, release: s.release || null, version: version(), betaVersion: stored('ui_beta_version'), history: s.history || [] };
}

/* What a page is told about the person looking at it. */
const forUser = (user) => (access(user) ? { access: true, hasBeta: betaCount() > 0 } : null);

module.exports = { COOKIE, BETA, MAX_PACKED, UiError, access, wants, asked, mode, betaFile, betaCount, build, apply, promote, version, versionLabel, setCodeNumbers, release, released, clear, status, invited, setInvited, forUser };

/* `node src/ui.js release` : the beta on this copy becomes its current UI and waits to be downloaded. */
if (require.main === module) {
  const cmd = process.argv[2];
  try {
    if (cmd === 'release') { const out = release('release'); console.log(`UI version ${out.version} (${out.id}) is ready: ${out.written} files changed. Download current UI is lit on Staff, UI Versions.`); }
    else if (cmd === 'status') console.log(JSON.stringify({ ...status(), history: undefined, beta: { files: status().beta.files } }, null, 1));
    else console.log('Usage: node src/ui.js release  |  node src/ui.js status');
  } catch (err) { console.log(err.message); process.exitCode = 1; }
}
