/* The members, down the right-hand side of every staff section.

   Everybody on staff under the heading they go by (Owner, Operations Lead,
   Support ...), highest first. People who are here come first, with a dot for
   online or idle; everybody with no tab open is gathered under Offline at the
   bottom. Pressing a name opens their profile. Only the staff console has it. */
(() => {
  let members = [], timer = null, lastKey = '';
  /* In the staff chat the list is the people in the open chat, with Invite
     and Remove for whoever may: { id, label, can, invitable }. Elsewhere it is
     everybody on staff and this is null. */
  let scope = null;
  const act = async (job, done) => { try { await job(); if (done) toast(done, 'good'); await load(); } catch (err) { toast(err.message, 'bad'); } };
  const removeFrom = async (p) => {
    const thread = scope.kind === 'thread';
    if (!(await confirmBox(thread
      ? { title: `Kick ${p.name} from “${scope.label}”?`, body: 'They are taken out of this thread and cannot open it again until somebody invites them back.', confirmLabel: 'Kick', danger: true }
      : { title: `Remove ${p.name} from ${scope.label}?`, body: 'They stop seeing this chat. They can be added back at any time.', confirmLabel: 'Remove', danger: true }))) return;
    act(() => api.del(`/api/chat/channels/${scope.id}/members/${p.id}`), thread ? `${p.name} kicked.` : `${p.name} removed.`);
  };
  const invite = (anchor) => Menu.open(anchor, scope.invitable.slice(0, 40).map((p) => ({ label: p.name, hint: p.title || '', onClick: () => act(() => api.post(`/api/chat/channels/${scope.id}/members`, { staffId: p.id }), `${p.name} added.`) })), { title: `Add to ${scope.label}` });

  /* ---------------- roles on a profile, like Discord ----------------
     For whoever may give and take roles: the person's roles as chips with an
     x to take one away and a + to add one; for whoever may make temporary
     changes, "For a while..." to add or take away a role or a permission
     until a time. Only roles below your own, only people below you. */
  const DURATIONS = [[1, '1 hour'], [6, '6 hours'], [24, '1 day'], [72, '3 days'], [168, '1 week'], [720, '30 days']];
  const KINDS = [['role_add', 'Give a role'], ['role_remove', 'Take a role away'], ['perm_allow', 'Give a permission'], ['perm_deny', 'Take a permission away']];
  Staff.roleEditor = function roleEditor(staffId, onChange) {
    const may = { roles: Staff.can('staff.roles') || Staff.can('staff.manage'), temp: Staff.can('staff.temp') };
    const host = el('div.re-host');
    if (!staffId || (!may.roles && !may.temp)) return host;
    const myRank = Staff.me.isOwner ? Infinity : ((Staff.me.role || {}).rank || 0);
    const self = Staff.me.isOwner && Staff.me.staffId === staffId;   // the owner on their own profile: any role, the Owner role too, even none
    let person = null, roles = [], catalog = [];
    const when = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const changed = (out) => { person = out.staff; paint(); if (onChange) onChange(); };
    const run = async (job, said) => { try { changed(await job()); if (said) toast(said, 'good'); } catch (err) { toast(err.message, 'bad'); } };
    async function load() {
      try {
        const [st, rl] = await Promise.all([api.get('/api/admin/staff'), api.get('/api/admin/roles')]);
        person = st.staff.find((s) => s.id === staffId) || null; roles = rl.roles; catalog = rl.catalog;
      } catch { person = null; }
      paint();
    }
    function tempDialog() {
      let kind = 'role_add';
      const which = el('select', { name: 'ref' });
      const fillWhich = () => fill(which, kind.startsWith('role')
        ? roles.filter((r) => r.key !== 'owner' && r.key !== 'member' && r.rank < myRank && (kind === 'role_add' ? !(person.roles || []).some((x) => x.key === r.key) : (person.roles || []).some((x) => x.key === r.key))).map((r) => el('option', { value: r.key }, r.name))
        : catalog.filter((p) => Staff.me.isOwner || Staff.can(p.key)).map((p) => el('option', { value: p.key }, `${p.group} — ${p.label}`)));
      fillWhich();
      const hours = el('select', { name: 'hours' }, DURATIONS.map(([h, l]) => el('option', { value: String(h), selected: h === 24 }, l)));
      return Staff.dialog({
        title: `For a while: ${person.name}`, saveLabel: 'Apply',
        body: 'It goes back by itself when the time is up. You can also end it early here.',
        fields: [
          el('label.field', {}, el('span', {}, 'What'), el('select', { onchange: (e) => { kind = e.target.value; fillWhich(); } }, KINDS.map(([v, l]) => el('option', { value: v }, l)))),
          el('label.field', {}, el('span', {}, 'Which'), which),
          el('label.field', {}, el('span', {}, 'For how long'), hours),
        ],
        onSave: () => (which.value ? api.post(`/api/admin/staff/${staffId}/temp`, { kind, ref: which.value, hours: Number(hours.value) }) : Promise.reject(new Error('Nothing to choose there.'))),
      }).then((out) => { if (out) { changed(out); toast('Done. It goes back by itself.', 'good'); } });
    }
    function paint() {
      if (!person) return fill(host);
      const held = person.roles || [];
      const temp = person.temp || [];
      const tempRole = (key) => temp.find((t) => t.kind === 'role_add' && t.ref === key);
      const canHandle = (person.touchable !== undefined ? person.touchable : person.manageable) && (!person.locked || self);
      const addable = roles.filter((r) => (r.key !== 'owner' || self) && r.key !== 'member' && r.rank < myRank && !held.some((h) => h.key === r.key));
      fill(host,
        el('div.re-roles', {},
          held.filter((r) => r.key !== 'member').map((r) => el('span.re-chip', { style: RoleColor.style(r.color) }, el('i'),
            el('span', { text: r.name }), tempRole(r.key) ? el('small', { text: `until ${when(tempRole(r.key).until)}` }) : null,
            may.roles && canHandle && r.rank < myRank && !tempRole(r.key) && (held.filter((h) => h.key !== 'member').length > 1 || self)
              ? el('button', { type: 'button', title: `Take away ${r.name}`, 'aria-label': `Take away ${r.name}`, onclick: () => run(() => api.del(`/api/admin/staff/${staffId}/roles/${r.key}`), `${r.name} taken away.`) }, '×') : null)),
          may.roles && canHandle && addable.length ? el('button.re-add', { type: 'button', title: 'Add a role', 'aria-label': 'Add a role', onclick: (e) => Menu.open(e.currentTarget,
            addable.map((r) => ({ label: r.name, onClick: () => run(() => api.post(`/api/admin/staff/${staffId}/roles`, { key: r.key }), `${r.name} given.`) })), { title: 'Add a role' }) }, '+') : null),
        temp.length ? el('div.re-temp', {}, el('h4', {}, 'For a while'), temp.map((t) => el('div.re-temp-row', {},
          el('span', { text: `${KINDS.find(([v]) => v === t.kind)[1].replace(/^Give a|^Take a/, (m) => m)}: ${t.kind.startsWith('role') ? ((roles.find((r) => r.key === t.ref) || {}).name || t.ref) : ((catalog.find((p) => p.key === t.ref) || {}).label || t.ref)}` }),
          el('small', { text: `until ${when(t.until)}${t.by ? ` · by ${t.by}` : ''}` }),
          may.temp && canHandle ? el('button.btn-sm', { type: 'button', onclick: () => run(() => api.del(`/api/admin/staff/${staffId}/temp/${t.id}`), 'Ended.') }, 'End Now') : null))) : null,
        may.temp && canHandle ? el('button.btn-sm.re-for', { type: 'button', onclick: tempDialog }, 'For a While…') : null);
    }
    load();
    return host;
  };

  /* ------------------------------ a profile card ------------------------------
     One look for every profile in the console (members list, chat): a soft
     banner, the picture over it with a dot for here / away / not here, the
     name in its role color -- the only thing in color -- the role title in
     plain text, the status, then Roles and About me as sections. */
  const HERE = { online: 'Online', idle: 'Away', dnd: 'Do Not Disturb', offline: 'Offline' };
  Staff.profileCard = function profileCard({ name, color, avatar, title, status, presence, roles, secret = null, about, actions = [], onClose }) {
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); if (onClose) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const back = el('div.modal-back.mb-profile', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.profilecard.pc2', { role: 'dialog', 'aria-label': name },
        el('div.pc-banner', {}, el('button.pc-x', { type: 'button', 'aria-label': 'Close', title: 'Close', onclick: () => close() }, '×')),
        el('div.pc-face', {},
          el('div.pc-av', {}, avatarNode(name, color, avatar, 'xl'), presence ? el(`i.pc-dot.${presence}`, { title: HERE[presence] || '' }) : null)),
        el('div.pc-who', {},
          el('h3', {}, roleName(name, color, 'span')),
          title ? el('p.pc-title2', { text: title }) : null,
          presence ? el('p.pc-here2', {}, el(`i.presdot.${presence}`), HERE[presence] || '') : null,
          status ? el('p.pc-status', { text: status }) : null),
        roles ? el('section.pc-sec', {}, el('h4', {}, 'Roles'), roles) : null,
        secret,
        about ? el('section.pc-sec', {}, el('h4', {}, 'About me'), el('p.pc-aboutp', { text: about })) : null,
        el('div.modal-actions', {}, ...actions.filter(Boolean).map((a) => (typeof a === 'function' ? a(close) : a)), el('button.btn-primary', { type: 'button', onclick: () => close() }, 'Close'))));
    $$('.mb-profile').forEach((n) => n.remove());
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    return { close };
  };

  /* Secret roles: only on the cards of people who may see them (the owner,
     "See and give secret roles", and the person themself). */
  function secretSection(p) {
    if (!Array.isArray(p.secretRoles)) return null;
    const mine = Staff.me && Staff.me.staffId === p.id;
    const seer = Staff.me && (Staff.me.isOwner || Staff.can('roles.secret'));
    const box = el('div.pc-roles');
    const sec = el('section.pc-sec.pc-secret', {},
      el('h4', {}, Icon('lock'), el('span', {}, 'Secret roles')),
      el('p.pc-secnote', { text: seer ? 'Nobody else can see these — not even staff above them — unless their role can see secret roles.' : 'Only you, the owner and people allowed can see these.' }),
      box);
    const paint = (held, choices = [], canChange = false) => {
      fill(box,
        held.length ? held.map((r) => el('span.pc-secchip', {}, roleChip(r), seer && canChange ? el('button.pc-secx', { type: 'button', 'aria-label': `Take away the secret role ${r.name}`, onclick: async () => {
          try { const out = await api.del(`/api/admin/staff/${p.id}/secret-roles/${r.key}`); p.secretRoles = out.held; load2(); toast(`Secret role ${r.name} taken away.`, 'good'); } catch (err) { toast(err.message, 'bad'); }
        } }, '×') : null)) : el('span.pc-secnone', { text: 'None' }),
        seer && canChange && choices.length ? el('button.btn-sm', { type: 'button', onclick: (e) => Menu.open(e.currentTarget, choices.map((r) => ({ label: r.name, onClick: async () => {
          try { const out = await api.post(`/api/admin/staff/${p.id}/secret-roles`, { key: r.key }); p.secretRoles = out.held; load2(); toast(`${p.name} secretly has ${r.name} now. Only those allowed can see it.`, 'good'); } catch (err) { toast(err.message, 'bad'); }
        } })), { title: 'Give a secret role' }) }, '+ Secret role') : null);
    };
    const load2 = async () => {
      if (!seer) return paint(p.secretRoles || []);
      try { const d = await api.get(`/api/admin/staff/${p.id}/secret-roles`); paint(d.held, d.choices, d.canChange); } catch { paint(p.secretRoles || []); }
    };
    if (!p.secretRoles.length && !seer && mine) return null;   // nothing to show the person themself
    load2();
    return sec;
  }

  function profile(p) {
    const editable = (Staff.can('staff.roles') || Staff.can('staff.manage') || Staff.can('staff.temp')) && (!(Staff.me && Staff.me.staffId === p.id) || Staff.me.isOwner);
    Staff.profileCard({
      name: p.name, color: p.color, avatar: p.avatar, title: p.title, status: p.status, presence: p.presence, about: p.about,
      /* Roles: chips to look at, or -- for whoever may -- to change, like Discord. */
      roles: editable ? Staff.roleEditor(p.id, () => load()) : el('div.pc-roles', {}, (p.roles || []).map((r) => roleChip(r))),
      secret: secretSection(p),
      actions: [
        p.id !== (Staff.me && Staff.me.staffId) && Staff.vcCall && Staff.can('vc.use') ? (close) => el('button.btn-quiet', { type: 'button', onclick: () => { close(); Staff.vcCall(p.id, false); } }, 'Call') : null,
        p.id === (Staff.me && Staff.me.staffId) && Staff.vcTestCall && Staff.can('vc.use') ? (close) => el('button.btn-quiet', { type: 'button', onclick: () => { close(); Staff.vcTestCall('voice'); } }, 'Test Call') : null,
        p.id !== (Staff.me && Staff.me.staffId) && Staff.openDm && Staff.can('chat.dm') ? (close) => el('button.btn-quiet', { type: 'button', onclick: () => { close(); Staff.openDm(p.id); } }, 'Message') : null,
        scope && scope.can.remove && !(Staff.me && Staff.me.staffId === p.id) ? (close) => el('button.btn-danger', { type: 'button', onclick: () => { close(); removeFrom(p); } }, scope.kind === 'thread' ? 'Kick from Thread' : 'Remove from Chat') : null,
      ],
    });
  }


  function paint() {
    const bar = $('#memberbar');
    if (!bar) return;
    const here = members.filter((p) => p.presence !== 'offline'), away = members.filter((p) => p.presence === 'offline');
    const sorted = (list) => list.slice().sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name));
    const row = (p, faded) => el(`button.mb-row${faded ? '.away' : ''}`, { type: 'button', dataset: { id: p.id }, onclick: () => profile(p) },
      el('span.mb-pic', {}, avatarNode(p.name, p.color, p.avatar), el(`i.presdot.${p.presence}`)),
      el('span.mb-name', {}, roleName(p.name, p.color), p.suspended ? el('small', {}, 'Suspended') : scope && Staff.chatMod && Staff.chatMod.muted(p.id) ? el('small', {}, 'Muted') : p.starter ? el('small', {}, scope && scope.kind === 'thread' ? 'Started this thread' : 'Started this group') : p.status ? el('small', { text: p.status }) : null));
    const groups = new Map();
    for (const p of sorted(here)) {
      const key = p.title || 'Staff';
      if (!groups.has(key)) groups.set(key, { color: p.color, key: p.titleKey, under: p.under, order: p.order, list: [], subs: [] });
      groups.get(key).list.push(p);
    }
    /* A role shown under another: its heading goes, smaller, inside that role's group.
       If nobody with the main role is online, the main heading is still shown above it. */
    for (const [title, g] of Array.from(groups.entries())) {
      if (!g.under) continue;
      let parent = Array.from(groups.values()).find((x) => x.key === g.under.key && !x.under);
      if (!parent) {
        parent = { color: g.under.color, key: g.under.key, order: g.order - 0.5, list: [], subs: [], made: true };
        groups.set(`\u0000${g.under.name}`, parent);
        parent.title = g.under.name;
      }
      parent.subs.push({ title, ...g });
      groups.delete(title);
    }
    const all = (g) => g.list.length + g.subs.reduce((n, x) => n + x.list.length, 0);
    const top = bar.scrollTop;
    fill(bar,
      el('div.mb-top', {}, el('b', {}, 'Members'), el('span', { text: `${here.length} online · ${members.length} total` }),
        el('button.mb-close', { type: 'button', 'aria-label': 'Close the list of members', onclick: () => Staff.members.toggle() }, '×')),
      scope ? el('div.mb-scope', {}, el('span', { title: `Everybody in ${scope.label}`, text: scope.label }),
        scope.can.invite ? el('button.btn-sm.btn-primary', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => invite(e.currentTarget) }, 'Invite') : null) : null,
      Array.from(groups.entries()).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0)).map(([title, g]) => el('div.mb-group', {},
        el(`div.mb-head.rc${g.key === 'owner' ? '.owner' : ''}`, { style: RoleColor.style(g.color) }, el('span', { text: g.title || title }), el('i', { text: ` — ${all(g)}` })),
        g.list.map((p) => row(p, false)),
        g.subs.map((sub) => el('div.mb-sub', {},
          el(`div.mb-subhead.rc`, { style: RoleColor.style(sub.color) }, el('span', { text: sub.title }), el('i', { text: ` — ${sub.list.length}` })),
          sub.list.map((p) => row(p, false)))))),
      away.length ? el('div.mb-group', {}, el('div.mb-head', {}, el('span', {}, 'Offline'), el('i', { text: ` — ${away.length}` })), sorted(away).map((p) => row(p, true))) : null);
    bar.scrollTop = top;
  }

  async function load() {
    const want = scope ? scope.id : null;
    try {
      if (scope) {
        const out = await api.get(`/api/chat/channels/${scope.id}/members`);
        if (!scope || scope.id !== want) return;   // another chat was opened while this was on its way
        const key = JSON.stringify([out.members, out.can, (out.invitable || []).length]);
        if (key === lastKey) return;   // nothing changed: leave the list alone, so it never flickers
        lastKey = key;
        members = out.members; scope.kind = out.kind; scope.can = out.can; scope.invitable = out.invitable || [];
        return Typing.laterOff('members', paint, $('#memberbar'));   // waits for a pause in typing, and for the pointer to leave
      }
      const out = await api.get('/api/admin/members');
      if (scope) return;
      document.body.classList.toggle('no-members', !!out.off); if (out.off) document.body.classList.remove('members-open');
      const key = JSON.stringify(out.members);
      if (key === lastKey) return;   // nothing changed: leave the list alone
      lastKey = key; members = out.members; Typing.laterOff('members', paint, $('#memberbar'));
    } catch (err) {
      /* A server from before chats had a list of their own: show everybody instead. */
      if (scope && scope.id === want && err.status === 404) { scope = null; load(); }
    }
  }

  /* Right-click on somebody in the list: see them, write to them, manage them. */
  Menu.onContext((target) => {
    const btn = target.closest('#memberbar .mb-row');
    if (!btn) return null;
    const p = members.find((x) => String(x.id) === btn.dataset.id);
    if (!p) return null;
    const me = Staff.me && Staff.me.staffId === p.id;
    return [
      { label: 'View Profile', onClick: () => profile(p) },
      !me && Staff.can('chat.use') && Staff.can('chat.dm') && Staff.openDm ? { label: 'Message', onClick: () => Staff.openDm(p.id) } : null,
      !me && Staff.can('vc.use') && Staff.vcCall ? { label: 'Call', onClick: () => Staff.vcCall(p.id, false) } : null,
      !me && Staff.can('vc.use') && Staff.can('vc.video') && Staff.vcCall ? { label: 'Video Call', onClick: () => Staff.vcCall(p.id, true) } : null,
      { label: 'Copy Name', onClick: () => Menu.copy(p.name) },
      scope && scope.can.remove && !me ? { label: scope.kind === 'thread' ? 'Kick from Thread' : 'Remove from Chat', danger: true, onClick: () => removeFrom(p) } : null,
      scope && !me && Staff.chatMod && Staff.chatMod.can(p.id) ? (Staff.chatMod.muted(p.id) ? { label: 'Unmute', onClick: () => Staff.chatMod.unmute(p.id, p.name).then(load) } : { label: 'Mute…', danger: true, onClick: () => Staff.chatMod.mute(p.id, p.name, btn) }) : null,
      !me && (Staff.canOn('strike', p.id) || Staff.canOn('suspend', p.id)) && !Staff.can('staff.manage') ? { label: 'Strike or Suspend…', onClick: () => { location.hash = 'discipline'; } } : null,
      Staff.can('staff.manage') ? 'sep' : null,
      Staff.can('staff.manage') ? { label: 'Manage Roles', onClick: () => { Staff.pendingPerson = p.id; if (Staff.current === 'team') Staff.go('team'); else location.hash = 'team'; } } : null,
    ];
  });

  Staff.members = {
    start() {
      if (timer || !$('#memberbar')) return;
      if (Store.get('bell.staff.members.off', '') === '1') document.body.classList.add('members-off');
      // Where the list does not fit beside the page, a small tab at the edge opens it.
      document.body.append(el('button.mb-edge', { type: 'button', title: 'Members', 'aria-label': 'Show the members', onclick: () => Staff.members.toggle() }, Icon('user')));
      load();
      timer = setInterval(() => { if (!document.hidden) load(); }, 5000);   // statuses follow within a few seconds
      document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    },
    /* The staff chat shows the people in the open chat; null goes back to everybody. */
    setChat(id, label) {
      const same = scope ? scope.id === id : !id;
      scope = id ? { id, label, can: (scope && scope.id === id && scope.can) || { invite: false, remove: false }, invitable: (scope && scope.id === id && scope.invitable) || [] } : null;
      if (!same) { members = []; lastKey = ''; paint(); }
      load();
    },
    /* Where the list sits beside the page it is shown or hidden for good (kept
       on this device); where it slides over the page it opens and closes. */
    toggle() {
      if (window.innerWidth > 1240) { const off = !document.body.classList.contains('members-off'); document.body.classList.toggle('members-off', off); Store.set('bell.staff.members.off', off ? '1' : ''); }
      else document.body.classList.toggle('members-open');
      paint();
    },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(() => Staff.members.start(), 600));
  else setTimeout(() => Staff.members.start(), 600);
})();
