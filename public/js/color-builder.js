/* The site's own color picker: a square to drag a circle around (how strong
   and how bright), a rainbow bar under it (which color), and the hex code.
   It is the same on a phone as on a computer -- a browser's own picker is a
   different thing on every device, and on phones has no square at all. It
   works by touch, mouse or pen; on a phone it sits along the bottom of the
   screen so a thumb can reach it.

   ColorPick.swatch({ value, disabled, label, oninput }) -> a button showing
   the color. It has .value like an input, and oninput gets { target }. */
window.ColorPick = (() => {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = (rgb) => `#${rgb.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('')}`;
  const toHsv = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, mx ? d / mx : 0, mx]; };
  const fromHsv = ([h, s, v]) => { const f = (n) => { const k = (n + h / 60) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); }; return [f(5), f(3), f(1)]; };
  const valid = (v) => (/^#?[0-9a-f]{6}$/i.test(String(v).trim()) ? `#${String(v).trim().replace('#', '').toLowerCase()}` : null);
  let openNow = null;
  function open(anchor, value, onPick) {
    if (openNow) openNow();
    let [h, s, v] = toHsv(toRgb(valid(value) || '#5b8def'));
    const dot = el('i.cpick-dot'), knob = el('i.cpick-knob');
    const sv = el('div.cpick-sv', { role: 'slider', tabindex: 0, 'aria-label': 'How strong and how bright' }, dot);
    const hue = el('div.cpick-hue', { role: 'slider', tabindex: 0, 'aria-label': 'Which color', 'aria-valuemin': 0, 'aria-valuemax': 360 }, knob);
    const chip = el('i.cpick-chip');
    const code = el('input', { type: 'text', maxlength: 7, spellcheck: false, autocomplete: 'off', autocapitalize: 'off', 'aria-label': 'Hex code' });
    const now = () => toHex(fromHsv([h, s, v]));
    const paint = (fromCode) => {
      const c = now();
      sv.style.backgroundColor = toHex(fromHsv([h, 1, 1]));
      dot.style.left = `${s * 100}%`; dot.style.top = `${(1 - v) * 100}%`; dot.style.background = c;
      knob.style.left = `${(h / 360) * 100}%`; knob.style.background = toHex(fromHsv([h, 1, 1]));
      hue.setAttribute('aria-valuenow', String(Math.round(h)));
      chip.style.background = c;
      if (!fromCode) code.value = c;
    };
    const tell = (fromCode) => { paint(fromCode); onPick(now()); };
    /* Dragging: the finger, mouse or pen is followed even when it leaves the square. */
    const drag = (node, move) => {
      node.addEventListener('pointerdown', (e) => {
        e.preventDefault(); node.setPointerCapture(e.pointerId);
        const at = (ev) => { const r = node.getBoundingClientRect(); move(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)); tell(); };
        at(e);
        const stop = () => { node.removeEventListener('pointermove', at); node.removeEventListener('pointerup', stop); node.removeEventListener('pointercancel', stop); };
        node.addEventListener('pointermove', at); node.addEventListener('pointerup', stop); node.addEventListener('pointercancel', stop);
      });
    };
    drag(sv, (x, y) => { s = x; v = 1 - y; });
    drag(hue, (x) => { h = Math.min(359.9, x * 360); });
    /* Arrow keys, for a keyboard. */
    sv.addEventListener('keydown', (e) => { const k = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key]; if (!k) return; e.preventDefault(); s = clamp(s + k[0], 0, 1); v = clamp(v + k[1], 0, 1); tell(); });
    hue.addEventListener('keydown', (e) => { const k = { ArrowLeft: -3, ArrowRight: 3 }[e.key]; if (!k) return; e.preventDefault(); h = clamp(h + k, 0, 359.9); tell(); });
    code.addEventListener('input', () => { const c = valid(code.value); code.classList.toggle('bad', !c); if (c) { [h, s, v] = toHsv(toRgb(c)); tell(true); } });
    const box = el('div.cpick', { role: 'dialog', 'aria-label': 'Pick a color' }, sv, hue,
      el('div.cpick-row', {}, chip, code, el('button.btn-primary.btn-sm', { type: 'button', onclick: () => close() }, 'Done')));
    const outside = (e) => { if (!box.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    function close() { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true); box.remove(); openNow = null; }
    openNow = close;
    document.body.append(box);
    /* A computer: under the swatch, kept on screen. A phone: along the bottom (the stylesheet does that). */
    if (!window.matchMedia('(max-width: 640px)').matches) {
      const r = anchor.getBoundingClientRect(), w = box.offsetWidth, hgt = box.offsetHeight;
      box.style.left = `${clamp(r.left, 8, window.innerWidth - w - 8)}px`;
      box.style.top = `${r.bottom + hgt + 8 > window.innerHeight ? Math.max(8, r.top - hgt - 6) : r.bottom + 6}px`;
    }
    paint();
    setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', esc, true); }, 0);
  }
  function swatch({ value = '#5b8def', disabled = false, label = 'Color', oninput = () => {} } = {}) {
    let cur = valid(value) || '#5b8def';
    const fill = el('i');
    const btn = el('button.cswatch', { type: 'button', disabled, 'aria-label': `${label}: pick a color`, title: 'Pick a color' }, fill);
    const show = () => { fill.style.background = cur; };
    Object.defineProperty(btn, 'value', { get: () => cur, set: (x) => { const c = valid(x); if (c) { cur = c; show(); } } });
    btn.addEventListener('click', () => open(btn, cur, (c) => { cur = c; show(); oninput({ target: btn }); }));
    show();
    return btn;
  }
  return { swatch, open };
})();

/* The color builder: everything for choosing a role's color, in one piece
   that the role editor and the "new preset" box both use, so the two are
   always the same.

   - A picker, ready-made colors, "No color", and the color code.
   - Your colors: kept in this browser, right-click one to remove it.
   - The fade: as many colors as wanted, each with a picker and a code, in
     order -- drag by the grip or use the arrows to rearrange; Add Color;
     Insert Picture (src: fade-picker.js).
   - How it moves: on name tags (don't, on hover, always) and on profile
     cards (don't, always).
   - A sample of a name in it.

   ColorBuilder.make({ value, disabled, sampleName, onChange }) ->
     { node, value (getter), set(value), refresh() }
   value is the role color string: "#a,#b@hover:always". */
(() => {
  const { el, fill, toast } = window.UI;
  const READY = ['#e0555b', '#e67e22', '#e0a01f', '#8bbf3f', '#2fae7e', '#22a6c9', '#3b82f6', '#8b5cf6', '#c355d6', '#9aa3b5'];
  const MINE = 'bell.colors';
  const myColors = () => { try { const v = JSON.parse(Store.get(MINE, '[]')); return Array.isArray(v) ? v.filter((c) => /^#[0-9a-f]{6}$/.test(c)).slice(0, 16) : []; } catch { return []; } };
  const toHex = (raw) => { let v = String(raw || '').trim().toLowerCase().replace(/^#+/, ''); if (/^[0-9a-f]{3}$/.test(v)) v = v.replace(/./g, '$&$&'); return /^[0-9a-f]{6}$/.test(v) ? `#${v}` : null; };
  const stripBg = (l) => (l.length > 1 ? `linear-gradient(90deg,${l.join(',')})` : (l[0] || 'transparent'));

  function make({ value = '', disabled = false, sampleName = () => 'Name', onChange = () => {} } = {}) {
    let color = value || '';
    const off = !!disabled;
    const stops = () => RoleColor.list(color);
    const motion = () => RoleColor.motion(color);
    const prof = () => RoleColor.profileMotion(color);
    const speed = () => RoleColor.speed(color);
    const first = () => stops()[0] || '';
    const changed = () => onChange(color);
    /* Where each color sits: kept while the colors stay the same number
       (changing one, the movement or the speed); spread evenly again when a
       color is added or removed. */
    const positions = () => RoleColor.positions(color);
    const length = () => RoleColor.length(color);
    /* How it moves: the fade flows round and round ('flow'), or slides across on hover ('wave'). */
    let fx = RoleColor.effect(color);
    const setStops = (list, m = motion(), pm = prof(), sp = speed(), ps = undefined, len = length()) => {
      const keep = ps !== undefined ? ps : (positions().length === list.length ? positions() : null);
      color = RoleColor.compose(list, m, pm, sp, keep, len, fx);
    };
    const setFirst = (c) => { const s = stops(); setStops(c ? [c, ...s.slice(1)] : []); };

    const sample = el('span.colorsample');
    const paintSample = () => fill(sample, 'In the chat: ', roleName(sampleName() || 'Name', color));

    /* The first color. */
    const hex = el('input.hexcode', { type: 'text', maxlength: 9, value: first(), placeholder: '#8b1a1a', spellcheck: 'false', autocomplete: 'off', disabled: off, 'aria-label': 'Color code',
      oninput: (e) => { const c = toHex(e.target.value); e.target.classList.toggle('bad', !c && e.target.value.trim() !== ''); if (c) { setFirst(c); picker.value = c; changed(); repaint(); } },
      onblur: (e) => { e.target.value = first(); e.target.classList.remove('bad'); } });
    const picker = ColorPick.swatch({ value: first() || '#5b8def', disabled: off, label: 'Color',
      oninput: (e) => { setFirst(e.target.value); hex.value = first(); hex.classList.remove('bad'); changed(); repaint(); } });
    const use = (c) => { setFirst(c); picker.value = c; hex.value = c; hex.classList.remove('bad'); changed(); repaint(); };
    const colorRow = el('div.colorrow', {},
      picker,
      READY.map((c) => el('button.colordot', { type: 'button', title: c, 'aria-label': `Use ${c}`, style: `background:${c}`, disabled: off, onclick: () => use(c) })),
      el('button.btn-sm', { type: 'button', disabled: off, onclick: () => { color = ''; hex.value = ''; changed(); repaint(); } }, 'No color'),
      el('label.hexfield', {}, el('span', {}, 'Color code'), hex));

    const mineRow = el('div.colorrow.mine');
    const paintMine = () => fill(mineRow,
      el('span.colorlabel', {}, 'Your colors'),
      myColors().map((c) => el('button.colordot', { type: 'button', title: `${c} — right-click to remove`, 'aria-label': `Use ${c}`, style: `background:${c}`, disabled: off,
        onclick: () => use(c),
        oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); Store.set(MINE, JSON.stringify(myColors().filter((x) => x !== c))); paintMine(); } })),
      el('button.btn-sm', { type: 'button', disabled: off, onclick: () => {
        const c = first();
        if (!c) return toast('Pick or type a color first.', 'bad');
        Store.set(MINE, JSON.stringify([c, ...myColors().filter((x) => x !== c)].slice(0, 16)));
        paintMine();
      } }, 'Save this color'));

    /* The fade. */
    const fadeRow = el('div.fade-row');
    function paintFade() {
      const s = stops();
      /* The bar shows the name tag as it will look: the fade drawn at its
         length, repeating when squished. One handle marks where the fade
         ends: drag it (or anywhere on the bar) to the left to squish the
         whole fade -- it repeats along the name, fading there and back --
         or all the way right for every shade once across the name. */
      const strip = el('div.fade-strip.fade-bar', { title: 'Drag to squish or stretch the whole fade' });
      const endKnob = el('span.fade-end', { role: 'slider', tabindex: off ? -1 : 0, 'aria-label': 'Length of the fade: drag left to squish it, right for the whole fade once', 'aria-valuemin': '25', 'aria-valuemax': '100' });
      const lenTag = el('span.fade-len-tag');
      const paintBar = () => {
        const L = length();
        // Squished, the bar shows what the name shows: copies running there and back, fading smoothly.
        strip.style.backgroundImage = s.length > 1 ? (L < 100 ? RoleColor.gradientBoth(color) : RoleColor.gradient(color)) : 'none';
        strip.style.backgroundColor = s.length > 1 ? 'transparent' : (s[0] || 'transparent');
        strip.style.backgroundSize = `${L < 100 ? L * 2 : L}% 100%`;
        strip.style.backgroundRepeat = 'repeat-x';
        endKnob.style.left = `${Math.min(L, 100)}%`;
        endKnob.classList.toggle('past', L > 100);
        endKnob.setAttribute('aria-valuenow', String(L));
        lenTag.textContent = L === 100 ? '' : `squished ${L}%`;
      };
      if (s.length > 1) {
        strip.append(endKnob, lenTag);
        const setLen = (L) => { setStops(stops(), motion(), prof(), speed(), undefined, Math.round(Math.max(25, Math.min(100, L)) / 5) * 5); paintBar(); paintSample(); changed(); };
        if (!off) {
          strip.addEventListener('pointerdown', (e) => {
            e.preventDefault(); strip.setPointerCapture(e.pointerId); strip.classList.add('dragging');
            const move = (ev) => { const r = strip.getBoundingClientRect(); if (r.width) setLen(((ev.clientX - r.left) / r.width) * 100); };
            move(e);
            const up = () => { strip.classList.remove('dragging'); strip.removeEventListener('pointermove', move); strip.removeEventListener('pointerup', up); strip.removeEventListener('pointercancel', up); };
            strip.addEventListener('pointermove', move); strip.addEventListener('pointerup', up); strip.addEventListener('pointercancel', up);
          });
          endKnob.addEventListener('keydown', (e) => { const step = e.shiftKey ? 25 : 5; if (e.key === 'ArrowLeft') { e.preventDefault(); setLen(length() - step); } if (e.key === 'ArrowRight') { e.preventDefault(); setLen(length() + step); } });
        }
      }
      paintBar();
      const setAt = (i, c) => { const now = stops(); now[i] = c; setStops(now); if (i === 0) { picker.value = c; hex.value = c; } changed(); paintSample(); paintBar(); };
      const move = (from, to) => { const now = stops(); if (to < 0 || to >= now.length) return; const [c] = now.splice(from, 1); now.splice(to, 0, c); setStops(now); picker.value = now[0]; hex.value = now[0]; changed(); repaint(); };
      let dragFrom = null;
      const stop = (c, i) => {
        const code = el('input.hexcode', { type: 'text', maxlength: 9, value: c, spellcheck: 'false', autocomplete: 'off', disabled: off, 'aria-label': `Color ${i + 1} code`,
          oninput: (e) => { const v = toHex(e.target.value); e.target.classList.toggle('bad', !v && e.target.value.trim() !== ''); if (v) { pick.value = v; setAt(i, v); } },
          onblur: (e) => { e.target.value = stops()[i] || ''; e.target.classList.remove('bad'); } });
        const pick = ColorPick.swatch({ value: c, disabled: off, label: `Color ${i + 1}`, oninput: (e) => { code.value = e.target.value; setAt(i, e.target.value); } });
        return el('div.fade-stop', {
          draggable: !off,
          ondragstart: (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(i)); } catch { /* fine */ } },
          ondragover: (e) => { if (dragFrom !== null) { e.preventDefault(); e.currentTarget.classList.add('over'); } },
          ondragleave: (e) => e.currentTarget.classList.remove('over'),
          ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); if (dragFrom !== null && dragFrom !== i) move(dragFrom, i); dragFrom = null; },
          ondragend: () => { dragFrom = null; },
        },
          el('span.fade-grip', { title: 'Drag to move', 'aria-hidden': 'true' }, '⋮⋮'),
          el('span.fade-n', { text: String(i + 1) }), pick, code,
          el('button.btn-sm.fade-mv', { type: 'button', disabled: off || i === 0, title: 'Move earlier', 'aria-label': `Move color ${i + 1} earlier`, onclick: () => move(i, i - 1) }, '↑'),
          el('button.btn-sm.fade-mv', { type: 'button', disabled: off || i === s.length - 1, title: 'Move later', 'aria-label': `Move color ${i + 1} later`, onclick: () => move(i, i + 1) }, '↓'),
          el('button.btn-sm', { type: 'button', disabled: off || s.length < 2, 'aria-label': `Remove color ${i + 1}`, onclick: () => { const now = stops(); now.splice(i, 1); setStops(now); if (now[0]) { picker.value = now[0]; hex.value = now[0]; } changed(); repaint(); } }, 'Remove'));
      };
      const radios = (label, opts, now, set) => el('div.fade-motion', { role: 'radiogroup', 'aria-label': label },
        el('span.colorlabel', {}, label),
        opts.map(([v, l]) => el('button.btn-sm', { type: 'button', role: 'radio', disabled: off, 'aria-checked': now === v ? 'true' : 'false', onclick: () => { set(v); changed(); repaint(); } }, l)));
      fill(fadeRow,
        el('div.fade-head', {}, el('span.colorlabel', {}, 'Fade'), strip,
          el('button.btn-sm', { type: 'button', disabled: off || !s.length, title: !s.length ? 'Pick the first color above' : 'Add a color to fade into',
            onclick: () => { const now = stops(); now.push(now[now.length - 1] === '#ffffff' ? '#5b8def' : '#ffffff'); setStops(now, s.length > 1 ? motion() : 'hover'); changed(); repaint(); } }, s.length > 1 ? 'Add Color' : 'Add a Fade'),
          /* Only for a fade whose colors were spaced unevenly before (the old dots on the bar). */
          s.length > 1 && RoleColor.positions(color).some((v, k) => Math.abs(v - (k / (s.length - 1)) * 100) > 0.05) ? el('button.btn-sm', { type: 'button', disabled: off, title: 'Spread the colors evenly again', onclick: () => { setStops(stops(), motion(), prof(), speed(), null); changed(); repaint(); } }, 'Even Out') : null,
          window.FadePicker ? el('button.btn-sm', { type: 'button', disabled: off, title: 'Make the fade from the colors in a picture',
            onclick: () => window.FadePicker.open((colors) => { setStops(colors, s.length > 1 ? motion() : 'hover', prof(), speed(), null); picker.value = colors[0]; hex.value = colors[0]; changed(); repaint(); toast(`${colors.length} colors added from the picture.`, 'good'); }) }, 'Insert Picture') : null),
        s.length > 1 ? el('div.fade-len', {}, el('p.hintline.fade-tip', {}, 'Drag the handle on the bar to the left to squish the fade (it repeats along the name, fading back and forth). All the way right shows every shade once.'),
          length() !== 100 ? el('button.btn-sm', { type: 'button', disabled: off, title: 'Every shade once across the name', onclick: () => { setStops(stops(), motion(), prof(), speed(), undefined, 100); changed(); repaint(); } }, 'Reset Length') : null) : null,
        s.length > 1 ? el('div.fade-stops', {}, s.map((c, k) => stop(c, k))) : el('p.hintline', {}, 'One color. Add a fade to blend the name into more colors, like a boosted role, or make one from a picture.'),
        s.length > 1 ? radios('Movement', [['flow', 'Fade flows'], ['wave', 'Color wave']], fx, (v) => {
          fx = v;
          /* A wave has to move somewhere to be seen: on hover, unless something is already chosen. */
          setStops(stops(), v === 'wave' && motion() === 'none' && prof() === 'none' ? 'hover' : motion(), prof());
        }) : null,
        s.length > 1 ? el('p.hintline', {}, fx === 'wave' ? 'Color wave: the name shows your fade; on hover the colors sweep across it from left to right, and sweep back after.' : 'Fade flows: the colors run along the name, round and round.') : null,
        s.length > 1 ? radios('Name tags', [['none', 'Don’t move'], ['hover', 'Move on hover'], ['always', 'Always move']], motion(), (v) => setStops(stops(), v, prof())) : null,
        s.length > 1 ? radios('Profile card', [['none', 'Don’t move'], ['always', 'Always move']], prof(), (v) => setStops(stops(), motion(), v)) : null,
        /* How fast it moves, when it moves. */
        s.length > 1 && (motion() !== 'none' || prof() === 'always') ? el('label.fade-motion.fade-speed', {}, el('span.colorlabel', {}, 'Speed'),
          el('select', { disabled: off, 'aria-label': 'How fast it moves', onchange: (e) => { setStops(stops(), motion(), prof(), e.target.value); changed(); repaint(); } },
            [['vslow', 'Very slow'], ['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast'], ['vfast', 'Very fast']].map(([v, l]) => el('option', { value: v, selected: speed() === v }, l)))) : null);
    }
    function repaint() { paintFade(); paintSample(); }

    paintMine(); repaint();
    return {
      node: el('div.color-builder', {}, colorRow, mineRow, fadeRow, sample),
      get value() { return color; },
      set(v) { color = v || ''; fx = RoleColor.effect(color); picker.value = first() || '#5b8def'; hex.value = first(); repaint(); },
      refresh: paintSample,
    };
  }

  window.ColorBuilder = { make };
})();
