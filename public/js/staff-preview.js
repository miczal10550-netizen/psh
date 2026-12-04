/* Staff -> Beta Preview: for beta testers. Any page of the site, shown here in
   the beta UI, the current UI, or both side by side, at the size of a computer,
   a tablet or a phone. Looking does not change what the tester's own browser
   is switched to. Shown to the owner and to anybody let into the beta. */
(() => {
  const { el, fill } = window.UI;
  const PAGES = [['/', 'Countdown'], ['/schedule', 'Schedule'], ['/calendar', 'Calendar'], ['/clock', 'Clock'], ['/lost-found', 'Lost & Found'],
    ['/my-stuff', 'My Stuff'], ['/announcements', 'Announcements'], ['/polls', 'Polls'], ['/staff', 'Staff Console']];
  const SIZES = { computer: ['Computer', 1366, 800], tablet: ['Tablet', 820, 1100], phone: ['Phone', 390, 800] };
  const VIEWS = { beta: 'Beta', current: 'Current', both: 'Side by Side' };
  const keep = (k, v) => { try { if (v === undefined) return localStorage.getItem(`bell.preview.${k}`); localStorage.setItem(`bell.preview.${k}`, v); } catch { /* private window */ } return null; };

  Staff.register({
    id: 'uipreview', label: 'Beta Preview', group: 'Site', when: (me) => !!(me && (me.isOwner || (me.ui && me.ui.access))),
    async render(host) {
      let page = PAGES.some(([p]) => p === keep('page')) ? keep('page') : '/';
      let size = SIZES[keep('size')] ? keep('size') : 'computer';
      let view = VIEWS[keep('view')] ? keep('view') : 'beta';
      const hasBeta = !!(Staff.me.ui && Staff.me.ui.hasBeta);
      const address = (which) => `${page}?ui=${which}`;

      const pick = el('select', { 'aria-label': 'Page', onchange: () => { page = pick.value; keep('page', page); paint(); } },
        PAGES.map(([p, name]) => el('option', { value: p, selected: p === page }, name)));
      const seg = (label, all, get, set) => el('div.seg', { role: 'tablist', 'aria-label': label },
        Object.entries(all).map(([k, v]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(get() === k), onclick: () => { set(k); paintBar(); paint(); } }, Array.isArray(v) ? v[0] : v)));
      const bar = el('div.pv-bar');
      const stage = el('div.pv-stage');
      function paintBar() {
        fill(bar,
          el('label.pv-field', {}, el('span', {}, 'Page'), pick),
          seg('Which UI', VIEWS, () => view, (k) => { view = k; keep('view', k); }),
          seg('Screen size', SIZES, () => size, (k) => { size = k; keep('size', k); }),
          el('span.spacer'),
          el('button.btn-sm', { type: 'button', onclick: paint }, 'Reload'),
          el('a.btn.btn-sm', { href: address(view === 'current' ? 'current' : 'beta'), target: '_blank', rel: 'noopener' }, 'Open in a new tab'));
      }

      /* A frame is drawn at the real width of the device and scaled down to fit the room there is. */
      function screen(which) {
        const [, w, h] = SIZES[size];
        const frame = el('iframe.pv-frame', { src: address(which), title: `${which === 'beta' ? 'Beta' : 'Current'} UI`, width: w, height: h, loading: 'lazy' });
        const fit = el('div.pv-fit', {}, frame);
        const box = el('div.pv-screen', {},
          el('div.pv-cap', {}, el(`span.pill.${which === 'beta' ? 'warn' : 'good'}`, { text: which === 'beta' ? 'Beta UI' : 'Current UI' }), el('span.pv-dim', { text: `${w} × ${h}` })),
          fit);
        const scale = () => {
          const room = fit.clientWidth; if (!room) return;
          const k = Math.min(1, room / w);
          frame.style.transform = `scale(${k})`;
          fit.style.height = `${Math.round(h * k)}px`;
          box.querySelector('.pv-dim').textContent = `${w} × ${h}${k < 1 ? ` · shown at ${Math.round(k * 100)}%` : ''}`;
        };
        new ResizeObserver(scale).observe(fit);
        return box;
      }
      function paint() {
        stage.dataset.view = view; stage.dataset.size = size;
        fill(stage, view === 'both' ? [screen('current'), screen('beta')] : [screen(view)]);
      }

      paintBar(); paint();
      fill(host,
        Staff.header('Beta Preview', 'Look at any page in the beta UI, the current UI, or both side by side. Looking here does not change what your own browser is switched to.'),
        el('div.view-body', {},
          hasBeta ? null : el('p.note', {}, 'There is no beta UI on this site yet, so both look the same until one is installed.'),
          el('section.panel.pv-panel', {}, bar, stage)));
    },
  });
})();
