/* A call rings on every page of the site, not only in the Staff console.

   The console has its own ringing (staff-vc.js). Everywhere else -- the
   countdown, the schedule, the planner... -- this small piece does it for
   anybody who can use voice chat: it asks whether somebody is calling, shows
   the same ringing screen (a phone: full screen with swipe to answer; a
   computer: a quiet card), rings and vibrates, and on Answer goes to the
   console and joins the call there. Decline says no without leaving the page.
   common.js loads it once it knows who is signed in. */
(() => {
  if (window.__callRing || /^\/staff(\/|$)/.test(location.pathname)) return;
  window.__callRing = true;
  document.head.append(el('link', { rel: 'stylesheet', href: '/css/callring.css' }));
  const RING_MS = 45e3;
  const phone = () => window.matchMedia('(max-width: 780px)').matches || (window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(pointer: fine)').matches);
  const dismissed = new Set();
  let ringing = null, ringAudio = null;

  /* The ring: a two-tone every 2 seconds where the browser lets a page play sound, and a vibration with it. */
  function ringtone() {
    let ctx = null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) { ringAudio = ringAudio || new AC(); ctx = ringAudio; if (ctx.state === 'suspended') ctx.resume().catch(() => {}); }
    } catch { ctx = null; }
    let alive = true;
    const burst = () => {
      if (!alive) return;
      try { if (navigator.vibrate) navigator.vibrate([800, 250, 700]); } catch { /* not here */ }
      if (!ctx) return;
      try {
        const t0 = ctx.currentTime;
        for (const start of [0, 0.45]) {
          const g = ctx.createGain(); g.gain.setValueAtTime(0, t0 + start); g.gain.linearRampToValueAtTime(0.18, t0 + start + 0.02); g.gain.setValueAtTime(0.18, t0 + start + 0.35); g.gain.linearRampToValueAtTime(0, t0 + start + 0.4);
          for (const f of [440, 480]) { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(g); o.start(t0 + start); o.stop(t0 + start + 0.42); }
          g.connect(ctx.destination);
        }
      } catch { /* no sound here */ }
    };
    burst(); const timer = setInterval(burst, 2000);
    return () => { alive = false; clearInterval(timer); try { if (navigator.vibrate) navigator.vibrate(0); } catch { /* fine */ } };
  }
  function closeCallNotes() {
    if (document.hidden || !navigator.serviceWorker || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    navigator.serviceWorker.ready.then((reg) => reg.getNotifications()).then((list) => list.filter((n) => n.data && n.data.kind === 'call').forEach((n) => n.close())).catch(() => {});
  }
  function stopRinging() { if (ringing) { ringing.stop(); ringing.node.remove(); ringing = null; } }
  /* Answer: the call itself lives in the Staff console, so go there and join. */
  function answer(inv) { dismissed.add(inv.id); stopRinging(); closeCallNotes(); location.href = `/staff?go=1&answer=${encodeURIComponent(inv.id)}#vc`; }
  function decline(inv) { dismissed.add(inv.id); stopRinging(); api.post(`/api/vc/${inv.id}/decline`).catch(() => {}); }

  function showIncoming(inv) {
    if (ringing && ringing.id === inv.id) return;
    stopRinging();
    const from = inv.from || { name: inv.by || 'Somebody' };
    const kind = inv.video ? 'Video call' : 'Voice call';
    let node, stopSound = () => {};
    if (phone()) {
      const track = el('div.vc-swipe', { role: 'slider', 'aria-label': 'Swipe to answer', tabindex: 0 });
      const knob = el('span.vc-swipe-knob', {}, Icon(inv.video ? 'camera' : 'callup'));
      track.append(el('span.vc-swipe-text', {}, 'swipe to answer'), knob);
      let startX = null;
      const max = () => track.clientWidth - knob.offsetWidth - 8;
      knob.addEventListener('pointerdown', (e) => { startX = e.clientX; knob.setPointerCapture(e.pointerId); knob.classList.add('held'); });
      knob.addEventListener('pointermove', (e) => { if (startX === null) return; const dx = Math.max(0, Math.min(max(), e.clientX - startX)); knob.style.transform = `translateX(${dx}px)`; track.style.setProperty('--done', `${dx / Math.max(1, max())}`); });
      const end = (e) => { if (startX === null) return; const dx = e.clientX - startX; startX = null; knob.classList.remove('held'); if (dx >= max() * 0.75) answer(inv); else { knob.style.transform = ''; track.style.setProperty('--done', '0'); } };
      knob.addEventListener('pointerup', end); knob.addEventListener('pointercancel', end);
      track.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'ArrowRight') answer(inv); });
      node = el('div.vc-ring', { role: 'alertdialog', 'aria-label': `${from.name} is calling you` },
        el('div.vc-ring-top', {}, el('small', {}, `PSH Bell · ${kind}`), el('b', { text: from.name }), el('span', { text: inv.name })),
        el('div.vc-ring-pic', {}, avatarNode(from.name, from.color, from.avatar, 'xl')),
        el('div.vc-ring-acts', {},
          el('button.vc-ring-decline', { type: 'button', 'aria-label': 'Decline', onclick: () => decline(inv) }, Icon('phone'), el('span', {}, 'Decline')),
          track));
      stopSound = ringtone();
    } else {
      node = el('div.vc-invite.vc-calling', { role: 'alert', dataset: { id: inv.id } },
        avatarNode(from.name, from.color, from.avatar, 'sm'),
        el('span', {}, el('b', { text: from.name }), ` is calling you · ${kind}`, el('small', { text: inv.name })),
        el('button.btn-primary.btn-sm', { type: 'button', onclick: () => answer(inv) }, Icon(inv.video ? 'camera' : 'headset'), el('span', {}, 'Join')),
        el('button.btn-sm.btn-danger', { type: 'button', onclick: () => decline(inv) }, 'Decline'));
    }
    document.body.append(node);
    closeCallNotes();   // the page is ringing now: the notification on this device goes
    const missed = inv.test ? null : setTimeout(() => { if (ringing && ringing.id === inv.id) { dismissed.add(inv.id); stopRinging(); toast(`Missed call from ${from.name}.`, ''); } }, Math.max(5e3, RING_MS - (Date.now() - (inv.at || Date.now()))));
    ringing = { id: inv.id, node, stop: () => { stopSound(); clearTimeout(missed); } };
  }

  let asking = false, refused = false;   // refused: this person may not use calls, so there is nothing to ask for
  async function checkInvites() {
    if ((document.hidden && !ringing) || asking || refused) return;
    asking = true;
    let data; try { data = await api.get('/api/vc'); } catch (err) { asking = false; if (err && err.status === 403) refused = true; return; }
    asking = false;
    const inv = (data.invites || []).find((i) => !dismissed.has(i.id) && (i.test || Date.now() - (i.at || 0) < RING_MS));
    if (ringing && !(data.invites || []).some((i) => i.id === ringing.id)) { dismissed.add(ringing.id); stopRinging(); }   // answered elsewhere, declined, or over
    if (inv) showIncoming(inv);
  }
  /* Asked every 6 seconds while the page is on screen (a call push asks at once), and faster while it rings. */
  setTimeout(() => { checkInvites(); setInterval(checkInvites, 6000); setInterval(() => { if (ringing) checkInvites(); }, 1500); }, 1200);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkInvites(); if (ringing) closeCallNotes(); } });
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.type === 'vc-ring' && !document.hidden && !(ringing && ringing.id === d.callId)) checkInvites();
    if (d.type === 'vc-callend') { closeCallNotes(); if (ringing && ringing.id === d.callId) { dismissed.add(ringing.id); stopRinging(); if (d.how === 'answered') toast('Answered on another device.', ''); } }
  });
})();
