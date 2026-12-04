/* Started plainly, this file hands over to a small keeper process that runs
   the real server as its child, so the site can be restarted from the Server
   page. See src/supervisor.js. */
if (require.main === module && !process.argv.includes('--worker') && !process.env.BELL_NO_SUPERVISOR) {
  require('./src/supervisor');
  return;
}

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');

const { db, allSettings, setSetting, currentPassword } = require('./src/db');
/* The server's clock is the school's: "today" (Viewers, the dashboard, the
   planner's reminders) starts at 12am there, wherever the host is. */
try { process.env.TZ = String(allSettings().timezone || 'America/Chicago'); } catch { /* keeps the host's zone */ }
const A = require('./src/auth');
const { publicConfig, gateConfig } = require('./src/schedule');
const { can } = require('./src/permissions');
const { watchState } = require('./src/watch');
const presence = require('./src/presence');

const PORT = Number(process.env.PORT) || Number(process.env.SERVER_PORT) || 9243;   // SERVER_PORT: what panel hosts such as Wispbyte hand out
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
/* How many proxies sit in front of this process. 1 is right for Cloudflare, or
   one nginx, straight in front. `true` -- believing every X-Forwarded-For --
   let anybody claim to be coming from anywhere, so it is not an option here.
   Set TRUST_PROXY=0 if nothing is in front at all. */
const hops = Number(process.env.TRUST_PROXY);
app.set('trust proxy', Number.isInteger(hops) && hops >= 0 ? hops : 1);
app.disable('x-powered-by');

/* Smaller downloads (src/gzip.js). */
/* Standby (src/load.js): close to the processor limit, /api is answered with "standby" and no work. */
app.use(require('./src/load').guard);
const gzip = require('./src/gzip');
app.use(gzip.responses);
app.use(express.json({ limit: '256kb' }));
app.use(cookieParser());
app.use(A.attachUser);
/* The UI's version number. Open to everybody, signed in or not. */
app.get('/api/ui/version', (req, res) => { const u = require('./src/ui'); res.setHeader('Cache-Control', 'no-cache'); res.json({ ...u.version(), beta: u.mode(req) && u.betaCount() > 0 }); });
/* Bans from Staff → Locations (src/geo.js): a banned visitor gets a page saying so, and the sign-in page. */
app.use(require('./src/geo').gate);

/* Cookies are SameSite=Lax, which already blocks cross-site form posts. This
   catches the rest: anything that changes state has to come from our own page. */
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next(); // curl, the setup script, native clients
  try {
    if (new URL(origin).host === req.get('host')) return next();
  } catch { /* fall through */ }
  res.status(403).json({ error: 'Request came from somewhere else.' });
});

/* While the owner is viewing the site as somebody else, nothing can be
   changed: it is a look, not a way to act in another person's name. The three
   exceptions are leaving the preview, signing out, and the heartbeat. */
const PREVIEW_OK = new Set(['/api/auth/view-as', '/api/auth/logout', '/api/auth/ping', '/api/auth/bye']);
const PREVIEW_OK_PREFIX = '/api/auth/scan/';   // answering "this device wants to sign in" is done as yourself
app.use((req, res, next) => {
  if (!req.user || !req.user.preview) return next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || PREVIEW_OK.has(req.path) || req.path.startsWith(PREVIEW_OK_PREFIX)) return next();
  res.status(403).json({ error: `You are only viewing as ${req.user.preview.label}. Exit the preview to change anything.` });
});

/* Answers from the api are never worth keeping: they depend on who is asking. */
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

/* --------------------------------- api --------------------------------- */

app.get('/api/config', (req, res) => {
  /* The staff console always gets its full settings, even while the site is
     under construction for staff, so it can still be switched back. */
  let fromConsole = false;
  try { fromConsole = can(req.user, 'staff.access') && /^\/staff(\/|$)/.test(new URL(req.get('referer') || '', 'http://x').pathname); } catch { /* no referer */ }
  const state = watchState(req, { console: fromConsole });
  if (!state.allowed) {
    return res.json({ ...gateConfig(), blocked: state.reason, user: A.publicUser(req.user) });
  }
  const cfg = publicConfig();
  /* Tabs this person may not see (Staff → Tabs). */
  cfg.hiddenTabs = require('./src/tabs').hiddenFor(req.user);
  /* The pop-ups this person may see (Staff → Pop-ups), in order. */
  cfg.tips = require('./src/tips').forUser(req.user);
  /* Parts of the pages switched off, marked Coming soon, hidden or renamed for this person (Staff → Features). */
  cfg.features = require('./src/features').forUser(req.user);
  cfg.featStamp = require('./src/features').stampFor(req.user);
  /* A guest's Polls number only counts the polls guests may vote in. */
  if (!req.user && cfg.site) cfg.site = { ...cfg.site, pollIds: require('./src/build').pollIds(null) };
  res.json({ ...cfg, user: A.publicUser(req.user), seen: require('./src/seen').all(req.user) });
});

/* This person's Features rules now (an open page asks when the heartbeat says they changed). */
/* What this account has already seen or closed, on any of its devices (src/seen.js). */
app.get('/api/seen', (req, res) => res.json(require('./src/seen').all(req.user) || { items: {}, stamp: '' }));
app.put('/api/seen', (req, res) => {
  const b = req.body || {};
  const list = Array.isArray(b.items) ? b.items.slice(0, 80) : [{ key: b.key, value: b.value }];
  let n = 0;
  for (const it of list) if (it && require('./src/seen').put(req.user, it.key, it.value)) n += 1;
  res.json({ ok: true, saved: n, stamp: require('./src/seen').stamp(req.user) });
});
app.get('/api/features/mine', (req, res) => {
  const F = require('./src/features');
  res.json({ rules: F.forUser(req.user), stamp: F.stampFor(req.user) });
});

/* A pop-up was shown, or closed: counted once per person (or device, for a guest). */
app.post('/api/tips/:id/:kind', express.json({ limit: '2kb' }), (req, res) => {
  if (!A.allowWithin(`tipview:${A.clientKey(req)}`, 120, 10)) return res.status(429).json({ error: 'Slow down.' });
  const ok = require('./src/tips').record(String(req.params.id), String(req.params.kind), req.user && !req.user.preview ? req.user : null, (req.body || {}).device);
  res.json({ ok });
});

app.use('/api/auth', require('./src/routes/auth'));
app.use('/api/support', require('./src/routes/tickets'));
app.use('/api/chat', require('./src/routes/chat'));
app.use('/api/appdisc', require('./src/routes/appdisc'));
app.use('/api/lostfound', require('./src/routes/lostfound'));
app.use('/api/geo', require('./src/routes/geo'));
app.use('/api/requests', require('./src/routes/requests'));
app.use('/api/notify', require('./src/routes/notify'));
app.use('/api/students', require('./src/routes/students'));
app.use('/api/admin', require('./src/routes/admin'));
app.use('/api/lockdown', require('./src/routes/lockdown'));
app.use('/api/polls', require('./src/routes/polls'));
app.use('/api/flags', require('./src/flags').router);
app.use('/api/vc', require('./src/routes/vc'));
app.use('/api/planner', require('./src/routes/planner'));
app.use('/api/grades', require('./src/routes/grades'));
app.use('/api/mine', require('./src/routes/mine'));
app.use('/api', require('./src/routes/site'));

app.use('/api', (req, res) => res.status(404).json({ error: 'No such endpoint.' }));

/* -------------------------------- pages -------------------------------- */

const PUBLIC = path.join(__dirname, 'public');   // css, js, icons
const VIEWS  = path.join(__dirname, 'views');    // the html pages

/* Two rules about caching, both learned the hard way.

   1. Pages are never stored. The same address serves a different page
      depending on who is asking -- the password page before you sign in, the
      countdown after -- so a kept copy shows the wrong one.

   2. Every script and stylesheet link gets a stamp made from the file's
      contents: /js/common.js?v=3f9a1c20be. The CDN in front of this site keeps
      its own copy of each asset for hours whatever headers we send, and
      refreshes each one on its own schedule, so after an update people were
      being handed a new chrome.js with an old common.js until they reloaded
      enough times. A changed file is a new address, which nothing has a stale
      copy of; an unchanged file keeps its address and stays cached. */
const stamps = new Map();   // file on disk -> { mtimeMs, v }
function stampFile(file) {
  try {
    const { mtimeMs } = fs.statSync(file);
    const known = stamps.get(file);
    if (known && known.mtimeMs === mtimeMs) return known.v;
    const v = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
    stamps.set(file, { mtimeMs, v });
    return v;
  } catch { return '0'; }
}
const stamp = (urlPath) => stampFile(path.join(PUBLIC, urlPath));

/* The beta UI (src/ui.js): a second set of pages and assets laid over these,
   sent only to somebody who is allowed it and has switched to it. Its assets
   have addresses of their own (/b/...), so no cache anywhere can hand a beta
   file to somebody on the current UI, or the other way round. */
const ui = require('./src/ui');
const BETA_MARK = '<style>.ui-beta-mark{position:fixed;left:10px;bottom:56px;z-index:2147482000;padding:8px 13px;border-radius:6px;background:#1b1c20;color:#fff;border:1px solid #7b8494;font:600 14px/1.2 system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 14px rgba(0,0,0,.4)}.ui-beta-mark:hover,.ui-beta-mark:focus-visible{background:#2a2d36;outline:2px solid #fff;outline-offset:2px}@media (max-width:780px){.ui-beta-mark{bottom:calc(136px + env(safe-area-inset-bottom))}}@media print{.ui-beta-mark{display:none}}</style><a class="ui-beta-mark" href="/ui/current" title="You are looking at the beta UI. Press to go back to the current one.">Beta UI &middot; switch to current</a>';

const sources = new Map();  // view file on disk -> { mtimeMs, html }
function render(file, beta = false) {
  const full = (beta && ui.betaFile('views', file)) || path.join(VIEWS, file);
  const { mtimeMs } = fs.statSync(full);
  let known = sources.get(full);
  if (!known || known.mtimeMs !== mtimeMs) {
    known = { mtimeMs, html: fs.readFileSync(full, 'utf8') };
    sources.set(full, known);
  }
  const html = known.html.replace(/\b(src|href)="(\/(?:js|css)\/[^"?#]+)"/g, (m, attr, url) => {
    const own = beta ? ui.betaFile('public', url) : null;
    return own ? `${attr}="/b${url}?v=${stampFile(own)}"` : `${attr}="${url}?v=${stamp(url)}"`;
  });
  /* The UI's version, for anybody to see (the menus show it). */
  const marked = html.replace(/<html\b/i, `<html data-ui-version="${ui.versionLabel(beta)}"`);
  /* The pages somebody not signed in lands on have no menu: there the number is at the foot of the page. */
  const foot = /^(account|gate|construction)\.html$/.test(file)
    ? marked.replace(/<\/body>/i, `<p class="ui-ver ui-ver-page">UI version ${ui.versionLabel(beta)}</p></body>`) : marked;
  /* The countdown has a UI checker in its bottom left corner: press it to read the UI version. */
  /* Every page with the bar across the top has a row of small buttons in its bottom left corner:
     Notice and Info (put there by chrome.js) and the UI checker, which shows the UI version when pressed.
     The staff console is left out: its list of sections is in that corner. */
  const page = file !== 'staff.html' && /\/js\/chrome\.js/.test(foot) && !/class="ui-ver ui-ver-page"/.test(foot)
    ? foot.replace(/<\/body>/i, `<div class="cornerbar"><details class="ui-check"><summary>UI</summary><div class="ui-check-box">UI version<b>${ui.versionLabel(beta)}</b>${ui.version().at ? `<small>since ${ui.version().at}</small>` : ''}</div></details></div></body>`) : foot;
  if (!beta) return page;
  return page.replace(/<html\b/i, '<html data-ui="beta"').replace(/<\/body>/i, `${BETA_MARK}</body>`);
}

const send = (res, file, status = 200) => {
  res.setHeader('Cache-Control', 'no-store');
  let beta = false;
  try { beta = ui.mode(res.req); } catch { /* the current UI, then */ }
  let html;
  try { html = render(file, beta); } catch (err) { if (!beta) throw err; html = render(file, false); }   // a broken beta page never takes the site down
  res.status(status).type('html').send(html);
};

/* Pages come before express.static on purpose: the static handler would
   happily serve staff.html to anybody who typed /staff. */
/* The countdown, the schedule, the calendar and the announcements share one gate. */
const watchPage = (file) => (req, res) => {
  /* A tab hidden from this person (Staff → Tabs) sends them to the countdown. */
  if (req.path !== '/' && require('./src/tabs').hiddenFor(req.user).includes(req.path)) return res.redirect('/');
  const state = watchState(req);
  if (state.reason === 'construction') return send(res, 'construction.html', 503);
  if (!state.allowed) {
    // The site is for signed-in people only: the sign-in page is the door.
    return res.redirect(`/signin?next=${encodeURIComponent(req.path)}`);
  }
  /* The first thing a visitor sees is the sign-up / sign-in page, with
     "Continue as guest" at the bottom. Pressing that is remembered on the
     device (a cookie), so it is asked once. Anyone signed in to a staff ID
     or a student account goes straight through. */
  const known = req.user && (req.user.staff_id || req.user.student_id || req.user.preview);
  /* The cookie's value is its version. It was 1; from this version on it is 2,
     so everybody who chose "guest" before sees the sign-up page once more and
     chooses again. */
  const guest = req.cookies && req.cookies.bell_guest === '2';
  if (file !== 'account.html' && !known && !guest) {
    return res.redirect(`/signin?next=${encodeURIComponent(req.path)}`);
  }
  send(res, file);
};

app.get('/', watchPage('index.html'));
app.get('/schedule', watchPage('schedule.html'));
app.get('/calendar', watchPage('calendar.html'));
app.get('/announcements', watchPage('announcements.html'));
app.get('/polls', watchPage('polls.html'));
app.get('/lost-found', watchPage('lostfound.html'));
/* My Planner: an account's own. Somebody not signed in to one is sent to sign in. */
/* My Stuff and everything in it belongs to an account: somebody not signed in
   is sent to sign in (or make an account) first, and comes back to the page after. */
const accountPage = (file) => (req, res) => {
  if (!(req.user && (req.user.student_id || req.user.staff_id))) return res.redirect(`/signin?next=${encodeURIComponent(req.path)}`);
  return watchPage(file)(req, res);
};
app.get('/grades', accountPage('grades.html'));     // grades and GPA: an account's are kept on it, a guest's in their browser
app.get('/planner', accountPage('planner.html'));   // a guest has a planner too, kept in their browser
/* My Stuff: everything of a person's own in one place (planner, grades,
   flashcards, focus timer and checklist), instead of a tab each on the top bar. */
app.get('/my-stuff', accountPage('mystuff.html'));
app.get('/backpack', (req, res) => res.redirect(301, '/my-stuff'));   // its first name
app.get('/flashcards', accountPage('flashcards.html'));
app.get('/focus', accountPage('focus.html'));
app.get('/clock', watchPage('clock.html'));
app.get('/attendance', accountPage('attendance.html'));   // a student's own Present / Tardy / Absent count
app.get('/support', (req, res, next) => {
  /* Signed in, or the site is Open (a guest may write in, name and email
     optional -- which is also how somebody whose account was switched off asks why). */
  if (req.user || allSettings().site_mode === 'public') return next();
  res.redirect('/signin?next=%2Fsupport');
}, (req, res) => (req.user ? watchPage('support.html')(req, res) : send(res, 'support.html')));

/* Typing the password again while already in should not be a dead end -- but
   somebody held at the construction page with a student session still has to
   be able to reach the form and type a staff one. */
/* The old password page. There are no shared passwords any more, so it only
   exists for one person at one moment: the owner, before they have made an
   account, typing their old staff password one last time. For everybody
   else it leads to the sign-in page. */
const ownerNeedsAccount = () => !!db.prepare('SELECT 1 FROM staff WHERE locked = 1 AND disabled = 0 AND id NOT IN (SELECT staff_id FROM students WHERE staff_id IS NOT NULL)').get();
app.get('/gate', (req, res) => {
  // Nobody signs in with a password alone any more, the owner included: an
  // account is made the owner's with owner=username in the server console.
  res.redirect(`/signin${req.query.next ? `?next=${encodeURIComponent(String(req.query.next))}` : ''}`);
});

// The old sign-in pages are gone; /signin is the only door.
app.get(['/login', '/signup', '/account'], (req, res) => res.redirect(302, '/signin'));

/* A student's own account. Whoever may see the site may open it. */
/* Sign in, sign up, and (signed in) your classes. Always reachable: it is the door. */
app.get('/signin', (req, res) => send(res, 'account.html'));

/* Pages for particular people are never even served to anyone else. */
const noAccess = (res) => send(res, 'no-access.html', 403);

app.get('/staff', require('./src/tabs').guard('/staff'), (req, res) => {
  if (!req.user) return res.redirect('/signin?next=%2Fstaff');
  if (!can(req.user, 'staff.access')) return noAccess(res);
  send(res, 'staff.html');
});

/* The lock page: only the owner has it, and only while an emergency lockout
   has them shut out. To anybody else there is no such page. */
app.get('/lock', (req, res) => {
  if (!req.user || !req.user.lock_owner) return res.redirect('/');
  send(res, 'lock.html');
});

app.get('/apps', require('./src/tabs').guard('/apps'), (req, res) => {
  /* A guest who presses Staff Apps is taken to make an account first. */
  if (!req.user) return res.redirect('/signin?signup&next=%2Fapps');
  if (!can(req.user, 'apps.access') && allSettings().apps_open !== true && !A.publicUser(req.user).hasApp) return noAccess(res);   // somebody who applied can always follow their application
  send(res, 'apps.html');
});

app.get('/list-updates', require('./src/tabs').guard('/list-updates'), (req, res) => {
  if (!req.user) return res.redirect('/signin?next=%2Flist-updates');
  if (!can(req.user, 'updates.list')) return noAccess(res);
  send(res, 'list-updates.html');
});

/* Switching between the two UIs. A plain link, so it works even from a beta
   whose own scripts are broken. It only changes what this browser is sent. */
app.get('/ui/:which', (req, res, next) => {
  const which = req.params.which;
  if (which !== 'beta' && which !== 'current') return next();
  let back = '/';
  try { const from = new URL(String(req.get('referer') || ''), 'http://x'); if (from.pathname.startsWith('/') && !from.pathname.startsWith('//') && !from.pathname.startsWith('/ui/')) back = from.pathname + from.hash; } catch { /* home */ }
  if (which === 'beta' && ui.access(req.user)) res.cookie(ui.COOKIE, 'beta', { path: '/', sameSite: 'lax', maxAge: 400 * 864e5 });
  else res.clearCookie(ui.COOKIE, { path: '/' });
  res.setHeader('Cache-Control', 'no-store');
  res.redirect(back);
});
/* The beta's assets, for the people allowed the beta and nobody else. A file
   the beta does not have comes from the current UI (so a stylesheet's own
   relative links keep working). Never kept by a shared cache. */
const betaHeaders = { index: false, setHeaders: (res) => res.setHeader('Cache-Control', 'private, no-cache') };
app.use('/b', (req, res, next) => (ui.access(req.user) ? next() : send(res, '404.html', 404)),
  express.static(path.join(ui.BETA, 'public'), betaHeaders), express.static(PUBLIC, betaHeaders),
  (req, res) => send(res, '404.html', 404));

// Scripts and stylesheets go out gzipped (and kept that way in memory).
app.use(gzip.assets(PUBLIC));
// Assets only -- no directory listings, no .html extension guessing.
app.use(express.static(PUBLIC, {
  index: false,
  maxAge: '1h',
  /* A stamped address never changes what it means, so it can be kept for as
     long as anyone likes. An unstamped one is revalidated every time. */
  setHeaders: (res, file) => {
    /* The app manifest and the service worker decide whether a phone will offer
       "Install". A stale copy of either hides a fix for hours, so neither is
       ever kept: the browser asks every time. */
    if (/(\.webmanifest|[\\/]sw\.js)$/.test(file)) { res.setHeader('Cache-Control', 'no-cache, max-age=0'); return; }
    if (!/\.(js|css)$/.test(file)) return;
    const stamped = res.req && res.req.query && typeof res.req.query.v === 'string';
    res.setHeader('Cache-Control', stamped ? 'public, max-age=31536000, immutable' : 'no-cache');
  },
}));

app.use((req, res) => send(res, '404.html', 404));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  /* A body that is not JSON, or is too big, is the sender's mistake, not ours. */
  if (err && (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')) {
    return res.status(err.status || 400).json({ error: 'That request could not be read.' });
  }
  console.error('[error]', err);
  res.status(500).json({ error: 'Something broke on our end.' });
});

/* -------------------------------- start -------------------------------- */

A.sweepSessions();
setInterval(() => { A.sweepSessions(); A.sweepThrottle(); presence.sweep(); }, 36e5).unref();

/* A trial run of new code (src/autoreload.js) loads every server file now,
   not just the ones starting up happens to need, so a file that is only
   reached later cannot hide a mistake. Any failure here ends the trial. */
if (process.env.BELL_TRIAL) {
  for (const dir of ['src', 'src/routes']) {
    for (const name of fs.readdirSync(path.join(__dirname, dir))) if (name.endsWith('.js') && name !== 'supervisor.js') require(path.join(__dirname, dir, name));
  }
}

const server = app.listen(PORT, HOST, () => {
  require('./src/load').restore();   // the standby switch and numbers chosen before this restart
  /* A trial run of new code (src/autoreload.js) answers one request and is
     thrown away: it must not send anybody a notification. */
  if (!process.env.BELL_TRIAL) { try { require('./src/live').start(); } catch (err) { console.error('live countdown did not start:', err.message); } }
  /* New server code loads itself: the server checks it and restarts on its own. */
  try { require('./src/autoreload').start(db, require('./src/db').log); } catch (err) { console.error('auto-reload did not start:', err.message); }
  const settings = allSettings();
  console.log(`\n  ${settings.site_name} is up   ->  http://localhost:${PORT}\n`);

  console.log(`  mode:     ${settings.site_mode}`);
  /* No password is printed unless it is asked for:

         node server.js --show-passwords

     That prints the two role passwords and the owner's own staff ID password,
     and is the way back in if the owner's password is ever lost -- there is no
     shared owner password to fall back on. */
  if (process.argv.includes('--show-passwords')) {
    for (const s of db.prepare("SELECT name, password FROM staff WHERE role_key = 'owner' AND disabled = 0 ORDER BY id").all()) {
      console.log(`  owner — ${s.name}:  ${s.password}`);
    }
  } else {
    console.log('  passwords: hidden  (start with --show-passwords to print them)');
  }
  console.log(`\n  staff IDs: ${db.prepare('SELECT COUNT(*) AS n FROM staff WHERE disabled = 0').get().n}`);

  const mb = (bytes) => Math.round(bytes / 1048576);
  const heapCap = mb(require('v8').getHeapStatistics().heap_size_limit);
  console.log(`  memory:   ${mb(process.memoryUsage().rss)} MB now, JavaScript capped at ${heapCap} MB\n`);
});

/* The cap is a ceiling, not a promise: V8 only collects when it needs to, so
   sitting near the limit is normal and not a fault. This says something once,
   when the process is genuinely close to the budget it was given -- otherwise
   a slow leak on a machine nobody watches is invisible until it dies. */
const RSS_WARN = 448 * 1048576;
let warned = false;
setInterval(() => {
  const rss = process.memoryUsage().rss;
  if (rss > RSS_WARN && !warned) {
    warned = true;
    console.warn(`[memory] using ${Math.round(rss / 1048576)} MB, close to the 512 MB budget`);
  } else if (rss < RSS_WARN * 0.8) {
    warned = false;
  }
}, 60e3).unref();

/* A few commands can be typed into the running server's console. They are
   console commands on purpose: only somebody who can reach the server itself
   can run them, not anybody with a signed-in browser. (IP addresses are never
   collected, so there is no switch for them any more.) */
require('readline').createInterface({ input: process.stdin, terminal: false })
  .on('line', (line) => {
    /* owner=username : attach that account to the owner profile. The way
       back in if the owner's account is ever lost; like logip, it can only
       be typed by somebody who can reach the server itself. */
    const own = /^\s*owner\s*=\s*(\S+)\s*$/i.exec(line);
    if (own) {
      const account = db.prepare('SELECT * FROM students WHERE username_key = ?').get(own[1].toLowerCase());
      const staff = db.prepare('SELECT * FROM staff WHERE locked = 1').get();
      if (!account) return console.log(`  No account is called ${own[1]}. Make it on the website first, then type this again.`);
      if (!staff) return console.log('  There is no owner profile to attach it to.');
      const link = require('./src/routes/students').helpers.link;
      for (const old of db.prepare('SELECT id FROM students WHERE staff_id = ? AND id != ?').all(staff.id, account.id)) link(old.id, null);
      link(account.id, staff.id);
      return console.log(`  ${account.username} is now the owner account.`);
    }
    /* lockout=off : lift an emergency staff lockout from the server itself.
       The way out if both lockout codes are forgotten; like the others, only
       somebody who can reach the server can type it. */
    if (/^\s*lockout\s*=\s*off\s*$/i.test(line)) {
      require('./src/lockdown').end();
      require('./src/db').log(null, 'lockdown.off', 'emergency staff lockout lifted from the server console');
      return console.log('  The staff lockout is off. Everybody has their roles back.');
    }
    /* unbanip <username or email> : the way back in for somebody banned by mistake
       in Staff → Locations -- the owner included. Console only, like the rest. */
    const unban = /^\s*unbanip\s+(.+?)\s*$/i.exec(line);
    if (unban || /^\s*unbanip\s*$/i.test(line)) {
      const who = unban ? unban[1].replace(/\s+user$/i, '').trim() : '';
      const out = require('./src/geo').rescue(who);
      if (who && !/^Nobody|^Type/.test(out[0])) require('./src/db').log(null, 'geo.rescue', `bans lifted from the server console for ${who}`);
      return out.forEach((l) => console.log(`  ${l}`));
    }
    /* standby=enable / standby=disable : switch the site's own pausing on or
       off. standby=85 sets the percent it pauses at; standby alone says how
       it stands. The same switch is on Staff -> Server. */
    const sb = /^\s*standby\s*(?:=\s*(\S+))?\s*$/i.exec(line);
    if (sb) {
      const load = require('./src/load'); const word = (sb[1] || '').toLowerCase().replace(/%$/, '');
      if (!word) return console.log(`  ${load.describe()}`);
      let out;
      if (/^(enable|enabled|on|yes)$/.test(word)) out = load.set({ on: true });
      else if (/^(disable|disabled|off|no)$/.test(word)) out = load.set({ on: false });
      else if (/^\d+$/.test(word)) out = load.set({ pauseAt: Number(word) });
      else return console.log('  Type standby=enable, standby=disable, or standby=85 (the percent to pause at).');
      if (out.error) return console.log(`  ${out.error}`);
      require('./src/db').log(null, 'standby.changed', `from the server console: ${load.describe()}`);
      return console.log(`  ${load.describe()}`);
    }
    if (/^\s*logip\b/i.test(line)) console.log('  IP addresses are no longer collected anywhere on the site.');
  })
  .on('error', () => {});

/* A promise that failed with nobody listening would otherwise stop the whole
   site (Node ends the process). It is written to the console instead, and the
   site carries on. */
process.on('unhandledRejection', (reason) => { console.error('[error] something failed in the background and was not handled:', reason && reason.stack ? reason.stack : reason); });

/* One way out, whoever asks: a signal from the host, or the Server page. */
let leaving = false;
function leave(code) {
  if (leaving) return;
  leaving = true;
  try { require('./src/presence').flushTime(); } catch { /* fine */ }
  const done = () => { try { db.close(); } catch { /* already closed */ } process.exit(code); };
  server.close(done);
  if (server.closeIdleConnections) server.closeIdleConnections();
  // Somebody mid-request gets a moment to finish; nobody gets to hold the door.
  setTimeout(() => { if (server.closeAllConnections) server.closeAllConnections(); setTimeout(done, 200); }, 1200).unref();
}
require('./src/lifecycle').onLeave(leave);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => leave(0));
