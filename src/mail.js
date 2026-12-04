/* Sending email, for the code that resets a forgotten password.

   The site has no mail server of its own: the owner gives it the sending
   details of a mailbox (Staff -> Email) -- the server name, the port, the
   username and password -- and it hands each message to that server over
   SMTP. Nothing else is needed, so there is nothing to install.

   The password is kept in the settings and never sent back to a page. */
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const { getSetting, setSetting } = require('./db');

const clean = (v, max) => String(v == null ? '' : v).replace(/[\r\n]/g, ' ').trim().slice(0, max);
function config() {
  const m = getSetting('mail', null) || {};
  return {
    host: clean(m.host, 200), port: Number(m.port) || 587, secure: ['ssl', 'starttls', 'none'].includes(m.secure) ? m.secure : 'starttls',
    user: clean(m.user, 200), pass: String(m.pass || ''), from: clean(m.from, 200), fromName: clean(m.fromName, 80),
  };
}
const ready = () => { const c = config(); return !!(c.host && c.from); };
/* What the Email page is shown: everything but the password. */
const shown = () => { const c = config(); return { host: c.host, port: c.port, secure: c.secure, user: c.user, from: c.from, fromName: c.fromName, passSet: !!c.pass, ready: ready() }; };
function save(b) {
  const old = config();
  const next = {
    host: clean(b.host, 200), port: Math.min(65535, Math.max(1, Number(b.port) || 587)), secure: ['ssl', 'starttls', 'none'].includes(b.secure) ? b.secure : 'starttls',
    user: clean(b.user, 200), from: clean(b.from, 200).toLowerCase(), fromName: clean(b.fromName, 80),
    pass: typeof b.pass === 'string' && b.pass !== '' ? b.pass.slice(0, 400) : (b.clearPass ? '' : old.pass),
  };
  if (next.from && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(next.from)) throw new Error('The “from” address does not look like an email address.');
  setSetting('mail', next);
  return shown();
}

/* One conversation with the mail server. Resolves when the message is accepted. */
function send({ to, subject, text }) {
  const c = config();
  if (!c.host || !c.from) return Promise.reject(new Error('Email is not set up yet.'));
  const rcpt = clean(to, 200);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(rcpt)) return Promise.reject(new Error('That is not an email address.'));
  const b64 = (v) => Buffer.from(String(v), 'utf8').toString('base64');
  const head = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${b64(v)}?=`);
  const domain = c.from.split('@')[1] || 'localhost';
  const message = [
    `From: ${c.fromName ? `${head(c.fromName)} ` : ''}<${c.from}>`, `To: <${rcpt}>`, `Subject: ${head(clean(subject, 200))}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    b64(text).replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n');

  return new Promise((resolve, reject) => {
    let sock, buf = '', done = false, waiting = null;
    const fail = (err) => { if (done) return; done = true; try { sock.destroy(); } catch { /* gone */ } reject(err instanceof Error ? err : new Error(String(err))); };
    const timer = setTimeout(() => fail(new Error('The mail server did not answer in time.')), 20000);
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      /* An answer is finished by a line whose code is followed by a space. */
      for (;;) {
        const m = /^(?:\d{3}-[^\n]*\n)*(\d{3}) [^\n]*\n/.exec(buf);
        if (!m) return;
        const whole = m[0]; buf = buf.slice(whole.length);
        const w = waiting; waiting = null;
        if (w) w({ code: Number(m[1]), text: whole.trim() });
      }
    };
    const wire = (s) => { sock = s; s.on('data', onData); s.on('error', fail); s.on('close', () => fail(new Error('The mail server closed the connection.'))); };
    const reply = () => new Promise((r) => { waiting = r; onData(''); });
    const cmd = async (line, ok) => {
      if (line !== null) sock.write(`${line}\r\n`);
      const r = await reply();
      if (!ok.includes(r.code)) throw new Error(`The mail server said: ${r.text.split('\n').pop().slice(0, 200)}`);
      return r;
    };
    const talk = async () => {
      await cmd(null, [220]);
      let hello = await cmd(`EHLO ${domain}`, [250]);
      if (c.secure === 'starttls') {
        if (!/STARTTLS/i.test(hello.text)) throw new Error('The mail server does not offer a secure connection on this port. Try port 465 with SSL.');
        await cmd('STARTTLS', [220]);
        const plain = sock; plain.removeAllListeners('data'); plain.removeAllListeners('close');
        await new Promise((r, x) => { const s = tls.connect({ socket: plain, servername: c.host }, r); s.on('error', x); wire(s); });
        hello = await cmd(`EHLO ${domain}`, [250]);
      }
      if (c.user) {
        await cmd('AUTH LOGIN', [334]);
        await cmd(b64(c.user), [334]);
        await cmd(b64(c.pass), [235]);
      }
      await cmd(`MAIL FROM:<${c.from}>`, [250]);
      await cmd(`RCPT TO:<${rcpt}>`, [250, 251]);
      await cmd('DATA', [354]);
      await cmd(`${message.replace(/^\./gm, '..')}\r\n.`, [250]);
      done = true; clearTimeout(timer);
      try { sock.write('QUIT\r\n'); sock.end(); } catch { /* fine */ }
      resolve({ ok: true });
    };
    try {
      if (c.secure === 'ssl') wire(tls.connect({ host: c.host, port: c.port, servername: c.host }));
      else wire(net.connect({ host: c.host, port: c.port }));
    } catch (err) { return fail(err); }
    talk().catch((err) => { clearTimeout(timer); fail(err); });
  });
}

module.exports = { config, shown, save, send, ready };
