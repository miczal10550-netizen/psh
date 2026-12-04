/* ---------------------------------------------------------------------------
   One chat log and one message box, used three times: the support page, the
   staff inbox, and the staff chat. Messages from the same person a few
   minutes apart sit together under one name, and a line marks each new day.

   A message is { id, author, body, createdAt, side, tag, note, edited,
   reply: { author, body, gone, onClick }, actions: [{ label, onClick, danger }],
   files: [{ name, size, url, image }] }:
     side  'me' | 'them'   which edge it sits on (bubbles only)
     tag   small label after the name -- "staff", a role name
     note  true for a staff-only note inside a ticket
--------------------------------------------------------------------------- */

const Thread = {
  /* Draw `messages` into `host`. If the reader was at the bottom, keep them
     there; if they had scrolled up to read, leave them where they are. */
  render(host, messages, { flat = false, empty = 'No messages yet.', format = null } = {}) {
    const stuck = host.scrollHeight - host.scrollTop - host.clientHeight < 60 || !host.dataset.drawn;
    host.dataset.drawn = '1';
    host.classList.toggle('flat', flat);

    if (!messages.length) { fill(host, el('div.empty', { text: empty })); return; }

    const kids = [];
    let lastDay = null, last = null;
    for (const m of messages) {
      const day = new Date(m.createdAt).toDateString();
      if (day !== lastDay) { kids.push(el('div.chatday', {}, el('span', { text: dayLabel(m.createdAt) }))); lastDay = day; last = null; }

      // A reply always starts a new block, so the line it answers has somewhere to sit.
      const joined = last && !m.reply && last.author === m.author && last.side === m.side && !!last.note === !!m.note
        && new Date(m.createdAt) - new Date(last.createdAt) < 5 * 60000;

      kids.push(el(`div.chatmsg.${m.side || 'them'}${m.note ? '.note' : ''}${joined ? '.joined' : ''}${m.pinged ? '.pinged' : ''}`, { dataset: { id: m.id } },
        m.reply ? el(`${m.reply.onClick ? 'button' : 'div'}.replyto`, { type: m.reply.onClick ? 'button' : null, onclick: m.reply.onClick || null, title: m.reply.onClick ? 'Go to that message' : null },
          m.reply.gone
            ? el('i', {}, 'Replying to a message that was deleted')
            : [el('span', {}, 'Replying to '), el('b', { text: m.reply.author }), el('span.q', {}, format ? format(m.reply.body) : m.reply.body)]) : null,
        joined ? null : el('div.meta', {},
          // A name takes its role color where the caller knows it.
          /* A member of staff on a ticket: their picture and name open a card with their roles. */
          m.profile ? el('button.th-who', { type: 'button', title: `${m.author} — see their roles`, onclick: () => Thread.person(m.profile) },
            avatarNode(m.author, m.color || '', m.profile.avatar || null, 'sm'), m.color ? roleName(m.author, m.color) : el('b', { text: m.author }))
          : m.color ? roleName(m.author, m.color) : el('b', { text: m.author }),
          // A staff role is written in that role's own color.
          // On a ticket the five answering capacities are lit (m.tagGlow says which); see Thread.glow.
          m.tag ? el(m.tagColor ? `span.role.rc.rolecolor${Thread.glow(m.tagGlow, m.tagKey)}` : 'span.role', { text: m.tag, style: m.tagColor ? RoleColor.style(m.tagColor) : null }) : null,
          el('span.when', { text: timeOnly(m.createdAt), title: new Date(m.createdAt).toLocaleString() }),
        ),
        el('div.bubble', {},
          // `format` turns a body into nodes (pings, links); plain text otherwise.
          el('span.text', {}, format ? format(m.body) : m.body, m.edited ? el('small.edited', { title: `Edited ${new Date(m.edited).toLocaleString()}` }, ' (edited)') : null),
          m.files && m.files.length ? el('span.chatfiles', {}, m.files.map((f) => (f.image
            ? el('a.chatimg', { href: f.url, target: '_blank', rel: 'noopener', title: `${f.name} — open full size` }, el('img', { src: f.url, alt: f.name, loading: 'lazy' }))
            : el('a.chatfile', { href: f.url, download: f.name, title: 'Download' }, el('b', { text: f.name }), el('small', { text: Thread.size(f.size) }))))) : null,
          m.actions && m.actions.length
            ? el('span.chatacts', {}, m.actions.map((a) => el(`button.chatact${a.danger ? '.danger' : ''}`, { type: 'button', onclick: (e) => a.onClick(m, e.target) }, a.label)))
            : null,
        ),
      ));
      last = m;
    }
    fill(host, kids);
    if (stuck) host.scrollTop = host.scrollHeight;
  },

  /* The classes for a lit tag: '.neon.g-support' and so on. `kind` is what
     the server calls the capacity (owner, head-admin, admin, jr-admin,
     support); an older server only says when the heading is the Owner's. */
  glow(kind, key) {
    const k = kind || (key === 'owner' ? 'owner' : '');
    return /^(owner|head-admin|admin|jr-admin|support)$/.test(k) ? `.neon.g-${k}` : '';
  },

  /* The card for one member of staff, opened from their name on a ticket. */
  person(p) {
    document.querySelectorAll('.th-person-back').forEach((n) => n.remove());
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const here = { online: 'Online now', idle: 'Idle', dnd: 'Do Not Disturb', offline: 'Offline' }[p.presence] || '';
    const back = el('div.modal-back.th-person-back', { onclick: (e) => { if (e.target === back) close(); } },
      el('div.modal.th-person', { role: 'dialog', 'aria-label': p.name },
        el('button.pf-x', { type: 'button', 'aria-label': 'Close', onclick: close }, '×'),
        el('div.thp-top', {},
          avatarNode(p.name, p.color || '', p.avatar || null, 'lg'),
          el('div', {},
            el('h3', {}, roleName(p.name, p.color || '', 'span')),
            p.tag ? el(`span.role.rc.rolecolor${Thread.glow(p.badge, '')}`, { style: RoleColor.style(p.color || ''), text: p.tag }) : null,
            here ? el('p.thp-here', {}, el(`i.presdot.${p.presence}`), here) : null)),
        p.statusLine ? el('p.thp-status', { text: p.statusLine }) : null,
        el('h4', {}, 'Roles'),
        (p.roles || []).length ? el('div.thp-roles', {}, p.roles.map((r) => el('span.thp-role', { style: RoleColor.style(r.color) }, el('i'), r.name))) : el('p.thp-none', {}, 'No roles'),
        p.about ? [el('h4', {}, 'About'), el('p.thp-about', { text: p.about })] : null,
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: close }, 'Close'))));
    document.body.append(back);
    document.addEventListener('keydown', onKey);
  },

  size(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  },

  EMOJI: '😀 😂 🙂 😉 😅 😎 🤔 😮 😢 😡 👍 👎 👏 🙏 👀 💪 ✅ ❌ ❗ ❓ 🎉 🔥 ⭐ ❤️ 🔔 ⏰ 📅 📌 📎 📝 🍕 🚌 🏫 📚 💡 ⚠️'.split(' '),

  /* The box you type in. Enter sends, Shift+Enter makes a new line. `onSend`
     gets the text and should throw to keep what was typed.

     `attach: { upload(file) -> { id, name, size }, max, maxBytes }` adds an
     Attach button; files can also be pasted or dropped on the box. They are
     uploaded straight away and `onSend(text, files)` gets the finished ones.
     `emoji: true` adds a small picker. */
  /* ----- :name: for an emoji -----
     The short names people already know from other chat apps, then every
     emoji by its own name with underscores ("loudly_crying_face"). */
  EMOJI_SHORT: { sob: '😭', joy: '😂', rofl: '🤣', skull: '💀', fire: '🔥', heart: '❤️', thumbsup: '👍', '+1': '👍', thumbsdown: '👎', '-1': '👎', pray: '🙏', eyes: '👀',
    smile: '😄', grin: '😁', grinning: '😀', laughing: '😆', sweat_smile: '😅', wink: '😉', blush: '😊', slight_smile: '🙂', upside_down: '🙃', heart_eyes: '😍', kiss: '😘',
    thinking: '🤔', neutral: '😐', expressionless: '😑', unamused: '😒', rolling_eyes: '🙄', smirk: '😏', cry: '😢', pleading: '🥺', angry: '😠', rage: '😡', scream: '😱',
    sunglasses: '😎', cool: '😎', nerd: '🤓', sleeping: '😴', yawn: '🥱', sick: '🤒', party: '🥳', clown: '🤡', ghost: '👻', poop: '💩', salute: '🫡', melting: '🫠',
    shrug: '🤷', facepalm: '🤦', clap: '👏', wave: '👋', ok_hand: '👌', muscle: '💪', point_up: '☝️', point_right: '👉', point_left: '👈', point_down: '👇', handshake: '🤝',
    tada: '🎉', sparkles: '✨', star: '⭐', 100: '💯', check: '✅', x: '❌', warning: '⚠️', question: '❓', exclamation: '❗', rocket: '🚀', bell: '🔔', book: '📖', pencil: '✏️',
    broken_heart: '💔', purple_heart: '💜', blue_heart: '💙', green_heart: '💚', yellow_heart: '💛', black_heart: '🖤', white_heart: '🤍', sweat: '😓', flushed: '😳', zzz: '💤',
    sus: '🤨', mindblown: '🤯', hug: '🤗', shh: '🤫', money: '🤑', cold: '🥶', hot: '🥵', dizzy: '😵', lol: '😂', crying: '😭', thumbs_up: '👍', thumbs_down: '👎' },
  emojiList() {
    if (this._emoji) return this._emoji;
    const out = Object.entries(this.EMOJI_SHORT).map(([code, e]) => ({ code, e }));
    const seen = new Set(out.map((x) => x.code));
    for (const g of window.EMOJI_DATA || []) for (const row of g.e || []) {
      const [e, name] = String(row).split('|');
      const code = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      if (code && !seen.has(code)) { seen.add(code); out.push({ code, e }); }
    }
    this._emoji = out;
    return out;
  },
  emojiOf(code) { const hit = this.emojiList().find((x) => x.code === code); return hit ? hit.e : null; },
  /* Names that start with what was typed first, then names that contain it. */
  emojiFind(q) {
    const all = this.emojiList();
    const first = all.filter((x) => x.code.startsWith(q)), rest = all.filter((x) => !x.code.startsWith(q) && x.code.includes(q));
    return first.concat(rest).slice(0, 8);
  },

  composer({ placeholder, sendLabel = 'Send', onSend, tools = [], suggest = null, commands = null, attach = null, emoji = false, format = false, draft = null }) {
    const box = el('textarea', { rows: '1', maxlength: 4000, placeholder, 'aria-label': placeholder });
    /* `draft`: a key the half-written message is kept under in this browser, so
       a refresh, another page or closing the site does not lose it. */
    if (draft) {
      box.value = Store.get(draft, '') || '';
      box.addEventListener('input', () => { if (box.value) Store.set(draft, box.value); else Store.del(draft); });
      if (box.value) setTimeout(() => box.dispatchEvent(new Event('input')), 0);
    }
    const button = el('button.btn-primary', { type: 'submit' }, sendLabel);
    /* The box grows with what is typed, up to a point; only past that point
       does it get a scroll bar of its own. */
    let lastLen = 0;
    const grow = () => {
      /* Measuring makes the browser lay the page out again, so it is skipped
         while text is only being added and still fits. */
      const len = box.value.length, longer = len >= lastLen; lastLen = len;
      if (longer && box.scrollHeight <= box.clientHeight + 2 && box.style.height) return;
      box.style.height = 'auto';
      box.style.overflowY = box.scrollHeight > 180 ? 'auto' : 'hidden';
      box.style.height = `${Math.min(box.scrollHeight + 2, 180)}px`;
    };

    /* ---- attachments ---- */
    let pending = [];   // { name, size, state: 'up' | 'ok', file: {id,...} }
    const tray = el('div.attachtray', { hidden: true });
    const paintTray = () => {
      tray.hidden = !pending.length;
      /* While a file goes up: a circle filling with how much has gone, and
         about how long is left. Send waits until every file is up. */
      const ring = (p) => {
        const r = 9, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, p.frac || 0));
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'up-ring'); svg.setAttribute('aria-hidden', 'true');
        svg.innerHTML = `<circle cx="12" cy="12" r="${r}" class="up-track"/><circle cx="12" cy="12" r="${r}" class="up-fill" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - f)}" transform="rotate(-90 12 12)"/>`;
        return svg;
      };
      const left = (p) => (p.eta === null || p.eta === undefined ? 'starting…' : p.frac >= 1 ? 'finishing…' : p.eta < 1 ? 'less than a second' : p.eta < 60 ? `${Math.ceil(p.eta)} s left` : `${Math.ceil(p.eta / 60)} min left`);
      fill(tray, pending.map((p) => el(`span.attachchip${p.state === 'up' ? '.up' : ''}`, { title: p.state === 'up' ? `${Math.round((p.frac || 0) * 100)}% uploaded` : '' },
        p.state === 'up' ? ring(p) : null,
        el('b', { text: p.name }),
        el('small', { text: p.state === 'up' ? `${Math.round((p.frac || 0) * 100)}% · ${left(p)}` : Thread.size(p.size) }),
        el('button', { type: 'button', title: 'Remove this file', 'aria-label': `Remove ${p.name}`, onclick: () => { pending = pending.filter((x) => x !== p); paintTray(); } }, 'Remove'))));
      button.disabled = busy || pending.some((p) => p.state === 'up');
    };
    const addFiles = (list) => {
      if (!attach) return;
      for (const file of Array.from(list || [])) {
        if (pending.length >= attach.max) { toast(`At most ${attach.max} files on one message.`, 'bad'); break; }
        if (file.size > attach.maxBytes) { toast(`${file.name} is bigger than ${Thread.size(attach.maxBytes)}.`, 'bad'); continue; }
        if (!file.size) { toast(`${file.name} is empty.`, 'bad'); continue; }
        const p = { name: file.name || 'pasted file', size: file.size, state: 'up', file: null, frac: 0, eta: null };
        pending.push(p);
        let drawn = 0;
        attach.upload(file, (frac, eta) => { p.frac = frac; p.eta = eta; if (Date.now() - drawn > 120 || frac >= 1) { drawn = Date.now(); paintTray(); } }).then((done) => { p.file = done; p.state = 'ok'; }, (err) => { pending = pending.filter((x) => x !== p); toast(`${p.name}: ${err.message}`, 'bad'); })
          .then(() => { if (pending.includes(p) || !p.file) paintTray(); });
      }
      paintTray();
    };
    const picker = el('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
    /* With files or emoji the box is one bar: a plus on the left to attach,
       the text in the middle with the emoji button at its end, Send on the
       right. Without them it is the plain box with a Send button under it. */
    const bar = !!(attach || emoji);
    /* The plus opens a list, and the list fits the device: a phone gets its
       camera and photo library, a computer gets "paste what I copied". The
       page can add its own lines with `attach.more`. */
    const photoPicker = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
    const cameraPicker = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
    const pasteClipboard = async () => {
      try {
        const files = [];
        for (const item of await navigator.clipboard.read()) {
          for (const type of item.types) {
            if (type.startsWith('image/')) files.push(new File([await item.getType(type)], `pasted.${type.split('/')[1] || 'png'}`, { type }));
          }
        }
        if (files.length) return addFiles(files);
        const text = await navigator.clipboard.readText();
        if (!text) return toast('There is nothing on the clipboard to paste.', '');
        box.value = `${box.value}${text}`.slice(0, 4000); grow(); box.focus();
      } catch { toast('Your browser did not allow that. Click in the message box and press Ctrl+V instead.', 'bad'); }
    };
    const plusItems = () => {
      const touch = isTouch();   // a real phone or tablet, not just a narrow window
      const extra = (attach && attach.more ? attach.more(box) : []) || [];
      return touch
        ? [{ label: 'Take a photo', onClick: () => cameraPicker.click() },
           { label: 'Photo library', onClick: () => photoPicker.click() },
           { label: 'Choose a file', onClick: () => picker.click() },
           'sep', ...extra]
        : [{ label: 'Upload a file', hint: `up to ${Thread.size(attach.maxBytes)}`, onClick: () => picker.click() },
           { label: 'Upload a picture', onClick: () => photoPicker.click() },
           navigator.clipboard && navigator.clipboard.read ? { label: 'Paste from clipboard', hint: 'a copied picture or text', onClick: pasteClipboard } : null,
           'sep', ...extra];
    };
    const plus = attach ? el('button.cb-icon.cb-plus', { type: 'button', title: 'Add to your message', 'aria-label': 'Add to your message', 'aria-haspopup': 'menu',
      onclick: (e) => Menu.open(e.currentTarget, plusItems(), { title: 'Add to your message' }) }, Icon('plus')) : null;
    let emojiBtn = null;

    /* ---- emoji ---- */
    const emojiMenu = el('div.emojimenu', { hidden: true });
    if (emoji) {
      fill(emojiMenu, Thread.EMOJI.map((ch) => el('button', { type: 'button', 'aria-label': ch, onclick: () => {
        const at = box.selectionStart == null ? box.value.length : box.selectionStart;
        box.value = `${box.value.slice(0, at)}${ch}${box.value.slice(box.selectionEnd == null ? at : box.selectionEnd)}`;
        box.setSelectionRange(at + ch.length, at + ch.length);
        emojiMenu.hidden = true; grow(); box.focus();
      } }, ch)));
      const insert = (ch) => {
        const at = box.selectionStart == null ? box.value.length : box.selectionStart;
        box.value = `${box.value.slice(0, at)}${ch}${box.value.slice(box.selectionEnd == null ? at : box.selectionEnd)}`;
        box.setSelectionRange(at + ch.length, at + ch.length);
        grow(); box.focus();
      };
      // The full picker where the page loaded it; the short built-in grid otherwise.
      emojiBtn = el('button.cb-icon.cb-emoji', { type: 'button', title: 'Emoji', 'aria-label': 'Emoji', 'aria-haspopup': 'true', onclick: (e) => {
        if (window.EmojiPicker && window.EMOJI_DATA) window.EmojiPicker.open(e.currentTarget, insert);
        else emojiMenu.hidden = !emojiMenu.hidden;
      } }, Icon('smile'));
      emojiMenu.dataset.emojigrid = '1';   // closed on a click elsewhere by the one listener at the end of this file
    }

    /* ---- formatting ----
       A row of small buttons over the box. Each one puts its marks round
       whatever is selected (or round a placeholder word, left selected so
       typing replaces it). @ and # type the sign and open the suggestions. */
    const changed = () => { grow(); box.focus(); box.dispatchEvent(new Event('input')); };
    const wrap = (mark, word = 'text') => {
      const s = box.selectionStart, e = box.selectionEnd, inner = box.value.slice(s, e) || word;
      box.value = `${box.value.slice(0, s)}${mark}${inner}${mark}${box.value.slice(e)}`.slice(0, 4000);
      box.setSelectionRange(s + mark.length, s + mark.length + inner.length);
      changed();
    };
    const startLine = (mark) => {
      const s = box.selectionStart, from = box.value.lastIndexOf('\n', s - 1) + 1;
      box.value = `${box.value.slice(0, from)}${mark}${box.value.slice(from)}`.slice(0, 4000);
      box.setSelectionRange(s + mark.length, s + mark.length);
      changed();
    };
    const typeSign = (sign) => {
      const s = box.selectionStart, gap = s && !/\s/.test(box.value[s - 1]) ? ' ' : '';
      box.value = `${box.value.slice(0, s)}${gap}${sign}${box.value.slice(box.selectionEnd)}`.slice(0, 4000);
      box.setSelectionRange(s + gap.length + 1, s + gap.length + 1);
      changed();
    };
    /* Every button in the row is a plain word in the one font, so the row
       reads as a row of buttons. It is put away until "Aa" is pressed, and
       stays how it was left on this device. */
    const fmt = (label, title, run) => el('button.cb-fmt', { type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: run }, label);
    const fmtBar = format ? el('div.cb-format', { role: 'toolbar', 'aria-label': 'Formatting', hidden: Store.get('bell.chat.format', '') !== '1' },
      fmt('Bold', 'Bold (Ctrl+B)', () => wrap('**')),
      fmt('Italic', 'Italic (Ctrl+I)', () => wrap('*')),
      fmt('Strike', 'Strikethrough', () => wrap('~~')),
      fmt('Code', 'Code', () => wrap('`', 'code')),
      fmt('Spoiler', 'Hidden until it is clicked', () => wrap('||', 'spoiler')),
      fmt('Quote', 'Quote this line', () => startLine('> ')),
      suggest ? el('i.cb-fmt-sep', { 'aria-hidden': 'true' }) : null,
      suggest ? fmt('Mention', 'Mention a person or a role (@)', () => typeSign('@')) : null,
      suggest ? fmt('Link Chat', 'Link another chat (#)', () => typeSign('#')) : null) : null;
    const fmtBtn = format ? el('button.cb-icon.cb-aa', { type: 'button', title: 'Formatting', 'aria-label': 'Show or hide the formatting buttons', 'aria-pressed': fmtBar.hidden ? 'false' : 'true', onclick: (e) => {
      fmtBar.hidden = !fmtBar.hidden;
      e.currentTarget.setAttribute('aria-pressed', fmtBar.hidden ? 'false' : 'true');
      Store.set('bell.chat.format', fmtBar.hidden ? '' : '1');
      box.focus();
    } }, 'Aa') : null;
    if (format) box.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); wrap('**'); } else if (k === 'i') { e.preventDefault(); wrap('*'); }
    });

    if (bar) { button.className = 'cb-icon cb-send'; button.title = sendLabel; button.setAttribute('aria-label', sendLabel); fill(button, Icon('send')); }
    const form = bar
      ? el('form.chatbox.chatbox-bar', {}, emojiMenu, tray, fmtBar,
          el('div.cb-row', {}, plus, picker, attach ? photoPicker : null, attach ? cameraPicker : null, el('div.cb-field', {}, box, fmtBtn, emojiBtn), button),
          tools.length ? el('div.chatbox-foot', {}, ...tools) : null)
      : el('form.chatbox', {}, emojiMenu, tray, box, el('div.chatbox-foot', {}, ...tools, el('span.spacer'), button));
    let busy = false;
    const send = async () => {
      const text = box.value.trim();
      const ready = pending.filter((p) => p.state === 'ok');
      if (busy || pending.some((p) => p.state === 'up') || (!text && !ready.length)) return;
      busy = true; button.disabled = true;
      try { await onSend(text, ready.map((p) => p.file)); box.value = ''; if (draft) Store.del(draft); pending = pending.filter((p) => !ready.includes(p)); grow(); }
      catch (err) { toast(err.message, 'bad'); }
      finally { busy = false; paintTray(); box.focus(); }
    };
    if (attach) {
      box.addEventListener('paste', (e) => {
        const files = e.clipboardData && e.clipboardData.files;
        if (files && files.length) { e.preventDefault(); addFiles(files); }
      });
      form.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); form.classList.add('dropping'); } });
      form.addEventListener('dragleave', () => form.classList.remove('dropping'));
      form.addEventListener('drop', (e) => { form.classList.remove('dropping'); if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });
    }
    form.addFiles = addFiles;
    form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    box.addEventListener('input', grow);

    /* Suggestions while typing @ or #. `suggest(sign, query)` returns
       [{ label, sub, insert }]; picking one swaps the half-typed word for
       `insert`. Up/Down move, Enter or Tab picks, Escape closes. */
    const menu = el('div.suggest', { hidden: true, role: 'listbox' });
    let picks = [], at = 0, wordStart = -1;
    const closeMenu = () => { menu.hidden = true; picks = []; };
    const paintMenu = () => fill(menu, picks.map((p, i) =>
      el('button', { type: 'button', role: 'option', 'aria-selected': i === at ? 'true' : 'false',
                     onpointerdown: (e) => { e.preventDefault(); choose(i); },
                     onmousedown: (e) => e.preventDefault() },
        el('b', { text: p.label }), p.sub ? el('small', { text: p.sub }) : null)));
    const choose = (i) => {
      const p = picks[i];
      if (!p) return;
      const caret = box.selectionStart;
      box.value = `${box.value.slice(0, wordStart)}${p.insert} ${box.value.slice(caret)}`;
      const pos = wordStart + p.insert.length + 1;
      box.setSelectionRange(pos, pos);
      closeMenu(); grow(); box.focus();
    };
    const lookup = () => {
      const before = box.value.slice(0, box.selectionStart);
      /* "/" at the very start: the commands that fit what is typed so far. */
      const cm = commands ? /^\/([a-z]*)$/i.exec(before) : null;
      if (cm) {
        const q = cm[1].toLowerCase();
        picks = commands().filter((c) => c.name.startsWith(q)).map((c) => ({ label: c.usage, sub: c.what, insert: `/${c.name}` })).slice(0, 10);
        if (!picks.length) return closeMenu();
        wordStart = 0; at = 0; menu.hidden = false; paintMenu();
        return;
      }
      /* ":so" offers the emoji whose names fit; picking one puts the emoji itself in. */
      const em = emoji ? /(^|[\s(\[{>])(:)([a-z0-9_+-]{2,30})$/i.exec(before) : null;
      if (em) {
        picks = Thread.emojiFind(em[3].toLowerCase()).map((x) => ({ label: `${x.e}  :${x.code}:`, sub: '', insert: x.e }));
        if (picks.length) { wordStart = before.length - em[3].length - 1; at = 0; menu.hidden = false; paintMenu(); return; }
      }
      if (!suggest) return closeMenu();
      const m = /(^|[\s(\[{>,;:])([@#])([^\n@#]{0,40})$/.exec(before);
      if (!m) return closeMenu();
      picks = suggest(m[2], m[3].toLowerCase()).slice(0, 8);
      if (!picks.length) return closeMenu();
      wordStart = before.length - m[3].length - 1;
      at = 0; menu.hidden = false; paintMenu();
    };
    /* A whole ":name:" turns into its emoji the moment the second colon is typed. */
    const swapCode = () => {
      const caret = box.selectionStart, before = box.value.slice(0, caret);
      const m = /(^|[\s(\[{>])(:([a-z0-9_+-]{1,30}):)$/i.exec(before);
      const hit = m ? Thread.emojiOf(m[3].toLowerCase()) : null;
      if (!hit) return;
      const start = before.length - m[2].length;
      box.value = `${box.value.slice(0, start)}${hit}${box.value.slice(caret)}`;
      box.setSelectionRange(start + hit.length, start + hit.length);
    };
    if (emoji) box.addEventListener('input', swapCode);
    if (suggest || commands || emoji) {
      form.prepend(menu);
      box.addEventListener('input', lookup);
      box.addEventListener('click', lookup);
      box.addEventListener('blur', () => setTimeout(closeMenu, 120));
    }

    box.addEventListener('keydown', (e) => {
      if (!menu.hidden && picks.length) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : picks.length - 1)) % picks.length; return paintMenu(); }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return choose(at); }
        if (e.key === 'Escape') { e.preventDefault(); return closeMenu(); }
      }
      /* On a phone the Return key makes a new line, as it does in every chat
         app, and the Send button sends. With a real keyboard, Enter sends. */
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isTouch()) { e.preventDefault(); send(); }
    });
    form.focusBox = () => box.focus();
    return form;
  },
};

window.Thread = Thread;

/* One listener for the whole page closes any open emoji grid on a click
   outside its message box. (It used to be one listener per message box,
   never removed: every chat ever opened stayed in memory, and a console left
   open for hours got slower and slower.) */
document.addEventListener('click', (e) => {
  document.querySelectorAll('[data-emojigrid]:not([hidden])').forEach((m) => { const form = m.closest('form'); if (!form || !form.contains(e.target)) m.hidden = true; });
});
