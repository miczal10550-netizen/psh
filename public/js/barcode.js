/* A barcode -- the striped kind on a shop label -- for the sign-in code.

   The code is twenty digits, drawn in the "Code 128" pattern in its
   digits-in-pairs form, which is what every barcode scanner reads.

   Barcode.svg(digits)        -> an <svg> element, black bars on white
   Barcode.read(imageData)    -> the digits found in a camera picture, or null
                                 (for phones whose browser cannot read
                                 barcodes by itself)
*/
const Barcode = (() => {
  /* Bar and gap widths for each of the 107 symbols: six numbers, bar first. */
  const PATTERNS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 '
    + '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 '
    + '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
    + '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 '
    + '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 '
    + '114131 311141 411131 211412 211214 211232 2331112').split(' ').map((p) => Array.from(p, Number));
  const START_C = 105, STOP = 106;

  /* digits -> the list of symbols, with the check symbol scanners verify. */
  function symbols(digits) {
    const text = String(digits);
    if (!/^(\d\d)+$/.test(text)) throw new Error('A barcode of this kind needs an even number of digits.');
    const values = [START_C];
    for (let i = 0; i < text.length; i += 2) values.push(Number(text.slice(i, i + 2)));
    let sum = START_C;
    for (let i = 1; i < values.length; i++) sum += values[i] * i;
    values.push(sum % 103, STOP);
    return values;
  }

  /* -> widths, alternating bar, gap, bar... */
  const widths = (digits) => symbols(digits).flatMap((v) => PATTERNS[v]);

  function svg(digits, { quiet = 10, height = 60 } = {}) {
    const w = widths(digits);
    const total = w.reduce((a, b) => a + b, 0) + quiet * 2;
    let x = quiet, path = '';
    w.forEach((len, i) => { if (i % 2 === 0) path += `M${x} 0h${len}v${height}h-${len}z`; x += len; });
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.setAttribute('viewBox', `0 0 ${total} ${height}`);
    node.setAttribute('preserveAspectRatio', 'none');
    node.setAttribute('shape-rendering', 'crispEdges');
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', 'Sign-in barcode');
    node.innerHTML = `<rect width="${total}" height="${height}" fill="#fff"/><path d="${path}" fill="#000"/>`;
    return node;
  }

  /* ------------------------------ reading one ------------------------------
     One line of brightness across the picture. Where it crosses from light
     to dark and back are the edges of the bars; the distances between edges
     are the widths.

     A camera never gives clean widths: a blurred or over-bright picture makes
     every bar a little fatter or thinner. But it does so to all of them
     alike, so the distance from the start of one bar to the start of the next
     hardly changes. Symbols are therefore matched on those edge-to-edge
     distances, with the plain bar widths only as a tie-breaker.

     The check symbol at the end has to agree or the line is thrown away, and
     the same number has to come out of two different lines before it is
     believed -- a wrong number is worse than no number. */

  /* What a symbol looks like as edge-to-edge distances (and its total bar width). */
  const SHAPES = PATTERNS.map((p) => {
    const pairs = [];
    for (let k = 0; k + 1 < p.length; k++) pairs.push(p[k] + p[k + 1]);
    let bars = 0;
    for (let k = 0; k < p.length; k += 2) bars += p[k];
    return { pairs, bars, units: p.reduce((a, b) => a + b, 0) };
  });
  const distance = (lens, shape) => {
    const total = lens.reduce((a, b) => a + b, 0);
    const scale = shape.units / total;
    let err = 0, bars = 0;
    for (let k = 0; k + 1 < lens.length; k++) err += Math.abs((lens[k] + lens[k + 1]) * scale - shape.pairs[k]);
    for (let k = 0; k < lens.length; k += 2) bars += lens[k];
    return err + Math.abs(bars * scale - shape.bars) * 0.35;
  };

  function edges(lum) {
    const n = lum.length;
    /* "Dark" is judged against the darkest and lightest of the stretch
       around each point, so a shadow across the picture does not matter. */
    const block = Math.max(24, Math.floor(n / 16));
    const count = Math.ceil(n / block);
    const lo = new Float64Array(count).fill(255), hi = new Float64Array(count).fill(0);
    for (let i = 0; i < n; i++) { const b = Math.floor(i / block); if (lum[i] < lo[b]) lo[b] = lum[i]; if (lum[i] > hi[b]) hi[b] = lum[i]; }
    const level = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const b = Math.floor(i / block);
      let a = 255, z = 0;
      for (let k = Math.max(0, b - 1); k <= Math.min(count - 1, b + 1); k++) { if (lo[k] < a) a = lo[k]; if (hi[k] > z) z = hi[k]; }
      level[i] = z - a < 36 ? -1 : (a + z) / 2;      // -1: nothing but one flat shade here
    }
    const dark = (i) => (level[i] < 0 ? false : lum[i] < level[i]);
    /* Positions where it changes, placed between two samples by how far each
       is from the level -- bars narrower than two pixels need that. */
    const at = [];
    let first = dark(0);
    for (let i = 0; i + 1 < n; i++) {
      if (dark(i) === dark(i + 1)) continue;
      const l = level[i] < 0 ? level[i + 1] : level[i];
      const d0 = lum[i] - l, d1 = lum[i + 1] - l;
      at.push(d0 === d1 ? i + 0.5 : i + Math.min(1, Math.max(0, d0 / (d0 - d1))));
    }
    return { at, first, n };
  }

  function readLine(lum) {
    const { at, first, n } = edges(lum);
    /* runs[k] is the stretch between edge k-1 and edge k; even k are light if the line starts light. */
    const lens = [];
    let prev = 0;
    for (const x of at) { lens.push(x - prev); prev = x; }
    lens.push(n - prev);
    const isDark = (k) => (k % 2 === 0 ? first : !first);

    for (let r = 1; r + 12 < lens.length; r++) {
      if (!isDark(r)) continue;
      const head = lens.slice(r, r + 6);
      const unit = head.reduce((a, b) => a + b, 0) / 11;
      if (unit < 0.9) continue;
      if (lens[r - 1] < unit * 5) continue;                                  // clear space before it
      if (distance(head, SHAPES[START_C]) > 1.6) continue;

      const values = [];
      let k = r + 6, done = false;
      while (k + 6 <= lens.length) {
        const six = lens.slice(k, k + 6);
        const width = six.reduce((a, b) => a + b, 0) / 11;
        /* The end: seven runs, thirteen units, and clear space after it. */
        if (k + 7 <= lens.length) {
          const seven = lens.slice(k, k + 7);
          const w13 = seven.reduce((a, b) => a + b, 0) / 13;
          const after = k + 7 < lens.length ? lens[k + 7] : unit * 10;
          if (Math.abs(w13 - unit) < unit * 0.25 && after >= unit * 4 && distance(seven, SHAPES[STOP]) < 1.6) { done = true; break; }
        }
        if (Math.abs(width - unit) > unit * 0.25) break;
        let best = -1, low = Infinity, second = Infinity;
        for (let v = 0; v <= 102; v++) {
          const d = distance(six, SHAPES[v]);
          if (d < low) { second = low; low = d; best = v; } else if (d < second) second = d;
        }
        if (low > 1.5 || second - low < 0.25) break;                         // unclear: do not guess
        values.push(best);
        k += 6;
      }
      if (!done || values.length < 2) continue;
      const check = values.pop();
      let sum = START_C;
      values.forEach((v, i) => { sum += v * (i + 1); });
      if (sum % 103 !== check || values.some((v) => v > 99)) continue;
      return values.map((v) => String(v).padStart(2, '0')).join('');
    }
    return null;
  }

  /* A spread of lines across the middle of the picture, each tried both ways
     round (the phone may be upside down). Two lines must agree. */
  function read(image) {
    const { data, width, height } = image;
    const line = new Uint8Array(width), back = new Uint8Array(width);
    const votes = new Map();
    const LINES = 21;
    for (let step = 0; step < LINES; step++) {
      const y = Math.floor(height * (0.2 + (step * 0.6) / (LINES - 1)));
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        line[x] = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
        back[width - 1 - x] = line[x];
      }
      const found = readLine(line) || readLine(back);
      if (!found) continue;
      votes.set(found, (votes.get(found) || 0) + 1);
      if (votes.get(found) >= 2) return found;
    }
    return null;
  }

  return { svg, read, widths, symbols };
})();
if (typeof module !== 'undefined') module.exports = Barcode;
