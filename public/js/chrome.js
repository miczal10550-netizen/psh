/* The bar across the top of every page. Built in JS so there is one copy. */

/* h:mm:ss with a small am/pm, matching the clock style used everywhere else. */
/* The clock, in 12-hour (with am/pm) or 24-hour time -- this device's choice
   (switched on the Clock page; kept as bell.clock24). */
const clock24 = () => { try { return localStorage.getItem('bell.clock24') === '1'; } catch { return false; } };
function timeParts(d) {
  let h = d.getHours();
  const p = (n) => String(n).padStart(2, '0');
  if (clock24()) return { time: `${p(h)}:${p(d.getMinutes())}:${p(d.getSeconds())}`, suffix: '' };
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return { time: `${h}:${p(d.getMinutes())}:${p(d.getSeconds())}`, suffix };
}

const shortDate = (d) => d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

function updatedLabel(iso) {
  /* With no time to show, show nothing. (It used to say "Not saved yet", which
     on pages that simply did not pass a time read as if something of yours
     had not been saved.) */
  if (!iso) return '';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return `Schedule updated ${sameDay ? 'today' : d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ` +
         d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/* How many announcements this browser has not looked at yet. The newest id it
   has seen is remembered; anything posted since counts. Clearing the list on
   the staff side leaves nothing newer, so the number goes away on its own. */
function unseenAnnouncements(info) {
  const seen = Number(Store.get('psh.ann.seen', '0')) || 0;
  return ((info && info.ids) || []).filter((id) => id > seen).length;
}

/* Polls: the number on the Polls tab is how many open polls this browser has
   not seen yet. Opening the Polls page counts them as seen. A poll started
   while the page is open puts the tab in the top bar if it was not there. */
let openPolls = [];
const seenPolls = () => { try { const v = JSON.parse(Store.get('bell.polls.seen', '[]') || '[]'); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } };
function markPollsSeen(ids) { const s = seenPolls(); for (const id of ids || openPolls) s.add(id); Store.set('bell.polls.seen', JSON.stringify(Array.from(s).slice(-200))); paintPollPip(openPolls); }
function paintPollPip(ids) {
  openPolls = Array.isArray(ids) ? ids : openPolls;
  const seen = seenPolls(), n = location.pathname === '/polls' ? 0 : openPolls.filter((id) => !seen.has(id)).length;
  let pip = $('#pip-poll');
  if (!pip && openPolls.length) {
    const nav = $('.topnav');
    if (nav && !nav.querySelector('a[href="/polls"]')) {
      const a = el('a.navlink', { href: '/polls', title: 'Polls' }, Icon('check'), el('span.nl-text', { text: 'Polls' }), el('i.pip', { hidden: true, id: 'pip-poll' }));
      const before = nav.querySelector('a[href="/my-stuff"]');
      if (before) nav.insertBefore(a, before); else nav.append(a);
      pip = $('#pip-poll');
      window.dispatchEvent(new Event('resize'));   // the More menu measures again
    }
  }
  if (!pip) return;
  pip.textContent = n;
  pip.hidden = n === 0;
}

function paintAnnouncementPip(info) {
  const pip = $('#pip-ann');
  if (!pip) return;
  const n = unseenAnnouncements(info);
  pip.textContent = n;
  pip.hidden = n === 0;
}

/* The strip across the very top while the owner is looking at the site as
   somebody else. It is on every page, because the page being previewed may be
   one with no way back to the staff console. */
function previewBar(user) {
  const old = $('#previewbar');
  if (old) old.remove();
  const test = user && user.testAccount;
  document.body.classList.toggle('previewing', !!(user && (user.preview || test)));
  if (!user || !(user.preview || test)) return;
  document.body.append(el('div#previewbar', { role: 'status' },
    test
      ? el('span', {}, 'Trying the site as ', el('b', { text: test.label }), ' — a temporary test student account, in this tab only. Everything works; it is all deleted when you exit.')
      : el('span', {}, 'Viewing as ', el('b', { text: user.preview.label }), ' — this is what they see, in this tab only. Nothing can be changed from here.'),
    el('button.btn-sm', {
      onclick: async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        button.textContent = 'Leaving…';
        try { await api.post('/api/auth/view-as', { target: null, was: ViewAs.get() }); ViewAs.set(''); }
        catch (err) {
          button.disabled = false; button.textContent = 'Exit preview';
          return toast(err.message || 'Could not leave the preview. Try again.', 'bad');
        }
        /* Going from /staff#chat to /staff#viewas only changes the part after
           the #, which does not load the page again -- so it kept looking like
           the preview. On the staff page, load it again on purpose. */
        if (location.pathname === '/staff') { location.hash = '#viewas'; location.reload(); }
        else location.href = '/staff#viewas';
      },
    }, 'Exit preview'),
  ));
  /* Other things pinned to the bottom of the screen sit above this bar. */
  const bar = $('#previewbar');
  const publish = () => document.documentElement.style.setProperty('--preview-h', `${bar.offsetHeight || 58}px`);
  if (typeof ResizeObserver === 'function') new ResizeObserver(publish).observe(bar);
  setTimeout(publish, 0);
}

/* A picture of the account's own behind the page. On the countdown it is
   tinted with the countdown's color, so the color still says what is
   happening; elsewhere it is darkened with the page's own background color. */
const Background = {
  page: null,
  apply(bg, previewOnly = false, current = null) {
    if (current !== null) this.page = current;
    const here = this.page || location.pathname;
    const on = !!bg && (bg.scope === 'all' || here === '/');
    const root = document.body;
    root.classList.toggle('custom-bg', on);
    if (!on) { root.style.removeProperty('--user-bg'); root.style.removeProperty('--user-dim'); return; }
    root.style.setProperty('--user-bg', `url("${bg.url}")`);
    root.style.setProperty('--user-dim', `${Math.max(0, Math.min(85, Number(bg.dim) || 0))}%`);
  },
  /* A big photo is made smaller before it is sent: at most 2400 pixels across, as a JPEG. */
  async shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') { if (file.size > 6 * 1024 * 1024) throw new Error('That picture is bigger than 6 MB.'); return file; }
    try {
      const img = await createImageBitmap(file);
      const scale = Math.min(1, 2400 / Math.max(img.width, img.height));
      if (scale === 1 && file.size < 1.5 * 1024 * 1024) return file;
      const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((done) => c.toBlob((b) => done(b || file), 'image/jpeg', 0.85));
    } catch { return file; }
  },
};
window.Background = Background;

function buildTopbar({ site, user, current, flood = false, lastUpdated = null, announcements = null }) {
  const nav = el('nav.topnav');
  const NAV_ICON = { '/my-stuff': 'backpack', '/grades': 'steps', '/planner': 'calendar', '/polls': 'check', '/': 'timer', '/clock': 'clock', '/schedule': 'list', '/calendar': 'calendar', '/announcements': 'bell', '/list-updates': 'check', '/apps': 'form', '/staff': 'shield', '/support': 'chat', '/lost-found': 'search' };
  const link = (href, label, extra) => {
    const a = el('a.navlink', { href, title: label, 'aria-current': current === href ? 'page' : null }, NAV_ICON[href] ? Icon(NAV_ICON[href]) : null, el('span.nl-text', { text: label }));
    if (extra) a.append(extra);
    return a;
  };

  // What every visitor gets, whichever door they came through.
  nav.append(
    link('/', W('nav.countdown', 'Countdown')),
    link('/schedule', W('nav.schedule', 'Schedule')),
    link('/calendar', W('nav.calendar', 'Calendar')),
    link('/clock', W('nav.clock', 'Clock')),
  );
  if (announcements && announcements.tab) {
    nav.append(link('/announcements', W('nav.announcements', 'Announcements'), el('i.pip', { hidden: true, id: 'pip-ann' })));
  }
  // Lost & Found: for everybody. The number is this browser's own chats with something new from staff.
  nav.append(link('/lost-found', W('nav.lostfound', 'Lost & Found'), el('i.pip', { hidden: true, id: 'pip-lf' })));
  // Polls: there while one is open, and for whoever is on the page already.
  if ((site && site.polls) || current === '/polls') nav.append(link('/polls', 'Polls', el('i.pip', { hidden: true, id: 'pip-poll' })));
  // My Planner: for anybody signed in to an account. A guest sees it too, with a lock: it asks them to sign in.
  // My Planner: for everybody. With an account it is kept on the account; a guest's is kept in their browser.
  /* Planner, grades, flashcards and focus live together in My Stuff, so the bar does not run out of room. */
  /* For accounts. A guest sees it with a lock: pressing it asks them to sign in, then brings them back. */
  if (!user) nav.append(el('a.navlink.navlink-locked', { href: '/signin?next=%2Fmy-stuff', title: `Sign in to use ${W('nav.mystuff', 'My Stuff')}` }, Icon('backpack'), el('span.nl-text', { text: W('nav.mystuff', 'My Stuff') }), Icon('lock')));
  else if (!user.staffId || user.studentId) nav.append(link('/my-stuff', W('nav.mystuff', 'My Stuff')));
  /* Notice and Info sit in the bottom left corner of the page, beside the UI checker.
     A page without that corner row (the staff console) keeps them in the bar. */
  const corner = document.querySelector('.cornerbar');
  const cornerEnd = corner && corner.querySelector('.ui-check');
  if (corner) corner.insertBefore(el('button.corner-btn', { type: 'button', 'data-notice': true }, Icon('info'), el('span', { text: W('nav.notice', 'Notice') })), cornerEnd);
  else nav.append(el('button.navlink.navlink-btn', { type: 'button', 'data-notice': true, title: W('nav.notice', 'Notice') }, Icon('info'), el('span.nl-text', { text: W('nav.notice', 'Notice') })));

  // For staff who were given it: where they write down updates they would like.
  if (userCan(user, 'updates.list')) nav.append(link('/list-updates', 'List updates', el('i.pip', { hidden: true, id: 'pip-req' })));

  // Only for people whose role says so -- an applicant, by default.
  if (userCan(user, 'apps.access') || (user && user.hasApp) || (site && site.appsOpen && !(user && user.isStaff))) nav.append(link('/apps', W('nav.apps', 'Staff Apps'), el('i.pip', { hidden: true, id: 'pip-apps' })));

  /* The owner during an emergency lockout gets one more tab: a lock, with no word on it. */
  if (user && user.lockedOwner) {
    nav.append(el('a.navlink.navlink-lock', { href: '/lock', 'aria-label': 'Lock', 'aria-current': current === '/lock' ? 'page' : null }, Icon('lock')));
  }
  /* Suspended staff keep the Staff tab: it shows them until when, and why. */
  if (user && !user.isStaff && user.suspended) nav.append(link('/staff', W('nav.staff', 'Staff')));
  if (user && user.isStaff) {
    nav.append(link('/staff', W('nav.staff', 'Staff'), el('i.pip', { hidden: true, id: 'pip-staff' })));
  }
  // Support is for people who are signed in; a guest does not get it.
  if (user) {
    nav.append(link('/support', W('nav.support', 'Support'), el('i.pip', { hidden: true, id: 'pip-mine' })));
  }

  /* Tabs hidden from this person (Staff → Tabs) are taken off again. */
  const hiddenTabs = new Set(window.__hiddenTabs || []);
  for (const a of Array.from(nav.querySelectorAll('a.navlink[href]'))) if (hiddenTabs.has(a.getAttribute('href'))) a.remove();

  /* Last, and set apart, because it leaves the site. */
  const doc = site && site.docUrl;
  if (doc && /^https?:\/\//i.test(doc)) {
    if (corner) corner.insertBefore(el('a.corner-btn', { href: doc, target: '_blank', rel: 'noopener noreferrer' }, Icon('link'), el('span', { text: site.docLabel || 'Info' }), el('span.arrow', {}, '↗')), cornerEnd);
    else nav.append(el('a.navlink.navlink-doc', { href: doc, target: '_blank', rel: 'noopener noreferrer', title: site.docLabel || 'Info' },
      Icon('link'), el('span.nl-text', { text: site.docLabel || 'Info' }),
      el('span.arrow', {}, '↗'),
    ));
  }

  /* The live clock, the date, and when the schedule was last saved. */
  const clockTime = el('b');
  const clockSuffix = el('i');
  const clockDate = el('span');
  const stamp = el('span.stamp', { text: updatedLabel(lastUpdated), title: lastUpdated ? new Date(lastUpdated).toLocaleString() : '' });

  /* The clock opens the Clock page, where 12h / 24h is switched. */
  const clockBtn = el('a.now-clock', { href: '/clock', title: 'Open the clock' }, clockTime, clockSuffix);
  const tickClock = () => {
    const d = new Date();
    const { time, suffix } = timeParts(d);
    clockTime.textContent = time;
    clockSuffix.textContent = suffix;
    clockDate.textContent = shortDate(d);
  };
  Ticker.start(tickClock, 250);

  const readout = el('div.readout', {},
    clockBtn,
    el('div.now-meta', {}, clockDate, lastUpdated ? el('span.dotsep', {}, '·') : null, lastUpdated ? stamp : null),
  );

  /* ------------------------------ on a phone ------------------------------
     A phone gets a layout of its own, not the computer's squeezed down.

     There is no row of links and no bar of tabs. The top bar is a menu
     button, the site's name, and (for staff) your picture. The menu button
     slides a drawer in from the left with every page you can open, then
     Settings and signing in or out.

     The page itself sits in one box under the top bar and is the only thing
     that scrolls. On a computer none of this shows and the box does nothing. */
  /* A student's own account: offered to anyone who is not staff and may see the site. */
  const accountLink = !(user && (user.staffId || user.studentId)) && (user || (site && site.mode === 'public'));
  const hasAccount = !!(user && user.studentId);
  const accountLabel = hasAccount ? user.displayName : 'Sign up / Log in';
  /* Their class names are kept on the device so every page can use them at
     once; fetched again on each page so another device's change arrives. */
  if (user && user.studentId) api.get('/api/students/me').then((out) => { if (out.account) Store.set('bell.classes', JSON.stringify(out.account.classes || {})); }).catch(() => {});
  else Store.del('bell.classes');

  const PAGES = () => {
    const item = (href, label, icon, pip) => ({ href, label, icon, pip });
    const list = [item('/', W('nav.countdown', 'Countdown'), 'timer'), item('/schedule', W('nav.schedule', 'Schedule'), 'list'), item('/calendar', W('nav.calendar', 'Calendar'), 'calendar'), item('/clock', W('nav.clock', 'Clock'), 'clock')];
    if (announcements && announcements.tab) list.push(item('/announcements', W('nav.announcements', 'Announcements'), 'bell', 'pip-ann'));
    list.push(item('/lost-found', W('nav.lostfound', 'Lost & Found'), 'search', 'pip-lf'));
    if ((site && site.polls) || openPolls.length || current === '/polls') list.push(item('/polls', 'Polls', 'check', 'pip-poll'));
    if (!user) list.push(item('/signin?next=%2Fmy-stuff', `${W('nav.mystuff', 'My Stuff')} · sign in`, 'lock'));
    else if (!user.staffId || user.studentId) list.push(item('/my-stuff', W('nav.mystuff', 'My Stuff'), 'backpack'));
    if (user) list.push(item('/support', W('nav.support', 'Support'), 'chat', 'pip-mine'));
    if (userCan(user, 'updates.list')) list.push(item('/list-updates', 'List updates', 'check', 'pip-req'));
    if (userCan(user, 'apps.access') || (user && user.hasApp) || (site && site.appsOpen && !(user && user.isStaff))) list.push(item('/apps', W('nav.apps', 'Staff Apps'), 'form', 'pip-apps'));
    if (user && (user.isStaff || user.suspended)) list.push(item('/staff', W('nav.staff', 'Staff'), 'shield', 'pip-staff'));
    // The owner during an emergency lockout: one more tab, a lock and no word.
    if (user && user.lockedOwner) list.push(item('/lock', '', 'lock'));
    return list.filter((x) => !hiddenTabs.has(x.href));
  };
  const pipOf = (id) => (id ? nav.querySelector(`#${id}`) : null);

  const closeDrawer = () => {
    const back = $('.drawer-back');
    if (!back) return;
    back.classList.add('closing');
    document.removeEventListener('keydown', drawerKey);
    setTimeout(() => back.remove(), 180);
  };
  const drawerKey = (e) => { if (e.key === 'Escape') closeDrawer(); };
  function openDrawer() {
    $$('.drawer-back').forEach((n) => n.remove());
    const badge = (id) => { const src = pipOf(id); return src && !src.hidden ? el('i.pip', { text: src.textContent }) : null; };
    const back = el('div.drawer-back', { onclick: (e) => { if (e.target === back) closeDrawer(); } },
      el('aside.drawer', { role: 'dialog', 'aria-label': 'Menu' },
        user && (user.staffId || user.studentId)
          ? el('a.drawer-me', { href: '#', onclick: (e) => { e.preventDefault(); closeDrawer(); openProfile(); } },
              avatarNode(user.displayName, user.role.color, user.avatar, 'lg'),
              el('span', {}, roleName(user.displayName, user.role.color), el('small', { text: user.status || (user.roles && user.roles.length ? user.roles.map((r) => r.name).join(', ') : user.role.name) })))
          : el('div.drawer-me.plain', {}, el('span', {}, el('b', { text: (site && site.schoolName) || 'PSH' }), el('small', { text: user ? W('drawer.signedin', 'Signed in') : W('drawer.visitor', 'Not signed in') }))),
        el('nav.drawer-pages', { 'aria-label': 'Pages' },
          PAGES().map((p) => el('a.drawer-row', { href: p.href, 'aria-current': current === p.href ? 'page' : null }, Icon(p.icon), el('span', { text: p.label }), badge(p.pip)))),
        el('div.drawer-foot', {},
          Extras.canInstall() ? el('button.drawer-row', { type: 'button', dataset: { part: 'install' }, onclick: () => { closeDrawer(); Extras.install(); } }, Icon('install'), el('span', {}, 'Install app')) : null,
          accountLink ? el('a.drawer-row', { href: '/signin' }, Icon('user'), el('span', { text: accountLabel })) : null,
          user && user.studentId ? el('a.drawer-row', { href: '/signin' }, Icon('user'), el('span', {}, 'Account')) : null,
          el('button.drawer-row', { type: 'button', dataset: { part: 'settings' }, onclick: () => { closeDrawer(); openSettings(); } }, Icon('gear'), el('span', {}, 'Settings')),
          !user ? null
            : el('button.drawer-row.out', { type: 'button', onclick: signOut }, Icon('back'), el('span', { text: W('nav.logout', 'Log out') })),
          el('div.ui-ver', { text: `UI version ${document.documentElement.dataset.uiVersion || '1'}` }))));
    // Following a link in the drawer leaves the page; one that only changes the # needs the drawer shut by hand.
    back.addEventListener('click', (e) => { if (e.target.closest('a')) setTimeout(closeDrawer, 0); });
    document.body.append(back);
    document.addEventListener('keydown', drawerKey);
  }

  /* The menu button carries one dot when any page has something new. */
  const menuDot = el('i.menudot', { hidden: true });
  const menuButton = el('button.menubtn', { type: 'button', title: 'Menu', 'aria-label': 'Menu', 'aria-haspopup': 'dialog', onclick: openDrawer }, Icon('menu'), menuDot);
  function phoneShell() {
    $$('.tabbar, .moresheet-back, .drawer-back').forEach((n) => n.remove());
    document.body.classList.add('has-tabbar');                 // the name is from when this was a bar of tabs: it now means "phone layout"
    document.documentElement.classList.add('tabbed');
    document.documentElement.style.setProperty('--tabbar-h', '0px');
    const syncDot = () => { menuDot.hidden = !['pip-ann', 'pip-mine', 'pip-staff', 'pip-req', 'pip-poll', 'pip-apps'].some((id) => { const src = pipOf(id); return src && !src.hidden; }); };
    if (typeof MutationObserver === 'function') {
      const watch = new MutationObserver(syncDot);
      for (const id of ['pip-ann', 'pip-mine', 'pip-staff', 'pip-req', 'pip-poll', 'pip-apps']) { const src = pipOf(id); if (src) watch.observe(src, { attributes: true, childList: true, characterData: true, subtree: true }); }
    }
    setTimeout(() => { syncDot(); shell(); }, 0);
  }

  /* Gather the page -- everything that is not the top bar or something pinned
     to the screen -- into one box. On a computer the box does nothing at all;
     on a phone it is the part that scrolls, under the top bar. */
  function shell() {
    const top = $('header.topbar');
    if (!top || top.parentNode !== document.body) return;
    let wrap = $('body > .appscroll');
    if (!wrap) { wrap = el('div.appscroll'); top.after(wrap); }
    const pinned = '.topbar, .appscroll, .tipbubble, #toasts, .modal-back, .notice-back, #previewbar, .usermenu, .ctxmenu, .emojipicker, .notifyask, .drawer-back, .cornerbar, .ui-check, .ui-beta-mark, .ui-ver-page, script, style, link';
    for (const node of Array.from(document.body.children)) if (!node.matches(pinned)) wrap.append(node);
  }

  /* What used to be under "More" and is not a page: the notice, the document,
     the look of the site, notifications, installing, signing in or out. */
  const closeSettings = () => { const b = $('.moresheet-back'); if (b) b.remove(); };
  function openSettings() {
    closeSettings();
    const dark = () => document.documentElement.dataset.theme === 'dark';
    const themeText = () => (dark() ? 'Switch to light theme' : 'Switch to dark theme');
    const theme = el('button.morerow', { type: 'button', dataset: { part: 'um-theme' }, onclick: () => { Theme.apply(dark() ? 'light' : 'dark', true); theme.firstChild.textContent = themeText(); } }, el('span', { text: themeText() }));
    const doc = site && site.docUrl && /^https?:\/\//i.test(site.docUrl) ? site.docUrl : null;
    const back = el('div.modal-back.moresheet-back', { onclick: (e) => { if (e.target === back || e.target.closest('a, [data-notice]')) setTimeout(closeSettings, 0); } },
      el('div.modal.moresheet', { role: 'dialog', 'aria-label': 'Settings' },
        el('div.sheet-title', {}, 'Settings'),
        el('button.morerow', { type: 'button', 'data-notice': true }, el('span', { text: W('nav.notice', 'Notice') })),
        doc ? el('a.morerow', { href: doc, target: '_blank', rel: 'noopener noreferrer' }, el('span', { text: `${site.docLabel || 'Info'} ↗` })) : null,
        theme,
        el('button.morerow', { type: 'button', dataset: { part: 'um-navpos' }, onclick: () => { closeSettings(); pickNavPos(); } }, el('span', {}, 'Nav bar position')),
        user && user.studentId && !user.preview
          ? el('button.morerow', { type: 'button', dataset: { part: 'um-background' }, onclick: () => { closeSettings(); openBackground(); } }, el('span', {}, 'Custom Background'))
          : el('a.morerow.locked', { href: `/signin?next=${encodeURIComponent(location.pathname)}`, title: 'Sign in to choose a background' }, el('span', {}, 'Custom Background'), el('small', {}, 'Sign in'), Icon('lock')),
        Extras.rows(closeSettings),
        !user ? el('a.morerow', { href: '/signin' }, el('span', {}, 'Sign up / Log in'))
          : el('button.morerow.out', { type: 'button', onclick: signOut }, el('span', { text: W('nav.logout', 'Log out') })),
        el('button.morerow.close', { type: 'button', onclick: closeSettings }, el('span', {}, 'Close')),
        el('div.ui-ver', { text: `UI version ${document.documentElement.dataset.uiVersion || '1'}` })));
    document.body.append(back);
  }

  /* ------------------------- a picture behind the pages -------------------------
     An account picks a picture, where it goes (the countdown only, or every
     page), and how much it is darkened so the words on top stay readable.
     It is kept on the account, so it follows them to every device. */
  function openBackground() {
    $$('.bg-back').forEach((n) => n.remove());
    let bg = user.background ? { ...user.background } : null;
    const close = () => back.remove();
    const preview = el('div.bg-preview');
    const err = el('p.bg-err', { role: 'alert', hidden: true });
    const say = (m) => { err.textContent = m || ''; err.hidden = !m; };
    const scope = (v) => el(`button.bg-opt${bg && bg.scope === v ? '.on' : ''}`, { type: 'button', 'aria-pressed': bg && bg.scope === v ? 'true' : 'false', disabled: !bg, onclick: () => save({ scope: v }) },
      el('b', {}, v === 'countdown' ? 'Countdown only' : 'Every page'), el('small', {}, v === 'countdown' ? 'Behind the big timer' : 'Countdown, schedule, calendar and the rest'));
    const dim = el('input', { type: 'range', min: 0, max: 85, step: 5, value: bg ? bg.dim : 45, 'aria-label': 'How dark', disabled: !bg,
      oninput: () => { paintPreview(); Background.apply({ ...bg, dim: Number(dim.value) }, true); }, onchange: () => save({ dim: Number(dim.value) }) });
    const paintPreview = () => fill(preview, bg
      ? el('div.bg-shot', { style: { backgroundImage: `linear-gradient(rgba(0,0,0,${Number(dim.value) / 100}), rgba(0,0,0,${Number(dim.value) / 100})), url("${bg.url}")` } }, el('span', {}, '12:34'))
      : el('div.bg-shot.none', {}, el('span', {}, 'No background')));
    const save = async (patch) => {
      if (!bg) return;
      try { const out = await api.put('/api/students/background', { scope: patch.scope || bg.scope, dim: patch.dim !== undefined ? patch.dim : bg.dim }); bg = { ...bg, scope: out.scope, dim: out.dim }; user.background = bg; Background.apply(bg); draw(); }
      catch (ex) { say(ex.message); }
    };
    const picker = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, onchange: async (e) => {
      const file = e.target.files && e.target.files[0]; e.target.value = '';
      if (!file) return;
      say('');
      try {
        const body = await Background.shrink(file);
        const res = await fetch('/api/students/background', { method: 'POST', credentials: 'same-origin', body, headers: { 'content-type': 'application/octet-stream' } });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || `The server answered ${res.status}.`);
        bg = out.background; user.background = bg; Background.apply(bg); draw(); toast('Background set.', 'good');
      } catch (ex) { say(ex.message); }
    } });
    const body = el('div.bg-body');
    const draw = () => {
      dim.disabled = !bg; dim.value = bg ? bg.dim : 45;
      paintPreview();
      fill(body, preview,
        el('div.bg-row', {}, picker,
          el('button.btn-primary', { type: 'button', onclick: () => picker.click() }, bg ? 'Change Picture' : 'Upload a Picture'),
          bg ? el('button.btn-danger', { type: 'button', onclick: async () => { try { await api.del('/api/students/background'); bg = null; user.background = null; Background.apply(null); draw(); toast('Background removed.', 'good'); } catch (ex) { say(ex.message); } } }, 'Remove') : null),
        el('h4', {}, 'Show it on'),
        el('div.bg-opts', {}, scope('countdown'), scope('all')),
        el('h4', {}, 'Darken it'),
        el('label.bg-dim', {}, el('span', {}, 'Lighter'), dim, el('span', {}, 'Darker')),
        err);
    };
    const back = el('div.modal-back.bg-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.bg-modal', { role: 'dialog', 'aria-label': 'Custom Background' },
        el('button.pf-x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
        el('h3', {}, 'Custom Background'),
        el('p.bg-lead', {}, 'A picture of your own behind the countdown, or behind every page. It follows your account to every device.'),
        body));
    draw();
    document.body.append(back);
  }

  const signOut = async () => {
    /* In a preview tab, "Log out" leaves the preview; the owner stays signed in. */
    if (ViewAs.get()) { try { await api.post('/api/auth/view-as', { target: null, was: ViewAs.get() }); } catch { /* leaving anyway */ } ViewAs.set(''); location.href = '/'; return; }
    try { await Extras.dropPush(); } catch { /* going anyway */ }   // this device must not go on getting their notifications
    try { await api.post('/api/auth/logout'); } catch { /* going anyway */ }
    Store.del('bell.level');
    location.href = '/';
  };

  /* Somebody in on a staff ID gets their picture and name here, and a menu
     under it. The menu is put on the page itself, not inside the bar, so it
     looks the same whatever color the bar is. */
  /* ----- My profile: a popup, opened from the top right -----
     Who you are on the site and the things that are yours: picture, status
     and about-me (staff), your username, your password, your sign-in
     barcode, your classes. */
  const needScript = (src, there) => (there() ? Promise.resolve() : new Promise((done, fail) => { const t = document.createElement('script'); t.src = src; t.onload = done; t.onerror = () => fail(new Error('Could not load part of the page. Check your connection.')); document.head.append(t); }));
  function openProfile() {
    $$('.profile-back').forEach((n) => n.remove());
    const close = () => back.remove();
    const staff = !!user.staffId, account = !!user.studentId;
    const roles = (user.roles && user.roles.length ? user.roles.map((r) => r.name).join(', ') : user.role.name);
    const section = (title, ...kids) => el('section.pf-sec', {}, el('h4', {}, title), ...kids);

    /* The picture: everybody with an account or roles. Staff keep theirs on
       the staff profile; an account without roles keeps its own. */
    const picUrl = staff ? '/api/admin/my-profile/avatar' : '/api/students/avatar';
    const picker = staff || account ? pickerFor() : null;
    function pickerFor() { return el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onchange: async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        e.target.value = '';
        const gif = file.type === 'image/gif';
        if (file.size > (gif ? 8 : 2) * 1024 * 1024) return toast(gif ? 'That GIF is bigger than 8 MB.' : 'That picture is bigger than 2 MB. (A GIF can be up to 8 MB.)', 'bad');
        try {
          const res = await fetch(picUrl, { method: 'POST', credentials: 'same-origin', body: file, headers: { 'content-type': 'application/octet-stream' } });
          if (!res.ok) throw new Error(((await res.json().catch(() => null)) || {}).error || `The server answered ${res.status}.`);
          toast('Picture changed.', 'good'); location.reload();
        } catch (err) { toast(err.message, 'bad'); }
      } }); }
    const picButtons = () => [
      el('button.btn-sm', { type: 'button', onclick: () => picker.click() }, user.avatar ? 'Change picture' : 'Add a picture'),
      user.avatar ? el('button.btn-sm', { type: 'button', onclick: async () => { try { await api.del(picUrl); toast('Picture removed.', 'good'); location.reload(); } catch (err) { toast(err.message, 'bad'); } } }, 'Remove picture') : null];
    const picture = picker ? section('Profile picture',
      el('p.pf-note', {}, staff ? 'Shown beside your name in the chat, on Support replies and in the list of members. PNG, JPEG, GIF or WebP, up to 2 MB.' : 'Shown on your profile here. Only you and staff can see it. PNG, JPEG, GIF or WebP, up to 2 MB.'),
      el('div.pf-row', {}, picker, picButtons())) : null;

    /* status, about -- for people with roles */
    let about = null;
    if (staff) {
      const status = el('input', { type: 'text', maxlength: 80, value: user.status || '', placeholder: 'What you are up to' });
      const me = el('textarea', { rows: 3, maxlength: 400, placeholder: 'A few words about you' }, user.about || '');
      /* The owner's own name: nobody else manages that ID, so they change it here. */
      const nameBox = user.isOwner ? el('input', { type: 'text', maxlength: 60, value: user.displayName || '' }) : null;
      about = section('About you',
        nameBox ? el('label.field', {}, el('span', {}, 'Name'), nameBox) : null,
        el('label.field', {}, el('span', {}, 'Status'), status),
        el('label.field', {}, el('span', {}, 'About me'), me),
        el('div.pf-row', {},
          el('button.btn-primary.btn-sm', { type: 'button', onclick: async () => {
            try {
              await api.put('/api/admin/my-profile', { status: status.value, about: me.value }); user.status = status.value; user.about = me.value;
              if (nameBox && nameBox.value.trim() !== (user.displayName || '')) { await api.put('/api/admin/my-staff-id', { name: nameBox.value }); toast('Profile saved.', 'good'); return location.reload(); }
              toast('Profile saved.', 'good');
            }
            catch (err) { toast(err.message, 'bad'); }
          } }, 'Save')));
    }

    /* the sign-in barcode: hidden until Show; a new one each time unless kept */
    const KEEP = 'bell.scan.keep';
    const holder = el('div.pf-code', {}, el('div.pf-code-blank', {}, 'Hidden'));
    let shown = false;
    const keep = el('input', { type: 'checkbox', checked: Store.get(KEEP, '') === '1', onchange: (e) => Store.set(KEEP, e.target.checked ? '1' : '') });
    const show = el('button.btn-primary.btn-sm', { type: 'button', onclick: async () => {
      if (shown) { shown = false; show.textContent = 'Show'; return fill(holder, el('div.pf-code-blank', {}, 'Hidden')); }
      try {
        await needScript('/js/barcode.js', () => !!window.Barcode);
        const out = keep.checked ? await api.get('/api/students/scan') : await api.post('/api/students/scan');
        fill(holder, el('div.pf-code-bars', {}, Barcode.svg(out.code)), el('div.pf-code-digits', { title: 'These can be typed in instead of scanning', text: out.code.replace(/(\d{4})(?=\d)/g, '$1 ') }));
        shown = true; show.textContent = 'Hide';
      } catch (err) { toast(err.message, 'bad'); }
    } }, 'Show');
    const code = section('Sign-in barcode',
      el('p.pf-note', {}, 'To sign in on another device without typing: on that device press “Scan to sign in” and point it at this barcode. A box then appears here asking whether to let it in. Nobody gets in unless you press Approve.'),
      holder,
      el('div.pf-row', {}, show, el('label.check', {}, keep, el('span', {}, el('b', {}, 'Keep the same barcode')))));

    /* A barcode of their own for scan to sign in: add it with the camera,
       switch it off and on, replace it, delete it. */
    const ownBox = el('div.pf-own');
    let own = null;
    const ownSave = async (job, said) => { try { own = (await job()).barcode; if (said) toast(said, 'good'); } catch (err) { toast(err.message, 'bad'); } paintOwn(); };
    const ownScan = async () => {
      try { await needScript('/js/barcode.js', () => !!window.Barcode); await needScript('/js/scanlogin.js', () => !!window.ScanLogin); } catch (err) { return toast(err.message, 'bad'); }
      const code = await ScanLogin.capture();
      if (code) ownSave(() => api.put('/api/students/own-code', { code }), 'Barcode saved. Scanning it now asks to sign in to this account.');
    };
    /* Set, change or remove the PIN: the account's password is asked for, since the PIN is a way in. */
    function ownPin(remove) {
      const err = el('p.pf-err', { role: 'alert', hidden: true });
      const pin = el('input', { type: 'password', inputmode: 'numeric', maxlength: 4, autocomplete: 'off', placeholder: '4 digits', 'aria-label': 'New PIN' });
      const again = el('input', { type: 'password', inputmode: 'numeric', maxlength: 4, autocomplete: 'off', placeholder: 'Again', 'aria-label': 'The PIN again' });
      const pass = el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Your account password', 'aria-label': 'Your account password' });
      for (const f of [pin, again]) f.addEventListener('input', () => { f.value = f.value.replace(/\D/g, '').slice(0, 4); });
      const say = (m) => { err.textContent = m; err.hidden = !m; };
      const box = el('div.modal-back', { onclick: (e) => { if (e.target === box) box.remove(); } },
        el('form.modal.pf-pinbox', { role: 'dialog', 'aria-label': remove ? 'Remove the PIN' : 'PIN for your barcode', novalidate: true, onsubmit: async (e) => {
          e.preventDefault(); say('');
          if (!remove && !/^\d{4}$/.test(pin.value)) return say('The PIN is four digits.');
          if (!remove && pin.value !== again.value) return say('The two PINs are not the same.');
          if (!pass.value) return say('Type your account password.');
          try { own = (await api.put('/api/students/own-code', { pin: remove ? '' : pin.value, password: pass.value })).barcode; box.remove(); paintOwn(); toast(remove ? 'PIN removed. Scanning asks for approval again.' : 'PIN saved. Scanning your barcode now asks for it.', 'good'); }
          catch (ex) { say(ex.message); }
        } },
          el('h3', {}, remove ? 'Remove the PIN' : own.pin ? 'Change the PIN' : 'Add a PIN'),
          el('p', {}, remove ? 'Scanning your barcode will ask a signed-in device to approve again.' : 'Four digits. After scanning your barcode you type this to sign in. Do not use one that is easy to guess.'),
          remove ? null : el('label.field', {}, el('span', {}, 'PIN'), pin),
          remove ? null : el('label.field', {}, el('span', {}, 'PIN again'), again),
          el('label.field', {}, el('span', {}, 'Account password'), pass),
          err,
          el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => box.remove() }, 'Cancel'), el('button.btn-primary', { type: 'submit' }, remove ? 'Remove PIN' : 'Save PIN'))));
      document.body.append(box);
      setTimeout(() => (remove ? pass : pin).focus(), 50);
    }
    function paintOwn() {
      if (!own) return fill(ownBox, el('p.pf-note', {}, 'Loading…'));
      if (!own.set) return fill(ownBox, el('div.pf-row', {}, el('button.btn-primary.btn-sm', { type: 'button', onclick: ownScan }, 'Add My Barcode')));
      fill(ownBox,
        el('div.pf-own-row', {},
          el('span.pf-own-what', {}, el('b', {}, `Barcode ending in ${own.ending ? `“${own.ending}”` : '…'}`), el('small', { text: `${own.on ? 'On: scanning it asks to sign in' : 'Off: scanning it does nothing'}${own.addedAt ? ` · added ${ago(own.addedAt)}` : ''}` })),
          el(`span.pill${own.on ? '.open' : ''}`, { text: own.on ? 'Enabled' : 'Disabled' })),
        /* The PIN: with one, scanning the barcode asks for it instead of for approval. */
        el('div.pf-own-row', {},
          el('span.pf-own-what', {}, el('b', {}, own.pin ? 'PIN is set' : 'No PIN'), el('small', { text: own.pin ? 'Scanning your barcode asks for the PIN, then signs you in.' : 'Scanning your barcode asks a signed-in device to approve. Add a PIN to sign in with the PIN instead.' })),
          el('button.btn-sm', { type: 'button', onclick: () => ownPin(false) }, own.pin ? 'Change PIN' : 'Add PIN'),
          own.pin ? el('button.btn-sm', { type: 'button', onclick: () => ownPin(true) }, 'Remove PIN') : null),
        el('div.pf-row', {},
          el('button.btn-sm', { type: 'button', onclick: () => ownSave(() => api.put('/api/students/own-code', { on: !own.on }), own.on ? 'Barcode disabled.' : 'Barcode enabled.') }, own.on ? 'Disable' : 'Enable'),
          el('button.btn-sm', { type: 'button', onclick: ownScan }, 'Replace'),
          el('button.btn-sm.btn-danger', { type: 'button', onclick: async () => {
            if (!(await confirmBox({ title: 'Delete your barcode?', body: 'Scanning it will no longer ask to sign in. You can add it again later.', confirmLabel: 'Delete', danger: true }))) return;
            ownSave(() => api.del('/api/students/own-code'), 'Barcode deleted.');
          } }, 'Delete')));
    }
    const ownSec = section('Your own barcode',
      el('p.pf-note', {}, 'Have a card or sticker with a barcode (or a QR code)? Save it here, then on “Scan to sign in” you can show that instead. Add a 4-digit PIN and scanning it asks for the PIN; without a PIN, a device where you are already signed in has to approve.'),
      ownBox);
    paintOwn();
    if (account) api.get('/api/students/own-code').then((o) => { own = o.barcode; paintOwn(); }).catch(() => { own = { set: false }; paintOwn(); });

    /* password */
    const pwErr = el('p.pf-err', { role: 'alert', hidden: true });
    const pw = section('Password', el('form.pf-form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); pwErr.hidden = true;
      const f = e.target;
      try {
        if (f.next.value !== f.again.value) throw new Error('The two new passwords are not the same.');
        await api.put('/api/students/password', { current: f.current.value, next: f.next.value });
        f.reset(); toast('Password changed. Your other devices were signed out.', 'good');
      } catch (err) { pwErr.textContent = err.message; pwErr.hidden = false; }
    } },
      el('input', { name: 'current', type: 'password', autocomplete: 'current-password', maxlength: 200, required: true, placeholder: 'Current password', 'aria-label': 'Current password' }),
      el('input', { name: 'next', type: 'password', autocomplete: 'new-password', maxlength: 200, required: true, placeholder: 'New password: 8+ characters, a letter, a number, a symbol', 'aria-label': 'New password' }),
      el('input', { name: 'again', type: 'password', autocomplete: 'new-password', maxlength: 200, required: true, placeholder: 'New password again', 'aria-label': 'New password again' }),
      pwErr,
      el('button.btn-sm', { type: 'submit' }, 'Change password')));

    const back = el('div.modal-back.profile-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.profile', { role: 'dialog', 'aria-label': 'My profile' },
        el('button.pf-x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
        el('div.pf-head', {},
          avatarNode(user.displayName, user.role.color, user.avatar, 'lg'),
          el('div', {},
            el('div.pf-name', {}, roleName(user.displayName, user.role.color)),
            el('div.pf-sub', { text: `${user.account ? `@${user.account} · ` : ''}${staff ? roles : 'Student'}` }),
            user.status ? el('div.pf-status', { text: user.status }) : null)),
        !account ? section('Your account', el('p.pf-note', {}, 'Everybody signs in with an account now. Make yours: it becomes your owner login and your old staff password stops working.'), el('a.btn.btn-primary', { href: '/signin' }, 'Make your account')) : null,
        picture,
        about,
        account ? section('Classes', el('p.pf-note', {}, 'Your own names for the blocks, shown on the countdown and schedule.'), el('a.btn.btn-sm', { href: '/signin' }, 'Edit my classes')) : null,
        account ? code : null,
        account ? ownSec : null,
        account ? pw : null));
    document.body.append(back);
  }

  const profileButton = () => {
    let menu = null;
    const close = () => {
      if (!menu) return;
      menu.remove(); menu = null;
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', onKey);
    };
    const outside = (e) => { if (menu && !menu.contains(e.target) && !btn.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { close(); btn.focus(); } };
    const themeLabel = () => (document.documentElement.dataset.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    const open = () => {
      const theme = el('button', { type: 'button', role: 'menuitem', dataset: { part: 'um-theme' }, onclick: () => {
        Theme.apply(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
        theme.textContent = themeLabel();
      } }, themeLabel());
      menu = el('div.usermenu', { role: 'menu' },
        el('div.um-head', {},
          avatarNode(user.displayName, user.role.color, user.avatar, 'lg'),
          el('div', {},
            roleName(user.displayName, user.role.color),
            el('small', { text: (user.roles && user.roles.length ? user.roles.map((r) => r.name).join(', ') : user.role.name) }),
            user.status ? el('span.um-status', { text: user.status }) : null)),
        /* Status: Online, or Do Not Disturb for a while (no notifications; calls arrive silently). */
        (() => {
          const row = el('div.um-status-row', { role: 'group', 'aria-label': 'Status' });
          const live = () => { const d = user.dnd || {}; return !!d.on && (!d.until || new Date(d.until) > new Date()); };
          const until = () => { const d = user.dnd || {}; if (!d.until) return 'until you turn it off'; const t = new Date(d.until); const sameDay = t.toDateString() === new Date().toDateString(); return `until ${sameDay ? '' : `${t.toLocaleDateString([], { weekday: 'short' })} `}${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !(Store.get('bell.clock24', '') === '1') })}`; };
          const apply = async (body) => {
            try { user.dnd = (await api.post('/api/auth/dnd', body)).dnd; window.__dnd = user.dnd; paintStatus(); Chrome.paintDnd(); toast(user.dnd.on ? `Do Not Disturb is on ${until()}. No notifications; calls arrive silently.` : 'You are Online. Notifications are back on.', 'good'); }
            catch (err) { toast(err.message, 'bad'); }
          };
          const paintStatus = () => fill(row,
            el('button.um-st', { type: 'button', 'aria-pressed': live() ? 'false' : 'true', onclick: () => { if (live()) apply({ off: true }); } }, el('i.presdot.online'), el('span', {}, 'Online')),
            el('button.um-st', { type: 'button', 'aria-pressed': live() ? 'true' : 'false', 'aria-haspopup': 'menu', onclick: (e) => Menu.open(e.currentTarget,
              [[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [480, '8 hours'], [1440, '24 hours'], [0, 'Until I turn it off']]
                .map(([m, label]) => ({ label, onClick: () => apply({ minutes: m }) })), { title: 'Do Not Disturb for' }) },
              el('i.presdot.dnd'), el('span', {}, el('b', {}, 'Do Not Disturb'), live() ? el('small', { text: until() }) : null)));
          paintStatus();
          return user.staffId || user.studentId ? row : null;
        })(),
        el('button', { type: 'button', role: 'menuitem', dataset: { part: 'um-profile' }, onclick: () => { close(); openProfile(); } }, 'My profile'),
        user.studentId ? el('a', { href: '/signin', role: 'menuitem', dataset: { part: 'um-account' } }, 'Account') : null,
        user.studentId && !user.preview ? el('button', { type: 'button', role: 'menuitem', dataset: { part: 'um-background' }, onclick: () => { close(); openBackground(); } }, 'Custom Background') : null,
        user.staffId && !user.studentId ? el('a', { href: '/signin', role: 'menuitem' }, 'Make your account') : null,
        !user.isStaff && user.suspended ? el('a', { href: '/staff', role: 'menuitem' }, 'Staff (suspended)') : null,
        userCan(user, 'chat.use') ? el('a', { href: '/staff#chat', role: 'menuitem', dataset: { part: 'um-chat' } }, 'Staff chat') : null,
        /* Calls, from any page. */
        userCan(user, 'vc.use') ? el('button', { type: 'button', role: 'menuitem', dataset: { part: 'um-call' }, onclick: () => { close(); if (window.Staff && Staff.vcCall) Staff.vcCall(); else location.href = '/staff#vc'; } }, 'Call Someone') : null,
        /* The beta UI, for the people let into it: a plain link, so it works whatever state the beta is in. */
        user.ui && user.ui.access ? (document.documentElement.dataset.ui === 'beta'
          ? el('a', { href: '/ui/current', role: 'menuitem', dataset: { part: 'um-ui' } }, 'Switch to current UI')
          : el('a', { href: '/ui/beta', role: 'menuitem', dataset: { part: 'um-ui' } }, 'Switch to beta UI')) : null,
        el('hr'),
        site && site.docUrl && /^https?:\/\//i.test(site.docUrl) ? el('a', { href: site.docUrl, target: '_blank', rel: 'noopener noreferrer', role: 'menuitem' }, `${site.docLabel || 'Info'} ↗`) : null,
        theme,
        el('button', { type: 'button', role: 'menuitem', dataset: { part: 'um-navpos' }, onclick: () => { close(); Chrome.pickNavPos(); } }, 'Nav bar position'),
        /* Words on the nav bar, or icons only. */
        el('button.um-toggle', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': NavWords.on() ? 'true' : 'false', onclick: (e) => {
          NavWords.set(!NavWords.on());
          const b = e.currentTarget; b.setAttribute('aria-checked', NavWords.on() ? 'true' : 'false');
          b.querySelector('.um-state').textContent = NavWords.on() ? 'On' : 'Off';
        } }, el('span', {}, 'Show words in nav bar'), el('span.um-state', { text: NavWords.on() ? 'On' : 'Off' })),
        Extras.buttons(close),
        el('hr'),
        el('button.um-out', { type: 'button', role: 'menuitem', onclick: signOut }, W('nav.logout', 'Log out')),
        el('div.ui-ver', { text: `UI version ${document.documentElement.dataset.uiVersion || '1'}` }),
      );
      document.body.append(menu);
      /* Opened away from the bar, wherever the bar is. */
      const r = btn.getBoundingClientRect(), pos = NavPos.get();
      const barR = (btn.closest('.topbar') || btn).getBoundingClientRect();
      const mh = menu.offsetHeight, mw = menu.offsetWidth;
      if (pos === 'bottom') { menu.style.top = `${Math.max(8, Math.round(r.top - mh - 8))}px`; menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`; }
      else if (pos === 'left') { menu.style.left = `${Math.round(barR.right + 8)}px`; menu.style.right = 'auto'; menu.style.top = `${Math.max(8, Math.min(Math.round(r.top), window.innerHeight - mh - 8))}px`; menu.style.transformOrigin = 'top left'; }
      else if (pos === 'right') { menu.style.right = `${Math.round(window.innerWidth - barR.left + 8)}px`; menu.style.top = `${Math.max(8, Math.min(Math.round(r.top), window.innerHeight - mh - 8))}px`; }
      else { menu.style.top = `${Math.round(r.bottom + 8)}px`; menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`; }
      void mw;
      /* Never taller than the room it has: the rest scrolls inside the menu, so Log out can always be reached. */
      if (window.innerWidth > 780) { const top = menu.getBoundingClientRect().top; menu.style.maxHeight = `${Math.max(180, Math.floor(window.innerHeight - Math.max(8, top) - 8))}px`; }
      btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('keydown', onKey);
      // A link in the menu that points at the page you are on only changes the #.
      menu.addEventListener('click', (e) => { if (e.target.closest('a')) close(); });
    };
    const btn = el('button.userbtn', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Your profile and options', onclick: () => { if (tip) dismissTip(); return menu ? close() : open(); } },
      avatarNode(user.displayName, user.role.color, user.avatar, 'sm'),
      el('span.userbtn-name', { text: user.displayName }),
      el('span.userbtn-caret', { 'aria-hidden': 'true' }, '▾'));
    return btn;
  };

  /* ----- the bell, beside the profile -----
     For staff: how many things are waiting for them (somebody who forgot
     their login, support tickets nobody has read), with a number on it. It
     asks every few seconds, so something new shows up by itself, with a
     short note on screen the moment it arrives. Pressing it lists them. */
  const bellButton = () => {
    let items = [], seen = null;
    const count = el('i.bell-count', { hidden: true });
    const btn = el('button.bellbtn', { type: 'button', title: 'Notifications', 'aria-label': 'Notifications', 'aria-haspopup': 'menu', onclick: () => {
      Menu.open(btn, items.length
        ? items.map((it) => ({ label: it.title, hint: it.body, onClick: () => { if (location.pathname === '/staff' && it.url.startsWith('/staff#')) location.hash = it.url.slice(7); else location.href = it.url; } }))
        : [{ label: 'Nothing is waiting for you', onClick: () => {} }], { title: 'Notifications' });
    } }, Icon('bell'), count);
    const check = async () => {
      if (document.hidden) return;
      let out;
      try { out = await api.get('/api/notify/bell'); } catch { return; }
      items = out.items;
      count.hidden = !out.count; count.textContent = out.count > 99 ? '99+' : String(out.count);
      btn.classList.toggle('has', !!out.count);
      btn.setAttribute('aria-label', out.count ? `Notifications: ${out.count} waiting` : 'Notifications');
      /* Something that was not there a moment ago: say so, once. */
      const keys = new Set(items.map((it) => `${it.kind}:${it.id}:${it.count}`));
      if (seen) for (const it of items) if (!seen.has(`${it.kind}:${it.id}:${it.count}`)) { toast(`${it.title}${it.body && it.kind === 'recovery' ? ` — ${it.body}` : ''}`, ''); break; }
      seen = keys;
      // The staff console's own numbers follow along.
      if (window.Staff && Staff.pips) { Staff.pips.students = items.filter((it) => it.kind === 'recovery').reduce((a, b) => a + b.count, 0); if (Staff.paintPips) Staff.paintPips(); }
    };
    setTimeout(check, 700);
    setInterval(check, 8000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    return btn;
  };

  /* The pop-ups from Staff → Pop-ups: one at a time, in the order they are
     listed there. Closing one puts it away for good on this device, and the
     next one (if any) shows on the next page. */
  const tipKey = (t) => `bell.tip.${t.id}`;
  /* Only the ones for this page (or every page); none inside the pop-up editor's preview. */
  const here = location.pathname.replace(/\/+$/, '') || '/';
  const inPreview = new URLSearchParams(location.search).has('notips');
  /* The pop-ups for this page that have not been put away yet, in order: a
     little tour. One shows at a time, with Previous / Next to step through,
     Finish on the last one, and Skip to put all of them away at once. */
  const tour = !(user && user.preview) && !inPreview ? (window.__tips || []).filter((t) => (Array.isArray(t.pages) ? (!t.pages.length || t.pages.includes(here)) : (!t.page || t.page === 'all' || t.page === here)) && Store.get(tipKey(t), '') !== '1') : [];
  /* Counted once per person: seen when it shows, closed when they move past it. A guest is counted by a random number kept in this browser. */
  const tipDevice = () => { let d = Store.get('bell.device', ''); if (!d) { d = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join(''); Store.set('bell.device', d); } return d; };
  const tipSay = (t, kind) => { try { navigator.sendBeacon ? navigator.sendBeacon(`/api/tips/${t.id}/${kind}`, new Blob([JSON.stringify({ device: tipDevice() })], { type: 'application/json' })) : api.post(`/api/tips/${t.id}/${kind}`, { device: tipDevice() }); } catch { /* not counted */ } };
  const tipSlot = el('span.tipslot');   // where one pinned to the profile button sits, in the bar
  let tipAt = 0, tipNode = null;
  const putAway = (t) => { if (Store.get(tipKey(t), '') !== '1') { Store.set(tipKey(t), '1'); if (Store.get(`bell.tipseen.${t.id}`, '')) tipSay(t, 'closed'); } };
  const tipGone = () => { if (tipNode) tipNode.remove(); tipNode = null; window.removeEventListener('resize', placeTip); };
  /* A spot it was dragged to: worked out from the window's real size, the same way the preview does. */
  function placeTip() {
    const t = tour[tipAt];
    if (!tipNode || !tipNode.isConnected || !t || t.place !== 'custom') return;
    const at = (matchMedia('(max-width: 780px)').matches && t.posPhone) || t.pos;
    if (!at) return;
    const r = TipSpot.resolve(at, document.documentElement.clientWidth, window.innerHeight, tipNode.offsetWidth, tipNode.offsetHeight);
    tipNode.style.left = `${r.left}px`; tipNode.style.top = `${r.top}px`;
  }
  function showTip(i) {
    tipGone();
    const t = tour[i];
    if (!t) return;
    tipAt = i;
    const last = i === tour.length - 1, many = tour.length > 1;
    const next = () => { putAway(t); if (last) tipGone(); else showTip(i + 1); };
    const skip = () => { tour.forEach(putAway); tipGone(); };
    const btn = (label, fn, cls = '') => el(`button.tip-btn${cls}`, { type: 'button', onclick: (e) => { e.stopPropagation(); fn(); } }, label);
    tipNode = el(`div.tipbubble.tip-at-${t.place || 'profile'}.arrow-${t.arrow || 'none'}`, { role: 'status', dataset: { tip: t.id } },
      t.title ? el('b', { text: t.title }) : null,
      t.body ? el('span', { text: t.body }) : null,
      el('div.tip-nav', {},
        many ? el('i.tip-count', { text: `${i + 1} of ${tour.length}` }) : null,
        el('span.tip-btns', {},
          many && !last ? btn('Skip', skip, '.quiet') : null,
          i > 0 ? btn('Previous', () => showTip(i - 1)) : null,
          btn(last ? 'Finish' : 'Next', next, '.main'))),
      el('button.tip-x', { type: 'button', 'aria-label': last ? 'Finish' : 'Close this one', onclick: (e) => { e.stopPropagation(); next(); } }, '×'));
    if ((t.place || 'profile') === 'profile') tipSlot.append(tipNode); else document.body.append(tipNode);
    if (t.place === 'custom') { placeTip(); window.addEventListener('resize', placeTip); }
    if (!Store.get(`bell.tipseen.${t.id}`, '')) { Store.set(`bell.tipseen.${t.id}`, '1'); tipSay(t, 'seen'); }
  }
  /* Opening the profile menu puts away the one pointing at it. */
  const dismissTip = () => { const t = tour[tipAt]; if (tipNode && t && (t.place || 'profile') === 'profile') { putAway(t); if (tipAt < tour.length - 1) showTip(tipAt + 1); else tipGone(); } };
  const tip = tipSlot;
  if (tour.length) setTimeout(() => showTip(0), 0);
  /* Full screen, from any page: the page fills the window, without the bar
     and the side columns (the website's own, not the browser's F11). */
  const focusBtn = !flood ? Focus.button() : null;
  if (focusBtn) focusBtn.classList.add('topbar-focus');
  const tools = user && (user.staffId || user.studentId) && !user.preview
    ? el('div.topbar-tools', {}, focusBtn, user.staffId ? bellButton() : null, profileButton(), tip)
    : el('div.topbar-tools', {},
    focusBtn,
    el('button.btn-quiet.btn-sm.theme-btn', { type: 'button', 'data-theme-toggle': true }, el('span.tt-ic', { 'aria-hidden': 'true' }), el('span.tt-label', {}, 'Light')),
    /* What an account gets that a guest can see but not use: pressing it asks them to sign in. */
    !user ? el('a.btn.btn-sm.btn-quiet.locked-feat', { href: `/signin?next=${encodeURIComponent(location.pathname)}`, title: 'Sign in to choose a background of your own' }, Icon('lock'), el('span', {}, 'Background')) : null,
    accountLink ? el(`a.btn.btn-sm.acctlink${hasAccount ? '.btn-quiet' : ''}`, { href: '/signin' }, accountLabel) : null,
    tip,
    user
      ? el('button.btn-sm', {
          onclick: async () => {
            try { await api.post('/api/auth/logout'); } catch { /* going anyway */ }
            ViewAs.set('');
            Store.del('bell.level');
            location.href = '/';
          },
        }, W('nav.logout', 'Log out'))
      : null,
  );

  const bar = el(`header.topbar${flood ? '.topbar--flood' : ''}`, {},
    el(`div.topbar-in${flood ? '' : '.wrap'}`, {},
      menuButton,
      el('a.brand', { href: '/' }, el('b', { text: (site && site.schoolName) || 'PSH' })),
      nav,
      readout,
      tools,
    ),
  );

  /* When the links do not all fit on the row, the ones that do not fit go
     into a "More" menu at its end, last first -- never the page you are on.
     Worked out again whenever the window or the bar changes size. */
  const more = el('button.navlink.navlink-more', { type: 'button', hidden: true, 'aria-haspopup': 'menu', title: 'More pages', onclick: (e) => {
    Menu.open(e.currentTarget, tucked.map((a) => ({ label: a.title || a.textContent.trim() || 'Lock', onClick: () => { if (a.dataset.notice !== undefined) a.click(); else location.href = a.getAttribute('href'); } })), { title: 'More' });
  } }, el('span.nl-text', {}, 'More'), Icon('down'));
  nav.append(more);
  let tucked = [];
  /* Does a link stick out past the row's right edge? Measured by where the
     links themselves end, not by the row's scroll width, which also counts
     things drawn around a link (the underline of the page you are on, a
     badge) and so said "too wide" when everything fitted. */
  const sticksOut = () => {
    const edge = nav.getBoundingClientRect().right + 1;
    return Array.from(nav.children).some((a) => !a.hidden && a.getBoundingClientRect().right > edge);
  };
  const fitNav = () => {
    if (!nav.isConnected || !nav.clientWidth) return;
    for (const a of nav.children) if (a !== more) a.hidden = false;
    more.hidden = true; tucked = [];
    /* Down the side there is a row for every page: nothing goes under More. */
    if (['left', 'right'].includes(NavPos.get()) && matchMedia('(min-width: 781px)').matches) return;
    if (!sticksOut()) return;
    more.hidden = false;
    const links = Array.from(nav.children).filter((a) => a !== more && a.getAttribute('aria-current') !== 'page');
    for (let i = links.length - 1; i >= 0 && sticksOut(); i--) { links[i].hidden = true; tucked.unshift(links[i]); }
    more.classList.toggle('has-pip', tucked.some((a) => a.querySelector('.pip:not([hidden])')));
  };
  /* The whole bar is watched, not just the row of links: the row shrinks when links are put away, so watching only it can miss room coming back. */
  if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(() => requestAnimationFrame(fitNav)); ro.observe(nav); setTimeout(() => { if (nav.parentElement) ro.observe(nav.parentElement); }, 0); }
  window.addEventListener('resize', () => requestAnimationFrame(fitNav));
  /* Again once the bar has settled: the fonts, the clock and the name beside the picture all change its widths a little after it is drawn. */
  setTimeout(fitNav, 0); setTimeout(fitNav, 400); setTimeout(fitNav, 1500);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => requestAnimationFrame(fitNav)).catch(() => {});

  Theme.apply(Theme.get());
  setTimeout(() => Theme.apply(Theme.get()), 0);   // again once the bar is on the page, so its Light/Dark button gets its picture
  Background.apply(user && user.background ? user.background : null, false, current);
  previewBar(user);
  phoneShell();
  window.__dnd = (user && user.dnd) || { on: false, until: '' }; setTimeout(paintDnd, 0);
  Extras.start(user, site, announcements);

  /* The bar is one row on a laptop and two on a phone, and other things pin
     themselves just beneath it. Publish its real height rather than guess. */
  /* --topbar-h is what is taken up at the top of the screen (nothing when the bar is at the bottom or a side); --navbar-h is the bar's own height. */
  const publish = () => {
    if (!bar.offsetHeight) return;
    const root = document.documentElement.style, pos = NavPos.get();
    root.setProperty('--navbar-h', `${bar.offsetHeight}px`);
    root.setProperty('--topbar-h', pos === 'top' ? `${bar.offsetHeight}px` : '0px');
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(publish).observe(bar);
  setTimeout(publish, 0);
  window.addEventListener('resize', publish);
  // The pip is not in the page yet -- the caller is about to put the bar there.
  setTimeout(() => paintAnnouncementPip(announcements), 0);
  setTimeout(() => paintPollPip((site && site.pollIds) || []), 0);
  return bar;
}

/* Keep the little red counters in the nav honest. */
/* The numbers on the top bar, kept fresh every 30 seconds while the page is open. */
let pipTimer = null;
async function refreshPips(user, site) {
  if (!pipTimer) pipTimer = setInterval(() => { if (!document.hidden) refreshPips(user, site); }, 30000);
  /* Lost & Found: staff wrote in a chat this browser started. */
  try { const n = (await api.get('/api/lostfound/mine')).unread || 0; $$('#pip-lf').forEach((pip) => { pip.textContent = n; pip.hidden = !n; }); } catch { /* fine */ }
  /* A decision on their staff application they have not looked at yet. */
  if (user && $('#pip-apps')) {
    try { const n = (await api.get('/api/apps/news')).news || 0; const pip = $('#pip-apps'); if (pip) { pip.textContent = n; pip.hidden = !n; } } catch { /* fine */ }
  }
  if (user || (site && site.mode === 'public')) {
    try {
      const { tickets } = await api.get('/api/support/tickets');
      const mine = tickets.filter((t) => !t.seenByUser).length;
      const pip = $('#pip-mine');
      if (pip) { pip.textContent = mine; pip.hidden = mine === 0; }
    } catch { /* not important enough to shout about */ }
  }
  /* The owner sees how many requested updates are waiting. */
  if (user && user.isOwner && !user.preview) {
    try {
      const n = (await api.get('/api/requests/count')).waiting || 0;
      const pip = $('#pip-req');
      if (pip) { pip.textContent = n; pip.hidden = n === 0; }
    } catch { /* an older server has no such list */ }
  }
  if (user && user.isStaff) {
    try {
      const o = await api.get('/api/admin/overview');
      let n = (o.unreadTickets || 0) + (o.newApps || 0) + (o.appUnread || 0) + (o.lostFound || 0) + (o.recoveryWaiting || 0) + (o.openFlags || 0) + (o.missedCalls || 0) + (o.newCritical || 0);
      if (userCan(user, 'chat.use')) {
        try { n += (await api.get('/api/chat/unread')).unread || 0; } catch { /* chat is optional */ }
      }
      const pip = $('#pip-staff');
      if (pip) { pip.textContent = n; pip.hidden = n === 0; }
    } catch { /* no permission, fine */ }
  }
}

/* ------------------------------------------------------------------------
   Swiping, on a phone.

     right   goes back one step if there is one (out of a conversation to the
             list of conversations, out of a staff section to the list of
             sections); otherwise it opens the menu drawer
     left    on the open drawer, shuts it
     down    on a sheet that rose from the bottom, shuts it

   A swipe that starts on something that itself slides sideways (a wide
   table, a row of pills) or in a box being typed in is left alone.
------------------------------------------------------------------------ */
(() => {
  let start = null;
  const slides = (node) => {
    for (let n = node; n && n !== document.body; n = n.parentElement) {
      if (n.scrollWidth > n.clientWidth + 4) {
        const flow = getComputedStyle(n).overflowX;
        if (flow === 'auto' || flow === 'scroll') return true;
      }
    }
    return false;
  };
  const stepBack = () => {
    if (location.pathname !== '/staff') return false;
    const inChat = document.body.classList.contains('in-convo') ? $('.cl-back') : null;
    if (inChat) { inChat.click(); return true; }
    const inner = $('#view .subback');                    // a screen inside a section, such as one person in Staff IDs
    if (inner) { inner.click(); return true; }
    const line = $('.sideswitch');
    if (line && document.body.dataset.view && document.body.dataset.view !== 'menu') { line.click(); return true; }
    return false;
  };
  /* Pulling down from the very top of a page reloads it. An arrow follows
     the finger and turns over once it has been pulled far enough to let go.
     It only starts when nothing under the finger has been scrolled down --
     so reading back through a long chat does not set it off. */
  const PULL = 84;
  let pull = null, puller = null;
  const atTop = (node) => {
    for (let n = node; n && n !== document.documentElement; n = n.parentElement) {
      if (n.scrollTop > 0) return false;
      // a chat's messages begin at the bottom: its "top" is not the top of the page
      if (n.id === 'chatlog' || (n.classList && n.classList.contains('chatlog'))) return false;
    }
    return true;
  };
  const dropPuller = () => { if (puller) { puller.remove(); puller = null; } pull = null; };
  document.addEventListener('touchmove', (e) => {
    if (!pull || e.touches.length !== 1) return;
    const t = e.touches[0], dy = t.clientY - pull.y, dx = t.clientX - pull.x;
    if (dy < 12 || Math.abs(dx) > dy) { if (puller) puller.style.transform = 'translate(-50%, -60px)'; pull.far = false; return; }
    if (!puller) { puller = el('div.pullrefresh', { 'aria-hidden': 'true' }, Icon('down')); document.body.append(puller); }
    const d = Math.min(dy * 0.5, PULL + 26);
    pull.far = dy * 0.5 >= PULL;
    puller.style.transform = `translate(-50%, ${d - 46}px)`;
    puller.classList.toggle('ready', pull.far);
  }, { passive: true });
  document.addEventListener('touchcancel', dropPuller, { passive: true });

  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || window.innerWidth > 780) { start = null; return; }
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY, at: Date.now(), target: e.target };
    dropPuller();
    const el0 = e.target && e.target.closest ? e.target : null;
    if (el0 && !$('.modal-back, .notice-back, .drawer-back') && !el0.closest('input, textarea, select, [contenteditable], .emojipicker, .usermenu, .ctxmenu') && atTop(el0)) pull = { x: t.clientX, y: t.clientY, far: false };
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (pull && pull.far && puller) { puller.classList.add('going'); puller.style.transform = 'translate(-50%, 38px)'; pull = null; start = null; setTimeout(() => location.reload(), 180); return; }
    dropPuller();
    const s = start; start = null;
    if (!s || !e.changedTouches.length) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x, dy = t.clientY - s.y, quick = Date.now() - s.at < 600;
    const target = s.target && s.target.closest ? s.target : null;
    if (!target || !quick) return;
    const drawer = $('.drawer-back');
    const sheet = target.closest('.moresheet, .emojipicker.sheet, .usermenu');
    if (sheet) {
      if (dy > 70 && Math.abs(dx) < 60 && sheet.scrollTop <= 0) {
        const back = sheet.closest('.modal-back');
        if (back) back.click(); else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      }
      return;
    }
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6) return;        // not a sideways swipe
    if (drawer) { if (dx < 0) drawer.click(); return; }
    if (dx < 0) return;
    if ($('.modal-back, .notice-back') || target.closest('input, textarea, select, [contenteditable], .emojipicker') || slides(target)) return;
    if (stepBack()) return;
    const menu = $('.menubtn');
    if (menu) menu.click();
  }, { passive: true });
})();

/* ------------------------------------------------------------------------
   The things that are the same on every page and belong to this browser
   rather than to a page: notifications, installing the site as an app, how
   the tabs look, and the "this device wants to sign in" question.
------------------------------------------------------------------------ */
const Extras = (() => {
  let started = false, user = null, timer = null, installEvent = null;
  const standalone = () => { try { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { return false; } };
  const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent || '');
  /* The browser says the site can be installed. Keep its offer so that our own
     Install button can use it, and -- once per browser -- say so on the page. */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e;
    if (!isTouch() || standalone() || Store.get('bell.install.asked', '')) return;
    setTimeout(() => {
      if ($('.installask') || $('.notifyask') || $('.modal-back') || !installEvent) return;
      const done = (go) => { Store.set('bell.install.asked', '1'); card.remove(); if (go) install(); };
      const card = el('div.notifyask.installask', { role: 'dialog', 'aria-label': 'Install the app' },
        el('div', {}, el('b', {}, 'Install this as an app?'), el('span', {}, 'It goes on your home screen and opens full-screen, without the browser around it.')),
        el('div.notifyask-acts', {},
          el('button.btn-quiet.btn-sm', { type: 'button', onclick: () => done(false) }, 'Not now'),
          el('button.btn-primary.btn-sm', { type: 'button', onclick: () => done(true) }, 'Install')));
      document.body.append(card);
    }, 2500);
  });
  window.addEventListener('appinstalled', () => { installEvent = null; const c = $('.installask'); if (c) c.remove(); toast('Installed. Find it on your home screen.', 'good'); });

  /* ----- notifications ----- */
  const can = () => typeof Notification === 'function';
  const on = () => can() && Notification.permission === 'granted' && Store.get('bell.notify', '') === 'on';
  const blockedNow = () => can() && Notification.permission === 'denied';
  const who = () => (user ? user.who : 'visitor');
  const mark = (kind, id) => Store.set(`bell.notify.${kind}.${who()}`, String(id));
  const seen = (kind) => { const v = Store.get(`bell.notify.${kind}.${who()}`, ''); return v === '' ? -1 : Number(v); };

  async function show(item) {
    if (window.__dnd && window.__dnd.on && (!window.__dnd.until || new Date(window.__dnd.until) > new Date())) return;   // Do Not Disturb: nothing pops up
    const options = { body: item.body, tag: `${item.kind}-${item.id}`, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url: item.url } };
    try {
      /* A phone's browser only lets a notification be shown through the
         service worker, so wait for it to be ready (briefly) rather than
         giving up if it is still starting. */
      const reg = navigator.serviceWorker
        ? await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 4000))])
        : null;
      if (reg && reg.showNotification) return void (await reg.showNotification(item.title, options));
      const n = new Notification(item.title, options);
      n.onclick = () => { window.focus(); location.href = item.url; n.close(); };
    } catch { /* this browser will not show one from here */ }
  }

  /* Push: ask the browser for an address its push service will deliver to,
     and give it to the site. After that a ping reaches this device whether
     the site is open or not. Done quietly whenever notifications are on; a
     browser without push simply carries on with the open-page kind. */
  const keyBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  let pushed = false;
  /* This device's own push address, so the site can leave it out when it tells
     your other devices about a message you sent from this one. */
  async function endpoint() {
    try {
      const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
      const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
      return sub ? sub.endpoint : '';
    } catch { return ''; }
  }
  async function ensurePush() {
    if (pushed || !on() || !navigator.serviceWorker) return;
    try {
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 6000))]);
      if (!reg || !reg.pushManager) return;
      const { key } = await api.get('/api/notify/key');
      let sub = await reg.pushManager.getSubscription();
      // An address made for another key (the site's keys changed) is no use: start again.
      if (sub && sub.options && sub.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== key) {
        await sub.unsubscribe(); sub = null;
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      await api.post('/api/notify/subscribe', { subscription: sub.toJSON() });
      pushed = true;
    } catch { /* not offered here, or refused: the open-page notifications still work */ }
  }
  /* "Check notifications": go through every link in the chain on the device
     in your hand and say, in words, which one is broken. The answers can be
     copied, to send to whoever looks after the site. */
  async function diagnose() {
    const lines = [];
    const list = el('ol.diag');
    const close = () => back.remove();
    const copyBtn = el('button.btn-sm', { type: 'button', onclick: (e) => Staff_copy(lines.join('\n'), e.currentTarget) }, 'Copy these results');
    function Staff_copy(text, button) { navigator.clipboard.writeText(text).then(() => { const w = button.textContent; button.textContent = 'Copied'; setTimeout(() => { button.textContent = w; }, 1400); }, () => toast('Your browser blocked the clipboard.', 'bad')); }
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.wide', {}, el('h3', {}, 'Checking notifications on this device'),
        el('p', {}, 'Each line is one step between the site and a notification appearing here. The first one that fails is the thing to fix.'),
        list,
        el('div.modal-actions', {}, copyBtn, el('button.btn-primary', { type: 'button', onclick: close }, 'Close'))));
    document.body.append(back);
    const step = (state, title, detail, fix) => {
      lines.push(`[${state === 'ok' ? 'OK' : state === 'bad' ? 'FAILED' : 'note'}] ${title}${detail ? ` — ${detail}` : ''}`);
      list.append(el(`li.diag-${state}`, {}, el('b', { text: title }), detail ? el('span', { text: detail }) : null, fix || null));
    };
    const stop = (title, detail, fix) => { step('bad', title, detail, fix); return false; };

    lines.push(`Device: ${navigator.userAgent}`, `Opened as: ${standalone() ? 'installed app' : 'browser tab'} · ${location.origin}`);

    // 1. can this browser do it at all
    if (!can()) {
      return stop('This browser can show notifications', ios() && !standalone()
        ? 'Not here. On an iPhone they only work in the installed app: Share, then Add to Home Screen, and open it from there.'
        : 'No. This browser has no notifications.');
    }
    step('ok', 'This browser can show notifications', standalone() ? 'Running as the installed app.' : 'Running in a browser tab.');

    /* Who this device is matters as much as whether it works: chat pings are
       sent to a person's staff ID, and a device that is only looking at the
       public site, or is in on the student password, is not that person. */
    if (user && user.staffId) step('ok', 'This device is signed in as staff', `As ${user.displayName}. Direct messages and @pings for ${user.displayName} are sent here.`);
    else step('bad', 'This device is signed in as staff', `${user ? 'It is signed in to an account that has no staff roles' : 'It is not signed in at all'}, so the site will only ever send it new announcements — never chat messages or @pings, because it does not know this device is you. Sign in here with your own username and password, or scan your sign-in barcode, then run this check again. The steps below carry on regardless.`);

    // 2. allowed
    if (Notification.permission === 'denied') return stop('Notifications are allowed for this site', 'Blocked.', el('button.btn-sm', { type: 'button', onclick: () => { close(); unblockHelp(); } }, 'How to unblock'));
    if (Notification.permission !== 'granted') {
      let answer = 'default';
      try { answer = await Notification.requestPermission(); } catch { /* stays default */ }
      if (answer !== 'granted') return stop('Notifications are allowed for this site', 'Not allowed yet, and the question was dismissed or refused.');
    }
    Store.set('bell.notify', 'on'); Store.set('bell.notify.answer', 'yes');
    step('ok', 'Notifications are allowed for this site', 'Allowed, and switched on in the site’s own settings.');

    // 3. the service worker
    if (!navigator.serviceWorker) return stop('The background helper (service worker) is running', location.protocol !== 'https:' ? 'Not available: the address does not start with https://.' : 'This browser has none.');
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 8000))]);
    if (!reg) return stop('The background helper (service worker) is running', 'It did not start within 8 seconds. Reload the page and run this again.');
    /* Is it a copy that knows about pushes? One from before they existed
       answers nothing, and would swallow a push without showing anything. */
    const helper = reg.active || reg.waiting || reg.installing;
    const version = await new Promise((resolve) => {
      if (!helper) return resolve(null);
      const ch = new MessageChannel();
      ch.port1.onmessage = (e) => resolve(e.data || null);
      try { helper.postMessage({ type: 'version' }, [ch.port2]); } catch { return resolve(null); }
      setTimeout(() => resolve(null), 2500);
    });
    if (!version || !version.push) {
      try { await reg.update(); } catch { /* it will update on its own */ }
      return stop('The background helper (service worker) is running', 'It is running, but it is an old copy from before push notifications existed, so it cannot receive them. A new copy is being fetched now. Close this app or tab completely (swipe it away), open it again, and run this check once more.');
    }
    step('ok', 'The background helper (service worker) is running', `Up to date (copy ${version.version}).`);

    // 4. can a notification be drawn here at all
    try {
      await reg.showNotification('Test 1 of 2: this device', { body: 'Shown directly by this device. If you can see this, notifications can appear here.', tag: 'local-test', icon: '/icons/icon-192.png' });
      let up = [];
      try { up = await reg.getNotifications({ tag: 'local-test' }); } catch { up = [null]; }   // cannot ask: assume it is there
      if (!up.length) {
        return stop('A notification can be shown on this device', 'The phone took “Test 1 of 2” and then did not put it up. Notifications for this app or browser are switched off in the phone’s own settings. On a Samsung: Settings → Notifications → App notifications → find the browser this was installed from (Samsung Internet or Chrome) and switch it on; then open it and make sure the “Websites” or site category inside is on too.');
      }
      step('ok', 'A notification can be shown on this device', '“Test 1 of 2” is in the notification shade now. If you cannot find it there, pull the shade down and look: it may have arrived silently.');
    } catch (err) {
      return stop('A notification can be shown on this device', `The device refused: ${err && err.message ? err.message : err}`);
    }

    // 5. a push address
    if (!reg.pushManager) return stop('This device has a push address', 'This browser has no push. Notifications will only arrive while the site is open.');
    let sub = null;
    try {
      const { key } = await api.get('/api/notify/key');
      sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    } catch (err) {
      return stop('This device has a push address', `The browser could not get one: ${err && err.name ? `${err.name}: ` : ''}${err && err.message ? err.message : err}. On Android this usually means Google Play services is missing, switched off, or restricted for this browser.`);
    }
    let host = ''; try { host = new URL(sub.endpoint).hostname; } catch { /* odd address */ }
    try { await api.post('/api/notify/subscribe', { subscription: sub.toJSON() }); pushed = true; }
    catch (err) { return stop('This device has a push address', `The site would not accept it (${host}): ${err.message}`); }
    step('ok', 'This device has a push address', `Given by ${host}, and the site has it.`);

    // 6. the real thing
    let out = null;
    try { out = await api.post('/api/notify/test', { endpoint: sub.endpoint }); }
    catch (err) { return stop('The server can send a push to this device', `The site could not run the test: ${err.message}. If this says "No such endpoint", the server has not been restarted since the update.`); }
    if (out.outcome === 'sent') {
      step('ok', 'The server can send a push to this device', `${out.service} accepted it for delivery.`);
      /* Accepted is not arrived. Wait for the background helper to say it got
         it, and whether the phone agreed to show it. */
      const waiting = el('li.diag-wait', {}, el('b', {}, 'The push reaches this device'), el('span', {}, 'Waiting up to 25 seconds for it to arrive…'));
      list.append(waiting);
      const heard = await new Promise((resolve) => {
        let got = null;
        const onMsg = (e) => {
          const d = e.data || {};
          if (d.tag !== 'push-test') return;
          if (d.type === 'push-received') got = got || { received: true };
          if (d.type === 'push-shown') { cleanup(); resolve({ received: true, shown: true, visible: d.visible !== false }); }
          if (d.type === 'push-error') { cleanup(); resolve({ received: true, shown: false, error: d.error }); }
        };
        const cleanup = () => { navigator.serviceWorker.removeEventListener('message', onMsg); clearTimeout(timer); };
        const timer = setTimeout(() => { cleanup(); resolve(got); }, 25000);
        navigator.serviceWorker.addEventListener('message', onMsg);
        if (navigator.serviceWorker.startMessages) navigator.serviceWorker.startMessages();
      });
      waiting.remove();
      if (!heard) {
        stop('The push reaches this device', 'Google accepted it, but nothing arrived here in 25 seconds. The phone is holding it back. On a Samsung: (1) Settings → Battery → Background usage limits: take the browser this was installed from (Samsung Internet or Chrome) out of “Sleeping apps” and “Deep sleeping apps”. (2) Settings → Apps → that browser → Battery → Unrestricted. (3) Settings → Apps → Google Play services → Mobile data: allow background data. (4) Turn off Power saving and Data saver while testing. Then run this check again.');
      } else if (heard.error) {
        stop('The push reaches this device', `It arrived, but the phone refused to show it: ${heard.error}`);
      } else if (!heard.shown) {
        stop('The push reaches this device', 'It arrived, but the background helper did not finish showing it. Close the app completely, open it again, and run this check once more.');
      } else if (!heard.visible) {
        stop('The push reaches this device', 'It arrived and was handed to the phone, and the phone did not put it up. Notifications for this app or browser are switched off in the phone’s settings: Settings → Notifications → App notifications → the browser this was installed from.');
      } else {
        step('ok', 'The push reaches this device', 'It arrived and “Test 2 of 2” is in the notification shade. Push is working on this device. From here on, a direct message or an @ of you will arrive the same way, even with the app shut.');
        step('note', 'What sets one off', user && user.staffId ? `You are signed in here as ${user.displayName}. Each chat has a bell at the top: All messages (every message there), Only @pings, or Nothing. It starts on All messages. A message you send yourself is announced on your other devices, not the one you sent it from. New announcements always notify.` : 'This device is not signed in as a member of staff, so it is only sent new announcements. Chat pings go to staff: sign in on this device with your own username and password (or scan your barcode) to get them here.');
        /* Arriving with the app open proves less than it seems: phones are
           strictest when the browser is shut. This sends one half a minute
           from now, so the app can be closed first. */
        const shutNote = el('span', {}, 'Phones hold notifications back most when the app is shut. Press the button, then close this app completely (swipe it away) within 30 seconds and wait. A notification saying “It arrived with the app shut” should appear.');
        const shutBtn = el('button.btn-sm', { type: 'button', onclick: async () => {
          shutBtn.disabled = true;
          try {
            await api.post('/api/notify/test', { endpoint: sub.endpoint, delay: 30 });
            let left = 30;
            const tick = () => { shutNote.textContent = left > 0 ? `Sending in ${left} seconds. Close this app completely now (swipe it away) and wait.` : 'Sent. If nothing appeared while the app was shut, the phone is blocking it: on a Samsung, Settings → Battery → Background usage limits → take the browser this was installed from out of “Sleeping apps” and “Deep sleeping apps”, and set its battery use to Unrestricted (Settings → Apps → that browser → Battery).'; if (left-- > 0) setTimeout(tick, 1000); };
            tick();
          } catch (err) { shutBtn.disabled = false; toast(err.message, 'bad'); }
        } }, 'Test it with the app shut');
        lines.push('[note] A test with the app shut is available: press "Test it with the app shut".');
        list.append(el('li.diag-note', {}, el('b', {}, 'Does it arrive with the app shut?'), shutNote, shutBtn));
      }
    } else if (out.outcome === 'failed') {
      stop('The server can send a push to this device', `The server could not connect to ${out.service} (${out.detail}). The computer the site runs on is not allowed to make outgoing connections, or has no route to it. That is a setting at the host, not on this phone.`);
    } else if (out.outcome === 'refused') {
      stop('The server can send a push to this device', `${out.service} refused it: ${out.status}${out.detail ? ` — ${out.detail}` : ''}.`);
    } else if (out.outcome === 'gone') {
      try { await sub.unsubscribe(); } catch { /* fine */ }
      pushed = false;
      stop('The server can send a push to this device', 'This device’s push address had expired. It has been thrown away: run the check again to get a new one.');
    } else {
      stop('The server can send a push to this device', out.detail || 'It did not go, and the server did not say why.');
    }
  }

  /* Stop this browser being sent to: notifications turned off, or signing out. */
  async function dropPush() {
    pushed = false;
    try {
      const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
      const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
      if (!sub) return;
      await api.post('/api/notify/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    } catch { /* nothing to drop */ }
  }

  /* The site is on screen: everything it put in the notification panel is
     taken back out (the live countdown stays; it is not news). What was in
     them is in the bell. */
  async function clearShown() {
    if (document.hidden || !navigator.serviceWorker) return;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg || !reg.getNotifications) return;
      for (const n of await reg.getNotifications()) if (n.tag !== 'live-countdown') n.close();
    } catch { /* nothing to clear */ }
  }

  async function check() {
    clearShown();
    if (!on()) return;
    ensurePush();
    try {
      const chat = seen('chat'), ann = seen('ann');
      const first = chat < 0 || ann < 0;
      const data = await api.get(first ? '/api/notify' : `/api/notify?chat=${chat}&ann=${ann}`);
      mark('chat', data.chat); mark('ann', data.ann);
      if (first) return;   // only from now on -- not everything that came before
      for (const item of data.items) {
        // Not for what is already in front of you.
        // ...except a ping you sent yourself: that one is always shown, since the point of it is to see it arrive.
        /* With the site in front of you nothing goes to the phone's or the
           computer's notification panel: it is in the bell at the top right,
           which is where you are already looking. A notification is only
           for when the site is not on screen. */
        if (document.hidden) await show(item);
      }
    } catch { /* try again next time */ }
  }

  async function turnOn() {
    if (!can()) return toast(ios() && !standalone() ? 'On an iPhone, notifications only work once the site is installed: Share, then Add to Home Screen.' : 'This browser cannot show notifications.', 'bad');
    let answer = Notification.permission;
    if (answer === 'default') { try { answer = await Notification.requestPermission(); } catch { answer = 'denied'; } }
    if (answer !== 'granted') { Store.set('bell.notify', 'off'); return toast('Notifications are blocked for this site in your browser’s settings.', 'bad'); }
    Store.set('bell.notify', 'on'); Store.set('bell.notify.answer', 'yes');
    await check();
    toast('Notifications are on for this browser.', 'good');
    show({ kind: 'hello', id: Date.now(), title: 'Notifications are on', body: user && user.isStaff ? 'You will hear about direct messages, @pings and announcements.' : 'You will hear about new announcements.', url: location.pathname });
  }
  // Turning them off yourself is an answer: the site does not ask again.
  const turnOff = () => { Store.set('bell.notify', 'off'); Store.set('bell.notify.answer', 'no'); dropPush(); toast('Notifications are off for this browser.', ''); };
  const toggle = () => (on() ? turnOff() : turnOn());

  /* Whenever the site finds notifications are not on -- in the browser or in
     the installed app -- it asks: Allow, or Don't allow. Once per visit, a few
     seconds in, and only where there is something to be notified about.
     "Don't allow" is remembered and it stops asking; they can still be turned
     on from Settings.

     What it can do depends on where things stand:
       not decided yet      Allow brings up the browser's own question
       blocked in settings  the site cannot ask again; it says where to unblock
       cannot (iPhone, not installed)   it says to install the app first */
  /* Where to switch notifications back on once they have been blocked: it is
     a different place in a browser, in an installed app on Android, and on an
     iPhone. */
  function unblockHelp() {
    const steps = standalone() && ios()
      ? ['Open the iPhone’s Settings app.', 'Tap Notifications, then find this app in the list.', 'Turn on Allow Notifications, then come back here.']
      : standalone()
        ? ['Press and hold this app’s icon on your home screen and tap the “i” (App info).', 'Tap Notifications and switch them on.', 'Come back here. If it still says blocked, open the site in your browser, tap the lock beside the address, and set Notifications to Allow.']
        : ['Tap the lock (or the sliders) beside the address at the top.', 'Find Notifications and set it to Allow.', 'Reload the page.'];
    const close = () => back.remove();
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal', {}, el('h3', {}, 'Switching notifications back on'),
        el('p', {}, 'They were blocked, and a site is not allowed to ask a second time. You can undo it yourself:'),
        el('ol.steps', {}, steps.map((t) => el('li', { text: t }))),
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: close }, 'Got it'))));
    document.body.append(back);
  }

  let offerArgs = null;
  function offer(site, announcements) {
    offerArgs = [site, announcements];
    const staff = !!(user && user.isStaff);
    if (!staff && !(announcements && announcements.tab)) return;
    if (on() || Store.get('bell.notify.answer', '') === 'no') return;
    /* At most once every twelve hours. (It used to be once per visit, but an
       installed app is one visit that lasts for days: it would have asked
       once and then never noticed anything again.) */
    const last = Number(Store.get('bell.notify.askedAt', '0')) || 0;
    if (Date.now() - last < 12 * 36e5) return;
    const phoneNeedsInstall = !can() && ios() && !standalone();
    if (!can() && !phoneNeedsInstall) return;            // a browser with no notifications at all: nothing to offer
    setTimeout(() => {
      if ($('.notifyask') || $('.modal-back') || on()) return;
      Store.set('bell.notify.askedAt', String(Date.now()));
      const blocked = can() && Notification.permission === 'denied';
      const what = staff ? 'direct messages, @pings and new announcements' : 'new announcements';
      const done = (allow) => {
        card.remove();
        if (!allow) return Store.set('bell.notify.answer', 'no');
        if (phoneNeedsInstall) return install();
        if (blocked) return unblockHelp();
        turnOn();
      };
      const card = el('div.notifyask', { role: 'dialog', 'aria-label': 'Notifications' },
        el('div', {}, el('b', {}, 'Allow notifications?'),
          el('span', {}, phoneNeedsInstall ? `On an iPhone, notifications for ${what} only work once the site is installed as an app. Allow starts that.`
            : blocked ? `Notifications are blocked for ${standalone() ? 'this app in your phone’s settings' : 'this site in your browser'}. Allow shows how to unblock them, so you hear about ${what}.`
            : `Notifications are off${standalone() ? ' for this app' : ''}. Allow them to hear about ${what}, even when this is in the background.`)),
        el('div.notifyask-acts', {},
          el('button.btn-quiet.btn-sm', { type: 'button', onclick: () => done(false) }, 'Don’t allow'),
          el('button.btn-primary.btn-sm', { type: 'button', onclick: () => done(true) }, 'Allow')));
      document.body.append(card);
    }, 3500);
  }

  /* ----- installing the site as an app (phones and tablets only) ----- */
  const canInstall = () => isTouch() && !standalone();
  async function install() {
    if (installEvent) {
      const e = installEvent; installEvent = null;
      e.prompt();
      try { await e.userChoice; } catch { /* dismissed */ }
      return;
    }
    const steps = ios()
      ? ['Tap the Share button (the square with an arrow) at the bottom of Safari.', 'Scroll down and tap “Add to Home Screen”.', 'Tap Add. The site now opens from your home screen like an app.']
      : ['Open your browser’s menu (the three dots).', 'Tap “Install app” or “Add to Home screen”.', 'Confirm. The site now opens from your home screen like an app.'];
    const close = () => back.remove();
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal', {}, el('h3', {}, 'Install as an app'),
        el('ol.steps', {}, steps.map((t) => el('li', { text: t }))),
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: close }, 'Got it'))));
    document.body.append(back);
  }

  /* ----- how the tabs look: icons, words, or both ----- */
  const NAV = [['', 'Text'], ['both', 'Icons and text'], ['icons', 'Icons only'], ['text', 'Text only']];
  const navNow = () => document.documentElement.dataset.nav || '';
  const navItems = () => NAV.map(([value, label]) => ({
    label: `${navNow() === value ? '✓ ' : ''}${value === '' ? 'Automatic' : label}`, hint: value === '' ? 'the usual' : '',
    onClick: () => { Store.set('bell.nav', value); document.documentElement.dataset.nav = value; },
  }));
  const navMenu = (anchor) => Menu.open(anchor, navItems(), { title: 'How the links at the top look' });

  /* For the More sheet on a phone... */
  /* ----- the live countdown notification -----
     One notification that stays in the shade while school is on and is
     rewritten every minute: the block, when it ends, minutes left. It is per
     device, and carries this device's lunch and class names. */
  const liveOn = () => on() && Store.get('bell.live', '') === 'on';
  async function sendLive(turnOn, show) {
    await ensurePush();
    const ep = await endpoint();
    if (!ep) throw new Error('This device has no push address yet. Open Check notifications to see why.');
    let classes = {};
    try { classes = JSON.parse(Store.get('bell.classes', '') || '{}') || {}; } catch { /* none */ }
    await api.put('/api/notify/live', { endpoint: ep, on: turnOn, show, wave: Store.get('bell.wave', '') || 'A', classes });
  }
  async function toggleLive() {
    if (!on()) return toast('Turn notifications on first, then the live countdown.', 'bad');
    const next = !liveOn();
    try {
      await sendLive(next, true);
      Store.set('bell.live', next ? 'on' : 'off');
      toast(next ? 'Live countdown is on. It shows in your notifications while school is on.' : 'Live countdown is off.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }
  // Keep the server's copy of this device's lunch and class names up to date.
  if (liveOn()) setTimeout(() => { sendLive(true, false).catch(() => {}); }, 4000);

  const rows = (closeSheet) => [
    can() || ios() ? el('button.morerow', { type: 'button', dataset: { part: 'push' }, onclick: () => { closeSheet(); if (blockedNow()) unblockHelp(); else toggle(); } },
      el('span', { text: on() ? 'Turn notifications off' : blockedNow() ? 'Notifications are blocked — how to fix' : 'Turn notifications on' }),
      el('small', { text: on() ? 'on' : blockedNow() ? 'blocked' : 'off' })) : null,
    can() ? el('button.morerow', { type: 'button', dataset: { part: 'push-live' }, onclick: () => { closeSheet(); toggleLive(); } },
      el('span', { text: liveOn() ? 'Turn live countdown off' : 'Live countdown in notifications' }), el('small', { text: liveOn() ? 'on' : 'off' })) : null,
    can() || ios() ? el('button.morerow', { type: 'button', dataset: { part: 'push-check' }, onclick: () => { closeSheet(); diagnose(); } }, el('span', {}, 'Check notifications')) : null,
    canInstall() ? el('button.morerow', { type: 'button', dataset: { part: 'install' }, onclick: () => { closeSheet(); install(); } }, el('span', {}, 'Install as an app')) : null,
  ];
  /* ...and for the profile menu on a computer. */
  const buttons = (closeMenu) => [
    canInstall() ? el('button', { type: 'button', role: 'menuitem', dataset: { part: 'install' }, onclick: () => { closeMenu(); install(); } }, 'Install as an app') : null,
    can() ? el('button', { type: 'button', role: 'menuitem', dataset: { part: 'push' }, onclick: () => { closeMenu(); if (blockedNow()) unblockHelp(); else toggle(); } }, on() ? 'Turn notifications off' : blockedNow() ? 'Notifications are blocked — how to fix' : 'Turn notifications on') : null,
    can() ? el('button', { type: 'button', role: 'menuitem', dataset: { part: 'push-live' }, onclick: () => { closeMenu(); toggleLive(); } }, liveOn() ? 'Turn live countdown off' : 'Live countdown in notifications') : null,
    can() ? el('button', { type: 'button', role: 'menuitem', dataset: { part: 'push-check' }, onclick: () => { closeMenu(); diagnose(); } }, 'Check notifications') : null,
  ];
  /* Everybody else finds them on the right-click menu. */
  Menu.onContext(() => [
    can() ? { label: on() ? 'Turn notifications off' : 'Turn notifications on', onClick: toggle } : null,
  ], { tail: true });

  /* ----- "this device wants to sign in" ----- */
  const asked = new Set();
  const device = (agent) => {
    const a = String(agent || '');
    const what = /iphone/i.test(a) ? 'an iPhone' : /ipad/i.test(a) ? 'an iPad' : /android/i.test(a) ? 'an Android phone' : /mac os/i.test(a) ? 'a Mac' : /windows/i.test(a) ? 'a Windows computer' : /linux/i.test(a) ? 'a Linux computer' : 'a device';
    const browser = /edg\//i.test(a) ? 'Edge' : /chrome|crios/i.test(a) ? 'Chrome' : /firefox|fxios/i.test(a) ? 'Firefox' : /safari/i.test(a) ? 'Safari' : '';
    return browser ? `${what} (${browser})` : what;
  };
  async function loginRequests() {
    if (!user || !user.studentId || document.hidden) return;
    let list = [];
    try { list = (await api.get('/api/auth/scan-requests')).requests || []; } catch { return; }
    for (const r of list) {
      if (asked.has(r.id)) continue;
      asked.add(r.id);
      const answer = async (approve, button) => {
        button.disabled = true;
        try { await api.post(`/api/auth/scan/${r.id}/decide`, { approve }); toast(approve ? 'Approved. That device is signed in.' : 'Denied.', approve ? 'good' : ''); }
        catch (err) { toast(err.message, 'bad'); }
        back.remove();
      };
      const back = el('div.modal-back.loginask', {},
        el('div.modal', { role: 'alertdialog', 'aria-label': 'A device wants to sign in' },
          el('h3', {}, 'A device wants to sign in as you'),
          el('p', {}, `${device(r.agent)} scanned your sign-in barcode just now and is waiting. Approve it only if that was you.`),
          el('div.modal-actions', {},
            el('button.btn-danger', { type: 'button', onclick: (e) => answer(false, e.currentTarget) }, 'Deny'),
            el('button.btn-primary', { type: 'button', onclick: (e) => answer(true, e.currentTarget) }, 'Approve'))));
      document.body.append(back);
      setTimeout(() => { if (back.isConnected) back.remove(); }, 175000);   // the request has run out by then
    }
  }

  function start(u, site, announcements) {
    user = u;
    if (started) return;
    started = true;
    if (navigator.serviceWorker && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      try { navigator.serviceWorker.register('/sw.js').catch(() => {}); } catch { /* not allowed here */ }
    }
    offer(site, announcements);
    check();
    timer = setInterval(check, 20000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { check(); loginRequests(); if (offerArgs) offer(...offerArgs); } });
    window.addEventListener('focus', clearShown);
    /* Told straight away if the permission is changed from outside (the phone's
       settings, the browser's lock menu): switched on, start listening; taken
       away, the question comes back. */
    try {
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'notifications' }).then((status) => {
          status.onchange = () => {
            if (status.state === 'granted' && Store.get('bell.notify.answer', '') !== 'no') { Store.set('bell.notify', 'on'); const c = $('.notifyask'); if (c) c.remove(); check(); }
            else if (status.state !== 'granted' && offerArgs) { Store.set('bell.notify.askedAt', '0'); offer(...offerArgs); }
          };
        }).catch(() => {});
      }
    } catch { /* this browser has no such thing */ }
    if (u && u.studentId) { loginRequests(); setInterval(loginRequests, 8000); }
    void timer;
  }

  return { start, rows, buttons, toggle, install, canInstall, navMenu, on, dropPush, diagnose, endpoint };
})();

/* Where the nav bar goes: four pictures of a screen with the bar on each side. */
function pickNavPos() {
  const pic = (pos) => {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 80 56'); s.setAttribute('class', 'np-pic'); s.setAttribute('aria-hidden', 'true');
    const r = (x, y, w, h, c) => { const n = document.createElementNS(NS, 'rect'); n.setAttribute('x', x); n.setAttribute('y', y); n.setAttribute('width', w); n.setAttribute('height', h); n.setAttribute('rx', 2); n.setAttribute('class', c); s.append(n); };
    r(1.5, 1.5, 77, 53, 'np-screen');
    if (pos === 'top') r(4, 4, 72, 9, 'np-bar');
    if (pos === 'bottom') r(4, 43, 72, 9, 'np-bar');
    if (pos === 'left') r(4, 4, 15, 48, 'np-bar');
    if (pos === 'right') r(61, 4, 15, 48, 'np-bar');
    return s;
  };
  const cur = NavPos.get();
  const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.modal', { role: 'dialog', 'aria-label': 'Nav bar position' },
    el('h3', {}, 'Nav bar position'),
    el('p', {}, 'Where the bar with the pages sits on this device.'),
    el('div.np-grid', {}, [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']].map(([k, label]) =>
      el('button.np-opt', { type: 'button', 'aria-pressed': cur === k ? 'true' : 'false', onclick: () => { NavPos.set(k); back.remove(); toast(`The nav bar is on the ${k} now.`, 'good'); } }, pic(k), el('b', { text: label })))),
    el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Close'))));
  document.body.append(back);
}

/* The little Do Not Disturb mark on your own picture in the bar. */
function paintDnd() {
  const d = window.__dnd || {};
  const on = !!d.on && (!d.until || new Date(d.until) > new Date());
  document.querySelectorAll('.userbtn').forEach((b) => { b.classList.toggle('is-dnd', on); b.title = on ? 'Do Not Disturb is on — your profile and options' : 'Your profile and options'; });
  clearTimeout(paintDnd.timer);
  if (on && d.until) paintDnd.timer = setTimeout(() => { window.__dnd = { on: false, until: '' }; paintDnd(); }, Math.min(2147483000, Math.max(1000, new Date(d.until) - Date.now() + 500)));
}

window.Chrome = { paintDnd, pickNavPos, Extras, buildTopbar, refreshPips, updatedLabel, timeParts, shortDate, previewBar, unseenAnnouncements, paintAnnouncementPip, paintPollPip, markPollsSeen };
