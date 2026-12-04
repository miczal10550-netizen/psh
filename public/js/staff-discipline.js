/* Staff -> Discipline and Staff -> Staff Activity.

   Discipline: everybody on staff on one page with their strikes and whether
   they are suspended, and the buttons to give a strike, suspend, or lift a
   suspension, without opening each person. (The third strike removes them
   from staff; see routes/admin.js.)

   Staff Activity: how much each person has done in the last 7 or 30 days --
   ticket replies, tickets taken and closed, chat messages -- and when they
   were last on. */
(() => {
  const { el, fill, api, toast, ago, whenFull } = window.UI;
  const SUSPEND = [[1, '1 hour'], [6, '6 hours'], [24, '1 day'], [72, '3 days'], [168, '1 week'], [720, '30 days']];

  Staff.register({
    id: 'discipline', label: 'Discipline', group: 'Staff', perm: ['staff.manage', 'staff.suspend', 'staff.strike'],
    also: () => Staff.hasGrants(['suspend', 'strike']),
    async render(host) {
      const body = el('div.view-body');
      let staff = [];
      const act = async (job, done) => { try { const out = await job(); if (out && out.removed) toast('They reached 3 strikes and were removed from staff.', 'good'); else if (done) toast(done, 'good'); await load(); } catch (err) { toast(err.message, 'bad'); } };
      const strike = async (s) => {
        const left = (s.strikeLimit || 3) - s.strikes.length;
        const out = await Staff.dialog({
          title: `Give ${s.name} a strike`, saveLabel: left <= 1 ? 'Give Strike and Remove' : 'Give Strike', danger: true,
          body: left <= 1 ? `This is their strike ${s.strikeLimit || 3}: they will be removed from staff straight away.` : `This is strike ${s.strikes.length + 1} of ${s.strikeLimit || 3}.`,
          fields: [el('label.field', { 'data-field': 'reason' }, el('span', {}, 'Reason'), el('input', { type: 'text', name: 'reason', maxlength: 300, required: true, autocomplete: 'off' }))],
          onSave: (form) => api.post(`/api/admin/staff/${s.id}/strikes`, { reason: form.elements.reason.value }),
        });
        if (out) { toast(out.removed ? `${s.name} reached ${out.count} strikes and was removed from staff.` : `Strike ${out.count} given.`, 'good'); load(); }
      };
      const row = (s) => {
        /* Each button on its own: the general permission (only for people below me),
           or a person permission for exactly this person. */
        const mayStrike = !s.locked && ((s.manageable && Staff.canGeneral('strike')) || Staff.granted('strike', s.id));
        const maySuspend = !s.locked && ((s.manageable && Staff.canGeneral('suspend')) || Staff.granted('suspend', s.id));
        const can = mayStrike || maySuspend;
        return el(`div.dc-row${s.suspendedUntil ? '.susp' : ''}`, {},
          avatarNode(s.name, s.color, s.avatar),
          el('div.dc-who', {}, roleName(s.name, s.color), el('small', { text: (s.roles || []).map((r) => r.name).join(', ') || 'no role' })),
          el('div.dc-strikes', { title: `${s.strikes.length} of ${s.strikeLimit || 3} strikes` },
            Array.from({ length: s.strikeLimit || 3 }, (_, i) => el(`i${i < s.strikes.length ? '.on' : ''}`)),
            el('span', { text: `${s.strikes.length} / ${s.strikeLimit || 3}` })),
          el('div.dc-state', {}, s.suspendedUntil ? el('span.pill.high', { title: whenFull(s.suspendedUntil) }, `Suspended until ${whenFull(s.suspendedUntil)}`) : s.strikes.length ? el('small', { text: `Last: ${s.strikes[s.strikes.length - 1].reason}` }) : el('small.dim', {}, 'Clean record')),
          can ? el('div.dc-acts', {},
            mayStrike ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => strike(s) }, 'Strike') : null,
            !maySuspend ? null : s.suspendedUntil
              ? el('button.btn-sm', { type: 'button', onclick: () => act(() => api.put(`/api/admin/staff/${s.id}/suspend`, { hours: 0 }), 'Suspension lifted.') }, 'Lift')
              : el('button.btn-sm', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => Menu.open(e.currentTarget, SUSPEND.map(([hours, label]) => ({ label, onClick: async () => {
                /* The reason is shown to them on their Staff tab. */
                const out = await Staff.dialog({ title: `Suspend ${s.name} for ${label}`, saveLabel: 'Suspend', danger: true,
                  body: 'They keep their account and lose staff access until the time is up. They see how long and the reason.',
                  fields: [el('label.field', {}, el('span', {}, 'Reason (they will see it)'), el('input', { type: 'text', name: 'reason', maxlength: 200, autocomplete: 'off' }))],
                  onSave: (form) => api.put(`/api/admin/staff/${s.id}/suspend`, { hours, reason: form.elements.reason.value }) });
                if (out) { toast(`Suspended for ${label}.`, 'good'); load(); }
              } })), { title: `Suspend ${s.name} for` }) }, 'Suspend'),
            Staff.can('staff.manage') || Staff.can('staff.view') ? el('button.btn-sm', { type: 'button', onclick: () => { Staff.pendingPerson = s.id; location.hash = 'team'; } }, 'Open') : null) : el('div.dc-acts', {}, s.locked ? el('small.dim', {}, 'Owner') : Staff.me && s.id === Staff.me.staffId ? el('small.dim', {}, 'You') : el('small.dim', {}, 'Ranks above you')));
      };
      const paint = () => {
        const watched = staff.filter((s) => s.strikes.length || s.suspendedUntil);
        fill(body,
          el('div.stats', {},
            Staff.stat('On staff', staff.length),
            Staff.stat('With strikes', staff.filter((s) => s.strikes.length).length, true),
            Staff.stat('Suspended', staff.filter((s) => s.suspendedUntil).length, true)),
          watched.length ? Staff.panel('Needs watching', el('div.dc-list', {}, watched.map(row))) : null,
          Staff.panel('Everybody on staff', staff.length ? el('div.dc-list', {}, staff.map(row)) : el('div.empty', {}, 'Nobody is on staff yet')),
          el('p.hintline', {}, 'Three strikes removes somebody from staff; their account stays. A suspension takes staff access away for the time chosen and gives it back by itself.'));
      };
      async function load() { staff = (await api.get('/api/admin/staff')).staff.filter((s) => !s.disabled).map((s) => ({ ...s, strikes: s.strikes || [] })); paint(); }
      fill(host, Staff.header('Discipline', ''), body);
      await load();
    },
  });

  Staff.register({
    id: 'activity2', label: 'Staff Activity', group: 'Staff', perm: 'staff.manage',
    async render(host) {
      const body = el('div.view-body');
      let people = [], span = 'week';
      const paint = () => {
        const total = (p) => p[span].replies + p[span].taken + p[span].closed + p[span].messages;
        const sorted = people.slice().sort((a, b) => total(b) - total(a) || a.name.localeCompare(b.name));
        const top = Math.max(1, ...sorted.map(total));
        fill(body,
          el('div.seg', { role: 'tablist', 'aria-label': 'Over how long' },
            [['week', 'Last 7 days'], ['month', 'Last 30 days']].map(([v, l]) => el('button', { type: 'button', role: 'tab', 'aria-selected': span === v ? 'true' : 'false', onclick: () => { span = v; paint(); } }, l))),
          Staff.panel('Who did what', sorted.length ? el('div.table-scroll', {}, el('table.grid.act-table', {},
            el('thead', {}, el('tr', {}, el('th', {}, 'Person'), el('th.right', {}, 'Ticket replies'), el('th.right', {}, 'Taken'), el('th.right', {}, 'Closed'), el('th.right', {}, 'Chat messages'), el('th', {}, 'Overall'), el('th', {}, 'Last on'))),
            el('tbody', {}, sorted.map((p) => el('tr', {},
              el('td.who', {}, el('span.act-who', {}, avatarNode(p.name, p.color, p.avatar, 'sm'), el('span', {}, roleName(p.name, p.color), el('small', { text: p.title })))),
              el('td.right', { text: String(p[span].replies) }),
              el('td.right', { text: String(p[span].taken) }),
              el('td.right', { text: String(p[span].closed) }),
              el('td.right', { text: String(p[span].messages) }),
              el('td', {}, el('span.act-bar', {}, el('i', { style: { width: `${total(p) ? Math.max(4, Math.round((total(p) / top) * 100)) : 0}%` } }))),
              el('td', {}, p.presence !== 'offline' ? el('span.act-on', {}, el(`i.presdot.${p.presence}`), p.presence === 'online' ? 'Online now' : 'Idle') : el('span', { text: p.lastSeenAt ? ago(p.lastSeenAt) : 'never' }))))))) : el('div.empty', {}, 'Nobody is on staff yet')));
      };
      async function load() { people = (await api.get('/api/admin/staff-activity')).people; paint(); }
      fill(host, Staff.header('Staff Activity', ''), body);
      await load();
      const timer = setInterval(() => { if (!document.hidden && Staff.current === 'activity2') load().catch(() => {}); }, 15000);
      Staff.onLeave(() => clearInterval(timer));
    },
  });

  /* My Strikes: everybody on staff can read their own record here -- how many
     strikes they have out of the limit, and for each one the reason, who gave
     it and when. A strike that is taken back disappears from the list. */
  Staff.register({
    id: 'mystrikes', label: 'My Strikes', group: 'General', perm: 'staff.access',
    async render(host) {
      const body = el('div.view-body');
      const paint = () => {
        const list = (Staff.overview && Staff.overview.myStrikes) || [], limit = (Staff.overview && Staff.overview.strikeLimit) || 3;
        fill(body,
          el('section.panel.ms-top', {}, el('div.panel-body', {},
            el('div.ms-count', {},
              el('b', { text: `${list.length} of ${limit}` }),
              el('div.dc-strikes', { title: `${list.length} of ${limit} strikes` }, Array.from({ length: limit }, (_, i) => el(`i${i < list.length ? '.on' : ''}`)))),
            el('p', {}, !list.length ? 'You have no strikes. Clean record.'
              : list.length >= limit - 1 ? `One more strike removes you from staff. Your account stays.`
              : `At ${limit} strikes you are removed from staff. Your account stays.`))),
          Staff.panel('Your Strikes', list.length
            ? el('div.strike-list', {}, list.map((s, i) => el('div.strike-item', {},
                el('small', { text: `Strike ${i + 1}` }),
                el('b', { text: s.reason }),
                el('small', { text: `${s.givenBy ? `Given by ${s.givenBy} · ` : ''}${whenFull(s.createdAt)} (${ago(s.createdAt)})` }))))
            : el('div.empty', {}, 'Nothing here')),
          el('p.hintline', {}, 'If you think a strike is wrong, talk to whoever gave it or to the owner. A strike that is taken back is removed from this list.'));
      };
      fill(host, Staff.header('My Strikes', ''), body);
      await Staff.refreshOverview(); paint();
      const timer = setInterval(async () => { if (!document.hidden && Staff.current === 'mystrikes') { await Staff.refreshOverview(); paint(); } }, 30000);
      Staff.onLeave(() => clearInterval(timer));
    },
  });
})();
