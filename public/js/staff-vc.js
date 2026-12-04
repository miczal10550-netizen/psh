/* Staff -> Voice Chat.

   Calls between staff with voice, video and screen sharing. The sound and
   pictures go browser to browser (WebRTC, one connection to each other
   person in the call); the server (src/routes/vc.js) keeps the list of calls,
   the call's settings and who may do what, and passes the messages browsers
   need to find each other.

   Two layouts. On a computer the call sits in the console: the people in a
   grid, the people list beside it, the controls under it. On a phone the call
   takes the whole screen like a phone call, with round buttons at the bottom
   and the rest under "More"; the arrow at the top puts it away (it keeps
   going) and the bar at the bottom brings it back.

   Devices: microphone, camera and speaker / headphones can be chosen (the
   choice is remembered in this browser). A phone can flip between its front
   and back camera. Which speaker a phone uses -- loudspeaker, earpiece or
   Bluetooth -- is chosen by the phone itself in most browsers; where the
   browser lets a page choose (computers, some Android phones) the choice is
   offered here.

   Works in current Chrome, Edge, Firefox, Safari (Mac, iPhone, iPad) and
   Samsung Internet, on https. Screen sharing needs a computer: phones do
   not let a web page share the screen. */
(() => {
  const { el, fill, api, toast, confirmBox } = window.UI;
  const me = () => `staff:${Staff.me.staffId}`;
  const md = navigator.mediaDevices || null;
  const canScreen = !!(md && md.getDisplayMedia) && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const canPickOutput = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
  const phone = () => window.matchMedia('(max-width: 780px)').matches || (window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(pointer: fine)').matches);
  const pref = { get mic() { return Store.get('bell.vc.mic', ''); }, get cam() { return Store.get('bell.vc.cam', ''); }, get out() { return Store.get('bell.vc.out', ''); } };

  /* ---------------------------- the call itself ---------------------------- */
  const V = {
    id: null, call: null, seq: 0, ice: [], timer: null, polling: false, can: {},
    mic: null, cam: null, screen: null, micOn: true, facing: 'user',
    peers: new Map(), localVideo: null, lastPaint: '', pinned: null, hidden: false, soundBlocked: false,
  };

  async function getMic() {
    if (!md) return null;
    try {
      const s = await md.getUserMedia({ audio: { deviceId: (V.route && V.route.mic) || pref.mic ? { ideal: (V.route && V.route.mic) || pref.mic } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      return s.getAudioTracks()[0];
    } catch (err) { toast(`No microphone: ${err.name === 'NotAllowedError' ? 'the browser was not allowed to use it (check the site permissions)' : err.message}. You can still listen.`, 'bad'); return null; }
  }
  async function getCam(facing) {
    if (!md) return null;
    try {
      const video = facing ? { facingMode: { ideal: facing } } : { deviceId: pref.cam ? { ideal: pref.cam } : undefined };
      const s = await md.getUserMedia({ video: { ...video, width: { ideal: 1280 }, height: { ideal: 720 } } });
      return s.getVideoTracks()[0];
    } catch (err) { toast(`No camera: ${err.name === 'NotAllowedError' ? 'the browser was not allowed to use it (check the site permissions)' : err.message}.`, 'bad'); return null; }
  }
  const videoTrack = () => V.screen || V.cam || null;
  /* Connection messages go out one after another, never side by side: sent
     together, the details could reach the other person before the offer they
     belong to, and be thrown away -- the call then hangs on "connecting". */
  let sendChain = Promise.resolve();
  const signal = (to, type, data) => {
    const id = V.id;
    sendChain = sendChain.then(() => (id ? api.post(`/api/vc/${id}/signal`, { to, type, data }) : null)).catch(() => {});
    return sendChain;
  };
  const tellState = () => { if (V.id) api.put(`/api/vc/${V.id}/me`, { mic: !!(V.mic && V.micOn), cam: !!V.cam && !V.screen, screen: !!V.screen, deaf: !!V.deaf }).catch(() => {}); };
  const myMe = () => (V.call && V.call.me) || {};
  /* How long you have been on the call: 0:42, 12:05, 1:02:33. */
  const clockText = () => { const s = Math.max(0, Math.floor((Date.now() - (V.joinedAt || Date.now())) / 1000)); const h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`; };

  /* A name in its role color, on the dark call screen. Every color in it (one,
     or each stop of a fade) is lifted toward white only as far as it takes to
     read clearly: at least 4.5 to 1 against the call background. Light colors
     are left exactly as they are. Movement and fade positions are kept. */
  const CALL_BG = '#1e1f22';
  const lumOf = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrastOn = (h, bg = CALL_BG) => { const a = lumOf(h), b = lumOf(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const liftCache = new Map();
  function liftHex(h) {
    h = h.toLowerCase();
    if (liftCache.has(h)) return liftCache.get(h);
    let out = h;
    if (contrastOn(h) < 4.5) {
      const rgb = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      for (let t = 0.04; t <= 1.0001; t += 0.04) {
        const c = `#${rgb.map((v) => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join('')}`;
        if (contrastOn(c) >= 4.5) { out = c; break; }
      }
    }
    liftCache.set(h, out);
    return out;
  }
  const callColor = (color) => String(color || '').replace(/#[0-9a-f]{6}/gi, liftHex);
  /* No role color: plain light text, as before. */
  const callName = (name, color, tag = 'b') => (/#[0-9a-f]{6}/i.test(color || '') ? roleName(name, callColor(color), tag) : el(tag, { text: name }));
  const colorOfWho = (who) => { const x = ((V.call && V.call.members) || []).find((m) => m.who === who); return x ? x.color : ''; };

  /* Sound: every other person's audio plays through its own hidden element,
     on the chosen speaker. iPhones only play sound a person started, so when
     the browser holds it back a bar asks for one tap. */
  function playAudio(a) {
    if (canPickOutput && ((V.route && V.route.out) || pref.out)) a.setSinkId((V.route && V.route.out) || pref.out).catch(() => {});
    const p = a.play();
    if (p && p.catch) p.catch(() => { V.soundBlocked = true; soundBar(); });
  }
  function soundBar() {
    let bar = document.querySelector('.vc-sound');
    if (!V.soundBlocked || !V.id) { if (bar) bar.remove(); return; }
    if (bar) return;
    bar = el('button.vc-sound', { type: 'button', onclick: () => { V.soundBlocked = false; for (const p of V.peers.values()) if (p.audio) p.audio.play().catch(() => {}); soundBar(); } }, Icon('headset'), el('span', {}, 'Tap to hear the call'));
    document.body.append(bar);
  }

  /* Better sound: ask for Opus at up to 64 kbit/s with error correction, so a
     dropped packet is filled in instead of crackling (the browser's default is
     about half that). Only the line that describes Opus is touched. */
  function tuneSdp(sdp) {
    const m = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp || '');
    if (!m) return sdp;
    return sdp.replace(new RegExp(`a=fmtp:${m[1]} ([^\r\n]*)`), (line, params) => {
      const keep = params.split(';').filter((x) => x && !/^(maxaveragebitrate|useinbandfec|stereo)=/.test(x.trim()));
      return `a=fmtp:${m[1]} ${[...keep, 'maxaveragebitrate=64000', 'useinbandfec=1', 'stereo=0'].join(';')}`;
    });
  }
  const tuned = (d) => ({ type: d.type, sdp: tuneSdp(d.sdp) });

  /* ------------------- who is talking (the green ring) -------------------
     Every voice -- yours and everybody else's -- is measured a few times a
     second on this device. Whoever is above a whisper gets .speaking on every
     picture of them on screen (tile, face, people list) without redrawing. */
  const Speak = { ctx: null, meters: new Map(), timer: null, on: new Set() };
  function watchVoice(who, track) {
    if (!track || !window.AudioContext && !window.webkitAudioContext) return;
    try {
      if (!Speak.ctx) Speak.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (Speak.ctx.state === 'suspended') Speak.ctx.resume().catch(() => {});
      unwatchVoice(who);
      const src = Speak.ctx.createMediaStreamSource(new MediaStream([track]));
      const an = Speak.ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.4;
      src.connect(an);
      Speak.meters.set(who, { src, an, buf: new Uint8Array(an.fftSize), last: 0 });
      if (!Speak.timer) Speak.timer = setInterval(measureVoices, 120);
    } catch { /* no green ring, the call still works */ }
  }
  function unwatchVoice(who) { const m = Speak.meters.get(who); if (m) { try { m.src.disconnect(); } catch { /* gone */ } Speak.meters.delete(who); } setSpeaking(who, false); }
  function setSpeaking(who, on) {
    if (on === Speak.on.has(who)) return;
    if (on) Speak.on.add(who); else Speak.on.delete(who);
    document.querySelectorAll(`[data-who="${CSS.escape(who)}"]`).forEach((n) => n.classList.toggle('speaking', on));
  }
  function measureVoices() {
    if (!V.id) { for (const who of Array.from(Speak.meters.keys())) unwatchVoice(who); clearInterval(Speak.timer); Speak.timer = null; return; }
    const now = Date.now();
    for (const [who, m] of Speak.meters) {
      m.an.getByteTimeDomainData(m.buf);
      let sum = 0; for (let i = 0; i < m.buf.length; i++) { const v = (m.buf[i] - 128) / 128; sum += v * v; }
      const loud = Math.sqrt(sum / m.buf.length) > 0.025;
      const muted = who === me() ? !(V.mic && V.micOn) : V.deaf || isMutedForMe(who);
      if (loud && !muted) m.last = now;
      setSpeaking(who, now - m.last < 350);   // stays lit a moment between words
    }
  }

  /* --------------- volume, "mute for me", and deafen (this device) --------------- */
  const volOf = (who) => { const v = Number(Store.get(`bell.vc.vol.${who}`, '100')); return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 100; };
  const mutedForMe = new Set(JSON.parse(Store.get('bell.vc.mutedfor', '[]') || '[]'));
  const isMutedForMe = (who) => mutedForMe.has(who);
  function applyVolumes() {
    for (const p of V.peers.values()) if (p.audio) { p.audio.volume = volOf(p.who) / 100; p.audio.muted = !!V.deaf || isMutedForMe(p.who); }
  }
  /* Deafen, like Discord: you hear nobody, and you are muted too. Undeafen brings your microphone back the way it was. */
  function toggleDeaf() {
    V.deaf = !V.deaf;
    if (V.deaf) { V.micBeforeDeaf = !!(V.mic && V.micOn); if (V.mic) { V.micOn = false; V.mic.enabled = false; } }
    else if (V.micBeforeDeaf && V.mic && myMe().speak) { V.micOn = true; V.mic.enabled = true; }
    applyVolumes(); tellState(); paint(true); mediaSession(true);
    buzz(40);
  }
  /* A person's volume on this device only (and mute them just for you). */
  function volumeMenu(m, anchor) {
    if (!m || m.who === me()) return;
    document.querySelectorAll('.vc-volpop').forEach((n) => n.remove());
    const range = el('input', { type: 'range', min: 0, max: 100, step: 1, value: volOf(m.who), 'aria-label': `Volume for ${m.name}` });
    const val = el('b', { text: `${volOf(m.who)}%` });
    range.oninput = () => { Store.set(`bell.vc.vol.${m.who}`, range.value); val.textContent = `${range.value}%`; applyVolumes(); };
    const mute = el('label.check', {}, el('input', { type: 'checkbox', checked: isMutedForMe(m.who), onchange: (e) => {
      if (e.target.checked) mutedForMe.add(m.who); else mutedForMe.delete(m.who);
      Store.set('bell.vc.mutedfor', JSON.stringify(Array.from(mutedForMe))); applyVolumes(); paint(true);
    } }), el('span', {}, 'Mute for me'));
    const pop = el('div.vc-volpop', { role: 'dialog', 'aria-label': `${m.name} volume` },
      el('div.vc-volhead', {}, avatarNode(m.name, m.color, m.avatar, 'sm'), callName(m.name, m.color, 'span')),
      el('div.vc-volrow', {}, el('span', {}, 'Volume'), val), range, mute,
      el('small', {}, 'Only on this device. Nobody else is told.'));
    document.body.append(pop);
    const r = (anchor && anchor.getBoundingClientRect) ? anchor.getBoundingClientRect() : { left: innerWidth / 2, bottom: innerHeight / 2, top: innerHeight / 2 };
    const w = 260, x = Math.max(8, Math.min(innerWidth - w - 8, r.left)), below = r.bottom + 230 < innerHeight;
    Object.assign(pop.style, { left: `${x}px`, top: `${below ? r.bottom + 6 : Math.max(8, r.top - 236)}px`, width: `${w}px` });
    const off = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  }
  /* Right-click (or hold, on a phone) a person's picture for their volume. */
  function volumeTrigger(node, m) {
    if (!m || m.who === me()) return node;
    node.addEventListener('contextmenu', (e) => { e.preventDefault(); volumeMenu(m, node); });
    let hold = null;
    node.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') return; hold = setTimeout(() => { hold = null; buzz(20); volumeMenu(m, node); }, 550); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) node.addEventListener(ev, () => { clearTimeout(hold); hold = null; });
    return node;
  }

  /* --------------- connection quality (the bars by each name) --------------- */
  async function measureLinks() {
    for (const p of V.peers.values()) {
      try {
        const stats = await p.pc.getStats();
        let rtt = null, lost = 0, got = 0, relay = false;
        stats.forEach((r) => {
          if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected) && r.currentRoundTripTime != null) {
            rtt = r.currentRoundTripTime * 1000;
            const local = stats.get(r.localCandidateId); if (local && local.candidateType === 'relay') relay = true;
          }
          if (r.type === 'inbound-rtp' && r.kind === 'audio') { lost = r.packetsLost || 0; got = r.packetsReceived || 0; }
        });
        const dl = Math.max(0, lost - (p.lostBefore || 0)), dg = Math.max(0, got - (p.gotBefore || 0));
        p.lostBefore = lost; p.gotBefore = got;
        const loss = dl + dg ? dl / (dl + dg) : 0;
        const q = rtt == null ? '' : rtt < 180 && loss < 0.02 ? 'good' : rtt < 350 && loss < 0.07 ? 'ok' : 'bad';
        p.rtt = rtt; p.relay = relay;
        if (q !== p.q) { p.q = q; paint(true); }
      } catch { /* closed */ }
    }
  }
  const qualityNode = (who) => {
    const p = V.peers.get(who);
    if (!p || !p.q) return null;
    const words = { good: 'Good connection', ok: 'Fair connection', bad: 'Poor connection' };
    return el(`span.vc-q.q-${p.q}`, { title: `${words[p.q]}${p.rtt != null ? ` · ${Math.round(p.rtt)} ms` : ''}${p.relay ? ' · through the relay' : ''}` }, el('i'), el('i'), el('i'));
  };

  function makePeer(who, offering) {
    /* Ways to reach each other are gathered ahead of time, and sound and picture share one route: both make the call connect sooner. */
    const pc = new RTCPeerConnection({ iceServers: V.ice, iceCandidatePoolSize: 2, bundlePolicy: 'max-bundle' });
    /* Anything that arrived for this person before the connection existed is kept, not lost. */
    const early = (V.early && V.early.get(who)) || []; if (V.early) V.early.delete(who);
    const p = { pc, who, offering, pending: early, making: false, audioSender: null, videoSender: null, stream: new MediaStream(), audio: null, video: null };
    if (offering) {
      p.audioSender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
      p.videoSender = pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
      p.audioSender.replaceTrack(V.mic).catch(() => {});
      p.videoSender.replaceTrack(videoTrack()).catch(() => {});
    }
    pc.onicecandidate = (e) => { if (e.candidate) signal(who, 'ice', e.candidate.toJSON ? e.candidate.toJSON() : e.candidate); };
    pc.ontrack = (e) => {
      if (e.track.kind === 'audio') {
        if (!p.audio) { p.audio = el('audio', { autoplay: true, playsinline: true }); p.audio.hidden = true; document.body.append(p.audio); }
        p.audio.srcObject = new MediaStream([e.track]); playAudio(p.audio);
        p.audio.volume = volOf(who) / 100; p.audio.muted = !!V.deaf || isMutedForMe(who);
        watchVoice(who, e.track);
      } else {
        p.stream = new MediaStream([e.track]);
        if (p.video) p.video.srcObject = p.stream;
      }
      paint(true);
    };
    /* A hiccup (Wi-Fi to data, a tunnel): try to mend it in place first, and
       start over if it has not come back in a few seconds -- like Discord's
       "reconnecting". */
    pc.onconnectionstatechange = () => {
      paint(true);
      clearTimeout(p.mend);
      if (pc.connectionState === 'disconnected' && V.id) {
        try { if (offering && pc.restartIce) pc.restartIce(); } catch { /* older browser */ }
        p.mend = setTimeout(() => { if (V.id && V.peers.get(who) === p && pc.connectionState !== 'connected' && me() < who) { closePeer(who); offer(who); } }, 3000);
      }
      /* Still not through after 12 seconds from the start: start over (one side does it, so the two do not cross). */
      if (pc.connectionState === 'connecting' && V.id && !p.slow) p.slow = setTimeout(() => { if (V.id && V.peers.get(who) === p && pc.connectionState !== 'connected' && me() < who) { closePeer(who); offer(who); } }, 12000);
      if (pc.connectionState === 'connected') clearTimeout(p.slow);
      if (pc.connectionState === 'failed' && V.id && me() < who) { closePeer(who); offer(who); }
    };
    /* restartIce() asks for a new offer: send it like the first one. */
    pc.onnegotiationneeded = async () => {
      if (!offering || p.making || pc.signalingState !== 'stable' || !pc.remoteDescription) return;
      try { p.making = true; await pc.setLocalDescription(tuned(await pc.createOffer())); signal(who, 'offer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp }); }
      catch { /* tried again on failure */ } finally { p.making = false; }
    };
    V.peers.set(who, p);
    return p;
  }
  /* The network changed (Wi-Fi to data, back online): mend every connection at once instead of waiting for it to notice. */
  const mendAll = () => {
    if (!V.id) return;
    for (const [who, p] of V.peers) {
      try { if (p.offering && p.pc.restartIce) p.pc.restartIce(); else if (me() < who && p.pc.connectionState !== 'connected') { closePeer(who); offer(who); } } catch { /* fine */ }
    }
    poll();
  };
  window.addEventListener('online', mendAll);
  try { if (navigator.connection) navigator.connection.addEventListener('change', () => setTimeout(mendAll, 500)); } catch { /* not here */ }
  function closePeer(who) {
    const p = V.peers.get(who); if (!p) return;
    try { p.pc.close(); } catch { /* gone */ }
    clearTimeout(p.mend); clearTimeout(p.slow);
    unwatchVoice(who);
    if (p.audio) p.audio.remove();
    V.peers.delete(who);
    if (V.pinned === who) V.pinned = null;
  }
  async function offer(who) {
    const p = makePeer(who, true);
    try { p.making = true; await p.pc.setLocalDescription(tuned(await p.pc.createOffer())); signal(who, 'offer', p.pc.localDescription.toJSON ? p.pc.localDescription.toJSON() : { type: p.pc.localDescription.type, sdp: p.pc.localDescription.sdp }); }
    catch { /* tried again on failure */ } finally { p.making = false; }
  }
  async function onSignal(s) {
    if (s.type === 'bye') { closePeer(s.from); return paint(true); }
    if (s.type === 'settings' || s.type === 'rooms') return;
    if (s.type === 'rec') return toast(s.data && s.data.on ? `${s.data.by || 'Somebody'} started recording this meeting.` : `${(s.data && s.data.by) || 'Somebody'} stopped recording.`, s.data && s.data.on ? 'bad' : '');
    if (s.type === 'mod') return onModerated(s.data || {});
    let p = V.peers.get(s.from);
    try {
      if (s.type === 'offer') {
        const glare = p && (p.making || p.pc.signalingState !== 'stable');
        if (glare && me() > s.from) return;
        if (p) closePeer(s.from);
        p = makePeer(s.from, false);
        await p.pc.setRemoteDescription(s.data);
        for (const t of p.pc.getTransceivers()) {
          t.direction = 'sendrecv';
          const kind = t.receiver.track && t.receiver.track.kind;
          if (kind === 'audio') { p.audioSender = t.sender; await t.sender.replaceTrack(V.mic); }
          if (kind === 'video') { p.videoSender = t.sender; await t.sender.replaceTrack(videoTrack()); }
        }
        await p.pc.setLocalDescription(tuned(await p.pc.createAnswer()));
        signal(s.from, 'answer', p.pc.localDescription.toJSON ? p.pc.localDescription.toJSON() : { type: 'answer', sdp: p.pc.localDescription.sdp });
        for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      } else if (s.type === 'answer' && p) {
        await p.pc.setRemoteDescription(s.data);
        for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      } else if (s.type === 'ice') {
        if (!p) { if (!V.early) V.early = new Map(); const l = V.early.get(s.from) || []; l.push(s.data); V.early.set(s.from, l.slice(-60)); }
        else if (p.pc.remoteDescription) await p.pc.addIceCandidate(s.data).catch(() => {}); else p.pending.push(s.data);
      }
    } catch { /* a bad message is dropped */ }
  }
  /* A host did something to me. */
  function onModerated({ action, by }) {
    if (action === 'mute') { if (V.mic) { V.micOn = false; V.mic.enabled = false; } toast(`${by || 'A host'} muted you.`, 'bad'); }
    if (action === 'unmute') toast(`${by || 'A host'} let you talk again.`, 'good');
    if ((action === 'camoff' || action === 'offboth') && V.cam) { V.cam.stop(); V.cam = null; sendVideo(); toast(`${by || 'A host'} turned your camera off.`, 'bad'); }
    if (action === 'offboth' && V.mic) { V.micOn = false; V.mic.enabled = false; toast(`${by || 'A host'} turned your microphone off.`, 'bad'); }
    if (action === 'ask') return askedToTurnOn(arguments[0].want || {}, by);
    if (action === 'screenoff' && V.screen) { V.screen.stop(); V.screen = null; sendVideo(); toast(`${by || 'A host'} stopped your screen share.`, 'bad'); }
    if (action === 'host') toast(`${by || 'Somebody'} made you a host of this call.`, 'good');
    if (action === 'cohost') toast(`${by || 'A host'} made you a co-host.`, 'good');
    if (action === 'uncohost') toast('You are no longer a co-host.', '');
    if (action === 'lowerhand') toast(`${by || 'A host'} lowered your hand.`, '');
    if (action === 'room') toast(arguments[0].room ? `${by || 'A host'} moved you to ${arguments[0].room}.` : `${by || 'A host'} brought you back to the main room.`, 'good');
    tellState(); paint(true);
  }
  /* A host asked you to turn your camera or microphone on. You decide: a bar
     with the ask and a button to turn it on, or to say no. */
  function askedToTurnOn(want, by) {
    const cam = !!want.cam && !V.cam, mic = !!want.mic && !(V.mic && V.micOn);
    if (!cam && !mic) return;   // already on
    $$('.vc-askbar').forEach((n) => n.remove());
    const what = cam && mic ? 'camera and microphone' : cam ? 'camera' : 'microphone';
    const turnOn = async () => {
      bar.remove();
      if (cam && !V.cam) await toggleCam();
      if (mic && !(V.mic && V.micOn)) await toggleMic();
    };
    const bar = el('div.vc-askbar', { role: 'alertdialog', 'aria-label': `${by || 'A host'} is asking you to turn on your ${what}` },
      el('span', {}, el('b', { text: by || 'A host' }), ` is asking you to turn on your ${what}.`),
      el('button.btn-primary.btn-sm', { type: 'button', onclick: turnOn }, Icon(cam ? 'camera' : 'mic'), el('span', {}, `Turn On ${cam && mic ? 'Both' : cam ? 'Camera' : 'Mic'}`)),
      el('button.btn-sm', { type: 'button', onclick: () => bar.remove() }, 'Not Now'));
    document.body.append(bar);
    setTimeout(() => { if (bar.isConnected) bar.remove(); }, 30e3);
  }
  /* What the call now allows, applied to my own mic, camera and screen. */
  function obey() {
    const m = myMe();
    if (!m.speak && V.mic && V.micOn) { V.micOn = false; V.mic.enabled = false; tellState(); }
    if (!m.video && V.cam) { V.cam.stop(); V.cam = null; sendVideo(); tellState(); }
    if (!m.screen && V.screen) { V.screen.stop(); V.screen = null; sendVideo(); tellState(); }
  }

  /* One short buzz at each step of a voice call between two people (phones that can vibrate). */
  /* Vibration only, never a sound. Android phones vibrate for a page. iPhones
     do not let a page vibrate at all; the one thing that taps there is a
     switch being flipped (iOS 17.4 and later), so a hidden one is flipped
     instead: a light tap, where the iPhone allows it. */
  let tapSwitch = null;
  function iosTap() {
    try {
      if (!tapSwitch) {
        const input = el('input', { type: 'checkbox', id: 'vc-tap' }); input.setAttribute('switch', '');
        const label = el('label', { for: 'vc-tap' });
        const box = el('div', { 'aria-hidden': 'true', style: 'position:fixed;left:-99px;top:-99px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none' }, input, label);
        document.body.append(box); tapSwitch = label;
      }
      tapSwitch.click();
    } catch { /* this phone has no tap for a page */ }
  }
  const buzz = (ms) => {
    if (!V.voice1) return;
    try { if (navigator.vibrate && navigator.vibrate(ms)) return; } catch { /* not here */ }
    if (/iPhone|iPad|iPod/.test(navigator.userAgent)) iosTap();
  };

  /* The sound you hear while calling somebody: the ordinary "it is ringing"
     tone -- two seconds of tone, four of quiet -- until they answer, decline,
     or the call is given up. It stops by itself the moment that happens. */
  let ringback = null;
  function startRingback() {
    if (ringback) return;
    let ctx = null;
    try { const AC = window.AudioContext || window.webkitAudioContext; ctx = new AC(); if (ctx.state === 'suspended') ctx.resume().catch(() => {}); } catch { return; }
    const ring = () => {
      try {
        const t0 = ctx.currentTime, g = ctx.createGain();
        g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.09, t0 + 0.04); g.gain.setValueAtTime(0.09, t0 + 1.95); g.gain.linearRampToValueAtTime(0, t0 + 2);
        for (const f of [440, 480]) { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f; o.connect(g); o.start(t0); o.stop(t0 + 2.02); }
        g.connect(ctx.destination);
      } catch { /* no sound here */ }
    };
    ring();
    const beat = setInterval(ring, 6000);
    const watch = setInterval(() => { if (!V.id || !V.outgoing) stopRingback(); }, 200);
    ringback = { stop: () => { clearInterval(beat); clearInterval(watch); try { ctx.close(); } catch { /* closed */ } } };
  }
  function stopRingback() { if (ringback) { ringback.stop(); ringback = null; } }

  async function poll() {
    if (!V.id || V.polling) return;
    V.polling = true;
    try {
      const id = V.id;
      const out = await api.get(`/api/vc/${id}/poll?wait=1&after=${V.seq}&cs=${encodeURIComponent(`${V.chatV}:${myMe().room || ''}`)}`);
      if (V.id !== id) return;   // hung up meanwhile
      if (out.gone) { if (V.id) { if (out.ended) buzz(180);   // the other person hung up
        toast(out.ended ? (V.call && V.call.oneToOne ? 'Call ended.' : 'The call ended.') : out.removed ? 'A host removed you from the call.' : 'You are no longer in the call.', out.ended ? '' : 'bad'); hangUp(false); } return; }
      V.call = out.call;
      if (out.chat) {
        const open = V.panel === 'chat' || !!document.querySelector('.vc-chatmodal');
        const fresh = out.chat.filter((x) => x.id > (V.chatTop || 0) && x.who !== me());
        V.chat = out.chat; V.chatTop = out.chat.reduce((n, x) => Math.max(n, x.id), V.chatTop || 0);
        if (!open && V.chatV !== -1 && fresh.length) { V.unread = (V.unread || 0) + fresh.length; const last = fresh[fresh.length - 1]; toast(`${last.name}: ${last.text.slice(0, 80)}`, ''); }
        refreshChat();
      }
      V.chatV = out.chatV;
      /* Rooms changed: send my sound and picture to my room only. */
      const rk = JSON.stringify([out.call.rooms.length, out.call.members.map((x) => [x.who, x.room])]);
      if (rk !== V.roomKey) { V.roomKey = rk; sendAudio(); sendVideo(); }
      for (const s of out.signals) { V.seq = Math.max(V.seq, s.seq); await onSignal(s); }
      V.seq = Math.max(V.seq, out.seq);
      const here = new Set(out.call.members.map((m) => m.who));
      for (const who of Array.from(V.peers.keys())) if (!here.has(who)) closePeer(who);
      /* Calling one person: answered, declined, or no answer. */
      if (V.outgoing) {
        const o = V.outgoing;
        const rung = o.people || [o.to];
        const declinedAll = rung.every((p) => (out.call.declined || []).includes(p.name));
        if (rung.some((p) => out.call.members.some((x) => x.who === `staff:${p.id}`))) { V.outgoing = null; V.joinedAt = Date.now(); buzz(120); }   // somebody answered
        else if (declinedAll || Date.now() - o.at > 45e3) {
          const declined = declinedAll;
          V.outgoing = null; buzz(300);   // not answered: on to voicemail
          const voice = V.voice1;
          await hangUp(false);
          /* Voicemail is for ringing one person; several who did not answer just get a note. */
          if (voice && rung.length === 1) leaveVoicemail(o.to, declined); else toast(declined ? `${o.to.name} declined.` : `No answer from ${o.to.name}.`, '');
          return;
        }
      }
      obey(); paint(); floating();
      V.pollOk = true;
    } catch { V.pollOk = false; } finally {
      V.polling = false;
      /* Straight on to the next one (the server holds it until there is news), so changes arrive at once.
         After a failure the once-a-second tick picks it up again instead. */
      if (V.id && V.pollOk) setTimeout(poll, 0);
    }
  }

  async function join(id, { cam = false, resumed = false } = {}) {
    if (V.id === id) { V.hidden = false; return Staff.current === 'vc' ? paint(true) : Staff.go('vc'); }
    if (V.id) await hangUp(true);
    if (!window.RTCPeerConnection || !md) return toast(location.protocol !== 'https:' && !/^(localhost|127\.)/.test(location.hostname) ? 'Calls need the site on https.' : 'This browser cannot make calls. Use a recent Chrome, Edge, Firefox, Safari or Samsung Internet.', 'bad');
    /* iPhones only tell a page how the phone is tilted (for the black screen at the ear) after being asked, on a tap. */
    try { if (phone() && window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function') DeviceMotionEvent.requestPermission().catch(() => {}); } catch { /* not here */ }
    /* Start the sound now, while the tap is still fresh (iPhones need that). */
    try { const a = new Audio(); a.muted = true; a.play().catch(() => {}); } catch { /* fine */ }
    V.mic = V.can.speak === false ? null : await getMic(); V.micOn = !!V.mic;
    V.deaf = false;
    if (V.mic) watchVoice(me(), V.mic);
    V.cam = cam && V.can.video !== false ? await getCam() : null;
    let out;
    try { out = await api.post(`/api/vc/${id}/join`, { mic: !!V.mic, cam: !!V.cam }); }
    catch (err) { stopLocal(); return resumed ? null : toast(err.message, 'bad'); }   // (coming back to a call that has ended is nothing to complain about)
    /* The waiting room: wait here until a host lets you in. */
    if (out.waiting) {
      stopLocal();
      let waitingOn = true;
      const box = el('div.modal-back', {}, el('div.modal.vc-waitbox', { role: 'dialog', 'aria-label': 'Waiting room' },
        el('h3', {}, 'Waiting to be let in'),
        el('p', {}, `“${out.name}” has a waiting room. A host will let you in.`),
        el('p.scanstate', {}, el('span.typing-dots', { 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), el('span', {}, 'Waiting for a host…')),
        el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => { waitingOn = false; box.remove(); } }, 'Cancel'))));
      document.body.append(box);
      while (waitingOn) {
        await new Promise((r) => setTimeout(r, 2000));
        if (!waitingOn) return;
        let w; try { w = await api.get(`/api/vc/${id}/waiting`); } catch { continue; }
        if (w.admitted) { box.remove(); return join(id, { cam }); }
        if (w.denied || w.ended) { box.remove(); return toast(w.ended ? 'That meeting has ended.' : 'A host did not let you in.', 'bad'); }
      }
      return;
    }
    V.voice1 = !!out.call.oneToOne && !out.call.test && !cam && out.call.mode !== 'video';
    V.chat = []; V.chatV = -1; V.chatTop = 0; V.unread = 0; V.roomKey = ''; V.chatNode = null;
    V.early = new Map();
    V.id = id; V.call = out.call; V.seq = out.seq; V.hidden = false; V.pinned = null; V.joinedAt = Date.now();
    clearInterval(V.clock); V.clock = setInterval(() => { document.querySelectorAll('.vc-call .vc-timer').forEach((n) => { if (/^\d/.test(n.textContent)) n.textContent = clockText(); }); }, 1000);
    if (!out.call.me.speak && V.mic) { V.micOn = false; V.mic.enabled = false; toast(out.call.me.forcedMute ? 'You joined muted. A host can let you talk.' : 'You are listening: your role cannot talk in calls.', 'good'); }
    for (const who of out.others) await offer(who);
    /* On a phone a voice call starts at the ear, a video call on the loudspeaker -- where the browser can choose. */
    if (phone()) { V.speaker = !!V.cam; routeTo(V.speaker).then((ok) => { if (!ok) V.speaker = false; if (V.id) paint(true); }); }
    startPolling();
    clearInterval(V.statTimer); V.statTimer = setInterval(measureLinks, 3000);
    tellState(); remember(); mediaSession(true);
    if (Staff.current === 'vc') render(); else Staff.go('vc');
    floating();
  }
  function stopLocal() { for (const t of [V.mic, V.cam, V.screen]) if (t) t.stop(); V.mic = V.cam = V.screen = null; }
  /* The call keeps itself up to date once a second. The tick comes from a
     worker: a browser slows down an ordinary timer on a page in the background
     (another app in front, the screen off), and the call would drop. */
  let pollWorker = null;
  function startPolling() {
    clearInterval(V.timer); V.timer = null;
    if (pollWorker) { pollWorker.terminate(); pollWorker = null; }
    try {
      const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000);'], { type: 'text/javascript' }));
      pollWorker = new Worker(url);
      pollWorker.onmessage = () => { if (V.id) poll(); };
      pollWorker.onerror = () => { pollWorker = null; V.timer = setInterval(poll, 1000); };
    } catch { pollWorker = null; V.timer = setInterval(poll, 1000); }
  }
  function stopPolling() { clearInterval(V.timer); V.timer = null; if (pollWorker) { pollWorker.terminate(); pollWorker = null; } }
  /* The phone's own media controls (lock screen, notification shade): who the
     call is with, and buttons to mute and hang up. It also tells the phone a
     call is going on, so it keeps the sound going in the background. */
  function mediaSession(on) {
    const ms = navigator.mediaSession;
    if (!ms) return;
    try {
      if (!on) { ms.metadata = null; ms.playbackState = 'none'; for (const a of ['hangup', 'togglemicrophone', 'togglecamera']) { try { ms.setActionHandler(a, null); } catch { /* not supported */ } } return; }
      const others = ((V.call && V.call.members) || []).filter((x) => x.who !== me()).map((x) => x.name);
      ms.metadata = new MediaMetadata({ title: others.length ? `Call with ${others.join(', ')}` : (V.call && V.call.name) || 'Call', artist: 'PSH Bell', album: 'Voice chat' });
      ms.playbackState = 'playing';
      try { ms.setActionHandler('hangup', () => hangUp(true)); } catch { /* not supported */ }
      try { ms.setActionHandler('togglemicrophone', () => toggleMic()); } catch { /* not supported */ }
      try { if (ms.setMicrophoneActive) ms.setMicrophoneActive(!!(V.mic && V.micOn)); } catch { /* fine */ }
    } catch { /* fine */ }
  }

  async function hangUp(say = true) {
    const id = V.id;
    forget();
    if (say && id) buzz(80);   // I pressed hang up
    V.voice1 = false;
    stopPolling(); clearInterval(V.clock); V.clock = null; mediaSession(false);
    clearInterval(V.statTimer); V.statTimer = null; V.deaf = false;
    for (const who of Array.from(Speak.meters.keys())) unwatchVoice(who);
    for (const who of Array.from(V.peers.keys())) closePeer(who);
    earOff(); stopRec(true); document.querySelectorAll('.vc-chatmodal').forEach((n) => n.remove());
    stopLocal(); V.speaker = false; V.route = { out: '', mic: '' };
    if (echo) { try { echo.stop(); } catch { /* gone */ } echo = null; }
    exitFull();
    V.id = null; V.call = null; V.localVideo = null; V.lastPaint = ''; V.pinned = null; V.soundBlocked = false; V.outgoing = null; soundBar();
    if (id) await api.post(`/api/vc/${id}/leave`).catch(() => {});
    ongoing(false); clearInterval(ongoingTimer); ongoingTimer = null;
    if (say) toast('You left the call.', 'good');
    floating();
    if (Staff.current === 'vc') render();
  }
  /* The page going away is not hanging up: after a refresh (or the site
     updating itself) the call is picked up again where it was. What is needed
     for that is kept for this tab: which call, camera and microphone on or
     off, the panel that was open. A tab that is closed for good drops out of
     the call 15 seconds later. */
  const RESUME = 'bell.vc.resume';
  const remember = () => { try { if (V.id) sessionStorage.setItem(RESUME, JSON.stringify({ id: V.id, cam: !!V.cam, mic: !!(V.mic && V.micOn), panel: V.panel || false, joinedAt: V.joinedAt, outgoing: V.outgoing || null, at: Date.now() })); } catch { /* no storage here */ } };
  const forget = () => { try { sessionStorage.removeItem(RESUME); } catch { /* fine */ } };
  window.addEventListener('pagehide', () => { if (V.id) { remember(); if (navigator.sendBeacon) navigator.sendBeacon(`/api/vc/${V.id}/away`); } });
  setTimeout(async () => {
    let r = null; try { r = JSON.parse(sessionStorage.getItem(RESUME) || 'null'); } catch { r = null; }
    forget();
    if (!r || !r.id || Date.now() - r.at > 90e3 || V.id || new URLSearchParams(location.search).get('answer')) return;
    /* How browsers reach each other, and what this person may do, before joining again. */
    try { const d = await api.get('/api/vc'); V.ice = d.ice || V.ice; V.can = d.can || V.can; if (!d.calls.some((c) => c.id === r.id)) return; } catch { return; }
    await join(r.id, { cam: !!r.cam, resumed: true });
    if (!V.id) return;
    if (r.joinedAt) V.joinedAt = r.joinedAt;
    if (!r.mic && V.mic) { V.micOn = false; V.mic.enabled = false; tellState(); }
    if (r.outgoing && Date.now() - r.outgoing.at < 45e3) V.outgoing = r.outgoing;
    V.panel = r.panel || false;
    paint(true); toast('Back in the call.', 'good');
  }, 600);

  /* In a call with the site out of sight (another app, the phone locked): a
     quiet notification that you are on a call, how long for, and Hang Up --
     the nearest a web app gets to a phone's green call bar. Gone again when
     you come back or the call ends. */
  const ONGOING = 'vc-ongoing';
  async function ongoing(show) {
    try {
      if (!('serviceWorker' in navigator) || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      if (!show) { (await reg.getNotifications({ tag: ONGOING })).forEach((n) => n.close()); return; }
      const others = (V.call ? V.call.members : []).filter((x) => x.who !== me()).map((x) => x.name);
      await reg.showNotification(`On a call · ${clockText()}`, {
        body: `${V.call ? V.call.name : 'Call'}${others.length ? ` — with ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}` : ''}. Tap to go back.`,
        tag: ONGOING, renotify: false, silent: true, requireInteraction: true,
        icon: '/icons/icon-192.png', badge: '/icons/badge-96.png',
        actions: [{ action: 'hangup', title: 'Hang Up' }],
        data: { kind: 'ongoing', url: '/staff#vc' },
      });
    } catch { /* not here */ }
  }
  let ongoingTimer = null;
  document.addEventListener('visibilitychange', () => {
    if (V.id) api.put(`/api/vc/${V.id}/me`, { bg: document.hidden }).catch(() => {});
    clearInterval(ongoingTimer); ongoingTimer = null;
    if (document.hidden && V.id) { ongoing(true); ongoingTimer = setInterval(() => { if (V.id && document.hidden) ongoing(true); }, 30e3); }
    else ongoing(false);
  });
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'vc-hangup' && V.id) { hangUp(true); ongoing(false); }
    /* A call push arrived while this page is on screen: the page rings, not the notification. */
    if (e.data && e.data.type === 'vc-ring' && !document.hidden && !(ringing && ringing.id === e.data.callId)) checkInvites();
    /* Answered or declined on another device, or the caller gave up: stop ringing here now. */
    if (e.data && e.data.type === 'vc-callend') closeCallNotes();
    if (e.data && e.data.type === 'vc-callend' && ringing && ringing.id === e.data.callId) { dismissed.add(ringing.id); stopRinging(); if (e.data.how === 'answered') toast('Answered on another device.', ''); }
  });

  /* --------------------------- mic, camera, screen -------------------------- */
/* Breakout rooms: my sound and picture go only to the people in my room. */
  const roomOf = (who) => { const x = V.call && V.call.members.find((y) => y.who === who); return (x && x.room) || ''; };
  const sameRoom = (who) => !V.call || !(V.call.rooms || []).length || roomOf(who) === (myMe().room || '');
  const sendVideo = () => { for (const p of V.peers.values()) if (p.videoSender) p.videoSender.replaceTrack(sameRoom(p.who) ? videoTrack() : null).catch(() => {}); };
  const sendAudio = () => { for (const p of V.peers.values()) if (p.audioSender) p.audioSender.replaceTrack(sameRoom(p.who) ? V.mic : null).catch(() => {}); };
  async function toggleMic() {
    if (!myMe().speak) return toast(myMe().forcedMute ? 'A host muted you. They can let you talk again.' : 'Your role cannot talk in calls.', 'bad');
    if (!V.mic) { V.mic = await getMic(); if (!V.mic) return; sendAudio(); V.micOn = true; watchVoice(me(), V.mic); }
    else { V.micOn = !V.micOn; V.mic.enabled = V.micOn; }
    if (V.micOn && V.deaf) { V.deaf = false; applyVolumes(); }   // unmuting while deafened undeafens too, like Discord
    buzz(25);
    tellState(); paint(true); mediaSession(true);
  }
  async function toggleCam() {
    if (V.cam) { V.cam.stop(); V.cam = null; }
    else {
      if (!myMe().video) return toast(V.can.video === false ? 'Your role cannot use video.' : 'Video is turned off in this call.', 'bad');
      V.cam = await getCam(phone() ? V.facing : null); if (!V.cam) return;
      if (V.screen) { V.screen.stop(); V.screen = null; }
    }
    sendVideo(); tellState(); paint(true);
  }
  async function flipCam() {
    V.facing = V.facing === 'user' ? 'environment' : 'user';
    if (!V.cam) return toggleCam();
    const next = await getCam(V.facing); if (!next) return;
    V.cam.stop(); V.cam = next; sendVideo(); paint(true);
  }
  async function toggleScreen() {
    if (V.screen) { V.screen.stop(); V.screen = null; sendVideo(); tellState(); return paint(true); }
    if (!canScreen) return toast('Screen sharing needs a computer: phones and tablets do not let a web page share the screen.', 'bad');
    if (!myMe().screen) return toast(V.can.screen === false ? 'Your role cannot share the screen.' : 'Screen sharing is turned off in this call.', 'bad');
    try {
      const s = await md.getDisplayMedia({ video: true, audio: false });
      V.screen = s.getVideoTracks()[0];
      V.screen.onended = () => { if (V.screen) { V.screen = null; sendVideo(); tellState(); paint(true); } };
      sendVideo(); tellState(); paint(true);
    } catch (err) { if (err.name !== 'NotAllowedError') toast(`Could not share the screen: ${err.message}`, 'bad'); }
  }
  function voiceOnly() {
    if (V.cam) { V.cam.stop(); V.cam = null; }
    if (V.screen) { V.screen.stop(); V.screen = null; }
    sendVideo(); tellState(); paint(true);
  }

  /* Choosing the microphone, camera and speaker / headphones. */
  async function devices() {
    let list = [];
    try { list = await md.enumerateDevices(); } catch { list = []; }
    const of = (kind) => list.filter((d) => d.kind === kind);
    const name = (d, i, what) => d.label || `${what} ${i + 1}`;
    const pick = (kind, what, current, set) => {
      const opts = of(kind);
      if (!opts.length) return el('p.hintline', {}, `No ${what.toLowerCase()} found.`);
      return el('select', { onchange: (e) => set(e.target.value) }, opts.map((d, i) => el('option', { value: d.deviceId, selected: d.deviceId === current }, name(d, i, what))));
    };
    const micNow = V.mic && V.mic.getSettings ? V.mic.getSettings().deviceId : pref.mic;
    const camNow = V.cam && V.cam.getSettings ? V.cam.getSettings().deviceId : pref.cam;
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } },
      el('div.modal.vc-devices', { role: 'dialog', 'aria-label': 'Devices' },
        el('h3', {}, 'Devices'),
        el('label.field', {}, el('span', {}, 'Microphone'), pick('audioinput', 'Microphone', micNow, async (id) => {
          Store.set('bell.vc.mic', id);
          if (!V.id || !myMe().speak) return;
          const was = V.micOn; const old = V.mic; V.mic = await getMic(); if (!V.mic) { V.mic = old; return; }
          watchVoice(me(), V.mic);
          if (old) old.stop(); V.mic.enabled = was; V.micOn = was; sendAudio(); toast('Microphone changed.', 'good');
        })),
        el('label.field', {}, el('span', {}, 'Camera'), pick('videoinput', 'Camera', camNow, async (id) => {
          Store.set('bell.vc.cam', id);
          if (!V.cam) return;
          const old = V.cam; V.cam = await getCam(); if (!V.cam) { V.cam = old; return; }
          old.stop(); sendVideo(); paint(true); toast('Camera changed.', 'good');
        })),
        el('label.field', {}, el('span', {}, 'Speaker or headphones'),
          canPickOutput && of('audiooutput').length
            ? pick('audiooutput', 'Speaker', pref.out, (id) => { Store.set('bell.vc.out', id); for (const p of V.peers.values()) if (p.audio) p.audio.setSinkId(id).catch(() => {}); toast('Sound output changed.', 'good'); })
            : el('p.hintline', {}, phone()
              ? 'Your phone chooses where the sound goes. Plug in or connect headphones, or use the audio button your phone shows during a call (on iPhone: Control Center).'
              : 'This browser plays the sound on the computer’s default output. Change it in your computer’s sound settings (Chrome and Edge let you choose here).')),
        list.some((d) => d.label) ? null : el('p.hintline', {}, 'Device names show after you allow the microphone or camera.'),
        el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: () => back.remove() }, 'Done'))));
    document.body.append(back);
  }
  /* Phones: speaker or earpiece. Where the browser can choose, it does; most
     phones choose by themselves, and the button says how to switch there. */
  /* Phones: the Speaker key is a switch, like a phone app's. Off: the call
     plays from the earpiece at the top (held to the ear). On: from the
     loudspeaker at the bottom. A browser gives a page two ways to do that:
     choosing an output (newer Chrome on Android lists "Speakerphone" and
     "Headset earpiece"), or choosing the microphone of the same name, which
     moves the call's sound with it. Where it offers neither (iPhones), the
     phone decides, and the key says how to switch there. Headphones, when
     connected, are used either way. */
  const EAR = /earpiece|receiver|handset/i, LOUD = /speaker/i;
  V.speaker = false; V.route = { out: '', mic: '' };
  async function routeTo(loud) {
    let devs = [];
    try { devs = await md.enumerateDevices(); } catch { return false; }
    const want = loud ? LOUD : EAR;
    const out = canPickOutput && devs.find((d) => d.kind === 'audiooutput' && want.test(d.label || ''));
    if (out) {
      V.route.out = out.deviceId;
      for (const p of V.peers.values()) if (p.audio) p.audio.setSinkId(out.deviceId).catch(() => {});
      return true;
    }
    const inp = devs.find((d) => d.kind === 'audioinput' && want.test(d.label || ''));
    if (inp && V.mic) {
      const was = V.micOn, old = V.mic;
      V.route.mic = inp.deviceId;
      const next = await getMic();
      if (!next) { V.route.mic = ''; return false; }
      V.mic = next; old.stop(); V.mic.enabled = was; V.micOn = was; sendAudio(); watchVoice(me(), V.mic);
      return true;
    }
    return false;
  }
  /* Held to the ear: a website cannot read the phone's face sensor or switch
     the screen off, so this is the nearest thing. In a voice call with the
     speaker off, the way the phone is tilted says when it is at the ear (the
     screen upright or leaning face-down, not tipped up towards the eyes); the
     screen then goes black and ignores touches, so a cheek presses nothing.
     Tipping it back to look at it brings the call back. */
  let earNode = null, earSince = 0, eyeSince = 0, earLeftAt = 0, lastMotionAt = 0, lastTouchAt = 0, touchingNow = 0, releaseTimer = 0;
  const earCase = () => !!V.id && !V.speaker && !V.cam && !V.screen && phone() && !document.hidden;
  const earOn = () => { if (earNode) return; earNode = el('div.vc-ear', { 'aria-hidden': 'true' }); document.body.append(earNode); eyeSince = 0; };
  const earOff = () => { if (earNode) { earNode.remove(); earNode = null; earLeftAt = Date.now(); } earSince = 0; clearTimeout(releaseTimer); };
  /* Leaving the black screen: tipped back to look at it, and nothing on the
     screen any more. Pressed tight to the ear, the head can tilt the phone
     any way at all -- but the ear and cheek are still touching the glass, so
     it stays black. */
  const mayLeave = (now) => touchingNow === 0 && now - lastTouchAt > 500;

  window.addEventListener('devicemotion', (e) => {
    const g = e.accelerationIncludingGravity;
    if (!g || g.z == null) return;
    lastMotionAt = Date.now();
    if (!earCase()) return earOff();
    const now = Date.now();
    /* iPhones report the same numbers with the signs the other way round. */
    const flip = /iPhone|iPad|iPod/.test(navigator.userAgent) ? -1 : 1;
    const z = g.z * flip, up = Math.hypot(g.x || 0, g.y || 0);
    /* At the ear the phone stands on its edge or end against the head: the
       screen faces sideways (little of gravity through it), however the phone
       is turned. Looked at, it leans back and the screen faces up. */
    const atEar = z < 3 && up > 7;
    const looking = z > 4.5;
    if (!earNode) {
      if (!atEar) { earSince = 0; return; }
      if (!earSince) earSince = now;
      if (now - earSince < 350) return;
      earOn();
    } else if (looking && mayLeave(now)) {
      if (!eyeSince) eyeSince = now;
      if (now - eyeSince > 300) earOff();
    } else eyeSince = 0;
  });

  /* The face on the glass. An ear or cheek is not a fingertip: it touches as
     one big patch, or as several spots at once. Either turns the screen black
     straight away and the touch does nothing -- before it can press Hang up or
     Mute. A normal finger tap works as always. */
  const bigTouch = (t) => Math.max(t.radiusX || 0, t.radiusY || 0) >= 26 || (t.force > 0.95 && Math.max(t.radiusX || 0, t.radiusY || 0) >= 16);
  const swallow = (e) => { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); };
  window.addEventListener('touchstart', (e) => {
    touchingNow = e.touches.length; lastTouchAt = Date.now(); clearTimeout(releaseTimer);
    if (!earCase()) return;
    const face = e.touches.length >= 3 || Array.from(e.touches).some(bigTouch);
    if (earNode || face) { swallow(e); earOn(); }
  }, { capture: true, passive: false });
  window.addEventListener('touchmove', (e) => {
    touchingNow = e.touches.length; lastTouchAt = Date.now();
    if (earNode) swallow(e);
    else if (earCase() && Array.from(e.touches).some(bigTouch)) { swallow(e); earOn(); }   // a cheek rolling onto the glass
  }, { capture: true, passive: false });
  const touchDone = (e) => {
    touchingNow = e.touches.length; lastTouchAt = Date.now();
    if (!earNode) return;
    swallow(e);
    /* No tilt to go by (motion not allowed on this phone): the screen comes
       back a moment after the face has come off the glass. */
    if (touchingNow === 0 && Date.now() - lastMotionAt > 2000) { clearTimeout(releaseTimer); releaseTimer = setTimeout(() => { if (touchingNow === 0) earOff(); }, 900); }
  };
  window.addEventListener('touchend', touchDone, { capture: true, passive: false });
  window.addEventListener('touchcancel', touchDone, { capture: true, passive: false });
  /* Nothing is pressed by the face on the way off the ear: taps are ignored while
     it is black and for a moment after, so the last brush of a cheek does not
     hang up or mute. */
  for (const type of ['click', 'pointerdown', 'pointerup', 'mousedown']) {
    window.addEventListener(type, (e) => { if (earNode || (Date.now() - earLeftAt < 600 && earCase())) swallow(e); }, { capture: true });
  }
  async function toggleSpeaker() {
    const loud = !V.speaker;
    if (await routeTo(loud)) { V.speaker = loud; toast(loud ? 'Speaker on.' : 'Speaker off: sound comes from the top of the phone.', 'good'); return paint(true); }
    speakerMode();
  }
  async function speakerMode() {
    let outs = [];
    try { outs = (await md.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch { outs = []; }
    if (canPickOutput && outs.length > 1) {
      return Menu.open(document.querySelector('.vc-speaker') || document.body, outs.map((d, i) => ({ label: d.label || `Output ${i + 1}`, hint: d.deviceId === pref.out ? 'in use' : '',
        onClick: () => { Store.set('bell.vc.out', d.deviceId); for (const p of V.peers.values()) if (p.audio) p.audio.setSinkId(d.deviceId).catch(() => {}); toast(`Sound: ${d.label || 'changed'}.`, 'good'); } })), { title: 'Play the call on' });
    }
    confirmBox({ title: 'Speaker or phone', body: 'On this phone the browser cannot pick the speaker itself. To switch between loudspeaker, earpiece and headphones, use the volume buttons and the audio choice your phone shows (iPhone: Control Center, the AirPlay button; Android: the output button in the volume panel). Wired or Bluetooth headphones are used as soon as they are connected.', confirmLabel: 'OK' });
  }

  /* Full screen: the whole call. Where the browser has no full screen for a
     page (iPhone), the call fills the window instead. */
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  function toggleFull() {
    const node = document.querySelector('#vc-layer') || document.querySelector('.vc-call');
    if (!node) return;
    if (fsEl()) return exitFull();
    if (node.classList.contains('vc-max')) return exitFull();
    const req = node.requestFullscreen || node.webkitRequestFullscreen;
    if (req) { const r = req.call(node); if (r && r.catch) r.catch(() => node.classList.add('vc-max')); }
    else node.classList.add('vc-max');
    setTimeout(() => paint(true), 200);
  }
  function exitFull() {
    if (fsEl()) { const ex = document.exitFullscreen || document.webkitExitFullscreen; if (ex) try { ex.call(document); } catch { /* fine */ } }
    const node = document.querySelector('.vc-call'); if (node) node.classList.remove('vc-max');
  }
  document.addEventListener('fullscreenchange', () => paint(true));
  document.addEventListener('webkitfullscreenchange', () => paint(true));
  const isFull = () => !!fsEl() || !!document.querySelector('.vc-call.vc-max');

  /* In a test call there is nobody else: Hear Myself plays your microphone
     back to you, a moment late, so you can check the microphone and the
     speaker (use headphones, or it can whistle). */
  let echo = null;
  function hearMyself() {
    if (echo) { try { echo.stop(); } catch { /* gone */ } echo = null; return paint(true); }
    if (!V.mic) return toast('No microphone in this call.', 'bad');
    try {
      const AC = window.AudioContext || window.webkitAudioContext; const ctx = new AC();
      const src = ctx.createMediaStreamSource(new MediaStream([V.mic])); const delay = ctx.createDelay(1); delay.delayTime.value = 0.45;
      const gain = ctx.createGain(); gain.gain.value = 0.9;
      src.connect(delay); delay.connect(gain); gain.connect(ctx.destination);
      echo = { stop: () => { src.disconnect(); ctx.close(); } };
      toast('You should hear yourself a moment late. Use headphones to avoid a whistle.', 'good');
    } catch (err) { toast(`Could not play it back: ${err.message}`, 'bad'); }
    paint(true);
  }
  /* Call yourself: every device you are signed in on rings. */
  async function testCall(mode, anchor, delay = 0) {
    if (!mode) return Menu.open(anchor, [
      { label: 'Test Voice Call', onClick: () => testCall('voice') },
      { label: 'Test Video Call', onClick: () => testCall('video') },
      'sep',
      { label: 'Voice Call in 10 Seconds', hint: 'time to lock your phone', onClick: () => testCall('voice', null, 10) },
      { label: 'Video Call in 10 Seconds', hint: 'time to lock your phone', onClick: () => testCall('video', null, 10) },
    ], { title: 'Call yourself' });
    try { await api.post('/api/vc/test', { mode, delay }); } catch (err) { return toast(err.message, 'bad'); }
    if (delay) {
      /* A countdown, so the phone can be locked or the site closed before it rings. */
      $$('.vc-countdown').forEach((n) => n.remove());
      let left = delay;
      const num = el('b', { text: String(left) });
      const box = el('div.vc-countdown', { role: 'status' }, el('span', {}, 'Calling you in'), num, el('small', {}, 'Lock your phone or close the site now to see how the call arrives.'));
      document.body.append(box);
      const t = setInterval(() => { left -= 1; num.textContent = String(Math.max(0, left)); if (left <= 0) { clearInterval(t); box.remove(); checkInvites(); } }, 1000);
      return;
    }
    toast('Calling you on every device you are signed in on… Answer or decline anywhere.', 'good');
    checkInvites();
  }
  Staff.vcTestCall = testCall;

  async function invite() {
    if (!myMe().invite) return toast('Only the hosts can call people into this call.', 'bad');
    let people = [];
    try { people = (await api.get('/api/vc/people')).people; } catch (err) { return toast(err.message, 'bad'); }
    const inIt = new Set((V.call ? V.call.members : []).map((m) => m.who));
    const list = people.filter((p) => !inIt.has(p.who));
    if (!list.length) return toast('Everybody who can use voice chat is already here.', 'good');
    const picked = new Set();
    const done = await Staff.dialog({
      title: 'Call people into this call', saveLabel: 'Call',
      body: 'Their phone rings with Answer and Decline; on a computer they get a notification and a Join button.',
      fields: [el('div.vc-pick', {}, list.map((p) => el('label.check', {},
        el('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? picked.add(p.id) : picked.delete(p.id)) }),
        avatarNode(p.name, p.color, p.avatar, 'sm'), roleName(p.name, p.color, 'span'))))],
      onSave: () => (picked.size ? api.post(`/api/vc/${V.id}/invite`, { staff: Array.from(picked) }) : Promise.reject(new Error('Tick somebody first.'))),
    });
    if (done) { toast(`Calling ${done.invited.join(', ')}…`, 'good'); poll(); }
  }

  /* ------------------------------- hosting ------------------------------- */
  const moderate = async (who, action, extra = {}) => { try { V.call = (await api.post(`/api/vc/${V.id}/moderate`, { who, action, ...extra })).call; paint(true); } catch (err) { toast(err.message, 'bad'); } };
  /* Ask somebody to turn their camera or microphone on (it can never be forced on). */
  const askOn = (who, cam, mic) => { moderate(who, 'ask', { want: { cam, mic } }); const p = (V.call.members.find((x) => x.who === who) || {}).name || 'them'; toast(`Asked ${p.split(' ')[0]} to turn on ${cam && mic ? 'camera and microphone' : cam ? 'their camera' : 'their microphone'}.`, 'good'); };
  const allDo = async (action) => { try { V.call = (await api.post(`/api/vc/${V.id}/all`, { action })).call; paint(true); } catch (err) { toast(err.message, 'bad'); } };
  const roomsDo = async (body) => { try { V.call = (await api.post(`/api/vc/${V.id}/rooms`, body)).call; sendAudio(); sendVideo(); paint(true); return true; } catch (err) { toast(err.message, 'bad'); return false; } };
  const admit = async (who, ok, all) => { try { V.call = (await api.post(`/api/vc/${V.id}/admit`, { who, ok, all })).call; paint(true); } catch (err) { toast(err.message, 'bad'); } };
  const toggleHand = () => { const mine = V.call.members.find((x) => x.who === me()); api.put(`/api/vc/${V.id}/me`, { hand: !(mine && mine.hand) }).then(() => poll()).catch((err) => toast(err.message, 'bad')); };

  /* The meeting chat: one box that stays put while the rest of the screen is redrawn, so what you are typing is never lost. */
  function chatNode() {
    if (V.chatNode) return V.chatNode;
    const list = el('div.vc-chat-list', { role: 'log', 'aria-label': 'Meeting chat' });
    const input = el('textarea', { rows: 1, maxlength: 1000, placeholder: 'Write a message', 'aria-label': 'Message' });
    const all = el('input', { type: 'checkbox' });
    const allRow = el('label.check.vc-chat-all', { hidden: true }, all, el('span', {}, 'Send to every room'));
    const note = el('p.vc-chat-note', { hidden: true });
    const send = async () => {
      const text = input.value.trim(); if (!text || !V.id) return;
      try { await api.post(`/api/vc/${V.id}/chat`, { text, all: all.checked }); input.value = ''; poll(); } catch (err) { toast(err.message, 'bad'); }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    const form = el('form.vc-chat-form', { onsubmit: (e) => { e.preventDefault(); send(); } }, input, el('button.btn-primary.btn-sm', { type: 'submit', 'aria-label': 'Send' }, Icon('send')));
    V.chatNode = el('div.vc-chat', {}, list, note, allRow, form);
    Object.assign(V.chatNode, { _list: list, _note: note, _form: form, _all: allRow });
    refreshChat();
    return V.chatNode;
  }
  function refreshChat() {
    const n = V.chatNode; if (!n || !V.call) return;
    const m = myMe(), s = V.call.settings;
    const atEnd = n._list.scrollHeight - n._list.scrollTop - n._list.clientHeight < 60;
    fill(n._list, (V.chat || []).length ? V.chat.map((x) => el(`div.vc-msg${x.who === me() ? '.mine' : ''}`, {},
      el('div.vc-msg-top', {}, x.who === me() ? el('b', { text: 'You' }) : roleName(x.name, x.color || colorOfWho(x.who) || ''),   // the chat panel is light, like the staff chat: role colors as they are x.room === '*' ? el('small.vc-msg-all', {}, 'to every room') : null,
        el('small', { text: new Date(x.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }),
        m.co || x.who === me() ? el('button.vc-msg-x', { type: 'button', title: 'Remove this message', 'aria-label': 'Remove this message', onclick: () => api.del(`/api/vc/${V.id}/chat/${x.id}`).then(() => poll()).catch((err) => toast(err.message, 'bad')) }, '×') : null),
      el('p', { text: x.text }))) : el('p.vc-chat-empty', {}, `No messages yet. The chat is gone when the ${V.call && V.call.oneToOne ? 'call' : 'meeting'} ends.`));
    if (atEnd) n._list.scrollTop = n._list.scrollHeight;
    n._form.hidden = !m.chat;
    n._note.hidden = !!m.chat;
    n._note.textContent = m.chat ? '' : s.chat === 'off' ? 'Chat is turned off in this meeting.' : s.chat === 'hosts' ? 'Only the hosts can write in this meeting.' : 'Your role can read the chat but not write in it.';
    n._all.hidden = !(m.co && (V.call.rooms || []).length && m.chat);
  }
  const openChat = () => { V.unread = 0; };

  /* Recording: this computer draws everybody in the room onto one picture,
     mixes everybody's sound with it, and saves the file here when it is
     stopped -- nothing is uploaded. Everybody in the meeting is told, and
     sees who is recording, the whole time. */
  let rec = null;
  const canRecord = typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
  function startRec() {
    if (rec || !V.id) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; const ctx = new AC(); const dest = ctx.createMediaStreamDestination();
      const hooked = new Map();
      const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720; const g = canvas.getContext('2d');
      const draw = () => {
        /* sound: every voice in my room, and mine */
        const want = new Map();
        if (V.mic) want.set(`me:${V.mic.id}`, new MediaStream([V.mic]));
        for (const p of V.peers.values()) if (p.audio && p.audio.srcObject && sameRoom(p.who)) want.set(`${p.who}:${p.audio.srcObject.getTracks().map((x) => x.id).join()}`, p.audio.srcObject);
        for (const [k, s] of want) if (!hooked.has(k)) { try { const src = ctx.createMediaStreamSource(s); src.connect(dest); hooked.set(k, src); } catch { /* no sound from that one */ } }
        for (const [k, src] of hooked) if (!want.has(k)) { try { src.disconnect(); } catch { /* gone */ } hooked.delete(k); }
        /* picture: a grid of the people in my room */
        const people = (V.call ? V.call.members : []).filter((x) => sameRoom(x.who));
        const n = Math.max(1, people.length), cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), w = 1280 / cols, h = 720 / rows;
        g.fillStyle = '#111318'; g.fillRect(0, 0, 1280, 720);
        people.forEach((x, i) => {
          const cx = (i % cols) * w, cy = Math.floor(i / cols) * h;
          const v = x.who === me() ? (videoTrack() ? V.localVideo : null) : ((x.cam || x.screen) && V.peers.get(x.who) ? V.peers.get(x.who).video : null);
          g.fillStyle = '#1c1f27'; g.fillRect(cx + 4, cy + 4, w - 8, h - 8);
          if (v && v.readyState >= 2 && v.videoWidth) {
            const sc = Math.min((w - 8) / v.videoWidth, (h - 8) / v.videoHeight), dw = v.videoWidth * sc, dh = v.videoHeight * sc;
            try { g.drawImage(v, cx + (w - dw) / 2, cy + (h - dh) / 2, dw, dh); } catch { /* not ready */ }
          } else {
            const r = Math.min(w, h) * 0.18; g.fillStyle = '#39404f'; g.beginPath(); g.arc(cx + w / 2, cy + h / 2, r, 0, Math.PI * 2); g.fill();
            g.fillStyle = '#fff'; g.font = `600 ${Math.round(r * 0.8)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(x.name.split(/\s+/).map((y) => y[0] || '').slice(0, 2).join('').toUpperCase(), cx + w / 2, cy + h / 2);
          }
          g.font = '600 20px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
          const label = `${x.name}${x.mic ? '' : ' (muted)'}`; const tw = g.measureText(label).width;
          g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(cx + 12, cy + h - 44, tw + 16, 30); g.fillStyle = '#fff'; g.fillText(label, cx + 20, cy + h - 22);
        });
      };
      draw();
      const stream = canvas.captureStream(12); for (const a of dest.stream.getAudioTracks()) stream.addTrack(a);
      const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((x) => MediaRecorder.isTypeSupported(x)) || '';
      const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks = []; mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      const name = `${(V.call.name || 'Meeting').replace(/[^\w -]+/g, '').trim() || 'Meeting'} ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}`;
      mr.onstop = () => {
        const blob = new Blob(chunks, { type: mr.mimeType || 'video/webm' });
        if (blob.size) { const a = el('a', { href: URL.createObjectURL(blob), download: `${name}.${/mp4/.test(mr.mimeType) ? 'mp4' : 'webm'}` }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 30e3); toast('Recording saved to your downloads.', 'good'); }
        try { ctx.close(); } catch { /* closed */ }
      };
      mr.start(1000);
      rec = { mr, timer: setInterval(draw, 83), at: Date.now() };
      api.put(`/api/vc/${V.id}/me`, { recording: true }).then(() => poll()).catch(() => {});
      toast(Staff.me && Staff.me.isOwner ? 'Recording. Keep this tab on screen. The others get no pop-up, but a REC badge shows by your name.' : 'Recording. Everybody in the meeting can see that you are. Keep this tab on screen while recording.', 'good');
    } catch (err) { rec = null; toast(`Could not record: ${err.message}`, 'bad'); }
    paint(true);
  }
  function stopRec(leaving) {
    if (!rec) return;
    clearInterval(rec.timer); try { rec.mr.stop(); } catch { /* stopped */ } rec = null;
    if (V.id && !leaving) api.put(`/api/vc/${V.id}/me`, { recording: false }).then(() => poll()).catch(() => {});
    if (!leaving) paint(true);
  }
  async function toggleRec() {
    if (rec) return stopRec();
    if (!canRecord) return toast('This browser cannot record. Use Chrome, Edge or Firefox on a computer.', 'bad');
    if (!myMe().record) return toast(V.call.settings.record === 'off' ? 'Recording is turned off in this meeting.' : 'You cannot record this meeting.', 'bad');
    const quiet = Staff.me && Staff.me.isOwner;
    const body = quiet
      ? 'The others will not get a pop-up, but a REC badge still shows by your name the whole time. The file is saved on this computer when you stop or leave.'
      : 'Everybody in the meeting is told and sees that you are recording. The file is saved on this computer when you stop or leave.';
    if (await confirmBox({ title: 'Record this meeting?', body, confirmLabel: 'Start Recording' })) startRec();
  }

  /* Breakout rooms: how many, and whether to spread people over them now. */
  async function roomsDialog() {
    const c = V.call;
    if (c.rooms.length) {
      if (await confirmBox({ title: 'Close the breakout rooms?', body: 'Everybody comes back to the main room.', confirmLabel: 'Close Rooms', danger: true })) roomsDo({ action: 'close' });
      return;
    }
    const count = el('input', { type: 'number', min: 1, max: 8, value: 2 });
    const auto = el('input', { type: 'checkbox', checked: true });
    const saved = await Staff.dialog({ title: 'Breakout Rooms', saveLabel: 'Open Rooms',
      body: 'People in a room hear, see and chat with that room only. You can move people, visit any room, and close the rooms to bring everybody back.',
      fields: [
        el('label.field', {}, el('span', {}, 'How many rooms (1–8)'), count),
        el('label.check.vc-opt', {}, auto, el('span', {}, el('b', {}, 'Put people in rooms now'), el('small', {}, 'Spread evenly. Hosts stay in the main room. Off: everybody stays until moved.'))),
      ],
      onSave: () => api.post(`/api/vc/${V.id}/rooms`, { action: 'open', count: Number(count.value) || 2, assign: auto.checked ? 'auto' : 'none' }) });
    if (saved) { V.call = saved.call; sendAudio(); sendVideo(); paint(true); toast('Breakout rooms are open.', 'good'); }
  }
  const pickRoom = (anchor, who) => {
    const c = V.call, cur = who ? roomOf(who) : (myMe().room || '');
    Menu.open(anchor, [{ id: '', name: 'Main Room' }, ...c.rooms].map((r) => ({ label: r.name, hint: r.id === cur ? 'here now' : `${c.members.filter((x) => (x.room || '') === r.id).length} in it`,
      onClick: () => roomsDo(who ? { action: 'move', who, room: r.id } : { action: 'go', room: r.id }) })), { title: who ? 'Move to' : 'Go to' });
  };

  /* Microphone and camera for one person: turning either OFF is one press;
     turning either ON can only be asked for -- the person turns it on. */
  const avItems = (m) => {
    const out = [];
    if (m.cam && m.mic) out.push({ label: 'Turn Off Camera & Mic', onClick: () => moderate(m.who, 'offboth') });
    out.push(m.mic ? { label: `Mute ${m.name.split(' ')[0]}`, onClick: () => moderate(m.who, 'mute') } : { label: 'Ask to Turn On Mic', onClick: () => askOn(m.who, false, true) });
    out.push(m.cam ? { label: 'Turn Off Their Camera', onClick: () => moderate(m.who, 'camoff') } : { label: 'Ask to Turn On Camera', onClick: () => askOn(m.who, true, false) });
    if (!m.cam && !m.mic) out.push({ label: 'Ask to Turn On Camera & Mic', onClick: () => askOn(m.who, true, true) });
    return out;
  };
  function personMenu(m, anchor) {
    const first = m.name.split(' ')[0];
    const mm = myMe(), rooms = (V.call.rooms || []).length;
    if (!mm.host) {
      /* A co-host: everything but hosts and co-hosts. */
      return Menu.open(anchor, [
        ...avItems(m),
        m.hand ? { label: 'Lower Their Hand', onClick: () => moderate(m.who, 'lowerhand') } : null,
        m.screen ? { label: 'Stop Their Screen Share', onClick: () => moderate(m.who, 'screenoff') } : null,
        rooms ? { label: 'Move to a Room…', onClick: () => pickRoom(anchor, m.who) } : null,
        'sep',
        { label: `Remove ${first} from the Call`, danger: true, onClick: async () => { if (await confirmBox({ title: `Remove ${m.name}?`, body: 'They are cut off from the call and cannot join again unless invited.', confirmLabel: 'Remove', danger: true })) moderate(m.who, 'remove'); } },
      ].filter(Boolean), { title: m.name });
    }
    Menu.open(anchor, [
      m.hand ? { label: 'Lower Their Hand', onClick: () => moderate(m.who, 'lowerhand') } : null,
      rooms ? { label: 'Move to a Room…', onClick: () => pickRoom(anchor, m.who) } : null,
      mm.promote && !m.host ? (m.cohost ? { label: 'Remove as Co-host', onClick: () => moderate(m.who, 'uncohost') } : { label: 'Make Co-host', onClick: () => moderate(m.who, 'cohost') }) : null,
      ...avItems(m),
      m.screen ? { label: 'Stop Their Screen Share', onClick: () => moderate(m.who, 'screenoff') } : null,
      (mm.promote || (V.call.members.find((x) => x.who === me()) || {}).host) && !m.host ? { label: 'Make Host', hint: 'there is one host', onClick: async () => {
        if (await confirmBox({ title: `Make ${m.name} the host?`, body: 'A meeting has one host. The Host tag moves to them.', confirmLabel: 'Make Host' })) moderate(m.who, 'host');
      } } : null,
      'sep',
      { label: `Remove ${first} from the Call`, danger: true, onClick: async () => { if (await confirmBox({ title: `Remove ${m.name}?`, body: 'They are cut off from the call and cannot join again unless invited.', confirmLabel: 'Remove', danger: true })) moderate(m.who, 'remove'); } },
    ].filter(Boolean), { title: m.name });
  }
  async function callSettings() {
    const c = V.call, s = { ...c.settings };
    let privacy = c.privacy;
    const tick = (key, label, hint) => el('label.check.vc-opt', {}, el('input', { type: 'checkbox', checked: !!s[key], onchange: (e) => { s[key] = e.target.checked; } }), el('span', {}, el('b', {}, label), el('small', {}, hint)));
    const name = el('input', { name: 'name', type: 'text', maxlength: 60, value: c.name, autocomplete: 'off' });
    const saved = await Staff.dialog({
      title: c.oneToOne ? 'Call Settings' : 'Meeting Settings', saveLabel: 'Save',
      fields: [
        el('label.field', {}, el('span', {}, 'Name'), name),
        el('label.field', {}, el('span', {}, 'Who can join'), el('select', { onchange: (e) => { privacy = e.target.value; } },
          el('option', { value: 'public', selected: privacy === 'public' }, 'Public — anybody can join'),
          el('option', { value: 'private', selected: privacy === 'private' }, 'Private — only people invited'))),
        el('label.field', {}, el('span', {}, 'Who can call people in'), el('select', { onchange: (e) => { s.invite = e.target.value; } },
          el('option', { value: 'everyone', selected: s.invite === 'everyone' }, 'Everybody in the call'),
          el('option', { value: 'hosts', selected: s.invite === 'hosts' }, 'Hosts only'))),
        el('label.field', {}, el('span', {}, 'How many people'), el('input', { type: 'number', min: 2, max: 16, value: s.max, oninput: (e) => { s.max = Number(e.target.value) || s.max; } })),
        tick('video', 'Allow video', 'People may turn their camera on'),
        tick('screen', 'Allow screen sharing', 'People may share their screen'),
        tick('muteOnJoin', 'Mute people when they join', 'Hosts let them talk'),
        tick('unmute', 'People can unmute themselves', 'Off: only a host can let somebody talk'),
        tick('locked', 'Lock the call', 'Nobody new can join'),
        tick('waiting', 'Waiting room', 'New people wait until a host or co-host lets them in'),
        tick('hands', 'Allow raising hands', 'People may raise their hand'),
        tick('roomsChoose', 'People pick their own breakout room', 'Off: hosts put people in rooms'),
        el('label.field', {}, el('span', {}, 'Who can write in the chat'), el('select', { onchange: (e) => { s.chat = e.target.value; } },
          el('option', { value: 'everyone', selected: s.chat === 'everyone' }, 'Everybody'),
          el('option', { value: 'hosts', selected: s.chat === 'hosts' }, 'Hosts and co-hosts only'),
          el('option', { value: 'off', selected: s.chat === 'off' }, 'Nobody — chat off'))),
        el('label.field', {}, el('span', {}, 'Who can record'), el('select', { onchange: (e) => { s.record = e.target.value; } },
          el('option', { value: 'hosts', selected: s.record === 'hosts' }, 'Hosts and co-hosts'),
          el('option', { value: 'everyone', selected: s.record === 'everyone' }, 'Everybody whose role can record'),
          el('option', { value: 'off', selected: s.record === 'off' }, 'Nobody — recording off'))),
      ],
      onSave: () => api.put(`/api/vc/${V.id}/settings`, { name: name.value, privacy, settings: s }),
    });
    if (saved) { V.call = saved.call; paint(true); toast('Call settings saved.', 'good'); }
  }
  /* The red button in a meeting with other people in it: leave, or (hosts) end it for everybody.
     The host leaving chooses who is host next. */
  async function leaveMeeting() {
    const c = V.call, mine = c.members.find((x) => x.who === me()) || {};
    const rest = c.members.filter((x) => x.who !== me());
    if (!mine.host || !rest.length) return hangUp(true);
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } });
    const pick = async (who) => {
      back.remove();
      if (who) { try { await api.post(`/api/vc/${V.id}/moderate`, { who, action: 'host' }); } catch (err) { toast(err.message, 'bad'); } }
      hangUp(true);
    };
    back.append(el('div.modal.vc-handover', { role: 'dialog', 'aria-label': 'Choose the next host' },
      el('h3', {}, 'Who is the host after you leave?'),
      el('p', {}, 'The meeting keeps going. You are the host again if you come back.'),
      el('div.vc-pick', {}, rest.map((x) => el('button.vc-handrow', { type: 'button', onclick: () => pick(x.who) }, avatarNode(x.name, x.color, x.avatar, 'sm'), callName(x.name, x.color, 'span'), x.cohost ? el('small', {}, 'Co-host') : null))),
      el('div.modal-actions', {},
        el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'),
        el('button.btn', { type: 'button', onclick: () => pick('') }, 'Leave Without Choosing'))));
    document.body.append(back);
  }
  function endButton(anchor) {
    const c = V.call;
    if (!c || V.outgoing || c.oneToOne || c.test || c.members.length < 2) return hangUp(true);
    Menu.open(anchor, [
      { label: 'Leave Meeting', hint: 'the meeting keeps going', onClick: leaveMeeting },
      myMe().host ? { label: 'End Meeting for Everybody', danger: true, onClick: endForAll } : null,
    ].filter(Boolean), { title: c.name });
  }
  async function endForAll() {
    if (!(await confirmBox({ title: 'End the meeting for everybody?', body: 'Everybody in it is disconnected.', confirmLabel: 'End Meeting', danger: true }))) return;
    try { await api.post(`/api/vc/${V.id}/end`); } catch (err) { return toast(err.message, 'bad'); }
    hangUp(false); toast('Call ended.', 'good');
  }

  /* -------------------------------- drawing -------------------------------- */
  let host = null;
  function tile(m, extra = '') {
    const mine = m.who === me();
    const p = V.peers.get(m.who);
    const showing = mine ? !!videoTrack() : (m.cam || m.screen);
    let video = null;
    if (showing) {
      if (mine) {
        if (!V.localVideo) V.localVideo = el('video', { autoplay: true, playsinline: true, muted: true });
        V.localVideo.muted = true;
        V.localVideo.classList.toggle('mirror', !!V.cam && !V.screen && V.facing === 'user');
        const t = videoTrack();
        if (!V.localVideo.srcObject || V.localVideo.srcObject.getTracks()[0] !== t) V.localVideo.srcObject = new MediaStream([t]);
        video = V.localVideo;
      } else if (p) {
        if (!p.video) p.video = el('video', { autoplay: true, playsinline: true, muted: true });
        if (p.video.srcObject !== p.stream) p.video.srcObject = p.stream;
        video = p.video;
      }
      if (video && video.play) { const r = video.play(); if (r && r.catch) r.catch(() => {}); }
    }
    const state = mine ? '' : !p ? 'Connecting…' : ['failed', 'disconnected'].includes(p.pc.connectionState) ? 'Could not connect' : p.pc.connectionState === 'connected' ? '' : 'Connecting…';
    const talking = mine ? V.mic && V.micOn : m.mic;
    /* In a two-person call the small picture in the corner swaps with the big one when pressed. */
    const pip = extra === '.pip';
    const node = el(`div.vc-tile${showing ? '.has-video' : ''}${m.screen ? '.screen' : ''}${V.pinned === m.who ? '.pinned' : ''}${mine ? '.self' : ''}${Speak.on.has(m.who) ? '.speaking' : ''}${extra}`, {
      dataset: { who: m.who },
      /* No camera: the tile takes a dark shade of their role color, like a Discord banner. */
      style: !showing && /#[0-9a-f]{6}/i.test(m.color || '') ? `--tint:${/#[0-9a-f]{6}/i.exec(m.color)[0]}` : null,
      title: extra ? (pip ? 'Press to swap' : '') : V.pinned === m.who ? 'Click to make everybody the same size' : 'Click to make bigger',
      onclick: (e) => { if (e.target.closest('button')) return; if (extra) { if (pip) { V.swap = !V.swap; paint(true); } return; } V.pinned = V.pinned === m.who ? null : m.who; paint(true); },
    },
      video || el('div.vc-face', {}, avatarNode(m.name, m.color, m.avatar)),
      video && !pip ? el('button.vc-tile-fs', { type: 'button', title: 'Full screen', 'aria-label': `${m.name} full screen`, onclick: () => {
        const r = video.requestFullscreen || video.webkitRequestFullscreen; if (r) r.call(video); else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
        /* Somebody's video or shared screen full screen: the phone may turn sideways for it (a shared screen is wide). Upright again after. */
        setTimeout(() => { try { if (document.fullscreenElement && screen.orientation && screen.orientation.lock) screen.orientation.lock('any').catch(() => {}); } catch { /* fine */ } }, 300);
        const back = () => { if (!document.fullscreenElement) { document.removeEventListener('fullscreenchange', back); if (window.Landscape) Landscape.exit(); } };
        document.addEventListener('fullscreenchange', back);
      } }, Icon('expand')) : null,
      el('div.vc-label', {},
        talking ? null : el('span.vc-muted', { title: m.forcedMute ? 'Muted by a host' : 'Muted' }, Icon('micoff')),
        el('span.vc-name', {}, callName(mine ? `${m.name} (you)` : m.name, m.color, 'span')),
        m.deaf ? el('span.vc-muted', { title: 'Deafened' }, Icon('deaf')) : null,
        !mine && isMutedForMe(m.who) ? el('span.vc-muted', { title: 'Muted for you' }, Icon('speaker')) : null,
        mine ? null : qualityNode(m.who),
        m.hand ? el('span.vc-handup', { title: 'Hand raised' }, Icon('hand')) : null,
        (m.host || m.cohost) && !(V.call && V.call.oneToOne) ? el('small', {}, m.host ? 'Host' : 'Co-host') : null,
        m.screen ? el('small', {}, 'sharing screen') : null,
        state ? el('small.vc-state', { text: state }) : null));
    return volumeTrigger(node, m);
  }
  const btn = (on, icon, offIcon, label, onclick, { cls = '', off = false, title = '' } = {}) =>
    el(`button.vc-btn${on ? '.on' : ''}${cls}`, { type: 'button', title: title || label, 'aria-label': label, 'aria-pressed': on ? 'true' : 'false', disabled: off, onclick }, Icon(on ? icon : offIcon), el('span', { text: label }));

  function paint(force = false) {
    if (!V.id) return;
    if (!host || Staff.current !== 'vc') return;
    const c = V.call, m = myMe(), small = phone();
    const key = JSON.stringify([c, Array.from(V.peers.values()).map((p) => [p.who, p.pc.connectionState, !!p.stream.getTracks().length]), !!V.mic, V.micOn, !!V.cam, !!V.screen, V.pinned, small, isFull(), V.hidden, !!V.outgoing, !!echo, V.panel, !!rec, V.unread || 0, !!V.swap, !!V.deaf, Array.from(V.peers.values()).map((p) => p.q || '').join(), Array.from(mutedForMe).join()]);
    if (!force && key === V.lastPaint) return;
    V.lastPaint = key;
    const wasMax = !!document.querySelector('.vc-call.vc-max');
    const micOn = !!(V.mic && V.micOn);
    /* With breakout rooms open, the screen shows the people in my room. */
    const roomy = (c.rooms || []).length > 0;
    const inMine = (x) => !roomy || (x.room || '') === (m.room || '');
    const myRoomName = roomy ? ((c.rooms.find((r) => r.id === m.room) || {}).name || 'Main Room') : '';
    const mineNow = c.members.find((x) => x.who === me()) || {};
    const recBy = c.members.filter((x) => x.recording).map((x) => (x.who === me() ? 'You' : x.name.split(' ')[0]));
    const others = c.members.filter((x) => x.who !== me() && inMine(x));
    const anyVideo = !!videoTrack() || others.some((x) => x.cam || x.screen);
    const connecting = others.some((x) => { const pr = V.peers.get(x.who); return !pr || pr.pc.connectionState !== 'connected'; });
    const members = c.members.filter(inMine).sort((a, b) => (a.who === V.pinned ? -1 : b.who === V.pinned ? 1 : 0));
    /* Who is on the call, and how to add people: Add People is the first thing in the list. */
    const prow = (x) => volumeTrigger(el(`div.vc-prow${Speak.on.has(x.who) ? '.speaking' : ''}`, { dataset: { who: x.who } },
      el('span.vc-pav', {}, avatarNode(x.name, x.color, x.avatar, 'sm')),
      el('div.vc-pname', {}, roleName(x.who === me() ? `${x.name} (you)` : x.name, x.color, 'span'), !c.oneToOne && (x.host || x.cohost) ? el('small', {}, x.host ? 'Host' : 'Co-host') : null),
      x.recording ? el('span.vc-recdot', { title: 'Recording' }, 'REC') : null,
      x.hand ? el('span.vc-handup', { title: 'Hand raised' }, Icon('hand')) : null,
      x.deaf ? el('span.vc-off', { title: 'Deafened' }, Icon('deaf')) : x.mic ? Icon('mic') : el('span.vc-off', { title: x.forcedMute ? 'Muted by a host' : 'Muted' }, Icon('micoff')),
      x.cam || x.screen ? Icon(x.screen ? 'screen' : 'camera') : null,
      x.who !== me() ? qualityNode(x.who) : null,
      x.who !== me() ? el('button.btn-quiet.btn-sm.vc-pvol', { type: 'button', title: `Volume for ${x.name}`, 'aria-label': `Volume for ${x.name}`, onclick: (e) => volumeMenu(x, e.currentTarget) }, Icon(isMutedForMe(x.who) ? 'micoff' : 'speaker')) : null,
      m.co && x.who !== me() && !c.oneToOne && (m.host || !x.host) ? el('button.btn-quiet.btn-sm.vc-pmenu', { type: 'button', 'aria-label': `Options for ${x.name}`, onclick: (e) => personMenu(x, e.currentTarget) }, Icon('more')) : null), x);
    /* Raised hands first, in the order they went up. */
    const byHand = (list) => list.slice().sort((a, b) => (a.hand || Infinity) - (b.hand || Infinity));
    const hands = c.members.filter((x) => x.hand).length;
    const people = el('div.vc-people-panel', {},
      m.invite ? el('button.btn-primary.vc-addpeople', { type: 'button', onclick: invite }, Icon('plus'), el('span', {}, 'Add People')) : null,
      /* Hosts and co-hosts: everybody at once. */
      m.co && !c.oneToOne ? el('div.vc-hostbar', {},
        el('button.btn-sm', { type: 'button', onclick: () => allDo('mute') }, 'Mute All'),
        !c.settings.unmute || c.members.some((x) => x.forcedMute) ? el('button.btn-sm', { type: 'button', onclick: () => allDo('unmute') }, 'Let All Talk') : null,
        hands ? el('button.btn-sm', { type: 'button', onclick: () => allDo('lowerhands') }, 'Lower All Hands') : null,
        el('button.btn-sm', { type: 'button', onclick: () => allDo('camsoff') }, 'Cameras Off'),
        m.rooms ? el('button.btn-sm', { type: 'button', onclick: roomsDialog }, roomy ? 'Close Rooms' : 'Breakout Rooms') : null,
        m.host ? el('button.btn-sm', { type: 'button', onclick: callSettings }, 'Settings') : null) : null,
      c.waiting.length ? el('div.vc-waiting', {},
        el('h3', {}, `Waiting to be let in · ${c.waiting.length}`),
        c.waiting.length > 1 ? el('button.btn-sm', { type: 'button', onclick: () => admit('', true, true) }, 'Let Everybody In') : null,
        c.waiting.map((x) => el('div.vc-prow', {}, avatarNode(x.name, x.color, x.avatar, 'sm'), el('div.vc-pname', {}, callName(x.name, x.color, 'span')),
          el('button.btn-primary.btn-sm', { type: 'button', onclick: () => admit(x.who, true) }, 'Let In'),
          el('button.btn-sm', { type: 'button', onclick: () => admit(x.who, false) }, 'Deny')))) : null,
      !roomy ? [el('h3', {}, `In the meeting · ${c.members.length}`.replace('meeting', c.oneToOne ? 'call' : 'meeting')), byHand(c.members).map(prow)]
        : [{ id: '', name: 'Main Room' }, ...c.rooms].map((r) => {
          const inIt = c.members.filter((x) => (x.room || '') === r.id);
          return [el('h3.vc-roomhead', {}, el('span', { text: `${r.name} · ${inIt.length}` }),
            (m.room || '') === r.id ? el('small', {}, 'you are here') : m.pickRoom ? el('button.btn-sm', { type: 'button', onclick: () => roomsDo({ action: 'go', room: r.id }) }, 'Join') : null),
          byHand(inIt).map(prow)];
        }),
      c.invited.length ? el('p.vc-invited', {}, `Ringing: ${c.invited.map((p) => p.name).join(', ')}`) : null);
    /* What the call is doing: calling, connecting, or how long it has been on. */
    const status = V.outgoing ? `Calling… ${V.outgoing.video ? '(video)' : ''}`.trim()
      : c.test && !others.length ? 'Test call — only you. Leave hangs up'
      : !others.length ? (roomy ? `${myRoomName} — nobody else here` : 'Waiting for others…') : connecting ? 'Connecting…' : clockText();
    const timer = () => el('span.vc-timer', { text: status });
    const badges = () => [recBy.length ? el('span.vc-rec', { title: `${recBy.join(', ')} recording` }, el('i'), `REC · ${recBy.join(', ')}`) : null, roomy ? el('span.vc-roomtag', { text: myRoomName }) : null, V.deaf ? el('span.vc-deaftag', {}, Icon('deaf'), 'Deafened') : null];
    const meeting = !c.oneToOne && !c.test && !V.outgoing;
    /* Chat is in every call, not only meetings (not while it is still ringing, or a test call). */
    const chatty = !c.test && !V.outgoing;
    const chatLabel = c.oneToOne ? 'Chat' : 'Meeting Chat';
    /* Two people with video: the other person fills the screen, you are a small
       picture in the corner (press it to swap). */
    const duo = anyVideo && members.length === 2 && !V.pinned && !members.some((x) => x.screen) && !V.screen && !V.outgoing;
    const duoView = () => {
      const mineM = members.find((x) => x.who === me()), them = members.find((x) => x.who !== me());
      const [big, small2] = V.swap ? [mineM, them] : [them, mineM];
      return el('div.vc-duo', {}, tile(big, '.main'), tile(small2, '.pip'));
    };
    /* A round button with its word under it -- on a phone and on a computer alike. */
    const key2 = (icon, label, onclick, { on = false, off = false, cls = '', title = '' } = {}) => el(`button.vc-key${on ? '.on' : ''}${cls}`, { type: 'button', title: title || label, 'aria-label': label, 'aria-pressed': on ? 'true' : 'false', disabled: off, onclick }, el('span.vc-key-i', {}, Icon(icon)), el('span.vc-key-t', { text: label }));
    const end = el('button.vc-end', { type: 'button', 'aria-label': V.outgoing ? 'Cancel the call' : 'End call', title: V.outgoing ? 'Cancel' : 'End call', onclick: (e) => endButton(e.currentTarget) }, Icon('phone'));
    const showPeople = () => { const back = el('div.modal-back', { onclick: (ev) => { if (ev.target === back) back.remove(); } }, el('div.modal', {}, people, el('div.modal-actions', {}, el('button.btn-primary', { type: 'button', onclick: () => back.remove() }, 'Close')))); document.body.append(back); };
    const showChat = () => {
      openChat();
      const back = el('div.modal-back.vc-chatmodal', { onclick: (ev) => { if (ev.target === back) back.remove(); } }, el('div.modal', {}, el('h3', {}, chatLabel), chatNode(), el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Close'))));
      document.body.append(back); paint(true);
    };
    const moreItems = () => [
      small ? { label: V.deaf ? 'Undeafen' : 'Deafen', hint: 'hear nobody', onClick: toggleDeaf } : null,
      { label: 'People', onClick: showPeople },
      meeting && small && (m.hand || mineNow.hand) ? { label: mineNow.hand ? 'Lower Hand' : 'Raise Hand', onClick: toggleHand } : null,
      meeting && !small && m.record && canRecord ? { label: rec ? 'Stop Recording' : 'Record Meeting', onClick: toggleRec } : null,
      meeting && m.pickRoom && roomy ? { label: 'Change Room…', onClick: () => pickRoom(document.querySelector('.mt-mid, .vc-pad') || document.body) } : null,
      meeting && m.rooms ? { label: roomy ? 'Close Breakout Rooms' : 'Breakout Rooms', onClick: roomsDialog } : null,
      canScreen && m.screen ? { label: V.screen ? 'Stop Sharing' : 'Share Screen', onClick: toggleScreen } : null,
      V.cam || V.screen ? { label: 'Voice Only', onClick: voiceOnly } : null,
      V.cam && small ? { label: 'Flip Camera', onClick: flipCam } : null,
      c.test ? { label: echo ? 'Stop Hearing Myself' : 'Hear Myself', onClick: hearMyself } : null,
      { label: 'Devices', onClick: devices },
      { label: isFull() ? 'Exit Full Screen' : 'Full Screen', onClick: toggleFull },
      m.host && !c.oneToOne ? 'sep' : null,
      m.host && !c.oneToOne ? { label: 'Meeting Settings', onClick: callSettings } : null,
      m.host && !c.oneToOne ? { label: 'End Meeting for Everybody', danger: true, onClick: endForAll } : null,
    ].filter(Boolean);
    /* The face(s) in the middle of a voice call: who you are calling or talking to. */
    const target = V.outgoing ? (V.outgoing.people || [V.outgoing.to]) : others.length ? others : c.members;
    const faces = target.slice(0, 3);
    const title = V.outgoing ? V.outgoing.to.name : !others.length ? c.name : others.length === 1 ? others[0].name : `${others.slice(0, 2).map((x) => x.name.split(' ')[0]).join(', ')}${others.length > 2 ? ` and ${others.length - 2} more` : ''}`;
    const voice = () => el('div.vc-voice', {},
      el(`div.vc-faces.n${faces.length}${V.outgoing ? '.calling' : ''}`, {}, faces.map((x) => volumeTrigger(el(`span.vc-face-w${Speak.on.has(x.who) ? '.speaking' : ''}`, { dataset: { who: x.who } }, avatarNode(x.name, x.color, x.avatar, 'xl'), x.deaf && x.who !== me() ? el('i.vc-face-mute', { title: 'Deafened' }, Icon('deaf')) : x.mic === false && x.who !== me() ? el('i.vc-face-mute', { title: 'Muted' }, Icon('micoff')) : null), x))),
      /* One person: their name in their role color (lifted to read on the dark screen). Several: plain. */
      el('div.vc-voice-name', {}, target.length === 1 && !(V.outgoing && (V.outgoing.people || []).length > 1) ? callName(title, target[0].color) : el('b', { text: title })),
      timer());
    const grid = () => el(`div.vc-grid.n${Math.min(members.length, 6)}${V.pinned ? '.has-pin' : ''}`, {}, members.map((x) => tile(x)));

    if (small) {
      /* A phone, like the phone's own call screen: who and how long at the
         top, the buttons in the middle of the screen, the red button under
         them. With video on, the videos fill the screen behind them. */
      const pad = el('div.vc-pad', {},
        key2(micOn ? 'mic' : 'micoff', micOn ? 'Mute' : 'Unmute', toggleMic, { on: !micOn && !!V.mic, off: !m.speak && !micOn }),
        key2('speaker', 'Speaker', toggleSpeaker, { cls: '.vc-speaker', on: V.speaker }),
        key2(V.cam ? 'camera' : 'camoff', 'Video', toggleCam, { on: !!V.cam, off: !m.video && !V.cam }),
        m.invite && !V.outgoing ? key2('plus', 'Add People', invite) : key2('gear', 'Devices', devices),
        chatty ? el('span.vc-keyw', {}, key2('chat', 'Chat', showChat), V.unread ? el('i.vc-keybadge', { text: String(V.unread) }) : null) : key2('people', 'People', showPeople, { off: !!V.outgoing }),
        key2('more', 'More', (e) => Menu.open(e.currentTarget, moreItems(), { title: c.name })));
      const head = el('div.vc-phonetop', {},
        el('button.vc-round.small', { type: 'button', 'aria-label': 'Put the call away', title: 'Put the call away (it keeps going)', onclick: () => { V.hidden = true; floating(); Staff.go(Staff.lastNonVc || 'home'); } }, Icon('down')),
        el('span.vc-phonekind', { text: `PSH Bell · ${anyVideo || (V.outgoing && V.outgoing.video) ? 'Video call' : 'Voice call'}` }),
        el('button.vc-round.small', { type: 'button', 'aria-label': isFull() ? 'Exit full screen' : 'Full screen', onclick: toggleFull }, Icon(isFull() ? 'shrink' : 'expand')));
      /* Drawn on a layer of its own straight on the page, not inside the
         section: inside it, the section's own scrolling box cut the call
         screen off and the buttons could not be reached. */
      fill(host);
      fill(phoneLayer(), el(`div.vc-call.phone${anyVideo ? '.video' : '.voice'}${duo ? '.duo' : ''}`, {},
        head,
        duo ? duoView() : anyVideo ? grid() : voice(),
        anyVideo ? el('div.vc-video-status', {}, timer(), badges()) : el('div.vc-voice-badges', {}, badges()),
        el('div.vc-controls', {}, pad, end)));
      document.body.classList.add('vc-oncall');
      return;
    }

    /* A computer, like Meet or Zoom: the call takes the whole window on a
       dark stage. Everybody is a tile (their video, or their picture). One
       bar along the bottom: the call's name and time on the left, the round
       buttons in the middle, people / add / full screen on the right. The
       people list is a panel at the side, opened and closed from the bar. */
    const tb = (icon, label, onclick, { on = false, off = false, warn = false, title = '' } = {}) => el(`button.mt-btn${on ? '.on' : ''}${warn ? '.warn' : ''}`, { type: 'button', title: title || label, 'aria-label': label, 'aria-pressed': on ? 'true' : 'false', disabled: off, onclick }, Icon(icon));
    const count = c.members.length, shown = members.length;
    const stage = V.outgoing
      ? voice()
      : duo ? duoView()
      : el(`div.mt-grid.n${Math.min(shown, 9)}${V.pinned ? '.has-pin' : ''}`, {}, members.map((x) => tile(x)));
    fill(host);
    fill(phoneLayer(), el(`div.vc-call.meet${V.panel ? '.with-panel' : ''}`, {},
      el('div.mt-main', {},
        el('div.mt-stage', {}, stage),
        V.panel ? el('aside.mt-panel', {},
          el('div.mt-panel-head', {}, el('b', {}, V.panel === 'chat' ? chatLabel : 'People'), el('button.mt-x', { type: 'button', 'aria-label': 'Close', onclick: () => { V.panel = false; paint(true); } }, '×')),
          V.panel === 'chat' ? chatNode() : people) : null),
      el('div.mt-bar', {},
        el('div.mt-left', {}, c.oneToOne && others.length === 1 ? callName(others[0].name, others[0].color) : el('b', { text: c.name }), timer(), badges()),
        el('div.mt-mid', {},
          tb(micOn ? 'mic' : 'micoff', micOn ? 'Mute' : 'Unmute', toggleMic, { warn: !micOn, off: !m.speak && !micOn, title: !m.speak ? (m.forcedMute ? 'A host muted you' : 'Your role cannot talk') : (micOn ? 'Mute' : 'Unmute') }),
          tb(V.deaf ? 'deaf' : 'headset', V.deaf ? 'Undeafen' : 'Deafen', toggleDeaf, { warn: !!V.deaf, title: V.deaf ? 'Undeafen (you hear nobody)' : 'Deafen: hear nobody' }),
          tb(V.cam ? 'camera' : 'camoff', V.cam ? 'Stop video' : 'Start video', toggleCam, { on: !!V.cam, off: !m.video && !V.cam }),
          canScreen ? tb('screen', V.screen ? 'Stop sharing' : 'Share screen', toggleScreen, { on: !!V.screen, off: !m.screen && !V.screen }) : null,
          c.test ? tb('headset', echo ? 'Stop hearing myself' : 'Hear myself', hearMyself, { on: !!echo }) : null,
          meeting && (m.hand || mineNow.hand) ? tb('hand', mineNow.hand ? 'Lower hand' : 'Raise hand', toggleHand, { on: !!mineNow.hand }) : null,
          meeting && m.record && canRecord ? tb('record', rec ? 'Stop recording' : 'Record', toggleRec, { on: !!rec }) : null,
          tb('more', 'More', (e) => Menu.open(e.currentTarget, moreItems(), { title: c.name })),
          el('button.mt-leave', { type: 'button', title: V.outgoing ? 'Cancel the call' : 'Leave the call', 'aria-label': V.outgoing ? 'Cancel the call' : 'Leave the call', onclick: (e) => endButton(e.currentTarget) }, Icon('phone'))),
        el('div.mt-right', {},
          m.invite && !V.outgoing ? tb('plus', 'Add people', invite) : null,
          chatty ? el('button.mt-btn.mt-people', { type: 'button', title: 'Chat', 'aria-label': 'Chat', 'aria-pressed': V.panel === 'chat' ? 'true' : 'false', onclick: () => { V.panel = V.panel === 'chat' ? false : 'chat'; openChat(); paint(true); } }, Icon('chat'), V.unread ? el('i.new', { text: String(V.unread) }) : null) : null,
          el('button.mt-btn.mt-people', { type: 'button', title: 'People', 'aria-label': 'People', 'aria-pressed': V.panel === 'people' ? 'true' : 'false', onclick: () => { V.panel = V.panel === 'people' ? false : 'people'; paint(true); } }, Icon('people'), el('i', { text: String(count + (c.waiting.length ? c.waiting.length : 0)) })),
          tb(isFull() ? 'shrink' : 'expand', isFull() ? 'Exit full screen' : 'Full screen', toggleFull),
          tb('down', 'Back to the console (the call keeps going)', () => { V.hidden = true; floating(); Staff.go(Staff.lastNonVc || 'home'); })))));
    document.body.classList.add('vc-oncall');
  }


  /* The list of calls, when you are not in one. */
  let listData = null, histData = null, histAt = 0;
  async function paintList(force = false) {
    if (!host || V.id) return;
    let data;
    try { data = await api.get('/api/vc'); } catch (err) { return fill(host, el('div.notice.bad', { text: err.message })); }
    V.ice = data.ice || V.ice; V.can = data.can || {}; listData = data;
    /* The call log changes rarely: asked for every 20 seconds, or at once after doing something. */
    if (force || !histAt || Date.now() - histAt > 20e3) { try { histData = await api.get('/api/vc/history'); histAt = Date.now(); } catch { /* keep what was there */ } }
    const hist = histData;
    if (!host || V.id) return;
    const key = JSON.stringify([data.calls, data.can, hist]);
    if (!force && key === V.lastPaint && host.querySelector('.vc-list, .vc-empty')) return;
    V.lastPaint = key;
    const card = (c) => el(`div.vc-card${c.invitedMe ? '.invited' : ''}`, {},
      el('div.vc-card-top', {}, el('b', { text: c.name }), el(`span.pill${c.privacy === 'private' ? '.high' : '.open'}`, { text: c.privacy === 'private' ? 'Private' : 'Public' }),
        c.settings.locked ? el('span.pill', {}, 'Locked') : null, c.invitedMe ? el('span.pill', {}, 'You are invited') : null),
      el('div.vc-people', {}, c.members.length ? c.members.map((m) => el('span.vc-person', {}, avatarNode(m.name, m.color, m.avatar, 'sm'), roleName(m.name, m.color, 'span'), m.host ? el('small', {}, 'Host') : null, m.mic ? null : Icon('micoff')))
        : el('small', {}, 'Nobody in it yet')),
      el('div.vc-card-acts', {},
        el('button.btn-primary.btn-sm', { type: 'button', onclick: () => join(c.id) }, Icon('headset'), el('span', {}, 'Join with Voice')),
        data.can.video && c.settings.video ? el('button.btn-sm', { type: 'button', onclick: () => join(c.id, { cam: true }) }, Icon('camera'), el('span', {}, 'Join with Video')) : null));
    fill(host,
      data.calls.length ? el('div.vc-list', {}, data.calls.map(card))
        : el('section.panel.vc-empty', {}, el('div.empty', {}, data.can.start ? 'No calls right now. Start one and others can join.' : 'No calls right now.')),
      historyPanels(hist));
    /* Seen now: the missed ones stop counting as new the next time. */
    api.post('/api/vc/history/seen').catch(() => {});
    /* ...and the number on Voice Chat goes straight away, not at the next check. */
    if (Staff.pips && Staff.pips.vc) { Staff.pips.vc = 0; if (Staff.overview) Staff.overview.missedCalls = 0; if (Staff.paintPips) Staff.paintPips(); }
    const head = document.querySelector('.vc-start'); if (head) head.hidden = !data.can.start;
  }

  /* Voicemail: nobody answered a voice call, so the caller can leave a message of up to a minute.
     Recording starts by itself, with a buzz and no tone. */
  async function leaveVoicemail(to, declined) {
    const first = to.name.split(' ')[0];
    if (typeof MediaRecorder === 'undefined' || !md) return toast(`${declined ? `${to.name} declined.` : `No answer from ${to.name}.`}`, '');
    let stream = null, mr = null, timer = null, started = 0, done = false;
    const chunks = [];
    const clock = el('b.vc-vm-clock', { text: '0:00' });
    const state = el('p.vc-vm-state', {}, 'Starting…');
    const sendBtn = el('button.btn-primary', { type: 'button', disabled: true }, 'Send');
    const close = () => { done = true; clearInterval(timer); if (stream) stream.getTracks().forEach((x) => x.stop()); back.remove(); };
    const back = el('div.modal-back', {}, el('div.modal.vc-vm', { role: 'dialog', 'aria-label': 'Leave a voicemail' },
      el('h3', {}, declined ? `${first} can’t talk right now` : `${first} didn’t answer`),
      el('p', {}, `Leave a voicemail for ${to.name} — up to a minute. They get it in Voice Chat.`),
      el('div.vc-vm-rec', {}, el('i'), clock), state,
      el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => { if (mr && mr.state !== 'inactive') { mr.onstop = null; try { mr.stop(); } catch { /* stopped */ } } close(); } }, 'Cancel'), sendBtn)));
    document.body.append(back);
    try { stream = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { state.textContent = 'The microphone could not be used, so no voicemail can be recorded.'; return; }
    if (done) return stream.getTracks().forEach((x) => x.stop());
    /* No tone: these moments only vibrate. */
    try { if (navigator.vibrate) navigator.vibrate(120); else if (/iPhone|iPad|iPod/.test(navigator.userAgent)) iosTap(); } catch { /* fine */ }
    await new Promise((r) => setTimeout(r, 450));
    if (done) return;
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((x) => MediaRecorder.isTypeSupported(x)) || '';
    try { mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined); } catch { state.textContent = 'This browser cannot record a voicemail.'; return; }
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = async () => {
      const seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
      clearInterval(timer); stream.getTracks().forEach((x) => x.stop());
      state.textContent = 'Sending…'; sendBtn.disabled = true;
      try {
        const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
        const res = await fetch(`/api/vc/voicemail?to=${to.id}&seconds=${seconds}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': (mr.mimeType || 'audio/webm').split(';')[0] }, body: blob });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))).error) || 'It could not be sent.');
        close(); toast(`Voicemail sent to ${to.name}.`, 'good');
      } catch (err) { state.textContent = err.message; }
    };
    mr.start(); started = Date.now();
    state.textContent = 'Recording. Press Send when you are done.'; sendBtn.disabled = false;
    sendBtn.onclick = () => { if (mr.state !== 'inactive') mr.stop(); };
    timer = setInterval(() => { const s = Math.floor((Date.now() - started) / 1000); clock.textContent = `0:${String(Math.min(s, 60)).padStart(2, '0')}`; if (s >= 60 && mr.state !== 'inactive') mr.stop(); }, 250);
  }

  /* Recent calls and voicemails, under the list of calls. */
  function historyPanels(h) {
    if (!h) return null;
    const when = (iso) => ago(iso);
    const len = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);
    const what = (c) => (c.outcome === 'answered' ? (c.seconds ? len(c.seconds) : 'Answered') : c.out ? (c.outcome === 'declined' ? 'Declined' : 'No answer') : (c.outcome === 'declined' ? 'You declined' : 'Missed'));
    const vm = h.voicemail.length ? el('section.panel.vc-hist', {},
      el('h3', {}, 'Voicemail', h.unheard ? el('span.pill.high', { text: `${h.unheard} new` }) : null),
      h.voicemail.map((v) => el(`div.vc-hrow${v.heard ? '' : '.fresh'}`, {},
        avatarNode(v.from.name, v.from.color, v.from.avatar, 'sm'),
        el('div.vc-hwho', {}, roleName(v.from.name, v.from.color || ''), el('small', { text: `${when(v.at)} · ${len(v.seconds)}${v.heard ? '' : ' · new'}` })),
        el('audio', { controls: true, preload: 'none', src: `/api/vc/voicemail/${v.id}/audio` }),
        el('button.btn-sm', { type: 'button', title: `Call ${v.from.name} back`, onclick: () => callPerson(v.from.id, false) }, 'Call Back'),
        el('button.btn-sm.btn-danger', { type: 'button', onclick: async () => { if (await confirmBox({ title: 'Delete this voicemail?', body: `From ${v.from.name}. It cannot be brought back.`, confirmLabel: 'Delete', danger: true })) { await api.del(`/api/vc/voicemail/${v.id}`).catch((err) => toast(err.message, 'bad')); paintList(true); } } }, 'Delete')))) : null;
    const calls = h.calls.length ? el('section.panel.vc-hist', {},
      el('h3', {}, 'Recent Calls', h.missed ? el('span.pill.high', { text: `${h.missed} missed` }) : null),
      h.calls.map((c) => el(`div.vc-hrow${c.fresh ? '.fresh' : ''}${!c.out && c.outcome === 'missed' ? '.missed' : ''}`, {},
        avatarNode(c.person.name, c.person.color, c.person.avatar, 'sm'),
        el('div.vc-hwho', {}, roleName(c.person.name, c.person.color || ''),
          el('small', { text: `${c.out ? 'You called' : 'Called you'} · ${c.video ? 'video' : 'voice'} · ${what(c)}${c.voicemail ? ' · voicemail left' : ''} · ${when(c.at)}` })),
        c.person.id ? el('button.btn-sm', { type: 'button', title: `Call ${c.person.name}`, onclick: () => callPerson(c.person.id, false) }, Icon('callup'), el('span', {}, c.out ? 'Call Again' : 'Call Back')) : null))) : null;
    return [vm, calls];
  }

  /* ------------------------------ Call: one person ------------------------------
     Pick somebody, voice or video: a private call between the two of you is
     started, their devices ring, and you see "Calling…" until they answer.
     If they decline, or do not answer within 45 seconds, it ends; once both
     are on it, it ends when either hangs up. */
  async function callPerson(preset = null, presetVideo = false) {
    let people = [];
    try { people = (await api.get('/api/vc/people')).people; } catch (err) { return toast(err.message, 'bad'); }
    /* Ring one person, or several at once: a call (not a meeting), with no host. */
    const go = async (list, video) => {
      const names = list.map((p) => p.name);
      const label = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
      try {
        const made = await api.post('/api/vc', { name: `${Staff.me.displayName} and ${label}`.slice(0, 60), privacy: 'private', mode: video ? 'video' : 'voice', kind: 'call' });
        await join(made.call.id, { cam: video });
        if (!V.id) return;
        V.outgoing = { to: list.length === 1 ? list[0] : { id: 0, name: label, color: '', avatar: null }, people: list, at: Date.now(), video };
        buzz(60);   // calling
        startRingback();
        await api.post(`/api/vc/${V.id}/invite`, { staff: list.map((p) => p.id) });
        paint(true);
      } catch (err) { toast(err.message, 'bad'); }
    };
    if (preset) { const p = people.find((x) => x.id === preset); return p ? go([p], presetVideo) : toast('They cannot take calls.', 'bad'); }
    if (!people.length) return toast('Nobody else can use voice chat yet.', 'bad');
    let q = '';
    const picked = new Set();
    const list = el('div.vc-callpick');
    const multi = el('div.vc-callmulti');
    const paintMulti = () => {
      const chosen = people.filter((p) => picked.has(p.id));
      fill(multi, chosen.length ? [
        el('span', { text: chosen.length === 1 ? `${chosen[0].name} picked` : `${chosen.length} people picked` }),
        el('span.spacer'),
        el('button.btn-primary.btn-sm', { type: 'button', onclick: () => { back.remove(); go(chosen, false); } }, Icon('callup'), el('span', {}, 'Voice call')),
        V.can.video !== false ? el('button.btn-sm', { type: 'button', onclick: () => { back.remove(); go(chosen, true); } }, Icon('camera'), el('span', {}, 'Video call')) : null,
      ] : el('small.hintline', {}, 'Press the phone or camera to call one person, or tick several and call them together.'));
    };
    const draw = () => fill(list, people.filter((p) => p.name.toLowerCase().includes(q)).map((p) => {
      const box = el('input', { type: 'checkbox', checked: picked.has(p.id), 'aria-label': `Pick ${p.name}` });
      box.onchange = () => { if (box.checked) picked.add(p.id); else picked.delete(p.id); paintMulti(); };
      return el('div.vc-callrow', {},
        el('label.vc-callpickbox', {}, box),
        avatarNode(p.name, p.color, p.avatar, 'sm'), roleName(p.name, p.color, 'span'), el('span.spacer'),
        el('button.vc-callbtn-voice', { type: 'button', title: `Voice call ${p.name}`, 'aria-label': `Voice call ${p.name}`, onclick: () => { back.remove(); go([p], false); } }, Icon('callup')),
        V.can.video !== false ? el('button.vc-callbtn-video', { type: 'button', title: `Video call ${p.name}`, 'aria-label': `Video call ${p.name}`, onclick: () => { back.remove(); go([p], true); } }, Icon('camera')) : null);
    }));
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } },
      el('div.modal.vc-callbox', { role: 'dialog', 'aria-label': 'Call somebody' },
        el('h3', {}, 'Call'),
        el('input', { type: 'search', placeholder: 'Find a person…', 'aria-label': 'Find a person', oninput: (e) => { q = e.target.value.trim().toLowerCase(); draw(); } }),
        list, multi,
        el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'))));
    draw(); paintMulti();
    document.body.append(back);
  }
  Staff.vcCall = callPerson;

  /* Owner: the call relay (TURN). Without one, two devices have to reach each
     other directly, which school Wi-Fi and phone data often block -- the call
     sits on "Connecting..." or one side hears nothing. With one, the sound and
     video go through the relay when they must, the way Discord's servers do. */
  async function connectionSettings() {
    let cur;
    try { cur = await api.get('/api/vc/turn'); } catch (err) { return toast(err.message, 'bad'); }
    let kind = cur.kind || 'none';
    const box = el('div.vc-turn');
    const f = {
      keyId: el('input', { type: 'text', value: cur.keyId || '', placeholder: 'TURN key id', autocomplete: 'off' }),
      token: el('input', { type: 'password', placeholder: cur.tokenSet ? 'saved — leave empty to keep it' : 'API token', autocomplete: 'off' }),
      domain: el('input', { type: 'text', value: cur.domain || '', placeholder: 'yourapp.metered.live', autocomplete: 'off' }),
      apiKey: el('input', { type: 'password', placeholder: cur.apiKeySet ? 'saved — leave empty to keep it' : 'API key', autocomplete: 'off' }),
      urls: el('input', { type: 'text', value: ((cur.servers || [])[0] || {}).urls ? [].concat(cur.servers[0].urls).join(' ') : '', placeholder: 'turn:relay.example.com:3478 turns:relay.example.com:443', autocomplete: 'off' }),
      user: el('input', { type: 'text', value: ((cur.servers || [])[0] || {}).username || '', placeholder: 'username', autocomplete: 'off' }),
      cred: el('input', { type: 'password', placeholder: ((cur.servers || [])[0] || {}).credentialSet ? 'saved — leave empty to keep it' : 'password', autocomplete: 'off' }),
    };
    const field = (label, input, hint) => el('label.field', {}, el('span', {}, label), input, hint ? el('small.hint', {}, hint) : null);
    const paintBox = () => fill(box,
      kind === 'cloudflare' ? [
        el('p.hintline', {}, 'Cloudflare dashboard → Realtime → TURN Server → Create. Copy the key id and the API token here. The free allowance is large.'),
        field('TURN key id', f.keyId), field('API token', f.token)]
      : kind === 'metered' ? [
        el('p.hintline', {}, 'metered.ca → sign up → TURN Server. Copy your app domain and the API key here. There is a free monthly allowance.'),
        field('App domain', f.domain), field('API key', f.apiKey)]
      : kind === 'manual' ? [
        el('p.hintline', {}, 'Your own TURN server (for example coturn). Give a turns: address on port 443 too, so it gets through strict school firewalls.'),
        field('Addresses', f.urls, 'Separated by spaces.'), field('Username', f.user), field('Password', f.cred)]
      : el('p.hintline', {}, 'No relay: calls only work when the two devices can reach each other directly. On school Wi-Fi and phone data that often fails.'));
    const pick = el('div.vc-choices', { role: 'radiogroup' }, [['none', 'No relay', 'free, often fails on school networks'], ['cloudflare', 'Cloudflare', 'recommended'], ['metered', 'Metered.ca', 'free tier'], ['manual', 'My own server', 'coturn or similar']].map(([v, label, hint]) =>
      el('button.vc-choice', { type: 'button', role: 'radio', 'aria-checked': kind === v ? 'true' : 'false', onclick: (e) => { kind = v; pick.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b === e.currentTarget ? 'true' : 'false')); paintBox(); } },
        el('b', {}, label), el('small', {}, hint))));
    paintBox();
    const ok = await Staff.dialog({
      title: 'Call connection', wide: true, saveLabel: 'Save',
      body: cur.relaying ? 'A relay is set up: calls connect even on networks that block direct connections.' : 'No relay is working yet. This is the usual reason a call sits on “Connecting…” or one side hears nothing.',
      fields: [pick, box],
      onSave: () => api.put('/api/vc/turn', { kind, keyId: f.keyId.value, token: f.token.value, domain: f.domain.value, apiKey: f.apiKey.value,
        servers: [{ urls: f.urls.value, username: f.user.value, credential: f.cred.value }] }),
    });
    if (ok) toast(ok.relaying ? 'Relay is working. New calls will use it.' : 'Saved.', 'good');
  }

  /* Meeting: a name, public or private, voice or video. Start only lights up
     once all three are chosen. */
  function startCall() {
    const can = (listData && listData.can) || V.can || {};
    let privacy = null, mode = null;
    const auto = `${String((Staff.me && Staff.me.displayName) || 'Staff').trim().split(/\s+/)[0]}\u2019s Meeting`;
    const name = el('input', { type: 'text', maxlength: 60, placeholder: auto, autocomplete: 'off', 'aria-label': 'Name of the meeting (optional)' });
    const start = el('button.btn-primary', { type: 'button', disabled: true }, 'Start Meeting');
    const why = el('p.vc-why');
    const check = () => {
      const missing = [privacy ? null : 'who can join', mode ? null : 'voice or video'].filter(Boolean);
      start.disabled = !!missing.length;
      why.textContent = missing.length ? `Still to choose: ${missing.join(', ')}.` : 'Ready.';
    };
    const choice = (opts, set) => el('div.vc-choices', { role: 'radiogroup' }, opts.map(([v, label, hint, allowed, no]) => el('button.vc-choice', { type: 'button', role: 'radio', 'aria-checked': 'false', disabled: !allowed, title: allowed ? '' : no,
      onclick: (e) => { set(v); e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b === e.currentTarget ? 'true' : 'false')); check(); } },
      el('b', {}, label), el('small', {}, allowed ? hint : no))));
    const back = el('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } },
      el('div.modal.vc-start-dlg', { role: 'dialog', 'aria-label': 'Start a call' },
        el('h3', {}, 'Start a Meeting'),
        el('label.field', {}, el('span', {}, 'Name (optional)'), name, el('small.hintline', {}, `Leave it empty and it is called “${auto}”.`)),
        el('div.field', {}, el('span', {}, 'Who can join'), choice([
          ['public', 'Public', 'Anybody with voice chat can join', true, ''],
          ['private', 'Private', 'Only you and the people you call', can.private !== false, 'Your role cannot start private calls'],
        ], (v) => { privacy = v; })),
        el('div.field', {}, el('span', {}, 'Start with'), choice([
          ['voice', 'Voice call', 'Microphone only', true, ''],
          ['video', 'Video call', 'Camera and microphone', can.video !== false, 'Your role cannot use video'],
        ], (v) => { mode = v; })),
        why,
        el('div.modal-actions', {}, el('button.btn-quiet', { type: 'button', onclick: () => back.remove() }, 'Cancel'), start)));
    start.addEventListener('click', async () => {
      start.disabled = true;
      try {
        const made = await api.post('/api/vc', { name: name.value.trim(), privacy, mode });
        back.remove();
        join(made.call.id, { cam: mode === 'video' });
      } catch (err) { toast(err.message, 'bad'); check(); }
    });
    document.body.append(back);
    check();
    if (!phone()) name.focus();
  }

  /* While in a call and looking elsewhere: a bar to come back. */
  /* The phone's call screen: a layer over the whole page. */
  function phoneLayer() { let n = document.querySelector('#vc-layer'); if (!n) { n = el('div', { id: 'vc-layer' }); document.body.append(n); } return n; }
  function dropPhoneLayer() { const n = document.querySelector('#vc-layer'); if (n) n.remove(); document.body.classList.remove('vc-oncall'); }
  function floating() {
    let bar = document.querySelector('.vc-float');
    const show = V.id && (Staff.current !== 'vc' || V.hidden);
    if (!V.id || show) dropPhoneLayer();   // put away, or over: the page is back
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) { bar = el('div.vc-float', { role: 'status' }); document.body.append(bar); }
    const micOn = !!(V.mic && V.micOn);
    fill(bar, Icon('headset'), el('span', {}, el('b', { text: V.call ? V.call.name : 'Call' }), el('small', { text: V.call ? ` · ${V.call.members.length} in it` : '' })),
      el('button.btn-sm', { type: 'button', 'aria-label': micOn ? 'Mute' : 'Unmute', onclick: toggleMic }, Icon(micOn ? 'mic' : 'micoff')),
      el('button.btn-sm', { type: 'button', onclick: () => { V.hidden = false; if (Staff.current === 'vc') { paint(true); floating(); } else Staff.go('vc'); } }, 'Back'),
      el('button.btn-sm.btn-danger', { type: 'button', onclick: () => hangUp(true) }, 'Leave'));
  }
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== 'vc') Staff.lastNonVc = h; setTimeout(floating, 50); });

  /* ------------------------------ being called ------------------------------
     Somebody called you into a call. On a phone: a whole-screen incoming
     call -- who, voice or video, a ring and (Android) vibration, Swipe to
     Answer and Decline. On a computer: a quiet card with Join and Decline.
     After 45 seconds it stops: a missed call. (With the site closed, the
     phone's own notification does the ringing: sw.js.) */
  const RING_MS = 45e3;
  const dismissed = new Set();
  let ringing = null;   // { id, node, stop }
  let ringAudio = null;
  /* The ring: a phone-like two-tone every 2 seconds where the browser lets
     a page play sound, and (Android) a vibration with it -- each on its own,
     so a phone that cannot play the sound still vibrates. */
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
  function answer(inv) { dismissed.add(inv.id); stopRinging(); closeCallNotes(); join(inv.id, { cam: !!inv.video && V.can.video !== false }); }
  function decline(inv) { dismissed.add(inv.id); stopRinging(); api.post(`/api/vc/${inv.id}/decline`).catch(() => {}); }
  function showIncoming(inv) {
    if (ringing && ringing.id === inv.id) return;
    stopRinging();
    const from = inv.from || { name: inv.by || 'Somebody' };
    const kind = inv.video ? 'Video call' : 'Voice call';
    let node, stopSound = () => {};
    if (phone()) {
      /* Swipe to answer: drag the round button all the way across. */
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
        el('div.vc-ring-top', {}, el('small', {}, `PSH Bell · ${kind}`), callName(from.name, from.color), el('span', { text: inv.name })),
        el('div.vc-ring-pic', {}, avatarNode(from.name, from.color, from.avatar, 'xl')),
        el('div.vc-ring-acts', {},
          el('button.vc-ring-decline', { type: 'button', 'aria-label': 'Decline', onclick: () => decline(inv) }, Icon('phone'), el('span', {}, 'Decline')),
          track));
      stopSound = inv.silent ? () => {} : ringtone();   // Do Not Disturb: the call shows, without ringing
    } else {
      node = el('div.vc-invite.vc-calling', { role: 'alert', dataset: { id: inv.id } },
        avatarNode(from.name, from.color, from.avatar, 'sm'),
        el('span', {}, roleName(from.name, from.color || ''), ` is calling you · ${kind}`, el('small', { text: inv.name })),
        el('button.btn-primary.btn-sm', { type: 'button', onclick: () => answer(inv) }, Icon(inv.video ? 'camera' : 'headset'), el('span', {}, 'Join')),
        el('button.btn-sm.btn-danger', { type: 'button', onclick: () => decline(inv) }, 'Decline'));
    }
    document.body.append(node);
    /* The page is ringing now: the call notification on this device goes away. */
    closeCallNotes();
    const missed = inv.test ? null : setTimeout(() => { if (ringing && ringing.id === inv.id) { dismissed.add(inv.id); stopRinging(); toast(`Missed call from ${from.name}.`, ''); } }, Math.max(5e3, RING_MS - (Date.now() - (inv.at || Date.now()))));
    ringing = { id: inv.id, node, stop: () => { stopSound(); clearTimeout(missed); } };
  }
  async function checkInvites() {
    if (!Staff.can('vc.use')) return;
    /* Out of sight and not ringing: nothing to ask. The call notification does the ringing then, and coming back asks at once. */
    if (document.hidden && !ringing) return;
    let data; try { data = await api.get('/api/vc'); } catch { return; }
    V.ice = data.ice || V.ice; V.can = data.can || V.can;
    // A test call rings until it is answered or declined; a real one for 45 seconds.
    const inv = data.invites.find((i) => !dismissed.has(i.id) && i.id !== V.id && (i.test || Date.now() - (i.at || 0) < RING_MS));
    if (ringing && !data.invites.some((i) => i.id === ringing.id)) { dismissed.add(ringing.id); stopRinging(); }   // answered elsewhere, declined, or over
    if (!inv) return;
    showIncoming(inv);
  }
  setTimeout(() => { checkInvites(); setInterval(checkInvites, 4000); setInterval(() => { if (ringing) checkInvites(); }, 1500); }, 1500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkInvites(); if (ringing) closeCallNotes(); } });

  /* From anywhere on the site: /staff?testcall=voice#vc rings you; /staff?call=<staff id>&video=1#vc calls somebody. */
  setTimeout(() => {
    const q = new URLSearchParams(location.search);
    if (!q.get('testcall') && !q.get('call')) return;
    history.replaceState(null, '', `/staff${location.hash || '#vc'}`);
    if (q.get('testcall')) testCall(q.get('testcall') === 'video' ? 'video' : 'voice');
    else callPerson(Number(q.get('call')), q.get('video') === '1');
  }, 1200);

  /* Opened from a call notification: ?answer=<call> (ring), with go=1 (Answer was pressed: join). */
  setTimeout(async () => {
    const q = new URLSearchParams(location.search), id = q.get('answer');
    if (!id) return;
    history.replaceState(null, '', `/staff${location.hash || '#vc'}`);
    let data; try { data = await api.get('/api/vc'); } catch { return; }
    const inv = data.invites.find((i) => i.id === id) || (data.calls.find((c) => c.id === id) ? { id, name: data.calls.find((c) => c.id === id).name, by: '' } : null);
    if (!inv) return toast('That call has ended.', '');
    if (q.get('go')) answer(inv); else showIncoming(inv);
  }, 800);

  /* --------------------- getting calls on this device ---------------------
     Once in a while, until done: a box asking for what calls need --
     notifications (so a call can reach this device when the site is shut),
     the microphone and the camera. On an iPhone, the site has to be on the
     Home Screen first for notifications to work at all. */
  async function askPermissions(force = false) {
    if (!Staff.can('vc.use') || !navigator.mediaDevices) return;
    const later = Number(Store.get('bell.vc.perm.later', '0')) || 0;
    if (!force && Date.now() - later < 3 * 864e5) return;
    const state = async (name) => { try { return (await navigator.permissions.query({ name })).state; } catch { return 'unknown'; } };
    const notif = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
    const mic = await state('microphone'), cam = await state('camera');
    const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent), installed = (() => { try { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { return false; } })();
    const needNotif = notif !== 'granted' && notif !== 'unsupported';
    const needMedia = mic !== 'granted' || cam !== 'granted';
    if (!force && !needNotif && !needMedia && !(ios && !installed)) return;
    const row = (done, title, text, action) => el(`div.vc-perm-row${done ? '.done' : ''}`, {}, el('span.vc-perm-tick', {}, done ? '✓' : ''), el('div', {}, el('b', {}, title), el('small', {}, text)), done ? null : action);
    const back = el('div.modal-back', {});
    const draw = async () => {
      const n = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      const m = await state('microphone'), c = await state('camera');
      fill(back, el('div.modal.vc-perm', { role: 'dialog', 'aria-label': 'Get calls on this device' },
        el('h3', {}, 'Get calls on this device'),
        el('p', {}, 'So staff can call you here, and you can talk and use video.'),
        ios && !installed ? row(false, 'Add the site to your Home Screen', 'iPhone only lets an installed site get notifications: tap Share, then Add to Home Screen, then open it from there.', null) : null,
        row(n === 'granted', 'Notifications', n === 'denied' ? 'Blocked: turn them on in this browser’s settings for the site.' : 'Calls reach this device even when the site is closed.',
          n === 'denied' || n === 'unsupported' ? null : el('button.btn-primary.btn-sm', { type: 'button', onclick: async () => { if (window.Chrome && Chrome.Extras && !Chrome.Extras.on()) await Chrome.Extras.toggle(); else { try { await Notification.requestPermission(); } catch { /* fine */ } } draw(); } }, 'Allow')),
        row(m === 'granted' && c === 'granted', 'Microphone and camera', m === 'denied' || c === 'denied' ? 'Blocked: allow them in this browser’s settings for the site.' : 'To talk, and to use video.',
          el('button.btn-primary.btn-sm', { type: 'button', onclick: async () => {
            try { const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }); s.getTracks().forEach((t) => t.stop()); }
            catch { try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); } catch { toast('The browser did not allow them. Check the site settings.', 'bad'); } }
            draw();
          } }, 'Allow')),
        /* What a web app cannot set itself, and how to set it on the phone. */
        el('details.vc-perm-more', {},
          el('summary', {}, 'Ringtone and speaker on a phone'),
          el('p', {}, el('b', {}, 'Ringtone. '), 'Calls ring with the sound your phone uses for this app\u2019s notifications, not the phone\u2019s call ringtone. On Android you can change it: open a call notification\u2019s settings (press and hold it, then the gear), or Settings → Apps → your browser (or PSH Bell) → Notifications → choose the call notifications → Sound, and pick your ringtone there. An iPhone always uses its notification sound for web apps.'),
          el('p', {}, el('b', {}, 'Earpiece or speaker. '), 'The Speaker key switches between the earpiece at the top (off) and the loudspeaker at the bottom (on) where the browser allows it, which is Chrome on Android. Elsewhere the phone decides; otherwise use your phone\u2019s audio button, or connect headphones.')),
        el('div.modal-actions', {},
          el('button.btn-quiet', { type: 'button', onclick: (e) => testCall(null, e.currentTarget) }, 'Test Call'),
          el('button.btn-quiet', { type: 'button', onclick: () => { Store.set('bell.vc.perm.later', String(Date.now())); back.remove(); } }, 'Not Now'),
          el('button.btn-primary', { type: 'button', onclick: () => { Store.set('bell.vc.perm.later', String(Date.now())); back.remove(); } }, 'Done'))));
    };
    await draw();
    document.body.append(back);
  }
  Staff.vcPermissions = () => askPermissions(true);
  setTimeout(() => askPermissions(false), 4000);
  window.addEventListener('resize', () => { if (V.id && Staff.current === 'vc') paint(); });

  let view = null;
  function render() {
    if (!view) return;
    host = el('div.view-body.vc-host');
    V.lastPaint = '';
    /* Call: ring one person. Meeting: a named call, public or private, for as many as want to join. */
    fill(view, V.id ? null : Staff.header('Voice Chat', '', el('div.vc-headbtns', {},
      el('button.btn-sm', { type: 'button', title: 'Ring your own devices, to see how a call arrives', onclick: (e) => testCall(null, e.currentTarget) }, Icon('callup'), el('span', {}, 'Test Call')),
      el('button.btn-sm', { type: 'button', title: 'Notifications, microphone and camera for calls on this device', onclick: () => askPermissions(true) }, Icon('gear'), el('span', {}, 'Call Setup')),
      Staff.me && Staff.me.isOwner ? el('button.btn-sm.vc-start', { type: 'button', onclick: connectionSettings, title: 'Call relay (TURN): makes calls connect on school Wi-Fi and phone data' }, Icon('signal'), el('span', {}, 'Connection')) : null,
      el('button.btn-sm.vc-start', { type: 'button', hidden: V.can.start === false, onclick: startCall }, Icon('people'), el('span', {}, 'Meeting')),
      el('button.btn-primary.vc-start', { type: 'button', hidden: V.can.start === false, onclick: () => callPerson() }, Icon('callup'), el('span', {}, 'Call')))), host);
    if (V.id) { V.hidden = false; paint(true); } else paintList(true);
    floating();
  }
  Staff.register({
    id: 'vc', label: 'Voice Chat', group: 'Staff', perm: 'vc.use',
    async render(node) {
      view = node;
      render();
      const t = setInterval(() => { if (Staff.current !== 'vc') return; if (V.id) paint(); else paintList(); }, 3000);
      Staff.onLeave(() => { clearInterval(t); host = null; view = null; setTimeout(floating, 0); });
    },
  });
})();
