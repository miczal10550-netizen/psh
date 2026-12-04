/* Staff -> Assistant (owner only).

   A Claude model the owner can ask about the site: what is going on, how the
   server is doing, what changed, how something works, how to do something.
   It looks things up on the live site but cannot change anything. The
   conversation lives on this page only: leaving the section forgets it. */
(() => {
  const { el, fill, api, toast, confirmBox } = window.UI;

  /* The model writes a little Markdown. Turned into nodes by hand: paragraphs,
     numbered and bulleted lists, **bold**, `code`. Nothing is ever put in as HTML. */
  function inline(text) {
    const out = [];
    const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
    let at = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > at) out.push(text.slice(at, m.index));
      out.push(m[1] !== undefined ? el('b', { text: m[1] }) : el('code', { text: m[2] }));
      at = m.index + m[0].length;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }
  function render(text) {
    const nodes = [];
    let list = null, kind = '';
    const flush = () => { if (list) { nodes.push(list); list = null; kind = ''; } };
    for (const raw of String(text).split('\n')) {
      const line = raw.trimEnd();
      const num = /^\s*(\d+)[.)]\s+(.*)$/.exec(line), dot = /^\s*[-*•]\s+(.*)$/.exec(line), head = /^\s*#{1,4}\s+(.*)$/.exec(line);
      if (num || dot) {
        const want = num ? 'ol' : 'ul';
        if (kind !== want) { flush(); list = el(want); kind = want; }
        list.append(el('li', {}, inline(num ? num[2] : dot[1])));
      } else if (!line.trim()) flush();
      else if (head) { flush(); nodes.push(el('p.ai-head', {}, inline(head[1]))); }
      else { flush(); nodes.push(el('p', {}, inline(line))); }
    }
    flush();
    return nodes;
  }

  const TOOL = { server_status: 'the server', who_is_here: 'who is here', site_overview: 'the site\'s numbers', recent_activity: 'the log', how_it_works: 'the documentation' };

  Staff.register({
    id: 'ai', label: 'Assistant', group: 'Owner', ownerOnly: true,
    async render(host) {
      let info = await api.get('/api/admin/ai');
      let chats = [];          // the saved conversations, newest first
      let chatId = null;       // the one that is open; null = a new one, not saved until the first question
      let busy = false;
      const body = el('div.view-body');

      const log = el('div.ai-log', { role: 'log', 'aria-live': 'polite' });
      const box = el('textarea', { rows: 2, maxlength: 4000, 'aria-label': 'Your question' });
      const send = el('button.btn-primary', { type: 'submit' }, 'Ask');
      const list = el('div.ai-chats');
      const side = el('aside.ai-side');

      /* ----- files attached to a question -----
         Uploaded as soon as they are chosen (or pasted, or dropped on the
         box), shown as chips above it, and sent with the next question. */
      let pending = [];        // { id, name, size, image }
      const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
      const tray = el('div.ai-tray', { hidden: true });
      const paintTray = () => { tray.hidden = !pending.length; fill(tray, pending.map((f) => el('span.ai-chip', {}, el('b', { text: f.name }), el('small', { text: sizeText(f.size) }), el('button', { type: 'button', 'aria-label': `Remove ${f.name}`, onclick: () => { pending = pending.filter((x) => x !== f); paintTray(); } }, '×')))); };
      async function addFiles(fileList) {
        for (const file of Array.from(fileList || [])) {
          if (pending.length >= 4) { toast('Up to 4 files with one question.', 'bad'); break; }
          if (file.size > 10 * 1024 * 1024) { toast(`${file.name} is bigger than 10 MB.`, 'bad'); continue; }
          if (!file.size) { toast(`${file.name} is empty.`, 'bad'); continue; }
          try {
            const res = await fetch('/api/admin/ai/files', { method: 'POST', credentials: 'same-origin', body: file, headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name || 'pasted file') } });
            const data = await res.json().catch(() => null);
            if (!res.ok) throw new Error((data && data.error) || `The server answered ${res.status}.`);
            pending.push(data.file); paintTray();
          } catch (err) { toast(`${file.name}: ${err.message}`, 'bad'); }
        }
      }
      const picker = el('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
      const attach = el('button.ai-attach', { type: 'button', title: 'Attach a file', 'aria-label': 'Attach a file', onclick: () => picker.click() }, Icon('plus'));
      const fileNodes = (files) => (files && files.length ? el('div.ai-files', {}, files.map((f) => (f.image
        ? el('a.ai-pic', { href: `/api/admin/ai/files/${f.id}`, target: '_blank', rel: 'noopener', title: `${f.name} — open full size` }, el('img', { src: `/api/admin/ai/files/${f.id}`, alt: f.name, loading: 'lazy' }))
        : el('a.ai-file', { href: `/api/admin/ai/files/${f.id}?download`, download: f.name, title: `Download ${f.name}` }, el('b', { text: f.name }), el('small', { text: sizeText(f.size) }))))) : null);

      /* Your own questions can be edited: the box turns into a text box, and
         Save asks again with the new wording. Everything after that question
         in the chat is replaced by the new answer. */
      function editQuestion(node, id, text) {
        if (busy) return;
        const area = el('textarea', { rows: 3, maxlength: 4000, 'aria-label': 'Edit your question' }, text);
        const holder = node.querySelector('.ai-text'), tools = node.querySelector('.ai-edit');
        const stop = () => { fill(holder, el('p', { text })); if (tools) tools.hidden = false; };
        const save = async () => {
          const next = area.value.trim();
          if (!next) return toast('Write the question first.', 'bad');
          if (next === text) return stop();
          busy = true; send.disabled = true;
          fill(holder, el('p', { text: next }), el('p.ai-wait', {}, el('span.typing-dots', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), ' Asking again…'));
          try {
            const out = await api.put(`/api/admin/ai/messages/${id}`, { content: next });
            showTurns(out.messages);
            loadChats();
          } catch (err) { toast(err.message, 'bad'); stop(); }
          busy = false; send.disabled = false;
        };
        if (tools) tools.hidden = true;
        fill(holder, area, el('div.ai-editbar', {}, el('button.btn-primary.btn-sm', { type: 'button', onclick: save }, 'Save'), el('button.btn-sm', { type: 'button', onclick: stop }, 'Cancel')));
        area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } else if (e.key === 'Escape') stop(); });
        area.focus(); area.setSelectionRange(area.value.length, area.value.length);
      }
      const showTurns = (messages) => {
        fill(log);
        for (const m of messages) bubble(m.role === 'assistant' ? 'ai' : 'me', m.role === 'assistant' ? render(m.content) : [el('p', { text: m.content })], m.role === 'assistant' ? looked(m.tools) : null, m.files, m.role === 'user' ? { id: m.id, text: m.content } : null);
      };

      const bubble = (role, kids, note, files, mine) => {
        const node = el(`div.ai-msg.${role}`, {}, el('small', { text: role === 'me' ? 'You' : 'Assistant' }), fileNodes(files), el('div.ai-text', {}, kids), note ? el('small.ai-note', { text: note }) : null,
          mine ? el('button.ai-edit', { type: 'button', title: 'Edit this question and ask again', onclick: () => editQuestion(node, mine.id, mine.text) }, 'Edit') : null);
        log.append(node); log.scrollTop = log.scrollHeight;
        return node;
      };
      const looked = (tools) => (tools && tools.length ? `Looked at ${tools.map((t) => TOOL[t] || t).join(', ')}` : null);
      const welcome = () => { fill(log); };   // a new chat starts empty

      /* ----- the list of conversations ----- */
      const when = (iso) => { const d = new Date(iso), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return days <= 0 ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : days === 1 ? 'Yesterday' : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
      const paintList = () => fill(list, chats.length ? chats.map((c) => el(`div.ai-chat${c.id === chatId ? '.on' : ''}`, {},
        el('button.ai-chat-open', { type: 'button', 'aria-current': c.id === chatId ? 'true' : 'false', onclick: () => openChat(c.id) }, el('b', { text: c.title || 'Conversation' }), el('small', { text: `${when(c.updatedAt)}${c.custom ? ' · named by you' : ''}` })),
        el('button.ai-chat-ren', { type: 'button', title: 'Rename this chat', 'aria-label': `Rename the chat “${c.title}”`, onclick: () => renameChat(c) }, Icon('pencil')),
        el('button.ai-chat-del', { type: 'button', title: 'Delete this chat', 'aria-label': `Delete the chat “${c.title}”`, onclick: () => removeChat(c) }, '×')))
        : el('p.ai-none', {}, 'No saved chats yet. Ask something and it is kept here.'));
      const loadChats = async () => { try { chats = (await api.get('/api/admin/ai/chats')).chats; } catch { /* keep what is shown */ } paintList(); };

      function newChat() {
        if (busy) return;
        chatId = null; pending = []; paintTray(); welcome(); paintList();
        side.classList.remove('open');
        if (window.innerWidth > 780) box.focus();
      }
      async function openChat(id) {
        if (busy) return;
        let data;
        try { data = await api.get(`/api/admin/ai/chats/${id}`); } catch (err) { toast(err.message, 'bad'); return loadChats(); }
        chatId = id; fill(log);
        showTurns(data.messages);
        paintList(); side.classList.remove('open');
      }
      async function renameChat(c) {
        const out = await Staff.dialog({ title: 'Rename this chat', body: 'The site names each chat after what it is about and keeps the name up to date. Give it a name of your own and it is left alone. Leave the box empty to hand the naming back.', saveLabel: 'Save',
          fields: [el('label.field', { 'data-field': 'title' }, el('span', {}, 'Name'), el('input', { name: 'title', type: 'text', maxlength: 60, value: c.title || '', autocomplete: 'off' }))],
          onSave: (form) => api.patch(`/api/admin/ai/chats/${c.id}`, { title: form.elements.title.value }) });
        if (out) loadChats();
      }
      async function removeChat(c) {
        if (!(await confirmBox({ title: 'Delete this chat?', body: `“${c.title}” and everything in it is removed for good.`, confirmLabel: 'Delete', danger: true }))) return;
        try { await api.del(`/api/admin/ai/chats/${c.id}`); } catch (err) { return toast(err.message, 'bad'); }
        if (chatId === c.id) newChat();
        await loadChats();
        toast('Chat deleted.', 'good');
      }
      async function removeAll() {
        if (!chats.length) return;
        if (!(await confirmBox({ title: 'Delete every chat?', body: `All ${chats.length} saved conversations with the assistant are removed for good.`, confirmLabel: 'Delete all', danger: true }))) return;
        try { await api.del('/api/admin/ai/chats'); } catch (err) { return toast(err.message, 'bad'); }
        newChat(); await loadChats();
        toast('All chats deleted.', 'good');
      }

      async function ask(question) {
        const sending = pending.slice();
        const text = String(question || '').trim() || (sending.length ? (sending.length === 1 ? 'What is this file?' : 'What are these files?') : '');
        if (!text || busy) return;
        busy = true; send.disabled = true; box.value = ''; pending = []; paintTray();
        const mineNode = bubble('me', [el('p', { text })], null, sending);
        const wait = bubble('ai', [el('p.ai-wait', {}, el('span.typing-dots', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), ' Looking…')]);
        try {
          const out = await api.post('/api/admin/ai/ask', { question: text, chatId, files: sending.map((f) => f.id) });
          wait.remove();
          bubble('ai', render(out.text), looked(out.tools));
          chatId = out.chat.id;
          mineNode.append(el('button.ai-edit', { type: 'button', title: 'Edit this question and ask again', onclick: () => editQuestion(mineNode, out.questionId, text) }, 'Edit'));
          loadChats();
        } catch (err) {
          wait.remove();
          bubble('ai', [el('p.ai-error', { text: err.message })]);
        }
        busy = false; send.disabled = false;
        if (window.innerWidth > 780) box.focus();
      }

      const keyPanel = () => {
        const input = el('input', { type: 'password', name: 'key', autocomplete: 'off', maxlength: 400, placeholder: 'sk-ant-…', 'aria-label': 'Anthropic API key' });
        const save = async (key) => {
          try { info.key = (await api.put('/api/admin/ai/key', { key })).key; toast(key ? 'Key saved.' : 'Key removed.', 'good'); paint(); }
          catch (err) { toast(err.message, 'bad'); }
        };
        return Staff.panel(info.key.set ? 'Claude API key' : 'Use a Claude model instead (optional)', el('div.panel-body', {},
          info.key.set
            ? el('p', {}, info.key.source === 'environment' ? 'A key is set in the server\'s environment (ANTHROPIC_API_KEY)' : 'A key is saved on the server', `, ending in …${info.key.ending}. It is never shown in full or sent to this page.`)
            : el('p', {}, 'Optional. The assistant already works without this: it is built into the site and needs no key. If you ever want a Claude model from Anthropic to answer instead (it understands free-form questions better, but it is a paid service and each question costs a little), paste an Anthropic API key here. It is kept in a file on the server and never shown again.'),
          info.key.source === 'environment' ? null : el('form.ai-key', { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) save(input.value.trim()); } },
            input, el('button', { type: 'submit' }, info.key.set ? 'Replace key' : 'Save key'),
            info.key.set ? el('button.btn-danger', { type: 'button', onclick: () => save('') }, 'Remove') : null)));
      };

      const paint = () => {
        fill(side,
          el('div.ai-side-top', {}, el('button.btn-primary.ai-new', { type: 'button', onclick: newChat }, Icon('plus'), el('span', {}, 'New chat'))),
          el('div.ai-side-head', {}, el('span', {}, 'History'), el('button.btn-quiet.btn-sm', { type: 'button', onclick: removeAll }, 'Delete all')),
          list);
        fill(body,
          el('div.ai-layout', {},
            side,
            el('section.panel.ai-panel', {},
              el('div.ai-top', {},
                el('button.btn-sm.ai-history', { type: 'button', onclick: () => side.classList.toggle('open') }, 'History'),
                el('button.btn-sm.ai-new-small', { type: 'button', onclick: newChat }, Icon('plus'), el('span', {}, 'New chat'))),
              log,
              tray,
              el('form.ai-bar', { onsubmit: (e) => { e.preventDefault(); ask(box.value); } }, picker, attach, box, send))),
          /* The box to add (or replace, or remove) a Claude API key is always
             there; the note about what is sent to Anthropic only once one is saved. */
          info.key.set ? el('p.hintline', {}, `A Claude model (${info.model}) is answering. Never sent to Anthropic: passwords, IP addresses, email addresses, students' names, or anything written in tickets, chats and forgotten-login conversations. Attached pictures, PDFs and text files are sent. Up to 40 questions an hour.`) : null,
          keyPanel());
        paintList();
      };

      box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(box.value); } });
      box.addEventListener('paste', (e) => { const f = e.clipboardData && e.clipboardData.files; if (f && f.length) { e.preventDefault(); addFiles(f); } });
      body.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
      body.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });
      fill(host, Staff.header('Assistant', 'Ask what is going on, how the server is doing, or how to do something. Only you can open this.'), body);
      paint();
      welcome();
      await loadChats();
    },
  });
})();
