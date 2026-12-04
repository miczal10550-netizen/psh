/* What happened on the site, in words.

   LogText turns a raw entry into a sentence -- "Sam changed the role Support:
   can now Reply to support messages". It is shared by the owner's full log
   and the Changes page a role can be given. No address is recorded or shown. */

const LogText = {
  /* action -> [what the person did, which filter group it belongs to] */
  ACTIONS: {
    'access.signin': ['signed in', 'Sign-ins'],
    'access.refused': ['A password was refused', 'Sign-ins'],
    'session.signout': ['signed out', 'Sign-ins'],
    'view.as': ['viewed the site as', 'Sign-ins'],

    'staff.created': ['added to staff:', 'Staff'],
    'staff.updated': ['edited the staff profile of', 'Staff'],
    'staff.role_changed': ['changed the roles of', 'Staff'],
    'staff.disabled': ['switched off', 'Staff'],
    'staff.enabled': ['switched back on', 'Staff'],
    'staff.password': ['re-rolled the password for', 'Staff'],
    'staff.deleted': ['removed from staff:', 'Staff'],
    'role.created': ['created the role', 'Staff'],
    'role.updated': ['changed the role', 'Staff'],
    'role.deleted': ['deleted the role', 'Staff'],
    'role.reordered': ['put the roles in a new order —', 'Staff'],
    'app.submitted': ['sent a staff application', 'Staff'],
    'app.updated': ['changed their staff application', 'Staff'],
    'app.reviewed': ['reviewed the application from', 'Staff'],
    'app.removed': ['removed the application from', 'Staff'],
    'app.questions': ['changed the application questions:', 'Staff'],

    'template.created': ['created the day type', 'Schedule'],
    'template.saved': ['changed the day type', 'Schedule'],
    'template.deleted': ['deleted the day type', 'Schedule'],
    'template.lunches': ['changed the lunches on', 'Schedule'],
    'calendar.updated': ['set the calendar —', 'Schedule'],
    'calendar.cleared': ['cleared the calendar for', 'Schedule'],
    'settings.updated': ['changed the settings —', 'Schedule'],

    'ticket.replied': ['replied to ticket', 'Support'],
    'ticket.noted': ['left a staff note on ticket', 'Support'],
    'ticket.closed': ['closed ticket', 'Support'],
    'ticket.reopened': ['reopened ticket', 'Support'],
    'ticket.updated': ['updated ticket', 'Support'],
    'ticket.deleted': ['deleted ticket', 'Support'],
    'ticket.categories': ['changed the “About” choices:', 'Support'],

    'chat.channel_created': ['created the chat', 'Chat'],
    'chat.channel_updated': ['changed the chat', 'Chat'],
    'chat.channel_deleted': ['deleted the chat', 'Chat'],
    'chat.thread_created': ['started the thread', 'Chat'],
    'app.discussion': ['', 'Staff'],
    'lostfound.item': ['Lost & Found:', 'Site'],
    'lostfound.chat': ['Lost & Found:', 'Site'],
    'chat.thread_updated': ['changed the thread', 'Chat'],
    'chat.thread_deleted': ['deleted the thread', 'Chat'],
    'chat.message_deleted': ['deleted', 'Chat'],

    'announce.posted': ['posted the announcement', 'Site'],
    'announce.removed': ['removed the announcement', 'Site'],
    'announce.cleared': ['cleared the announcements —', 'Site'],
    'announce.tab': ['', 'Site'],
    'site.mode': ['switched the site mode:', 'Site'],
    'site.refresh': ['', 'Site'],
    'site.note': ['changed the', 'Site'],
    'words.updated': ['reworded', 'Site'],
    'update.made': ['downloaded an update file —', 'Site'],
    'update.confirmed': ['confirmed an update —', 'Site'],
    'update.installed': ['installed an update —', 'Site'],
    'update.refused': ['had an update refused —', 'Site'],
    'staff.permissions': ['changed the permissions of', 'Staff'],
    'staff.scan_code': ['', 'Staff'],
    'staff.profile': ['changed the profile of', 'Staff'],
    'access.scan': ['', 'Sign-ins'],
    'access.scan_approved': ['approved', 'Sign-ins'],
    'access.scan_denied': ['denied', 'Sign-ins'],
    'request.saved': ['saved', 'Staff'],
    'request.done': ['marked as updated:', 'Staff'],
    'request.reopened': ['put back on the list:', 'Staff'],
    'request.deleted': ['deleted the requested update', 'Staff'],
    'push.failed': ['', 'Site'],
    'student.signup': ['A new account was made:', 'Accounts'],
    'student.reset': ['gave a temporary password to', 'Accounts'],
    'student.renamed': ['renamed the account', 'Accounts'],
    'student.off': ['switched off the account', 'Accounts'],
    'student.on': ['switched on the account', 'Accounts'],
    'student.deleted': ['deleted the account', 'Accounts'],
    'account.owner': ['', 'Accounts'],
    'account.temp_used': ['', 'Accounts'],
    'account.password': ['', 'Accounts'],
    'account.mail_code': ['', 'Accounts'],
    'account.forgot': ['A', 'Accounts'],
    'account.recovery': ['A', 'Accounts'],
    'account.logins': ['changed signing in —', 'Accounts'],
    'account.signout_all': ['pressed Sign everyone out —', 'Accounts'],
    'ticket.taken': ['took ticket', 'Support'],
    'ticket.released': ['gave back ticket', 'Support'],
    'ticket.invited': ['brought staff into ticket', 'Support'],
    'chat.reordered': ['rearranged', 'Chat'],
    'chat.muted': ['muted', 'Chat'],
    'chat.unmuted': ['unmuted', 'Chat'],
    'logs.ip_view': ['', 'Site'],
    'ai.asked': ['asked', 'Site'],
    'ai.key': ['', 'Site'],
    'staff.strike': ['gave a strike to', 'Staff'],
    'staff.strike_removed': ['took back a strike from', 'Staff'],
    'poll.created': ['made the poll', 'Site'],
    'poll.closed': ['closed the poll', 'Site'],
    'poll.reopened': ['reopened the poll', 'Site'],
    'poll.deleted': ['deleted the poll', 'Site'],
    'lockdown.on': ['', 'Staff'],
    'lockdown.owner': ['', 'Staff'],
    'lockdown.off': ['', 'Staff'],
    'lockdown.pins': ['changed the', 'Staff'],
    'lockdown.refused': ['', 'Staff'],
    'server.restarted': ['restarted the server', 'Site'],
    'server.stopped': ['stopped the server', 'Site'],
    'standby.changed': ['changed standby', 'Site'],
    'ui.downloaded': ['downloaded a UI file —', 'Site'],
    'ui.installed': ['installed a UI file —', 'Site'],
    'ui.promoted': ['', 'Site'],
    'ui.cleared': ['', 'Site'],
    'ui.invited': ['', 'Site'],
    'ui.kicked': ['', 'Site'],
    'ui.released': ['', 'Site'],
    'password.changed': ['changed the', 'Site'],
  },

  /* The prefixes behind each filter button, as the server expects them. */
  GROUPS: {
    'Sign-ins': 'access,session,view',
    Staff: 'staff,role,app,request,lockdown',
    Accounts: 'student,account',
    Schedule: 'template,calendar,settings',
    Support: 'ticket',
    Chat: 'chat',
    Site: 'announce,site,words,password,update,server,push,poll',
  },

  RISKY: new Set(['access.refused', 'staff.deleted', 'staff.password', 'password.changed', 'role.deleted',
                  'ticket.deleted', 'chat.channel_deleted', 'announce.cleared', 'template.deleted']),

  verb(action) { return (this.ACTIONS[action] || [action])[0]; },
  group(action) { return (this.ACTIONS[action] || [null, 'Other'])[1]; },

  /* How they were signed in when they did it. Old entries say 'owner' in
     lower case where newer ones say 'Owner'. */
  via(level) {
    return { owner: 'owner password (retired)', admin: 'admin password (retired)', student: 'student password', applicant: 'applicant password', staff: 'staff account', account: 'account' }[level] || '';
  },

  /* A long detail is a list of changes joined with "; " -- show the first on
     the line and the rest underneath, one per line. */
  parts(detail) { return String(detail || '').split('; ').filter(Boolean); },

  line(e, { onClick = null, compact = false } = {}) {
    const parts = this.parts(e.detail);
    const system = e.actor === 'system';
    return el(`div.logline${this.RISKY.has(e.action) ? '.risky' : ''}${compact ? '.compact' : ''}`, { onclick: onClick ? () => onClick(e) : null },
      el('span.t', { text: new Date(e.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }),
      el('span.who', {},
        el('b', { text: system ? '—' : e.actor }),
        this.via(e.level) ? el('small', { text: this.via(e.level) }) : null),
      el('span.what', {},
        el('span.verb', { text: this.verb(e.action) }),
        parts[0] ? [' ', el('b', { text: parts[0] })] : null,
        parts.length > 1 ? el('ul.more', {}, parts.slice(1).map((p) => el('li', { text: p }))) : null),
    );
  },
};
window.LogText = LogText;

/* The full log. Owner only -- it is the one place that shows sign-ins and
   refused passwords. */
(function () {
  const state = { q: '', group: '', action: '', actor: '', day: '', offset: 0, limit: 100, data: null, follow: false, timer: null, own: false };

  async function load() {
    const p = new URLSearchParams({ limit: String(state.limit), offset: String(state.offset) });
    if (state.q) p.set('q', state.q);
    if (state.group) p.set('group', LogText.GROUPS[state.group]);
    if (state.action) p.set('action', state.action);
    if (state.actor) p.set('actor', state.actor);
    if (state.own) p.set('own', '1');   // the owner's own actions are left out unless asked for
    if (state.day) {
      // One whole day, in this browser's timezone.
      const [y, m, d] = state.day.split('-').map(Number);
      p.set('since', new Date(y, m - 1, d, 0, 0, 0).toISOString());
      p.set('until', new Date(y, m - 1, d, 23, 59, 59, 999).toISOString());
    }
    state.data = await api.get(`/api/admin/logs?${p}`);
    paint();
  }

  function detail(e) {
    const parts = LogText.parts(e.detail);
    const back = el('div.modal-back', { onclick: (ev) => { if (ev.target === back) back.remove(); } },
      el('div.modal.wide', {},
        el('h3', { text: `${e.actor === 'system' ? '' : `${e.actor} `}${LogText.verb(e.action)}` }),
        el('div.kv', {},
          [['When', new Date(e.createdAt).toLocaleString()],
           ['Who', e.actor === 'system' ? 'nobody signed in' : e.actor],
           ['Signed in with', LogText.via(e.level) || '—'],
           ['Browser', e.agent || '—'],
           ['Kind', e.action]].map(([k, v]) =>
            el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v }))),
          el('div.kvrow', {}, el('span.k', {}, 'What changed'),
            el('span.v', {}, parts.length ? el('ul.more.open', {}, parts.map((p) => el('li', { text: p }))) : '—')),
        ),
        el('div.modal-actions', {}, el('button.btn-primary', { onclick: () => back.remove() }, 'Close')),
      ),
    );
    document.body.append(back);
  }

  function paint() {
    const d = state.data;
    const shown = d.entries.length;
    const from = shown ? state.offset + 1 : 0;
    const reset = () => { state.offset = 0; load().catch((e) => toast(e.message, 'bad')); };

    fill($('#logbody'),
      el('div.searchbar', {},
        el('input', {
          type: 'search', placeholder: 'Search a name or anything that changed…', value: state.q, 'aria-label': 'Search the log',
          oninput: debounce((e) => { state.q = e.target.value.trim(); reset(); }),
        }),
        el('select', { class: 'narrow', 'aria-label': 'Who', onchange: (e) => { state.actor = e.target.value; reset(); } },
          el('option', { value: '' }, 'Anyone'),
          d.actors.filter((a) => a.actor !== 'system').map((a) => el('option', { value: a.actor, selected: state.actor === a.actor }, `${a.actor} · ${a.n}`))),
        el('input', { type: 'date', class: 'narrow', value: state.day, 'aria-label': 'On this day', onchange: (e) => { state.day = e.target.value; reset(); } }),
        el('span.spacer'),
        Staff.me.isOwner ? el('label.check', { title: 'What you did yourself is left out of the logs unless this is ticked' },
          el('input', { type: 'checkbox', checked: state.own, onchange: (e) => { state.own = e.target.checked; reset(); } }),
          el('span', {}, 'Include mine')) : null,
        el('label.check', {},
          el('input', {
            type: 'checkbox', checked: state.follow,
            onchange: (e) => {
              state.follow = e.target.checked;
              clearInterval(state.timer);
              if (state.follow) state.timer = setInterval(() => { if ($('#logbody')) load().catch(() => {}); }, 5000);
            },
          }),
          el('span', {}, 'Live'),
        ),
        el('button.btn-sm', {
          onclick: (e) => Staff.copy(d.entries.map((x) => [new Date(x.createdAt).toLocaleString(), x.actor, LogText.via(x.level), LogText.verb(x.action), x.detail].join('\t')).join('\n'), e.target),
        }, 'Copy page'),
      ),

      el('div.chiprow', {},
        el('button', { 'aria-pressed': !state.group ? 'true' : 'false', onclick: () => { state.group = ''; reset(); } }, 'Everything'),
        Object.keys(LogText.GROUPS).map((g) => el('button', {
          'aria-pressed': state.group === g ? 'true' : 'false',
          onclick: () => { state.group = g; reset(); },
        }, g)),
      ),

      shown
        ? el('div.loglist', {}, d.entries.map((e) => LogText.line(e, { onClick: detail })))
        : el('div.empty', {}, 'Nothing matches that.'),

      el('div.logfoot', {},
        el('span', { text: shown ? `${from}–${from + shown - 1} of ${d.total}` : `0 of ${d.total}` }),
        el('span.spacer'),
        el('button.btn-sm', { disabled: state.offset === 0, onclick: () => { state.offset = Math.max(0, state.offset - state.limit); load(); } }, 'Newer'),
        el('button.btn-sm', { disabled: state.offset + shown >= d.total, onclick: () => { state.offset += state.limit; load(); } }, 'Older'),
      ),
    );
  }

  Staff.register({
    id: 'logs', label: 'Logs', group: 'Owner', ownerOnly: true,
    async render(host) {
      state.offset = 0;
      Staff.onLeave(() => { clearInterval(state.timer); state.follow = false; });
      fill(host,
        Staff.header('Logs',
          'Everything that has happened: every change with what it was before and after, every sign-in, and every password that was refused. IP addresses are never collected, so none are shown here. Only an owner can open this. Click a line for the full entry.'),
        el('section.panel', { id: 'logbody' }, el('div.empty', {}, 'Loading…')),
      );
      await load();
    },
  });
})();
