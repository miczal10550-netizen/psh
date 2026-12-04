/* Staff -> Backup: everything as one zip, downloaded to this computer.

   The owner, and anybody whose role has "Download backups". The zip holds
   the site's code and the whole database (src/backup.js), so it asks for
   your own password each time, and nothing is kept on the server. */
(() => {
  const { el, fill, toast } = window.UI;

  Staff.register({
    id: 'backup', label: 'Backup', group: 'Owner', ownerOnly: true,
    async render(host) {
      const pass = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', 'aria-label': 'Your password', placeholder: 'Your password' });
      const err = el('p.bk-err', { role: 'alert', hidden: true });
      const go = el('button.btn-primary', { type: 'submit' }, Icon('download'), el('span', {}, 'Download Backup'));
      const state = el('p.bk-state', { 'aria-live': 'polite' });
      const form = el('form.bk-form', { onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        if (!pass.value) { err.textContent = 'Type your password first.'; err.hidden = false; return pass.focus(); }
        go.disabled = true; state.textContent = 'Packing everything up… this can take a moment.';
        try {
          const res = await fetch('/api/admin/backup', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pass.value }) });
          if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `The server answered ${res.status}.`); }
          const blob = await res.blob();
          const name = (/filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '') || [, 'psh-bell-backup.zip'])[1];
          const url = URL.createObjectURL(blob);
          const a = el('a', { href: url, download: name, hidden: true });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60e3);
          pass.value = '';
          state.textContent = `Downloaded ${name} (${blob.size >= 1048576 ? `${(blob.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(blob.size / 1024))} KB`}).`;
          toast('Backup downloaded.', 'good');
        } catch (ex) {
          state.textContent = ''; err.textContent = ex.message; err.hidden = false;
        } finally { go.disabled = false; }
      } },
        el('label.field', {}, el('span', {}, 'Your password'), pass),
        err, el('div.bk-actions', {}, go), state);

      fill(host,
        Staff.header('Backup', ''),
        el('div.view-body', {},
          Staff.panel('Download a Full Backup', el('div.panel-body', {},
            el('p', {}, 'One zip file with everything the site is made of, downloaded to this computer:'),
            el('ul.bk-list', {},
              el('li', {}, el('b', {}, 'The database'), ' — every account, staff member, role, chat, ticket, poll, planner and grade.'),
              el('li', {}, el('b', {}, 'Uploads'), ' — profile pictures, backgrounds and files sent in chats.'),
              el('li', {}, el('b', {}, 'The code'), ' — so the site can be set up again from this file alone.')),
            el('p.hintline', {}, 'Nothing is kept on the server. Keep the file somewhere safe: it holds everybody’s information, including password hashes. node_modules is left out; npm install puts it back.'),
            form))));
      if (window.innerWidth > 780) pass.focus();
    },
  });
})();
