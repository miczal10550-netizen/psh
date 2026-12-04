/* A full backup, as one zip file that goes straight to the computer of the
   person who asked for it. Nothing is kept on the server.

   In it: every file of the site -- the code (server.js, src/, public/,
   views/, package.json...) and the data folder: the database, uploaded
   pictures and files, update history. Left out: node_modules (npm install
   puts it back), .git, other zip files, and older backup folders.

   The database is not copied as a file (a copy taken while it is being
   written to can be broken): SQLite makes a consistent snapshot of it
   first, and that snapshot goes in as data/bell.db.

   Packing is done a file at a time without holding up the server: each file
   is compressed off the main thread (zlib's async deflate), so the site
   keeps answering everybody else while a backup is being made. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { DATA_DIR } = require('./db');

const ROOT = path.join(__dirname, '..');
const deflate = promisify(zlib.deflateRaw);
const MAX_TOTAL = 1024 * 1024 * 1024;   // 1 GB of files before packing: past that, refuse rather than run out of memory

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { if (zlib.crc32) return zlib.crc32(buf) >>> 0; let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

const SKIP_DIRS = new Set(['node_modules', '.git', '.cache']);
function listFiles() {
  const out = [];
  const walk = (dir, rel) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name), r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name) || /^backup-/.test(ent.name) || /^psh-trial-/.test(ent.name)) continue;
        // The data folder goes in once, from where the server really keeps it (below), as data/.
        if (!rel && ent.name === 'data') continue;
        walk(full, r);
      } else if (ent.isFile()) {
        if (/\.zip$/i.test(ent.name)) continue;
        // The location file (src/geo.js) is big and can be fetched again; it stays out.
        if (/\.mmdb(\.part)?$/i.test(ent.name)) continue;
        // The server's own key for opening people's encrypted data never leaves the server.
        if (ent.name === 'vault.key' && path.resolve(dir) === path.resolve(DATA_DIR)) continue;
        // The live database files: a snapshot goes in instead.
        if (/^bell\.db(-wal|-shm|-journal)?$/.test(ent.name) && path.resolve(dir) === path.resolve(DATA_DIR)) continue;
        out.push({ full, path: r });
      }
    }
  };
  walk(ROOT, '');
  /* The data folder the server uses (data/, or wherever BELL_DATA_DIR says), as data/. */
  if (fs.existsSync(DATA_DIR)) walk(DATA_DIR, 'data');
  return out;
}

async function make(db) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-backup-'));
  try {
    const snap = path.join(dir, 'bell.db');
    await db.backup(snap);
    const files = listFiles();
    files.push({ full: snap, path: 'data/bell.db' });
    let total = 0;
    for (const f of files) { try { total += fs.statSync(f.full).size; } catch { /* gone */ } }
    if (total > MAX_TOTAL) throw new Error(`The site's files come to ${Math.round(total / 1048576)} MB, too much to pack in one go.`);

    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [], dirParts = [];
    let offset = 0, count = 0;
    for (const f of files) {
      let raw;
      try { raw = fs.readFileSync(f.full); } catch { continue; }   // a file that vanished meanwhile
      const packed = await deflate(raw, { level: 6 });
      const name = Buffer.from(`psh-bell/${f.path}`, 'utf8'), crc = crc32(raw);
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
      head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt32LE(crc, 14);
      head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26);
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE((3 << 8) | 20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8); entry.writeUInt16LE(8, 10);
      entry.writeUInt16LE(time, 12); entry.writeUInt16LE(date, 14); entry.writeUInt32LE(crc, 16);
      entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(name.length, 28);
      entry.writeUInt32LE((0o100644 << 16) >>> 0, 38); entry.writeUInt32LE(offset, 42);
      parts.push(head, name, packed); dirParts.push(entry, name);
      offset += head.length + name.length + packed.length; count++;
    }
    const dirSize = dirParts.reduce((a, b) => a + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(dirSize, 12); end.writeUInt32LE(offset, 16);
    return { buffer: Buffer.concat([...parts, ...dirParts, end]), files: count, bytes: total };
  } finally {
    // The snapshot holds everything: it must not stay in the temp folder.
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the system clears its temp folder */ }
  }
}

module.exports = { make, listFiles };
