/* Roles: what each one allows, what color it is, and the order they sit in.

   The list on the left is the hierarchy, top to bottom, the way a chat server
   shows its roles. A role higher up outranks one lower down. To change the
   order, drag a role by its grip -- there are no rank numbers to type. Owner
   is always the top and Student always the bottom.

   A staff ID can hold several roles. It can do everything any of them allows;
   the highest one is its "top role", which decides who it outranks and what
   color its name is. */

(function () {
  const people = { roles: [], catalog: [] };
  const roleEd = { key: null, draft: null, dirty: false };
  let dragKey = null;

  async function loadRoles() {
    const data = await api.get('/api/admin/roles');
    people.roles = data.roles;
    people.catalog = data.catalog;
  }

  /* Student stays at the bottom. Owner stays put for everybody but the owner, who can move it (and put roles above it). */
  const pinned = (r) => r.key === 'member' || (r.key === 'owner' && !(Staff.me && Staff.me.isOwner));
  /* A role can be moved by an owner, or by somebody whose top role is above it. */
  const movable = (r) => !pinned(r) && Staff.can('roles.manage') && (Staff.me.isOwner || r.rank < Staff.me.role.rank);
  const middle = () => people.roles.filter((r) => !pinned(r));

  function selectRole(key) {
    const r = people.roles.find((x) => x.key === key) || people.roles.find((x) => x.key !== 'owner') || people.roles[0];
    roleEd.key = r ? r.key : null;
    if (roleEd.key) Store.set('bell.roles.open', roleEd.key);   // the role open now comes back after a refresh
    roleEd.draft = r ? JSON.parse(JSON.stringify(r)) : null;
    roleEd.dirty = false;
    paintRoles();
  }

  function newRole() {
    roleEd.key = null;
    roleEd.draft = { key: '', name: 'New role', description: '', color: '#5b8def', permissions: ['staff.access'], system: false, staff: 0, rank: 0 };
    roleEd.dirty = true;
    paintRoles();
    const name = $('#roleEditor input[type="text"]');
    if (name) { name.focus(); name.select(); }
  }

  async function saveOrder(order) {
    try {
      people.roles = (await api.put('/api/admin/roles/order', { order })).roles;
      if (roleEd.key && !roleEd.dirty) roleEd.draft = JSON.parse(JSON.stringify(people.roles.find((r) => r.key === roleEd.key) || roleEd.draft));
      toast('Order saved.', 'good');
    } catch (err) { toast(err.message, 'bad'); await loadRoles(); }
    paintRoles();
  }

  /* Move one role to sit just above (or below) another. */
  function moveRole(key, targetKey, below) {
    const order = middle().map((r) => r.key).filter((k) => k !== key);
    const at = order.indexOf(targetKey);
    order.splice(at === -1 ? order.length : at + (below ? 1 : 0), 0, key);
    if (order.join() !== middle().map((r) => r.key).join()) saveOrder(order);
  }

  function step(key, by) {
    const order = middle().map((r) => r.key);
    const i = order.indexOf(key), j = i + by;
    if (i === -1 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    saveOrder(order);
  }

  function paintList() {
    fill($('#roleList'),
      el('div.rolelist', {}, people.roles.map((r) => {
        const canMove = movable(r);
        const card = el(`div.rolecard.sortable${canMove ? '' : '.fixed'}`, {
          role: 'button', tabindex: '0',
          'aria-current': roleEd.key === r.key ? 'true' : 'false',
          style: RoleColor.style(r.color),
          onclick: () => { selectRole(r.key); phoneFocus('#roleEditor'); },
          onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectRole(r.key); phoneFocus('#roleEditor'); } },
          ondragstart: (e) => { dragKey = r.key; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.key); card.classList.add('dragging'); },
          ondragend: () => { dragKey = null; card.draggable = false; $$('.rolecard', $('#roleList')).forEach((n) => n.classList.remove('dragging', 'over-top', 'over-bottom')); },
          ondragover: (e) => {
            if (!dragKey || dragKey === r.key) return;
            // Nothing can be dropped above Owner or below Student.
            const lower = e.clientY > card.getBoundingClientRect().top + card.offsetHeight / 2;
            if ((r.key === 'owner' && !lower) || (r.key === 'member' && lower)) return;
            e.preventDefault();
            card.classList.toggle('over-bottom', lower);
            card.classList.toggle('over-top', !lower);
          },
          ondragleave: () => card.classList.remove('over-top', 'over-bottom'),
          ondrop: (e) => {
            if (!dragKey || dragKey === r.key) return;
            e.preventDefault();
            const lower = card.classList.contains('over-bottom');
            const key = dragKey;
            dragKey = null;
            if (r.key === 'owner') moveRole(key, middle()[0] && middle()[0].key, false);
            else if (r.key === 'member') moveRole(key, null, true);
            else moveRole(key, r.key, lower);
          },
        },
          canMove
            ? el('span.draghandle', { title: 'Drag to move this role up or down', 'aria-hidden': 'true',
                onmousedown: () => { card.draggable = true; }, onmouseup: () => { card.draggable = false; },
                ontouchstart: () => { card.draggable = true; } }, el('i'), el('i'), el('i'))
            : el('span.draghandle.none', { 'aria-hidden': 'true' }),
          el('i.swatch'),
          el('div.txt', {},
            el('b', { text: r.name }),
            el('small', { text: r.key === 'owner' ? 'every permission, always'
              : r.key === 'member' ? 'every account without roles'
              : `${r.permissions.length} permission${r.permissions.length === 1 ? '' : 's'} · ${r.staff} ${r.staff === 1 ? 'person' : 'people'}` })),
        );
        return card;
      })),
      Staff.can('roles.create') ? el('button.btn-quiet.fullw', { onclick: newRole }, '+ New role') : null,
      el('p.hintline.listhint', {}, 'Higher in the list outranks lower. Drag a role by its grip to move it.'),
    );
  }

  function paintRoles() {
    paintList();

    const host = $('#roleEditor');
    const d = roleEd.draft;
    if (!d) return fill(host, el('div.empty', {}, 'Pick a role.'));

    const isOwnerRole = d.key === 'owner';
    const locked = (roleEd.key ? !Staff.can('roles.manage') : !Staff.can('roles.create')) || (isOwnerRole ? true : (!Staff.me.isOwner && roleEd.key && d.rank >= Staff.me.role.rank));
    const colorOnly = isOwnerRole && Staff.me.isOwner;   // the Owner role: nothing but its color
    const dirty = () => { roleEd.dirty = true; $$('.save-role').forEach((b) => { b.disabled = false; }); };

    const groups = new Map();
    for (const p of people.catalog) {
      if (!groups.has(p.group)) groups.set(p.group, []);
      groups.get(p.group).push(p);
    }

    /* Color: the shared color builder (color-builder.js) -- picker, ready
       colors, code, your colors, the fade with its order and movement, a
       sample -- and under it the presets. */
    const off = locked && !colorOnly;
    const builder = ColorBuilder.make({ value: d.color, disabled: off, sampleName: () => d.name || 'Name', onChange: (v) => { d.color = v; dirty(); } });
    const repaintSample = () => builder.refresh();

    /* Presets: fades kept to use again, shared by everybody who edits roles,
       plus a few that come with the site. */
    const BUILT_IN = [
      { id: 'b-sunset', name: 'Sunset', color: '#ff5e62,#ff9966,#ffd86f@hover', builtIn: true },
      { id: 'b-ocean', name: 'Ocean', color: '#0052d4,#4364f7,#6fb1fc@hover', builtIn: true },
      { id: 'b-aurora', name: 'Aurora', color: '#00c9a7,#845ec2,#d65db1@hover', builtIn: true },
      { id: 'b-fire', name: 'Fire', color: '#f12711,#f5af19@hover', builtIn: true },
      { id: 'b-candy', name: 'Candy', color: '#ff6ec4,#7873f5@hover', builtIn: true },
      { id: 'b-mint', name: 'Mint', color: '#00b09b,#96c93d@hover', builtIn: true },
    ];
    let presets = null;
    const presetBox = el('div.presets');
    const loadPresets = async () => { try { presets = (await api.get('/api/admin/fade-presets')).presets; } catch { presets = []; } paintPresets(); };
    const savePresets = async (list) => { try { presets = (await api.put('/api/admin/fade-presets', { presets: list })).presets; paintPresets(); return true; } catch (err) { toast(err.message, 'bad'); return false; } };
    const presetStrip = (color) => el('i.preset-strip', { style: { background: RoleColor.gradient(color) } });
    /* Making a preset: the whole color builder in the box, starting from this
       role's fade (Save as Preset) or a fresh one (New Preset). */
    /* editing: a preset to change. One of yours is saved over; a built-in one
       is saved as a new preset of yours (the built-in ones stay as they are). */
    async function newPreset(fromCurrent, editing = null) {
      const name = el('input', { type: 'text', maxlength: 40, placeholder: 'e.g. Galaxy', autocomplete: 'off', value: editing ? (editing.builtIn ? `${editing.name} (mine)` : editing.name) : '', oninput: () => maker.refresh() });
      const maker = ColorBuilder.make({ value: editing ? editing.color : fromCurrent ? builder.value : '#8b5cf6,#22a6c9@hover', sampleName: () => name.value.trim() || 'Preset' });
      const out = await Staff.dialog({
        title: editing ? (editing.builtIn ? `Edit a copy of ${editing.name}` : `Edit ${editing.name}`) : fromCurrent ? 'Save this fade as a preset' : 'New fade preset', saveLabel: 'Save Preset', wide: true,
        body: 'Presets are kept for everybody who edits roles, to use on any role.',
        fields: [el('label.field', {}, el('span', {}, 'Name'), name), el('div.field', {}, el('span', {}, 'Color'), maker.node)],
        onSave: async () => {
          if (!name.value.trim()) throw new Error('Give the preset a name.');
          if (RoleColor.list(maker.value).length < 2) throw new Error('A fade needs at least two colors: press Add a Fade.');
          const item = { id: editing && !editing.builtIn ? editing.id : Math.random().toString(36).slice(2, 10), name: name.value.trim(), color: maker.value };
          const list = editing && !editing.builtIn ? (presets || []).map((x) => (x.id === editing.id ? item : x)) : [...(presets || []), item];
          const ok = await savePresets(list);
          if (!ok) throw new Error('Not saved.');
          return true;
        },
      });
      if (out) toast(editing && !editing.builtIn ? 'Preset changed.' : 'Preset saved.', 'good');
    }
    function paintPresets() {
      const all = [...BUILT_IN, ...(presets || [])];
      fill(presetBox,
        el('div.presets-head', {}, el('span.colorlabel', {}, 'Presets'), el('span.spacer'),
          Staff.can('roles.manage') ? el('button.btn-sm', { type: 'button', onclick: () => (RoleColor.list(builder.value).length > 1 ? newPreset(true) : toast('Make a fade first (Add a Fade).', 'bad')) }, 'Save as Preset') : null,
          Staff.can('roles.manage') ? el('button.btn-sm', { type: 'button', onclick: () => newPreset(false) }, 'New Preset') : null),
        presets === null ? el('p.hintline', {}, 'Loading…') : el('div.preset-list', {}, all.map((pr) => el('div.preset', {},
          presetStrip(pr.color), el('span.preset-name', { text: pr.name }), pr.builtIn ? el('small', {}, 'built in') : null,
          el('button.btn-sm', { type: 'button', disabled: off, onclick: () => { builder.set(pr.color); d.color = pr.color; dirty(); toast(`${pr.name} used. Save the role to keep it.`, 'good'); } }, 'Use'),
          Staff.can('roles.manage') ? el('button.btn-sm', { type: 'button', title: pr.builtIn ? 'Built-in presets stay as they are: this makes a copy of yours to change' : 'Change this preset', onclick: () => newPreset(false, pr) }, 'Edit') : null,
          !pr.builtIn && Staff.can('roles.manage') ? el('button.btn-sm.btn-danger', { type: 'button', 'aria-label': `Delete the ${pr.name} preset`, onclick: async () => {
            if (!(await confirmBox({ title: `Delete the ${pr.name} preset?`, body: 'Roles already using these colors keep them.', confirmLabel: 'Delete', danger: true }))) return;
            if (await savePresets(presets.filter((x) => x.id !== pr.id))) toast('Preset deleted.', 'good');
          } }, 'Delete') : null))));
    }
    paintPresets();
    loadPresets();


    const order = middle().map((r) => r.key);
    const at = order.indexOf(d.key);

    fill(host,
      el('div.re-savetop', {}, el('b', { text: roleEd.key ? d.name || 'Role' : 'New role' }), el('span.spacer'), saveButton('saveRoleTop')),
      el('div.panel-body', {},
        isOwnerRole
          ? el('div.hintline.gap', {}, 'The Owner role is fixed: it has every permission, now and whenever a new one is added, and it is always at the top. Its color is yours to pick.')
          : locked
            ? el('div.hintline.gap', {}, 'This role sits at or above your own top role, so you can look but not change it.')
            : d.key === 'applicant'
              ? el('div.hintline.gap', {}, 'This is what an account given the Applicant role gets: the Staff Apps tab with your application form. It cannot open the staff console.')
              : d.key === 'member'
                ? el('div.hintline.gap', {}, 'This is what an account with no roles gets. It cannot hold staff permissions, and it is always at the bottom.')
                : null,

        el('label.field', {}, el('span', {}, 'Name'),
          el('input', { type: 'text', maxlength: 40, value: d.name, disabled: locked,
                        oninput: (e) => { d.name = e.target.value; dirty(); repaintSample(); } })),
        d.key === 'member' ? null : el('div.field', {}, el('span', {}, 'Color'), builder.node, presetBox),
        /* Like a chat server's "display role members separately": on, the people
           whose heading is this role get a group of their own in the members
           list; off, they are listed under Online with everybody else. */
        d.key === 'member' || d.key === 'applicant' ? null : el('label.check.hoistrow', {},
          el('input', { type: 'checkbox', checked: d.hoist !== false, disabled: locked && !colorOnly, onchange: (e) => { d.hoist = e.target.checked; dirty(); } }),
          el('span', {}, el('b', {}, 'Display role name in the members list'), 'Show people with this role under its own heading in the members list. Off: they are listed under Online with everybody else.')),
        /* Shown under another role: this role's heading goes, smaller, under that role's heading -- a sub-role. */
        d.key === 'member' || d.key === 'applicant' ? null : (() => {
          const hasSubs = people.roles.some((r) => r.displayUnder === d.key && r.key !== d.key);
          const choices = people.roles.filter((r) => r.key !== d.key && !['member', 'applicant'].includes(r.key) && !r.displayUnder);
          const sel = el('select', { disabled: (locked && !colorOnly) || hasSubs, 'aria-label': 'Show under another role' },
            el('option', { value: '', selected: !d.displayUnder }, 'No — its own heading'),
            choices.map((r) => el('option', { value: r.key, selected: d.displayUnder === r.key }, r.name)));
          sel.onchange = () => { d.displayUnder = sel.value; dirty(); };
          return el('label.field.subrole-field', {}, el('span', {}, 'Display role name under another role'), sel,
            el('small.hintline', {}, hasSubs
              ? 'Other roles are shown under this one, so it keeps its own heading.'
              : 'Pick a role and this role’s heading shows smaller, underneath that role’s heading in the members list, like a sub-role. Needs “Display role name” on.'));
        })(),
        el('label.field', {}, el('span', {}, 'What this role is for'),
          el('input', { type: 'text', maxlength: 300, value: d.description, disabled: locked, placeholder: 'Answers messages that come in from students.',
                        oninput: (e) => { d.description = e.target.value; dirty(); } })),

        roleEd.key && movable(d) ? el('div.field', {}, el('span', {}, 'Place in the order'),
          el('div.btnrow', {},
            el('button.btn-sm', { type: 'button', disabled: at <= 0, onclick: () => step(d.key, -1) }, 'Move up'),
            el('button.btn-sm', { type: 'button', disabled: at === -1 || at >= order.length - 1, onclick: () => step(d.key, 1) }, 'Move down'),
            el('span.hintline', {}, `${at + 1} of ${order.length} — or drag it in the list.`))) : null,

        /* What the role is allowed to do is set in Staff -> Permissions, not here. */
        isOwnerRole ? null : el('div.field', {}, el('span', {}, 'Permissions'),
          el('p.hintline', {}, `${d.permissions.length} permission${d.permissions.length === 1 ? '' : 's'}. They are set in Permissions.`),
          Staff.can('roles.manage') ? el('button.btn-sm', { type: 'button', onclick: () => { location.hash = 'perms'; } }, 'Open Permissions') : null),
      ),

      el('div.editor-actions', {},
        roleEd.key && !d.system && Staff.can('roles.delete') && (Staff.me.isOwner || d.rank < ((Staff.me.role || {}).rank || 0)) ? el('button.btn-sm.btn-danger', {
          onclick: async () => {
            if (!(await confirmBox({ title: `Delete the ${d.name} role?`,
              body: d.staff ? `${d.staff} ${d.staff === 1 ? 'person holds' : 'people hold'} it. Anybody who has other roles too just loses this one; if it is somebody’s only role, you will be asked to give them another first.` : 'Nobody holds it.',
              confirmLabel: 'Delete', danger: true }))) return;
            try { await api.del(`/api/admin/roles/${d.key}`); await loadRoles(); selectRole(null); toast('Role deleted.', 'good'); }
            catch (err) { toast(err.message, 'bad'); }
          },
        }, 'Delete role') : null,
        el('span.spacer'),
        saveButton('saveRole'),
      ),
    );
    /* Save, at the top and at the bottom of the role: the same button twice. */
    function saveButton(id) {
      return el('button.btn-primary.btn-sm.save-role', {
          id, disabled: (locked && !colorOnly) || !roleEd.dirty,
          onclick: async (e) => {
            const body = colorOnly ? { color: d.color, hoist: d.hoist !== false, displayUnder: d.displayUnder || '' } : { name: d.name, description: d.description, color: d.color, permissions: d.permissions, hoist: d.hoist !== false, displayUnder: d.displayUnder || '' };
            await Staff.busy(e.target, 'Saving…', async () => {
              try {
                if (roleEd.key) await api.patch(`/api/admin/roles/${roleEd.key}`, body);
                else {
                  const key = d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 24);
                  await api.post('/api/admin/roles', { ...body, key });
                  roleEd.key = key;
                }
                await loadRoles();
                selectRole(roleEd.key);
                toast('Role saved.', 'good');
              } catch (err) { toast(err.message, 'bad'); }
            });
          },
        }, roleEd.key ? 'Save role' : 'Create role');
    }
  }

  Staff.register({
    id: 'roles', label: 'Roles', group: 'Access', perm: ['roles.view', 'roles.manage', 'roles.create', 'roles.delete'],
    async render(host) {
      await loadRoles();
      fill(host,
        Staff.header('Roles',
          'A role is a name, a color and a set of permissions. The list is the order of rank, top to bottom — drag a role to move it. One person can hold several roles and can do whatever any of them allows; the highest one is the one that counts for rank and for the color of their name. Changes apply straight away, without anyone signing in again.'),
        el('div.two-col', {},
          el('div', { id: 'roleList' }),
          el('section.panel', { id: 'roleEditor' }),
        ),
      );
      // Coming back (or refreshing): the role that was open last time.
      selectRole(roleEd.key || Store.get('bell.roles.open', '') || null);
    },
  });
})();
