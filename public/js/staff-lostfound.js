/* Staff → Lost & Found: the reports, the board, and the chats.

   A found item arrives under Waiting. Approve puts it on the board for
   everybody; Deny keeps it off (it can be approved later, and an approved one
   can be denied). When it is handed to its owner, Mark as found moves it to
   the board's Found list. Missing-item reports and every chat are here too.
   Closing a chat keeps it under Closed, with who it was and what was said,
   and takes it away from the person. Each button needs its own permission. */
(() => {
  const TABS = [['waiting', 'Waiting'], ['board', 'On the board'], ['found', 'Found'], ['denied', 'Denied'], ['lost', 'Missing reports'], ['chats', 'Chats'], ['closed', 'Closed']];
  const PRES = { online: 'Online', idle: 'Idle', offline: 'Offline' };
  const STATUS = { pending: 'Waiting', approved: 'On the board', denied: 'Denied', found: 'Found — given back', open: 'Not on the board', closed: 'Closed' };
  const state = { tab: 'waiting', pick: null, data: { items: [], threads: [], can: {} }, stopChat: null };

  Staff.register({
    id: 'lostfound', label: 'Lost & Found', group: 'Support', perm: ['lostfound.view', 'lostfound.chat', 'lostfound.approve', 'lostfound.found', 'lostfound.close', 'lostfound.delete'],
    async render(host) {
      const listHost = el('div.rolelist'), paneHost = el('section.panel'), tabsHost = el('div.seg.lf-stafftabs', { role: 'tablist', 'aria-label': 'Which reports' });
      const load = async () => { state.data = await api.get('/api/lostfound/staff'); };
      /* Found: everything that was found -- handed-in things given back, and missing things that turned up. */
      const itemsIn = (tab) => state.data.items.filter((i) => (tab === 'found' ? i.status === 'found' : tab === 'lost' ? i.kind === 'lost' && i.status !== 'found' : i.kind === 'found' && i.status === { waiting: 'pending', board: 'approved', denied: 'denied' }[tab]));
      const threadsIn = (tab) => state.data.threads.filter((t) => (tab === 'chats' ? t.status === 'open' : t.status === 'closed'));
      const itemOf = (id) => state.data.items.find((i) => i.id === id) || null;
      const threadsOf = (itemId) => state.data.threads.filter((t) => t.itemId === itemId);
      const isChatTab = () => state.tab === 'chats' || state.tab === 'closed';
      const pres = (st, word) => el(`span.app-pres${word ? '.worded' : ''}`, { title: `They are ${PRES[st].toLowerCase()}` }, el(`i.presdot.${st}`), word ? el('span', { text: PRES[st] }) : null);
      const act = async (fn, said) => { try { await fn(); if (said) toast(said, 'good'); await load(); paint(); Staff.refreshOverview(); } catch (err) { toast(err.message, 'bad'); } };
      const openThread = (t) => { state.tab = t.status === 'open' ? 'chats' : 'closed'; state.pick = `t${t.id}`; paint(); };

      /* ----- one item ----- */
      const itemPane = (it) => {
        const c = state.data.can, set = (status, said, extra) => act(() => api.patch(`/api/lostfound/staff/items/${it.id}`, { status, ...(extra || {}) }), said);
        const about = threadsOf(it.id);
        const sender = about.find((t) => t.role === 'finder' || t.role === 'loser');
        const big = el('img.lf-big', { src: it.photos[0] || '', alt: it.what, hidden: !it.photos.length });
        const fact = (label, value) => (value ? el('div.lf-fact', {}, el('span', { text: label }), el('b', { text: value })) : null);
        const given = async () => {
          const claimants = about.filter((t) => t.role === 'claimant');
          const out = await Staff.dialog({ title: `Mark “${it.what}” as found`, body: it.kind === 'lost' ? 'It goes on the board’s Found list. Who found it, or who has it now? (Staff only — it is not shown on the board.)' : 'It moves to the board’s Found list, with the day it was given back. Who was it given to? (Staff only — it is not shown on the board.)', saveLabel: 'Mark as found',
            fields: [el('label.field', {}, el('span', {}, it.kind === 'lost' ? 'Found by / who has it' : 'Given to'), el('input', { name: 'to', type: 'text', maxlength: 120, value: claimants.length === 1 ? claimants[0].person.name : '', placeholder: 'their name', autocomplete: 'off' }))],
            onSave: async (form) => ({ to: form.elements.to.value }) });
          if (out) set('found', 'Marked as found. It is on the board’s Found list.', { returnedTo: out.to });
        };
        return el('div', {},
          el('div.convo-head', {}, el('div.grow', {}, el('h2', { text: it.what }),
            el('div.who', { text: `${it.kind === 'lost' ? 'Somebody is missing this' : 'Somebody found this'} · reported ${whenFull(it.createdAt)}${it.decidedBy ? ` · last changed by ${it.decidedBy}` : ''}` })),
            el(`span.pill.lf-st-${it.status}`, { text: STATUS[it.status] || it.status })),
          el('div.panel-body.lf-item', {},
            it.photos.length ? el('div.lf-gallery', {}, big, it.photos.length > 1 ? el('div.lf-thumbs', {}, it.photos.map((u, i) => el('button', { type: 'button', 'aria-label': `Picture ${i + 1}`, onclick: () => { big.src = u; } }, el('img', { src: u, alt: '', loading: 'lazy' })))) : null) : null,
            el('div.lf-facts', {},
              fact('What', it.what), fact('Color', it.color), fact('Name on it', it.nameOn), fact(it.kind === 'lost' ? 'Last had it' : 'Where it is', it.place), fact('More', it.notes),
              fact('Reported by', sender ? `${sender.person.name} — ${sender.person.account}${sender.person.email ? ` — ${sender.person.email}` : ''}` : (it.reporter.name || 'Not known')),
              it.status === 'found' ? fact(it.kind === 'lost' ? 'Found' : 'Given back', `${it.returnedTo || 'not written down'} · ${whenFull(it.returnedAt)}`) : null,
              el('div.btnrow', {},
                it.kind === 'found' && c.approve && it.status !== 'approved' && it.status !== 'found' ? el('button.btn-primary.btn-sm', { type: 'button', onclick: () => set('approved', 'Approved. It is on the board for everybody.') }, it.status === 'denied' ? 'Put on the board after all' : 'Put on the board') : null,
                it.kind === 'found' && c.approve && it.status !== 'denied' && it.status !== 'found' ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => set('denied', it.status === 'approved' ? 'Removed from the board. It is under Denied.' : 'Denied. It is not on the board.') }, it.status === 'approved' ? 'Remove from the board' : 'Deny') : null,
                it.kind === 'found' && c.found && it.status === 'approved' ? el('button.btn-sm', { type: 'button', onclick: given }, 'Mark as found') : null,
                it.kind === 'found' && c.found && it.status === 'found' ? el('button.btn-sm', { type: 'button', onclick: () => set('approved', 'Back on the board as waiting for its owner.') }, 'Not given back — back to waiting') : null,
                it.kind === 'found' && c.approve && c.found && it.status === 'found' ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => set('denied', 'Removed from the board. It is under Denied.') }, 'Remove from the board') : null,
                /* A missing thing that turned up: on the board's Found list, or taken off it. */
                it.kind === 'lost' && c.found && it.status !== 'found' ? el('button.btn-sm', { type: 'button', title: 'It turned up. It goes on the board’s Found list.', onclick: given }, 'Mark as found — put on the board') : null,
                it.kind === 'lost' && c.found && it.status === 'found' ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => set('closed', 'Removed from the board. The report is closed.') }, 'Remove from the board') : null,
                it.kind === 'lost' && c.found && it.status === 'found' ? el('button.btn-sm', { type: 'button', onclick: () => set('approved', 'Back on the board under Missing.') }, 'Not found after all — back to Missing') : null,
                it.kind === 'lost' && c.approve && it.status !== 'approved' && it.status !== 'found' ? el('button.btn-primary.btn-sm', { type: 'button', title: 'Show it under Missing on the board, so somebody who finds it can say so. Their name and email are not shown.', onclick: () => set('approved', 'On the board under Missing.') }, 'Put on the board') : null,
                it.kind === 'lost' && c.approve && it.status === 'approved' ? el('button.btn-sm', { type: 'button', onclick: () => set('open', 'Taken off the board.') }, 'Take off the board') : null,
                it.kind === 'lost' && c.approve && it.status !== 'found' ? el('button.btn-sm', { type: 'button', onclick: () => set(it.status === 'closed' ? 'open' : 'closed', it.status === 'closed' ? 'Report reopened.' : 'Report closed. It is off the board.') }, it.status === 'closed' ? 'Reopen' : 'Close this report') : null,
                el('span.spacer'),
                c.delete ? el('button.btn-sm.btn-danger', { type: 'button', onclick: async () => {
                  if (!(await confirmBox({ title: `Remove “${it.what}”?`, body: 'The report, its pictures and its chats are deleted for good.', confirmLabel: 'Remove', danger: true }))) return;
                  state.pick = null; act(() => api.del(`/api/lostfound/staff/items/${it.id}`), 'Removed.');
                } }, 'Remove') : null),
              el('h3.lf-sub', {}, `Chats about it — ${about.length}`),
              about.length ? el('div.lf-chatlist', {}, about.map((t) => el('button.lf-chatrow', { type: 'button', onclick: () => openThread(t) },
                el('span', {}, el('b', { text: t.person.name }), el('small', { text: `${t.roleSay}${t.status === 'closed' ? ' · closed' : ''}${t.person.email ? ` · ${t.person.email}` : ''}` })),
                t.status === 'open' ? pres(t.presence, false) : null, t.unread ? el('i.pip.disc-pip', { text: String(t.unread) }) : null))) : el('p.hintline', {}, 'None.'))));
      };

      /* ----- one chat ----- */
      const chatPane = (t) => {
        const c = state.data.can, it = itemOf(t.itemId) || { what: 'an item that was removed', photos: [] };
        const log = el('div.disc-log', { role: 'log', 'aria-live': 'polite' }), presHost = el('span');
        let last = 0, msgs = [], stopped = false, was = '';
        const pull = async () => {
          if (stopped) return;
          try {
            const out = await api.get(`/api/lostfound/staff/threads/${t.id}?after=${last}`);
            if (stopped) return;
            if (out.thread.presence !== was) { was = out.thread.presence; fill(presHost, out.thread.status === 'open' ? pres(was, true) : null); }
            if (out.messages.length || !log.firstChild) {
              msgs = msgs.concat(out.messages); if (msgs.length) last = msgs[msgs.length - 1].id;
              const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
              fill(log, msgs.length ? msgs.map((m) => el(`div.disc-msg${m.fromStaff ? '.mine' : ''}`, {},
                el('div.disc-meta', {}, el('b', { text: m.mine ? 'You' : m.author }), m.fromStaff ? el('span.disc-tag', {}, 'staff') : null, el('time', { datetime: m.createdAt, text: whenFull(m.createdAt) })),
                el('p', { text: m.body }))) : el('div.empty', {}, 'Nothing has been said yet.'));
              if (atEnd) log.scrollTop = log.scrollHeight;
            }
          } catch { /* next time */ }
        };
        const timer = setInterval(() => { if (!document.hidden) pull(); }, 3000);
        state.stopChat = () => { stopped = true; clearInterval(timer); };
        pull();
        const p = t.person, row = (label, value) => (value ? el('div.lf-fact', {}, el('span', { text: label }), el('b', { text: value })) : null);
        return el('div', {},
          el('div.convo-head', {}, el('div.grow', {}, el('h2', {}, el('span', { text: p.name }), presHost),
            el('div.who', { text: `${t.roleSay}: ${it.what} · started ${whenFull(t.createdAt)}${t.status === 'closed' ? ` · closed by ${t.closedBy || 'staff'} ${whenFull(t.closedAt)}` : ''}` })),
            el(`span.pill${t.status === 'closed' ? '.lf-st-denied' : '.lf-st-approved'}`, { text: t.status === 'closed' ? 'Closed' : 'Open' })),
          el('div.panel-body.disc', {},
            el('div.lf-person', {},
              it.photos[0] ? el('img', { src: it.photos[0], alt: '' }) : null,
              el('div.lf-facts', {}, row('First name', p.first), row('Middle name', p.middle), row('Last name', p.last), row('Email', p.email), row('Account', p.account),
                row('Item', `${it.what}${it.status ? ` (${STATUS[it.status] || it.status})` : ''}`))),
            el('div.btnrow', {},
              itemOf(t.itemId) ? el('button.btn-sm', { type: 'button', onclick: () => { const i = itemOf(t.itemId); state.tab = i.status === 'found' ? 'found' : i.kind === 'lost' ? 'lost' : { pending: 'waiting', approved: 'board', denied: 'denied' }[i.status]; state.pick = `i${i.id}`; paint(); } }, 'See the item') : null,
              t.role === 'claimant' && c.found && it.status === 'approved' ? el('button.btn-sm', { type: 'button', onclick: async () => {
                if (!(await confirmBox({ title: `Give “${it.what}” to ${p.name}?`, body: 'It is marked as found and moves to the board’s Found list. Do this once you have checked it is theirs and handed it over.', confirmLabel: 'Mark as found' }))) return;
                act(() => api.patch(`/api/lostfound/staff/items/${it.id}`, { status: 'found', returnedTo: p.name }), `Marked as found — given to ${p.name}.`);
              } }, `Mark as found — given to ${p.first || p.name}`) : null,
              el('span.spacer'),
              t.status === 'open' && c.close ? el('button.btn-sm.btn-danger', { type: 'button', onclick: async () => {
                if (!(await confirmBox({ title: 'Close this chat?', body: `It is kept here under Closed, with ${p.name}’s details and everything said. For ${p.first || 'them'} the chat disappears.`, confirmLabel: 'Close chat', danger: true }))) return;
                act(async () => { await api.post(`/api/lostfound/staff/threads/${t.id}/close`); state.tab = 'closed'; }, 'Chat closed. It is under Closed.');
              } }, 'Close chat') : null),
            log,
            t.status !== 'open' ? el('div.cl-locked', {}, 'This chat is closed. It is kept here to read.')
              : !c.chat ? el('div.cl-locked', {}, 'You can read this chat but not write in it.')
              : Thread.composer({ placeholder: `Message ${p.first || p.name}`, emoji: true, onSend: async (text) => { await api.post(`/api/lostfound/staff/threads/${t.id}`, { body: text }); await pull(); } })));
      };

      let paneKey = '';
      function paint() {
        const count = (k) => (k === 'chats' || k === 'closed' ? threadsIn(k).length : itemsIn(k).length);
        const news = (k) => (k === 'waiting' ? itemsIn('waiting').length : k === 'chats' ? threadsIn('chats').reduce((n, t) => n + (t.unread ? 1 : 0), 0) : 0);
        fill(tabsHost, TABS.map(([k, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': state.tab === k ? 'true' : 'false', onclick: () => { state.tab = k; state.pick = null; paint(); } },
          label, el('span.count', { text: String(count(k)) }), k === 'chats' && news(k) ? el('i.pip.disc-pip', { text: String(news(k)) }) : null)));
        const list = isChatTab() ? threadsIn(state.tab) : itemsIn(state.tab);
        const keyOf = (x) => (isChatTab() ? `t${x.id}` : `i${x.id}`);
        if (!list.some((x) => keyOf(x) === state.pick)) state.pick = list[0] ? keyOf(list[0]) : null;
        fill(listHost, list.length ? list.map((x) => el('button.rolecard.lf-row', { type: 'button', 'aria-current': keyOf(x) === state.pick ? 'true' : 'false', onclick: () => { state.pick = keyOf(x); paint(); if (window.phoneFocus) phoneFocus('#view .two-col > .panel'); } },
          isChatTab()
            ? [el('div.top', {}, x.status === 'open' ? pres(x.presence, false) : null, el('b', { text: x.person.name }), x.unread ? el('i.pip.disc-pip', { text: String(x.unread) }) : null, el('span.rank', { text: ago(x.last ? x.last.at : x.createdAt) })),
               el('small', { text: `${x.roleSay}: ${(itemOf(x.itemId) || { what: 'removed item' }).what}` })]
            : [el('div.top', {}, x.photos[0] ? el('img.lf-mini', { src: x.photos[0], alt: '' }) : null, el('b', { text: x.what }), el('span.rank', { text: ago(x.createdAt) })),
               el('small', { text: [x.color, x.place, x.kind === 'lost' ? STATUS[x.status] : ''].filter(Boolean).join(' · ') || 'No details' })]))
          : el('div.hintline', {}, { waiting: 'Nothing is waiting to be approved.', board: 'Nothing is on the board.', found: 'Nothing has been given back yet.', denied: 'Nothing has been denied.', lost: 'Nobody has reported anything missing.', chats: 'No open chats.', closed: 'No closed chats yet.' }[state.tab]));
        /* The open chat is left alone while it is the same one, so what is being typed is kept. */
        const picked = state.pick ? (state.pick[0] === 't' ? state.data.threads.find((t) => `t${t.id}` === state.pick) : state.data.items.find((i) => `i${i.id}` === state.pick)) : null;
        const key = picked ? `${state.pick}:${state.pick[0] === 't' ? picked.status : JSON.stringify([picked.status, picked.returnedTo, threadsOf(picked.id).map((t) => [t.id, t.status, t.unread, t.presence])])}:${JSON.stringify(state.data.can)}` : 'none';
        if (key === paneKey) return;
        paneKey = key;
        if (state.stopChat) { state.stopChat(); state.stopChat = null; }
        fill(paneHost, !picked ? el('div.empty', {}, 'Pick something on the left.') : state.pick[0] === 't' ? chatPane(picked) : itemPane(picked));
      }

      await load();
      fill(host,
        Staff.header('Lost & Found', 'Reports of found and missing things, the board everybody sees, and the chats with the people who reported or claimed.',
          el('a.btn', { href: '/lost-found', target: '_blank', rel: 'noopener' }, 'Open the board')),
        el('div.view-body', {}, tabsHost, el('div.two-col', {}, listHost, paneHost)));
      /* Straight to what is waiting: a new report, else an unread chat. */
      if (!itemsIn('waiting').length && threadsIn('chats').some((t) => t.unread)) state.tab = 'chats';
      paneKey = ''; paint();
      const timer = setInterval(async () => { if (document.hidden) return; try { await load(); paint(); } catch { /* next time */ } }, 6000);
      Staff.onLeave(() => { clearInterval(timer); if (state.stopChat) { state.stopChat(); state.stopChat = null; } });
    },
  });
})();
