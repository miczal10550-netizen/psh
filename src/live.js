/* The live countdown notification.

   A device that asks for it gets one notification that stays in the shade
   while school is on and is rewritten as the day goes: which block it is,
   when it ends, how many minutes are left, what is next. It is the nearest a
   website can come to a phone's "live" notification -- those can only be
   made by a real app. A website cannot keep a clock ticking inside a
   notification either, so the server sends a fresh one each minute; every
   one says the time the block ENDS, which stays right even if an update is
   late.

   The schedule is worked out here with the very engine the pages use
   (public/js/schedule.js), run on the school's clock. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { db, getSetting } = require('./db');
const { publicConfig } = require('./schedule');
const push = require('./push');

/* The engine reads the local clock, so the server's local clock has to be
   the school's. (Times stored in the database are not affected.) */
try { process.env.TZ = String(getSetting('timezone', 'America/Chicago')); } catch { /* keeps the host's zone */ }

let engine = null, classesNow = '{}';
function sched() {
  if (!engine) {
    const ctx = vm.createContext({ window: {}, localStorage: { getItem: () => classesNow }, console });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'schedule.js'), 'utf8'), ctx);
    engine = { S: ctx.window.Sched, date: (ms) => vm.runInContext(`new Date(${Number(ms)})`, ctx) };
  }
  return engine;
}

/* -> { key, title, body } while there is something to count down to, else null. */
function describe(config, ms, wave, classes) {
  const { S, date } = sched();
  classesNow = classes || '{}';
  const now = date(ms);
  const st = S.stateAt(config, now, wave || 'A');
  const left = (to) => { const m = Math.max(1, Math.ceil((to - now) / 60000)); return `${m} min left`; };
  if (st.phase === 'in') {
    const seg = st.segment;
    return { key: `in:${seg.name}:${+seg.endsAt}`, title: `${seg.name} · ends ${S.clock(seg.endsAt)}`, body: `${left(seg.endsAt)} · ${st.next ? `Next: ${st.next.name}` : 'Last block of the day'}` };
  }
  if (st.phase === 'passing') {
    const to = st.segment.to || (st.next && st.next.name) || 'next class';
    return { key: `pass:${+st.segment.endsAt}`, title: `Get to ${to} · bell ${S.clock(st.segment.endsAt)}`, body: left(st.segment.endsAt) };
  }
  if (st.phase === 'before' && st.target - now <= 45 * 60000) {
    return { key: `before:${+st.target}`, title: `${st.next.name} starts ${S.clock(st.target)}`, body: `First bell in ${Math.max(1, Math.ceil((st.target - now) / 60000))} min` };
  }
  return null;
}

/* What each device was last shown, so nothing is sent twice and the day's
   last one can be cleared. */
const shown = new Map();   // endpoint -> { text, key }
/* An iPhone makes a sound for every push whatever it is told, so it only
   hears about a change of block, not every minute. */
const perBlockOnly = (agent) => /iphone|ipad/i.test(String(agent || ''));

function tick(only = null) {
  let rows;
  try { rows = only ? [only] : db.prepare('SELECT * FROM push_subs WHERE live = 1').all(); } catch { return; }
  if (!rows.length) return;
  let config;
  try { config = publicConfig(); } catch { return; }
  const ms = Date.now();
  for (const row of rows) {
    let d = null;
    try { d = describe(config, ms, row.live_wave, row.live_classes); } catch { continue; }
    const was = shown.get(row.endpoint);
    if (!d) {
      if (was) {
        shown.delete(row.endpoint);
        push.deliverTo(row, { live: true, done: true, title: 'School is over', body: 'The countdown is back on the next school day.', url: '/', tag: 'live-countdown' }, { ttl: 600, topic: 'live' });
      }
      continue;
    }
    const text = `${d.title}|${d.body}`;
    if (was && (was.text === text || (perBlockOnly(row.agent) && was.key === d.key))) continue;
    shown.set(row.endpoint, { text, key: d.key });
    push.deliverTo(row, { live: true, title: d.title, body: d.body, url: '/', tag: 'live-countdown' }, { ttl: 120, topic: 'live' });
  }
}

/* On the minute, so "23 min left" turns to 22 when a clock does. */
function start() {
  const next = () => { setTimeout(() => { try { tick(); } catch { /* next minute */ } next(); }, 60000 - (Date.now() % 60000) + 400).unref(); };
  next();
}

/* A device switched it on: show it straight away. */
function nudge(endpoint) {
  const row = db.prepare('SELECT * FROM push_subs WHERE endpoint = ? AND live = 1').get(String(endpoint || ''));
  if (!row) return false;
  shown.delete(row.endpoint);
  tick(row);
  if (!shown.has(row.endpoint)) push.deliverTo(row, { live: true, done: true, title: 'Live countdown is on', body: 'It appears here while school is on.', url: '/', tag: 'live-countdown' }, { ttl: 600, topic: 'live' });
  return true;
}

module.exports = { start, tick, nudge, describe };
