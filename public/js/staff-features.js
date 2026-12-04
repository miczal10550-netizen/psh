/* Staff → Features: pick any part of a page in a live preview and switch it
   off, mark it "Coming soon", hide it or rename it -- for everybody, or only
   for some groups or people. The pages apply the rules themselves
   (common.js, Features). The owner always sees the real site. */
(() => {
  const STATES = [
    ['on', 'Normal', 'Works as usual (use with a new name).'],
    ['off', 'Disabled', 'Greyed out. Pressing it does nothing and says it is not available.'],
    ['soon', 'Coming soon', 'Greyed out with a badge. Pressing it says it is coming soon.'],
    ['hidden', 'Hidden', 'Not on the page at all.'],
  ];
  const GROUPS = [['guests', 'Guests'], ['students', 'Signed-in students'], ['staff', 'Staff']];
  const SAY = { on: 'Normal', off: 'Disabled', soon: 'Coming soon', hidden: 'Hidden' };
  const SIZES = { get computer() { return [Math.max(1024, window.innerWidth), Math.max(640, window.innerHeight)]; }, phone: [390, 844] };
  const newId = () => Math.random().toString(36).slice(2, 10);

  /* A selector for one element of the page in the frame: as short as it can
     be while still pointing at only that element. */
  function selectorFor(el) {
    const doc = el.ownerDocument;
    const STATE = /^(is-|has-|active|open|on$|off$|dragging|hover|focus|feat-|show|hidden|selected|current|away|bad|good|dirty|busy)/;
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur.tagName !== 'BODY' && cur.tagName !== 'HTML' && parts.length < 7) {
      if (cur.id && !/\d{3,}/.test(cur.id)) { parts.unshift(`#${CSS.escape(cur.id)}`); break; }
      let part = cur.tagName.toLowerCase();
      const cls = Array.from(cur.classList).filter((c) => !STATE.test(c)).slice(0, 2);
      if (cls.length) part += cls.map((c) => `.${CSS.escape(c)}`).join('');
      const href = cur.tagName === 'A' && cur.getAttribute('href');
      if (href && href.length < 80) part += `[href="${href.replace(/"/g, '\\"')}"]`;
      for (const a of ['data-notice', 'data-theme-toggle', 'data-q', 'data-id', 'name', 'aria-label']) {
        const v = cur.getAttribute(a);
        if (v !== null && String(v).length < 60) { part += v === '' ? `[${a}]` : `[${a}="${String(v).replace(/"/g, '\\"')}"]`; break; }
      }
      const parent = cur.parentElement;
      if (parent) {
        let same = [];
        try { same = Array.from(parent.children).filter((x) => x.matches(part)); } catch { same = []; }
        if (same.length > 1) part += `:nth-of-type(${Array.from(parent.children).filter((x) => x.tagName === cur.tagName).indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      try { if (doc.querySelectorAll(parts.join(' > ')).length === 1) break; } catch { /* keep going */ }
      cur = parent;
    }
    return parts.join(' > ');
  }
  /* The same part in the other layout (computer <-> phone): the same selector
     if it is there; for a link, every link to the same place (the phone keeps
     its pages in a menu that is only drawn when opened); otherwise the same
     kind of thing with the same words. null: not found. */
  function matchIn(doc, rule, from) {
    const fromSel = from === 'phone' ? rule.selPhone : rule.sel;
    /* Only a copy that is actually on show counts: a phone page still holds the computer's bar, hidden. */
    const shown = (n) => n && n.getClientRects().length > 0 && n.ownerDocument.defaultView.getComputedStyle(n).visibility !== 'hidden';
    try { if (fromSel && Array.from(doc.querySelectorAll(fromSel)).some(shown)) return fromSel; } catch { /* not valid here */ }
    if (rule.href) return `a[href="${rule.href.replace(/"/g, '\\"')}"]`;
    const tag = (/([a-z0-9]+)(?:[.#[:][^\s>]*)?\s*$/i.exec(fromSel || '') || [])[1] || '*';
    const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    const hit = rule.text ? Array.from(doc.querySelectorAll(tag)).find((n) => shown(n) && norm(n.dataset.featOrig || n.textContent).slice(0, 120) === rule.text) : null;
    return hit ? selectorFor(hit) : null;
  }
  const nameOf = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.dataset.featOrig || el.textContent || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 60) || el.tagName.toLowerCase();

  Staff.register({
    id: 'features', label: 'Features', group: 'Site', perm: 'features.manage',
    async render(host) {
      const data = await api.get('/api/admin/features');
      let rules = data.rules.map((r) => ({ ...r }));
      let dirty = false;
      const pageName = (h) => (h === 'all' ? 'Every page' : (data.pages.find((p) => p.href === h) || { label: h }).label);
      const nameOfWho = (w) => (data.people.find((p) => p.who === w) || { name: w }).name;
      const whoText = (r) => {
        const g = r.groups.length === 3 ? 'Everybody' : r.groups.map((x) => (GROUPS.find((y) => y[0] === x) || [x, x])[1]).join(', ');
        const extra = r.people.length ? ` + ${r.people.map(nameOfWho).join(', ')}` : '';
        const not = r.except.length ? ` (not ${r.except.map(nameOfWho).join(', ')})` : '';
        return `${g || 'Nobody'}${extra}${not}`;
      };

      const save = async (btn) => {
        const go = async () => {
          try { rules = (await api.put('/api/admin/features', { rules })).rules.map((r) => ({ ...r })); dirty = false; paint(); toast('Saved. Pages pick it up the next time they load.', 'good'); return true; }
          catch (err) { toast(err.message, 'bad'); return false; }
        };
        return btn ? Staff.busy(btn, 'Saving…', go) : go();
      };
      const saveBtn = el('button.btn-primary', { type: 'button', disabled: true, onclick: (e) => save(e.target) }, 'Save features');
      const changed = () => { dirty = true; saveBtn.disabled = false; };
      window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

      const listBox = el('div.ft-list');
      const paint = () => {
        saveBtn.disabled = !dirty;
        fill(listBox, rules.length ? el('div.table-scroll', {}, el('table.grid.cards.ft-table', {},
          el('thead', {}, el('tr', {}, el('th', {}, 'Part'), el('th', {}, 'Page and device'), el('th', {}, 'What'), el('th', {}, 'For'), el('th', {}, ''))),
          el('tbody', {}, rules.map((r, i) => el('tr', {},
            el('td', { 'data-label': 'Part' }, el('b', { text: r.name || r.text || r.sel.slice(0, 40) }), r.rename ? el('small.ft-sub', { text: `shown as “${r.rename}”` }) : null),
            el('td', { 'data-label': 'Page' }, pageName(r.page), el('small.ft-sub', { text: (r.devices || ['computer', 'phone']).length === 2 ? 'Computer and phone' : (r.devices || [])[0] === 'phone' ? 'Phone only' : 'Computer only' })),
            el('td', { 'data-label': 'What' }, el(`span.ft-pill.s-${r.state}`, { text: r.state === 'soon' ? r.soon : SAY[r.state] })),
            el('td', { 'data-label': 'For', text: whoText(r) }),
            el('td', {}, el('div.btnrow', {},
              el('button.btn-sm', { type: 'button', onclick: () => picker(r.page === 'all' ? '/' : r.page, r.id) }, 'Edit'),
              el('button.btn-sm.btn-quiet', { type: 'button', onclick: () => { rules.splice(i, 1); changed(); paint(); } }, 'Back to normal'))))))))
          : el('div.empty', {}, 'Nothing is changed yet. Press “Pick on a page” and click any part of the site.'));
      };

      /* ------------------------------ the picker ------------------------------ */
      function picker(startPage = '/', editId = null) {
        let pickMode = true;
        let page = startPage, size = Features.device() === 'phone' ? 'phone' : 'computer', scale = 1, picking = null, linking = null, afterLoad = null, sel = editId ? rules.find((r) => r.id === editId) : null;
        const draft = () => JSON.stringify(rules.map((r) => ({ ...r })));
        const frame = el('iframe.pe-frame', { title: 'Preview of the page' });
        const hover = el('div.ft-hover'), chosen = el('div.ft-chosen');
        const layer = el('div.pe-layer.ft-layer', {}, hover, chosen);
        const box = el('div.pe-box', {}, frame, layer);
        const stage = el('div.pe-stage', {}, box);
        const side = el('div.ft-side');
        /* The other layout (phone while you are on computer, and the other way round), loaded out of sight:
           a change made on one is matched on the other straight away, so it applies to both. */
        const twin = el('iframe.ft-twin', { title: '', tabindex: '-1', 'aria-hidden': 'true' });
        const twinDoc = () => { try { return twin.contentDocument && twin.contentDocument.body ? twin.contentDocument : null; } catch { return null; } };
        const sizeTwin = () => { const [W, H] = SIZES[size === 'computer' ? 'phone' : 'computer']; twin.style.width = `${W}px`; twin.style.height = `${H}px`; };
        const load = () => { try { localStorage.setItem('bell.feat.preview', draft()); } catch { /* fine */ } frame.src = `${page}?notips=1&feat=1`; sizeTwin(); twin.src = `${page}?notips=1&feat=1&twin=1`; };
        /* Fill in the other layout's selector for a rule made on this one. true: it is covered there. */
        const coverOther = (r) => {
          const other = size === 'computer' ? 'phone' : 'computer', key = other === 'phone' ? 'selPhone' : 'sel';
          if (!r.devices.includes(other)) return true;        // switched off for that device on purpose
          if (r[key]) return true;
          const d = twinDoc();
          const found = d ? matchIn(d, r, size) : null;
          if (found) { r[key] = found; return true; }
          return false;                                        // the page still finds it by its words there, if it can
        };

        const fit = () => {
          const [W, H] = SIZES[size];
          scale = Math.min((stage.clientWidth - 2) / W, (stage.clientHeight - 2) / H, 1);
          box.style.width = `${W * scale}px`; box.style.height = `${H * scale}px`;
          frame.style.width = `${W}px`; frame.style.height = `${H}px`; frame.style.transform = `scale(${scale})`;
          mark();
        };
        const boxAt = (node, target) => {
          if (!target || !target.isConnected) { node.hidden = true; return; }
          const r = target.getBoundingClientRect();
          node.hidden = false;
          Object.assign(node.style, { left: `${r.left * scale}px`, top: `${r.top * scale}px`, width: `${r.width * scale}px`, height: `${r.height * scale}px` });
        };
        const doc = () => { try { return frame.contentDocument; } catch { return null; } };
        const chosenEl = () => { const d = doc(); if (!d || !sel) return null; return (d.defaultView.Features ? d.defaultView.Features.find(sel, d) : [])[0] || null; };
        const mark = () => { boxAt(chosen, picking || chosenEl()); };

        frame.addEventListener('load', () => {
          const d = doc(); if (!d) return;
          const w = d.defaultView;
          const path = w.location.pathname.replace(/\/+$/, '') || '/';
          if (!w.location.search.includes('notips')) { w.location.replace(`${path}?notips=1&feat=1`); return; }
          page = path; pageSel.value = data.pages.some((p) => p.href === path) ? path : pageSel.value;
          d.documentElement.classList.toggle('feat-picking', pickMode);
          /* Hover shows what a click would pick; a click picks it (and does nothing else). */
          d.addEventListener('mousemove', (e) => { if (pickMode) boxAt(hover, e.target); }, true);
          d.addEventListener('mouseleave', () => { hover.hidden = true; }, true);
          d.addEventListener('scroll', () => { hover.hidden = true; mark(); }, true);
          d.addEventListener('click', (e) => {
            if (!pickMode || e.altKey) return;   // "Use the page" (or Alt+click): the click works as normal
            e.preventDefault(); e.stopPropagation();
            pick(e.target);
          }, true);
          setTimeout(mark, 400); setTimeout(mark, 1200);
          if (afterLoad) { const f = afterLoad; afterLoad = null; setTimeout(() => f(d), 300); }
          paintSide();
        });

        const pick = (target) => {
          picking = target;
          const s = selectorFor(target), key = size === 'phone' ? 'selPhone' : 'sel';
          /* Waiting for the same part on the other layout ("Also apply on …" could not find it): this is it. */
          if (linking) { const r = linking; linking = null; r[key] = s; if (!r.devices.includes(size)) r.devices.push(size); sel = r; changed(); toast(`Linked: it now applies on the ${size} too.`, 'good'); load(); paint(); return paintSide(); }
          const existing = rules.find((r) => (r.page === page || r.page === 'all') && (r[key] === s));
          const link = target.closest('a[href]');
          sel = existing || { id: newId(), page, sel: '', selPhone: '', devices: ['computer', 'phone'], href: link && link === target ? link.getAttribute('href') : '', text: '', name: nameOf(target), state: 'off', rename: '', soon: 'Coming soon', note: '', groups: ['guests', 'students', 'staff'], people: [], except: [], fresh: true };
          if (!existing) { sel[key] = s; sel.text = (target.dataset.featOrig || target.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120); }
          mark(); paintSide();
        };

        /* The options for the part that is picked. */
        function paintSide() {
          if (!sel) {
            const here = rules.filter((r) => r.page === page || r.page === 'all');
            return fill(side,
              el('h4', {}, 'Click any part of the page'),
              el('p.hintline', {}, 'Hover to see what you would pick, then click or tap it. Use “Bigger area” afterwards to take what it sits in. To open a menu or go to another page first, switch to “Use the page”, then back to “Pick a part”.'),
              here.length ? el('div.ft-here', {}, el('h5', {}, 'Already changed here'), here.map((r) => el('button.ft-hererow', { type: 'button', onclick: () => { sel = r; picking = null; mark(); paintSide(); } },
                el('b', { text: r.name || r.text || 'A part' }), el('small', { text: `${r.state === 'soon' ? r.soon : SAY[r.state]}${r.rename ? ` · “${r.rename}”` : ''}` })))) : null);
          }
          const r = sel;
          const stateBox = el('div.ft-states', { role: 'radiogroup', 'aria-label': 'What happens to it' }, STATES.map(([k, label, hint]) =>
            el('label.ft-state', {}, el('input', { type: 'radio', name: 'ft-state', checked: r.state === k, onchange: () => { r.state = k; paintSide(); } }), el('span', {}, el('b', { text: label }), el('small', { text: hint })))));
          const input = (val, ph, onv, max = 80) => { const i = el('input', { type: 'text', value: val || '', placeholder: ph, maxlength: max }); i.oninput = () => onv(i.value); return i; };
          const peopleField = (key, label) => {
            const box = el('div.ft-people');
            const draw = () => fill(box, r[key].map((w) => el('span.ft-chip', {}, nameOfWho(w), el('button', { type: 'button', 'aria-label': `Remove ${nameOfWho(w)}`, onclick: () => { r[key] = r[key].filter((x) => x !== w); draw(); } }, '×'))),
              el('button.btn-sm', { type: 'button', onclick: (e) => Menu.open(e.currentTarget, data.people.filter((p) => !r[key].includes(p.who)).slice(0, 200).map((p) => ({ label: p.name, hint: p.sub, onClick: () => { r[key].push(p.who); draw(); } })), { title: label }) }, 'Add a person'));
            draw();
            return el('div.field', {}, el('span', {}, label), box);
          };
          fill(side,
            el('div.ft-pickhead', {},
              el('div', {}, el('small', {}, r.fresh ? 'Picked' : 'Changing'), el('h4', { text: r.name || 'This part' })),
              el('div.btnrow', {},
                picking && picking.parentElement && picking.parentElement.tagName !== 'BODY' ? el('button.btn-sm', { type: 'button', title: 'Take what it sits in instead', onclick: () => pick(picking.parentElement) }, 'Bigger area') : null,
                el('button.btn-sm.btn-quiet', { type: 'button', onclick: () => { sel = null; picking = null; mark(); paintSide(); } }, 'Pick another'))),
            el('div.field', {}, el('span', {}, 'What happens to it'), stateBox),
            r.state === 'soon' ? el('label.field', {}, el('span', {}, 'Words to show'), input(r.soon, 'Coming soon', (v) => { r.soon = v; }, 40)) : null,
            /* How it looks: picked to suit what it is, or chosen. */
            r.state === 'soon' || r.state === 'off' ? (() => {
              const target = picking || chosenEl();
              let auto = 'badge';
              try { const w = doc() && doc().defaultView; if (target && w && w.Features) { const was = target.dataset.featLook; auto = w.Features.lookFor(target, {}); if (was && !r.look) auto = was; } } catch { /* fine */ }
              const LOOKS = [['badge', 'Small badge', 'A pill next to its words. For links, tabs and buttons.'], ['tag', 'Corner tag', 'Dimmed, with a tag in its top corner. For cards and boxes.'], ['cover', 'Cover', 'Frosted over with the words in the middle. For big areas.']];
              const name = (LOOKS.find((x) => x[0] === auto) || LOOKS[0])[1];
              return el('div.field', {}, el('span', {}, 'Look'),
                el('div.ft-looks', { role: 'radiogroup', 'aria-label': 'Look' },
                  el('label.ft-look', {}, el('input', { type: 'radio', name: 'ft-look', checked: !r.look || r.look === 'auto', onchange: () => { r.look = 'auto'; } }), el('span', {}, el('b', {}, 'Automatic'), el('small', { text: `Suits what it is — here: ${name}` }))),
                  LOOKS.map(([k, label, hint]) => el('label.ft-look', {}, el('input', { type: 'radio', name: 'ft-look', checked: r.look === k, onchange: () => { r.look = k; } }), el('span', {}, el('b', { text: label }), el('small', { text: hint }))))));
            })() : null,
            r.state !== 'hidden' ? el('label.field', {}, el('span', {}, 'Show it with a different name (optional)'), input(r.rename, 'Leave empty to keep its name', (v) => { r.rename = v; })) : null,
            r.state === 'off' || r.state === 'soon' ? el('label.field', {}, el('span', {}, 'Message when somebody presses it (optional)'), input(r.note, r.state === 'soon' ? 'Coming soon.' : 'This is not available.', (v) => { r.note = v; }, 160)) : null,
            el('div.field', {}, el('span', {}, 'Who it is changed for'),
              el('div.ft-groups', {}, GROUPS.map(([k, label]) => el('label.check', {}, el('input', { type: 'checkbox', checked: r.groups.includes(k), onchange: (e) => { r.groups = e.target.checked ? r.groups.concat(k) : r.groups.filter((x) => x !== k); } }), el('span', { text: label })))),
              el('small.hintline', {}, 'Everybody else sees it as normal. You, the owner, always see the real site.')),
            peopleField('people', 'Also for these people'),
            peopleField('except', 'But not for these people'),
            (() => {
              const other = size === 'computer' ? 'phone' : 'computer';
              const devs = r.devices || ['computer', 'phone'];
              const also = async () => {
                if (r.fresh) { delete r.fresh; rules.push(r); changed(); }
                size = other; paintSize(); fit();
                afterLoad = (d) => {
                  const found = matchIn(d, r, other === 'phone' ? 'computer' : 'phone');
                  if (found) { r[other === 'phone' ? 'selPhone' : 'sel'] = found; if (!r.devices.includes(other)) r.devices.push(other); changed(); paint(); toast(`Done — it applies on the ${other} too.`, 'good'); load(); }
                  else { linking = r; toast(`Could not find it on the ${other} by itself. Tap it in this ${other} preview to link it.`, ''); }
                  paintSide();
                };
                load();
              };
              return el('div.field.ft-devices', {}, el('span', {}, 'Applies on'),
                el('div.ft-groups', {}, [['computer', 'Computer'], ['phone', 'Phone']].map(([k, label]) => {
                  /* Known on that device already (picked there, matched, or a link that is found anywhere)? */
                  const known = !!(k === 'phone' ? r.selPhone : r.sel) || !!r.href;
                  return el('label.check', {}, el('input', { type: 'checkbox', checked: devs.includes(k), onchange: (e) => {
                    if (e.target.checked && !known) {
                      e.target.checked = false;
                      if (k !== size) return also();
                      /* This very preview: find it here now. */
                      const found = doc() && matchIn(doc(), r, size === 'phone' ? 'computer' : 'phone');
                      if (!found) { linking = r; toast(`Tap it in this ${size} preview to link it.`, ''); return paintSide(); }
                      r[k === 'phone' ? 'selPhone' : 'sel'] = found;
                    }
                    r.devices = e.target.checked ? Array.from(new Set(devs.concat(k))) : devs.filter((x) => x !== k);
                    if (!r.devices.length) r.devices = [k === 'phone' ? 'computer' : 'phone'];
                    if (!r.fresh) { changed(); paint(); load(); }
                    paintSide();
                  } }), el('span', { text: label }));
                })),
                !devs.includes(other) ? el('button.btn-sm', { type: 'button', onclick: also }, `Also apply on ${other}`)
                  : !r.fresh && !r[other === 'phone' ? 'selPhone' : 'sel'] ? el('button.btn-sm', { type: 'button', onclick: also }, `Find it on ${other}`) : null,
                linking === r ? el('small.hintline', {}, `Tap the same part in the ${size} preview to link it.`) : null);
            })(),
            el('label.check.ft-every', {}, el('input', { type: 'checkbox', checked: r.page === 'all', onchange: (e) => { r.page = e.target.checked ? 'all' : page; } }), el('span', {}, 'On every page (for parts that are on every page, like the nav bar)')),
            el('div.btnrow.ft-apply', {},
              !r.fresh ? el('button.btn-quiet', { type: 'button', onclick: () => { rules = rules.filter((x) => x.id !== r.id); changed(); sel = null; picking = null; load(); paint(); paintSide(); } }, 'Back to normal') : null,
              el('span.spacer'),
              el('button.btn-primary', { type: 'button', onclick: () => {
                if (!r.groups.length && !r.people.length) return toast('Choose who it is changed for.', 'bad');
                const wasFresh = !!r.fresh;
                if (r.fresh) { delete r.fresh; rules.push(r); }
                const both = coverOther(r), other = size === 'computer' ? 'phone' : 'computer';
                changed(); picking = null; load(); paint(); paintSide();
                toast(!r.devices.includes(other) ? 'Shown in the preview. Press Save to put it on the site.'
                  : both ? `Applied on computer and phone. Press Save to put it on the site.`
                  : `Applied here. On the ${other} it could not be found by itself — open the ${other === 'phone' ? 'Phone' : 'Computer'} tab and use “Also apply” to tap it there.`, both ? 'good' : '');
                void wasFresh;
              } }, r.fresh ? 'Apply' : 'Update')));
        }

        const pageSel = el('select', { 'aria-label': 'Page' }, data.pages.map((p) => el('option', { value: p.href, selected: p.href === page }, p.label)));
        pageSel.onchange = () => { page = pageSel.value; sel = null; picking = null; load(); paintSide(); };
        const sizeSw = el('div.ck-fmt.pe-size', { role: 'group', 'aria-label': 'Screen' });
        /* Pick a part, or use the page as normal (open its menu, follow a link) and come back. */
        const modeSw = el('div.ck-fmt.pe-size', { role: 'group', 'aria-label': 'What a click does' });
        const paintMode = () => {
          fill(modeSw, [[true, 'Pick a part'], [false, 'Use the page']].map(([v, label]) => el('button', { type: 'button', 'aria-pressed': pickMode === v ? 'true' : 'false', onclick: () => { pickMode = v; hover.hidden = true; const d = doc(); if (d) d.documentElement.classList.toggle('feat-picking', v); paintMode(); } }, label)));
        };
        paintMode();
        const paintSize = () => fill(sizeSw, [['computer', 'Computer'], ['phone', 'Phone']].map(([k, label]) =>
          el('button', { type: 'button', 'aria-pressed': size === k ? 'true' : 'false', onclick: () => { size = k; paintSize(); fit(); load(); } }, label)));
        const close = () => { removeEventListener('resize', fit); try { localStorage.removeItem('bell.feat.preview'); } catch { /* fine */ } back.remove(); };
        const back = el('div.pe-back', { role: 'dialog', 'aria-label': 'Pick a part of the page' },
          el('div.pe-panel.ft-panel', {},
            el('div.pe-top', {},
              el('h3', {}, 'Features'),
              el('label.pe-field', {}, el('span', {}, 'Page'), pageSel),
              sizeSw,
              modeSw,
              el('span.spacer'),
              el('button.btn-quiet', { type: 'button', onclick: close }, 'Close'),
              el('button.btn-primary', { type: 'button', onclick: async (e) => { if (await Staff.busy(e.target, 'Saving…', () => save())) close(); } }, 'Save')),
            el('div.ft-body', {}, stage, side), twin));
        document.body.append(back);
        paintSize(); load(); paintSide();
        requestAnimationFrame(fit);
        addEventListener('resize', fit);
      }

      fill(host,
        Staff.header('Features', 'Switch off, mark “Coming soon”, hide or rename any part of the site — for everybody or only some people. You always see the real site.'),
        el('div.view-body', {},
          el('div.btnrow', {}, el('button.btn-primary', { type: 'button', onclick: () => picker('/') }, 'Pick on a page'), el('span.spacer'), saveBtn),
          el('p.hintline', {}, 'This changes what the pages show and let people press. To stop somebody reaching a whole page, use Tabs; to stop them doing something on the server, use Permissions.'),
          listBox));
      paint();
    },
  });
})();
