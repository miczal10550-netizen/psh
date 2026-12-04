/* ---------------------------------------------------------------------------
   Staff console shell: the sidebar, the hash router, and the shared state
   every section reads from.
--------------------------------------------------------------------------- */

const Staff = {
  views: [],
  me: null,
  config: null,
  overview: null,
  current: null,
  leaving: [],          // things the open section wants stopped when you leave it
  pips: {},             // section id -> the number next to it in the sidebar

  /* A section that polls registers its "stop" here. */
  onLeave(fn) { this.leaving.push(fn); },

  register(view) { this.views.push(view); },

  can(permission) {
    if (!this.me) return false;
    if (this.me.isOwner) return true;
    return this.me.permissions.includes(permission);
  },

  /* May I do this to that member of staff? The general permission for it, or a
     person permission the owner gave me for them (Staff → Person permissions). */
  ACTION_PERMS: { suspend: ['staff.manage', 'staff.suspend'], strike: ['staff.manage', 'staff.strike'], mute: ['chat.manage', 'staff.mute'], roles: ['staff.roles', 'staff.manage'], temp: ['staff.temp'], edit: ['staff.manage'], remove: ['staff.manage', 'staff.remove'] },
  canGeneral(action) { return (this.ACTION_PERMS[action] || []).some((p) => this.can(p)); },
  granted(action, staffId) { return !!(this.me && (this.me.grants || []).some((g) => g.action === action && Number(g.target) === Number(staffId))); },
  canOn(action, staffId) { return this.canGeneral(action) || this.granted(action, staffId); },
  hasGrants(actions) { return !!(this.me && (this.me.grants || []).some((g) => !actions || actions.includes(g.action))); },

  visibleViews() {
    return this.views.filter((v) => {
      /* The owner's own sections: the owner, or somebody given the permission that opens that one. */
      if (v.ownerOnly) return !!(this.me && (this.me.isOwner || (this.OPEN[v.id] && this.can(this.OPEN[v.id]))));
      if (v.when && !v.when(this.me)) return false;
      // `also`: opens it without the permission too (e.g. somebody given person permissions).
      if (v.also && v.also(this.me)) return true;
      // `perm` may be one permission or a list -- any one of them opens it.
      return !v.perm || [].concat(v.perm).some((p) => this.can(p));
    });
  },

  /* Sections build their own headers through this so they all match: where
     you are (Staff / People), the section's picture and name, one line saying
     what it is, and its buttons at the right.

     Only the first sentence of the description is on show. The rest -- the
     how-to part -- is one press away under "More", so the top of every page
     is a heading, not a paragraph. */
  header(title, blurb, ...tools) {
    const here = this.views.find((v) => v.id === this.current);
    const group = here ? ((this.NAV[here.id] || [])[0] || here.group) : '';
    const set = here ? this.HEAD[here.id] : null;
    const cut = /^(.{24,}?[.!?])\s+(\S[\s\S]*)$/.exec(String(blurb || ''));
    /* A section in the table gets its name and line from there, and its own description goes under More. */
    const first = set ? set[1] : cut ? cut[1] : (blurb || ''), rest = set ? (blurb || '') : cut ? cut[2] : '';
    if (set) title = set[0];
    const more = rest ? el('p.ph-rest', { hidden: true, text: rest }) : null;
    return el('header.pagehead', { dataset: { g: group.toLowerCase() } },
      el('div.ph-txt', {},
        group ? el('div.ph-crumb', {}, el('span', {}, 'Staff'), el('i', { 'aria-hidden': 'true' }, '/'), el('span', { text: group })) : null,
        el('div.ph-row', {}, here ? el('span.ph-ic', { 'aria-hidden': 'true' }, Icon(this.iconOf(here.id))) : null, el('h1', { text: title })),
        first ? el('p.ph-sub', {}, first, rest ? [' ', el('button.ph-more', { type: 'button', 'aria-expanded': 'false', onclick: (e) => {
          more.hidden = !more.hidden;
          e.currentTarget.setAttribute('aria-expanded', more.hidden ? 'false' : 'true');
          e.currentTarget.textContent = more.hidden ? 'More' : 'Less';
        } }, 'More')] : null) : null,
        more),
      tools.length ? el('div', { class: 'spacer' }) : null,
      ...tools,
    );
  },

  /* What a section shows for the moment it takes to load: the shape of a
     page, greyed, instead of the word "Loading". */
  skeleton() {
    return el('div.skel', { 'aria-busy': 'true', 'aria-label': 'Loading' },
      el('div.skel-head', {}, el('i.skel-ic'), el('div', {}, el('i.skel-line.w30'), el('i.skel-line.w55'))),
      el('div.skel-row', {}, el('i.skel-card'), el('i.skel-card'), el('i.skel-card')),
      el('i.skel-block'));
  },

  panel(title, body, ...tools) {
    return el('section.panel', {},
      title ? el('div.panel-head', {}, el('h2', { text: title }), tools.length ? el('span.spacer') : null, ...tools) : null,
      body,
    );
  },

  /* A strike you have not seen yet: a box says so -- which strike it is, why,
     who gave it -- and stays until you press the button. The Dashboard keeps
     listing your strikes afterwards. */
  showStrikes(list, limit) {
    const key = `bell.strikes.seen.${this.me ? this.me.staffId : ''}`;
    let seen = []; try { seen = JSON.parse(Store.get(key, '[]')) || []; } catch { seen = []; }
    const fresh = list.filter((s) => !seen.includes(s.id));
    if (!fresh.length || document.querySelector('.strike-box')) return;
    const back = el('div.modal-back.strike-box', {},
      el('div.modal', { role: 'alertdialog', 'aria-label': 'You were given a strike' },
        el('h3', {}, fresh.length === 1 ? 'You were given a strike' : `You were given ${fresh.length} strikes`),
        el('p', {}, `You now have ${list.length} of ${limit}. At ${limit} strikes you are removed from staff.`),
        el('div.strike-list', {}, fresh.map((s) => el('div.strike-item', {},
          el('b', { text: s.reason }), el('small', { text: `${s.givenBy ? `Given by ${s.givenBy} · ` : ''}${whenFull(s.createdAt)}` })))),
        el('div.modal-actions', {},
          el('button.btn-quiet', { type: 'button', onclick: () => { Store.set(key, JSON.stringify(list.map((s) => s.id))); back.remove(); location.hash = 'mystrikes'; } }, 'Review My Strikes'),
          el('button.btn-primary', { type: 'button', onclick: () => { Store.set(key, JSON.stringify(list.map((s) => s.id))); back.remove(); } }, 'I Understand'))));
    document.body.append(back);
  },

  async refreshOverview() {
    try {
      this.overview = await api.get('/api/admin/overview');
      this.pips.inbox = this.overview.unreadTickets || 0;
      this.pips.lostfound = this.overview.lostFound || 0;
      this.pips.apps = (this.overview.newApps || 0) + (this.overview.appUnread || 0);   // new applications, and unread discussion messages
      /* Every section with something waiting carries its number in the side list. */
      this.pips.students = this.overview.recoveryWaiting || 0;
      this.pips.flags = this.overview.openFlags || 0;
      this.pips.vc = this.overview.missedCalls || 0;
      this.pips.critical = this.current === 'critical' ? 0 : (this.overview.newCritical || 0);
      this.showStrikes(this.overview.myStrikes || [], this.overview.strikeLimit || 3);
    } catch { /* limited role */ }
    if (this.can('chat.use') && this.current !== 'chat') {
      try { this.pips.chat = (await api.get('/api/chat/unread')).unread || 0; } catch { /* fine */ }
    }
    this.paintPips();
  },

  paintPips() {
    for (const [id, n] of Object.entries(this.pips)) {
      const pip = $(`#nav-pip-${id}`);
      if (pip) { pip.textContent = n; pip.hidden = !n; }
    }
    for (const [id, n] of Object.entries(this.pips)) { const pip = $(`#menu-pip-${id}`); if (pip) { pip.textContent = n; pip.hidden = !n; } }
    // The phone's back line carries the total for every section but the open one.
    const total = $('#nav-pip-total');
    if (total) {
      const sum = Object.entries(this.pips).reduce((a, [id, n]) => a + (id === this.current ? 0 : Number(n) || 0), 0);
      total.textContent = sum; total.hidden = !sum;
    }
  },

  /* Where each section lives in the list and the picture beside it. A section
     says a group of its own when it registers; this is the one place that
     decides, so the list reads in one order: what is used every day first,
     then people, the schedule, the site, and the owner's own things last. */
  NAV: {
    home: ['General', 'home', 'Dashboard'], inbox: ['General', 'inbox', 'Tickets'], lostfound: ['General', 'search', 'Lost & Found'], chat: ['General', 'chat', 'Staff Chat'],
    team: ['Staff', 'people', 'Staff Members'], discipline: ['Staff', 'info', 'Discipline'], mystrikes: ['General', 'flag', 'My Strikes'], flags: ['Staff', 'flag', 'Flags'], vc: ['Staff', 'headset', 'Voice Chat'], activity2: ['Staff', 'clock', 'Staff Activity'], roles: ['Staff', 'shield', 'Roles'], perms: ['Staff', 'key', 'Permissions'], ladder: ['Staff', 'steps', 'Role Ladder'], apps: ['Staff', 'form', 'Applications'], students: ['Staff', 'idcard', 'Accounts'],
    days: ['Schedule', 'clock', 'Bell Schedule'], lunches: ['Schedule', 'fork', 'Lunches'], calendar: ['Schedule', 'calendar', 'Calendar'], classnames: ['Schedule', 'pencil', 'Class Names'],
    announce: ['Site', 'megaphone', 'Announcements'], polls: ['Site', 'check', 'Polls'], visitors: ['Site', 'eye', 'Viewers'], geo: ['Site', 'search', 'Locations'], settings: ['Site', 'gear', 'Settings'], mode: ['Site', 'power', 'Site Mode'], activity: ['Site', 'list', 'Audit Log'],
    ai: ['Owner', 'help', 'Assistant'], logs: ['Owner', 'file', 'System Logs'], updates: ['Owner', 'install', 'Updates'], ui: ['Owner', 'eye', 'UI Versions'], uipreview: ['Site', 'eye', 'Beta Preview'], backup: ['Owner', 'download', 'Backup'], server: ['Owner', 'server', 'Server'], words: ['Owner', 'text', 'Site Text'], viewas: ['Owner', 'swap', 'View As'],
  },
  /* The name and the one line under it at the top of each section. Whatever
     longer description the section itself has stays under "More". */
  HEAD: {
    inbox: ['Support Tickets', 'Read, claim and answer requests from students.'],
    team: ['Staff Members', 'Manage who is on staff and the roles they hold.'],
    students: ['Accounts', 'Manage every account on the site.'],
    apps: ['Applications', 'Review staff applications and edit the form.'],
    discipline: ['Discipline', 'Strikes and suspensions for everybody on staff.'],
    mystrikes: ['My Strikes', 'The strikes on your own record, and why.'],
    vc: ['Voice Chat', 'Calls with voice, video and screen sharing.'],
    flags: ['Flags', 'Chat messages flagged for spam, bad language, being mean or arguing.'],
    activity2: ['Staff Activity', 'Who has been active, and how much each person has done this week.'],
    roles: ['Roles', 'The name, color and order of every role.'],
    perms: ['Permissions', 'Control what each role and each person can do.'],
    days: ['Bell Schedule', 'Edit the blocks and times of each day type.'],
    lunches: ['Lunches', 'Set lunch names and times for each day type.'],
    calendar: ['Calendar', 'Assign day types to dates and mark days off.'],
    classnames: ['Class Names', 'Choose which blocks students can rename.'],
    announce: ['Announcements', 'Post messages to everyone who uses the site.'],
    polls: ['Polls', 'Ask everyone a question. Pages show totals only.'],
    settings: ['Settings', 'Site name, bell warnings, the notice and the weekly pattern.'],
    mode: ['Site Mode', 'Control what visitors see when they open the site.'],
    activity: ['Audit Log', 'Everything that happened, newest first. What the owner did is left out.'],
    ai: ['Assistant', 'Ask about the site, the server, or how to do something.'],
    logs: ['System Logs', 'Every change, sign-in and refused password, except your own.'],
    updates: ['Updates', 'Move new code to the website.'],
    ui: ['UI Versions', 'Download and install the look of the site, and try a new one as a beta.'],
    server: ['Server', 'Restart or stop the site.'],
    backup: ['Backup', 'Download everything — the code and the whole database — as one zip.'],
    words: ['Site Text', 'Edit every label and sentence visitors read.'],
    ladder: ['Role Ladder', 'Order the roles and set what each one adds.'],
    viewas: ['View As', 'Preview the site as another role or person.'],
  },
  /* The permission that opens each section that used to be the owner's alone (View As stays the owner's). */
  OPEN: { ladder: 'open.ladder', logs: 'open.logs', words: 'open.words', ai: 'open.ai', server: 'open.server', updates: 'open.updates', ui: 'open.updates', backup: 'backup.download' },
  /* Give every section its group and its name from the table above. */
  applyNav() { for (const v of this.views) if (this.NAV[v.id]) { v.group = this.NAV[v.id][0]; v.label = this.NAV[v.id][2] || v.label; } },
  /* Two buttons in the top bar, one at each end: the left one shows or hides
     the sections, the right one the members. They are where a hand looks for
     them, and say which way they are set. */
  addToggles() {
    const bar = $('header.topbar .topbar-in');
    if (!bar || bar.querySelector('.frame-tog')) return;
    const side = el('button.frame-tog.ft-side', { type: 'button', title: 'Show or hide the sections', 'aria-label': 'Show or hide the list of sections',
      onclick: () => this.toggleSide(!document.body.classList.contains('side-off')) }, Icon('menu'));
    const mem = el('button.frame-tog.ft-mem', { type: 'button', title: 'Show or hide the members', 'aria-label': 'Show or hide the list of members',
      onclick: () => Staff.members.toggle() }, Icon('people'));
    bar.prepend(side);
    const tools = bar.querySelector('.topbar-tools');
    if (tools) tools.before(mem); else bar.append(mem);
  },
  toggleSide(off) { document.body.classList.toggle('side-off', off); Store.set('bell.staff.side.off', off ? '1' : ''); },
  iconOf(id) { return (this.NAV[id] || [])[1] || 'list'; },
  navQuery: '',

  /* Groups somebody folded shut stay shut on this device. */
  folded() { try { return new Set(JSON.parse(Store.get('bell.staff.folded', '[]') || '[]')); } catch { return new Set(); } },
  fold(group, shut) { const f = this.folded(); if (shut) f.add(group); else f.delete(group); Store.set('bell.staff.folded', JSON.stringify(Array.from(f))); },

  paintSide() {
    const ORDER = ['General', 'Staff', 'Schedule', 'Site', 'Owner'];
    this.applyNav();
    const rank = (g) => (ORDER.indexOf(g) === -1 ? ORDER.length : ORDER.indexOf(g));
    const groups = new Map();
    const all = this.visibleViews();
    const slot = (v) => { const ids = Object.keys(this.NAV); return ids.indexOf(v.id) === -1 ? ids.length : ids.indexOf(v.id); };
    for (const v of all.slice().sort((a, b) => (rank(a.group) - rank(b.group)) || (slot(a) - slot(b)))) {
      if (!groups.has(v.group)) groups.set(v.group, []);
      groups.get(v.group).push(v);
    }

    /* On a phone the sections are a screen of their own (see menu() below),
       and an open section has one line above it: an arrow back to that list,
       and the section's name. */
    const here = all.find((v) => v.id === this.current);
    const pick = el('button.sideswitch', { type: 'button', 'aria-label': 'Back to the list of staff sections', onclick: () => { location.hash = 'menu'; } },
      Icon('back'),
      el('span.ss-in', {}, el('small', {}, 'Staff'), el('b', { text: here ? here.label : 'Sections' })),
      el('i.pip', { id: 'nav-pip-total', hidden: true }));
    this.groups = groups;

    const folded = this.folded();
    const q = this.navQuery.trim().toLowerCase();
    const hit = (v) => !q || v.label.toLowerCase().includes(q) || v.group.toLowerCase().includes(q) || v.id.includes(q);
    const item = (v) => el('button', {
      type: 'button', dataset: { view: v.id }, 'aria-current': this.current === v.id ? 'true' : 'false',
      onclick: () => { this.navQuery = ''; if (location.hash.slice(1) === v.id) this.paintSide(); else location.hash = v.id; },
    }, el('span.sn-ic', { 'aria-hidden': 'true' }, Icon(this.iconOf(v.id))), el('span.sn-label', { text: v.label }), el('i.pip', { id: `nav-pip-${v.id}`, hidden: true }));

    /* The search box: type a few letters, Enter opens the first match. */
    const search = el('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search the staff sections', value: this.navQuery, autocomplete: 'off', spellcheck: 'false',
      oninput: (e) => { this.navQuery = e.target.value; this.paintSide(); const box = $('#side .sidefind input'); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } },
      onkeydown: (e) => {
        if (e.key === 'Escape') { this.navQuery = ''; this.paintSide(); }
        if (e.key === 'Enter') { const first = all.slice().sort((a, b) => (rank(a.group) - rank(b.group)) || (slot(a) - slot(b))).find(hit); if (first) { this.navQuery = ''; if (location.hash.slice(1) === first.id) this.paintSide(); else location.hash = first.id; } }
      } });
    const shown = Array.from(groups, ([group, views]) => [group, views.filter(hit)]).filter(([, views]) => views.length);

    /* The list stays where it was scrolled to: across choosing a section,
       and across a refresh (kept for this tab). */
    const side = $('#side');
    let keep = side.scrollTop;
    if (!this.sidePainted) { try { keep = Number(sessionStorage.getItem('bell.staff.sidescroll')) || 0; } catch { /* storage is off */ } }
    if (!this.sideWatched) {
      this.sideWatched = true;
      side.addEventListener('scroll', () => { try { sessionStorage.setItem('bell.staff.sidescroll', String(side.scrollTop)); } catch { /* fine */ } }, { passive: true });
    }

    /* The whole list can be put away: a tab at the left edge brings it back. */
    if (!this.sideEdge) {
      this.sideEdge = el('button.side-edge', { type: 'button', title: 'Show the sections', 'aria-label': 'Show the list of sections', onclick: () => this.toggleSide(false) }, Icon('menu'));
      document.body.append(this.sideEdge);
      if (Store.get('bell.staff.side.off', '') === '1') document.body.classList.add('side-off');
    }

    fill($('#side'), pick,
      /* On a phone the members are a button at the end of the back line, not a tab floating over the page. */
      el('button.ss-mem', { type: 'button', title: 'Members', 'aria-label': 'Show the members', onclick: () => Staff.members.toggle() }, Icon('people')),
      /* What this is, at the top of the list: the site's name and "Staff Console". */
      el('div.sidebrand', {}, el('span.sb-mark', { 'aria-hidden': 'true' }, Icon('bell')),
        el('span.sb-txt', {}, el('b', { text: (this.config && this.config.site.siteName) || 'Staff' }), el('small', {}, 'Staff Console'))),
      el('div.sidetop', {},
        el('label.sidefind', {}, Icon('search'), search, el('kbd', { title: 'Press / anywhere to search the sections' }, '/')),
        el('button.side-hide', { type: 'button', title: 'Hide the sections', 'aria-label': 'Hide the list of sections', onclick: () => this.toggleSide(true) }, Icon('back'))),
      shown.length ? shown.map(([group, views]) => {
        // A search opens everything it finds; the group holding the open section never hides it.
        const shut = !q && folded.has(group) && !views.some((v) => v.id === this.current);
        const waiting = views.reduce((n, v) => n + (Number(this.pips[v.id]) || 0), 0);
        return el(`div.sidegroup${shut ? '.shut' : ''}`, { dataset: { g: group.toLowerCase() } },
          el('button.sidefold', { type: 'button', 'aria-expanded': shut ? 'false' : 'true', title: shut ? `Show ${group}` : `Hide ${group}`,
            onclick: () => { this.fold(group, !folded.has(group)); this.paintSide(); } },
            Icon('down'), el('span.tag', { text: group }), shut && waiting ? el('i.pip', { text: String(waiting) }) : null),
          el('nav.sidenav', { 'aria-label': group, hidden: shut }, views.map(item)));
      }) : el('p.sidenone', {}, 'No results'));
    side.scrollTop = keep;
    /* The open section is never left out of sight. */
    if (!this.sidePainted || this.sideFor !== this.current) {
      const on = side.querySelector('.sidenav button[aria-current="true"]');
      if (on && side.clientHeight) {
        const a = on.getBoundingClientRect(), b = side.getBoundingClientRect();
        if (a.top < b.top || a.bottom > b.bottom) on.scrollIntoView({ block: 'nearest' });
      }
    }
    this.sidePainted = true; this.sideFor = this.current;
    this.paintPips();
  },

  /* A phone has the sections as a full-screen list, like a settings app:
     groups, a row per section with its badge, each opening full-screen. */
  narrow() { return window.innerWidth <= 780; },
  menu() {
    this.leaving.splice(0).forEach((stop) => { try { stop(); } catch { /* already gone */ } });
    this.current = 'menu';
    this.paintSide();
    const view = $('#view');
    view.dataset.view = 'menu';
    document.body.dataset.view = 'menu';
    view.classList.remove('in-convo'); document.body.classList.remove('in-convo');
    { const page = $('.appscroll'); if (page) page.scrollTop = 0; }
    view.dataset.move = 'back'; view.classList.remove('entering'); void view.offsetWidth; view.classList.add('entering');
    /* The list, built for a thumb: a box to search it, the sections
       used most as big buttons, then every section by group. */
    const quick = ['home', 'inbox', 'chat', 'students', 'visitors', 'mode'].map((id) => this.visibleViews().find((v) => v.id === id)).filter(Boolean);
    const list = el('nav.menu-list', { 'aria-label': 'Staff sections' });
    const row = (v) => el('a.menu-row', { href: `#${v.id}` },
      el('span.mr-ic', { 'aria-hidden': 'true' }, Icon(this.iconOf(v.id))),
      el('span', { text: v.label }),
      el('i.pip', { id: `menu-pip-${v.id}`, hidden: !this.pips[v.id], text: this.pips[v.id] ? String(this.pips[v.id]) : '' }),
      Icon('chevron'));
    const paintList = (q) => {
      const k = q.trim().toLowerCase();
      const groups = Array.from(this.groups || [], ([group, views]) => [group, views.filter((v) => !k || v.label.toLowerCase().includes(k) || group.toLowerCase().includes(k))]).filter(([, views]) => views.length);
      fill(list, groups.length ? groups.map(([group, views]) => el('section.menu-group', { dataset: { g: group.toLowerCase() } },
        el('h2', { text: group }), el('div.menu-rows', {}, views.map(row)))) : el('div.empty', {}, 'No results'));
    };
    fill(view,
      el('header.menu-head', {}, el('div', {}, el('h1', {}, 'Staff Console'), el('p', { text: this.me ? `${this.me.displayName} · ${(this.me.roles && this.me.roles.length ? this.me.roles.map((r) => r.name).join(', ') : this.me.role.name)}` : '' }))),
      el('label.menu-find', {}, Icon('search'), el('input', { type: 'search', placeholder: 'Search sections', 'aria-label': 'Search the staff sections', autocomplete: 'off', oninput: (e) => paintList(e.target.value) })),
      quick.length > 1 ? el('div.menu-quick', {}, quick.map((v) => el('a.mq', { href: `#${v.id}`, dataset: { g: (this.NAV[v.id] || [''])[0].toLowerCase() } },
        el('span.mr-ic', { 'aria-hidden': 'true' }, Icon(this.iconOf(v.id))), el('b', { text: v.label }),
        this.pips[v.id] ? el('i.pip', { text: String(this.pips[v.id]) }) : null))) : null,
      list);
    paintList('');
  },

  /* Draw the open section again with fresh data, where it is: no loading
     skeleton, no jump to the top. Never while somebody is typing in it or has
     a box open -- it waits for that to finish. */
  redrawQuietly(ids) {
    if (!ids.includes(this.current)) return;
    const busy = () => {
      const a = document.activeElement;
      return !!document.querySelector('.modal-back, .menu, .ctxmenu') || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $('#view').contains(a));
    };
    const run = async () => {
      if (busy()) return setTimeout(run, 1500);
      if (!ids.includes(this.current)) return;
      const view = this.visibleViews().find((v) => v.id === this.current);
      if (!view) return;
      const host = $('#view'), top = host.scrollTop;
      this.leaving.splice(0).forEach((stop) => { try { stop(); } catch { /* already gone */ } });
      try { await view.render(host); host.scrollTop = top; } catch { /* keeps what it had */ }
    };
    window.Typing ? window.Typing.later('staff-view', run) : run();
  },

  async go(id) {
    /* On a phone, arriving with no section named (or with #menu) shows the list. */
    if (this.narrow() && (!id || id === 'menu')) return this.menu();
    const views = this.visibleViews();
    const view = views.find((v) => v.id === id) || views.find((v) => v.id === 'home') || views[0];
    if (!view) {
      return fill($('#view'), el('div.empty', {}, 'Your role has no access to any section yet.'));
    }
    this.leaving.splice(0).forEach((stop) => { try { stop(); } catch { /* already gone */ } });
    this.current = view.id;
    if (this.config) document.title = `${view.label} · Staff · ${this.config.site.siteName}`;
    $('#view').dataset.view = view.id;   // lets the stylesheet treat one section differently
    document.body.dataset.view = view.id;
    $('#view').classList.remove('in-convo'); document.body.classList.remove('in-convo'); $('#view').classList.remove('sub-open');
    this.paintSide();
    window.scrollTo(0, 0);
    { const page = $('.appscroll'); if (page) page.scrollTop = 0; }   // on a phone this box is what scrolls
    $('#view').scrollTop = 0;   // the section pane scrolls on its own
    $('#view').dataset.move = 'fwd';
    $('#view').classList.remove('entering'); void $('#view').offsetWidth; $('#view').classList.add('entering');
    fill($('#view'), this.skeleton());
    try {
      await view.render($('#view'));
    } catch (err) {
      fill($('#view'), this.header(view.label), el('div.notice.bad', { text: err.message }));
    }
  },

  async boot() {
    let cfg;
    try { cfg = await loadConfig(); }
    catch { return toast('Could not reach the server.', 'bad'); }

    if (!cfg.user) return (location.href = '/signin?next=%2Fstaff');
    this.applyNav();
    this.me = cfg.user;
    this.config = cfg;

    document.title = `Staff · ${cfg.site.siteName}`;
    $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/staff', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));

    this.addToggles();
    Notice.attach(cfg);
    await this.refreshOverview();
    window.addEventListener('hashchange', () => this.go(location.hash.slice(1)));
    await this.go(location.hash.slice(1));
    setInterval(() => { if (!document.hidden) this.refreshOverview(); }, 30000);
    window.addEventListener('bell:schedule', () => { this.reloadConfig().catch(() => {}); this.redrawQuietly(['days', 'lunches', 'calendar', 'classnames', 'home']); });
    /* A role was added, removed or changed (here or by somebody else): the
       section on screen that shows roles redraws itself, in place. */
    window.addEventListener('bell:site', () => { this.reloadConfig().catch(() => {}); this.redrawQuietly(['roles', 'ladder', 'team', 'discipline', 'activity2', 'home', 'perms']); });
    /* "/" from anywhere (not while typing) puts the cursor in "Find a section". */
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const a = document.activeElement;
      if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return;
      if (document.querySelector('.modal-back')) return;
      const box = $('#side .sidefind input');
      if (!box || !box.offsetParent) return;   // the list is put away, or this is a phone
      e.preventDefault(); box.focus(); box.select();
    });
  },

  /* Reload the shared config after a schedule or settings change. */
  async reloadConfig() {
    this.config = await loadConfig();
    return this.config;
  },
};

window.Staff = Staff;

/* Draw the top bar again -- after somebody changes their own picture or status. */
Staff.refreshChrome = function () {
  const old = $('header.topbar');
  if (!old || !this.config) return;
  old.replaceWith(Chrome.buildTopbar({ site: this.config.site, user: this.me, current: '/staff', lastUpdated: this.config.lastUpdated, announcements: this.config.announcements }));
  this.addToggles();
  this.paintPips();
};

/* --------------------------- small shared pieces -------------------------- */

Staff.stat = (label, value, alert = false) =>
  el(`div.stat${alert && value ? '.alert' : ''}`, {}, el('b', { text: String(value) }), el('span', { text: label }));

Staff.formError = (form, err) => {
  $$('.field', form).forEach((f) => { f.classList.remove('bad'); const e = $('.err', f); if (e) e.remove(); });
  const input = err.field ? ($(`[name="${err.field}"]`, form) || $(`[data-field="${err.field}"] input`, form)) : null;
  if (input) {
    const wrap = input.closest('.field') || input.closest('label');
    $$('.err', wrap).forEach((e) => e.remove());
    wrap.classList.add('bad');
    wrap.append(el('small.err', { text: err.message }));
    input.focus();
  } else {
    toast(err.message, 'bad');
  }
};

/* A button that shows it is busy while an async job runs. */
Staff.busy = async (button, label, job) => {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try { return await job(); }
  finally { button.disabled = false; button.textContent = original; }
};

/* The name, the role and when: one line saying who somebody is. */
Staff.when = (iso) => (iso ? `${whenFull(iso)} (${ago(iso)})` : 'never');

/* A small form in a dialog. `fields` is a list of labelled controls; `onSave`
   gets the form and should throw an ApiError to keep the dialog open. */
/* "Custom": any length of time -- a number and Minutes, Hours, Days, Weeks,
   Months or Years. -> { n, unit, label, hours, days } or null. */
Staff.RANGE_UNITS = [['m', 'Minutes', 1 / 60], ['h', 'Hours', 1], ['d', 'Days', 24], ['w', 'Weeks', 168], ['mo', 'Months', 720], ['y', 'Years', 8760]];
Staff.rangeLabel = (r) => { const u = Staff.RANGE_UNITS.find((x) => x[0] === r.unit) || Staff.RANGE_UNITS[2]; const word = u[1].toLowerCase(); return `${r.n} ${r.n === 1 ? word.slice(0, -1) : word}`; };
Staff.customRange = (now) => Staff.dialog({
  title: 'Custom length', body: 'How far back to look. Type a number and choose what it counts.', saveLabel: 'Show',
  fields: [el('div.fgrid', {},
    el('label.field', {}, el('span', {}, 'How many'), el('input', { name: 'n', type: 'number', min: 1, max: 100000, step: 1, value: (now && now.n) || 30, required: true, inputmode: 'numeric' })),
    el('label.field', {}, el('span', {}, 'Of'), el('select', { name: 'unit' }, Staff.RANGE_UNITS.map(([k, label]) => el('option', { value: k, selected: ((now && now.unit) || 'd') === k }, label)))))],
  onSave: async (form) => {
    const n = Math.round(Number(form.elements.n.value)), unit = form.elements.unit.value;
    if (!(n >= 1)) throw new Error('Type a number, 1 or more.');
    const per = (Staff.RANGE_UNITS.find((x) => x[0] === unit) || Staff.RANGE_UNITS[2])[2];
    const r = { n, unit, hours: n * per, days: (n * per) / 24 };
    return { ...r, label: Staff.rangeLabel(r) };
  },
});
/* A row of range buttons with Custom at the end. presets: [[n, unit, label]]; now: { n, unit }. */
Staff.rangeBar = (presets, now, onPick) => {
  const same = (p) => p[0] === now.n && p[1] === now.unit;
  const custom = !presets.some(same);
  return el('div.seg.rangebar', { role: 'tablist', 'aria-label': 'How far back' },
    presets.map((p) => el('button', { type: 'button', role: 'tab', 'aria-selected': same(p) ? 'true' : 'false', onclick: () => { if (!same(p)) onPick({ n: p[0], unit: p[1] }); } }, p[2])),
    el('button', { type: 'button', role: 'tab', 'aria-selected': custom ? 'true' : 'false', title: 'Any length: minutes, hours, days, weeks, months or years',
      onclick: async () => { const r = await Staff.customRange(now); if (r) onPick({ n: r.n, unit: r.unit }); } }, custom ? `Custom: ${Staff.rangeLabel(now)}` : 'Custom'));
};

Staff.dialog = ({ title, body, fields = [], saveLabel = 'Save', danger = false, onSave, wide = false, big = false }) =>
  new Promise((resolve) => {
    const close = (value) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    const save = el('button', { class: danger ? 'btn-danger' : 'btn-primary', type: 'submit' }, saveLabel);
    const form = el('form', { novalidate: true },
      el('h3', { text: title }),
      body ? el('p', { class: 'dialog-lead', text: body }) : null,
      ...fields,
      el('div.modal-actions', {},
        el('button.btn-quiet', { type: 'button', onclick: () => close(null) }, 'Cancel'),
        save,
      ),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      save.disabled = true;
      try { close((await onSave(form)) ?? true); }
      catch (err) { save.disabled = false; Staff.formError(form, err); }
    });
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(null); } },
      el(`div.modal${wide ? '.wide' : ''}${big ? '.big' : ''}`, {}, form));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    const first = form.querySelector('input, textarea, select');
    if (first) first.focus();
  });


Staff.copy = async (text, button) => {
  try {
    await navigator.clipboard.writeText(text);
    const was = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = was; }, 1400);
  } catch { toast('Your browser blocked the clipboard. Select it by hand.', 'bad'); }
};

/* A password on screen is dots until somebody presses Show -- always, even
   straight after it was made. Copy works without revealing it. Returns the
   pieces so each screen can lay them out its own way. */
Staff.secret = (password, { small = false, dots = 16 } = {}) => {
  let open = false;
  const value = el(`code.pwvalue${small ? '.small' : ''}`, { text: '•'.repeat(dots) });
  const toggle = el('button.btn-sm', { type: 'button', onclick: () => {
    open = !open;
    value.textContent = open ? password : '•'.repeat(dots);
    value.classList.toggle('shown', open);
    toggle.textContent = open ? 'Hide' : 'Show';
  } }, 'Show');
  const copy = el('button.btn-sm', { type: 'button', onclick: (e) => Staff.copy(password, e.target) }, 'Copy');
  return { value, toggle, copy };
};
