/* The staff inbox -- every ticket students have opened, as a chat.

   Three things you can write: a reply (the student sees it), a reply that
   also closes the ticket, and a staff note (only staff see it -- for talking
   a ticket over). The open ticket asks for new messages every few seconds. */

(function () {
  const STATUS_LABEL = { open: 'Open', waiting: 'Answered', resolved: 'Closed' };
  const box = { tickets: [], counts: {}, categories: [], openId: null, filter: 'active', query: '', messages: [], ticket: null };
  let poll = null;

  const catLabel = (key) => (box.categories.find((c) => c.key === key) || {}).label || key;
  const stopPoll = () => { clearInterval(poll); poll = null; };

  function query() {
    const p = new URLSearchParams();
    if (['open', 'waiting', 'resolved'].includes(box.filter)) p.set('status', box.filter);
    if (box.query) p.set('q', box.query);
    return p.toString() ? `?${p}` : '';
  }

  /* A closed ticket does not stay in a list of open ones, nor open in the
     pane beside it: it goes to Closed straight away. -> true when it left. */
  async function leaveIfClosed() {
    if (!box.ticket || box.ticket.status !== 'resolved' || box.filter === 'resolved' || box.filter === 'all') return false;
    const subject = box.ticket.subject;
    stopPoll();
    box.openId = null; box.ticket = null; box.messages = [];
    await load().catch(() => {});
    if ($('#tpane')) fill($('#tpane'), el('div.empty', {}, `“${subject}” is closed. It is under Closed now.`));
    return true;
  }

  async function load() {
    const data = await api.get(`/api/support/inbox${query()}`);
    box.tickets = data.tickets;
    box.counts = data.counts;
    box.categories = data.categories;
    if (box.filter === 'unread') box.tickets = box.tickets.filter((t) => !t.seenByStaff);
    if (box.filter === 'active') box.tickets = box.tickets.filter((t) => t.status !== 'resolved');
    Staff.pips.inbox = data.counts.unread || 0;
    Staff.paintPips();
    paintList();
  }

  function paintList() {
    if (!$('#tfilters')) return;
    const active = (box.counts.open || 0) + (box.counts.waiting || 0);
    const filters = [
      ['active', 'Active', active],
      ['unread', 'Unread', box.counts.unread],
      ['open', 'Needs a reply', box.counts.open],
      ['waiting', 'Answered', box.counts.waiting],
      ['resolved', 'Closed', box.counts.resolved],
      ['all', 'All', null],
    ];

    fill($('#tfilters'), filters.map(([id, label, count]) =>
      el('button', {
        'aria-pressed': box.filter === id ? 'true' : 'false',
        onclick: () => { box.filter = id; load().catch((e) => toast(e.message, 'bad')); },
      }, label, count ? el('span.count', { text: String(count) }) : null)));

    const list = $('#tlist');
    if (!box.tickets.length) {
      return fill(list, el('div.empty', {}, box.query ? 'Nothing matches that.' : box.filter === 'active' ? 'Nothing waiting. The inbox is clear.' : 'Nothing here.'));
    }
    fill(list, box.tickets.map((t) =>
      el(`button.titem${t.seenByStaff ? '' : '.unread'}`, {
        'aria-current': String(t.id) === String(box.openId),
        onclick: () => { openTicket(t.id); phoneFocus('#tpane'); },
      },
        el('div.top', {}, el('span.subj', { text: t.subject }), el('span.time', { text: ago(t.updatedAt) })),
        t.preview ? el('div.peek', { text: `${t.preview.fromStaff ? 'Staff: ' : ''}${t.preview.text}` }) : null,
        el('div.sub', {},
          t.seenByStaff ? null : el('i.dot-new'),
          el('span', { text: t.from.name }),
          el(`span.pill.${t.status}`, { text: STATUS_LABEL[t.status] }),
          t.priority === 'high' ? el('span.pill.high', {}, 'High') : null,
        ),
      )));
  }

  const toBubbles = (messages) => messages.map((m) => ({
    id: m.id, author: m.author, body: m.body, createdAt: m.createdAt,
    side: m.fromStaff ? 'me' : 'them',
    tag: m.internal ? 'staff note — not shown to them' : m.fromStaff ? (m.role || 'staff') : null,
    color: m.fromStaff ? m.color : null, tagColor: m.fromStaff && !m.internal ? m.color : null, tagKey: m.roleKey, tagGlow: m.badge, profile: m.fromStaff && !m.internal ? m.profile : null,
    note: m.internal,
    edited: !!m.editedAt,
    /* Your own replies can be fixed or taken back, with the permission for it. */
    actions: m.own && Staff.can('tickets.edit_own') ? [
      { label: 'Edit', onClick: async () => {
        const next = prompt('Edit your message', m.body);
        if (next == null || !next.trim() || next === m.body) return;
        try { box.messages = (await api.patch(`/api/support/inbox/${box.ticket.id}/messages/${m.id}`, { body: next })).messages; Thread.render($('#tlog'), toBubbles(box.messages)); }
        catch (err) { toast(err.message, 'bad'); }
      } },
      { label: 'Delete', danger: true, onClick: async () => {
        if (!(await confirmBox({ title: 'Delete your message?', body: 'It is removed from the ticket for good, on their side too.', confirmLabel: 'Delete', danger: true }))) return;
        try { box.messages = (await api.del(`/api/support/inbox/${box.ticket.id}/messages/${m.id}`)).messages; Thread.render($('#tlog'), toBubbles(box.messages)); }
        catch (err) { toast(err.message, 'bad'); }
      } },
    ] : null,
  }));

  function paintTicket() {
    const t = box.ticket;
    const canManage = Staff.can('tickets.manage');
    const canReply = Staff.can('tickets.reply');
    /* Who is dealing with it. One member of staff takes a ticket; after that
       only they answer it, plus anybody they bring in, and the owner. */
    const DOT = { online: 'On the site now', idle: 'Tab open, but looking at something else', offline: 'Not on the site' };
    const dot = (status) => el(`i.presdot.${status || 'offline'}`, { title: DOT[status] || DOT.offline });
    const chip = (p, extra) => el('span.tk-person', {}, dot(p.status), roleName(p.name, p.color), p.role ? el(`small.rc${Thread.glow(p.badge, p.roleKey)}`, { style: RoleColor.style(p.color), text: p.role }) : null, extra || null);
    const call = async (fn, done) => { try { const out = await fn(); box.ticket = out.ticket; await load(); paintTicket(); if (done) toast(typeof done === 'function' ? done(out) : done, 'good'); } catch (err) { toast(err.message, 'bad'); } };
    /* Bring someone in: a box of its own. Search, tick the people you want
       (or press a shortcut for everyone online, or everyone with a role),
       then bring them all in at once. */
    const invite = async () => {
      let data;
      try { data = await api.get(`/api/support/inbox/${t.id}/people`); } catch (err) { return toast(err.message, 'bad'); }
      if (!data.people.length) return toast('Everybody who can reply to tickets is already in this one.', '');
      $$('.inv-back').forEach((n) => n.remove());
      const picked = new Set();
      let q = '';
      const close = () => back.remove();
      const order = { online: 0, idle: 1, offline: 2 };
      const people = data.people.slice().sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
      const list = el('div.inv-list', { role: 'listbox', 'aria-multiselectable': 'true' });
      const go = el('button.btn-primary', { type: 'button', disabled: true, onclick: async () => {
        const ids = Array.from(picked); close();
        call(() => api.post(`/api/support/inbox/${t.id}/invite`, { staffIds: ids }), (out) => `Brought in ${out.added.join(', ')}.`);
      } }, 'Bring in');
      const sync = () => { go.disabled = !picked.size; go.textContent = picked.size ? `Bring in ${picked.size}` : 'Bring in'; };
      const paintList = () => {
        const hits = people.filter((p) => !q || `${p.name} ${p.role}`.toLowerCase().includes(q));
        let last = null;
        fill(list, hits.length ? hits.flatMap((p) => {
          const head = p.status !== last ? el('div.inv-group', { text: `${p.status === 'online' ? 'Online' : p.status === 'idle' ? 'Idle' : 'Offline'} — ${hits.filter((x) => x.status === p.status).length}` }) : null;
          last = p.status;
          const row = el(`button.inv-row${picked.has(p.id) ? '.on' : ''}`, { type: 'button', role: 'option', 'aria-selected': picked.has(p.id) ? 'true' : 'false', onclick: () => { picked.has(p.id) ? picked.delete(p.id) : picked.add(p.id); sync(); paintList(); } },
            el('span.inv-pic', {}, avatarNode(p.name, p.color, p.avatar), dot(p.status)),
            el('span.inv-who', {}, roleName(p.name, p.color), p.role ? el(`small.rc.pf-role${Thread.glow(p.badge, p.roleKey)}`, { style: RoleColor.style(p.color), text: p.role }) : null),
            el('i.inv-tick', { 'aria-hidden': 'true' }, picked.has(p.id) ? '✓' : ''));
          return head ? [head, row] : [row];
        }) : el('div.empty', {}, 'Nobody matches that.'));
      };
      const pickAll = (ids) => { ids.forEach((id) => picked.add(id)); sync(); paintList(); };
      const online = people.filter((p) => p.status === 'online');
      const back = el('div.modal-back.inv-back', { onclick: (e) => { if (e.target === back) close(); } },
        el('div.modal.inv', { role: 'dialog', 'aria-label': 'Bring someone into this ticket' },
          el('button.pf-x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
          el('h3', {}, 'Bring someone in'),
          el('p.inv-sub', {}, `They will be able to answer “${t.subject}” with you.`),
          el('input.inv-find', { type: 'search', placeholder: 'Search by name or role', 'aria-label': 'Search by name or role', autocomplete: 'off', oninput: (e) => { q = e.target.value.trim().toLowerCase(); paintList(); } }),
          el('div.inv-quick', {},
            el('button', { type: 'button', disabled: !online.length, onclick: () => pickAll(online.map((p) => p.id)) }, dot('online'), `Everyone online (${online.length})`),
            data.roles.map((r) => el('button.rc', { type: 'button', style: RoleColor.style(r.color), onclick: () => pickAll(people.filter((p) => (p.roleKeys || []).includes(r.key)).map((p) => p.id)) }, `@${r.name} (${r.count})`))),
          list,
          el('div.inv-foot', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Cancel'), go)));
      paintList();
      document.body.append(back);
      setTimeout(() => { const f = back.querySelector('.inv-find'); if (f && window.innerWidth > 780) f.focus(); }, 30);
    };
    const handling = el('div.tk-handling', {},
      t.takenBy
        ? [el('span.tk-label', {}, 'Handled by'), chip(t.takenBy),
           ...(t.helpers || []).map((h) => chip(h, t.canInvite ? el('button.tk-x', { type: 'button', title: `Take ${h.name} out of this ticket`, 'aria-label': `Take ${h.name} out of this ticket`, onclick: () => call(() => api.del(`/api/support/inbox/${t.id}/helpers/${h.id}`)) }, '×') : null)),
           t.canInvite ? el('button.btn-sm.tk-add', { type: 'button', onclick: () => invite() }, Icon('plus'), el('span', {}, 'Bring someone in')) : null,
           t.canRelease ? el('button.btn-sm.btn-quiet', { type: 'button', onclick: () => call(() => api.post(`/api/support/inbox/${t.id}/release`), 'Given back. Anybody who can reply can take it now.') }, 'Give it back') : null]
        : [el('span.tk-label', {}, 'Nobody has taken this ticket yet.'),
           t.canTake ? el('button.btn-primary.btn-sm', { type: 'button', onclick: () => call(() => api.post(`/api/support/inbox/${t.id}/take`), 'It is yours. Only you answer it now, unless you bring someone in.') }, 'Take this ticket') : null]);
    const closed = t.status === 'resolved';

    const patch = async (payload, done) => {
      try {
        const out = await api.patch(`/api/support/inbox/${t.id}`, payload);
        box.ticket = out.ticket;
        if (await leaveIfClosed()) { toast(done || 'Closed.', 'good'); return; }
        await load();
        paintTicket();
        if (done) toast(done, 'good');
      } catch (err) { toast(err.message, 'bad'); }
    };

    const tools = el('div.convo-tools', {},
      Focus.button(),
      el(`span.pill.${t.status}`, { text: STATUS_LABEL[t.status] }),
      canManage ? el('select', { title: 'About', 'aria-label': 'About', onchange: (e) => patch({ category: e.target.value }) },
        (box.categories.some((c) => c.key === t.category) ? [] : [el('option', { value: t.category, selected: true }, t.category)])
          .concat(box.categories.map((c) => el('option', { value: c.key, selected: t.category === c.key }, c.label)))) : null,
      canManage ? el('select', { title: 'Priority', 'aria-label': 'Priority', onchange: (e) => patch({ priority: e.target.value }) },
        [['low', 'Low priority'], ['normal', 'Normal priority'], ['high', 'High priority']].map(([v, l]) =>
          el('option', { value: v, selected: t.priority === v }, l))) : null,
      canManage ? (closed
        ? el('button.btn-sm', { onclick: () => patch({ status: 'open' }, 'Reopened.') }, 'Reopen')
        : el('button.btn-sm', { onclick: () => patch({ status: 'resolved' }, 'Closed.') }, 'Close ticket')) : null,
      canManage ? el('button.btn-sm', { onclick: () => patch({ markUnread: true }, 'Marked unread.') }, 'Mark unread') : null,
      canManage ? el('button.btn-sm.btn-danger', {
        onclick: async () => {
          if (!(await confirmBox({ title: 'Delete this ticket?', body: `“${t.subject}” and every message in it are removed for good, on their side too.`, confirmLabel: 'Delete', danger: true }))) return;
          try { await api.del(`/api/support/inbox/${t.id}`); stopPoll(); box.openId = null; await load(); fill($('#tpane'), el('div.empty', {}, 'Deleted.')); }
          catch (err) { toast(err.message, 'bad'); }
        },
      }, 'Delete') : null,
    );

    const send = async (text, extra) => {
      const out = await api.post(`/api/support/inbox/${t.id}/messages`, { body: text, ...extra });
      box.ticket = out.ticket;
      box.messages = out.messages;
      if (await leaveIfClosed()) { toast('Sent and closed.', 'good'); return; }
      await load();
      paintTicket();
    };

    /* One box, and a switch for who the message is for. */
    const mode = { internal: false, close: false };
    const noteToggle = el('label.check', {},
      el('input', { type: 'checkbox', onchange: (e) => { mode.internal = e.target.checked; } }),
      el('span', {}, 'Staff note (they do not see it)'));
    const closeToggle = canManage ? el('label.check', {},
      el('input', { type: 'checkbox', onchange: (e) => { mode.close = e.target.checked; } }),
      el('span', {}, 'Close after sending')) : null;

    const log = el('div.chatlog', { id: 'tlog' });
    fill($('#tpane'),
      el('div.convo-head', {},
        el('div.grow', {},
          el('h2', { text: t.subject }),
          el('div.who', {},
            el('b', { text: t.from.name }),
            t.from.contact ? [' · ', el('a', { href: `mailto:${t.from.contact}`, text: t.from.contact })] : ' · no email left',
            /* The account it came from, and what that account has saved. */
            t.from.account ? el('span.from-account', {}, ` · account @${t.from.account.username}`,
              (t.from.account.email ? ` (${t.from.account.email})` : ' (no email saved)')) : null,
            ` · ${catLabel(t.category)} · opened ${whenFull(t.createdAt)}`,
            closed && t.closedBy ? ` · closed by ${t.closedBy}` : '',
          ),
        ),
        tools,
      ),
      handling,
      log,
      canReply && t.canAnswer
        ? Thread.composer({
            placeholder: closed ? 'Closed — a reply reopens it for them…' : `Message ${t.from.name}…`,
            sendLabel: 'Send',
            tools: [noteToggle, closeToggle].filter(Boolean),
            onSend: (text) => send(text, { internal: mode.internal, close: mode.close && !mode.internal }),
          })
        : el('div.replybox.tk-bar', {},
            el('div.hintline', {}, !canReply ? 'Your role can read tickets but not answer them.'
              : t.takenBy ? `${t.takenBy.name} is handling this ticket. They can bring you in if they want a hand.`
              : 'Nobody is answering this yet. Press Take this ticket at the top to answer it.')),
    );
    Thread.render(log, toBubbles(box.messages), { empty: 'No messages in this ticket.' });
  }

  async function openTicket(id) {
    stopPoll();
    box.openId = id;
    paintList();
    fill($('#tpane'), el('div.empty', {}, 'Opening…'));

    let data;
    try { data = await api.get(`/api/support/inbox/${id}`); }
    catch (err) { return fill($('#tpane'), el('div.empty', { text: err.message })); }
    if (box.openId !== id) return;

    box.ticket = data.ticket;
    box.messages = data.messages;
    const local = box.tickets.find((x) => x.id === id);
    if (local && !local.seenByStaff) { local.seenByStaff = true; box.counts.unread = Math.max(0, (box.counts.unread || 1) - 1); paintList(); }
    paintTicket();
    Staff.refreshOverview();

    poll = setInterval(async () => {
      if (document.hidden || box.openId !== id || !$('#tlog')) return;
      try {
        const lastId = box.messages.length ? box.messages[box.messages.length - 1].id : 0;
        const fresh = await api.get(`/api/support/inbox/${id}?after=${lastId}`);
        if (box.openId !== id) return;
        /* Anything about the ticket that changed elsewhere -- closed, taken,
           somebody brought in, a role or name that changed -- is drawn at once. */
        const key = (x) => JSON.stringify([x.status, x.takenBy, x.helpers, x.canAnswer, x.canTake, x.canInvite, x.priority, x.category]);
        const moved = key(fresh.ticket) !== key(box.ticket);
        box.ticket = fresh.ticket;
        if (fresh.messages.length) box.messages = box.messages.concat(fresh.messages);
        if (moved && await leaveIfClosed()) return;
        // Somebody who is half-way through typing an answer is not interrupted.
        const typing = (() => { const ta = $('#tpane textarea'); return !!(ta && ta.value.trim()); })();
        if (moved && !typing) { paintTicket(); load().catch(() => {}); }
        else if (fresh.messages.length) Thread.render($('#tlog'), toBubbles(box.messages));
      } catch { /* try again next tick */ }
    }, 4000);
  }

  /* The "About" list on the support form: add, rename, remove, reorder. */
  async function editCategories() {
    const draft = box.categories.map((c) => ({ ...c }));
    const rows = el('div.listedit');
    const paint = () => fill(rows, draft.map((c, i) => el('div.listedit-row', {},
      el('input', { type: 'text', maxlength: 40, value: c.label, 'aria-label': `Choice ${i + 1}`, oninput: (e) => { c.label = e.target.value; } }),
      el('button.btn-sm', { type: 'button', disabled: i === 0, title: 'Move up', onclick: () => { draft.splice(i - 1, 0, draft.splice(i, 1)[0]); paint(); } }, 'Up'),
      el('button.btn-sm.btn-danger', { type: 'button', disabled: draft.length === 1, onclick: () => { draft.splice(i, 1); paint(); } }, 'Remove'),
    )));
    paint();

    const saved = await Staff.dialog({
      title: 'The “About” choices',
      body: 'What somebody picks from when they write in. Removing a choice does not touch tickets already filed under it.',
      wide: true,
      fields: [rows, el('button.btn-sm', { type: 'button', onclick: () => { draft.push({ key: '', label: '' }); paint(); rows.lastChild.querySelector('input').focus(); } }, '+ Add a choice')],
      onSave: async () => (await api.put('/api/support/categories', { categories: draft })).categories,
    });
    if (saved) { box.categories = saved; toast('Saved.', 'good'); load().catch(() => {}); if (box.ticket) paintTicket(); }
  }

  Staff.register({
    id: 'inbox', label: 'Tickets', group: 'Support', perm: 'tickets.view',
    async render(host) {
      Staff.onLeave(() => { stopPoll(); Focus.set(false); });
      fill(host,
        Staff.header('Support tickets',
          null,   // no line of explanation under the heading
          Staff.can('tickets.manage') ? el('button.btn-sm', { onclick: editCategories }, 'Edit “About” choices') : null),
        el('div.thread-layout.in-console', {},
          el('section.panel.list-panel', {},
            el('div.searchbar', {},
              el('input', {
                type: 'search', placeholder: 'Search subject, name or email…', 'aria-label': 'Search tickets',
                oninput: debounce((e) => { box.query = e.target.value.trim(); load().catch(() => {}); }),
              }),
            ),
            el('div.tfilters', { id: 'tfilters' }),
            el('div.list-scroll', { id: 'tlist' }),
          ),
          el('section.panel.chatpanel', { id: 'tpane' }, el('div.empty', {}, 'Pick a ticket on the left.')),
        ),
      );

      await load();
      if (box.tickets.length) openTicket(box.tickets[0].id);

      const list = setInterval(() => { if (!document.hidden && $('#tlist')) load().catch(() => {}); }, 20000);
      Staff.onLeave(() => clearInterval(list));
    },
  });
})();
