/* Smaller downloads: scripts, stylesheets, pages and the API's answers are
   sent gzipped to any browser that says it can take that (all of them do).
   A script is usually a fifth of its size gzipped, which is most of the
   wait on a slow school connection.

   Built on Node's own zlib, so there is nothing to install. A stamped
   script or stylesheet is gzipped once and kept in memory until its file
   changes; an answer from the API is gzipped as it goes out. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MIN = 1024;   // smaller than this is not worth it
const wants = (req) => /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
const squeeze = (buf) => zlib.gzipSync(buf, { level: 6 });

/* res.send for everything Express sends whole: pages, JSON, text. */
function responses(req, res, next) {
  if (!wants(req)) return next();
  const send = res.send;
  res.send = function gz(body) {
    try {
      if (res.getHeader('Content-Encoding') || req.method === 'HEAD') return send.call(this, body);
      const type = String(res.getHeader('Content-Type') || '');
      const text = typeof body === 'string' || Buffer.isBuffer(body);
      if (!text || (type && !/json|html|text|javascript|css|svg/.test(type))) return send.call(this, body);
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
      if (buf.length < MIN) return send.call(this, body);
      if (!type) res.type(typeof body === 'string' ? 'html' : 'bin');
      res.setHeader('Content-Encoding', 'gzip');
      res.vary('Accept-Encoding');
      return send.call(this, squeeze(buf));
    } catch { return send.call(this, body); }
  };
  next();
}

/* Scripts and stylesheets, before the plain file handler. Same caching rules
   as that handler (server.js): a stamped address is kept for good, an
   unstamped one is asked about every time. */
function assets(publicDir) {
  const kept = new Map();   // file -> { mtimeMs, gz, etag }
  return (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !wants(req) || !/^\/(js|css)\/[\w./-]+\.(js|css)$/.test(req.path) || req.path.includes('..')) return next();
    const file = path.join(publicDir, req.path);
    let st;
    try { st = fs.statSync(file); } catch { return next(); }
    if (!st.isFile()) return next();
    let k = kept.get(file);
    if (!k || k.mtimeMs !== st.mtimeMs) {
      try { const gz = squeeze(fs.readFileSync(file)); k = { mtimeMs: st.mtimeMs, gz, etag: `W/"g${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"` }; kept.set(file, k); }
      catch { return next(); }
    }
    const stamped = typeof req.query.v === 'string';
    res.setHeader('Content-Type', req.path.endsWith('.css') ? 'text/css; charset=UTF-8' : 'application/javascript; charset=UTF-8');
    res.setHeader('Cache-Control', stamped ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('ETag', k.etag);
    if (req.headers['if-none-match'] === k.etag) return res.status(304).end();
    res.setHeader('Content-Length', k.gz.length);
    if (req.method === 'HEAD') return res.end();
    res.end(k.gz);
  };
}

module.exports = { responses, assets };
