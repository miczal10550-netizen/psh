/* The announcements page. Opening it is what "reading" them means: the newest
   one is remembered in this browser, and the number next to the tab goes. */

(async function boot() {
  const cfg = await loadConfig();
  if (cfg.blocked) return location.reload();

  document.title = `${W('ann.title', 'Announcements')} · ${cfg.site.siteName}`;
  const seenBefore = Number(Store.get('psh.ann.seen', '0')) || 0;
  const data = await api.get('/api/announcements');

  // Mark them read before the top bar is drawn, so the number is already gone.
  const newest = data.items.reduce((max, a) => Math.max(max, a.id), seenBefore);
  Store.set('psh.ann.seen', newest);

  $('#chrome').replaceWith(Chrome.buildTopbar({
    site: cfg.site, user: cfg.user, current: '/announcements', lastUpdated: cfg.lastUpdated,
    announcements: cfg.announcements,
  }));
  Notice.attach(cfg);

  fill($('#head'),
    el('h1', { text: W('ann.title', 'Announcements') }),
    el('p', { text: W('ann.blurb', 'News from the people who run this site.') }));

  fill($('#list'), data.items.length
    ? data.items.map((a) => el(`article.panel.ann${a.id > seenBefore ? '.fresh' : ''}`, {},
        el('div.ann-head', {},
          a.id > seenBefore ? el('span.pill.solid', { text: W('ann.new', 'New') }) : null,
          a.title ? el('h2', { text: a.title }) : null,
          el('span.when', { text: whenFull(a.createdAt) })),
        el('p', { text: a.body })))
    : el('div.panel', {}, el('div.empty', { text: W('ann.empty', 'No announcements right now.') })));

  Chrome.refreshPips(cfg.user, cfg.site);
})().catch((e) => toast(e.message, 'bad'));
