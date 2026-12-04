/* The support page: write to the staff, and talk it through in a chat.

   A thread belongs to this browser, not to a sign-in -- so it works the same
   with the student password, a staff ID, or no password at all in public
   mode. The open thread asks for new messages every few seconds. */

let categories = [];
let tickets = [];
let openId = null;
let me = null;
let site = null;
let poll = null;        // the timer for the open thread
let shown = { id: null, messages: [], status: null };

const catLabel = (key) => (categories.find((c) => c.key === key) || {}).label || key;
const statusLabel = (s) => ({
  open: W('support.open', 'Open'),
  waiting: W('support.answered', 'Answered'),
  resolved: W('support.closed', 'Closed'),
}[s] || s);

function stopPoll() { clearInterval(poll); poll = null; }

/* --------------------------------- list ---------------------------------- */

function paintList() {
  const list = $('#list');
  if (!tickets.length) {
    fill(list, el('div.empty', { text: W('support.none', 'No tickets yet. Press New ticket to write to the staff.') }));
    return;
  }
  const item = (t) =>
    el(`button.titem${t.seenByUser ? '' : '.unread'}`, {
      'aria-current': String(t.id) === String(openId),
      onclick: () => { openTicket(t.id); phoneFocus('#pane'); },
    },
      el('div.top', {}, el('span.subj', { text: t.subject }), el('span.time', { text: ago(t.updatedAt) })),
      t.preview ? el('div.peek', { text: `${t.preview.fromStaff ? 'Staff: ' : 'You: '}${t.preview.text}` }) : null,
      el('div.sub', {},
        t.seenByUser ? null : el('i.dot-new'),
        el(`span.pill.${t.status}`, { text: statusLabel(t.status) }),
        el('span', { text: catLabel(t.category) }),
      ),
    );

  /* Tickets still going first; the ones staff have closed stay underneath,
     so anything you were told before is still there to read. */
  const active = tickets.filter((t) => t.status !== 'resolved');
  const previous = tickets.filter((t) => t.status === 'resolved');
  fill(list,
    active.map(item),
    previous.length ? el('div.listsection', { text: `${W('support.previous', 'Previous tickets')} (${previous.length})` }) : null,
    previous.map(item),
  );
}

/* -------------------------------- compose -------------------------------- */

function paintCompose() {
  stopPoll();
  openId = 'new';
  paintList();
  history.replaceState(null, '', '/support#new');

  const field = (label, control) => el('label.field', {}, el('span', { text: label }), control);
  const mine = window.SupportAccount || {};
  /* Signed in: the ticket goes under the account (its username, and its email
     if it has one), so nothing is asked. A guest may give a name and an email,
     both optional. */
  const signedIn = !!(mine.username || window.SupportStaffName);
  const hasEmail = !!mine.email;
  const form = el('form.compose', { novalidate: true },
    el('div.panel-body', {},
      signedIn && hasEmail ? null : el('div.rowsplit', {},
        signedIn ? null : field(W('support.name', 'Your name (optional)'),
          el('input', { name: 'name', type: 'text', maxlength: 60,
                        value: Store.get('psh.name', ''), placeholder: W('support.namePlaceholder', 'So staff know who wrote in') })),
        hasEmail ? null : field(W('support.email', 'Your email (optional)'),
          el('input', { name: 'contact', type: 'email', maxlength: 120, autocomplete: 'email',
                        value: Store.get('psh.contact', ''), placeholder: 'you@example.com' })),
      ),
      signedIn ? el('p.compose-as', {}, `Sending as ${[window.SupportStaffName || mine.username, hasEmail ? mine.email : null].filter(Boolean).join(' · ')}, from your account.`) : null,
      el('div.rowsplit', {},
        field(W('support.about', 'About'),
          el('select', { name: 'category' }, categories.map((c) => el('option', { value: c.key }, c.label)))),
        field(W('support.subject', 'Subject'),
          el('input', { name: 'subject', type: 'text', maxlength: 120, required: true })),
      ),
      field(W('support.body', 'What is going on?'),
        el('textarea', { name: 'body', maxlength: 8000, required: true, class: 'tall',
                         placeholder: W('support.bodyPlaceholder', 'The more you tell us, the faster it gets fixed.') })),
    ),
    el('div.replybox', {},
      el('div.replyfoot', {},
        el('small', { text: W('support.afterSend', 'It lands with staff straight away. Their answer comes back here, on this browser.') }),
        el('span.spacer'),
        tickets.length ? el('button.btn-quiet', { type: 'button', onclick: () => openTicket(tickets[0].id) }, 'Cancel') : null,
        el('button.btn-primary', { type: 'submit' }, W('support.send', 'Send it')),
      ),
    ),
  );

  const flag = (err) => {
    $$('.field', form).forEach((f) => { f.classList.remove('bad'); const e = $('.err', f); if (e) e.remove(); });
    const input = err.field ? form.elements[err.field] : null;
    if (!input) return toast(err.message, 'bad');
    const wrap = input.closest('.field');
    wrap.classList.add('bad');
    wrap.append(el('small.err', { text: err.message }));
    input.focus();
  };

  /* What is typed is kept in this browser until it is sent, so a refresh,
     another page or closing the site does not lose it. */
  const DRAFT = 'bell.support.draft';
  try {
    const saved = JSON.parse(Store.get(DRAFT, '') || '{}');
    for (const [k, v] of Object.entries(saved)) if (form.elements[k] && v) form.elements[k].value = v;
  } catch { /* nothing saved */ }
  form.addEventListener('input', () => {
    const d = {};
    for (const k of ['name', 'contact', 'subject', 'category', 'body']) if (form.elements[k]) d[k] = form.elements[k].value;
    if (d.subject || d.body) Store.set(DRAFT, JSON.stringify(d)); else Store.del(DRAFT);
  });
  form.addEventListener('change', () => form.dispatchEvent(new Event('input')));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      if ('name' in data) Store.set('psh.name', data.name || '');
      if ('contact' in data) Store.set('psh.contact', data.contact || '');
      const out = await api.post('/api/support/tickets', data);
      Store.del(DRAFT);
      await refresh();
      openTicket(out.ticket.id);
      toast('Sent. Staff can see it now.', 'good');
    } catch (err) {
      button.disabled = false;
      flag(err);
    }
  });

  fill($('#pane'),
    el('div.convo-head', {}, el('h2', { text: W('support.newTitle', 'New ticket') })),
    site.supportBlurb ? el('p.convo-blurb', { text: site.supportBlurb }) : null,
    form,
  );
  const first = form.elements.subject.value ? form.elements.body : form.elements.subject;
  first.focus();
}

/* --------------------------------- thread -------------------------------- */

const toBubbles = (messages) => messages.map((m) => ({
  id: m.id, author: m.fromStaff ? m.author : 'You', body: m.body, createdAt: m.createdAt,
  side: m.fromStaff ? 'them' : 'me', tag: m.fromStaff ? (m.role || 'staff') : null,
  color: m.fromStaff ? m.color : null, tagColor: m.fromStaff ? m.color : null, tagKey: m.roleKey, tagGlow: m.badge, profile: m.fromStaff ? m.profile : null,
}));

function paintThread(t) {
  const log = el('div.chatlog', { id: 'log' });
  const closed = t.status === 'resolved';
  if (closed) Store.del(`bell.support.reply.${t.id}`);   // nothing more to send in a closed ticket

  fill($('#pane'),
    el('div.convo-head', {},
      el('div.grow', {},
        el('h2', { text: t.subject }),
        el('div.who', { text: `${catLabel(t.category)} · opened ${whenFull(t.createdAt)}` }),
        /* Who on staff is dealing with it, in their role's color. */
        t.takenBy ? el('div.who.tk-with', {}, 'With ', roleName(t.takenBy.name, t.takenBy.color), t.takenBy.role ? el(`small.rc${Thread.glow(t.takenBy.badge, t.takenBy.roleKey)}`, { style: RoleColor.style(t.takenBy.color), text: t.takenBy.role }) : null) : null,
      ),
      el(`span.pill.${t.status}`, { text: statusLabel(t.status) }),
      Focus.button(),
      el('button.btn-sm', { onclick: paintCompose }, W('support.new', 'New ticket')),
    ),
    log,
    closed
      ? el('div.replybox', {},
          el('div.closednote', {},
            el('span', { text: W('support.closedNote', 'Staff closed this ticket. Open a new one if you need anything else.') }),
            el('button.btn-primary.btn-sm', { onclick: paintCompose }, W('support.new', 'New ticket'))))
      : Thread.composer({
          draft: `bell.support.reply.${t.id}`,
          placeholder: W('support.replyPlaceholder', 'Write a message…'),
          sendLabel: W('support.sendReply', 'Send'),
          onSend: async (text) => {
            const out = await api.post(`/api/support/tickets/${t.id}/messages`, { body: text });
            shown.messages = out.messages;
            Thread.render($('#log'), toBubbles(shown.messages));
            mergeTicket(out.ticket);
          },
        }),
  );
  Thread.render(log, toBubbles(shown.messages));
}

function mergeTicket(t) {
  const i = tickets.findIndex((x) => x.id === t.id);
  if (i === -1) tickets.unshift(t); else tickets[i] = t;
  tickets.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  paintList();
}

async function openTicket(id) {
  stopPoll();
  openId = id;
  paintList();
  history.replaceState(null, '', `/support#${id}`);
  fill($('#pane'), el('div.empty', {}, 'Opening…'));

  let data;
  try { data = await api.get(`/api/support/tickets/${id}`); }
  catch (err) { return fill($('#pane'), el('div.empty', { text: err.message })); }
  if (String(openId) !== String(id)) return;   // they clicked something else meanwhile

  shown = { id: data.ticket.id, messages: data.messages, status: data.ticket.status };
  mergeTicket(data.ticket);
  paintThread(data.ticket);
  Chrome.refreshPips(me, site);

  /* Anything new since the last message we have. A status change -- staff
     closing or reopening it -- redraws the whole thread, because the message
     box comes and goes with it. */
  poll = setInterval(async () => {
    if (document.hidden || String(openId) !== String(id)) return;
    try {
      const lastId = shown.messages.length ? shown.messages[shown.messages.length - 1].id : 0;
      const fresh = await api.get(`/api/support/tickets/${id}?after=${lastId}`);
      if (String(openId) !== String(id)) return;
      const changed = fresh.ticket.status !== shown.status;
      if (fresh.messages.length) shown.messages = shown.messages.concat(fresh.messages);
      if (changed) { shown.status = fresh.ticket.status; mergeTicket(fresh.ticket); paintThread(fresh.ticket); }
      else if (fresh.messages.length) { Thread.render($('#log'), toBubbles(shown.messages)); mergeTicket(fresh.ticket); }
    } catch { /* offline for a moment -- try again on the next tick */ }
  }, 4000);
}

async function refresh() {
  const data = await api.get('/api/support/tickets');
  tickets = data.tickets;
  paintList();
}

(async function boot() {
  const cfg = await loadConfig();
  // What this person's account already says about them, so the form does not ask again.
  window.SupportAccount = {};
  window.SupportStaffName = cfg.user && cfg.user.staffId ? cfg.user.displayName : '';
  if (cfg.user && cfg.user.studentId) { try { window.SupportAccount = (await api.get('/api/students/me')).account || {}; } catch { /* the form just asks */ } }
  if (cfg.blocked) return location.reload();
  me = cfg.user;
  site = cfg.site;
  document.title = `${W('nav.support', 'Support')} · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/support', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);

  $('#listtitle').textContent = W('support.listTitle', 'Your tickets');
  $('#newBtn').textContent = W('support.new', 'New ticket');
  $('#newBtn').addEventListener('click', () => { paintCompose(); phoneFocus('#pane'); });

  categories = (await api.get('/api/support/categories')).categories;
  await refresh();

  const hash = location.hash.slice(1);
  /* Coming back: the ticket that was open, or else the one still going, stays
     on screen until staff close it. A half-written new ticket comes back too. */
  const going = tickets.find((t) => t.status !== 'resolved');
  if (hash && tickets.some((t) => String(t.id) === hash)) openTicket(Number(hash));
  else if (hash === 'new' || Store.get('bell.support.draft', '')) paintCompose();
  else if (going) openTicket(going.id);
  else paintCompose();

  // The list on the left: new replies to threads that are not the open one.
  setInterval(() => { if (!document.hidden) refresh().then(() => Chrome.refreshPips(me, site)).catch(() => {}); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });
})().catch((e) => toast(e.message, 'bad'));
