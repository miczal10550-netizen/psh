/*
   Push notifications: the kind a phone delivers even when the site is not
   open, because the browser's own service (Google's, Apple's, Mozilla's,
   Microsoft's) carries them.

   How it fits together:
     - A browser that has allowed notifications asks its push service for an
       address ("subscription") and hands it to this site. Those are kept in
       the push_subs table, with who they belong to.
     - When something is for somebody, the site sends a small encrypted
       message to each of their addresses. The push service wakes the
       browser, the site's service worker (public/sw.js) shows it.
     - If the push service says an address is gone, it is forgotten.

   Two things a push message needs, both done here with what Node has built
   in rather than a library:
     - it is encrypted so that only that browser can read it (RFC 8291,
       "aes128gcm");
     - it is signed with this site's own key pair so the push service knows
       who is sending (RFC 8292, "VAPID"). The pair is made once and kept in
       the settings table.

   A subscription's address comes from the browser, which means from the
   outside. The site only ever sends to the known push services: it must not
   be talked into fetching some other address on the server's behalf.
*/

const crypto = require('crypto');
const { db, now, getSetting, setSetting } = require('./db');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (text) => Buffer.from(String(text || ''), 'base64url');

/* ------------------------------ this site's keys ------------------------------ */

let keys = null;
function vapid() {
  if (keys) return keys;
  let saved = getSetting('push_vapid', null);
  if (!saved || !saved.publicKey || !saved.privateJwk) {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = pair.privateKey.export({ format: 'jwk' });
    // The public key in the plain 65-byte form browsers want: 0x04, then x, then y.
    const publicKey = b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]));
    saved = { publicKey, privateJwk: jwk };
    setSetting('push_vapid', saved);
  }
  keys = { publicKey: saved.publicKey, privateKey: crypto.createPrivateKey({ key: saved.privateJwk, format: 'jwk' }) };
  return keys;
}
const publicKey = () => vapid().publicKey;

/* ------------------------- which addresses are allowed ------------------------- */

const SERVICES = [
  /(^|\.)fcm\.googleapis\.com$/, /(^|\.)android\.googleapis\.com$/,     // Chrome, Edge on Android, Samsung Internet, Brave, Opera
  /\.push\.services\.mozilla\.com$/,                                     // Firefox
  /\.notify\.windows\.com$/,                                             // Edge on Windows
  /(^|\.)push\.apple\.com$/,                                             // Safari, and installed apps on iPhone
];
function endpointOk(endpoint) {
  try {
    const u = new URL(String(endpoint));
    return u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443') && SERVICES.some((re) => re.test(u.hostname));
  } catch { return false; }
}

/* ------------------------------- subscriptions ------------------------------- */

function subscribe(who, sub, agent = '') {
  const endpoint = sub && sub.endpoint, p256dh = sub && sub.keys && sub.keys.p256dh, auth = sub && sub.keys && sub.keys.auth;
  if (!endpointOk(endpoint)) return { ok: false, error: 'That is not a push address this site sends to.' };
  if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) return { ok: false, error: 'That push address is not complete.' };
  db.prepare(`INSERT INTO push_subs (endpoint, p256dh, auth, who, agent, created_at) VALUES (?,?,?,?,?,?)
              ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, who = excluded.who, agent = excluded.agent`)
    .run(String(endpoint), String(p256dh), String(auth), who, String(agent).slice(0, 200), now());
  // One person on a great many devices is not normal: keep the newest twenty.
  const mine = db.prepare('SELECT endpoint FROM push_subs WHERE who = ? ORDER BY created_at DESC').all(who);
  if (who.startsWith('staff:')) for (const old of mine.slice(20)) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(old.endpoint);
  return { ok: true };
}
const unsubscribe = (endpoint) => db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(String(endpoint || '')).changes;

/* ------------------------------ making a message ------------------------------ */

/* Encrypt `payload` so that only the browser holding this subscription can
   read it. Returns the body to send. `test` lets a check pin the random parts. */
function encrypt(payload, p256dh, auth, test = null) {
  const browserKey = unb64u(p256dh), secret = unb64u(auth);
  const salt = test ? test.salt : crypto.randomBytes(16);
  const mine = crypto.createECDH('prime256v1');
  if (test) mine.setPrivateKey(test.privateKey); else mine.generateKeys();
  const myPublic = mine.getPublicKey();
  const shared = mine.computeSecret(browserKey);

  const hkdf = (ikm, saltBytes, info, length) => Buffer.from(crypto.hkdfSync('sha256', ikm, saltBytes, info, length));
  const ikm = hkdf(shared, secret, Buffer.concat([Buffer.from('WebPush: info\0'), browserKey, myPublic]), 32);
  const key = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);

  const cipher = crypto.createCipheriv('aes-128-gcm', key, nonce);
  // The 0x02 marks "this is the last (only) record".
  const sealed = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);          // record size
  head[20] = myPublic.length;            // 65
  return Buffer.concat([head, myPublic, sealed]);
}

/* The signed note that says "this is from that site", for one push service. */
function signature(endpoint, subject) {
  const { publicKey: pub, privateKey } = vapid();
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${pub}`;
}

/* ---------------------------------- sending ---------------------------------- */

/* Where this site says it can be reached, for the push services' benefit. It
   has to be a web address or an email address; the site's own address is used,
   learnt from the first browser that subscribes. */
const subject = () => getSetting('push_subject', '') || 'https://example.invalid';
function rememberOrigin(origin) {
  if (/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin || '') && getSetting('push_subject', '') !== origin) setSetting('push_subject', origin);
}

/* Which company's service an address belongs to, in words. */
function serviceName(endpoint) {
  let host = '';
  try { host = new URL(endpoint).hostname; } catch { return 'an unknown service'; }
  if (/googleapis\.com$/.test(host)) return 'Google (Chrome, Samsung Internet, Edge, Brave)';
  if (/mozilla\.com$/.test(host)) return 'Mozilla (Firefox)';
  if (/apple\.com$/.test(host)) return 'Apple (Safari, iPhone apps)';
  if (/windows\.com$/.test(host)) return 'Microsoft (Edge on Windows)';
  return host;
}

/* A delivery that does not work is written to the log, so the owner can see
   that notifications are failing and why -- but only once every ten minutes
   per kind of failure, or one bad afternoon would fill the log. */
const noted = new Map();
function noteFailure(row, what) {
  const key = `${serviceName(row.endpoint)}|${what}`;
  if (Date.now() - (noted.get(key) || 0) < 10 * 60e3) return;
  noted.set(key, Date.now());
  try { require('./db').log(null, 'push.failed', `a notification to ${serviceName(row.endpoint)} did not go: ${what}`); } catch { /* the log is not worth failing over */ }
}

/* Each device remembers when a push last got through, and what went wrong
   the last time one did not: shown beside each person on Staff IDs. */
function mark(row, ok, why = '') {
  try {
    if (ok) db.prepare('UPDATE push_subs SET last_ok_at = ? WHERE endpoint = ?').run(now(), row.endpoint);
    else db.prepare('UPDATE push_subs SET last_fail_at = ?, last_fail = ? WHERE endpoint = ?').run(now(), String(why).slice(0, 160), row.endpoint);
  } catch { /* not worth failing over */ }
}

/* What kind of device an address belongs to, from what its browser called itself. */
function deviceName(agent) {
  const a = String(agent || '');
  const what = /iphone/i.test(a) ? 'iPhone' : /ipad/i.test(a) ? 'iPad' : /android/i.test(a) ? 'Android phone' : /mac os/i.test(a) ? 'Mac' : /windows/i.test(a) ? 'Windows computer' : /linux/i.test(a) ? 'Linux computer' : 'Device';
  const browser = /samsungbrowser/i.test(a) ? 'Samsung Internet' : /edg\//i.test(a) ? 'Edge' : /firefox|fxios/i.test(a) ? 'Firefox' : /chrome|crios/i.test(a) ? 'Chrome' : /safari/i.test(a) ? 'Safari' : '';
  return browser ? `${what}, ${browser}` : what;
}

/* For one person: the devices the site can push to, newest first. */
function devicesOf(who) {
  return db.prepare('SELECT * FROM push_subs WHERE who = ? ORDER BY created_at DESC').all(who)
    .map((r) => ({ device: deviceName(r.agent), since: r.created_at, lastOk: r.last_ok_at || null, lastFailAt: r.last_fail_at || null, lastFail: r.last_fail || '' }));
}

/* -> { outcome: 'sent' | 'gone' | 'refused' | 'failed' | 'dropped', status, detail, service } */
async function deliver(row, message, opts = {}) {
  const service = serviceName(row.endpoint);
  if (process.env.BELL_TRIAL) return { outcome: 'skipped', service, detail: 'a trial run sends nothing' };
  if (!endpointOk(row.endpoint)) { unsubscribe(row.endpoint); return { outcome: 'dropped', service, detail: 'not a push service this site sends to' }; }
  let res;
  try {
    res = await fetch(row.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: signature(row.endpoint, subject()),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(opts.ttl || 86400),
        Urgency: 'high',
        // A newer message on the same topic replaces one still waiting for the device.
        ...(opts.topic ? { Topic: String(opts.topic) } : {}),
      },
      body: encrypt(JSON.stringify(message), row.p256dh, row.auth),
    });
  } catch (err) {
    // The network, or the push service, is having a moment -- or this host does not allow outgoing connections.
    const why = (err && (err.cause && err.cause.code || err.name)) || 'no connection';
    noteFailure(row, `the server could not reach it (${why})`);
    mark(row, false, `could not reach ${service} (${why})`);
    return { outcome: 'failed', service, detail: String(why) };
  }
  if (res.status === 404 || res.status === 410) { unsubscribe(row.endpoint); return { outcome: 'gone', status: res.status, service, detail: 'that device\'s address is no longer in use' }; }
  if (res.ok) { mark(row, true); return { outcome: 'sent', status: res.status, service }; }
  let detail = '';
  try { detail = (await res.text()).replace(/\s+/g, ' ').slice(0, 200); } catch { /* no body */ }
  noteFailure(row, `it answered ${res.status}${detail ? ` — ${detail}` : ''}`);
  mark(row, false, `${service} refused it (${res.status})`);
  return { outcome: 'refused', status: res.status, service, detail };
}

/* One message to one address, and wait to hear how it went: for the
   "check notifications" screen. */
async function test(endpoint, message) {
  const row = db.prepare('SELECT * FROM push_subs WHERE endpoint = ?').get(String(endpoint || ''));
  if (!row) return { outcome: 'unknown', detail: 'this device has not given the site a push address' };
  return deliver(row, message);
}

/* message: { title, body, url, tag }. Never throws, never makes the caller wait. */
function send(rows, message) {
  const text = { title: String(message.title || '').slice(0, 120), body: String(message.body || '').slice(0, 300), url: message.url || '/', tag: message.tag || '' };
  /* A call carries what the phone needs to ring for it (sw.js): that it is
     a call, which one, voice or video. It is only worth anything for a
     minute -- a phone that was off for an hour must not ring for a call long
     over -- and a newer ring replaces one still waiting. */
  let opts = {};
  if (message.kind === 'call' || message.kind === 'callend') {
    if (message.silent) text.silent = true;   // Do Not Disturb: the call shows, without a sound or a buzz
    Object.assign(text, { kind: message.kind, callId: String(message.callId || ''), video: !!message.video, how: String(message.how || '') });
    /* A ring is worth 10 seconds (the next one is 2 seconds behind it); the
       "it stopped" message a few minutes, so a phone that was asleep still
       learns the call is over. A newer one replaces any still waiting. */
    opts = { ttl: message.kind === 'call' ? 10 : 300, topic: String(message.tag || 'call').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) };
  }
  for (const row of rows) deliver(row, text, opts).catch(() => {});
}

/* `except` is one device's address to leave out: the one that just sent the
   message has no need to be told about it. */
/* Somebody with the site on screen right now, on any of their devices, is
   not sent a notification: it is already in the bell in front of them, and
   their phone should not fill up with what they are reading on a computer.
   `evenIfHere` is for the one thing that is meant to arrive anyway: a copy of
   your own message on your other devices, when you asked for that. */
const lookingNow = (who) => { try { return require('./presence').statusOf(who) === 'online'; } catch { return false; } };
/* Do Not Disturb (src/dnd.js): no notifications at all; a call still arrives, silently. */
const quiet = (who) => { try { return require('./dnd').isOn(who); } catch { return false; } };
const toPeople = (whos, message, except = '', evenIfHere = false) => {
  const all = Array.from(new Set(whos)).filter(Boolean).filter((who) => evenIfHere || !lookingNow(who));
  const isCall = message.kind === 'call' || message.kind === 'callend';
  const rowsOf = (list) => (list.length ? db.prepare(`SELECT * FROM push_subs WHERE who IN (${list.map(() => '?').join(',')})`).all(...list).filter((row) => !except || row.endpoint !== except) : []);
  const hushed = all.filter(quiet), list = all.filter((who) => !hushed.includes(who));
  if (list.length) send(rowsOf(list), message);
  if (isCall && hushed.length) send(rowsOf(hushed), { ...message, silent: true });
};
const toEverybody = (message) => send(db.prepare('SELECT * FROM push_subs').all().filter((row) => !row.who || (!lookingNow(row.who) && !quiet(row.who))), message);

const deliverTo = (row, message, opts) => { deliver(row, message, opts).catch(() => {}); };

module.exports = { deliverTo, publicKey, subscribe, unsubscribe, toPeople, toEverybody, rememberOrigin, endpointOk, encrypt, signature, test, serviceName, devicesOf };
