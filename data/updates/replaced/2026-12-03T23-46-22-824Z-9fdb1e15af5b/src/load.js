/* Standby: the site looks after its own processor use.

   Every two seconds this works out how much processor the site itself used
   (not the whole machine: a shared host has other people's sites on it), as a
   share of what it is allowed. Node runs the site on one core, so one whole
   core is the most it can use; where the host gives it less than a core (a
   container limit), that smaller amount is the ceiling instead.

   Close to the ceiling, the site goes into standby before it gets there:
   everything under /api is answered at once with "standby" and no work, every
   open page shows "Temporary standby mode" and waits, and once the load has
   stayed down for a few seconds it carries on by itself. Nobody is signed out
   and nothing is lost: a page that was in the middle of something sends it
   again when standby ends.

   The numbers can be moved with BELL_STANDBY_AT (percent to pause at, default
   85), BELL_STANDBY_BELOW (percent to carry on under, default 55), or
   BELL_STANDBY=off to switch it off. */
const fs = require('fs');

const num = (v, dflt, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt; };
const OFF = /^(off|0|no|false)$/i.test(String(process.env.BELL_STANDBY || ''));
const ENTER = num(process.env.BELL_STANDBY_AT, 85, 20, 99);
const LEAVE = Math.min(ENTER - 10, num(process.env.BELL_STANDBY_BELOW, 55, 5, 95));
const EVERY = 2000;          // how often it looks
const HOLD = 8000;           // standby lasts at least this long, so it does not flicker
const LAG_BAD = 1200;        // the server answering this late (ms) is the same trouble as a full processor

/* How many cores the host lets this process use, when it says (a container limit); null when it does not. */
function hostLimit() {
  const read = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; } };
  const v2 = read('/sys/fs/cgroup/cpu.max').split(/\s+/);
  if (v2.length === 2 && v2[0] !== 'max' && Number(v2[0]) > 0 && Number(v2[1]) > 0) return Number(v2[0]) / Number(v2[1]);
  const quota = Number(read('/sys/fs/cgroup/cpu/cpu.cfs_quota_us')), period = Number(read('/sys/fs/cgroup/cpu/cpu.cfs_period_us'));
  if (quota > 0 && period > 0) return quota / period;
  return null;
}
const limit = hostLimit();
const ceiling = Math.min(1, limit || 1);   // in cores

const state = { standby: false, since: 0, pct: 0, lagMs: 0, hot: 0, calm: 0, times: 0, lastAt: null, lastFor: 0, peak: 0 };
let mark = { cpu: process.cpuUsage(), at: process.hrtime.bigint() };

function look() {
  const cpu = process.cpuUsage(), at = process.hrtime.bigint();
  const wallMs = Number(at - mark.at) / 1e6;
  const usedMs = ((cpu.user - mark.cpu.user) + (cpu.system - mark.cpu.system)) / 1000;
  mark = { cpu, at };
  if (wallMs <= 0) return;
  state.pct = Math.max(0, Math.min(100, Math.round((usedMs / wallMs / ceiling) * 100)));
  state.lagMs = Math.max(0, Math.round(wallMs - EVERY));
  if (state.pct > state.peak) state.peak = state.pct;
  if (OFF) return;
  const hot = state.pct >= ENTER || state.lagMs >= LAG_BAD;
  if (!state.standby) {
    state.hot = hot ? state.hot + 1 : 0;
    /* Two looks in a row, or one that is all the way up: a single busy moment is not trouble. */
    if (state.hot >= 2 || state.pct >= 97 || state.lagMs >= LAG_BAD * 2) {
      state.standby = true; state.since = Date.now(); state.calm = 0; state.hot = 0; state.times++; state.lastAt = new Date().toISOString();
      console.warn(`[standby] on: the site is using ${state.pct}% of its processor share${state.lagMs >= LAG_BAD ? ` and answering ${state.lagMs} ms late` : ''}`);
    }
  } else {
    state.calm = state.pct < LEAVE && state.lagMs < LAG_BAD / 2 ? state.calm + 1 : 0;
    if (state.calm >= 2 && Date.now() - state.since >= HOLD) {
      state.lastFor = Math.round((Date.now() - state.since) / 1000);
      state.standby = false; state.calm = 0;
      console.warn(`[standby] off after ${state.lastFor} s: down to ${state.pct}%`);
    }
  }
}
setInterval(look, EVERY).unref();

const MESSAGE = 'Temporary standby mode. The site is busy and has paused for a moment; it will carry on by itself.';
/* Goes first, before cookies, sessions or the database are touched: in standby an answer costs next to nothing. */
function guard(req, res, next) {
  if (req.path === '/api/standby') { res.setHeader('Cache-Control', 'no-store'); return res.json({ standby: state.standby }); }
  if (!state.standby || !req.path.startsWith('/api/')) return next();
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Retry-After', '5');
  res.status(503).json({ standby: true, error: MESSAGE });
}

const info = () => ({ on: !OFF, standby: state.standby, pct: state.pct, lagMs: state.lagMs, peak: state.peak, pauseAt: ENTER, resumeBelow: LEAVE,
  limitCores: limit, ceilingCores: ceiling, times: state.times, lastAt: state.lastAt, lastFor: state.lastFor });

module.exports = { guard, info, isStandby: () => state.standby };
