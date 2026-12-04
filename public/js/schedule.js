/* ---------------------------------------------------------------------------
   The schedule engine. No DOM in here on purpose -- it takes the config the
   server hands over plus a moment in time, and says what is happening.
   Everything runs on the browser's local clock, which is the school's clock.
--------------------------------------------------------------------------- */

/* The wording lookup lives in common.js. The engine is also loaded on its own
   (the staff editor's preview, a test), so fall back to the plain default
   when it is not there. */
function word(key, fallback, vars) {
  if (typeof W === 'function') return W(key, fallback, vars);
  return vars ? fallback.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : fallback;
}

const WAVE_LABEL = { A: '1st lunch', B: '2nd lunch', C: '3rd lunch' };

function dateKey(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(d, n) {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  out.setDate(out.getDate() + n);
  return out;
}

/* "07:40" on a given calendar day -> a real Date. Built field by field so it
   survives daylight saving instead of drifting by an hour twice a year. */
function at(day, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}

/* Which day type is this date, and how much do we actually know?

     set        somebody put it on the calendar by hand -- this is certain
     predicted  nobody set it, so it follows the usual weekly pattern and
                might be wrong
     none       predicted to be a day with no school at all

   Nothing outside this function is allowed to treat a prediction as certain;
   every screen that shows a day has to say which of the two it is. */
function dayTypeFor(config, day) {
  const override = config.calendar.find((c) => c.date === dateKey(day));
  const key = override ? override.templateKey : config.week[day.getDay()];
  const template = key === 'none' ? null : config.templates.find((t) => t.key === key) || null;

  return {
    key: template ? key : 'none',
    template,
    note: override ? override.note : '',
    set: !!override,
    predicted: !override,
    source: override ? 'set' : 'predicted',
    overridden: !!override,
  };
}

/* True when at least one day type splits into lunch waves. When no template
   does, everybody's day is identical and the pages that ask a student which
   lunch they have hide that question instead of asking it for nothing. */
function usesWaves(config) {
  return (config.templates || []).some((t) => (t.segments || []).some((s) => s.wave));
}

/* The class names this student gave their blocks, kept on the device by the
   page (chrome.js fetches them from the account). */
let classCache = { raw: null, value: {} };
function myClasses() {
  let raw = '';
  try { raw = (typeof localStorage !== 'undefined' && localStorage.getItem('bell.classes')) || ''; } catch { /* storage is off */ }
  if (raw !== classCache.raw) { let value = {}; try { value = JSON.parse(raw || '{}') || {}; } catch { /* ignore */ } classCache = { raw, value }; }
  return classCache.value;
}

/* The day as one particular student experiences it: the shared segments plus
   only their own lunch wave, with the gaps turned into passing periods. */
function buildDay(config, day, wave) {
  const { key, template, note, overridden, set, predicted } = dayTypeFor(config, day);
  if (!template || !template.segments.length) {
    return { key: 'none', template, note, overridden, set, predicted, date: day, segments: [], hasSchool: false };
  }

  const mine = template.segments
    .filter((s) => s.wave === null || s.wave === undefined || s.wave === wave)
    .map((s) => ({ ...s, startsAt: at(day, s.start), endsAt: at(day, s.end) }))
    /* A student's own name for a block ("Algebra II"), from their account.
       The block's usual name is kept beside it as `block`. */
    .map((s) => { const can = Array.isArray(config.nameable) ? config.nameable.includes(s.short) : s.kind === 'class'; const own = can ? myClasses()[s.short] : ''; return own ? { ...s, name: own, block: s.name } : s; })
    .sort((a, b) => a.startsAt - b.startsAt);

  const withGaps = [];
  mine.forEach((seg, i) => {
    const prev = mine[i - 1];
    if (prev && seg.startsAt - prev.endsAt > 0) {
      withGaps.push({
        name: 'Passing', short: '·', kind: 'passing', wave: null,
        startsAt: prev.endsAt, endsAt: seg.startsAt,
        from: prev.name, to: seg.name,
      });
    }
    withGaps.push(seg);
  });

  return {
    key, template, note, overridden, set, predicted, date: day,
    segments: withGaps,
    classes: mine,
    hasSchool: true,
    startsAt: mine[0].startsAt,
    endsAt: mine[mine.length - 1].endsAt,
  };
}

/* The next calendar day that actually has school on it. */
function nextSchoolDay(config, from, wave, limit = 120) {
  for (let i = 1; i <= limit; i++) {
    const day = buildDay(config, addDays(from, i), wave);
    if (day.hasSchool) return day;
  }
  return null;
}

/* ------------------------------- the lunches ----------------------------- */
/*
   Lunches are not blocks. They sit inside a class block, and there can be
   several, one after another or overlapping. The big countdown stays on the
   class; these get a small timer of their own.

   -> { all, active, next }   active: the lunches happening at `when`
                              next:   the first one that has not started yet
*/
function lunchState(config, when) {
  const { template } = dayTypeFor(config, when);
  const all = ((template && template.lunches) || [])
    .map((l) => ({ name: l.name, startsAt: at(when, l.start), endsAt: at(when, l.end) }))
    .sort((a, b) => a.startsAt - b.startsAt);
  return {
    all,
    active: all.filter((l) => when >= l.startsAt && when < l.endsAt),
    next: all.find((l) => l.startsAt > when) || null,
  };
}

/* ------------------------------ the answer ------------------------------ */
/*
   phase:
     'in'      inside a class / lunch / ACLAB
     'passing' between two of them
     'before'  school today has not started yet
     'after'   today is over -- target is the next school day
     'none'    no school today at all -- target is the next school day
*/
function stateAt(config, when, wave) {
  const today = buildDay(config, when, wave);

  if (today.hasSchool) {
    const seg = today.segments.find((s) => when >= s.startsAt && when < s.endsAt);
    if (seg) {
      const idx = today.segments.indexOf(seg);
      const next = today.segments.slice(idx + 1).find((s) => s.kind !== 'passing') || null;
      return {
        phase: seg.kind === 'passing' ? 'passing' : 'in',
        day: today, segment: seg, next,
        target: seg.endsAt,
        span: [seg.startsAt, seg.endsAt],
      };
    }
    if (when < today.startsAt) {
      const first = today.classes[0];
      return { phase: 'before', day: today, segment: null, next: first, target: first.startsAt, span: null };
    }
  }

  const upcoming = nextSchoolDay(config, when, wave);
  return {
    phase: today.hasSchool ? 'after' : 'none',
    day: today,
    segment: null,
    next: upcoming ? upcoming.classes[0] : null,
    nextDay: upcoming,
    target: upcoming ? upcoming.startsAt : null,
    span: null,
  };
}

/* ------------------------------- the bells ------------------------------- */
/*
   Three kinds, all derived rather than stored:
     heads-up  N minutes before the first class of the day
     warning   N minutes before any class begins -- "you are about to be tardy"
     end       the moment a class lets out
*/
function bellsFor(config, day) {
  if (!day.hasSchool) return [];
  const headsUp = Number(config.bells.headsUpMinutes) || 0;
  const tardy = Number(config.bells.tardyMinutes) || 0;
  const out = [];

  const first = day.classes[0];
  if (headsUp > 0) {
    out.push({
      id: `heads-${+first.startsAt}`, kind: 'headsup',
      at: new Date(+first.startsAt - headsUp * 60000),
      title: word('bell.headsUp', 'Almost time for class'),
      detail: `${first.name} starts in ${headsUp} minute${headsUp === 1 ? '' : 's'}.`,
    });
  }

  for (const seg of day.classes) {
    if (tardy > 0) {
      out.push({
        id: `warn-${+seg.startsAt}`, kind: 'warning',
        at: new Date(+seg.startsAt - tardy * 60000),
        title: `${tardy} minute${tardy === 1 ? '' : 's'} until tardy`,
        detail: `${seg.name} starts at ${clock(seg.startsAt)}.`,
      });
    }
    out.push({
      id: `end-${+seg.endsAt}`, kind: 'end',
      at: seg.endsAt,
      title: word('bell.over', '{name} is over', { name: seg.name }),
      detail: '',
    });
  }

  return out.filter((b) => b.at > day.startsAt - 3600000).sort((a, b) => a.at - b.at);
}

/* ------------------------------ the colors ------------------------------ */
/*
   What the whole screen turns. Green while there is room, warmer as the clock
   runs down, red in the last minute. A passing period starts warm because you
   are already meant to be walking.
*/

const MINUTE = 60000;

const FLOOD = {
  normal: 'var(--flood-normal)',
  ten:    'var(--flood-ten)',
  five:   'var(--flood-five)',
  one:    'var(--flood-one)',
};

function floodFor(phase, msLeft) {
  if (phase === 'passing') return msLeft <= 1 * MINUTE ? FLOOD.one : FLOOD.ten;
  if (phase === 'in' || phase === 'before') {
    if (msLeft <= 1 * MINUTE) return FLOOD.one;
    if (msLeft <= 5 * MINUTE) return FLOOD.five;
    if (msLeft <= 10 * MINUTE) return FLOOD.ten;
  }
  return FLOOD.normal;
}

/* ------------------------------ formatting ------------------------------- */

function clock(d, opts = {}) {
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...opts })
    .replace(/\s?([AP])M/i, (_, x) => x.toLowerCase() + 'm');
}

/* The countdown sheds units as they run out, so the biggest thing on screen is
   always the number that matters:

     2d 15:04:09   ->   15:04:09   ->   23:14   ->   47

   `kind` says which shape came back, so the page can size the type to suit. */
function countdownParts(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n) => String(n).padStart(2, '0');

  if (days > 0) return { text: `${days}d ${pad(hours)}:${pad(mins)}:${pad(secs)}`, kind: 'dhms' };
  if (hours > 0) return { text: `${hours}:${pad(mins)}:${pad(secs)}`, kind: 'hms' };
  if (mins > 0) return { text: `${mins}:${pad(secs)}`, kind: 'ms' };
  return { text: String(secs), kind: 's' };
}

const countdown = (ms) => countdownParts(ms).text;

/* "3 days", "tomorrow", "14 hours" -- used when school is a long way off */
function distantLabel(from, to) {
  const a = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const b = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  const days = Math.round((b - a) / 864e5);
  if (days === 0) return 'later today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return to.toLocaleDateString([], { weekday: 'long' });
  return to.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

const fullDate = (d) => d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

window.Sched = {
  WAVE_LABEL, usesWaves, dateKey, addDays, at, dayTypeFor, buildDay, nextSchoolDay, lunchState,
  stateAt, bellsFor, clock, countdown, countdownParts, distantLabel, fullDate,
  FLOOD, floodFor, MINUTE,
};
