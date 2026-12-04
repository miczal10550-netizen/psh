/* Staff -> Updates (owner only).

   Two halves on one screen, because the same code runs in two places:
     "Install an update"      used on the website: pick the file, it goes in.
     "Update for the website" used on the copy where the code is edited:
                              download the file, then press Updated once the
                              website has it, so it is never offered twice. */
(() => {
  const { el, fill, api, ApiError, toast, confirmBox, whenFull, ago } = window.UI;

  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const when = (iso) => `${whenFull(iso)} (${ago(iso)})`;

  const fileList = (title, paths) => (paths.length
    ? el('details.upfiles', {}, el('summary', {}, title), el('ul', {}, paths.map((p) => el('li', { text: p }))))
    : null);

  const restartBox = (kind) => el('div.upalert', { role: 'status' },
    el('strong', {}, kind === 'install' ? 'Run npm install, then restart the server' : 'The server is loading the update'),
    el('p', {}, kind === 'install'
      ? 'The last update changed which packages the site needs. In the host’s console run “npm install”, then restart the server. Until then the site keeps running the old code.'
      : 'The last update changed the server’s own code. The server checks new code and restarts itself within a few seconds; if this box is still here after a minute, the new code did not pass its check (the host’s console says why) or you can press Restart now.'));

  /* Reads the answer by hand: one call sends a file, the other receives one. */
  async function failure(res) {
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    return new ApiError((data && data.error) || `The server answered ${res.status}.`, res.status, data && data.field);
  }

  Staff.register({
    id: 'updates', label: 'Updates', group: 'Owner', ownerOnly: true,
    async render(host) {
      let status = await api.get('/api/admin/updates');
      let lastResult = null;
      const body = el('div.view-body');

      /* ------------------------------ install ------------------------------ */
      /* One button. Pressing it opens the file chooser; choosing a file goes
         straight on to the "install this?" question. The browser's own
         file box is still what does the choosing -- it is just not shown. */
      const picker = el('input', { type: 'file', accept: '.pshupdate', hidden: true, tabindex: '-1', 'aria-hidden': 'true',
        onchange: () => { if (picker.files && picker.files[0]) install(); } });
      /* Installing starts with the version: which numbers this update changes.
         The first number belongs to the look (UI Versions) and is not offered. */
      let numbers = null;
      async function startInstall() {
        let cur = [1, 0, 0];
        try { cur = (await api.get('/api/ui/version')).parts || cur; } catch { /* a server from before versions: 1.0.0 */ }
        const num = (name, value) => el('input', { type: 'number', name, min: 0, max: 9999, step: 1, value, inputmode: 'numeric', required: true });
        const second = num('second', cur[1] + 1), third = num('third', cur[2] + 1);
        const pick = (value, label, checked) => el('label.check', {}, el('input', { type: 'radio', name: 'which', value, checked, onchange: sync }), el('span', {}, label));
        const secondRow = el('label.field', {}, el('span', {}, 'Second number'), second);
        const shows = el('p.uplead.ver-preview');
        function sync() {
          const both = form().which.value === 'both';
          secondRow.hidden = !both; second.disabled = !both;
          if (both && third.dataset.touched !== '1') third.value = 0;
          if (!both && third.dataset.touched !== '1') third.value = cur[2] + 1;
          const a = both ? second.value : cur[1], b = third.value;
          shows.textContent = `${cur.join('.')} becomes ${cur[0]}.${a === '' ? '?' : a}.${b === '' ? '?' : b}.`;
        }
        const holder = el('div.ver-pick', {},
          pick('third', 'Change the third number', true),
          pick('both', 'Change the second and third numbers', false),
          secondRow, el('label.field', {}, el('span', {}, 'Third number'), third), shows);
        const form = () => holder.closest('form');
        second.oninput = sync; third.oninput = () => { third.dataset.touched = '1'; sync(); };
        let chosen = null;
        const opened = Staff.dialog({
          title: 'What version is this update?',
          body: `The site is on version ${cur.join('.')}. Choose which numbers this update changes, and what they become. The first number only changes when a new UI is installed.`,
          saveLabel: 'Next',
          fields: [holder],
          onSave: async (f) => { chosen = f.which.value === 'both' ? { second: Number(second.value), third: Number(third.value) } : { third: Number(third.value) }; return true; },
        });
        setTimeout(sync, 0);
        if (!(await opened) || !chosen) return;
        numbers = chosen;
        picker.value = ''; picker.click();
      }
      const installBtn = el('button.btn-primary.upload-btn', { type: 'button', onclick: startInstall }, Icon('upload'), el('span', {}, 'Upload update'));

      async function install() {
        const file = picker.files && picker.files[0];
        if (!file) return;
        if (!/\.pshupdate$/i.test(file.name)) { picker.value = ''; return toast('That is not an update file. Update files end in .pshupdate.', 'bad'); }
        /* The password is the one you sign in with. It is checked first, on
           its own; only then is the file sent. Somebody with no account
           password (signed in the old way) is asked to confirm and no more. */
        const ask = status.needsPassword !== false;
        /* What is new in this file that can start as Coming soon: read from the
           file here in the browser (catalog/features.json inside it), less what
           this site has already been offered. Nothing ticked = everything simply arrives. */
        let fresh = [];
        try {
          const text = await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
          const doc = JSON.parse(text);
          const entry = (doc.files || []).find((f) => f.path === 'catalog/features.json');
          if (entry) {
            const cat = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(entry.data), (c) => c.charCodeAt(0))));
            let known = [];
            try { known = (await api.get('/api/admin/catalog')).known || []; } catch { /* a site from before this: everything is new to it */ }
            fresh = (cat.entries || []).filter((e) => e && e.id && Array.isArray(e.parts) && !known.includes(e.id));
          }
        } catch { /* a browser that cannot open the file here: no checklist, the update installs as before */ }
        const hold = new Map();   // id -> { look, soon }
        const KIND = { feature: 'Feature', button: 'Button', page: 'Page' };
        const checklist = fresh.length ? el('div.field', {},
          el('span', {}, `New in this update — tick what should start as Coming soon`),
          el('small.hint', {}, 'Unticked ones are simply added and work straight away. You can change any of them later in New features, where Preview shows each one.'),
          el('div.nf-check', {}, fresh.map((e) => {
            const opts = el('div.nf-opts', { hidden: true });
            const look = el('select', { 'aria-label': 'How Coming soon looks' }, (Staff.catalogLooks || [['auto', 'Suggested'], ['badge', 'Small badge'], ['tag', 'Corner tag'], ['cover', 'Cover']]).map(([k, label]) => el('option', { value: k }, label)));
            const words = el('input', { type: 'text', maxlength: 40, value: 'Coming soon', 'aria-label': 'Words to show' });
            const sync = () => { if (box.checked) hold.set(e.id, { id: e.id, state: 'soon', look: look.value, soon: words.value.trim() || 'Coming soon' }); else hold.delete(e.id); opts.hidden = !box.checked; };
            look.onchange = sync; words.oninput = sync;
            fill(opts, el('label.field', {}, el('span', {}, 'Look'), look), el('label.field', {}, el('span', {}, 'Words'), words));
            const box = el('input', { type: 'checkbox', onchange: sync });
            return el('div.nf-item', {},
              el('label', {}, box, el('span', {}, el('b', { text: `${e.name} · ${KIND[e.kind] || 'Feature'}` }), el('small', { text: e.about || '' }),
                el('small', { text: `Covers: ${e.parts.map((p) => p.name).filter(Boolean).join('; ')}` }))),
              opts);
          }))) : null;
        const out = await Staff.dialog({
          title: 'Install this update?',
          body: `${file.name} will replace parts of this site’s code. The files it replaces are set aside first.${ask ? ' Type the password you sign in with to go ahead.' : ''}`,
          saveLabel: 'Install',
          fields: [checklist, ask ? el('label.field', { 'data-field': 'password' }, el('span', {}, 'The password you sign in with'),
            el('input', { type: 'password', name: 'password', autocomplete: 'current-password', maxlength: 200, required: true }),
            el('small.hint', {}, 'Your account password: the same one as on the sign-in page. There are no staff ID passwords any more.')) : null].filter(Boolean),
          wide: !!checklist,
          onSave: async (form) => {
            const typed = ask ? form.elements.password.value : '';
            let pass = '';
            try { pass = (await api.post('/api/admin/updates/pass', { password: typed })).pass; }
            catch (err) { if (err.status !== 404) throw err; }   // a server from before passes: the header below still works there
            let res;
            try {
              res = await fetch('/api/admin/updates/install', {
                method: 'POST', credentials: 'same-origin', body: file,
                headers: { 'content-type': 'application/octet-stream', 'x-version-numbers': encodeURIComponent(JSON.stringify(numbers)), 'x-hold': encodeURIComponent(JSON.stringify(Array.from(hold.values()))), ...(pass ? { 'x-install-pass': pass } : { 'x-confirm-password': encodeURIComponent(typed) }) },
              });
            } catch { throw new ApiError('Could not reach the server. Check your connection.', 0); }
            if (!res.ok) throw await failure(res);
            return res.json();
          },
        });
        if (!out) return;
        status = out.status;
        lastResult = out.result;
        picker.value = '';
        const r = out.result;
        if (r.versionError) toast(`The update is in, but the version was not changed: ${r.versionError}`, 'bad');
        else if (r.version) toast(`The site is now version ${r.version}.`, 'good');
        toast(r.install ? 'Installed. Run npm install, then restart the server.'
          : r.restart ? 'Installed. The server checks the new code and restarts itself in a few seconds.'
          : (r.written.length + r.removed.length) ? 'Installed. No restart needed.' : 'This site already had everything in that file.', 'good');
        paint();
      }

      /* ------------------------------ download ----------------------------- */
      async function download(button) {
        await Staff.busy(button, 'Making the file…', async () => {
          try {
            const res = await fetch('/api/admin/updates/download', { credentials: 'same-origin' });
            if (!res.ok) throw await failure(res);
            const name = (/filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '') || [])[1] || 'psh-bell.pshupdate';
            const url = URL.createObjectURL(await res.blob());
            const a = el('a', { href: url, download: name });
            document.body.append(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            status = await api.get('/api/admin/updates');
            paint();
          } catch (err) { toast(err.message, 'bad'); }
        });
      }

      /* The whole code as a zip: the way round a website that cannot take an
         update file. It is put there by hand in the host's file manager. */
      async function downloadZip(button) {
        await Staff.busy(button, 'Making the zip…', async () => {
          try {
            const res = await fetch('/api/admin/updates/zip', { credentials: 'same-origin' });
            if (!res.ok) throw await failure(res);
            const name = (/filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '') || [])[1] || 'psh-bell-code.zip';
            const url = URL.createObjectURL(await res.blob());
            const a = el('a', { href: url, download: name });
            document.body.append(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            status = await api.get('/api/admin/updates');
            paint();
          } catch (err) { toast(err.message, 'bad'); }
        });
      }

      async function confirmDone(d) {
        const yes = await confirmBox({
          title: 'Is this update on the website now?',
          body: 'Press this only after you installed that file on the website. From then on it counts as done, and the next update file will only hold what changed after it.',
          confirmLabel: 'Yes, it is installed',
        });
        if (!yes) return;
        try {
          status = await api.post('/api/admin/updates/confirm', { id: d.id });
          toast('Marked as installed.', 'good');
          paint();
        } catch (err) { toast(err.message, 'bad'); }
      }

      function paint() {
        const p = status.pending;
        const total = p.changed.length + p.deleted.length;
        const waiting = status.downloads;
        const parts = [];

        if (status.restart) {
          const box = restartBox(status.restart);
          if (status.restart === 'restart') {
            box.append(el('div.uprow', {}, el('button.btn-primary', { type: 'button', onclick: async (e) => {
              if (await Staff.restartServer(e.target)) { status = await api.get('/api/admin/updates'); lastResult = null; paint(); }
            } }, 'Restart now')));
          }
          parts.push(box);
        }

        /* Install */
        const r = lastResult;
        parts.push(Staff.panel('Install an update on this site',
          el('div.upbox', {},
            el('p.uplead', {}, 'Use this on the website. Press Upload update and choose the .pshupdate file you downloaded from the copy where the code is edited. The database, passwords and everything staff have typed in are never touched.'),
            el('div.uprow', {}, picker, installBtn),
            r ? el('div.upresult', {},
              el('strong', {}, (r.written.length + r.removed.length)
                ? `Installed: ${count(r.written.length, 'file')} written${r.removed.length ? `, ${r.removed.length} removed` : ''}.`
                : 'Nothing to do: this site already had everything in that file.'),
              el('p', {}, r.install ? 'Next: run npm install, then restart the server.'
                : r.restart ? 'Nothing more to do: the server checks the new code and restarts itself within a few seconds. If it does not, press Restart now.'
                : 'No restart needed. Open pages refresh themselves within half a minute.'),
              r.off.length ? el('p.upwarn', {}, `${count(r.off.length, 'file')} on this site still differ from what the update expects. Upload a full copy of the code if something looks wrong.`) : null,
              fileList('Files written', r.written),
              fileList('Files removed', r.removed),
              fileList('Files that still differ', r.off),
            ) : null,
          )));

        /* Download */
        const lead = p.full
          ? 'No update has been confirmed from this copy yet, so the file holds all of the code.'
          : `Last confirmed update: ${when(p.baselineAt)}.`;
        parts.push(Staff.panel('Update for the website',
          el('div.upbox', {},
            el('p.uplead', {}, 'Use this on the copy where the code is edited. Download the file, install it on the website, then come back and press Updated.'),
            total
              ? el('div.upready', {},
                  el('strong', {}, `${count(total, 'file')} changed.`),
                  el('span', {}, ` ${lead} `),
                  el('span.uptag', {}, p.restart ? 'The website will need a restart' : 'No restart needed'))
              : el('div.upready.none', {}, el('strong', {}, 'Nothing new.'), el('span', {}, ` ${lead}`)),
            p.notes.length ? el('ul.upnotes', {}, p.notes.map((n) => el('li', { text: n.text }))) : null,
            fileList('Changed files', p.changed),
            fileList('Files to delete', p.deleted),
            el('div.uprow', {},
              el('button.btn-primary', { type: 'button', disabled: !total, onclick: (e) => download(e.target) }, 'Download update file')),
            el('details.upfiles.upzip', {},
              el('summary', {}, 'The website will not take the update file?'),
              el('p', {}, 'Put the code there by hand instead. Download the whole code as a zip, then in your host’s file manager: upload the zip into the folder the site is in (the one with server.js), unarchive it there so it replaces the files, and restart the server. Come back here and press Updated. The zip has no database in it, so nothing staff or students have saved is touched.'),
              el('div.uprow', {}, el('button', { type: 'button', onclick: (e) => downloadZip(e.target) }, 'Download the whole code as a zip'))),
            waiting.length ? el('div.upwait', {},
              el('h3', {}, 'Downloaded, not confirmed yet'),
              waiting.map((d) => el('div.upitem', {},
                el('div', {}, el('strong', {}, `Version ${d.id}`), el('small', {}, `${d.whole ? `the whole code as a zip, ${count(d.files, 'file')}` : count(d.files, 'file')} · downloaded ${when(d.at)}`)),
                el('button.btn-sm', { type: 'button', onclick: () => confirmDone(d) }, 'Updated'))),
            ) : null,
          )));

        /* History */
        parts.push(Staff.panel('Installed on this site',
          status.installed.length
            ? el('div.uphistory', {}, status.installed.map((u) => el('div.upitem', {},
                el('div', {},
                  el('strong', {}, `Version ${u.id}`),
                  el('small', {}, `${when(u.at)} · by ${u.by} · ${count(u.written.length, 'file')} written${u.removed.length ? `, ${u.removed.length} removed` : ''}${u.install ? ' · needed npm install' : u.restart ? ' · needed a restart' : ''}`),
                  u.notes && u.notes.length ? el('ul.upnotes', {}, u.notes.map((n) => el('li', { text: n }))) : null),
              )))
            : el('div.empty', {}, 'No update has been installed here through this page.')));

        parts.push(el('p.upfoot', {}, `This site is running version ${status.running}. The server last started ${when(status.startedAt)}.`));
        fill(body, parts);
      }

      fill(host,
        Staff.header('Updates', 'Move new code onto the website without uploading the whole site again. Only an owner can open this.'),
        body);
      paint();
    },
  });
})();
