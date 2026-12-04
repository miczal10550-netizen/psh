/* Flashcards: make sets of cards (a term on one side, its definition on the
   other) and go over them -- flip, next, back, shuffle, star the hard ones and
   go over just those. No tests or scores: just the cards.

   An account's sets are kept on the account, encrypted (routes/mine.js); a
   guest's stay in this browser. */
(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();
  document.title = `Flashcards · ${cfg.site.siteName}`;
  $('#chrome').replaceWith(Chrome.buildTopbar({ site: cfg.site, user: cfg.user, current: '/my-stuff', lastUpdated: cfg.lastUpdated, announcements: cfg.announcements }));
  Notice.attach(cfg);
  const account = !!(cfg.user && cfg.user.studentId && !cfg.user.preview);

  /* ------------------------------- where sets live ------------------------------- */
  const LOCAL = 'bell.mine.flash';
  const readLocal = () => { try { const v = JSON.parse(Store.get(LOCAL, '[]') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const store = account ? {
    list: async () => (await api.get('/api/mine/flash')).items,
    save: async (id, data) => api.put(`/api/mine/flash/${id}`, { data }),
    remove: async (id) => api.del(`/api/mine/flash/${id}`),
  } : {
    list: async () => readLocal(),
    save: async (id, data) => { const all = readLocal().filter((x) => x.id !== id); all.unshift({ id, data, updatedAt: new Date().toISOString() }); Store.set(LOCAL, JSON.stringify(all)); },
    remove: async (id) => Store.set(LOCAL, JSON.stringify(readLocal().filter((x) => x.id !== id))),
  };
  const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  let sets = [];
  const head = $('#head'), pane = $('#list');
  const load = async () => { sets = await store.list(); };

  /* ------------------------------------ the list ------------------------------------ */
  function showList() {
    history.replaceState(null, '', '/flashcards');
    fill(head,
      el('a.bp-back', { href: '/my-stuff' }, `← ${W('nav.mystuff', 'My Stuff')}`),
      el('div.fc-headrow', {}, el('h1', {}, 'Flashcards'), el('button.btn-primary', { type: 'button', onclick: () => edit(null) }, '+ New set')),
      el('p', {}, 'Your sets are kept on your account, readable only by you.'));
    fill(pane, sets.length
      ? el('div.fc-sets', {}, sets.map((s) => {
          const d = s.data || {}, n = (d.cards || []).length, starred = (d.cards || []).filter((c) => c.star).length;
          return el('div.fc-set', {},
            el('button.fc-setmain', { type: 'button', onclick: () => study(s), disabled: !n },
              el('b', { text: d.title || 'Untitled set' }),
              el('small', { text: [plural(n, 'card'), starred ? `${starred} starred` : null, d.about || null].filter(Boolean).join(' · ') })),
            el('div.fc-setacts', {},
              el('button.btn-primary.btn-sm', { type: 'button', disabled: !n, onclick: () => study(s) }, 'Study'),
              el('button.btn-sm', { type: 'button', onclick: () => edit(s) }, 'Edit'),
              el('button.btn-sm.btn-quiet', { type: 'button', 'aria-label': `More for ${d.title || 'this set'}`, onclick: (e) => Menu.open(e.currentTarget, [
                { label: 'Make a Copy', onClick: async () => { try { await store.save(newId(), { ...d, title: `${d.title || 'Untitled set'} (copy)` }); await load(); showList(); } catch (err) { toast(err.message, 'bad'); } } },
                { label: 'Delete Set', danger: true, onClick: async () => {
                  if (!(await confirmBox({ title: `Delete “${d.title || 'Untitled set'}”?`, body: `Its ${plural(n, 'card')} are deleted for good.`, confirmLabel: 'Delete', danger: true }))) return;
                  try { await store.remove(s.id); await load(); showList(); toast('Set deleted.', 'good'); } catch (err) { toast(err.message, 'bad'); }
                } },
              ], { title: d.title || 'Set' }) }, Icon('more'))));
        }))
      : el('div.panel', {}, el('div.empty.fc-empty', {},
          el('p', {}, 'No sets yet. Make one: a term on the front, what it means on the back.'),
          el('button.btn-primary', { type: 'button', onclick: () => edit(null) }, 'Make your first set'))));
  }

  /* ------------------------------------ the editor ------------------------------------ */
  function edit(set) {
    const id = set ? set.id : newId();
    const d = set ? JSON.parse(JSON.stringify(set.data || {})) : { title: '', about: '', cards: [] };
    if (!d.cards.length) d.cards = [{ id: newId(), f: '', b: '' }, { id: newId(), f: '', b: '' }, { id: newId(), f: '', b: '' }];
    let dirty = false;
    const mark = () => { dirty = true; };
    const title = el('input.fc-title', { type: 'text', maxlength: 120, value: d.title || '', placeholder: 'Title, like “Biology — cells”', 'aria-label': 'Title' });
    title.oninput = () => { d.title = title.value; mark(); };
    const about = el('input', { type: 'text', maxlength: 200, value: d.about || '', placeholder: 'Description (optional)', 'aria-label': 'Description' });
    about.oninput = () => { d.about = about.value; mark(); };
    const rows = el('div.fc-rows');
    const grow = (t) => { t.style.height = 'auto'; t.style.height = `${Math.min(220, t.scrollHeight + 2)}px`; };
    const paintRows = () => fill(rows, d.cards.map((c, i) => {
      const f = el('textarea', { rows: 1, maxlength: 600, placeholder: 'Term', 'aria-label': `Card ${i + 1} term` }); f.value = c.f;
      const b = el('textarea', { rows: 1, maxlength: 1200, placeholder: 'Definition', 'aria-label': `Card ${i + 1} definition` }); b.value = c.b;
      f.oninput = () => { c.f = f.value; grow(f); mark(); };
      b.oninput = () => { c.b = b.value; grow(b); mark(); };
      /* Tab from the last definition makes a new card, like on Quizlet. */
      b.addEventListener('keydown', (e) => { if (e.key === 'Tab' && !e.shiftKey && i === d.cards.length - 1) { e.preventDefault(); addCard(); } });
      setTimeout(() => { grow(f); grow(b); }, 0);
      return el('div.fc-row', {},
        el('span.fc-num', { text: String(i + 1) }),
        el('div.fc-sides', {}, el('label.fc-side', {}, el('small', {}, 'Term'), f), el('label.fc-side', {}, el('small', {}, 'Definition'), b)),
        el('div.fc-rowacts', {},
          el('button.btn-quiet.btn-sm', { type: 'button', 'aria-label': `Move card ${i + 1} up`, disabled: i === 0, onclick: () => { d.cards.splice(i - 1, 0, d.cards.splice(i, 1)[0]); mark(); paintRows(); } }, '↑'),
          el('button.btn-quiet.btn-sm', { type: 'button', 'aria-label': `Delete card ${i + 1}`, onclick: () => { d.cards.splice(i, 1); mark(); paintRows(); } }, '×')));
    }));
    const addCard = () => { d.cards.push({ id: newId(), f: '', b: '' }); mark(); paintRows(); const last = rows.lastElementChild; if (last) last.querySelector('textarea').focus(); };
    paintRows();

    /* Paste a list: one card a line, the term and definition split by a tab,
       " - ", " – ", " — " or ":" (a copied Quizlet set uses tabs). */
    const importBox = () => {
      const area = el('textarea.fc-import', { rows: 8, placeholder: 'mitochondria\tmakes energy for the cell\nnucleus - holds the DNA\nribosome: makes proteins' });
      const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.modal', { role: 'dialog', 'aria-label': 'Import cards' },
        el('h3', {}, 'Import cards'),
        el('p.hintline', {}, 'One card a line. Put a tab, a dash or a colon between the term and the definition.'),
        area,
        el('div.modal-actions', {},
          el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'),
          el('button.btn-primary', { type: 'button', onclick: () => {
            const got = area.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
              const m = /^(.+?)(?:\t+|\s+[-–—]\s+|\s*:\s+)(.+)$/.exec(line);
              return m ? { id: newId(), f: m[1].trim().slice(0, 600), b: m[2].trim().slice(0, 1200) } : { id: newId(), f: line.slice(0, 600), b: '' };
            });
            if (!got.length) return toast('Nothing to import.', 'bad');
            d.cards = d.cards.filter((c) => c.f.trim() || c.b.trim()).concat(got); mark(); paintRows(); back.remove();
            toast(`${plural(got.length, 'card')} added.`, 'good');
          } }, 'Add cards'))));
      document.body.append(back); setTimeout(() => area.focus(), 30);
    };

    const save = async (e) => {
      const cards = d.cards.map((c) => ({ ...c, f: c.f.trim(), b: c.b.trim() })).filter((c) => c.f || c.b);
      if (!cards.length) return toast('Add at least one card.', 'bad');
      if (cards.length > 500) return toast('A set holds up to 500 cards. Split it into two sets.', 'bad');
      e.target.disabled = true;
      try { await store.save(id, { title: (d.title || '').trim() || 'Untitled set', about: (d.about || '').trim(), cards }); dirty = false; await load(); toast('Set saved.', 'good'); showList(); }
      catch (err) { e.target.disabled = false; toast(err.message, 'bad'); }
    };
    const leave = async () => { if (dirty && !(await confirmBox({ title: 'Leave without saving?', body: 'What you changed in this set is lost.', confirmLabel: 'Leave', danger: true }))) return; showList(); };

    fill(head,
      el('button.bp-back', { type: 'button', onclick: leave }, '← Flashcards'),
      el('h1', {}, set ? 'Edit set' : 'New set'));
    fill(pane, el('div.panel', {}, el('div.panel-body.fc-edit', {},
      title, about,
      rows,
      el('div.fc-editfoot', {},
        el('button.btn', { type: 'button', onclick: addCard }, '+ Add card'),
        el('button.btn.btn-quiet', { type: 'button', onclick: importBox }, 'Import a list'),
        el('span.spacer'),
        el('button.btn-quiet', { type: 'button', onclick: leave }, 'Cancel'),
        el('button.btn-primary', { type: 'button', onclick: save }, 'Save set')))));
    if (!set) setTimeout(() => title.focus(), 30);
  }

  /* ------------------------------------ studying ------------------------------------ */
  function study(set) {
    const d = set.data || { cards: [] };
    const pref = (() => { try { return JSON.parse(Store.get('bell.flash.pref', '{}') || '{}'); } catch { return {}; } })();
    let backFirst = !!pref.backFirst, starredOnly = false, shuffled = false;
    let order = [], at = 0, flipped = false;
    const savePref = () => Store.set('bell.flash.pref', JSON.stringify({ backFirst }));
    const build = () => {
      order = d.cards.map((c, i) => i).filter((i) => !starredOnly || d.cards[i].star);
      if (shuffled) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      at = Math.min(at, Math.max(0, order.length - 1)); flipped = false;
    };
    build();
    const saveStars = async () => { try { await store.save(set.id, d); } catch (err) { toast(err.message, 'bad'); } };

    const cardBox = el('div.fc-card', { role: 'button', tabindex: 0, 'aria-label': 'Flip the card' });
    const count = el('span.fc-count');
    const bar = el('div.fc-bar', {}, el('i'));
    const starBtn = el('button.fc-star', { type: 'button' });
    const paint = () => {
      if (!order.length) {
        fill(cardBox, el('div.fc-face.front', {}, el('p', {}, starredOnly ? 'No starred cards. Star the hard ones while you study.' : 'This set has no cards.')));
        count.textContent = '0 / 0'; bar.firstChild.style.width = '0%'; starBtn.hidden = true; return;
      }
      const c = d.cards[order[at]];
      const front = backFirst ? c.b : c.f, back = backFirst ? c.f : c.b;
      cardBox.classList.toggle('flipped', flipped);
      fill(cardBox,
        el('div.fc-face.front', {}, el('small', {}, backFirst ? 'Definition' : 'Term'), el('p', { text: front || '—' })),
        el('div.fc-face.back', {}, el('small', {}, backFirst ? 'Term' : 'Definition'), el('p', { text: back || '—' })));
      count.textContent = `${at + 1} / ${order.length}`;
      bar.firstChild.style.width = `${((at + 1) / order.length) * 100}%`;
      starBtn.hidden = false;
      starBtn.setAttribute('aria-pressed', c.star ? 'true' : 'false');
      starBtn.title = c.star ? 'Starred: press to unstar' : 'Star this card';
      fill(starBtn, el('span', { text: c.star ? '★' : '☆' }), el('span', {}, c.star ? 'Starred' : 'Star'));
    };
    const flip = () => { if (!order.length) return; flipped = !flipped; cardBox.classList.toggle('flipped', flipped); };
    const go = (n) => { if (!order.length) return; at = (at + n + order.length) % order.length; flipped = false; paint(); };
    cardBox.onclick = flip;
    starBtn.onclick = () => { const c = d.cards[order[at]]; c.star = !c.star; paint(); saveStars(); };

    const toggle = (label, on, change) => {
      const b = el('button.fc-toggle', { type: 'button', 'aria-pressed': on ? 'true' : 'false' }, label);
      b.onclick = () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', v ? 'true' : 'false'); change(v); };
      return b;
    };

    /* Keys: space or up/down flips, left and right move. Swiping on a phone moves too. */
    const onKey = (e) => {
      if (!document.body.contains(cardBox) || e.target.closest('input, textarea')) return;
      if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); flip(); }
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    document.addEventListener('keydown', onKey);
    let sx = null, sy = null;
    cardBox.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    cardBox.addEventListener('touchend', (e) => {
      if (sx === null) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
    });

    fill(head,
      el('button.bp-back', { type: 'button', onclick: () => { document.removeEventListener('keydown', onKey); showList(); } }, '← Flashcards'),
      el('div.fc-headrow', {}, el('h1', { text: d.title || 'Untitled set' }), el('button.btn-sm', { type: 'button', onclick: () => { document.removeEventListener('keydown', onKey); edit(set); } }, 'Edit')));
    fill(pane,
      el('div.fc-study', {},
        el('div.fc-top', {}, count, bar, starBtn),
        cardBox,
        el('div.fc-nav', {},
          el('button.fc-navbtn', { type: 'button', 'aria-label': 'Previous card', onclick: () => go(-1) }, '←'),
          el('button.btn-primary.fc-flip', { type: 'button', onclick: flip }, 'Flip'),
          el('button.fc-navbtn', { type: 'button', 'aria-label': 'Next card', onclick: () => go(1) }, '→')),
        el('div.fc-opts', {},
          toggle('Shuffle', shuffled, (v) => { shuffled = v; at = 0; build(); paint(); }),
          toggle('Starred only', starredOnly, (v) => { starredOnly = v; at = 0; build(); paint(); }),
          toggle('Definition first', backFirst, (v) => { backFirst = v; savePref(); flipped = false; paint(); })),
        el('p.fc-keys', {}, 'Space flips · ← → move · on a phone, swipe')));
    paint();
  }

  try { await load(); } catch (err) { fill(pane, el('div.notice.bad', { text: err.message })); return; }
  showList();
  Chrome.refreshPips(cfg.user, cfg.site);
})();
