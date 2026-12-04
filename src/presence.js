/* Who is on the site right now, and how many browsers have ever opened it.

   Every open page sends a small "still here" every 25 seconds. "Viewing now"
   is every browser heard from in the last 30 seconds (45 for a hidden tab); it lives in memory and
   starts from zero when the server restarts. "Ever" is the visitors table --
   one row per browser, identified by a random cookie. IP addresses are never
   kept; the only thing a row remembers is a rough count of visits. */

const { db, now } = require('./db');

/* Pages say "still here" every 10 seconds, even from a hidden tab (from a
   worker's timer, which the browser does not slow down). So somebody whose
   page has gone quiet for this long has no connection, or has closed it, or
   their phone has put the app to sleep: they are offline. */
const LIVE_MS = 30e3;
const AWAY_LIVE_MS = 45e3;
const live = new Map();          // visitor key -> { at, who, name, role, page }
const written = new Map();       // visitor key -> last time the table was touched
const writtenDay = new Map();    // visitor key -> the day (school's clock) it was last written on
const known = new Map();         // visitor key -> last label (name — role) written

const upsert = db.prepare(`
  INSERT INTO visitors (vid, first_seen, last_seen, visits) VALUES (?, ?, ?, 1)
  ON CONFLICT(vid) DO UPDATE SET last_seen = excluded.last_seen, visits = visits + ?`);

/* The day, as the school's clock has it (the server's clock is put on the
   school's time zone when it starts; see live.js): 2026-11-17. */
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const lastSeenOf = db.prepare('SELECT last_seen FROM visitors WHERE vid = ?');
const countDay = db.prepare('INSERT INTO daily_stats (day, browsers) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET browsers = browsers + 1');

/* Time spent on each tab, kept anonymous. Beats come about every 10 seconds;
   when one arrives we credit the gap since the last beat to the tab the
   browser was on, as long as they were actually looking (not idle) and the gap
   is short enough to be one real stretch (a long gap means they were away or
   the device slept, so it is not counted). Totals build up in memory and are
   written to the table once a minute, and on the way out. */
const HOUR_MS = 3600e3;
const hourNow = () => Math.floor(Date.now() / HOUR_MS);
const addTime = db.prepare('INSERT INTO tab_time (bucket, kind, tab, seconds) VALUES (?, ?, ?, ?) ON CONFLICT(bucket, kind, tab) DO UPDATE SET seconds = seconds + excluded.seconds');
const pendingTime = new Map();   // "bucket\tkind\ttab" -> seconds not yet written
const kindOf = (user) => (user ? (String(user.who || '').startsWith('staff:') ? 'staff' : 'student') : 'guest');
function creditTime(kind, tab, seconds) {
  if (!tab || seconds <= 0) return;
  const key = `${hourNow()}\t${kind}\t${tab}`;
  pendingTime.set(key, (pendingTime.get(key) || 0) + seconds);
}
function flushTime() {
  if (!pendingTime.size) return;
  const rows = [...pendingTime];
  pendingTime.clear();
  try {
    const write = db.transaction((list) => { for (const [key, secs] of list) { const [bucket, kind, tab] = key.split('\t'); const n = Math.round(secs); if (n > 0) addTime.run(Number(bucket), kind, tab, n); } });
    write(rows);
  } catch { /* put them back to try again next time */ for (const [key, secs] of rows) pendingTime.set(key, (pendingTime.get(key) || 0) + secs); }
}
setInterval(flushTime, 60e3).unref();

/* Called for every heartbeat. `user` is who signed in, if anybody did. */
function beat(vid, user, page, session, away = false) {
  const before = live.get(vid);
  /* Credit the time since this browser's last beat to the tab it was on. */
  if (before && !before.away && !away) {
    const delta = (Date.now() - before.at) / 1000;
    if (delta > 0 && delta < 40) creditTime(before.kind, before.page, delta);
  }
  live.set(vid, {
    at: Date.now(),
    kind: kindOf(user),
    who: user ? user.who : null,
    name: user ? user.display_name : null,
    role: user ? user.role_name : null,
    level: user ? user.access_level : null,
    page: String(page || '').slice(0, 40),
    away: !!away,   // the tab is open but they are looking at something else
    // When they started looking elsewhere: idle begins a minute after that, not at once.
    awaySince: away ? (before && before.away && before.awaySince ? before.awaySince : Date.now()) : null,
  });

  /* The table is touched when a browser first shows up, and after that at most
     every ten minutes. A "visit" is counted when a browser comes back after
     being away for half an hour or more. */
  const last = written.get(vid) || 0;
  /* ...and always on the first beat after midnight, so a browser that was
     here before 12am and is still here after it counts for the new day at
     once, not ten minutes later. */
  if (Date.now() - last > 10 * 60e3 || writtenDay.get(vid) !== localDay()) {
    const returning = !before && last && Date.now() - last > 30 * 60e3;
    /* The first time this browser is seen today, today's count goes up by
       one. "Today" is read off the visitors table, so a restart of the
       server never counts anybody twice. */
    try {
      const prev = lastSeenOf.get(vid);
      if (!prev || localDay(new Date(prev.last_seen)) !== localDay()) countDay.run(localDay());
    } catch { /* an older database: the table arrives with the next start */ }
    upsert.run(vid, now(), now(), returning || !last ? 1 : 0);
    written.set(vid, Date.now()); writtenDay.set(vid, localDay());
  }

  /* Who it is: written when it changes. A browser that signs out keeps the
     last name it had. No address is ever written. */
  const label = user ? [user.display_name, user.role_name].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' — ').slice(0, 120) : '';
  if (known.get(vid) !== label) {
    known.set(vid, label);
    if (label) db.prepare('UPDATE visitors SET who = ? WHERE vid = ?').run(label, vid);
  }

  /* When this staff member was last around. Once a minute is plenty. */
  if (session) {
    const seen = session.last_seen_at ? new Date(session.last_seen_at).getTime() : 0;
    if (Date.now() - seen > 60e3) {
      db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(now(), session.token_hash);
      if (session.staff_id) db.prepare('UPDATE staff SET last_seen_at = ? WHERE id = ?').run(now(), session.staff_id);
    }
  }
}

/* A tab said goodbye (it was closed, or is going to another page). It is
   dropped in a few seconds unless that browser checks in again first --
   which a page of the site that is just loading does. */
function leaving(vid) {
  const rec = live.get(vid);
  if (rec) rec.goneAt = Date.now() + 5000;
}

function sweep() {
  /* A tab in the background is slowed down by the browser and may only check
     in once a minute or less, so one that said "looking elsewhere" is given
     five minutes before it is taken for closed. Otherwise it would drop to
     offline instead of turning idle. A tab that said goodbye goes at once. */
  const t = Date.now();
  for (const [vid, rec] of live) {
    if ((rec.goneAt && rec.goneAt <= t) || rec.at < t - (rec.away ? AWAY_LIVE_MS : LIVE_MS)) live.delete(vid);
  }
  const stale = Date.now() - 2 * 36e5;
  for (const [vid, at] of written) if (at < stale) { written.delete(vid); known.delete(vid); }
}

function liveNow() {
  sweep();
  return Array.from(live.values());
}

/* The set of `who` keys ('staff:3', 'level:owner') on the site this minute. */
function onlineWho() {
  return new Set(liveNow().map((r) => r.who).filter(Boolean));
}

/* For one person, across every tab they have open:
     online   a tab of the site is in front of them
     idle     a tab is open, but they have been in another tab or window
              for a minute or more
     offline  no tab is open */
const IDLE_AFTER_MS = 60e3;
/* One tab: still "online" for the first minute after they look elsewhere. */
const stateOf = (rec) => (rec.away && rec.awaySince && Date.now() - rec.awaySince >= IDLE_AFTER_MS ? 'idle' : 'online');
function statusOf(who) {
  let any = false;
  let front = false;
  for (const r of liveNow()) { if (r.who !== who) continue; if (stateOf(r) === 'online') { front = true; break; } any = true; }
  if (!front && !any) return 'offline';
  /* Here, but asked not to be disturbed (src/dnd.js). */
  try { if (require('./dnd').isOn(who)) return 'dnd'; } catch { /* no table yet */ }
  return front ? 'online' : 'idle';
}

function summary() {
  const current = liveNow();
  /* Today starts at 12am on the school's clock (the server runs on the
     school's time zone; see server.js), not 24 hours ago. "This week" is
     today and the six days before it, each from 12am. */
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const weekStart = new Date(midnight); weekStart.setDate(weekStart.getDate() - 6);
  const day = midnight.toISOString(), week = weekStart.toISOString();
  const pages = {};
  for (const r of current) pages[r.page || '/'] = (pages[r.page || '/'] || 0) + 1;

  return {
    now: current.length,
    nowSignedIn: current.filter((r) => r.who).length,
    pages,
    ever: db.prepare('SELECT COUNT(*) AS n FROM visitors').get().n,
    today: db.prepare('SELECT COUNT(*) AS n FROM visitors WHERE last_seen >= ?').get(day).n,
    week: db.prepare('SELECT COUNT(*) AS n FROM visitors WHERE last_seen >= ?').get(week).n,
    visits: db.prepare('SELECT COALESCE(SUM(visits), 0) AS n FROM visitors').get().n,
    countingSince: (db.prepare('SELECT MIN(first_seen) AS at FROM visitors').get() || {}).at || null,
    signIns: db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'access.signin'").get().n,
  };
}

/* Owner's list: the most recent browsers. No addresses are kept. */
function visitorList(limit = 300) {
  sweep();
  return db.prepare('SELECT vid, who, first_seen AS firstSeen, last_seen AS lastSeen, visits FROM visitors ORDER BY last_seen DESC LIMIT ?').all(limit)
    .map(({ vid, ...row }) => {
      const here = live.get(vid);
      return { ...row, online: !!here, page: here ? here.page : null };
    })
    .sort((a, b) => (b.online - a.online) || (a.lastSeen < b.lastSeen ? 1 : -1));
}

/* Browsers per day for the last `days` days, oldest first: [{ day, n }], with
   n null for a day from before counting began. */
function dailyBrowsers(days = 14) {
  const rows = new Map(db.prepare('SELECT day, browsers FROM daily_stats').all().map((r) => [r.day, r.browsers]));
  const since = (db.prepare('SELECT MIN(day) AS d FROM daily_stats').get() || {}).d || null;
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
    const day = localDay(d);
    out.push({ day, n: since && day >= since ? (rows.get(day) || 0) : null });
  }
  return { since, days: out };
}

/* Time spent on each tab within a window (hours back from now; 0 or missing
   means all time), by kind, biggest first, with each tab's share of that
   kind's time as a percentage. Unwritten time is folded in so it is current.
   Every kind is returned (guest, student, staff) even when it has nothing. */
function tabTime(hours = 0) {
  const cutoff = hours > 0 ? hourNow() - Math.ceil(hours) + 1 : -Infinity;
  const totals = { guest: new Map(), student: new Map(), staff: new Map() };
  const add = (kind, tab, secs) => { if (totals[kind]) totals[kind].set(tab, (totals[kind].get(tab) || 0) + secs); };

  const rows = hours > 0
    ? db.prepare('SELECT kind, tab, SUM(seconds) AS seconds FROM tab_time WHERE bucket >= ? GROUP BY kind, tab').all(cutoff)
    : db.prepare('SELECT kind, tab, SUM(seconds) AS seconds FROM tab_time GROUP BY kind, tab').all();
  for (const r of rows) add(r.kind, r.tab, r.seconds);
  for (const [key, secs] of pendingTime) { const [bucket, kind, tab] = key.split('\t'); if (Number(bucket) >= cutoff) add(kind, tab, secs); }

  const out = {};
  for (const kind of ['guest', 'student', 'staff']) {
    const m = totals[kind];
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    out[kind] = {
      total,
      tabs: [...m].map(([tab, seconds]) => ({ tab, seconds, pct: total ? Math.round((seconds / total) * 100) : 0 }))
        .sort((a, b) => b.seconds - a.seconds),
    };
  }
  return out;
}

module.exports = { stateOf, beat, leaving, sweep, liveNow, onlineWho, statusOf, summary, visitorList, dailyBrowsers, localDay, tabTime, flushTime };
