/* Day types (the bell times themselves) and the calendar that assigns them. */

(function () {
  const KINDS = [['class', 'Class'], ['aclab', 'ACLAB / advisory'], ['lunch', 'Lunch'], ['activity', 'Activity'], ['other', 'Other']];
  const WAVES = [['', 'Everyone'], ['A', '1st lunch only'], ['B', '2nd lunch only'], ['C', '3rd lunch only']];

  const mins = (t) => { const [h, m] = String(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const hhmm = (n) => `${String(Math.floor(((n % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((n % 60) + 60) % 60).padStart(2, '0')}`;

  /* ======================== day types / bell times ======================== */

  const ed = { templates: [], key: null, draft: null, dirty: false };

  const cloneTemplate = (t) => JSON.parse(JSON.stringify(t));

  function selectTemplate(key) {
    const found = ed.templates.find((t) => t.key === key) || ed.templates[0];
    ed.key = found ? found.key : null;
    ed.draft = found ? cloneTemplate(found) : null;
    ed.dirty = false;
    paintEditor();
  }

  function newTemplate() {
    ed.key = null;
    ed.draft = {
      key: '', name: 'New day type', subtitle: '', color: '#5f8fa8', sort: 90,
      segments: [{ name: 'Period 1', short: '1', kind: 'class', start: '08:00', end: '08:50', wave: null }],
    };
    ed.dirty = true;
    paintEditor();
  }

  function sortDraft() {
    ed.draft.segments.sort((a, b) => mins(a.start) - mins(b.start) || mins(a.end) - mins(b.end));
  }

  /* Chain the everyone-segments end to end with a fixed gap, keeping each
     one's length. Wave segments are left where they are on purpose -- they
     are the part a human has to think about. */
  function autoSpace(gap) {
    sortDraft();
    const shared = ed.draft.segments.filter((s) => !s.wave);
    if (shared.length < 2) return toast('Nothing to space out.', 'bad');
    let cursor = mins(shared[0].end);
    for (let i = 1; i < shared.length; i++) {
      const seg = shared[i];
      const length = mins(seg.end) - mins(seg.start);
      seg.start = hhmm(cursor + gap);
      seg.end = hhmm(cursor + gap + length);
      cursor = cursor + gap + length;
    }
    ed.dirty = true;
    paintEditor();
    toast(`Gaps between shared blocks set to ${gap} minutes.`);
  }

  function shiftAll(delta) {
    for (const s of ed.draft.segments) { s.start = hhmm(mins(s.start) + delta); s.end = hhmm(mins(s.end) + delta); }
    ed.dirty = true;
    paintEditor();
    toast(`Whole day moved ${delta > 0 ? 'later' : 'earlier'} by ${Math.abs(delta)} minutes.`);
  }

  function numberBox({ title, body, label, value, confirmLabel = 'Apply' }) {
    return new Promise((resolve) => {
      const input = el('input', { type: 'number', value, step: '1' });
      const done = (v) => { back.remove(); resolve(v); };
      const box = el('div.modal', {},
        el('h3', { text: title }),
        body ? el('p', { text: body }) : null,
        el('label.field', { style: { marginTop: '16px', marginBottom: 0 } }, el('span', { text: label }), input),
        el('div.modal-actions', {},
          el('button.btn-quiet', { onclick: () => done(null) }, 'Cancel'),
          el('button.btn-primary', { onclick: () => done(Number(input.value)) }, confirmLabel),
        ),
      );
      const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) done(null); } }, box);
      document.body.append(back);
      input.focus(); input.select();
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(Number(input.value)); if (e.key === 'Escape') done(null); });
    });
  }

  function segRow(seg, index) {
    const bind = (prop, extra = {}) => ({
      value: seg[prop] === null ? '' : seg[prop],
      oninput: (e) => { seg[prop] = e.target.value; ed.dirty = true; markDirty(); if (prop !== 'start' && prop !== 'end') paintPreview(); },
      ...extra,
    });

    // The data-label on each cell is what the mobile card layout prints above
    // the field, since the table header is hidden down there.
    return el(`tr.wave-${seg.wave || 'none'}`, {},
      el('td.c-name', { dataset: { label: 'Block' } }, el('input', { type: 'text', ...bind('name'), placeholder: 'Period 1', maxlength: 60 })),
      el('td.tight.c-tag', { dataset: { label: 'Tag' } }, el('input', { type: 'text', ...bind('short'), placeholder: '1', maxlength: 6, class: 'tagfield' })),
      el('td.tight.c-type', { dataset: { label: 'Type' } }, el('select', {
        onchange: (e) => { seg.kind = e.target.value; ed.dirty = true; markDirty(); paintPreview(); },
      }, KINDS.map(([v, l]) => el('option', { value: v, selected: seg.kind === v }, l)))),
      el('td.tight.c-start', { dataset: { label: 'Starts' } }, el('input', {
        type: 'time', value: seg.start,
        onchange: (e) => { seg.start = e.target.value; ed.dirty = true; sortDraft(); paintEditor(); },
      })),
      el('td.tight.c-end', { dataset: { label: 'Ends' } }, el('input', {
        type: 'time', value: seg.end,
        onchange: (e) => { seg.end = e.target.value; ed.dirty = true; paintPreview(); markDirty(); },
      })),
      el('td.tight.c-who', { dataset: { label: 'Who sees it' } }, el('select', {
        onchange: (e) => { seg.wave = e.target.value || null; ed.dirty = true; paintEditor(); },
      }, WAVES.map(([v, l]) => el('option', { value: v, selected: (seg.wave || '') === v }, l)))),
      el('td.tight.cell-drop', {}, el('button.btn-quiet.btn-sm', {
        title: 'Remove this block', 'aria-label': 'Remove this block',
        onclick: () => { ed.draft.segments.splice(index, 1); ed.dirty = true; paintEditor(); },
      }, '✕')),
    );
  }

  /* The same engine the countdown page runs, pointed at the unsaved draft. */
  function previewFor(wave) {
    const fake = {
      week: ['x', 'x', 'x', 'x', 'x', 'x', 'x'],
      calendar: [],
      templates: [{ ...ed.draft, key: 'x' }],
      bells: { headsUpMinutes: 0, tardyMinutes: 0 },
    };
    fake.week = fake.week.map(() => 'x');
    try { return Sched.buildDay(fake, new Date(), wave); }
    catch { return null; }
  }

  function paintPreview() {
    const host = $('#preview');
    if (!host || !ed.draft) return;

    let problem = null;
    try {
      const seen = { A: [], B: [], C: [] };
      for (const w of ['A', 'B', 'C']) {
        seen[w] = ed.draft.segments.filter((s) => !s.wave || s.wave === w).sort((a, b) => mins(a.start) - mins(b.start));
        for (let i = 0; i < seen[w].length; i++) {
          if (mins(seen[w][i].end) <= mins(seen[w][i].start)) { problem = `"${seen[w][i].name}" ends before it starts.`; break; }
          if (i && mins(seen[w][i].start) < mins(seen[w][i - 1].end)) {
            problem = `"${seen[w][i - 1].name}" and "${seen[w][i].name}" overlap for ${w === 'A' ? '1st' : w === 'B' ? '2nd' : '3rd'} lunch.`;
            break;
          }
        }
        if (problem) break;
      }
    } catch (e) { problem = e.message; }

    fill(host,
      problem ? el('div.notice.bad', { style: { margin: '12px 14px' }, text: problem }) : null,
      (ed.draft.segments.some((s) => s.wave) ? ['A', 'B', 'C'] : ['A']).map((wave) => {
        const day = previewFor(wave);
        if (!day || !day.hasSchool) return null;
        const split = ed.draft.segments.some((s) => s.wave);
        const label = wave === 'A' ? '1st lunch' : wave === 'B' ? '2nd lunch' : '3rd lunch';
        return el('div.preview-wave', {},
          el('b', { text: split ? `Someone with ${label}` : 'Everyone' }),
          el('ol', {}, day.segments.map((seg) => el(`li${seg.kind === 'passing' ? '.gap' : ''}`, {},
            el('span.t', { text: `${Sched.clock(seg.startsAt)}–${Sched.clock(seg.endsAt)}` }),
            el('span.n', { text: seg.name }),
            el('span.d', { text: `${Math.round((seg.endsAt - seg.startsAt) / 60000)}m` }),
          ))),
          el('div.preview-total', { text: `${Sched.clock(day.startsAt)} to ${Sched.clock(day.endsAt)} · ${day.classes.length} blocks` }),
        );
      }),
    );
  }

  function markDirty() {
    const save = $('#saveTpl');
    if (save) save.disabled = !ed.dirty;
    const flag = $('#dirtyFlag');
    if (flag) flag.hidden = !ed.dirty;
  }

  async function saveTemplate() {
    const d = ed.draft;
    const key = (d.key || d.name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
    if (!/^[a-z][a-z0-9_-]{1,23}$/.test(key)) return toast('Give the day a name that starts with a letter.', 'bad');

    try {
      await api.put(`/api/admin/templates/${key}`, { ...d, key, segments: d.segments });
      toast(`${d.name} saved.`, 'good');
      const { templates } = await api.get('/api/admin/templates');
      ed.templates = templates;
      await Staff.reloadConfig();
      selectTemplate(key);
    } catch (err) { toast(err.message, 'bad'); }
  }

  function paintEditor() {
    const bar = $('#tplbar');
    fill(bar,
      ed.templates.map((t) => el('button', {
        'aria-pressed': ed.key === t.key ? 'true' : 'false',
        onclick: async () => {
          if (ed.dirty && !(await confirmBox({ title: 'Drop unsaved changes?', body: `You have edits to ${ed.draft.name} that are not saved.`, confirmLabel: 'Drop them', danger: true }))) return;
          selectTemplate(t.key);
        },
      }, el('i', { style: { background: t.color } }), t.name)),
      el('button.btn-quiet', { onclick: newTemplate }, '+ New day type'),
    );

    const host = $('#editorHost');
    if (!ed.draft) return fill(host, el('div.empty', {}, 'No day types yet. Make one.'));

    const d = ed.draft;
    const meta = (prop, attrs = {}) => ({
      value: d[prop], oninput: (e) => { d[prop] = e.target.value; ed.dirty = true; markDirty(); }, ...attrs,
    });

    fill(host, el('div.editor.day-editor', {},
      el('section.panel', {},
        el('div.panel-body', { style: { paddingBottom: '4px' } },
          el('div.fgrid-tri', {},
            el('label.field', {}, el('span', {}, 'Name'), el('input', { type: 'text', ...meta('name'), maxlength: 40 })),
            el('label.field', {}, el('span', {}, 'Note under the name'), el('input', { type: 'text', ...meta('subtitle'), maxlength: 80, placeholder: 'Odd blocks — 1, 3, 5, 7' })),
            el('label.field', {}, el('span', {}, 'Color'), el('input', { type: 'color', value: d.color, style: { padding: '3px', height: '38px' },
              // repainting the whole editor on every drag would steal focus from the picker
              oninput: (e) => {
                d.color = e.target.value;
                ed.dirty = true;
                markDirty();
                const swatch = $(`#tplbar button[aria-pressed="true"] i`);
                if (swatch) swatch.style.background = d.color;
              },
            })),
          ),
        ),
        el('div.table-scroll', {},
          el('table.segtable', {},
            el('thead', {}, el('tr', {},
              el('th', {}, 'Block'), el('th', {}, 'Tag'), el('th', {}, 'Type'),
              el('th', {}, 'Starts'), el('th', {}, 'Ends'), el('th', {}, 'Who sees it'), el('th'),
            )),
            el('tbody', {}, d.segments.map((seg, i) => segRow(seg, i))),
          ),
        ),
        el('div.editor-actions', {},
          el('button.btn-sm', {
            onclick: () => {
              const last = d.segments[d.segments.length - 1];
              const start = last ? mins(last.end) + (Staff.config.bells.passingMinutes || 5) : 480;
              d.segments.push({ name: `Period ${d.segments.filter((s) => s.kind === 'class').length + 1}`, short: '', kind: 'class', start: hhmm(start), end: hhmm(start + 45), wave: null });
              ed.dirty = true; paintEditor();
            },
          }, '+ Add block'),
          el('button.btn-sm', {
            title: 'Chain the everyone-blocks end to end with the same gap between each',
            onclick: async () => {
              const gap = await numberBox({ title: 'Passing time', body: 'Every shared block gets chained end to end with this many minutes between them. Blocks tied to one lunch wave are left alone.', label: 'Minutes between blocks', value: Staff.config.bells.passingMinutes || 5 });
              if (gap !== null && gap >= 0) autoSpace(gap);
            },
          }, 'Set passing time…'),
          el('button.btn-sm', {
            title: 'Move the entire day earlier or later',
            onclick: async () => {
              const delta = await numberBox({ title: 'Move the whole day', body: 'Use a negative number to start earlier. Handy for building a late start from a normal day.', label: 'Minutes', value: 120 });
              if (delta) shiftAll(delta);
            },
          }, 'Move whole day…'),
          el('button.btn-sm', {
            onclick: () => {
              ed.key = null;
              ed.draft = { ...cloneTemplate(d), key: '', name: `${d.name} copy`, sort: (d.sort || 0) + 1 };
              ed.dirty = true; paintEditor();
              toast('Copy made. Rename it and save.');
            },
          }, 'Duplicate'),
          /* Delete and Save stay together: when the row runs out of room they
             move down as a pair, still at the right-hand end. */
          el('div.editor-actions-end', {},
          el('span.tag', { id: 'dirtyFlag', hidden: !ed.dirty, style: { color: 'var(--warn)' } }, 'Unsaved'),
          ed.key ? el('button.btn-sm.btn-danger', {
            onclick: async () => {
              if (!(await confirmBox({ title: `Delete ${d.name}?`, body: 'It has to be off the calendar and out of the weekly pattern first.', confirmLabel: 'Delete', danger: true }))) return;
              try {
                await api.del(`/api/admin/templates/${ed.key}`);
                const { templates } = await api.get('/api/admin/templates');
                ed.templates = templates;
                await Staff.reloadConfig();
                selectTemplate(templates[0] && templates[0].key);
                toast('Day type deleted.', 'good');
              } catch (err) { toast(err.message, 'bad'); }
            },
          }, 'Delete') : null,
          el('button.btn-primary.btn-sm', { id: 'saveTpl', disabled: !ed.dirty, onclick: saveTemplate }, 'Save day type'),
          ),
        ),
      ),

      el('section.panel', {},
        el('div.panel-head', {}, el('h2', {}, 'What students see')),
        el('div', { id: 'preview' }),
      ),
    ));

    paintPreview();
  }

  Staff.register({
    id: 'days', label: 'Bell times', group: 'Schedule', perm: 'schedule.edit',
    async render(host) {
      const { templates } = await api.get('/api/admin/templates');
      ed.templates = templates;

      fill(host,
        Staff.header('Bell times',
          'Each day type is a list of blocks. Gaps between blocks become passing time automatically. Blocks tied to a lunch wave are only shown to students who picked that lunch, which is how one day type covers all three lunches.'),
        el('div.tplbar', { id: 'tplbar' }),
        el('div', { id: 'editorHost' }),
      );

      selectTemplate(templates[0] && templates[0].key);
    },
  });

  /* ================================ calendar =============================== */

  const cal = { month: new Date(), entries: [], templates: [], week: [] };

  const key = (d) => Sched.dateKey(d);

  function typeFor(d) {
    const hit = cal.entries.find((e) => e.date === key(d));
    const k = hit ? hit.templateKey : cal.week[d.getDay()];
    return {
      set: !!hit,
      note: hit ? hit.note : '',
      key: k,
      template: k === 'none' ? null : cal.templates.find((t) => t.key === k) || null,
    };
  }

  async function pickDay(d) {
    const current = typeFor(d);
    const noteInput = el('input', { type: 'text', value: current.note, maxlength: 120, placeholder: 'Optional — "No school, Labor Day"' });

    const choose = async (templateKey) => {
      back.remove();
      try {
        if (templateKey === '__auto') {
          await api.del(`/api/admin/calendar/${key(d)}`);
        } else {
          await api.put('/api/admin/calendar', { entries: [{ date: key(d), templateKey, note: noteInput.value }] });
        }
        const { calendar } = await api.get('/api/admin/calendar');
        cal.entries = calendar;
        await Staff.reloadConfig();
        paintCalendar();
        toast(`${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} updated.`, 'good');
      } catch (err) { toast(err.message, 'bad'); }
    };

    const option = (k, name, color, sub) => el('button', {
      style: { width: '100%', justifyContent: 'flex-start', marginBottom: '4px' },
      'aria-pressed': current.key === k && current.set ? 'true' : 'false',
      onclick: () => choose(k),
    },
      el('i', { style: { width: '9px', height: '9px', borderRadius: '2px', background: color, flex: 'none' } }),
      el('span', {}, el('b', { style: { fontWeight: '500' }, text: name }), sub ? el('small', { style: { color: 'var(--ink-3)', marginLeft: '7px' }, text: sub }) : null),
    );

    const usual = cal.week[d.getDay()];
    const usualTpl = cal.templates.find((t) => t.key === usual);

    const box = el('div.modal', { style: { width: 'min(440px, 100%)' } },
      el('h3', { text: d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }) }),
      el('p', { text: current.set
        ? 'Set by hand. Students see this as confirmed.'
        : `Nobody has set this date, so students are shown a prediction of ${usualTpl ? usualTpl.name : 'no school'} and told it is a guess.` }),
      el('label.field', { style: { margin: '16px 0 14px' } }, el('span', {}, 'Note (shown to students)'), noteInput),
      el('div', { style: { maxHeight: '260px', overflowY: 'auto', margin: '0 -4px', padding: '0 4px' } },
        cal.templates.map((t) => option(t.key, t.name, t.color, t.subtitle)),
        option('none', 'No school', 'var(--line)', ''),
      ),
      el('div.modal-actions', {},
        current.set ? el('button.btn-danger', { onclick: () => choose('__auto') }, 'Use the usual') : null,
        el('button.btn-quiet', { onclick: () => back.remove() }, 'Cancel'),
      ),
    );
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, box);
    document.body.append(back);
  }

  function paintCalendar() {
    fill($('#calhost'), CalendarView.render({
      config: { ...Staff.config, calendar: cal.entries, templates: cal.templates, week: cal.week },
      month: cal.month,
      onPick: pickDay,
      onMonth: (m) => { cal.month = m; paintCalendar(); },
    }));
  }

  Staff.register({
    id: 'calendar', label: 'Calendar', group: 'Schedule', perm: 'calendar.edit',
    async render(host) {
      const [{ calendar }, { templates }] = await Promise.all([
        api.get('/api/admin/calendar'),
        api.get('/api/admin/templates').catch(async () => ({ templates: (await Staff.reloadConfig()).templates })),
      ]);
      cal.entries = calendar;
      cal.templates = templates;
      cal.week = Staff.config.week;
      cal.month = new Date();

      fill(host,
        Staff.header('Calendar',
          'A date you set here is shown to students as confirmed. A date you leave alone is shown as a prediction off the weekly pattern, clearly marked as a guess. Students can see this calendar too, from the Calendar button in the top bar.'),
        el('section.panel', { id: 'calhost' }),
      );
      paintCalendar();
    },
  });
})();
