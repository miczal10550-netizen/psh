/* Light and dark mode, checked the only way that catches the real failure:
   by pressing the button. The toggle was dead for a while because nothing
   ever called Theme.init(), and every static check in the world says that
   code is fine -- it parses, it is exported, the button renders.

   1. The button in the top bar actually changes the theme, both ways.
   2. A first visit follows the operating system instead of forcing dark.
   3. A deliberate choice is remembered and outranks the system.
   4. Every page sets the theme in <head>, so a light user does not get a
      dark flash while the scripts at the end of the body load.             */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

let bad = 0;
const fail = (msg) => { console.log('  FAIL  ' + msg); bad++; };

const scripts = ['common.js', 'chrome.js']
  .map((f) => fs.readFileSync(path.join('public/js', f), 'utf8')).join('\n;\n');

/* A page with the same shape as a real one, but no network and no clock. */
function open({ saved = null, systemLight = false } = {}) {
  const html = fs.readFileSync('views/schedule.html', 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
  const w = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/schedule' }).window;

  const store = saved ? { 'bell.theme': saved } : {};
  Object.defineProperty(w, 'localStorage', { configurable: true, value: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  } });

  const watchers = [];
  w.matchMedia = (q) => ({
    matches: q.includes('light') ? systemLight : !systemLight,
    addEventListener: (_, fn) => watchers.push(fn),
    removeEventListener() {},
  });

  w.eval(scripts);
  return {
    w, store, watchers,
    theme: () => w.document.documentElement.dataset.theme,
    button: () => w.document.querySelector('[data-theme-toggle]'),
    press() {
      const b = this.button();
      if (!b) return fail('the top bar has no theme button');
      b.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    },
    topbar() {
      w.document.body.append(w.Chrome.buildTopbar({
        site: { schoolName: 'PSH', mode: 'normal' }, user: null, current: '/schedule',
      }));
      return this;
    },
  };
}

// 1. the button works
{
  const p = open().topbar();
  const first = p.theme();
  p.press();
  if (p.theme() === first) fail('pressing the theme button did nothing');
  p.press();
  if (p.theme() !== first) fail('pressing the theme button twice did not come back');
  if (!p.store['bell.theme']) fail('a deliberate choice was not remembered');
  if (bad === 0) console.log('  the theme button switches both ways and is remembered');
}

// 2. a first visit follows the system
{
  const dark = open({ systemLight: false });
  const light = open({ systemLight: true });
  if (dark.theme() !== 'dark') fail('a system-dark first visit did not come up dark');
  if (light.theme() !== 'light') fail('a system-light first visit did not come up light');
  if (light.store['bell.theme']) fail('following the system wrote a choice nobody made');
  console.log('  a first visit follows the operating system');
}

// 3. a choice outranks the system, and survives the system changing
{
  const p = open({ saved: 'dark', systemLight: true });
  if (p.theme() !== 'dark') fail('a saved choice lost to the system setting');
  p.watchers.forEach((fn) => fn({ matches: true }));
  if (p.theme() !== 'dark') fail('the system changing overrode a deliberate choice');

  const q = open({ systemLight: false });
  q.watchers.forEach((fn) => fn({ matches: true }));
  if (q.theme() !== 'light') fail('nobody had chosen, but the system change was ignored');
  console.log('  a chosen theme outranks the system; an unchosen one follows it');
}

// 4. no dark flash before the scripts run
for (const f of fs.readdirSync('views').filter((n) => n.endsWith('.html'))) {
  const head = fs.readFileSync(path.join('views', f), 'utf8').split('</head>')[0];
  if (!head.includes('prefers-color-scheme')) fail(`${f} sets no theme in <head> -- light users get a dark flash`);
}
if (!bad) console.log('  every page sets its theme before it paints');

console.log(bad ? `\n  ${bad} problem(s)` : '\n  theme checks pass');
process.exit(bad ? 1 : 0);
