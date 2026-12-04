/* Staff -> UI Versions.

   The look of the site (its pages, styles and page scripts) moved on its own,
   and tried out as a beta before everybody gets it. See src/ui.js.

     Download   the beta UI or the current UI of this copy, as a .pshui file
     Upload     a .pshui file: a beta file becomes this site's beta, a current
                file becomes what everybody sees
     Beta       who is in it (invite, kick), switch yourself in and out, make
                it the current UI, or remove it */
(() => {
  const { el, fill, api, ApiError, toast, confirmBox, whenFull, ago } = window.UI;
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const when = (iso) => `${whenFull(iso)} (${ago(iso)})`;
  const kv = (rows) => el('div.kv.srv-kv', {}, rows.filter(Boolean).map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', {}, v))));

  async function failure(res) {
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    return new ApiError((data && data.error) || `The server answered ${res.status}.`, res.status, data && data.field);
  }

  Staff.register({
    id: 'ui', label: 'UI Versions', group: 'Owner', ownerOnly: true,
    async render(host) {
      let st = await api.get('/api/admin/ui');
      const owner = !!(Staff.me && Staff.me.isOwner);
      const body = el('div.view-body');

      /* Your password, checked on its own; the answer is a pass good for one go. Null = they backed out. */
      async function pass(title, text, saveLabel, danger) {
        if (st.needsPassword === false) return (await confirmBox({ title, body: text, confirmLabel: saveLabel, danger })) ? '' : null;
        let got = null;
        const out = await Staff.dialog({
          title, body: `${text} Type your password to go ahead.`, saveLabel, danger,
          fields: [el('label.field', {}, el('span', {}, 'Your password'),
            el('input', { type: 'password', name: 'password', autocomplete: 'current-password', maxlength: 200, required: true }))],
          onSave: async (form) => { got = (await api.post('/api/admin/updates/pass', { password: form.password.value })).pass; return true; },
        });
        return out ? got : null;
      }

      async function download(kind, btn) {
        btn.disabled = true;
        try {
          const res = await fetch(`/api/admin/ui/download?kind=${kind}`, { credentials: 'same-origin' });
          if (!res.ok) throw await failure(res);
          const name = (/filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '') || [])[1] || `psh-ui-${kind}.pshui`;
          const url = URL.createObjectURL(await res.blob());
          const a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
          toast(`Downloaded ${name}. Upload it on the website under Staff, UI Versions.`, 'good');
        } catch (err) { toast(err.message, 'bad'); }
        btn.disabled = false;
      }

      /* Uploading starts with the number. A UI can change the first number of the version (2.x.x) and only that one. */
      let asVersion = '';
      async function startUpload() {
        let typed = null;
        const cur = st.version.parts;
        const input = el('input', { type: 'number', name: 'first', min: 0, max: 9999, step: 1, value: cur[0] + 1, inputmode: 'numeric', required: true });
        const shows = el('p.uplead.ver-preview');
        const say = () => { const n = Number(input.value); shows.textContent = input.value === '' || !Number.isInteger(n) ? '' : `${cur.join('.')} becomes ${n}.0.0.`; };
        input.oninput = say; say();
        const out = await Staff.dialog({
          title: 'What UI version is this?',
          body: `The version is three numbers, now ${cur.join('.')}. Type the first number for this UI. The second and third numbers go back to 0; they belong to code updates and are chosen on the Updates page.`,
          saveLabel: 'Next',
          fields: [el('label.field', {}, el('span', {}, 'First number'), input), shows],
          onSave: async (form) => { typed = form.first.value.trim(); return true; },
        });
        if (!out || typed === null) return;
        asVersion = typed;
        picker.value = ''; picker.click();
      }

      const picker = el('input', { type: 'file', accept: '.pshui', hidden: true, tabindex: '-1', 'aria-hidden': 'true', onchange: () => { if (picker.files && picker.files[0]) install(picker.files[0]); } });
      async function install(file) {
        if (!/\.pshui$/i.test(file.name)) { picker.value = ''; return toast(/\.pshupdate$/i.test(file.name) ? 'That is an update file (code). Install it under Updates.' : 'That is not a UI file. UI files end in .pshui.', 'bad'); }
        /* Which of the two it is, read here from the file so the question can say what will happen. */
        let kind = '';
        try { kind = JSON.parse(await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text()).kind; } catch { /* the server will say what is wrong with it */ }
        const p = await pass(kind === 'beta' ? 'Install this beta UI?' : kind === 'current' ? 'Install this as the current UI?' : 'Install this UI file?',
          (kind === 'beta' ? 'It replaces the beta UI on this site. Only the owner and the people in the beta see it, and only in beta mode. Everybody else sees no change.'
            : 'It replaces the look of this site for everybody, straight away. The files it replaces are set aside on the server first.'),
          kind === 'beta' ? 'Install beta UI' : 'Install for everybody', kind !== 'beta');
        picker.value = '';
        if (p === null) return;
        try {
          const res = await fetch('/api/admin/ui/install', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-install-pass': p, 'x-ui-version': encodeURIComponent(asVersion) }, body: file });
          if (!res.ok) throw await failure(res);
          st = { ...st, ...(await res.json()) };
          const r = st.result;
          toast(r.kind === 'beta' ? `Beta UI installed as UI version ${r.version}: ${count(r.files, 'file')}. Switch to beta mode to see it.` : `Current UI installed as UI version ${r.version}: ${count(r.written, 'file')} changed. Open pages pick it up when reloaded.`, 'good');
          paint();
        } catch (err) { toast(err.message, 'bad'); }
      }

      async function act(path, title, text, label, done) {
        const p = await pass(title, text, label, true);
        if (p === null) return;
        try {
          const res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-install-pass': p }, body: '{}' });
          if (!res.ok) throw await failure(res);
          st = { ...st, ...(await res.json()) };
          toast(done(st.result), 'good'); paint();
        } catch (err) { toast(err.message, 'bad'); }
      }

      async function setPerson(person, invited, btn) {
        btn.disabled = true;
        try { st.people = (await api.post('/api/admin/ui/people', { staffId: person.id, invited })).people; toast(invited ? `${person.name} can now switch to the beta UI.` : `${person.name} is out of the beta and back on the current UI.`, 'good'); paint(); }
        catch (err) { toast(err.message, 'bad'); btn.disabled = false; }
      }

      function paint() {
        const beta = st.beta, has = beta.files > 0, inBeta = st.mode === 'beta';
        const bi = beta.installed, ci = st.current.installed;
        const inside = st.people.filter((p) => p.invited), outside = st.people.filter((p) => !p.invited && !p.disabled);
        fill(body,
          picker,
          Staff.panel('Your view',
            el('div.upbox', {},
              el('div.uprow.sb-state', {}, el('span.k', {}, 'You are looking at the'), el(`span.pill.${inBeta ? 'warn' : 'good'}`, { text: inBeta ? 'Beta UI' : 'Current UI' }),
                inBeta ? el('a.btn.btn-sm', { href: '/ui/current' }, 'Switch to current UI') : el('a.btn.btn-sm.btn-primary', { href: '/ui/beta' }, 'Switch to beta UI')),
              el('p.uplead', {}, has
                ? 'Switching only changes what this browser shows you. To switch from any page, open the menu under your name (top right) and press Switch to current UI or Switch to beta UI.'
                : 'There is no beta UI on this site yet, so beta mode looks the same as the current UI until one is installed.'))),

          Staff.panel('Beta UI',
            el('div.upbox', {},
              el('p.uplead', {}, 'A new look being tried before everybody gets it. Only the owner and the people let in below can see it, and only after switching to beta mode.'),
              kv([['On this site', has ? `${count(beta.files, 'file')} changed from the current UI` : 'None installed'],
                bi ? ['Installed', `${when(bi.at)} by ${bi.by}`] : null,
                st.betaVersion && has ? ['UI version', `${st.betaVersion.parts.join('.')} beta`] : null,
                bi ? ['File', el('code', { text: bi.id })] : null]),
              el('div.uprow', {},
                el('button.btn-primary', { type: 'button', disabled: !has, onclick: (e) => download('beta', e.currentTarget) }, 'Download beta UI'),
                el('button', { type: 'button', onclick: startUpload }, 'Upload UI file'),
                owner ? el('button', { type: 'button', disabled: !has, onclick: () => act('/api/admin/ui/promote', 'Make the beta the current UI?', 'Everybody gets the beta’s look straight away, and the beta is then empty. The files it replaces are set aside on the server first.', 'Make it current', (r) => `The beta is now the current UI: ${count(r.written, 'file')} changed.`) }, 'Make the beta the current UI') : null,
                owner ? el('button.btn-danger', { type: 'button', disabled: !has, onclick: () => act('/api/admin/ui/clear', 'Remove the beta UI?', 'The beta’s files are deleted from this site. People in beta mode simply see the current UI. The current UI is not touched.', 'Remove the beta', (r) => `Beta UI removed (${count(r.files, 'file')}).`) }, 'Remove the beta UI') : null),
              has ? el('details.upfiles', {}, el('summary', {}, `Files in the beta (${beta.files})`), el('ul', {}, beta.list.map((p) => el('li', { text: p })))) : null)),

          Staff.panel('Current UI',
            el('div.upbox', {},
              st.release ? el('div.upalert', { role: 'status' },
                el('strong', {}, 'A UI release is ready for the website'),
                el('p', {}, `Made ${when(st.release.at)}. Press Download current UI, upload the file on the website, then press Updated here.`)) : null,
              el('p.uplead', {}, 'What everybody sees. Download it from the copy where the look is made and upload the file on the website to replace the website’s look for everybody. A UI file never carries server code, so it never needs a restart.'),
              kv([['UI version', `${st.version.version}${st.version.at ? ` (${st.version.at})` : ''}. Everybody can see it at the foot of the menu and on the countdown. A UI release adds one to the first number.`], ['On this site', count(st.current.files, 'file')],
                ci ? [ci.fromBeta ? 'Last changed' : 'Last installed', `${when(ci.at)} by ${ci.by}${ci.fromBeta ? ' (the beta was made current)' : ''}`] : null]),
              el('div.uprow', {},
                el(`button${st.release ? '.btn-primary.ui-lit' : ''}`, { type: 'button', onclick: (e) => download('current', e.currentTarget) }, 'Download current UI'),
                st.release ? el('button', { type: 'button', onclick: async (e) => {
                  e.currentTarget.disabled = true;
                  try { st = { ...st, ...(await api.post('/api/admin/ui/released', {})) }; toast('Marked as updated.', 'good'); paint(); Staff.refreshOverview && Staff.refreshOverview(); } catch (err) { toast(err.message, 'bad'); }
                } }, 'Updated') : null,
                el('button', { type: 'button', onclick: startUpload }, 'Upload UI file')))),

          Staff.panel(`People in the beta (${inside.length + 1})`,
            el('div.upbox', {},
              el('p.uplead', {}, 'The owner is always in. Invite somebody and they get a “Switch to beta UI” line in their menu (top right). Kick them and they are back on the current UI at once. A role with the “See the beta UI” permission is in without being invited.'),
              el('div.table-scroll', {}, el('table.grid.ui-people', {},
                el('thead', {}, el('tr', {}, el('th', {}, 'Person'), el('th', {}, 'Beta'), el('th', {}, ''))),
                el('tbody', {},
                  el('tr', {}, el('td', {}, 'Owner'), el('td', {}, el('span.pill.good', {}, 'Always in')), el('td')),
                  inside.map((p) => el('tr', {}, el('td', { text: p.name }), el('td', {}, el('span.pill.good', {}, 'Invited')),
                    el('td.acts', {}, el('button.btn-sm.btn-danger', { type: 'button', onclick: (e) => setPerson(p, false, e.currentTarget) }, 'Kick from beta')))),
                  outside.map((p) => el('tr', {}, el('td', { text: p.name }), el('td', {}, el('span.pill', {}, 'Not in')),
                    el('td.acts', {}, el('button.btn-sm', { type: 'button', onclick: (e) => setPerson(p, true, e.currentTarget) }, 'Invite to beta'))))))),
              !st.people.length ? el('p.uplead', {}, 'There is nobody else on staff to invite yet.') : null)),

          st.history.length ? Staff.panel('History',
            el('div.table-scroll', {}, el('table.grid', {},
              el('thead', {}, el('tr', {}, el('th', {}, 'When'), el('th', {}, 'What'), el('th', {}, 'By'), el('th', {}, 'Files'))),
              el('tbody', {}, st.history.map((h) => el('tr', {}, el('td', { text: whenFull(h.at) }), el('td', { text: h.what }), el('td', { text: h.by || '' }), el('td', { text: String(h.files == null ? '' : h.files) }))))))) : null,
        );
      }

      fill(host, Staff.header('UI Versions', 'Download and install the look of the site, and try a new one as a beta first.'), body);
      paint();
    },
  });
})();
