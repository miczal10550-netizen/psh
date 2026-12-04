/*
   The small process that keeps the site's process going.

   `node server.js` starts this, and this starts the real server as a child.
   When the child ends with the "restart me" code, a new one is started in its
   place; when it ends any other way, this ends too, with the same code, so a
   host's own crash detection sees exactly what it saw before.

   That is what lets the owner restart the site from Staff -> Server: a process
   cannot start itself again once it has gone, and on a panel host the
   container is taken down the moment its first process exits.

   The console still belongs to the server itself (it is handed straight
   through), so commands typed there reach it as before.

   Set BELL_NO_SUPERVISOR=1, or start with --worker, to run without this.
*/

const path = require('path');
const { spawn } = require('child_process');

const RESTART = 75;
let child = null;

/* Node sizes its memory ceiling from the whole machine, not from what the
   host gives this site, and only tidies up when it nears that ceiling -- so
   on a small plan the host could kill the server first. A ceiling of its
   own (BELL_MAX_MB, 384 MB unless set) keeps it inside. */
const MAX_MB = Math.max(128, Number(process.env.BELL_MAX_MB) || 384);
const heapFlag = process.execArgv.some((a) => a.startsWith('--max-old-space-size')) ? [] : [`--max-old-space-size=${MAX_MB}`];
let lastStart = 0;

function start() {
  lastStart = Date.now();
  child = spawn(process.execPath,
    [...process.execArgv, ...heapFlag, path.join(__dirname, '..', 'server.js'), ...process.argv.slice(2), '--worker'],
    { stdio: 'inherit', env: { ...process.env, BELL_SUPERVISED: '1' } });

  child.on('exit', (code, signal) => {
    if (code === RESTART) {
      console.log('\n  [server] restarting…\n');
      // Restarting again within seconds of the last start waits a little, so it can never spin.
      setTimeout(start, Date.now() - lastStart < 20e3 ? 5000 : 0);
      return;
    }
    process.exit(code === null ? (signal ? 1 : 0) : code);
  });
  child.on('error', (err) => { console.error(`  [server] could not start: ${err.message}`); process.exit(1); });
}

/* A stop from the host, Ctrl+C, or the terminal closing: pass it on and wait for the child to finish. */
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => { if (child) child.kill(sig); });
}

start();

module.exports = { RESTART };
