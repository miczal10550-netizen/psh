/* The staff chat: chats down the left, the conversation on the right.

   An open chat is for everybody who can use the staff chat. A private one is
   for the people and roles added to it -- that is where you add and remove
   staff from a specific chat. Whoever manages chats sees all of them.

   @Name, @Role and @everyone ping people; #name links to another chat. The
   server stores those as tokens (<@s:12>, <@r:support>, <@everyone>, <#5>) and
   this file draws them with whatever the name is today. */

(function () {
  const chat = { channels: [], roster: null, me: null, openId: null, messages: [], online: new Set(),
                 directory: { staff: [], roles: [] }, canPing: false, canPingEveryone: false };
  let poll = null;

  const current = () => chat.channels.find((c) => c.id === chat.openId) || null;
  /* May you do this in the chat that is open? Each chat can say its own thing
     about a role or a person; where it says nothing, your usual permission
     applies. (An older server does not send the per-chat answer.) */
  const here = (k) => {
    const c = current();
    if (c && c.can && k in c.can) return !!c.can[k];
    return k === 'ping' ? !!chat.canPing : k === 'pingEveryone' ? !!chat.canPingEveryone : chat.can[k];
  };
  const stopPoll = () => { clearInterval(poll); poll = null; };

  async function loadChannels() {
    const data = await api.get(`/api/chat/channels${chat.openId ? `?open=${chat.openId}` : ''}`);
    chat.channels = data.channels;
    chat.roster = data.roster || null;
    chat.me = data.me;
    chat.directory = data.directory || chat.directory;
    chat.muted = data.muted || null;          // this reader is muted: { until, reason } or null
    chat.mutes = data.mutes || [];            // for those who manage chats: who is muted
    /* Somebody changed their name or role: the messages already on screen
       take the new one straight away, without the chat being opened again. */
    let renamed = false;
    for (const m of chat.messages) {
      const p = /^staff:(\d+)$/.exec(m.who || '') ? chat.directory.staff.find((x) => `staff:${x.id}` === m.who) : null;
      if (p && (m.author !== p.name || (p.role && m.roleName !== p.role))) { m.author = p.name; if (p.role) m.roleName = p.role; renamed = true; }
      const q = m.replyWho && !m.replyGone ? chat.directory.staff.find((x) => `staff:${x.id}` === m.replyWho) : null;
      if (q && m.replyAuthor !== q.name) { m.replyAuthor = q.name; renamed = true; }
    }
    if (renamed && $('#chatlog')) setTimeout(() => { if ($('#chatlog')) drawLog(); }, 0);
    // What this person may do. An older server does not say, so fall back to what the role list implies.
    chat.can = data.can ? { editOwn: true, deleteOwn: true, history: true, dm: false, group: false, ...data.can } : { editOwn: true, deleteOwn: true, history: true, dm: false, group: false, send: true, attach: true, react: true, pin: Staff.can('chat.manage'), deleteAny: Staff.can('chat.manage'), manage: Staff.can('chat.manage') };
    chat.notifyOwn = data.notifyOwn === true;
    chat.canPing = !!data.canPing;
    chat.canPingEveryone = !!data.canPingEveryone;
    Staff.pips.chat = chat.channels.reduce((n, c) => n + (c.id === chat.openId ? 0 : c.unread), 0);
    Staff.paintPips();
  }

  /* Three kinds of conversation: a chat (in the list for everybody allowed),
     a direct message (two people) and a group (whoever its starter chose). */
  const kindOf = (c) => c.kind || 'chat';
  const label = (c) => (kindOf(c) === 'dm' ? `@${c.title}` : kindOf(c) === 'group' ? c.title : kindOf(c) === 'thread' ? c.name : `${c.private ? '+' : '#'}${c.name}`);
  /* A thread: a small chat inside a chat. It is on your list while you are in it. */
  const isThread = (c) => !!c && kindOf(c) === 'thread';
  const threadsOf = (c) => chat.channels.filter((t) => isThread(t) && t.thread && t.thread.parentId === c.id).sort((a, b) => (b.last || 0) - (a.last || 0));
  const personById = (id) => chat.directory.staff.find((x) => x.id === id) || null;

  /* ----- the order of the chats -----
     Somebody who manages the chats can drag one up or down the list (or use
     Move up / Move down on its right-click menu, which is the way on a
     phone). The order is the same for everybody. */
  let dragging = null;
  const chatIds = () => chat.channels.filter((c) => kindOf(c) === 'chat').map((c) => c.id);
  async function saveOrder(ids) {
    const rank = new Map(ids.map((id, i) => [id, i]));
    chat.channels = chat.channels.slice().sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e6) - (rank.has(b.id) ? rank.get(b.id) : 1e6));
    paintChannels();
    try { await api.put('/api/chat/order', { ids }); }
    catch (err) { toast(err.message, 'bad'); loadChannels().then(paintChannels).catch(() => {}); }
  }
  function moveChannel(id, step) {
    const ids = chatIds(), i = ids.indexOf(id), j = i + step;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(i, 1); ids.splice(j, 0, id);
    saveOrder(ids);
  }
  const dragToOrder = (c) => ({
    draggable: 'true',
    ondragstart: (e) => { dragging = c.id; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(c.id)); } catch { /* fine */ } e.currentTarget.classList.add('dragging'); },
    ondragend: (e) => { dragging = null; e.currentTarget.classList.remove('dragging'); $$('#chanlist .chan').forEach((n) => n.classList.remove('drop-above', 'drop-below')); },
    ondragover: (e) => {
      if (dragging === null || dragging === c.id) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      const r = e.currentTarget.getBoundingClientRect(), below = e.clientY > r.top + r.height / 2;
      $$('#chanlist .chan').forEach((n) => n.classList.remove('drop-above', 'drop-below'));
      e.currentTarget.classList.add(below ? 'drop-below' : 'drop-above');
    },
    ondrop: (e) => {
      if (dragging === null || dragging === c.id) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect(), below = e.clientY > r.top + r.height / 2;
      const ids = chatIds().filter((id) => id !== dragging);
      ids.splice(ids.indexOf(c.id) + (below ? 1 : 0), 0, dragging);
      dragging = null;
      saveOrder(ids);
    },
  });

  function paintChannels() {
    const host = $('#chanlist');
    if (!host) return;
    const badges = (c) => [
      // A ping gets its own louder badge; plain unread is a quiet count.
      c.id !== chat.openId && c.pings ? el('i.pip.ping', { text: kindOf(c) === 'dm' ? String(c.pings) : `@${c.pings}`, title: `${c.pings} for you` }) : null,
      c.id !== chat.openId && c.unread && !c.pings ? el('i.pip.quiet', { text: String(c.unread) }) : null,
    ];
    const row = (c) => {
      const k = kindOf(c);
      const p = k === 'dm' && c.other ? personById(c.other.id) : null;
      return el(`button.chan${k === 'chat' ? '' : k === 'thread' ? '.chan-thread' : '.chan-direct'}${c.unread && c.id !== chat.openId ? '.unread' : ''}`, { dataset: { id: c.id }, 'aria-current': c.id === chat.openId ? 'true' : 'false', onclick: () => openChannel(c.id),
        ...(k === 'chat' && chat.can.manage ? dragToOrder(c) : {}) },
        k === 'chat' ? el('span.hash', { text: c.private ? '+' : '#', title: c.private ? 'Private chat' : 'Open chat' })
          : k === 'thread' ? el('span.hash.thr', { text: '↳', title: c.thread && c.thread.private ? 'Private thread' : 'Thread' })
          : avatarNode(c.title, p ? p.color : '', p ? p.avatar : null, 'sm'),
        // The name, and (shown on a phone) what was last said there.
        el('span.chan-main', {},
          el('span.nm', { text: k === 'chat' ? c.name : c.title }),
          c.lastMessage ? el('small.chan-last', { text: k === 'dm' && c.lastMessage.author !== 'You' ? c.lastMessage.text : `${c.lastMessage.author}: ${c.lastMessage.text}` }) : el('small.chan-last.none', {}, 'No messages yet')),
        k === 'dm' && p && chat.online.has(`staff:${p.id}`) ? el('i.livedot', { title: 'On the site right now' }) : null,
        el('span.chan-meta', {}, c.lastMessage ? el('small.chan-time', { text: shortWhen(c.lastMessage.at) }) : null, badges(c)));
    };
    /* Today: the time. This week: the day. Before that: the date. */
    function shortWhen(iso) {
      const d = new Date(iso), now = new Date();
      const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
      if (days <= 0) return timeOnly(iso);
      if (days < 7) return d.toLocaleDateString([], { weekday: 'short' });
      return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }
    /* On a phone each heading has a + at its right end, in place of the "+ New ..." lines. */
    const plus = (label, action) => el('button.chan-plus', { type: 'button', title: label, 'aria-label': label, onclick: action }, Icon('plus'));
    const q = (chat.find || '').toLowerCase();
    const hit = (c) => !q || (kindOf(c) === 'chat' ? c.name : c.title).toLowerCase().includes(q) || (kindOf(c) === 'chat' && threadsOf(c).some((t) => t.name.toLowerCase().includes(q)));
    const chats = chat.channels.filter((c) => kindOf(c) === 'chat' && hit(c));
    const direct = chat.channels.filter((c) => kindOf(c) !== 'chat' && !isThread(c) && hit(c)).sort((a, b) => (b.last || 0) - (a.last || 0));
    const hadFocus = document.activeElement && document.activeElement.classList.contains('chan-find');
    /* A heading folds its group shut, like a category on a chat server, and
       stays so on this device. Shut, it still shows the chat that is open and
       any with something unread, so nothing new is hidden. A search opens
       every group. */
    let folded;
    try { folded = new Set(JSON.parse(Store.get('bell.chat.folded', '[]') || '[]')); } catch { folded = new Set(); }
    const isShut = (key) => !q && folded.has(key);
    const shownIn = (key, list) => (isShut(key) ? list.filter((c) => c.id === chat.openId || c.unread) : list);
    const fold = (key, text, list, extra) => {
      const waiting = isShut(key) ? list.reduce((n, c) => n + (c.id === chat.openId ? 0 : c.unread || 0), 0) : 0;
      return el(`div.chan-head${isShut(key) ? '.shut' : ''}`, {},
        el('button.chan-fold', { type: 'button', 'aria-expanded': isShut(key) ? 'false' : 'true', title: isShut(key) ? `Show ${text}` : `Hide ${text}`,
          onclick: () => { if (folded.has(key)) folded.delete(key); else folded.add(key); Store.set('bell.chat.folded', JSON.stringify(Array.from(folded))); paintChannels(); } },
          Icon('down'), el('span', {}, text), el('i', { text: String(list.length) }), waiting ? el('b.chan-fold-new', { text: String(waiting) }) : null),
        extra);
    };
    const showDirect = direct.length || chat.can.dm || chat.can.group;
    fill(host,
      chat.channels.length > 4 || q ? el('input.chan-find', { type: 'search', placeholder: 'Search chats', 'aria-label': 'Search chats', value: chat.find || '', oninput: (e) => { chat.find = e.target.value.trim(); paintChannels(); } }) : null,
      fold('chats', 'Channels', chats, chat.can.manage ? plus('New chat', () => editChannel(null)) : null),
      // Each chat, and under it the threads of it that you are in.
      shownIn('chats', chats).map((c) => [row(c), threadsOf(c).map(row)]),
      q && !chats.length && !direct.length ? el('div.chan-none', {}, 'No chats match.') : null,
      chat.can.manage ? el('button.btn-quiet.chan-add', { onclick: () => editChannel(null) }, '+ New chat') : null,
      showDirect ? fold('direct', 'Direct Messages', direct,
        chat.can.dm || chat.can.group ? plus('New message or group', (e) => Menu.open(e.currentTarget, [
          chat.can.dm ? { label: 'New message', hint: 'one person', onClick: newDm } : null,
          chat.can.group ? { label: 'New group', hint: 'several people', onClick: () => editGroup(null) } : null,
        ], { title: 'Start a conversation' })) : null) : null,
      shownIn('direct', direct).map(row),
      chat.can.dm ? el('button.btn-quiet.chan-add', { onclick: newDm }, '+ New message') : null,
      chat.can.group ? el('button.btn-quiet.chan-add', { onclick: () => editGroup(null) }, '+ New group') : null,
    );
    if (hadFocus) { const f = host.querySelector('.chan-find'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
  }

  /* Who can be written to: everybody on staff who is allowed into the chat, except you. */
  const reachable = () => chat.directory.staff.filter((p) => p.chats !== false && !p.off && p.id !== Staff.me.staffId);
  const personRow = (p, extra) => el('span.pickperson', {}, avatarNode(p.name, p.color, p.avatar, 'sm'),
    el('span', {}, el('b.rc', { style: RoleColor.style(p.color), text: p.name }), el('small', { text: (p.roles || [p.role]).filter(Boolean).join(', ') })), extra || null);

  /* Start, or go back to, a conversation with one person. */
  function newDm() {
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const list = el('div.picklist');
    const paint = (q) => {
      const hits = reachable().filter((p) => !q || p.name.toLowerCase().includes(q));
      fill(list, hits.length ? hits.map((p) => el('button.pickrow', { type: 'button', onclick: async () => {
        try {
          const c = (await api.post('/api/chat/dm', { staffId: p.id })).channel;
          close();
          await loadChannels();
          openChannel(c.id);
        } catch (err) { toast(err.message, 'bad'); }
      } }, personRow(p, chat.online.has(`staff:${p.id}`) ? el('i.livedot', { title: 'On the site right now' }) : null)))
        : el('div.empty', {}, q ? 'Nobody by that name.' : 'There is nobody else on staff to message yet.'));
    };
    const search = el('input', { type: 'search', placeholder: 'Find a person…', 'aria-label': 'Find a person', oninput: (e) => paint(e.target.value.trim().toLowerCase()) });
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal', {},
        el('h3', {}, 'New message'),
        el('p.dialog-lead', {}, 'A private conversation between the two of you. Every message notifies them.'),
        search, list,
        el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Cancel'))));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    paint('');
    if (!isTouch()) search.focus();
  }

  /* Open the direct message with one person, from anywhere in the console
     (the members list, a message's menu). */
  Staff.openDm = async (staffId) => {
    try {
      const c = (await api.post('/api/chat/dm', { staffId })).channel;
      Store.set('psh.chat.channel', c.id);
      if (Staff.current === 'chat') { await loadChannels(); openChannel(c.id); } else location.hash = 'chat';
    } catch (err) { toast(err.message, 'bad'); }
  };

  /* ------------------------------ / commands ------------------------------
     Typed at the start of a message: the command runs instead of being sent.
     "/" alone lists them; "//text" sends "/text" as an ordinary message.
     Who they are for is the same as the buttons: muting needs "Manage chats",
     strikes and suspending need "Add and manage staff". */
  const DUR = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|wk|weeks?)$/i;
  const minutesOf = (word) => {
    if (/^(perm|permanent|forever|indefinitely|until)$/i.test(word || '')) return 0;
    const m = DUR.exec(word || ''); if (!m) return null;
    const v = Number(m[1]), u = m[2][0].toLowerCase();
    return Math.round(v * (u === 'm' ? 1 : u === 'h' ? 60 : u === 'd' ? 1440 : 10080));
  };
  const spanText = (min) => (!min ? 'until unmuted' : min < 60 ? `${min} min` : min < 1440 ? `${+(min / 60).toFixed(1)} h` : min < 10080 ? `${+(min / 1440).toFixed(1)} days` : `${+(min / 10080).toFixed(1)} weeks`);
  /* "@Jane Doe the rest" -> the person and the rest. Longest names are tried first, so "Jane Doe" wins over "Jane". */
  function personIn(rest) {
    const s = rest.replace(/^@/, '').trim();
    const people = (chat.directory.staff || []).filter((p) => !p.off).sort((a, b) => b.name.length - a.name.length);
    const p = people.find((x) => s.toLowerCase() === x.name.toLowerCase() || s.toLowerCase().startsWith(`${x.name.toLowerCase()} `));
    if (!p) throw new Error(s ? `Nobody on staff called “${s.split(/\s+/).slice(0, 2).join(' ')}”. Start typing @ to pick them.` : 'Say who: @ and their name.');
    return { person: p, rest: s.slice(p.name.length).trim() };
  }
  const COMMANDS = [
    { name: 'help', usage: '/help', what: 'Show every command you can use', run: () => showHelp() },
    { name: 'mute', usage: '/mute @person 1h reason', what: 'Mute somebody (10m, 1h, 1d, 1w or perm)', can: () => chat.can.manage, run: async (rest) => {
      const { person, rest: after } = personIn(rest);
      const [first, ...more] = after.split(/\s+/).filter(Boolean);
      let min = minutesOf(first), reason = more.join(' ');
      if (min === null) { min = 60; reason = after; }   // no time given: an hour
      await api.put(`/api/chat/mutes/${person.id}`, { minutes: min, reason });
      await loadChannels(); paintChannel(); drawLog();
      return `${person.name} is muted ${min ? `for ${spanText(min)}` : 'until unmuted'}${reason ? ` — ${reason}` : ''}.`;
    } },
    { name: 'unmute', usage: '/unmute @person', what: 'Unmute somebody', can: () => chat.can.manage, run: async (rest) => {
      const { person } = personIn(rest);
      await api.del(`/api/chat/mutes/${person.id}`); await loadChannels(); paintChannel(); drawLog();
      return `${person.name} is unmuted.`;
    } },
    { name: 'strike', usage: '/strike @person reason', what: 'Give a strike (3 removes them from staff)', can: () => Staff.canGeneral('strike') || Staff.hasGrants(['strike']), run: async (rest) => {
      const { person, rest: reason } = personIn(rest);
      if (reason.length < 3) throw new Error('Add the reason: /strike @person reason');
      if (!(await confirmBox({ title: `Give ${person.name} a strike?`, body: `Reason: ${reason}. The third strike removes them from staff.`, confirmLabel: 'Give Strike', danger: true }))) return null;
      const out = await api.post(`/api/admin/staff/${person.id}/strikes`, { reason });
      return out.removed ? `${person.name} reached ${out.count} strikes and was removed from staff.` : `Strike ${out.count} given to ${person.name}.`;
    } },
    { name: 'suspend', usage: '/suspend @person 1d reason', what: 'Take their staff access away for a while', can: () => Staff.canGeneral('suspend') || Staff.hasGrants(['suspend']), run: async (rest) => {
      const { person, rest: after } = personIn(rest);
      const [first, ...more] = after.split(/\s+/).filter(Boolean);
      const min = minutesOf(first);
      if (!min) throw new Error('Say for how long: /suspend @person 1d reason (h, d or w)');
      const hours = Math.max(1, Math.round(min / 60)), reason = more.join(' ');
      if (!(await confirmBox({ title: `Suspend ${person.name}?`, body: `For ${spanText(hours * 60)}${reason ? ` — ${reason}` : ''}. Their staff access comes back by itself.`, confirmLabel: 'Suspend', danger: true }))) return null;
      await api.put(`/api/admin/staff/${person.id}/suspend`, { hours, reason });
      return `${person.name} is suspended for ${spanText(hours * 60)}.`;
    } },
    { name: 'unsuspend', usage: '/unsuspend @person', what: 'Lift a suspension', can: () => Staff.canGeneral('suspend') || Staff.hasGrants(['suspend']), run: async (rest) => {
      const { person } = personIn(rest);
      await api.put(`/api/admin/staff/${person.id}/suspend`, { hours: 0 });
      return `${person.name}'s suspension is lifted.`;
    } },
    { name: 'poll', usage: '/poll Question | Answer | Answer', what: 'Start a poll in this chat', can: () => canSendHere(), run: async (rest) => {
      const [question, ...options] = rest.split('|').map((x) => x.trim());
      if (!question || options.filter(Boolean).length < 2) throw new Error('Like this: /poll Pizza or tacos? | Pizza | Tacos');
      await api.post(`/api/chat/channels/${current().id}/polls`, { question, options: options.filter(Boolean) });
      await pull(); return 'Poll started.';
    } },
    { name: 'dm', usage: '/dm @person message', what: 'Send somebody a direct message', can: () => chat.can.dm, run: async (rest) => {
      const { person, rest: text } = personIn(rest);
      if (!text) { Staff.openDm(person.id); return null; }
      const ch = (await api.post('/api/chat/dm', { staffId: person.id })).channel;
      await api.post(`/api/chat/channels/${ch.id}/messages`, { body: text });
      return `Sent to ${person.name}.`;
    } },
    { name: 'topic', usage: '/topic new topic', what: 'Change this chat\'s topic', can: () => Staff.can('chat.manage') && current() && kindOf(current()) === 'chat', run: async (rest) => {
      await api.patch(`/api/chat/channels/${current().id}`, { topic: rest });
      await loadChannels(); paintChannel();
      return rest ? 'Topic changed.' : 'Topic cleared.';
    } },
    { name: 'me', usage: '/me does something', what: 'Say what you are doing, in italics', can: () => canSendHere(), send: (rest) => `*${Staff.me.displayName || chat.meName || 'I'} ${rest}*` },
    { name: 'shrug', usage: '/shrug message', what: 'Add ¯\\_(ツ)_/¯', can: () => canSendHere(), send: (rest) => `${rest ? `${rest} ` : ''}¯\\\_(ツ)\_/¯` },
  ];
  const myCommands = () => COMMANDS.filter((x) => !x.can || x.can());
  function showHelp() {
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } },
      el('div.modal.cmd-help', { role: 'dialog', 'aria-label': 'Commands' },
        el('h3', {}, 'Commands'),
        el('p.hintline', {}, 'Type them at the start of a message. Start a message with // to send it as it is.'),
        el('div.cmd-list', {}, myCommands().map((x) => el('div.cmd-row', {}, el('code', { text: x.usage }), el('span', { text: x.what })))),
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: () => back.remove() }, 'Close'))));
    document.body.append(back);
    return null;
  }
  /* -> the text to send instead, or null when the command did it all. Throws
     with what to type when it was not understood. */
  async function runCommand(text) {
    const m = /^\/(\w+)\s*([\s\S]*)$/.exec(text.trim());
    const cmd = m && COMMANDS.find((x) => x.name === m[1].toLowerCase());
    if (!cmd) throw new Error(`There is no ${m ? `/${m[1]}` : 'such'} command. Type /help to see them.`);
    if (cmd.can && !cmd.can()) throw new Error(`Your role cannot use /${cmd.name}.`);
    const rest = m[2].trim();
    if (cmd.send) { if (!rest && cmd.name === 'me') throw new Error(`Like this: ${cmd.usage}`); return cmd.send(rest); }
    const said = await cmd.run(rest);
    if (said) toast(said, 'good');
    return null;
  }

  /* Open one chat from anywhere in the console (Flags uses it). */
  Staff.openChat = async (id) => {
    Store.set('psh.chat.channel', id);
    if (Staff.current === 'chat') { await loadChannels(); openChannel(id); } else location.hash = 'chat';
  };

  /* Flag a message by hand: what is wrong with it, and a note. */
  async function flagMessage(m) {
    const kinds = [['spam', 'Spam'], ['language', 'Bad language'], ['mean', 'Being mean'], ['ragebait', 'Rage bait'], ['argument', 'Starting an argument'], ['other', 'Something else']];
    const done = await Staff.dialog({
      title: `Flag ${m.author.split(' ')[0]}'s message`, saveLabel: 'Flag Message',
      body: 'It goes to the people who handle flags, with a copy of the message. They do not see it as coming from you unless they can see flags.',
      fields: [
        el('label.field', {}, el('span', {}, 'What is wrong with it'), el('select', { name: 'kind' }, kinds.map(([v, l]) => el('option', { value: v }, l)))),
        el('label.field', {}, el('span', {}, 'Note (optional)'), el('input', { type: 'text', name: 'note', maxlength: 200, autocomplete: 'off' })),
      ],
      onSave: (form) => api.post('/api/flags/report', { messageId: m.id, kind: form.elements.kind.value, note: form.elements.note.value }),
    });
    if (done) toast('Flagged. Thank you.', 'good');
  }

  /* Start a group, or (for its starter) change its name and who is in it. */
  async function editGroup(c) {
    const picked = new Set(c ? c.staff.filter((id) => id !== Staff.me.staffId) : []);
    const people = reachable();
    const saved = await Staff.dialog({
      title: c ? 'Group settings' : 'New group',
      body: 'Only the people in a group can see it. Messages notify somebody only when they are @-ed.',
      saveLabel: c ? 'Save' : 'Create group',
      fields: [
        el('label.field', {}, el('span', {}, 'Name'), el('input', { name: 'name', type: 'text', maxlength: 40, value: c ? c.title : '', placeholder: 'optional — otherwise the names of who is in it', autocomplete: 'off' })),
        el('div.field', {}, el('span', {}, 'People'),
          people.length ? el('div.picklist', {}, people.map((p) => el('label.pickrow.check', {},
            el('input', { type: 'checkbox', checked: picked.has(p.id), onchange: (e) => { e.target.checked ? picked.add(p.id) : picked.delete(p.id); } }),
            personRow(p)))) : el('div.hintline', {}, 'There is nobody else on staff to add yet.')),
      ],
      onSave: async (form) => {
        const body = { name: form.elements.name.value, staff: Array.from(picked) };
        return (c ? await api.patch(`/api/chat/groups/${c.id}`, body) : await api.post('/api/chat/groups', body)).channel;
      },
    });
    if (!saved) return;
    await loadChannels();
    if (c) { paintChannels(); paintChannel(); } else openChannel(saved.id);
  }

  async function leaveGroup(c) {
    if (!(await confirmBox({ title: `Leave ${c.title}?`, body: 'You stop seeing this group and its messages. Somebody in it would have to add you again.', confirmLabel: 'Leave', danger: true }))) return;
    try {
      await api.post(`/api/chat/groups/${c.id}/leave`);
      stopPoll(); chat.openId = null;
      await loadChannels();
      const next = chat.channels.find((x) => kindOf(x) === 'chat') || chat.channels[0];
      if (next) openChannel(next.id); else { paintChannels(); paintChannel(); }
    } catch (err) { toast(err.message, 'bad'); }
  }

  /* A direct message leaves the list: closed (mine only, nothing lost) or deleted (for both). */
  async function dropDm(c, remove) {
    if (remove && !(await confirmBox({ title: `Delete your messages with ${c.title}?`, body: `Every message and file in this conversation is deleted for good, for you and for ${c.title}. To only take it off your list, use Close instead.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      if (remove) await api.del(`/api/chat/dm/${c.id}`); else await api.post(`/api/chat/dm/${c.id}/close`);
      const wasOpen = chat.openId === c.id;
      if (wasOpen) { stopPoll(); chat.openId = null; }
      await loadChannels();
      if (wasOpen) {
        const next = chat.channels.find((x) => kindOf(x) === 'chat') || chat.channels[0];
        if (next) openChannel(next.id); else { paintChannels(); paintChannel(); }
      } else paintChannels();
      toast(remove ? 'Deleted.' : 'Closed. It comes back when one of you writes.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }

  /* A stored message body -> text with the pings and chat links drawn in. */
  const TOKEN = /<@s:(\d+)>|<@r:([a-z0-9_-]+)>|<@everyone>|<#(\d+)>/g;
  function format(text) {
    const body = String(text || '').replace(/<thread:\d+>/g, 'started a thread');
    const out = [];
    let last = 0, m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(body))) {
      if (m.index > last) out.push(...rich(body.slice(last, m.index)));
      if (m[1]) {
        const s = chat.directory.staff.find((x) => String(x.id) === m[1]);
        out.push(el('span.ping', { text: `@${s ? s.name : 'someone who has left'}`, title: s ? (s.roles || []).join(', ') : '' }));
      } else if (m[2]) {
        const r = chat.directory.roles.find((x) => x.key === m[2]);
        out.push(el('span.ping.role', { style: r ? RoleColor.style(r.color) : null, text: `@${r ? r.name : 'a deleted role'}`, title: 'Everybody with this role' }));
      } else if (m[3]) {
        const c = chat.channels.find((x) => String(x.id) === m[3]);
        out.push(c
          ? el('a.chatlink', { href: '#chat', title: `Go to ${c.name}`, onclick: (e) => { e.preventDefault(); openChannel(c.id); } }, `${c.private ? '+' : '#'}${c.name}`)
          : el('span.chatlink.gone', { text: '#a chat you are not in' }));
      } else {
        out.push(el('span.ping.all', { text: '@everyone', title: 'Everybody in this chat' }));
      }
      last = m.index + m[0].length;
    }
    if (last < body.length) out.push(...rich(body.slice(last)));
    return out;
  }

  /* Light formatting inside plain text: `code`, **bold**, *italic*,
     ~~struck~~, and web addresses become links. Built as nodes, never as html. */
  const RICH = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>"']+)|(\|\|[^|\n]+\|\|)|(^> ?[^\n]+$)/gm;
  function rich(text) {
    const out = [];
    let last = 0, m;
    RICH.lastIndex = 0;
    while ((m = RICH.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      if (m[1]) out.push(el('code.cl-code', { text: m[1].slice(1, -1) }));
      else if (m[2]) out.push(el('b', { text: m[2].slice(2, -2) }));
      else if (m[3]) out.push(el('s', { text: m[3].slice(2, -2) }));
      else if (m[4]) out.push(el('i', { text: m[4].slice(1, -1) }));
      // ||hidden|| stays covered until it is clicked; "> " at the start of a line is a quote.
      else if (m[6]) out.push(el('span.cl-spoiler', { role: 'button', tabindex: '0', title: 'Click to show', text: m[6].slice(2, -2),
        onclick: (e) => { e.stopPropagation(); e.currentTarget.classList.add('shown'); e.currentTarget.removeAttribute('title'); },
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.classList.add('shown'); } } }));
      else if (m[7]) out.push(el('span.cl-quote', { text: m[7].replace(/^> ?/, '') }));
      else {
        const tail = /[.,!?;:)\]]+$/.exec(m[5]);
        const url = tail ? m[5].slice(0, -tail[0].length) : m[5];
        out.push(el('a.cl-link', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url }));
        if (tail) out.push(tail[0]);
      }
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  /* What to offer after an @ or a #. */
  function suggest(sign, q) {
    if (sign === '#') {
      return chat.channels.filter((c) => kindOf(c) === 'chat' && c.name.includes(q))
        .map((c) => ({ label: `${c.private ? '+' : '#'}${c.name}`, sub: c.topic || (c.private ? 'private chat' : 'open chat'), insert: `#${c.name}` }));
    }
    const out = [];
    if (here('pingEveryone') && 'everyone'.startsWith(q)) out.push({ label: '@everyone', sub: 'everybody who can see this chat', insert: '@everyone' });
    if (here('ping')) {
      for (const r of chat.directory.roles) if (r.name.toLowerCase().includes(q)) out.push({ label: `@${r.name}`, sub: 'role — everybody who has it', insert: `@${r.name}` });
      for (const s of chat.directory.staff) if (!s.off && s.name.toLowerCase().includes(q)) out.push({ label: `@${s.name}`, sub: (s.roles || [s.role]).join(', '), insert: `@${s.name}` });
    }
    // Names that start with what was typed come before names that only contain it.
    return out.sort((a, b) => (b.label.toLowerCase().startsWith(`@${q}`) ? 1 : 0) - (a.label.toLowerCase().startsWith(`@${q}`) ? 1 : 0));
  }

  /* The color a message's author has today -- their top role's. */
  const colorOf = (who) => {
    const m = /^staff:(\d+)$/.exec(who || '');
    const s = m ? chat.directory.staff.find((x) => String(x.id) === m[1]) : null;
    return s ? s.color : '';
  };

  /* A stored body back to what somebody would type: "@Priya", "#leads". */
  const typedForm = (body) => body.replace(TOKEN, (all, staff, role, channel) => {
    if (staff) { const s = chat.directory.staff.find((x) => String(x.id) === staff); return s ? `@${s.name}` : '@someone'; }
    if (role) { const r = chat.directory.roles.find((x) => x.key === role); return r ? `@${r.name}` : '@role'; }
    if (channel) { const c = chat.channels.find((x) => String(x.id) === channel); return c ? `#${c.name}` : '#chat'; }
    return '@everyone';
  }).replace(/<thread:\d+>/g, 'started a thread').replace(/​/g, '');

  const snippet = (body, n = 120) => { const t = typedForm(body).replace(/\s+/g, ' '); return t.length > n ? `${t.slice(0, n)}…` : t; };

  const QUICK = ['👍', '❤️', '😂'];
  /* May this person write in the open chat? (Their role, and whether the chat is read-only.) */
  const canSendHere = () => { const c = current(); return !!c && (c.canSend === undefined ? chat.can.send : c.canSend); };
  /* The staff ID behind a message, as the directory has it today. */
  const personOf = (who) => { const m = /^staff:(\d+)$/.exec(who || ''); return m ? chat.directory.staff.find((x) => String(x.id) === m[1]) || null : null; };

  /* Somebody's profile: picture, roles, status and what they wrote about themselves. */
  function showProfile(who, fallbackName) {
    const p = personOf(who);
    const name = p ? p.name : fallbackName;
    const editable = p && (Staff.can('staff.roles') || Staff.can('staff.manage') || Staff.can('staff.temp')) && Staff.roleEditor && (p.id !== Staff.me.staffId || Staff.me.isOwner);
    /* The same card as the members list (staff-members.js). */
    Staff.profileCard({
      name, color: p ? p.color : '', avatar: p ? p.avatar : null, title: p ? p.title : '', status: p ? p.status : '',
      presence: p ? (chat.online.has(who) ? 'online' : (p.presence || 'offline')) : null, about: p ? p.about : '',
      roles: !p ? el('p.pc-gone', {}, 'This person is no longer on staff.')
        : editable ? Staff.roleEditor(p.id, () => loadChannels().catch(() => {}))
          : el('div.pc-roles', {}, (p.roleChips || []).map((r) => roleChip(r))),
      actions: [
        p && !p.off && p.id !== Staff.me.staffId && Staff.vcCall && Staff.can('vc.use') ? (close) => el('button.btn-quiet', { type: 'button', onclick: () => { close(); Staff.vcCall(p.id, false); } }, 'Call') : null,
        p && p.id === Staff.me.staffId && Staff.vcTestCall && Staff.can('vc.use') ? (close) => el('button.btn-quiet', { type: 'button', onclick: () => { close(); Staff.vcTestCall('voice'); } }, 'Test Call') : null,
        p && !p.off && p.id !== Staff.me.staffId && chat.can.dm ? (close) => el('button.btn-quiet', { type: 'button', onclick: () => { close(); Staff.openDm(p.id); } }, 'Message') : null,
        p && !p.off && here('ping') && chat.can.send ? (close) => el('button.btn-quiet', { type: 'button', onclick: () => {
          close();
          const box = $('#chatpane .chatbox textarea');
          if (box) { box.value = `${box.value}${box.value && !/\s$/.test(box.value) ? ' ' : ''}@${p.name} `; box.focus(); box.dispatchEvent(new Event('input')); }
        } }, 'Ping in this chat') : null,
      ],
    });
  }

  const swap = (message) => { chat.messages = chat.messages.map((x) => (x.id === message.id ? message : x)); drawLog(); };
  const atBottom = (log) => log.scrollHeight - log.scrollTop - log.clientHeight < 80;

  async function react(m, emoji) {
    try { swap((await api.post(`/api/chat/messages/${m.id}/react`, { emoji })).message); }
    catch (err) { toast(err.message, 'bad'); }
  }

  async function pin(m, pinned) {
    try {
      swap((await api.post(`/api/chat/messages/${m.id}/pin`, { pinned })).message);
      toast(pinned ? 'Pinned. Find it under Pinned at the top of the chat.' : 'Unpinned.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }

  /* How far a message of yours has got: Sent, Delivered, Read. With one other
     person it is one word; with several it is a count, and tapping it names
     them. (An older server sends no receipts: nothing is shown.) */
  function receipt(m) {
    const people = chat.receipts || [];
    if (!people.length) return null;
    const read = people.filter((p) => p.read >= m.id), got = people.filter((p) => p.delivered >= m.id);
    const one = people.length === 1;
    const state = read.length === people.length ? 'read' : read.length ? 'partread' : got.length ? 'delivered' : 'sent';
    const text = one ? (read.length ? 'Read' : got.length ? 'Delivered' : 'Sent')
      : read.length === people.length ? 'Read by everyone'
      : read.length ? `Read by ${read.length} of ${people.length}`
      : got.length === people.length ? 'Delivered' : got.length ? `Delivered to ${got.length} of ${people.length}` : 'Sent';
    const names = (list) => list.map((p) => p.name).join(', ') || 'nobody yet';
    const waiting = people.filter((p) => p.delivered < m.id);
    const detail = one ? `${people[0].name}: ${text.toLowerCase()}${!got.length && people[0].devices === 0 ? '. They have no device set up for notifications, so they will see it when they next open the site.' : ''}`
      : `Read by: ${names(read)}\nDelivered to: ${names(got.filter((p) => p.read < m.id))}${waiting.length ? `\nNot yet: ${names(waiting)}` : ''}`;
    return el(`button.cl-receipt.${state}`, { type: 'button', title: detail, onclick: (e) => {
      e.stopPropagation();
      if (one) return toast(detail, '');
      Menu.open(e.currentTarget, [
        ...read.map((p) => ({ label: p.name, hint: 'read', onClick: () => {} })),
        ...got.filter((p) => p.read < m.id).map((p) => ({ label: p.name, hint: 'delivered', onClick: () => {} })),
        ...waiting.map((p) => ({ label: p.name, hint: p.devices === 0 ? 'no device for notifications' : 'not yet', onClick: () => {} })),
      ], { title: 'Who has seen this message' });
    } }, el('span.cl-ticks', { 'aria-hidden': 'true' }, state === 'sent' ? '✓' : '✓✓'), el('span', { text }));
  }

  /* ------------------------------ polls in a chat ------------------------------
     A message whose body is <poll:ID> is drawn as the poll: its answers as
     buttons until you vote, then bars with the counts. The same node is kept
     across redraws (like a video's player), and refreshed every few seconds. */
  const polls = new Map();   // id -> { node, data }
  function pollNode(id) {
    let p = polls.get(id);
    if (!p) { p = { node: el('div.cpoll', {}, el('div.cpoll-q', {}, 'Loading the poll…')), data: null }; polls.set(id, p); refreshPoll(id); }
    return p.node;
  }
  async function refreshPoll(id) {
    const p = polls.get(id);
    if (!p) return;
    try { p.data = (await api.get(`/api/polls/${id}`)).poll; } catch (err) { fill(p.node, el('div.cpoll-q', { text: err.status === 404 ? 'This poll was deleted.' : 'The poll did not load.' })); return; }
    paintPoll(p);
  }
  function paintPoll(p) {
    const d = p.data, numbers = d.total !== null;
    const top = numbers ? Math.max(1, ...d.options.map((o) => o.votes)) : 1;
    const mine = Store.get(`bell.poll.${d.id}`, '');
    fill(p.node,
      el('div.cpoll-head', {}, el('span.cpoll-tag', {}, 'Poll'), el('b.cpoll-q', { text: d.question }), d.open ? null : el('span.pill', {}, 'Closed')),
      el('div.cpoll-opts', {}, d.options.map((o) => d.canVote
        ? el('button.cpoll-opt.pick', { type: 'button', onclick: async (e) => {
            e.stopPropagation(); e.currentTarget.disabled = true;
            try { p.data = (await api.post(`/api/polls/${d.id}/vote`, { option: o.id })).poll; Store.set(`bell.poll.${d.id}`, o.id); paintPoll(p); }
            catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
          } }, el('span', { text: o.text }))
        : el(`div.cpoll-opt${mine === o.id ? '.mine' : ''}`, {},
            numbers ? el('i.cpoll-bar', { style: { width: `${o.votes ? Math.max(3, Math.round((o.votes / top) * 100)) : 0}%` } }) : null,
            el('span', { text: o.text }),
            numbers ? el('b', { text: `${o.votes} · ${d.total ? Math.round((o.votes / d.total) * 100) : 0}%` }) : null))),
      el('div.cpoll-foot', {},
        el('span', { text: numbers ? `${d.total} vote${d.total === 1 ? '' : 's'}` : 'Results after you vote' }),
        d.open && (d.mine || chat.can.manage) ? el('button.btn-sm', { type: 'button', onclick: async (e) => {
          e.stopPropagation();
          try { await api.post(`/api/chat/polls/${d.id}/close`); refreshPoll(d.id); } catch (err) { toast(err.message, 'bad'); }
        } }, 'Close Poll') : null));
  }
  setInterval(() => { if (!document.hidden && Staff.current === 'chat') for (const [id, p] of polls) if (p.node.isConnected && p.data && p.data.open) refreshPoll(id); }, 6000);

  async function newPoll() {
    const c = current();
    if (!c) return;
    const answers = el('div.poll-new');
    const row = () => el('input', { type: 'text', maxlength: 100, placeholder: `Answer ${answers.children.length + 1}`, 'aria-label': 'An answer' });
    answers.append(row(), row());
    const more = el('button.btn-sm', { type: 'button', onclick: () => { if (answers.children.length < 10) answers.append(row()); more.disabled = answers.children.length >= 10; } }, 'Add Answer');
    const made = await Staff.dialog({
      title: `New Poll in ${label(c)}`, saveLabel: 'Post Poll', wide: true,
      body: 'Everybody who can see this chat can vote once. Everybody sees the totals; each vote is kept in the database.',
      fields: [
        el('label.field', { 'data-field': 'question' }, el('span', {}, 'Question'), el('input', { name: 'question', type: 'text', maxlength: 200, required: true, autocomplete: 'off' })),
        el('div.field', { 'data-field': 'options' }, el('span', {}, 'Answers (2 to 10)'), answers, more),
      ],
      onSave: (form) => api.post(`/api/chat/channels/${c.id}/polls`, { question: form.elements.question.value, options: Array.from(answers.querySelectorAll('input')).map((i) => i.value), fromDevice: null }),
    });
    if (made) await pull();
  }

  /* ------------------------------- muting -------------------------------
     For those who manage chats: mute somebody for a while, or until unmuted. */
  const MUTE = [[5, '5 minutes'], [60, '1 hour'], [360, '6 hours'], [1440, '1 day'], [10080, '1 week'], [0, 'Until I unmute them']];
  const mutedNow = (staffId) => (chat.mutes || []).find((m) => m.staffId === staffId) || null;
  async function mute(staffId, name, anchor) {
    Menu.open(anchor, MUTE.map(([minutes, text]) => ({ label: text, onClick: async () => {
      try { await api.put(`/api/chat/mutes/${staffId}`, { minutes }); toast(minutes ? `${name} is muted for ${text}.` : `${name} is muted until you unmute them.`, 'good'); await loadChannels(); paintChannel(); drawLog(); }
      catch (err) { toast(err.message, 'bad'); }
    } })), { title: `Mute ${name}` });
  }
  async function unmute(staffId, name) {
    try { await api.del(`/api/chat/mutes/${staffId}`); toast(`${name} is unmuted.`, 'good'); await loadChannels(); paintChannel(); drawLog(); }
    catch (err) { toast(err.message, 'bad'); }
  }
  /* The members list beside the chat asks these too. */
  Staff.chatMod = {
    can: (id) => !!(chat.can && chat.can.manage) || Staff.can('staff.mute') || (id != null && Staff.granted('mute', id)),
    muted: (id) => !!mutedNow(id),
    mute: (id, name, anchor) => mute(id, name, anchor),
    unmute: (id, name) => unmute(id, name),
  };

  /* The little bar that floats over a message: quick reactions, then what
     you can do with it. */
  function tools(m) {
    const own = m.who === chat.me;
    const act = (label, fn, cls = '') => el(`button.cl-tool${cls}`, { type: 'button', onclick: (e) => { e.stopPropagation(); fn(e.target); } }, label);
    const c = current();
    /* The line that announces a thread: it can be opened or deleted, nothing else. */
    if (m.threadNote) return el('div.cl-tools', {},
      m.thread ? act('Open thread', () => openThread(m.thread.id)) : null,
      (own && chat.can.deleteOwn !== false) || here('deleteAny') ? act('Delete', () => removeMessage(m), '.danger') : null);
    return el('div.cl-tools', {},
      (here('react') ? QUICK : []).map((ch) => el('button.cl-tool.emo', { type: 'button', title: `React with ${ch}`, 'aria-label': `React with ${ch}`, onclick: (e) => { e.stopPropagation(); react(m, ch); } }, ch)),
      here('react') ? act('React', (button) => EmojiPicker.open(button, (ch) => react(m, ch))) : null,
      canSendHere() ? act('Reply', () => startReply(m)) : null,
      m.thread ? act('Open thread', () => openThread(m.thread.id)) : c && kindOf(c) === 'chat' && here('threadCreate') ? act('Thread', () => newThread(c, m)) : null,
      own && chat.can.editOwn !== false && canSendHere() ? act('Edit', () => editMessage(m)) : null,
      here('pin') ? act(m.pinnedAt ? 'Unpin' : 'Pin', () => pin(m, !m.pinnedAt)) : null,
      m.body ? act('Copy', (button) => Staff.copy(typedForm(m.body), button)) : null,
      (own && chat.can.deleteOwn !== false) || here('deleteAny') ? act('Delete', () => removeMessage(m), '.danger') : null,
    );
  }

  function row(m, joined) {
    const files = m.files || [], reactions = m.reactions || [];
    const node = el(`div.cl-msg${m.who === chat.me ? '.mine' : '.theirs'}${joined ? '.joined' : ''}${m.pingsMe ? '.pinged' : ''}${chat.openTools === m.id ? '.open' : ''}`, {
      dataset: { id: m.id },
      // On a touch screen there is no pointing at a message: tapping it shows its bar.
      onclick: (e) => {
        if (e.target.closest('a, button, .cl-receipt')) return;
        chat.openTools = chat.openTools === m.id ? null : m.id;
        $$('#chatlog .cl-msg.open').forEach((n) => n.classList.remove('open'));
        if (chat.openTools === m.id) node.classList.add('open');
      },
    },
      m.replyTo ? el(`${m.replyGone ? 'div' : 'button'}.cl-reply`, { type: m.replyGone ? null : 'button', title: m.replyGone ? null : 'Go to that message', onclick: m.replyGone ? null : () => jumpTo(m.replyTo) },
        m.replyGone ? el('i', {}, 'Replying to a message that was deleted')
          : [el('span', {}, 'Replying to '), el('b.rc', { style: RoleColor.style(colorOf(m.replyWho)), text: m.replyAuthor }), el('span.q', {}, m.replyBody ? format(m.replyBody) : 'a file')]) : null,
      el('div.cl-row', {},
        joined
          ? el('span.cl-gutter', { text: timeOnly(m.createdAt) })
          : el('button.cl-avatar-btn', { type: 'button', title: `${m.author} — see profile`, 'aria-label': `${m.author} — see profile`, onclick: () => showProfile(m.who, m.author) },
              avatarNode(m.author, colorOf(m.who), (personOf(m.who) || {}).avatar || null)),
        el('div.cl-main', {},
          joined ? null : el('div.cl-head', {},
            el('button.cl-name', { type: 'button', title: 'See profile', onclick: () => showProfile(m.who, m.author) }, roleName(m.author, colorOf(m.who))),
            m.roleName ? el('span.cl-role', { text: m.roleName }) : null,
            chat.online.has(m.who) ? el('span.cl-here', { title: 'On the site right now' }, 'here now') : null,
            el('span.cl-when', { text: `${dayLabel(m.createdAt)} at ${timeOnly(m.createdAt)}`, title: new Date(m.createdAt).toLocaleString() })),
          m.threadNote ? el('div.cl-text.cl-threadnote', {}, m.thread ? 'started a thread:' : 'started a thread that is closed to you or was deleted.') :
          /^<poll:\d+>$/.test(m.body || '') ? pollNode(Number(/\d+/.exec(m.body)[0])) :
          m.body || m.editedAt ? el('div.cl-text', {}, format(m.body),
            m.editedAt ? el('small.cl-edited', { title: `Edited ${new Date(m.editedAt).toLocaleString()}` }, ' (edited)') : null) : null,
          files.length ? el('div.chatfiles', {}, files.map((f) => {
            const url = `/api/chat/files/${f.id}`;
            /* A player keeps its place when the chat is drawn again (which
               happens every time anything in it changes): the same node is
               put back, not a fresh one that would start from the beginning. */
            if (!mediaNodes.has(f.id)) {
              const save = el('a.chatsave', { href: `${url}?download`, download: f.name, title: `Download ${f.name}`, 'aria-label': `Download ${f.name}` }, Icon('download'), el('span', {}, 'Download'));
              const caption = el('div.chatcap', {}, el('span.chatcap-name', {}, el('b', { text: f.name }), el('small', { text: Thread.size(f.size) })), save);
              mediaNodes.set(f.id, f.image
                ? el('div.chatmedia', {}, el('a.chatimg', { href: url, target: '_blank', rel: 'noopener', title: `${f.name} — open full size` }, el('img', { src: url, alt: f.name, loading: 'lazy' })), caption)
                : f.video ? el('div.chatmedia.video', {}, el('video', { src: url, controls: true, preload: 'metadata', playsinline: true }), caption)
                : f.audio ? el('div.chatmedia.audio', {}, el('audio', { src: url, controls: true, preload: 'none' }), caption)
                : el('div.chatmedia.plain', {}, caption));
            }
            return mediaNodes.get(f.id);
          })) : null,
          reactions.length ? el('div.cl-reacts', {}, reactions.map((r) => el('button.cl-react', {
            type: 'button', 'aria-pressed': r.mine ? 'true' : 'false',
            title: `${r.names.join(', ')} reacted with ${r.emoji}${r.mine ? ' — click to take yours off' : ''}`,
            disabled: !here('react'),
            onclick: () => react(m, r.emoji),
          }, el('span', { text: r.emoji }), el('b', { text: String(r.count) })))) : null,
          m.thread ? threadChip(m.thread) : null,
          m.pinnedAt ? el('div.cl-pinnote', { text: `Pinned${m.pinnedBy ? ` by ${m.pinnedBy}` : ''}` }) : null,
          // Under your own message: how far it has got.
          m.who === chat.me ? receipt(m) : null,
          // Shown under the last bubble of a run, on a phone.
          el('div.cl-stamp', { text: timeOnly(m.createdAt), title: new Date(m.createdAt).toLocaleString() }),
        )),
      tools(m),
    );
    return node;
  }

  function drawLog() {
    const log = $('#chatlog');
    if (!log) return;
    const c = current();
    const stuck = !log.dataset.drawn || atBottom(log);
    const fromBottom = log.scrollHeight - log.scrollTop;
    log.dataset.drawn = '1';

    const kids = [];
    if (chat.more && here('history') !== false) kids.push(el('button.btn-sm.cl-older', { type: 'button', onclick: (e) => loadOlder(e.target) }, 'Load older messages'));
    else if (c && chat.more) kids.push(el('div.cl-start', {}, el('span', {}, 'Older messages are hidden from your role.')));
    else if (c) kids.push(el('div.cl-start', {}, el('b', { text: kindOf(c) === 'dm' ? `This is the start of your conversation with ${c.title}` : `This is the start of ${label(c)}` }), c.topic ? el('span', { text: c.topic }) : null));
    if (!chat.messages.length) kids.push(el('div.empty', {}, 'No messages yet'));

    let lastDay = null, last = null, newDrawn = false, lastNode = null;
    for (const m of chat.messages) {
      const day = new Date(m.createdAt).toDateString();
      if (day !== lastDay) { kids.push(el('div.cl-day', {}, el('span', { text: dayLabel(m.createdAt) }))); lastDay = day; last = null; }
      // Where you had read up to when you opened the chat.
      if (!newDrawn && chat.newFrom != null && m.id > chat.newFrom && m.who !== chat.me) { kids.push(el('div.cl-new', {}, el('span', {}, 'New'))); newDrawn = true; last = null; }
      const joined = !!last && !m.replyTo && last.who === m.who && last.author === m.author
        && new Date(m.createdAt) - new Date(last.createdAt) < 5 * 60000;
      const node = row(m, joined);
      // The message before this one ended a run if this one starts a new one.
      if (lastNode && !joined) lastNode.classList.add('runend');
      lastNode = node;
      // Only what has arrived since the last draw moves in; the rest stays put.
      if (chat.drawnTo && m.id > chat.drawnTo) node.classList.add('fresh');
      kids.push(node);
      last = m;
    }
    if (lastNode) lastNode.classList.add('runend');
    log.classList.toggle('two', !!c && kindOf(c) === 'dm');
    fill(log, kids);
    chat.drawnTo = chat.messages.length ? chat.messages[chat.messages.length - 1].id : (chat.drawnTo || 0);
    if (stuck) { log.scrollTop = log.scrollHeight; chat.missed = 0; }
    else if (chat.keepPlace) log.scrollTop = log.scrollHeight - fromBottom;   // older messages were added above
    chat.keepPlace = false;
    paintJump();
  }

  /* "Jump to latest", shown while you are scrolled up reading older messages. */
  function paintJump() {
    const log = $('#chatlog'), btn = $('#jumplatest');
    if (!log || !btn) return;
    const away = !atBottom(log);
    if (!away) chat.missed = 0;
    btn.hidden = !away;
    btn.textContent = chat.missed ? `${chat.missed} new message${chat.missed === 1 ? '' : 's'} — jump to latest` : 'Jump to latest';
  }

  function paintTyping() {
    const line = $('#typingline');
    if (!line) return;
    const names = chat.typing || [];
    const words = !names.length ? ''
      : names.length === 1 ? `${names[0]} is typing`
      : names.length === 2 ? `${names[0]} and ${names[1]} are typing`
      : 'Several people are typing';
    fill(line, words ? [el('span.typing-dots', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('span', { text: words })] : null);
  }

  async function loadOlder(button) {
    const first = chat.messages[0];
    if (!first) return;
    await Staff.busy(button, 'Loading…', async () => {
      try {
        const id = chat.openId;
        const data = await api.get(`/api/chat/channels/${id}/messages?before=${first.id}`);
        if (chat.openId !== id) return;
        const have = new Set(chat.messages.map((m) => m.id));
        chat.messages = data.messages.filter((m) => !have.has(m.id)).concat(chat.messages);
        chat.more = !!data.more;
        chat.keepPlace = true;
        drawLog();
      } catch (err) { toast(err.message, 'bad'); }
    });
  }

  /* Show the message a reply answers, if it is among the ones loaded. */
  function jumpTo(id) {
    const node = $(`#chatlog .cl-msg[data-id="${id}"]`);
    if (!node) return toast('That message is further back than what is loaded. Press “Load older messages” at the top.', '');
    node.scrollIntoView({ block: 'center' });
    node.classList.add('flash');
    setTimeout(() => node.classList.remove('flash'), 1600);
  }

  /* Everything pinned in this chat, newest pin first. */
  /* ------------------------------- threads ------------------------------- */
  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  /* The chip under a message that has a thread. */
  const threadChip = (t) => el('button.cl-thread', { type: 'button', title: `Open the thread “${t.name}”`, onclick: (e) => { e.stopPropagation(); openThread(t.id); } },
    el('span.cl-thread-ic', { 'aria-hidden': 'true' }, '↳'),
    el('b', { text: t.name }),
    el('span', { text: many(t.count, 'message') }),
    t.private ? el('i', {}, 'private') : null, t.locked ? el('i', {}, 'locked') : null, t.archived ? el('i', {}, 'closed') : null,
    t.lastAt ? el('small', { text: `last ${dayLabel(t.lastAt).toLowerCase()} at ${timeOnly(t.lastAt)}` }) : null);

  /* Why nothing can be written in this thread, with the way out where there is one. */
  const threadShut = (c) => (c.thread.archived
    ? [el('span', {}, 'This thread is closed. Nothing can be written in it until it is reopened. '), c.thread.can.close ? el('button.btn-sm', { type: 'button', onclick: () => threadSet(c, { archived: false }, 'Thread reopened.') }, 'Reopen') : null]
    : c.thread.locked ? 'This thread is locked. Only people who can lock threads can write in it.'
    : 'You can read threads here but not write in them.');

  async function openThread(id) {
    if (!chat.channels.some((c) => c.id === id)) {
      try { chat.channels.push((await api.get(`/api/chat/threads/${id}`)).channel); }
      catch (err) { return toast(err.message, 'bad'); }
    }
    return openChannel(id);
  }
  /* After something about the open thread changed: the list and the top are drawn again. */
  async function threadFresh() {
    await loadChannels(); paintChannels();
    if (current()) { paintChannel(); if (Staff.members.setChat) Staff.members.setChat(current().id, label(current())); await pull().catch(() => {}); }
  }
  async function threadSet(c, body, said) {
    try { await api.patch(`/api/chat/threads/${c.id}`, body); toast(said, 'good'); await threadFresh(); }
    catch (err) { toast(err.message, 'bad'); }
  }
  async function threadDo(c, what) {
    try {
      const out = await api.post(`/api/chat/threads/${c.id}/${what}`);
      if (what === 'leave') {
        toast(`You left “${c.name}”.`, 'good');
        if (out.gone) { chat.openId = null; await loadChannels(); return openChannel(c.thread.parentId); }
      } else toast(`You joined “${c.name}”.`, 'good');
      await threadFresh();
    } catch (err) { toast(err.message, 'bad'); }
  }

  /* Start a thread in a chat -- from a message (m), or by itself. */
  async function newThread(c, m) {
    const picked = new Set();
    const people = c.can && c.can.threadInvite ? reachable() : [];
    const start = m && m.body && !/^<poll:\d+>$/.test(m.body) ? snippet(m.body, 50).replace(/…$/, '') : '';
    const saved = await Staff.dialog({
      title: m ? 'Start a thread from this message' : `New thread in ${label(c)}`,
      body: 'A thread is a smaller conversation inside this chat. Everybody who sees the chat can open it, unless you make it private. The people in it are told about new messages.',
      saveLabel: 'Start thread',
      fields: [
        el('label.field', {}, el('span', {}, 'Name'), el('input', { name: 'name', type: 'text', maxlength: 60, value: start, placeholder: 'what it is about', autocomplete: 'off', required: true })),
        here('threadPrivate') ? el('label.check', {}, el('input', { name: 'private', type: 'checkbox' }), el('span', {}, 'Private — only the people invited to it can see it')) : null,
        people.length ? el('div.field', {}, el('span', {}, 'Invite (you can also do this later)'),
          el('div.picklist', {}, people.map((p) => el('label.pickrow.check', {},
            el('input', { type: 'checkbox', onchange: (e) => { e.target.checked ? picked.add(p.id) : picked.delete(p.id); } }),
            personRow(p))))) : null,
      ],
      onSave: async (form) => (await api.post(`/api/chat/channels/${c.id}/threads`, {
        name: form.elements.name.value, private: !!(form.elements.private && form.elements.private.checked),
        messageId: m ? m.id : undefined, staff: Array.from(picked) })).channel,
    });
    if (!saved) return;
    await loadChannels();
    openThread(saved.id);
  }

  /* Every thread in a chat: the open ones, then the closed ones. */
  async function showThreads(c) {
    let data;
    try { data = await api.get(`/api/chat/channels/${c.id}/threads`); }
    catch (err) { return toast(err.message, 'bad'); }
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const line = (t) => el('button.th-row', { type: 'button', onclick: () => { close(); openThread(t.id); } },
      el('span.th-main', {},
        el('b', {}, el('span', { text: t.name }), t.private ? el('i', {}, 'private') : null, t.locked ? el('i', {}, 'locked') : null, t.joined ? el('i.in', {}, 'you are in it') : null),
        el('small', { text: `${many(t.count, 'message')} · ${many(t.members, 'member')} · started by ${t.mine ? 'you' : t.starter} · last ${dayLabel(t.lastAt).toLowerCase()} at ${timeOnly(t.lastAt)}` })),
      el('span.th-go', { 'aria-hidden': 'true' }, '›'));
    const open = data.threads.filter((t) => !t.archived), shut = data.threads.filter((t) => t.archived);
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.wide', {},
        el('h3', { text: `Threads in ${label(c)}` }),
        el('div.th-list', {},
          el('h4.th-head', {}, `Active — ${open.length}`),
          open.length ? open.map(line) : el('div.empty', {}, data.can.create ? 'No active threads. Start one below, or point at a message and press Thread.' : 'No active threads.'),
          el('h4.th-head', {}, `Closed — ${shut.length}`),
          shut.length ? shut.map(line) : el('div.empty', {}, 'No closed threads.')),
        el('div.modal-actions', {},
          el('button.btn-quiet', { type: 'button', onclick: close }, 'Close'),
          data.can.create ? el('button.btn-primary', { type: 'button', onclick: () => { close(); newThread(c, null); } }, 'New thread') : null)));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
  }

  /* What can be done with the open thread: only what this person is allowed. */
  function threadMenu(c, anchor) {
    const t = c.thread, can = t.can;
    const people = async (pick) => { try { return pick(await api.get(`/api/chat/channels/${c.id}/members`)); } catch (err) { toast(err.message, 'bad'); return null; } };
    Menu.open(anchor, [
      t.joined ? { label: 'Leave thread', hint: t.private ? 'you will need an invite to come back' : 'off your list', onClick: () => threadDo(c, 'leave') }
        : !t.archived ? { label: 'Join thread', hint: 'on your list', onClick: () => threadDo(c, 'join') } : null,
      can.invite ? { label: 'Invite somebody…', onClick: async () => {
        const list = await people((out) => out.invitable || []);
        if (!list) return;
        if (!list.length) return toast('Everybody who can see this chat is already in the thread.', '');
        Menu.open(anchor, list.slice(0, 60).map((p) => ({ label: p.name, hint: p.title || '', onClick: async () => {
          try { await api.post(`/api/chat/channels/${c.id}/members`, { staffId: p.id }); toast(`${p.name} invited.`, 'good'); await threadFresh(); } catch (err) { toast(err.message, 'bad'); }
        } })), { title: 'Invite to the thread' });
      } } : null,
      can.kick ? { label: 'Kick somebody…', danger: true, onClick: async () => {
        const list = await people((out) => (out.members || []).filter((p) => p.id !== Staff.me.staffId));
        if (!list) return;
        if (!list.length) return toast('There is nobody else in this thread.', '');
        Menu.open(anchor, list.slice(0, 60).map((p) => ({ label: p.name, hint: p.starter ? 'started it' : p.title || '', danger: true, onClick: () => kickFromThread(c, p) })), { title: 'Kick from the thread' });
      } } : null,
      can.rename ? { label: 'Rename…', onClick: async () => {
        const ok = await Staff.dialog({ title: 'Rename thread', saveLabel: 'Rename',
          fields: [el('label.field', {}, el('span', {}, 'Name'), el('input', { name: 'name', type: 'text', maxlength: 60, value: c.name, autocomplete: 'off', required: true }))],
          onSave: async (form) => (await api.patch(`/api/chat/threads/${c.id}`, { name: form.elements.name.value })).channel });
        if (ok) threadFresh();
      } } : null,
      can.rename && (t.private || here('threadPrivate') || (chat.channels.find((x) => x.id === t.parentId) || { can: {} }).can.threadPrivate)
        ? { label: t.private ? 'Open it to the whole chat' : 'Make it private', hint: t.private ? 'everybody in the chat can read it' : 'only the people in it', onClick: () => threadSet(c, { private: !t.private }, t.private ? 'The thread is open to the chat.' : 'The thread is private.') } : null,
      can.lock ? { label: t.locked ? 'Unlock' : 'Lock', hint: t.locked ? 'everybody can write again' : 'nobody can write', onClick: () => threadSet(c, { locked: !t.locked }, t.locked ? 'Thread unlocked.' : 'Thread locked.') } : null,
      can.close ? { label: t.archived ? 'Reopen' : 'Close thread', hint: t.archived ? '' : 'off everybody’s list, kept to read', onClick: () => threadSet(c, { archived: !t.archived }, t.archived ? 'Thread reopened.' : 'Thread closed.') } : null,
      can.delete ? { label: 'Delete thread…', danger: true, onClick: async () => {
        if (!(await confirmBox({ title: `Delete “${c.name}”?`, body: `The thread and its ${many(t.count, 'message')} are deleted for everybody. This cannot be undone.`, confirmLabel: 'Delete thread', danger: true }))) return;
        try { await api.del(`/api/chat/threads/${c.id}`); toast('Thread deleted.', 'good'); chat.openId = null; await loadChannels(); openChannel(t.parentId); }
        catch (err) { toast(err.message, 'bad'); }
      } } : null,
    ], { title: c.name });
  }
  async function kickFromThread(c, p) {
    if (!(await confirmBox({ title: `Kick ${p.name} from “${c.name}”?`, body: 'They are taken out of this thread and cannot open it again until somebody invites them back.', confirmLabel: 'Kick', danger: true }))) return;
    try { await api.del(`/api/chat/channels/${c.id}/members/${p.id}`); toast(`${p.name} kicked.`, 'good'); await threadFresh(); }
    catch (err) { toast(err.message, 'bad'); }
  }

  async function showPins() {
    const c = current();
    if (!c) return;
    let pins;
    try { pins = (await api.get(`/api/chat/channels/${c.id}/pins`)).pins; }
    catch (err) { return toast(err.message, 'bad'); }
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const list = el('div.cl-pins');
    const paint = () => fill(list, pins.length ? pins.map((m) => el('div.cl-pin', {},
      el('div.cl-head', {}, roleName(m.author, colorOf(m.who)), el('span.cl-when', { text: `${dayLabel(m.createdAt)} at ${timeOnly(m.createdAt)}` })),
      el('div.cl-text', {}, m.body ? format(m.body) : el('i', {}, `${(m.files || []).length} file${(m.files || []).length === 1 ? '' : 's'}`)),
      el('div.btnrow', {},
        el('button.btn-sm', { type: 'button', onclick: () => { close(); jumpTo(m.id); } }, 'Go to message'),
        here('pin') ? el('button.btn-sm', { type: 'button', onclick: async () => {
          try {
            const out = (await api.post(`/api/chat/messages/${m.id}/pin`, { pinned: false })).message;
            pins = pins.filter((x) => x.id !== m.id);
            if (chat.messages.some((x) => x.id === out.id)) swap(out);
            paint();
          } catch (err) { toast(err.message, 'bad'); }
        } }, 'Unpin') : null),
    )) : el('div.empty', {}, here('pin') ? 'Nothing is pinned here yet. Point at a message and press Pin.' : 'Nothing is pinned here yet.'));
    paint();
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.wide', {},
        el('h3', { text: `Pinned in ${label(c)}` }),
        list,
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: close }, 'Close'))));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
  }

  /* Reply: a bar above the message box says what is being answered. */
  function startReply(m) {
    chat.replyTo = m;
    paintReply();
    const box = $('#chatpane .chatbox');
    if (box && box.focusBox) box.focusBox();
  }
  function paintReply() {
    const bar = $('#replybar');
    if (!bar) return;
    const m = chat.replyTo;
    bar.hidden = !m;
    if (m) {
      fill(bar,
        el('span.grow', {}, 'Replying to ', el('b', { text: m.author }), el('span.q', { text: ` ${snippet(m.body, 90)}` })),
        el('button.btn-sm', { type: 'button', onclick: () => { chat.replyTo = null; paintReply(); } }, 'Cancel'));
    }
  }

  const mediaNodes = new Map();   // file id -> its node in the chat

  /* One file up to the server; the message that carries it is sent after. */
  /* Sent with XMLHttpRequest rather than fetch: it says how much has gone up,
     so the file's chip can show a circle filling and the time left. */
  function uploadFile(channelId, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const started = Date.now();
      xhr.open('POST', `/api/chat/channels/${channelId}/files`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('content-type', 'application/octet-stream');
      xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name || 'pasted file'));
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable || !onProgress) return;
        const frac = e.loaded / e.total, secs = (Date.now() - started) / 1000;
        const rate = secs > 0.25 ? e.loaded / secs : 0;
        onProgress(frac, rate ? (e.total - e.loaded) / rate : null);
      };
      xhr.onerror = () => reject(new ApiError('could not reach the server', 0));
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* not json */ }
        if (xhr.status < 200 || xhr.status >= 300) return reject(new ApiError((data && data.error) || (xhr.status === 413 ? 'bigger than 50 MB' : `the server answered ${xhr.status}`), xhr.status));
        if (onProgress) onProgress(1, 0);
        resolve(data.file);
      };
      xhr.send(file);
    });
  }

  /* The bell at the top of a chat: what it notifies you about. Your own
     choice, for that chat only. */
  function bellMenu(c, anchor) {
    const now = c.notify || 'all';
    const set = (mode) => async () => {
      try { await api.put(`/api/chat/channels/${c.id}/notify`, { mode }); c.notify = mode; paintChannel(); toast(mode === 'all' ? 'You will be notified of every message here.' : mode === 'mentions' ? 'You will only be notified when you are @-ed here.' : 'This chat will not notify you.', 'good'); }
      catch (err) { toast(err.message, 'bad'); }
    };
    const tick = (mode, text) => `${now === mode ? '✓ ' : ''}${text}`;
    Menu.open(anchor, [
      { label: tick('all', 'All messages'), hint: 'every message here', onClick: set('all') },
      { label: tick('mentions', 'Only @pings'), hint: 'when you are named', onClick: set('mentions') },
      { label: tick('none', 'Nothing'), hint: 'stay quiet', onClick: set('none') },
      'sep',
      { label: `${chat.notifyOwn ? '✓ ' : ''}Tell my other devices what I send`, hint: chat.notifyOwn ? 'on' : 'off', onClick: async () => {
        try { const out = await api.put('/api/chat/notify-own', { on: !chat.notifyOwn }); chat.notifyOwn = out.on; toast(out.on ? 'Your other devices will be told about messages you send.' : 'Your own messages will not notify your other devices.', 'good'); }
        catch (err) { toast(err.message, 'bad'); }
      } },
    ], { title: `Notify me about ${label(c)}` });
  }

  /* The chat's own lines on the plus menu. */
  function plusExtras(box) {
    const type = (ch) => () => { box.value = `${box.value}${box.value && !/\s$/.test(box.value) ? ' ' : ''}${ch}`; box.focus(); box.dispatchEvent(new Event('input')); };
    return [
      here('ping') ? { label: 'Ping a person or role', hint: '@', onClick: type('@') } : null,
      { label: 'Link another chat', hint: '#', onClick: type('#') },
      { label: 'Create a Poll', onClick: newPoll },
      { label: 'Formatting help', onClick: formattingHelp },
    ];
  }

  function formattingHelp() {
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const line = (typed, shown) => el('div.fmt-row', {}, el('code', { text: typed }), el('span', {}, shown));
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal', {},
        el('h3', {}, 'Formatting'),
        el('div.fmt-list', {},
          line('**bold**', el('b', {}, 'bold')),
          line('*italic*', el('i', {}, 'italic')),
          line('~~struck~~', el('s', {}, 'struck')),
          line('`code`', el('code.cl-code', {}, 'code')),
          line('||spoiler||', el('span', {}, 'hidden until it is clicked')),
          line('> quote', el('span.cl-quote', {}, 'a quoted line')),
          line('https://…', 'becomes a link'),
          line('@name', 'pings a person or a role'),
          line('#chat', 'links to another chat')),
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: close }, 'Close'))));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
  }

  /* Right-click on a message: the same things its floating bar offers. */
  Menu.onContext((target) => {
    const node = target.closest('#chatlog .cl-msg');
    if (!node) return null;
    const m = chat.messages.find((x) => String(x.id) === node.dataset.id);
    if (!m) return null;
    const own = m.who === chat.me;
    return [
      here('react') ? { label: 'Add Reaction', onClick: () => EmojiPicker.open(node.querySelector('.cl-main') || node, (ch) => react(m, ch)) } : null,
      canSendHere() ? { label: 'Reply', onClick: () => startReply(m) } : null,
      own && chat.can.editOwn !== false && canSendHere() ? { label: 'Edit', onClick: () => editMessage(m) } : null,
      here('pin') ? { label: m.pinnedAt ? 'Unpin' : 'Pin', onClick: () => pin(m, !m.pinnedAt) } : null,
      m.body && canSendHere() ? { label: 'Quote', hint: 'into your message', onClick: () => {
        const box = $('#chatpane .chatbox textarea'); if (!box) return;
        box.value = `${box.value}${box.value && !box.value.endsWith('\n') ? '\n' : ''}> ${snippet(m.body, 300)}\n`.slice(0, 4000);
        box.focus(); box.dispatchEvent(new Event('input'));
      } } : null,
      m.body ? { label: 'Copy Text', onClick: () => Menu.copy(typedForm(m.body)) } : null,
      'sep',
      { label: 'View Profile', onClick: () => showProfile(m.who, m.author) },
      (() => {
        const mm = /^staff:(\d+)$/.exec(m.who || ''); const sid = mm ? Number(mm[1]) : null;
        if (!sid || !chat.can.manage || m.who === chat.me) return null;
        return mutedNow(sid) ? { label: `Unmute ${m.author.split(' ')[0]}`, onClick: () => unmute(sid, m.author) }
          : { label: `Mute ${m.author.split(' ')[0]}…`, danger: true, onClick: () => mute(sid, m.author, node.querySelector('.cl-main') || node) };
      })(),
      m.who !== chat.me && chat.can.dm && personOf(m.who) && !personOf(m.who).off ? { label: `Message ${m.author.split(' ')[0]}`, onClick: () => Staff.openDm(personOf(m.who).id) } : null,
      !own && Staff.can('flags.report') ? { label: 'Flag Message…', onClick: () => flagMessage(m) } : null,
      (own && chat.can.deleteOwn !== false) || here('deleteAny') ? { label: 'Delete', danger: true, onClick: () => removeMessage(m) } : null,
    ];
  });

  /* Right-click on a chat in the list. */
  Menu.onContext((target) => {
    const btn = target.closest('#chanlist .chan');
    if (!btn) return null;
    const c = chat.channels.find((x) => String(x.id) === btn.dataset.id);
    if (!c) return null;
    return [
      { label: `Open ${label(c)}`, onClick: () => openChannel(c.id) },
      c.unread && c.id !== chat.openId ? { label: 'Mark as Read', onClick: async () => { try { await api.get(`/api/chat/channels/${c.id}/messages`); await loadChannels(); paintChannels(); Staff.refreshOverview(); } catch (err) { toast(err.message, 'bad'); } } } : null,
      { label: 'Notifications', hint: (c.notify || 'all') === 'all' ? 'all messages' : c.notify === 'mentions' ? 'only @pings' : 'off', onClick: () => bellMenu(c, btn) },
      kindOf(c) === 'dm' && c.other ? { label: 'View Profile', onClick: () => showProfile(`staff:${c.other.id}`, c.title) } : null,
      { label: 'Copy Name', onClick: () => Menu.copy(label(c)) },
      'sep',
      kindOf(c) === 'chat' && chat.can.manage ? { label: c.private ? 'Members & Settings' : 'Chat Settings', onClick: () => editChannel(c) } : null,
      kindOf(c) === 'chat' && chat.can.manage && chatIds().indexOf(c.id) > 0 ? { label: 'Move Up', onClick: () => moveChannel(c.id, -1) } : null,
      kindOf(c) === 'chat' && chat.can.manage && chatIds().indexOf(c.id) < chatIds().length - 1 ? { label: 'Move Down', onClick: () => moveChannel(c.id, 1) } : null,
      kindOf(c) === 'group' && c.mine ? { label: 'Group Settings', onClick: () => editGroup(c) } : null,
      kindOf(c) === 'group' ? { label: 'Leave Group', danger: true, onClick: () => leaveGroup(c) } : null,
      kindOf(c) === 'dm' ? { label: 'Close', onClick: () => dropDm(c, false) } : null,
      kindOf(c) === 'dm' ? { label: 'Delete', danger: true, onClick: () => dropDm(c, true) } : null,
    ];
  });

  async function editMessage(m) {
    const out = await Staff.dialog({
      title: 'Edit your message',
      saveLabel: 'Save', wide: true,
      fields: [el('label.field', {}, el('span', {}, 'Message'),
        el('textarea', { name: 'body', rows: '5', maxlength: 4000 }, typedForm(m.body)))],
      onSave: (form) => api.patch(`/api/chat/messages/${m.id}`, { body: form.elements.body.value }),
    });
    if (!out || !out.message) return;
    swap(out.message);
  }

  async function removeMessage(m) {
    if (!(await confirmBox({ title: 'Delete this message?', body: `${m.body ? `“${snippet(m.body)}”` : 'A message with no text.'}${m.files && m.files.length ? ` Its ${m.files.length === 1 ? 'file is' : `${m.files.length} files are`} deleted too.` : ''}`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.del(`/api/chat/messages/${m.id}`);
      chat.messages = chat.messages.filter((x) => x.id !== m.id);
      if (chat.replyTo && chat.replyTo.id === m.id) { chat.replyTo = null; paintReply(); }
      drawLog();
    } catch (err) { toast(err.message, 'bad'); }
  }

  /* Everything since the last message we hold, which of ours are gone, and
     which were edited.

     Only one of these runs at a time. Sending a message asks for the new ones
     straight away, and the three-second timer asks too; when both were in the
     air together, each one added the same new message and it showed twice
     (one message drawn two times, which is why deleting "one" removed both).
     A second caller now waits for the first and then asks again, and a
     message already held is never added a second time. */
  let pulling = Promise.resolve();
  function pull() {
    const run = pulling.then(pullOnce, pullOnce);
    pulling = run.catch(() => {});
    return run;
  }
  async function pullOnce() {
    const id = chat.openId;
    if (!id) return;
    const lastId = chat.messages.length ? chat.messages[chat.messages.length - 1].id : 0;
    const fresh = await api.get(`/api/chat/channels/${id}/messages?after=${lastId}${chat.stamp ? `&edited=${encodeURIComponent(chat.stamp)}` : ''}`);
    if (chat.openId !== id) return;
    const log = $('#chatlog');
    const reading = !!log && !atBottom(log);
    const before = chat.messages.length;
    const wasOnline = Array.from(chat.online).sort().join();
    chat.online = new Set(fresh.online || []);
    if (fresh.stamp) chat.stamp = fresh.stamp;
    const hadReceipts = JSON.stringify(chat.receipts || []);
    if (fresh.receipts) chat.receipts = fresh.receipts;
    if (fresh.live) {
      const live = new Set(fresh.live);
      const oldest = fresh.live.length ? Math.min(...fresh.live) : 0;
      chat.messages = chat.messages.filter((m) => m.id < oldest || live.has(m.id));
    }
    let changed = chat.messages.length !== before;
    const have = new Set(chat.messages.map((m) => m.id));
    const added = fresh.messages.filter((m) => !have.has(m.id));
    if (added.length) {
      chat.messages = chat.messages.concat(added); changed = true;
      if (reading) chat.missed = (chat.missed || 0) + added.filter((m) => m.who !== chat.me).length;
    }
    const typingWas = (chat.typing || []).join();
    chat.typing = fresh.typing || [];
    if (typingWas !== chat.typing.join()) paintTyping();
    if (fresh.edited && fresh.edited.length) {
      const by = new Map(fresh.edited.map((m) => [m.id, m]));
      chat.messages = chat.messages.map((m) => by.get(m.id) || m);
      changed = true;
    }
    if (changed) drawLog();
    else if (wasOnline !== Array.from(chat.online).sort().join() || hadReceipts !== JSON.stringify(chat.receipts || [])) Typing.laterOff('chatlog', drawLog, $('#chatlog'));
  }

  function describeMembers(c) {
    if (!c.private) return 'Open to everybody who can use the staff chat.';
    const managers = 'anyone who manages chats';
    const names = [];
    if (chat.roster) {
      for (const key of c.roles) { const r = chat.roster.roles.find((x) => x.key === key); names.push(r ? `everyone with the ${r.name} role` : key); }
      for (const id of c.staff) { const s = chat.roster.staff.find((x) => x.id === id); if (s) names.push(s.name); }
      return names.length ? `Private — ${names.join(', ')}, and ${managers}.` : `Private — nobody has been added yet, so only ${managers} can see it.`;
    }
    return 'Private — only the people added to it.';
  }

  function paintChannel() {
    const c = current();
    const pane = $('#chatpane');
    if (!c) return fill(pane, el('div.empty', {}, 'No chats you can see. Somebody who manages chats has to add you to one.'));

    fill(pane,
      el('div.convo-head', {},
        // Only shown on a phone, where the list of chats and an open chat are two screens.
        el('button.cl-back', { type: 'button', title: 'Back to the list', 'aria-label': 'Back to the list of chats', onclick: showList }, Icon('back')),
        kindOf(c) === 'dm' ? el('div.grow.convo-person', {},
          el('button.cl-avatar-btn', { type: 'button', title: 'See profile', onclick: () => showProfile(`staff:${c.other.id}`, c.title) },
            avatarNode(c.title, (personById(c.other.id) || {}).color || '', (personById(c.other.id) || {}).avatar || null)),
          el('div', {},
            el('h2', {}, c.title),
            el('div.who', { text: (personById(c.other.id) || {}).status || 'Direct message — every message notifies them.' })))
        : kindOf(c) === 'group' ? el('div.grow', {},
          el('h2', {}, c.title),
          el('div.who', { text: `Group — ${c.staff.map((id) => (id === Staff.me.staffId ? 'you' : (personById(id) || { name: 'somebody' }).name)).join(', ')}. Only an @ notifies.` }))
        : isThread(c) ? el('div.grow', {},
          el('h2', {}, el('span.hash', { text: '↳' }), c.name,
            c.thread.private ? el('span.cl-ro', {}, 'private') : null, c.thread.locked ? el('span.cl-ro', {}, 'locked') : null, c.thread.archived ? el('span.cl-ro', {}, 'closed') : null),
          el('div.who', {}, 'Thread in ',
            el('a.chatlink', { href: '#chat', title: 'Back to the chat', onclick: (e) => { e.preventDefault(); openChannel(c.thread.parentId); } }, `${c.thread.parentPrivate ? '+' : '#'}${c.thread.parentName}`),
            ` · started by ${c.thread.mine ? 'you' : c.thread.starter} · ${c.thread.members} ${c.thread.members === 1 ? 'person' : 'people'} in it`))
        : el('div.grow', {},
          el('h2', {}, el('span.hash', { text: c.private ? '+' : '#' }), c.name, c.readOnly ? el('span.cl-ro', {}, 'read-only') : null),
          el('div.who', { text: [c.topic, describeMembers(c)].filter(Boolean).join(' · ') })),
        el('div.convo-tools', {},
          Focus.button(),
          /* Without files allowed there is no + menu, so polls get a button of their own. */
          canSendHere() && !here('attach') ? el('button.btn-sm', { type: 'button', onclick: newPoll }, 'Poll') : null,
          // Where the member list does not fit beside the chat, this opens it.
          el('button.btn-sm.cl-people', { type: 'button', title: 'Members', 'aria-label': 'Show the members', onclick: () => Staff.members.toggle() }, Icon('user')),
          el('button.btn-sm.cl-bell', { type: 'button', title: 'What this chat notifies you about', 'aria-label': 'Notifications for this chat', 'aria-haspopup': 'menu', onclick: (e) => bellMenu(c, e.currentTarget) },
            Icon('bell'), el('span', { text: (c.notify || 'all') === 'all' ? 'All' : c.notify === 'mentions' ? '@ only' : 'Off' })),
          el('button.btn-sm', { type: 'button', title: 'Pinned messages', onclick: showPins }, 'Pinned'),
          kindOf(c) === 'chat' && here('threads') ? el('button.btn-sm.cl-threads-btn', { type: 'button', title: 'The threads in this chat', onclick: () => showThreads(c) }, 'Threads') : null,
          isThread(c) && !c.thread.joined && !c.thread.archived ? el('button.btn-sm.btn-primary', { type: 'button', title: 'Put it on your list and hear about new messages', onclick: () => threadDo(c, 'join') }, 'Join') : null,
          isThread(c) ? el('button.btn-sm.cl-thread-menu', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => threadMenu(c, e.currentTarget) }, 'Thread ▾') : null,
          kindOf(c) === 'group' && c.mine ? el('button.btn-sm', { type: 'button', onclick: () => editGroup(c) }, 'Group settings') : null,
          kindOf(c) === 'group' ? el('button.btn-sm', { type: 'button', onclick: () => leaveGroup(c) }, 'Leave') : null,
          kindOf(c) === 'dm' ? el('button.btn-sm', { type: 'button', title: 'Take it off your list. Nothing is deleted.', onclick: () => dropDm(c, false) }, 'Close') : null,
          kindOf(c) === 'dm' ? el('button.btn-sm.btn-danger', { type: 'button', title: 'Delete the whole conversation for both of you', onclick: () => dropDm(c, true) }, 'Delete') : null,
          kindOf(c) === 'chat' && Staff.can('chat.manage') ? el('button.btn-sm', { onclick: () => editChannel(c) }, c.private ? 'Members & Settings' : 'Settings') : null),
      ),
      el('div.cl-wrap', {},
        el('div.chatlog.cl-log', { id: 'chatlog', onscroll: paintJump }),
        el('button.cl-jump', { id: 'jumplatest', type: 'button', hidden: true, onclick: () => { const log = $('#chatlog'); log.scrollTop = log.scrollHeight; chat.missed = 0; paintJump(); } }, 'Jump to latest')),
      el('div.cl-typing', { id: 'typingline', 'aria-live': 'polite' }),
      el('div.replybar', { id: 'replybar', hidden: true }),
      !canSendHere()
        ? el('div.cl-locked', {}, !chat.muted && isThread(c) ? threadShut(c) : chat.muted ? `${chat.muted.until ? `You are muted until ${whenFull(chat.muted.until)}` : 'You are muted'}${chat.muted.reason ? ` — ${chat.muted.reason}` : ''}. You can still read everything.` : c.readOnly ? 'This chat is read-only. Only people who manage chats can write here.' : 'Your role can read the chat but not write in it.')
        : Thread.composer({
        placeholder: kindOf(c) === 'dm' ? `Message ${c.title}` : `Message ${label(c)}${here('ping') ? ' — @ to ping' : ''}`,
        suggest,
        commands: myCommands,
        emoji: true,
        format: true,
        attach: here('attach') ? { max: 5, maxBytes: 50 * 1024 * 1024, upload: (file, onProgress) => uploadFile(c.id, file, onProgress), more: plusExtras } : null,
        onSend: async (typedText, files) => {
          let text = typedText;
          if (/^\/\//.test(text)) text = text.slice(1);                       // "//text" sends "/text"
          else if (/^\/\w/.test(text)) { text = await runCommand(text); if (text === null) return; }
          await api.post(`/api/chat/channels/${c.id}/messages`, { fromDevice: await Chrome.Extras.endpoint(), body: text, files: files.map((f) => f.id), replyTo: chat.replyTo ? chat.replyTo.id : undefined });
          chat.replyTo = null; paintReply();
          await pull();
        },
      }),
    );
    /* "… is typing" only while you really are: said as you type (about every
       second and a half), and taken back the moment you stop -- two seconds
       without a key, an empty box, leaving the box, or sending. */
    const box = $('#chatpane .chatbox textarea');
    let told = 0, saying = false, quiet = null;
    const stop = () => {
      clearTimeout(quiet); quiet = null;
      if (!saying) return;
      saying = false; told = 0;
      api.post(`/api/chat/channels/${c.id}/typing`, { stopped: true }).catch(() => {});
    };
    if (box) {
      box.addEventListener('input', () => {
        if (!box.value.trim()) return stop();
        clearTimeout(quiet); quiet = setTimeout(stop, 2000);
        if (Date.now() - told < 1500) return;
        told = Date.now(); saying = true;
        api.post(`/api/chat/channels/${c.id}/typing`).catch(() => {});
      });
      box.addEventListener('blur', stop);
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) setTimeout(() => { if (!box.value.trim()) stop(); }, 50); });
    }
    drawLog();
  }

  /* A phone shows either the list of chats or one open chat, not both. */
  const narrow = () => window.innerWidth <= 780;
  let listTimer = null;
  function showList() {
    stopPoll();
    chat.openId = null;
    const view = $('#view');
    if (view) view.classList.remove('in-convo');
    document.body.classList.remove('in-convo');
    paintChannels();
    loadChannels().then(paintChannels).catch(() => {});
    clearInterval(listTimer);
    listTimer = setInterval(() => { if (!document.hidden && !chat.openId && $('#chanlist')) loadChannels().then(paintChannels).catch(() => {}); }, 6000);
  }

  /* The numbers beside "Staff Chat" (side list, phone menu) straight from what this page knows, so
     opening a chat takes its count off at once and not at the next refresh. */
  function syncPips() {
    Staff.pips.chat = chat.channels.reduce((n, c) => n + (c.id === chat.openId ? 0 : c.unread || 0), 0);
    Staff.paintPips();
  }
  /* Chat notifications still sitting on this device are done with once the chat is on screen. */
  function closeChatNotes() {
    try { if (navigator.serviceWorker) navigator.serviceWorker.ready.then((reg) => reg.getNotifications()).then((list) => list.filter((n) => /^chat-/.test(n.tag || '')).forEach((n) => n.close())).catch(() => {}); } catch { /* not on this browser */ }
  }

  async function openChannel(id) {
    stopPoll();
    clearInterval(listTimer);
    { const view = $('#view'); if (view) view.classList.add('in-convo'); }
    document.body.classList.add('in-convo');
    chat.openId = id;
    chat.messages = [];
    chat.replyTo = null;
    chat.stamp = '';
    chat.drawnTo = 0; chat.more = false; chat.newFrom = null; chat.missed = 0; chat.typing = []; chat.openTools = null; chat.pickerFor = null;
    Store.set('psh.chat.channel', id);
    /* Opened is read: its count and ping badge go now, before the server has even answered. */
    { const c = current(); if (c) { c.unread = 0; c.pings = 0; } }
    syncPips(); closeChatNotes();
    paintChannels();
    paintChannel();
    { const c = current(); if (c && Staff.members.setChat) Staff.members.setChat(c.id, label(c)); }   // the list at the side becomes this chat's people
    try {
      const data = await api.get(`/api/chat/channels/${id}/messages`);
      if (chat.openId !== id) return;
      chat.messages = data.messages;
      chat.stamp = data.stamp || '';
      chat.receipts = data.receipts || [];
      chat.more = !!data.more;
      // The "New" line goes where you had read up to, if anything came after it.
      chat.newFrom = typeof data.lastRead === 'number' && data.messages.some((m) => m.id > data.lastRead && m.who !== chat.me) ? data.lastRead : null;
      chat.online = new Set(data.online || []);
      const c = current();
      if (c) { c.unread = 0; c.pings = 0; }
      syncPips();
      paintChannels();
      drawLog();
    } catch (err) { return toast(err.message, 'bad'); }

    let ticks = 0;
    poll = setInterval(async () => {
      if (document.hidden || !$('#chatlog')) return;
      try {
        /* "No such chat" means it was deleted, or this person was taken out of it: the list is asked straight away. */
        let gone = false;
        await pull().catch((err) => { if (err && err.status === 404) gone = true; else throw err; });
        // The other chats' unread counts and pings, less often.
        if (gone || ++ticks % 4 === 0) {
          const sig = (x) => JSON.stringify(x ? [x.can, x.canSend, x.name, x.thread && [x.thread.locked, x.thread.archived, x.thread.private, x.thread.joined, x.thread.members, x.thread.can]] : null);
          const was = sig(current()), wasIn = current() && current().thread ? current().thread.parentId : null;
          await loadChannels(); paintChannels();
          if (!current() && wasIn && chat.channels.some((x) => x.id === wasIn)) { toast('That thread is not open to you any more.', ''); openChannel(wasIn); }
          else if (!current()) { stopPoll(); chat.openId = null; paintChannel(); }
          else if (was !== sig(current())) {
            /* What is being typed is kept: only the top is drawn again unless whether you can write changed. */
            const box = $('#chatpane .chatbox textarea'), typed = box ? box.value : '';
            paintChannel();
            const again = $('#chatpane .chatbox textarea'); if (again && typed) { again.value = typed; again.dispatchEvent(new Event('input')); }
            if (Staff.members.setChat) Staff.members.setChat(current().id, label(current()));
          }
        }
      } catch { /* try again next tick */ }
    }, 3000);
  }

  /* Create or change a chat -- name, topic, open or private, and for a
     private one, exactly who is in it. */
  async function editChannel(c) {
    const draft = c ? { private: c.private, readOnly: !!c.readOnly, staff: new Set(c.staff), roles: new Set(c.roles) } : { private: false, readOnly: false, staff: new Set(), roles: new Set() };
    const roster = chat.roster || { staff: [], roles: [] };

    const members = el('div.memberpick');
    const paintMembers = () => {
      members.hidden = !draft.private;
      const tick = (set, key, label, sub) => el('label.check', {},
        el('input', { type: 'checkbox', checked: set.has(key), onchange: (e) => { e.target.checked ? set.add(key) : set.delete(key); } }),
        el('span', {}, el('b', { text: label }), sub || null));
      fill(members,
        el('span.tag', {}, 'Whole roles'),
        roster.roles.length ? roster.roles.map((r) => tick(draft.roles, r.key, r.name, 'everyone with this role, now and later')) : el('div.hintline', {}, 'No roles to add.'),
        el('span.tag', {}, 'People'),
        roster.staff.length ? roster.staff.map((s) => tick(draft.staff, s.id, s.name, s.disabled ? 'switched off' : null))
          : el('div.hintline', {}, 'Nobody else is on staff yet. Add them under Add and manage staff, then add them here.'),
      );
    };
    paintMembers();

    const fields = [
      el('label.field', {}, el('span', {}, 'Name'),
        el('input', { name: 'name', type: 'text', maxlength: 32, value: c ? c.name : '', required: true, placeholder: 'schedule-fixes', autocomplete: 'off' })),
      el('label.field', {}, el('span', {}, 'What it is for'),
        el('input', { name: 'topic', type: 'text', maxlength: 140, value: c ? c.topic : '', autocomplete: 'off', placeholder: 'optional' })),
      el('label.check.spaced', {},
        el('input', { type: 'checkbox', checked: draft.private, onchange: (e) => { draft.private = e.target.checked; paintMembers(); } }),
        el('span', {}, el('b', {}, 'Private chat'), 'Only the people and roles ticked below can see it. Untick to open it to all staff.')),
      members,
      el('label.check.spaced', {},
        el('input', { type: 'checkbox', checked: draft.readOnly, onchange: (e) => { draft.readOnly = e.target.checked; } }),
        el('span', {}, el('b', {}, 'Read-only chat'), 'Everybody who can see it can read it, but only people who manage chats can write. Good for notices.')),
    ];
    if (c) {
      fields.push(el('button.btn-sm', { type: 'button', onclick: () => { const open = document.querySelector('.modal-back'); if (open) open.remove(); editOverrides(c); } },
        c.overrides ? `Permissions for this chat (${c.overrides} set)` : 'Permissions for this chat'));
      fields.push(el('button.btn-sm.btn-danger', {
        type: 'button',
        onclick: async () => {
          if (!(await confirmBox({ title: `Delete ${c.name}?`, body: 'The chat and every message in it are removed for good.', confirmLabel: 'Delete chat', danger: true }))) return;
          try {
            await api.del(`/api/chat/channels/${c.id}`);
            document.querySelector('.modal-back').remove();
            stopPoll(); chat.openId = null;
            await loadChannels();
            if (chat.channels[0]) openChannel(chat.channels[0].id); else { paintChannels(); paintChannel(); }
          } catch (err) { toast(err.message, 'bad'); }
        },
      }, 'Delete this chat'));
    }

    const saved = await Staff.dialog({
      title: c ? `${c.private ? '+' : '#'}${c.name}` : 'New chat',
      wide: true,
      saveLabel: c ? 'Save' : 'Create chat',
      fields,
      onSave: async (form) => {
        const body = { name: form.elements.name.value, topic: form.elements.topic.value, private: draft.private, readOnly: draft.readOnly,
                       staff: Array.from(draft.staff), roles: Array.from(draft.roles) };
        return (c ? await api.patch(`/api/chat/channels/${c.id}`, body) : await api.post('/api/chat/channels', body)).channel;
      },
    });
    if (!saved) return;
    await loadChannels();
    if (c) { paintChannels(); paintChannel(); } else openChannel(saved.id);
    toast(c ? 'Chat saved.' : 'Chat created.', 'good');
  }

  /* ------------------- a chat's own permissions -------------------
     For one chat: pick a role or a person, and for each thing say Default
     (their usual permission), Allow, or Deny. What is said about a person
     wins over what is said about their roles. */
  /* The same box is used for a chat and for an application's discussion:
     o = { url, title, lead, where ("in this chat only"), managers ("manages chats"), empty, saved, onSaved }. */
  const editOverrides = (c) => overridesDialog({
    url: `/api/chat/channels/${c.id}/overrides`, title: `Permissions for ${label(c)}`,
    lead: 'What a role or a person may do in this chat, on top of their usual permissions. Default leaves it to their roles. The owner and anybody who manages chats are never affected.',
    where: 'in this chat only', managers: 'manages chats', saved: 'Permissions for this chat saved.',
    empty: 'Nothing is set for this chat: everybody has their usual permissions here. Add a role or a person to change that.',
    onSaved: async () => { await loadChannels(); paintChannels(); if (current()) paintChannel(); },
  });
  async function overridesDialog(o) {
    let data;
    try { data = await api.get(o.url); }
    catch (err) { return toast(err.message, 'bad'); }
    const subjects = data.subjects.map((x) => ({ kind: x.kind, ref: String(x.ref), perms: { ...x.perms } }));
    let at = subjects[0] || null;
    const nameOf = (x) => {
      if (x.kind === 'role') { const r = data.roles.find((y) => y.key === x.ref); return r ? { name: r.name, color: r.color, role: true } : { name: 'a deleted role', role: true }; }
      const p = data.staff.find((y) => String(y.id) === x.ref);
      return p ? { name: p.name, color: p.color, avatar: p.avatar, unaffected: p.unaffected } : { name: 'somebody who left' };
    };
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };

    const who = el('div.ov-who'), rows = el('div.pm-body.ov-rows'), note = el('p.ov-note');
    function paint() {
      fill(who,
        subjects.map((x) => {
          const n = nameOf(x), count = Object.keys(x.perms).length;
          return el('button.ov-chip', { type: 'button', 'aria-pressed': at === x ? 'true' : 'false', onclick: () => { at = x; paint(); } },
            n.role ? el('i.ov-dot', { style: RoleColor.style(n.color) }) : avatarNode(n.name, n.color, n.avatar, 'sm'),
            el('span', { text: n.role ? `@${n.name}` : n.name }), el('small', { text: String(count) }));
        }),
        el('button.btn-sm.ov-add', { type: 'button', onclick: (e) => {
          const has = new Set(subjects.map((x) => `${x.kind}:${x.ref}`));
          const items = [
            ...data.roles.filter((r) => !has.has(`role:${r.key}`)).map((r) => ({ label: `@${r.name}`, hint: 'role', onClick: () => { at = { kind: 'role', ref: r.key, perms: {} }; subjects.push(at); paint(); } })),
            'sep',
            ...data.staff.filter((p) => !p.disabled && !has.has(`staff:${p.id}`)).map((p) => ({ label: p.name, hint: p.unaffected ? o.managers : 'person', onClick: () => { at = { kind: 'staff', ref: String(p.id), perms: {} }; subjects.push(at); paint(); } })),
          ];
          Menu.open(e.currentTarget, items, { title: 'Add a role or a person' });
        } }, '+ Add a role or a person'));
      if (!at) {
        note.textContent = '';
        return fill(rows, el('div.empty', {}, o.empty));
      }
      const n = nameOf(at);
      note.textContent = n.unaffected ? `${n.name} ${o.managers}, so nothing set here applies to them.`
        : at.kind === 'role' ? `For everybody with the ${n.name} role, ${o.where}.` : `For ${n.name}, ${o.where}. This wins over anything set for their roles.`;
      fill(rows, data.perms.map((p) => {
        const seg = el('div.pm-seg', { role: 'group', 'aria-label': p.label });
        const make = (value, text) => el('button', { type: 'button', 'aria-pressed': (at.perms[p.key] || '') === value ? 'true' : 'false',
          onclick: () => { if (value) at.perms[p.key] = value; else delete at.perms[p.key]; paint(); } }, text);
        fill(seg, make('', 'Default'), make('allow', 'Allow'), make('deny', 'Deny'));
        return el(`div.pm-row${at.perms[p.key] ? '.set' : ''}`, {}, el('div.pm-what', {}, el('b', { text: p.label }), el('span', { text: p.note })), seg);
      }),
      el('div.ov-foot', {}, el('button.btn-sm.btn-danger', { type: 'button', onclick: () => { subjects.splice(subjects.indexOf(at), 1); at = subjects[0] || null; paint(); } }, `Remove ${n.role ? `@${n.name}` : n.name} from this list`)));
    }

    const save = el('button.btn-primary', { type: 'button', onclick: async () => {
      save.disabled = true;
      try {
        await api.put(o.url, { subjects: subjects.filter((x) => Object.keys(x.perms).length) });
        close();
        if (o.onSaved) await o.onSaved();
        toast(o.saved || 'Permissions saved.', 'good');
      } catch (err) { save.disabled = false; toast(err.message, 'bad'); }
    } }, 'Save');
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.big.pm-box.ov-box', {},
        el('h3', { text: o.title }),
        el('p.dialog-lead', { text: o.lead }),
        who, note, rows,
        el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Cancel'), save)));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    paint();
  }

  Staff.overridesDialog = overridesDialog;

  /* Coming back to the tab with a chat open: what arrived meanwhile is fetched (and so marked read) now, not up to three seconds later. */
  document.addEventListener('visibilitychange', () => { if (!document.hidden && chat.openId && $('#chatlog')) { try { pull().catch(() => {}); } catch { /* next tick */ } } });

  Staff.register({
    id: 'chat', label: 'Chat', group: 'Team', perm: 'chat.use',
    async render(host) {
      Staff.onLeave(() => { stopPoll(); clearInterval(listTimer); chat.openId = null;
        /* Leaving the chat: the number beside it is asked for again straight away, so it shows what is really unread now and not what it was half a minute ago. */
        setTimeout(() => { if (Staff.current !== 'chat') Staff.refreshOverview(); }, 250); document.body.classList.remove('in-convo'); if (Staff.members.setChat) Staff.members.setChat(null); Focus.set(false); });
      fill(host,
        Staff.header('Staff Chat'),
        el('div.chat-layout', {},
          el('section.panel.chan-panel', {}, el('div.chanlist', { id: 'chanlist' })),
          el('section.panel.chatpanel', { id: 'chatpane' }, el('div.empty', {}, 'Loading…')),
        ),
      );
      await loadChannels();
      const remembered = Number(Store.get('psh.chat.channel', '0'));
      const first = chat.channels.find((c) => c.id === remembered) || chat.channels.find((c) => c.unread) || chat.channels[0];
      // On a phone you start at the list, as in any messaging app; on a computer a chat is open beside it.
      if (narrow()) { paintChannel(); showList(); }
      else if (first) await openChannel(first.id); else { paintChannels(); paintChannel(); }
    },
  });
})();
