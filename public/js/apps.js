/* The Staff Apps page: an applicant answers the questions, sends them, and
   watches this page for the answer. Only people whose role has "See the Staff
   Apps tab" ever get here. */

(async function boot() {
  const cfg = await loadConfig();
  if (!cfg.user) return location.replace('/signin?signup&next=%2Fapps');

  document.title = `${W('nav.apps', 'Staff Apps')} · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/apps', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);

  const STATUS = {
    submitted: W('apps.submitted', 'Sent — waiting for staff to read it'),
    reviewing: W('apps.reviewing', 'Being reviewed'),
    accepted: W('apps.accepted', 'Accepted'),
    declined: W('apps.declined', 'Not this time'),
  };

  const draw = async () => {
    const data = await api.get('/api/apps/mine');
    const app = data.application;
    /* One application each: once sent it is locked, unless staff gave another chance. */
    const decided = app && !data.canApply;

    fill($('#head'),
      el('h1', { text: W('apps.title', 'Staff application') }),
      data.intro ? el('p', { text: data.intro }) : null);

    const status = app
      ? el(`div.appstatus.app-${app.status}`, {},
          el('b', { text: STATUS[app.status] || app.status }),
          el('span', { text: `${app.name ? `${app.name} · ` : ''}Sent ${whenFull(app.createdAt)}${app.updatedAt !== app.createdAt ? ` · last change ${whenFull(app.updatedAt)}` : ''}` }),
          app.note ? el('p', { text: app.note }) : null)
      : el('div.appstatus', {}, el('b', { text: W('apps.none', 'You have not sent an application yet.') }));

    if (decided) {
      return fill($('#pane'), status,
        el('p.hintline', {}, app.status === 'declined'
          ? 'You cannot send another application unless staff give you another chance.'
          : app.status === 'accepted' ? '' : 'Your application is in. It cannot be changed or sent again unless staff let you apply again.'),
        el('div.panel-body', {}, app.answers.map((x) => el('div.qa', {}, el('span.q', { text: x.q }), el('p.a', { class: x.a ? '' : 'blank', text: x.a || 'left blank' })))));
    }

    /* Line the saved answers up with today's questions by the question's own
       wording, so reordering the form does not shuffle the answers. `v` is the
       raw value (a list for checkboxes); older answers only have the text. */
    const previous = new Map((app ? app.answers : []).map((x) => [x.q, x.v !== undefined ? x.v : x.a]));
    const off = false;
    // Older servers send plain strings; treat those as paragraph questions.
    const questions = data.questions.map((q) => (typeof q === 'string' ? { label: q, type: 'long', options: [], required: true } : q));

    /* Each control knows how to hand back its own answer. */
    const readers = [];
    const fields = questions.map((q, i) => {
      /* A section heading starts a new page; it has nothing to answer. */
      if (q.type === 'section') {
        readers.push(() => null);
        return el('div.app-section', {}, el('h2', { text: q.label }), q.note ? el('p', { text: q.note }) : null);
      }
      const was = previous.get(q.label);
      const title = el('span', {}, q.label, q.required ? null : el('small.optional', {}, ' (optional)'));

      if (q.type === 'choice' || q.type === 'checks') {
        const multi = q.type === 'checks';
        const picked = new Set(multi ? (Array.isArray(was) ? was : String(was || '').split(', ')) : [String(was || '')]);
        const inputs = q.options.map((o) => el('input', { type: multi ? 'checkbox' : 'radio', name: `a${i}`, value: o, checked: picked.has(o), disabled: off }));
        readers.push(() => (multi ? inputs.filter((x) => x.checked).map((x) => x.value) : (inputs.find((x) => x.checked) || { value: '' }).value));
        return el('fieldset.field.pickgroup', { 'data-q': `a${i}` }, el('legend', {}, title),
          q.options.map((o, n) => el('label.check', {}, inputs[n], el('span', { text: o }))));
      }
      if (q.type === 'select') {
        const sel = el('select', { name: `a${i}`, disabled: off },
          el('option', { value: '' }, 'Choose…'), q.options.map((o) => el('option', { value: o, selected: was === o }, o)));
        readers.push(() => sel.value);
        return el('label.field', { 'data-q': `a${i}` }, title, sel);
      }
      const box = q.type === 'short'
        ? el('input', { type: 'text', name: `a${i}`, maxlength: 200, disabled: off, value: typeof was === 'string' ? was : '' })
        : el('textarea', { name: `a${i}`, maxlength: 2000, disabled: off });
      if (q.type !== 'short') box.value = typeof was === 'string' ? was : '';
      readers.push(() => box.value);
      return el('label.field', { 'data-q': `a${i}` }, title, box);
    });

    /* On the shared applicant password nobody knows who this is, so ask. */
    const who = data.askName ? [
      el('label.field', { 'data-q': 'name' }, el('span', {}, 'Your name'),
        el('input', { type: 'text', name: 'name', maxlength: 60, disabled: off, value: (app && app.name) || Store.get('psh.name', '') })),
      el('label.field', { 'data-q': 'email' }, el('span', {}, 'Your email', el('small.optional', {}, ' (optional)')),
        el('input', { type: 'email', name: 'email', maxlength: 120, disabled: off, value: (app && app.email) || Store.get('psh.contact', ''), placeholder: 'you@example.com' })),
    ] : [];

    /* The form, one page per section. With no sections it is one page as before.
       Next checks the page's required questions before moving on; the last
       page has Send. */
    const pages = [[]];
    questions.forEach((q, i) => { if (q.type === 'section' && pages[pages.length - 1].length) pages.push([]); pages[pages.length - 1].push(i); });
    let page = 0;
    const pageNodes = pages.map((idx, n) => el('div.app-page', { hidden: n !== 0 }, n === 0 ? who : null, idx.map((i) => fields[i])));
    const stepLine = el('p.app-step');
    const back = el('button.btn', { type: 'button' }, 'Back');
    const next = el('button.btn-primary', { type: 'button' }, 'Next');
    const send = el('button.btn-primary', { type: 'submit' }, app ? 'Send new application' : W('apps.send', 'Send application'));
    /* What is still missing on one page, from the required questions on it. */
    const missingOn = (n) => pages[n].find((i) => {
      const q = questions[i];
      if (q.type === 'section' || !q.required) return false;
      const v = readers[i]();
      return Array.isArray(v) ? !v.length : !String(v || '').trim();
    });
    const show = (n) => {
      page = Math.max(0, Math.min(pages.length - 1, n));
      pageNodes.forEach((node, k) => { node.hidden = k !== page; });
      back.hidden = page === 0;
      next.hidden = page === pages.length - 1;
      send.hidden = page !== pages.length - 1;
      stepLine.textContent = pages.length > 1 ? `Page ${page + 1} of ${pages.length}` : '';
      stepLine.hidden = pages.length < 2;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    back.onclick = () => show(page - 1);
    next.onclick = () => {
      $$('.field.bad', form).forEach((f) => f.classList.remove('bad'));
      const gap = missingOn(page);
      if (gap !== undefined) {
        const wrap = $(`[data-q="a${gap}"]`, form);
        if (wrap) { wrap.classList.add('bad'); const first = $('input, textarea, select', wrap); if (first) first.focus(); }
        return toast(`Answer “${questions[gap].label}” first.`, 'bad');
      }
      show(page + 1);
    };
    const form = el('form', { novalidate: true },
      stepLine,
      pageNodes,
      el('div.btnrow', {}, back, el('span.spacer'), next, send),
    );
    show(0);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = $('button[type="submit"]', form);
      button.disabled = true;
      try {
        const body = { answers: readers.map((read) => read()) };
        if (data.askName) {
          body.name = form.elements.name.value;
          body.email = form.elements.email.value;
          Store.set('psh.name', body.name);
        }
        await api.put('/api/apps/mine', body);
        toast(app ? 'Saved.' : 'Sent. Staff can read it now.', 'good');
        await draw();
      } catch (err) {
        button.disabled = false;
        toast(err.message, 'bad');
        $$('.field.bad', form).forEach((f) => f.classList.remove('bad'));
        const wrap = err.field ? $(`[data-q="${err.field}"]`, form) : null;
        /* The question the server pointed at may be on another page: go to it. */
        if (wrap) { const at = pageNodes.findIndex((node) => node.contains(wrap)); if (at >= 0 && at !== page) show(at); }
        if (wrap) { wrap.classList.add('bad'); const first = $('input, textarea, select', wrap); if (first) first.focus(); }
      }
    });

    fill($('#pane'), status, app && data.canApply ? el('p.hintline', {}, 'Staff have given you another chance. Fill it in and send it again.') : null, el('div.panel-body', {}, form));
  };

  await draw();
  Chrome.refreshPips(cfg.user, cfg.site);

  /* The chat staff can open on an application. It is on this page only while
     staff have it switched on: off or ended, there is nothing here at all.
     Muted, it can be read but the box is shut. */
  const chat = { host: null, log: null, foot: null, last: 0, muted: null, msgs: [], rev: null, editing: null, can: '' };
  const drawChat = (out) => {
    if (!out.on) { if (chat.host) { chat.host.remove(); chat.host = null; chat.last = 0; chat.msgs = []; chat.muted = null; } return; }
    if (!chat.host) {
      chat.log = el('div.disc-log', { role: 'log', 'aria-live': 'polite' });
      chat.foot = el('div.disc-foot');
      chat.host = el('section.panel.appchat', { id: 'appchat' },
        el('div.panel-head', {}, el('h2', {}, 'Chat with staff')),
        el('div.panel-body.disc', {}, el('p.hintline', {}, 'Staff opened this chat about your application. Only you and the staff looking at it can read it.'), chat.log, chat.foot));
      $('#pane').after(chat.host);
    }
    /* Something was edited or deleted: read it all again (not while you are editing one). */
    if (chat.rev !== null && out.rev !== chat.rev && chat.last && !chat.editing) { chat.rev = out.rev; chat.msgs = []; chat.last = 0; chat.log.textContent = ''; return pullChat(); }
    chat.rev = out.rev;
    const canNow = `${out.canEdit}${out.canDelete}`, redraw = canNow !== chat.can; chat.can = canNow;
    const reread = async () => { chat.editing = null; chat.msgs = []; chat.last = 0; chat.log.textContent = ''; await pullChat(); };
    const mineActs = (m) => (m.fromApplicant && (out.canEdit || out.canDelete) ? el('span.disc-acts', {},
      out.canEdit ? el('button.disc-act', { type: 'button', onclick: () => { chat.editing = m.id; chat.can = ''; pullChat(); } }, 'Edit') : null,
      out.canDelete ? el('button.disc-act.danger', { type: 'button', onclick: async () => { if (!confirm('Delete this message?')) return; try { await api.del(`/api/apps/chat/${m.id}`); await reread(); } catch (err) { toast(err.message, 'bad'); } } }, 'Delete') : null) : null);
    const editBox = (m) => {
      const box = el('textarea.disc-edit', { rows: 2, maxlength: 2000, 'aria-label': 'Edit your message' }); box.value = m.body;
      const save = async () => { const text = box.value.trim(); if (!text) return toast('A message cannot be empty.', 'bad'); try { await api.patch(`/api/apps/chat/${m.id}`, { body: text }); await reread(); } catch (err) { toast(err.message, 'bad'); } };
      setTimeout(() => box.focus(), 0);
      return el('div.disc-editwrap', {}, box, el('div.disc-acts', {}, el('button.btn-sm.btn-primary', { type: 'button', onclick: save }, 'Save'), el('button.btn-sm', { type: 'button', onclick: () => { chat.editing = null; chat.can = ''; pullChat(); } }, 'Cancel')));
    };
    if (out.messages.length || !chat.log.firstChild || redraw) {
      chat.msgs = chat.msgs.concat(out.messages);
      if (chat.msgs.length) chat.last = chat.msgs[chat.msgs.length - 1].id;
      const atEnd = chat.log.scrollHeight - chat.log.scrollTop - chat.log.clientHeight < 60;
      fill(chat.log, chat.msgs.length ? chat.msgs.map((m) => el(`div.disc-msg${m.fromApplicant ? '.mine' : ''}`, {},
        el('div.disc-meta', {}, el('b', { text: m.fromApplicant ? 'You' : m.author }), m.fromApplicant ? null : el('span.disc-tag', {}, 'staff'), el('time', { datetime: m.createdAt, text: whenFull(m.createdAt) }), chat.editing === m.id ? null : mineActs(m)),
        chat.editing === m.id ? editBox(m) : el('p', { text: m.body }))) : el('div.empty', {}, 'No messages yet. You can write first.'));
      if (atEnd) chat.log.scrollTop = chat.log.scrollHeight;
    }
    if (chat.muted !== out.muted) {
      chat.muted = out.muted;
      const box = el('textarea', { rows: 2, maxlength: 2000, placeholder: 'Write to staff', 'aria-label': 'Write to staff' });
      const send = async () => {
        const text = box.value.trim();
        if (!text) return;
        try { await api.post('/api/apps/chat', { body: text }); box.value = ''; await pullChat(); }
        catch (err) { toast(err.message, 'bad'); pullChat(); }
      };
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send(); } });
      fill(chat.foot, out.muted ? el('div.cl-locked', {}, 'Staff have muted this chat for now. You can still read it.')
        : el('form.disc-send', { onsubmit: (e) => { e.preventDefault(); send(); } }, box, el('button.btn-primary', { type: 'submit' }, 'Send')));
    }
  };
  async function pullChat() {
    try { drawChat(await api.get(`/api/apps/chat?after=${chat.host ? chat.last : 0}`)); } catch { /* next time */ }
  }
  await pullChat();
  setInterval(() => { if (!document.hidden) pullChat(); }, 4000);
  // The decision turns up on its own while the page is open.
  /* ...but never redraw the form under somebody who is filling it in: only
     refresh once there is an application on file and nothing is being typed. */
  setInterval(async () => {
    if (document.hidden || document.activeElement.matches('textarea, input, select')) return;
    try { if ((await api.get('/api/apps/mine')).application) await draw(); } catch { /* next time */ }
  }, 30000);
})().catch((e) => toast(e.message, 'bad'));
