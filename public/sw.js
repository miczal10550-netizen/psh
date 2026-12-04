/* The site's service worker. It does three things:

     - lets the site show a notification, and takes you to the right page
       when you tap it -- including ones that arrive by push while the site is
       shut;
     - is the piece a phone's browser looks for before it will offer
       "Install app";
     - shows a plain "No connection" page instead of the browser's error
       when the phone is offline (some browsers will not offer to install a
       site that has nothing to say offline).

   It keeps no copies of the site's pages, scripts or data, so it can never
   serve an old version: every request goes to the network exactly as it
   would without it. The one thing it keeps is that "No connection" page. */
const KEEP = 'psh-offline-1';
const OFFLINE = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(KEEP).then((cache) => cache.add(new Request(OFFLINE, { cache: 'reload' }))).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n !== KEEP).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});

/* Only whole pages are touched; scripts, pictures and the API are left
   entirely alone. A page comes from the network, always. If the network is
   not there, the "No connection" page is shown in its place. */
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE).then((page) => page || Response.error())));
});

/* Which copy of this file a device is running. The "check notifications"
   screen asks, because a device still holding a copy from before pushes
   existed cannot receive one. */
const VERSION = 14;
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'version' && event.ports && event.ports[0]) event.ports[0].postMessage({ version: VERSION, push: true });
});
const tellPages = (message) => self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  .then((list) => { for (const client of list) client.postMessage(message); }).catch(() => {});

/* A push from the site: something that pings this person, or a new
   announcement. It arrives whether or not the site is open. The tag is the
   same one the open page would use, so the two never show the same thing
   twice.

   Any page of the site that happens to be open is told what happened -- the
   push arrived, and whether the phone agreed to show it -- which is how the
   check screen can say exactly where a notification is being lost. */
/* Calls that are over (answered, declined, missed), and taking every call notification down. */
const ended = new Set();
const closeCalls = async () => (await self.registration.getNotifications().catch(() => [])).filter((n) => n.data && n.data.kind === 'call').forEach((n) => n.close());
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const tag = data.tag || '';
  event.waitUntil((async () => {
    await tellPages({ type: 'push-received', tag });
    // A chat message that reached this phone counts as delivered, so its sender sees so.
    if (/^chat-/.test(tag)) fetch('/api/chat/delivered', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    try {
      /* The live countdown: one notification, rewritten in place each minute
         without a sound, and kept in the shade until school is over. */
      if (data.live) {
        await self.registration.showNotification(data.title || 'PSH Bell', {
          body: data.body || '', tag: 'live-countdown', renotify: false, silent: true,
          requireInteraction: !data.done,
          icon: '/icons/icon-192.png', badge: '/icons/badge-96.png',
          data: { url: data.url || '/' },
        });
        await tellPages({ type: 'push-shown', tag: 'live-countdown', visible: true });
        return;
      }
      /* A call. On a phone it rings like one as far as a web app can: it stays
         up until answered or declined, vibrates in a ringing pattern, and
         makes the phone's own notification sound -- or vibrates only, or
         stays quiet, as the phone is set. Answer and Decline are on it (on
         phones that show buttons on notifications). On a computer it arrives
         without a sound. */
      /* The ringing stopped. Answered or declined somewhere: the ringing
         notification just goes. Nobody answered: it turns into a quiet
         "Missed call". */
      if (data.kind === 'callend') {
        ended.add(data.callId); if (ended.size > 50) ended.delete(ended.values().next().value);
        /* Any page of the site open on this device stops its own ringing screen at once. */
        await tellPages({ type: 'vc-callend', callId: data.callId, how: data.how });
        const up = await self.registration.getNotifications({ tag: tag || 'call' }).catch(() => []);
        if (data.how === 'missed') {
          await self.registration.showNotification(data.title || 'Missed call', { body: data.body || '', tag: tag || 'call', renotify: false, silent: true, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url: data.url || '/staff#vc' } });
        } else {
          /* Answered or declined: every call notification from this site goes, on this device, now.
             A push has to show something when no page is on screen, so a silent one is put up and taken straight down with the rest. */
          const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
          if (!pages.some((c) => c.visibilityState === 'visible')) {
            await self.registration.showNotification(data.title || 'Call', { body: data.how === 'answered' ? 'Answered' : 'Call ended', tag: tag || 'call', renotify: false, silent: true, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url: data.url || '/staff#vc', kind: 'call' } });
          }
          await closeCalls();
          /* Once more a moment later, for a ring that was already on its way. */
          await new Promise((r) => setTimeout(r, 1200));
          await closeCalls();
        }
        return;
      }
      if (data.kind === 'call') {
        /* A ring that arrives after the call was answered or declined is late: it shows nothing that stays. */
        if (ended.has(data.callId)) {
          await self.registration.showNotification(data.title || 'Call', { body: 'Call ended', tag: tag || 'call', renotify: false, silent: true, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { kind: 'call' } });
          await closeCalls();
          return;
        }
        const ua = (self.navigator && self.navigator.userAgent) || '';
        const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
        /* The site is open and on screen on this device: the page does the
           ringing (its own call screen, sound and vibration), so the
           notification steps aside. When the page goes out of sight again,
           the next push -- two seconds later -- rings as a notification. */
        const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
        /* Every page staff have open can ring (the console, and callring.js everywhere else). A page that cannot
           -- the sign-in page, say -- leaves the ringing to the notification. */
        const canRing = (c) => { const p = new URL(c.url).pathname; return !/^\/(signin|signup|gate|offline|no-access|lock)/.test(p); };
        if (pages.some((c) => c.visibilityState === 'visible' && canRing(c))) {
          for (const c of pages) c.postMessage({ type: 'vc-ring', callId: data.callId });
          const closeAll = async () => (await self.registration.getNotifications({ tag: tag || 'call' }).catch(() => [])).forEach((n) => n.close());
          /* Safari insists every push shows something: a silent one, taken away at once. */
          if (/Safari/.test(ua) && !/Chrome|Chromium|Android/.test(ua)) {
            await self.registration.showNotification(data.title || 'Incoming call', { body: data.body || '', tag: tag || 'call', renotify: false, silent: true, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url: data.url || '/staff#vc', callId: data.callId, kind: 'call' } });
          }
          await closeAll();
          await tellPages({ type: 'push-shown', tag, visible: false });
          return;
        }
        await self.registration.showNotification(data.title || 'Incoming call', {
          /* Sent again every 2 seconds while it rings: on a phone each one
             sounds and vibrates again, so it keeps ringing; on a computer
             the one quiet notification just stays. */
          /* Do Not Disturb (data.silent): the call still shows, with no sound and no buzz. */
          body: data.body || '', tag: tag || 'call', renotify: phone && !data.silent, requireInteraction: true,
          silent: !phone || !!data.silent,
          vibrate: phone && !data.silent ? [1000, 300, 500] : undefined,
          actions: [{ action: 'answer', title: data.video ? 'Answer (video)' : 'Answer' }, { action: 'decline', title: 'Decline' }],
          icon: '/icons/icon-192.png', badge: '/icons/badge-96.png',
          data: { url: data.url || '/staff#vc', callId: data.callId, kind: 'call' },
        });
        await tellPages({ type: 'push-shown', tag, visible: true });
        return;
      }
      await self.registration.showNotification(data.title || 'PSH Bell', {
        body: data.body || '',
        tag: tag || undefined,
        renotify: !!tag,                 // a newer one with the same tag still makes itself known
        vibrate: [180, 90, 180],
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { url: data.url || '/' },
      });
      const up = await self.registration.getNotifications(tag ? { tag } : undefined).catch(() => []);
      await tellPages({ type: 'push-shown', tag, visible: up.length > 0 });
    } catch (err) {
      await tellPages({ type: 'push-error', tag, error: String((err && err.message) || err) });
    }
  })());
});

/* The push service gave this browser a new address: tell the site, so the
   next notification still arrives. */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const key = (await (await fetch('/api/notify/key')).json()).key;
      const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      await fetch('/api/notify/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON() }) });
    } catch (e) { /* the page will sort it out the next time it is opened */ }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  /* A call: Decline says no without opening anything; Answer opens the call
     and joins it; tapping the notification itself opens the ringing screen. */
  /* The "you are in a call" notification: Hang Up tells the open page to
     leave the call; tapping it just brings that page back, as it was. */
  if (d.kind === 'ongoing') {
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (event.action === 'hangup') { for (const c of list) c.postMessage({ type: 'vc-hangup' }); return null; }
      const page = list.find((c) => /\/staff/.test(c.url)) || list[0];
      return page && 'focus' in page ? page.focus() : self.clients.openWindow('/staff#vc');
    }));
    return;
  }
  if (d.kind === 'call' && event.action === 'decline') {
    event.waitUntil(fetch(`/api/vc/${encodeURIComponent(d.callId)}/decline`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {}));
    return;
  }
  let url = d.url || '/';
  if (d.kind === 'call' && event.action === 'answer') url = url.replace('?answer=', '?go=1&answer=');
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const client of list) {
      if ('focus' in client) {
        if ('navigate' in client) client.navigate(url).catch(() => {});
        return client.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});
