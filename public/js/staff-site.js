/* Announcements, who is on the site, the wording editor, and "view as". */

(function () {
  /* ============================== announcements ============================= */

  Staff.register({
    id: 'announce', label: 'Announcements', group: 'Site', perm: 'announcements.manage',
    async render(host) {
      const draw = async () => {
        const data = await api.get('/api/announcements');

        const form = el('form', {},
          el('label.field', {}, el('span', {}, 'Heading'),
            el('input', { name: 'title', type: 'text', maxlength: 100, placeholder: 'optional', autocomplete: 'off' })),
          el('label.field', {}, el('span', {}, 'What you want to say'),
            el('textarea', { name: 'body', maxlength: 3000, required: true, class: 'tall' })),
          el('div.btnrow', {},
            el('button.btn-primary', { type: 'submit' }, 'Post announcement'),
            el('span.hintline', {}, 'Everybody gets a number next to the Announcements tab until they open it.')),
        );
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          await Staff.busy($('button[type="submit"]', form), 'Posting…', async () => {
            try {
              await api.post('/api/admin/announcements', { title: form.elements.title.value, body: form.elements.body.value });
              toast('Posted.', 'good');
              await draw();
            } catch (err) { Staff.formError(form, err); }
          });
        });

        const setTab = async (show) => {
          try { await api.put('/api/admin/announcements/tab', { show }); toast(show ? 'The tab is showing.' : 'The tab is hidden.', 'good'); await Staff.reloadConfig(); draw(); }
          catch (err) { toast(err.message, 'bad'); }
        };

        fill(host,
          Staff.header('Announcements',
            'Messages to everybody who uses the site. They appear on the Announcements page, newest first, and put a number next to the tab for anyone who has not read them yet.'),
          el('div.view-body', {},
            el('div.modepick', {},
              el('button.modecard', { 'aria-pressed': data.tab ? 'true' : 'false', onclick: () => !data.tab && setTab(true) },
                el('span.dot'), el('span.txt', {}, el('b', {}, 'Show the Announcements tab'), el('small', {}, 'It sits in the top bar next to Calendar, for everyone.')),
                data.tab ? el('span.pill.solid', {}, 'On') : null),
              el('button.modecard', { 'aria-pressed': data.tab ? 'false' : 'true', onclick: () => data.tab && setTab(false) },
                el('span.dot'), el('span.txt', {}, el('b', {}, 'Hide the tab'), el('small', {}, 'Nothing is deleted. The tab and its number just are not shown until you bring it back.')),
                data.tab ? null : el('span.pill.solid', {}, 'On')),
            ),
            Staff.panel('New announcement', el('div.panel-body', {}, form)),
            Staff.panel(`Posted (${data.items.length})`,
              data.items.length
                ? el('div.annlist', {}, data.items.map((a) => el('article.ann', {},
                    el('div.ann-head', {},
                      a.title ? el('h3', { text: a.title }) : null,
                      el('span.when', { text: `${whenFull(a.createdAt)} · ${a.author}` }),
                      el('span.spacer'),
                      el('button.btn-sm.btn-danger', {
                        onclick: async () => {
                          try { await api.del(`/api/admin/announcements/${a.id}`); toast('Removed.', 'good'); draw(); }
                          catch (err) { toast(err.message, 'bad'); }
                        },
                      }, 'Remove')),
                    el('p', { text: a.body }))))
                : el('div.empty', {}, 'Nothing posted. The Announcements page is blank.'),
              data.items.length ? el('button.btn-sm.btn-danger', {
                onclick: async () => {
                  if (!(await confirmBox({ title: 'Clear every announcement?', body: `All ${data.items.length} are removed and the page goes back to blank. The numbers next to the tab go away with them.`, confirmLabel: 'Clear them all', danger: true }))) return;
                  try { await api.del('/api/admin/announcements'); toast('Cleared.', 'good'); draw(); }
                  catch (err) { toast(err.message, 'bad'); }
                },
              }, 'Reset — clear them all') : null),
          ),
        );
      };
      await draw();
    },
  });

  /* ============================== who is here ============================== */

  const PAGE_NAME = { '/': 'Countdown', '/schedule': 'Schedule', '/calendar': 'Calendar', '/announcements': 'Announcements',
                      '/support': 'Support', '/staff': 'Staff console', '/apps': 'Staff Apps', '/gate': 'Password page',
                      '/polls': 'Polls', '/planner': 'Planner', '/grades': 'Grades', '/account': 'Account', '/my-stuff': 'My Stuff', '/flashcards': 'Flashcards', '/focus': 'Focus' };

  /* ================================= viewers ================================
     The numbers only: how many are on the site, split by state and by kind,
     and the totals over time. No names, and never which page a person is on --
     only anonymous totals of how long each kind of visitor spends on each tab.
     Counted by browser. It keeps itself up to date. No IP addresses. */

  /* A stored tab is a path; some are the staff console's own sections,
     written /staff/<id>. Turn either into something readable. */
  const SECTION_NAME = { visitors: 'Viewers', words: 'Wording', mode: 'Site mode' };
  const tabLabel = (t) => {
    if (!t) return 'the site';
    const m = /^\/staff\/(.+)$/.exec(t);
    if (m) return `Staff · ${SECTION_NAME[m[1]] || (window.Staff && (Staff.views.find((v) => v.id === m[1]) || {}).label) || m[1]}`;
    if (t === '/staff') return 'Staff console';
    return PAGE_NAME[t] || t;
  };
  const humanTime = (s) => {
    s = Math.round(s);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.round(s / 60)}m`;
    const h = Math.floor(s / 3600); const m = Math.round((s % 3600) / 60);
    return m ? `${h}h ${m}m` : `${h}h`;
  };

  /* The windows for "time spent". hours back from now; 0 is all time. */
  const RANGES = [['1h', 1], ['1 day', 24], ['7 days', 168], ['30 days', 720], ['1 year', 8760], ['All time', 0]];

  Staff.register({
    id: 'visitors', label: 'Viewers', group: 'Site', perm: 'viewers.view',
    async render(host) {
      let timer = null, hours = 168;   // default: the last 7 days
      let customTime = null, customStat = null;   // what was last typed into Custom
      Staff.onLeave(() => clearInterval(timer));
      const body = el('div.view-body');
      let v = null;

      const facts = (...parts) => el('p', {}, parts.filter(Boolean).map((part, i) => [i ? el('i', {}, '·') : null, el('span', {}, el('b', { text: String(part[0]) }), ` ${part[1]}`)]));

      /* One kind's time split: a labelled bar per tab, biggest first. */
      const timeBlock = (title, data) => {
        const total = data && data.total;
        const top = total ? data.tabs.filter((t) => t.pct >= 1).slice(0, 12) : [];
        return el('div.vw-timecol', {},
          el('h4', {}, title, total ? el('span.vw-timetotal', { text: humanTime(total) }) : null),
          total
            ? el('div.vw-bars', {}, top.map((t) => el('div.vw-barrow', {},
                el('span.vw-barname', { text: tabLabel(t.tab) }),
                el('span.vw-bartrack', {}, el('span.vw-barfill', { style: `width:${Math.max(2, t.pct)}%` })),
                el('span.vw-barpct', { text: `${t.pct}%` }))))
            : el('p.vw-timenone', {}, 'Nothing in this window.'));
      };

      const paint = () => {
        if (!v) return;
        const c = v.counts;
        const here = v.live.length;
        const tt = v.tabTime || {};
        fill(body,
          el('section.vw-hero', {},
            el('div.vw-big', {}, el('b', { text: String(here) }), el('span', {}, 'on the site now')),
            el('div.vw-facts', {},
              facts([c.online, 'online'], [c.idle, 'idle']),
              facts([c.staff, 'staff'], [c.accounts, c.accounts === 1 ? 'student' : 'students'], [c.guests, c.guests === 1 ? 'guest' : 'guests']),
              facts([c.today, 'today (since 12am)'], [c.week, 'last 7 days'], [c.ever, 'ever']))),
          el('section.vw-time', {},
            el('div.vw-timehead', {},
              el('h3', {}, 'Time spent'),
              el('div.vw-ranges', { role: 'tablist' }, RANGES.map(([label, h]) =>
                el('button', { type: 'button', role: 'tab', 'aria-selected': hours === h ? 'true' : 'false',
                  onclick: () => { if (hours === h) return; hours = h; v = null; load().catch(() => {}); } }, label)),
                el('button', { type: 'button', role: 'tab', 'aria-selected': RANGES.some(([, h]) => h === hours) ? 'false' : 'true', title: 'Any length: minutes, hours, days, weeks, months or years',
                  onclick: async () => { const r = await Staff.customRange(customTime); if (!r) return; customTime = r; hours = r.hours; v = null; load().catch(() => {}); } },
                  RANGES.some(([, h]) => h === hours) || !customTime ? 'Custom' : `Custom: ${customTime.label}`))),
            el('div.vw-timecols', {},
              timeBlock('Guests', tt.guest),
              timeBlock('Students', tt.student),
              timeBlock('Staff', tt.staff))),
          statsHost);
      };

      /* ---- anonymous site stats: views, peak times, devices, dark mode ---- */
      let stats = null, statDays = 30;
      const statsHost = el('section.vw-time.vw-stats');
      const DEVICE = { phone: 'Phones', chromebook: 'Chromebooks', computer: 'Computers', tablet: 'Tablets' };
      const THEME = { dark: 'Dark mode', light: 'Light mode' };
      const bars = (rows, label) => el('div.vw-bars', {}, rows.length ? rows.map((r) => el('div.vw-barrow', {},
        el('span.vw-barname', { text: label(r.key) }),
        el('span.vw-bartrack', {}, el('span.vw-barfill', { style: `width:${Math.max(2, r.pct)}%` })),
        el('span.vw-barpct', { text: `${r.pct}%` }))) : el('p.vw-timenone', {}, 'Nothing counted yet.'));
      const hourName = (h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
      const minuteName = (m) => { const [h, mm] = m.split(':').map(Number); return `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
      const column = (title, ...kids) => el('div.vw-timecol', {}, el('h4', {}, title), ...kids);
      const fact = (n, label) => el('div.vw-statfact', {}, el('b', { text: String(n) }), el('span', { text: label }));
      const paintStats = () => {
        if (!stats) return;
        const st = stats, maxDay = Math.max(1, ...st.perDay.map((d) => d.n)), maxHour = Math.max(1, ...st.hours.map((h) => h.n));
        fill(statsHost,
          el('div.vw-timehead', {}, el('h3', {}, 'Site stats'),
            el('div.vw-ranges', { role: 'tablist' }, [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year']].map(([d, label]) =>
              el('button', { type: 'button', role: 'tab', 'aria-selected': statDays === d ? 'true' : 'false', onclick: () => { statDays = d; loadStats(); } }, label)),
              el('button', { type: 'button', role: 'tab', 'aria-selected': [7, 30, 90, 365].includes(statDays) ? 'false' : 'true', title: 'Any length. Site stats are kept by the day, so it is rounded up to whole days.',
                onclick: async () => { const r = await Staff.customRange(customStat); if (!r) return; customStat = r; statDays = Math.max(1, Math.ceil(r.days)); loadStats(); } },
                [7, 30, 90, 365].includes(statDays) || !customStat ? 'Custom' : `Custom: ${customStat.label}`))),
          el('div.vw-timecols', {},
            column('Page views',
              el('div.vw-statfacts', {}, fact(st.views.today, 'today'), fact(st.views.week, 'last 7 days'), fact(st.views.month, 'last 30 days')),
              el('div.vw-cols', { 'aria-label': 'Page views, last 14 days' }, st.perDay.map((d) => el('span.vw-col', { title: `${d.day}: ${d.n}` },
                el('i', { style: `height:${Math.round((d.n / maxDay) * 100)}%` }), el('small', { text: d.day.slice(8) }))))),
            column('Busiest times of day',
              el('div.vw-cols.hours', { 'aria-label': 'Page views by hour' }, st.hours.map((h) => el('span.vw-col', { title: `${hourName(h.hour)}: ${h.n}` },
                el('i', { style: `height:${Math.round((h.n / maxHour) * 100)}%` }), el('small', { text: h.hour % 3 === 0 ? hourName(h.hour) : '' })))),
              st.peakMinutes.length ? el('p.vw-peak', {}, 'Busiest minutes: ', st.peakMinutes.map((m) => `${minuteName(m.key)} (${m.n})`).join(' · ')) : null),
            column('Devices', bars(st.devices, (k) => DEVICE[k] || k)),
            column('Dark or light mode', bars(st.themes, (k) => THEME[k] || k)),
            column('Most viewed pages', bars(st.pages, tabLabel)),
            column('Feature totals',
              el('div.kv.srv-kv', {}, [
                ['Accounts', st.features.accounts], ['Accounts with their class names set', st.features.namedClasses],
                ['Planner items', st.features.plannerItems], ['Accounts with an email', st.features.withEmail],
                ['Accounts with a recovery PIN', st.features.withPin], ['Accounts with their own barcode', st.features.ownBarcode],
              ].map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: String(v) }))))),
            column('Account activity',
              el('div.kv.srv-kv', {}, [
                ['Signed in during the last 7 days', st.activity.active7], ['Signed in during the last 30 days', st.activity.active30],
                ['Made in the last 30 days', st.activity.newMonth], ['Not seen for 90+ days (students)', st.activity.idle90],
              ].map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: String(v) })))))));
      };
      const loadStats = async () => { try { stats = await api.get(`/api/admin/site-stats?days=${statDays}`); if (Staff.current === 'visitors') paintStats(); } catch { /* next time */ } };

      const load = async () => {
        const fresh = await api.get(`/api/admin/visitors?hours=${hours}`);
        if (Staff.current !== 'visitors') return;
        if (v && JSON.stringify(fresh) === JSON.stringify(v)) return;   // the same: nothing is redrawn
        v = fresh; paint();
      };

      fill(host, body);
      await load();
      await loadStats();
      let tick = 0;
      timer = setInterval(() => { if (document.hidden) return; load().catch(() => {}); if (++tick % 8 === 0) loadStats(); }, 8000);
    },
  });

  /* ================================= wording ================================ */

  Staff.register({
    id: 'words', label: 'Wording', group: 'Owner', ownerOnly: true,
    async render(host) {
      const data = await api.get('/api/admin/words');
      const draft = { ...data.overrides };
      let filter = '';

      const groups = new Map();
      for (const w of data.catalog) {
        if (!groups.has(w.group)) groups.set(w.group, []);
        groups.get(w.group).push(w);
      }

      const save = el('button.btn-primary', {
        disabled: true,
        onclick: async (e) => {
          await Staff.busy(e.target, 'Saving…', async () => {
            try {
              const out = await api.put('/api/admin/words', { overrides: draft });
              Object.keys(draft).forEach((k) => delete draft[k]);
              Object.assign(draft, out.overrides);
              await Staff.reloadConfig();
              toast('Wording saved. Pages pick it up the next time they load.', 'good');
              paint();
            } catch (err) { toast(err.message, 'bad'); }
          });
          e.target.disabled = true;
        },
      }, 'Save wording');

      const body = el('div.view-body');
      const paint = () => {
        const q = filter.toLowerCase();
        const sections = [];
        for (const [group, words] of groups) {
          const hits = words.filter((w) => !q || w.text.toLowerCase().includes(q) || (draft[w.key] || '').toLowerCase().includes(q));
          if (!hits.length) continue;
          sections.push(Staff.panel(group, el('div.wordlist', {}, hits.map((w) => {
            const input = el('input', {
              type: 'text', maxlength: 200, value: draft[w.key] || '', placeholder: w.text, 'aria-label': `Wording for “${w.text}”`,
              oninput: (e) => {
                const v = e.target.value.trim();
                if (v && v !== w.text) draft[w.key] = v; else delete draft[w.key];
                rowNode.classList.toggle('changed', !!draft[w.key]);
                reset.hidden = !draft[w.key];
                save.disabled = false;
              },
            });
            const reset = el('button.btn-sm', { type: 'button', hidden: !draft[w.key], onclick: () => { input.value = ''; input.dispatchEvent(new Event('input')); } }, 'Reset');
            const rowNode = el(`div.wordrow${draft[w.key] ? '.changed' : ''}`, {},
              el('span.orig', {}, w.text, /\{\w+\}/.test(w.text) ? el('small', {}, 'keep the {…} part — it is filled in by the page') : null),
              input, reset);
            return rowNode;
          }))));
        }
        fill(body, sections.length ? sections : el('div.empty', {}, 'No wording matches that.'));
      };

      fill(host,
        Staff.header('Wording',
          'Every label and sentence a visitor reads: the tabs, the password page, the countdown, support, announcements. Type a replacement next to anything to rename it; leave it empty to keep the original. The school name, notice and document button are under Settings.',
          save),
        el('div.searchbar.standalone', {},
          el('input', { type: 'search', placeholder: 'Find a word or sentence…', 'aria-label': 'Find wording', oninput: debounce((e) => { filter = e.target.value.trim(); paint(); }, 120) }),
          el('span.spacer'),
          el('button.btn-sm.btn-danger', {
            onclick: async () => {
              if (!Object.keys(draft).length) return toast('Nothing has been changed.', '');
              if (!(await confirmBox({ title: 'Put all the original wording back?', body: `${Object.keys(draft).length} change${Object.keys(draft).length === 1 ? '' : 's'} will be undone.`, confirmLabel: 'Reset everything', danger: true }))) return;
              Object.keys(draft).forEach((k) => delete draft[k]);
              save.disabled = false;
              paint();
              save.click();
            },
          }, 'Reset everything'),
        ),
        body,
      );
      paint();
    },
  });

  /* =============================== role ladder ============================== */
  /* Owner only. Every role from the bottom rung up: what each one adds over
     the role beneath it, and what handing it to somebody means.

     All of it can be changed here: drag a row to move a role up or down the
     ladder, type straight into the name and the trust line, and press Change
     to tick what the role can do. "Adds at this step" is never typed -- it is
     worked out from the permissions, so it cannot say something the role does
     not actually allow. */

  Staff.register({
    id: 'ladder', label: 'Role ladder', group: 'Owner', ownerOnly: true,
    async render(host) {
      let roles = [], catalog = [], label = {}, cats = [];
      let dragKey = null;

      const load = async () => {
        const data = await api.get('/api/admin/roles');
        roles = data.roles; catalog = data.catalog; cats = data.categories || [];
        label = Object.fromEntries(catalog.map((p) => [p.key, p.label]));
      };
      const viewOnly = !Staff.can('roles.manage');   // given the section to look at, not to change roles
      const pinned = (r) => viewOnly || r.key === 'member' || (r.key === 'owner' && !Staff.me.isOwner);

      /* Save one thing about one role, then redraw from what the server says. */
      const patch = async (r, body, done) => {
        try { await api.patch(`/api/admin/roles/${r.key}`, body); await load(); draw(); if (done) toast(done, 'good'); }
        catch (err) { toast(err.message, 'bad'); await load(); draw(); }
      };

      /* The page lists the ladder bottom rung first; the server keeps the order
         top first. `shown` is the keys as displayed, without Owner or Student. */
      const saveShown = async (shown) => {
        /* The table may leave some roles out. They keep their places: the new
           order of the ones shown is laid into the places those had. */
        const all = roles.filter((r) => r.key !== 'member' && (r.key !== 'owner' || Staff.me.isOwner)).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).map((r) => r.key);
        const slots = all.map((k, i) => (shown.includes(k) ? i : -1)).filter((i) => i >= 0);
        const full = all.slice(); slots.forEach((slot, i) => { full[slot] = shown[i]; });
        try { roles = (await api.put('/api/admin/roles/order', { order: full.reverse() })).roles; toast('Order saved.', 'good'); }
        catch (err) { toast(err.message, 'bad'); await load(); }
        draw();
      };

      /* Tick what a role can do. Anything the rung below already has is marked,
         so it is clear which ticks are this role's own step. */
      const editPermissions = async (r, below) => {
        const picked = new Set(r.permissions);
        const groups = new Map();
        for (const p of catalog) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }

        const fields = Array.from(groups, ([group, perms]) => el('div.permgroup', {},
          el('div.permgroup-head', {}, el('span.tag', { text: group })),
          perms.map((p) => el('label.permrow', {},
            el('input', { type: 'checkbox', checked: picked.has(p.key), onchange: (e) => { e.target.checked ? picked.add(p.key) : picked.delete(p.key); } }),
            el('span.txt', {},
              el('b', {}, p.label, below.includes(p.key) ? el('span.inherit', {}, 'the role below has this too') : null),
              el('small', { text: p.note }))))));

        const ok = await Staff.dialog({
          title: `What ${r.name} can do`,
          body: 'Tick everything this role allows. On a ladder each role normally keeps what the one below it has and adds a step of its own.',
          wide: true, big: true,
          fields,
          onSave: () => api.patch(`/api/admin/roles/${r.key}`, { permissions: Array.from(picked) }),
        });
        if (ok) { await load(); draw(); toast('Saved.', 'good'); }
      };

      /* Categories: the owner's own headings for the ladder. They group the
         list here and on the dashboard; who outranks whom is still the order. */
      const saveCats = async (nextCats, changeOf, said) => {
        const of = Object.fromEntries(roles.filter((r) => r.category).map((r) => [r.key, r.category]));
        Object.assign(of, changeOf || {});
        try { const out = await api.put('/api/admin/ladder/categories', { cats: nextCats, of }); roles = out.roles; cats = out.categories; if (said) toast(said, 'good'); }
        catch (err) { toast(err.message, 'bad'); await load(); }
        draw();
      };
      const addCategory = async () => {
        const ok = await Staff.dialog({ title: 'New category', body: 'A heading for the ladder, like Leadership or Support. Put roles under it with the Category box on each role. The dashboard shows the same headings.', saveLabel: 'Create',
          fields: [el('label.field', {}, el('span', {}, 'Name'), el('input', { name: 'name', type: 'text', maxlength: 40, required: true, autocomplete: 'off' }))],
          onSave: async (form) => { const name = form.elements.name.value.trim(); if (!name) throw new Error('Give it a name.'); return { name }; } });
        if (ok) saveCats(cats.concat([{ name: ok.name }]), null, 'Category created.');
      };
      const deleteRole = async (r) => {
        if (!(await confirmBox({ title: `Delete the role ${r.name}?`, body: `${r.staff ? `${r.staff} ${r.staff === 1 ? 'person holds' : 'people hold'} it and will lose it. ` : ''}The role and its permissions are gone for good. This cannot be undone.`, confirmLabel: 'Delete role', danger: true }))) return;
        try { await api.del(`/api/admin/roles/${r.key}`); await load(); draw(); toast(`${r.name} deleted.`, 'good'); }
        catch (err) { toast(err.message, 'bad'); }
      };

      const addRole = async () => {
        const made = await Staff.dialog({
          title: 'New role',
          body: 'It starts on the bottom rung with no permissions. Drag it to where it belongs, then press Change to say what it can do.',
          saveLabel: 'Create',
          fields: [
            el('label.field', {}, el('span', {}, 'Name'), el('input', { name: 'name', type: 'text', maxlength: 40, required: true, autocomplete: 'off' })),
            el('label.field', {}, el('span', {}, 'Trust it represents'), el('input', { name: 'description', type: 'text', maxlength: 300, autocomplete: 'off', placeholder: 'What handing this role to somebody means' })),
          ],
          onSave: async (form) => {
            const name = form.elements.name.value.trim();
            const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 24);
            return api.post('/api/admin/roles', { key, name, description: form.elements.description.value, color: '#9aa3b5', permissions: [] });
          },
        });
        if (made) { await load(); draw(); toast('Role created — on the bottom rung.', 'good'); }
      };

      function draw() {
        /* Only the roles on the table; the others are listed under it, to put back. */
        const offTable = roles.filter((r) => r.key !== 'member' && r.onLadder === false);
        const rungs = roles.filter((r) => r.key !== 'member' && r.onLadder !== false).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
        const shown = rungs.filter((r) => !pinned(r)).map((r) => r.key);

        const rows = rungs.map((r) => {
          if (r.key === 'owner') return { r, below: [], adds: ['The owner-only pages: Logs, Wording, View as, Role ladder, Updates, Server'], lost: [] };
          /* "The role beneath" is the nearest lower one. */
          const lower = rungs.filter((x) => x.rank < r.rank);
          const base = lower[lower.length - 1];
          const below = base ? base.permissions : [];
          return {
            r, below,
            adds: r.permissions.filter((p) => !below.includes(p)).map((p) => label[p] || p),
            // A rung that drops something the one beneath it has: worth seeing.
            lost: below.filter((p) => !r.permissions.includes(p)).map((p) => label[p] || p),
          };
        });

        /* One step up or down among the roles of the same category. */
        const catOf = (key) => (roles.find((x) => x.key === key) || {}).category || '';
        const peers = (key) => shown.filter((k) => catOf(k) === catOf(key));
        const move = (key, by) => {
          const mine = peers(key), at = mine.indexOf(key), other = mine[at + by];
          if (at === -1 || !other) return;
          const next = shown.slice(), i = next.indexOf(key), j = next.indexOf(other);
          [next[i], next[j]] = [next[j], next[i]];
          saveShown(next);
        };
        const canUp = (key) => { const mine = peers(key); return mine.indexOf(key) < mine.length - 1; };
        const canDown = (key) => peers(key).indexOf(key) > 0;
        /* The table under each category, in the owner's order; then the roles in none. */
        const groups = cats.map((c) => ({ cat: c, rows: rows.filter((x) => x.r.category === c.id) }));
        const loose = rows.filter((x) => !cats.some((c) => c.id === x.r.category));
        if (loose.length || !cats.length) groups.push({ cat: null, rows: loose });
        const catRow = (g, gi) => (!cats.length ? null : el('tr.lad-cat', {}, el('td', { colspan: 6 }, el('div.lad-catrow', {},
          g.cat ? el('input.inline.lad-catname', { type: 'text', maxlength: 40, value: g.cat.name, disabled: viewOnly, 'aria-label': 'Category name',
            onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = g.cat.name; e.target.blur(); } },
            onblur: (e) => { const v = e.target.value.trim(); if (!v) { e.target.value = g.cat.name; return; } if (v !== g.cat.name) saveCats(cats.map((c) => (c.id === g.cat.id ? { ...c, name: v } : c)), null, 'Category renamed.'); } })
            : el('b.lad-catname', {}, 'No category'),
          el('span.count-pill', { text: String(g.rows.length) }),
          el('span.spacer'),
          g.cat && !viewOnly ? el('div.rowtools', {},
            el('button.btn-sm', { type: 'button', disabled: gi <= 0, onclick: () => { const n = cats.slice(); [n[gi - 1], n[gi]] = [n[gi], n[gi - 1]]; saveCats(n); } }, 'Up'),
            el('button.btn-sm', { type: 'button', disabled: gi >= cats.length - 1, onclick: () => { const n = cats.slice(); [n[gi + 1], n[gi]] = [n[gi], n[gi + 1]]; saveCats(n); } }, 'Down'),
            el('button.btn-sm.btn-danger', { type: 'button', onclick: async () => {
              if (!(await confirmBox({ title: `Delete the category “${g.cat.name}”?`, body: 'Only the heading goes. Its roles stay exactly as they are and move to “No category”.', confirmLabel: 'Delete category', danger: true }))) return;
              saveCats(cats.filter((c) => c.id !== g.cat.id), null, 'Category deleted. Its roles are unchanged.');
            } }, 'Delete')) : null))));

        fill(host,
          Staff.header('Role ladder',
            'Every role from the bottom rung up. Drag a row by its grip to move a role up or down. Type in the name or the trust line to change it. Press Change to tick what a role can do — “Adds at this step” then works itself out. Colors are on the Roles page. Only you can see this page.',
            viewOnly || !offTable.length ? null : el('button', { type: 'button', 'aria-haspopup': 'menu', title: 'Roles that were taken off this table', onclick: (e) => Menu.open(e.currentTarget, offTable.map((r) => ({ label: r.name, hint: `${r.staff} ${r.staff === 1 ? 'person' : 'people'}`, onClick: async () => {
              try { roles = (await api.put(`/api/admin/roles/${r.key}/ladder`, { on: true })).roles; await load(); draw(); toast(`${r.name} is back on the table.`, 'good'); } catch (err) { toast(err.message, 'bad'); }
            } })), { title: 'Put back on the table' }) }, `Put a role back (${offTable.length})`),
            viewOnly ? null : el('button', { type: 'button', onclick: addCategory }, 'New category'),
            viewOnly ? null : el('button.btn-primary', { onclick: addRole }, 'New role')),
          el('section.panel', {},
            el('div.table-scroll', {}, el('table.grid.cards.ladder', {},
              el('thead', {}, el('tr', {},
                el('th'), el('th', {}, 'Role'), el('th', {}, 'Adds at this step'), el('th', {}, 'Trust it represents'), el('th.right', {}, 'People'), el('th'))),
              el('tbody', {}, groups.map((g, gi) => [catRow(g, gi), g.rows.length ? null : el('tr.lad-none', {}, el('td', { colspan: 6 }, 'No roles here yet. Pick this category in a role’s Category box, or drag a role onto one that is in it.')), g.rows.map(({ r, below, adds, lost }) => {
                const fixed = pinned(r);
                const at = shown.indexOf(r.key);

                const name = el('input.inline', { type: 'text', maxlength: 40, value: r.name, disabled: fixed, 'aria-label': 'Role name',
                  onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = r.name; e.target.blur(); } },
                  onblur: (e) => { const v = e.target.value.trim(); if (v.length < 2) { e.target.value = r.name; return; } if (v !== r.name) patch(r, { name: v }, 'Renamed.'); } });
                const trust = el('input.inline', { type: 'text', maxlength: 300, value: r.description, disabled: fixed, 'aria-label': `What ${r.name} represents`, placeholder: 'Not written yet',
                  onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = r.description; e.target.blur(); } },
                  onblur: (e) => { const v = e.target.value.trim(); if (v !== r.description) patch(r, { description: v }, 'Saved.'); } });

                const tr = el(`tr${fixed ? '.fixed' : ''}`, {
                  ondragstart: (e) => { dragKey = r.key; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.key); tr.classList.add('dragging'); },
                  ondragend: () => { dragKey = null; tr.draggable = false; $$('tr', host).forEach((n) => n.classList.remove('dragging', 'over-top', 'over-bottom')); },
                  ondragover: (e) => {
                    if (!dragKey || dragKey === r.key) return;
                    const lowerHalf = e.clientY > tr.getBoundingClientRect().top + tr.offsetHeight / 2;
                    if (r.key === 'owner' && lowerHalf) return;        // nothing goes above Owner
                    e.preventDefault();
                    tr.classList.toggle('over-bottom', lowerHalf);
                    tr.classList.toggle('over-top', !lowerHalf);
                  },
                  ondragleave: () => tr.classList.remove('over-top', 'over-bottom'),
                  ondrop: (e) => {
                    if (!dragKey || dragKey === r.key) return;
                    e.preventDefault();
                    const after = tr.classList.contains('over-bottom');
                    const next = shown.filter((k) => k !== dragKey);
                    const i = r.key === 'owner' ? next.length : next.indexOf(r.key) + (after ? 1 : 0);
                    next.splice(i, 0, dragKey);
                    /* Dropped among the roles of another category: it joins that category. */
                    const moved = dragKey, into = r.category || '';
                    dragKey = null;
                    const done = () => { if (next.join() !== shown.join()) saveShown(next); else draw(); };
                    if (r.key !== 'owner' && catOf(moved) !== into) saveCats(cats, { [moved]: into }).then(done); else done();
                  },
                },
                  el('td.gripcell', {}, fixed ? null : el('span.draghandle', { title: 'Drag to move this role up or down the ladder', 'aria-hidden': 'true',
                    onmousedown: () => { tr.draggable = true; }, onmouseup: () => { tr.draggable = false; }, ontouchstart: () => { tr.draggable = true; } }, el('i'), el('i'), el('i'))),
                  el('td.who', { 'data-label': 'Role' }, el('div.rolecell', { style: RoleColor.style(r.color) }, el('i.swatch'), name)),
                  el('td', { 'data-label': 'Adds at this step' },
                    adds.length ? adds.join(', ') : el('span.dim', {}, 'Nothing new'),
                    lost.length ? el('small.under', { text: `Does not have, though the role below does: ${lost.join(', ')}` }) : null),
                  el('td', { 'data-label': 'Trust it represents' }, trust),
                  el('td.right', { 'data-label': 'People', text: String(r.staff) }),
                  el('td.right', {}, fixed ? el('span.dim', {}, 'fixed') : el('div.rowtools', {},
                    el('button.btn-sm', { onclick: () => editPermissions(r, below) }, 'Change'),
                    // The ladder is drawn bottom rung first, so "up the ladder" is further down the page.
                    el('button.btn-sm', { disabled: !canUp(r.key), title: 'One rung higher', onclick: () => move(r.key, 1) }, 'Higher'),
                    el('button.btn-sm', { disabled: !canDown(r.key), title: 'One rung lower', onclick: () => move(r.key, -1) }, 'Lower'),
                    cats.length ? el('select.lad-cat-pick', { 'aria-label': `Category of ${r.name}`, title: 'Category', onchange: (e) => saveCats(cats, { [r.key]: e.target.value }, e.target.value ? 'Moved.' : 'Taken out of its category.') },
                      el('option', { value: '', selected: !r.category }, 'No category'), cats.map((c) => el('option', { value: c.id, selected: r.category === c.id }, c.name))) : null,
                    Staff.can('roles.delete') && !r.system ? el('button.btn-sm.btn-danger', { title: 'Delete this role for good', onclick: () => deleteRole(r) }, 'Delete') : null,
                    el('button.btn-sm', {
                      title: 'Take it off this table. The role, its people and its permissions stay as they are.',
                      onclick: async () => {
                        if (!(await confirmBox({ title: `Take ${r.name} off the table?`, body: 'Only this table changes. The role itself stays: everybody keeps it, its permissions and color stay, and it is still on the Roles page. You can put it back from under the table.', confirmLabel: 'Remove from Table' }))) return;
                        try { roles = (await api.put(`/api/admin/roles/${r.key}/ladder`, { on: false })).roles; draw(); toast(`${r.name} is off the table. The role is unchanged.`, 'good'); }
                        catch (err) { toast(err.message, 'bad'); }
                      },
                    }, 'Take off'))),
                );
                return tr;
              })]))))),
          el('p.hintline.listhint', {}, 'In each category the bottom rung is first. The dashboard’s Role Hierarchy follows this page: the same categories, the same order, and only the roles on this table. Student is not shown: it is every account without roles and holds nothing.'),
        );
      }

      await load();
      draw();
    },
  });

  /* ================================= view as ================================ */

  Staff.register({
    id: 'viewas', label: 'View as', group: 'Owner', ownerOnly: true,
    async render(host) {
      const data = await api.get('/api/admin/view-as');
      const go = async (target) => {
        try { const out = await api.post('/api/auth/view-as', { target }); ViewAs.set(out.target || ''); location.href = '/'; }
        catch (err) { toast(err.message, 'bad'); }
      };
      const card = (target, name, sub, color) => el('button.rolecard', { onclick: () => go(target) },
        el('div.top', {}, roleName(name, color), el('span.rank', {}, 'View')),
        el('small', { text: sub }));

      fill(host,
        Staff.header('View as',
          'See the site exactly as somebody else does — which tabs they get, what the staff console shows them, what is hidden. A strip across the top says who you are viewing as and has the way back. While it is on, nothing can be changed, so you cannot send or save anything in their name by accident.'),
        el('div.view-body', {},
          Staff.panel('A student', el('div.panel-body', {}, el('div.viewas-grid', {},
            card('student', 'Student', 'A random temporary test student account, made for this preview: everything works (My Stuff, attendance, the planner), and it is deleted when you exit.')))),
          Staff.panel('A role', el('div.panel-body', {}, data.roles.length
            ? el('div.viewas-grid', {}, data.roles.map((r) => card(`role:${r.key}`, r.name, `${r.permissions} permission${r.permissions === 1 ? '' : 's'}`, r.color)))
            : el('span.dim', {}, 'No roles.'))),
          Staff.panel('A person', el('div.panel-body', {}, data.staff.length
            ? el('div.viewas-grid', {}, data.staff.map((s) => card(`staff:${s.id}`, s.name, `${s.roleName}${s.disabled ? ' · switched off' : ''}`, s.color)))
            : el('span.dim', {}, 'Nobody is on staff yet.'))),
        ),
      );
    },
  });
})();
