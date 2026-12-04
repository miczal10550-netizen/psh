/* The Clock page: the time, big, to the second, with the date under it.
   12h / 24h is switched here (top right), and the clock in the top bar
   follows the same choice on this device (bell.clock24). */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  document.title = `Clock · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/clock', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);

  const is24 = () => Store.get('bell.clock24', '') === '1';
  const fmt = el('div.ck-fmt', { role: 'group', 'aria-label': 'Clock format' });
  const paintFmt = () => fill(fmt, [['12h', false], ['24h', true]].map(([label, v]) =>
    el('button', { type: 'button', 'aria-pressed': is24() === v ? 'true' : 'false', onclick: () => { Store.set('bell.clock24', v ? '1' : '0'); paintFmt(); tick(); } }, label)));

  /* Digital or a round clock face: this device's choice (bell.clock.face). */
  const isCircle = () => Store.get('bell.clock.face', '') === 'circle';
  const faceSw = el('div.ck-fmt', { role: 'group', 'aria-label': 'Clock face' });
  const paintFace = () => {
    fill(faceSw, [['Digital', false], ['Circle', true]].map(([label, v]) =>
      el('button', { type: 'button', 'aria-pressed': isCircle() === v ? 'true' : 'false', onclick: () => { Store.set('bell.clock.face', v ? 'circle' : 'digital'); paintFace(); tick(); } }, label)));
    face.classList.toggle('is-circle', isCircle());
  };

  /* The round face: an SVG, 200 x 200, centre at 100,100. */
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const dial = svg('svg', { viewBox: '0 0 200 200', class: 'ck-dial', role: 'img' });
  dial.append(svg('circle', { cx: 100, cy: 100, r: 96, class: 'ck-rim' }));
  for (let i = 0; i < 60; i++) {
    const big = i % 5 === 0, a = (i / 60) * Math.PI * 2, r1 = big ? 82 : 87, r2 = 91;
    dial.append(svg('line', { x1: 100 + r1 * Math.sin(a), y1: 100 - r1 * Math.cos(a), x2: 100 + r2 * Math.sin(a), y2: 100 - r2 * Math.cos(a), class: big ? 'ck-tick big' : 'ck-tick' }));
  }
  for (let h = 1; h <= 12; h++) {
    const a = (h / 12) * Math.PI * 2, t = svg('text', { x: 100 + 70 * Math.sin(a), y: 100 - 70 * Math.cos(a), class: 'ck-num', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    t.textContent = String(h); dial.append(t);
  }
  const hourHand = svg('line', { x1: 100, y1: 112, x2: 100, y2: 52, class: 'ck-hand hour' });
  const minHand = svg('line', { x1: 100, y1: 114, x2: 100, y2: 30, class: 'ck-hand min' });
  const secHand = svg('line', { x1: 100, y1: 118, x2: 100, y2: 24, class: 'ck-hand sec' });
  dial.append(hourHand, minHand, secHand, svg('circle', { cx: 100, cy: 100, r: 4, class: 'ck-pin' }));

  const time = el('span.ck-time'), suffix = el('span.ck-suffix'), date = el('p.ck-date');
  function tick() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    if (is24()) { time.textContent = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; suffix.textContent = ''; }
    else { time.textContent = `${d.getHours() % 12 || 12}:${p(d.getMinutes())}:${p(d.getSeconds())}`; suffix.textContent = d.getHours() >= 12 ? 'PM' : 'AM'; }
    date.textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    const sec = d.getSeconds(), min = d.getMinutes() + sec / 60, hr = (d.getHours() % 12) + min / 60;
    hourHand.setAttribute('transform', `rotate(${hr * 30} 100 100)`);
    minHand.setAttribute('transform', `rotate(${min * 6} 100 100)`);
    secHand.setAttribute('transform', `rotate(${sec * 6} 100 100)`);
    dial.setAttribute('aria-label', `${time.textContent} ${suffix.textContent}`.trim());
  }
  /* Switched in another tab: follow it here too. */
  window.addEventListener('storage', (e) => { if (e.key === 'bell.clock24') { paintFmt(); tick(); } });

  /* Full screen: nothing but the time and the date, filling the screen.
     Esc, or a tap / click anywhere, comes back. */
  const hint = el('p.ck-hint', { text: 'Press Esc or tap anywhere to exit full screen' });
  let hintTimer = 0;
  const setFull = async (on, land = true) => {
    document.documentElement.classList.toggle('ck-full', on);
    if (on) { hint.classList.add('show'); clearTimeout(hintTimer); hintTimer = setTimeout(() => hint.classList.remove('show'), 2500); }
    try {
      if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      else if (!on && document.fullscreenElement) await document.exitFullscreen();
    } catch { /* the page still fills the window */ }
    if (on && land) Landscape.enter(); else if (on) Landscape.portrait(); else Landscape.exit();   // Portrait chosen: held upright even if the phone is turned
  };
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.documentElement.classList.contains('ck-full')) { document.documentElement.classList.remove('ck-full'); Landscape.exit(); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.documentElement.classList.contains('ck-full')) setFull(false); });
  /* The round face fits either way up, so on a phone they choose: upright or sideways. */
  const phonePic = (land) => {
    const w = land ? 120 : 64, h = land ? 64 : 120, r = 22;
    const pic = svg('svg', { viewBox: `0 0 ${w} ${h}`, class: 'ck-pic', 'aria-hidden': 'true' });
    pic.append(svg('rect', { x: 2, y: 2, width: w - 4, height: h - 4, rx: 10, class: 'ck-pic-body' }));
    pic.append(svg('circle', { cx: w / 2, cy: h / 2, r, class: 'ck-pic-face' }));
    pic.append(svg('line', { x1: w / 2, y1: h / 2, x2: w / 2, y2: h / 2 - r + 7, class: 'ck-pic-hand' }));
    pic.append(svg('line', { x1: w / 2, y1: h / 2, x2: w / 2 + r - 9, y2: h / 2 + 4, class: 'ck-pic-hand' }));
    return pic;
  };
  const chooseWay = () => {
    const opt = (land, label, about) => el('button.ck-way', { type: 'button', onclick: () => { back.remove(); setFull(true, land); } },
      el('span.ck-way-pic', {}, phonePic(land)), el('b', { text: label }), el('small', { text: about }));
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.modal', { role: 'dialog', 'aria-label': 'Full screen' },
      el('h3', {}, 'Which way?'),
      el('div.ck-ways', {},
        opt(false, 'Portrait', 'Phone upright'),
        opt(true, 'Landscape', 'Phone on its side')),
      el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'))));
    document.body.append(back);
  };
  const fullBtn = el('button.btn.ck-fullbtn', { type: 'button', onclick: () => (isCircle() && Landscape.phone() ? chooseWay() : setFull(true)) }, Icon('expand'), el('span', {}, 'Full screen'));
  const face = el('section.panel.ck-face', { onclick: () => { if (document.documentElement.classList.contains('ck-full')) setFull(false); } },
    el('div.ck-now', { 'aria-live': 'off' }, time, suffix), dial, date, hint);

  fill($('#head'), el('div.ck-headrow', {}, el('h1', {}, 'Clock'), el('div.ck-tools', {}, fullBtn, faceSw, fmt)));
  fill($('#list'), face);
  paintFmt(); paintFace(); tick();
  setInterval(tick, 250);
})();
