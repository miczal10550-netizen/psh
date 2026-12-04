/* Staff -> Student accounts.

   The accounts students made for themselves. Staff can give one a new
   password (shown once, to pass on), switch it off, or delete it. Nobody can
   read a student's password: only a scrambled copy is kept. */
(() => {
  const { el, fill, api, toast, confirmBox, ago, $$ } = window.UI;

  /* Right-click on an account's card. Set up once; `live` is the page that is open now. */
  let live = null;
  Menu.onContext((target) => {
    const card = target.closest('#view[data-view="students"] .acct-card');
    if (!card || !live) return null;
    const a = live.accounts().find((x) => String(x.id) === card.dataset.id);
    if (!a) return null;
    return [
      { label: 'Open Account', onClick: () => live.open(a) },
      { label: 'Copy Username', onClick: () => Menu.copy(a.username) },
      a.email ? { label: 'Copy Email', onClick: () => Menu.copy(a.email) } : null,
      'sep',
      !a.staffId && !a.disabled && Staff.can('staff.manage') ? { label: 'Make Staff', onClick: () => { Staff.pendingRoleFor = a.id; location.hash = 'team'; } } : null,
      a.staffId && Staff.can('staff.manage') ? { label: 'Manage Roles', onClick: () => { Staff.pendingPerson = a.staffId; location.hash = 'team'; } } : null,
    ];
  });

  Staff.register({
    id: 'students', label: 'Accounts', group: 'Team', perm: ['passwords.manage', 'accounts.rename', 'accounts.disable', 'accounts.delete'],
    async render(host) {
      const body = el('div.view-body');
      let filter = '';
      /* A temporary password: five minutes, one use. Shown with a countdown. */
      const tempPassword = async (accountId, username, after) => {
        if (!(await confirmBox({ title: `Temporary password for ${username}?`, body: 'Only do this once you are sure it is really them. It works once and for 5 minutes. When they sign in with it they are asked to choose a new password; until then their old one still works.', confirmLabel: 'Make a temporary password' }))) return;
        try {
          const out = await api.post(`/api/students/${accountId}/reset`);
          if (after) await after();
          const left = el('p.stu-left');
          const tick = () => { const s = Math.max(0, Math.round((new Date(out.expiresAt) - Date.now()) / 1000)); left.textContent = s ? `Runs out in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'This password has run out. Make another.'; left.classList.toggle('gone', !s); };
          tick(); const timer = setInterval(tick, 1000);
          await Staff.dialog({ title: `Temporary password for ${username}`, body: `Give this to them now. They sign in with the username ${username} and this password, then choose a new password. It works once.`, saveLabel: 'Done',
            fields: [el('input.stu-pass', { type: 'text', readonly: true, value: out.password, onfocus: (e) => e.target.select() }), left], onSave: async () => true });
          clearInterval(timer);
          draw();
        } catch (err) { toast(err.message, 'bad'); }
      };
      /* A critical action: a confirmation box that also asks for the owner's password. */
      const critical = async ({ title, body, label, danger, run, done }) => {
        const out = await Staff.dialog({ title, body, saveLabel: label, danger,
          fields: [el('label.field', { 'data-field': 'password' }, el('span', {}, 'Your password'), el('input', { type: 'password', name: 'password', autocomplete: 'current-password', maxlength: 200, required: true }))],
          onSave: (form) => run(form.elements.password.value) });
        if (!out) return;
        toast(typeof done === 'function' ? done(out) : done, 'good');
        draw();
      };
      /* Advanced options: the two critical switches, in a popup. Each one
         still asks "are you sure" and for the owner's password. */
      const openAdvanced = () => {
        $$('.adv-back').forEach((n) => n.remove());
        const close = () => back.remove();
        const back = el('div.modal-back.adv-back', { onclick: (e) => { if (e.target === back) close(); } },
          el('div.modal.acct-pop', { role: 'dialog', 'aria-label': 'Advanced options' },
            el('button.pf-x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
            el('h3', {}, 'Advanced options'),
            el('p.adv-note', {}, 'These affect everybody on the site. Each one asks you to confirm with your password.'),
            el('div.crit', {},
            el('div.crit-row', {},
              el('div', {}, el('b', {}, data.loginsDisabled ? 'Login is disabled' : 'Disable login'),
                el('small', {}, data.loginsDisabled ? 'Nobody but you can sign in or sign up right now. People already signed in stay in.' : 'Stops everybody but you from signing in or signing up. People already signed in stay in until they are signed out.')),
              el(`button${data.loginsDisabled ? '.btn-primary' : '.btn-danger'}`, { type: 'button', onclick: () => critical({
                title: data.loginsDisabled ? 'Turn login back on?' : 'Disable login for everybody?',
                body: data.loginsDisabled ? 'Everybody will be able to sign in and sign up again.' : 'Nobody but you will be able to sign in or sign up until you turn it back on. Type your password to confirm.',
                label: data.loginsDisabled ? 'Enable login' : 'Disable login', danger: !data.loginsDisabled,
                run: (password) => api.put('/api/students/logins', { disabled: !data.loginsDisabled, password }),
                done: data.loginsDisabled ? 'Login is back on.' : 'Login is disabled for everybody but you.' }) }, data.loginsDisabled ? 'Enable login' : 'Disable login')),
            /* The emergency lockout: every member of staff, the owner too, loses
               staff access at once. It is undone from the lock page. */
            el('div.crit-row', {},
              el('div', {}, el('b', {}, 'Emergency Staff Lockout'),
                el('small', {}, 'Locks every member of staff out at once, you included: everybody becomes an ordinary account with no roles until it is lifted. You unlock yourself from the lock tab with your two codes, then unlock everybody else.')),
              el('button.btn-danger', { type: 'button', onclick: async () => {
                if (!(await confirmBox({ title: 'Lock all staff out now?', body: 'Every member of staff, you included, loses staff access straight away. You will be left with the student pages and a lock tab. Make sure you know both of your lockout codes before you go on.', confirmLabel: 'Lock All Staff', danger: true }))) return;
                try { await api.post('/api/lockdown/start'); location.href = '/lock'; } catch (err) { toast(err.message, 'bad'); }
              } }, 'Lock All Staff')),
            el('div.crit-row', {},
              el('div', {}, el('b', {}, 'Lockout Codes'),
                el('small', {}, 'The two codes that undo a lockout: the first PIN (typed while holding Alt+Shift on the lock page) and the second code (typed after it, or after the hold and swipe on a phone). 4 to 12 digits each.')),
              el('button', { type: 'button', onclick: async () => {
                const out = await Staff.dialog({ title: 'Change the lockout codes', body: 'Leave a box empty to keep that code as it is. Nobody can read the codes back afterwards, so remember them.', saveLabel: 'Save Codes',
                  fields: [
                    el('label.field', { 'data-field': 'pin1' }, el('span', {}, 'First PIN (with Alt+Shift)'), el('input', { type: 'password', name: 'pin1', inputmode: 'numeric', maxlength: 12, autocomplete: 'off' })),
                    el('label.field', { 'data-field': 'pin2' }, el('span', {}, 'Second code'), el('input', { type: 'password', name: 'pin2', inputmode: 'numeric', maxlength: 12, autocomplete: 'off' })),
                    el('label.field', { 'data-field': 'password' }, el('span', {}, 'Your password'), el('input', { type: 'password', name: 'password', autocomplete: 'current-password', maxlength: 200, required: true })),
                  ],
                  onSave: (form) => api.put('/api/lockdown/pins', { pin1: form.elements.pin1.value, pin2: form.elements.pin2.value, password: form.elements.password.value }) });
                if (out) toast('Lockout codes changed.', 'good');
              } }, 'Change Codes')),
            el('div.crit-row', {},
              el('div', {}, el('b', {}, 'Sign everyone out'), el('small', {}, 'Signs out every device on the site except this one. They can sign in again unless login is disabled.')),
              el('button.btn-danger', { type: 'button', onclick: () => critical({
                title: 'Sign everyone out?', body: 'Every device except this one is signed out straight away, staff included. Type your password to confirm.',
                label: 'Sign everyone out', danger: true,
                run: (password) => api.post('/api/students/signout-all', { password }),
                done: (out) => `Signed out ${out.signedOut} device${out.signedOut === 1 ? '' : 's'}.` }) }, 'Sign everyone out')))));
        back.addEventListener('click', (e) => { if (e.target.closest('.crit-row button')) close(); });
        document.body.append(back);
      };
      /* The page is built once (see the bottom of this function) and then only
         its parts are redrawn: the forgotten logins, the numbers, the cards.
         So the search box keeps what was typed and where the cursor is when
         the list updates itself underneath it. */
      const draw = async () => {
        data = await api.get('/api/students');
        paintRecovery(); paint();
      };
      const act = async (fn, done) => { try { await fn(); if (done) toast(done, 'good'); draw(); } catch (err) { toast(err.message, 'bad'); } };
      const recHost = el('div.rec-host');
      const paintRecovery = () => fill(recHost,
        data.recovery.length ? Staff.panel(`Forgotten logins (${data.recovery.length})`, el('div.panel-body', {},
          el('p', {}, 'People who say they forgot their password, or both. Open the chat to ask them whatever you need to be sure it is really them, then send the code: a temporary password that works once, for 5 minutes. They never see your name.'),
          el('div.stu-list', {}, data.recovery.map((q) => el(`div.stu-row${!q.seen || q.waiting ? '.fresh' : ''}`, {},
            el('div.stu-who', {},
              el('b', {}, q.username || q.email || 'Somebody', !q.seen ? el('i.stu-new', {}, 'New') : q.waiting ? el('i.stu-new', { text: String(q.waiting) }) : null),
              el('small', { text: `${q.email}${q.username ? ` · says their username is ${q.username}` : ''} · forgot ${q.kind === 'both' ? 'username and password' : 'password'} · ${ago(q.createdAt)}` }),
              el('small', { text: q.account ? (q.matched === 'username' ? `Probably the account ${q.account}: the username matches` : q.matched === 'email' ? `Probably the account ${q.account}: the email matches` : `Matches the account ${q.account}`) : 'Matches no account: nothing they typed is what any account has saved' })),
            el('div.stu-acts', {},
              el('button.btn-sm.btn-primary', { type: 'button', onclick: () => openRecovery(q) }, q.waiting ? `Open chat (${q.waiting})` : 'Open chat'),
              el('button.btn-sm', { type: 'button', onclick: () => act(() => api.del(`/api/students/recovery/${q.id}`), 'Removed.') }, 'Dismiss'))))))) : null);

      /* One card per account, like the list on Add and manage staff: picture,
         name, a line under it. Pressing one opens it in a popup with its
         details and buttons. */
      /* The conversation with somebody who forgot their login. Staff ask
         questions, the person answers, and "Send code" puts a temporary
         password into the conversation for them. It refreshes by itself. */
      function openRecovery(q) {
        $$('.rec-back').forEach((n) => n.remove());
        let last = 0, timer = null, chosen = q.accountId ? { id: q.accountId, username: q.account } : null;
        const close = () => { clearInterval(timer); back.remove(); draw().catch(() => {}); };
        const log = el('div.rec-log', { role: 'log' }, el('p.rec-empty', {}, 'Nothing said yet. Ask them something only the real person would know.'));
        const box = el('input', { type: 'text', maxlength: 500, placeholder: 'Write to them', 'aria-label': 'Write to them', autocomplete: 'off' });
        const add = (m) => {
          const empty = log.querySelector('.rec-empty'); if (empty) empty.remove();
          log.append(el(`div.rec-msg${m.fromStaff ? '.staff' : '.them'}${m.code ? '.code' : ''}`, {},
            el('small', { text: m.fromStaff ? `${m.staffName || 'Staff'} (shown to them as “Staff”)` : (q.username || q.email || 'Them') }),
            el('p', { text: m.code ? 'A temporary password was sent. It works once, for 5 minutes.' : m.body })));
          log.scrollTop = log.scrollHeight;
        };
        const pull = async () => {
          try { const out = await api.get(`/api/students/recovery/${q.id}/messages?after=${last}`); for (const m of out.messages) { last = Math.max(last, m.id); add(m); } }
          catch (err) {
            if (err.status !== 404) return;
            clearInterval(timer); box.disabled = true; sendCode.disabled = true;
            /* Two different things answer 404: the request really has ended,
               or the server is older than this page and has no chat at all. */
            fill(log, el('p.rec-empty', {}, /No such endpoint/i.test(err.message)
              ? 'The server needs a restart before this chat can work: its code was updated after it started. Restart it (Staff → Server), then open this again.'
              : 'This request has ended: they went back to sign in, chose a new password, or it was dismissed. What was said is in Logs.'));
          }
        };
        const who = el('div.rec-account');
        const paintWho = () => fill(who, chosen
          ? [el('span', {}, 'Account: ', el('b', { text: `@${chosen.username}` }), q.accountId === chosen.id && q.matched && q.matched !== 'all' ? el('small', { text: ` (matched by ${q.matched} only: check with them)` }) : null), el('button.btn-sm.btn-quiet', { type: 'button', onclick: () => { chosen = null; paintWho(); } }, 'Change')]
          : [el('span', {}, 'Which account is this? '),
             el('select', { 'aria-label': 'Which account is this', onchange: (e) => { const a = data.accounts.find((x) => String(x.id) === e.target.value); chosen = a ? { id: a.id, username: a.username } : null; paintWho(); } },
               el('option', { value: '' }, 'Choose an account…'), data.accounts.filter((a) => !a.disabled).map((a) => el('option', { value: a.id }, `${a.username}${a.email ? ` — ${a.email}` : ''}`)))]);
        const sendCode = el('button.btn-primary', { type: 'button', onclick: async () => {
          if (!chosen) return toast('Choose which account this is first.', 'bad');
          if (!(await confirmBox({ title: `Send a temporary password for ${chosen.username}?`, body: 'Only once you are sure it is really them. It appears on their screen, works once and lasts 5 minutes; they then choose a new password.', confirmLabel: 'Send code' }))) return;
          try { await api.post(`/api/students/recovery/${q.id}/code`, { accountId: chosen.id }); await pull(); toast('Sent. It is on their screen now.', 'good'); }
          catch (err) { toast(err.message, 'bad'); }
        } }, 'Send code');
        const back = el('div.modal-back.rec-back', { onclick: (e) => { if (e.target === back) close(); } },
          el('div.modal.rec', { role: 'dialog', 'aria-label': 'Forgotten login' },
            el('button.pf-x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
            el('h3', {}, q.username || q.email || 'Forgotten login'),
            el('p.rec-sub', { text: `${q.email}${q.username ? ` · says their username is ${q.username}` : ''} · forgot ${q.kind === 'both' ? 'username and password' : 'password'}` }),
            who, log,
            el('form.rec-bar', { onsubmit: async (e) => {
              e.preventDefault();
              const text = box.value.trim(); if (!text) return;
              box.value = '';
              try { await api.post(`/api/students/recovery/${q.id}/messages`, { body: text }); await pull(); } catch (err) { toast(err.message, 'bad'); box.value = text; }
            } }, box, el('button', { type: 'submit' }, 'Send')),
            el('div.rec-foot', {}, el('span', {}, 'They see you as “Staff”, never by name.'), sendCode)));
        paintWho();
        document.body.append(back);
        pull(); timer = setInterval(pull, 2500);
        setTimeout(() => { if (window.innerWidth > 780) box.focus(); }, 40);
      }

      /* Everything here keeps itself current: a new account, a rename, a role
         given or taken, a picture, an account switched off, a forgotten-login
         request or a new message in one. The page asks the server for a short
         stamp of all that every few seconds and fetches the list again only
         when the stamp is different. Nothing is redrawn under an open popup;
         it catches up the moment the popup closes. */
      let seenStamp = null, plain = false;
      const watch = setInterval(async () => {
        if (document.hidden || Staff.current !== 'students' || document.querySelector('.modal-back')) return;
        try {
          if (!plain) {
            let now;
            try { now = (await api.get('/api/students/stamp')).stamp; }
            catch (err) { if (err.status === 404) plain = true; return; }   // a server from before the stamp: compare the lists instead
            if (now === seenStamp) return;
            seenStamp = now;   // the first answer counts as a change too: nothing made while the page was loading is missed
            await draw();
          } else {
            const fresh = await api.get('/api/students');
            const key = (d) => JSON.stringify([d.recovery.map((q) => [q.id, q.seen, q.waiting, q.account]), d.accounts.map((a) => [a.id, a.username, a.email, a.disabled, a.staffId, a.staffName, a.avatar, a.color, a.roles]), d.loginsDisabled]);
            if (key(fresh) !== key(data)) { data = fresh; paintRecovery(); paint(); }
          }
        } catch { /* next time */ }
      }, 3000);
      Staff.onLeave(() => clearInterval(watch));

      const list = el('div.acct-grid');
      let data = { accounts: [], recovery: [], open: true };
      const nameOf = (a) => a.staffName || a.username;

      /* Which accounts are shown: everybody, only staff, only students, or
         only the ones switched off. Each button carries its own number. */
      let kind = 'all';
      const KINDS = [['all', 'All', () => true], ['staff', 'Staff', (a) => !!a.staffId], ['students', 'Students', (a) => !a.staffId], ['off', 'Switched off', (a) => a.disabled]];
      const total = el('span.count-pill', { title: 'Accounts in all', text: '0' });
      const shownNote = el('span.acct-shown');
      const seg = el('div.seg', { role: 'tablist', 'aria-label': 'Which accounts to show' });
      const advFlag = el('i.adv-flag', { hidden: true }, 'Login is disabled');
      /* How the list is arranged: this device's choice, kept between visits. */
      const SORTS = [
        ['name', 'Name A–Z', (a, b) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' })],
        ['name-z', 'Name Z–A', (a, b) => b.username.localeCompare(a.username, undefined, { sensitivity: 'base' })],
        ['new', 'Newest accounts', (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))],
        ['old', 'Oldest accounts', (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))],
        ['seen', 'Last signed in', (a, b) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || ''))],
        ['never', 'Longest away', (a, b) => String(a.lastSeenAt || '').localeCompare(String(b.lastSeenAt || ''))],
        ['role', 'Role, highest first', (a, b) => Math.max(0, ...b.roles.map((r) => r.rank || 0)) - Math.max(0, ...a.roles.map((r) => r.rank || 0)) || (b.locked ? 1 : 0) - (a.locked ? 1 : 0)],
        ['email', 'No email first', (a, b) => (a.email ? 1 : 0) - (b.email ? 1 : 0)],
      ];
      let sort = Store.get('bell.staff.acct.sort', 'name');
      if (!SORTS.some(([k]) => k === sort)) sort = 'name';
      const sortSel = el('select.acct-sort', { 'aria-label': 'Arrange the list' }, SORTS.map(([k, label]) => el('option', { value: k, selected: k === sort }, label)));
      sortSel.onchange = () => { sort = sortSel.value; Store.set('bell.staff.acct.sort', sort); paint(); };
      const paint = () => {
        const match = (a) => `${a.username} ${a.email} ${a.staffName || ''}`.toLowerCase().includes(filter);
        const pick = KINDS.find(([id]) => id === kind)[2];
        const by = SORTS.find(([k]) => k === sort)[2];
        const shown = data.accounts.filter((a) => pick(a) && match(a)).sort((a, b) => by(a, b) || a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }));
        /* Arranged by a date: the card says that date. */
        const when = (a) => (sort === 'new' || sort === 'old' ? `made ${ago(a.createdAt)}` : sort === 'seen' || sort === 'never' ? (a.lastSeenAt ? `signed in ${ago(a.lastSeenAt)}` : 'never signed in') : '');
        total.textContent = String(data.accounts.length);
        shownNote.textContent = shown.length === data.accounts.length ? '' : `Showing ${shown.length} of ${data.accounts.length}`;
        advFlag.hidden = !data.loginsDisabled;
        fill(seg, KINDS.map(([id, label, test]) => el('button', { type: 'button', role: 'tab', 'aria-selected': kind === id ? 'true' : 'false', onclick: () => { kind = id; paint(); } },
          label, el('span.count', { text: String(data.accounts.filter(test).length) }))));
        fill(list, shown.length ? shown.map((a) => el(`button.acct-card${a.disabled ? '.off' : ''}`, { type: 'button', title: 'Open this account', dataset: { id: a.id }, onclick: () => openAccount(a) },
          avatarNode(nameOf(a), a.color, a.avatar, 'lg'),
          el('span.acct-card-name', {}, roleName(`@${a.username}`, a.color)),
          el('span.acct-card-user', { text: a.email || 'no email yet' }),
          el('span.acct-card-role', { text: a.roles.length ? a.roles.map((r) => r.name).join(', ') : 'Student' }),
          when(a) ? el('span.acct-card-when', { text: when(a) }) : null,
          a.disabled ? el('span.acct-card-off', {}, 'Switched off') : null))
          : el('div.empty', {}, !data.accounts.length ? 'Nobody has made an account yet.' : filter ? 'Nobody matches that.' : 'No accounts of this kind.'));
      };

      live = { accounts: () => data.accounts, open: (a) => openAccount(a), reset: (a) => tempPassword(a.id, a.username) };

      function openAccount(a) {
        $$('.acct-pop-back').forEach((n) => n.remove());
        const close = () => back.remove();
        const act = async (fn, done) => { try { await fn(); close(); if (done) toast(done, 'good'); draw(); } catch (err) { toast(err.message, 'bad'); } };
        const rows = [
          ['Username', `@${a.username}`],
          ['Email', a.email || 'not given'],
          ['Role', a.roles.length ? a.roles.map((r) => r.name).join(', ') : 'Student'],
          ['Made', ago(a.createdAt)], ['Last signed in', a.lastSeenAt ? ago(a.lastSeenAt) : 'never'],
          ['Status', a.disabled ? 'Switched off' : 'Working'],
        ];
        const back = el('div.modal-back.acct-pop-back', { onclick: (e) => { if (e.target === back) close(); } },
          el('div.modal.acct-pop', { role: 'dialog', 'aria-label': `Account ${a.username}` },
            el('button.pf-x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
            el('div.pf-head', {}, avatarNode(nameOf(a), a.color, a.avatar, 'lg'),
              el('div', {}, el('div.pf-name', {}, roleName(nameOf(a), a.color)), el('div.pf-sub', { text: `@${a.username} · ${a.roles.length ? a.roles.map((r) => r.name).join(', ') : 'Student'}` }))),
            el('div.kv.acct-kv', {}, rows.map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v })))),
            el('div.acct-pop-acts', {},
              Staff.can('accounts.rename') ? el('button', { type: 'button', onclick: async () => {
                close();
                const out = await Staff.dialog({ title: `Rename ${a.username}`, body: 'They sign in with the new username from now on. Their password and everything else stay the same.', saveLabel: 'Rename',
                  fields: [el('label.field', { 'data-field': 'username' }, el('span', {}, 'New username'), el('input', { name: 'username', type: 'text', maxlength: 20, value: a.username, required: true, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' }))],
                  onSave: (form) => api.put(`/api/students/${a.id}/username`, { username: form.elements.username.value }) });
                if (out) { toast(`Renamed to ${out.username}.`, 'good'); draw(); }
              } }, 'Rename') : null,
              !a.staffId && !a.disabled && Staff.can('staff.manage') ? el('button', { type: 'button', onclick: () => { close(); Staff.pendingRoleFor = a.id; location.hash = 'team'; } }, 'Make staff') : null,
              a.staffId && Staff.can('staff.manage') ? el('button', { type: 'button', onclick: () => { close(); location.hash = 'team'; } }, 'Manage their roles') : null,
              Staff.can('accounts.disable') && !a.locked ? el('button', { type: 'button', onclick: () => act(() => api.put(`/api/students/${a.id}`, { disabled: !a.disabled }), a.disabled ? 'Switched back on.' : 'Switched off and signed out.') }, a.disabled ? 'Enable' : 'Disable') : null,
              Staff.can('accounts.delete') && !a.staffId ? el('button.btn-danger', { type: 'button', onclick: async () => {
                if (!(await confirmBox({ title: `Delete ${a.username}?`, body: 'The account and its class names are removed for good.', confirmLabel: 'Delete', danger: true }))) return;
                act(() => api.del(`/api/students/${a.id}`), 'Deleted.');
              } }, 'Delete') : null)));
        document.body.append(back);
      }

      fill(body,
        recHost,
        el('section.panel.acct-panel', {},
          el('div.panel-head', {},
            el('h2', {}, 'Accounts'), total,
            el('span.livetag', { title: 'This list and its numbers update by themselves' }, el('i.livedot'), 'Live'),
            el('span.spacer'), shownNote),
          el('div.panel-body', {},
            el('div.people-top', {},
              el('input', { type: 'search', placeholder: 'Find a username or email', value: filter, 'aria-label': 'Find a username or email',
                oninput: (e) => { filter = e.target.value.trim().toLowerCase(); paint(); } }),
              el('label.acct-sortwrap', {}, el('span', {}, 'Arrange by'), sortSel),
              Staff.me.isOwner ? el('button.adv-btn', { type: 'button', onclick: openAdvanced }, Icon('gear'), el('span', {}, 'Advanced options'), advFlag) : null),
            seg,
            list)));
      fill(host, Staff.header('Accounts', 'Every account on the site, students and staff. Each shows its role, email and username. Passwords cannot be read by anyone; people reset their own with their recovery PIN. Make staff gives an account roles.'), body);
      await draw();
    },
  });
})();
