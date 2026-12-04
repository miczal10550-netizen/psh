/* The calendar page: one month at a time, read-only. Staff set the days from
   the console; everybody else comes here to look them up. (A student's own
   calendar, the one they click to add to, is on the Planner page.) */

const S = window.Sched;
let config = null;
let month = new Date();

function paintHead() {
  const today = S.dayTypeFor(config, new Date());
  fill($('#head'),
    el('h1', {}, W('cal.title', 'Calendar')),
    today.predicted
      ? el('span.pillpred', { title: 'Nobody has set today. It follows the usual weekly pattern.' }, W('cal.todayPredicted', 'Today is predicted'))
      : el('span.pillset', {}, W('cal.todayConfirmed', 'Today is confirmed')),
    el('span.when', { text: S.fullDate(new Date()) }),
  );
  document.documentElement.style.setProperty('--accent', today.template ? today.template.color : '#5f6577');
}

function paintCalendar() {
  fill($('#calendar'), CalendarView.render({
    config,
    month,
    onMonth: (m) => { month = m; paintCalendar(); },
  }));
}

(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  config = cfg;

  document.title = `Calendar · ${cfg.site.schoolName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({
    site: cfg.site, user: cfg.user, current: '/calendar', lastUpdated: cfg.lastUpdated,
    announcements: cfg.announcements,
  }));

  Notice.attach(cfg);
  paintHead();
  paintCalendar();
  Chrome.refreshPips(cfg.user, cfg.site);

  // Staff changed a day while this was open: redraw the month in place.
  window.addEventListener('bell:schedule', async () => {
    try {
      const fresh = await loadConfig();
      if (fresh.blocked) return location.reload();
      config = fresh;
      paintHead();
      paintCalendar();
    } catch { /* offline for a moment */ }
  });
})().catch((e) => toast(e.message, 'bad'));
