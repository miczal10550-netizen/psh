/* The lock page: where the owner undoes an emergency staff lockout.

   It shows a lock and says nothing about how to open it.

     with a keyboard   hold Alt+Shift, type the first PIN, press Enter, let go.
                       A box for the second code appears.
     on a phone        hold the lock for 15 seconds, then swipe up (touch
                       only: a mouse holding the lock does nothing).
                       The box for the second code appears.

   The second code unlocks the owner's own account and goes to the staff
   console, where a bar on the Dashboard offers the one thing left to do:
   unlock everybody else. */
(async function boot() {
  const cfg = await loadConfig();
  if (!cfg.user || !cfg.user.lockedOwner) { location.href = '/'; return; }
  document.title = cfg.site.siteName;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/lock', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));

  const host = $('#lock');
  const HOLD_MS = 15000;
  let slip = null;        // earned by the first PIN
  let typed = '';         // digits typed while Alt+Shift are down
  let stage = 'lock';     // lock -> swipe (phone only) -> code -> staff

  const ring = el('i.lk-ring');
  const circle = el('button.lk-circle', { type: 'button', 'aria-label': 'Locked' }, ring, Icon('lock'));
  const wrong = () => { circle.classList.remove('no'); void circle.offsetWidth; circle.classList.add('no'); };

  /* ---------------------------- the second code ---------------------------- */
  function askCode(viaHold) {
    stage = 'code';
    const err = el('p.lk-err', { role: 'alert', hidden: true });
    const box = el('input.lk-code', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 12, 'aria-label': 'Code' });
    const go = el('button.btn-primary.lk-go', { type: 'submit' }, 'Unlock');
    fill(host, el('form.lk-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true;
      if (!box.value) return;
      go.disabled = true;
      try {
        await api.post('/api/lockdown/unlock', viaHold ? { hold: true, code: box.value } : { slip, code: box.value });
        unlocked();
      } catch (ex) {
        go.disabled = false; box.value = ''; box.focus();
        /* A slip is spent by one try: after a wrong code the first step has to be done again. */
        if (!viaHold && ex.status === 403) { slip = null; return showLock(); }
        err.textContent = ex.message; err.hidden = false;
      }
    } }, el('span.lk-small', {}, Icon('lock')), box, err, go));
    setTimeout(() => box.focus(), 30);
  }

  /* ---------------- unlocked: on to the staff console ----------------
     The owner is the owner again. The one thing left, unlocking everybody
     else, is a bar across the top of the Dashboard. */
  function unlocked() { stage = 'done'; location.href = '/staff#home'; }

  /* ------------------------------- the lock ------------------------------- */
  function showLock() {
    stage = 'lock'; typed = '';
    circle.classList.remove('holding', 'held');
    fill(host, circle);
  }

  /* with a keyboard: Alt+Shift held, digits, Enter, let go */
  document.addEventListener('keydown', async (e) => {
    if (stage !== 'lock' || !(e.altKey && e.shiftKey)) return;
    const d = /^(?:Digit|Numpad)(\d)$/.exec(e.code || '');
    if (d) { e.preventDefault(); typed = (typed + d[1]).slice(0, 12); return; }
    if (e.key === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      const pin = typed; typed = '';
      if (!pin) return;
      try { slip = (await api.post('/api/lockdown/pin', { pin })).slip; }
      catch (ex) { slip = null; if (ex.status === 429) toast(ex.message, 'bad'); else wrong(); }
      // Already let go by the time the answer came back: go on at once.
      if (slip && !held.alt && !held.shift && stage === 'lock') askCode(false);
    }
  });
  const held = { alt: false, shift: false };
  const track = (e) => { held.alt = e.altKey; held.shift = e.shiftKey; };
  document.addEventListener('keydown', track);
  document.addEventListener('keyup', (e) => {
    track(e);
    if (held.alt || held.shift) return;
    typed = '';
    if (slip && stage === 'lock') askCode(false);
  });
  window.addEventListener('blur', () => { held.alt = held.shift = false; typed = ''; });

  /* on a phone: hold the lock for 15 seconds, then swipe up */
  let timer = null;
  const letGo = () => { clearTimeout(timer); timer = null; if (stage === 'lock') circle.classList.remove('holding'); };
  /* Holding a finger down must do one thing here: count. No menu of any kind
     comes up on this page, the site's own or the phone's. */
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);
  circle.addEventListener('pointerdown', (e) => {
    /* Only a finger on a phone or tablet. A mouse (or a pen) holding the lock does nothing: a computer uses the keyboard. */
    if (stage !== 'lock' || e.pointerType !== 'touch') return;
    circle.classList.add('holding');
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null; stage = 'swipe';
      circle.classList.remove('holding'); circle.classList.add('held');
      fill(host, circle, el('div.lk-swipe', { 'aria-live': 'polite' }, Icon('chevron'), el('span', {}, 'Swipe up')));
    }, HOLD_MS);
  });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) circle.addEventListener(name, letGo);

  /* The swipe may carry straight on from the hold, without the finger lifting:
     where the finger is when the 15 seconds end is where the swipe starts. */
  let startY = null, lastY = null;
  document.addEventListener('touchmove', (e) => { lastY = e.touches[0].clientY; if (stage === 'swipe' && startY === null) startY = lastY; }, { passive: true });
  const down = (y) => { lastY = y; if (stage === 'swipe') startY = y; };
  const up = (y) => { if (stage === 'swipe' && startY !== null && startY - y > 70) askCode(true); startY = null; };
  document.addEventListener('touchstart', (e) => down(e.touches[0].clientY), { passive: true });
  document.addEventListener('touchend', (e) => up(e.changedTouches[0].clientY), { passive: true });

  showLock();
})();
