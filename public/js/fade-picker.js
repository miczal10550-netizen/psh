/* Make a role's fade from a picture.

   Drop a picture in (or choose one), turn it and crop it to the part with
   the colors you want, then press Add Colors: the picture is read left to
   right and the colors along it become the fade -- as many as it takes to
   follow the picture closely (Auto), or a number you choose. Nothing leaves
   the browser: the picture is read on this computer.

   FadePicker.open(onColors) -- onColors gets an array of "#rrggbb". */
(() => {
  const { el, toast } = window.UI;
  const hex = (r, g, b) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

  /* The colors along the picture, left to right: one average per column,
     smoothed, then as few points as keep the line within `tol` of it. */
  function readColors(ctx, w, h, want) {
    const data = ctx.getImageData(0, 0, w, h).data;
    const cols = [];
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = 0; y < h; y++) {
        const i = (y * w + x) * 4;
        if (data[i + 3] < 40) continue;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
      }
      if (n) cols.push([r / n, g / n, b / n]);
    }
    if (!cols.length) return [];
    const k = Math.max(1, Math.round(cols.length / 40));
    const smooth = cols.map((_, i) => { const s = cols.slice(Math.max(0, i - k), i + k + 1); return [0, 1, 2].map((c) => s.reduce((a, p) => a + p[c], 0) / s.length); });
    if (want) {
      return Array.from({ length: want }, (_, i) => smooth[Math.round((i / (want - 1)) * (smooth.length - 1))]).map((c) => hex(...c));
    }
    /* Auto: keep adding the point the straight line between the chosen ones
       misses by the most, until it misses by little (or 12 colors). */
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const keep = new Set([0, smooth.length - 1]);
    for (let round = 0; round < 10; round++) {
      const idx = Array.from(keep).sort((a, b) => a - b);
      let worst = -1, worstAt = -1;
      for (let s = 0; s < idx.length - 1; s++) {
        const a = idx[s], b = idx[s + 1];
        for (let i = a + 1; i < b; i++) {
          const t = (i - a) / (b - a);
          const line = [0, 1, 2].map((c) => smooth[a][c] + (smooth[b][c] - smooth[a][c]) * t);
          const d = dist(line, smooth[i]);
          if (d > worst) { worst = d; worstAt = i; }
        }
      }
      if (worst < 22 || worstAt < 0) break;
      keep.add(worstAt);
    }
    return Array.from(keep).sort((a, b) => a - b).map((i) => hex(...smooth[i]));
  }

  function open(onColors) {
    let img = null, quarter = 0, fine = 0;
    let crop = null;                                   // { x, y, w, h } on the stage
    const stage = el('canvas.fp-stage');
    /* Corners size it both ways; the four sides move just that edge. */
    /* Each side is a strip along its whole length that can be grabbed (with a
       small handle in its middle to show it); corners size both ways. */
    const box = el('div.fp-crop', {},
      ...['n', 's', 'e', 'w'].map((c) => el(`i.fp-edge.${c}`, { dataset: { corner: c }, title: `Drag to move the ${{ n: 'top', s: 'bottom', e: 'right', w: 'left' }[c]} side` })),
      ...['nw', 'ne', 'sw', 'se'].map((c) => el(`i.fp-h.${c}`, { dataset: { corner: c }, title: 'Drag to resize' })));
    const wrap = el('div.fp-wrap', {}, stage, box);
    const drop = el('div.fp-drop.drop-zone', {},
      el('p', {}, el('b', {}, 'Drop a picture here'), ' or'),
      el('button.btn-primary', { type: 'button', onclick: () => input.click() }, 'Choose Picture'),
      el('p.hintline', {}, 'A picture of the fade you want: a gradient, a sunset, a logo. You can turn it and crop it next.'));
    const input = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) load(f); } });
    /* Turning a little: a slider and the exact number of degrees, kept in
       step, and Reset back to straight. */
    const setFine = (v) => { fine = Math.max(-45, Math.min(45, Math.round(Number(v) || 0))); fineIn.value = String(fine); degIn.value = String(fine); draw(true); };
    const fineIn = el('input', { type: 'range', min: -45, max: 45, step: 1, value: 0, 'aria-label': 'Turn a little', oninput: (e) => setFine(e.target.value) });
    const degIn = el('input.fp-deg', { type: 'number', min: -45, max: 45, step: 1, value: 0, 'aria-label': 'Degrees', onchange: (e) => setFine(e.target.value), oninput: (e) => { if (e.target.value !== '' && e.target.value !== '-') setFine(e.target.value); } });
    const count = el('select', { 'aria-label': 'How many colors' },
      el('option', { value: '0' }, 'Auto — follow the picture'),
      Array.from({ length: 11 }, (_, i) => el('option', { value: String(i + 2) }, `${i + 2} colors`)));
    const preview = el('i.fp-preview');
    const busy = el('div.fp-busy', { hidden: true }, el('span.fp-spin', { 'aria-hidden': 'true' }), el('span', {}, 'Reading the colors…'));
    const addBtn = el('button.btn-primary', { type: 'button', disabled: true, onclick: () => run() }, 'Add Colors');
    const tools = el('div.fp-tools', { hidden: true },
      el('button.btn-sm', { type: 'button', onclick: () => { quarter = (quarter + 3) % 4; draw(true); } }, '⟲ Turn Left'),
      el('button.btn-sm', { type: 'button', onclick: () => { quarter = (quarter + 1) % 4; draw(true); } }, 'Turn Right ⟳'),
      el('div.fp-fine', {}, el('span', {}, 'Turn a little'), fineIn, el('label.fp-degbox', {}, degIn, el('span', {}, '°')),
        el('button.btn-sm', { type: 'button', title: 'Back to straight', onclick: () => setFine(0) }, 'Reset')),
      el('button.btn-sm', { type: 'button', onclick: () => { crop = null; draw(false); } }, 'Whole Picture'),
      el('button.btn-sm', { type: 'button', onclick: () => input.click() }, 'Another Picture'),
      el('label.fp-count', {}, el('span', {}, 'Colors'), count));
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape' && busy.hidden) close(); };   // not while it is reading
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.fp-modal', { role: 'dialog', 'aria-label': 'Make a fade from a picture' },
        el('h3', {}, 'Make a Fade from a Picture'),
        drop, input, wrap, tools,
        el('div.fp-result', {}, el('span', {}, 'Preview'), preview),
        busy,
        el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: close }, 'Cancel'), addBtn)));
    wrap.hidden = true;
    document.body.append(back);
    document.addEventListener('keydown', onKey);

    function load(file) {
      if (!/^image\//.test(file.type)) return toast('That is not a picture.', 'bad');
      const url = URL.createObjectURL(file);
      const i = new Image();
      i.onload = () => { img = i; quarter = 0; fine = 0; fineIn.value = '0'; degIn.value = '0'; crop = null; drop.hidden = true; wrap.hidden = false; tools.hidden = false; addBtn.disabled = false; draw(false); };
      i.onerror = () => toast('That picture could not be opened.', 'bad');
      i.src = url;
    }

    /* The picture, turned, fitted into the stage. */
    function draw(keepCrop) {
      if (!img) return;
      const angle = (quarter * 90 + fine) * Math.PI / 180;
      const sin = Math.abs(Math.sin(angle)), cos = Math.abs(Math.cos(angle));
      const bw = img.width * cos + img.height * sin, bh = img.width * sin + img.height * cos;
      const maxW = Math.min(560, (back.querySelector('.fp-modal').clientWidth || 600) - 40), maxH = 320;
      const s = Math.min(maxW / bw, maxH / bh, 1.5);
      stage.width = Math.max(1, Math.round(bw * s)); stage.height = Math.max(1, Math.round(bh * s));
      const ctx = stage.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, stage.width, stage.height);
      ctx.save(); ctx.translate(stage.width / 2, stage.height / 2); ctx.rotate(angle);
      ctx.drawImage(img, -img.width * s / 2, -img.height * s / 2, img.width * s, img.height * s);
      ctx.restore();
      if (!keepCrop || !crop) crop = { x: 0, y: 0, w: stage.width, h: stage.height };
      crop.x = Math.max(0, Math.min(crop.x, stage.width - 10)); crop.y = Math.max(0, Math.min(crop.y, stage.height - 10));
      crop.w = Math.max(10, Math.min(crop.w, stage.width - crop.x)); crop.h = Math.max(10, Math.min(crop.h, stage.height - crop.y));
      placeBox(); showPreview();
    }
    /* In parts of the picture, not pixels: the picture can be shown smaller
       than it is drawn (a narrow window), and the box must stay exactly on it. */
    const placeBox = () => Object.assign(box.style, { left: `${(crop.x / stage.width) * 100}%`, top: `${(crop.y / stage.height) * 100}%`, width: `${(crop.w / stage.width) * 100}%`, height: `${(crop.h / stage.height) * 100}%` });
    const cropCtx = () => {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(crop.w)); c.height = Math.max(1, Math.round(crop.h));
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(stage, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
      return { ctx: x, w: c.width, h: c.height };
    };
    let previewTimer = null;
    function showPreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => {
        try { const { ctx, w, h } = cropCtx(); const cs = readColors(ctx, w, h, Number(count.value) || 0); preview.style.background = cs.length > 1 ? `linear-gradient(90deg,${cs.join(',')})` : cs[0] || 'transparent'; }
        catch { /* the preview is only a preview */ }
      }, 120);
    }
    count.addEventListener('change', showPreview);

    /* Cropping: drag the box to move it, its corners to size it; drag on the
       picture outside it to draw a new one. */
    let drag = null;
    const at = (e) => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left) * (stage.width / r.width), y: (e.clientY - r.top) * (stage.height / r.height) }; };
    wrap.addEventListener('pointerdown', (e) => {
      if (!img) return;
      e.preventDefault();
      const p = at(e), corner = e.target.dataset && e.target.dataset.corner;
      drag = { corner, start: p, was: { ...crop }, inside: e.target === box || box.contains(e.target), fresh: !corner && e.target !== box };
      if (drag.fresh) { crop = { x: p.x, y: p.y, w: 10, h: 10 }; drag.was = { ...crop }; drag.corner = 'se'; }
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = at(e), dx = p.x - drag.start.x, dy = p.y - drag.start.y, w = drag.was;
      const W = stage.width, H = stage.height;
      if (!drag.corner) { crop.x = Math.max(0, Math.min(W - w.w, w.x + dx)); crop.y = Math.max(0, Math.min(H - w.h, w.y + dy)); }
      else {
        let x1 = w.x, y1 = w.y, x2 = w.x + w.w, y2 = w.y + w.h;
        const c = drag.corner;
        if (c.includes('w')) x1 = w.x + dx; else if (c.includes('e')) x2 = w.x + w.w + dx;
        if (c.includes('n')) y1 = w.y + dy; else if (c.includes('s')) y2 = w.y + w.h + dy;
        if (drag.fresh) { x2 = p.x; y2 = p.y; x1 = drag.start.x; y1 = drag.start.y; }
        const lx = Math.max(0, Math.min(x1, x2)), ly = Math.max(0, Math.min(y1, y2)), hx = Math.min(W, Math.max(x1, x2)), hy = Math.min(H, Math.max(y1, y2));
        crop = { x: lx, y: ly, w: Math.max(10, hx - lx), h: Math.max(10, hy - ly) };
      }
      placeBox();
    });
    const end = () => { if (drag) { drag = null; showPreview(); } };
    wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);

    function run() {
      if (!img) return;
      busy.hidden = false; addBtn.disabled = true;
      setTimeout(() => {
        let colors = [];
        try { const { ctx, w, h } = cropCtx(); colors = readColors(ctx, w, h, Number(count.value) || 0); } catch (err) { toast(`The picture could not be read: ${err.message}`, 'bad'); }
        busy.hidden = true; addBtn.disabled = false;
        if (colors.length < 2) colors = colors.length ? [colors[0], colors[0]] : [];
        if (!colors.length) return toast('No colors found in that part of the picture.', 'bad');
        close(); onColors(colors);
      }, 450);
    }
  }

  window.FadePicker = { open, readColors };
})();
