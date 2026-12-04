/* ---------------------------------------------------------------------------
   The full-screen countdown. The whole background is the status: green while
   there is room, warmer as the clock runs down, red in the last minute.
--------------------------------------------------------------------------- */

const S = window.Sched;
const MIN = S.MINUTE;

const state = {
  config: null, user: null, wave: 'A',
  fired: new Set(), bells: [], bellsForDate: null,
  banner: null, bannerUntil: 0,
  sound: Store.get('bell.sound') !== 'off',
  lastDayKey: null, configStamp: null,
};

/* ------------------------------- the chime ------------------------------- */

let audio = null;

function chime(kind) {
  if (!state.sound) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();

    const notes = kind === 'warning' ? [880, 1174.7, 880]
                : kind === 'headsup' ? [587.3, 880]
                : [880, 587.3];

    notes.forEach((freq, i) => {
      const t = audio.currentTime + i * 0.19;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  } catch { /* browser said no, the banner still shows */ }
}

/* Every digit gets a cell of its own, one character wide, and a number with
   too few digits keeps the empty cell the missing one would have used. So
   9:59 sits exactly where 10:00 sat: the digits change without the row
   sliding sideways underneath them. Only the cells that changed are touched,
   which also keeps the browser from relaying out the biggest text on screen
   once a second. */
function paintClock(node, text) {
  const padded = text.replace(/^(\d+)/, (run) => run.padStart(2, ' '));
  const shape = padded.replace(/\d/g, '#');

  const cells = node.querySelectorAll('.cell');
  const need = [...padded].filter((ch) => /[\d ]/.test(ch)).length;

  if (node.dataset.shape !== shape || cells.length !== need) {
    node.dataset.shape = shape;
    fill(node, [...padded].map((ch) => (/[\d ]/.test(ch)
      ? el('span.cell', { text: ch === ' ' ? '' : ch })
      : el('span.sep', { text: ch }))));
    return;
  }

  let i = 0;
  for (const ch of padded) {
    if (!/[\d ]/.test(ch)) continue;
    const want = ch === ' ' ? '' : ch;
    if (cells[i].textContent !== want) cells[i].textContent = want;
    i++;
  }
}

/* --------------------------------- paint --------------------------------- */

function paint(now) {
  const cfg = state.config;
  const st = S.stateAt(cfg, now, state.wave);
  const msLeft = st.target ? st.target - now : Infinity;

  document.body.style.setProperty('--flood', S.floodFor(st.phase, msLeft));
  document.body.classList.toggle('is-final', msLeft <= MIN && st.phase !== 'after' && st.phase !== 'none');

  /* Under the clock: two or three facts, each with a small label over it, so
     an eye landing on the page finds "when does this end" and "what is next"
     in the same place every time instead of reading a sentence for them. */
  let kicker, title, progress = null;
  let facts = [];
  const fact = (label, value) => ({ label, value });

  if (st.phase === 'in') {
    const seg = st.segment;
    kicker = seg.kind === 'lunch' ? W('count.lunch', 'Lunch') : seg.kind === 'aclab' ? W('count.advisory', 'Advisory') : W('count.now', 'Now');
    title = seg.name;
    facts = [
      fact(W('count.ends', 'Ends'), S.clock(seg.endsAt)),
      fact(W('count.next', 'Next'), st.next ? `${st.next.name} · ${S.clock(st.next.startsAt)}` : W('count.lastBlock', 'last block of the day')),
    ];
    progress = (now - seg.startsAt) / (seg.endsAt - seg.startsAt);
  } else if (st.phase === 'passing') {
    const to = st.segment.to || (st.next && st.next.name) || W('count.nextClass', 'next class');
    kicker = W('count.passing', 'Passing');
    title = W('count.getTo', 'Get to {name}', { name: to });
    facts = [fact(W('count.bell', 'Bell'), S.clock(st.segment.endsAt))];
    progress = (now - st.segment.startsAt) / (st.segment.endsAt - st.segment.startsAt);
  } else if (st.phase === 'before') {
    kicker = st.day.template ? st.day.template.name : W('count.beforeSchool', 'Before school');
    title = W('count.firstBell', 'First bell');
    facts = [
      fact(W('count.starts', 'Starts'), `${st.next.name} · ${S.clock(st.target)}`),
      fact(W('count.out', 'Out at'), S.clock(st.day.endsAt)),
    ];
    progress = Math.max(0, 1 - (st.target - now) / (60 * MIN));
  } else {
    const up = st.nextDay;
    kicker = st.phase === 'after' ? W('count.schoolOut', 'School is out') : (st.day.note || W('count.noSchool', 'No school today'));
    if (!up) { title = W('count.nothing', 'Nothing on the calendar'); facts = [fact('', W('count.nothingSub', 'no upcoming school days are set'))]; }
    else {
      title = W('count.back', 'Back {when}', { when: S.distantLabel(now, up.startsAt) });
      facts = [
        fact(W('count.dayType', 'Day'), up.template.name),
        fact(W('count.firstBell', 'First bell'), S.clock(up.startsAt)),
      ];
    }
  }

  /* If nobody set this date, say so on the big screen too -- the calendar is
     not the only place somebody might be trusting it from. */
  const shownDay = (st.phase === 'after' || st.phase === 'none') ? st.nextDay : st.day;
  const guess = shownDay && shownDay.predicted ? W('count.predicted', 'predicted — not confirmed') : '';

  set('#kicker', kicker);
  set('#title', title);

  const clockNode = $('#clock');
  const parts = st.target ? S.countdownParts(msLeft) : { text: '—', kind: 'ms' };
  paintClock(clockNode, parts.text);
  // The type scales to the shape, so "2d 15:04:09" and "47" both fill the screen.
  if (clockNode.dataset.w !== parts.kind) clockNode.dataset.w = parts.kind;

  const subNode = $('#sub');
  const subKey = `${facts.map((f) => `${f.label}=${f.value}`).join('|')}|${guess}`;
  if (subNode.dataset.key !== subKey) {
    subNode.dataset.key = subKey;
    fill(subNode,
      facts.map((f) => el('span.fact', {}, f.label ? el('small', { text: f.label }) : null, el('b', { text: f.value }))),
      guess ? el('span.guess', { title: 'Nobody has set this date on the calendar. It follows the usual weekly pattern.' }, guess) : null);
  }

  paintLunch(now);

  const bar = $('#bar');
  bar.classList.toggle('idle', progress === null);
  bar.firstElementChild.style.width = `${Math.min(100, Math.max(0, (progress || 0) * 100))}%`;

  document.title = st.target ? `${parts.text} — ${st.phase === 'in' ? title : kicker}` : 'PSH';
  return st;
}

/* ------------------------------ the lunches ------------------------------ */
/* The big clock belongs to the class. Lunches happen inside a class, so each
   one that is on gets a small timer of its own underneath: which lunch, and
   how long it has left. Before the first, and in the gap between two, it
   shows which lunch is next and how long until it starts. Staff set the times
   under Staff -> Lunches. */
function paintLunch(now) {
  const host = $('#lunch');
  if (!host) return;
  const { all, active, next } = S.lunchState(state.config, now);

  // Only talk about the next one once lunches are close: within 20 minutes.
  const soon = next && next.startsAt - now <= 20 * MIN ? next : null;
  const cards = active.map((l) => ({ id: `on-${+l.startsAt}`, label: W('lunch.now', 'Lunch now'), name: l.name,
                                     time: S.countdown(l.endsAt - now), tail: `${W('lunch.left', 'left')} · ${W('count.ends', 'Ends').toLowerCase()} ${S.clock(l.endsAt)}`, on: true }));
  if (soon) cards.push({ id: `next-${+soon.startsAt}`, label: W('lunch.next', 'Next lunch'), name: soon.name,
                         time: S.countdown(soon.startsAt - now), tail: `${W('lunch.in', 'in')} · ${S.clock(soon.startsAt)}`, on: false });

  host.hidden = !all.length || !cards.length;
  const key = cards.map((c) => c.id).join('|');
  if (host.dataset.key !== key) {
    host.dataset.key = key;
    fill(host, cards.map((c) => el(`div.lunchcard${c.on ? '.on' : ''}`, { dataset: { id: c.id } },
      el('small', { text: c.label }),
      el('b.nm', { text: c.name }),
      el('span.t', { text: c.time }),
      el('span.tail', { text: c.tail }))));
    return;
  }
  // Same cards as last tick: only the numbers move.
  for (const c of cards) {
    const node = host.querySelector(`[data-id="${c.id}"] .t`);
    if (node && node.textContent !== c.time) node.textContent = c.time;
  }
}

function set(sel, text) {
  const node = $(sel);
  if (node.textContent !== text) node.textContent = text;
}

/* --------------------------------- bells --------------------------------- */

function checkBells(now) {
  const key = S.dateKey(now);
  if (state.bellsForDate !== key) {
    state.bellsForDate = key;
    state.bells = S.bellsFor(state.config, S.buildDay(state.config, now, state.wave));
    state.fired = new Set(state.bells.filter((b) => b.at <= now).map((b) => b.id));
  }

  for (const bell of state.bells) {
    if (bell.at <= now && !state.fired.has(bell.id)) {
      state.fired.add(bell.id);
      if (now - bell.at < 90000) showBell(bell); // don't replay a backlog after a laptop wakes up
    }
  }
  if (state.banner && Date.now() > state.bannerUntil) dismissBell();
}

function showBell(bell) {
  state.banner = bell;
  state.bannerUntil = Date.now() + (bell.kind === 'end' ? 25000 : 70000);
  chime(bell.kind);
  fill($('#bellbar'), el('div.flood-bell', {},
    el('i.ring'),
    el('b', { text: bell.title }),
    bell.detail ? el('span', { text: bell.detail }) : null,
    el('button.btn-sm', { onclick: dismissBell }, W('bell.dismiss', 'Dismiss')),
  ));
}

function dismissBell() { state.banner = null; clear($('#bellbar')); }

/* ------------------------------- the footer ------------------------------ */

function paintFoot() {
  const label = { A: '1st lunch', B: '2nd lunch', C: '3rd lunch' }[state.wave];
  const split = S.usesWaves(state.config);

  fill($('#foot'),
    split ? el('span', { text: `You have ${label}` }) : null,
    split ? el('a.btn.btn-sm', { href: '/schedule', dataset: { part: 'lunch-change' } }, 'Change') : null,
    el('button.btn-sm', {
      dataset: { part: 'sound' },
      onclick: (e) => {
        state.sound = !state.sound;
        Store.set('bell.sound', state.sound ? 'on' : 'off');
        e.target.textContent = state.sound ? W('count.soundOn', 'Sound on') : W('count.soundOff', 'Sound off');
        if (state.sound) chime('end');
      },
    }, state.sound ? W('count.soundOn', 'Sound on') : W('count.soundOff', 'Sound off')),
    el('button.btn-sm', { dataset: { part: 'fullscreen' }, onclick: () => bigScreen(true) }, W('count.fullScreen', 'Full screen')),
  );
}

/* Full screen: only the countdown -- what is on, the time left, what is next
   and the bar -- filling the screen. Esc, or a tap anywhere, comes back.
   Works on a phone too, where the browser cannot go full screen itself. */
let bigHintTimer = 0;
async function bigScreen(on) {
  const root = document.documentElement;
  root.classList.toggle('cd-full', on);
  let hint = $('.cd-hint');
  if (on) {
    if (!hint) { hint = el('p.cd-hint', { text: 'Press Esc or tap anywhere to exit full screen' }); $('.stage').append(hint); }
    hint.classList.add('show'); clearTimeout(bigHintTimer); bigHintTimer = setTimeout(() => hint.classList.remove('show'), 2500);
  }
  try {
    if (on && !document.fullscreenElement && root.requestFullscreen) await root.requestFullscreen();
    else if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch { /* the page still fills the window */ }
  if (on) Landscape.enter(); else Landscape.exit();
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.documentElement.classList.contains('cd-full')) { document.documentElement.classList.remove('cd-full'); Landscape.exit(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.documentElement.classList.contains('cd-full')) bigScreen(false); });
document.addEventListener('click', (e) => { if (document.documentElement.classList.contains('cd-full') && e.target.closest('.stage')) bigScreen(false); });

/* Which lunch this browser follows. It lives in the browser and nowhere else:
   the passwords are shared, so there is no account on the server to keep it
   against. (The server used to send back 'A' for everybody, which silently
   overrode whatever had been picked.) */
function readWave() {
  const saved = Store.get('bell.wave');
  return ['A', 'B', 'C'].includes(saved) ? saved : 'A';
}

/* --------------------------------- loop ---------------------------------- */

function tick() {
  const now = new Date();
  paint(now);
  checkBells(now);
  const key = S.dateKey(now);
  if (state.lastDayKey && state.lastDayKey !== key) state.bellsForDate = null;
  state.lastDayKey = key;
}

async function reloadConfig() {
  const cfg = await loadConfig();
  /* Signed out, or the site went under construction, since this tab was
     opened. Reloading lets the server hand over whichever page is right now. */
  if (cfg.blocked) { location.reload(); throw new Error('blocked'); }

  const stamp = JSON.stringify([cfg.templates, cfg.week, cfg.calendar, cfg.bells]);
  const changed = state.configStamp && state.configStamp !== stamp;
  state.configStamp = stamp;
  state.config = cfg;
  state.user = cfg.user;

  if (changed) {
    state.bellsForDate = null;
    const stampNode = $('.now-meta .stamp');
    if (stampNode) stampNode.textContent = Chrome.updatedLabel(cfg.lastUpdated);
    toast('Schedule updated.');
  }
  Chrome.paintAnnouncementPip(cfg.announcements);
  return cfg;
}

async function start() {
  const cfg = await reloadConfig();
  state.wave = readWave();

  $('#chrome').replaceWith(Chrome.buildTopbar({
    site: cfg.site, user: cfg.user, current: '/', flood: true, lastUpdated: cfg.lastUpdated,
    announcements: cfg.announcements,
  }));

  Notice.attach(cfg);
  paintFoot();
  // A tab left open overnight comes back to a different school day. Registered
  // before the ticker so the day is rebuilt before the catch-up tick runs.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) state.bellsForDate = null; });

  Ticker.start(tick, 250);
  setInterval(() => reloadConfig().catch(() => {}), 60000);
  // ...and straight away when the heartbeat says the schedule was changed.
  window.addEventListener('bell:schedule', () => reloadConfig().catch(() => {}));
  Chrome.refreshPips(cfg.user, cfg.site);

  /* The lunch is picked on the Schedule page, usually in another tab. Follow
     it the moment it changes instead of waiting for a reload. */
  window.addEventListener('storage', (e) => {
    if (e.key !== 'bell.wave') return;
    state.wave = readWave();
    state.bellsForDate = null;
    paintFoot();
  });
  document.addEventListener('fullscreenchange', () => document.body.classList.toggle('scrolls', false));
}

start().catch((e) => {
  if (e.message === 'blocked') return;
  set('#kicker', 'Offline');
  set('#title', 'Could not load the schedule');
  set('#clock', '—');
  fill($('#sub'), el('b', { text: e.message }));
});
