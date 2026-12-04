/* Staff -> Person permissions (owner only): one member of staff may do one
   thing to certain other members of staff -- "Bob may mute Carl" -- without
   the general permission for it, and whatever their levels. Nobody can be
   given anything over the owner. */
(() => {
  Staff.register({
    id: 'grants', label: 'Person permissions', group: 'Owner', ownerOnly: true,
    async render(host) {
      const body = el('div.view-body');
      let data = null;
      const load = async () => { data = await api.get('/api/admin/grants'); };
      const who = (id) => data.staff.find((s) => s.id === id) || { name: 'Somebody who left', color: '' };
      const actionLabel = (k) => (data.actions.find((a) => a.key === k) || { label: k }).label;

      /* Give: who, what (one or more), to whom (one or more). */
      async function give() {
        const people = data.staff.filter((s) => !s.owner);
        if (people.length < 2) return toast('There need to be at least two members of staff (besides you).', 'bad');
        const actor = el('select', { name: 'actor', 'aria-label': 'Who' }, el('option', { value: '' }, 'Choose a member of staff…'), people.map((s) => el('option', { value: s.id }, s.name)));
        const acts = el('div.gr-checks', {}, data.actions.map((a) => el('label.check', {}, el('input', { type: 'checkbox', name: 'actions', value: a.key }), el('span', { text: a.label }))));
        const targets = el('div.gr-checks.gr-people');
        const paintTargets = () => fill(targets, people.filter((s) => String(s.id) !== actor.value).map((s) =>
          el('label.check', {}, el('input', { type: 'checkbox', name: 'targets', value: s.id }), roleName(s.name, s.color || '', 'span'))));
        actor.onchange = paintTargets; paintTargets();
        const ok = await Staff.dialog({
          title: 'Give a person permission', wide: true, saveLabel: 'Give',
          body: 'They may do what you tick, but only to the people you tick, even without the permission for it and even if those people are at or above their level.',
          fields: [
            el('label.field', {}, el('span', {}, 'Who'), actor),
            el('div.field', {}, el('span', {}, 'May'), acts),
            el('div.field', {}, el('span', {}, 'To'), targets),
          ],
          onSave: (form) => api.post('/api/admin/grants', {
            actor: Number(actor.value),
            actions: $$('input[name="actions"]:checked', form).map((x) => x.value),
            targets: $$('input[name="targets"]:checked', form).map((x) => Number(x.value)),
          }),
        });
        if (ok) { toast('Given. It works straight away.', 'good'); await load(); draw(); }
      }

      const draw = () => {
        /* Grouped by who holds them, then by what, with the people each covers. */
        const byActor = new Map();
        for (const g of data.grants) {
          if (!byActor.has(g.actor)) byActor.set(g.actor, new Map());
          const m = byActor.get(g.actor); if (!m.has(g.action)) m.set(g.action, []); m.get(g.action).push(g);
        }
        fill(body,
          el('div.gr-top', {}, el('button.btn-primary', { type: 'button', onclick: give }, '+ Give a person permission')),
          byActor.size
            ? Array.from(byActor).map(([actorId, acts]) => {
                const a = who(actorId);
                return Staff.panel(a.name, el('div.gr-list', {}, Array.from(acts).map(([action, list]) => el('div.gr-row', {},
                  el('span.gr-what', { text: `May ${actionLabel(action).charAt(0).toLowerCase()}${actionLabel(action).slice(1)}` }),
                  el('div.gr-targets', {}, list.map((g) => {
                    const t = who(g.target);
                    return el('span.tb-chip', { title: `Given by ${g.by || 'the owner'} · ${whenFull(g.at)}` }, roleName(t.name, t.color || '', 'span'),
                      el('button', { type: 'button', 'aria-label': `Take this away for ${t.name}`, onclick: async () => {
                        try { await api.post('/api/admin/grants/remove', { actor: actorId, action, target: g.target }); await load(); draw(); toast('Taken away.', 'good'); }
                        catch (err) { toast(err.message, 'bad'); }
                      } }, '×'));
                  }))))));
              })
            : el('div.panel', {}, el('div.empty', {}, 'Nobody has a person permission yet.')),
          el('p.hintline', {}, 'These work on top of roles. Somebody with a person permission sees the buttons for it only on the people it covers.'));
      };

      fill(host, Staff.header('Person permissions', 'Let one member of staff do one thing to certain others, like “Bob may mute Carl”, without giving them the permission for everybody.'), body);
      await load(); draw();
    },
  });
})();
