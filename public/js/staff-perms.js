/* Staff -> Permissions: one place for what every role and every person may do.

   The page itself is two short lists -- roles, people. Nothing is edited on
   it: clicking a row opens a box with every permission, sorted into groups,
   with a search at the top. That keeps a long list of permissions out of the
   way until it is wanted.

   A role's box is ticks. A person's box has three choices per permission:
   leave it to their roles, give it to them anyway, or take it away from them
   whatever their roles say. */
(() => {
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /* The box. `rows(perm)` draws the control for one permission and returns
     { node, on } where `on()` says whether it currently counts as allowed. */
  function openBox({ title, lead, catalog, control, canSave, onSave, extraTools }) {
    return new Promise((resolve) => {
      const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') close(null); };
      const groups = new Map();
      for (const p of catalog) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }

      const body = el('div.pm-body');
      const sections = [];
      for (const [group, perms] of groups) {
        const tally = el('small');
        const rows = perms.map((p) => {
          const c = control(p, () => refresh());
          const node = el('div.pm-row', { dataset: { find: `${p.label} ${p.note} ${group}`.toLowerCase() } },
            el('div.pm-what', {}, el('b', { text: p.label }), el('span', { text: p.note })), c.node);
          return { node, on: c.on };
        });
        const section = el('section.pm-group', {},
          el('button.pm-group-head', { type: 'button', 'aria-expanded': 'true', onclick: (e) => {
            const open = section.classList.toggle('shut') === false;
            e.currentTarget.setAttribute('aria-expanded', open ? 'true' : 'false');
          } }, el('span.pm-caret', { 'aria-hidden': 'true' }, '▾'), el('span', { text: group }), tally),
          el('div.pm-rows', {}, rows.map((r) => r.node)));
        sections.push({ section, rows, tally, total: perms.length });
        body.append(section);
      }
      const none = el('div.empty', { hidden: true }, 'No permission matches that.');
      body.append(none);
      function refresh() { for (const s of sections) s.tally.textContent = `${s.rows.filter((r) => r.on()).length} of ${s.total}`; }
      refresh();

      const search = el('input', { type: 'search', placeholder: 'Find a permission…', 'aria-label': 'Find a permission', oninput: (e) => {
        const q = e.target.value.trim().toLowerCase();
        let any = false;
        for (const s of sections) {
          let shown = 0;
          for (const r of s.rows) { const hit = !q || r.node.dataset.find.includes(q); r.node.hidden = !hit; if (hit) shown++; }
          s.section.hidden = !shown;
          if (q) s.section.classList.remove('shut');
          any = any || !!shown;
        }
        none.hidden = any;
      } });

      const save = el('button.btn-primary', { type: 'button', disabled: !canSave, onclick: async () => {
        save.disabled = true;
        try { await onSave(); close(true); }
        catch (err) { save.disabled = false; toast(err.message, 'bad'); }
      } }, 'Save');
      const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(null); } },
        el('div.modal.big.pm-box', {},
          el('h3', {}, title),
          lead ? el('p.dialog-lead', { text: lead }) : null,
          el('div.pm-tools', {}, search, ...(extraTools ? extraTools(refresh) : [])),
          body,
          el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => close(null) }, canSave ? 'Cancel' : 'Close'), canSave ? save : null)));
      document.body.append(back);
      document.addEventListener('keydown', onKey);
      if (!isTouch()) search.focus();
    });
  }

  Staff.register({
    id: 'perms', label: 'Permissions', group: 'Access', perm: 'roles.manage',
    async render(host) {
      let data = await api.get('/api/admin/permissions');
      let filter = '';
      const body = el('div.view-body');
      const mine = () => new Set(data.mine);
      const owner = () => !!Staff.me.isOwner;

      async function editRole(r) {
        const ticked = new Set(r.permissions);
        const boxes = [];
        const saved = await openBox({
          title: el('span', {}, 'Permissions for ', roleChip(r)),
          lead: r.owner ? 'The Owner role has every permission, now and whenever a new one is added. It cannot be changed.'
            : r.editable ? `Everybody with this role gets what is ticked. ${count(r.people, 'person')} ${r.people === 1 ? 'has' : 'have'} it.`
            : 'This role ranks at or above your own, so you can look but not change it.',
          catalog: data.catalog,
          canSave: r.editable,
          control: (p, changed) => {
            // Somebody who is not the owner can only hand out what they hold themselves.
            const locked = !r.editable || (!owner() && !mine().has(p.key) && !ticked.has(p.key));
            const box = el('input', { type: 'checkbox', checked: ticked.has(p.key), disabled: locked, 'aria-label': p.label,
              onchange: (e) => { e.target.checked ? ticked.add(p.key) : ticked.delete(p.key); changed(); } });
            boxes.push({ box, key: p.key, locked });
            return { node: el('label.pm-tick', {}, box, el('span', {}, locked && r.editable ? 'not yours to give' : '')), on: () => ticked.has(p.key) };
          },
          extraTools: r.editable ? (refresh) => {
            const setAll = (on) => { for (const b of boxes) { if (b.locked || b.box.closest('.pm-row').hidden) continue; b.box.checked = on; on ? ticked.add(b.key) : ticked.delete(b.key); } refresh(); };
            return [el('button.btn-sm', { type: 'button', onclick: () => setAll(true) }, 'Tick all shown'), el('button.btn-sm', { type: 'button', onclick: () => setAll(false) }, 'Untick all shown')];
          } : null,
          onSave: () => api.patch(`/api/admin/roles/${r.key}`, { permissions: Array.from(ticked) }),
        });
        if (saved) { toast('Role saved.', 'good'); data = await api.get('/api/admin/permissions'); paint(); }
      }

      async function editPerson(s) {
        const fromRoles = new Set(s.fromRoles);
        const allow = new Set(s.allow), deny = new Set(s.deny);
        const has = (key) => !deny.has(key) && (fromRoles.has(key) || allow.has(key));
        const saved = await openBox({
          title: el('span', {}, 'Permissions for ', roleName(s.name, s.color, 'span')),
          lead: s.owner ? 'An owner has every permission. There is nothing to change.'
            : s.editable ? 'Each permission normally follows their roles. Give one to this person alone, or take one away from them alone, without touching the role.'
            : 'You can look at this person’s permissions but not change them.',
          catalog: data.catalog,
          canSave: s.editable,
          control: (p, changed) => {
            const state = () => (deny.has(p.key) ? 'deny' : allow.has(p.key) ? 'allow' : 'roles');
            const locked = !s.editable || (!owner() && !mine().has(p.key));
            const make = (value, text, tip) => el('button', { type: 'button', disabled: locked, title: tip, 'aria-pressed': state() === value ? 'true' : 'false',
              onclick: () => {
                allow.delete(p.key); deny.delete(p.key);
                if (value === 'allow') allow.add(p.key); else if (value === 'deny') deny.add(p.key);
                paintSeg(); changed();
              } }, text);
            const seg = el('div.pm-seg', { role: 'group', 'aria-label': p.label });
            const now = el('span.pm-now');
            function paintSeg() {
              fill(seg,
                make('roles', fromRoles.has(p.key) ? 'Roles: yes' : 'Roles: no', 'Follow whatever their roles say'),
                make('allow', 'Give', 'This person has it whatever their roles say'),
                make('deny', 'Take away', 'This person does not have it whatever their roles say'));
              now.textContent = has(p.key) ? 'Has it' : 'Does not';
              now.classList.toggle('yes', has(p.key));
            }
            paintSeg();
            return { node: el('div.pm-three', {}, seg, now), on: () => has(p.key) };
          },
          onSave: () => api.put(`/api/admin/staff/${s.id}/permissions`, { allow: Array.from(allow), deny: Array.from(deny) }),
        });
        if (saved) { toast('Saved. It takes effect for them within half a minute.', 'good'); data = await api.get('/api/admin/permissions'); paint(); }
      }

      function paint() {
        const q = filter.toLowerCase();
        const roles = data.roles.filter((r) => !q || r.name.toLowerCase().includes(q));
        const people = data.staff.filter((s) => !q || s.name.toLowerCase().includes(q) || s.roles.some((r) => r.name.toLowerCase().includes(q)));
        const total = data.catalog.length;
        fill(body,
          Staff.panel('Roles', roles.length ? el('div.pm-list', {}, roles.map((r) => el('button.pm-item', { type: 'button', onclick: () => editRole(r) },
            roleChip(r),
            el('span.pm-sum', { text: r.owner ? 'everything' : `${r.permissions.length} of ${total} permissions · ${count(r.people, 'person')}` }),
            el('span.pm-go', { 'aria-hidden': 'true' }, r.editable ? 'Edit' : 'View')))) : el('div.empty', {}, 'No role matches that.')),
          Staff.panel('People', people.length ? el('div.pm-list', {}, people.map((s) => {
            const extra = [s.allow.length ? `${s.allow.length} given` : '', s.deny.length ? `${s.deny.length} taken away` : ''].filter(Boolean).join(', ');
            return el(`button.pm-item${s.disabled ? '.off' : ''}`, { type: 'button', onclick: () => editPerson(s) },
              el('span.pm-who', {}, avatarNode(s.name, s.color, s.avatar, 'sm'), el('span', {}, roleName(s.name, s.color), el('small', { text: s.roles.map((r) => r.name).join(', ') || 'no role' }))),
              el('span.pm-sum', { text: s.owner ? 'everything' : extra ? `follows roles · ${extra}` : 'follows roles' }),
              el('span.pm-go', { 'aria-hidden': 'true' }, s.editable ? 'Edit' : 'View'));
          })) : el('div.empty', {}, 'Nobody matches that.')));
      }

      fill(host,
        Staff.header('Permissions', 'What every role and every person may do. Click one to open its permissions. A person normally just follows their roles; you can also give or take single permissions for one person.'),
        el('div.searchbar.standalone', {}, el('input', { type: 'search', placeholder: 'Find a role or a person…', 'aria-label': 'Find a role or a person', oninput: debounce((e) => { filter = e.target.value.trim(); paint(); }, 100) })),
        body);
      paint();
    },
  });
})();
