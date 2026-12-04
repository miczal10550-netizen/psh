/* List updates: where staff write down updates they would like made to the
   site, and where the owner works through them.

   Everybody with the permission gets "Your list": Add puts down another line
   (a name, a description, a Delete button), Save sends the lot. The owner also
   gets "To review": every line from everybody, with who wrote it. Pressing
   Update there means "done" -- the line leaves that person's list. */

(async function boot() {
  const cfg = await loadConfig();
  if (!cfg.user) return location.replace('/signin?next=%2Flist-updates');

  document.title = `List updates · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/list-updates', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);
  const owner = !!cfg.user.isOwner;

  fill($('#head'),
    el('h1', {}, 'List updates'),
    el('p', {}, owner
      ? 'Updates staff would like made to the site. Press Update on one when it is done: it then leaves that person’s list. You can add your own below as well.'
      : 'Write down updates you would like made to the site. Press Add for each one, then Save. The owner reads them; when one is done it disappears from your list.'));

  /* ------------------------------ your own list ------------------------------ */
  let rows = [];        // { id, title, description } -- what is on screen
  let saved = '';       // what the server has, to know whether anything changed
  const snapshot = () => JSON.stringify(rows.map((r) => [r.id || 0, r.title.trim(), r.description.trim()]).filter((r) => r[1] || r[2]));
  const dirty = () => snapshot() !== saved;

  const list = el('div.ru-list');
  const saveBtn = el('button.btn-primary', { type: 'button', disabled: true, onclick: save }, 'Save');
  const state = el('span.ru-state', { 'aria-live': 'polite' });
  const mark = () => {
    saveBtn.disabled = !dirty();
    /* Say exactly what is waiting: how many lines are new, changed or taken
       off since the last save. */
    if (!dirty()) { state.textContent = rows.length ? 'All saved' : ''; state.classList.remove('waiting'); return; }
    const was = new Map(JSON.parse(saved || '[]').map((r) => [r[0], r]));
    const now = rows.map((r) => [r.id || 0, r.title.trim(), r.description.trim()]).filter((r) => r[1] || r[2]);
    const added = now.filter((r) => !r[0]).length;
    const changed = now.filter((r) => r[0] && was.has(r[0]) && (was.get(r[0])[1] !== r[1] || was.get(r[0])[2] !== r[2])).length;
    const removed = Array.from(was.keys()).filter((id) => !now.some((r) => r[0] === id)).length;
    const parts = [added && `${added} new`, changed && `${changed} changed`, removed && `${removed} deleted`].filter(Boolean);
    state.textContent = `${parts.join(', ') || 'Changes'} — not sent yet. Press Save.`;
    state.classList.add('waiting');
  };

  function paintRows(focusLast = false) {
    fill(list, rows.length ? rows.map((r, i) => {
      const title = el('input', { type: 'text', maxlength: 100, value: r.title, placeholder: 'Name of the update', 'aria-label': `Update ${i + 1}: name`, oninput: (e) => { r.title = e.target.value; mark(); } });
      const desc = el('textarea', { rows: '2', maxlength: 1000, placeholder: 'Describe it: what should change, and where', 'aria-label': `Update ${i + 1}: description`, oninput: (e) => { r.description = e.target.value; mark(); } }, r.description);
      return el('div.ru-row', {},
        el('span.ru-n', { text: String(i + 1) }),
        el('label.ru-title', {}, el('span', {}, 'Update'), title),
        el('label.ru-desc', {}, el('span', {}, 'Description'), desc),
        el('button.btn-sm.btn-danger.ru-del', { type: 'button', onclick: () => { rows.splice(i, 1); paintRows(); mark(); } }, 'Delete'));
    }) : el('div.empty', {}, 'Nothing on your list. Press Add to write down an update.'));
    if (focusLast) { const inputs = list.querySelectorAll('.ru-title input'); if (inputs.length) inputs[inputs.length - 1].focus(); }
  }

  async function save() {
    saveBtn.disabled = true;
    try {
      const out = await api.put('/api/requests/mine', { items: rows.map((r) => ({ id: r.id, title: r.title, description: r.description })) });
      rows = out.items.map((r) => ({ id: r.id, title: r.title, description: r.description }));
      saved = snapshot();
      paintRows(); mark();
      toast(out.added || out.changed || out.removed ? 'Saved. The owner can see your list now.' : 'Nothing had changed.', 'good');
      if (owner) loadReview();
    } catch (err) { toast(err.message, 'bad'); mark(); }
  }

  async function loadMine() {
    const data = await api.get('/api/requests/mine');
    rows = data.items.map((r) => ({ id: r.id, title: r.title, description: r.description }));
    saved = snapshot();
    paintRows(); mark();
  }

  /* A line the owner finished leaves this list. Look again now and then, as
     long as nothing is half-typed. */
  setInterval(() => { if (!document.hidden && !dirty()) loadMine().catch(() => {}); }, 30000);
  window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

  /* ------------------------------ the owner's side ------------------------------ */
  const review = el('div.ru-review');

  async function loadReview() {
    const data = await api.get('/api/requests/all');
    const groups = new Map();
    for (const r of data.waiting) { if (!groups.has(r.who)) groups.set(r.who, { author: r.author, items: [] }); groups.get(r.who).items.push(r); }
    const act = (label, fn, cls = '') => el(`button.btn-sm${cls}`, { type: 'button', onclick: async (e) => {
      e.target.disabled = true;
      try { await fn(); await loadReview(); await loadMine(); Chrome.refreshPips(cfg.user, cfg.site); }
      catch (err) { e.target.disabled = false; toast(err.message, 'bad'); }
    } }, label);
    const card = (r, done) => el(`div.ru-card${done ? '.done' : ''}`, {},
      el('div.ru-card-main', {},
        el('b', { text: r.title }),
        r.description ? el('p', { text: r.description }) : null,
        el('small', {}, done
          ? `From ${r.author} · marked as updated ${ago(r.doneAt)}${r.doneBy ? ` by ${r.doneBy}` : ''}`
          : `From ${r.author} · written ${ago(r.createdAt)}${r.updatedAt !== r.createdAt ? ` · changed ${ago(r.updatedAt)}` : ''}`)),
      el('div.ru-card-acts', {},
        done ? act('Put back', () => api.post(`/api/requests/${r.id}/done`, { undo: true }))
             : act('Update', () => api.post(`/api/requests/${r.id}/done`), '.btn-primary'),
        act('Delete', async () => {
          if (!(await confirmBox({ title: 'Delete this update?', body: `“${r.title}” from ${r.author} is removed for good, without being marked as done.`, confirmLabel: 'Delete', danger: true }))) return;
          await api.del(`/api/requests/${r.id}`);
        })));

    fill(review,
      el('section.panel', { dataset: { part: 'ru-review' } },
        el('div.panel-head', {}, el('h2', {}, `To review${data.waiting.length ? ` (${data.waiting.length})` : ''}`)),
        data.waiting.length
          ? el('div.ru-groups', {}, Array.from(groups.values()).map((g) => el('div.ru-group', {},
              el('h3', {}, g.author, el('small', {}, ` · ${g.items.length} update${g.items.length === 1 ? '' : 's'}`)),
              g.items.map((r) => card(r, false)))))
          : el('div.empty', {}, 'Nothing is waiting. When somebody saves their list it shows up here.')),
      data.done.length ? el('section.panel', {},
        el('div.panel-head', {}, el('h2', {}, 'Marked as updated')),
        el('div.ru-groups', {}, data.done.map((r) => card(r, true)))) : null);
  }

  fill($('#pane'),
    owner ? review : null,
    el('section.panel', { dataset: { part: 'ru-mine' } },
      el('div.panel-head', {}, el('h2', {}, owner ? 'Your own list' : 'Your list'), el('span.spacer'),
        el('button.btn-sm', { type: 'button', onclick: () => { if (rows.length >= 40) return toast('Forty at a time is the limit. Save, and wait for some to be done.', 'bad'); rows.push({ id: 0, title: '', description: '' }); paintRows(true); mark(); } }, 'Add')),
      list,
      el('div.ru-foot', {}, state, el('span.spacer'), saveBtn)));

  await loadMine();
  if (owner) { await loadReview(); setInterval(() => { if (!document.hidden) loadReview().catch(() => {}); }, 30000); }
})();
