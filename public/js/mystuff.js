/* My Stuff: everything of a person's own, in one place, instead of a tab
   each along the top bar (which was running out of room). Planner, grades,
   flashcards, and the focus timer with its checklist. Each tile says a little
   about what is in it. An account's things are on the account; a guest's are
   in this browser. */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  const name = W('nav.mystuff', 'My Stuff');
  document.title = `${name} · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/my-stuff', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);
  const account = !!(cfg.user && cfg.user.studentId && !cfg.user.preview);
  fill($('#head'), el('h1', {}, name), el('p', {}, 'Your own things, kept on your account and readable only by you.'));

  /* Which tiles show: the tab rules can hide one for everybody or for some people (Staff → Tabs). */
  const hidden = new Set(cfg.hiddenTabs || []);
  const TILES = [
    ['/planner', 'calendar', 'Planner', 'Assignments, tests and projects, with when each is due.'],
    ['/grades', 'steps', 'Grades', 'Your classes, scores and GPA.'],
    ['/flashcards', 'cards', 'Flashcards', 'Make sets of cards and go over them.'],
    ['/focus', 'timer', 'Focus', 'A focus timer and a checklist to get work done.'],
    ['/attendance', 'check', 'Attendance', 'Count your Present, Tardy and Absent, block by block.'],
  ].filter(([href]) => !hidden.has(href));

  /* Things made in this browser before My Stuff needed an account (flashcards, the
     checklist, attendance) move onto the account, once; nothing already on it is replaced. */
  if (account) {
    for (const [kind, key] of [['flash', 'bell.mine.flash'], ['todo', 'bell.mine.todo'], ['attend', 'bell.mine.attend']]) {
      let mine = []; try { const v = JSON.parse(Store.get(key, '') || '[]'); mine = Array.isArray(v) ? v : []; } catch { mine = []; }
      if (!mine.length) continue;
      try {
        const have = new Set((await api.get(`/api/mine/${kind}`)).items.map((x) => x.id));
        for (const it of mine) if (it && it.id && !have.has(it.id)) await api.put(`/api/mine/${kind}/${it.id}`, { data: it.data });
        Store.del(key);
      } catch { /* kept in the browser; tried again next time */ }
    }
  }
  const summary = {};
  const tile = ([href, icon, title, about]) => el('a.bp-tile', { href },
    el('span.bp-ic', { 'aria-hidden': 'true' }, Icon(icon)),
    el('span.bp-text', {}, el('b', { text: title }), el('small', { text: about }),
      summary[href] ? el('span.bp-sum', { text: summary[href] }) : null));
  const paint = () => fill($('#list'), el('div.bp-grid', {}, TILES.map(tile)));
  paint();

  /* A line about what is inside each, filled in as it arrives. */
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const local = (k, d) => { try { const v = JSON.parse(Store.get(k, '') || 'null'); return v == null ? d : v; } catch { return d; } };
  try {
    const items = account ? (await api.get('/api/planner')).items : local('bell.planner.local', []);
    const open = items.filter((i) => !i.done), soon = Date.now() + 7 * 864e5;
    const late = open.filter((i) => new Date(i.dueAt).getTime() < Date.now()).length;
    const week = open.filter((i) => { const t = new Date(i.dueAt).getTime(); return t >= Date.now() && t <= soon; }).length;
    summary['/planner'] = open.length ? [late ? `${late} overdue` : null, week ? `${week} due this week` : null].filter(Boolean).join(' · ') || plural(open.length, 'thing') + ' to do' : 'Nothing to do';
  } catch { /* locked or offline: no line */ }
  try {
    const sets = account ? (await api.get('/api/mine/flash')).items : local('bell.mine.flash', []);
    summary['/flashcards'] = sets.length ? `${plural(sets.length, 'set')} · ${plural(sets.reduce((a, x) => a + (((x.data || {}).cards) || []).length, 0), 'card')}` : 'No sets yet';
  } catch { /* fine */ }
  try {
    const todo = account ? ((await api.get('/api/mine/todo')).items.find((x) => x.id === 'main') || {}).data : (local('bell.mine.todo', []).find((x) => x.id === 'main') || {}).data;
    const list = (todo && todo.items) || [];
    const mins = Math.round((local('bell.focus.today', {})[new Date().toDateString()] || 0) / 60);
    summary['/focus'] = [mins ? `${mins} min focused today` : null, list.length ? `${list.filter((x) => !x.done).length} of ${list.length} left on your list` : null].filter(Boolean).join(' · ') || 'Start a focus session';
  } catch { /* fine */ }
  try {
    const list = account ? (await api.get('/api/mine/attend')).items : local('bell.mine.attend', []);
    const c = { P: 0, T: 0, A: 0 };
    for (const it of list) for (const day of Object.values((it.data && it.data.days) || {})) for (const v of Object.values(day)) if (c[v] !== undefined) c[v] += 1;
    summary['/attendance'] = c.P + c.T + c.A ? `${c.P} present · ${c.T} tardy · ${c.A} absent` : 'Nothing marked yet';
  } catch { /* fine */ }
  paint();
  Chrome.refreshPips(cfg.user, cfg.site);
})();
