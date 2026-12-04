const { db, now } = require('./db');
const { allSettings } = require('./db');
const { mergedWords } = require('./words');

const WAVES = ['A', 'B', 'C'];
const KINDS = ['class', 'aclab', 'lunch', 'activity', 'other'];
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const toMinutes = (hhmm) => {
  const m = TIME_RE.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

/* Validate and normalise a segment list coming from the editor.
   Throws a plain Error with a message meant to be shown to the person editing. */
function normalizeSegments(input) {
  if (!Array.isArray(input)) throw new Error('Segments must be a list.');
  if (input.length > 60) throw new Error('That is more than 60 segments — something is off.');

  const segs = input.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new Error(`Row ${i + 1} is not a block.`);
    const name = String(raw.name || '').trim();
    if (!name) throw new Error(`Row ${i + 1} is missing a name.`);
    if (name.length > 60) throw new Error(`Row ${i + 1}: name is too long.`);

    const start = String(raw.start || '').trim();
    const end = String(raw.end || '').trim();
    const a = toMinutes(start);
    const b = toMinutes(end);
    if (a === null) throw new Error(`${name}: "${start}" is not a valid start time.`);
    if (b === null) throw new Error(`${name}: "${end}" is not a valid end time.`);
    if (b <= a) throw new Error(`${name} ends at or before it starts.`);

    const kind = KINDS.includes(raw.kind) ? raw.kind : 'class';
    const wave = WAVES.includes(raw.wave) ? raw.wave : null;
    const short = String(raw.short || '').trim().slice(0, 6);

    return { name, short, kind, start, end, wave, _a: a, _b: b };
  });

  segs.sort((x, y) => x._a - y._a || x._b - y._b);

  // A student only ever sees the global segments plus the ones for their own
  // lunch wave, so overlaps only matter inside each of those three views.
  for (const wave of WAVES) {
    const view = segs.filter((s) => s.wave === null || s.wave === wave);
    for (let i = 1; i < view.length; i++) {
      if (view[i]._a < view[i - 1]._b) {
        throw new Error(
          `"${view[i - 1].name}" and "${view[i].name}" overlap for ${wave === 'A' ? '1st' : wave === 'B' ? '2nd' : '3rd'} lunch.`
        );
      }
    }
  }

  return segs.map(({ _a, _b, ...s }) => s);
}

/* The lunches on a day type: a name and a start and end time each. They are
   allowed to overlap one another and to sit inside a class block -- that is
   the point of them. Throws a message meant for the person editing. */
function normalizeLunches(input) {
  if (!Array.isArray(input)) throw new Error('Lunches must be a list.');
  if (input.length > 8) throw new Error('Eight lunches is the limit.');
  const out = input.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new Error(`Lunch ${i + 1} is not filled in.`);
    const name = String(raw.name || '').trim().slice(0, 40);
    if (!name) throw new Error(`Lunch ${i + 1} needs a name.`);
    const start = String(raw.start || '').trim(), end = String(raw.end || '').trim();
    const a = toMinutes(start), b = toMinutes(end);
    if (a === null) throw new Error(`${name}: “${start}” is not a valid start time.`);
    if (b === null) throw new Error(`${name}: “${end}” is not a valid end time.`);
    if (b <= a) throw new Error(`${name} ends at or before it starts.`);
    return { name, start, end, _a: a };
  });
  if (new Set(out.map((l) => l.name.toLowerCase())).size !== out.length) throw new Error('Two lunches have the same name.');
  return out.sort((x, y) => x._a - y._a).map(({ _a, ...l }) => l);
}

function readTemplate(row) {
  let segments = [], lunches = [];
  try { segments = JSON.parse(row.segments); } catch { segments = []; }
  try { lunches = JSON.parse(row.lunches || '[]'); } catch { lunches = []; }
  return { key: row.key, name: row.name, subtitle: row.subtitle, color: row.color, sort: row.sort, segments,
           lunches: Array.isArray(lunches) ? lunches : [] };
}

const listTemplates = () =>
  db.prepare('SELECT * FROM templates ORDER BY sort, name').all().map(readTemplate);

function getTemplate(key) {
  const row = db.prepare('SELECT * FROM templates WHERE key = ?').get(key);
  return row ? readTemplate(row) : null;
}

const listCalendar = () =>
  db.prepare('SELECT date, template_key AS templateKey, note FROM calendar ORDER BY date').all();

/* The single payload the countdown page runs on. Everything the browser needs
   to work out "what is happening right now" without another round trip. */
/* Which blocks a student may give their own class name. Every block on any
   kind of day, once (by its short name). A block marked Class can be named
   unless staff took it off; any other block only if staff added it. */
function classSlots() {
  const picked = allSettings().class_slots || {};
  const out = [];
  for (const tpl of listTemplates()) for (const seg of (tpl.segments || [])) {
    if (!seg.short) continue;
    let slot = out.find((x) => x.short === seg.short);
    if (!slot) { slot = { short: seg.short, name: seg.name, kind: seg.kind, days: [] }; out.push(slot); }
    if (seg.kind === 'class') slot.kind = 'class';
    if (!slot.days.includes(tpl.name)) slot.days.push(tpl.name);
  }
  for (const slot of out) slot.on = typeof picked[slot.short] === 'boolean' ? picked[slot.short] : slot.kind === 'class';
  return out.sort((x, y) => String(x.short).localeCompare(String(y.short), undefined, { numeric: true }));
}

function publicConfig() {
  const s = allSettings();
  return {
    generatedAt: now(),
    lastUpdated: s.schedule_updated_at,
    site: {
      siteName: s.site_name,
      schoolName: s.school_name,
      tagline: s.tagline,
      supportBlurb: s.support_blurb,
      mode: s.site_mode,
      constructionNote: s.construction_note,
      docUrl: s.doc_url,
      docLabel: s.doc_label,
      // Staff applications are open to every account: the Staff Apps tab shows for everybody.
      appsOpen: s.apps_open === true,
      // How many polls are open: the Polls tab is only in the top bar while there is one.
      polls: (() => { try { return require('./db').db.prepare("SELECT COUNT(*) AS n FROM polls WHERE status = 'open' AND channel_id IS NULL").get().n; } catch { return 0; } })(),
      // Which ones: the number on the Polls tab is the open polls this browser has not seen yet.
      pollIds: (() => { try { return require('./db').db.prepare("SELECT id FROM polls WHERE status = 'open' AND channel_id IS NULL ORDER BY id").all().map((r) => r.id); } catch { return []; } })(),
    },
    notice: {
      title: s.notice_title,
      body: s.notice_body,
      seconds: Number(s.notice_seconds) || 0,
      docUrl: s.doc_url,
      docLabel: s.doc_label,
    },
    bells: {
      headsUpMinutes: Number(s.heads_up_minutes) || 0,
      tardyMinutes: Number(s.tardy_minutes) || 0,
      passingMinutes: Number(s.passing_minutes) || 5,
    },
    week: Array.isArray(s.week) && s.week.length === 7 ? s.week : ['none','purple','red','blue','red','blue','none'],
    templates: listTemplates(),
    calendar: listCalendar(),
    // The blocks (by short name) a student's own class name is used for.
    nameable: classSlots().filter((x) => x.on).map((x) => x.short),
    words: mergedWords(s.words),
    /* Whether the tab is in the top bar, and the ids of what is posted -- the
       browser compares those with the newest one it has seen to decide whether
       to put a number next to the tab. */
    announcements: {
      tab: s.announcements_tab !== false,
      ids: db.prepare('SELECT id FROM announcements ORDER BY id DESC LIMIT 50').all().map((r) => r.id),
    },
  };
}

/* What somebody who has not typed the password yet is allowed to know. */
function gateConfig() {
  const s = allSettings();
  return {
    gated: true,
    site: {
      siteName: s.site_name, schoolName: s.school_name, tagline: s.tagline,
      mode: s.site_mode, constructionNote: s.construction_note,
      docUrl: s.doc_url, docLabel: s.doc_label,
    },
    notice: {
      title: s.notice_title, body: s.notice_body, seconds: Number(s.notice_seconds) || 0,
      docUrl: s.doc_url, docLabel: s.doc_label,
    },
    words: mergedWords(s.words),
  };
}

module.exports = { WAVES, KINDS, toMinutes, normalizeSegments, normalizeLunches, listTemplates, getTemplate, listCalendar, publicConfig, gateConfig, classSlots };
