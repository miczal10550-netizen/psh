/* Files attached to a question for the assistant.

   Stored under data/uploads/ai/ with random names, only ever handed back to
   the owner, pictures shown and everything else as a download.

   The built-in assistant cannot "understand" a file the way a language model
   can. What it can do is look at it and say what it is: the kind of file,
   its size, a picture's dimensions, how long a text file is and how it
   starts, whether JSON is valid, how many rows a CSV has, how many pages a
   PDF has. With a Claude key, pictures, PDFs and text files are given to the
   model itself. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, DATA_DIR, now } = require('./db');

const DIR = path.join(DATA_DIR, 'uploads', 'ai');
const MAX_FILE = 10 * 1024 * 1024;
const MAX_PER_QUESTION = 4;

function sniff(buf) {
  const s = (a, b) => buf.toString('latin1', a, b);
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && s(0, 4) === 'GIF8') return 'image/gif';
  if (buf.length > 12 && s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 5 && s(0, 5) === '%PDF-') return 'application/pdf';
  if (buf.length > 4 && s(0, 2) === 'PK') return 'application/zip';
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) return 'application/gzip';
  /* Text: decodes as UTF-8 and has almost no control characters. */
  const head = buf.subarray(0, 4096);
  const text = head.toString('utf8');
  const odd = (text.match(/[\u0000-\u0008\u000e-\u001f�]/g) || []).length;
  return head.length && odd / text.length < 0.01 ? 'text/plain' : 'application/octet-stream';
}

const fullPath = (row) => path.join(DIR, row.stored);
const shape = (row) => ({ id: row.id, name: row.name, size: row.size, image: /^image\//.test(row.mime), kind: row.mime });

/* Written to disk as it arrives; -> the saved row, or throws { status, message }. */
function receive(req, who) {
  return new Promise((resolve, reject) => {
    if (Number(req.get('content-length') || 0) > MAX_FILE) return reject({ status: 413, message: 'That file is bigger than 10 MB.' });
    let name = '';
    try { name = decodeURIComponent(String(req.get('x-file-name') || '')); } catch { /* keep the fallback */ }
    name = name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(-120) || 'file';
    fs.mkdirSync(DIR, { recursive: true });
    const stored = crypto.randomBytes(18).toString('hex');
    const full = path.join(DIR, stored);
    const out = fs.createWriteStream(full);
    let size = 0, head = Buffer.alloc(0), done = false;
    const fail = (err) => { if (done) return; done = true; req.unpipe(out); out.destroy(); fs.rm(full, { force: true }, () => {}); req.resume(); reject(err); };
    req.on('data', (c) => { size += c.length; if (head.length < 4096) head = Buffer.concat([head, c]).subarray(0, 4096); if (size > MAX_FILE) fail({ status: 413, message: 'That file is bigger than 10 MB.' }); });
    req.on('aborted', () => fail({ status: 400, message: 'The upload was cut off.' }));
    out.on('error', () => fail({ status: 500, message: 'The server could not save that file.' }));
    out.on('finish', () => {
      if (done) return; done = true;
      if (!size) { fs.rm(full, { force: true }, () => {}); return reject({ status: 400, message: 'That file is empty.' }); }
      // Uploads that were never asked about, older than an hour.
      for (const old of db.prepare('SELECT * FROM ai_files WHERE message_id IS NULL AND created_at < ?').all(new Date(Date.now() - 36e5).toISOString())) remove(old);
      const info = db.prepare('INSERT INTO ai_files (who, message_id, name, size, mime, stored, created_at) VALUES (?,NULL,?,?,?,?,?)').run(who, name, size, sniff(head), stored, now());
      resolve(db.prepare('SELECT * FROM ai_files WHERE id = ?').get(info.lastInsertRowid));
    });
    req.pipe(out);
  });
}
function remove(row) {
  try { fs.rmSync(fullPath(row), { force: true }); } catch { /* gone */ }
  db.prepare('DELETE FROM ai_files WHERE id = ?').run(row.id);
}

/* ---------------------- what the built-in assistant can say ---------------------- */
const kb = (n) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
function imageSize(buf, mime) {
  try {
    if (mime === 'image/png') return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
    if (mime === 'image/gif') return [buf.readUInt16LE(6), buf.readUInt16LE(8)];
    if (mime === 'image/webp') {
      const tag = buf.toString('latin1', 12, 16);
      if (tag === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
      if (tag === 'VP8 ') return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
      if (tag === 'VP8L') { const b = buf.readUInt32LE(21); return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)]; }
    }
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch { /* unreadable */ }
  return null;
}
function describe(row) {
  let buf;
  try { buf = fs.readFileSync(fullPath(row)); } catch { return `**${row.name}**: the file is no longer on the server.`; }
  const ext = (/\.([a-z0-9]{1,12})$/i.exec(row.name) || [, ''])[1].toLowerCase();
  const lines = [`**${row.name}** (${kb(row.size)})`];
  if (/^image\//.test(row.mime)) {
    const wh = imageSize(buf, row.mime);
    lines.push(`- A ${row.mime.slice(6).toUpperCase()} picture${wh ? `, ${wh[0]} × ${wh[1]} pixels` : ''}.`);
    lines.push('- I can tell you what kind of picture it is and how big, but I cannot see what is in it. A Claude key (optional, below) would let a model look at it.');
  } else if (row.mime === 'application/pdf') {
    const pages = (buf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    lines.push(`- A PDF${pages ? `, about ${pages} page${pages === 1 ? '' : 's'}` : ''}.`, '- I cannot read what a PDF says.');
  } else if (row.mime === 'text/plain') {
    const text = buf.toString('utf8');
    const rows = text.replace(/\r?\n$/, '').split(/\r?\n/);
    const words = (text.match(/\S+/g) || []).length;
    if (ext === 'pshupdate' || ext === 'json' || /^\s*[\[{]/.test(text)) {
      try {
        const data = JSON.parse(text);
        lines.push(Array.isArray(data) ? `- Valid JSON: a list of ${data.length} item${data.length === 1 ? '' : 's'}.` : `- Valid JSON with ${Object.keys(data).length} top-level key${Object.keys(data).length === 1 ? '' : 's'}: ${Object.keys(data).slice(0, 12).join(', ')}${Object.keys(data).length > 12 ? ', …' : ''}.`);
      } catch (e) { if (ext === 'json') lines.push(`- It is named .json but is **not valid JSON**: ${String(e.message).slice(0, 120)}.`); }
    }
    if (ext === 'csv' || ext === 'tsv') {
      const sep = ext === 'tsv' ? '\t' : ',';
      const filled = rows.filter((r) => r.trim());
      lines.push(`- A table: ${Math.max(0, filled.length - 1)} row${filled.length - 1 === 1 ? '' : 's'} under a header of ${filled[0] ? filled[0].split(sep).length : 0} column${filled[0] && filled[0].split(sep).length === 1 ? '' : 's'}${filled[0] ? ` (${filled[0].split(sep).slice(0, 8).map((c) => c.trim()).join(', ')})` : ''}.`);
    }
    lines.push(`- Text: ${rows.length} line${rows.length === 1 ? '' : 's'}, ${words} word${words === 1 ? '' : 's'}, ${text.length} characters.`);
    const start = rows.filter((r) => r.trim()).slice(0, 5).map((r) => `  ${r.trim().slice(0, 110)}`);
    if (start.length) lines.push('- It starts:', ...start.map((r) => `  - ${r.trim()}`));
  } else if (row.mime === 'application/gzip' && ext === 'pshupdate') {
    try {
      const data = JSON.parse(require('zlib').gunzipSync(buf).toString('utf8'));
      const files = data.files || [];
      lines.push(`- A site update file: ${files.length} file${files.length === 1 ? '' : 's'} to write${(data.deleted || []).length ? `, ${(data.deleted || []).length} to remove` : ''}.`);
      if (data.notes && data.notes.length) lines.push('- Its notes:', ...data.notes.slice(0, 8).map((n) => `  - ${String(n.text || n).slice(0, 140)}`));
      lines.push('- Install it on the website from **Updates** → **Upload update**.');
    } catch { lines.push('- It is named like a site update file but could not be read as one.'); }
  } else {
    const what = { 'application/zip': ext === 'docx' ? 'a Word document' : ext === 'xlsx' ? 'an Excel workbook' : ext === 'pptx' ? 'a PowerPoint file' : 'a ZIP archive', 'application/gzip': 'a gzip-compressed file' }[row.mime] || `a${ext ? ` .${ext}` : ''} file I do not recognise`;
    lines.push(`- It is ${what}. I cannot open it.`);
  }
  return lines.join('\n');
}

/* --------------------------- what a Claude model is given --------------------------- */
/* -> content blocks for the Messages API, or throws with a message for the owner. */
function forModel(rows) {
  const blocks = [];
  for (const row of rows) {
    const buf = fs.readFileSync(fullPath(row));
    if (/^image\//.test(row.mime)) blocks.push({ type: 'image', source: { type: 'base64', media_type: row.mime, data: buf.toString('base64') } });
    else if (row.mime === 'application/pdf') blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') }, title: row.name });
    else if (row.mime === 'text/plain') {
      const text = buf.toString('utf8');
      // Never cut a file short without saying so: a long one is refused instead.
      if (text.length > 400000) { const e = new Error(`${row.name} is too long to give to the model in one go (${text.length.toLocaleString()} characters; the limit here is 400,000). Send a smaller part of it.`); e.status = 400; throw e; }
      blocks.push({ type: 'text', text: `The file "${row.name}":\n\n${text}` });
    } else blocks.push({ type: 'text', text: `(The file "${row.name}" was attached, ${kb(row.size)}, type ${row.mime}. It is not a kind of file you can be given, so you cannot see its contents.)` });
  }
  return blocks;
}

module.exports = { receive, remove, describe, forModel, shape, fullPath, MAX_PER_QUESTION };
