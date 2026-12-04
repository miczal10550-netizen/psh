/* Staff IDs and staff applications.

   A staff ID is one person: a name, an email, a role, and a password the
   server makes up for them. They type that password on the front page -- no
   username -- and come in as themselves, with whatever their role allows. */

(function () {
  /* ================================ staff IDs =============================== */

  const team = { staff: [], roles: [], shown: new Set() };

  async function load() {
    const data = await api.get('/api/admin/staff');
    team.staff = data.staff;
    team.roles = data.roles;
  }

  /* Tick as many roles as they should have. They can do everything any of
     them allows; the highest one ticked is the one that counts for rank and
     for the color of their name. */
  const rolePicker = (held) => el('div.rolepick', {}, team.roles.map((r) =>
    el('label.check', {},
      el('input', { type: 'checkbox', name: 'roleKeys', value: r.key, checked: held.includes(r.key) }),
      roleChip(r))));

  /* May they read what was written in the staff chats before they joined? */
  const seeBeforeBox = (on) => el('label.check.seebefore', {},
    el('input', { type: 'checkbox', name: 'seeBefore', checked: on }),
    el('span', {}, 'Can read chat messages from before they joined', el('small.hint', { text: 'Unticked, they only see messages sent from now on in the chats their roles open. Pings from before they joined never reach them either way.' })));

  const personFields = (s = {}) => [
    el('label.field', {}, el('span', {}, 'Name'),
      el('input', { name: 'name', type: 'text', maxlength: 60, value: s.name || '', required: true, autocomplete: 'off' })),
    el('label.field', {}, el('span', {}, 'Email'),
      el('input', { name: 'email', type: 'email', maxlength: 120, value: s.email || '', autocomplete: 'off', placeholder: 'optional' })),
    el('div.field', { 'data-field': 'roleKeys' }, el('span', {}, 'Roles'),
      rolePicker(s.roles ? s.roles.map((r) => r.key) : []),
      el('small.hint', { text: 'Tick one or more. They can open everything any ticked role allows; the highest one is their top role. Change what a role allows, and the order, under Roles.' })),
    seeBeforeBox(s.id ? !!s.seeBefore : false),
  ];

  const bodyOf = (form) => ({ name: form.elements.name.value, email: form.elements.email.value,
                              roleKeys: $$('input[name="roleKeys"]:checked', form).map((x) => x.value),
                              seeBefore: !!(form.elements.seeBefore && form.elements.seeBefore.checked) });

  /* A new password, ready to hand over. Dots until Show is pressed. */
  function showPassword(s, heading) {
    const text = `${s.name}\nPassword: ${s.password}\nSite: ${location.origin}`;
    const secret = Staff.secret(s.password, { dots: 24 });
    const back = el('div.modal-back', {},
      el('div.modal.wide', {},
        el('h3', { text: heading }),
        el('p.dialog-lead', { text: `Give this to ${s.name}. They type it on the front page — there is no username — and it signs them in as ${(s.roles || []).map((r) => r.name).join(', ') || s.roleName}.` }),
        secret.value,
        el('div.modal-actions', {},
          secret.toggle,
          el('button.btn-sm', { onclick: (e) => Staff.copy(s.password, e.target) }, 'Copy password'),
          el('button.btn-sm', { onclick: (e) => Staff.copy(text, e.target) }, 'Copy with name and link'),
          el('button.btn-primary', { onclick: () => back.remove() }, 'Done'),
        ),
      ));
    document.body.append(back);
  }

/* Staff are accounts that were given roles. This picks an account that has
     none yet and gives it its first ones. */
  async function createStaff(redraw, preselect = 0) {
    if (!team.roles.length) return toast('There is no role ranked below yours to hand out.', 'bad');
    let accounts = [];
    try { accounts = (await api.get('/api/students')).accounts.filter((a) => !a.staffId && !a.disabled); }
    catch (err) { return toast(err.message, 'bad'); }
    if (!accounts.length) return toast('Every account already has roles, or nobody has made one yet. They sign up on the site first, then you give them roles here.', 'bad');
    /* Find the person: type part of their username, name or email, then
       press them in the list. */
    let chosen = accounts.find((a) => a.id === preselect) || null;
    const label = (a) => a.username;
    const results = el('div.pickperson-list', { role: 'listbox', 'aria-label': 'Accounts' });
    const picked = el('div.pickperson-chosen');
    const search = el('input', { type: 'search', placeholder: 'Search a username, name or email', 'aria-label': 'Search for a person', autocomplete: 'off', oninput: () => paintResults() });
    const paintPicked = () => fill(picked, chosen
      ? [avatarNode(label(chosen), '', null), el('span', {}, el('b', { text: label(chosen) }), el('small', { text: `@${chosen.username}${chosen.email ? ` · ${chosen.email}` : ''}` })),
         el('button.btn-sm', { type: 'button', onclick: () => { chosen = null; paintPicked(); paintResults(); search.focus(); } }, 'Change')]
      : el('small.dim', {}, 'Nobody chosen yet.'));
    const paintResults = () => {
      results.hidden = !!chosen; search.hidden = !!chosen;
      if (chosen) return;
      const q = search.value.trim().toLowerCase();
      const hits = accounts.filter((a) => !q || `${a.username} ${a.email || ''}`.toLowerCase().includes(q)).slice(0, 30);
      fill(results, hits.length ? hits.map((a) => el('button.pickperson-row', { type: 'button', role: 'option', onclick: () => { chosen = a; paintPicked(); paintResults(); } },
        avatarNode(label(a), '', null), el('span', {}, el('b', { text: label(a) }), el('small', { text: `@${a.username}${a.email ? ` · ${a.email}` : ''}` }))))
        : el('div.empty', {}, 'Nobody matches that. They need to have signed up first.'));
    };
    paintPicked(); paintResults();
    const name = el('input', { name: 'name', type: 'text', maxlength: 60, autocomplete: 'off', placeholder: 'Leave empty to use their username' });
    const made = await Staff.dialog({
      title: 'Add staff',
      body: 'Find the person, then tick their roles. They need to have signed up already; they keep signing in with their own username and password.',
      saveLabel: 'Add staff',
      fields: [
        el('div.field', { 'data-field': 'accountId' }, el('span', {}, 'Person'), search, results, picked),
        el('label.field', {}, el('span', {}, 'Name shown to staff'), name),
        el('div.field', { 'data-field': 'roleKeys' }, el('span', {}, 'Roles'), rolePicker([]),
          el('small.hint', { text: 'Tick one or more. They can open everything any ticked role allows; the highest one is their top role.' })),
        seeBeforeBox(false),
      ],
      onSave: async (form) => {
        if (!chosen) throw new ApiError('Search for the person and press them in the list first.', 400, 'accountId');
        return (await api.post('/api/admin/staff', { accountId: chosen.id, name: name.value, roleKeys: $$('input[name="roleKeys"]:checked', form).map((x) => x.value), seeBefore: !!form.elements.seeBefore.checked })).staff;
      },
    });
    if (!made) return;
    await redraw();
    toast(`${made.name} is now staff.`, 'good');
  }

  async function editStaff(s, redraw) {
    const saved = await Staff.dialog({
      title: `Edit ${s.name}`,
      fields: personFields(s),
      onSave: async (form) => (await api.patch(`/api/admin/staff/${s.id}`, bodyOf(form))).staff,
    });
    if (saved) { toast('Saved.', 'good'); redraw(); }
  }

  function row(s, redraw) {
    const reveal = team.shown.has(s.id);
    const act = async (job, done) => {
      try { await job(); if (done) toast(done, 'good'); await redraw(); }
      catch (err) { toast(err.message, 'bad'); }
    };

    return el(`tr${s.disabled ? '.off' : ''}`, {},
      el('td.who', { 'data-label': 'Who' },
        el('span.namecell', {}, avatarNode(s.name, s.color, s.avatar, 'sm'), s.online ? el('i.livedot', { title: 'On the site right now' }) : null, roleName(s.name, s.color)),
        el('small', { text: s.email || 'no email' })),
      el('td', { 'data-label': 'Roles' }, el('div.chips', {}, (s.roles || []).map(roleChip)),
        s.locked ? el('span.pill.solid', { title: 'Cannot be edited, switched off or deleted' }, 'Locked') : null,
        s.disabled ? el('span.pill.high', {}, 'Off') : null),
      el('td', { 'data-label': 'Account' }, s.account ? el('span', { text: `@${s.account}` }) : el('span.dim', {}, s.locked ? 'not made yet' : 'none')),
      el('td', { 'data-label': 'Last in' },
        el('span', { text: s.online ? 'here now' : s.lastSeenAt ? ago(s.lastSeenAt) : 'never' }),
        el('small.under', { text: s.lastSigninAt ? `signed in ${whenFull(s.lastSigninAt)}` : `created ${whenFull(s.createdAt)}` })),
      el('td.right', {},
        s.manageable ? el('div.rowtools', {},
          s.locked ? null : el('button.btn-sm', { onclick: () => editStaff(s, redraw) }, 'Edit'),
          s.locked ? null : el('button.btn-sm', {
            onclick: () => act(() => api.patch(`/api/admin/staff/${s.id}`, { disabled: !s.disabled }), s.disabled ? 'Switched back on.' : 'Switched off and signed out.'),
          }, s.disabled ? 'Switch on' : 'Switch off'),
          s.locked ? null : el('button.btn-sm.btn-danger', {
            onclick: async () => {
              if (!(await confirmBox({ title: `Delete ${s.name}?`, body: 'Their roles and staff profile are removed and they are signed out. Their account stays, as an ordinary one, and their chat messages stay. To pause somebody instead, switch them off.', confirmLabel: 'Delete', danger: true }))) return;
              act(() => api.del(`/api/admin/staff/${s.id}`), 'Deleted.');
            },
          }, 'Delete'),
        ) : null),
    );
  }

  /* ------------------------------ on a phone ------------------------------
     A table of people does not fit a phone. There it is a list -- picture,
     name, roles, a dot when they are on the site -- and tapping somebody
     opens a screen of their own with their password, details and buttons. */
  function personList(redraw) {
    const q = (team.q || '').toLowerCase();
    const hits = team.staff.filter((s) => !q || s.name.toLowerCase().includes(q) || (s.email || '').toLowerCase().includes(q) || (s.roles || []).some((r) => r.name.toLowerCase().includes(q)));
    const list = el('div.people-list');
    const paint = (items) => fill(list, items.length ? items.map((s) => el(`button.people-row${s.disabled ? '.off' : ''}`, { type: 'button', 'aria-current': team.person === s.id ? 'true' : 'false', onclick: () => { team.person = s.id; redraw(false); } },
      el('span.people-pic', {}, avatarNode(s.name, s.color, s.avatar), s.presence && s.presence !== 'offline' ? el(`i.livedot${s.presence === 'idle' ? '.idle' : ''}`, { title: s.presence === 'idle' ? 'Idle: tab open, but looking at something else' : 'Online: on the site right now' }) : null),
      el('span.people-who', {}, roleName(s.name, s.color), el('small', { text: `${(s.roles || []).map((r) => r.name).join(', ') || 'no role'}${s.disabled ? ' · switched off' : ''}${(s.strikes || []).length ? ` · ${s.strikes.length} strike${s.strikes.length === 1 ? '' : 's'}` : ''}${s.suspendedUntil ? ' · suspended' : ''}${s.hidden ? ' · hidden' : ''}${s.noMembers ? ' · no list' : ''}` })),
      Icon('chevron'))) : el('div.empty', {}, team.staff.length ? 'Nobody matches that.' : 'Nobody is on staff yet. Press Add staff to give somebody’s account its roles.'));
    paint(hits);
    return [
      el('div.people-top', {},
        el('input', { type: 'search', placeholder: 'Find a person or a role…', 'aria-label': 'Find a person or a role', value: team.q || '',
          oninput: (e) => { team.q = e.target.value.trim(); const k = team.q.toLowerCase(); paint(team.staff.filter((s) => !k || s.name.toLowerCase().includes(k) || (s.email || '').toLowerCase().includes(k) || (s.roles || []).some((r) => r.name.toLowerCase().includes(k)))); } }),
        Staff.can('staff.manage') ? el('button.people-add', { type: 'button', title: 'Add staff', 'aria-label': 'Add staff', onclick: () => createStaff(redraw) }, Icon('plus')) : null),
      list,
    ];
  }

  function personScreen(s, redraw, { wide = false } = {}) {
    let shown = false;
    const value = el('code.pwvalue', { text: '•'.repeat(20) });
    const toggle = el('button.btn-sm', { type: 'button', onclick: () => { shown = !shown; value.textContent = shown ? s.password : '•'.repeat(20); value.classList.toggle('shown', shown); toggle.textContent = shown ? 'Hide' : 'Show'; } }, 'Show');
    const back = () => { team.person = null; redraw(false); };
    const act = async (job, done, leave = false) => {
      try { await job(); if (done) toast(done, 'good'); if (leave) team.person = null; await redraw(); }
      catch (err) { toast(err.message, 'bad'); }
    };
    return [
      wide ? null : el('button.subback', { type: 'button', onclick: back }, Icon('back'), el('span', {}, 'Staff')),
      el('div.person-top', {},
        avatarNode(s.name, s.color, s.avatar, 'xl'),
        el('h1', {}, roleName(s.name, s.color, 'span')),
        s.status ? el('p.person-status', { text: s.status }) : null,
        el('div.chips', {}, (s.roles || []).map(roleChip),
          s.locked ? el('span.pill.solid', {}, 'Locked') : null,
          s.hidden ? el('span.pill', {}, 'Hidden') : null,
          (s.strikes || []).length ? el('span.pill.high', {}, `${s.strikes.length} of ${s.strikeLimit || 3} strikes`) : null,
          s.suspendedUntil ? el('span.pill.high', { title: `Until ${whenFull(s.suspendedUntil)}` }, `Suspended until ${whenFull(s.suspendedUntil)}`) : null,
          s.noMembers ? el('span.pill', {}, 'Cannot see the list') : null,
          s.disabled ? el('span.pill.high', {}, 'Switched off') : null),
        el('p.person-here', {}, s.presence === 'online' ? [el('i.livedot'), 'Online: on the site right now'] : s.presence === 'idle' ? [el('i.livedot.idle'), 'Idle: tab open, but looking at something else'] : s.lastSeenAt ? `Last seen ${ago(s.lastSeenAt)}` : 'Has never signed in')),
      /* Strikes: warnings on record. The third one removes them from staff. */
      Staff.panel(`Strikes (${(s.strikes || []).length} of ${s.strikeLimit || 3})`, el('div.panel-body', {},
        (s.strikes || []).length
          ? el('div.strikes', {}, s.strikes.map((st, i) => el('div.strike-row', {},
              el('span.strike-n', { text: String(i + 1) }),
              el('span.strike-txt', {}, el('b', { text: st.reason }), el('small', { text: `${st.givenBy || 'staff'} · ${whenFull(st.createdAt)}` })),
              s.manageable && !s.locked ? el('button.btn-sm', { type: 'button', title: 'Take this strike back', onclick: async () => {
                if (!(await confirmBox({ title: 'Take this strike back?', body: `“${st.reason}” is removed from ${s.name}’s record.`, confirmLabel: 'Take Back' }))) return;
                act(() => api.del(`/api/admin/staff/${s.id}/strikes/${st.id}`), 'Strike taken back.');
              } }, 'Remove') : null)))
          : el('p.dim', {}, 'No strikes.'),
        s.manageable && !s.locked ? el('div.strike-acts', {}, el('button.btn-danger', { type: 'button', onclick: async () => {
          const left = (s.strikeLimit || 3) - (s.strikes || []).length;
          const out = await Staff.dialog({
            title: `Give ${s.name} a strike`, saveLabel: left <= 1 ? 'Give Strike and Remove' : 'Give Strike', danger: true,
            body: left <= 1 ? `This is their strike ${s.strikeLimit || 3}: they will be removed from staff straight away. Their account stays, with no roles.` : `This is strike ${(s.strikes || []).length + 1} of ${s.strikeLimit || 3}. At ${s.strikeLimit || 3} they are removed from staff.`,
            fields: [el('label.field', { 'data-field': 'reason' }, el('span', {}, 'Reason'), el('input', { type: 'text', name: 'reason', maxlength: 300, required: true, autocomplete: 'off' }))],
            onSave: (form) => api.post(`/api/admin/staff/${s.id}/strikes`, { reason: form.elements.reason.value }),
          });
          if (!out) return;
          if (out.removed) { toast(`${s.name} reached ${out.count} strikes and was removed from staff.`, 'good'); team.person = null; }
          else toast(`Strike ${out.count} given.`, 'good');
          redraw();
        } }, 'Give Strike')) : null)),
      Staff.panel('Account', el('div.panel-body', {},
        s.account
          ? el('p', {}, el('b', { text: `@${s.account}` }), ' — they sign in with this username and their own password. Nobody can see it; a new one can be given under Accounts.')
          : el('p.dim', {}, s.locked ? 'The owner has not made their account yet (top right → Make your account).' : 'No account is attached.'))),
      Staff.panel('Details', el('div.panel-body', {}, el('div.kv', {},
        [['Staff number', `#${s.id}`], ['Email', s.email || 'none on file'],
         ['Last signed in', s.lastSigninAt ? whenFull(s.lastSigninAt) : 'never'],
         ['Created', `${whenFull(s.createdAt)}${s.createdBy ? ` by ${s.createdBy}` : ''}`]].map(([k, v]) =>
          el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v })))))),
      /* Whether the site can reach them while they have it shut, and how the
         last attempt went. With nothing here, a message to them is only seen
         when they next open the site. */
      Staff.panel('Notification devices', el('div.panel-body', {},
        (s.devices || []).length
          ? el('div.devlist', {}, s.devices.map((d) => el(`div.devrow${d.lastFailAt && (!d.lastOk || d.lastFailAt > d.lastOk) ? '.bad' : ''}`, {},
              el('b', { text: d.device }),
              el('span', { text: d.lastFailAt && (!d.lastOk || d.lastFailAt > d.lastOk)
                ? `Last try failed ${ago(d.lastFailAt)}: ${d.lastFail}`
                : d.lastOk ? `Last notification got through ${ago(d.lastOk)}` : `Set up ${ago(d.since)}; nothing has been sent to it yet` }))))
          : el('p.dim', {}, `${s.name} has no device set up for notifications, so nothing reaches them while the site is shut. They need to open the site on their phone or computer and press Allow when it asks (or use Settings → Check notifications).`))),
      s.manageable ? el('div.person-acts', {},
        el('button', { type: 'button', onclick: () => act(() => api.put(`/api/admin/staff/${s.id}/hidden`, { hidden: !s.hidden }), s.hidden ? 'Back in the members list.' : 'Hidden from the members list.') },
          s.hidden ? 'Show person in the list' : 'Hide person from the list'),
        el('button', { type: 'button', onclick: () => act(() => api.put(`/api/admin/staff/${s.id}/hidden`, { noMembers: !s.noMembers }), s.noMembers ? 'They can see the members list again.' : 'The members list is hidden from them.') },
          s.noMembers ? 'Show list to person' : 'Hide list from person'),
        s.locked ? null : el('button', { type: 'button', onclick: () => act(() => api.patch(`/api/admin/staff/${s.id}`, { seeBefore: !s.seeBefore }), s.seeBefore ? 'They now only see chat messages from this moment on.' : 'They can read earlier chat messages.') },
          s.seeBefore ? 'Stop them reading earlier chat messages' : 'Let them read earlier chat messages')) : null,
      s.manageable && !s.locked ? el('div.person-acts', {},
        el('button', { type: 'button', onclick: () => editStaff(s, redraw) }, 'Edit name, email and roles'),
        /* Suspend: no staff access for a set time; it comes back by itself. */
        s.suspendedUntil
          ? el('button', { type: 'button', onclick: () => act(() => api.put(`/api/admin/staff/${s.id}/suspend`, { hours: 0 }), 'Suspension lifted.') }, 'Lift Suspension')
          : el('button', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => Menu.open(e.currentTarget,
              [[1, '1 hour'], [6, '6 hours'], [24, '1 day'], [72, '3 days'], [168, '1 week'], [720, '30 days']].map(([hours, label]) => ({ label, onClick: () => act(() => api.put(`/api/admin/staff/${s.id}/suspend`, { hours }), `Suspended for ${label}.`) })),
              { title: `Suspend ${s.name} for` }) }, 'Suspend…'),
        el('button', { type: 'button', onclick: () => act(() => api.patch(`/api/admin/staff/${s.id}`, { disabled: !s.disabled }), s.disabled ? 'Switched back on.' : 'Switched off and signed out.') }, s.disabled ? 'Switch back on' : 'Switch off'),
        el('button.btn-danger', { type: 'button', onclick: async () => {
          if (!(await confirmBox({ title: `Delete ${s.name}?`, body: 'Their roles and staff profile are removed and they are signed out. Their account stays, as an ordinary one, and their chat messages stay. To pause somebody instead, switch them off.', confirmLabel: 'Delete', danger: true }))) return;
          act(() => api.del(`/api/admin/staff/${s.id}`), 'Deleted.', true);
        } }, 'Remove from staff')) : s.locked ? el('p.hintline.person-note', {}, 'This is the owner’s own profile: it cannot be edited, switched off or removed.') : null,
    ];
  }

  Staff.register({
    id: 'team', label: 'Add and manage staff', group: 'Team', perm: ['staff.manage', 'staff.view', 'staff.roles', 'staff.temp'],
    async render(host) {
      team.person = Staff.pendingPerson || null; Staff.pendingPerson = null; team.q = '';   // sent here to one person (the members list's menu)
      const people = Staff.can('staff.manage');
      const shared = false;   // the shared role passwords are gone

      const draw = async (reload = true) => {
        if (people && reload) await load();
        const on = team.staff.filter((s) => !s.disabled).length;
        const sharedHost = shared ? (document.getElementById('sharedpw') || el('div#sharedpw.view-body')) : null;

        /* A phone: one person's screen if one is open, otherwise the list. */
        if (people && Staff.narrow()) {
          const open = team.person ? team.staff.find((x) => x.id === team.person) : null;
          host.classList.toggle('sub-open', !!open);
          if (open) return fill(host, personScreen(open, draw));
          fill(host,
            Staff.header('Staff', `${team.staff.length} ${team.staff.length === 1 ? 'person' : 'people'} · ${on} switched on · ${team.staff.filter((s) => s.online).length} here now`),
            el('div.view-body', {}, personList(draw), sharedHost));
          if (shared && !sharedHost.childNodes.length) await Staff.sharedPasswords(sharedHost);
          return;
        }
        host.classList.remove('sub-open');

        /* A computer: the list down the left, and beside it whoever is picked,
           with room for a fifty-character password on one line. */
        if (people) {
          const picked = team.staff.find((x) => x.id === team.person) || team.staff.find((x) => x.id === Staff.me.staffId) || team.staff[0] || null;
          team.person = picked ? picked.id : null;
          fill(host,
            Staff.header('Staff',
              'Staff are accounts that were given roles. Somebody signs up on the site, then you give their account roles here. Pick somebody on the left to change them.',
              Staff.can('staff.manage') ? el('button.btn-primary', { onclick: () => createStaff(draw) }, 'Add staff') : null),
            el('div.view-body', {},
              el('div.stats', {},
                Staff.stat('On staff', team.staff.length),
                Staff.stat('Switched on', on),
                Staff.stat('Here now', team.staff.filter((s) => s.online).length)),
              el('div.people-cols', {},
                el('div.people-side', {}, personList(draw)),
                el('div.people-detail', {}, picked ? personScreen(picked, draw, { wide: true }) : el('div.empty', {}, 'Nobody is on staff yet. Press Add staff to give somebody’s account its roles.'))),
              sharedHost));
          if (shared && !sharedHost.childNodes.length) await Staff.sharedPasswords(sharedHost);
          return;
        }

        fill(host,
          Staff.header('Staff',
            'Staff are accounts that were given roles. Somebody signs up on the site, then you give their account roles here. You can only see and change people whose top role is below yours. The owner’s own profile cannot be changed by anybody else.',
            people && Staff.can('staff.manage') ? el('button.btn-primary', { onclick: () => createStaff(draw) }, 'Add staff') : null),
          el('div.view-body', {},
            people ? el('div.stats', {},
              Staff.stat('On staff', team.staff.length),
              Staff.stat('Switched on', on),
              Staff.stat('Here now', team.staff.filter((s) => s.online).length),
            ) : null,
            people ? el('section.panel', {},
              team.staff.length
                ? el('div.table-scroll', {}, el('table.grid.cards', {},
                    el('thead', {}, el('tr', {},
                      el('th', {}, 'Who'), el('th', {}, 'Roles'), el('th', {}, 'Account'), el('th', {}, 'Last in'), el('th'))),
                    el('tbody', {}, team.staff.map((s) => row(s, draw)))))
                : el('div.empty', {}, 'Nobody is on staff yet. Press Add staff to give somebody’s account its roles.')) : null,
            sharedHost,
          ),
        );
        // Drawn once; it redraws itself after that and survives the list above being repainted.
        if (shared && !sharedHost.childNodes.length) await Staff.sharedPasswords(sharedHost);
      };
      await draw();
      /* Sent here from Accounts → "Make staff": open the box with that account chosen. */
      if (Staff.pendingRoleFor) { const id = Staff.pendingRoleFor; Staff.pendingRoleFor = 0; createStaff(draw, id); }
    },
  });

  /* =============================== my staff ID ============================== */
  /* For whoever is signed in on a staff ID: their own details, their own
     password, and a way to roll a new one. */

  /* Shrink a chosen picture to a 256px square (cropped from the middle) before
     it is sent, so a phone photo is not uploaded at full size. If the browser
     cannot do that, the file goes up as it is. */
  async function squarePicture(file) {
    try {
      const url = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      if (!side) throw new Error('empty');
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
      URL.revokeObjectURL(url);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob && blob.size) return blob;
    } catch { /* fall through to the original */ }
    return file;
  }

  /* The sign-in barcode, which a phone scans from the password page.

     It is fetched and drawn only when Show is pressed, and gone again as soon
     as the page is reloaded or Hide is pressed. Every Show makes a brand-new
     barcode (and kills the last one), unless "Keep the same barcode" is
     ticked -- useful for one that has been printed. */
  function signInCodePanel() {
    const KEEP = 'bell.scan.keep';
    const blank = () => el('div.signcode-blank', {}, 'Hidden');
    const holder = el('div.signcode', {}, blank());
    let shown = false;
    const draw = (code) => fill(holder,
      el('div.signcode-bars', {}, Barcode.svg(code)),
      el('div.signcode-digits', { title: 'These can be typed in instead of scanning', text: code.replace(/(\d{4})(?=\d)/g, '$1 ') }));
    const keep = el('input', { type: 'checkbox', checked: Store.get(KEEP, '') === '1', onchange: (e) => Store.set(KEEP, e.target.checked ? '1' : '') });
    const toggle = el('button.btn-primary.btn-sm', { type: 'button', onclick: async () => {
      if (shown) { shown = false; toggle.textContent = 'Show'; return fill(holder, blank()); }
      try {
        const out = keep.checked ? await api.get('/api/students/scan') : await api.post('/api/students/scan');
        draw(out.code); shown = true; toggle.textContent = 'Hide';
      } catch (err) { toast(err.message, 'bad'); }
    } }, 'Show');
    return Staff.panel('Sign-in barcode', el('div.panel-body.signcode-wrap', {},
      holder,
      el('div.signcode-how', {},
        el('p', {}, 'To sign in on your phone without typing your password: on the phone, open the site’s sign-in page, press “Scan to sign in” and point it at this barcode. A box then appears here, on a device where you are already signed in, asking whether to let the phone in.'),
        el('p', {}, 'The barcode does nothing by itself: nobody gets in with it unless you press Approve.'),
        el('div.btnrow', {}, toggle,
          el('label.check', {}, keep, el('span', {}, el('b', {}, 'Keep the same barcode'), 'Unticked, every Show makes a new barcode and the last one stops working.'))))));
  }

  /* The top of My profile: picture, status and about-me. */
  function profilePanel(s, redraw) {
    const picker = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onchange: async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return toast('Use a PNG, JPEG, GIF or WebP picture.', 'bad');
      try {
        /* A GIF is sent exactly as it is: redrawing it square would keep only
           its first frame. (Pictures are shown cropped to a circle anyway.) */
        const gif = file.type === 'image/gif';
        const body = gif ? file : await squarePicture(file);
        if (body.size > (gif ? 8 : 2) * 1024 * 1024) return toast(gif ? 'That GIF is too big. Pick one under 8 MB.' : 'That picture is too big. Pick one under 2 MB. (A GIF can be up to 8 MB.)', 'bad');
        const res = await fetch('/api/admin/my-profile/avatar', { method: 'POST', credentials: 'same-origin', body, headers: { 'content-type': 'application/octet-stream' } });
        let data = null;
        try { data = await res.json(); } catch { /* not json */ }
        if (!res.ok) throw new Error((data && data.error) || `The server answered ${res.status}.`);
        toast('Picture saved.', 'good');
        Staff.me.avatar = data.staff.avatar;
        redraw(data.staff);
        Staff.refreshChrome();
      } catch (err) { toast(err.message, 'bad'); }
    } });
    const status = el('input', { type: 'text', name: 'status', maxlength: 80, value: s.status || '', placeholder: 'For example: in class until 2:40' });
    const about = el('textarea', { name: 'about', rows: '3', maxlength: 300, placeholder: 'A few words about you, for the rest of the staff.' }, s.about || '');
    return Staff.panel('How you appear',
      el('div.panel-body.profile-edit', {},
        el('div.pe-pic', {},
          avatarNode(s.name, (s.roles[0] || {}).color || '', s.avatar, 'xl'),
          el('div.btnrow', {},
            picker,
            el('button.btn-sm', { type: 'button', onclick: () => picker.click() }, s.avatar ? 'Change picture' : 'Upload picture'),
            s.avatar ? el('button.btn-sm', { type: 'button', onclick: async () => {
              try { const out = await api.del('/api/admin/my-profile/avatar'); toast('Picture removed.', 'good'); Staff.me.avatar = null; redraw(out.staff); Staff.refreshChrome(); }
              catch (err) { toast(err.message, 'bad'); }
            } }, 'Remove') : null),
          el('span.hintline', {}, 'PNG, JPEG, GIF or WebP. It is cropped to a square. Other staff see it in chat and on your profile.')),
        el('form.pe-form', { onsubmit: async (e) => {
          e.preventDefault();
          try {
            const out = await api.put('/api/admin/my-profile', { status: status.value, about: about.value });
            toast('Profile saved.', 'good');
            Staff.me.status = out.staff.status;
            redraw(out.staff);
            Staff.refreshChrome();
          } catch (err) { toast(err.message, 'bad'); }
        } },
          el('label.field', {}, el('span', {}, 'Status'), status, el('span.hint', {}, 'One short line shown under your name.')),
          el('label.field', {}, el('span', {}, 'About me'), about),
          el('div.btnrow', {}, el('button.btn-primary', { type: 'submit' }, 'Save profile')))));
  }

  Staff.register({
    id: 'myid', label: 'My profile', group: 'Console', perm: 'staff.access',
    // Not in the list any more: the same things are under your picture at the top right.
    when: () => false,
    async render(host) {
      let shown = false;
      const draw = async (fresh) => {
        const s = fresh || (await api.get('/api/admin/my-staff-id')).staff;
        const text = `${s.name}\nPassword: ${s.password}\nSite: ${location.origin}`;
        fill(host,
          Staff.header('My profile', 'How you appear to the rest of the staff. Your password and sign-in barcode are also under your name at the top right → My profile.'),
          el('div.view-body', {},
            profilePanel(s, draw),
            el('section.panel', {},
              s.canRename ? el('div.panel-head', {}, el('h2', {}, 'About you'), el('span.spacer'),
                el('button.btn-sm', { type: 'button', onclick: async () => {
                  const out = await Staff.dialog({
                    title: 'Change your name',
                    body: 'This is the name staff see on your messages, in chat and in the logs. Older log entries keep the name you had then.',
                    fields: [
                      el('label.field', {}, el('span', {}, 'Name'), el('input', { type: 'text', name: 'name', value: s.name, maxlength: 60, required: true })),
                      el('label.field', {}, el('span', {}, 'Email (optional)'), el('input', { type: 'email', name: 'email', value: s.email || '', maxlength: 120 })),
                    ],
                    onSave: (form) => api.put('/api/admin/my-staff-id', { name: form.name.value, email: form.email.value }),
                  });
                  if (out && out.staff) { toast('Saved.', 'good'); location.reload(); }
                } }, 'Change name')) : null,
              el('div.panel-body', {},
                el('div.kv', {},
                  [['Staff ID', `#${s.id}`], ['Name', s.name], ['Email', s.email || 'none on file'], ['Roles', s.roleName],
                   ['Created', `${whenFull(s.createdAt)}${s.createdBy ? ` by ${s.createdBy}` : ''}`],
                   ['Signed in on', `${s.devices} device${s.devices === 1 ? '' : 's'}`]].map(([k, v]) =>
                    el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v })))))),
            signInCodePanel(),
          ),
        );
      };
      await draw();
    },
  });

  /* ============================== applications ============================= */

  const STATUS = { submitted: 'New', reviewing: 'Reviewing', accepted: 'Accepted', declined: 'Denied' };
  /* The list is grouped in this order. */
  const APP_GROUPS = ['submitted', 'reviewing', 'accepted', 'declined'];
  const apps = { list: [], questions: [], intro: '', roles: [], openId: null, open: false };

  async function loadApps() {
    Object.assign(apps, await api.get('/api/admin/apps'));
    apps.list = apps.applications;
    apps.presence = Object.fromEntries(apps.list.map((a) => [a.id, a.presence || '']));
  }

  const Q_TYPES = [
    ['short', 'Text box — one line'],
    ['long', 'Text box — paragraph'],
    ['choice', 'Choose one — circles'],
    ['checks', 'Tick any — checkboxes'],
    ['select', 'Choose one — dropdown'],
  ];
  const hasOptions = (type) => ['choice', 'checks', 'select'].includes(type);
  const asQuestion = (q) => (typeof q === 'string'
    ? { label: q, type: 'long', options: [], required: true }
    : { label: q.label || '', type: q.type || 'long', options: [...(q.options || [])], required: q.required !== false, note: q.note || '' });

  /* The form builder: each question has its wording, what kind of answer it
     takes, the choices if it has any, and whether it can be left blank. */
  async function editQuestions(redraw) {
    const draft = apps.questions.map(asQuestion);
    const rows = el('div.qedit');
    let dragFrom = null;

    const paint = () => fill(rows, draft.map((q, i) => {
      const options = el('textarea', { rows: '3', 'aria-label': `Choices for question ${i + 1}`, placeholder: 'One choice per line' });
      options.value = q.options.join('\n');
      options.addEventListener('input', () => { q.options = options.value.split('\n').map((o) => o.trim()).filter(Boolean); });

      /* Drag a question by its handle to move it. The row is only draggable
         while the handle is held, so selecting text in the boxes still works.
         Up and Down stay for keyboards and touch screens. */
      const rowNode = el('div.qedit-row', {
        ondragstart: (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); rowNode.classList.add('dragging'); },
        ondragend: () => { dragFrom = null; rowNode.draggable = false; $$('.qedit-row', rows).forEach((n) => n.classList.remove('dragging', 'over-top', 'over-bottom')); },
        ondragover: (e) => {
          if (dragFrom === null || dragFrom === i) return;
          e.preventDefault();
          const lower = e.clientY > rowNode.getBoundingClientRect().top + rowNode.offsetHeight / 2;
          rowNode.classList.toggle('over-bottom', lower);
          rowNode.classList.toggle('over-top', !lower);
        },
        ondragleave: () => rowNode.classList.remove('over-top', 'over-bottom'),
        ondrop: (e) => {
          if (dragFrom === null || dragFrom === i) return;
          e.preventDefault();
          const lower = rowNode.classList.contains('over-bottom');
          const [moved] = draft.splice(dragFrom, 1);
          let to = i - (dragFrom < i ? 1 : 0) + (lower ? 1 : 0);
          draft.splice(Math.max(0, Math.min(draft.length, to)), 0, moved);
          dragFrom = null;
          paint();
        },
      },
        ...(q.type === 'section' ? [
        /* A section: where a new page of the form starts. */
        el('div.qedit-top.qedit-section', {},
          el('button.draghandle', {
            type: 'button', title: 'Drag to move this question', 'aria-label': `Drag question ${i + 1} to move it`,
            onmousedown: () => { rowNode.draggable = true; },
            onmouseup: () => { rowNode.draggable = false; },
            ontouchstart: () => { rowNode.draggable = true; },
          }, el('i'), el('i'), el('i')),
          el('span.tag', {}, 'Section'),
          el('input', { type: 'text', maxlength: 200, value: q.label, placeholder: 'Section title', 'aria-label': 'Section title',
                        oninput: (e) => { q.label = e.target.value; } }),
        ),
        el('div.qedit-opts', {},
          el('input.qedit-note', { type: 'text', maxlength: 300, value: q.note || '', placeholder: 'A line under the title (optional)', 'aria-label': 'Section description',
                        oninput: (e) => { q.note = e.target.value; } }),
          el('span.spacer'),
          el('button.btn-sm', { type: 'button', disabled: i === 0, onclick: () => { draft.splice(i - 1, 0, draft.splice(i, 1)[0]); paint(); } }, 'Up'),
          el('button.btn-sm', { type: 'button', disabled: i === draft.length - 1, onclick: () => { draft.splice(i + 1, 0, draft.splice(i, 1)[0]); paint(); } }, 'Down'),
          el('button.btn-sm.btn-danger', { type: 'button', onclick: () => { draft.splice(i, 1); paint(); } }, 'Remove'),
        ),
        ] : [
        el('div.qedit-top', {},
          el('button.draghandle', {
            type: 'button', title: 'Drag to move this question', 'aria-label': `Drag question ${i + 1} to move it`,
            onmousedown: () => { rowNode.draggable = true; },
            onmouseup: () => { rowNode.draggable = false; },
            ontouchstart: () => { rowNode.draggable = true; },
          }, el('i'), el('i'), el('i')),
          el('span.num', { text: String(draft.slice(0, i + 1).filter((x) => x.type !== 'section').length) }),
          el('input', { type: 'text', maxlength: 200, value: q.label, placeholder: 'The question', 'aria-label': `Question ${i + 1}`,
                        oninput: (e) => { q.label = e.target.value; } }),
        ),
        el('div.qedit-opts', {},
          el('select', { 'aria-label': 'Kind of answer', onchange: (e) => { q.type = e.target.value; if (hasOptions(q.type) && !q.options.length) q.options = ['Yes', 'No']; paint(); } },
            Q_TYPES.map(([v, l]) => el('option', { value: v, selected: q.type === v }, l))),
          el('label.check', {},
            el('input', { type: 'checkbox', checked: q.required, onchange: (e) => { q.required = e.target.checked; } }),
            el('span', {}, 'Has to be answered')),
          el('span.spacer'),
          el('button.btn-sm', { type: 'button', disabled: i === 0, onclick: () => { draft.splice(i - 1, 0, draft.splice(i, 1)[0]); paint(); } }, 'Up'),
          el('button.btn-sm', { type: 'button', disabled: i === draft.length - 1, onclick: () => { draft.splice(i + 1, 0, draft.splice(i, 1)[0]); paint(); } }, 'Down'),
          el('button.btn-sm.btn-danger', { type: 'button', disabled: draft.filter((x) => x.type !== 'section').length === 1, onclick: () => { draft.splice(i, 1); paint(); } }, 'Remove'),
        ),
        hasOptions(q.type) ? el('label.field.qedit-choices', {}, el('span', {}, 'Choices'), options) : null,
        ]),
      );
      return rowNode;
    }));
    paint();

    const intro = el('textarea', { name: 'intro', maxlength: 600 });
    intro.value = apps.intro;

    const add = (type) => el('button.btn-sm', { type: 'button', onclick: () => {
      draft.push({ label: '', type, options: hasOptions(type) ? ['Yes', 'No'] : [], required: true });
      paint();
      rows.lastChild.querySelector('input[type="text"]').focus();
    } }, `+ ${{ short: 'Text box', long: 'Paragraph', choice: 'Choose one', checks: 'Checkboxes', select: 'Dropdown' }[type]}`);

    const ok = await Staff.dialog({
      title: 'Application form',
      body: 'What an applicant is asked on the Staff Apps page. Drag a question by the grip on its left to rearrange, or use Up and Down. Applications already sent keep the questions they answered.',
      wide: true, big: true,
      fields: [
        el('label.field', {}, el('span', {}, 'Line at the top of the page'), intro),
        rows,
        el('div.btnrow.qedit-add', {}, el('span.tag', {}, 'Add a question'), Q_TYPES.map(([type]) => add(type))),
        el('div.btnrow.qedit-add', {}, el('span.tag', {}, 'Split into pages'),
          el('button.btn-sm', { type: 'button', onclick: () => { draft.push({ label: '', type: 'section', options: [], required: false, note: '' }); paint(); rows.lastChild.querySelector('input[type="text"]').focus(); } }, '+ New section'),
          el('small.hintline', {}, 'Each section is its own page: applicants press Next to go on to it.')),
      ],
      onSave: () => api.put('/api/admin/apps/questions', { questions: draft, intro: intro.value }),
    });
    if (ok) { toast('Form saved.', 'good'); redraw(); }
  }

  /* ----- the discussion about one application -----
     Two sides: "With applicant" (the applicant sees it on their Staff Apps
     page while it is on) and "Staff only". Whoever manages discussions turns
     the applicant's chat on and off, mutes it, ends the whole thing, and sets
     who may do what in it. It keeps itself up to date while it is open. */
  /* ----- the numbers for unread discussion messages -----
     Anything on the page with data-unread="<application id>" (the whole
     discussion) or "<id>:applicant" / "<id>:staff" (one side) shows its count. */
  /* Whether an applicant is on the site now: a dot (and, with data-pres-word, the word). Kept current with the numbers. */
  const PRES = { online: 'Online', idle: 'Idle', dnd: 'Do Not Disturb', offline: 'Offline' };
  const presDot = (id, word) => el(`span.app-pres${word ? '.worded' : ''}`, { dataset: { pres: String(id), presWord: word ? '1' : '' } });
  function paintPresence() {
    $$('[data-pres]').forEach((node) => {
      const st = (apps.presence || {})[node.dataset.pres] || '';
      if (node.dataset.shown === st) return;
      node.dataset.shown = st; node.hidden = !st; node.title = st ? `The applicant is ${PRES[st].toLowerCase()}` : '';
      fill(node, st ? el(`i.presdot.${st}`) : null, st && node.dataset.presWord ? el('span', { text: PRES[st] }) : null);
    });
  }
  function paintUnread() {
    paintPresence();
    const by = apps.unread || {};
    $$('[data-unread]').forEach((node) => {
      const [id, room] = node.dataset.unread.split(':');
      const u = by[id] || { applicant: 0, staff: 0 };
      const n = room ? u[room] || 0 : (u.applicant || 0) + (u.staff || 0);
      node.textContent = n ? String(n) : ''; node.hidden = !n;
    });
  }
  async function loadUnread() {
    try { const out = await api.get('/api/appdisc/unread'); apps.unread = out.byApp || {}; if (out.presence) apps.presence = out.presence; paintUnread(); Staff.overview = { ...(Staff.overview || {}), appUnread: out.total }; Staff.pips.apps = ((Staff.overview && Staff.overview.newApps) || 0) + out.total; Staff.paintPips(); }
    catch { /* an older server, or next time */ }
  }
  const unreadPip = (key) => el('i.pip.disc-pip', { hidden: true, dataset: { unread: String(key) } });

  function discussion(app) {
    const host = el('div.panel-body.disc', {}, el('div.empty', {}, 'Loading…'));
    let info = null, msgs = [], last = 0, sig = '', stopped = false;
    let room = apps.room === 'staff' ? 'staff' : 'applicant';
    const logEl = el('div.disc-log', { role: 'log', 'aria-live': 'polite' }), top = el('div.disc-top'), foot = el('div.disc-foot');
    const timer = setInterval(() => { if (!document.hidden) pull(); }, 3000);
    apps.discStop = () => { stopped = true; clearInterval(timer); };
    const act = async (body, said) => {
      try { const out = await api.put(`/api/appdisc/${app.id}/state`, body); info.state = out.state; info.can = out.can; if (said) toast(said, 'good'); paintTop(true); }
      catch (err) { toast(err.message, 'bad'); paintTop(true); }
    };
    let editing = null, rev = null;
    const again = () => { msgs = []; last = 0; return pull(); };
    /* Edit is for your own message and leaves no mark; Delete is for your own, or anybody's with that permission. */
    const editBox = (m) => {
      const box = el('textarea.disc-edit', { rows: 2, maxlength: 2000, 'aria-label': 'Edit your message' }); box.value = m.body;
      const save = async () => {
        const text = box.value.trim();
        if (!text) return toast('A message cannot be empty. Delete it instead.', 'bad');
        try { await api.patch(`/api/appdisc/${app.id}/messages/${m.id}`, { body: text }); editing = null; await again(); }
        catch (err) { toast(err.message, 'bad'); }
      };
      box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { editing = null; paintLog(); } if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } });
      setTimeout(() => { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }, 0);
      return el('div.disc-editwrap', {}, box, el('div.disc-acts', {},
        el('button.btn-sm.btn-primary', { type: 'button', onclick: save }, 'Save'), el('button.btn-sm', { type: 'button', onclick: () => { editing = null; paintLog(); } }, 'Cancel')));
    };
    const remove = async (m) => {
      if (!(await confirmBox({ title: 'Delete this message?', body: m.mine ? 'It is removed for everybody who can read this side.' : `It is removed for everybody, ${m.author} included. This is written in the change log.`, confirmLabel: 'Delete', danger: true }))) return;
      try { await api.del(`/api/appdisc/${app.id}/messages/${m.id}`); await again(); } catch (err) { toast(err.message, 'bad'); }
    };
    const acts = (m) => {
      const c = info.can, open = !info.state.ended;
      const edit = m.mine && !m.fromApplicant && c.editOwn && open, del = (m.mine && !m.fromApplicant && c.deleteOwn && open) || (c.deleteAny && (open || c.manage));
      return edit || del ? el('span.disc-acts', {},
        edit ? el('button.disc-act', { type: 'button', title: 'Edit silently: nothing marks it as edited', onclick: () => { editing = m.id; paintLog(); } }, 'Edit') : null,
        del ? el('button.disc-act.danger', { type: 'button', onclick: () => remove(m) }, 'Delete') : null) : null;
    };
    const paintLog = () => {
      const atEnd = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 60;
      fill(logEl, msgs.length ? msgs.map((m) => el(`div.disc-msg${m.mine ? '.mine' : ''}${m.fromApplicant ? '.applicant' : ''}`, {},
        el('div.disc-meta', {}, el('b', { text: m.mine ? 'You' : m.author }), m.fromApplicant ? el('span.disc-tag', {}, 'applicant') : null, el('time', { datetime: m.createdAt, text: whenFull(m.createdAt) }), editing === m.id ? null : acts(m)),
        editing === m.id ? editBox(m) : el('p', { text: m.body })))
        : el('div.empty', {}, room === 'applicant' ? 'Nothing has been said to the applicant yet.' : 'Nothing here yet. This side is only for staff: the applicant never sees it.'));
      if (atEnd) logEl.scrollTop = logEl.scrollHeight;
    };
    /* The buttons and the box. Drawn again only when something about them changed, so what is being typed is kept. */
    const paintTop = (force) => {
      const st = info.state, can = info.can;
      const now = JSON.stringify([{ ...st, rev: 0 }, can, room]);
      if (!force && now === sig) return;
      sig = now;
      if (room === 'applicant' && !can.applicantRead) room = 'staff';
      const pickRoom = (r) => { if (room === r) return; room = r; apps.room = r; msgs = []; last = 0; fill(logEl, el('div.empty', {}, 'Loading…')); paintTop(true); pull(); };
      fill(top,
        el('div.seg.disc-rooms', { role: 'tablist', 'aria-label': 'Which side of the discussion' },
          can.applicantRead ? el('button', { type: 'button', role: 'tab', 'aria-selected': room === 'applicant' ? 'true' : 'false', onclick: () => pickRoom('applicant') }, 'With applicant', unreadPip(`${app.id}:applicant`)) : null,
          el('button', { type: 'button', role: 'tab', 'aria-selected': room === 'staff' ? 'true' : 'false', onclick: () => pickRoom('staff') }, 'Staff only', unreadPip(`${app.id}:staff`))),
        el('div.disc-state', {},
          el(`span.pill${st.ended ? '.app-declined' : st.applicantOn ? '.app-accepted' : ''}`, { text: st.ended ? 'Ended' : st.applicantOn ? (st.muted ? 'Applicant chat on · muted' : 'Applicant chat on') : 'Applicant chat off' })),
        can.manage ? el('div.disc-controls', {},
          el('button.btn-sm', { type: 'button', disabled: st.ended, 'aria-pressed': st.applicantOn ? 'true' : 'false', title: st.applicantOn ? 'Turn it off: the chat disappears for the applicant and nothing can be sent' : 'Turn it on: the applicant sees this chat on their Staff Apps page and can answer',
            onclick: () => act({ applicantOn: !st.applicantOn }, st.applicantOn ? 'Applicant chat is off. It is gone from their page.' : 'Applicant chat is on. They can see it and answer.') }, st.applicantOn ? 'Turn applicant chat off' : 'Turn applicant chat on'),
          el('label.check.disc-mute', { title: 'Muted: neither you nor the applicant can write. They can still read it.' },
            el('input', { type: 'checkbox', checked: st.muted, disabled: st.ended, onchange: (e) => act({ muted: e.target.checked }, e.target.checked ? 'Muted: nobody can write to the applicant, and they cannot write.' : 'Unmuted.') }), el('span', {}, 'Mute')),
          el('label.check.disc-mute', { title: 'Whether the applicant may change what their own messages say' },
            el('input', { type: 'checkbox', checked: st.applicantEdit, disabled: st.ended, onchange: (e) => act({ applicantEdit: e.target.checked }, e.target.checked ? 'The applicant can edit their own messages.' : 'The applicant cannot edit messages.') }), el('span', {}, 'Applicant can edit')),
          el('label.check.disc-mute', { title: 'Whether the applicant may remove their own messages' },
            el('input', { type: 'checkbox', checked: st.applicantDelete, disabled: st.ended, onchange: (e) => act({ applicantDelete: e.target.checked }, e.target.checked ? 'The applicant can delete their own messages.' : 'The applicant cannot delete messages.') }), el('span', {}, 'Applicant can delete')),
          el('button.btn-sm', { type: 'button', onclick: () => Staff.overridesDialog({
            url: `/api/appdisc/${app.id}/overrides`, title: `Who can do what — ${app.staff.name}’s discussion`,
            lead: 'What a role or a person may do in this one discussion, on top of their usual permissions. Default leaves it to their roles. The owner and anybody who manages discussions are never affected.',
            where: 'in this discussion only', managers: 'manages discussions', saved: 'Saved for this discussion.',
            empty: 'Nothing is set for this discussion: everybody has their usual permissions here. Add a role or a person to change that.' }) }, 'Permissions'),
          st.ended
            ? el('button.btn-sm', { type: 'button', onclick: () => act({ ended: false }, 'Discussion reopened.') }, 'Reopen')
            : el('button.btn-sm.btn-danger', { type: 'button', onclick: async () => {
                if (!(await confirmBox({ title: 'End this discussion?', body: `Both sides close: the chat disappears for ${app.staff.name}, and staff can read but not write. You can reopen it later.`, confirmLabel: 'End discussion', danger: true }))) return;
                act({ ended: true }, 'Discussion ended for the applicant and for staff.');
              } }, 'End')) : null);
      const shut = st.ended ? `This discussion has ended${st.endedBy ? ` (${st.endedBy})` : ''}. It can be read but nobody can write in it.`
        : room === 'applicant' ? (!st.applicantOn ? 'The applicant’s chat is off: they do not see this chat and nothing can be sent. Turn it on to write to them.'
          : st.muted ? 'Muted: nobody can write here, the applicant included. They can still read it.'
          : !can.applicantWrite ? 'You can read this but not write to the applicant.' : '')
        : (!can.staffWrite ? 'You can read this discussion but not write in it.' : '');
      fill(foot, shut ? el('div.cl-locked', { text: shut }) : Thread.composer({
        placeholder: room === 'applicant' ? `Message ${app.staff.name} — they see this` : 'Message staff — the applicant never sees this',
        emoji: true,
        onSend: async (text) => { await api.post(`/api/appdisc/${app.id}/messages`, { room, body: text }); await pull(); },
      }));
    };
    async function pull() {
      if (stopped) return;
      const asked = room;
      try {
        const out = await api.get(`/api/appdisc/${app.id}/messages?room=${asked}&after=${last}`);
        if (stopped || asked !== room) return;
        info = { state: out.state, can: out.can };
        /* The side on screen is read; the other side's number is kept up to date. */
        if (out.unread) { apps.unread = { ...(apps.unread || {}), [app.id]: out.unread }; paintUnread(); }
        /* A message was edited or deleted: this side is read again from the start (not while you are editing one yourself). */
        if (rev !== null && out.state.rev !== rev && last && !editing) { rev = out.state.rev; return again(); }
        rev = out.state.rev;
        if (out.messages.length) { msgs = msgs.concat(out.messages); last = msgs[msgs.length - 1].id; paintLog(); } else if (!logEl.firstChild || logEl.textContent === 'Loading…') paintLog();
        paintTop(false);
      } catch (err) {
        if (err.status === 403 && asked === 'applicant') { room = 'staff'; msgs = []; last = 0; return pull(); }
        if (err.status === 404) { apps.discStop(); fill(host, el('div.empty', {}, 'You cannot open this discussion.')); }
      }
    }
    (async () => {
      try { info = await api.get(`/api/appdisc/${app.id}`); }
      catch (err) { apps.discStop(); return fill(host, el('div.empty', {}, err.status === 404 ? 'You cannot open the discussion of this application.' : err.message)); }
      if (stopped) return;
      fill(host, top, logEl, foot);
      paintTop(true);
      pull();
    })();
    return host;
  }

  function paintApps(host, redraw) {
    if (apps.discStop) { apps.discStop(); apps.discStop = null; }
    const ordered = APP_GROUPS.flatMap((g) => apps.list.filter((a) => a.status === g));
    const current = apps.list.find((a) => a.id === apps.openId) || ordered[0] || null;
    const mayDecide = Staff.can('apps.decide');
    apps.openId = current ? current.id : null;

    const decide = async (payload, done) => {
      try { apps.list = (await api.patch(`/api/admin/apps/${current.id}`, payload)).applications; toast(done, 'good'); Staff.refreshOverview(); paintApps(host, redraw); }
      catch (err) { toast(err.message, 'bad'); }
    };

    let pane = el('div.empty', {}, 'Nobody has applied yet. Open applications to every account with the button above, or give one account the Staff Apps tab through a role.');
    if (current) {
      const note = el('textarea', { maxlength: 1000, placeholder: 'A note the applicant sees with the decision — optional.' });
      note.value = current.note || '';
      pane = el('div', {},
        el('div.convo-head', {},
          el('div.grow', {},
            el('h2', {}, el('span', { text: current.staff.name }), presDot(current.id, true)),
            el('div.who', { text: `${current.staff.email || 'no email'} · ${current.staff.hasId ? `on staff, ${current.staff.roleName}` : 'not on staff'} · sent ${whenFull(current.createdAt)}${current.reviewedBy ? ` · last touched by ${current.reviewedBy}` : ''}` })),
          el(`span.pill.app-${current.status}`, { text: STATUS[current.status] || current.status })),
        el('div.panel-body', {},
          current.answers.map((x) => el('div.qa', {}, el('span.q', { text: x.q }), el('p.a', { class: x.a ? '' : 'blank', text: x.a || 'left blank' }))),
          el('label.field', {}, el('span', {}, 'Note to the applicant'), note),
          el('div.btnrow', {},
            Staff.can('apps.mark') || mayDecide ? el('button.btn-sm', { onclick: () => decide({ status: 'reviewing', note: note.value }, 'Marked as being reviewed.') }, 'Mark reviewing') : null,
            mayDecide ? el('button.btn-primary.btn-sm', { onclick: () => decide({ status: 'accepted', note: note.value }, 'Accepted. They have been told.') }, 'Accept') : null,
            mayDecide ? el('button.btn-sm.btn-danger', { onclick: () => decide({ status: 'declined', note: note.value }, 'Declined. They have been told.') }, 'Decline') : null,
            el('button.btn-sm', { onclick: () => decide({ note: note.value }, 'Note saved.') }, 'Save note only'),
            mayDecide && !current.canReapply ? el('button.btn-sm', { onclick: async () => {
              if (!(await confirmBox({ title: 'Give another chance?', body: `${current.staff.name} will be able to fill in the form and send it once more. They are told.`, confirmLabel: 'Let them apply again' }))) return;
              try { apps.list = (await api.post(`/api/admin/apps/${current.id}/reapply`)).applications; toast('They can apply again.', 'good'); paintApps(host, redraw); }
              catch (err) { toast(err.message, 'bad'); }
            } }, 'Let them apply again') : null,
            current.canReapply ? el('span.hintline', {}, 'They have been given another chance and have not re-sent yet.') : null,
            el('span.spacer'),
            mayDecide ? el('button.btn-sm.btn-danger', {
              onclick: async () => {
                if (!(await confirmBox({ title: 'Remove this application?', body: `${current.staff.name} will be able to send a new one.`, confirmLabel: 'Remove', danger: true }))) return;
                try { apps.list = (await api.del(`/api/admin/apps/${current.id}`)).applications; apps.openId = null; paintApps(host, redraw); }
                catch (err) { toast(err.message, 'bad'); }
              },
            }, 'Remove') : null,
          ),
          current.status === 'accepted'
            ? el('p.hintline', {}, Staff.can('staff.manage')
                ? [current.staff.hasId ? 'Accepting does not change what they can open. Give them a staff role under ' : 'Accepting does not make them staff. Give their account roles under ', el('a', { href: '#team' }, 'Add and manage staff'), '.']
                : 'Accepting does not change what they can open — somebody who manages staff has to give them roles.')
            : null,
        ));
    }

    /* Two tabs over an application: what they sent, and the discussion about it. */
    if (current && (Staff.me.isOwner || Staff.can('apps.discuss') || Staff.can('apps.discuss_manage'))) {
      const body = pane.querySelector('.panel-body');
      const tab = apps.tab === 'disc' ? 'disc' : 'app';
      body.before(el('div.seg.app-tabs', { role: 'tablist', 'aria-label': 'Application or discussion' },
        [['app', 'Application'], ['disc', 'Discussion']].map(([k, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', onclick: () => { if (apps.tab === k) return; apps.tab = k; paintApps(host, redraw); } }, label, k === 'disc' ? unreadPip(current.id) : null))));
      if (tab === 'disc') body.replaceWith(discussion(current));
    }

    fill(host,
      Staff.header('Staff applications',
        apps.open
          ? 'Applications are open: every signed-in account sees the Staff Apps tab, and a guest who presses it is taken to make an account. Each person can apply once; accepting or declining tells them, and a declined person cannot apply again unless you give them another chance.'
          : 'Applications are closed to everybody except accounts given the Staff Apps tab through a role. Open them to let every account apply.',
        mayDecide ? el(`button${apps.open ? '' : '.btn-primary'}`, { onclick: async () => {
          try { apps.open = (await api.put('/api/admin/apps/open', { open: !apps.open })).open; toast(apps.open ? 'Applications are open to every account.' : 'Applications are closed.', 'good'); paintApps(host, redraw); }
          catch (err) { toast(err.message, 'bad'); }
        } }, apps.open ? 'Close applications' : 'Open applications to everyone') : null,
        el('button.btn-primary', { onclick: () => editQuestions(redraw) }, 'Edit the form')),
      el('div.two-col', {},
        el('div.rolelist', {},
          apps.list.length
            ? APP_GROUPS.map((g) => {
                const inGroup = apps.list.filter((a) => a.status === g);
                return [el('div.appgroup', {}, el('b', { text: STATUS[g] }), el('span.count', { text: String(inGroup.length) })),
                  inGroup.length ? inGroup.map((a) => el('button.rolecard', { 'aria-current': a.id === apps.openId ? 'true' : 'false', onclick: () => { apps.openId = a.id; paintApps(host, redraw); phoneFocus('#view .two-col > .panel'); } },
                    el('div.top', {}, presDot(a.id, false), el('b', { text: a.staff.name }), unreadPip(a.id), el('span.rank', { text: ago(a.updatedAt) })),
                    el('small', { text: a.canReapply ? 'Given another chance' : (a.staff.email || STATUS[a.status]) })))
                  : el('div.appgroup-none', {}, 'None')];
              })
            : el('div.hintline', {}, 'No applications.')),
        el('section.panel', {}, pane),
      ),
    );
    paintUnread();
  }

  Staff.register({
    id: 'apps', label: 'Applications', group: 'Team', perm: ['apps.review', 'apps.decide', 'apps.mark', 'apps.discuss'],
    async render(host) {
      const unreadTimer = setInterval(() => { if (!document.hidden) loadUnread(); }, 5000);
      Staff.onLeave(() => { clearInterval(unreadTimer); if (apps.discStop) { apps.discStop(); apps.discStop = null; } });
      loadUnread();
      const redraw = async () => { await loadApps(); paintApps(host, redraw); };
      await redraw();
    },
  });
})();
