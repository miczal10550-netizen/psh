/* The emoji picker: every standard emoji, grouped, with a search box and the
   ones you used last. One panel for the whole page, opened next to whatever
   button asked for it:  EmojiPicker.open(button, (emoji) => ...).

   The list itself is in emoji-data.js. Without it (a page that did not load
   it) a short built-in set is used instead. */
const EmojiPicker = (() => {
  const RECENT = 'bell.emoji.recent';
  const TAB = { Recent: '🕘', Smileys: '😀', People: '👋', Nature: '🐻', Food: '🍔', Travel: '🚗', Activities: '⚽', Objects: '💡', Symbols: '❤️', Flags: '🏳️' };
  const FALLBACK = '😀 😂 🙂 😉 😅 😎 🤔 😮 😢 😡 👍 👎 👏 🙏 👀 💪 ✅ ❌ ❗ ❓ 🎉 🔥 ⭐ ❤️ 🔔 ⏰ 📅 📌 📎 📝 🍕 🚌 🏫 📚 💡 ⚠️'.split(' ');

  let groups = null;      // [{ g, e: [[emoji, name]] }]
  let panel = null, scroller = null, search = null, tabs = null, onPick = null, anchor = null;

  function load() {
    if (groups) return;
    const data = window.EMOJI_DATA;
    groups = Array.isArray(data) && data.length
      ? data.map((g) => ({ g: g.g, e: g.e.map((x) => { const i = x.indexOf('|'); return [x.slice(0, i), x.slice(i + 1)]; }) }))
      : [{ g: 'Smileys', e: FALLBACK.map((ch) => [ch, '']) }];
  }

  const recent = () => {
    try { const list = JSON.parse(Store.get(RECENT, '[]')); return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, 27) : []; }
    catch { return []; }
  };
  const remember = (ch) => Store.set(RECENT, JSON.stringify([ch, ...recent().filter((x) => x !== ch)].slice(0, 27)));

  const button = (ch, name) => el('button', { type: 'button', title: name || null, 'aria-label': name || ch, dataset: { e: ch } }, ch);
  const section = (title, list) => el('section', { dataset: { g: title } }, el('h4', { text: title }), el('div.ep-grid', {}, list.map(([ch, name]) => button(ch, name))));

  function paint(query) {
    const q = (query || '').trim().toLowerCase();
    if (q) {
      const hits = [];
      for (const g of groups) for (const e of g.e) { if (e[1].includes(q)) hits.push(e); if (hits.length >= 240) break; }
      fill(scroller, hits.length ? section(`Results for “${q}”`, hits) : el('div.ep-none', {}, 'No emoji matches that.'));
      tabs.hidden = true;
      return;
    }
    tabs.hidden = false;
    const names = new Map(groups.flatMap((g) => g.e));
    const used = recent().map((ch) => [ch, names.get(ch) || '']);
    fill(scroller, used.length ? section('Recent', used) : null, groups.map((g) => section(g.g, g.e)));
    fill(tabs, [...(used.length ? ['Recent'] : []), ...groups.map((g) => g.g)].map((g) =>
      el('button', { type: 'button', title: g, 'aria-label': g, onclick: () => { const s = scroller.querySelector(`section[data-g="${g}"]`); if (s) scroller.scrollTop = s.offsetTop - scroller.offsetTop; } }, TAB[g] || g[0])));
    scroller.scrollTop = 0;
  }

  function build() {
    load();
    search = el('input', { type: 'search', placeholder: 'Search emoji…', 'aria-label': 'Search emoji', autocomplete: 'off', oninput: debounce(() => paint(search.value), 100) });
    tabs = el('div.ep-tabs');
    scroller = el('div.ep-scroll', {
      onclick: (e) => {
        const b = e.target.closest('button[data-e]');
        if (!b) return;
        const pick = onPick;
        remember(b.dataset.e);
        close();
        if (pick) pick(b.dataset.e);
      },
    });
    panel = el('div.emojipicker', { role: 'dialog', 'aria-label': 'Emoji' }, el('div.ep-top', {}, search), tabs, scroller);
  }

  function place() {
    if (!anchor || !panel) return;
    if (window.innerWidth <= 620) { panel.classList.add('sheet'); panel.style.left = panel.style.top = ''; return; }
    panel.classList.remove('sheet');
    const r = anchor.getBoundingClientRect();
    const w = 352, h = 400;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    const top = r.top > h + 16 ? r.top - h - 8 : Math.min(window.innerHeight - h - 8, r.bottom + 8);
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(8, top)}px`;
  }

  const outside = (e) => { if (panel && !panel.contains(e.target) && e.target !== anchor && !(anchor && anchor.contains(e.target))) close(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  function close() {
    if (!panel || !panel.isConnected) return;
    panel.remove();
    onPick = null; anchor = null;
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', onKey);
  }

  function open(from, pick) {
    if (panel && panel.isConnected && anchor === from) return close();
    if (!panel) build();
    close();
    anchor = from; onPick = pick;
    search.value = '';
    document.body.append(panel);
    paint('');
    place();
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey);
    if (!isTouch()) search.focus();
  }

  return { open, close, isOpen: () => !!(panel && panel.isConnected) };
})();
window.EmojiPicker = EmojiPicker;
