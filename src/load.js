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

   It is switched on or off, and its two numbers set, on Staff -> Server, or
   from the server's console: standby=enable, standby=disable, standby=85
   (the percent to pause at), or just standby to see how it stands. What is
   chosen there is kept across restarts. Until something has been chosen the
   starting values come from BELL_STANDBY_AT (default 85), BELL_STANDBY_BELOW
   (default 55) and BELL_STANDBY=off. */
const fs = require('fs');

const num = (v, dflt, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt; };
const AT_MIN = 20, AT_MAX = 99, GAP = 10, BELOW_MIN = 5;
const cfg = {
  on: !/^(off|0|no|false)$/i.test(String(process.env.BELL_STANDBY || '')),
  enter: num(process.env.BELL_STANDBY_AT, 85, AT_MIN, AT_MAX),
  leave: 55,
};
cfg.leave = Math.min(cfg.enter - GAP, num(process.env.BELL_STANDBY_BELOW, 55, BELOW_MIN, 95));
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
  if (!cfg.on) return;
  const hot = state.pct >= cfg.enter || state.lagMs >= LAG_BAD;
  if (!state.standby) {
    state.hot = hot ? state.hot + 1 : 0;
    /* Two looks in a row, or one that is all the way up: a single busy moment is not trouble. */
    if (state.hot >= 2 || state.pct >= 97 || state.lagMs >= LAG_BAD * 2) {
      state.standby = true; state.since = Date.now(); state.calm = 0; state.hot = 0; state.times++; state.lastAt = new Date().toISOString();
      console.warn(`[standby] on: the site is using ${state.pct}% of its processor share${state.lagMs >= LAG_BAD ? ` and answering ${state.lagMs} ms late` : ''}`);
    }
  } else {
    state.calm = state.pct < cfg.leave && state.lagMs < LAG_BAD / 2 ? state.calm + 1 : 0;
    if (state.calm >= 2 && Date.now() - state.since >= HOLD) {
      state.lastFor = Math.round((Date.now() - state.since) / 1000);
      state.standby = false; state.calm = 0;
      console.warn(`[standby] off after ${state.lastFor} s: down to ${state.pct}%`);
    }
  }
}
setInterval(look, EVERY).unref();

/* Standby ends at once, whoever asked: switched off, or its numbers moved above where the load is. */
function endNow(why) {
  if (!state.standby) return;
  state.lastFor = Math.round((Date.now() - state.since) / 1000);
  state.standby = false; state.calm = 0; state.hot = 0;
  console.warn(`[standby] off after ${state.lastFor} s: ${why}`);
}

/* Change the switch or the numbers. Anything left out stays as it is. Returns
   { error } and changes nothing when a number does not make sense. */
function set(next = {}, keep = true) {
  let { on, enter, leave } = cfg;
  if (next.on !== undefined) on = !!next.on;
  if (next.pauseAt !== undefined && next.pauseAt !== null && next.pauseAt !== '') {
    const n = Math.round(Number(next.pauseAt));
    if (!Number.isFinite(n) || n < AT_MIN || n > AT_MAX) return { error: `The percent to pause at has to be a whole number from ${AT_MIN} to ${AT_MAX}.` };
    enter = n;
    /* Moved on its own: the other number follows it down if it has to, and no further. */
    if (next.resumeBelow === undefined || next.resumeBelow === null || next.resumeBelow === '') leave = Math.max(BELOW_MIN, Math.min(leave, enter - GAP));
  }
  if (next.resumeBelow !== undefined && next.resumeBelow !== null && next.resumeBelow !== '') {
    const n = Math.round(Number(next.resumeBelow));
    if (!Number.isFinite(n) || n < BELOW_MIN || n > enter - GAP) return { error: `The percent to carry on under has to be a whole number from ${BELOW_MIN} to ${enter - GAP}: at least ${GAP} under the percent to pause at, so the site does not flick in and out.` };
    leave = n;
  }
  cfg.on = on; cfg.enter = enter; cfg.leave = leave;
  if (!cfg.on) endNow('standby was switched off');
  state.hot = 0;
  if (keep) { try { require('./db').setSetting('standby', { on: cfg.on, pauseAt: cfg.enter, resumeBelow: cfg.leave }); } catch (err) { console.warn('[standby] the choice could not be saved:', err.message); } }
  return info();
}

/* What was chosen before the last restart. Asked for once the server is up, not while this file loads. */
function restore() {
  try {
    const saved = require('./db').getSetting('standby', null);
    if (saved && typeof saved === 'object') { const out = set(saved, false); if (out.error) console.warn('[standby] the saved numbers were not usable; using the usual ones.'); }
  } catch { /* no database yet: the starting values stand */ }
}

const MESSAGE = 'Temporary standby mode. The site is busy and has paused for a moment; it will carry on by itself.';
/* The one request that is still answered in standby: the owner switching standby off or moving its numbers. */
const SWITCH = '/api/admin/server/standby';
/* Goes first, before cookies, sessions or the database are touched: in standby an answer costs next to nothing. */
function guard(req, res, next) {
  if (req.path === '/api/standby') { res.setHeader('Cache-Control', 'no-store'); return res.json({ standby: state.standby, cpu: state.pct, resumeBelow: cfg.leave }); }
  if (!state.standby || !req.path.startsWith('/api/') || req.path === SWITCH) return next();
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Retry-After', '5');
  res.status(503).json({ standby: true, cpu: state.pct, resumeBelow: cfg.leave, error: MESSAGE });
}

function info() {
  return { on: cfg.on, standby: state.standby, pct: state.pct, lagMs: state.lagMs, peak: state.peak, pauseAt: cfg.enter, resumeBelow: cfg.leave,
    limits: { pauseMin: AT_MIN, pauseMax: AT_MAX, gap: GAP, resumeMin: BELOW_MIN },
    limitCores: limit, ceilingCores: ceiling, times: state.times, lastAt: state.lastAt, lastFor: state.lastFor };
}

/* What the console prints for "standby". */
function describe() {
  if (!cfg.on) return `Standby is disabled. The site never pauses itself. (Now using ${state.pct}% of its processor share.)`;
  return `Standby is enabled: pauses at ${cfg.enter}%, carries on under ${cfg.leave}%. Now using ${state.pct}%${state.standby ? ' - PAUSED NOW' : ''}.`;
}

module.exports = { guard, info, set, restore, describe, isStandby: () => state.standby };
