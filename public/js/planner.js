/* My Planner: a student's own list of assignments, tests, quizzes and
   projects, each with when it is due.

   An item can be due at the start or the end of one of their classes on that
   day: the time is read off the same bell schedule the countdown uses, so it
   lines up with the timer. Each item counts down to its due time, turns red
   when it is overdue (missing), and can remind them before it is due. Ticking
   one off moves it to Done; it can be edited or deleted at any time.

   Only this account can see its planner. */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  /* Where the planner is kept. With an account, on the account (every device,
     with reminders). Without one, in this browser only: a guest has a planner
     too, it just stays on this phone or computer. Signing in later moves it
     onto the account. */
  const account = !!(cfg.user && cfg.user.studentId && !cfg.user.preview);
  const LOCAL = 'bell.planner.local';
  const readLocal = () => { try { const v = JSON.parse(Store.get(LOCAL, '[]') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const writeLocal = (list) => Store.set(LOCAL, JSON.stringify(list));
  const KINDS = [['assignment', 'Assignment'], ['homework', 'Homework'], ['test', 'Test'], ['quiz', 'Quiz'], ['exam', 'Exam'], ['final', 'Final Exam'], ['project', 'Project'], ['essay', 'Essay'], ['lab', 'Lab'], ['presentation', 'Presentation'], ['reading', 'Reading'], ['other', 'Other']];
  const OWN_KIND = /^c-[a-z0-9]{4,12}$/, MAX_TYPES = 30, TYPE_LEN = 24;
  const kindOk = (k) => KINDS.some(([v]) => v === k) || OWN_KIND.test(String(k || ''));
  /* Types the student made themselves. An item keeps only the type's id; the
     names are kept with the account (encrypted, like the titles) or, for a
     guest, in this browser. */
  const TYPES_LOCAL = 'bell.planner.types';
  const cleanTypes = (v) => { const seen = new Set(); return (Array.isArray(v) ? v : []).filter((t) => t && OWN_KIND.test(String(t.id)) && String(t.name || '').trim() && !seen.has(t.id) && seen.add(t.id)).map((t) => ({ id: t.id, name: String(t.name).trim().slice(0, TYPE_LEN) })).slice(0, MAX_TYPES); };
  const localTypes = () => { try { return cleanTypes(JSON.parse(Store.get(TYPES_LOCAL, '[]') || '[]')); } catch { return []; } };
  /* The order the student put the types in (the tabs in Missing), kept beside the types. */
  const ORDER_LOCAL = 'bell.planner.typeorder';
  const cleanOrder = (v) => [...new Set((Array.isArray(v) ? v : []).map(String).filter((k) => /^[a-z0-9-]{1,20}$/.test(k)))].slice(0, 80);
  let typeOrder = [];
  const typeStore = account ? {
    get: async () => { const data = ((await api.get('/api/mine/plantypes')).items.find((x) => x.id === 'main') || {}).data || {}; typeOrder = cleanOrder(data.order); return cleanTypes(data.types); },
    put: async (list) => api.put('/api/mine/plantypes/main', { data: { types: list, order: typeOrder } }),
  } : {
    get: async () => { try { typeOrder = cleanOrder(JSON.parse(Store.get(ORDER_LOCAL, '[]') || '[]')); } catch { typeOrder = []; } return localTypes(); },
    put: async (list) => { Store.set(TYPES_LOCAL, JSON.stringify(list)); Store.set(ORDER_LOCAL, JSON.stringify(typeOrder)); },
  };
  let ownTypes = [];
  const ptsIn = (v) => { if (v === undefined || v === null || String(v).trim() === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n * 100) / 100 : null; };
  const localItem = (b, old = {}) => ({ id: old.id || Date.now() + Math.floor(Math.random() * 1000), title: String(b.title || '').trim().slice(0, 120), kind: kindOk(b.kind) ? b.kind : 'assignment',
    block: String(b.block || '').slice(0, 12), dueAt: b.dueAt, points: ptsIn(b.points), earned: ptsIn(b.points) === null ? null : ptsIn(b.earned), remind: 0, notes: String(b.notes || '').slice(0, 1000), done: !!old.done, doneAt: old.doneAt || null, progress: old.progress || 0, createdAt: old.createdAt || new Date().toISOString() });
  /* The same rule as the server: 100% is finished, and finished is 100%. */
  const withProgress = (it, pct) => { const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0))); return { ...it, progress: p, done: p >= 100, doneAt: p >= 100 ? (it.done ? it.doneAt : new Date().toISOString()) : null }; };
  const store = account ? {
    list: async () => (await api.get('/api/planner')).items,
    add: async (b) => (await api.post('/api/planner', b)).item,
    edit: async (id, b) => (await api.put(`/api/planner/${id}`, b)).item,
    remove: async (id) => api.del(`/api/planner/${id}`),
  } : {
    list: async () => readLocal(),
    add: async (b) => { if (!String(b.title || '').trim()) throw new Error('Give it a name.'); const it = withProgress(localItem(b), b.progress || 0); writeLocal([...readLocal(), it]); return it; },
    edit: async (id, b) => {
      const all = readLocal(), old = all.find((x) => x.id === id);
      if (!old) throw new Error('That item is gone.');
      let it;
      if (b.title === undefined && b.points !== undefined && b.progress === undefined && b.done === undefined) it = { ...old, points: ptsIn(b.points), earned: ptsIn(b.points) === null ? null : ptsIn(b.earned) };
      else if (b.title === undefined && b.progress !== undefined) it = withProgress(old, b.progress);
      else if (b.title === undefined) it = withProgress(old, b.done ? 100 : ((old.progress || 0) >= 100 || old.done ? 0 : old.progress || 0));
      else { it = localItem(b, old); if (b.progress !== undefined) it = withProgress(it, b.progress); }
      writeLocal(all.map((x) => (x.id === id ? it : x)));
      return it;
    },
    remove: async (id) => writeLocal(readLocal().filter((x) => x.id !== id)),
  };
  /* Signed in, with a guest planner still in this browser: it moves onto the account, once. */
  if (account && localTypes().length) {
    try {
      const have = await typeStore.get(), ids = new Set(have.map((t) => t.id));
      const merged = cleanTypes([...have, ...localTypes().filter((t) => !ids.has(t.id))]);
      if (merged.length > have.length) await typeStore.put(merged);
      Store.del(TYPES_LOCAL);
    } catch { /* kept in the browser; tried again next time */ }
  }
  if (account && readLocal().length) {
    let moved = 0;
    for (const it of readLocal()) { try { const made = (await api.post('/api/planner', { title: it.title, kind: it.kind, block: it.block, dueAt: it.dueAt, remind: 0, notes: it.notes, points: it.points == null ? '' : it.points, earned: it.earned == null ? '' : it.earned })).item; if (it.done) await api.put(`/api/planner/${made.id}`, { done: true }); moved++; } catch { /* left behind */ } }
    if (moved) { Store.del(LOCAL); setTimeout(() => toast(`${moved} item${moved === 1 ? '' : 's'} from this browser moved to your account.`, 'good'), 600); }
  }
  document.title = `Planner · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/my-stuff', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);

  const REMIND = [[0, 'No reminder'], [1, 'When it is due'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [180, '3 hours before'], [1440, '1 day before'], [2880, '2 days before']];
  const kindName = (k) => { const own = ownTypes.find((t) => t.id === k); return own ? own.name : (KINDS.find(([v]) => v === k) || [, 'Other'])[1]; };
  const kindClass = (k) => (OWN_KIND.test(String(k)) ? 'own' : k);
  const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  /* -> the type with that name, made now if it is new. Throws with what is wrong. */
  async function makeType(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, TYPE_LEN);
    if (!name) throw new Error('Give the type a name.');
    const built = KINDS.find(([, l]) => sameName(l, name));
    if (built) return { id: built[0], name: built[1] };
    const have = ownTypes.find((t) => sameName(t.name, name));
    if (have) return have;
    if (ownTypes.length >= MAX_TYPES) throw new Error(`You can keep up to ${MAX_TYPES} of your own types. Remove one you no longer use first.`);
    const t = { id: `c-${Math.random().toString(36).slice(2, 10).padEnd(6, '0')}`, name };
    const next = [...ownTypes, t];
    await typeStore.put(next); ownTypes = next;
    return t;
  }
  /* Your own types: rename or remove. Removing one does not delete anything; what used it shows as Other. */
  function manageTypes(after) {
    const close = () => { back.remove(); if (after) after(); };
    const err = el('p.pl-err', { role: 'alert', hidden: true });
    const say = (m) => { err.textContent = m || ''; err.hidden = !m; };
    const rows = el('div.pl-types');
    const save = async (next) => { await typeStore.put(next); ownTypes = next; draw(); paint(); };
    const draw = () => fill(rows, ownTypes.length ? ownTypes.map((t) => {
      const n = items.filter((i) => i.kind === t.id).length;
      const name = el('input', { type: 'text', maxlength: TYPE_LEN, value: t.name, 'aria-label': `Name of the type ${t.name}`, autocomplete: 'off' });
      const rename = async () => {
        const v = name.value.replace(/\s+/g, ' ').trim();
        if (!v) { name.value = t.name; return; }
        if (v === t.name) return;
        if (KINDS.some(([, l]) => sameName(l, v)) || ownTypes.some((o) => o.id !== t.id && sameName(o.name, v))) { say(`There is already a type called ${v}.`); name.value = t.name; return; }
        say('');
        try { await save(ownTypes.map((o) => (o.id === t.id ? { ...o, name: v } : o))); toast('Renamed.', 'good'); } catch (ex) { say(ex.message); }
      };
      name.addEventListener('change', rename);
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } });
      return el('div.pl-type', {}, name, el('small', { text: n ? `${n} item${n === 1 ? '' : 's'}` : 'Not used' }),
        el('button.btn-sm.btn-danger', { type: 'button', 'aria-label': `Remove the type ${t.name}`, onclick: async () => {
          if (n && !confirm(`Remove the type "${t.name}"? The ${n} item${n === 1 ? '' : 's'} using it will stay in your planner and show as Other.`)) return;
          say('');
          try { await save(ownTypes.filter((o) => o.id !== t.id)); } catch (ex) { say(ex.message); }
        } }, 'Remove'));
    }) : el('p.pl-none', { text: 'You have not added any types of your own yet.' }));
    const add = el('input', { type: 'text', maxlength: TYPE_LEN, placeholder: 'e.g. Lab report', 'aria-label': 'Name of a new type', autocomplete: 'off' });
    const addForm = el('form.pl-typeadd', { onsubmit: async (e) => {
      e.preventDefault(); say('');
      if (!add.value.trim()) return say('Give the type a name.');
      const before = ownTypes.length;
      try { const t = await makeType(add.value); if (ownTypes.length === before) say(`There is already a type called ${t.name}.`); else { add.value = ''; draw(); } } catch (ex) { say(ex.message); }
    } }, add, el('button.btn-primary', { type: 'submit' }, 'Add type'));
    const back = el('div.modal-back.pl-typeback', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.pl-modal', { role: 'dialog', 'aria-label': 'Your types' },
        el('h3', {}, 'Your types'),
        el('p.pl-lead', { text: `Assignment, Homework, Test and the rest are always there. Add your own here, up to ${MAX_TYPES}. Only you can see them.` }),
        rows, addForm, err,
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: close }, 'Done'))));
    draw();
    document.body.append(back);
  }

  /* The classes: every block a student can name, with the name they gave it. */
  let mineNames = {};
  try { mineNames = JSON.parse(Store.get('bell.classes', '') || '{}') || {}; } catch { /* none */ }
  const blocks = [];
  for (const t of (cfg.templates || [])) for (const s of (t.segments || [])) {
    if ((Array.isArray(cfg.nameable) ? cfg.nameable.includes(s.short) : s.kind === 'class') && s.short && !blocks.some((b) => b.short === s.short)) blocks.push({ short: s.short, name: s.name });
  }
  blocks.sort((a, b) => String(a.short).localeCompare(String(b.short), undefined, { numeric: true }));
  const className = (short) => { if (!short) return ''; const b = blocks.find((x) => x.short === short); return mineNames[short] || (b ? b.name : `Block ${short}`); };

  /* When a class starts or ends on a given day, by the bell schedule. */
  function classTime(dateStr, short, edge) {
    if (!dateStr || !short) return null;
    const [y, m, d] = dateStr.split('-').map(Number);
    const day = Sched.buildDay(cfg, new Date(y, m - 1, d, 12), Store.get('bell.wave', 'A') || 'A');
    if (!day.hasSchool) return { none: true };
    const parts = day.classes.filter((c) => String(c.short) === String(short));
    if (!parts.length) return { notThat: true, type: day.template.name };
    const at = edge === 'end' ? parts[parts.length - 1].endsAt : parts[0].startsAt;
    return { time: `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` };
  }

  fill($('#head'),
    el('a.bp-back', { href: '/my-stuff' }, `← ${W('nav.mystuff', 'My Stuff')}`),
    el('div.pl-head', {},
      el('div', {}, el('h1', {}, 'My Planner'), el('p', {}, 'Your assignments, tests and due dates. Only you can see them.'),
        account ? null : el('p.pl-guest', {}, el('a', { href: '/signin?next=%2Fplanner' }, 'Sign in'), ' to keep it on every device and get reminders. What you add here comes with you.')),
      el('button.btn-primary.pl-add', { type: 'button', onclick: () => edit(null) }, Icon('plus'), el('span', {}, 'Add'))));

  const list = $('#list');
  /* The Planner opens on its calendar every time; the lists are a tab away. */
  let items = [], show = 'calendar';
  let order = Store.get('bell.planner.sort', 'first') === 'date' ? 'date' : 'first';
  document.querySelector('main').classList.add('pl-wide');
  /* Missing: how it is ordered, and which type's tab is open. */
  const MISS_SORTS = [['first', 'Most points first', 'More points still to earn come first. With the same points, the one missing the longest.'], ['old', 'Longest missing first', ''], ['new', 'Newest first', '']];
  let missSort = MISS_SORTS.some(([id]) => id === Store.get('bell.planner.missort', 'first')) ? Store.get('bell.planner.missort', 'first') : 'first';
  let missType = 'all';
  /* The type something counts under: its own, or Other when that type was removed. */
  const kindKey = (it) => (KINDS.some(([v]) => v === it.kind) || ownTypes.some((t) => t.id === it.kind) ? it.kind : 'other');
  /* Every type, in the student's order. One they have not placed yet (a type just added) goes in at the end, before Other. */
  function orderedKinds() {
    const usual = [...KINDS.filter(([v]) => v !== 'other').map(([v]) => v), ...ownTypes.map((t) => t.id), 'other'];
    const placed = typeOrder.filter((k) => usual.includes(k)), rest = usual.filter((k) => !placed.includes(k));
    if (!placed.length) return usual;
    const tail = placed[placed.length - 1] === 'other' && rest.length ? [placed.pop()] : [];
    return [...placed, ...rest.filter((k) => k !== 'other' || !tail.length), ...tail];
  }
  async function saveOrder(next) {
    const before = typeOrder; typeOrder = next; paint();
    try { await typeStore.put(ownTypes); } catch (err) { typeOrder = before; paint(); toast(err.message, 'bad'); }
  }
  function sortMissing(list) {
    const left = (it) => (hasPts(it) ? it.points * (1 - pctOf(it) / 100) : -1);
    const due = (it) => new Date(it.dueAt).getTime();
    return [...list].sort(missSort === 'new' ? (a, b) => due(b) - due(a) : missSort === 'old' ? (a, b) => due(a) - due(b) : (a, b) => left(b) - left(a) || due(a) - due(b));
  }
  /* Move the tabs: up and down buttons here, or drag a tab along the row. */
  function arrangeTypes() {
    const rows = el('div.pl-types');
    const close = () => back.remove();
    const draw = () => { const ks = orderedKinds(); fill(rows, ks.map((k, i) => el('div.pl-type.pl-move', {},
      el('b', { text: kindName(k) }),
      el('button.btn-sm', { type: 'button', disabled: i === 0, 'aria-label': `Move ${kindName(k)} up`, onclick: () => move(k, -1) }, 'Up'),
      el('button.btn-sm', { type: 'button', disabled: i === ks.length - 1, 'aria-label': `Move ${kindName(k)} down`, onclick: () => move(k, 1) }, 'Down')))); };
    const move = async (k, by) => { const ks = orderedKinds(), i = ks.indexOf(k), j = i + by; if (j < 0 || j >= ks.length) return; [ks[i], ks[j]] = [ks[j], ks[i]]; await saveOrder(ks); draw(); };
    const back = el('div.modal-back.pl-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.pl-modal', { role: 'dialog', 'aria-label': 'Rearrange the types' },
        el('h3', {}, 'Rearrange the types'),
        el('p.pl-lead', { text: 'The tabs in Missing follow this order. A type you add later goes in at the end; move it wherever you like. On a computer you can also drag a tab along the row.' }),
        rows,
        el('div.modal-actions', {},
          typeOrder.length ? el('button.btn-quiet', { type: 'button', onclick: async () => { await saveOrder([]); draw(); } }, 'Back to the usual order') : null,
          el('button.btn-primary', { type: 'button', onclick: close }, 'Done'))));
    draw(); document.body.append(back);
  }

  /* --------------------------------- points --------------------------------- */
  const num = (n) => String(Math.round(n * 100) / 100);
  const hasPts = (it) => typeof it.points === 'number';
  function ptsLabel(it) {
    if (!hasPts(it)) return '';
    if (typeof it.earned !== 'number') return `${num(it.points)} point${it.points === 1 ? '' : 's'}`;
    return `${num(it.earned)} / ${num(it.points)} points${it.points > 0 ? ` (${Math.round((it.earned / it.points) * 100)}%)` : ''}`;
  }
  /* What to do first. Anything due within a day is at the top. After that: the
     points still to be earned, over the days left to earn them, so more points
     and a closer due date both move something up and work already done moves
     it down. Something with no points counts as a middling one of this
     planner's (10 if nothing has points). */
  function doFirst(list) {
    const worth = items.filter((i) => hasPts(i) && i.points > 0).map((i) => i.points);
    worth.sort((a, b) => a - b);
    const usual = worth.length ? worth[Math.floor((worth.length - 1) / 2)] : 10;
    const days = (it) => (new Date(it.dueAt) - Date.now()) / 864e5;
    const score = (it) => ((hasPts(it) ? it.points : usual) * (1 - pctOf(it) / 100)) / Math.max(days(it), 0.25);
    const soon = (it) => (days(it) <= 1 ? 1 : 0);
    return [...list].sort((a, b) => soon(b) - soon(a) || score(b) - score(a) || new Date(a.dueAt) - new Date(b.dueAt));
  }

  /* --------------------------------- status --------------------------------- */
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  function status(it) {
    if (it.done) return 'done';
    const due = new Date(it.dueAt), now = new Date();
    if (due < now) return 'overdue';
    if (startOfDay(due).getTime() === startOfDay(now).getTime()) return 'today';
    return 'upcoming';
  }
  function dueLabel(it) {
    const due = new Date(it.dueAt), now = new Date();
    const day = Math.round((startOfDay(due) - startOfDay(now)) / 864e5);
    const clockTxt = Sched.clock(due);
    const dayTxt = day === 0 ? 'Today' : day === 1 ? 'Tomorrow' : day === -1 ? 'Yesterday' : due.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return `${dayTxt} at ${clockTxt}`;
  }
  function leftLabel(it) {
    const ms = new Date(it.dueAt) - Date.now(), abs = Math.abs(ms), min = Math.round(abs / 60000);
    const span = min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim() : `${Math.round(min / 1440)} day${Math.round(min / 1440) === 1 ? '' : 's'}`;
    return ms >= 0 ? `in ${span}` : `${span} overdue`;
  }

  /* -------------------------------- progress -------------------------------- */
  const pctOf = (it) => (it.done ? 100 : Math.max(0, Math.min(99, it.progress || 0)));
  /* A slider from 0 to 100% in steps of 5. Sliding shows the number as it
     moves; letting go saves it. At 100% the item is finished; if it is past
     due and not at 100% it shows as missing. */
  function slider(it, { onSaved } = {}) {
    const out = el('output.pl-pct', { text: `${pctOf(it)}%` });
    const bar = el('input.pl-range', { type: 'range', min: 0, max: 100, step: 5, value: pctOf(it), 'aria-label': `How much of ${it.title} is done`,
      style: { '--pct': `${pctOf(it)}%` },
      oninput: (e) => { out.textContent = `${e.target.value}%`; e.target.style.setProperty('--pct', `${e.target.value}%`); },
      onchange: (e) => setProgress(it, Number(e.target.value), onSaved) });
    return el('div.pl-progress', {}, bar, out);
  }
  async function setProgress(it, pct, onSaved) {
    try {
      const item = await store.edit(it.id, { progress: pct });
      const finished = item.done && !it.done;
      items = items.map((x) => (x.id === it.id ? item : x)); paint();
      if (finished) { toast('100% — finished.', 'good'); askPoints(item); }
      if (onSaved) onSaved(item);
    } catch (err) { toast(err.message, 'bad'); paint(); }
  }

  /* ---------------------------------- list ---------------------------------- */
  function card(it, rank) {
    const st = status(it);
    return el(`article.pl-item.${st}`, { dataset: { id: it.id, item: it.id } },
      typeof rank === 'number' ? el('span.pl-rank', { 'aria-label': `Number ${rank}`, text: String(rank) }) : null,
      el('label.pl-check', { title: it.done ? 'Mark as not done' : 'Mark as done' },
        el('input', { type: 'checkbox', checked: it.done, 'aria-label': it.done ? `Mark ${it.title} as not done` : `Mark ${it.title} as done`, onchange: (e) => setDone(it, e.target.checked) }),
        el('i', { 'aria-hidden': 'true' })),
      el('div.pl-main', {},
        el('div.pl-top', {},
          el('b.pl-title', { text: it.title }),
          el(`span.pl-kind.k-${kindClass(it.kind)}`, { text: kindName(it.kind) })),
        el('div.pl-meta', {},
          it.block ? el('span.pl-class', { text: className(it.block) }) : null,
          el('span', { text: dueLabel(it) }),
          hasPts(it) ? el('span.pl-pts', { text: ptsLabel(it) }) : null,
          !it.done ? el(`span.pl-left${st === 'overdue' ? '.late' : st === 'today' ? '.soon' : ''}`, { text: st === 'overdue' ? `Missing · ${leftLabel(it)}` : leftLabel(it) }) : el('span.pl-left.fin', { text: 'Finished' }),
          it.remind && !it.done ? el('span.pl-bell', { title: (REMIND.find(([v]) => v === it.remind) || [, ''])[1] }, Icon('bell')) : null),
        slider(it),
        it.notes ? el('p.pl-notes', { text: it.notes }) : null),
      el('div.pl-acts', {},
        el('button.btn-sm', { type: 'button', onclick: () => edit(it) }, 'Edit'),
        el('button.btn-sm.btn-danger', { type: 'button', onclick: () => remove(it) }, 'Delete')));
  }

  function paint() {
    const by = { upcoming: [], overdue: [], done: [] };
    for (const it of items) { const st = status(it); (st === 'done' ? by.done : st === 'overdue' ? by.overdue : by.upcoming).push(it); }
    by.upcoming.sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
    by.overdue = sortMissing(by.overdue);
    const missAll = by.overdue, kinds = orderedKinds();
    if (missType !== 'all' && !kinds.includes(missType)) missType = 'all';
    const missCount = (k) => missAll.filter((it) => kindKey(it) === k).length;
    const missShown = missType === 'all' ? missAll : missAll.filter((it) => kindKey(it) === missType);
    by.done.sort((a, b) => new Date(b.doneAt || b.dueAt) - new Date(a.doneAt || a.dueAt));
    const tabs = [['calendar', 'Calendar', null], ['upcoming', 'Upcoming', by.upcoming.length], ['overdue', 'Missing', by.overdue.length], ['done', 'Done', by.done.length], ['all', 'All', items.length]];
    const shown = show === 'all' ? [...by.overdue, ...by.upcoming, ...by.done] : show === 'overdue' ? missShown : by[show] || [];
    /* Upcoming in groups by day, so a week reads at a glance. */
    let body;
    if (show === 'calendar') body = month();
    else if (!shown.length) {
      body = el('div.panel', {}, el('div.empty', {}, show === 'overdue' ? (missType === 'all' ? 'Nothing missing.' : `Nothing missing in ${kindName(missType)}.`) : show === 'done' ? 'Nothing finished yet.' : items.length ? 'Nothing coming up.' : 'Nothing here yet. Press Add to put in an assignment or a test.'));
    } else if (show === 'upcoming' && order === 'first') {
      body = doFirst(shown).map((it, i) => card(it, i + 1));
    } else if (show === 'upcoming') {
      const groups = new Map();
      for (const it of shown) {
        const d = startOfDay(new Date(it.dueAt)), days = Math.round((d - startOfDay(new Date())) / 864e5);
        const key = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days < 7 ? d.toLocaleDateString([], { weekday: 'long' }) : d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(it);
      }
      body = Array.from(groups, ([day, list]) => el('section.pl-day', {}, el('h2', { text: day }), list.map((it) => card(it))));
    } else if (show === 'overdue' && missSort === 'first') body = shown.map((it, i) => card(it, i + 1));
    else body = shown.map((it) => card(it));
    const pickType = (k) => { missType = k; paint(); };
    const pickSort = (id) => { missSort = id; Store.set('bell.planner.missort', id); paint(); };
    /* The type tabs: every type, in the student's order. Dragging one along the row moves it. */
    let dragging = null;
    const typeTab = (k) => el('button', { type: 'button', role: 'tab', draggable: true, dataset: { kind: k }, 'aria-selected': missType === k ? 'true' : 'false', title: 'Drag to move',
      onclick: () => pickType(k),
      ondragstart: (e) => { dragging = k; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); } catch { /* fine */ } },
      ondragover: (e) => { if (dragging && dragging !== k) { e.preventDefault(); e.currentTarget.classList.add('over'); } },
      ondragleave: (e) => e.currentTarget.classList.remove('over'),
      ondragend: () => { dragging = null; },
      ondrop: (e) => { e.preventDefault(); const from = dragging; dragging = null; if (!from || from === k) return; const ks = orderedKinds().filter((x) => x !== from); ks.splice(ks.indexOf(k), 0, from); saveOrder(ks); },
    }, kindName(k), el('span.count', { text: String(missCount(k)) }));
    const missBar = show === 'overdue' ? el('div.pl-missbar', {},
      el('div.pl-typetabs', { role: 'tablist', 'aria-label': 'Missing, by type' },
        el('button', { type: 'button', role: 'tab', 'aria-selected': missType === 'all' ? 'true' : 'false', onclick: () => pickType('all') }, 'All', el('span.count', { text: String(missAll.length) })),
        kinds.map(typeTab)),
      el('div.pl-missrow', {},
        el('div.pl-seg', { role: 'group', 'aria-label': 'Order' }, MISS_SORTS.map(([id, label]) => el('button', { type: 'button', 'aria-pressed': missSort === id ? 'true' : 'false', onclick: () => pickSort(id) }, label))),
        el('button.btn-sm.pl-arrange', { type: 'button', onclick: arrangeTypes }, 'Rearrange tabs')),
      missSort === 'first' ? el('p.pl-sortnote', { text: MISS_SORTS[0][2] }) : null) : null;
    const sortBar = show === 'upcoming' && shown.length > 1 ? el('div.pl-sort', {},
      el('div.pl-seg', { role: 'group', 'aria-label': 'Order' }, [['first', 'What to do first'], ['date', 'By due date']].map(([id, label]) => el('button', { type: 'button', 'aria-pressed': order === id ? 'true' : 'false',
        onclick: () => { order = id; Store.set('bell.planner.sort', id); paint(); } }, label))),
      order === 'first' ? el('p', { text: 'Anything due within a day is at the top. After that, more points and a closer due date move something up, and work already done moves it down.' }) : null) : null;
    /* Missing, at the side: everything past due and not finished, in the order
       and under the type chosen. Only the types that have something missing get a tab here. */
    const SIDE_MAX = 6, missPts = missShown.filter(hasPts).reduce((a, it) => a + it.points, 0);
    const sideKinds = kinds.filter((k) => missCount(k) || k === missType);
    const side = el('aside.pl-side', { 'aria-label': 'Missing' },
      el('h2', {}, 'Missing', el('span.count', { text: String(by.overdue.length) })),
      by.overdue.length ? [
        el('div.pl-sidetabs', { role: 'tablist', 'aria-label': 'Missing, by type' },
          el('button', { type: 'button', role: 'tab', 'aria-selected': missType === 'all' ? 'true' : 'false', onclick: () => pickType('all') }, 'All', el('span.count', { text: String(missAll.length) })),
          sideKinds.map((k) => el('button', { type: 'button', role: 'tab', dataset: { kind: k }, 'aria-selected': missType === k ? 'true' : 'false', onclick: () => pickType(k) }, kindName(k), el('span.count', { text: String(missCount(k)) })))),
        el('label.pl-sidesort', {}, el('span', {}, 'Order'), el('select', { onchange: (e) => pickSort(e.target.value) }, MISS_SORTS.map(([id, label]) => el('option', { value: id, selected: missSort === id }, label)))),
        missPts ? el('p.pl-sidesum', { text: `${num(missPts)} point${missPts === 1 ? '' : 's'} not handed in yet` }) : null,
        missShown.length ? null : el('p.pl-sidenone', { text: `Nothing missing in ${kindName(missType)}.` }),
        missShown.slice(0, SIDE_MAX).map((it) => el('button.pl-miss', { type: 'button', dataset: { item: it.id }, title: 'Open', onclick: () => edit(it) },
          el('b', { text: it.title }),
          el('small', { text: [it.block ? className(it.block) : kindName(it.kind), leftLabel(it), hasPts(it) ? ptsLabel(it) : null].filter(Boolean).join(' · ') }))),
        missShown.length > SIDE_MAX ? el('button.btn-sm.pl-sidemore', { type: 'button', onclick: () => { show = 'overdue'; Store.set('bell.planner.show', show); paint(); } }, `Show all ${missShown.length}`) : null,
      ] : el('p.pl-sidenone', { text: 'Nothing missing.' }));
    fill(list, el(`div.pl-cols${show === 'overdue' ? '.on-missing' : ''}`, {}, el('div.pl-col', {},
      el('div.pl-tabs', { role: 'tablist', 'aria-label': 'Which items to show' }, tabs.map(([id, label, n]) => el('button', { type: 'button', role: 'tab', 'aria-selected': show === id ? 'true' : 'false',
        onclick: () => { show = id; Store.set('bell.planner.show', show); paint(); } }, label, n === null ? null : el('span.count', { text: String(n) })))),
      sortBar, missBar, body), side));
  }

  /* ------------------------------- the month -------------------------------
     One square a day. Each shows what is due that day (overdue in red, done
     struck through), and a thin bar in the color of that day's schedule, so
     school days and days off can be told apart. Tapping a day adds something
     due on it; tapping an item opens it. */
  let view = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
  function month() {
    const y = view.getFullYear(), m = view.getMonth();
    const first = new Date(y, m, 1), startPad = first.getDay(), days = new Date(y, m + 1, 0).getDate();
    const todayKey = startOfDay(new Date()).getTime();
    const pad = (n) => String(n).padStart(2, '0');
    const byDay = new Map();
    for (const it of items) {
      const k = startOfDay(new Date(it.dueAt)).getTime();
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(it);
    }
    const cells = [];
    for (let i = 0; i < startPad; i++) cells.push(el('div.pc-cell.pad', { 'aria-hidden': 'true' }));
    for (let d = 1; d <= days; d++) {
      const date = new Date(y, m, d), key = date.getTime();
      const due = (byDay.get(key) || []).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
      let school = null;
      try { const day = Sched.buildDay(cfg, new Date(y, m, d, 12), 'A'); school = day.hasSchool ? (day.template.color || 'var(--accent)') : null; } catch { /* no schedule */ }
      const dateStr = `${y}-${pad(m + 1)}-${pad(d)}`;
      cells.push(el(`div.pc-cell${key === todayKey ? '.today' : ''}${key < todayKey ? '.past' : ''}`, {
        role: 'button', tabindex: '0', 'aria-label': `${date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}${due.length ? `, ${due.length} due` : ''}. Add something due this day.`,
        onclick: (e) => { if (!e.target.closest('.pc-chip')) openDay(date, dateStr, due); },
        onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); openDay(date, dateStr, due); } },
      },
        el('span.pc-num', { text: String(d) }),
        school ? el('i.pc-school', { style: { background: school }, title: 'School day' }) : null,
        el('div.pc-chips', {}, due.slice(0, 3).map((it) => el(`button.pc-chip.${status(it)}`, { type: 'button', dataset: { item: it.id }, style: { '--pct': `${pctOf(it)}%` }, title: `${it.title} — ${Sched.clock(new Date(it.dueAt))} · ${it.done ? 'finished' : status(it) === 'overdue' ? `missing, ${pctOf(it)}% done` : `${pctOf(it)}% done`}`, onclick: () => edit(it) }, it.title)),
          due.length > 3 ? el('span.pc-more', { text: `+${due.length - 3} more` }) : null),
        due.length ? el('span.pc-dot', { text: String(due.length) }) : null));
    }
    return el('section.panel.pc', {},
      el('div.pc-head', {},
        el('button.btn-sm', { type: 'button', 'aria-label': 'Previous month', onclick: () => { view = new Date(y, m - 1, 1); paint(); } }, '‹'),
        el('b', { text: first.toLocaleDateString([], { month: 'long', year: 'numeric' }) }),
        el('button.btn-sm', { type: 'button', 'aria-label': 'Next month', onclick: () => { view = new Date(y, m + 1, 1); paint(); } }, '›'),
        el('button.btn-sm.pc-now', { type: 'button', onclick: () => { const n = new Date(); view = new Date(n.getFullYear(), n.getMonth(), 1); paint(); } }, 'Today')),
      el('div.pc-week', { 'aria-hidden': 'true' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((w) => el('span', { text: w }))),
      el('div.pc-grid', {}, cells),
      el('p.pc-tip', {}, 'Tap a day to add something due on it. Tap an item to edit it.'));
  }

  async function load() {
    try { items = await store.list(); try { ownTypes = await typeStore.get(); } catch { ownTypes = []; } paint(); }
    catch (err) { fill(list, el('div.notice.bad', { text: err.message })); }
  }

  async function setDone(it, done) {
    try { const item = await store.edit(it.id, { done }); items = items.map((x) => (x.id === it.id ? item : x)); paint(); if (done) { toast('Done.', 'good'); if (!it.done) askPoints(item); } }
    catch (err) { toast(err.message, 'bad'); paint(); }
  }
  /* Just finished: a small box for the points received. It can be skipped, and
     it is not shown for something that already has them. */
  function askPoints(it) {
    if (typeof it.earned === 'number' || document.querySelector('.pl-ptsback')) return;
    const got = el('input', { type: 'number', min: 0, max: 100000, step: 'any', inputmode: 'decimal', placeholder: 'e.g. 18', autocomplete: 'off', 'aria-label': 'Points received' });
    const total = el('input', { type: 'number', min: 0, max: 100000, step: 'any', inputmode: 'decimal', value: hasPts(it) ? it.points : '', placeholder: 'e.g. 20', autocomplete: 'off', 'aria-label': 'Total points' });
    const err = el('p.pl-err', { role: 'alert', hidden: true });
    const say = (m) => { err.textContent = m || ''; err.hidden = !m; };
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const save = el('button.btn-primary', { type: 'submit' }, 'Save points');
    const form = el('form.pl-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); say('');
      for (const [inp, word] of [[got, 'points received'], [total, 'total points']]) {
        const v = inp.value.trim();
        if ((v === '' && inp.validity && inp.validity.badInput) || (v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 100000))) { inp.focus(); return say(`The ${word} should be a number from 0 to 100,000.`); }
      }
      if (got.value.trim() === '') { got.focus(); return say('Put in the points you received, or press Skip.'); }
      if (got.value.trim() !== '' && total.value.trim() === '') { total.focus(); return say('Put in the total points too, so the points received mean something.'); }
      save.disabled = true;
      try {
        const item = await store.edit(it.id, { points: total.value.trim(), earned: got.value.trim() });
        items = items.map((x) => (x.id === it.id ? item : x)); close(); paint(); toast('Points saved.', 'good');
      } catch (ex) { save.disabled = false; say(ex.message); }
    } },
      el('h3', {}, 'Finished'),
      el('p.pl-lead', {}, el('b', { text: it.title }), ' is done. If you have it back, put in the points you received. You can also add them later with Edit.'),
      el('div.pl-two', {}, el('label.field', {}, el('span', {}, 'Points received'), got), el('label.field', {}, el('span', {}, 'Total points'), total)),
      err,
      el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Skip'), save));
    const back = el('div.modal-back.pl-back.pl-ptsback', { onclick: (e) => { if (e.target === back) close(); } }, el('div.modal.pl-modal.pl-ptsbox', { role: 'dialog', 'aria-label': 'Points received' }, form));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    if (!isTouch()) setTimeout(() => got.focus(), 30);
  }
  /* What can be done with one item: the same everywhere -- a tap on it in the
     calendar, a right-click (or a long press) on it in the calendar, the
     lists or a day's list. */
  function options(it) {
    return [
      it.done ? { label: 'Mark as Not Done', onClick: () => setDone(it, false) } : { label: 'Mark as Done', onClick: () => setDone(it, true) },
      { label: 'Edit', onClick: () => edit(it) },
      'sep',
      { label: 'Delete', danger: true, onClick: () => remove(it) },
    ];
  }
  const itemOf = (node) => { const n = node && node.closest('[data-item]'); return n ? items.find((x) => String(x.id) === n.dataset.item) : null; };
  Menu.onContext((target) => { const it = itemOf(target); return it ? options(it) : null; });

  async function remove(it) {
    if (!(await confirmBox({ title: `Delete “${it.title}”?`, body: 'It is removed from your planner for good.', confirmLabel: 'Delete', danger: true }))) return;
    try { await store.remove(it.id); items = items.filter((x) => x.id !== it.id); paint(); } catch (err) { toast(err.message, 'bad'); }
  }

  /* ------------------------------- add / edit ------------------------------- */
  /* A day with something due: what is due, each to open, and Add. An empty
     day goes straight to Add. (On a phone the squares only show a number, so
     this is how a day is read there.) */
  function openDay(date, dateStr, due) {
    if (!due.length) return edit(null, dateStr);
    document.querySelectorAll('.pl-back').forEach((n) => n.remove());
    const label = date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    const close = () => back.remove();
    const back = el('div.modal-back.pl-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.pl-modal.pl-daysheet', { role: 'dialog', 'aria-label': label },
        el('h3', { text: label }),
        el('div.pl-dayitems', {}, due.map((it) => el(`div.pl-dayrow.${status(it)}`, { dataset: { item: it.id } },
          el('label.pl-check', { title: it.done ? 'Mark as not done' : 'Mark as done' },
            el('input', { type: 'checkbox', checked: it.done, 'aria-label': it.done ? `Mark ${it.title} as not done` : `Mark ${it.title} as done`, onchange: (e) => { close(); setDone(it, e.target.checked); } }),
            el('i', { 'aria-hidden': 'true' })),
          el(`button.pl-dayitem.${status(it)}`, { type: 'button', title: 'Edit', onclick: () => { close(); edit(it); } },
            el('b', { text: it.title }), el('small', { text: `${kindName(it.kind)}${it.block ? ` · ${className(it.block)}` : ''} · ${Sched.clock(new Date(it.dueAt))}${hasPts(it) ? ` · ${ptsLabel(it)}` : ''}${it.done ? ' · done' : status(it) === 'overdue' ? ' · missing' : ''}` })),
          el('button.btn-sm.btn-danger', { type: 'button', 'aria-label': `Delete ${it.title}`, onclick: () => { close(); remove(it); } }, 'Delete'),
          el('div.pl-dayslide', {}, slider(it, { onSaved: (item) => { const row = back.querySelector(`[data-item="${it.id}"]`); if (row) row.className = `pl-dayrow ${status(item)}`; const b = row && row.querySelector('.pl-check input'); if (b) b.checked = item.done; } }))))),
        el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Close'), el('button.btn-primary', { type: 'button', onclick: () => { close(); edit(null, dateStr); } }, 'Add on This Day'))));
    document.body.append(back);
  }

  function edit(it, presetDate = null) {
    $$('.pl-back').forEach((n) => n.remove());
    const due = it ? new Date(it.dueAt) : null;
    const pad = (n) => String(n).padStart(2, '0');
    const today = new Date();
    const dateVal = due ? `${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}` : presetDate || `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const err = el('p.pl-err', { role: 'alert', hidden: true });
    const say = (m) => { err.textContent = m || ''; err.hidden = !m; };
    const f = {
      title: el('input', { type: 'text', maxlength: 120, value: it ? it.title : '', placeholder: 'e.g. Chapter 4 worksheet', autocomplete: 'off' }),
      kind: el('select', { onchange: () => kindChanged() }),
      newKind: el('input', { type: 'text', maxlength: TYPE_LEN, placeholder: 'Name of the new type, e.g. Lab report', 'aria-label': 'Name of the new type', autocomplete: 'off' }),
      block: el('select', {}, el('option', { value: '' }, 'No class'), blocks.map((b) => el('option', { value: b.short, selected: it ? it.block === b.short : false }, className(b.short)))),
      date: el('input', { type: 'date', value: dateVal }),
      time: el('input', { type: 'time', value: due ? `${pad(due.getHours())}:${pad(due.getMinutes())}` : '23:59' }),
      remind: el('select', { disabled: !account }, account ? REMIND.map(([v, l]) => el('option', { value: v, selected: it ? it.remind === v : v === 60 }, l)) : el('option', { value: 0 }, 'Sign in to get reminders')),
      points: el('input', { type: 'number', min: 0, max: 100000, step: 'any', inputmode: 'decimal', value: it && typeof it.points === 'number' ? it.points : '', placeholder: 'e.g. 50', autocomplete: 'off' }),
      earned: el('input', { type: 'number', min: 0, max: 100000, step: 'any', inputmode: 'decimal', value: it && typeof it.earned === 'number' ? it.earned : '', placeholder: 'When you get it back', autocomplete: 'off' }),
      notes: el('textarea', { rows: 3, maxlength: 1000, placeholder: 'Anything to remember (optional)' }, it ? it.notes : ''),
      progress: el('input.pl-range', { type: 'range', min: 0, max: 100, step: 5, value: it ? pctOf(it) : 0, style: { '--pct': `${it ? pctOf(it) : 0}%` }, 'aria-label': 'How much is done',
        oninput: (e) => { pctOut.textContent = `${e.target.value}%${Number(e.target.value) >= 100 ? ' — finished' : ''}`; e.target.style.setProperty('--pct', `${e.target.value}%`); } }),
    };
    const NEW = '+new';
    const fillKinds = (chosen) => {
      const want = kindOk(chosen) && (KINDS.some(([v]) => v === chosen) || ownTypes.some((t) => t.id === chosen)) ? chosen : (chosen === NEW ? NEW : chosen ? 'other' : 'assignment');
      fill(f.kind,
        KINDS.filter(([v]) => v !== 'other').map(([v, l]) => el('option', { value: v, selected: want === v }, l)),
        ownTypes.length ? el('optgroup', { label: 'Your types' }, ownTypes.map((t) => el('option', { value: t.id, selected: want === t.id }, t.name))) : null,
        el('option', { value: 'other', selected: want === 'other' }, 'Other'),
        el('option', { value: NEW, selected: want === NEW }, 'Add your own type…'));
    };
    const newWrap = el('label.field.pl-newkind', { hidden: true }, el('span', {}, 'New type'), f.newKind);
    const kindChanged = () => { newWrap.hidden = f.kind.value !== NEW; if (!newWrap.hidden) f.newKind.focus(); };
    fillKinds(it ? it.kind : 'assignment');
    const typesLink = el('button.pl-typeslink', { type: 'button', onclick: () => manageTypes(() => { fillKinds(f.kind.value); kindChanged(); }) }, 'Edit your types');
    const pctOut = el('output.pl-pct', { text: `${it ? pctOf(it) : 0}%${it && it.done ? ' — finished' : ''}` });
    /* "Start of class" / "End of class": the time off the bell schedule for that day. */
    const hint = el('small.pl-hint');
    const setFromClass = (edge) => {
      const at = classTime(f.date.value, f.block.value, edge);
      if (!f.block.value) return say('Choose the class first.');
      if (!at) return;
      if (at.none) return say('There is no school on that day.');
      if (at.notThat) return say(`${className(f.block.value)} does not meet on that day (${at.type}).`);
      say(''); f.time.value = at.time;
      hint.textContent = `${edge === 'end' ? 'End' : 'Start'} of ${className(f.block.value)} on that day.`;
    };
    const quick = el('div.pl-quick', {},
      el('button.btn-sm', { type: 'button', onclick: () => setFromClass('start') }, 'Start of class'),
      el('button.btn-sm', { type: 'button', onclick: () => setFromClass('end') }, 'End of class'),
      el('button.btn-sm', { type: 'button', onclick: () => { f.time.value = '23:59'; hint.textContent = ''; say(''); } }, 'End of day'));
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key !== 'Escape') return; const top = document.querySelector('.pl-typeback'); if (top) top.click(); else close(); };
    const save = el('button.btn-primary', { type: 'submit' }, it ? 'Save' : 'Add');
    const field = (label, ...kids) => el('label.field', {}, el('span', {}, label), ...kids);
    const form = el('form.pl-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); say('');
      if (!f.title.value.trim()) return say('Give it a name.');
      if (!f.date.value || !f.time.value) return say('Choose the day and time it is due.');
      const [y, m, d] = f.date.value.split('-').map(Number), [hh, mm] = f.time.value.split(':').map(Number);
      for (const [inp, word] of [[f.points, 'total points'], [f.earned, 'points received']]) {
        const v = inp.value.trim();
        if (v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 100000)) { inp.focus(); return say(`The ${word} should be a number from 0 to 100,000.`); }
        if (v === '' && inp.validity && inp.validity.badInput) { inp.focus(); return say(`The ${word} should be a number.`); }
      }
      if (f.earned.value.trim() !== '' && f.points.value.trim() === '') { f.points.focus(); return say('Put in the total points too, so the points received mean something.'); }
      let kind = f.kind.value;
      if (kind === NEW) {
        if (!f.newKind.value.trim()) { f.newKind.focus(); return say('Give the new type a name, or choose another type.'); }
        try { kind = (await makeType(f.newKind.value)).id; fillKinds(kind); kindChanged(); } catch (ex) { return say(ex.message); }
      }
      const body = { title: f.title.value, kind, block: f.block.value, dueAt: new Date(y, m - 1, d, hh, mm).toISOString(), remind: Number(f.remind.value), notes: f.notes.value, progress: Number(f.progress.value), points: f.points.value.trim(), earned: f.earned.value.trim() };
      save.disabled = true;
      try {
        const item = it ? await store.edit(it.id, body) : await store.add(body);
        items = it ? items.map((x) => (x.id === it.id ? item : x)) : [...items, item];
        close(); paint(); toast(it ? 'Saved.' : 'Added to your planner.', 'good');
      } catch (ex) { save.disabled = false; say(ex.message); }
    } },
      el('h3', {}, it ? 'Edit' : 'Add to your planner'),
      field('What is it?', f.title),
      el('div.pl-two', {}, field('Type', f.kind), field('Class', f.block)),
      newWrap, typesLink,
      el('div.pl-two', {}, field('Due date', f.date), field('Due time', f.time)),
      quick, hint,
      el('div.field', {}, el('span', {}, 'How much is done'), el('div.pl-progress', {}, f.progress, pctOut)),
      el('div.pl-two', {}, field('Total points (optional)', f.points), field('Points received (optional)', f.earned)),
      field('Remind me', f.remind),
      field('Notes', f.notes),
      err,
      el('div.modal-actions', {},
        it ? el('button.btn-danger.pl-del', { type: 'button', onclick: () => { close(); remove(it); } }, 'Delete') : null,
        el('button.btn-quiet', { type: 'button', onclick: close }, 'Cancel'), save));
    const back = el('div.modal-back.pl-back', { onclick: (e) => { if (e.target === back) close(); } }, el('div.modal.pl-modal', { role: 'dialog', 'aria-label': it ? 'Edit' : 'Add to your planner' }, form));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    if (!isTouch()) setTimeout(() => f.title.focus(), 30);
  }

  await load();
  /* Sent here from the Calendar page by clicking a day: open the month there, with Add ready for that day. */
  const askedDay = new URLSearchParams(location.search).get('add');
  if (/^\d{4}-\d{2}-\d{2}$/.test(askedDay || '')) {
    const [y, m] = askedDay.split('-').map(Number);
    show = 'calendar'; view = new Date(y, m - 1, 1); paint();
    history.replaceState(null, '', '/planner');
    edit(null, askedDay);
  }
  /* The countdowns keep up, and "overdue" arrives on its own. */
  setInterval(() => { if (!document.hidden && !document.querySelector('.pl-back')) paint(); }, 30000);
  /* Reminders want notifications on: offer it once, quietly. */
  if (typeof Notification !== 'undefined' && Notification.permission === 'default' && items.some((x) => x.remind && !x.done)) toast('Turn on notifications in Settings to get your reminders.', '');
})();
