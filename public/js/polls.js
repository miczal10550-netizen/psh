/* The Polls page: every open poll, and the ones closed lately.

   Other people see only the totals. The site keeps a count for each answer
   and, since 2026-11-20, a record of each vote (src/routes/polls.js). So a vote cannot be changed, and "you chose this" is remembered by
   this browser only. */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  document.title = `Polls · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/polls', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);
  fill($('#head'), el('h1', {}, 'Polls'), el('p', {}, 'Other people only see the totals. The site keeps a record of each vote.'));

  const list = $('#list');
  const mine = (id) => Store.get(`bell.poll.${id}`, '');
  let polls = [];

  function card(p) {
    const chosen = mine(p.id);
    const numbers = p.total !== null;
    const top = numbers ? Math.max(1, ...p.options.map((o) => o.votes)) : 1;
    const vote = async (o, button) => {
      button.disabled = true;
      try {
        const out = await api.post(`/api/polls/${p.id}/vote`, { option: o.id });
        Store.set(`bell.poll.${p.id}`, o.id);
        polls = polls.map((x) => (x.id === p.id ? out.poll : x));
        paint();
        toast('Your answer is in.', 'good');
      } catch (err) { button.disabled = false; toast(err.message, 'bad'); }
    };
    return el(`article.panel.poll${p.open ? '' : '.closed'}`, {},
      el('div.poll-head', {},
        el('h2', { text: p.question }),
        el(`span.pill${p.open ? '.open' : ''}`, { text: p.open ? 'Open' : 'Closed' })),
      el('div.poll-opts', {}, p.options.map((o) => {
        const pct = numbers && p.total ? Math.round((o.votes / p.total) * 100) : 0;
        const isMine = chosen === o.id;
        /* Still to vote: each answer is a button. After that (or once it is closed): a bar, when the numbers are shown. */
        if (p.canVote) return el('button.poll-opt.pick', { type: 'button', onclick: (e) => vote(o, e.currentTarget) }, el('span.poll-text', { text: o.text }));
        /* A guest, in a poll for signed-in people: the answers are there to press, and pressing one asks them to sign in. */
        if (p.needsAccount) return el('button.poll-opt.pick', { type: 'button', onclick: async () => { if (await confirmBox({ title: 'Sign in to vote', body: 'This poll is for signed-in people. Sign in or make an account, then choose your answer.', confirmLabel: 'Sign in' })) location.href = '/signin?next=%2Fpolls'; } }, el('span.poll-text', { text: o.text }));
        return el(`div.poll-opt${isMine ? '.mine' : ''}`, {},
          numbers ? el('i.poll-bar', { style: { width: `${o.votes ? Math.max(3, Math.round((o.votes / top) * 100)) : 0}%` } }) : null,
          el('span.poll-text', { text: o.text }, isMine ? el('small', {}, 'Your answer') : null),
          numbers ? el('span.poll-n', { text: `${o.votes} · ${pct}%` }) : null);
      })),
      el('p.poll-foot', {},
        p.needsAccount ? [el('a', { href: '/signin?next=%2Fpolls' }, 'Sign in'), ' to vote.']
          : p.canVote ? 'Choose one. It cannot be changed afterwards.'
          : numbers ? `${p.total} ${p.total === 1 ? 'vote' : 'votes'}${p.open ? ' so far' : ''}.`
          : p.voted ? (p.showResults === 'closed' ? 'Your answer is in. The results show when the poll closes.' : 'Your answer is in.')
          : p.open ? '' : 'This poll is closed.'),
      el('p.poll-aud', { text: p.audience === 'all' ? 'For signed-in people and guests' : 'For signed-in people only' }));
  }

  function paint() {
    fill(list, polls.length ? polls.map(card) : el('div.panel', {}, el('div.empty', {}, 'No polls right now.')));
  }
  async function load() {
    try { const fresh = (await api.get('/api/polls')).polls; Chrome.markPollsSeen(fresh.filter((x) => x.open).map((x) => x.id)); if (JSON.stringify(fresh) !== JSON.stringify(polls) || !list.children.length) { polls = fresh; paint(); } } catch (err) { if (!polls.length) fill(list, el('div.notice.bad', { text: err.message })); }
  }
  await load();
  /* The numbers move by themselves while the page is open. */
  setInterval(() => { if (!document.hidden) load(); }, 8000);
})();
