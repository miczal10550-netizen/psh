/* The one-time "set a recovery PIN" pop-up. Loaded by common.js only for a
   signed-in account that has not set one yet. Two steps: pick or generate a
   6-digit PIN, then a screen that shows it with a copy button and a reminder
   to save it, and the button that stores it. Pressing Close/Later after it is
   saved reloads so the pop-up does not come back. */
(() => {
  if (window.__pinSetupRan) return;
  window.__pinSetupRan = true;
  const el = window.el, api = window.api, toast = window.toast;
  if (!el || !api) return;

  let pin = '';
  const back = el('div.wn-back');
  const card = el('div.wn-card', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set a recovery PIN' });
  back.append(card);

  const later = () => { try { sessionStorage.setItem('bell.pin.later', '1'); } catch { /* fine */ } back.remove(); };

  const step1 = () => {
    const input = el('input.pin-in', { type: 'text', inputmode: 'numeric', maxlength: 6, pattern: '\\d{6}', placeholder: '6 digits', 'aria-label': 'Your 6-digit PIN', autocomplete: 'one-time-code' });
    input.value = pin;
    const errBox = el('p.pin-err', { role: 'alert', hidden: true });
    window.fill(card,
      el('h3.wn-title', {}, 'Set a recovery PIN'),
      el('p.wn-text', {}, 'This 6-digit PIN is how you reset your password if you ever forget it — no staff needed. Pick one you will remember, or generate one.'),
      el('div.pin-row', {},
        el('button.btn', { type: 'button', onclick: () => { input.value = String(Math.floor(100000 + Math.random() * 900000)); } }, 'Generate'),
        input),
      errBox,
      el('div.wn-foot', {},
        el('button.btn-quiet', { type: 'button', onclick: later }, 'Later'),
        el('button.btn-primary', { type: 'button', onclick: () => {
          if (!/^\d{6}$/.test(input.value.trim())) { errBox.textContent = 'A PIN is exactly 6 digits.'; errBox.hidden = false; return; }
          pin = input.value.trim(); step2();
        } }, 'Next')));
    setTimeout(() => input.focus(), 30);
  };

  const step2 = () => {
    const errBox = el('p.pin-err', { role: 'alert', hidden: true });
    const copyBtn = el('button.btn', { type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(pin); copyBtn.textContent = 'Copied'; setTimeout(() => { copyBtn.textContent = 'Copy PIN'; }, 1500); }
      catch { copyBtn.textContent = 'Copy failed'; }
    } }, 'Copy PIN');
    window.fill(card,
      el('h3.wn-title', {}, 'Save your PIN'),
      el('div.pin-show', {}, el('span.pin-digits', { text: pin }), copyBtn),
      el('p.wn-text', {}, 'Write this down or save it somewhere safe — a notes app like Google Keep is perfect. You will need it to reset your password, and staff cannot see it for you.'),
      el('p.pin-note', {}, 'You can change it any time in Account settings.'),
      errBox,
      el('div.wn-foot', {},
        el('button.btn-quiet', { type: 'button', onclick: () => step1() }, 'Back'),
        el('button.btn-primary', { type: 'button', onclick: async (e) => {
          e.target.disabled = true; e.target.textContent = 'Saving…';
          try {
            await api.put('/api/students/recovery-pin', { pin });
            toast('Recovery PIN saved.', 'good');
            back.remove();
          } catch (ex) { errBox.textContent = ex.message; errBox.hidden = false; e.target.disabled = false; e.target.textContent = 'Save my PIN'; }
        } }, 'Save my PIN')));
  };

  /* The page may have been open since before the PIN was set on another
     device, so its config is stale. Check with the server first: if a PIN is
     already set, never ask on this device again. */
  (async () => {
    try {
      const out = await api.get('/api/students/me');
      if (out && out.account && out.account.recoveryPinSet) { try { sessionStorage.setItem('bell.pin.later', '1'); } catch { /* fine */ } return; }
    } catch { /* if the check fails, fall through and still offer it */ }
    step1();
    document.body.append(back);
  })();
})();
