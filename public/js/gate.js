/* ---------------------------------------------------------------------------
   The password door. One password, no username -- which one you type decides
   whether you come in as a student, an admin, or the owner.

   A notice shows the first time somebody opens the site on a device. Its
   Continue button counts down and stays disabled until it reaches zero.
--------------------------------------------------------------------------- */

const nextUrl = safeNext(new URLSearchParams(location.search).get('next'));

let config = null;

/* --------------------------------- the form ------------------------------- */

function showError(message) {
  const box = $('#err');
  box.textContent = message;
  box.hidden = false;
  $('#pw').select();
}

/* The password box stays dead until the notice has been read and dismissed. */
function lockForm(locked) {
  for (const node of [$('#pw'), $('#go'), $('#reveal'), $('#keep')]) {
    node.disabled = locked;
  }
  $('#form').setAttribute('aria-hidden', locked ? 'true' : 'false');
  $('#form').classList.toggle('locked', locked);
  const foot = $('#foot');
  if (foot) foot.classList.toggle('locked', locked);
}

function wireForm() {
  const form = $('#form');
  const pw = $('#pw');
  const go = $('#go');

  $('#reveal').addEventListener('click', () => {
    const showing = pw.type === 'text';
    pw.type = showing ? 'password' : 'text';
    $('#reveal').textContent = showing ? W('gate.show', 'Show password') : W('gate.hide', 'Hide password');
    pw.focus();
  });

  pw.addEventListener('input', () => { $('#err').hidden = true; });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pw.value) return;

    go.disabled = true;
    go.textContent = W('gate.checking', 'Checking…');
    try {
      const out = await api.post('/api/auth/access', { password: pw.value.trim(), remember: $('#keep').checked });
      Store.set('bell.level', out.user.accessLevel || '');
      /* replace(), not href: the password page should not be what Back returns
         to, and a page restored from the back-forward cache would still be
         showing "Checking…". */
      location.replace(nextUrl);
    } catch (err) {
      go.disabled = false;
      go.textContent = W('gate.enter', 'Enter');
      showError(err.message);
    }
  });
}

/* A student who made an account signs in with it here: username and password. */
function accountBox() {
  const err = el('p.scanstate', { role: 'alert', hidden: true });
  const form = el('form.acctgate', { onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    try {
      await api.post('/api/students/login', { username: e.target.username.value, password: e.target.password.value });
      location.replace(nextUrl);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  } },
    el('label.field', {}, el('span', {}, 'Username'), el('input', { name: 'username', autocomplete: 'username', maxlength: 40, required: true, autocapitalize: 'none', spellcheck: 'false' })),
    el('label.field', {}, el('span', {}, 'Password'), el('input', { name: 'password', type: 'password', autocomplete: 'current-password', maxlength: 200, required: true })),
    err,
    el('div.modal-foot', {}, el('button', { type: 'button', onclick: () => back.remove() }, 'Cancel'), el('button.btn-primary', { type: 'submit' }, 'Sign in')));
  const back = scanBox('Student account', el('p', {}, 'No account yet? Enter the site password first, then open Account to make one.'), form);
  setTimeout(() => form.username.focus(), 50);
}

ScanLogin.next = () => nextUrl;

/* ----------------------------------- boot --------------------------------- */

(async function boot() {
  try { config = await loadConfig(); }
  catch {
    config = { site: { schoolName: 'PSH', tagline: '' }, notice: { title: '', body: '', seconds: 0 } };
    showError('Could not reach the server. Check your connection.');
  }

  /* Already in, and not held at a door -- carry on. Somebody stopped at the
     construction page with a student session stays here, so they can type a
     staff password over the top of it. So does anybody who followed an
     "Enter another password" link (?switch). */
  const switching = new URLSearchParams(location.search).has('switch');
  if (config.user && !config.blocked && !switching) { location.replace(nextUrl); return; }

  $('#pw').placeholder = W('gate.placeholder', 'password');
  $('#go').textContent = W('gate.enter', 'Enter');
  $('#reveal').textContent = W('gate.show', 'Show password');
  $('#keeplabel').textContent = W('gate.keep', 'Keep me in on this device');

  $('#mark').textContent = config.site.schoolName || 'PSH';
  fitLine($('#mark'), 22, 640);
  $('#sub').textContent = config.site.tagline || 'Bell schedule';
  document.title = config.site.schoolName || 'PSH';

  const doc = config.notice && config.notice.docUrl;
  if (doc && /^https?:\/\//i.test(doc)) {
    fill($('#foot'), el('a.doclink', { href: doc, target: '_blank', rel: 'noopener noreferrer' },
      el('span', { text: config.notice.docLabel || 'Open the document' }),
      el('span.arrow', {}, '↗')));
  }

  wireForm();

  $('#form').after(el('button.scanbtn', { type: 'button', id: 'scan', onclick: openScanner }, Icon('barcode'), el('span', {}, 'Scan to sign in')),
    el('button.scanbtn', { type: 'button', id: 'acct', onclick: accountBox }, el('span', {}, 'Sign in with a student account')));

  const mustRead = !Notice.seen() && config.notice && (config.notice.body || config.notice.title);
  lockForm(mustRead);
  if (mustRead) await Notice.show(config.notice, { wait: true });
  lockForm(false);

  /* Arrived by scanning the code with the phone's own camera: ask straight away. */
  const scanned = new URLSearchParams(location.search).get('scan');
  if (scanned && /^\d{20}$/.test(scanned)) {
    history.replaceState(null, '', location.pathname);   // keep the code out of the address bar and history
    askToSignIn(scanned);
    return;
  }
  $('#pw').focus();
})();

/* Coming Back to this page out of the browser's page cache brings it back
   exactly as it was left -- button disabled, "Checking…" -- with no script run.
   Start it again instead. */
window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
