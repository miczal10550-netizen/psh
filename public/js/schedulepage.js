/* The schedule page: today block by block, the week ahead, and which lunch
   the countdown should follow. */

const S = window.Sched;
let config = null;
let wave = 'A';

function paintHead(day, isToday) {
  fill($('#head'),
    el('h1', { text: day.template ? day.template.name : W('sched.noSchoolToday', 'No school today') }),
    day.predicted
      ? el('span.pillpred', { title: 'Nobody has set this date. It follows the usual weekly pattern.' }, W('sched.predicted', 'Predicted'))
      : el('span.pillset', {}, W('sched.confirmed', 'Confirmed')),
    el('span.when', { text: isToday ? `Today · ${S.fullDate(day.date)}` : S.fullDate(day.date) }),
    day.note ? el('span.note', { text: day.note }) : null,
    el('span.spacer'),
    day.hasSchool ? el('span.tag', { text: `${S.clock(day.startsAt)} – ${S.clock(day.endsAt)}` }) : null,
  );
  document.documentElement.style.setProperty('--accent', day.template ? day.template.color : '#5f6577');
}

function paintDay(now) {
  let day = S.buildDay(config, now, wave);
  let isToday = true;

  // Once today is over, show the next day people actually have to turn up for.
  if (!day.hasSchool || now >= day.endsAt) {
    const next = S.nextSchoolDay(config, now, wave);
    if (next) { day = next; isToday = false; }
  }

  paintHead(day, isToday);
  $('#dayheading').textContent = isToday ? W('sched.today', 'Today') : S.fullDate(day.date);

  if (!day.hasSchool) {
    $('#daysummary').textContent = '';
    return fill($('#daylist'), el('div.empty', {}, 'No school on the calendar.'));
  }

  const done = isToday ? day.classes.filter((c) => now >= c.endsAt).length : 0;
  $('#daysummary').textContent = isToday ? `${done} of ${day.classes.length} done` : `${day.classes.length} blocks`;

  fill($('#daylist'), day.segments.map((seg) => {
    const live = isToday && now >= seg.startsAt && now < seg.endsAt;
    const over = isToday && now >= seg.endsAt;
    return el(`div.dayrow${live ? '.live' : ''}${over ? '.done' : ''}${seg.kind === 'passing' ? '.passing' : ''}`,
      { dataset: { kind: seg.kind } },
      el('span.when', { text: `${S.clock(seg.startsAt)}–${S.clock(seg.endsAt)}` }),
      el('span.what', {},
        el('b', {}, seg.kind === 'passing' ? null : el('i.kindmark'), seg.name),
        seg.kind === 'passing' && seg.to ? el('small', { text: `to ${seg.to}` }) : null,
        seg.block ? el('small', { text: seg.block }) : null,
      ),
      el('span.mins', { text: live ? S.countdown(seg.endsAt - now) : `${Math.round((seg.endsAt - seg.startsAt) / 60000)}m` }),
    );
  }));
}

function setWave(key) {
  wave = key;
  Store.set('bell.wave', key);
  paintRail();
  paintDay(new Date());

}

function paintRail() {
  const now = new Date();

  const waves = [['A', '1st lunch', 'Right after 5th'], ['B', '2nd lunch', 'Splits 6th in half'], ['C', '3rd lunch', 'Right before 7th']];
  const wavePanel = !S.usesWaves(config) ? null : el('section.panel', { dataset: { part: 'lunch-pick' } },
    el('div.panel-head', {}, el('h2', {}, W('sched.lunch', 'Your lunch'))),
    el('div.panel-body', {},
      el('div.wavepick', {}, waves.map(([key, label, sub]) =>
        el('button', { 'aria-pressed': wave === key ? 'true' : 'false', onclick: () => setWave(key) },
          el('span.num', { text: key === 'A' ? '1' : key === 'B' ? '2' : '3' }),
          el('span.lbl', {}, el('b', { text: label }), el('small', { text: sub })),
        ))),
    ),
  );

  const weekRows = [];
  for (let i = 0; i < 7; i++) {
    const d = S.addDays(now, i);
    const { template, note, predicted } = S.dayTypeFor(config, d);
    weekRows.push(el(`div.weekrow${i === 0 ? '.today' : ''}${template ? '' : '.off'}${predicted ? '.guess' : ''}`, {
      title: predicted ? 'Predicted from the usual weekly pattern — not confirmed' : 'Set by staff',
    },
      el('span.dow', { text: i === 0 ? 'Today' : d.toLocaleDateString([], { weekday: 'short' }) }),
      el('span.nm', {},
        el('i', { style: predicted
          ? { background: 'transparent', boxShadow: `inset 0 0 0 1.5px ${template ? template.color : 'var(--ink-3)'}` }
          : { background: template ? template.color : 'var(--line)' } }),
        el('span', { text: note || (template ? template.name : W('sched.noSchool', 'No school')) }),
      ),
      el('span.dt', { text: predicted ? '?' : d.toLocaleDateString([], { month: 'numeric', day: 'numeric' }) }),
    ));
  }

  const weekPanel = el('section.panel', { dataset: { part: 'week' } },
    el('div.panel-head', {}, el('h2', {}, W('sched.week', 'The week'))),
    el('div.panel-body', {}, el('div.week', {}, weekRows)),
  );

  const typesPanel = el('section.panel', { dataset: { part: 'day-types' } },
    el('div.panel-head', {}, el('h2', {}, W('sched.types', 'Day types'))),
    el('div.panel-body', {},
      el('div.daypeek', {}, config.templates.map((t) => {
        const day = S.buildDay({ ...config, week: Array(7).fill(t.key), calendar: [] }, now, wave);
        return el('div.row', {},
          el('span.nm', {},
            el('i', { style: { background: t.color } }),
            el('span', {}, el('b', { text: t.name }), t.subtitle ? el('small', {}, ` — ${t.subtitle}`) : null),
          ),
          el('span.hrs', { text: day.hasSchool ? `${S.clock(day.startsAt)}–${S.clock(day.endsAt)}` : '—' }),
        );
      })),
    ),
  );

  /* Today's lunches, with the one that is on right now marked. */
  const lunch = S.lunchState(config, now);
  const lunchPanel = !lunch.all.length ? null : el('section.panel', { dataset: { part: 'lunch-menu' } },
    el('div.panel-head', {}, el('h2', {}, W('sched.lunchTimes', 'Lunch times'))),
    el('div.panel-body', {}, el('div.week', {}, lunch.all.map((l) => {
      const on = now >= l.startsAt && now < l.endsAt;
      return el(`div.lunchrow${on ? '.on' : ''}${now >= l.endsAt ? '.done' : ''}`, {},
        el('span.nm', { text: l.name }),
        el('span.dt', { text: `${S.clock(l.startsAt)} – ${S.clock(l.endsAt)}` }),
        on ? el('span.live', { text: `${S.countdown(l.endsAt - now)} left` }) : null);
    }))),
  );

  fill($('#rail'), wavePanel, lunchPanel, weekPanel, typesPanel);
}

(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  config = cfg;
  // The pick lives in this browser; see readWave() in countdown.js.
  const saved = Store.get('bell.wave');
  wave = ['A', 'B', 'C'].includes(saved) ? saved : 'A';

  document.title = `Schedule · ${cfg.site.schoolName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({
    site: cfg.site, user: cfg.user, current: '/schedule', lastUpdated: cfg.lastUpdated,
    announcements: cfg.announcements,
  }));

  Notice.attach(cfg);
  paintRail();
  paintDay(new Date());
  setInterval(() => paintDay(new Date()), 1000);
  setInterval(paintRail, 15000);   // keeps "on now" and the lunch countdown honest
  /* The schedule itself can change while this is open -- pick that up without
     anybody having to reload. */
  const refresh = async () => {
    try {
      const fresh = await loadConfig();
      if (fresh.blocked) return location.reload();
      config = fresh;
      paintRail();
      paintDay(new Date());
    } catch { /* offline for a moment */ }
  };
  setInterval(refresh, 60000);
  window.addEventListener('bell:schedule', refresh);   // the heartbeat noticed a change
  Chrome.refreshPips(cfg.user, cfg.site);
})().catch((e) => toast(e.message, 'bad'));
