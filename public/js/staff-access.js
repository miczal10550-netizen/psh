/* The role passwords -- student and applicant -- drawn on the Staff IDs page,
   and the site mode. */

(function () {
  /* The two role passwords. Staff have no shared password: each person signs
     in with the one on their own staff ID. */
  const LEVELS = {
    student:   { name: 'Student', blurb: 'Watches the countdown. This is the one you read out to a class.' },
    applicant: { name: 'Applicant', blurb: 'Opens the Staff Apps tab so somebody can fill in the application form. Hand it to anyone who wants to apply.' },
  };

  const mask = (pw) => '•'.repeat(Math.min(pw.length, 24));
  let revealed = false;

  const copy = (text, button) => Staff.copy(text, button);

  /* --------------------------- one password card --------------------------- */

  function card(entry, onSaved) {
    const meta = LEVELS[entry.level] || { name: entry.level, blurb: '' };

    const value = el('code.pwvalue', { text: revealed ? entry.password : mask(entry.password) });

    const editor = el('div.pwedit', { hidden: true });
    let open = false;

    const openEditor = () => {
      open = !open;
      editor.hidden = !open;
      if (!open) return clear(editor);

      const input = el('input', {
        type: 'password', value: '', maxlength: 200, spellcheck: 'false', autocomplete: 'new-password',
        placeholder: 'Type a new password, or generate one',
        style: { fontFamily: 'var(--mono)' },
      });

      const strength = el('span.pwlen', { text: '0 characters' });
      input.addEventListener('input', () => { strength.textContent = `${input.value.length} characters`; });

      fill(editor,
        el('div.pwedit-row', {},
          input,
          el('button.btn-sm', {
            title: '20 characters of letters, numbers and symbols',
            onclick: async (e) => {
              await Staff.busy(e.target, 'Rolling…', async () => {
                try {
                  const { password } = await api.get(`/api/admin/passwords/suggest?level=${entry.level}`);
                  input.value = password;   // stays as dots until Show is pressed
                  strength.textContent = `${password.length} characters`;
                } catch (err) { toast(err.message, 'bad'); }
              });
            },
          }, 'Generate'),
          el('button.btn-sm', { type: 'button', onclick: (e) => {
            input.type = input.type === 'password' ? 'text' : 'password';
            e.target.textContent = input.type === 'password' ? 'Show' : 'Hide';
          } }, 'Show'),
        ),
        el('div.pwedit-foot', {},
          strength,
          el('span.spacer'),
          el('button.btn-sm', { onclick: () => { open = false; editor.hidden = true; clear(editor); } }, 'Cancel'),
          el('button.btn-primary.btn-sm', {
            onclick: async (e) => {
              if (!input.value) return toast('Type or generate a password first.', 'bad');
              if (!(await confirmBox({
                title: `Change the ${meta.name.toLowerCase()} password?`,
                body: `Everybody else who is in with the old ${meta.name.toLowerCase()} password is signed out straight away — you stay in. The old one is kept in the list below.`,
                confirmLabel: 'Change it', danger: true,
              }))) return;

              await Staff.busy(e.target, 'Saving…', async () => {
                try {
                  await api.put(`/api/admin/passwords/${entry.level}`, { password: input.value });
                  toast(`${meta.name} password changed.`, 'good');
                  onSaved();
                } catch (err) { toast(err.message, 'bad'); }
              });
            },
          }, 'Save password'),
        ),
      );
      input.focus();
    };

    return el('section.panel.pwcard', {},
      el('div.panel-head', {},
        el('h2', { text: meta.name }),
        el('span.spacer'),
        entry.setAt ? el('span.tag', { text: `set by ${entry.setBy} · ${ago(entry.setAt)}` }) : null,
      ),
      el('div.panel-body', {},
        el('p.pwblurb', { text: meta.blurb }),
        el('div.pwrow', {},
          value,
          el('button.btn-sm', { onclick: (e) => copy(entry.password, e.target) }, 'Copy'),
          entry.editable
            ? el('button.btn-sm', { onclick: openEditor }, 'Change')
            : el('span.tag', { style: { color: 'var(--ink-3)' } }, 'owner only'),
        ),
        editor,
      ),
    );
  }

  /* -------------------------------- history -------------------------------- */

  function historyPanel(history) {
    if (!history.length) {
      return Staff.panel('Previous role passwords', el('div.empty', {}, 'Nothing has been changed yet — these are still the passwords the site started with.'));
    }
    return Staff.panel('Previous role passwords',
      el('div.table-scroll', {},
        el('table.grid.cards', {},
          el('thead', {}, el('tr', {},
            el('th', {}, 'Level'), el('th', {}, 'Password'), el('th', {}, 'Set by'), el('th', {}, 'In use'), el('th', {}, 'Retired'))),
          el('tbody', {}, history.map((h) => el('tr', {},
            el('td', { 'data-label': 'Level' }, el('span.pill', {}, (LEVELS[h.level] || {}).name || h.level)),
            el('td', { 'data-label': 'Password' }, (() => { const x = Staff.secret(h.password, { small: true, dots: 12 }); return el('div.pwcell', {}, x.value, x.toggle); })()),
            el('td', { 'data-label': 'Set by', text: h.setBy }),
            el('td', { 'data-label': 'In use from', style: { color: 'var(--ink-2)' }, text: whenFull(h.setAt) }),
            el('td', { 'data-label': 'Retired', style: { color: 'var(--ink-2)' }, text: whenFull(h.retiredAt) }),
          ))),
        )),
      el('button.btn-sm', { onclick: (e) => copy(history.map((h) => `${h.level}\t${h.password}\t${h.setAt}\t${h.retiredAt}`).join('\n'), e.target) }, 'Copy all'));
  }

  /* The shared passwords used to be a section of their own next to Roles.
     They live on the Staff IDs page now, with every other password. This
     draws them into `host`. */
  Staff.sharedPasswords = async (host) => {
    const draw = async () => {
      const { current, history } = await api.get('/api/admin/passwords');
      fill(host,
        el('div.subhead', {},
          el('div', {},
            el('h2', {}, 'Role passwords'),
            el('p', {}, 'Only two roles have a password of their own: Student and Applicant. Whoever types one gets in as that role. Everybody else — every member of staff, and the owner — signs in with the password on their own staff ID, above.')),
          el('span.spacer'),
          el('button.btn-sm', { onclick: () => { revealed = !revealed; draw(); } }, revealed ? 'Hide passwords' : 'Show passwords')),
        current.map((entry) => card(entry, draw)),
        historyPanel(history),
      );
    };
    await draw();
  };

  /* ------------------------------- site mode ------------------------------- */

  /* The keys are the old ones kept inside the database; the labels are what
     everybody sees. "public" is Open, and "normal" (a session is required) is
     Accounts only -- the only kind of lock that still makes sense now that the
     old shared password is gone. */
  const MODES = [
    ['public', 'Open', 'Anyone can see the countdown, schedule and announcements without an account. This is how it should sit day to day. The staff console still needs sign-in.'],
    ['normal', 'Accounts only', 'Only people signed in to an account can see the site. A guest is asked to sign in or make an account first — there is no guest viewing.'],
    ['construction', 'Under construction', 'The groups you choose below get a "back shortly" page; everybody else sees the site as usual. You always see the real site, and the staff console keeps working.'],
  ];

  Staff.register({
    id: 'mode', label: 'Site mode', group: 'Access', perm: 'site.mode',
    async render(host) {
      const draw = async () => {
        const { mode, note, constructionFor = ['guests', 'students'] } = await api.get('/api/admin/site-mode');
        const forSet = new Set(constructionFor);

        const noteInput = el('textarea', {
          maxlength: 400, style: { minHeight: '70px' },
          placeholder: 'The bell schedule is being updated. Check back shortly.',
        });
        noteInput.value = note || '';

        const pick = async (next) => {
          if (next === mode) return;
          if (next === 'construction' && !(await confirmBox({
            title: 'Put the site under construction?',
            body: `${['Guests', 'signed-in students', 'staff'].filter((_, i) => forSet.has(['guests', 'students', 'staff'][i])).join(', ').replace(/^./, (c) => c.toUpperCase())} will see the “back shortly” page until you switch it back. You can change who under “Under construction for”.`,
            confirmLabel: 'Do it', danger: true,
          }))) return;
          try {
            await api.put('/api/admin/site-mode', { mode: next, note: noteInput.value });
            toast('Site mode changed.', 'good');
            draw();
          } catch (err) { toast(err.message, 'bad'); }
        };

        fill(host,
          Staff.header('Site mode', 'What everybody who is not staff sees when they open the site.'),
          el('div.view-body', {},
            el('div.modepick', {}, MODES.map(([key, name, blurb]) =>
              el('button.modecard', { 'aria-pressed': mode === key ? 'true' : 'false', onclick: () => pick(key) },
                el('span.dot'),
                el('span.txt', {}, el('b', { text: name }), el('small', { text: blurb })),
                mode === key ? el('span.pill.solid', {}, 'On') : null,
              ))),

            /* Who gets the "back shortly" page while it is under construction. */
            Staff.panel('Under construction for',
              el('div.panel-body', {},
                el('p', { style: { margin: '0 0 12px', fontSize: '13.5px', color: 'var(--ink-2)' } },
                  'Tick who sees the “back shortly” page. Everybody you leave unticked sees the site as normal. You always see the real site, and staff can still open the staff console.'),
                el('div.uc-for', {}, [['guests', 'Guests', 'not signed in'], ['students', 'Signed-in students', 'accounts without staff roles'], ['staff', 'Staff', 'on the site pages; the console still works']].map(([key, label, hint]) => {
                  const box = el('input', { type: 'checkbox', checked: forSet.has(key) });
                  box.onchange = () => { if (box.checked) forSet.add(key); else forSet.delete(key); };
                  return el('label.check.uc-item', {}, box, el('span', {}, el('b', { text: label }), el('small', { text: hint })));
                })),
                el('button.btn-primary', {
                  style: { marginTop: '12px' },
                  onclick: async (e) => {
                    if (!forSet.size) return toast('Tick at least one group, or switch the site to Open instead.', 'bad');
                    await Staff.busy(e.target, 'Saving…', async () => {
                      try { await api.put('/api/admin/site-mode', { constructionFor: ['guests', 'students', 'staff'].filter((k) => forSet.has(k)) }); toast(mode === 'construction' ? 'Saved. It applies straight away.' : 'Saved. It applies when the site is put under construction.', 'good'); }
                      catch (err) { toast(err.message, 'bad'); }
                    });
                  },
                }, 'Save who sees it'))),

            Staff.panel('The "back shortly" message',
              el('div.panel-body', {},
                el('p', { style: { margin: '0 0 12px', fontSize: '13px', color: 'var(--ink-2)' } },
                  'Shown on the under-construction page. Say roughly when you will be back if you know.'),
                noteInput,
                el('button.btn-primary', {
                  style: { marginTop: '12px' },
                  onclick: async (e) => {
                    await Staff.busy(e.target, 'Saving…', async () => {
                      try { await api.put('/api/admin/site-mode', { note: noteInput.value }); toast('Saved.', 'good'); }
                      catch (err) { toast(err.message, 'bad'); }
                    });
                  },
                }, 'Save message'),
              )),
          ),
        );
      };
      await draw();
    },
  });
})();
