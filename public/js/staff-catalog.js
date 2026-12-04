/* Staff → New features: what the updates added -- features, buttons, pages --
   and each one's status. Set one to Coming soon (or Disabled, or Hidden) to
   hold it back, and to Normal when it is ready; choose how Coming soon looks;
   Preview shows it on its page exactly as people will see it. The same list
   is offered as a checklist when an update is installed (Staff → Updates). */
(() => {
  const STATES = [['on', 'Normal'], ['soon', 'Coming soon'], ['off', 'Disabled'], ['hidden', 'Hidden']];
  const LOOKS = [['auto', 'Suggested'], ['badge', 'Small badge'], ['tag', 'Corner tag'], ['cover', 'Cover']];
  const KIND = { feature: 'Feature', button: 'Button', page: 'Page' };
  const ALL = ['guests', 'students', 'staff'];

  /* The Features rules an entry would have with this status (the same shape the server makes). */
  const rulesFor = (e, st) => (st.state === 'on' ? [] : e.parts.map((p, i) => ({
    id: `cat-${e.id}-${i}`, page: p.page || 'all', sel: p.sel || '', selPhone: p.selPhone || '', devices: ['computer', 'phone'], text: '', name: p.name || e.name,
    state: st.state, soon: st.soon || 'Coming soon', note: '', look: st.look && st.look !== 'auto' ? st.look : (p.look || 'auto'), groups: ALL, people: [], except: [] })));

  /* Preview: the entry's page in a frame, as it looks with this status. */
  function preview(e, st) {
    let size = 'computer', scale = 1, page = e.preview || '/';
    const SIZES = { computer: [Math.max(1024, window.innerWidth), Math.max(640, window.innerHeight)], phone: [390, 844] };
    const frame = el('iframe.pe-frame', { title: `Preview of ${e.name}` });
    const box = el('div.pe-box', {}, frame), stage = el('div.pe-stage', {}, box);
    const load = () => { try { localStorage.setItem('bell.feat.preview', JSON.stringify(rulesFor(e, st))); } catch { /* fine */ } frame.src = `${page}?notips=1&feat=1`; };
    const fit = () => { const [W, H] = SIZES[size]; scale = Math.min((stage.clientWidth - 2) / W, (stage.clientHeight - 2) / H, 1); box.style.width = `${W * scale}px`; box.style.height = `${H * scale}px`; frame.style.width = `${W}px`; frame.style.height = `${H}px`; frame.style.transform = `scale(${scale})`; };
    const pages = Array.from(new Set([e.preview || '/'].concat(e.parts.map((p) => p.page).filter((p) => p && p !== 'all'))));
    const pageSw = el('div.ck-fmt.pe-size', { role: 'group', 'aria-label': 'Page' });
    const paintPages = () => fill(pageSw, pages.map((p) => el('button', { type: 'button', 'aria-pressed': page === p ? 'true' : 'false', onclick: () => { page = p; paintPages(); load(); } }, p === '/' ? 'Countdown' : p.slice(1))));
    const sizeSw = el('div.ck-fmt.pe-size', { role: 'group', 'aria-label': 'Screen' });
    const paintSize = () => fill(sizeSw, [['computer', 'Computer'], ['phone', 'Phone']].map(([k, label]) => el('button', { type: 'button', 'aria-pressed': size === k ? 'true' : 'false', onclick: () => { size = k; paintSize(); fit(); load(); } }, label)));
    const close = () => { removeEventListener('resize', fit); try { localStorage.removeItem('bell.feat.preview'); } catch { /* fine */ } back.remove(); };
    const say = (STATES.find((x) => x[0] === st.state) || STATES[0])[1];
    const back = el('div.pe-back', { role: 'dialog', 'aria-label': `Preview of ${e.name}` },
      el('div.pe-panel.ft-panel', {},
        el('div.pe-top', {}, el('h3', { text: e.name }), el(`span.ft-pill.s-${st.state}`, { text: st.state === 'soon' ? st.soon || 'Coming soon' : say }),
          pages.length > 1 ? pageSw : null, sizeSw, el('span.spacer'), el('button.btn-primary', { type: 'button', onclick: close }, 'Close')),
        stage));
    document.body.append(back);
    paintPages(); paintSize(); load(); requestAnimationFrame(fit);
    addEventListener('resize', fit);
  }
  Staff.catalogPreview = preview;
  Staff.catalogLooks = LOOKS;

  /* Staff → All features: everything on the site that can be held back.
     Search, click one, change its status; it then shows on New features. */
  Staff.register({
    id: 'library', label: 'All features', group: 'Site', perm: 'features.manage',
    async render(host) {
      let data = await api.get('/api/admin/catalog');
      let q = '', open = null, area = '', only = '';
      const list = el('div.lib-list'), count = el('small.lib-count');
      /* The areas, in the order the file lists them. */
      const ORDER = ['Pages', 'Top bar and nav bar', 'Menu under your name', 'Countdown', 'Schedule', 'Calendar', 'Clock', 'My Stuff', 'Planner', 'Grades', 'Flashcards', 'Focus', 'Attendance', 'Support', 'Staff Apps', 'Account', 'List updates', 'Staff console'];
      const rank = (w) => { const i = ORDER.indexOf(w); return i < 0 ? ORDER.length : i; };
      const areas = () => Array.from(new Set((data.all || []).map((e) => e.where || 'Other'))).sort((x, y) => rank(x) - rank(y));
      const paint = () => {
        const hit = (e) => (!q || `${e.name} ${e.about || ''} ${e.where || ''} ${KIND[e.kind] || ''} ${e.parts.map((p) => p.name).join(' ')}`.toLowerCase().includes(q))
          && (!area || (e.where || 'Other') === area) && (!only || (only === 'held' ? e.status.state !== 'on' : e.kind === only));
        const shown = (data.all || []).filter(hit);
        const held = (data.all || []).filter((e) => e.status.state !== 'on').length;
        count.textContent = `${shown.length} of ${(data.all || []).length} shown${held ? ` · ${held} held back` : ''}`;
        const row = (e) => {
          const st = { ...e.status }, isOpen = open === e.id;
          const say = st.state === 'soon' ? st.soon || 'Coming soon' : (STATES.find((x) => x[0] === st.state) || STATES[0])[1];
          const set = async (next) => {
            try { await api.put(`/api/admin/catalog/${e.id}`, next); data = await api.get('/api/admin/catalog'); paint(); toast(`${e.name}: ${(STATES.find((x) => x[0] === next.state) || STATES[0])[1]}. It is on New features now for easy access.`, 'good'); }
            catch (err) { toast(err.message, 'bad'); }
          };
          const state = el('select', { 'aria-label': `Status of ${e.name}` }, STATES.map(([k, label]) => el('option', { value: k, selected: st.state === k }, label)));
          state.onchange = () => set({ ...st, state: state.value });
          const look = el('select', { 'aria-label': 'How it looks' }, LOOKS.map(([k, label]) => el('option', { value: k, selected: (st.look || 'auto') === k }, label)));
          look.onchange = () => set({ ...st, look: look.value });
          const words = el('input', { type: 'text', maxlength: 40, value: st.soon || 'Coming soon', 'aria-label': 'Words to show' });
          words.onchange = () => set({ ...st, soon: words.value.trim() || 'Coming soon' });
          return el(`div.lib-item${isOpen ? '.open' : ''}`, {},
            el('button.lib-row', { type: 'button', 'aria-expanded': isOpen ? 'true' : 'false', onclick: () => { open = isOpen ? null : e.id; paint(); } },
              el('span.lib-name', {}, el('b', { text: e.name }), el('small', { text: e.about || '' })),
              el('span.nf-kind', { text: KIND[e.kind] || 'Feature' }),
              el(`span.ft-pill.s-${st.state}`, { text: say })),
            isOpen ? el('div.lib-edit', {},
              el('label.field', {}, el('span', {}, 'Status'), state),
              st.state === 'soon' || st.state === 'off' ? el('label.field', {}, el('span', {}, 'Look'), look) : null,
              st.state === 'soon' ? el('label.field', {}, el('span', {}, 'Words'), words) : null,
              el('button.btn', { type: 'button', onclick: () => preview(e, st) }, 'Preview'),
              el('small.hintline', {}, e.onList ? 'This one is on the New features list.' : 'Change its status and it is added to New features.')) : null);
        };
        /* Under a heading for each area of the site. */
        fill(list, shown.length ? areas().map((w) => {
          const mine = shown.filter((e) => (e.where || 'Other') === w);
          return mine.length ? [el('h3.lib-head', {}, el('span', { text: w }), el('small', { text: String(mine.length) })), mine.map(row)] : null;
        }) : el('div.empty', {}, 'Nothing matches that.'));
      };
      const search = el('input', { type: 'search', placeholder: 'Search: a page, a button, a feature…', 'aria-label': 'Search the features', oninput: (ev) => { q = ev.target.value.trim().toLowerCase(); paint(); } });
      const areaSel = el('select', { 'aria-label': 'Area of the site', onchange: (ev) => { area = ev.target.value; paint(); } }, el('option', { value: '' }, 'Every area'), areas().map((w) => el('option', { value: w }, w)));
      const onlySel = el('select', { 'aria-label': 'Which ones', onchange: (ev) => { only = ev.target.value; paint(); } },
        [['', 'Everything'], ['held', 'Held back now'], ['page', 'Pages'], ['button', 'Buttons'], ['feature', 'Features']].map(([k, label]) => el('option', { value: k }, label)));
      fill(host,
        Staff.header('All features', 'Everything on the site that can be set as Coming soon, Disabled or Hidden. Search, click one, change its status.'),
        el('div.view-body', {}, el('div.lib-top', {}, search, areaSel, onlySel), count, list));
      paint();
      setTimeout(() => search.focus(), 50);
    },
  });

  Staff.register({
    id: 'catalog', label: 'New features', group: 'Site', perm: 'features.manage',
    async render(host) {
      let data = await api.get('/api/admin/catalog');
      const list = el('div.nf-list');
      const reload = async () => { data = await api.get('/api/admin/catalog'); paint(); };
      const save = async (e, st) => {
        try { e.status = (await api.put(`/api/admin/catalog/${e.id}`, st)).status; toast(`${e.name}: ${(STATES.find((x) => x[0] === e.status.state) || STATES[0])[1]}. Open pages pick it up in a few seconds.`, 'good'); paint(); }
        catch (err) { toast(err.message, 'bad'); paint(); }
      };
      const card = (e) => {
        const st = { ...e.status };
        const state = el('select', { 'aria-label': `Status of ${e.name}` }, STATES.map(([k, label]) => el('option', { value: k, selected: st.state === k }, label)));
        state.onchange = () => save(e, { ...st, state: state.value });
        const look = el('select', { 'aria-label': 'How it looks' }, LOOKS.map(([k, label]) => el('option', { value: k, selected: (st.look || 'auto') === k }, label)));
        look.onchange = () => save(e, { ...st, look: look.value });
        const words = el('input', { type: 'text', maxlength: 40, value: st.soon || 'Coming soon', 'aria-label': 'Words to show' });
        words.onchange = () => save(e, { ...st, soon: words.value.trim() || 'Coming soon' });
        const held = st.state === 'soon' || st.state === 'off';
        return el(`div.nf-card.s-${st.state}`, {},
          el('div.nf-main', {},
            el('div.nf-title', {}, el('b', { text: e.name }), el('span.nf-kind', { text: KIND[e.kind] || 'Feature' }), e.isNew ? el('span.nf-new', {}, 'New') : null, e.pinned ? el('span.nf-kind', {}, 'From All features') : null),
            el('p.nf-about', { text: e.about || '' }),
            el('ul.nf-parts', {}, e.parts.map((p) => el('li', { text: p.name || p.sel }))),
            e.added ? el('small.nf-when', { text: `Added ${new Date(`${e.added}T12:00:00`).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}` }) : null),
          el('div.nf-side', {},
            el('label.field', {}, el('span', {}, 'Status'), state),
            held ? el('label.field', {}, el('span', {}, 'Look'), look) : null,
            st.state === 'soon' ? el('label.field', {}, el('span', {}, 'Words'), words) : null,
            el('button.btn', { type: 'button', onclick: () => preview(e, st) }, 'Preview'),
            el('button.btn-quiet', { type: 'button', title: 'Take it off this list', onclick: async () => {
              if (st.state !== 'on' && !(await confirmBox({ title: `Dismiss ${e.name}?`, body: 'It comes off this list and goes back to Normal, so nothing stays held back out of sight. You can bring it back from Dismissed, or from All features.', confirmLabel: 'Dismiss' }))) return;
              try { await api.post(`/api/admin/catalog/${e.id}/dismiss`); await reload(); toast(`${e.name} dismissed.`, 'good'); } catch (err) { toast(err.message, 'bad'); }
            } }, 'Dismiss')));
      };
      const paint = () => {
        const held = data.entries.filter((e) => e.status.state !== 'on'), rest = data.entries.filter((e) => e.status.state === 'on');
        fill(list,
          held.length ? el('h3.nf-head', {}, `Held back — ${held.length}`) : null, held.map(card),
          rest.length ? el('h3.nf-head', {}, `Normal — ${rest.length}`) : null, rest.map(card),
          !data.entries.length ? el('div.empty', {}, 'Nothing on the list. Updates add their new things here; anything you change in All features shows here too.') : null,
          (data.dismissed || []).length ? el('details.nf-dismissed', {},
            el('summary', {}, `Dismissed — ${data.dismissed.length}`),
            data.dismissed.map((e) => el('div.nf-gone', {}, el('span', {}, el('b', { text: e.name }), el('small', { text: ` · ${KIND[e.kind] || 'Feature'}` })),
              el('button.btn-sm', { type: 'button', onclick: async () => { try { await api.post(`/api/admin/catalog/${e.id}/restore`); await reload(); } catch (err) { toast(err.message, 'bad'); } } }, 'Put back')))) : null);
      };
      fill(host,
        Staff.header('New features', 'What the updates added. Hold any of them back as Coming soon, Disabled or Hidden, and set it to Normal when it is ready.'),
        el('div.view-body', {},
          el('p.hintline', {}, 'When you install an update, the new things in it are offered as a checklist: tick the ones to start as Coming soon. For anything more exact — only some people, a different part — use Features.'),
          list));
      paint();
    },
  });
})();
