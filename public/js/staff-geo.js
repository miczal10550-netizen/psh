/* Staff → Locations (owner only): the city and state visitors are roughly in.
   The server works it out from each visitor's IP address and keeps only the
   answer; the addresses are not stored and are not shown here or anywhere. */
(() => {
  const mb = (n) => `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB`;
  const day = (iso) => { try { return new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' }); } catch { return ''; } };
  Staff.register({
    id: 'geo', label: 'Locations', group: 'Site', perm: ['geo.names', 'geo.view', 'geo.people', 'geo.manage', 'geo.clear', 'geo.bans', 'geo.tempban', 'geo.ban', 'geo.banplace', 'geo.banstaff', 'geo.unban'],
    async render(host) {
      const can = (p) => Staff.can(p);
      let d = await api.get('/api/geo'), find = '', timer = null;
      const reload = async () => { try { d = await api.get('/api/geo'); draw(); } catch (err) { toast(err.message, 'bad'); } };
      const act = (button, label, fn) => Staff.busy(button, label, async () => { try { await fn(); await reload(); } catch (err) { toast(err.message, 'bad'); } });
      const where = (p) => [p.city, p.region].filter(Boolean).join(', ') || p.country || 'Unknown';
      const when = (iso) => { try { return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
      const mayBan = can('geo.ban') || can('geo.tempban');

      /* The ban box: how long, and why. It first asks the server what the ban would do, so banning yourself takes a second, clear yes. */
      function banBox(target, title, lead) {
        const LENGTHS = [...(can('geo.tempban') || can('geo.ban') ? [['1', '1 hour'], ['24', '1 day'], ['168', '7 days'], ['720', '30 days'], ['custom', 'Another length…']] : []), ...(can('geo.ban') ? [['', 'For good, until somebody unbans']] : [])];
        const len = el('select', { 'aria-label': 'How long', onchange: () => { customWrap.hidden = len.value !== 'custom'; if (!customWrap.hidden) custom.focus(); } }, LENGTHS.map(([v, l]) => el('option', { value: v }, l)));
        const custom = el('input', { type: 'number', min: 1, max: 8784, step: 1, placeholder: 'e.g. 48', 'aria-label': 'How many hours' });
        const customWrap = el('label.field', { hidden: true }, el('span', {}, 'How many hours'), custom);
        const reason = el('input', { type: 'text', maxlength: 200, placeholder: 'Shown to them (optional)', autocomplete: 'off' });
        const quiet = el('p.hintline', { text: 'They see the same “You have been banned” page either way. A ban for a while does not tell them it is temporary or when it ends.' });
        const err = el('p.geo-err', { role: 'alert', hidden: true });
        const say = (m) => { err.textContent = m || ''; err.hidden = !m; };
        const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
        const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.confirm-back, .modal-back:not(.geo-back)')) close(); };
        const go = el('button.btn-danger', { type: 'submit' }, 'Ban');
        const form = el('form.geo-banform', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say('');
          let hours = len.value === '' ? null : len.value === 'custom' ? Number(custom.value) : Number(len.value);
          if (len.value === 'custom' && (!Number.isFinite(hours) || hours < 1 || hours > 8784)) { custom.focus(); return say('Type how many hours, from 1 to 8784 (a year).'); }
          go.disabled = true;
          try {
            const look = await api.post('/api/geo/bans', { target, hours, reason: reason.value, check: true });
            if (look.includesYou && !(await confirmBox({ title: 'This would ban you too', body: 'You are covered by this ban: once it is saved, this site stops working for you as well. The way back is the server console: type  unbanip  and your username or email. Ban anyway?', confirmLabel: 'Ban anyway, me included', danger: true }))) { go.disabled = false; return; }
            await api.post('/api/geo/bans', { target, hours, reason: reason.value });
            close(); toast(hours === null ? 'Banned.' : 'Banned for a while.', 'good'); await reload();
          } catch (ex) { go.disabled = false; say(ex.message); }
        } },
          el('h3', {}, title), el('p.geo-lead', { text: lead }),
          el('label.field', {}, el('span', {}, 'How long'), len), customWrap,
          el('label.field', {}, el('span', {}, 'Reason'), reason),
          quiet, err,
          el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Cancel'), go));
        const back = el('div.modal-back.geo-back', { onclick: (e) => { if (e.target === back) close(); } }, el('div.modal', { role: 'dialog', 'aria-label': title }, form));
        document.body.append(back); document.addEventListener('keydown', onKey);
      }
      const banPerson = (p) => banBox({ type: 'person', ref: p.ref }, `Ban ${p.name === 'Guest' ? 'this guest' : p.name}`,
        p.kind === 'guest' ? 'This guest’s browser and every address it has been seen on are banned. They get a page saying so in place of the site.' : 'Their account, and every address it has been seen on, are banned — so is anybody else on those addresses. If they turn up on a new address, that one is banned too.');
      const banAddress = (a) => banBox({ type: 'address', id: a.id }, `Ban everybody on ${a.name || `Address ${a.id}`}`,
        'Everybody whose connection comes from this address is banned, signed in or not. If it is a shared network, like a school’s, that is everybody on it — and it can include you.');
      const banPlace = (p, whole) => banBox({ type: 'place', country: p.country, region: p.region, city: whole ? '' : p.city }, whole ? `Ban everybody in ${p.region}` : `Ban everybody in ${p.city}, ${p.region}`,
        `Everybody whose connection comes out in ${whole ? `the state of ${p.region}` : `${p.city}, ${p.region}`} gets a page saying the site is not available there. That includes people you did not mean, and it can include you.`);

      /* One person's history: where they turned up, newest first, and every place they have been seen in. */
      async function historyBox(p) {
        let h; try { h = await api.get(`/api/geo/history?ref=${p.ref}`); } catch (err) { return toast(err.message, 'bad'); }
        const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
        const onKey = (e) => { if (e.key === 'Escape') close(); };
        const back = el('div.modal-back.geo-back', { onclick: (e) => { if (e.target === back) close(); } }, el('div.modal.geo-hist', { role: 'dialog', 'aria-label': `Location history of ${h.name}` },
          el('h3', {}, `${h.name === 'Guest' ? 'This guest' : h.name}: location history`),
          el('h4', {}, 'Places'),
          el('ul.geo-list', {}, h.places.map((x) => el('li', {}, el('b', { text: where(x) }), el('span', { text: x.country && where(x) !== x.country ? ` · ${x.country}` : '' }), el('small', { text: `first seen ${when(x.firstAt)} · last seen ${when(x.lastAt)}` })))),
          el('h4', {}, 'Moves'),
          h.moves.length ? el('ul.geo-list', {}, h.moves.map((m) => el('li', {}, el('b', { text: where(m) }), el('small', { text: `${when(m.at)}${m.address ? ` · on ${m.address}` : ''}${m.from ? ` · came from ${m.from}` : ' · first time seen'}` }))))
            : el('p.hintline', { text: 'No moves written down yet. A line is added each time they turn up somewhere new.' }),
          el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: close }, 'Close'))));
        document.body.append(back); document.addEventListener('keydown', onKey);
      }
      let histFind = '';

      const draw = () => {
        if (!host.isConnected) { clearTimeout(timer); return; }
        clearTimeout(timer);
        const f = d.file || null;
        if (f && f.downloading) timer = setTimeout(reload, 2000);
        const status = f && f.downloading ? ['warn', 'Getting the location file…'] : d.on ? ['good', 'On'] : ['warn', f && !f.have ? 'Not set up' : 'Off'];
        const dis = !!(f && f.downloading);
        const get = f ? el('button.btn-primary', { type: 'button', disabled: dis, onclick: () => act(get, 'Starting…', () => api.post('/api/geo/download')) }, f.have ? 'Get the newest location file' : 'Set up: get the location file') : null;
        const sw = f && f.have ? el('button.btn', { type: 'button', disabled: dis, onclick: () => act(sw, 'Saving…', () => api.post('/api/geo/on', { on: !d.wanted })) }, d.wanted ? 'Switch off' : 'Switch on') : null;
        const wipe = can('geo.clear') && d.total ? el('button.btn.btn-danger', { type: 'button', onclick: async () => {
          if (!(await confirmBox({ title: 'Delete the list?', body: 'Every city and state collected so far is deleted. Bans stay as they are. If Locations is on, the list starts filling again as people visit.', confirmLabel: 'Delete the list', danger: true }))) return;
          act(wipe, 'Deleting…', () => api.del('/api/geo/records'));
        } }, 'Delete the list') : null;
        const drop = f && f.have ? el('button.btn.btn-danger', { type: 'button', disabled: dis, onclick: async () => {
          if (!(await confirmBox({ title: 'Remove the location file?', body: `Locations is switched off and the file (${mb(f.size)}) is deleted from the server. Bans on a city or state stop working without it. The list collected so far stays until you delete it.`, confirmLabel: 'Remove the file', danger: true }))) return;
          act(drop, 'Removing…', () => api.del('/api/geo/file'));
        } }, 'Remove the file') : null;
        const all = d.people || [];
        const q = find.trim().toLowerCase();
        const people = q ? all.filter((p) => `${p.name} ${p.kind === 'guest' ? 'guest' : p.kind === 'staff' ? 'staff' : 'account'} ${p.city} ${p.region} ${p.country} ${p.address}`.toLowerCase().includes(q)) : all;
        const search = el('input.geo-find', { type: 'search', value: find, placeholder: 'Find a name, city or state', 'aria-label': 'Find a name, city or state',
          oninput: (e) => { find = e.target.value; draw(); const n = host.querySelector('.geo-find'); if (n) { n.focus(); n.setSelectionRange(find.length, find.length); } } });
        const banPlaces = mayBan && can('geo.banplace');
        const banPeople = mayBan && can('geo.people');
        const B = d.bans || null;
        const banWhat = (b) => (b.kind === 'place' ? 'City or state' : b.address ? 'Address' : b.guest ? `Guest · ${b.addresses} address${b.addresses === 1 ? '' : 'es'}` : `Account · ${b.addresses} address${b.addresses === 1 ? '' : 'es'}`);
        fill(host,
          Staff.header('Locations', 'The city and state each visitor is roughly in, with their name, or Guest for somebody not signed in. People and places can be banned from here.',
            el('span.statustag', {}, el(`i.kdot.${status[0]}`), status[1])),
          el('div.view-body', {},
            el('section.panel', {}, el('div.panel-head', {}, el('h2', {}, 'How it works')), el('div.panel-body', {},
              el('ul.geo-facts', {},
                el('li', {}, 'When somebody opens the site, the server looks their IP address up in a location file kept on this server and writes down the answer: a city, a state and a country.'),
                el('li', {}, el('b', {}, 'The IP address itself is not kept and nobody can see one'), ', here or anywhere else. So that a ban can recognize an address, the server keeps a scrambled fingerprint of it that cannot be turned back into the address. Nothing is sent to another company.'),
                el('li', {}, 'A place from an IP address is approximate. Everybody on the school’s network shows where the school’s internet comes out, and a phone on mobile data can show a different town.'),
                el('li', {}, 'A place nobody has been seen in for 90 days is dropped from the list.')),
              f && f.error ? el('div.notice.bad', { text: f.error }) : null,
              f ? el('p.hintline', {}, f.downloading ? `Getting the location file… ${mb(f.downloaded)} so far. It is about 60 MB to fetch and takes about 130 MB on the server.`
                : f.have ? `Location file: ${mb(f.size)}${f.built ? `, made ${day(f.built)}` : ''}. A new one comes out each month; getting it keeps the cities accurate.`
                  : 'Locations is off until the location file is on the server. It is about 60 MB to fetch and takes about 130 MB of the server’s storage.') : null,
              get || sw || wipe || drop ? el('div.btnrow', {}, get, sw, wipe, drop) : null,
              el('p.geo-credit', {}, 'Location data: ', el('a', { href: 'https://db-ip.com', target: '_blank', rel: 'noopener noreferrer' }, 'IP Geolocation by DB-IP'), '.'))),
            B ? el('section.panel', { dataset: { part: 'geo-bans' } }, el('div.panel-head', {}, el('h2', {}, 'Bans'), el('span.geo-count', { text: B.active.length ? `${B.active.length} in force` : '' })),
              B.active.length ? el('div.table-scroll', {}, el('table.grid.cards', {},
                el('thead', {}, el('tr', {}, ['Who or where', 'Kind', 'Until', 'Reason', 'Banned by', ''].map((h) => el('th', { text: h })))),
                el('tbody', {}, B.active.map((b) => el('tr', {},
                  el('td', { dataset: { label: 'Who or where' } }, el('b', { text: b.label })),
                  el('td', { dataset: { label: 'Kind' }, text: banWhat(b) }),
                  el('td', { dataset: { label: 'Until' }, text: b.until ? when(b.until) : 'For good' }),
                  el('td', { dataset: { label: 'Reason' }, text: b.reason || '—' }),
                  el('td', { dataset: { label: 'Banned by' }, text: `${b.by || '—'} · ${ago(b.createdAt)}` }),
                  el('td.geo-acts', {}, can('geo.unban') ? (() => { const u = el('button.btn-sm', { type: 'button', onclick: () => act(u, 'Unbanning…', async () => { await api.post(`/api/geo/bans/${b.id}/lift`); toast('Unbanned.', 'good'); }) }, 'Unban'); return u; })() : null))))))
                : el('div.panel-body', {}, el('div.empty', { text: 'Nobody is banned.' })),
              B.exempt.length ? el('div.panel-body.geo-sub', {}, el('h3', {}, 'Never banned'),
                el('p.hintline', {}, 'Let back in from the server console with unbanip. No ban holds these people, not even one on their city or state.'),
                B.exempt.map((x) => el('div.geo-line', {}, el('span', {}, el('b', { text: x.label }), ` · ${ago(x.at)}`),
                  can('geo.unban') ? (() => { const u = el('button.btn-sm', { type: 'button', onclick: () => act(u, 'Saving…', () => api.post('/api/geo/exempt/drop', { key: x.key })) }, 'Allow bans again'); return u; })() : null))) : null,
              B.past.length ? el('details.geo-past', {}, el('summary', {}, `Bans that are over (${B.past.length})`),
                el('ul', {}, B.past.map((b) => el('li', { text: `${b.label} — banned by ${b.by || 'staff'} ${ago(b.createdAt)}; ${b.liftedAt ? `unbanned by ${b.liftedBy || 'staff'} ${ago(b.liftedAt)}` : `ran out ${ago(b.until)}`}${b.reason ? ` — ${b.reason}` : ''}` })))) : null,
              el('p.hintline.geo-more', {}, 'Banned yourself by mistake? On the server console type  ', el('code', {}, 'unbanip yourusername'), '  (or your email).')) : null,
            d.places ? el('section.panel', {}, el('div.panel-head', {}, el('h2', {}, 'Where people are'), el('span.geo-count', { text: d.places.length ? `${d.total} ${d.total === 1 ? 'person' : 'people'} in ${d.places.length} ${d.places.length === 1 ? 'place' : 'places'}` : '' })),
              d.places.length ? el('div.table-scroll', {}, el('table.grid.cards', {},
                el('thead', {}, el('tr', {}, ['City', 'State', 'Country', 'People', 'Accounts', 'Guests', banPlaces ? '' : null].filter((h) => h !== null).map((h) => el('th', { text: h })))),
                el('tbody', {}, d.places.map((p) => el('tr', {},
                  el('td', { dataset: { label: 'City' } }, el('b', { text: p.city || 'Unknown' })), el('td', { dataset: { label: 'State' }, text: p.region || '—' }), el('td', { dataset: { label: 'Country' }, text: p.country || '—' }),
                  el('td', { dataset: { label: 'People' }, text: String(p.people) }), el('td', { dataset: { label: 'Accounts' }, text: String(p.accounts) }), el('td', { dataset: { label: 'Guests' }, text: String(p.guests) }),
                  banPlaces ? el('td.geo-acts', {}, p.region ? [p.city ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => banPlace(p, false) }, 'Ban city') : null, el('button.btn-sm.btn-danger', { type: 'button', onclick: () => banPlace(p, true) }, 'Ban state')] : null) : null)))))
                : el('div.panel-body', {}, el('div.empty', { text: d.on ? 'Nobody has been placed yet. People appear here as they visit.' : 'Nothing collected yet.' }))) : null,
            d.people ? el('section.panel', {}, el('div.panel-head', {}, el('h2', {}, 'People'), all.length ? search : null),
              people.length ? el('div.table-scroll', {}, el('table.grid.cards', {},
                el('thead', {}, el('tr', {}, ['Name', 'Signed in as', 'Address', 'City', 'State', 'Country', 'Last seen there', ''].map((h) => el('th', { text: h })))),
                el('tbody', {}, people.map((p) => el('tr', {},
                  el('td', { dataset: { label: 'Name' } }, el('b', { text: p.name })),
                  el('td', { dataset: { label: 'Signed in as' }, text: p.kind === 'staff' ? 'Staff' : p.kind === 'student' ? 'Account' : 'Guest' }),
                  el('td', { dataset: { label: 'Address' }, text: p.address || '—' }),
                  el('td', { dataset: { label: 'City' }, text: p.city || 'Unknown' }), el('td', { dataset: { label: 'State' }, text: p.region || '—' }), el('td', { dataset: { label: 'Country' }, text: p.country || '—' }),
                  el('td', { dataset: { label: 'Last seen there' }, title: where(p), text: ago(p.lastAt) }),
                  el('td.geo-acts', {}, el('button.btn-sm', { type: 'button', onclick: () => historyBox(p) }, 'History'), banPeople && !(p.kind === 'staff' && !can('geo.banstaff')) ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => banPerson(p) }, 'Ban') : null))))))
                : el('div.panel-body', {}, el('div.empty', { text: all.length ? 'Nobody matches that.' : 'Nobody yet.' })),
              d.total > all.length ? el('p.hintline.geo-more', { text: `Showing the ${all.length} seen most recently, of ${d.total}.` }) : null) : null,
            d.addresses ? el('section.panel', { dataset: { part: 'geo-addresses' } }, el('div.panel-head', {}, el('h2', {}, 'Addresses'), el('span.geo-count', { text: d.addresses.length ? `${d.addresses.length} seen` : '' })),
              el('div.panel-body.geo-sub0', {}, el('p.hintline', {}, 'Each address a visitor has come from, without the address: it is only a number here until you give it a name, like “School Wi-Fi” or “Library”. The name then shows beside people and in the history.')),
              d.addresses.length ? el('div.table-scroll', {}, el('table.grid.cards', {},
                el('thead', {}, el('tr', {}, ['Address', 'Name', 'Where', 'Used by', 'Last seen', ''].map((h) => el('th', { text: h })))),
                el('tbody', {}, d.addresses.map((a) => {
                  const input = el('input.geo-nameinput', { type: 'text', maxlength: 40, value: a.name, placeholder: 'Give it a name', 'aria-label': `Name for address ${a.id}`, autocomplete: 'off', disabled: !can('geo.names') });
                  const save = async () => {
                    const v = input.value.replace(/\s+/g, ' ').trim();
                    if (v === a.name) return;
                    try { await api.put(`/api/geo/addresses/${a.id}`, { name: v }); toast(v ? 'Named.' : 'Name removed.', 'good'); await reload(); } catch (err) { toast(err.message, 'bad'); input.value = a.name; }
                  };
                  input.addEventListener('change', save);
                  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
                  const used = [a.accounts ? (a.who ? a.who.join(', ') + (a.accounts > a.who.length ? ` and ${a.accounts - a.who.length} more` : '') : `${a.accounts} account${a.accounts === 1 ? '' : 's'}`) : null, a.guests ? `${a.guests} guest${a.guests === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ') || '—';
                  return el('tr', {},
                    el('td', { dataset: { label: 'Address' } }, el('b', { text: `Address ${a.id}` })),
                    el('td', { dataset: { label: 'Name' } }, input),
                    el('td', { dataset: { label: 'Where' }, text: where(a) }),
                    el('td', { dataset: { label: 'Used by' }, text: used }),
                    el('td', { dataset: { label: 'Last seen' }, text: ago(a.lastAt) }),
                    el('td.geo-acts', {}, banPlaces ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => banAddress(a) }, 'Ban') : null));
                }))))
                : el('div.panel-body', {}, el('div.empty', { text: 'No addresses yet. They appear as people visit.' }))) : null,
            d.locations ? el('section.panel', { dataset: { part: 'geo-locations' } }, el('div.panel-head', {}, el('h2', {}, 'All locations'), el('span.geo-count', { text: d.locations.length ? `${d.locations.length} ${d.locations.length === 1 ? 'place' : 'places'} in the last 90 days` : '' })),
              d.locations.length ? el('div.table-scroll', {}, el('table.grid.cards', {},
                el('thead', {}, el('tr', {}, ['City', 'State', 'Country', 'People ever', 'Accounts', 'Guests', 'First seen', 'Last seen'].map((h) => el('th', { text: h })))),
                el('tbody', {}, d.locations.map((p) => el('tr', {},
                  el('td', { dataset: { label: 'City' } }, el('b', { text: p.city || 'Unknown' })), el('td', { dataset: { label: 'State' }, text: p.region || '—' }), el('td', { dataset: { label: 'Country' }, text: p.country || '—' }),
                  el('td', { dataset: { label: 'People ever' }, text: String(p.people) }), el('td', { dataset: { label: 'Accounts' }, text: String(p.accounts) }), el('td', { dataset: { label: 'Guests' }, text: String(p.guests) }),
                  el('td', { dataset: { label: 'First seen' }, text: when(p.firstAt) }), el('td', { dataset: { label: 'Last seen' }, text: ago(p.lastAt) }))))))
                : el('div.panel-body', {}, el('div.empty', { text: 'No locations yet.' }))) : null,
            d.history ? (() => {
              const hq = histFind.trim().toLowerCase();
              const rows = hq ? d.history.filter((m) => `${m.name} ${m.kind === 'guest' ? 'guest' : m.kind === 'staff' ? 'staff' : 'account'} ${m.city} ${m.region} ${m.country} ${m.from} ${m.address}`.toLowerCase().includes(hq)) : d.history;
              const hs = el('input.geo-find.geo-hfind', { type: 'search', value: histFind, placeholder: 'Find a name or place', 'aria-label': 'Find a name or place in the history',
                oninput: (e) => { histFind = e.target.value; draw(); const n = host.querySelector('.geo-hfind'); if (n) { n.focus(); n.setSelectionRange(histFind.length, histFind.length); } } });
              return el('section.panel', { dataset: { part: 'geo-history' } }, el('div.panel-head', {}, el('h2', {}, 'History'), d.history.length ? hs : null),
                rows.length ? el('div.table-scroll', {}, el('table.grid.cards', {},
                  el('thead', {}, el('tr', {}, ['When', 'Name', 'Signed in as', 'Address', 'Turned up in', 'Came from'].map((h) => el('th', { text: h })))),
                  el('tbody', {}, rows.map((m) => el('tr', {},
                    el('td', { dataset: { label: 'When' }, title: ago(m.at), text: when(m.at) }),
                    el('td', { dataset: { label: 'Name' } }, el('b', { text: m.name })),
                    el('td', { dataset: { label: 'Signed in as' }, text: m.kind === 'staff' ? 'Staff' : m.kind === 'student' ? 'Account' : 'Guest' }),
                    el('td', { dataset: { label: 'Address' }, text: m.address || '—' }),
                    el('td', { dataset: { label: 'Turned up in' }, text: [where(m), m.country && where(m) !== m.country ? m.country : ''].filter(Boolean).join(' · ') }),
                    el('td', { dataset: { label: 'Came from' }, text: m.from || 'First time seen' }))))))
                  : el('div.panel-body', {}, el('div.empty', { text: d.history.length ? 'Nothing matches that.' : 'Nothing yet. A line is added each time somebody turns up in a place for the first time, or in a different place from last time.' })),
                el('p.hintline.geo-more', { text: d.historyTotal > d.history.length ? `Showing the newest ${d.history.length} of ${d.historyTotal}. History is kept for 90 days.` : 'History is kept for 90 days. Press History on a person above for theirs alone.' }));
            })() : null));
      };
      draw();
    },
  });
})();
