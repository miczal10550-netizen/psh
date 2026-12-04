/* Lets a route ask the process to end cleanly. server.js supplies the way out
   (close the listener, close the database); the Server page calls it. */

const RESTART = 75;   // understood by src/supervisor.js as "start me again"
const BOOT = Date.now();
let leave = null;

module.exports = {
  RESTART, BOOT,
  supervised: () => process.env.BELL_SUPERVISED === '1',
  onLeave(fn) { leave = fn; },
  leave(code) { if (leave) leave(code); else process.exit(code); },
};
