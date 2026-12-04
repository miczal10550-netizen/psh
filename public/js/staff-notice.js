/* ============================ Update notice ============================
   Write a short "what's new" for an audience, save it, then send it. Three
   tabs: Guests, Signed in, and Test (only the owner and the staff you pick see
   it, so you can try it before it goes out). For each you write a heading,
   intro text, and boxes — a box is a title with a list of bullet points, one
   per line.

   Flow: write it and press Save. A saved draft shows Edit and Send. Send makes
   it live (everyone in the audience gets the pop-up and refreshes when they
   close it), and the saved draft clears. Once sent, you see how many people
   have seen it. */
(() => {
  const AUDIENCES = [
    ['guest', 'Guests', 'People who are not signed in to an account.'],
    ['signed', 'Signed in', 'People signed in to an account. Choose students, staff and/or certain people under “Who will see it”.'],
    ['test', 'Test', 'Only you and the staff you choose see this one, so you can try it out first.'],
  ];
  const WHO = { guest: 'guests', signed: 'signed-in people', test: 'the test group' };

  const blankBuf = () => ({ title: '', text: '', boxes: [], targets: new Set(), who: { groups: new Set(['students', 'staff']), people: [] } });
  const fromStored = (c, targets) => ({
    title: (c && c.title) || '',
    text: (c && c.text) || '',
    boxes: ((c && c.boxes) || []).map((b) => ({ title: b.title || '', text: (b.items || []).join('\n') })),
    targets: new Set(targets || []),
    who: { groups: new Set((c && c.who && c.who.groups) || ['students', 'staff']), people: ((c && c.who && c.who.people) || []).slice() },
  });
  const bufToSend = (buf) => ({
    title: buf.title.trim(),
    text: buf.text.trim(),
    boxes: buf.boxes.map((b) => ({ title: b.title.trim(), items: b.text.split('\n').map((s) => s.trim()).filter(Boolean) }))
      .filter((b) => b.title || b.items.length),
  });
  const bufEmpty = (buf) => { const s = bufToSend(buf); return !s.title && !s.text && !s.boxes.length; };
  const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;

  Staff.register({
    id: 'notice', label: 'Update notice', group: 'Site', perm: 'notice.send',
    async render(host) {
      let data = null, staff = [], everyone = [];
      let tab = 'guest';
      const ui = { guest: {}, signed: {}, test: {} };   // per audience: { mode, buf }

      const body = el('div.view-body');

      const reload = async () => { const r = await api.get('/api/admin/notice'); data = r.notice; staff = r.staff || []; everyone = r.people || []; };

      /* The mode to open an audience in: edit its draft, show its draft, show
         what is live, or a blank composer. Keeps an in-progress edit. */
      const modeFor = (a) => {
        if (ui[a].mode) return ui[a].mode;
        if (data[a].draft) return 'saved';
        if (data[a].live) return 'sent';
        return 'editing';
      };
      /* "Students, Staff + Alice" -- who a signed-in notice is for. */
      const whoText = (who) => {
        if (!who) return 'Students and staff';
        const g = (who.groups || []).map((x) => (x === 'students' ? 'Students' : 'Staff'));
        const p = (who.people || []).map((w) => (everyone.find((x) => x.who === w) || { name: w }).name);
        if (!g.length) return `Only ${p.join(', ')}`;
        return `${g.join(' and ')}${p.length ? ` + ${p.join(', ')}` : ''}`;
      };
      const startEdit = (a, from) => {
        const base = from === 'live' ? data[a].live : data[a].draft;
        ui[a].buf = base ? fromStored(base, data[a].targets) : blankBuf();
        if (a === 'test' && (!base)) ui[a].buf.targets = new Set(data[a].targets || []);
        ui[a].mode = 'editing';
        draw();
      };

      /* ---- read-only preview of a notice (used by saved and sent cards) ---- */
      const preview = (c) => el('div.nt-preview', {},
        c.title ? el('h3.wn-title', { text: c.title }) : null,
        c.text ? el('p.wn-text', { text: c.text }) : null,
        (c.boxes || []).length ? el('div.wn-boxes', {}, c.boxes.map((b) => el('div.wn-box', {},
          b.title ? el('h4', { text: b.title }) : null,
          (b.items || []).length ? el('ul', {}, b.items.map((i) => el('li', { text: i }))) : null))) : null);

      /* ---- what is showing now, and what was sent before ----
         Under the composer (and the saved / sent cards), so a new notice is
         written with the others in view. "Start from this" copies one into the composer. */
      const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
      const pastPanels = (a) => {
        const active = AUDIENCES.map(([key, name]) => [key, name, data[key].live]).filter(([, , live]) => live);
        const history = data[a].history || [];
        const use = (c) => { ui[a].buf = fromStored(c, data[a].targets); ui[a].mode = 'editing'; draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); toast('Copied into the composer. Change it, then Save.', 'good'); };
        const item = (c, meta, canUse) => el('details.nt-past', {},
          el('summary', {}, el('b', { text: c.title || (c.text || '').slice(0, 60) || 'Notice' }), el('span.nt-dim', { text: meta })),
          preview(c),
          canUse ? el('div.nt-pastfoot', {}, el('button.btn-sm', { type: 'button', onclick: () => use(c) }, 'Start from this')) : null);
        return el('div', {},
          Staff.panel(`Showing now — ${active.length}`, el('div.panel-body', {}, active.length
            ? active.map(([key, name, live]) => item(live, `${name}${key === 'signed' ? ` · ${whoText(live.who)}` : ''} · sent ${when(live.at)} · seen by ${people(live.seen || 0)}`, true))
            : el('p.nt-none', {}, 'No notice is showing to anyone right now.'))),
          Staff.panel(`Previous notices for ${WHO[a]} — ${history.length}`, el('div.panel-body', {}, history.length
            ? history.map((h) => item(h, `sent ${when(h.at)}${h.endedAt ? ` · ${h.stopped ? 'stopped' : 'replaced'} ${when(h.endedAt)}` : ''} · seen by ${people(h.seen || 0)}${a === 'signed' && h.who ? ` · ${whoText(h.who)}` : ''}`, true))
            : el('p.nt-none', {}, 'Nothing earlier yet. Notices you send from now on are kept here.'))));
      };

      /* ---- the editor ---- */
      const editor = (a) => {
        const buf = ui[a].buf || (ui[a].buf = blankBuf());

        const titleInput = el('input.nt-title', { type: 'text', maxlength: 140, value: buf.title, placeholder: 'What’s new', 'aria-label': 'Pop-up heading' });
        titleInput.oninput = () => { buf.title = titleInput.value; };
        const textInput = el('textarea.nt-text', { maxlength: 2000, rows: 3, placeholder: 'A sentence or two of intro (optional).', 'aria-label': 'Intro text' });
        textInput.value = buf.text; textInput.oninput = () => { buf.text = textInput.value; };

        const boxWrap = el('div.nt-boxes');
        const paintBoxes = () => {
          fill(boxWrap, buf.boxes.length ? buf.boxes.map((box) => {
            const bt = el('input.nt-boxtitle', { type: 'text', maxlength: 120, value: box.title, placeholder: 'Box title (optional)', 'aria-label': 'Box title' });
            bt.oninput = () => { box.title = bt.value; };
            const bl = el('textarea.nt-boxlines', { maxlength: 4000, rows: 4, placeholder: 'One update per line. Each line becomes a bullet point.', 'aria-label': 'Bullet points, one per line' });
            bl.value = box.text; bl.oninput = () => { box.text = bl.value; };
            return el('div.nt-box', {},
              el('div.nt-boxhead', {}, bt, el('button.btn-quiet.btn-sm', { type: 'button', 'aria-label': 'Remove this box', onclick: () => { buf.boxes = buf.boxes.filter((b) => b !== box); paintBoxes(); } }, 'Remove')),
              bl);
          }) : el('p.nt-none', {}, 'No boxes yet. Add one to list the updates as bullet points.'));
        };
        paintBoxes();
        const addBox = el('button.btn.btn-sm', { type: 'button', onclick: () => { buf.boxes.push({ title: '', text: '' }); paintBoxes(); } }, '+ Add a box');

        /* test: who gets it */
        let targetPanel = null;
        if (a === 'test') {
          targetPanel = Staff.panel('Who tests it',
            el('div.panel-body', {},
              el('p.nt-sub', {}, 'You always see the test pop-up. Tick anyone else who should.'),
              staff.length
                ? el('div.nt-targets', {}, staff.map((st) => {
                    const on = buf.targets.has(st.id);
                    const cb = el('input', { type: 'checkbox', checked: on });
                    cb.onchange = () => { if (cb.checked) buf.targets.add(st.id); else buf.targets.delete(st.id); };
                    return el('label.nt-target', {}, cb, el('span', { text: st.name }));
                  }))
                : el('p.nt-none', {}, 'No other staff to choose yet.')));
        }

        /* signed in: who will see it */
        let whoPanel = null;
        if (a === 'signed') {
          const chips = el('div.nt-chips');
          const paintChips = () => fill(chips, buf.who.people.map((w) => {
            const p = everyone.find((x) => x.who === w) || { name: w, sub: '' };
            return el('span.nt-chip', {}, el('span', { text: p.name }), el('button', { type: 'button', 'aria-label': `Remove ${p.name}`, onclick: () => { buf.who.people = buf.who.people.filter((x) => x !== w); paintChips(); } }, '×'));
          }));
          const results = el('div.nt-results');
          const search = el('input', { type: 'search', placeholder: 'Find a person by name or @username', 'aria-label': 'Find a person' });
          search.oninput = () => {
            const q = search.value.trim().toLowerCase();
            fill(results, q ? everyone.filter((p) => !buf.who.people.includes(p.who) && `${p.name} ${p.sub}`.toLowerCase().includes(q)).slice(0, 8).map((p) =>
              el('button.nt-result', { type: 'button', onclick: () => { buf.who.people.push(p.who); search.value = ''; fill(results); paintChips(); } }, el('b', { text: p.name }), el('small', { text: p.sub }))) : null);
          };
          paintChips();
          whoPanel = Staff.panel('Who will see it',
            el('div.panel-body', {},
              el('div.nt-groups', {}, [['students', 'Students', 'signed in, without a staff role'], ['staff', 'Staff', 'everyone with a staff role']].map(([k, label, hint]) => {
                const cb = el('input', { type: 'checkbox', checked: buf.who.groups.has(k) });
                cb.onchange = () => { if (cb.checked) buf.who.groups.add(k); else buf.who.groups.delete(k); };
                return el('label.nt-group', {}, cb, el('span', {}, el('b', { text: label }), el('small', { text: hint })));
              })),
              el('label.nt-label', {}, 'Also these people'),
              el('p.nt-sub', {}, 'Untick both groups to send it only to the people you add.'),
              chips, search, results));
        }

        const save = el('button.btn-primary', { type: 'button', onclick: async (e) => {
          if (a === 'signed' && !buf.who.groups.size && !buf.who.people.length) return toast('Choose who will see it: students, staff, or certain people.', 'bad');
          await Staff.busy(e.target, 'Saving…', async () => {
            try {
              await api.post('/api/admin/notice/save', { audience: a, ...bufToSend(buf), ...(a === 'test' ? { targets: [...buf.targets] } : {}), ...(a === 'signed' ? { who: { groups: [...buf.who.groups], people: buf.who.people } } : {}) });
              await reload();
              ui[a].mode = 'saved'; ui[a].buf = null;
              toast('Saved. It has not gone to anyone yet — press Send when you are ready.', 'good');
              draw();
            } catch (err) { toast(err.message, 'bad'); }
          });
        } }, 'Save');

        const canCancel = data[a].draft || data[a].live;
        const cancel = canCancel ? el('button.btn', { type: 'button', onclick: () => { ui[a].mode = data[a].draft ? 'saved' : 'sent'; ui[a].buf = null; draw(); } }, 'Cancel') : null;

        return el('div', {},
          Staff.panel('Heading and intro', el('div.panel-body', {}, el('label.nt-label', {}, 'Heading'), titleInput, el('label.nt-label', {}, 'Intro text'), textInput)),
          Staff.panel('Update boxes', el('div.panel-body', {}, boxWrap, el('div.nt-addrow', {}, addBox))),
          targetPanel,
          whoPanel,
          el('div.nt-foot', {}, cancel, save));
      };

      /* ---- saved draft card ---- */
      const savedCard = (a) => {
        const d = data[a];
        const names = a === 'test' ? staff.filter((s) => (d.targets || []).includes(s.id)).map((s) => s.name) : [];
        const send = el('button.btn-primary', { type: 'button', onclick: async (e) => {
          const ok = await confirmBox({
            title: `Send to ${WHO[a]}?`,
            body: a === 'test'
              ? 'You and the staff you chose get the pop-up, and your pages refresh when you close it. Nobody else sees it.'
              : a === 'signed' ? `${whoText(d.draft.who)} get the pop-up if they have the site open, and their page refreshes when they close it.` : 'Everyone in that group who has the site open gets the pop-up, and their page refreshes when they close it.',
            confirmLabel: 'Send it',
          });
          if (!ok) return;
          await Staff.busy(e.target, 'Sending…', async () => {
            try { await api.post('/api/admin/notice/send', { audience: a }); await reload(); ui[a].mode = 'sent'; toast(`Sent to ${WHO[a]}.`, 'good'); draw(); }
            catch (err) { toast(err.message, 'bad'); }
          });
        } }, 'Send');
        return el('div', {},
          el('div.nt-status', {}, el('span.nt-badge.saved', {}, 'Saved — not sent yet'),
            a === 'test' && names.length ? el('span.nt-dim', { text: `Test with: ${names.join(', ')}` }) : null,
            a === 'signed' ? el('span.nt-dim', { text: `For: ${whoText(d.draft.who)}` }) : null),
          Staff.panel('Draft', el('div.panel-body', {}, preview(d.draft))),
          el('div.nt-foot', {}, el('button.btn', { type: 'button', onclick: () => startEdit(a, 'draft') }, 'Edit'), send));
      };

      /* ---- sent / live card ---- */
      const sentCard = (a) => {
        const d = data[a];
        const seen = d.live.seen || 0;
        const clear = el('button.btn-quiet', { type: 'button', onclick: async () => {
          if (!(await confirmBox({ title: 'Stop showing this?', body: 'Nobody new will see the pop-up. People who already saw it are not affected.', confirmLabel: 'Stop showing', danger: true }))) return;
          try { await api.post('/api/admin/notice/clear', { audience: a }); await reload(); ui[a].mode = 'editing'; ui[a].buf = blankBuf(); toast('Stopped showing it.', 'good'); draw(); }
          catch (err) { toast(err.message, 'bad'); }
        } }, 'Stop showing');
        return el('div', {},
          el('div.nt-status', {}, el('span.nt-badge.sent', {}, 'Sent'),
            el('span.nt-seen', {}, `Seen by ${people(seen)}${a === 'test' ? ' in the test group' : ''}`),
            d.live.at ? el('span.nt-dim', { text: `Sent ${ago(d.live.at)}` }) : null,
            a === 'signed' ? el('span.nt-dim', { text: `For: ${whoText(d.live.who)}` }) : null),
          Staff.panel('What was sent', el('div.panel-body', {}, preview(d.live))),
          el('div.nt-foot', {},
            el('button.btn', { type: 'button', onclick: () => startEdit(a, 'live') }, 'Edit & resend'),
            el('button.btn', { type: 'button', onclick: () => { ui[a].mode = 'editing'; ui[a].buf = blankBuf(); draw(); } }, 'New notice'),
            clear));
      };

      const draw = () => {
        const mode = modeFor(tab);
        fill(body,
          el('div.nt-tabs', { role: 'tablist' }, AUDIENCES.map(([key, name]) => {
            const d = data[key];
            const mark = d.live ? el('span.nt-dot.sent', { title: 'Something is live' }) : d.draft ? el('span.nt-dot.saved', { title: 'A draft is saved' }) : null;
            return el('button', { type: 'button', role: 'tab', 'aria-selected': tab === key ? 'true' : 'false', onclick: () => { tab = key; draw(); } }, name, mark);
          })),
          el('p.nt-sub', { text: AUDIENCES.find(([k]) => k === tab)[2] }),
          mode === 'editing' ? editor(tab) : mode === 'saved' ? savedCard(tab) : sentCard(tab),
          pastPanels(tab));
      };

      await reload();
      fill(host, Staff.header('Update notice', 'Write what’s new, save it, then send a pop-up to that audience. People see it once and their page refreshes when they close it.'), body);
      draw();
    },
  });
})();
