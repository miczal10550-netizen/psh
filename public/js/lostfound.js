/* Lost & Found, for everybody: guests, students and staff.

     I found something     what it is, its color, a name on it, where it is, 2+ pictures
     I lost something      what it is, pictures if there are any, your name and email
     Lost & Found items    what staff have put on the board, and what has been given back
     My chats              only while this browser has a chat open with staff

   Reporting, or pressing "This is mine" on an item, opens a chat with the
   staff who look after Lost & Found. The chat belongs to this browser. When
   staff close it, it is gone from here. */
(async function boot() {
  const cfg = await loadConfig();
  document.title = `${W('nav.lostfound', 'Lost & Found')} · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/lost-found', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);

  const head = $('#head'), host = $('#list');
  let stop = () => {};                      // ends whatever the open view keeps running
  let mine = { threads: [], unread: 0 };
  const go = (hash) => { if (location.hash === `#${hash}`) route(); else location.hash = hash; };
  const back = (to = 'home', label = '← Lost & Found') => el('a.bp-back', { href: `#${to}`, text: label });
  const when = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const field = (label, control, hint) => el('label.field', {}, el('span', {}, label), control, hint ? el('small.hint', { text: hint }) : null);
  const input = (name, placeholder, max = 80, type = 'text', auto = 'off') => el('input', { name, type, placeholder, maxlength: max, autocomplete: auto });
  const fail = (form, err) => {
    const box = $('.lf-err', form); box.textContent = err.message; box.hidden = false;
    $$('.field.bad', form).forEach((f) => f.classList.remove('bad'));
    const at = err.field ? $(`[name="${err.field}"]`, form) : null;
    if (at) { at.closest('.field').classList.add('bad'); at.focus(); } else box.scrollIntoView({ block: 'nearest' });
  };
  async function loadMine() { try { mine = await api.get('/api/lostfound/mine'); } catch { /* keep what we had */ } $$('#pip-lf').forEach((p) => { p.textContent = mine.unread; p.hidden = !mine.unread; }); }

  /* ----- pictures: picked, made smaller on this device, uploaded straight away ----- */
  const shrink = (file) => new Promise((resolve) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((blob) => resolve(blob || file), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
  function photoPicker(min) {
    const list = [];                                   // { id, url }
    const grid = el('div.lf-photos'), note = el('small.hint');
    const pick = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    let busy = 0;
    const paint = () => {
      fill(grid,
        list.map((p, i) => el('span.lf-photo', {}, el('img', { src: p.url, alt: `Picture ${i + 1}` }),
          el('button.lf-photo-x', { type: 'button', title: 'Take this picture off', 'aria-label': `Take picture ${i + 1} off`, onclick: () => { list.splice(i, 1); paint(); } }, '×'))),
        list.length < 8 ? el('button.lf-photo-add', { type: 'button', onclick: () => pick.click() }, el('b', {}, '+'), el('span', {}, busy ? 'Uploading…' : 'Add pictures')) : null);
      note.textContent = min ? `${list.length} of at least ${min}. Take them from different sides so the owner can be sure it is theirs.` : 'Optional. A picture of it, or of one like it, helps staff spot it.';
    };
    pick.onchange = async () => {
      const files = Array.from(pick.files || []).slice(0, 8 - list.length); pick.value = '';
      for (const f of files) {
        busy += 1; paint();
        try {
          const blob = await shrink(f);
          const r = await fetch('/api/lostfound/photos', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': blob.type || f.type || 'image/jpeg' }, body: blob });
          const out = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(out.error || 'That picture could not be uploaded.');
          list.push({ id: out.id, url: out.url });
        } catch (err) { toast(err.message, 'bad'); }
        busy -= 1; paint();
      }
    };
    paint();
    return { node: el('div.field.lf-photofield', {}, el('span', {}, min ? 'Pictures' : 'Pictures (if you have any)'), grid, note, pick), ids: () => list.map((p) => p.id), busy: () => busy > 0 };
  }

  /* ----- the first screen: the choices -----
     The two things to do are side by side, each with its own button; under
     them, the board (with how many things are waiting) and, while there is
     one, the chat with staff. */
  let waitingCount = null;
  function home() {
    fill(head, el('h1', { text: W('nav.lostfound', 'Lost & Found') }), el('p', {}, 'Found something that is not yours, or missing something of your own? Start here.'));
    const action = (href, icon, title, about, go) => el('a.lf-act', { href },
      el('span.bp-ic', { 'aria-hidden': 'true' }, Icon(icon)),
      el('b', { text: title }), el('small', { text: about }),
      el('span.lf-go', {}, el('span', { text: go }), Icon('chevron')));
    const link = (href, icon, title, about, extra) => el('a.lf-link', { href },
      el('span.bp-ic', { 'aria-hidden': 'true' }, Icon(icon)),
      el('span.lf-link-text', {}, el('b', { text: title }), el('small', { text: about })),
      extra || null, el('span.lf-chev', { 'aria-hidden': 'true' }, Icon('chevron')));
    const n = waitingCount;
    fill(host, el('div.lf-home', {},
      el('div.lf-actions', {},
        action('#found', 'hand', 'I found something', 'Describe it and add pictures. Staff put it on the board so its owner can find it.', 'Report a found item'),
        action('#lost', 'search', 'I lost something', 'Tell staff what you are missing. They tell you in a chat if it turns up.', 'Report a missing item')),
      el('div.lf-links', {},
        link('#board', 'list', 'Lost & Found items', n === null ? 'See what has been found, and say if one is yours' : n ? `${n} ${n === 1 ? 'thing is' : 'things are'} waiting for ${n === 1 ? 'its' : 'their'} owner. See one that is yours, or one you found?` : 'Nothing is waiting right now. Things already given back are listed here too.',
          n ? el('span.lf-count', { text: String(n) }) : null),
        mine.threads.length ? link('#chats', 'chat', mine.threads.length === 1 ? 'My chat with staff' : 'My chats with staff', mine.threads.length === 1 ? `About: ${mine.threads[0].what}` : `${mine.threads.length} open`,
          mine.unread ? el('i.pip.lf-pip', { title: `${mine.unread} new from staff`, text: String(mine.unread) }) : null) : null)));
    /* How many things are on the board, filled in when it is known. */
    if (waitingCount === null) api.get('/api/lostfound/board').then((d) => { board.data = d; waitingCount = d.waiting.length; if ((location.hash.slice(1) || 'home') === 'home') home(); }).catch(() => {});
  }

  /* ----- I found something ----- */
  function foundForm() {
    fill(head, back(), el('h1', {}, 'I found something'), el('p', {}, 'Describe it and add pictures. Staff check it, then put it on the Lost & Found board so its owner can find it.'));
    const photos = photoPicker(2);
    const form = el('form.lf-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const x = form.elements, send = $('.btn-primary', form);
      if (photos.busy()) return fail(form, { message: 'Wait for the pictures to finish uploading.' });
      send.disabled = true;
      try {
        const out = await api.post('/api/lostfound/found', { what: x.what.value, color: x.color.value, nameOn: x.nameOn.value, place: x.place.value, notes: x.notes.value, photos: photos.ids() });
        await loadMine(); reported(out.thread, 'Staff have your report. They may ask you something in the chat, so keep an eye on it.');
      } catch (err) { send.disabled = false; fail(form, err); }
    } },
      field('What is it?', input('what', 'A water bottle, a hoodie, a charger…')),
      el('div.fgrid', {},
        field('What color is it?', input('color', 'Blue with a black lid', 40)),
        field('Does it have a name on it?', input('nameOn', 'The name, or leave empty', 80), 'Only staff see the name. It is used to check whose it is.')),
      field('Where is it now?', input('place', 'The front office, room 214, where you left it…', 120), 'Where you turned it in, or where staff can pick it up.'),
      field('Anything else? (optional)', el('textarea', { name: 'notes', rows: 3, maxlength: 600, placeholder: 'Where and when you found it, stickers, scratches…' })),
      photos.node,
      el('p.lf-err.notice.bad', { hidden: true, role: 'alert' }),
      el('div.btnrow', {}, el('button.btn-primary', { type: 'submit' }, 'Report')));
    fill(host, el('section.panel', {}, el('div.panel-body', {}, form)));
  }

  /* ----- I lost something ----- */
  function lostForm() {
    fill(head, back(), el('h1', {}, 'I lost something'), el('p', {}, 'Look through the Lost & Found items first — it may already be there. If not, tell staff what you are missing.'));
    const photos = photoPicker(0);
    const u = cfg.user;
    const form = el('form.lf-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const x = form.elements, send = $('.btn-primary', form);
      if (photos.busy()) return fail(form, { message: 'Wait for the pictures to finish uploading.' });
      send.disabled = true;
      try {
        const out = await api.post('/api/lostfound/lost', { what: x.what.value, color: x.color.value, nameOn: x.nameOn.value, place: x.place.value, notes: x.notes.value, photos: photos.ids(),
          first: x.first.value, middle: x.middle.value, last: x.last.value, email: x.email.value });
        await loadMine(); reported(out.thread, 'Staff have your report. If it turns up they will tell you in the chat.');
      } catch (err) { send.disabled = false; fail(form, err); }
    } },
      el('p.hintline', {}, el('a', { href: '#board' }, 'See the Lost & Found items first')),
      field('What did you lose?', input('what', 'A water bottle, a hoodie, a charger…')),
      el('div.fgrid', {},
        field('What color is it?', input('color', 'Grey with a white logo', 40)),
        field('Does it have a name on it?', input('nameOn', 'The name, or leave empty', 80))),
      field('Where did you last have it? (optional)', input('place', 'The gym, the bus, room 108…', 120)),
      field('Anything else? (optional)', el('textarea', { name: 'notes', rows: 3, maxlength: 600, placeholder: 'When you lost it, stickers, what is inside…' })),
      photos.node,
      el('div.fgrid', {},
        field('First name', input('first', '', 40, 'text', 'given-name')),
        field('Middle name (optional)', input('middle', '', 40, 'text', 'additional-name')),
        field('Last name', input('last', '', 40, 'text', 'family-name'))),
      field('Email', input('email', 'so staff can reach you', 120, 'email', 'email')),
      el('p.lf-err.notice.bad', { hidden: true, role: 'alert' }),
      el('div.btnrow', {}, el('button.btn-primary', { type: 'submit' }, 'Submit')));
    if (u && u.email) form.elements.email.value = u.email;
    fill(host, el('section.panel', {}, el('div.panel-body', {}, form)));
  }
  /* Sent: said plainly, then the chat. */
  function reported(threadId, text) {
    fill(head, el('h1', {}, 'Reported'));
    fill(host, el('section.panel', {}, el('div.panel-body.lf-done', {},
      el('p', { text }),
      el('div.btnrow', {}, el('button.btn-primary', { type: 'button', onclick: () => go(`chat-${threadId}`) }, 'Go to the chat'), el('a.btn', { href: '#home' }, 'Back to Lost & Found')))));
    setTimeout(() => { if (/^Reported$/.test(($('h1', head) || {}).textContent || '')) go(`chat-${threadId}`); }, 2500);
  }

  /* ----- the board ----- */
  let boardTab = 'waiting';
  async function board() {
    fill(head, back(), el('h1', {}, 'Lost & Found items'), el('p', {}, 'Things that were found and handed in. See one that is yours? Open it and press “This is mine”.'));
    fill(host, el('div.empty', {}, 'Loading…'));
    let data;
    try { data = await api.get('/api/lostfound/board'); } catch (err) { return fill(host, el('div.empty', { text: err.message })); }
    board.data = data;
    const card = (it) => el('a.lf-card', { href: `#item-${it.id}` },
      it.photos[0] ? el('img', { src: it.photos[0], alt: it.what, loading: 'lazy' }) : el('span.lf-nophoto', {}, 'No picture'),
      el('span.lf-card-text', {}, el('b', { text: it.what }), el('small', { text: [it.color, `${it.missing ? 'missing since' : 'found'} ${when(it.foundAt)}`].filter(Boolean).join(' · ') }),
        it.missing ? el('i.lf-tag', {}, 'Missing') : it.status === 'found' ? el('i.lf-tag', {}, 'Given back') : null));
    const paint = () => {
      const list = data[boardTab] || [];
      fill(host,
        el('div.seg.lf-seg', { role: 'tablist', 'aria-label': 'Which items' },
          [['waiting', 'Waiting for their owner', data.waiting.length], ['missing', 'Missing', (data.missing || []).length], ['found', 'Found — given back', data.found.length]].map(([k, label, n]) =>
            el('button', { type: 'button', role: 'tab', 'aria-selected': boardTab === k ? 'true' : 'false', onclick: () => { boardTab = k; paint(); } }, label, el('span.count', { text: String(n) })))),
        boardTab === 'found' ? el('p.hintline', {}, 'These were given to somebody who said they were theirs. If one is really yours, open it and say so: staff will sort it out.') : null,
        boardTab === 'missing' ? el('p.hintline', {}, 'Things people are looking for. Found one? Open it and press “I found this item”.') : null,
        list.length ? el('div.lf-cards', {}, list.map(card)) : el('div.panel', {}, el('div.empty', {}, boardTab === 'waiting' ? 'Nothing is waiting for its owner right now.' : boardTab === 'missing' ? 'Nothing is listed as missing right now.' : 'Nothing has been given back yet.')));
    };
    paint();
  }
  async function itemView(id) {
    let data = board.data;
    if (!data) { try { data = board.data = await api.get('/api/lostfound/board'); } catch (err) { return fill(host, el('div.empty', { text: err.message })); } }
    const it = data.waiting.concat(data.found, data.missing || []).find((x) => x.id === id);
    fill(head, back('board', '← Lost & Found items'), el('h1', { text: it ? it.what : 'Not on the board' }));
    if (!it) return fill(host, el('div.panel', {}, el('div.empty', {}, 'That item is not on the board any more.')));
    const big = el('img.lf-big', { src: it.photos[0] || '', alt: it.what, hidden: !it.photos.length });
    const fact = (label, value) => (value ? el('div.lf-fact', {}, el('span', { text: label }), el('b', { text: value })) : null);
    fill(host, el('section.panel', {}, el('div.panel-body.lf-item', {},
      el('div.lf-gallery', {}, big,
        it.photos.length > 1 ? el('div.lf-thumbs', {}, it.photos.map((u, i) => el('button', { type: 'button', 'aria-label': `Picture ${i + 1}`, onclick: () => { big.src = u; } }, el('img', { src: u, alt: '', loading: 'lazy' })))) : null),
      el('div.lf-facts', {},
        it.status === 'found' ? el('p.notice', {}, `This was given back to somebody on ${when(it.returnedAt || it.foundAt)}. If it is really yours, press the button and tell staff.`) : null,
        it.missing ? el('p.notice', {}, 'Somebody is looking for this. If you found it, press the button and tell staff where it is.') : null,
        fact('What', it.what), fact('Color', it.color), fact(it.missing ? 'Missing since' : 'Found', when(it.foundAt)), fact(it.missing ? 'Last had it' : 'Where it is', it.place),
        fact('Name on it', it.hasName ? (it.missing ? 'Yes — staff know what it says' : 'Yes — staff will ask you what it says') : ''), fact('More', it.notes),
        /* Two buttons, the same form behind each (your name and email), and a chat with staff after either. */
        el('div.btnrow.lf-itembtns', {},
          it.missing ? el('button.btn-primary', { type: 'button', onclick: () => claim(it, 'found') }, 'I found this item')
            : el('button.btn-primary', { type: 'button', onclick: () => claim(it, 'mine') }, it.status === 'found' ? 'This is actually my item' : 'Mark as my item'))))));
  }
  /* "This is mine": who you are, then a chat with staff. */
  function claim(it, mode = 'mine') {
    const found = mode === 'found';
    const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const form = el('form.lf-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const x = form.elements, send = $('.btn-primary', form); send.disabled = true;
      try {
        const out = await api.post(`/api/lostfound/items/${it.id}/${found ? 'found-it' : 'claim'}`, { first: x.first.value, middle: x.middle.value, last: x.last.value, email: x.email.value });
        await loadMine();
        fill(form, el('h3', {}, 'Sent to staff'), el('p.dialog-lead', {}, found ? 'Staff have your name and email. Tell them in the chat where the item is.' : 'Staff have your name and email. Talk to them in the chat to arrange getting it back.'),
          el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Later'), el('button.btn-primary', { type: 'button', onclick: () => { close(); go(`chat-${out.thread}`); } }, 'Go to the chat')));
      } catch (err) { send.disabled = false; fail(form, err); }
    } },
      el('h3', { text: found ? `You found “${it.what}”?` : `“${it.what}” is yours?` }),
      el('p.dialog-lead', {}, found ? 'Tell staff who you are. They get it back to the person who lost it.' : 'Tell staff who you are. They check it is yours before handing it over.'),
      field('First name', input('first', '', 40, 'text', 'given-name')),
      field('Middle name (optional)', input('middle', '', 40, 'text', 'additional-name')),
      field('Last name', input('last', '', 40, 'text', 'family-name')),
      field('Email', input('email', '', 120, 'email', 'email')),
      el('p.lf-err.notice.bad', { hidden: true, role: 'alert' }),
      el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Cancel'), el('button.btn-primary', { type: 'submit' }, 'Get')));
    if (cfg.user && cfg.user.email) form.elements.email.value = cfg.user.email;
    const backdrop = el('div.modal-back', { onclick: (e) => { if (e.target === backdrop) close(); } }, el('div.modal', { role: 'dialog', 'aria-label': found ? 'I found this item' : 'Mark as my item' }, form));
    document.body.append(backdrop); document.addEventListener('keydown', onKey);
    setTimeout(() => form.elements.first.focus(), 50);
  }

  /* ----- my chats ----- */
  function chats() {
    if (mine.threads.length === 1) return go(`chat-${mine.threads[0].id}`);
    fill(head, back(), el('h1', {}, 'My chats with staff'));
    fill(host, mine.threads.length ? el('div.lf-chatlist', {}, mine.threads.map((t) => el('a.lf-chatrow', { href: `#chat-${t.id}` },
      el('span', {}, el('b', { text: t.what }), el('small', { text: t.say })), t.unread ? el('i.pip.lf-pip', { text: String(t.unread) }) : null)))
      : el('div.panel', {}, el('div.empty', {}, 'You have no open chats.')));
  }
  const STAFF_SAY = { online: 'Staff are online', idle: 'Staff are away', offline: 'Staff are offline — they will answer when they are back' };
  function chat(id) {
    fill(head, back(), el('h1', {}, 'Chat with staff'));
    const log = el('div.disc-log', { role: 'log', 'aria-live': 'polite' }), top = el('div.lf-chattop'), box = el('textarea', { rows: 2, maxlength: 1500, placeholder: 'Write to staff', 'aria-label': 'Write to staff' });
    let last = 0, msgs = [], over = false, topKey = '';
    const send = async () => {
      const text = box.value.trim(); if (!text || over) return;
      box.value = '';
      try { await api.post(`/api/lostfound/threads/${id}`, { body: text }); await pull(); } catch (err) { box.value = text; toast(err.message, 'bad'); }
    };
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send(); } });
    const foot = el('form.disc-send', { onsubmit: (e) => { e.preventDefault(); send(); } }, box, el('button.btn-primary', { type: 'submit' }, 'Send'));
    async function pull() {
      if (over) return;
      try {
        const out = await api.get(`/api/lostfound/threads/${id}?after=${last}${document.hidden ? '&away=1' : ''}`);
        const key = `${out.staff}|${out.item.what}|${out.item.status}`;
        if (key !== topKey) {
          topKey = key;
          fill(top, out.item.photos[0] ? el('img', { src: out.item.photos[0], alt: '' }) : null,
            el('span.lf-chatwhat', {}, el('b', { text: out.item.what }), el('small', { text: `${out.say}${out.item.kind === 'found' && out.role === 'finder' ? { pending: ' · staff are checking it', approved: ' · it is on the board', denied: ' · not put on the board', found: ' · it was given back' }[out.item.status] || '' : ''}` })),
            el('span.app-pres.worded', { title: STAFF_SAY[out.staff] }, el(`i.presdot.${out.staff}`), el('span', { text: out.staff === 'online' ? 'Staff online' : out.staff === 'idle' ? 'Staff away' : 'Staff offline' })));
        }
        if (out.messages.length || !log.firstChild) {
          msgs = msgs.concat(out.messages); if (msgs.length) last = msgs[msgs.length - 1].id;
          const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
          fill(log, msgs.length ? msgs.map((m) => el(`div.disc-msg${m.fromStaff ? '' : '.mine'}`, {},
            el('div.disc-meta', {}, el('b', { text: m.fromStaff ? m.author : 'You' }), m.fromStaff ? el('span.disc-tag', {}, 'staff') : null, el('time', { datetime: m.createdAt, text: whenFull(m.createdAt) })),
            el('p', { text: m.body }))) : el('div.empty', { text: `${STAFF_SAY[out.staff]}. Write here if you want to add anything.` }));
          if (atEnd) log.scrollTop = log.scrollHeight;
          loadMine();
        }
      } catch (err) {
        if (err.status === 404) { over = true; clearInterval(timer); await loadMine(); fill(host, el('section.panel', {}, el('div.panel-body.lf-done', {}, el('p', {}, 'Staff closed this chat. If you still need help, start a new report or ask a member of staff.'), el('div.btnrow', {}, el('a.btn-primary.btn', { href: '#home' }, 'Back to Lost & Found'))))); }
      }
    }
    fill(host, el('section.panel', {}, el('div.panel-body.disc', {}, top, log, foot)));
    const timer = setInterval(pull, 3000);
    const vis = () => pull();
    document.addEventListener('visibilitychange', vis);
    stop = () => { clearInterval(timer); document.removeEventListener('visibilitychange', vis); over = true; };
    pull();
  }

  async function route() {
    stop(); stop = () => {};
    const h = location.hash.slice(1) || 'home';
    let m;
    if (h === 'found') foundForm();
    else if (h === 'lost') lostForm();
    else if (h === 'board') await board();
    else if ((m = /^item-(\d+)$/.exec(h))) await itemView(Number(m[1]));
    else if (h === 'chats') chats();
    else if ((m = /^chat-(\d+)$/.exec(h))) chat(Number(m[1]));
    else home();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  await loadMine();
  await route();
  Chrome.refreshPips(cfg.user, cfg.site);
  /* The chat choice appears and disappears by itself, and the number on it stays current. */
  setInterval(async () => { if (document.hidden) return; const was = JSON.stringify(mine); await loadMine(); if (JSON.stringify(mine) !== was && (location.hash.slice(1) || 'home') === 'home') home(); }, 8000);
})().catch((e) => toast(e.message, 'bad'));
