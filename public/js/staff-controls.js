/* The staff console's buttons say what they do with a small picture as well as
   a word: a plus on "Add staff", a bin on "Delete", a pencil on "Edit".

   The picture is chosen from the button's own wording, in the one table
   below. So every section shows the same picture for the same action, and a
   button written tomorrow gets its picture without anything more being done.

   Only ordinary buttons are touched: one in a section or a dialog whose
   classes are just the plain button styles. A tab, a row you press, a round
   call button and anything that already has a picture of its own are left
   exactly as they are. The picture is decoration (hidden from a screen
   reader); the wording is still the button's name. */
(() => {
  if (!document.body || !document.body.classList.contains('console-body') || typeof Icon !== 'function') return;

  /* What the wording starts with -> the picture. The first line that fits wins,
     so the particular ones come before the general ones. */
  const RULES = [
    [/^(change|new|set a) password\b|^(open )?permissions\b/, 'key'],
    [/^check notifications\b/, 'bell'],
    [/^my profile$/, 'user'],
    [/^(copy|duplicate)\b/, 'copy'],
    [/^(add|new|create|invite|make staff|give a person)\b/, 'plus'],
    [/^(save|apply|update|updated|done|accept|approve|allow(?! bans)|confirm|got it|i understand|dealt with|let in|let everybody in|mark as found|put on the board|close ticket)\b/, 'tick'],
    [/^(delete|remove|take off the board|clear)\b/, 'trash'],
    [/^(decline|deny|dismiss|reject|end now|don.t allow)\b/, 'x'],
    [/^(edit|rename|change|replace)\b/, 'pencil'],
    [/^(download|export|install|get the newest|set up: get)\b/, 'download'],
    [/^(upload|import|bring in|choose picture|insert picture|another picture)\b/, 'upload'],
    [/^(refresh|reload|restart|reopen|try again|retry)\b/, 'refresh'],
    [/^(reset|undo|back to normal|use the usual|same as computer)\b/, 'undo'],
    [/^strike$/, 'flag'],
    [/^(ban|suspend|block)\b/, 'ban'],
    [/^(unban|lift|unlock|allow bans again)\b/, 'unlock'],
    [/^(lock|close poll)\b/, 'lock'],
    [/^(switch (off|on|back on)|stop the server|disable|enable)\b|^turn .+ (off|on)$/, 'power'],
    [/^(sign everyone out|sign out|log out)\b|^leave$/, 'logout'],
    [/^(show|preview|view|see)\b/, 'eye'],
    [/^hide\b/, 'eyeoff'],
    [/^(send|post)\b|^ask$/, 'send'],
    [/^(find|search)\b/, 'search'],
    [/^history$/, 'clock'],
    [/^(settings|group settings|members & settings|manage)\b/, 'gear'],
    [/^start meeting$/, 'camera'],
    [/^(call|test call)\b/, 'callup'],
    [/^(message|open in chat)\b/, 'chat'],
    [/^open$|^go to\b/, 'link'],
    [/^(up|move up|higher)$/, 'chevup'],
    [/^(down|move down|lower)$/, 'down'],
    [/^back$/, 'back'],
    [/^mute\b/, 'micoff'],
    [/^cameras off$/, 'camoff'],
    [/^today$/, 'calendar'],
    [/^how to\b/, 'help'],
  ];
  /* A button that was only a typed mark becomes the drawn one, with a name to be read out. */
  const MARKS = { '×': ['x', 'Close'], '✕': ['x', 'Close'], '↑': ['chevup', 'Move up'], '↓': ['down', 'Move down'], '←': ['back', 'Move left'], '→': ['chevron', 'Move right'] };

  const PLAIN = ['btn', 'btn-sm', 'btn-primary', 'btn-quiet', 'btn-danger'];
  /* Rows of choices, menus and the call screen have buttons with a look and a meaning of their own. */
  const NOT_IN = '.seg, .chiprow, .pm-seg, .ctxmenu, .sidenav, .vw-tabs, .nt-tabs, .vw-ranges, .rangebar, .chatbox, .cb-format, .emojipicker, .vc-call, [role="tablist"], [role="menu"]';

  function ordinary(b) {
    if (b.classList.length && !PLAIN.some((c) => b.classList.contains(c))) return false;
    if (b.hasAttribute('aria-selected') || b.hasAttribute('aria-pressed') || b.hasAttribute('aria-checked') || b.getAttribute('role') === 'tab') return false;
    if (!b.closest('#view, .modal')) return false;
    return !b.closest(NOT_IN);
  }

  const mine = (n) => n.nodeType === 1 && n.localName === 'svg' && n.classList.contains('bi');

  /* The button's words, or null when it holds something of its own (then it is not ours to touch). */
  function wording(b) {
    let text = '';
    for (const n of b.childNodes) {
      if (n.nodeType === 3) text += n.nodeValue;
      else if (!mine(n)) return null;
    }
    return text.replace(/\s+/g, ' ').trim();
  }

  function pick(said) {
    const low = said.toLowerCase();
    for (const [re, name] of RULES) if (re.test(low)) return name;
    return '';
  }

  function dress(b) {
    if (!ordinary(b)) return;
    const said = wording(b);
    if (said === null) return;
    const had = Array.from(b.childNodes).find(mine) || null;
    /* Already done, and the words have not changed since. */
    if (had && b.firstChild === had && said === b._biSaid) return;
    if (!had && !said) return;

    let name = '', shown = said, alone = false;
    if (MARKS[said]) { name = MARKS[said][0]; shown = ''; alone = true; }
    else if (/^\+\s+\S/.test(said)) { name = 'plus'; shown = said.replace(/^\+\s+/, ''); }
    else name = pick(said);

    if (had) had.remove();
    if (!name) { b._biSaid = undefined; b.removeAttribute('data-bi'); return; }

    if (shown !== said) {
      for (const n of Array.from(b.childNodes)) if (n.nodeType === 3) n.remove();
      if (shown) b.append(document.createTextNode(shown));
    }
    const svg = Icon(name);
    svg.classList.add('bi');
    b.insertBefore(svg, b.firstChild);
    b.dataset.bi = alone ? 'only' : name;
    if (alone && !b.getAttribute('aria-label') && !b.title) b.setAttribute('aria-label', MARKS[said][1]);
    b._biSaid = shown;
  }

  const look = (node) => {
    if (node.nodeType !== 1) return;
    if (node.localName === 'button') dress(node);
    else if (node.firstElementChild) node.querySelectorAll('button').forEach(dress);
  };

  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') {
        const b = m.target.parentElement && m.target.parentElement.closest('button');
        if (b) dress(b);
        continue;
      }
      if (m.target.nodeType === 1 && m.target.localName === 'button') dress(m.target);   // its words were put in again
      for (const n of m.addedNodes) look(n);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });

  document.querySelectorAll('#view button, .modal button').forEach(dress);
})();
