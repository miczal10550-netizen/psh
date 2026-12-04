/* Focus: a timer for getting work done -- a stretch of focus, then a short
   break, and a longer one every fourth time -- with a checklist beside it of
   what to get through, ticked off as it goes.

   The timer keeps running if the page is reloaded or put away (it remembers
   when it ends, not a count), and says so when it is up: a buzz on a phone,
   and a short tone where sound is on. Minutes focused today are counted on
   this device. The checklist is kept on an account (encrypted) or, without
   one, in this browser. */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  document.title = `Focus · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/my-stuff', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);
  const account = !!(cfg.user && cfg.user.studentId && !cfg.user.preview);
  const baseTitle = document.title;

  /* ---------------------------------- settings ---------------------------------- */
  const readJSON = (k, d) => { try { const v = JSON.parse(Store.get(k, '') || 'null'); return v == null ? d : v; } catch { return d; } };
  const set = Object.assign({ focus: 25, short: 5, long: 15, sound: !isPhone(), autoBreak: true }, readJSON('bell.focus.set', {}));
  const saveSet = () => Store.set('bell.focus.set', JSON.stringify(set));
  const MODES = { focus: 'Focus', short: 'Short break', long: 'Long break' };

  /* The timer: mode, when it ends (running) or how much is left (paused), how long it is. */
  let st = Object.assign({ mode: 'focus', endsAt: 0, left: set.focus * 60, total: set.focus * 60, rounds: 0 }, readJSON('bell.focus.state', {}));
  const saveSt = () => Store.set('bell.focus.state', JSON.stringify(st));
  const running = () => st.endsAt > 0;
  const leftNow = () => (running() ? Math.max(0, Math.round((st.endsAt - Date.now()) / 1000)) : st.left);
  const lengthOf = (mode) => Math.max(1, Math.min(240, Number(set[mode]) || 1)) * 60;

  /* Seconds focused today, counted while a focus stretch runs. */
  const today = () => new Date().toDateString();
  let tally = readJSON('bell.focus.today', {});
  let lastTick = Date.now();
  const addFocus = (secs) => { const k = today(); tally = { [k]: (tally[k] || 0) + secs }; Store.set('bell.focus.today', JSON.stringify(tally)); };

  /* ---------------------------------- the end ---------------------------------- */
  function chime() {
    try { if (navigator.vibrate) navigator.vibrate([180, 90, 180, 90, 320]); } catch { /* fine */ }
    if (!set.sound) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.28, 0.56].forEach((t, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = [660, 880, 990][i];
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.24);
        o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.26);
      });
      setTimeout(() => ctx.close().catch(() => {}), 1200);
    } catch { /* no sound here */ }
  }
  function finish() {
    const was = st.mode;
    chime();
    if (was === 'focus') {
      st.rounds += 1;
      const next = st.rounds % 4 === 0 ? 'long' : 'short';
      toast(`Nice work — ${next === 'long' ? 'take a longer break' : 'take a short break'}.`, 'good');
      st = { ...st, mode: next, total: lengthOf(next), left: lengthOf(next), endsAt: set.autoBreak ? Date.now() + lengthOf(next) * 1000 : 0 };
    } else {
      toast('Break is over. Ready when you are.', '');
      st = { ...st, mode: 'focus', total: lengthOf('focus'), left: lengthOf('focus'), endsAt: 0 };
    }
    saveSt(); paintTimer();
  }

  /* ---------------------------------- drawing ---------------------------------- */
  const R = 108, C = 2 * Math.PI * R;
  const ring = el('div.fo-ring');
  const timeText = el('div.fo-time');
  const modeText = el('div.fo-mode');
  const startBtn = el('button.btn-primary.fo-start', { type: 'button' });
  const modeTabs = el('div.fo-modes', { role: 'tablist' });
  const stats = el('p.fo-stats');
  const svgNS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const n = document.createElementNS(svgNS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const svg = mk('svg', { viewBox: '0 0 240 240', class: 'fo-svg', 'aria-hidden': 'true' });
  const track = mk('circle', { cx: 120, cy: 120, r: R, class: 'fo-track' });
  const arc = mk('circle', { cx: 120, cy: 120, r: R, class: 'fo-arc', 'stroke-dasharray': C, 'stroke-dashoffset': 0, transform: 'rotate(-90 120 120)' });
  svg.append(track, arc);
  ring.append(svg, el('div.fo-center', {}, modeText, timeText));

  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  function paintTimer() {
    const left = leftNow();
    timeText.textContent = mmss(left);
    modeText.textContent = MODES[st.mode];
    arc.setAttribute('stroke-dashoffset', String(C * (1 - left / Math.max(1, st.total))));
    ring.dataset.mode = st.mode;
    startBtn.textContent = running() ? 'Pause' : left < st.total ? 'Resume' : 'Start';
    fill(modeTabs, Object.entries(MODES).map(([m, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': st.mode === m ? 'true' : 'false', onclick: () => {
      if (st.mode === m) return;
      st = { ...st, mode: m, total: lengthOf(m), left: lengthOf(m), endsAt: 0 }; saveSt(); paintTimer();
    } }, label)));
    const mins = Math.round((tally[today()] || 0) / 60);
    stats.textContent = `${mins} min focused today · ${st.rounds} focus round${st.rounds === 1 ? '' : 's'} done`;
    document.title = running() ? `${mmss(left)} · ${MODES[st.mode]}` : baseTitle;
    if (pipParts) { pipParts.time.textContent = mmss(left); pipParts.mode.textContent = MODES[st.mode]; pipParts.btn.textContent = startBtn.textContent; }
  }
  startBtn.onclick = () => {
    if (running()) st = { ...st, left: leftNow(), endsAt: 0 };
    else { st = { ...st, endsAt: Date.now() + leftNow() * 1000 }; lastTick = Date.now(); try { if (navigator.vibrate) navigator.vibrate(30); } catch { /* fine */ } }
    saveSt(); paintTimer();
  };
  const reset = () => { st = { ...st, left: lengthOf(st.mode), total: lengthOf(st.mode), endsAt: 0 }; saveSt(); paintTimer(); };
  const skip = () => { st = { ...st, endsAt: Date.now() }; tick(); };

  function tick() {
    const now = Date.now();
    if (running() && st.mode === 'focus') addFocus(Math.min(5, Math.max(0, (now - lastTick) / 1000)));
    lastTick = now;
    if (running() && leftNow() <= 0) return finish();
    paintTimer();
  }
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => { lastTick = Date.now(); tick(); });

  /* Settings: how long each part is, sound, start the break by itself. */
  function settings() {
    const num = (k, label) => { const i = el('input', { type: 'number', min: 1, max: 240, value: set[k], 'aria-label': label }); return [el('label.field', {}, el('span', {}, label), i), i]; };
    const [fF, iF] = num('focus', 'Focus (minutes)'), [fS, iS] = num('short', 'Short break (minutes)'), [fL, iL] = num('long', 'Long break (minutes)');
    const snd = el('input', { type: 'checkbox', checked: !!set.sound }), auto = el('input', { type: 'checkbox', checked: !!set.autoBreak });
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.modal', { role: 'dialog', 'aria-label': 'Timer settings' },
      el('h3', {}, 'Timer settings'),
      el('div.fo-setgrid', {}, fF, fS, fL),
      el('label.check', {}, snd, el('span', {}, 'Play a short tone when time is up (a phone also buzzes)')),
      el('label.check', {}, auto, el('span', {}, 'Start the break by itself when focus time is up')),
      el('div.modal-actions', {},
        el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'),
        el('button.btn-primary', { type: 'button', onclick: () => {
          Object.assign(set, { focus: Number(iF.value) || 25, short: Number(iS.value) || 5, long: Number(iL.value) || 15, sound: snd.checked, autoBreak: auto.checked });
          saveSet(); if (!running()) reset(); back.remove(); toast('Timer settings saved.', 'good');
        } }, 'Save'))));
    document.body.append(back);
  }

  /* Focus mode, two ways:
       Paperwork      put the device down and work on paper: the page goes full
                      screen with nothing but the clock, the timer and the list,
                      and the screen is kept awake.
       Computer work  keep working in other tabs and apps: the timer floats in a
                      small window that stays on top of everything (where the
                      browser can; otherwise a small bar, and the tab's title). */
  let wake = null, pip = null, pipParts = null;
  const keepAwake = async (on) => {
    try {
      if (on && 'wakeLock' in navigator) { wake = await navigator.wakeLock.request('screen'); }
      else if (!on && wake) { await wake.release(); wake = null; }
    } catch { /* not allowed here: the screen may still sleep */ }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && document.body.classList.contains('fo-paper')) keepAwake(true); });

  async function paperMode(on) {
    document.body.classList.toggle('fo-full', on);
    document.body.classList.toggle('fo-paper', on);
    try { if (on && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen(); else if (!on && document.fullscreenElement) await document.exitFullscreen(); } catch { /* the class alone still hides the rest */ }
    keepAwake(on);
    paintFull();
  }

  /* The small floating timer for computer work. */
  async function computerMode(on) {
    if (!on) { if (pip) { try { pip.close(); } catch { /* gone */ } } pip = null; pipParts = null; document.body.classList.remove('fo-mini'); paintFull(); return; }
    const dpip = window.documentPictureInPicture;
    if (dpip && dpip.requestWindow) {
      try {
        pip = await dpip.requestWindow({ width: 260, height: 170 });
        const d = pip.document;
        d.body.style.cssText = 'margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#16181d;color:#f2f3f5;display:grid;place-content:center;gap:6px;text-align:center;height:100vh';
        const mode = d.createElement('div'); mode.style.cssText = 'font:650 12px/1 system-ui;letter-spacing:.08em;text-transform:uppercase;color:#a9adb8';
        const time = d.createElement('div'); time.style.cssText = 'font:700 46px/1 system-ui;font-variant-numeric:tabular-nums;letter-spacing:-.02em';
        const btn = d.createElement('button'); btn.style.cssText = 'margin:6px auto 0;min-width:110px;min-height:34px;border:0;border-radius:999px;background:#8b5cf6;color:#fff;font:650 14px system-ui;cursor:pointer';
        btn.onclick = () => startBtn.click();
        d.body.append(mode, time, btn);
        pipParts = { mode, time, btn };
        pip.addEventListener('pagehide', () => { pip = null; pipParts = null; paintFull(); });
        paintTimer(); paintFull();
        return;
      } catch { pip = null; }
    }
    /* No floating window in this browser: a slim bar at the top of the page, and the countdown in the tab's title. */
    document.body.classList.add('fo-mini');
    toast('This browser cannot float the timer over other windows. The countdown shows in this tab’s title, and it buzzes when time is up.', '');
    paintFull();
  }

  function chooseMode() {
    if (document.body.classList.contains('fo-paper')) return paperMode(false);
    if (pip || document.body.classList.contains('fo-mini')) return computerMode(false);
    const opt = (title, about, run) => el('button.fo-choice', { type: 'button', onclick: () => { back.remove(); run(); } }, el('b', { text: title }), el('small', { text: about }));
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.modal', { role: 'dialog', 'aria-label': 'Focus mode' },
      el('h3', {}, 'How are you working?'),
      el('div.fo-choices', {},
        opt('Paperwork', 'Working on paper. The timer, clock and checklist fill the screen, and the screen stays on so you can set the device down.', () => paperMode(true)),
        opt('Work on the computer', 'Working in other tabs or apps. The timer floats in a small window on top of everything, so you can keep an eye on it.', () => computerMode(true))),
      el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'))));
    document.body.append(back);
  }
  const fullBtn = el('button.btn-quiet.btn-sm', { type: 'button', onclick: chooseMode });
  const paintFull = () => {
    const on = document.body.classList.contains('fo-paper') || !!pip || document.body.classList.contains('fo-mini');
    fullBtn.textContent = on ? 'Leave focus mode' : 'Focus mode';
  };
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('fo-paper')) { document.body.classList.remove('fo-full', 'fo-paper'); keepAwake(false); paintFull(); } });
  paintFull();


  /* ---------------------------------- checklist ---------------------------------- */
  const LOCAL = 'bell.mine.todo';
  const readLocal = () => { const all = readJSON(LOCAL, []); return Array.isArray(all) ? all : []; };
  const store = account ? {
    get: async () => (((await api.get('/api/mine/todo')).items.find((x) => x.id === 'main') || {}).data || { items: [] }),
    put: async (data) => api.put('/api/mine/todo/main', { data }),
  } : {
    get: async () => ((readLocal().find((x) => x.id === 'main') || {}).data || { items: [] }),
    put: async (data) => Store.set(LOCAL, JSON.stringify([{ id: 'main', data, updatedAt: new Date().toISOString() }])),
  };
  let todo = { items: [] };
  try { todo = await store.get(); } catch (err) { toast(err.message, 'bad'); }
  if (!Array.isArray(todo.items)) todo.items = [];
  let saveTimer = null;
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.put(todo).catch((err) => toast(err.message, 'bad')), 400); };
  const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

  const listHost = el('div.fo-list');
  const progress = el('div.fo-prog');
  const input = el('input', { type: 'text', maxlength: 200, placeholder: 'Add something to get done', 'aria-label': 'Add something to get done' });
  const addForm = el('form.fo-add', { onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim(); if (!text) return;
    if (todo.items.length >= 100) return toast('The list holds up to 100 things. Clear the done ones first.', 'bad');
    todo.items.push({ id: newId(), text, done: false }); input.value = ''; save(); paintList();
  } }, input, el('button.btn-primary', { type: 'submit' }, 'Add'));
  function paintList() {
    const done = todo.items.filter((x) => x.done).length, n = todo.items.length;
    fill(progress, n ? [el('span', { text: `${done} of ${n} done` }), el('div.fo-progbar', {}, el('i', { style: `width:${n ? (done / n) * 100 : 0}%` }))] : null);
    fill(listHost, n ? todo.items.map((x) => {
      const box = el('input', { type: 'checkbox', checked: x.done, 'aria-label': x.text });
      box.onchange = () => { x.done = box.checked; if (x.done) { try { if (navigator.vibrate) navigator.vibrate(20); } catch { /* fine */ } } save(); paintList(); };
      return el(`div.fo-item${x.done ? '.done' : ''}`, {},
        el('label', {}, box, el('span', { text: x.text })),
        el('button.btn-quiet.btn-sm', { type: 'button', 'aria-label': `Remove “${x.text}”`, onclick: () => { todo.items = todo.items.filter((y) => y !== x); save(); paintList(); } }, '×'));
    }) : el('p.fo-none', {}, 'Nothing on the list yet. Write down what you want to get through this session.'));
    clearBtn.hidden = !done;
  }
  const clearBtn = el('button.btn-quiet.btn-sm', { type: 'button', onclick: () => { todo.items = todo.items.filter((x) => !x.done); save(); paintList(); } }, 'Clear done');

  /* ---------------------------------- the page ---------------------------------- */
  fill($('#head'),
    el('a.bp-back', { href: '/my-stuff' }, `← ${W('nav.mystuff', 'My Stuff')}`),
    el('div.fc-headrow', {}, el('h1', {}, 'Focus'), fullBtn));
  fill($('#list'), el('div.fo-wrap', {},
    el('section.panel.fo-timer', {},
      modeTabs,
      ring,
      el('div.fo-ctrls', {},
        el('button.btn', { type: 'button', onclick: reset }, 'Reset'),
        startBtn,
        el('button.btn', { type: 'button', onclick: skip }, 'Skip')),
      stats,
      el('button.btn-quiet.btn-sm.fo-setbtn', { type: 'button', onclick: settings }, 'Timer settings')),
    el('section.panel.fo-check', {},
      el('div.fo-checkhead', {}, el('h2', {}, 'Checklist'), clearBtn),
      progress, addForm, listHost)));
  paintTimer(); paintList();
  Chrome.refreshPips(cfg.user, cfg.site);
})();
