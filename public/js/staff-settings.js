/* Site settings, the weekly pattern, the activity log, and the landing page. */

(function () {
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  /* ================================ overview ===============================
     The first screen, and a live one: it asks the server for everything on it
     every few seconds, so no number here needs a reload to be true.

       the cards     what is happening now: people on the site, accounts,
                     open tickets, staff here
       Needs you     what is waiting on this person, most pressing first
       Last 14 days  a chart, one bar a day, of visitors / sign-ins /
                     new accounts / tickets
       Latest changes   the newest lines of the change log
       Today         the school day as a strip, with where it has got to
       Role hierarchy   the chain of roles, top to bottom
       Go to         the sections this person opens most

     Each part only appears for somebody whose roles open what it shows. */

  Staff.views.unshift({
    id: 'home', label: 'Overview', group: 'Console', perm: 'staff.access',
    async render(host) {
      await Staff.refreshOverview();
      const cfg = await Staff.reloadConfig();
      const opens = new Set(Staff.visibleViews().map((v) => v.id));
      const labelOf = (id) => (Staff.views.find((v) => v.id === id) || { label: id }).label;
      const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
      const span = (secs) => { const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };

      let d = null;                 // what the server last said
      let old = false;              // a server from before this page: draw the plain version
      const was = {};               // the numbers as last drawn, so one that moves can show it
      let pick = Store.get('bell.staff.chart', '');

      const noticeHost = el('div.dash-notes'), kpiHost = el('div.kpis'), needHost = el('section.home-sec');
      const chartHost = el('div.dash-slot.dash-graphs'), madeHost = el('div.dash-slot'), feedHost = el('div.dash-slot'), todayHost = el('div.dash-slot'), chainHost = el('div.dash-slot');
      const upTag = el('span.statustag', { hidden: true });

      /* ------------------------------ the cards ------------------------------ */
      const card = (id, label, value, sub, tone, icon, to) => {
        const moved = was[id] !== undefined && was[id] !== value;
        was[id] = value;
        return el(`${to && opens.has(to) ? 'a' : 'div'}.kpi`, { href: to && opens.has(to) ? `#${to}` : null },
          el('span.kpi-top', {}, el('span.kpi-label', { text: label }), el('span.kpi-ic', { 'aria-hidden': 'true' }, Icon(icon))),
          el(`b.kpi-num${moved ? '.bump' : ''}`, { text: String(value) }),
          el('span.kpi-sub', {}, tone ? el(`i.kdot.${tone}`) : null, el('span', { text: sub })));
      };
      const paintCards = () => {
        if (!d) return fill(kpiHost);
        const k = d.kpis, cards = [];
        if (k.live) cards.push(card('live', 'Online Now', k.live.now, k.live.now ? `${k.live.online} online · ${k.live.idle} idle` : 'No active visitors', k.live.now ? 'good' : '', 'eye', 'visitors'));
        if (k.visitors) cards.push(card('visitors', 'Visitors Today', k.visitors.today, `${k.visitors.week} this week · ${k.visitors.ever} ever`, '', 'people', 'visitors'));
        if (k.visitors && k.visitors.perDay) {
          const p = k.visitors.perDay;
          cards.push(p.days
            ? card('perday', 'Visitors a Day', `~${p.average}`, [p.weekdays !== null && p.weekdays !== p.average ? `~${p.weekdays} on weekdays` : null, `last ${p.days} day${p.days === 1 ? '' : 's'}`].filter(Boolean).join(' · '), '', 'people', 'visitors')
            : card('perday', 'Visitors a Day', '—', 'Shows after the first full day is counted', '', 'people', 'visitors'));
        }
        if (k.accounts) cards.push(card('accounts', 'Accounts', k.accounts.total, k.accounts.week ? `${k.accounts.week} new this week` : 'No new accounts this week', k.accounts.week ? 'good' : '', 'idcard', opens.has('students') ? 'students' : 'team'));
        if (k.tickets) cards.push(card('tickets', 'Open Tickets', k.tickets.open, k.tickets.untaken ? `${k.tickets.untaken} unclaimed` : k.tickets.open ? 'All claimed' : `${k.tickets.total} closed in all`, k.tickets.untaken ? 'warn' : k.tickets.open ? 'good' : '', 'inbox', 'inbox'));
        cards.push(card('staff', 'Staff', k.staff.total, k.staff.here ? `${k.staff.here} online` : 'None online', k.staff.here ? 'good' : '', 'shield', 'team'));
        if (cards.length < 4 && Staff.can('chat.use')) cards.push(card('chat', 'Unread Messages', d.needs.chatUnread, d.needs.chatUnread ? 'In the staff chat' : 'All read', d.needs.chatUnread ? 'warn' : '', 'chat', 'chat'));
        fill(kpiHost, cards);
      };

      /* ------------------------------ needs you ------------------------------ */
      const paintNeeds = () => {
        const o = d ? d.needs : { ...(Staff.overview || {}), chatUnread: Staff.can('chat.use') ? (Staff.pips.chat || 0) : 0 };
        const needs = [
          o.untakenTickets ? ['inbox', n(o.untakenTickets, 'unclaimed ticket', 'unclaimed tickets'), 'Waiting for a staff member to claim.'] : null,
          o.unreadTickets ? ['inbox', n(o.unreadTickets, 'ticket with new replies', 'tickets with new replies'), 'Not yet read by staff.'] : null,
          o.recoveryWaiting ? ['students', n(o.recoveryWaiting, 'forgotten-login request', 'forgotten-login requests'), 'An account holder needs help signing in.'] : null,
          o.chatUnread ? ['chat', n(o.chatUnread, 'unread chat message', 'unread chat messages'), 'In Staff Chat.'] : null,
          o.newApps ? ['apps', n(o.newApps, 'new application', 'new applications'), 'Awaiting review.'] : null,
          o.openFlags ? ['flags', n(o.openFlags, 'flagged message', 'flagged messages'), 'Spam, bad language or an argument in the staff chat.'] : null,
        ].filter(Boolean);
        const mine = (Staff.overview && Staff.overview.myStrikes) || [];
        fill(needHost,
          /* Your own strikes, if you have any: always there to read. */
          mine.length ? el('div.mystrikes', {},
            el('b', {}, `You have ${mine.length} of ${(Staff.overview && Staff.overview.strikeLimit) || 3} strikes `, el('a', { href: '#mystrikes' }, 'Review them')),
            mine.map((s) => el('p', {}, el('span', { text: s.reason }), el('small', { text: ` — ${s.givenBy || 'staff'}, ${ago(s.createdAt)}` })))) : null,
          el('h2.home-h', {}, 'Needs Attention', needs.length ? el('span.count-pill.hot', { text: String(needs.length) }) : null),
          needs.length
            ? el('div.needlist', {}, needs.map(([id, what, why]) => el('a.needrow', { href: `#${id}` },
                el('span.need-ic', {}, Icon(Staff.iconOf(id))),
                el('span.need-txt', {}, el('b', { text: what }), el('small', { text: why })),
                el('span.need-go', {}, 'Open', Icon('chevron')))))
            : el('div.needlist.clear', {}, el('div.needrow.none', {}, el('span.need-ic.ok', {}, Icon('shield')), el('span.need-txt', {}, el('b', {}, 'All caught up'), el('small', {}, 'New tickets, requests and messages appear here automatically.')))));
      };

      /* ------------------------------- the graphs ------------------------------
         One graph for each thing that is counted, all over the same length of
         time: the buttons, or Custom for any number of minutes, hours, days,
         weeks, months or years. Drag a graph by its grip (or use the arrows) to
         put them in the order you like; that order is kept on this device. */
      const PRESETS = [[24, 'h', '24h'], [7, 'd', '7d'], [14, 'd', '14d'], [30, 'd', '30d'], [90, 'd', '90d'], [1, 'y', '1y']];
      const readJson = (key, otherwise) => { try { const v = JSON.parse(Store.get(key, '') || 'null'); return v == null ? otherwise : v; } catch { return otherwise; } };
      let range = readJson('bell.staff.dash.range', null);
      if (!range || !(range.n >= 1) || !Staff.RANGE_UNITS.some((x) => x[0] === range.unit)) range = { n: 14, unit: 'd' };
      let order = readJson('bell.staff.dash.order', []);
      if (!Array.isArray(order)) order = [];
      let graphs = null, dragGraph = null;
      const loadGraphs = async () => { try { graphs = await api.get(`/api/admin/dashboard/series?n=${range.n}&unit=${range.unit}`); } catch { /* an older server: no graphs */ } };
      const fmtDay = (t) => t.toLocaleDateString([], { month: 'short', day: 'numeric' }), fmtTime = (t) => t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      /* What a bar stands for, in words, and the short label under it. */
      const barName = (step, t, next) => (step === 'm' ? `${fmtDay(t)}, ${fmtTime(t)}` : step === 'h' ? `${fmtDay(t)}, ${fmtTime(t)} to ${fmtTime(next)}`
        : step === 'd' ? t.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }) : step === 'w' ? `The week from ${fmtDay(t)}`
        : step === 'mo' ? t.toLocaleDateString([], { month: 'long', year: 'numeric' }) : String(t.getFullYear()));
      const barTick = (step, t) => (step === 'm' || step === 'h' ? [t.toLocaleTimeString([], { hour: 'numeric', minute: step === 'm' ? '2-digit' : undefined }).replace(/\s/g, '').toLowerCase(), step === 'h' ? String(t.getDate()) : '']
        : step === 'd' ? [t.toLocaleDateString([], { weekday: 'narrow' }), String(t.getDate())] : step === 'w' ? [t.toLocaleDateString([], { month: 'short' }), String(t.getDate())]
        : step === 'mo' ? [t.toLocaleDateString([], { month: 'short' }), String(t.getFullYear()).slice(2)] : [String(t.getFullYear()), '']);
      const saveOrder = (keys) => { order = keys; Store.set('bell.staff.dash.order', JSON.stringify(order)); paintChart(); };
      const paintChart = () => {
        if (!graphs || !graphs.series || !graphs.series.length) return fill(chartHost);
        const starts = graphs.starts.map((x) => new Date(x)), count = starts.length, step = graphs.step;
        const every = Math.max(1, Math.ceil(count / 12)), showNums = count <= 31;
        const sorted = graphs.series.slice().sort((a, b) => { const i = order.indexOf(a.key), j = order.indexOf(b.key); return (i < 0 ? 999 : i) - (j < 0 ? 999 : j); });
        const keys = sorted.map((x) => x.key);
        const lengthSaid = Staff.rangeLabel(range);
        const panel = (s, at) => {
          const known = s.values.filter((v) => v !== null);
          const total = known.reduce((a, b) => a + b, 0), top = Math.max(1, ...known);
          const cols = starts.map((t, i) => {
            const v = s.values[i], next = starts[i + 1] || new Date(t.getTime() + (graphs.stepMs || 0));
            const text = `${barName(step, t, next)}: ${v === null ? 'not counted yet' : n(v, s.one, s.many)}`;
            const tick = (count - 1 - i) % every === 0 ? barTick(step, t) : ['', ''];
            return el(`div.bar-col${i === count - 1 ? '.today' : ''}${v === null ? '.nodata' : ''}${v ? '' : '.zero'}`, { title: text, role: 'listitem', 'aria-label': text },
              el('span.bar-track', {}, el('span.bar-v', { text: v && showNums ? String(v) : '' }), el('i', { style: { height: v ? `calc((100% - 22px) * ${(v / top).toFixed(3)})` : '0%' } })),
              el('span.bar-x', {}, el('b', { text: tick[0] }), el('small', { text: tick[1] })));
          });
          const move = (by) => { const next = keys.slice(), j = at + by; if (j < 0 || j >= next.length) return; [next[at], next[j]] = [next[j], next[at]]; saveOrder(next); };
          const sec = el('section.panel.chartpanel.graph', { dataset: { key: s.key },
            ondragstart: (e) => { dragGraph = s.key; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.key); sec.classList.add('dragging'); },
            ondragend: () => { dragGraph = null; sec.draggable = false; $$('.graph', chartHost).forEach((x) => x.classList.remove('dragging', 'over')); },
            ondragover: (e) => { if (!dragGraph || dragGraph === s.key) return; e.preventDefault(); sec.classList.add('over'); },
            ondragleave: () => sec.classList.remove('over'),
            ondrop: (e) => {
              if (!dragGraph || dragGraph === s.key) return;
              e.preventDefault();
              const from = keys.indexOf(dragGraph), next = keys.filter((k) => k !== dragGraph);
              next.splice(keys.indexOf(s.key) > from ? next.indexOf(s.key) + 1 : next.indexOf(s.key), 0, dragGraph);
              dragGraph = null; saveOrder(next);
            } },
            el('div.panel-head', {},
              el('span.draghandle.graph-grip', { title: 'Drag to move this graph', 'aria-hidden': 'true', onmousedown: () => { sec.draggable = true; }, onmouseup: () => { sec.draggable = false; }, ontouchstart: () => { sec.draggable = true; } }, el('i'), el('i'), el('i')),
              el('h2', { text: s.label }), el('span.spacer'),
              el('button.btn-sm.graph-move', { type: 'button', disabled: at <= 0, title: 'Move this graph earlier', 'aria-label': `Move ${s.label} earlier`, onclick: () => move(-1) }, '←'),
              el('button.btn-sm.graph-move', { type: 'button', disabled: at >= keys.length - 1, title: 'Move this graph later', 'aria-label': `Move ${s.label} later`, onclick: () => move(1) }, '→')),
            el('div.panel-body', {},
              el('div.chart-top', {}, el('b', { text: String(total) }), el('span', { text: `${total === 1 ? s.one : s.many} in ${lengthSaid}${total ? ` · the most in one bar was ${top}` : ''}` })),
              el(`div.bars${count > 31 ? '.many' : ''}`, { role: 'list', 'aria-label': `${s.label}, ${count} bars` }, cols),
              s.note ? el('p.chart-note', { text: s.note }) : null));
          return sec;
        };
        fill(chartHost,
          el('div.graphs-head', {}, el('h2.home-h', {}, 'Graphs'), el('span.spacer'),
            Staff.rangeBar(PRESETS, range, async (r) => { range = r; Store.set('bell.staff.dash.range', JSON.stringify(range)); await loadGraphs(); paintChart(); })),
          el('div.graphs', {}, sorted.map(panel)));
      };

      /* --------------------------- accounts created --------------------------- */
      const paintMade = () => {
        const a = d && d.kpis.accounts;
        if (!a || !a.made) return fill(madeHost);
        const fact = (num, label) => el('div.made-fact', {}, el('b', { text: String(num) }), el('span', { text: label }));
        fill(madeHost, el('section.panel.madepanel', {},
          el('div.panel-head', {}, el('h2', {}, 'Accounts Created'), el('span.spacer'), opens.has('students') ? el('a.btn.btn-sm', { href: '#students' }, 'Accounts') : null),
          el('div.panel-body', {}, el('div.made', {}, fact(a.made.today, 'Today'), fact(a.made.week, 'Last 7 days'), fact(a.made.month, 'Last 30 days'), fact(a.made.year, 'Last 365 days'), fact(a.total, 'All time')))));
      };

      /* ----------------------------- latest changes ----------------------------- */
      const paintFeed = () => {
        if (!d || !d.feed) return fill(feedHost);
        const all = Staff.me.isOwner ? 'logs' : 'activity';
        fill(feedHost, el('section.panel.feedpanel', {},
          el('div.panel-head', {}, el('h2', {}, 'Recent Activity'), el('span.spacer'), opens.has(all) ? el('a.btn.btn-sm', { href: `#${all}` }, 'View All') : null),
          d.feed.length ? el('div.feed', {}, d.feed.map((e) => {
            const parts = LogText.parts(e.detail), verb = LogText.verb(e.action), system = e.actor === 'system';
            return el(`div.feedrow${LogText.RISKY.has(e.action) ? '.risky' : ''}`, {},
              el('i.fdot', { 'aria-hidden': 'true' }),
              el('span.feed-txt', {}, system ? null : [el('b', { text: e.actor }), ' '], verb && verb !== e.action ? `${verb} ` : '', parts[0] ? el('span.feed-what', { text: parts[0] }) : null,
                parts.length > 1 ? el('small', { text: ` and ${n(parts.length - 1, 'more change', 'more changes')}` }) : null),
              el('time', { datetime: e.createdAt, title: whenFull(e.createdAt), text: ago(e.createdAt) }));
          })) : el('div.empty', {}, 'No activity yet')));
      };

      /* --------------------------------- today --------------------------------- */
      const paintToday = () => {
        const now = new Date();
        const today = Sched.buildDay(cfg, now, 'A'), st = Sched.stateAt(cfg, now, 'A');
        const mins = (to) => { const m = Math.max(1, Math.ceil((to - now) / 60000)); return m >= 90 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
        let body;
        if (today.hasSchool) {
          const whole = today.endsAt - today.startsAt;
          const at = (time) => `${Math.max(0, Math.min(100, ((time - today.startsAt) / whole) * 100)).toFixed(2)}%`;
          const live = st.phase === 'in' ? st.segment : null;
          const line = st.phase === 'in' ? [el('b', { text: st.segment.name }), ` · ${mins(st.segment.endsAt)} left`, st.next ? `, then ${st.next.name}` : ', the last block']
            : st.phase === 'passing' ? [el('b', {}, 'Passing period'), ` · ${st.next ? st.next.name : 'the next block'} in ${mins(st.segment.endsAt)}`]
            : st.phase === 'before' ? [el('b', {}, 'Not started'), ` · ${st.next.name} in ${mins(st.target)}`]
            : [el('b', {}, 'School is out'), st.nextDay ? ` · next: ${st.nextDay.date.toLocaleDateString([], { weekday: 'long' })}, ${st.nextDay.template.name}` : ''];
          body = [
            el('div.td-top', {}, el('i.td-dot', { style: { background: today.template.color || 'var(--accent)' } }),
              el('b', { text: today.template.name }), el('span', { text: `${n(today.classes.length, 'block', 'blocks')} · ${today.overridden ? 'set on the calendar' : 'the weekly pattern'}` })),
            el('div.tl', { role: 'img', 'aria-label': `The school day, ${Sched.clock(today.startsAt)} to ${Sched.clock(today.endsAt)}` },
              today.classes.map((c) => el(`i.tl-seg${live && +live.startsAt === +c.startsAt ? '.now' : ''}${now >= c.endsAt ? '.past' : ''}`,
                { style: { left: at(c.startsAt), width: `${(((c.endsAt - c.startsAt) / whole) * 100).toFixed(2)}%` }, title: `${c.block || c.name}: ${Sched.clock(c.startsAt)} – ${Sched.clock(c.endsAt)}` })),
              now >= today.startsAt && now < today.endsAt ? el('i.tl-now', { style: { left: at(now) } }) : null),
            el('div.tl-ends', {}, el('span', { text: Sched.clock(today.startsAt) }), el('span', { text: Sched.clock(today.endsAt) })),
            el('p.td-now', {}, line),
          ];
        } else {
          const next = st.nextDay;
          body = [
            el('div.td-top', {}, el('i.td-dot.none'), el('b', {}, 'No school today'), el('span', { text: today.note || 'Going by the calendar' })),
            next ? el('p.td-now', {}, el('b', {}, 'Next school day'), ` · ${next.date.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}, ${next.template.name}, from ${Sched.clock(next.startsAt)}`) : null,
          ];
        }
        fill(todayHost, el('section.panel.todaypanel', {},
          el('div.panel-head', {}, el('h2', {}, 'Today'), el('span.spacer'), opens.has('calendar') ? el('a.btn.btn-sm', { href: '#calendar' }, 'Calendar') : opens.has('days') ? el('a.btn.btn-sm', { href: '#days' }, 'Bell times') : null),
          el('div.panel-body', {}, body)));
      };

      /* ----------------------------- role hierarchy ----------------------------- */
      const paintChain = () => {
        if (!d || !d.chain || !d.chain.length) return fill(chainHost);
        let zone = null;
        const rows = [];
        d.chain.forEach((r, i) => {
          if (r.zone !== zone) { zone = r.zone; rows.push(el('li.chain-zone', { text: zone })); }
          rows.push(el(`li.chain-row${r.mine ? '.mine' : ''}`, { style: RoleColor.style(r.color) },
            el('span.chain-n', { text: String(i + 1) }), el('i.chain-dot', { 'aria-hidden': 'true' }),
            el('span.chain-name.rc', { text: r.name }), r.mine ? el('span.chain-you', {}, 'You') : null,
            el('span.chain-held', { title: `${n(r.holders, 'person holds', 'people hold')} this role`, text: String(r.holders) })));
        });
        const edit = Staff.me.isOwner ? 'ladder' : 'roles';
        fill(chainHost, el('section.panel.chainpanel', {},
          el('div.panel-head', {}, el('h2', {}, 'Role Hierarchy'), el('span.spacer'), opens.has(edit) ? el('a.btn.btn-sm', { href: `#${edit}` }, 'Edit') : null),
          el('div.panel-body', {},
            el('ol.chain', { 'aria-label': 'The roles, highest first' }, rows),
            el('p.chain-note', {}, 'Highest first. Each role can manage the roles below it. The number is its member count.'))));
      };

      /* -------------------------------- notices -------------------------------- */
      /* The public-viewer-mode line is only for people who can change the mode:
         to anybody else it is a notice about something they cannot act on.
         Under construction is worth everybody knowing, but only those who can
         change it get the link. */
      /* The owner is back in but the rest of staff are still locked out: the one button that ends it. */
      let lockOn = false;
      if (Staff.me.isOwner) { try { lockOn = (await api.get('/api/lockdown/state')).on; } catch { /* an older server */ } }
      const paintNotices = () => fill(noticeHost,
        /* A bar across the top: the warning, and the one button. Pressing it is the decision; nothing more is asked. */
        lockOn ? el('div.lockbar', { role: 'alert' },
          el('span.lockbar-ic', { 'aria-hidden': 'true' }, Icon('lock')),
          el('span.lockbar-txt', {}, el('b', {}, 'Emergency staff lockout is on'), el('small', {}, 'Every other member of staff is locked out and has no roles. Unlocking gives all of them their roles back at once.')),
          el('button.lockbar-go', { type: 'button', onclick: async (e) => {
            e.currentTarget.disabled = true;
            try { await api.post('/api/lockdown/release'); lockOn = false; paintNotices(); toast('All staff are unlocked.', 'good'); } catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
          } }, 'Unlock All Staff')) : null,
        cfg.site.mode === 'construction'
          ? el('div.notice.bad', {}, 'The site is under construction — students are seeing the notice page, not the countdown.',
              Staff.can('site.mode') ? [' ', el('a', { href: '#mode' }, 'Change it'), '.'] : null)
          : cfg.site.mode && cfg.site.mode !== 'normal' && Staff.can('site.mode')
            ? el('div.notice', {}, 'The site is in public viewer mode — anybody can watch the countdown without a password. ', el('a', { href: '#mode' }, 'Change it'), '.')
            : null,
        Staff.can('calendar.edit') && Staff.overview && !Staff.overview.datesSet
          ? el('div.notice', {}, 'Nothing is set on the calendar past today, so every day is following the weekly pattern. ', el('a', { href: '#calendar' }, 'Add your breaks and half days'), '.')
          : null);

      const paint = () => {
        paintCards(); paintNeeds(); paintMade(); paintFeed(); paintChain();
        upTag.hidden = !(d && d.server);
        if (d && d.server) fill(upTag, el('i.kdot.good'), `Server up ${span(d.server.upSeconds)}`);
      };
      const load = async () => {
        if (old) return;
        try { d = await api.get('/api/admin/dashboard'); }
        catch (err) { if (err.status === 404) { old = true; d = null; } else if (!d) d = null; }
      };

      const tiles = [['inbox', 'Answer support requests'], ['chat', 'Message the team'], ['students', 'Manage accounts'],
        ['team', 'Manage staff and roles'], ['days', 'Edit bell times'], ['calendar', 'Assign day types'],
        ['announce', 'Post an announcement'], ['visitors', 'See who is online'], ['settings', 'Site configuration']]
        .filter(([id]) => opens.has(id)).slice(0, 6);
      const hour = new Date().getHours();
      const hello = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, ${String(Staff.me.displayName || '').split(' ')[0]}`;

      await Promise.all([load(), loadGraphs()]);
      fill(host,
        Staff.header('Dashboard', `${hello}. Signed in as ${(Staff.me.roles || [Staff.me.role]).map((r) => r.name).join(', ')}.`,
          Staff.me.isOwner || Staff.can('site.refresh') ? el('button.btn-sm.refresh-all', { type: 'button', title: 'Reload the site on every device that has it open', onclick: async (e) => {
            if (!(await confirmBox({ title: 'Refresh the site for everyone?', body: 'Every open page, on every phone and computer, reloads itself within a few seconds — yours too. Nobody is signed out. Somebody in the middle of typing is reloaded as soon as they finish.', confirmLabel: 'Refresh everyone' }))) return;
            const b = e.target; b.disabled = true;
            try { const out = await api.post('/api/admin/refresh-everyone'); toast(`Refreshing ${out.open} open ${out.open === 1 ? 'page' : 'pages'}. This one reloads in a moment too.`, 'good'); }
            catch (err) { toast(err.message, 'bad'); b.disabled = false; }
          } }, 'Refresh everyone') : null,
          upTag, old ? null : el('span.livetag', { title: 'Everything on this page updates by itself' }, el('i.livedot'), 'Live')),
        el('div.view-body.dash', {},
          noticeHost,
          kpiHost,
          el('div.dash-cols', {},
            el('div.dash-main', {}, needHost, madeHost, feedHost),
            el('div.dash-side', {}, todayHost, chainHost,
              tiles.length ? el('section.home-sec', {},
                el('h2.home-h', {}, 'Quick Access'),
                el('div.gotiles', {}, tiles.map(([id, why]) => el('a.gotile', { href: `#${id}` },
                  el('span.gt-ic', {}, Icon(Staff.iconOf(id))),
                  el('b', { text: labelOf(id) }), el('small', { text: why }))))) : null)),
          chartHost));
      paintNotices(); paint(); paintToday(); paintChart();

      /* Kept current while it is on screen: the numbers every few seconds, the
         day's strip a little slower (it only moves with the clock). */
      let lastKey = JSON.stringify(d);
      const fast = setInterval(async () => {
        if (document.hidden || Staff.current !== 'home') return;
        await load();
        const key = JSON.stringify(d && { ...d, at: null });
        if (Staff.current === 'home' && key !== lastKey) { lastKey = key; paint(); }   // the same numbers: nothing is redrawn
      }, 5000);
      const slow = setInterval(() => { if (!document.hidden && Staff.current === 'home') paintToday(); }, 20000);
      /* The graphs, once a minute: never while one is being dragged. */
      const graphTick = setInterval(async () => { if (document.hidden || Staff.current !== 'home' || dragGraph) return; const was = JSON.stringify(graphs); await loadGraphs(); if (Staff.current === 'home' && !dragGraph && was !== JSON.stringify(graphs)) paintChart(); }, 60000);
      const back = () => { if (!document.hidden && Staff.current === 'home') load().then(() => { if (Staff.current === 'home') { paint(); paintToday(); } }); };
      document.addEventListener('visibilitychange', back);
      Staff.onLeave(() => { clearInterval(fast); clearInterval(slow); clearInterval(graphTick); document.removeEventListener('visibilitychange', back); });
    },
  });

  /* ================================ settings =============================== */

  Staff.register({
    id: 'settings', label: 'Settings', group: 'Schedule', perm: 'settings.edit',
    async render(host) {
      const { settings } = await api.get('/api/admin/settings');
      const cfg = await Staff.reloadConfig();
      const types = [...cfg.templates.map((t) => ({ key: t.key, name: t.name, color: t.color })), { key: 'none', name: 'No school', color: 'var(--line)' }];

      const week = [...settings.week];

      const save = async (button, payload) => {
        await Staff.busy(button, 'Saving…', async () => {
          try { await api.put('/api/admin/settings', payload); await Staff.reloadConfig(); toast('Saved.', 'good'); }
          catch (err) { const form = button.closest('form'); if (form) Staff.formError(form, err); else toast(err.message, 'bad'); }
        });
      };

      const siteForm = el('form', {},
        el('div.fgrid', {},
          el('label.field', {}, el('span', {}, 'Site name'), el('input', { name: 'site_name', type: 'text', value: settings.site_name, maxlength: 40 })),
          el('label.field', {}, el('span', {}, 'School name'), el('input', { name: 'school_name', type: 'text', value: settings.school_name, maxlength: 80 })),
        ),
        el('label.field', {}, el('span', {}, 'Line on the sign-in page'),
          el('input', { name: 'tagline', type: 'text', value: settings.tagline, maxlength: 140 })),
        el('label.field', {}, el('span', {}, 'Text above the support button'),
          el('input', { name: 'support_blurb', type: 'text', value: settings.support_blurb, maxlength: 300 })),
        el('div.fgrid-wide', {},
          el('label.field', {}, el('span', {}, 'Shared document'),
            el('input', { name: 'doc_url', type: 'url', value: settings.doc_url || '', maxlength: 500,
                          placeholder: 'https://docs.google.com/…' }),
            el('small.hint', { text: 'Linked from the top bar, the notice, and the password page itself — so anybody who has the site address can open it before signing in. Only put the password in it if that is what you want.' })),
          el('label.field', {}, el('span', {}, 'Button wording'),
            el('input', { name: 'doc_label', type: 'text', value: settings.doc_label || '', maxlength: 24, placeholder: 'Info' })),
        ),
        el('button.btn-primary', { type: 'submit' }, 'Save'),
      );
      siteForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(siteForm));
        save($('button', siteForm), data);
      });

      const bellForm = el('form', {},
        el('div.fgrid-3', {},
          el('label.field', {}, el('span', {}, 'Heads-up bell'),
            el('input', { name: 'heads_up_minutes', type: 'number', min: '0', max: '60', value: settings.heads_up_minutes }),
            el('small.hint', { text: 'Minutes before the first class of the day.' })),
          el('label.field', {}, el('span', {}, 'Tardy warning'),
            el('input', { name: 'tardy_minutes', type: 'number', min: '0', max: '30', value: settings.tardy_minutes }),
            el('small.hint', { text: 'Minutes before every class starts.' })),
          el('label.field', {}, el('span', {}, 'Default passing time'),
            el('input', { name: 'passing_minutes', type: 'number', min: '0', max: '60', value: settings.passing_minutes }),
            el('small.hint', { text: 'What the bell-times editor fills in.' })),
        ),
        el('button.btn-primary', { type: 'submit' }, 'Save'),
      );
      bellForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const d = Object.fromEntries(new FormData(bellForm));
        save($('button', bellForm), {
          heads_up_minutes: Number(d.heads_up_minutes),
          tardy_minutes: Number(d.tardy_minutes),
          passing_minutes: Number(d.passing_minutes),
        });
      });

      const weekRows = DAYS.map((label, i) => el('div.weekpick', {},
        el('span', { style: { fontSize: '13.5px', color: i === 0 || i === 6 ? 'var(--ink-3)' : 'var(--ink)' }, text: label }),
        el('select', { onchange: (e) => { week[i] = e.target.value; } },
          types.map((t) => el('option', { value: t.key, selected: week[i] === t.key }, t.name))),
      ));

      const noticeForm = el('form', {},
        el('label.field', {}, el('span', {}, 'Heading'),
          el('input', { name: 'notice_title', type: 'text', value: settings.notice_title, maxlength: 80 })),
        el('label.field', {}, el('span', {}, 'What it says'),
          (() => { const t = el('textarea', { name: 'notice_body', maxlength: 1200, style: { minHeight: '120px' } }); t.value = settings.notice_body || ''; return t; })()),
        el('label.field', {}, el('span', {}, 'Seconds before Continue works'),
          el('input', { name: 'notice_seconds', type: 'number', min: '0', max: '60', value: settings.notice_seconds, style: { maxWidth: '120px' } }),
          el('small.hint', { text: 'The button counts down from this and stays dead until it hits zero. Set 0 to let people click straight through.' })),
        el('button.btn-primary', { type: 'submit' }, 'Save'),
      );
      noticeForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const d = Object.fromEntries(new FormData(noticeForm));
        save($('button', noticeForm), { ...d, notice_seconds: Number(d.notice_seconds) });
      });

      fill(host,
        Staff.header('Settings', 'Names, bell warnings, the first-visit notice, and which day type each weekday falls on by default.'),
        el('div.view-body', {},
          Staff.panel('The site', el('div.panel-body', {}, siteForm)),
          Staff.panel('First-visit notice',
            el('div.panel-body', {},
              el('p', { style: { margin: '0 0 14px', fontSize: '13px', color: 'var(--ink-2)' } },
                'Shown once, the first time somebody opens the site on a device, and any time after that from the Notice button in the top bar. It reappears on its own if somebody clears their browser data or uses a different browser.'),
              noticeForm,
              el('button.btn-sm', {
                style: { marginTop: '12px' },
                onclick: () => Notice.show({
                  title: noticeForm.notice_title.value,
                  body: noticeForm.notice_body.value,
                  seconds: Number(noticeForm.notice_seconds.value),
                }, { wait: true }),
              }, 'Preview it'))),
          Staff.panel('Bells and warnings', el('div.panel-body', {}, bellForm)),
          Staff.panel('Weekly pattern',
            el('div.panel-body', {},
              el('p', { style: { margin: '0 0 14px', fontSize: '13px', color: 'var(--ink-2)' } },
                'What each weekday is when nothing on the calendar says otherwise. Anything unusual — a half day, a break, a rotation that slipped — goes on the calendar instead.'),
              weekRows,
              el('button.btn-primary', { style: { marginTop: '18px' }, onclick: (e) => save(e.target, { week }) }, 'Save pattern'),
            )),
        ),
      );
    },
  });

  /* ================================ activity =============================== */

  Staff.register({
    id: 'activity', label: 'Changes', group: 'Access', perm: 'audit.view',
    async render(host) {
      const { entries } = await api.get('/api/admin/audit');
      fill(host,
        Staff.header('Changes',
          'Everything that happened, newest first: changes, sign-ins and the rest. The last 300. What the owner did is left out.'),
        el('section.panel', {},
          entries.length
            ? el('div.loglist', {}, entries.map((e) => LogText.line(e, { compact: true })))
            : el('div.empty', {}, 'Nothing logged yet.'),
        ),
      );
    },
  });
})();
