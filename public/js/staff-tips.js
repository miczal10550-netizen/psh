/* Staff → Pop-ups: the little "New:" boxes people see. Add, edit and remove
   them, drag them into the order they should show in (one at a time, top
   first), choose who sees each and where it sits, then Save. */
(() => {
  const AUD = [['guests', 'Guests'], ['students', 'Students'], ['staff', 'Staff']];
  const PLACE = [['profile', 'Under the profile button'], ['top', 'Top of the page'], ['bottom-right', 'Bottom right corner'], ['bottom-left', 'Bottom left corner'], ['custom', 'A spot I dragged it to']];
  /* The computer preview is the size of this very window, so what you see is what you get on this screen. */
  const SIZES = { get computer() { return [Math.max(1024, window.innerWidth), Math.max(640, window.innerHeight)]; }, phone: [390, 844] };
  const arrowOf = (t) => t.arrow || (t.place === 'profile' || !t.place ? 'top-right' : 'none');
  /* Where each spot sits on the little picker (200 x 120; the box itself is inset 28 / 40). */
  const SPOTS = {
    'top-left': [50, 4], 'top-center': [90, 4], 'top-right': [130, 4],
    'bottom-left': [50, 96], 'bottom-center': [90, 96], 'bottom-right': [130, 96],
    'left-top': [10, 30], 'left-middle': [10, 50], 'left-bottom': [10, 70],
    'right-top': [170, 30], 'right-middle': [170, 50], 'right-bottom': [170, 70],
  };
  const SAY = (k) => k === 'none' ? 'No arrow' : `Arrow on the ${k.split('-')[0]} edge, ${k.split('-')[1]}`;

  /* Place on a page: the real page, live, in a frame, with the pop-up on top
     of it to drag anywhere. Its spot is kept in % of the screen, so it lands
     in the same place on any size of screen. The page can be picked above, or
     by clicking around inside the preview itself. */
  /* Which pages a pop-up shows on: every page, or the ones ticked. */
  const pagesOf = (t) => (Array.isArray(t.pages) ? t.pages : t.page && t.page !== 'all' ? [t.page] : []);
  const pagesText = (t, pages) => {
    const list = pagesOf(t);
    if (!list.length) return 'Every page';
    const names = list.map((h) => (pages.find((p) => p.href === h) || { label: h }).label);
    return names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  };
  function pickPages(t, pages, then) {
    const chosen = new Set(pagesOf(t));
    const every = el('input', { type: 'checkbox', checked: !chosen.size });
    const boxes = pages.map((p) => {
      const box = el('input', { type: 'checkbox', checked: chosen.has(p.href), value: p.href });
      box.onchange = () => { if (box.checked) chosen.add(p.href); else chosen.delete(p.href); every.checked = !chosen.size; };
      return el('label.check.pp-row', {}, box, el('span', { text: p.label }));
    });
    every.onchange = () => { if (every.checked) { chosen.clear(); boxes.forEach((l) => { l.querySelector('input').checked = false; }); } else every.checked = !chosen.size; };
    const back = el('div.modal-back.pp-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.modal', { role: 'dialog', 'aria-label': 'Pages it shows on' },
      el('h3', {}, 'Which pages?'),
      el('p', {}, 'Tick every page the pop-up should show on.'),
      el('label.check.pp-row.pp-every', {}, every, el('b', {}, 'Every page')),
      el('div.pp-list', {}, boxes),
      el('div.modal-actions', {},
        el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'),
        el('button.btn-primary', { type: 'button', onclick: () => { t.pages = Array.from(chosen); t.page = t.pages.length === 1 ? t.pages[0] : 'all'; back.remove(); then(); } }, 'Done'))));
    document.body.append(back);
  }

  function placeEditor(t, pages, done) {
    let page = pagesOf(t)[0] || '/';   // the page in the preview
    const was = { pages: t.pages, page: t.page };   // put back on Cancel
    /* One spot for computers and one for phones; moving one leaves the other where it is. */
    const spots = { computer: t.pos ? { ...t.pos } : { x: 60, y: 30 }, phone: t.posPhone ? { ...t.posPhone } : null };
    const posOf = (k) => spots[k] || spots.computer;
    let size = 'computer';

    const frame = el('iframe.pe-frame', { title: 'Preview of the page', src: `${page}?notips=1` });
    const bubble = el(`div.tipbubble.pe-bubble.arrow-${arrowOf(t)}`, {}, t.title ? el('b', { text: t.title }) : null, t.body ? el('span', { text: t.body }) : null, el('span.tip-x', { 'aria-hidden': 'true' }, '×'));
    const layer = el('div.pe-layer', {}, bubble);
    const box = el('div.pe-box', {}, frame, layer);
    const stage = el('div.pe-stage', {}, box);
    const where = el('p.pe-where');

    let scale = 1;
    const fit = () => {
      const [W, H] = SIZES[size];
      const availW = stage.clientWidth - 2, availH = stage.clientHeight - 2;
      scale = Math.min(availW / W, availH / H, 1);
      box.style.width = `${W * scale}px`; box.style.height = `${H * scale}px`;
      frame.style.width = `${W}px`; frame.style.height = `${H}px`; frame.style.transform = `scale(${scale})`;
      bubble.style.width = `${Math.min(260, W - 16)}px`; bubble.style.transform = `scale(${scale})`;
      paintPos();
    };
    /* The page's own width inside the frame (without its scroll bar), as the real page measures it. */
    const frameSize = () => { const [W, H] = SIZES[size]; let cw = W; try { cw = frame.contentDocument.documentElement.clientWidth || W; } catch { /* fine */ } return [cw, H]; };
    const bubbleSize = () => [bubble.offsetWidth, bubble.offsetHeight];   // unscaled
    /* How the page in the frame is laid out: its centred content column, and whether it is centred top to bottom. */
    const layout = () => {
      try {
        const d = frame.contentDocument;
        const col = d.querySelector('main.wrap, main.wrap-narrow, .console, main, .stage');
        const r = col ? col.getBoundingClientRect() : null;
        const W = d.documentElement.clientWidth;
        const centred = r && Math.abs((r.left + r.right) / 2 - W / 2) < 30 && r.width < W - 40;
        return { cl: centred ? r.left : null, cr: centred ? r.right : null, middle: d.body.classList.contains('flood') };
      } catch { return {}; }
    };
    const paintPos = () => {
      const [W, H] = frameSize(), [bw, bh] = bubbleSize();
      const r = TipSpot.resolve(posOf(size), W, H, bw, bh);
      bubble.style.left = `${r.left * scale}px`; bubble.style.top = `${r.top * scale}px`;
      const say = { l: 'left', c: 'centre', r: 'right', t: 'top', m: 'middle', b: 'bottom' };
      const at = (k) => { const p = spots[k]; if (!p) return 'same as computer'; return p.ax ? `${Math.abs(p.dx)}px ${p.ax === 'c' ? (p.dx < 0 ? 'left of' : 'right of') : 'from the'} ${say[p.ax]}, ${Math.abs(p.dy)}px ${p.ay === 'm' ? (p.dy < 0 ? 'above' : 'below') : 'from the'} ${say[p.ay]}` : `${Math.round(p.x)}%, ${Math.round(p.y)}%`; };
      where.textContent = `Moving the ${size} spot · Computer: ${at('computer')} · Phone: ${at('phone')}`;
      showsBtn.textContent = `Shows on: ${pagesText(t, pages)}`;
    };

    /* Dragging the pop-up. The frame stops listening meanwhile, or it would swallow the pointer. */
    bubble.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      bubble.setPointerCapture(e.pointerId);
      const lr = layer.getBoundingClientRect(), br = bubble.getBoundingClientRect();
      const offX = e.clientX - br.left, offY = e.clientY - br.top;
      frame.style.pointerEvents = 'none'; bubble.classList.add('dragging');
      const move = (ev) => {
        const maxX = lr.width - br.width, maxY = lr.height - br.height;
        const x = Math.max(0, Math.min(maxX, ev.clientX - lr.left - offX)), y = Math.max(0, Math.min(maxY, ev.clientY - lr.top - offY));
        const [W, H] = frameSize(), [bw, bh] = bubbleSize();
        spots[size] = TipSpot.fromBox(x / scale, y / scale, W, H, bw, bh, layout());
        paintPos(); if (size === 'phone') sameBtn.hidden = false;
      };
      const up = () => { bubble.removeEventListener('pointermove', move); bubble.removeEventListener('pointerup', up); bubble.removeEventListener('pointercancel', up); frame.style.pointerEvents = ''; bubble.classList.remove('dragging'); };
      bubble.addEventListener('pointermove', move); bubble.addEventListener('pointerup', up); bubble.addEventListener('pointercancel', up);
    });

    const showsBtn = el('button.btn-sm.pe-shows', { type: 'button', onclick: () => pickPages(t, pages, paintPos) });
    const pageSel = el('select', { 'aria-label': 'Page' }, pages.map((p) => el('option', { value: p.href, selected: p.href === page }, p.label)));
    /* The page in the preview (where it shows is chosen with "Shows on"). */
    const choose = (path) => { page = path; pageSel.value = path; paintPos(); };
    pageSel.onchange = () => { choose(pageSel.value); frame.src = `${page}?notips=1`; };
    /* Clicking around inside the preview moves to that page too. */
    frame.addEventListener('load', () => {
      try {
        const w = frame.contentWindow;
        const path = w.location.pathname.replace(/\/+$/, '') || '/';
        if (!w.location.search.includes('notips')) { w.location.replace(`${path}?notips=1${w.location.hash}`); return; }
        if (pages.some((p) => p.href === path)) choose(path);
        paintPos();
      } catch { /* another site: leave it */ }
    });
    const sizeSw = el('div.ck-fmt.pe-size', { role: 'group', 'aria-label': 'Screen' });
    /* On the phone view: forget the phone spot and use the computer one again. */
    const sameBtn = el('button.btn-sm', { type: 'button', onclick: () => { spots.phone = null; paintSize(); paintPos(); } }, 'Same as computer');
    const paintSize = () => {
      fill(sizeSw, [['computer', 'Computer'], ['phone', 'Phone']].map(([k, label]) =>
        el('button', { type: 'button', 'aria-pressed': size === k ? 'true' : 'false', onclick: () => { size = k; paintSize(); fit(); } }, label)));
      sameBtn.hidden = !(size === 'phone' && spots.phone);
    };

    const close = () => { removeEventListener('resize', fit); back.remove(); };
    const back = el('div.pe-back', { role: 'dialog', 'aria-label': 'Place the pop-up on a page' },
      el('div.pe-panel', {},
        el('div.pe-top', {},
          el('h3', {}, 'Drag the pop-up where you want it'),
          el('label.pe-field', {}, el('span', {}, 'Preview'), pageSel),
          showsBtn,
          sizeSw,
          sameBtn,
          el('span.spacer'),
          el('button.btn-quiet', { type: 'button', onclick: () => { t.pages = was.pages; t.page = was.page; close(); } }, 'Cancel'),
          el('button.btn-primary', { type: 'button', onclick: async (e) => {
            t.place = 'custom'; t.pos = spots.computer; t.posPhone = spots.phone;
            await Staff.busy(e.target, 'Saving…', async () => { if (await done()) close(); });
          } }, 'Save')),
        where,
        stage));
    document.body.append(back);
    paintSize(); requestAnimationFrame(fit);
    addEventListener('resize', fit);
  }
  const newId = () => Math.random().toString(36).slice(2, 10);

  Staff.register({
    id: 'tips', label: 'Pop-ups', group: 'Site', perm: 'tips.manage',
    async render(host) {
      const data = await api.get('/api/admin/tips');
      let tips = data.tips.map((t) => ({ ...t }));
      let stats = data.stats || {};
      let dirty = false;
      const list = el('div.tp-list');

      const save = el('button.btn-primary', { type: 'button', disabled: true, onclick: async (e) => {
        const empty = tips.findIndex((t) => !t.title.trim() && !t.body.trim());
        if (empty >= 0) return toast(`Pop-up ${empty + 1} is empty. Write something in it or remove it.`, 'bad');
        await Staff.busy(e.target, 'Saving…', async () => {
          try { const out = await api.put('/api/admin/tips', { tips }); tips = out.tips.map((t) => ({ ...t })); stats = out.stats || stats; dirty = false; paint(); toast('Pop-ups saved. People see them the next time a page loads.', 'good'); }
          catch (err) { toast(err.message, 'bad'); }
        });
      } }, 'Save pop-ups');
      const changed = () => { dirty = true; save.disabled = false; };
      window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

      const move = (from, to) => {
        if (to < 0 || to >= tips.length || from === to) return;
        const [t] = tips.splice(from, 1); tips.splice(to, 0, t); changed(); paint();
      };

      let dragFrom = -1;
      const card = (t, i) => {
        const title = el('input', { type: 'text', maxlength: 80, value: t.title, placeholder: 'New: something', 'aria-label': 'Title' });
        title.oninput = () => { t.title = title.value; prevTitle.textContent = t.title; changed(); };
        const body = el('textarea', { maxlength: 300, rows: 2, placeholder: 'One or two lines about it', 'aria-label': 'Text' });
        body.value = t.body;
        body.oninput = () => { t.body = body.value; prevBody.textContent = t.body; changed(); };
        const place = el('select', { 'aria-label': 'Where it shows' }, PLACE.map(([v, label]) => el('option', { value: v, selected: t.place === v }, label)));
        place.onchange = () => { t.place = place.value; if (t.place === 'custom' && !t.pos) t.pos = { x: 60, y: 30 }; changed(); };
        const pageSel = el('button.btn.tp-pages', { type: 'button', text: pagesText(t, data.pages), onclick: () => pickPages(t, data.pages, () => { pageSel.textContent = pagesText(t, data.pages); changed(); }) });
        const placeBtn = el('button.btn.btn-sm.tp-placebtn', { type: 'button', onclick: () => placeEditor(t, data.pages, async () => {
          try { const out = await api.put('/api/admin/tips', { tips }); tips = out.tips.map((x) => ({ ...x })); stats = out.stats || stats; dirty = false; save.disabled = true; paint(); toast('Saved. The pop-up sits there now.', 'good'); return true; }
          catch (err) { toast(err.message, 'bad'); return false; }
        }) }, 'Place on a page…');
        const on = el('input', { type: 'checkbox', checked: t.on });
        on.onchange = () => { t.on = on.checked; changed(); paint(); };
        const prevTitle = el('b', { text: t.title }), prevBody = el('span', { text: t.body });
        const sample = el(`div.tipbubble.tp-sample.arrow-${arrowOf(t)}`, {}, prevTitle, prevBody);
        /* The pointer: click a spot around the box, or No arrow. */
        const pick = el('div.tp-arrowpick', { role: 'group', 'aria-label': 'Where the arrow points from' });
        const none = el('button.btn.btn-sm.tp-arrownone', { type: 'button' }, 'No arrow');
        const paintPick = () => {
          const cur = arrowOf(t);
          fill(pick, el('span.tp-ab'), Object.entries(SPOTS).map(([k, [x, y]]) => el('button', { type: 'button', style: { left: `${x}px`, top: `${y}px` }, title: SAY(k), 'aria-label': SAY(k), 'aria-pressed': cur === k ? 'true' : 'false', onclick: () => setArrow(k) })));
          none.setAttribute('aria-pressed', cur === 'none' ? 'true' : 'false');
          sample.className = `tipbubble tp-sample arrow-${cur}`;
        };
        const setArrow = (k) => { t.arrow = k; changed(); paintPick(); };
        none.onclick = () => setArrow('none');
        paintPick();

        const node = el(`div.tp-card${t.on ? '' : '.off'}`, { draggable: 'false' },
          el('div.tp-side', {},
            el('button.tp-grip', { type: 'button', title: 'Drag to reorder', 'aria-label': 'Drag to reorder' }, '⋮⋮'),
            el('span.tp-num', { text: String(i + 1) }),
            el('button.btn-quiet.btn-sm.tp-mv', { type: 'button', 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(i, i - 1) }, '↑'),
            el('button.btn-quiet.btn-sm.tp-mv', { type: 'button', 'aria-label': 'Move down', disabled: i === tips.length - 1, onclick: () => move(i, i + 1) }, '↓')),
          el('div.tp-main', {},
            el('label.field', {}, el('span', {}, 'Title'), title),
            el('label.field', {}, el('span', {}, 'Text'), body),
            el('div.tp-row', {},
              el('div.tp-aud', {}, el('span.tp-lbl', {}, 'Who sees it'), AUD.map(([k, label]) => {
                const box = el('input', { type: 'checkbox', checked: t.audience.includes(k) });
                box.onchange = () => {
                  const next = AUD.map(([x]) => x).filter((x) => (x === k ? box.checked : t.audience.includes(x)));
                  if (!next.length) { box.checked = true; return toast('Somebody has to see it. Turn it off instead.', 'bad'); }
                  t.audience = next; changed();
                };
                return el('label.check', {}, box, el('span', { text: label }));
              })),
              el('label.field.tp-place', {}, el('span', {}, 'Where'), place),
              el('div.field.tp-place', {}, el('span', {}, 'Shows on'), pageSel),
              placeBtn),
            el('div.tp-arrowfield', {}, el('span.tp-lbl', {}, 'Arrow'), pick, none),
            (() => {
              const st = stats[t.id] || { seen: 0, closed: 0 };
              const pct = st.seen ? Math.round((st.closed / st.seen) * 100) : 0;
              const by = st.by || { seen: {}, closed: {} };
              /* Staff, signed-in students and guests, as a small table. */
              const GROUPS = [['staff', 'Staff'], ['students', 'Students'], ['guests', 'Guests']].concat(by.seen.other || by.closed.other ? [['other', 'Before groups were counted']] : []);
              return el('div.tp-stats', {},
                el('div.tp-sum', {},
                  el('span', {}, el('b', { text: String(st.seen) }), ` ${st.seen === 1 ? 'person has' : 'people have'} seen it`),
                  el('span', {}, el('b', { text: String(st.closed) }), ` closed it${st.seen ? ` (${pct}%)` : ''}`)),
                el('table.tp-by', {},
                  el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Seen'), el('th', {}, 'Closed'))),
                  el('tbody', {}, GROUPS.map(([k, label]) => el('tr', {},
                    el('th', { scope: 'row', text: label }),
                    el('td', { text: String((by.seen || {})[k] || 0) }),
                    el('td', { text: String((by.closed || {})[k] || 0) }))))));
            })(),
            el('div.tp-foot', {},
              el('label.check', {}, on, el('span', {}, t.on ? 'On' : 'Off — nobody sees it')),
              el('span.spacer'),
              /* Kill: off for everybody right now -- saved at once, and it leaves pages that have it open. */
              t.on ? el('button.btn-sm.tp-kill', { type: 'button', onclick: async (e) => {
                if (!(await confirmBox({ title: 'Kill this pop-up?', body: 'It stops showing for everybody straight away, and disappears from pages that have it open now. It stays in the list switched off, so you can turn it back on.', confirmLabel: 'Kill it', danger: true }))) return;
                await Staff.busy(e.target, 'Stopping…', async () => {
                  const was = t.on; t.on = false;
                  /* Only this one changes, even if other edits are not saved yet. */
                  try {
                    const fresh = (await api.get('/api/admin/tips')).tips.map((x) => (x.id === t.id ? { ...x, on: false } : x));
                    const out = await api.put('/api/admin/tips', { tips: fresh });
                    stats = out.stats || stats; toast('Killed. Nobody sees it now.', 'good'); paint();
                  } catch (err) { t.on = was; toast(err.message, 'bad'); }
                });
              } }, 'Kill') : null,
              el('button.btn-quiet.btn-sm', { type: 'button', onclick: async () => {
                if (!(await confirmBox({ title: 'Remove this pop-up?', body: 'It goes when you press Save pop-ups.', confirmLabel: 'Remove', danger: true }))) return;
                tips.splice(i, 1); changed(); paint();
              } }, 'Remove'))),
          el('div.tp-preview', { 'aria-hidden': 'true' }, el('small', {}, 'Looks like'), sample));

        /* Drag by the handle. */
        const grip = node.querySelector('.tp-grip');
        grip.addEventListener('pointerdown', () => { node.draggable = true; });
        node.addEventListener('dragstart', (e) => { dragFrom = i; node.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(i)); } catch { /* fine */ } });
        node.addEventListener('dragend', () => { node.draggable = false; node.classList.remove('dragging'); $$('.tp-card.drop-above, .tp-card.drop-below', list).forEach((n) => n.classList.remove('drop-above', 'drop-below')); });
        node.addEventListener('dragover', (e) => {
          if (dragFrom < 0) return;
          e.preventDefault();
          const r = node.getBoundingClientRect(), below = e.clientY > r.top + r.height / 2;
          node.classList.toggle('drop-below', below); node.classList.toggle('drop-above', !below);
        });
        node.addEventListener('dragleave', () => node.classList.remove('drop-above', 'drop-below'));
        node.addEventListener('drop', (e) => {
          e.preventDefault();
          const r = node.getBoundingClientRect(), below = e.clientY > r.top + r.height / 2;
          let to = i + (below ? 1 : 0); if (dragFrom < to) to -= 1;
          const from = dragFrom; dragFrom = -1; move(from, to);
        });
        /* On a touchscreen: drag the handle up or down. */
        grip.addEventListener('touchstart', (e) => {
          const startY = e.touches[0].clientY; let to = i;
          node.classList.add('dragging');
          const cards = $$('.tp-card', list);
          const onMove = (ev) => {
            ev.preventDefault();
            const y = ev.touches[0].clientY;
            node.style.transform = `translateY(${y - startY}px)`;
            to = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
            if (to < 0) to = cards.length; if (to > i) to -= 1;
          };
          const onEnd = () => { grip.removeEventListener('touchmove', onMove); grip.removeEventListener('touchend', onEnd); node.style.transform = ''; node.classList.remove('dragging'); move(i, to); };
          grip.addEventListener('touchmove', onMove, { passive: false });
          grip.addEventListener('touchend', onEnd);
        }, { passive: true });
        return node;
      };

      const paint = () => fill(list, tips.length ? tips.map(card) : el('div.empty', {}, 'No pop-ups. Press “Add a pop-up” to make one.'));
      const add = el('button.btn', { type: 'button', onclick: () => {
        tips.push({ id: newId(), title: 'New: ', body: '', audience: ['guests', 'students', 'staff'], place: 'profile', on: true });
        changed(); paint();
        const inputs = $$('.tp-card input[type="text"]', list); const last = inputs[inputs.length - 1];
        if (last) { last.focus(); last.setSelectionRange(last.value.length, last.value.length); last.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      } }, 'Add a pop-up');

      fill(host,
        Staff.header('Pop-ups', 'The small “New:” boxes. They show one at a time, top of the list first. When somebody closes one, the next shows on their next page. Drag them by ⋮⋮ to change the order.'),
        el('div.view-body', {}, list, el('div.btnrow.tp-bar', {}, add, el('span.spacer'), save)));
      paint();
    },
  });
})();
