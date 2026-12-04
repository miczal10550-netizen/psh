/* Staff -> Flags.

   Messages in the staff chat that were flagged -- by hand, or automatically
   for spam, bad language, being mean, rage bait or an argument (src/flags.js).
   Each shows who, where, why and the words themselves (kept even if the
   message was deleted since). People who handle flags close them, and can
   jump to the chat, delete the message or mute the person from here when
   their role allows those too. They also choose what is checked. */
(() => {
  const { el, fill, api, toast, ago, whenFull, confirmBox } = window.UI;
  const MUTE = [[10, '10 minutes'], [60, '1 hour'], [360, '6 hours'], [1440, '1 day'], [10080, '1 week'], [0, 'Until unmuted']];

  Staff.register({
    id: 'flags', label: 'Flags', group: 'Staff', perm: ['flags.view', 'flags.manage'],
    async render(host) {
      const body = el('div.view-body');
      let show = 'open', data = null, settings = null, lastKey = '';
      const may = () => (data && data.can) || { manage: Staff.can('flags.manage') };

      const close = async (f, outcome) => {
        try { await api.post(`/api/flags/${f.id}/close`, { outcome }); toast(outcome === 'dismissed' ? 'Dismissed.' : 'Marked as dealt with.', 'good'); await load(true); }
        catch (err) { toast(err.message, 'bad'); }
      };
      const deleteMessage = async (f) => {
        if (!(await confirmBox({ title: 'Delete this message?', body: `${f.author}'s message is removed from the chat. The flag keeps its copy of the words.`, confirmLabel: 'Delete', danger: true }))) return;
        try { await api.del(`/api/chat/messages/${f.messageId}`); await api.post(`/api/flags/${f.id}/close`, { outcome: 'handled', note: 'message deleted' }); toast('Message deleted.', 'good'); await load(true); }
        catch (err) { toast(err.message, 'bad'); }
      };
      const mute = (f, anchor) => Menu.open(anchor, MUTE.map(([minutes, text]) => ({ label: text, onClick: async () => {
        try {
          await api.put(`/api/chat/mutes/${f.person.staffId}`, { minutes, reason: `Flag: ${f.reasonLabel}` });
          await api.post(`/api/flags/${f.id}/close`, { outcome: 'handled', note: `muted ${minutes ? `for ${text}` : 'until unmuted'}` });
          toast(`${f.author} is muted.`, 'good'); await load(true);
        } catch (err) { toast(err.message, 'bad'); }
      } })), { title: `Mute ${f.author}` });

      const card = (f) => {
        const m = may();
        return el(`article.flag.${f.severity === 'high' ? 'high' : 'normal'}${f.status === 'open' ? '' : '.closed'}`, {},
          el('div.flag-head', {},
            el(`span.flag-tag.r-${f.reason}`, { text: f.reasonLabel }),
            f.severity === 'high' ? el('span.flag-tag.sev', {}, 'Serious') : null,
            el('span.flag-where', { text: f.chat }),
            el('span.spacer'),
            el('time', { title: whenFull(f.createdAt), text: ago(f.createdAt) })),
          el('p.flag-why', {},
            el('b', {}, f.person && f.person.name ? roleName(f.person.name, f.person.color) : f.author), ' — ',
            f.reporter ? `flagged by ${f.reporter}: ${f.detail}` : f.detail),
          el('div.flag-lines', {}, f.lines.map((l) => el(`div.flag-line${f.lines.length > 1 && l.who === f.who ? '.who' : ''}`, {},
            el('b', { text: l.author }), el('span', { text: l.text || '(no words)' })))),
          f.status === 'open'
            ? el('div.flag-acts', {},
                el('button.btn-sm', { type: 'button', onclick: () => Staff.openChat ? Staff.openChat(f.channelId) : (location.hash = 'chat') }, 'Open in Chat'),
                m.manage && f.messageThere && Staff.can('chat.delete_any') ? el('button.btn-sm.btn-danger', { type: 'button', onclick: () => deleteMessage(f) }, 'Delete Message') : null,
                m.manage && f.person && f.person.staffId && Staff.can('chat.manage') ? el('button.btn-sm', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => mute(f, e.currentTarget) }, 'Mute…') : null,
                el('span.spacer'),
                m.manage ? el('button.btn-sm', { type: 'button', onclick: () => close(f, 'dismissed') }, 'Dismiss') : null,
                m.manage ? el('button.btn-sm.btn-primary', { type: 'button', onclick: () => close(f, 'handled') }, 'Dealt With') : null)
            : el('p.flag-done', {}, `${f.outcome.replace(/^handled/, 'Dealt with').replace(/^dismissed/, 'Dismissed')} by ${f.handledBy || 'staff'} · ${ago(f.handledAt)}`,
                m.manage ? el('button.btn-sm', { type: 'button', onclick: async () => { try { await api.post(`/api/flags/${f.id}/reopen`); await load(true); } catch (err) { toast(err.message, 'bad'); } } }, 'Reopen') : null));
      };

      /* What is checked automatically, and the words. */
      const settingsPanel = () => {
        if (!settings) return null;
        const m = may();
        const words = el('textarea', { rows: 3, disabled: !m.manage, placeholder: 'One per line. End with * to catch every word starting with it.' }, (settings.words || []).join('\n'));
        const allow = el('textarea', { rows: 2, disabled: !m.manage, placeholder: 'Words that should never be flagged, one per line.' }, (settings.allow || []).join('\n'));
        return Staff.panel('Flagged Automatically', el('div.flag-settings', {},
          el('label.field', {}, el('span', {}, 'More words to flag'), words),
          el('label.field', {}, el('span', {}, 'Never flag these words'), allow),
          m.manage ? el('div.row-end', {}, el('button.btn-sm.btn-primary', { type: 'button', onclick: () => save({ words: words.value, allow: allow.value }, 'Words saved.') }, 'Save Words')) : null));
      };
      const save = async (patch, said = 'Saved.') => {
        try { settings = (await api.put('/api/flags/settings', patch)).settings; toast(said, 'good'); } catch (err) { toast(err.message, 'bad'); }
      };

      const paint = () => {
        const c = data.counts;
        fill(body,
          el('div.seg', { role: 'tablist', 'aria-label': 'Which flags' },
            [['open', `Open (${c.open})`], ['handled', `Closed (${c.handled})`]].map(([v, l]) => el('button', { type: 'button', role: 'tab', 'aria-selected': show === v ? 'true' : 'false', onclick: () => { show = v; load(true); } }, l))),
          data.flags.length ? el('div.flag-list', {}, data.flags.map(card)) : el('section.panel', {}, el('div.empty', {}, show === 'open' ? 'Nothing flagged right now' : 'No closed flags yet')),
          settingsPanel());
      };
      async function load(force = false) {
        const out = await api.get(`/api/flags?status=${show}`);
        const key = JSON.stringify(out);
        if (!force && key === lastKey) return;
        lastKey = key; data = out;
        if (!settings) { try { settings = (await api.get('/api/flags/settings')).settings; } catch { settings = null; } }
        // Never redrawn under somebody typing in the word lists.
        if (!force && document.activeElement && body.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;
        paint();
      }
      fill(host, Staff.header('Flags', ''), body);
      await load(true);
      const timer = setInterval(() => { if (!document.hidden && Staff.current === 'flags' && !document.querySelector('.modal-back, .ctxmenu')) load().catch(() => {}); }, 8000);
      Staff.onLeave(() => clearInterval(timer));
    },
  });
})();
