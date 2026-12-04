/* New server code takes effect by itself.

   A running Node process cannot swap its own code out from under itself, so
   "without a restart" is done the only safe way there is: the server watches
   its own files, and when they have changed (an update was installed, or the
   code was edited) it restarts itself, in a couple of seconds, with nobody
   pressing anything. Nobody is signed out by it and no data is touched: the
   database, the uploads and every session are on disk and are simply opened
   again.

   It never restarts into code that would not start. Before it goes it

     1  waits until the files have stopped changing (an update writes many),
     2  checks that every server file still parses,
     3  checks that every package the site needs is installed, and
     4  starts a second copy of the new code on a spare port, against a
        throwaway copy of the database, has it load every one of its files,
        and asks it for a page.

   Only if that copy answers does the real server restart. If any step fails
   the server keeps running the code it has, says why in the console, and
   tries again the next time a file changes.

   It needs the keeper process (src/supervisor.js), which is how the site is
   normally started. Set BELL_NO_AUTORELOAD=1 to switch it off. */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const vm = require('vm');
const http = require('http');
const { spawn } = require('child_process');
const life = require('./lifecycle');

const ROOT = path.join(__dirname, '..');
const BOOT = Date.now();
const serverFiles = () => {
  const out = [path.join(ROOT, 'server.js')];
  for (const dir of ['src', 'src/routes']) {
    try { for (const name of fs.readdirSync(path.join(ROOT, dir))) if (name.endsWith('.js')) out.push(path.join(ROOT, dir, name)); } catch { /* not there */ }
  }
  return out;
};
/* What every server file looked like when this server started: size and
   modified time. A change is a file that no longer matches -- never "a time
   later than now". (Files unpacked from a zip on a host whose clock or time
   zone differs can carry times in the future; compared with the clock, they
   looked new forever, and the server restarted itself every few seconds:
   all the CPU, and crashes.) */
const look = () => {
  const out = new Map();
  for (const file of [...serverFiles(), path.join(ROOT, 'package.json')]) { try { const st = fs.statSync(file); out.set(file, `${st.size}:${st.mtimeMs}`); } catch { /* gone */ } }
  return out;
};
const AT_BOOT = look();
const sig = (m) => Array.from(m, ([f, v]) => `${f}=${v}`).sort().join('|');
const BOOT_SIG = sig(AT_BOOT);
const newest = () => { const now = sig(look()); return now === BOOT_SIG ? 0 : now; };

function parses() {
  for (const file of serverFiles()) {
    try { new vm.Script(`(function (exports, require, module, __filename, __dirname) {${fs.readFileSync(file, 'utf8').replace(/^#!.*/, '')}\n})`, { filename: file }); }
    catch (err) { return `${path.relative(ROOT, file)} has a mistake in it (${err.message})`; }
  }
  return null;
}
function packagesThere() {
  try {
    const deps = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies || {});
    for (const name of deps) if (!fs.existsSync(path.join(ROOT, 'node_modules', name, 'package.json'))) return `the package "${name}" is not installed: run npm install`;
  } catch (err) { return `package.json could not be read (${err.message})`; }
  return null;
}
const freePort = () => new Promise((done, fail) => { const s = net.createServer(); s.unref(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
const answers = (port) => new Promise((done) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/config', timeout: 2000 }, (res) => { res.resume(); done(res.statusCode > 0 && res.statusCode < 500); });
  req.on('error', () => done(false)); req.on('timeout', () => { req.destroy(); done(false); });
});

/* Start the new code beside the running server, on a copy of the database, and see whether it comes up. */
async function trial(db) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-trial-'));
  let child = null, said = '';
  try {
    await db.backup(path.join(dir, 'bell.db'));
    const port = await freePort();
    // A small trial: it only has to start and answer once, and must not crowd the real server's memory.
    child = spawn(process.execPath, ['--max-old-space-size=96', path.join(ROOT, 'server.js'), '--worker'], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, BELL_DATA_DIR: dir, PORT: String(port), SERVER_PORT: String(port), BELL_NO_SUPERVISOR: '1', BELL_NO_AUTORELOAD: '1', BELL_SUPERVISED: '', BELL_TRIAL: '1' },
    });
    let gone = null;
    child.on('exit', (code) => { gone = code === null ? 1 : code; });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { said = `${said}${d}`.slice(-2500); });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (gone !== null) return `the new code stopped as soon as it started: ${(said.split('\n').map((l) => l.trim()).filter((l) => /error|cannot find|not defined/i.test(l)).slice(-1)[0] || said.trim().split('\n').slice(-3).join(' | ') || `exit code ${gone}`).slice(0, 240)}`;
      if (i >= 3 && await answers(port)) return null;
    }
    return 'the new code started but did not answer';
  } catch (err) {
    return `the trial run could not be made (${err.message})`;
  } finally {
    if (child) { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    // The copy of the database goes at once: it must not be left lying in the temp folder.
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the system clears its temp folder */ }
  }
}

function start(db, log) {
  if (process.env.BELL_NO_AUTORELOAD || !life.supervised()) return;
  let seen = 0, failedAt = 0, busy = false;
  setInterval(async () => {
    if (busy) return;
    const at = newest();
    if (!at) return;                               // every file is as it was when this server started
    if (Date.now() - BOOT < 60e3) return;          // never twice in a minute, whatever happens
    if (at !== seen) { seen = at; return; }        // still being written: wait until two looks agree
    if (at === failedAt) return;                   // this very code already failed its check; wait for a change
    busy = true;
    try {
      const wrong = parses() || packagesThere() || await trial(db);
      if (wrong) {
        failedAt = at;
        console.log(`\n  [auto] new server code was NOT loaded: ${wrong}.\n         The site keeps running the code it has.\n`);
        return;
      }
      console.log('\n  [auto] the server code changed and passed its checks: restarting to load it.\n');
      try { log(null, 'server.restarted', 'by itself, to load new server code'); } catch { /* the log is not worth staying up for */ }
      life.leave(life.RESTART);
    } finally { busy = false; }
  }, 2500).unref();
}

module.exports = { start };
