/* Staff → Email (owner only): the sending details of the site's own address.
   With them filled in, "I forgot my password" offers a 6-digit code by email. */
(() => {
  Staff.register({
    id: 'mail', label: 'Email', group: 'Owner', ownerOnly: true,
    async render(host) {
      let m = (await api.get('/api/admin/mail')).mail;
      const guess = `forgotpassword@${location.hostname.replace(/^www\./, '')}`;
      const draw = () => {
        const f = el('form.mailform', { novalidate: true, onsubmit: async (e) => {
          e.preventDefault();
          const x = e.target.elements;
          try {
            m = (await api.put('/api/admin/mail', { host: x.host.value, port: x.port.value, secure: x.secure.value, user: x.user.value, pass: x.pass.value, from: x.from.value, fromName: x.fromName.value })).mail;
            toast(m.ready ? 'Saved. Send yourself a test below.' : 'Saved. It still needs a server and a “from” address.', 'good'); draw();
          } catch (err) { toast(err.message, 'bad'); }
        } },
          el('div.fgrid', {},
            el('label.field', {}, el('span', {}, 'From address'), el('input', { name: 'from', type: 'email', maxlength: 200, value: m.from || '', placeholder: guess, autocomplete: 'off' }),
              el('small.hint', {}, 'The address the codes come from, like forgotpassword@yourdomain. It has to be a mailbox (or an alias) your mail provider lets this login send as.')),
            el('label.field', {}, el('span', {}, 'Name shown with it'), el('input', { name: 'fromName', type: 'text', maxlength: 80, value: m.fromName || '', placeholder: 'PSH Bell', autocomplete: 'off' }))),
          el('div.fgrid', {},
            el('label.field', {}, el('span', {}, 'Mail server (SMTP)'), el('input', { name: 'host', type: 'text', maxlength: 200, value: m.host || '', placeholder: 'smtp.yourprovider.com', autocomplete: 'off', spellcheck: 'false' })),
            el('label.field', {}, el('span', {}, 'Port'), el('input', { name: 'port', type: 'number', min: 1, max: 65535, value: m.port || 587 })),
            el('label.field', {}, el('span', {}, 'Connection'), el('select', { name: 'secure' },
              [['starttls', 'STARTTLS (usually port 587)'], ['ssl', 'SSL / TLS (usually port 465)'], ['none', 'Not encrypted (not recommended)']].map(([k, label]) => el('option', { value: k, selected: m.secure === k }, label))))),
          el('div.fgrid', {},
            el('label.field', {}, el('span', {}, 'Username'), el('input', { name: 'user', type: 'text', maxlength: 200, value: m.user || '', autocomplete: 'off', spellcheck: 'false' })),
            el('label.field', {}, el('span', {}, 'Password'), el('input', { name: 'pass', type: 'password', maxlength: 400, value: '', placeholder: m.passSet ? 'saved — leave empty to keep it' : '', autocomplete: 'new-password' }),
              el('small.hint', {}, 'Kept on the server. It is never shown again, here or anywhere.'))),
          el('div.btnrow', {}, el('button.btn-primary', { type: 'submit' }, 'Save')));
        const to = el('input', { type: 'email', maxlength: 200, placeholder: 'your own email', 'aria-label': 'Where to send the test' });
        const test = el('button.btn', { type: 'button', disabled: !m.ready, onclick: async () => {
          if (!to.value.trim()) return toast('Type where to send the test.', 'bad');
          await Staff.busy(test, 'Sending…', async () => {
            try { await api.post('/api/admin/mail/test', { to: to.value }); toast('Sent. Look in that inbox (and its spam folder).', 'good'); }
            catch (err) { toast(err.message, 'bad'); }
          });
        } }, 'Send a test');
        fill(host,
          Staff.header('Email', 'The site sends one kind of email: the 6-digit code for somebody who forgot their password and has an email on their account.',
            el(`span.statustag`, {}, el(`i.kdot.${m.ready ? 'good' : 'warn'}`), m.ready ? 'Set up' : 'Not set up')),
          el('div.view-body', {},
            el('section.panel', {}, el('div.panel-head', {}, el('h2', {}, 'Sending details')), el('div.panel-body', {},
              el('p.hintline', {}, 'These come from whoever hosts email for your domain (or a mail service). The site has no mail server of its own. Until this is filled in, “Send a code to my email” is not offered on the sign-in page.'),
              f)),
            el('section.panel', {}, el('div.panel-head', {}, el('h2', {}, 'Test')), el('div.panel-body', {},
              el('div.mailtest', {}, to, test),
              m.ready ? null : el('p.hintline', {}, 'Save a server and a “from” address first.')))));
      };
      draw();
    },
  });
})();
