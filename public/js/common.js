/* Small shared helpers. Deliberately tiny -- no framework on this site. */

/* Where the nav bar sits on this device: top (the usual), bottom, left or
   right. Set from the menu under your name; kept as bell.navpos. Applied
   first thing, so the page is drawn that way from the start. */
const NavPos = {
  get() { try { const v = localStorage.getItem('bell.navpos'); return ['top', 'bottom', 'left', 'right'].includes(v) ? v : 'top'; } catch { return 'top'; } },
  set(v) { try { localStorage.setItem('bell.navpos', v); } catch { /* this visit only */ } NavPos.apply(); },
  apply() { document.documentElement.dataset.navpos = NavPos.get(); if (window.NavWords) NavWords.apply(); window.dispatchEvent(new Event('resize')); },
};
document.documentElement.dataset.navpos = NavPos.get();
window.NavPos = NavPos;
/* Words on the nav bar, or icons only (each page's name shows when the
   pointer rests on its icon). This device's choice, kept as bell.navwords. */
const NavWords = {
  on() { try { return localStorage.getItem('bell.navwords') !== 'off'; } catch { return true; } },
  set(on) { try { localStorage.setItem('bell.navwords', on ? 'on' : 'off'); } catch { /* this visit only */ } NavWords.apply(); },
  apply() {
    const root = document.documentElement;
    if (NavWords.on()) delete root.dataset.nav; else root.dataset.nav = 'icons';
    /* Down the side with no words (or in the staff console): a slim rail of icons. */
    const side = ['left', 'right'].includes(NavPos.get());
    root.classList.toggle('nav-rail', side && (!NavWords.on() || !!(document.body && document.body.classList.contains('console-body'))));
    window.dispatchEvent(new Event('resize'));
  },
};
window.NavWords = NavWords;

/* Where a pop-up dragged to a spot goes. The page's parts sit against the
   left, in the middle, or against the right (and top, middle, bottom), so the
   spot is kept the same way: from the nearest of those, in pixels. On a wider
   or narrower screen it then stays next to the same things -- a plain
   percentage drifts, because the content keeps its width and stays centred.
   pos: { ax: l|c|r, dx, ay: t|m|b, dy } (older ones only { x, y } in %). */
const TipSpot = {
  /* ctx: the page's centred content column (cl..cr) and whether the page is
     centred top to bottom (the countdown). Inside the column it is kept from
     the centre, so it stays by the same content on any width; outside it
     (the margins, a side bar), from the nearest edge. */
  fromBox(left, top, W, H, bw, bh, ctx = {}) {
    const cx = left + bw / 2, cy = top + bh / 2;
    const inColumn = ctx.cl != null && cx >= ctx.cl && cx <= ctx.cr;
    const ax = inColumn ? 'c' : cx < W / 2 ? 'l' : 'r';
    const ay = ctx.middle ? (cy < H / 3 ? 't' : cy > (2 * H) / 3 ? 'b' : 'm') : (cy > H - 120 ? 'b' : 't');
    const dx = ax === 'l' ? left : ax === 'c' ? left - W / 2 : W - left;
    const dy = ay === 't' ? top : ay === 'm' ? top - H / 2 : H - top;
    return { ax, dx: Math.round(dx), ay, dy: Math.round(dy), x: Math.round((left / W) * 1000) / 10, y: Math.round((top / H) * 1000) / 10 };
  },
  resolve(p, W, H, bw, bh) {
    let left, top;
    if (p.ax) {
      left = p.ax === 'l' ? p.dx : p.ax === 'c' ? W / 2 + p.dx : W - p.dx;
      top = p.ay === 't' ? p.dy : p.ay === 'm' ? H / 2 + p.dy : H - p.dy;
    } else { left = (p.x / 100) * W; top = (p.y / 100) * H; }
    return { left: Math.round(Math.max(8, Math.min(left, W - bw - 8))), top: Math.round(Math.max(8, Math.min(top, H - bh - 8))) };
  },
};
window.TipSpot = TipSpot;

/* Parts of the pages switched off, marked "Coming soon", hidden or renamed
   (Staff → Features). Each rule names one part of a page by a selector, with
   its words as a back-up for finding it again if the page has changed. The
   page applies them as it draws, and again whenever it draws more. */
const Features = {
  rules: [],
  norm: (t) => String(t || '').replace(/\s+/g, ' ').trim(),
  textOf(el) { return Features.norm(el.dataset.featOrig || el.textContent).slice(0, 120); },
  here: () => location.pathname.replace(/\/+$/, '') || '/',
  /* Computer or phone: the pages are laid out differently on each. */
  device: (win = window) => (win.matchMedia('(max-width: 780px)').matches ? 'phone' : 'computer'),
  selFor(rule, win = window) {
    const d = Features.device(win), devs = rule.devices || ['computer', 'phone'];
    if (!devs.includes(d)) return null;
    return d === 'phone' ? (rule.selPhone || rule.sel) : (rule.sel || rule.selPhone);
  },
  find(rule, doc = document) {
    const sel = Features.selFor(rule, doc.defaultView || window);
    if (!sel) return [];
    let list = [];
    try { list = Array.from(doc.querySelectorAll(sel)); } catch { list = []; }
    /* A link matched by where it goes ("a[href=...]") is every such link -- the bar, the phone menu -- so it is not narrowed down. */
    if (list.length > 1 && rule.text && !/^a\[href="[^"]*"\]$/.test(sel)) { const same = list.filter((el) => Features.textOf(el).startsWith(rule.text.slice(0, 40))); if (same.length) list = same; }
    if (!list.length && rule.text) {
      const tag = (/([a-z0-9]+)(?:[.#[:][^\s>]*)?\s*$/i.exec(sel) || [])[1] || '*';
      try { list = Array.from(doc.querySelectorAll(tag)).filter((el) => Features.textOf(el) === rule.text).slice(0, 1); } catch { list = []; }
    }
    return list;
  },
  /* The first bit of writing in it, to rename it without touching icons or badges. */
  firstText(el) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue.trim() && !(n.parentElement && n.parentElement.closest('.feat-badge, .pip, .icon')) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    return walk.nextNode();
  },
  /* Is what was put on it still there? A page that redraws a box wipes what was added inside it. */
  intact(el) {
    const look = el.dataset.featLook;
    if (look === 'cover') return !!el.querySelector(':scope > .feat-veil');
    if (look === 'tag') return !!el.querySelector(':scope > .feat-corner');
    if (look === 'badge' && el.classList.contains('feat-soon')) return !!el.querySelector(':scope > .feat-badge');
    return true;
  },
  applyOne(rule, el) {
    if (el.dataset.feat === rule.id && Features.intact(el)) return;
    el.dataset.feat = rule.id;
    if (!el.dataset.featOrig) el.dataset.featOrig = Features.norm(el.textContent).slice(0, 120);
    Features.touched.add(el);
    /* What was there before, so a change can be undone in place (live updates, the owner's Enter). */
    if (!('featTitle' in el.dataset)) el.dataset.featTitle = el.hasAttribute('title') ? el.getAttribute('title') : '\u0000';
    if (rule.rename) { const t = Features.firstText(el); if (t) { if (!Features.names.has(t)) Features.names.set(t, t.nodeValue); (el._featNames = el._featNames || []).push(t); t.nodeValue = t.nodeValue.replace(/\S[\s\S]*\S|\S/, rule.rename); } }
    if (rule.state === 'hidden') el.classList.add('feat-hidden');
    if (rule.state === 'off' || rule.state === 'soon') {
      const soon = rule.state === 'soon';
      const words = soon ? (rule.soon || 'Coming soon') : 'Not available';
      el.classList.add('feat-off'); if (soon) el.classList.add('feat-soon');
      el.setAttribute('aria-disabled', 'true');
      el.title = rule.note || words;
      /* How it looks depends on what it is: a pill on something small, a
         tag in the corner of a card, a frosted cover over a big area. */
      const look = Features.lookFor(el, rule);
      el.dataset.featLook = look;
      if (look === 'field') {
        /* A box to type in or choose from: locked, saying so where its words go. */
        el.dataset.featField = JSON.stringify({ ph: el.getAttribute('placeholder'), ro: el.hasAttribute('readonly'), dis: el.disabled, val: el.value });
        el.setAttribute('readonly', ''); if (el.tagName === 'SELECT') el.disabled = true;
        if ('placeholder' in el) { el.placeholder = words; el.value = ''; }
        el.classList.add('feat-field');   // shown in the box itself, so the row around it keeps its shape
        return;
      }
      if (look === 'badge') { if (soon && !el.querySelector(':scope > .feat-badge')) el.append(el2('span', 'feat-badge', words)); return; }
      /* Corner tag and cover sit inside it, so it must be a frame for them. */
      let host = el;
      if (/^(IMG|VIDEO|IFRAME|CANVAS|SVG)$/i.test(el.tagName)) {   // these cannot hold anything: framed in a box of their own
        host = document.createElement('span'); host.className = 'feat-frame';
        el.replaceWith(host); host.append(el); host.dataset.feat = rule.id; host.dataset.featFrame = '1'; host.classList.add('feat-off'); if (soon) host.classList.add('feat-soon');
        Features.touched.add(host);
      }
      if (getComputedStyle(host).position === 'static') { host.style.position = 'relative'; host.dataset.featPos = '1'; }
      const icon = Icon(soon ? 'clock' : 'lock');
      if (look === 'tag') {
        host.classList.add('feat-tagged');
        if (!host.querySelector(':scope > .feat-corner')) { const t = el2('span', 'feat-corner', ''); t.append(icon, el2('span', '', words)); host.append(t); }
      } else {
        host.classList.add('feat-cover');
        if (!host.querySelector(':scope > .feat-veil')) {
          const v = el2('div', 'feat-veil', '');
          const ic = el2('span', 'feat-vicon', ''); ic.append(icon);
          v.append(ic, el2('b', '', words));
          if (rule.note) v.append(el2('small', '', rule.note));
          if (Features.owner) { const open = el2('button', 'feat-open btn-sm', 'Unblur for me'); open.type = 'button'; open.title = 'Only you, the owner, get this'; open.onclick = (e) => { e.preventDefault(); e.stopPropagation(); enterFeature(host); }; v.append(open); }
          host.append(v);
        }
      }
    }
  },
  /* Small and in a line (a link, a tab, a button, a heading): a pill.
     A card or box: a tag in its corner. A big area: covered. A box to type in: locked.
     rule.look picks one instead ('badge' | 'tag' | 'cover'). */
  lookFor(el, rule = {}) {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return 'field';
    if (['badge', 'tag', 'cover'].includes(rule.look)) return rule.look;
    const inline = /^(A|BUTTON|SPAN|LABEL|B|I|STRONG|EM|SMALL|H1|H2|H3|H4|H5|H6|LI|P|SUMMARY|OPTION)$/.test(el.tagName)
      || el.matches('.btn, .navlink, .navlink-btn, .drawer-row, .tab, .morerow, [role="menuitem"], [role="tab"]');
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return inline ? 'badge' : /^(IMG|VIDEO|IFRAME|CANVAS|SECTION|ARTICLE|MAIN|FORM|TABLE)$/.test(el.tagName) ? 'cover' : 'tag';
    if (inline && r.height < 90) return 'badge';
    if (r.width >= 260 && r.height >= 150) return 'cover';
    if (r.height < 48) return 'badge';
    return 'tag';
  },
  touched: new Set(),
  names: new WeakMap(),
  /* Put one part back exactly as the page drew it. */
  undo(el) {
    if (!el || !el.dataset || !el.dataset.feat) return;
    for (const n of Array.from(el.querySelectorAll(':scope > .feat-badge, :scope > .feat-corner, :scope > .feat-veil'))) n.remove();
    for (const t of el._featNames || []) if (Features.names.has(t)) t.nodeValue = Features.names.get(t);
    el._featNames = [];
    el.classList.remove('feat-off', 'feat-soon', 'feat-hidden', 'feat-tagged', 'feat-cover', 'feat-field');
    el.removeAttribute('aria-disabled');
    if ('featTitle' in el.dataset) { if (el.dataset.featTitle === '\u0000') el.removeAttribute('title'); else el.setAttribute('title', el.dataset.featTitle); }
    if (el.dataset.featPos) el.style.position = '';
    if (el.dataset.featField) {
      try { const f = JSON.parse(el.dataset.featField); if (f.ph == null) el.removeAttribute('placeholder'); else el.setAttribute('placeholder', f.ph); if (!f.ro) el.removeAttribute('readonly'); el.disabled = !!f.dis; if (f.val) el.value = f.val; } catch { /* left as is */ }
    }
    for (const k of ['feat', 'featLook', 'featTitle', 'featPos', 'featField', 'featOrig', 'featPass']) delete el.dataset[k];
    if (el.dataset.featFrame) { delete el.dataset.featFrame; const inner = el.firstElementChild; if (inner) el.replaceWith(inner); }
    Features.touched.delete(el);
  },
  /* New rules while the page is open: everything put back, then the new ones applied. */
  update(rules) {
    try {
      for (const el of Array.from(Features.touched)) Features.undo(el);
      for (const el of Array.from(document.querySelectorAll('[data-feat]'))) Features.undo(el);
      Features.rules = Array.isArray(rules) ? rules : [];
      Features.apply();
      if (!Features.watch && Features.rules.length) Features.start(Features.rules);
    } catch {
      Features.askRefresh();
    }
  },
  /* Only when a part could not be put back cleanly: ask, do not refresh by itself. */
  askRefresh() {
    if (document.querySelector('.feat-refresh')) return;
    const bar = el2('div', 'feat-refresh', '');
    const go = el2('button', 'btn-primary btn-sm', 'Refresh'); go.type = 'button'; go.onclick = () => location.reload();
    const later = el2('button', 'btn-quiet btn-sm', 'Later'); later.type = 'button'; later.onclick = () => bar.remove();
    bar.append(el2('span', '', 'Parts of this page were changed. Refresh to see them.'), later, go);
    document.body.append(bar);
  },
  apply() {
    const here = Features.here();
    for (const rule of Features.rules) {
      if (rule.page !== 'all' && rule.page !== here) continue;
      if (Features.owner && Features.opened().has(rule.id)) continue;   // the owner unblurred this one for themself
      for (const el of Features.find(rule)) Features.applyOne(rule, el);
    }
    Features.paintOpened();
  },
  /* What the owner has opened for themself (Enter, or "Unblur for me"): kept for this tab,
     so it stays open as the page redraws and on the page it leads to. Nobody else is affected. */
  opened() { try { return new Set(JSON.parse(sessionStorage.getItem('bell.feat.opened') || '[]')); } catch { return new Set(); } },
  open(ids) { const s = Features.opened(); for (const id of ids) if (id) s.add(id); try { sessionStorage.setItem('bell.feat.opened', JSON.stringify(Array.from(s))); } catch { /* this page only */ } },
  /* A small reminder, with the way back, while something on this page is open only for the owner. */
  paintOpened() {
    if (!Features.owner) return;
    const here = Features.here(), mine = Features.opened();
    const on = Features.rules.filter((r) => mine.has(r.id) && (r.page === 'all' || r.page === here) && r.state !== 'on' && Features.find(r).length);
    let bar = document.querySelector('.feat-openbar');
    if (!on.length) { if (bar) bar.remove(); return; }
    if (bar) return;
    bar = el2('div', 'feat-openbar', '');
    const again = el2('button', 'btn-sm', 'Blur again'); again.type = 'button';
    again.onclick = () => { const s = Features.opened(); for (const r of on) s.delete(r.id); try { sessionStorage.setItem('bell.feat.opened', JSON.stringify(Array.from(s))); } catch { /* fine */ } bar.remove(); Features.update(Features.rules); };
    bar.append(el2('span', '', 'Unblurred for you only. Everybody else still sees it as set.'), again);
    document.body.append(bar);
  },
  start(rules) {
    Features.rules = Array.isArray(rules) ? rules : [];
    /* Inside the Features editor's preview: its draft rules, for everybody. */
    if (document.documentElement.classList.contains('in-preview')) { try { const d = JSON.parse(localStorage.getItem('bell.feat.preview') || 'null'); if (Array.isArray(d)) Features.rules = d; } catch { /* fine */ } }
    if (!Features.rules.length) return;
    Features.apply();
    if (!Features.watch && typeof MutationObserver === 'function') {
      let queued = false;
      Features.watch = new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; Features.apply(); }); });
      Features.watch.observe(document.body, { childList: true, subtree: true });
    }
  },
};
function el2(tag, cls, text) { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; }
/* Something switched off or "Coming soon" does nothing when pressed -- it says so instead. */
const blockFeature = (e) => {
  const off = e.target && e.target.closest && e.target.closest('.feat-off');
  if (!off || document.documentElement.classList.contains('feat-picking')) return;
  if (e.target.closest('.feat-open')) return;   // the owner's own "Unblur for me"

  if (e.type === 'keydown' && !['Enter', ' '].includes(e.key)) return;
  e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  if (e.type === 'click' || e.type === 'keydown') { const r = Features.rules.find((x) => x.id === off.dataset.feat); if (typeof toast === 'function') toast((r && r.note) || (off.classList.contains('feat-soon') ? `${(r && r.soon) || 'Coming soon'}.` : 'This is not available.'), ''); }
};
for (const type of ['click', 'keydown', 'submit', 'pointerdown', 'mousedown', 'touchstart']) document.addEventListener(type, blockFeature, { capture: true, passive: false });
window.Features = Features;
/* The owner's way in: right-click something switched off or "Coming soon" and
   choose Enter. A link opens; anything else is put back to normal on this page
   so it can be used. Nobody else gets the choice. */
const enterFeature = (off) => {
  const id = off.dataset.feat;
  const link = off.matches('a[href]') ? off : off.querySelector('a[href]');
  if (link && link.getAttribute('href') && !link.getAttribute('href').startsWith('#')) {
    /* Going in: the page it leads to opens unblurred too (whatever is held back on that page). */
    let path = ''; try { path = new URL(link.href, location.href).pathname.replace(/\/+$/, '') || '/'; } catch { /* fine */ }
    Features.open([id].concat(Features.rules.filter((r) => r.page === path).map((r) => r.id)));
    location.href = link.href; return;
  }
  Features.open([id]);
  Features.undo(off);
  Features.paintOpened();
  if (typeof toast === 'function') toast('Opened for you. Everybody else still sees it as set in Features.', 'good');
};
document.addEventListener('DOMContentLoaded', () => {
  if (typeof Menu === 'undefined' || !Menu.onContext) return;
  Menu.onContext((t) => {
    const off = Features.owner && t.closest && t.closest('.feat-off');
    if (!off) return null;
    return [{ label: 'Enter', hint: 'open it anyway — only you can', onClick: () => enterFeature(off) }];
  });
});
/* Inside the pop-up editor's preview (?notips): the page without its own prompts, so they do not cover where the pop-up goes. */
try { if (new URLSearchParams(location.search).has('notips')) document.documentElement.classList.add('in-preview'); } catch { /* fine */ }
NavWords.apply();
document.addEventListener('DOMContentLoaded', () => NavWords.apply());

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* el('div.card', {onclick: fn}, 'text', child) */
function el(spec, props = {}, ...kids) {
  const [tagAndId, ...classes] = spec.split('.');
  const [tag, id] = tagAndId.split('#');
  const node = document.createElement(tag || 'div');
  if (id) node.id = id;
  if (classes.length) node.className = classes.join(' ');

  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className += ` ${v}`;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }

  for (const kid of kids.flat(3)) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

/* Both do nothing when the place to draw is gone: something that finished
   loading after you had moved on (another section, a closed chat) used to
   throw "Cannot read properties of null (reading 'firstChild')" there. */
const clear = (node) => { if (!node) return node; if (node.replaceChildren) node.replaceChildren(); else while (node.firstChild) node.removeChild(node.firstChild); return node; };
const fill = (node, ...kids) => { if (!node) return node; clear(node).append(...kids.flat(3).filter(Boolean)); return node; };

/* ------------------------------- the browser ------------------------------ */

/* localStorage throws in some private modes and when storage is switched off.
   Nothing on this site is worth a blank page over that, so every read and
   write goes through here and quietly does nothing when it cannot. */
/* Is somebody typing right now (a key in the last second and a half)? Work
   that only redraws something on screen -- who is online, read receipts,
   lists that refresh themselves -- waits for a pause, so keys never stutter. */
const Typing = {
  last: 0,
  now() { return Date.now() - this.last < 1500; },
  /* Run fn now, or as soon as the typing stops. Calls with the same key while
     waiting collapse into one. */
  waiting: new Map(),
  /* The same, and also not while the pointer is over `node`: redrawing names
     under the pointer would start their moving color over, like a gif. It
     runs when the pointer leaves. */
  laterOff(key, fn, node) {
    if (node && node.matches && node.matches(':hover')) {
      if (!node.dataset.waitLeave) {
        node.dataset.waitLeave = '1';
        node.addEventListener('mouseleave', () => { delete node.dataset.waitLeave; Typing.later(key, fn); }, { once: true });
      }
      Typing.waiting.set(`${key}:leave`, fn);
      return;
    }
    Typing.later(key, fn);
  },
  later(key, fn) {
    if (!this.now()) { this.waiting.delete(key); return fn(); }
    const had = this.waiting.has(key);
    this.waiting.set(key, fn);
    if (!had) {
      const tick = () => { if (this.now()) return setTimeout(tick, 400); const f = this.waiting.get(key); this.waiting.delete(key); if (f) f(); };
      setTimeout(tick, 400);
    }
  },
};
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) Typing.last = Date.now();
}, true);

const Store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem(key, String(value)); } catch { /* not allowed */ } if (window.Seen) window.Seen.said(key, String(value)); },
  del(key) { try { localStorage.removeItem(key); } catch { /* not allowed */ } },
};

/* --------------------------------- wording -------------------------------- */

/* The owner can reword what visitors read (Staff -> Wording). The server sends
   the full list with /api/config; W('nav.schedule', 'Schedule') returns the
   current wording, or the fallback when the list has not arrived. {name} style
   gaps are filled from `vars`. */
let WORDS = {};
function setWords(map) { if (map && typeof map === 'object') WORDS = map; }
function W(key, fallback, vars) {
  let text = WORDS[key] || fallback || key;
  if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
  return text;
}

/* Only ever follow a ?next= that stays on this site. Anything else -- another
   site, a javascript: link, a protocol-relative //host -- goes to the front
   page instead. */
function safeNext(value) {
  const next = String(value || '');
  if (!/^\/(?![\/\\])/.test(next)) return '/';
  try {
    const url = new URL(next, location.origin);
    return url.origin === location.origin ? url.pathname + url.search + url.hash : '/';
  } catch { return '/'; }
}

/* ------------------------------ the network ------------------------------ */

class ApiError extends Error {
  constructor(message, status, field) { super(message); this.status = status; this.field = field; }
}

/* The owner's "View as" preview belongs to the tab it was started in: who it
   is as is kept for this tab only (it survives a reload, and is gone when the
   tab is closed). */
const ViewAs = {
  get() { try { return sessionStorage.getItem('bell.viewas') || ''; } catch { return ''; } },
  set(target) { try { if (target) sessionStorage.setItem('bell.viewas', target); else sessionStorage.removeItem('bell.viewas'); } catch { /* no storage: no preview */ } },
};
window.ViewAs = ViewAs;
/* Every request this tab makes to the site says who it is viewing as -- not only
   the ones made through api(), so nothing done in a preview tab is done as the owner. */
(() => {
  if (typeof window.fetch !== 'function') return;   // nothing to wrap here
  const plain = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const target = ViewAs.get();
    if (!target) return plain(input, init);
    let url = ''; try { url = typeof input === 'string' ? input : input.url; } catch { url = ''; }
    let same = false; try { same = new URL(url, location.href).origin === location.origin; } catch { same = false; }
    if (!same) return plain(input, init);
    const headers = new Headers(init.headers || (typeof input !== 'string' && input.headers) || {});
    if (!headers.has('x-view-as')) headers.set('x-view-as', target);
    return plain(input, { ...init, headers });
  };
})();

/* ------------------------------- standby -------------------------------
   The server pauses itself when its processor is nearly full (src/load.js):
   everything it is asked is answered "standby". The page then stops, with a
   notice over it, and asks every few seconds whether it is over. When it is,
   the notice goes and whatever was waiting is sent again. Nothing is lost and
   nobody is signed out. */
const Standby = (() => {
  let node = null, waiters = [], timer = null, since = 0;
  const done = () => {
    clearTimeout(timer); timer = null;
    if (node) { node.remove(); node = null; }
    try { document.documentElement.classList.remove('standby-on'); } catch { /* fine */ }
    const list = waiters; waiters = [];
    /* Not everybody at the same instant: that would be the same rush again. */
    for (const go of list) setTimeout(go, Math.random() * 2500);
  };
  /* How full the processor is right now, and the percent it has to get under to carry on. */
  const cpu = (d) => {
    const el = node && node.querySelector('.standby-cpu');
    if (!el || !d || !Number.isFinite(Number(d.cpu))) return;
    const n = Math.max(0, Math.min(100, Math.round(Number(d.cpu))));
    el.hidden = false;
    el.querySelector('b').textContent = `${n}%`;
    el.querySelector('i').style.width = `${n}%`;
    const under = Number(d.resumeBelow);
    el.querySelector('small').textContent = Number.isFinite(under) ? `Carries on under ${Math.round(under)}%` : '';
  };
  const ask = async () => {
    timer = null;
    let on = true;
    try {
      const r = await fetch('/api/standby', { credentials: 'same-origin', cache: 'no-store' });
      if (r.ok) { const d = await r.json(); on = !!d.standby; cpu(d); }
    } catch { on = true; }
    if (!on) return done();
    const el = node && node.querySelector('.standby-for');
    if (el) { const s = Math.round((Date.now() - since) / 1000); el.textContent = s >= 10 ? `Paused for ${s} seconds so far.` : ''; }
    timer = setTimeout(ask, 3500 + Math.random() * 2500);
  };
  const show = () => {
    if (node) return;
    since = Date.now();
    node = document.createElement('div');
    node.className = 'standby-back'; node.setAttribute('role', 'alertdialog'); node.setAttribute('aria-modal', 'true'); node.setAttribute('aria-label', 'Temporary standby mode');
    const box = document.createElement('div'); box.className = 'standby-box';
    const mark = document.createElement('span'); mark.className = 'standby-mark'; mark.setAttribute('aria-hidden', 'true');
    const h = document.createElement('h2'); h.textContent = 'Temporary standby mode';
    const p = document.createElement('p'); p.textContent = 'The site is very busy and has paused for a moment. You do not need to do anything: it will carry on by itself, and nothing you were doing is lost.';
    const s = document.createElement('p'); s.className = 'standby-for'; s.setAttribute('aria-live', 'polite');
    const c = document.createElement('div'); c.className = 'standby-cpu'; c.hidden = true;
    c.innerHTML = '<span>CPU <b></b></span><span class="standby-bar" aria-hidden="true"><i></i></span><small></small>';
    box.append(mark, h, p, c, s); node.append(box);
    fetch('/api/standby', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json()).then(cpu).catch(() => {});
    /* Nothing behind it can be pressed or typed into while it is up. */
    for (const type of ['keydown', 'keyup', 'keypress']) node.addEventListener(type, (e) => e.stopPropagation());
    (document.body || document.documentElement).append(node);
    try { document.documentElement.classList.add('standby-on'); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch { /* fine */ }
    timer = setTimeout(ask, 3500 + Math.random() * 2500);
  };
  document.addEventListener('keydown', (e) => { if (node) { e.preventDefault(); e.stopPropagation(); } }, true);
  return { show, on: () => !!node, wait: () => { show(); return new Promise((go) => waiters.push(go)); } };
})();
window.Standby = Standby;

async function api(method, path, body) {
  let res;
  if (Standby.on()) await Standby.wait();
  try {
    /* This tab is in the owner's "View as" preview: every request says who as. Other tabs do not. */
    const viewAs = ViewAs.get();
    res = await fetch(path, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(viewAs ? { 'x-view-as': viewAs } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection.', 0);
  }

  if (res.status === 204) return null;

  let data = null;
  try { data = await res.json(); } catch { /* html error page, most likely */ }

  /* The server is in standby: wait for it, then send this again. It did nothing with the first one. */
  if (res.status === 503 && data && data.standby) { await Standby.wait(); return api(method, path, body); }

  if (!res.ok) {
    if (res.status === 401 && location.pathname !== '/signin' && location.pathname !== '/gate') {
      location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    }
    throw new ApiError((data && data.error) || `Something went wrong (${res.status}).`, res.status, data && data.field);
  }
  // Something was saved: what was typed so far counts as saved.
  if (method !== 'GET' && window.Unsaved) window.Unsaved.settle();
  return data;
}

/* ---------------------------- not saved yet ----------------------------
   While something typed or changed on the page has not been saved, a
   reload or closing the tab makes the browser ask first ("Leave site?" /
   "Reload site?", with Cancel). A field counts as changed when its value
   differs from what it was when it was first touched; anything saved to the
   server since (any request that changes something) counts as saved, and a
   field that is gone from the page no longer counts. Search boxes,
   passwords and fields marked data-nosave never count. */
const Unsaved = (() => {
  const seen = new Map();   // field -> its value when first touched
  const valueOf = (f) => (f.type === 'checkbox' || f.type === 'radio' ? String(f.checked) : String(f.value));
  const counts = (f) => f && f.matches && f.matches('input, textarea, select') && !f.matches('[type="search"], [type="password"], [type="file"], [type="hidden"], [data-nosave], [data-nosave] *, .chan-find, [readonly]');
  document.addEventListener('focusin', (e) => { const f = e.target; if (counts(f) && !seen.has(f)) seen.set(f, valueOf(f)); }, true);
  document.addEventListener('input', (e) => { const f = e.target; if (counts(f) && !seen.has(f)) seen.set(f, ''); }, true);
  const changed = () => {
    for (const [f, was] of seen) {
      if (!f.isConnected) { seen.delete(f); continue; }
      if (valueOf(f) !== was) return true;
    }
    return false;
  };
  window.addEventListener('beforeunload', (e) => {
    if ((window.pageBusy && window.pageBusy()) || changed()) { e.preventDefault(); e.returnValue = ''; return ''; }
    return undefined;
  });
  return {
    changed,
    /* Everything as it is now counts as saved. */
    settle() { for (const f of Array.from(seen.keys())) { if (f.isConnected) seen.set(f, valueOf(f)); else seen.delete(f); } },
  };
})();
window.Unsaved = Unsaved;

/* --------------------------- drop to upload ---------------------------
   Anywhere there is a way to upload (a picture, a background, an update
   file...), a file can also be dragged from the computer and dropped onto
   that box: it goes to that box's upload exactly as if it had been chosen.
   Boxes that take drops themselves (the chat, the assistant) keep doing so. */
(() => {
  const zoneOf = (t) => {
    let n = t && t.closest ? t.closest('.modal, .panel, form, section, .view-body, .bg-body, .pp-pic, .drop-zone') : null;
    while (n) {
      const input = n.querySelector('input[type="file"]:not([capture])');
      if (input && !input.disabled) return { zone: n, input };
      n = n.parentElement ? n.parentElement.closest('.modal, .panel, form, section, .view-body, .drop-zone') : null;
    }
    return null;
  };
  const hasFiles = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
  let lit = null;
  const light = (z) => { if (lit && lit !== z) lit.classList.remove('drop-over'); lit = z; if (z) z.classList.add('drop-over'); };
  document.addEventListener('dragover', (e) => {
    if (!hasFiles(e) || e.defaultPrevented) return;
    const z = zoneOf(e.target);
    if (!z) return light(null);
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; light(z.zone);
  });
  document.addEventListener('dragleave', (e) => { if (lit && !lit.contains(e.relatedTarget)) light(null); });
  document.addEventListener('drop', (e) => {
    light(null);
    if (!hasFiles(e) || e.defaultPrevented) return;
    const z = zoneOf(e.target);
    if (!z) return;
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    const accept = (z.input.getAttribute('accept') || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    const ok = (f) => !accept.length || accept.some((a) => (a.startsWith('.') ? f.name.toLowerCase().endsWith(a) : a.endsWith('/*') ? f.type.startsWith(a.slice(0, -1)) : f.type === a));
    const take = files.filter(ok).slice(0, z.input.multiple ? files.length : 1);
    if (!take.length) { toast('That kind of file cannot go here.', 'bad'); return; }
    try {
      const dt = new DataTransfer(); take.forEach((f) => dt.items.add(f));
      z.input.files = dt.files;
    } catch { Object.defineProperty(z.input, 'files', { value: take, configurable: true }); }
    z.input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  /* A file dropped anywhere else is not opened by the browser in place of the site. */
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
})();

/* ----- seen on one device, seen on all -----
   A pop-up put away, the newest announcement looked at, the polls seen, the
   notice read: each device keeps these, and a signed-in one also keeps them
   with the account (src/seen.js). So closing a pop-up on a phone closes it on
   the computer, and a number that was cleared on one is cleared on the other
   -- within a heartbeat, without a reload. A guest has no account: nothing is
   sent, and it works as it always did. */
const Seen = {
  RE: /^(bell\.tip\.|bell\.tipseen\.|bell\.whatsnew\.seen\.|psh\.ann\.seen$|bell\.polls\.seen$|psh\.notice\.seen$)/,
  on: false, stamp: '', taking: false, last: null,
  raw(key) { try { return localStorage.getItem(key); } catch { return null; } },
  merged(key, mine, theirs) {
    if (mine == null) return theirs;
    if (theirs == null) return mine;
    if (key === 'psh.ann.seen' || key.startsWith('bell.whatsnew.seen.')) return String(Math.max(Number(mine) || 0, Number(theirs) || 0));
    if (key === 'bell.polls.seen') { try { return JSON.stringify(Array.from(new Set([...JSON.parse(theirs), ...JSON.parse(mine)])).slice(-200)); } catch { return theirs; } }
    if (key === 'psh.notice.seen') return mine < theirs ? mine : theirs;
    return theirs;
  },
  /* This device just marked something: tell the account. */
  said(key, value) { if (this.on && !this.taking && this.RE.test(key)) this.send([{ key, value }]); },
  /* The stamp is left as it was: the next heartbeat then reads the account again, so nothing another device sent at the same moment is missed. */
  send(items) { if (items.length) api.put('/api/seen', { items }).catch(() => {}); },
  /* What the account knows: written here, and anything this device knew first is sent up. */
  take(items) {
    const up = [];
    this.taking = true;
    try {
      for (const [key, theirs] of Object.entries(items || {})) {
        if (!this.RE.test(key)) continue;
        const mine = this.raw(key), both = this.merged(key, mine, theirs);
        if (both !== mine) { try { localStorage.setItem(key, both); } catch { /* not allowed */ } }
        if (both !== theirs) up.push({ key, value: both });
      }
      try { for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (this.RE.test(key) && !(key in (items || {}))) up.push({ key, value: localStorage.getItem(key) }); } } catch { /* not allowed */ }
    } finally { this.taking = false; }
    this.send(up.slice(0, 80));
    this.react();
  },
  start(cfg) {
    const u = cfg && cfg.user;
    if (!u || u.preview || u.testAccount || !cfg.seen) return;
    this.on = true; this.stamp = cfg.seen.stamp || '';
    this.take(cfg.seen.items);
  },
  /* The heartbeat says something of theirs changed on another device. */
  beat(now) {
    this.last = now || this.last;
    if (!this.on || !now || now.seen === undefined || now.seen === this.stamp) return;
    this.stamp = now.seen;
    api.get('/api/seen').then((o) => { this.stamp = o.stamp || this.stamp; this.take(o.items); }).catch(() => {});
  },
  /* What is on screen follows: a pop-up put away elsewhere leaves, a "what's new" read elsewhere closes, the numbers on the tabs are counted again. */
  react() {
    try {
      $$('.tipbubble[data-tip]').forEach((n) => { if (this.raw(`bell.tip.${n.dataset.tip}`) === '1') n.remove(); });
      $$('.wn-back[data-seen-key]').forEach((n) => { if ((Number(this.raw(n.dataset.seenKey)) || 0) >= Number(n.dataset.seenId)) n.remove(); });
      if (window.Chrome && this.last && Array.isArray(this.last.annIds)) window.Chrome.paintAnnouncementPip({ ids: this.last.annIds });
      if (typeof paintPollPip === 'function') paintPollPip();
    } catch { /* nothing on this page to update */ }
  },
};
window.Seen = Seen;

api.get    = (p) => api('GET', p);
api.post   = (p, b) => api('POST', p, b || {});
api.patch  = (p, b) => api('PATCH', p, b || {});
api.put    = (p, b) => api('PUT', p, b || {});
api.del    = (p) => api('DELETE', p);

/* The one payload every page starts from. Loading it also loads the wording. */
async function loadConfig() {
  const cfg = await api.get('/api/config');
  setWords(cfg.words);
  window.__cfgUser = cfg.user || null;   // what you could do when the page was drawn (see the heartbeat)
  Seen.start(cfg);                       // what this account has already seen or closed on its other devices
  /* The preview this tab remembers is over (left elsewhere, or its test account is gone): forget it. */
  if (ViewAs.get() && !(cfg.user && (cfg.user.preview || cfg.user.testAccount))) ViewAs.set('');
  window.__hiddenTabs = cfg.hiddenTabs || [];   // tabs hidden from this person (Staff → Tabs)
  window.__tips = cfg.tips || [];               // the pop-ups for this person (Staff → Pop-ups)
  /* Parts of the pages switched off, Coming soon, hidden or renamed for this person (Staff → Features). */
  Features.stamp = cfg.featStamp || null; Features.owner = !!(cfg.user && cfg.user.isOwner && !cfg.user.preview);
  setTimeout(() => Features.start(cfg.features || []), 0);
  /* Staff who can use voice chat are rung on every page, not only in the console (callring.js). */
  try {
    const u = cfg.user, perms = (u && u.permissions) || [];
    if (u && u.isStaff && (perms.includes('*') || perms.includes('vc.use')) && !window.__callRing && !/^\/staff(\/|$)/.test(location.pathname) && typeof avatarNode === 'function') {
      const s = document.createElement('script'); s.src = '/js/callring.js'; document.head.append(s);
    }
  } catch { /* the notification still rings */ }
  /* A signed-in account with no recovery PIN yet: the one-time pop-up to set
     one, so a forgotten password can be reset later without staff. Not on the
     account page (it has its own PIN panel) or sign-in. */
  try {
    const u = cfg.user;
    if (u && u.needRecoveryPin && !/^\/(account|signin)(\/|$)/.test(location.pathname) && sessionStorage.getItem('bell.pin.later') !== '1' && !window.__pinSetup) {
      window.__pinSetup = true;
      const s = document.createElement('script'); s.src = '/js/pin-setup.js'; document.head.append(s);
    }
  } catch { /* fine */ }
  /* An account from before email was required: a warning bar under the
     navigation. Pressing it says why an email is needed and takes it. */
  try {
    const u = cfg.user;
    if (u && u.needEmail && !/^\/signin(\/|$)/.test(location.pathname) && !document.querySelector('.emailbar')) {
      const ask = () => {
        const input = el('input', { type: 'email', maxlength: 120, autocomplete: 'email', placeholder: 'you@school.org', 'aria-label': 'Your email' });
        const errBox = el('p.pin-err', { role: 'alert', hidden: true });
        const back = el('div.wn-back', { onclick: (e) => { if (e.target === back) back.remove(); } }, el('div.wn-card', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add your email' },
          el('h3.wn-title', {}, 'Add your email'),
          el('p.wn-text', {}, 'Your account has no email on it yet. It is needed for two things: so staff can confirm it is you when you write to support, and so you can get back in if you forget your login (your username or email, then your 6-digit recovery PIN, resets your password).'),
          input, errBox,
          el('div.wn-foot', {},
            el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Not now'),
            el('button.btn-primary', { type: 'button', onclick: async () => {
              try { if (!input.value.trim()) throw new Error('Type your email address.'); await api.put('/api/students/details', { email: input.value }); back.remove(); bar.remove(); toast('Email saved.', 'good'); }
              catch (ex) { errBox.textContent = ex.message; errBox.hidden = false; }
            } }, 'Save email'))));
        document.body.append(back); setTimeout(() => input.focus(), 30);
      };
      const bar = el('button.emailbar', { type: 'button', onclick: ask },
        el('span.emailbar-ic', { 'aria-hidden': 'true' }, '!'), el('span', {}, 'Your account needs an email. Press here to add it.'));
      /* Under the navigation: the top bar on the site; in the staff console, above the
         console itself (its top bar is laid out differently). */
      const place = () => {
        if (document.querySelector('.emailbar')) return;
        const console_ = document.querySelector('main.console');
        const top = document.querySelector('.topbar');
        if (console_ && console_.parentNode) console_.before(bar);
        else if (top && top.parentNode) top.after(bar);
        else document.body.prepend(bar);
      };
      setTimeout(place, 400);
    }
  } catch { /* fine */ }
  /* Something to say after being sent here (e.g. staff access was taken away). */
  try { const said = sessionStorage.getItem('bell.said'); if (said) { sessionStorage.removeItem('bell.said'); setTimeout(() => toast(said, ''), 600); } } catch { /* fine */ }
  return cfg;
}

/* "Still here." Every open page says so every 25 seconds while it is on
   screen, which is all the visitor count is built from. It sends the page
   path and nothing else, and a failure is nobody's problem.

   The answer is how a page keeps itself current, so nobody has to reload --
   let alone hard-reload -- to see a change:

     the site was updated, your role changed,       -> a small bar offers Reload;
     the wording or the tabs changed                   the page never reloads
                                                       by itself
     the schedule or calendar changed                -> 'bell:schedule' fires and
                                                       the page redraws in place
     an announcement was posted or cleared           -> the number on the tab moves */
(function heartbeat() {
  if (typeof fetch !== 'function') return;
  let seen = null;
  let stale = false;

  /* Never pull the page out from under somebody: not while they are typing,
     and not while a dialog or the notice is open. It reloads on the first
     beat after they are done. */
  let updated = false;
  const busy = () => {
    if (window.pageBusy && window.pageBusy()) return true;   // a page with changes not saved yet (Grades)
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'radio' && (a.value || '').length) return true;
    return !!document.querySelector('.modal-back, .notice-back');
  };

  /* The page never reloads itself. When something it was built from has
     changed (the site was updated, a role or a name changed, your own access
     changed), a small bar says so and offers the button; the page stays as it
     is until that button, or the browser's own reload, is pressed. */
  let offered = false;
  const offerReload = () => {
    if (offered || document.querySelector('.stalebar')) return;
    offered = true;
    const bar = el('div.stalebar', { role: 'status' },
      el('span', {}, 'This page has newer information.'),
      el('button.btn-primary.btn-sm', { type: 'button', onclick: () => location.reload() }, 'Reload'),
      el('button.btn-quiet.btn-sm', { type: 'button', 'aria-label': 'Hide this', onclick: () => bar.remove() }, 'Not now'));
    document.body.append(bar);
  };

  /* A staff member sent a "what's new" pop-up to this viewer's audience. Show
     it once per device (the id is remembered), and refresh the page when they
     close it so they land on the new version. */
  const maybeNotice = (now) => {
    const n = now && now.notice;
    if (!n || !n.id) return;
    const key = `bell.whatsnew.seen.${n.audience || 'all'}`;
    let seenId = 0;
    try { seenId = Number(localStorage.getItem(key)) || 0; } catch { /* private mode */ }
    if (n.id <= seenId) return;
    if (document.querySelector('.wn-back')) return;   // already open
    /* Tell the server this browser has seen it, so staff can see a count. */
    try {
      fetch('/api/auth/ping', { method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: location.pathname, seenNotice: n.id, seenAudience: n.audience || 'all' }) }).catch(() => {});
    } catch { /* offline */ }
    const close = () => {
      Store.set(key, String(n.id));   // kept with the account too, so their other devices do not show it again
      location.reload();
    };
    const boxes = (n.boxes || []).map((box) => {
      const items = (box.items || []).filter(Boolean);
      if (!box.title && !items.length) return null;
      return el('div.wn-box', {},
        box.title ? el('h4', { text: box.title }) : null,
        items.length ? el('ul', {}, items.map((i) => el('li', { text: i }))) : null);
    }).filter(Boolean);
    const card = el('div.wn-card', { role: 'dialog', 'aria-modal': 'true', 'aria-label': n.title || 'What’s new' },
      el('h3.wn-title', { text: n.title || 'What’s new' }),
      n.text ? el('p.wn-text', { text: n.text }) : null,
      boxes.length ? el('div.wn-boxes', {}, boxes) : null,
      el('div.wn-foot', {}, el('button.btn-primary.wn-close', { type: 'button', onclick: close }, 'Close')));
    const back = el('div.wn-back', { dataset: { seenKey: key, seenId: String(n.id) }, onclick: (e) => { if (e.target === back) close(); } }, card);
    document.body.append(back);
    const btn = card.querySelector('.wn-close'); if (btn) btn.focus();
  };

  /* Staff switched this account off while it was signed in here: a pop-up says
     so, with where to ask about it. Closing it goes back to the front page. */
  const maybeDisabled = (now) => {
    if (!now || !now.accountDisabled || document.querySelector('.wn-back.acct-off')) return;
    const close = async () => {
      try { await fetch('/api/auth/ping', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page: location.pathname, ackDisabled: true }) }); } catch { /* going anyway */ }
      location.href = '/';
    };
    const back = el('div.wn-back.acct-off', {}, el('div.wn-card', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Account disabled' },
      el('h3.wn-title', {}, 'Your account was disabled'),
      el('p.wn-text', {}, 'A member of staff switched this account off, so you have been signed out. If you think that was a mistake, or you have any questions, contact support.'),
      el('div.wn-foot', {},
        el('a.btn', { href: '/support', onclick: (e) => { e.preventDefault(); close().then(() => { location.href = '/support'; }); } }, 'Contact support'),
        el('button.btn-primary.wn-close', { type: 'button', onclick: close }, 'Close'))));
    document.body.append(back);
  };

  const take = (now) => {
    maybeDisabled(now);
    if (!now || !now.build) return;            // an older server: nothing to compare
    Seen.beat(now);                            // something seen or closed on another of their devices
    maybeNotice(now);                          // the "what's new" pop-up, on its own, so it also shows on the first beat
    /* Staff → Features changed: fetch this person's rules and redraw those parts in place (no page reload). */
    if (now && now.feat && Features.stamp && now.feat !== Features.stamp && !document.documentElement.classList.contains('in-preview')) {
      Features.stamp = now.feat;
      api.get('/api/features/mine').then((r) => { Features.stamp = r.stamp; Features.update(r.rules); }).catch(() => { Features.stamp = null; });
    }
    /* A pop-up switched off or killed in Staff → Pop-ups leaves at once. */
    if (Array.isArray(now.tipIds)) { const live = new Set(now.tipIds); $$('.tipbubble[data-tip]').forEach((n) => { if (!live.has(n.dataset.tip)) n.remove(); }); }
    if (!seen) { seen = now; return; }
    /* Only two things are worth the bar: the site's own files were updated,
       or what you are allowed to do changed. A role being renamed or
       recolored, or somebody else's name changing, is not: the lists that
       show those refresh themselves, and nobody is interrupted for it. */
    /* An update was installed (the site's own files changed): every open page
       reloads itself, so everybody is on the new version at once. It waits
       only while somebody is in the middle of typing or has a box open, and
       goes the moment they are done. Anything else that changed (your access,
       a role) only offers the Reload bar. */
    if (now.build !== seen.build) updated = true;
    /* "Refresh everyone" was pressed in the staff console: the same reload, for the same reason. */
    if (now.refresh !== undefined && now.refresh !== seen.refresh) { seen.refresh = now.refresh; updated = true; }
    if (now.me !== seen.me) {
      seen.me = now.me;
      /* Your own access changed. Removed from staff while in the staff
         console: back to the main site, said plainly, instead of a page of
         errors. Just given staff access: a bar with the way in. Anything
         else (a role or a permission changed): the Reload bar. */
      const wasStaff = !!(window.__cfgUser && userCan(window.__cfgUser, 'staff.access'));
      api.get('/api/config').then((c) => {
        const isStaff = !!(c.user && userCan(c.user, 'staff.access'));
        window.__cfgUser = c.user || null;
        /* Suspended while in the console: the Staff page now shows the suspension. */
        if (wasStaff && !isStaff && c.user && c.user.suspended && /^\/staff/.test(location.pathname)) { location.reload(); return; }
        if (wasStaff && !isStaff && /^\/staff/.test(location.pathname)) { try { sessionStorage.setItem('bell.said', 'You no longer have staff access.'); } catch { /* fine */ } location.replace('/'); return; }
        if (!wasStaff && isStaff && !document.querySelector('.stalebar')) {
          const bar = el('div.stalebar', { role: 'status' }, el('span', {}, 'You now have staff access.'),
            el('a.btn-primary.btn-sm', { href: '/staff' }, 'Open the Staff Console'),
            el('button.btn-quiet.btn-sm', { type: 'button', 'aria-label': 'Hide this', onclick: () => { bar.remove(); location.reload(); } }, 'Later'));
          document.body.append(bar); return;
        }
        stale = true; offerReload();
      }).catch(() => { stale = true; offerReload(); });
    }
    if (now.schedule !== seen.schedule) {
      seen.schedule = now.schedule;
      window.dispatchEvent(new CustomEvent('bell:schedule'));
    }
    /* Roles, names, wording: whatever is on screen that shows them redraws
       itself in place (no reload). */
    if (now.site !== seen.site) {
      seen.site = now.site;
      window.dispatchEvent(new CustomEvent('bell:site'));
    }
    if (Array.isArray(now.annIds) && window.Chrome) window.Chrome.paintAnnouncementPip({ ids: now.annIds });
    // A new poll: the number on the Polls tab goes up (and the tab appears) without a reload.
    if (Array.isArray(now.pollIds) && window.Chrome && window.Chrome.paintPollPip) { window.Chrome.paintPollPip(now.pollIds); if (location.pathname === '/polls') window.Chrome.markPollsSeen(now.pollIds); }
    /* For the owner: the server is running older code than the pages. A bar
       at the bottom says so, with a button that restarts it. */
    if (now.restart && !document.querySelector('.restartbar')) {
      const bar = el('div.restartbar', { role: 'status' },
        el('span', {}, el('b', {}, 'The server needs a restart. '), 'Its code was changed after it started, so new features on the pages will not work until it restarts.'),
        el('button.btn-primary', { type: 'button', onclick: async (e) => {
          e.currentTarget.disabled = true; e.currentTarget.textContent = 'Restarting…';
          try { await api.post('/api/admin/server/restart'); } catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; e.currentTarget.textContent = 'Restart now'; return; }
          setTimeout(() => location.reload(), 6000);
        } }, 'Restart now'),
        el('button.btn-quiet', { type: 'button', 'aria-label': 'Hide this', onclick: () => bar.remove() }, 'Later'));
      document.body.append(bar);
    } else if (now.restart === false) { const old = document.querySelector('.restartbar'); if (old) old.remove(); }
    if (updated) { if (!busy()) location.reload(); else offerReload(); }
    else if (stale) offerReload();
  };

  document.addEventListener('focusout', () => setTimeout(() => { if (updated && !busy()) location.reload(); }, 400));
  document.addEventListener('click', () => setTimeout(() => { if (updated && !busy()) location.reload(); }, 400));

  /* Sent while the tab is hidden too, saying so: that is the difference
     between "idle" (tab open, looking elsewhere) and "offline" (tab closed). */
  /* Looking elsewhere: the tab is hidden, or another window is in front of it. */
  const away = () => document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus());
  /* The tab the person is on. On the staff console the pathname is always
     /staff, so the open section is added, so "time spent" can tell the
     sections apart. */
  const whichTab = () => {
    if (location.pathname === '/staff' && window.Staff && window.Staff.current) return `/staff/${window.Staff.current}`;
    return location.pathname;
  };
  let firstBeat = true;   // the first one counts as a page view (anonymous site stats)
  const beat = () => {
    try {
      if (Standby.on()) return;   // paused: the standby notice is asking for itself
      const view = firstBeat; firstBeat = false;
      let theme = '';
      try { theme = document.documentElement.dataset.theme || ''; } catch { /* fine */ }
      fetch('/api/auth/ping', {
        method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: whichTab(), away: away(), ...(view ? { view: true, theme } : {}) }),
      }).then((r) => { if (r.status === 503) { r.json().then((d) => { if (d && d.standby) Standby.show(); }).catch(() => {}); return null; } if (r.status === 403) { r.json().then((d) => { if (d && d.banned && location.pathname !== '/signin') location.reload(); }).catch(() => {}); return null; } return r.ok ? r.json() : null; }).then(take).catch(() => {});
    } catch { /* offline */ }
  };
  setTimeout(beat, 300);
  /* Every 10 seconds, from a worker's timer: a browser slows a hidden tab's
     own timers down to once a minute or less, but not a worker's, so a tab in
     the background still says "still here" on time. That lets the server call
     somebody offline within half a minute of their device losing its
     connection or closing, instead of minutes later. */
  let beatWorker = null;
  try {
    const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 10000);'], { type: 'text/javascript' }));
    beatWorker = new Worker(url);
    beatWorker.onmessage = beat;
    beatWorker.onerror = () => { beatWorker = null; setInterval(beat, 10000); };
  } catch { beatWorker = null; }
  if (!beatWorker) setInterval(beat, 10000);
  // Back online: say so at once.
  window.addEventListener('online', () => setTimeout(beat, 300));
  /* Said straight away, both ways, so other people see online / idle change
     within a few seconds: switching tab, another window coming in front,
     coming back. */
  document.addEventListener('visibilitychange', beat);
  let focusTimer = null;
  const soon = () => { clearTimeout(focusTimer); focusTimer = setTimeout(beat, 250); };
  window.addEventListener('focus', soon);
  window.addEventListener('blur', soon);
  /* Closing the tab says goodbye, so "offline" does not wait a minute. Going
     to another page of the site says it too, but the new page checks in
     within a moment and the goodbye is forgotten. */
  window.addEventListener('pagehide', () => {
    try { navigator.sendBeacon('/api/auth/bye', new Blob(['{}'], { type: 'application/json' })); } catch { /* it will time out instead */ }
  });

})();

/* ------------------------------- full screen -------------------------------
   The website's own full screen, for a chat or a ticket: the top bar, the
   side columns and the headings go, and the conversation fills the window.
   It is not the browser's full screen (F11): the browser's own bar and tabs
   stay. The same button, or Escape, brings everything back. */
const Focus = {
  on: () => document.documentElement.classList.contains('focus-mode'),
  set(on) {
    document.documentElement.classList.toggle('focus-mode', on);
    /* With the top bar gone, a small button in the corner is the way back
       (Escape works too). */
    let exit = document.querySelector('.focus-exit');
    if (on && !exit) {
      exit = el('button.focus-exit', { type: 'button', title: 'Leave full screen (Esc)', 'aria-label': 'Leave full screen', onclick: () => Focus.set(false) }, Icon('shrink'), el('span', {}, 'Exit full screen'));
      document.body.append(exit);
    } else if (!on && exit) exit.remove();
    for (const b of document.querySelectorAll('.focus-btn')) {
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? 'Leave full screen (Esc)' : 'Full screen';
      b.setAttribute('aria-label', b.title);
      fill(b, Icon(on ? 'shrink' : 'expand'));
    }
    window.dispatchEvent(new Event('resize'));   // anything that sizes itself to the window does so again
  },
  button() {
    const b = el('button.btn-sm.focus-btn', { type: 'button', onclick: () => Focus.set(!Focus.on()) });
    setTimeout(() => Focus.set(Focus.on()), 0);   // draw its picture the way things are now
    return b;
  },
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && Focus.on() && !document.querySelector('.modal-back, .ctxmenu, .emojipicker')) Focus.set(false);
});
window.Focus = Focus;

/* Full screen on a phone turns it to landscape. Where the browser can lock
   the screen sideways (Android), it does. Where it cannot (iPhone), and the
   phone is held upright, the full-screen picture itself is turned sideways
   (html.force-land), so turning the phone shows it the right way up. */
const Landscape = {
  phone: () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600,
  async enter() {
    if (!Landscape.phone()) return;
    let locked = false;
    try { if (screen.orientation && screen.orientation.lock) { await screen.orientation.lock('landscape'); locked = true; } } catch { /* not allowed here */ }
    if (!locked) { Landscape.fake = true; Landscape.paint(); addEventListener('resize', Landscape.paint); }
  },
  /* The installed app stays upright (the manifest says portrait); only full
     screen turns it, and leaving full screen puts it back upright. */
  installed: () => matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)').matches || navigator.standalone === true,
  async portrait() {
    if (!Landscape.phone()) return;
    try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('portrait'); } catch { /* not allowed here */ }
  },
  exit() {
    try {
      if (Landscape.installed() && screen.orientation && screen.orientation.lock) screen.orientation.lock('portrait').catch(() => {});
      else if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
    } catch { /* fine */ }
    Landscape.fake = false; removeEventListener('resize', Landscape.paint);
    document.documentElement.classList.remove('force-land');
  },
  /* Only while the phone is upright: held sideways, nothing needs turning. */
  paint() { document.documentElement.classList.toggle('force-land', !!Landscape.fake && innerHeight > innerWidth); },
};
window.Landscape = Landscape;
/* Opened as the installed app: upright from the start. */
if (Landscape.installed()) Landscape.portrait();

/* -------------------------------- toasts -------------------------------- */

function toast(message, kind = '') {
  let host = $('#toasts');
  if (!host) document.body.append((host = el('div#toasts')));
  const node = el('div.toast', { class: kind, text: message });
  host.append(node);
  setTimeout(() => {
    node.style.transition = 'opacity .2s, transform .2s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    setTimeout(() => node.remove(), 220);
  }, kind === 'bad' ? 4600 : 2800);
}

/* --------------------------------- theme -------------------------------- */

const THEME_BG = { dark: '#0c0d11', light: '#f6f6f4' };

const Theme = {
  /* Nobody has chosen yet -> follow whatever the phone or laptop is set to,
     rather than forcing everyone onto dark. */
  get() {
    const saved = Store.get('bell.theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  },

  /* `remember` only when somebody actually pressed the button. Writing the
     system's answer down would freeze it at whatever it was the first time. */
  apply(value, remember = false) {
    document.documentElement.dataset.theme = value;
    if (remember) Store.set('bell.theme', value);

    // The browser paints its own chrome from this on phones.
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = THEME_BG[value];

    $$('[data-theme-toggle]').forEach((b) => {
      /* A button with a picture keeps it: only its word changes. */
      const word = b.querySelector('.tt-label');
      if (word) { word.textContent = value === 'dark' ? 'Light' : 'Dark'; fill(b.querySelector('.tt-ic'), Icon(value === 'dark' ? 'sun' : 'moon')); }
      else b.textContent = value === 'dark' ? 'Light' : 'Dark';
      b.setAttribute('aria-label', `Switch to ${value === 'dark' ? 'light' : 'dark'} mode`);
      b.title = `Switch to ${value === 'dark' ? 'light' : 'dark'} mode`;
    });
  },

  init() {
    this.apply(this.get());
    /* Delegated, because the button is built later by the top bar -- and the
       top bar gets rebuilt on some pages. */
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-theme-toggle]');
      if (b) this.apply(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
    });
    /* Following the system means following it when it changes, too -- but only
       until somebody picks a side for themselves. */
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => {
      if (!Store.get('bell.theme')) this.apply(e.matches ? 'light' : 'dark');
    });
  },
};
Theme.init(); // before paint, so there is no flash

/* -------------------------------- ticking -------------------------------- */

/* A hidden tab gets its timers cut back hard -- Chrome drops a background
   page to one wake-up a MINUTE after a few minutes out of sight, which would
   freeze the countdown in the tab title and let a bell ring late. A worker
   has its own timer that keeps running about once a second whatever the page
   is doing, so the countdown carries on while you are in another tab.
   Anything the worker cannot do falls back to a plain interval. */
const Ticker = {
  start(fn, ms = 250) {
    fn();

    let worker = null;
    try {
      const url = URL.createObjectURL(new Blob(
        [`setInterval(() => postMessage(0), ${Number(ms) || 250});`],
        { type: 'text/javascript' },
      ));
      worker = new Worker(url);
      worker.onmessage = () => {
        if (url) { URL.revokeObjectURL(url); }  // once it is running, not before
        fn();
      };
    } catch { worker = null; }

    if (!worker) setInterval(fn, ms);
    /* A worker that fails to start (some school filters block blob: scripts)
       says so here rather than throwing above -- fall back to a plain timer
       instead of leaving the clock frozen. */
    else worker.onerror = () => { worker.onerror = null; try { worker.terminate(); } catch { /* gone */ } setInterval(fn, ms); };

    // Coming back to the tab should be instant, not up to a tick late.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) fn(); });
    return worker;
  },
};

/* ------------------------------- utilities ------------------------------- */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function ago(iso) {
  const then = new Date(iso);
  const secs = (Date.now() - then) / 1000;
  if (secs < 45) return 'just now';
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`;
  if (secs < 86400 * 6) return `${Math.round(secs / 86400)}d ago`;
  return then.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const whenFull = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeOnly = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/* "Today", "Yesterday", "Mon, Nov 9" -- the line between days in a chat. */
function dayLabel(iso) {
  const d = new Date(iso), today = new Date();
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

/* ------------------------------ role colors ------------------------------ */

/* A role's color is whatever the owner picked, which may be far too dark for
   the dark theme or too pale for the light one. Names are text, and text has
   to be readable, so the picked color is nudged -- towards white for the
   dark theme, towards black for the light one -- only as far as it takes to
   reach 5.5:1 against the panel it sits on. A color that is already fine is
   left exactly as picked. */
const RoleColor = (() => {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const toward = (c, target, t) => c.map((v, i) => v + (target[i] - v) * t);
  const fit = (c, panel, pull) => { let out = c; for (let t = 0; t <= 1 && ratio(out, panel) < 5.5; t += 0.05) out = toward(c, pull, t); return out; };
  /* For the dark theme the color is made lighter without washing it out:
     same hue, same strength, only brighter. Mixing with white turned a dark
     red into a dusty pink; this keeps it a red. */
  const hsl = (c) => { const [r, g, b] = c.map((v) => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn; if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)); const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, s, l]; };
  const unhsl = ([h, s, l]) => { const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return [0, 8, 4].map((n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))); };
  const brighten = (c, panel) => { const [h, s, l0] = hsl(c); let out = c; for (let l = l0; l <= 1 && ratio(out, panel) < 5.5; l += 0.01) out = unhsl([h, s, l]); return ratio(out, panel) < 5.5 ? fit(c, panel, [255, 255, 255]) : out; };
  const cache = new Map();
  return {
    /* -> a style string carrying both versions; the stylesheet picks by theme. */
    style(color) {
      /* One color, or a fade of as many colors as wanted, with where each
         color sits along the name and how it moves:
         "#ff0000~0,#ffaa00~30,#00ccff~100@hover/fast". Names are drawn in the
         fade; anything that needs one color (a dot, a border, a tint) uses
         the first. Movement: none (still), hover (flows while the pointer is
         on the name), always (flows all the time). */
      const wave = RoleColor.effect(color) === 'wave';
      color = RoleColor.base(color);
      const list = RoleColor.list(color);
      if (!list.length) return null;
      const motion = RoleColor.motion(color), prof = RoleColor.profileMotion(color), speed = RoleColor.speed(color);
      const pos = RoleColor.positions(color), len = RoleColor.length(color) / 100;
      const key = `${list.join(',')}|${pos.join(',')}^${len}@${motion}:${prof}/${speed}${wave ? '+wave' : ''}`;
      if (!cache.has(key)) {
        /* Exactly the color that was typed for the role, in both themes: the
           owner asked for the hex code itself, not a lighter or darker version. */
        const first = list[0];
        let fade = ';--rc-grad:none;--rc-fill:currentColor';
        if (wave && list.length > 1 && (motion !== 'none' || prof === 'always')) {
          /* A color wave: the letters are a stencil over a band twice the
             name's width -- the fade backwards, then forwards. At rest the
             forward half shows: the fade exactly as it was made. With the
             pointer on the name the band slides to the right, so the colors
             sweep across the letters from left to right until the fade is
             showing the other way round; it sweeps back when the pointer
             leaves. (Just the fade stretched to twice the width only looked
             like a slow change of color; a band that turns round has a crest
             that can be seen travelling.) "Always" does it there and back,
             over and over. The box hugs the letters, so the sweep crosses the
             name and not empty space beside it. */
          const dur = RoleColor.SPEEDS[speed];
          const fwd = list.map((c, k) => `${c} ${+(50 + pos[k] / 2).toFixed(2)}%`), rev = list.slice(1).map((c, k) => `${c} ${+(50 - pos[k + 1] / 2).toFixed(2)}%`).reverse();
          fade = `;--rc-grad:linear-gradient(90deg,${[...rev, ...fwd].join(',')});--rc-fill:transparent;--rc-size:200% 100%;--rc-rep:no-repeat;--rc-pos:100% 50%;width:fit-content`
            + `;--rc-tr:${+(dur / 4).toFixed(2)}s${motion === 'hover' ? ';--rc-hover-pos:0% 50%' : ''}`
            + `;--rc-anim:${motion === 'always' ? 'rc-wave' : 'none'};--rc-hover-anim:${motion === 'always' ? 'rc-wave' : 'none'};--rc-prof-anim:${prof === 'always' ? 'rc-wave' : 'none'};--rc-dur:${+(dur * 1.25).toFixed(2)}s`;
        } else if (list.length > 1) {
          const moves = motion !== 'none' || prof === 'always';
          /* A moving fade is drawn over a band twice as wide: the colors in
             order (at their places, halved), then back again mirrored. At rest
             the name shows exactly the fade; sliding the whole band along
             flows there and back and lands where it began, so it never jumps. */
          const at = (c, p) => `${c} ${+p.toFixed(2)}%`;
          /* Length: how long the whole fade is next to the name. Shorter than
             the name, it repeats along it; longer, only its start shows and
             the blend is slower. A moving band slides by its own width
             exactly, worked out for that length (--rc-to). */
          let band = 2 * len;
          if (Math.abs(band - 1) < 0.1) band = band < 1 ? 0.9 : 1.1;   // the band can never be exactly the name's width: then it could not slide
          const to = `${+((band / (1 - band)) * 100).toFixed(3)}%`;
          /* Squished and still: the fade repeats along the name, each copy
             running back the other way, so it keeps fading smoothly from one
             color to the next instead of jumping back to the first. */
          const there = list.map((c, k) => at(c, pos[k] / 2)), back = list.slice(0, -1).map((c, k) => at(c, 100 - pos[k] / 2)).reverse();
          fade = !moves
            ? (len < 1
              ? `;--rc-grad:linear-gradient(90deg,${[...there, ...back].join(',')});--rc-fill:transparent;--rc-size:${+(len * 200).toFixed(2)}% 100%`
              : `;--rc-grad:linear-gradient(90deg,${list.map((c, k) => at(c, pos[k])).join(',')});--rc-fill:transparent;--rc-size:${+(len * 100).toFixed(2)}% 100%`)
            : `;--rc-grad:linear-gradient(90deg,${[...list.map((c, k) => at(c, pos[k] / 2)), ...list.slice(0, -1).map((c, k) => at(c, 100 - pos[k] / 2)).reverse()].join(',')});--rc-fill:transparent;--rc-size:${+(band * 100).toFixed(2)}% 100%;--rc-to:${to}`
              + `;--rc-anim:${motion === 'always' ? 'rc-flow' : 'none'};--rc-hover-anim:${motion === 'none' ? 'none' : 'rc-flow'};--rc-prof-anim:${prof === 'always' ? 'rc-flow' : 'none'};--rc-dur:${RoleColor.SPEEDS[speed]}s`;
        }
        cache.set(key, `--rc-d:${first};--rc-l:${first};--rc:${first}${fade}`);
      }
      /* Always moving: every name with this role is on one clock, so a name
         drawn again (a list refreshing) carries on where it was instead of
         starting over like a gif. */
      if (list.length > 1 && (motion === 'always' || prof === 'always')) {
        const dur = RoleColor.SPEEDS[speed] * (wave ? 1.25 : 1);
        const phase = -((performance.now() / 1000) % dur);
        return `${cache.get(key)};--rc-delay:${phase.toFixed(3)}s${motion === 'always' ? `;--rc-hover-delay:${phase.toFixed(3)}s` : ''}`;
      }
      return cache.get(key);
    },
    /* Where each color sits along the fade, 0 to 100: as dragged on the bar,
       or evenly spread when nothing was set. */
    /* How it moves: 'flow' (the fade flows along the name, round and round)
       or 'wave' (the fade is twice as wide and slides across on hover).
       Written as "+wave" on the end. */
    effect(color) { return /\+(wave|shine)$/.test(String(color || '')) ? 'wave' : 'flow'; },
    base(color) { return String(color || '').replace(/\+(wave|shine)$/, ''); },
    positions(color) {
      color = RoleColor.base(color);
      const toks = String(color || '').split('@')[0].replace(/\^\d+$/, '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^#[0-9a-f]{6}/.test(x));
      const n = toks.length;
      const even = toks.map((_, k) => (n > 1 ? (k / (n - 1)) * 100 : 0));
      const got = toks.map((x) => { const m = /~(\d+(?:\.\d+)?)$/.exec(x); return m ? Math.max(0, Math.min(100, Number(m[1]))) : null; });
      if (got.every((v) => v === null)) return even;
      const out = got.map((v, k) => (v === null ? even[k] : v));
      for (let k = 1; k < n; k++) if (out[k] < out[k - 1]) out[k] = out[k - 1];   // never out of order
      return out;
    },
    /* How long the whole fade is, in % of the name: 100 is the name's own
       width, less squeezes it (it repeats), more stretches it. */
    /* Never longer than the name: stretched past it, colors would fall off
       the end and not show at all. 100 is every shade once across the name. */
    length(color) { color = RoleColor.base(color); const m = /\^(\d{2,3})(?=@|$)/.exec(String(color || '').split('@')[0]); return m ? Math.max(25, Math.min(100, Number(m[1]))) : 100; },
    /* The fade there and back again, for drawing it squished (repeated)
       without a hard edge where one copy meets the next. */
    gradientBoth(color) {
      const list = RoleColor.list(color), pos = RoleColor.positions(color);
      if (list.length < 2) return RoleColor.gradient(color);
      return `linear-gradient(90deg,${[...list.map((c, k) => `${c} ${+(pos[k] / 2).toFixed(2)}%`), ...list.slice(0, -1).map((c, k) => `${c} ${+(100 - pos[k] / 2).toFixed(2)}%`).reverse()].join(',')})`;
    },
    /* The fade as a CSS gradient, for bars and swatches. */
    gradient(color) {
      const list = RoleColor.list(color), pos = RoleColor.positions(color);
      return list.length > 1 ? `linear-gradient(90deg,${list.map((c, k) => `${c} ${+pos[k].toFixed(2)}%`).join(',')})` : (list[0] || 'transparent');
    },
    /* The colors of a role, as a list (one or more). */
    list(color) { return RoleColor.base(color).split('@')[0].replace(/\^\d+$/, '').split(',').map((x) => x.trim().toLowerCase().replace(/~[\d.]+$/, '')).filter((x) => /^#[0-9a-f]{6}$/.test(x)); },
    /* How a fade moves: 'none', 'hover' or 'always'. */
    motion(color) { const m = /@(none|hover|always)(?::(?:none|always))?(?:\/\w+)?$/.exec(RoleColor.base(color)); return m ? m[1] : 'none'; },
    /* On a profile card the fade either stays still or moves all the time. */
    profileMotion(color) { const m = /@(?:none|hover|always):(none|always)(?:\/\w+)?$/.exec(RoleColor.base(color)); return m ? m[1] : 'none'; },
    /* How fast it moves: seconds for one full trip through the colors. */
    SPEEDS: { vslow: 8, slow: 5, normal: 3.2, fast: 1.8, vfast: 1 },
    speed(color) { const m = /\/(vslow|slow|normal|fast|vfast)$/.exec(RoleColor.base(color)); return m ? m[1] : 'normal'; },
    /* Colors, movement and speed back into one string: "#a,#b@hover:always/fast". */
    compose(list, motion = 'none', prof = 'none', speed = 'normal', pos = null, len = 100, effect = 'flow') {
      if (!list.length) return '';
      const even = list.every((_, k) => !pos || pos.length !== list.length || Math.abs(pos[k] - (list.length > 1 ? (k / (list.length - 1)) * 100 : 0)) < 0.05);
      const L = Math.round(Math.max(25, Math.min(100, Number(len) || 100)));
      const colors = list.map((c, k) => (even ? c : `${c}~${+pos[k].toFixed(1)}`)).join(',') + (list.length > 1 && L !== 100 ? `^${L}` : '');
      const fx = effect === 'wave' && list.length > 1 ? '+wave' : '';
      if (list.length < 2 || (motion === 'none' && prof === 'none')) return colors;
      return `${colors}@${motion}${prof === 'always' ? ':always' : ''}${speed && speed !== 'normal' ? `/${speed}` : ''}${fx}`;
    },
  };
})();

/* A name in its role color. */
const roleName = (name, color, tag = 'b') => el(`${tag}.rc`, { style: RoleColor.style(color), text: name });
/* Small line drawings for buttons that are better as a picture than a word.
   Each is a few strokes on a 24px grid, drawn in the button's own text color. */
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.2a4.6 4.6 0 0 0 7 0"/><path d="M9 10h.01M15 10h.01"/>',
  send: '<path d="M20 4 3.5 11l6.5 2.5L12.5 20z"/><path d="M10 13.5 20 4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  list: '<path d="M8.5 7H20M8.5 12H20M8.5 17H20"/><path d="M4.5 7h.01M4.5 12h.01M4.5 17h.01"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5L19 18H5z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  chat: '<path d="M5 5.5h14A1.5 1.5 0 0 1 20.5 7v8a1.5 1.5 0 0 1-1.5 1.5h-7L7.5 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z"/>',
  more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4.5L17 13H5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micoff: '<path d="M15 9.5V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.6 2.5M5 11a7 7 0 0 0 11.3 5.5M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 4l16 16"/>',
  camera: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  camoff: '<path d="M16 16v1a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h1M10 6h5a1 1 0 0 1 1 1v3l5-3v10M3 3l18 18"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  phone: '<path d="M4 15.5c4.4-4 11.6-4 16 0l-2 2.5-3-1.2v-2.3a10 10 0 0 0-6 0v2.3L6 18z"/>',
  /* The same handset lifted: for calling and answering (the flat one is for hanging up). */
  callup: '<g transform="rotate(-135 12 12)"><path d="M4 15.5c4.4-4 11.6-4 16 0l-2 2.5-3-1.2v-2.3a10 10 0 0 0-6 0v2.3L6 18z"/></g>',
  hand: '<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v8a6.5 6.5 0 0 1-12.2 3.1L4.6 13a1.5 1.5 0 0 1 2.6-1.5L8 13"/>',
  record: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
  rooms: '<rect x="3.5" y="4" width="7" height="7" rx="1.5"/><rect x="13.5" y="4" width="7" height="7" rx="1.5"/><rect x="3.5" y="13" width="7" height="7" rx="1.5"/><rect x="13.5" y="13" width="7" height="7" rx="1.5"/>',
  speaker: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  headset: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>',
  deaf: '<path d="M4 15v-3a8 8 0 0 1 12.7-6.5M19.6 9.6A8 8 0 0 1 20 12v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/><path d="M3 3l18 18"/>',
  signal: '<path d="M5 18v-2M10 18v-6M15 18V8M20 18V4"/>',
  backpack: '<path d="M8 7V5.5A2.5 2.5 0 0 1 10.5 3h3A2.5 2.5 0 0 1 16 5.5V7"/><rect x="5" y="7" width="14" height="14" rx="3"/><path d="M5 13h14M10 13v2.5h4V13"/>',
  cards: '<rect x="3" y="7" width="13" height="13" rx="2"/><path d="M8 4h11a2 2 0 0 1 2 2v11"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M9.5 2.5h5M12 2.5V6"/>',
  todo: '<path d="M4 6.5l1.5 1.5L8.5 5M4 12.5l1.5 1.5 3-3M4 18.5l1.5 1.5 3-3M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5"/>',
  check: '<path d="M9 7h11M9 12h11M9 17h11"/><path d="m3.5 7 1 1 2-2M3.5 12l1 1 2-2M3.5 17l1 1 2-2"/>',
  form: '<rect x="5.5" y="4.5" width="13" height="16" rx="2"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  shield: '<path d="M12 3.5 5 6v5.5c0 4.200 2.900 7.300 7 9 4.100-1.700 7-4.800 7-9V6z"/>',
  link: '<path d="M14 5h5v5M19 5l-8 8"/><path d="M17 14v4a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 5 18V9a1.500 1.500 0 0 1 1.500-1.500h4"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  install: '<path d="M12 4.500v10M7.500 10.500 12 15l4.500-4.500"/><path d="M5 15v3a1.500 1.500 0 0 0 1.500 1.500h11A1.500 1.500 0 0 0 19 18v-3"/>',
  download: '<path d="M12 4.5v11M7.5 11 12 15.5 16.5 11"/><path d="M5 15v3a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18v-3"/>',
  upload: '<path d="M12 15.500V4.500M7.500 9 12 4.500 16.500 9"/><path d="M5 15v3a1.500 1.500 0 0 0 1.500 1.500h11A1.500 1.500 0 0 0 19 18v-3"/>',
  chevron: '<path d="m9.500 6 6 6-6 6"/>',
  pencil: '<path d="M4.5 19.5l1-4.2L16.2 4.6a1.6 1.6 0 0 1 2.300 0l.900.900a1.600 1.600 0 0 1 0 2.300L8.700 18.500z"/><path d="M14.500 6.300l3.200 3.200"/>',
  user: '<circle cx="12" cy="8.5" r="3.7"/><path d="M5 19.5c.8-3.4 3.6-5.3 7-5.3s6.200 1.900 7 5.300"/>',
  gear: '<path d="M4 7h10M18 7h2M4 12h3M11 12h9M4 17h12M20 17h0"/><circle cx="16" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
  back: '<path d="M14.500 5.500 8 12l6.500 6.500"/>',
  down: '<path d="m6 9.500 6 6 6-6"/>',
  home: '<path d="M4.5 11 12 4.5l7.5 6.5"/><path d="M6.5 9.800V19.500h11V9.800"/><path d="M10 19.500v-5h4v5"/>',
  inbox: '<path d="M4.500 13.500 7 5.500h10l2.500 8v5h-15z"/><path d="M4.500 13.500H9a3 3 0 0 0 6 0h4.500"/>',
  people: '<circle cx="9" cy="8.500" r="3.200"/><path d="M3.500 19c.6-3.300 2.700-5 5.500-5s4.900 1.700 5.500 5"/><path d="M15.500 5.700a3.200 3.200 0 0 1 0 5.800M17.500 14.500c1.700.7 2.700 2.200 3 4.500"/>',
  idcard: '<rect x="3.500" y="5.500" width="17" height="13" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 15.500c.5-1.300 1.600-2 3-2s2.500.7 3 2M14.500 10h3.500M14.500 13.500h3.500"/>',
  key: '<circle cx="8" cy="15" r="3.500"/><path d="m10.600 12.400 8-8M15.500 7.500l2.500 2.500M18 5l2 2"/>',
  fork: '<path d="M7.500 4v6a2 2 0 0 0 2 2v8M5.500 4v5M9.500 4v5M11.500 4v5"/><path d="M16.500 20v-7c-1.500-.5-2.500-2-2.500-4.500 0-2.800 1.200-4.500 2.500-4.500z"/>',
  megaphone: '<path d="M4.500 10v4h3l8 4.500v-13L7.500 10z"/><path d="M18.500 9.500a4 4 0 0 1 0 5M8.500 14v4.500h2.500"/>',
  eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
  power: '<path d="M12 4v8"/><path d="M7.200 7a7 7 0 1 0 9.600 0"/>',
  help: '<circle cx="12" cy="12" r="8.500"/><path d="M9.500 9.700a2.600 2.600 0 1 1 3.700 2.400c-.8.400-1.200.9-1.200 1.900M12 17h.01"/>',
  file: '<path d="M7 3.500h7l4 4V20.500H7z"/><path d="M14 3.500v4h4M9.500 12h6M9.500 15.500h6"/>',
  server: '<rect x="4" y="4.500" width="16" height="6" rx="1.500"/><rect x="4" y="13.500" width="16" height="6" rx="1.500"/><path d="M7.500 7.500h.01M7.500 16.500h.01"/>',
  text: '<path d="M5 19 10.500 5h1L17 19M7.200 14h7.600M19 9v10M17 9h4"/>',
  steps: '<path d="M4 19.500h5v-5h5v-5h5v-5"/>',
  swap: '<path d="M4.500 8.500h14l-3-3M19.500 15.500h-14l3 3"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m15.500 15.500 4.500 4.500"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  expand: '<path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15"/>',
  shrink: '<path d="M9 4.5V9H4.5M19.5 9H15V4.5M15 19.5V15h4.5M4.5 15H9v4.5"/>',
  lock: '<rect x="5.500" y="10.500" width="13" height="9.500" rx="2"/><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500"/><path d="M12 14v2.500"/>',
  barcode: '<path d="M4 6v12M7 6v12M10.5 6v12M13 6v12M16.500 6v12M20 6v12"/>',
  /* What a button does, for the staff console's buttons (staff-controls.js). */
  tick: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  x: '<path d="M6.500 6.500l11 11M17.500 6.500l-11 11"/>',
  trash: '<path d="M4.500 7h15M9.500 7V4.500h5V7"/><path d="M6.500 7l.800 12a1.500 1.500 0 0 0 1.500 1.500h6.400a1.500 1.500 0 0 0 1.500-1.500l.800-12M10 11v5.500M14 11v5.500"/>',
  refresh: '<path d="M19.500 12a7.500 7.500 0 0 1-13.250 4.820M4.500 12a7.500 7.500 0 0 1 13.250-4.820"/><path d="M18 3.500v4h-4M6 20.500v-4h4"/>',
  undo: '<path d="M8 5 4 9l4 4"/><path d="M4 9h10a5.500 5.500 0 0 1 0 11H9"/>',
  copy: '<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 8.500V6A1.500 1.500 0 0 0 14 4.500H6A1.500 1.500 0 0 0 4.500 6v8A1.500 1.500 0 0 0 6 15.500h2.500"/>',
  ban: '<circle cx="12" cy="12" r="8.500"/><path d="m6 6 12 12"/>',
  unlock: '<rect x="5.500" y="10.500" width="13" height="9.500" rx="2"/><path d="M8.500 10.500V8a3.500 3.500 0 0 1 6.700-1.400"/><path d="M12 14v2.500"/>',
  eyeoff: '<path d="M5.200 8.200C3.500 9.900 2.500 12 2.500 12S6 18.500 12 18.500c1.500 0 2.800-.400 4-1M9.400 5.900c.800-.300 1.700-.400 2.600-.400 6 0 9.500 6.500 9.500 6.500s-.900 1.700-2.600 3.300"/><path d="m3.500 3.500 17 17"/>',
  chevup: '<path d="m6 14.500 6-6 6 6"/>',
  logout: '<path d="M10 4.500H6A1.500 1.500 0 0 0 4.500 6v12A1.500 1.500 0 0 0 6 19.500h4"/><path d="m15 8 4 4-4 4M19 12H9.500"/>',
};
function Icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon icon-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

/* ------------------------------- menus ---------------------------------
   One small menu for the whole site, used two ways:

     right-click   our own list of things to do with what was clicked, in
                   place of the browser's. Text boxes keep the browser's menu
                   (it has paste and spelling), and Shift + right-click always
                   gives the browser's.
     Menu.open     a list opened by a button: a popover beside it on a
                   computer, a sheet rising from the bottom on a phone.

   An item is { label, hint, onClick, danger, disabled }; the string 'sep'
   draws a line. Other scripts add right-click items for their own things
   with Menu.onContext((target, event) => items or null). */
const Menu = (() => {
  const makers = [];
  let node = null;

  function close() {
    if (!node) return;
    node.remove(); node = null;
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
    document.removeEventListener('scroll', close, true);
  }
  const outside = (e) => { if (node && !node.contains(e.target)) close(); };
  const onKey = (e) => {
    if (!node) return;
    const items = Array.from(node.querySelectorAll('button:not(:disabled)'));
    const at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); (items[at + 1] || items[0]).focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (items[at - 1] || items[items.length - 1]).focus(); }
  };

  const tidy = (items) => {
    const out = [];
    for (const it of items) {
      if (!it) continue;
      if (it === 'sep') { if (out.length && out[out.length - 1] !== 'sep') out.push(it); } else out.push(it);
    }
    while (out[out.length - 1] === 'sep') out.pop();
    return out;
  };
  const row = (it, cls) => (it === 'sep' ? el('hr') : el(`button${cls}${it.danger ? '.danger' : ''}`, {
    type: 'button', role: 'menuitem', disabled: !!it.disabled,
    onclick: () => { close(); closeSheet(); it.onClick(); },
  }, el('span', { text: it.label }), it.hint ? el('small', { text: it.hint }) : null));

  /* A floating list at a point. `up` puts its bottom edge at y instead of its top. */
  function show(x, y, items, { up = false } = {}) {
    close();
    items = tidy(items);
    if (!items.length) return;
    node = el('div.ctxmenu', { role: 'menu' }, items.map((it) => row(it, '')));
    document.body.append(node);
    const w = node.offsetWidth || 220, h = node.offsetHeight || items.length * 36;
    let top = up ? y - h : y;
    if (top + h > window.innerHeight - 8) top = Math.max(8, (up ? y : y - h));
    if (top < 8) top = 8;
    node.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(top, window.innerHeight - h - 8))}px`;
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
  }

  function closeSheet() { const b = $('.menusheet-back'); if (b) b.remove(); }
  function sheet(items, title) {
    closeSheet();
    items = tidy(items).filter((it) => it !== 'sep');
    const back = el('div.modal-back.moresheet-back.menusheet-back', { onclick: (e) => { if (e.target === back) closeSheet(); } },
      el('div.modal.moresheet', { role: 'dialog', 'aria-label': title || 'Options' },
        title ? el('div.sheet-title', { text: title }) : null,
        items.map((it) => row(it, '.morerow')),
        el('button.morerow.close', { type: 'button', onclick: closeSheet }, el('span', {}, 'Cancel'))));
    document.body.append(back);
  }

  /* Opened by a button: beside it on a computer, a sheet on a phone. */
  function open(anchor, items, { title = '' } = {}) {
    if (isTouch() || window.innerWidth <= 780) return sheet(items, title);
    const r = anchor.getBoundingClientRect();
    const up = r.top > window.innerHeight / 2;
    show(r.left, up ? r.top - 6 : r.bottom + 6, items, { up });
  }

  const copy = async (text, what = 'Copied.') => {
    try { await navigator.clipboard.writeText(text); toast(what, 'good'); }
    catch { toast('Your browser blocked the clipboard.', 'bad'); }
  };

  /* What a right-click offers, top to bottom: whatever the page adds for the
     thing clicked, then selected text, a link, a picture, then the page. */
  function forTarget(target, e) {
    const out = [];
    for (const make of makers.filter((m) => !m.tail)) {
      let items = null;
      try { items = make(target, e); } catch { items = null; }
      if (items && items.length) out.push(...items, 'sep');
    }
    const picked = String(window.getSelection ? window.getSelection() : '').trim();
    if (picked) out.push({ label: 'Copy', hint: picked.length > 24 ? `${picked.slice(0, 24)}…` : picked, onClick: () => copy(picked) }, 'sep');

    const link = target.closest && target.closest('a[href]');
    if (link && !/^javascript:/i.test(link.getAttribute('href'))) {
      out.push({ label: 'Open', onClick: () => link.click() },
               { label: 'Open in a new tab', onClick: () => window.open(link.href, '_blank', 'noopener') },
               { label: 'Copy link', onClick: () => copy(link.href, 'Link copied.') }, 'sep');
    }
    const img = target.closest && target.closest('img[src]');
    if (img) {
      out.push({ label: 'Open picture', onClick: () => window.open(img.src, '_blank', 'noopener') },
               { label: 'Copy picture address', onClick: () => copy(img.src, 'Address copied.') }, 'sep');
    }
    const dark = document.documentElement.dataset.theme === 'dark';
    out.push({ label: 'Back', onClick: () => history.back(), disabled: history.length < 2 },
             { label: 'Forward', onClick: () => history.forward() },
             { label: 'Reload', onClick: () => location.reload() },
             'sep',
             { label: 'Copy page address', onClick: () => copy(location.href, 'Address copied.') },
             { label: dark ? 'Switch to light theme' : 'Switch to dark theme', onClick: () => Theme.apply(dark ? 'light' : 'dark', true) });
    // Settings that belong to the browser rather than to what was clicked go last.
    for (const make of makers.filter((m) => m.tail)) {
      let items = null;
      try { items = make(target, e); } catch { items = null; }
      if (items && items.length) out.push(...items);
    }
    return out;
  }

  document.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented) return;                                      // the page handled it itself (a call tile's volume)
    if (e.shiftKey) return;                                              // the browser's own menu, on purpose
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;   // typing boxes keep paste and spelling
    if (t.closest('.ctxmenu')) { e.preventDefault(); return; }
    /* On a phone, holding a finger on something is the browser's way of
       selecting text (with its own Copy menu). The site's menu only takes
       over where the thing held has options of its own -- a chat message, a
       planner item; everywhere else the phone's selection is left alone. */
    if (window.matchMedia && matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches) {
      const own = makers.filter((m) => !m.tail).some((make) => { try { const it = make(t, e); return it && it.filter(Boolean).length; } catch { return false; } });
      if (!own) return;
    }
    e.preventDefault();
    show(e.clientX, e.clientY, forTarget(t, e));
  });

  return { show, open, sheet, close, copy, onContext: (make, { tail = false } = {}) => { make.tail = tail; makers.push(make); } };
})();

/* The service worker: needed for notifications, and for a phone's browser to
   offer "Install app". Registered from every page. */
try {
  if (navigator.serviceWorker && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {}); });
  }
} catch { /* not allowed here */ }

/* How the tabs are drawn -- icons, words or both -- is this browser's own
   choice. Set before anything is drawn so the page does not jump. */
// The choice of icons / text / both for the top links is gone: everybody gets the standard look.
try { Store.del('bell.nav'); } catch { /* storage is off */ }

/* Somebody's picture: the one they uploaded, or their initials on their role
   color. `size` is a class: '' (40px), 'sm', 'lg', 'xl'. */
const initialsOf = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0].toUpperCase()).join('') || '?';
const avatarNode = (name, color, url, size = '') => el(`span.avatar${size ? `.${size}` : ''}`, { style: RoleColor.style(color), 'aria-hidden': 'true' },
  url ? el('img', { src: url, alt: '', loading: 'lazy', onerror: (e) => { const host = e.target.parentNode; e.target.remove(); if (host) host.textContent = initialsOf(name); } }) : initialsOf(name));

/* A role as a small pill: a dot in the true color, the name in ink. */
const roleChip = (role) => el('span.rolechip', { style: RoleColor.style(role.color) }, el('i'), el('span', { text: role.name }));

/* On a phone a two-pane page becomes one column, so the thing you just opened
   is somewhere below the list you tapped. Bring it to the top. Does nothing on
   a wide screen, where both panes are already in view. */
const isPhone = () => { try { return matchMedia('(max-width: 900px)').matches; } catch { return false; } };
function phoneFocus(target) {
  const node = typeof target === 'string' ? document.querySelector(target) : target;
  if (node && node.scrollIntoView && isPhone()) setTimeout(() => node.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
}
/* Fingers, not a mouse and keyboard. */
const isTouch = () => { try { return matchMedia('(hover: none) and (pointer: coarse)').matches; } catch { return false; } };

/* May this signed-in person do that? Mirrors can() on the server. */
const userCan = (user, permission) => !!user && (user.isOwner || (user.permissions || []).includes(permission));

/* Debounce for search boxes. */
function debounce(fn, ms = 220) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* A confirm() that matches the rest of the site instead of the browser's. */
function confirmBox({ title, body, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const done = (v) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };

    const box = el('div.modal', {},
      el('h3', { text: title }),
      body ? el('p', { text: body }) : null,
      el('div.modal-actions', {},
        el('button', { class: 'btn-quiet', onclick: () => done(false) }, 'Cancel'),
        el('button', { class: danger ? 'btn-danger' : 'btn-primary', onclick: () => done(true) }, confirmLabel),
      ),
    );
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) done(false); } }, box);
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    box.querySelector('button:last-child').focus();
  });
}

/* Keep a big one-line heading on one line: shrink it until it fits the
   width it has, and again whenever the window changes size. */
function fitLine(node, min = 22, wide = 0) {
  if (!node) return;
  const fit = () => {
    node.style.fontSize = '';
    let size = parseFloat(getComputedStyle(node).fontSize) || 48;
    /* `wide`: the heading may be wider than the box it sits in, up to this
       many pixels (and never wider than the screen). */
    const box = node.parentElement ? node.parentElement.clientWidth : node.clientWidth;
    const room = wide ? Math.max(box, Math.min(wide, window.innerWidth - 32)) : box;
    while (room && node.getBoundingClientRect().width > room && size > min) { size -= 2; node.style.fontSize = `${size}px`; }
  };
  fit();
  window.addEventListener('resize', fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit).catch(() => {});
}

window.Typing = Typing;
window.UI = { $, $$, el, clear, fill, api, ApiError, toast, Theme, Ticker, esc, ago, whenFull, debounce, confirmBox, Store, W, setWords, loadConfig, safeNext, userCan, timeOnly, dayLabel, RoleColor, roleName, roleChip, avatarNode, initialsOf, Icon, Menu, isPhone, isTouch, phoneFocus };
Object.assign(window, { $, $$, el, clear, fill, api, toast, esc, ago, whenFull, debounce, confirmBox, ApiError, Store, W, setWords, loadConfig, safeNext, userCan, timeOnly, dayLabel, RoleColor, roleName, roleChip, avatarNode, initialsOf, Icon, Menu, isPhone, isTouch, phoneFocus });

/* Phones and tablets: no pinch-to-zoom (and no double-tap zoom) anywhere, like
   an app. The viewport says so; iPhones ignore that, so the gesture itself is
   stopped here too. Computers are left alone. */
(() => {
  if (!window.matchMedia || !window.matchMedia('(pointer: coarse)').matches) return;
  const stop = (e) => e.preventDefault();
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, stop, { passive: false });
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
})();
