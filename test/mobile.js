/* Mobile checks that can be made without a browser.

   1. Every page declares a viewport, or none of the rest matters.
   2. No multi-column grid is written as an inline style in JS -- a media query
      cannot reach those, so they stay wide on a phone forever.
   3. Every multi-column grid declared in CSS collapses somewhere, so it does
      not overflow a narrow screen. Mark a deliberate exception by putting
      "mobile-ok" in a comment on the same line.                             */

const fs = require('fs');
const path = require('path');

let bad = 0;
const fail = (msg) => { console.log('  FAIL  ' + msg); bad++; };

const views = fs.readdirSync('views').filter((n) => n.endsWith('.html'));
for (const f of views) {
  const html = fs.readFileSync(path.join('views', f), 'utf8');
  if (!/name="viewport"[^>]*width=device-width/.test(html)) fail(`${f} has no width=device-width viewport`);
}
console.log(`  viewport declared on all ${views.length} pages`);

let inline = 0;
for (const f of fs.readdirSync('public/js').filter((n) => n.endsWith('.js'))) {   // (vendor/ holds third-party files)
  const src = fs.readFileSync(path.join('public/js', f), 'utf8');
  for (const m of src.matchAll(/gridTemplateColumns:\s*'([^']+)'/g)) {
    if (m[1].trim().split(/\s+/).length > 1) { fail(`${f} sets a multi-column grid inline: ${m[1]}`); inline++; }
  }
}
if (!inline) console.log('  no multi-column grids written as inline styles');

/* --- the CSS pass --------------------------------------------------------- */

const files = fs.readdirSync('public/css');
const raw = files.map((f) => fs.readFileSync(path.join('public/css', f), 'utf8')).join('\n');

// Rules carrying a deliberate "mobile-ok" note anywhere in their body.
const exempt = new Set();
for (const m of raw.matchAll(/([^{}@]+)\{[^{}]*?mobile-ok[^{}]*?\}/g)) {
  const prelude = m[1].split('\n').pop().trim() || m[1].trim();
  prelude.split(',').forEach((sel) => exempt.add(sel.trim()));
}

const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');   // comments confuse everything

/* Walk the sheet with a brace counter so single-line and multi-line @media
   blocks are both handled. */
function scan(source) {
  const inMedia = new Set();   // selectors that get any max-width rule
  const plain = [];            // [selector, declarations] outside media
  let i = 0;

  const readBlock = (from) => {   // returns [body, endIndex] for the {...} at `from`
    let depth = 0;
    for (let j = from; j < source.length; j++) {
      if (source[j] === '{') depth++;
      else if (source[j] === '}') { depth--; if (!depth) return [source.slice(from + 1, j), j + 1]; }
    }
    return [source.slice(from + 1), source.length];
  };

  while (i < source.length) {
    const open = source.indexOf('{', i);
    if (open === -1) break;
    const prelude = source.slice(i, open).trim();
    const [body, end] = readBlock(open);

    if (prelude.startsWith('@media')) {
      if (/max-(width|height)/.test(prelude)) {
        for (const r of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          r[1].split(',').forEach((s) => inMedia.add(s.trim()));
        }
      }
    } else if (!prelude.startsWith('@')) {
      plain.push([prelude, body]);
    }
    i = end;
  }
  return { inMedia, plain };
}

const { inMedia, plain } = scan(css);

const offenders = [];
for (const [prelude, body] of plain) {
  const decl = /grid-template-columns:\s*([^;]+)/.exec(body);
  if (!decl) continue;
  const tracks = decl[1].trim();
  if (/auto-fit|auto-fill/.test(tracks)) continue;                 // collapses on its own
  const count = /repeat\(\s*(\d+)/.exec(tracks);
  const n = count ? Number(count[1]) : tracks.split(/\s+(?![^(]*\))/).length;
  if (n < 2) continue;

  const sels = prelude.split(',').map((s) => s.trim());
  if (sels.some((s) => inMedia.has(s) || exempt.has(s))) continue;

  // A grid of only flexible tracks cannot overflow.
  if (!/\d+px/.test(tracks)) continue;

  offenders.push(`${sels[0]}   { ${tracks} }`);
}

if (offenders.length) {
  console.log(`\n  ${offenders.length} fixed-width grid(s) with no narrow-screen rule:`);
  offenders.forEach((o) => { console.log('    ' + o); bad++; });
} else {
  console.log('  every fixed-width grid collapses on a narrow screen');
}

console.log(bad ? `\n  ${bad} problem(s)` : '\n  mobile checks pass');
process.exit(bad ? 1 : 0);
