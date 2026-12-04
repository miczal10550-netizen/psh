/* The lunches on each day type.

   A lunch is not a block of the day. It sits inside a class block -- the big
   countdown stays on the class -- and while a lunch is on, the countdown page
   shows a small timer for it underneath: which lunch, and how long is left.
   This is where their names and times are set. */

(function () {
  const ed = { key: null, draft: [], dirty: false, also: new Set() };
  let templates = [];

  const mins = (hhmm) => { const [h, m] = String(hhmm || '').split(':').map(Number); return h * 60 + m; };
  const hhmm = (n) => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
  const current = () => templates.find((t) => t.key === ed.key);

  function pick(key) {
    const t = templates.find((x) => x.key === key) || templates[0];
    ed.key = t ? t.key : null;
    ed.draft = t ? (t.lunches || []).map((l) => ({ ...l })) : [];
    ed.dirty = false;
    ed.also = new Set();
    paint();
  }

  /* What a student will see, and when. */
  function preview() {
    const rows = ed.draft.filter((l) => l.name && l.start && l.end && mins(l.end) > mins(l.start))
      .sort((a, b) => mins(a.start) - mins(b.start));
    if (!rows.length) return el('p.hintline', {}, 'No lunches on this day type, so the countdown page shows no lunch timer.');
    const t = current();
    return el('div', {},
      el('ol.lunchpeek', {}, rows.map((l) => {
        const inside = (t.segments || []).find((s) => mins(s.start) <= mins(l.start) && mins(s.end) >= mins(l.end));
        return el('li', {},
          el('b', { text: l.name }),
          el('span.t', { text: `${Sched.clock(Sched.at(new Date(), l.start))} – ${Sched.clock(Sched.at(new Date(), l.end))}` }),
          el('span.d', { text: `${mins(l.end) - mins(l.start)} min` }),
          el('small', { text: inside ? `during ${inside.name}` : 'not inside any one block' }));
      })),
      el('p.hintline', {}, 'While one of these is on, a small timer under the main clock says which lunch it is and how long is left. From 20 minutes before, it counts down to the next one.'));
  }

  function paint() {
    const host = $('#lunchEd');
    if (!host) return;
    const t = current();
    if (!t) return fill(host, el('div.empty', {}, 'Make a day type first, under Bell times.'));

    const touch = () => { ed.dirty = true; $('#saveLunch').disabled = false; fill($('#lunchPeek'), preview()); };
    const others = templates.filter((x) => x.key !== t.key);

    fill(host,
      el('div.tplbar', {}, templates.map((x) => el('button', {
        'aria-pressed': x.key === ed.key ? 'true' : 'false',
        onclick: async () => {
          if (ed.dirty && !(await confirmBox({ title: 'Leave without saving?', body: `The lunches on ${t.name} have changes that are not saved.`, confirmLabel: 'Leave', danger: true }))) return;
          pick(x.key);
        },
      }, el('i', { style: { background: x.color } }), x.name, (x.lunches || []).length ? el('span.count', { text: String(x.lunches.length) }) : null))),

      el('div.editor', {},
        el('section.panel', {},
          el('div.panel-head', {}, el('h2', { text: `Lunches on ${t.name}` })),
          ed.draft.length
            ? el('table.segtable', {},
                el('thead', {}, el('tr', {}, el('th', {}, 'Name'), el('th', {}, 'Starts'), el('th', {}, 'Ends'), el('th'))),
                el('tbody', {}, ed.draft.map((l, i) => el('tr.wave-none', {},
                  el('td.c-name', { 'data-label': 'Name' }, el('input', { type: 'text', maxlength: 40, value: l.name, 'aria-label': `Lunch ${i + 1} name`, oninput: (e) => { l.name = e.target.value; touch(); } })),
                  el('td.tight.c-start', { 'data-label': 'Starts' }, el('input', { type: 'time', value: l.start, 'aria-label': `${l.name || 'Lunch'} starts`, oninput: (e) => { l.start = e.target.value; touch(); } })),
                  el('td.tight.c-end', { 'data-label': 'Ends' }, el('input', { type: 'time', value: l.end, 'aria-label': `${l.name || 'Lunch'} ends`, oninput: (e) => { l.end = e.target.value; touch(); } })),
                  el('td.tight.cell-drop', {}, el('button.btn-sm.btn-danger', { title: 'Remove this lunch', 'aria-label': 'Remove this lunch', onclick: () => { ed.draft.splice(i, 1); ed.dirty = true; paint(); $('#saveLunch').disabled = false; } }, 'Remove')),
                ))))
            : el('div.empty', {}, 'No lunches on this day type yet.'),

          others.length ? el('div.panel-body.alsobox', {},
            el('span.tag', {}, 'Use the same lunches on'),
            el('div.alsolist', {}, others.map((x) => el('label.check', {},
              el('input', { type: 'checkbox', checked: ed.also.has(x.key), onchange: (e) => { e.target.checked ? ed.also.add(x.key) : ed.also.delete(x.key); $('#saveLunch').disabled = false; } }),
              el('span', { text: x.name }))))) : null,

          el('div.editor-actions', {},
            el('button', {
              onclick: () => {
                const last = ed.draft[ed.draft.length - 1];
                const start = last ? mins(last.end) : 11 * 60;
                ed.draft.push({ name: `${ORDINAL[ed.draft.length] || 'Another'} lunch`, start: hhmm(start), end: hhmm(start + 30) });
                ed.dirty = true;
                paint();
                $('#saveLunch').disabled = false;
              },
            }, '+ Add a lunch'),
            el('span.spacer'),
            el('button.btn-primary', {
              id: 'saveLunch', disabled: !ed.dirty,
              onclick: async (e) => {
                await Staff.busy(e.target, 'Saving…', async () => {
                  try {
                    const keys = [t.key, ...ed.also];
                    for (const key of keys) {
                      const out = await api.put(`/api/admin/templates/${key}/lunches`, { lunches: ed.draft });
                      templates[templates.findIndex((x) => x.key === key)] = out.template;
                    }
                    await Staff.reloadConfig();
                    toast(keys.length > 1 ? `Saved on ${keys.length} day types.` : 'Lunches saved.', 'good');
                    pick(t.key);
                  } catch (err) { toast(err.message, 'bad'); }
                });
              },
            }, 'Save lunches'),
          ),
        ),
        el('section.panel', {},
          el('div.panel-head', {}, el('h2', {}, 'What students see')),
          el('div.panel-body', { id: 'lunchPeek' }, preview())),
      ),
    );
  }

  Staff.register({
    id: 'lunches', label: 'Lunches', group: 'Schedule', perm: 'schedule.edit',
    async render(host) {
      templates = (await api.get('/api/admin/templates')).templates;
      fill(host,
        Staff.header('Lunches',
          'Lunch happens inside a class, so it is not a block of its own: the big countdown stays on the class, and each lunch gets a small timer underneath it while it is on. Set the name and the times for each lunch on each kind of day.'),
        el('div', { id: 'lunchEd' }),
      );
      pick(ed.key || (templates[0] && templates[0].key));
    },
  });
})();
