/* Attendance: a student's own count of Present, Tardy and Absent, block by
   block. Pick a day on the calendar (it opens on today); that day's blocks
   are listed, each with P, T and A to press. Totals at the top, and by class
   underneath. A block the student named shows under their name for it.
   An account's marks are kept on the account, encrypted like grades and the
   planner; a guest's stay in this browser.

   Kept as one small document per month: { days: { 'YYYY-MM-DD': { <block short>: 'P' | 'T' | 'A' } } } */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  document.title = `Attendance · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/my-stuff', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);
  const account = !!(cfg.user && cfg.user.studentId && !cfg.user.preview);

  const MARKS = [['P', 'Present'], ['T', 'Tardy'], ['A', 'Absent']];
  const LOCAL = 'bell.mine.attend';
  const readLocal = () => { try { const v = JSON.parse(Store.get(LOCAL, '') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const store = account ? {
    list: async () => (await api.get('/api/mine/attend')).items,
    save: async (id, data) => api.put(`/api/mine/attend/${id}`, { data }),
  } : {
    list: async () => readLocal(),
    save: async (id, data) => { const all = readLocal().filter((x) => x.id !== id); all.unshift({ id, data }); Store.set(LOCAL, JSON.stringify(all)); },
  };

  /* Every month's marks, by month ('YYYY-MM'). */
  const months = new Map();
  try { for (const it of await store.list()) months.set(it.id, (it.data && it.data.days) || {}); } catch (err) { toast(err.message || 'Could not load your attendance.', 'bad'); }
  const keyOf = (d) => Sched.dateKey(d), monthOf = (key) => key.slice(0, 7);
  const marksOn = (key) => (months.get(monthOf(key)) || {})[key] || {};
  const saving = new Map();
  function setMark(key, short, mark) {
    const m = monthOf(key);
    const days = months.get(m) || {};
    const day = { ...(days[key] || {}) };
    if (mark) day[short] = mark; else delete day[short];
    if (Object.keys(day).length) days[key] = day; else delete days[key];
    months.set(m, days);
    /* Saved a moment later, so three quick presses are one save. */
    clearTimeout(saving.get(m));
    saving.set(m, setTimeout(() => { store.save(m, { days: months.get(m) || {} }).catch((err) => toast(err.message || 'Could not save that.', 'bad')); }, 350));
  }

  /* A block's name: the student's own for it, else the schedule's. */
  const mine = () => { try { return JSON.parse(Store.get('bell.classes', '') || '{}') || {}; } catch { return {}; } };
  const usual = new Map();
  for (const t of (cfg.templates || [])) for (const s of (t.segments || [])) if (s.short && !usual.has(String(s.short))) usual.set(String(s.short), s.name);
  const nameOf = (short) => mine()[short] || usual.get(String(short)) || `Block ${short}`;
  const wave = () => Store.get('bell.wave', 'A') || 'A';
  /* The blocks to mark on a day: its classes (not lunch, not passing). */
  const blocksOn = (d) => {
    const day = Sched.buildDay(cfg, new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12), wave());
    if (!day.hasSchool) return { day, blocks: [] };
    const can = (s) => (Array.isArray(cfg.nameable) ? cfg.nameable.includes(s.short) : s.kind === 'class');
    return { day, blocks: day.classes.filter((s) => s.short && can(s)) };
  };

  const today = new Date();
  let picked = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let shown = new Date(picked.getFullYear(), picked.getMonth(), 1);

  const totalsBox = el('section.panel.at-totals'), calBox = el('section.panel.at-cal'), dayBox = el('section.panel.at-day'), classBox = el('section.panel.at-classes');

  function count(filter) {
    const out = { P: 0, T: 0, A: 0 };
    for (const [m, days] of months) for (const [key, day] of Object.entries(days)) { if (filter && !filter(key, m)) continue; for (const v of Object.values(day)) if (out[v] !== undefined) out[v] += 1; }
    return out;
  }
  function paintTotals() {
    const all = count(), thisMonth = count((key) => monthOf(key) === monthOf(keyOf(today)));
    const marked = all.P + all.T + all.A;
    fill(totalsBox,
      el('div.at-counts', {}, MARKS.map(([k, label]) => el(`div.at-count.m-${k}`, {}, el('b', { text: String(all[k]) }), el('span', { text: label }), el('small', { text: `${thisMonth[k]} this month` })))),
      el('p.at-line', { text: marked ? `${marked} ${marked === 1 ? 'block' : 'blocks'} marked · present ${Math.round((all.P / marked) * 100)}% of the time` : 'Nothing marked yet. Press P, T or A next to a block below.' }));
  }
  function paintClasses() {
    const by = new Map();
    for (const days of months.values()) for (const day of Object.values(days)) for (const [short, v] of Object.entries(day)) { const c = by.get(short) || { P: 0, T: 0, A: 0 }; if (c[v] !== undefined) c[v] += 1; by.set(short, c); }
    const rows = Array.from(by.entries()).sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }));
    classBox.hidden = !rows.length;
    fill(classBox, el('h2', {}, 'By class'),
      el('table.at-table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Class'), MARKS.map(([k, label]) => el(`th.m-${k}`, { title: label, text: label })))),
        el('tbody', {}, rows.map(([short, c]) => el('tr', {}, el('th', { scope: 'row', text: nameOf(short) }), MARKS.map(([k]) => el('td', { text: String(c[k]) })))))));
  }
  function paintCal() {
    const y = shown.getFullYear(), m = shown.getMonth();
    const first = new Date(y, m, 1), startCol = first.getDay(), n = new Date(y, m + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startCol; i++) cells.push(el('span.at-cell.blank'));
    for (let d = 1; d <= n; d++) {
      const date = new Date(y, m, d), key = keyOf(date), marks = Object.values(marksOn(key));
      const has = (k) => marks.includes(k);
      let school = true; try { school = Sched.buildDay(cfg, new Date(y, m, d, 12), 'A').hasSchool; } catch { /* no schedule */ }
      cells.push(el(`button.at-cell${key === keyOf(picked) ? '.on' : ''}${key === keyOf(today) ? '.today' : ''}${school ? '' : '.off'}`, { type: 'button', 'aria-pressed': key === keyOf(picked) ? 'true' : 'false', 'aria-label': `${date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}${marks.length ? `, ${marks.length} marked` : ''}${school ? '' : ', no school'}`,
        onclick: () => { picked = date; paintCal(); paintDay(); } },
        el('span', { text: String(d) }),
        marks.length ? el('i.at-dots', {}, MARKS.filter(([k]) => has(k)).map(([k]) => el(`i.m-${k}`))) : null));
    }
    fill(calBox,
      el('div.pc-head', {},
        el('button.btn-sm', { type: 'button', 'aria-label': 'Previous month', onclick: () => { shown = new Date(y, m - 1, 1); paintCal(); } }, '‹'),
        el('b', { text: shown.toLocaleDateString([], { month: 'long', year: 'numeric' }) }),
        el('button.btn-sm.pc-now', { type: 'button', onclick: () => { picked = new Date(today.getFullYear(), today.getMonth(), today.getDate()); shown = new Date(picked.getFullYear(), picked.getMonth(), 1); paintCal(); paintDay(); } }, 'Today'),
        el('button.btn-sm', { type: 'button', 'aria-label': 'Next month', onclick: () => { shown = new Date(y, m + 1, 1); paintCal(); } }, '›')),
      el('div.at-week', {}, ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w) => el('span', { text: w }))),
      el('div.at-grid', {}, cells));
  }
  function paintDay() {
    const key = keyOf(picked), { day, blocks } = blocksOn(picked), marks = marksOn(key);
    const isToday = key === keyOf(today);
    const head = el('div.at-dayhead', {},
      el('h2', { text: `${isToday ? 'Today · ' : ''}${picked.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}` }),
      day.hasSchool ? el('span.at-type', { text: day.template.name }) : null);
    if (!blocks.length) return fill(dayBox, head, el('p.at-none', { text: day.hasSchool ? 'There are no class blocks on this day.' : 'No school on this day.' }));
    const all = (mark) => el('button.btn-quiet.btn-sm', { type: 'button', onclick: () => { for (const b of blocks) setMark(key, String(b.short), mark); repaint(); } }, mark ? 'All present' : 'Clear the day');
    fill(dayBox, head,
      el('div.at-list', {}, blocks.map((b) => {
        const short = String(b.short), now = marks[short] || '';
        return el('div.at-row', {},
          el('div.at-what', {}, el('b', { text: b.name }), el('small', { text: `${b.block && b.block !== b.name ? `${b.block} · ` : ''}${Sched.clock(b.startsAt)} – ${Sched.clock(b.endsAt)}` })),
          el('div.at-marks', { role: 'group', 'aria-label': `${b.name}: present, tardy or absent` }, MARKS.map(([k, label]) =>
            el(`button.at-mark.m-${k}`, { type: 'button', 'aria-pressed': now === k ? 'true' : 'false', title: label, 'aria-label': label, onclick: () => { setMark(key, short, now === k ? '' : k); repaint(); } }, k))));
      })),
      el('div.at-dayfoot', {}, all('P'), Object.keys(marks).length ? all('') : null));
  }
  const repaint = () => { paintTotals(); paintCal(); paintDay(); paintClasses(); };

  fill($('#head'), el('a.bp-back', { href: '/my-stuff' }, '← My Stuff'), el('h1', {}, 'Attendance'),
    el('p', {}, 'Your own count, kept on your account and readable only by you.'));
  fill($('#list'), totalsBox, el('div.at-wrap', {}, calBox, dayBox), classBox);
  repaint();
  Chrome.refreshPips(cfg.user, cfg.site);
})();
