/* Staff -> Critical actions. The owner (or somebody with the permission)
   ticks the actions that matter most -- sending an update notice, posting an
   announcement, deleting an account. When a member of staff does one of them,
   the owner is notified at once with who did what. The recent ones are listed
   underneath. */
(() => {
  Staff.register({
    id: 'critical', label: 'Critical actions', group: 'Owner', perm: ['critical.view', 'critical.manage'],
    async render(host) {
      const body = el('div.view-body');
      const draw = async () => {
        const data = await api.get('/api/admin/critical');
        const picked = new Set(data.chosen);
        const groups = new Map();
        for (const c of data.catalog) { if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push(c); }

        const save = el('button.btn-primary', { type: 'button', disabled: true, onclick: async (e) => {
          await Staff.busy(e.target, 'Saving…', async () => {
            try { await api.put('/api/admin/critical', { chosen: Array.from(picked) }); toast('Critical list saved.', 'good'); draw(); }
            catch (err) { toast(err.message, 'bad'); }
          });
        } }, 'Save list');

        fill(body,
          Array.from(groups).map(([group, items]) => Staff.panel(group,
            el('div.crit-list', {}, items.map((c) => {
              const box = el('input', { type: 'checkbox', checked: picked.has(c.key), disabled: !data.canEdit });
              box.onchange = () => { if (box.checked) picked.add(c.key); else picked.delete(c.key); save.disabled = false; };
              return el('label.check.crit-item', {}, box, el('span', { text: c.label }));
            })))),
          data.canEdit ? el('div.nt-foot', {}, save) : el('p.hintline', {}, 'You can see this list but not change it.'),
          Staff.panel('Recent critical actions',
            data.recent.length
              ? el('div.crit-recent', {}, data.recent.map((r) => el('div.crit-row', {},
                  el('b', { text: r.actor }), el('span', { text: r.label }),
                  r.detail ? el('small', { text: r.detail }) : null,
                  el('time', { text: ago(r.createdAt), title: whenFull(r.createdAt) }))))
              : el('div.empty', {}, picked.size ? 'Nothing on the list has been done by staff yet.' : 'Nothing is on the list yet. Tick the actions you want to be told about.')));
      };
      fill(host, Staff.header('Critical actions', 'Tick what counts as critical. When a member of staff does one of these, the owner gets a notification straight away saying who did what. What the owner does is never reported.'), body);
      await draw();
    },
  });
})();
