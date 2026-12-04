/* Does an overlay appended to <body> actually stay fixed to the viewport on
   every page? This is the check that would have caught the notice dropping
   below the gate: jsdom does apply the CSS cascade, so getComputedStyle tells
   us which rule wins even though it never lays anything out. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const OVERLAYS = ['notice-back', 'modal-back'];
let bad = 0;

for (const view of fs.readdirSync('views').filter((f) => f.endsWith('.html'))) {
  const html = fs.readFileSync(path.join('views', view), 'utf8');
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="(\/css\/[^"]+)">/g)].map((m) => m[1]);
  if (!sheets.length) continue;

  const css = sheets.map((s) => fs.readFileSync(path.join('public', s), 'utf8')).join('\n');
  const dom = new JSDOM(html.replace('</head>', `<style>${css}</style></head>`));
  const { document, getComputedStyle } = dom.window;

  const results = [];
  for (const cls of [...OVERLAYS, 'toasts']) {
    const node = document.createElement('div');
    if (cls === 'toasts') node.id = 'toasts'; else node.className = cls;
    document.body.append(node);
    const cs = getComputedStyle(node);
    const anchored = cls === 'toasts' || (cs.top === '0px' && cs.left === '0px');
    results.push(`${cls}=${cs.position}${cs.zIndex ? `/z${cs.zIndex}` : ''}${anchored ? '' : ' NOT-ANCHORED'}`);
    if (cs.position !== 'fixed' || !anchored) bad++;
    node.remove();
  }
  const bodyClass = document.body.className || '(none)';
  console.log(`  ${view.padEnd(19)} body.${bodyClass.padEnd(6)}  ${results.join('  ')}`);
  dom.window.close();
}
console.log(bad ? `\n  *** ${bad} overlay(s) not fixed ***` : '\n  every overlay stays fixed on every page');
process.exit(bad ? 1 : 0);
