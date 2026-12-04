/* Account: a student's own account.

   Signed out: make an account, or sign in to one.
   Signed in:  name your classes (shown instead of "Block 1" everywhere),
               change the password, delete the account. */

(async function boot() {
  const cfg = await loadConfig();
  document.title = `Account · ${cfg.site.siteName}`;
  const withBar = () => { $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/signin', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements })); Notice.attach(cfg); };

  const pane = $('#pane');
  /* Where they were heading when the site sent them here first. */
  const wanted = new URLSearchParams(location.search).get('next');
  const nextUrl = wanted ? safeNext(wanted) : '/';
  /* Going on as a guest. If where they were heading needs an account (the
     Planner, for one), going there would only bring them straight back here,
     which looks like the button did nothing: so they go back to the page they
     came from instead, or to the countdown. */
  const NEEDS_ACCOUNT = /^\/(support|apps|list-updates|lock)(\/|\?|#|$)/;
  const guestTo = () => {
    if (!NEEDS_ACCOUNT.test(nextUrl)) return nextUrl;
    try {
      const ref = document.referrer ? new URL(document.referrer) : null;
      if (ref && ref.origin === location.origin && !ref.pathname.startsWith('/signin') && !NEEDS_ACCOUNT.test(ref.pathname)) return ref.pathname + ref.search;
    } catch { /* no usable referrer */ }
    return '/';
  };
  const asGuest = () => { document.cookie = 'bell_guest=2; path=/; max-age=31536000; samesite=lax'; location.href = guestTo(); };
  const field = (label, input, hint) => el('label.field', {}, el('span', {}, label), input, hint ? el('small.hint', {}, hint) : null);
  const say = (form, err) => { const box = form.querySelector('.acct-err'); box.textContent = err ? err.message : ''; box.hidden = !err; };
  const panel = (title, ...kids) => el('section.acct-panel', { dataset: { part: `acct-${title.toLowerCase().replace(/[^a-z]+/g, '-')}` } }, el('h2', {}, title), ...kids);

  /* Every block that appears on any kind of day, in order, once. */
  const blocks = [];
  for (const t of (cfg.templates || [])) for (const s of (t.segments || [])) {
    if ((Array.isArray(cfg.nameable) ? cfg.nameable.includes(s.short) : s.kind === 'class') && s.short && !blocks.some((b) => b.short === s.short)) blocks.push({ short: s.short, name: s.name });
  }
  blocks.sort((a, b) => String(a.short).localeCompare(String(b.short), undefined, { numeric: true }));

  let me = null, open = true, claim = false, ownerSetup = false, guests = true;
  try { const out = await api.get('/api/students/me'); me = out.account; open = out.open; claim = !!out.claim; ownerSetup = !!out.ownerSetup; guests = out.guests !== false; } catch { /* drawn as signed out */ }
  ScanLogin.next = () => nextUrl;

  function signedOut() {
    /* A page of its own: green, no menus, one thing to do. It opens on
       Sign in; "Sign up" swaps the form for the one that makes an account. */
    document.body.classList.add('welcome');
    $('#chrome').remove();
    const err = el('div.wel-err', { role: 'alert', hidden: true });
    const say = (e) => { err.textContent = e ? e.message : ''; err.hidden = !e; };
    const input = (name, type, placeholder, auto) => el('input', { name, type, placeholder, 'aria-label': placeholder, autocomplete: auto, maxlength: type === 'password' ? 200 : 20, required: true, autocapitalize: 'none', spellcheck: 'false' });
    const opt = (name, type, placeholder, auto, max) => el('input', { name, type, placeholder, 'aria-label': placeholder, autocomplete: auto, maxlength: max, spellcheck: 'false' });
    const card = el('div.wel-card');

    /* What a password needs. Nothing is shown until somebody tries to go on
       with a password that falls short; then the list appears in the red
       box, and each line is ticked the moment what it asks for is typed.
       The server checks the same four (src/routes/students.js). */
    const PW_NEEDS = [
      ['8 or more characters', (p) => p.length >= 8],
      ['A letter', (p) => /\p{L}/u.test(p)],
      ['A number', (p) => /\p{N}/u.test(p)],
      ['A special character, like ! ? # or @', (p) => /[^\p{L}\p{N}\s]/u.test(p)],
    ];
    const pwNeeds = (pw) => {
      const box = el('div.wel-need', { hidden: true, role: 'status', 'aria-live': 'polite' });
      const ok = () => PW_NEEDS.every(([, has]) => has(pw.value));
      const paint = () => {
        box.classList.toggle('done', ok());
        fill(box,
          el('b', {}, ok() ? 'Your password has everything it needs.' : 'Your password still needs:'),
          el('ul', {}, PW_NEEDS.map(([label, has]) => {
            const met = has(pw.value);
            return el(`li${met ? '.ok' : ''}`, {}, el('i', { 'aria-hidden': 'true' }), el('span', { text: label }), el('span.wel-sr', { text: met ? ' — done' : ' — missing' }));
          })));
      };
      pw.addEventListener('input', () => { if (!box.hidden) paint(); });
      return { box, ok, show() { box.hidden = false; paint(); if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest' }); pw.focus(); } };
    };

    const enter = () => {
      say(null);
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, 'Sign in'),
        el('form.wel-form', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say(null);
          if (!e.target.elements.username.value.trim() || !e.target.elements.password.value) return say({ message: 'Enter your username and password.' });
          try {
            const out = await api.post('/api/students/login', { username: e.target.elements.username.value, password: e.target.elements.password.value });
            if (out.change) return draw(() => choose(out.username, out.ticket));   // a temporary password: it is spent, now pick a real one
            Store.set('bell.had.account', '1');
            location.href = nextUrl;
          } catch (ex) { say(ex); }
        } },
          err,
          input('username', 'text', 'Username', 'username'),
          ...(() => {
            const pw = input('password', 'password', 'Password', 'current-password');
            return [pw, el('label.wel-show', {}, el('input', { type: 'checkbox', onchange: (e) => { pw.type = e.target.checked ? 'text' : 'password'; } }), el('span', {}, 'Show password'))];
          })(),
          el('button.wel-go', { type: 'submit' }, 'Sign in')),
        el('button.wel-alt.wel-scan', { type: 'button', onclick: () => ScanLogin.open() }, Icon('barcode'), el('span', {}, 'Scan to sign in')),
        el('div.wel-or', {}, el('span', {}, 'or')),
        open ? el('button.wel-alt', { type: 'button', onclick: () => draw(make) }, 'Sign up') : null,
        guests ? el('button.wel-alt', { type: 'button', onclick: asGuest }, 'Continue as guest') : null,
        el('p.wel-foot', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(forgot); } }, 'Forgot your login?')));
    };

    /* After a temporary password from staff: choose the real one, twice. */
    const choose = (username, ticket) => {
      say(null);
      const pw = input('password', 'password', 'New password', 'new-password'), again = input('again', 'password', 'New password again', 'new-password');
      const needs = pwNeeds(pw);
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, 'Choose a new password'),
        el('form.wel-form', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say(null);
          if (!pw.value) return say({ message: 'Choose a password.' });
          if (!needs.ok()) return needs.show();
          if (pw.value !== again.value) return say({ message: 'The two passwords are not the same.' });
          try { await api.post('/api/students/new-password', { username, ticket, password: pw.value }); location.href = nextUrl; }
          catch (ex) { say(ex); }
        } },
          err,
          el('p.wel-hint', {}, `Signed in as ${username} with a temporary password. It has now been used up and will not work again.`),
          pw, needs.box, again,
          el('label.wel-show', {}, el('input', { type: 'checkbox', onchange: (e) => { pw.type = again.type = e.target.checked ? 'text' : 'password'; } }), el('span', {}, 'Show password')),
          el('button.wel-go', { type: 'submit' }, 'Save and sign in')));
    };

    /* Forgot your login: three choices, then who you are. */
    const forgot = () => {
      say(null);
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, 'Forgot your login?'),
        el('button.wel-alt', { type: 'button', onclick: () => draw(passwordWays) }, 'I forgot my password'),
        el('button.wel-alt', { type: 'button', onclick: () => draw(() => recover('username')) }, 'I forgot my username'),
        el('p.wel-hint', {}, 'You can reset your password yourself: with a code sent to your email, or with your 6-digit recovery PIN.'),
        el('p.wel-foot', {},
          el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(() => recover('both')) } }, 'Ask staff instead'),
          ' · ',
          el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(enter); } }, 'Back to sign in')));
    };

    /* Forgot password: the ways to get back in. */
    const passwordWays = () => {
      say(null);
      const byMail = el('button.wel-alt', { type: 'button', onclick: () => draw(mailReset) }, 'Send a code to my email');
      const mailHint = el('p.wel-hint', {}, 'By email works if you added an email to your account. The code comes to that address.');
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, 'Reset your password'),
        byMail,
        el('button.wel-alt', { type: 'button', onclick: () => draw(pinReset) }, 'Use my 6-digit recovery PIN'),
        el('button.wel-alt', { type: 'button', onclick: () => draw(() => recover('both')) }, 'Ask staff'),
        mailHint,
        el('p.wel-foot', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(forgot); } }, 'Back')));
      /* Where the site has no email set up, that way is not offered. */
      api.get('/api/students/reset-email/ready').then((out) => { if (!out.ready) { byMail.remove(); mailHint.textContent = 'Use your recovery PIN if you set one. If not, ask staff: they check it is you and give you a temporary password.'; } }).catch(() => {});
    };

    /* Reset with a code by email: the email, then the code and the new password. */
    const mailReset = () => {
      say(null);
      const first = () => fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, 'Reset by email'),
        el('form.wel-form', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say(null);
          const email = e.target.elements.email.value.trim();
          if (!email) return say({ message: 'Type your email.' });
          const go = e.target.querySelector('.wel-go'); go.disabled = true;
          try { const out = await api.post('/api/students/reset-email/send', { email }); second(email, out.minutes || 15); }
          catch (ex) { say(ex); go.disabled = false; }
        } },
          err,
          el('p.wel-hint', {}, 'Type the email that is on your account and press Send. We email you a 6-digit code.'),
          opt('email', 'email', 'Email', 'email', 120),
          el('button.wel-go', { type: 'submit' }, 'Send')),
        el('p.wel-foot', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(passwordWays); } }, 'Back')));
      const second = (email, minutes) => {
        say(null);
        const pw = input('password', 'password', 'New password', 'new-password'), again = input('again', 'password', 'New password again', 'new-password');
        const needs = pwNeeds(pw);
        fill(card,
          el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
          el('p.wel-sub', {}, 'Type the code'),
          el('form.wel-form', { novalidate: true, onsubmit: async (e) => {
            e.preventDefault(); say(null);
            const f = e.target, code = f.elements.code.value.replace(/\s+/g, '');
            if (!/^\d{6}$/.test(code)) return say({ message: 'The code is 6 digits.' });
            if (!pw.value) return say({ message: 'Choose a new password.' });
            if (!needs.ok()) return needs.show();
            if (pw.value !== again.value) return say({ message: 'The two passwords are not the same.' });
            try {
              await api.post('/api/students/reset-email/confirm', { email, code, password: pw.value });
              draw(() => fill(card, el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }), el('p.wel-sub', {}, 'Password reset'),
                el('p.wel-note', {}, 'Your password has been changed. Sign in with your new one.'),
                el('button.wel-go', { type: 'button', onclick: () => draw(enter) }, 'Go to sign in')));
            } catch (ex) { say(ex); }
          } },
            err,
            el('p.wel-hint', { text: `If an account has ${email}, a 6-digit code is on its way there. It works for ${minutes} minutes. Look in spam too.` }),
            opt('code', 'text', '6-digit code from the email', 'one-time-code', 8),
            pw, needs.box, again,
            el('label.wel-show', {}, el('input', { type: 'checkbox', onchange: (e) => { pw.type = again.type = e.target.checked ? 'text' : 'password'; } }), el('span', {}, 'Show password')),
            el('button.wel-go', { type: 'submit' }, 'Reset password')),
          el('p.wel-foot', {},
            el('a', { href: '#', onclick: async (e) => { e.preventDefault(); say(null); try { await api.post('/api/students/reset-email/send', { email }); say({ message: 'A new code has been sent.' }); } catch (ex) { say(ex); } } }, 'Send a new code'),
            ' · ', el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(mailReset); } }, 'Use a different email')));
        const box = card.querySelector('input[name="code"]'); if (box) { box.inputMode = 'numeric'; box.focus(); }
      };
      first();
    };

    /* Reset the password with the recovery PIN: no staff needed. Username or
       email, the 6-digit PIN, then the new password. */
    const pinReset = () => {
      say(null);
      const pw = input('password', 'password', 'New password', 'new-password'), again = input('again', 'password', 'New password again', 'new-password');
      const needs = pwNeeds(pw);
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, 'Reset with your PIN'),
        el('form.wel-form', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say(null);
          const f = e.target;
          if (!f.elements.username.value.trim() && !f.elements.email.value.trim()) return say({ message: 'Put your username or your email.' });
          if (!/^\d{6}$/.test(f.elements.pin.value.trim())) return say({ message: 'Your recovery PIN is 6 digits.' });
          if (!pw.value) return say({ message: 'Choose a new password.' });
          if (!needs.ok()) return needs.show();
          if (pw.value !== again.value) return say({ message: 'The two passwords are not the same.' });
          try {
            await api.post('/api/students/reset-with-pin', { username: f.elements.username.value, email: f.elements.email.value, pin: f.elements.pin.value, password: pw.value });
            draw(() => fill(card, el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }), el('p.wel-sub', {}, 'Password reset'),
              el('p.wel-note', {}, 'Your password has been changed. Sign in with your new one.'),
              el('button.wel-go', { type: 'button', onclick: () => draw(enter) }, 'Go to sign in')));
          } catch (ex) { say(ex); }
        } },
          err,
          el('p.wel-hint', {}, 'Type your username or your email, your 6-digit recovery PIN, then a new password. You can change your PIN any time in Account settings.'),
          opt('username', 'text', 'Username', 'username', 40),
          opt('email', 'email', 'Email', 'email', 120),
          opt('pin', 'text', '6-digit recovery PIN', 'one-time-code', 6),
          pw, needs.box, again,
          el('label.wel-show', {}, el('input', { type: 'checkbox', onchange: (e) => { pw.type = again.type = e.target.checked ? 'text' : 'password'; } }), el('span', {}, 'Show password')),
          el('button.wel-go', { type: 'submit' }, 'Reset password')),
        el('p.wel-foot', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(forgot); } }, 'Back')));
    };
    /* Request sent: a conversation with the staff, on this screen. Staff ask
       what they need to, the person answers, and the temporary password
       arrives here. Staff are only ever shown as "Staff". "Back to sign in"
       ends it: the conversation is deleted. */
    let talkTimer = null;
    const talk = (req) => {
      say(null); clearInterval(talkTimer);
      let last = 0, gotCode = false, over = false;
      const log = el('div.wel-chat', { role: 'log', 'aria-live': 'polite' }, el('p.wel-chat-empty', {}, 'Waiting for a member of staff. Keep this page open: their messages appear here by themselves.'));
      const box = el('input', { type: 'text', maxlength: 500, placeholder: 'Write a message to staff', 'aria-label': 'Write a message to staff', autocomplete: 'off' });
      const add = (m) => {
        const empty = log.querySelector('.wel-chat-empty'); if (empty) empty.remove();
        log.append(el(`div.wel-msg${m.fromStaff ? '.staff' : '.me'}${m.code ? '.code' : ''}`, {},
          el('small', { text: m.fromStaff ? 'Staff' : 'You' }),
          el('p', { text: m.body }),
          m.code ? el('small.wel-msg-note', {}, 'It works once and for 5 minutes. Press Back to sign in and use it as your password.') : null));
        log.scrollTop = log.scrollHeight;
        if (m.code) gotCode = true;
      };
      const pull = async () => {
        if (over) return;
        try {
          const out = await api.get(`/api/students/recovery-chat/${req.id}?token=${encodeURIComponent(req.token)}&after=${last}`);
          for (const m of out.messages) { last = Math.max(last, m.id); add(m); }
        } catch (ex) {
          if (ex.status === 404 && !/No such endpoint/i.test(ex.message)) { over = true; clearInterval(talkTimer); Store.del('bell.recovery'); fill(log, el('p.wel-chat-empty', {}, 'This request is finished. If you still need help, send a new one.')); box.disabled = true; }
        }
      };
      const leave = async () => {
        over = true; clearInterval(talkTimer); Store.del('bell.recovery');
        try { await api.post(`/api/students/recovery-chat/${req.id}/done`, { token: req.token }); } catch { /* already gone */ }
        draw(enter);
      };
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, 'Request sent'),
        log,
        el('form.wel-chatbar', { onsubmit: async (e) => {
          e.preventDefault();
          const text = box.value.trim();
          if (!text || over) return;
          box.value = '';
          try { await api.post(`/api/students/recovery-chat/${req.id}`, { token: req.token, body: text }); await pull(); }
          catch (ex) { say(ex); box.value = text; }
        } }, box, el('button.wel-send', { type: 'submit' }, 'Send')),
        err,
        el('button.wel-go', { type: 'button', onclick: async () => {
          if (!gotCode && !over && !confirm('Staff have not sent your temporary password yet. Leaving ends this request. Leave anyway?')) return;
          leave();
        } }, 'Back to sign in'));
      pull();
      talkTimer = setInterval(pull, 2500);
    };

    const recover = (kind) => {
      say(null);
      const title = kind === 'username' ? 'Forgot username' : 'Ask staff for help';
      const done = (heading, ...kids) => fill(card, el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }), el('p.wel-sub', {}, heading), ...kids,
        el('button.wel-go', { type: 'button', onclick: () => draw(enter) }, 'Back to sign in'));
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, title),
        el('form.wel-form', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say(null);
          const f = e.target;
          try {
            const out = await api.post('/api/students/forgot', { kind, email: f.elements.email.value, username: f.elements.username ? f.elements.username.value : '' });
            if (out.username) done('Your username', el('p.wel-found', { text: out.username }), el('p.wel-note', {}, 'Write it down, then sign in with it.'));
            else if (!out.id || !out.token) done('Request sent', el('p.wel-note', {}, 'Your request has gone to the staff. Find a member of staff: once they have checked it is you, they give you a temporary password.'));   // an older server: no chat yet
            else { Store.set('bell.recovery', JSON.stringify({ id: out.id, token: out.token, kind })); return draw(() => talk({ id: out.id, token: out.token, kind })); }
            fitLine(card.querySelector('.wel-mark'), 22, 640);
          } catch (ex) { say(ex); }
        } },
          err,
          el('p.wel-hint', {}, kind === 'username'
            ? 'Type the email you signed up with and we will show your username.'
            : 'If you lost your recovery PIN too, send this to staff. Type your email, and your username if you remember it; they will check it is you and give you a temporary password.'),
          opt('email', 'email', 'Email', 'email', 120),
          kind !== 'username' ? opt('username', 'text', 'Username (if you remember it)', 'username', 40) : null,
          el('button.wel-go', { type: 'submit' }, kind === 'username' ? 'Find my username' : 'Send to staff')),
        el('p.wel-foot', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); draw(forgot); } }, 'Back')));
    };

    const make = () => {
      say(null);
      const pw = input('password', 'password', 'Password', 'new-password'), again = input('again', 'password', 'Confirm password', 'new-password');
      const emailInput = el('input', { name: 'email', type: 'email', placeholder: claim ? 'Email (optional)' : 'Email', 'aria-label': 'Email', autocomplete: 'email', maxlength: 120, spellcheck: 'false', autocapitalize: 'none', required: !claim });
      const needs = pwNeeds(pw);
      fill(card,
        el('h1.wel-mark', { text: cfg.site.schoolName || 'PSH' }),
        el('p.wel-sub', {}, claim ? 'Make your owner account' : 'Sign up'),
        el('form.wel-form', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say(null);
          const f = e.target;
          if (!claim && !emailInput.value.trim()) return say({ message: 'Enter your email.' });
          if (!f.elements.username.value.trim()) return say({ message: 'Choose a username.' });
          if (!f.elements.password.value) return say({ message: 'Choose a password.' });
          /* Short of what a password needs: the checklist comes up in red, and ticks itself off as they type. */
          if (!needs.ok()) return needs.show();
          if (f.elements.password.value !== f.elements.again.value) return say({ message: 'The two passwords are not the same.' });
          try { await api.post('/api/students/signup', { username: f.elements.username.value, password: f.elements.password.value, email: emailInput.value }); Store.set('bell.had.account', '1'); location.href = nextUrl === '/' ? '/signin' : nextUrl; }
          catch (ex) { say(ex); }
        } },
          err,
          emailInput,
          input('username', 'text', 'Username', 'username'),
          pw, needs.box, again,
          el('label.wel-show', {}, el('input', { type: 'checkbox', onchange: (e) => { pw.type = again.type = e.target.checked ? 'text' : 'password'; } }), el('span', {}, 'Show password')),
          el('button.wel-go', { type: 'submit' }, 'Create account')),
        claim ? el('p.wel-note', {}, 'Everybody signs in with an account now, you included. Pick a username and password: they become your owner login, with your roles and chat history kept. Your old staff password stops working as soon as you press Create account.')
          : null,
        claim ? null : el('div.wel-or', {}, el('span', {}, 'or')),
        claim ? null : el('button.wel-alt', { type: 'button', onclick: () => draw(enter) }, 'I already have an account'),
        claim ? el('a.wel-alt', { href: '/' }, 'Not now') : guests ? el('button.wel-alt', { type: 'button', onclick: asGuest }, 'Continue as guest') : null);
    };

    $('main').replaceWith(el('main.wel', {}, card));
    const draw = (fn) => { fn(); fitLine(card.querySelector('.wel-mark'), 22, 640); };
    /* A request that was sent from this browser and is still open: back to its conversation. */
    let waiting = null;
    try { waiting = JSON.parse(Store.get('bell.recovery', '') || 'null'); } catch { /* none */ }
    if (claim || (new URLSearchParams(location.search).has('signup') && open)) draw(make);
    else if (waiting && waiting.id && waiting.token) draw(() => talk(waiting));
    /* Sign-up comes first. Only a browser that has signed in to an account
       before opens on Sign in, because that is what its owner is here to do. */
    else if (open && Store.get('bell.had.account', '') !== '1') draw(make);
    else draw(enter);
  }

  function signedIn() {
    withBar();
    fill($('#head'), el('h1', {}, 'Account'), el('p', {}, `Signed in as ${me.username}.`));

    /* ------------------------------ my classes ------------------------------ */
    const inputs = new Map();
    const state = el('span.acct-state', { 'aria-live': 'polite' });
    const rows = blocks.map((b) => {
      const input = el('input', { type: 'text', maxlength: 40, value: me.classes[b.short] || '', placeholder: b.name, 'aria-label': `Your class in ${b.name}`, oninput: () => { state.textContent = 'Not saved yet'; } });
      inputs.set(b.short, input);
      return el('label.acct-class', {}, el('span', { text: b.name }), input);
    });
    const classes = el('form.acct-form', { onsubmit: async (e) => {
      e.preventDefault();
      const out = {};
      for (const [short, input] of inputs) if (input.value.trim()) out[short] = input.value.trim();
      try {
        me.classes = (await api.put('/api/students/classes', { classes: out })).classes;
        Store.set('bell.classes', JSON.stringify(me.classes));
        state.textContent = 'Saved. The countdown and schedule now show these names.';
      } catch (err) { state.textContent = err.message; }
    } },
      el('p.acct-note', {}, 'Type what you have in each block. Leave one empty to keep its usual name.'),
      el('div.acct-classes', {}, rows.length ? rows : el('p', {}, 'The schedule has no blocks yet.')),
      el('div.acct-row', {}, el('button.btn-primary', { type: 'submit' }, 'Save classes'), state));

    /* ------------------------------- password ------------------------------- */
    const pw = el('form.acct-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); say(pw, null);
      const f = e.target;
      if (f.elements.next.value !== f.elements.again.value) return say(pw, { message: 'The two new passwords are not the same.' });
      try {
        const out = await api.put('/api/students/password', { current: f.elements.current.value, next: f.elements.next.value, signOutOthers: !!(f.elements.others && f.elements.others.checked) });
        f.reset(); toast(out.signedOut ? `Password changed. ${out.signedOut} other device${out.signedOut === 1 ? ' was' : 's were'} signed out.` : 'Password changed. Your other devices stay signed in.', 'good');
      } catch (err) { say(pw, err); }
    } },
      field('Current password', el('input', { name: 'current', type: 'password', autocomplete: 'current-password', maxlength: 200, required: true })),
      field('New password', el('input', { name: 'next', type: 'password', autocomplete: 'new-password', maxlength: 200, required: true }), '8 or more characters, with a letter, a number and a special character.'),
      field('New password again', el('input', { name: 'again', type: 'password', autocomplete: 'new-password', maxlength: 200, required: true })),
      el('label.check', {}, el('input', { type: 'checkbox', name: 'others' }), el('span', {}, 'Also sign out my other devices')),
      el('p.acct-err', { role: 'alert', hidden: true }),
      el('button', { type: 'submit' }, 'Change password'));

    const dErr = el('p.acct-err', { role: 'alert', hidden: true });
    const details = el('form.acct-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); dErr.hidden = true;
      const f = e.target;
      try { await api.put('/api/students/details', { email: f.elements.email.value }); toast('Saved.', 'good'); }
      catch (err) { dErr.textContent = err.message; dErr.hidden = false; }
    } },
      el('p.acct-note', {}, 'Used so staff can confirm it is you for support, and to find your username if you forget it.'),
      field('Email', el('input', { name: 'email', type: 'email', maxlength: 120, value: me.email || '', autocomplete: 'email' })),
      dErr,
      el('button', { type: 'submit' }, 'Save'));

    /* ---------------------------- recovery PIN ---------------------------- */
    const pErr = el('p.acct-err', { role: 'alert', hidden: true });
    const pinState = el('p.acct-note', { text: me.recoveryPinSet ? 'A recovery PIN is set. You can change it below.' : 'No recovery PIN set yet. Set one so you can reset your own password.' });
    const pinInput = el('input', { name: 'pin', type: 'text', inputmode: 'numeric', maxlength: 6, pattern: '\\d{6}', placeholder: '6 digits', autocomplete: 'one-time-code' });
    const pinForm = el('form.acct-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); pErr.hidden = true;
      if (!/^\d{6}$/.test(pinInput.value.trim())) { pErr.textContent = 'A recovery PIN is exactly 6 digits.'; pErr.hidden = false; return; }
      try { await api.put('/api/students/recovery-pin', { pin: pinInput.value.trim() }); me.recoveryPinSet = true; pinState.textContent = 'A recovery PIN is set. You can change it below.'; pinInput.value = ''; toast('Recovery PIN saved. Keep it somewhere safe.', 'good'); }
      catch (err) { pErr.textContent = err.message; pErr.hidden = false; }
    } },
      pinState,
      el('div.acct-row', {},
        el('button.btn', { type: 'button', onclick: () => { pinInput.value = String(Math.floor(100000 + Math.random() * 900000)); } }, 'Generate'),
        el('span.acct-note', {}, 'or type your own')),
      field('Recovery PIN', pinInput, 'You will type this to reset a forgotten password. Save it somewhere safe, like a notes app — staff cannot see it.'),
      pErr,
      el('button', { type: 'submit' }, me.recoveryPinSet ? 'Change PIN' : 'Set PIN'));

    const signOut = async () => { try { await api.post('/api/auth/logout'); } catch { /* going anyway */ } Store.del('bell.classes'); location.href = '/'; };
    const remove = async () => {
      const password = prompt('This deletes your account and your class names for good. Type your password to confirm.');
      if (!password) return;
      try { await api.post('/api/students/delete', { password }); Store.del('bell.classes'); location.href = '/'; }
      catch (err) { toast(err.message, 'bad'); }
    };

    fill(pane,
      panel('My classes', classes),
      el('div.acct-two', {},
        panel('Email', details),
        panel('Recovery PIN', pinForm),
        panel('Change password', pw),
        panel('This account', el('div.acct-form', {},
          el('p.acct-note', {}, 'The site keeps your username, your email, and scrambled copies of your password and recovery PIN that nobody can read. Your grades, planner and class names are encrypted so only you can open them — staff cannot. If you forget both your password and your PIN, they cannot be recovered.'),
          el('div.acct-row', {}, el('button', { type: 'button', onclick: signOut }, 'Sign out'), el('button.btn-danger', { type: 'button', onclick: remove }, 'Delete my account'))))));
  }

  if (me) signedIn(); else signedOut();
})();
