/* Staff -> Class names.

   Students with an account put their own class name on a block ("Algebra II"
   instead of "Block 1"). This is the list of blocks they may do that for.
   Every block on the bell times shows up here by itself, so one added there
   later can be added or taken off here. */
(() => {
  const { el, fill, api, toast } = window.UI;
  const KIND = { class: 'Class', aclab: 'ACLAB / advisory', lunch: 'Lunch', activity: 'Activity', other: 'Other' };

  Staff.register({
    id: 'classnames', label: 'Class names', group: 'Schedule', perm: 'settings.edit',
    async render(host) {
      let slots = (await api.get('/api/admin/class-slots')).slots;
      const body = el('div.view-body');
      const set = async (slot, on, button) => {
        button.disabled = true;
        try { slots = (await api.put('/api/admin/class-slots', { short: slot.short, on })).slots; toast(on ? `Students can name ${slot.name}.` : `${slot.name} taken off.`, 'good'); paint(); }
        catch (err) { button.disabled = false; toast(err.message, 'bad'); }
      };
      /* A block: its short name as on the schedule, its full name, the days it is on, and the one button. */
      const row = (slot) => el('div.rowitem', {},
        el('span.row-key', { title: 'Its short name on the schedule', text: slot.short }),
        el('div.row-txt', {}, el('b', { text: slot.name }), el('small', { text: `On ${slot.days.join(', ')}` })),
        el('span.pill', { text: KIND[slot.kind] || 'Other' }),
        slot.on
          ? el('button.btn-sm.btn-danger', { type: 'button', onclick: (e) => set(slot, false, e.currentTarget) }, 'Remove')
          : el('button.btn-sm.btn-primary', { type: 'button', onclick: (e) => set(slot, true, e.currentTarget) }, 'Add'));
      function paint() {
        const on = slots.filter((s) => s.on), off = slots.filter((s) => !s.on);
        fill(body,
          Staff.panel('Students can name these', el('div.rowlist', {},
            on.length ? on.map(row) : el('div.empty', {}, 'Nothing yet. Add a block from the list below.')), el('span.count-pill', { text: String(on.length) })),
          Staff.panel('Not on the list', el('div.rowlist', {},
            off.length ? off.map(row) : el('div.empty', {}, 'Every block on the bell times is on the list.')), el('span.count-pill', { text: String(off.length) })));
      }
      fill(host, Staff.header('Class names', 'The blocks students can put their own class name on. A new block on Bell times shows up here.'), body);
      paint();
    },
  });
})();
