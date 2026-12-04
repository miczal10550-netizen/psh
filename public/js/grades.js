/* My Grades: classes, the terms each one runs in, a percentage for each of
   those terms (shown as a letter), and the GPA of every term and of terms
   (One box per term.)

   - Add Class, give it a name, tick the terms you have it in (a class can be
     in some terms and not others), and type the percentage for each.
   - Letters: A 90+, B 80+, C 70+, D 60+, F below. GPA: A = 4, B = 3,
     C = 2, D = 1, F = 0, averaged over the classes that have a grade.
   - Save keeps it. Discard deletes everything on this page. While there are
     changes not saved, leaving the page asks first.

   With an account it is kept on the account (src/routes/grades.js); a
   guest's is kept in this browser and moves onto their account when they
   sign in. */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  document.title = `Grades · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/my-stuff', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);

  const account = !!(cfg.user && cfg.user.studentId && !cfg.user.preview);
  const LOCAL = 'bell.grades.local';
  const blank = () => ({ v: 1, classes: [] });
  const readLocal = () => { try { const d = JSON.parse(Store.get(LOCAL, '') || 'null'); return d && Array.isArray(d.classes) ? d : null; } catch { return null; } };

  let data = null;
  if (account) {
    try { data = (await api.get('/api/grades')).data; } catch (err) { toast(err.message, 'bad'); }
    const guest = readLocal();
    if (guest && guest.classes.length && (!data || !data.classes || !data.classes.length)) {
      data = guest;
      try { await api.put('/api/grades', { data }); Store.del(LOCAL); setTimeout(() => toast('The grades from this browser moved to your account.', 'good'), 600); } catch { /* kept for next time */ }
    }
  } else data = readLocal();
  if (!data || !Array.isArray(data.classes)) data = blank();
  /* Every class: a name, which terms it is in, and a percentage for each. */
  data = {
    v: 1,
    classes: data.classes.map((c) => {
      const terms = [0, 1, 2, 3].map((i) => String((c.terms || [])[i] || ''));
      const on = Array.isArray(c.on) && c.on.some(Boolean) ? [0, 1, 2, 3].map((i) => !!c.on[i]) : terms.map((t) => t !== '');
      return { id: c.id || Math.random().toString(36).slice(2, 10), name: c.name || 'Class', terms, on };
    }),
  };

  /* ------------------------------ saving ------------------------------ */
  const clone = (x) => JSON.parse(JSON.stringify(x));
  let saved = clone(data), dirty = false;
  const store = async (d) => { if (account) await api.put('/api/grades', { data: d }); else if (d.classes.length) Store.set(LOCAL, JSON.stringify(d)); else Store.del(LOCAL); };
  const state = el('span.gr-state', { text: 'Everything is saved.' });
  const changed = () => { dirty = JSON.stringify(data) !== JSON.stringify(saved); bar.classList.toggle('unsaved', dirty); state.textContent = dirty ? 'You have changes that are not saved.' : 'Everything is saved.'; };
  async function saveNow() {
    try { await store(data); saved = clone(data); changed(); toast('Saved.', 'good'); return true; }
    catch (err) { toast(`Not saved: ${err.message}`, 'bad'); return false; }
  }
  async function discardAll() {
    if (!(await confirmBox({ title: 'Delete all your grades?', body: 'Every class and every grade on this page is deleted. This cannot be undone.', confirmLabel: 'Delete Everything', danger: true }))) return;
    data = blank();
    try { await store(data); saved = clone(data); } catch (err) { toast(`Not deleted: ${err.message}`, 'bad'); }
    changed(); paint(); toast('All grades deleted.', 'good');
  }
  const bar = el('div.gr-savebar', { role: 'region', 'aria-label': 'Save or discard' }, state,
    el('div.gr-savebtns', {},
      el('button.btn-primary.gr-sv', { type: 'button', onclick: () => saveNow() }, 'Save'),
      el('button.btn-primary.gr-sv', { type: 'button', onclick: () => discardAll() }, 'Discard')));
  document.body.append(bar);
  document.body.classList.add('gr-dirty');   // room under the page for the bar

  /* Changes not saved: leaving asks first. */
  window.pageBusy = () => dirty;
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!dirty || !a || a.target === '_blank' || /^#/.test(a.getAttribute('href'))) return;
    e.preventDefault(); e.stopPropagation();
    const go = a.href;
    const back = el('div.modal-back', {},
      el('div.modal', { role: 'dialog', 'aria-label': 'Save your grades first' },
        el('h3', {}, 'Save your grades first?'),
        el('p', {}, 'You have changes that are not saved yet.'),
        el('div.modal-actions.gr-savebtns', {},
          el('button.btn-primary.gr-sv', { type: 'button', onclick: async () => { if (await saveNow()) { back.remove(); location.href = go; } } }, 'Save'),
          el('button.btn-primary.gr-sv', { type: 'button', onclick: () => { dirty = false; back.remove(); location.href = go; } }, 'Don’t Save'))));
    document.body.append(back);
  }, true);

  /* ------------------------------ grading ------------------------------ */
  const TERMS = ['Term 1', 'Term 2', 'Term 3', 'Term 4'];
  const SCALE = [[90, 'A', 4], [80, 'B', 3], [70, 'C', 2], [60, 'D', 1], [0, 'F', 0]];
  const letterOf = (pct) => { const row = SCALE.find(([min]) => pct >= min) || SCALE[SCALE.length - 1]; return { letter: row[1], points: row[2] }; };
  const pctOf = (c, i) => { if (!c.on[i]) return null; const v = String(c.terms[i] || '').replace('%', '').trim(); return v !== '' && Number.isFinite(Number(v)) ? Math.max(0, Math.min(150, Number(v))) : null; };
  const fmt = (x) => (x === null ? '—' : x.toFixed(2));
  function gpa(pick) {
    const pts = data.classes.map(pick).filter((p) => p !== null).map((p) => letterOf(p).points);
    return { gpa: pts.length ? pts.reduce((a, b) => a + b, 0) / pts.length : null, count: pts.length };
  }
  const COLUMNS = [
    ['Term 1', (c) => pctOf(c, 0)], ['Term 2', (c) => pctOf(c, 1)], ['Term 3', (c) => pctOf(c, 2)], ['Term 4', (c) => pctOf(c, 3)],
  ];

  /* ------------------------------- drawing ------------------------------- */
  fill($('#head'), el('a.bp-back', { href: '/my-stuff' }, `← ${W('nav.mystuff', 'My Stuff')}`), el('div', {}, el('h1', {}, 'Grades'),
    el('p', {}, 'Add your classes, tick the terms you have each one, and type your percentage. Your GPA is worked out for every term.'),
    account ? null : el('p.pl-guest', {}, el('a', { href: '/signin?next=%2Fgrades' }, 'Sign in'), ' to keep your grades on every device. What you put in here comes with you.')));
  const host = $('#list');

  function paint() {
    const live = [];
    const update = () => { live.forEach((f) => f()); changed(); };

    /* The overall GPA: every term grade of every class, together. The bar
       fills out of 4.0. */
    const overall = el('div.gr-overall');
    live.push(() => {
      const pts = [];
      for (const c of data.classes) for (let i = 0; i < 4; i++) { const p = pctOf(c, i); if (p !== null) pts.push(letterOf(p).points); }
      const g = pts.length ? pts.reduce((a, b) => a + b, 0) / pts.length : null;
      fill(overall,
        el('div.gr-overall-top', {}, el('span', {}, 'Overall GPA'), el('b', { text: fmt(g) }), el('small', { text: pts.length ? `from ${pts.length} term grade${pts.length === 1 ? '' : 's'}` : 'no grades yet' })),
        el('div.gr-overall-bar', { role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '4', 'aria-valuenow': g === null ? '0' : g.toFixed(2), 'aria-label': 'Overall GPA out of 4' },
          el('i', { style: { width: `${g === null ? 0 : (g / 4) * 100}%` } })));
    });
    const tiles = el('div.gr-cols');
    live.push(() => fill(tiles, COLUMNS.map(([label, pick]) => {
      const g = gpa(pick);
      return el(`div.gr-col${/&/.test(label) ? '.sem' : ''}`, {}, el('span', { text: label }), el('b', { text: fmt(g.gpa) }),
        el('small', { text: g.count ? `${g.count} class${g.count === 1 ? '' : 'es'}` : 'no grades yet' }));
    })));

    const card = (c) => {
      const grades = el('div.gr-term-grades');
      const drawGrades = () => fill(grades, [0, 1, 2, 3].filter((i) => c.on[i]).map((i) => {
        const letter = el('span.gr-letter');
        const showLetter = () => { const p = pctOf(c, i); letter.textContent = p === null ? '' : letterOf(p).letter; letter.classList.toggle('bad', p !== null && p < 60); };
        showLetter();
        return el('label.gr-term', {}, el('span', { text: TERMS[i] }),
          el('div.gr-term-in', {},
            el('input', { type: 'text', inputmode: 'decimal', maxlength: 6, value: c.terms[i] || '', placeholder: '%', 'aria-label': `${c.name} ${TERMS[i]} percentage`,
              oninput: (e) => { const v = e.target.value.replace(/[^\d.%]/g, ''); if (v !== e.target.value) e.target.value = v; c.terms[i] = v; showLetter(); update(); } }),
            letter));
      }));
      drawGrades();
      return el('div.gr-class', {},
        el('div.gr-class-top', {},
          el('input.gr-cname', { type: 'text', maxlength: 60, value: c.name, placeholder: 'Class name', 'aria-label': 'Class name', oninput: (e) => { c.name = e.target.value; changed(); } }),
          el('button.btn-sm.btn-danger', { type: 'button', 'aria-label': `Remove ${c.name}`, onclick: () => { data.classes = data.classes.filter((x) => x !== c); changed(); paint(); } }, 'Remove')),
        el('div.gr-ticks', { role: 'group', 'aria-label': 'Terms you have this class' },
          el('span.gr-ticks-label', {}, 'I have this class in'),
          TERMS.map((t, i) => el('label.gr-term-tick', {},
            el('input', { type: 'checkbox', checked: c.on[i], onchange: (e) => { c.on[i] = e.target.checked; drawGrades(); update(); } }),
            el('span', { text: t })))),
        grades);
    };

    fill(host,
      el('section.panel.gr-panel', { dataset: { part: 'gpa' } },
        el('div.panel-head', {}, el('h2', {}, 'GPA')),
        el('div.panel-body', {}, overall, tiles, el('p.gr-note', {}, 'A = 4, B = 3, C = 2, D = 1, F = 0. A 90+, B 80+, C 70+, D 60+.'))),
      el('section.panel.gr-panel', { dataset: { part: 'classes' } },
        el('div.panel-head', {}, el('h2', {}, 'Classes'), el('span.spacer'),
          el('button.btn-sm.btn-primary', { type: 'button', onclick: () => {
            data.classes.push({ id: Math.random().toString(36).slice(2, 10), name: `Class ${data.classes.length + 1}`, terms: ['', '', '', ''], on: [true, true, true, true] });
            changed(); paint();
            const names = $$('.gr-cname'); const last = names[names.length - 1]; if (last) { last.focus(); last.select(); }
          } }, Icon('plus'), el('span', {}, 'Add Class'))),
        el('div.panel-body', {},
          data.classes.length ? el('div.gr-classes', {}, data.classes.map(card))
            : el('div.empty', {}, 'No classes yet. Press Add Class to start.'))));
    live.forEach((f) => f());
  }
  paint(); changed();
})().catch((e) => toast(e.message, 'bad'));
