/* Scan to sign in: shared by the sign-in page and the password page. */
/* ------------------------------ scan to sign in ---------------------------
   An account has a sign-in barcode on its profile (top right → My profile). Reading it here does
   not sign anybody in: it asks, and a device already signed in to that
   account has to press Approve. This page then waits for the answer. */

function scanBox(title, ...kids) {
  const old = $('.scanback');
  if (old) old.remove();
  const back = el('div.modal-back.scanback', {}, el('div.modal', { role: 'dialog', 'aria-label': title }, el('h3', { text: title }), ...kids));
  document.body.append(back);
  return back;
}

async function askToSignIn(code) {
  let request;
  try { request = await api.post('/api/auth/scan', { code }); }
  catch (err) {
    const back = scanBox('That did not work', el('p', { text: err.message }),
      el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: () => back.remove() }, 'Close')));
    return;
  }
  /* Their own barcode with a PIN: type the four digits, and that is it. */
  if (request.pin) return askPin(request);
  let stopped = false;
  const status = el('p.scanstate', {}, el('span.typing-dots', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('span', {}, 'Waiting for approval…'));
  const back = scanBox(`Signing in as ${request.name}`,
    el('p', {}, 'On a device where you are already signed in, a box has appeared asking whether to let this one in. Press Approve there.'),
    status,
    el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => { stopped = true; back.remove(); } }, 'Cancel')));
  const finish = (text) => { stopped = true; fill(status, text); };

  const started = Date.now();
  while (!stopped) {
    await new Promise((r) => setTimeout(r, 2000));
    if (stopped) break;
    if (Date.now() - started > (request.seconds + 10) * 1000) { finish('Nobody answered in time. Scan the code again.'); break; }
    let out;
    try { out = await api.get(`/api/auth/scan/${request.id}?key=${encodeURIComponent(request.key)}`); } catch { continue; }
    if (out.status === 'approved') {
      Store.set('bell.level', (out.user && out.user.accessLevel) || 'staff');
      finish('Approved. Taking you in…');
      location.replace(ScanLogin.next());
      return;
    }
    if (out.status === 'denied') finish('That was denied on the other device.');
    else if (out.status === 'expired') finish('Nobody answered in time. Scan the code again.');
    else if (out.status === 'used') finish('That request was already used. Scan the code again.');
  }
}

function askPin(request) {
  const pin = el('input.scanpin', { type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 4, autocomplete: 'off', 'aria-label': 'Your 4-digit PIN', placeholder: '••••' });
  const note = el('p.scanstate', { role: 'alert' });
  const go = el('button.btn-primary', { type: 'submit' }, 'Sign In');
  const back = scanBox(`Signing in as ${request.name}`,
    el('p', {}, 'Type the 4-digit PIN for your barcode.'),
    el('form.scanpinform', { onsubmit: async (e) => {
      e.preventDefault();
      if (!/^\d{4}$/.test(pin.value)) { note.textContent = 'The PIN is four digits.'; return pin.focus(); }
      go.disabled = true; note.textContent = '';
      try {
        await api.post('/api/auth/scan/pin', { ticket: request.ticket, pin: pin.value });
        Store.set('bell.level', 'student');
        note.textContent = 'Signed in. Taking you in…';
        location.replace(ScanLogin.next());
      } catch (err) { go.disabled = false; note.textContent = err.message; pin.value = ''; pin.focus(); }
    } }, pin, note,
      el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'), go)));
  pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); });
  setTimeout(() => pin.focus(), 50);
}

/* Point the camera at a barcode. The browser's own barcode reader is used
   where it has one (Android phones, Chromebooks, Macs). Everywhere else --
   iPhones, Firefox, Windows -- the site loads a full reader of its own
   (ZXing, in public/js/vendor, fetched only when needed): every common kind,
   Code 39, Code 128, EAN/UPC, Codabar, ITF, QR, Data Matrix, PDF417 and more.
   The small Code 128 reader in barcode.js is the last resort. Either way what
   the barcode says can be typed in instead.

   scanCamera({ title, hint, typeLabel, placeholder, done }) -- done(code)
   gets what was read: the site's twenty digits, or any other barcode of six
   characters or more. */
/* The full reader, loaded once, the first time a browser without its own needs it. */
let zxingReady = null;
function loadZxing() {
  if (zxingReady) return zxingReady;
  zxingReady = new Promise((resolve) => {
    const ready = () => {
      try {
        window.ZXingWASM.prepareZXingModule({ overrides: { locateFile: (file, prefix) => (file.endsWith('.wasm') ? '/js/vendor/zxing_reader.wasm' : prefix + file) }, fireImmediately: true })
          .then(() => resolve(window.ZXingWASM), () => resolve(null));
      } catch { resolve(null); }
    };
    if (window.ZXingWASM) return ready();
    const tag = document.createElement('script');
    tag.src = '/js/vendor/zxing-reader.js'; tag.async = true;
    tag.onload = ready; tag.onerror = () => resolve(null);
    document.head.append(tag);
  });
  return zxingReady;
}

async function scanCamera({ title, hint, typeLabel, placeholder, done }) {
  let stream = null, alive = true;
  const stop = () => { alive = false; if (stream) stream.getTracks().forEach((t) => t.stop()); back.remove(); };
  const go = (code) => { stop(); done(code); };
  const usable = (v) => { const s = String(v || '').trim(); return /^\d{20}$/.test(s.replace(/[\s-]/g, '')) ? s.replace(/[\s-]/g, '') : s.length >= 6 && s.length <= 300 ? s : null; };
  const video = el('video.scanvideo', { playsinline: true, muted: true, autoplay: true });
  const note = el('p.scanstate', {}, 'Starting the camera…');
  const typed = el('input', { type: 'text', autocomplete: 'off', maxlength: 300, placeholder: placeholder || '', 'aria-label': typeLabel });
  const back = scanBox(title,
    el('div.scanframe', {}, video, el('i.scanline', { 'aria-hidden': 'true' })),
    note,
    el('form.scantype', { onsubmit: (e) => {
      e.preventDefault();
      const code = usable(typed.value);
      if (!code) { note.textContent = 'That is too short: a barcode here has at least 6 characters.'; return typed.focus(); }
      go(code);
    } }, el('label', {}, el('span', { text: typeLabel }), typed), el('button.btn-sm', { type: 'submit' }, 'Use This')),
    el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: stop }, 'Cancel')));

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    note.textContent = 'This browser will not let a page use the camera. Type it in instead.';
    back.querySelector('.scanframe').hidden = true;
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
    video.srcObject = stream;
    await video.play().catch(() => {});
    note.textContent = hint;
  } catch {
    note.textContent = 'The camera could not be used. Allow it for this site, or type it in instead.';
    back.querySelector('.scanframe').hidden = true;
    return;
  }

  let native = null;
  try {
    if (typeof window.BarcodeDetector === 'function') {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.length) native = new window.BarcodeDetector({ formats });
    }
  } catch { native = null; }
  /* No reader of the browser's own: load the full one. While it loads, the
     small Code 128 reader keeps looking, so the site's own barcode works at once. */
  let zx = null;
  if (!native) loadZxing().then((z) => { zx = z; if (!z && alive) note.textContent = `${hint} (Only the site's own barcode can be read here; for other kinds, type what is printed under it.)`; });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  /* The same thing has to be read twice in a row: one bad frame must not save a wrong barcode. */
  let lastSeen = null;

  while (alive) {
    await new Promise((r) => setTimeout(r, 180));
    if (!alive || video.readyState < 2 || !video.videoWidth) continue;
    let code = null;
    if (native) {
      try { code = (await native.detect(video)).map((f) => usable(f.rawValue)).find(Boolean) || null; } catch { code = null; }
    }
    if (!code && zx && ctx) {
      /* The whole picture, made smaller: big enough to read, quick to search. */
      const w = Math.min(960, video.videoWidth), h = Math.round(video.videoHeight * (w / video.videoWidth));
      canvas.width = w; canvas.height = h;
      try {
        ctx.drawImage(video, 0, 0, w, h);
        const found = await zx.readBarcodes(ctx.getImageData(0, 0, w, h), { tryHarder: true, maxNumberOfSymbols: 1 });
        code = found.filter((f) => f.isValid).map((f) => usable(f.text)).find(Boolean) || null;
      } catch { /* the next frame */ }
    }
    if (!code && ctx && window.Barcode) {
      // The middle band of the picture, where the frame on screen is.
      const w = Math.min(1280, video.videoWidth), scale = w / video.videoWidth;
      const h = Math.round(video.videoHeight * scale * 0.4);
      canvas.width = w; canvas.height = h;
      try {
        ctx.drawImage(video, 0, video.videoHeight * 0.3, video.videoWidth, video.videoHeight * 0.4, 0, 0, w, h);
        code = usable(Barcode.read(ctx.getImageData(0, 0, w, h)));
      } catch { /* a frame that could not be read; try the next */ }
    }
    if (code && code === lastSeen) return go(code);
    if (code) lastSeen = code;
  }
}
/* Scan to sign in: the site's barcode from a profile, or a barcode of your own saved there. */
const openScanner = () => scanCamera({
  title: 'Scan to sign in',
  hint: 'Hold your sign-in barcode, or your own saved barcode, inside the frame, level and filling most of it.',
  typeLabel: 'Or type what is under the barcode', placeholder: '0000 0000 0000 0000 0000',
  done: (code) => askToSignIn(code),
});
/* Read a barcode and hand it back (saving a barcode of your own). */
const captureCode = () => new Promise((resolve) => scanCamera({
  title: 'Show your barcode to the camera',
  hint: 'Hold your barcode inside the frame, level and filling most of it. It is saved as soon as it is read.',
  typeLabel: 'Or type what is printed under it', placeholder: '',
  done: resolve,
}));

window.ScanLogin = { open: openScanner, capture: captureCode, ask: askToSignIn, box: scanBox, next: () => '/' };
