/* Anonymous website stats (Viewers -> Site stats). Nothing here names anybody:
   page views per day, which minute of the day is busiest, what kind of device
   people use, and how many browsers use dark mode. Counted when a page is
   opened (its first "still here"), not on every heartbeat. */
const { db, now } = require('./db');
const { localDay } = require('./presence');

const bump = db.prepare('INSERT INTO site_stats (day, kind, key, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, kind, key) DO UPDATE SET n = n + 1');
const pref = db.prepare('INSERT INTO site_prefs (vid, theme, device, at) VALUES (?,?,?,?) ON CONFLICT(vid) DO UPDATE SET theme = excluded.theme, device = excluded.device, at = excluded.at');

/* Phone, tablet, Chromebook or computer, from the browser's own description. */
function deviceOf(agent) {
  const a = String(agent || '');
  if (/CrOS/i.test(a)) return 'chromebook';
  if (/iPad|Tablet/i.test(a) || (/Android/i.test(a) && !/Mobile/i.test(a))) return 'tablet';
  if (/Mobi|iPhone|iPod|Android/i.test(a)) return 'phone';
  return 'computer';
}

function pageView(vid, page, agent, theme) {
  try {
    const d = new Date(), day = localDay(d);
    const minute = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const device = deviceOf(agent);
    const tab = String(page || '/').replace(/^\/staff\/.*/, '/staff').slice(0, 40);
    db.transaction(() => {
      bump.run(day, 'views', 'all');
      bump.run(day, 'page', tab);
      bump.run(day, 'minute', minute);
      bump.run(day, 'device', device);
      if (vid) pref.run(vid, theme === 'light' || theme === 'dark' ? theme : '', device, now());
    })();
  } catch { /* stats never get in the way */ }
}

const dayBack = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return localDay(d); };
const sumSince = (kind, since) => db.prepare('SELECT key, SUM(n) AS n FROM site_stats WHERE kind = ? AND day >= ? GROUP BY key ORDER BY n DESC').all(kind, since);
const pct = (rows) => { const t = rows.reduce((a, r) => a + r.n, 0); return rows.map((r) => ({ key: r.key, n: r.n, pct: t ? Math.round((r.n / t) * 100) : 0 })); };

function report(days = 30) {
  const since = dayBack(days - 1);
  const views = (n) => (db.prepare("SELECT SUM(n) AS n FROM site_stats WHERE kind = 'views' AND day >= ?").get(dayBack(n - 1)).n || 0);
  const perDay = [];
  for (let i = 13; i >= 0; i--) { const d = dayBack(i); perDay.push({ day: d, n: (db.prepare("SELECT n FROM site_stats WHERE kind = 'views' AND key = 'all' AND day = ?").get(d) || {}).n || 0 }); }
  /* Peak times: the busiest minutes, and every hour of the day. */
  const minutes = sumSince('minute', since);
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, n: 0 }));
  for (const m of minutes) hours[Number(m.key.slice(0, 2))].n += m.n;
  const themes = db.prepare("SELECT theme AS key, COUNT(*) AS n FROM site_prefs WHERE theme <> '' AND at >= ? GROUP BY theme ORDER BY n DESC").all(new Date(Date.now() - days * 864e5).toISOString());
  const count = (sql, ...a) => { try { return db.prepare(sql).get(...a).n || 0; } catch { return 0; } };
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
  return {
    days,
    views: { today: views(1), week: views(7), month: views(30) },
    perDay,
    peakMinutes: minutes.slice(0, 6),
    hours,
    devices: pct(sumSince('device', since)),
    pages: pct(sumSince('page', since)).slice(0, 10),
    themes: pct(themes),
    /* Overall totals of features, not tied to anybody. */
    features: {
      accounts: count('SELECT COUNT(*) AS n FROM students'),
      namedClasses: count("SELECT COUNT(*) AS n FROM students WHERE classes IS NOT NULL AND classes NOT IN ('', '{}')"),
      plannerItems: count('SELECT COUNT(*) AS n FROM planner_items'),
      withEmail: count("SELECT COUNT(*) AS n FROM students WHERE email <> ''"),
      withPin: count("SELECT COUNT(*) AS n FROM students WHERE recovery_pin_hash <> ''"),
      ownBarcode: count("SELECT COUNT(*) AS n FROM students WHERE own_code_hash <> ''"),
    },
    /* Account created / last signed in, for clearing out old accounts over the summer. */
    activity: {
      active7: count('SELECT COUNT(*) AS n FROM students WHERE last_seen_at >= ?', ago(7)),
      active30: count('SELECT COUNT(*) AS n FROM students WHERE last_seen_at >= ?', ago(30)),
      idle90: count('SELECT COUNT(*) AS n FROM students WHERE staff_id IS NULL AND (last_seen_at IS NULL OR last_seen_at < ?)', ago(90)),
      newMonth: count('SELECT COUNT(*) AS n FROM students WHERE created_at >= ?', ago(30)),
    },
  };
}

module.exports = { pageView, report, deviceOf };
