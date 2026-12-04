/* Staff -> Tabs: who sees each tab. Each one is shown to everybody or hidden
   from everybody, with exceptions -- certain people, or whole groups (guests,
   students, staff). A hidden tab leaves the top bar, the phone menu and the
   My Stuff, and its page cannot be opened. The owner always sees every tab. */
(() => {
  const GROUPS = [['group:guests', 'Guests (not signed in)'], ['group:students', 'Students (accounts without staff roles)'], ['group:staff', 'Staff']];

  Staff.register({
    id: 'tabs', label: 'Tabs', group: 'Site', perm: 'tabs.manage',
    async render(host) {
      const data = await api.get('/api/admin/tabs');
      const rules = JSON.parse(JSON.stringify(data.rules || {}));
      const nameOf = new Map([...GROUPS, ...data.people.map((p) => [p.who, p.name])]);
      const body = el('div.view-body');
      let dirty = false;

      const save = el('button.btn-primary', { type: 'button', disabled: true, onclick: async (e) => {
        await Staff.busy(e.target, 'Saving…', async () => {
          try { const out = await api.put('/api/admin/tabs', { rules }); Object.keys(rules).forEach((k) => delete rules[k]); Object.assign(rules, out.rules); dirty = false; save.disabled = true; toast('Tabs saved. Pages pick it up the next time they load.', 'good'); draw(); }
          catch (err) { toast(err.message, 'bad'); }
        });
      } }, 'Save tabs');
      const changed = () => { dirty = true; save.disabled = false; };
      const ruleOf = (href) => rules[href] || (rules[href] = { hidden: false, people: [] });

      /* Pick a person or a group to make an exception for one tab. */
      const pick = (tab, anchor) => {
        const r = ruleOf(tab.href);
        let q = '';
        const list = el('div.tb-picklist');
        const paintPick = () => {
          const has = new Set(r.people);
          const groups = GROUPS.filter(([w, label]) => !has.has(w) && (!q || label.toLowerCase().includes(q)));
          const people = data.people.filter((p) => !has.has(p.who) && (!q || `${p.name} ${p.sub}`.toLowerCase().includes(q))).slice(0, 40);
          fill(list,
            groups.map(([w, label]) => el('button.tb-pick', { type: 'button', onclick: () => { r.people.push(w); changed(); back.remove(); draw(); } }, el('b', { text: label }), el('small', {}, 'group'))),
            people.map((p) => el('button.tb-pick', { type: 'button', onclick: () => { r.people.push(p.who); changed(); back.remove(); draw(); } }, el('b', { text: p.name }), el('small', { text: p.sub }))),
            !groups.length && !people.length ? el('p.hintline', {}, 'Nobody matches that.') : null);
        };
        const search = el('input', { type: 'search', placeholder: 'Find a person, or a group', 'aria-label': 'Find a person or group', oninput: (e) => { q = e.target.value.trim().toLowerCase(); paintPick(); } });
        const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.modal', { role: 'dialog', 'aria-label': `Exception for ${tab.label}` },
          el('h3', {}, r.hidden ? `Still show ${tab.label} to…` : `Hide ${tab.label} from…`),
          search, list,
          el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Close'))));
        paintPick();
        document.body.append(back); setTimeout(() => search.focus(), 30);
      };

      const row = (tab) => {
        const r = rules[tab.href] || { hidden: false, people: [] };
        const sel = el('select', { 'aria-label': `Who sees ${tab.label}` },
          el('option', { value: 'show', selected: !r.hidden }, 'Shown to everyone'),
          el('option', { value: 'hide', selected: !!r.hidden }, 'Hidden from everyone'));
        sel.onchange = () => { ruleOf(tab.href).hidden = sel.value === 'hide'; changed(); draw(); };
        const people = r.people || [];
        return el(`div.tb-row${r.hidden ? '.off' : ''}`, {},
          el('div.tb-name', {}, el('b', { text: tab.label })),
          sel,
          el('div.tb-except', {},
            el('span.tb-exlabel', { text: people.length ? (r.hidden ? 'except, still shown to:' : 'except, hidden from:') : '' }),
            people.map((w) => el('span.tb-chip', {}, nameOf.get(w) || w,
              el('button', { type: 'button', 'aria-label': `Remove ${nameOf.get(w) || w}`, onclick: () => { ruleOf(tab.href).people = people.filter((x) => x !== w); changed(); draw(); } }, '×'))),
            el('button.btn-quiet.btn-sm', { type: 'button', onclick: (e) => pick(tab, e.currentTarget) }, r.hidden ? '+ Show to someone' : '+ Hide from someone')));
      };

      const draw = () => {
        const groups = new Map();
        for (const t of data.tabs) { if (!groups.has(t.where)) groups.set(t.where, []); groups.get(t.where).push(t); }
        fill(body,
          Array.from(groups).map(([where, list]) => Staff.panel(where, el('div.tb-list', {}, list.map(row)))),
          el('div.nt-foot', {}, save));
      };

      fill(host, Staff.header('Tabs', 'Choose who sees each tab. Hidden tabs come off the top bar, the phone menu and My Stuff, and their pages cannot be opened. You always see every tab. The countdown cannot be hidden.'), body);
      draw();
      Staff.onLeave(() => { if (dirty) toast('Tab changes were not saved.', 'bad'); });
    },
  });
})();
