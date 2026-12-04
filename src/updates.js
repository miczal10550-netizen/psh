/*
   Moving code from the copy where it is written to the copy people visit.

   The code is edited on one machine and the website runs on another, with
   nothing joining them but the owner's browser. So:

     here        Updates -> Download update file. The file holds every file
                 that changed since the last update the owner confirmed.
     the site    Updates -> Install an update. The file is checked, the old
                 files are set aside, the new ones are written.
     here        Updates -> "I installed it". From then on that update counts
                 as done and the next file only holds what came after it.

   An update file is one gzipped JSON document (.pshupdate): the changed files,
   the paths to delete, and a list of what every file should look like once it
   is in, so the site can say afterwards whether it really matches.

   It never carries, and never touches, data/ (the database) or node_modules/.
*/

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(process.env.BELL_DATA_DIR || path.join(ROOT, 'data'), 'updates');
const STATE = path.join(DIR, 'state.json');
const BOOT = Date.now();

const MAX_PACKED = 60 * 1024 * 1024;
const MAX_UNPACKED = 150 * 1024 * 1024;
const MAX_FILES = 3000;

/* Top-level names that are never part of the code. */
/* (beta/ is the beta UI: it travels in a UI file of its own, see src/ui.js.) */
const SKIP_TOP = new Set(['node_modules', 'data', 'beta']);
const SKIP_EXT = new Set(['.zip', '.log', '.pshupdate', '.db', '.tmp']);

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/* ------------------------------- the state ------------------------------- */

function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    if (s && typeof s === 'object') {
      return { baseline: null, notes: [], downloads: [], installed: [], restartSince: 0, restartKind: '', ...s };
    }
  } catch { /* first run, or a damaged file: start clean */ }
  return { baseline: null, notes: [], downloads: [], installed: [], restartSince: 0, restartKind: '' };
}

function writeState(s) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = `${STATE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, STATE);
}

/* ------------------------------- the files ------------------------------- */

/* A path an update may name: relative, forward slashes, no dot-files, nothing
   that climbs out, nothing under data/ or node_modules/. */
function safePath(p) {
  if (typeof p !== 'string' || !p || p.length > 300) return false;
  if (p.includes('\\') || p.includes('\0') || p.startsWith('/')) return false;
  const parts = p.split('/');
  if (parts.some((part) => !part || part.startsWith('.') || part === '..')) return false;
  if (SKIP_TOP.has(parts[0])) return false;
  if (SKIP_EXT.has(path.extname(p).toLowerCase())) return false;
  return true;
}

function walk(dir, rel, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || (!rel && SKIP_TOP.has(entry.name))) continue;
      walk(path.join(dir, entry.name), relPath, out);
    } else if (entry.isFile() && safePath(relPath)) {
      out.push(relPath);
    }
  }
}

function codeFiles() {
  const out = [];
  walk(ROOT, '', out);
  return out.sort();
}

function manifest() {
  const m = {};
  for (const p of codeFiles()) m[p] = sha(fs.readFileSync(path.join(ROOT, p)));
  return m;
}

const versionOf = (m) => sha(JSON.stringify(Object.keys(m).sort().map((k) => [k, m[k]]))).slice(0, 12);

/* Files a running server has already loaded: changing one needs a restart. */
const needsRestart = (p) => p === 'server.js' || p.startsWith('src/') || p === 'package.json';

function diff(from, to) {
  const changed = Object.keys(to).filter((p) => from[p] !== to[p]).sort();
  const deleted = Object.keys(from).filter((p) => !(p in to)).sort();
  return { changed, deleted };
}

/* --------------------------- making an update ---------------------------- */

function pending() {
  const s = readState();
  const now = manifest();
  const { changed, deleted } = diff(s.baseline ? s.baseline.manifest : {}, now);
  return {
    version: versionOf(now),
    full: !s.baseline,
    baselineAt: s.baseline ? s.baseline.at : null,
    changed, deleted,
    restart: changed.some(needsRestart) || deleted.some(needsRestart),
    notes: s.notes,
  };
}

function build() {
  const s = readState();
  const now = manifest();
  const { changed, deleted } = diff(s.baseline ? s.baseline.manifest : {}, now);
  const id = versionOf(now);
  const doc = {
    format: 'psh-update', v: 1, id,
    made: new Date().toISOString(),
    full: !s.baseline,
    notes: s.notes.map((n) => n.text),
    files: changed.map((p) => ({ path: p, data: fs.readFileSync(path.join(ROOT, p)).toString('base64') })),
    deleted,
    manifest: now,
  };
  // The files were read a moment after they were hashed; make sure nobody saved in between.
  for (const f of doc.files) {
    if (sha(Buffer.from(f.data, 'base64')) !== now[f.path]) throw new Error('A file changed while the update was being made. Try again.');
  }
  s.downloads = [{ id, at: doc.made, manifest: now, files: changed.length + deleted.length },
                 ...s.downloads.filter((d) => d.id !== id)].slice(0, 5);
  writeState(s);
  return { id, files: changed.length, deleted: deleted.length, buffer: zlib.gzipSync(JSON.stringify(doc), { level: 9 }) };
}

/* ------------------------- the whole code, as a zip -------------------------
   For putting the code on the website by hand, when the website itself cannot
   take an update file: the zip is uploaded in the host's file manager and
   unarchived over the site's files, then the server is restarted. It holds
   every code file with its path from the top of the site and nothing else --
   no data/, no node_modules/ -- so unarchiving it never touches the database.

   It counts as a download like an update file does: pressing Updated
   afterwards makes it the point the next update file starts from.

   The zip is written here, with nothing but zlib: a local header and the
   deflated bytes for each file, then the directory of them, then the
   end-of-directory record (PKWARE's APPNOTE, the plain 32-bit form). */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipOf(entries, when = new Date()) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [], dir = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.path, 'utf8'), raw = e.data, packed = zlib.deflateRawSync(raw, { level: 9 }), crc = crc32(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE((3 << 8) | 20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8); entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(time, 12); entry.writeUInt16LE(date, 14); entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE((0o100644 << 16) >>> 0, 38);   // an ordinary file anybody may read
    entry.writeUInt32LE(offset, 42);
    parts.push(head, name, packed);
    dir.push(entry, name);
    offset += head.length + name.length + packed.length;
  }
  const dirSize = dir.reduce((a, b) => a + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dirSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...dir, end]);
}

function buildZip() {
  const s = readState();
  const now = manifest();
  const files = Object.keys(now).sort().map((p) => ({ path: p, data: fs.readFileSync(path.join(ROOT, p)) }));
  // The files were read a moment after they were hashed; make sure nobody saved in between.
  for (const f of files) if (sha(f.data) !== now[f.path]) throw new Error('A file changed while the zip was being made. Try again.');
  if (files.length > 60000) throw new Error('Too many files for one zip.');
  const id = versionOf(now);
  s.downloads = [{ id, at: new Date().toISOString(), manifest: now, files: files.length, whole: true },
                 ...s.downloads.filter((d) => d.id !== id)].slice(0, 5);
  writeState(s);
  return { id, files: files.length, buffer: zipOf(files) };
}

/* "I installed it": that download is now what the website runs. */
function confirm(id) {
  const s = readState();
  const d = s.downloads.find((x) => x.id === id);
  if (!d) throw new Error('That update file is not one this copy made recently. Download it again.');
  s.baseline = { id: d.id, at: new Date().toISOString(), manifest: d.manifest };
  s.notes = s.notes.filter((n) => n.at > d.at);
  s.downloads = s.downloads.filter((x) => x.id !== id);
  writeState(s);
  return { id: d.id, files: d.files };
}

function addNote(text) {
  const s = readState();
  s.notes.push({ at: new Date().toISOString(), text: String(text).trim().slice(0, 400) });
  s.notes = s.notes.slice(-60);
  writeState(s);
}

/* -------------------------- installing an update -------------------------- */

class UpdateError extends Error {}

function unpack(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new UpdateError('No file arrived.');
  if (buffer.length > MAX_PACKED) throw new UpdateError('That file is too big to be an update.');
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    throw new UpdateError('That is a zip file. Updates are .pshupdate files, downloaded from the Updates section of the copy where the code is edited.');
  }
  let doc;
  try {
    doc = JSON.parse(zlib.gunzipSync(buffer, { maxOutputLength: MAX_UNPACKED }).toString('utf8'));
  } catch {
    throw new UpdateError('That is not an update file, or it was damaged on the way.');
  }
  if (!doc || doc.format !== 'psh-update' || doc.v !== 1) throw new UpdateError('That is not an update file this version understands.');
  if (!Array.isArray(doc.files) || !Array.isArray(doc.deleted) || !doc.manifest || typeof doc.manifest !== 'object') {
    throw new UpdateError('The update file is incomplete.');
  }
  if (doc.files.length > MAX_FILES || doc.deleted.length > MAX_FILES) throw new UpdateError('The update file lists too many files.');

  const files = [];
  for (const f of doc.files) {
    if (!f || !safePath(f.path) || typeof f.data !== 'string') throw new UpdateError(`The update names a file it may not touch: ${String(f && f.path).slice(0, 80)}`);
    const data = Buffer.from(f.data, 'base64');
    if (sha(data) !== doc.manifest[f.path]) throw new UpdateError(`${f.path} does not match its checksum. Download the update again.`);
    files.push({ path: f.path, data });
  }
  for (const p of doc.deleted) {
    if (!safePath(p)) throw new UpdateError(`The update wants to delete a file it may not touch: ${String(p).slice(0, 80)}`);
  }
  if (versionOf(doc.manifest) !== doc.id) throw new UpdateError('The update file does not match its own version stamp.');

  /* A server file with a typing mistake in it would stop the site from
     starting at the next restart. Refuse the whole update instead. */
  for (const f of files) {
    if (f.path.endsWith('.js') && needsRestart(f.path)) {
      try { new vm.Script(`(function (exports, require, module, __filename, __dirname) {${f.data.toString('utf8').replace(/^#!.*/, '')}\n})`, { filename: f.path }); }
      catch (err) { throw new UpdateError(`${f.path} has a mistake in it and would stop the site from starting (${err.message}). Nothing was changed.`); }
    }
    if (f.path === 'package.json') {
      try { JSON.parse(f.data.toString('utf8')); } catch { throw new UpdateError('package.json in this update is not valid. Nothing was changed.'); }
    }
  }
  return { doc, files };
}

const deps = (text) => {
  try { return JSON.stringify(JSON.parse(text).dependencies || {}); } catch { return ''; }
};

/* Every folder on the way down must be a real folder inside the project. */
function insideRoot(full) {
  let dir = path.dirname(full);
  while (dir.length > ROOT.length) {
    try { if (fs.lstatSync(dir).isSymbolicLink()) return false; } catch { /* not made yet */ }
    dir = path.dirname(dir);
  }
  return dir === ROOT;
}

function apply(buffer, by) {
  const { doc, files } = unpack(buffer);
  const s = readState();

  const write = [];
  for (const f of files) {
    const full = path.join(ROOT, f.path);
    if (!insideRoot(full)) throw new UpdateError(`${f.path} would land outside the site. Nothing was changed.`);
    let old = null;
    try { old = fs.readFileSync(full); } catch { /* new file */ }
    if (old && old.equals(f.data)) continue;
    write.push({ ...f, full, old });
  }
  const remove = [];
  for (const p of doc.deleted) {
    const full = path.join(ROOT, p);
    if (!insideRoot(full)) continue;
    try { if (fs.lstatSync(full).isFile()) remove.push({ path: p, full, old: fs.readFileSync(full) }); } catch { /* already gone */ }
  }

  const touched = [...write, ...remove];
  const restart = touched.some((f) => needsRestart(f.path));
  const pkg = write.find((f) => f.path === 'package.json');
  const install = !!pkg && deps(pkg.data.toString('utf8')) !== deps(pkg.old ? pkg.old.toString('utf8') : '');

  if (touched.length) {
    /* Set the old files aside first, so a bad update can be put back by hand. */
    const stampName = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(DIR, 'replaced', `${stampName}-${doc.id}`);
    for (const f of touched) {
      if (!f.old) continue;
      const to = path.join(backup, f.path);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, f.old);
    }
    try {
      const kept = fs.readdirSync(path.join(DIR, 'replaced')).sort();
      for (const name of kept.slice(0, -5)) fs.rmSync(path.join(DIR, 'replaced', name), { recursive: true, force: true });
    } catch { /* nothing to tidy */ }

    /* Write every new file next to its target, then swap them all in. If the
       disk fills up halfway through writing, nothing has been replaced yet. */
    const staged = [];
    try {
      for (const f of write) {
        fs.mkdirSync(path.dirname(f.full), { recursive: true });
        const tmp = `${f.full}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, f.data);
        staged.push([tmp, f.full]);
      }
    } catch (err) {
      for (const [tmp] of staged) fs.rmSync(tmp, { force: true });
      throw new UpdateError(`Could not write the new files (${err.code || err.message}). Nothing was changed.`);
    }
    for (const [tmp, full] of staged) fs.renameSync(tmp, full);
    for (const f of remove) fs.rmSync(f.full, { force: true });
  }

  /* Does the site now match what the update says it should be? */
  const now = manifest();
  const off = Object.keys(doc.manifest).filter((p) => now[p] !== doc.manifest[p]).sort();

  s.baseline = { id: doc.id, at: new Date().toISOString(), manifest: doc.manifest };
  s.notes = [];
  s.downloads = [];
  if (restart) { s.restartSince = Date.now(); s.restartKind = install ? 'install' : 'restart'; }
  s.installed = [{
    id: doc.id, at: new Date().toISOString(), by, made: doc.made,
    written: write.map((f) => f.path), removed: remove.map((f) => f.path),
    restart, install, notes: (doc.notes || []).slice(0, 60).map((n) => String(n).slice(0, 400)), off: off.slice(0, 40),
  }, ...s.installed].slice(0, 20);
  writeState(s);

  return { id: doc.id, written: write.map((f) => f.path), removed: remove.map((f) => f.path), restart, install, off, notes: s.installed[0].notes };
}

/* --------------------------------- status -------------------------------- */

function status() {
  const s = readState();
  const waiting = s.restartSince > BOOT;
  return {
    running: versionOf(manifest()),
    startedAt: new Date(BOOT).toISOString(),
    restart: waiting ? (s.restartKind || 'restart') : null,
    installed: s.installed,
    downloads: s.downloads.map((d) => ({ id: d.id, at: d.at, files: d.files, whole: !!d.whole })),
    pending: pending(),
  };
}

module.exports = { status, pending, build, buildZip, zipOf, confirm, addNote, apply, UpdateError, safePath, MAX_PACKED };

/* `node src/updates.js note "what changed"` adds a line to the next update. */
if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'note' && rest.join(' ').trim()) { addNote(rest.join(' ')); console.log('Noted.'); }
  else if (cmd === 'status') { const p = pending(); console.log(JSON.stringify({ ...p, changed: p.changed.length, deleted: p.deleted.length }, null, 1)); }
  else console.log('Usage: node src/updates.js note "what changed"  |  node src/updates.js status');
}
