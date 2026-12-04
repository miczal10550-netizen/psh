/* Staff -> Polls.

   Make a poll, watch its totals, close it, delete it. The totals are all
   there is to see here. Each vote is kept in the database (src/routes/polls.js)
   but no page shows who chose what. Delete marks a poll deleted and keeps it. */
(() => {
  const { el, fill, api, toast, confirmBox, ago } = window.UI;
  const SHOW = [['voted', 'After they vote'], ['closed', 'Only when the poll is closed'], ['never', 'Never (staff only)']];

  Staff.register({
    id: 'polls', label: 'Polls', group: 'Site', perm: ['polls.view', 'polls.create', 'polls.delete'],
    async render(host) {
      let polls = [], may = { create: Staff.can('polls.create'), delete: Staff.can('polls.delete') };
      const body = el('div.view-body');
      const act = async (job, done) => { try { await job(); if (done) toast(done, 'good'); await load(); } catch (err) { toast(err.message, 'bad'); } };

      async function create() {
        const answers = el('div.poll-new');
        const row = (value = '') => el('input', { type: 'text', maxlength: 100, value, placeholder: `Answer ${answers.children.length + 1}`, 'aria-label': 'An answer' });
        answers.append(row(), row());
        const more = el('button.btn-sm', { type: 'button', onclick: () => { if (answers.children.length < 10) answers.append(row()); if (answers.children.length >= 10) more.disabled = true; } }, 'Add Answer');
        const made = await Staff.dialog({
          title: 'New Poll', saveLabel: 'Start Poll', wide: true,
          body: 'Everybody with an account can choose one answer. Here you see the totals; each vote is also kept in the database.',
          fields: [
            el('label.field', { 'data-field': 'question' }, el('span', {}, 'Question'), el('input', { name: 'question', type: 'text', maxlength: 200, required: true, autocomplete: 'off' })),
            el('div.field', { 'data-field': 'options' }, el('span', {}, 'Answers (2 to 10)'), answers, more),
            el('label.field', {}, el('span', {}, 'Voters see the results'), el('select', { name: 'show' }, SHOW.map(([v, l]) => el('option', { value: v }, l)))),
            el('label.field', {}, el('span', {}, 'Who is it for'), el('select', { name: 'audience' },
              el('option', { value: 'signed' }, 'Signed-in people only (guests see it, but must sign in to vote)'),
              el('option', { value: 'all' }, 'Signed-in people and guests'))),
          ],
          onSave: (form) => api.post('/api/polls', { question: form.elements.question.value, options: Array.from(answers.querySelectorAll('input')).map((i) => i.value), showResults: form.elements.show.value, audience: form.elements.audience.value }),
        });
        if (made) { toast('The poll is open.', 'good'); load(); }
      }

      function card(p) {
        const top = Math.max(1, ...p.options.map((o) => o.votes));
        return el(`section.panel.poll${p.open ? '' : '.closed'}`, {},
          el('div.panel-head', {}, el('h2', { text: p.question }), el(`span.pill${p.open ? '.open' : ''}`, { text: p.open ? 'Open' : 'Closed' }), el('span.spacer'),
            el('span.count-pill', { title: 'Votes in all', text: String(p.total) })),
          el('div.panel-body', {},
            el('div.poll-opts', {}, p.options.map((o) => el('div.poll-opt', {},
              el('i.poll-bar', { style: { width: `${o.votes ? Math.max(3, Math.round((o.votes / top) * 100)) : 0}%` } }),
              el('span.poll-text', { text: o.text }),
              el('span.poll-n', { text: `${o.votes} · ${p.total ? Math.round((o.votes / p.total) * 100) : 0}%` })))),
            el('p.poll-foot', { text: `Started ${ago(p.createdAt)} by ${p.createdBy || 'staff'}${p.closedAt ? ` · closed ${ago(p.closedAt)}` : ''} · voters see results: ${(SHOW.find(([v]) => v === p.showResults) || [, ''])[1].toLowerCase()} · for ${p.audience === 'all' ? 'signed-in people and guests' : 'signed-in people only'}` }),
            may.create || may.delete ? el('div.poll-acts', {},
              !may.create ? null : p.open ? el('button', { type: 'button', onclick: () => act(() => api.post(`/api/polls/${p.id}/close`), 'Poll closed.') }, 'Close Poll')
                : el('button', { type: 'button', onclick: () => act(() => api.post(`/api/polls/${p.id}/reopen`), 'Poll reopened.') }, 'Reopen'),
              !may.delete ? null : el('button.btn-danger', { type: 'button', onclick: async () => {
                if (!(await confirmBox({ title: 'Delete this poll?', body: `“${p.question}” disappears from the site. It and its ${p.total} ${p.total === 1 ? 'vote' : 'votes'} stay in the database, marked deleted.`, confirmLabel: 'Delete', danger: true }))) return;
                act(() => api.del(`/api/polls/${p.id}`), 'Poll deleted.');
              } }, 'Delete')) : null));
      }

      const paint = () => fill(body, polls.length ? polls.map(card) : el('section.panel', {}, el('div.empty', {}, 'No polls yet')));
      async function load() { const out = await api.get('/api/polls/manage'); if (out.can) may = out.can; const fresh = out.polls; if (JSON.stringify(fresh) !== JSON.stringify(polls) || !body.children.length) { polls = fresh; paint(); } }

      fill(host, Staff.header('Polls', 'Ask everybody a question. Pages show the totals only; each vote is kept in the database.',
        may.create ? el('button.btn-primary', { type: 'button', onclick: create }, 'New Poll') : null), body);
      await load();
      /* The totals move by themselves. */
      const timer = setInterval(() => { if (!document.hidden && Staff.current === 'polls' && !document.querySelector('.modal-back')) load().catch(() => {}); }, 5000);
      Staff.onLeave(() => clearInterval(timer));
    },
  });
})();
