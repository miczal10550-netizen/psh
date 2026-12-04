/* New features, and holding them back. Every update file carries
   catalog/features.json: the new things in it (a feature, a button, a page),
   and where each one is on the pages. The owner can set any of them as
   Coming soon, Disabled or Hidden -- when installing the update (a checklist),
   or afterwards in Staff -> New features -- and back to Normal when ready.
   Holding one back is done with ordinary Features rules (src/features.js)
   whose ids start "cat-", so the pages need nothing new. */
const fs = require('fs');
const path = require('path');
const { getSetting, setSetting } = require('./db');
const F = require('./features');

const FILE = path.join(__dirname, '..', 'catalog', 'features.json');
const STATES = ['on', 'soon', 'off', 'hidden'];
const LOOKS = ['auto', 'badge', 'tag', 'cover'];
const ALL = ['guests', 'students', 'staff'];

/* Read fresh each time: an update may have just replaced the file. */
const good = (e) => e && /^[a-z0-9-]{2,16}$/.test(e.id) && Array.isArray(e.parts) && e.parts.length;
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
/* What the updates added. */
const entries = () => { const doc = read(); return (Array.isArray(doc.entries) ? doc.entries : []).filter(good); };
/* Everything else on the site that can be held back (Staff -> All features). */
const library = () => { const doc = read(); return (Array.isArray(doc.library) ? doc.library : []).filter(good); };
const everything = () => { const seen = new Set(); return entries().concat(library()).filter((e) => (seen.has(e.id) ? false : seen.add(e.id))); };
const idList = (key) => { const v = getSetting(key, []); return Array.isArray(v) ? v.map(String) : []; };
/* Dismissed: taken off the New features list. Pinned: something from All features whose status was changed, shown on New features for easy access. */
const dismissed = () => idList('catalog_dismissed'), pinned = () => idList('catalog_pinned');
const known = () => { const v = getSetting('catalog_known', []); return Array.isArray(v) ? v : []; };
const markKnown = (ids) => { const k = new Set(known()); let n = 0; for (const id of ids) if (!k.has(id)) { k.add(id); n += 1; } if (n) setSetting('catalog_known', Array.from(k)); };

const ruleId = (id, i) => `cat-${id}-${i}`;
const mine = (id) => F.list().filter((r) => r.id.startsWith(`cat-${id}-`));
/* -> { state, look, soon } as it is set now */
function statusOf(entry) {
  const rules = mine(entry.id);
  if (!rules.length) return { state: 'on', look: 'auto', soon: 'Coming soon' };
  return { state: rules[0].state, look: rules.every((r) => r.look === rules[0].look) ? rules[0].look : 'auto', soon: rules[0].soon || 'Coming soon', custom: rules.some((r, i) => r.look !== (entry.parts[i] || {}).look) };
}
/* The Features rules that hold one entry back. look 'auto' = each part's own suggested look. */
function rulesFor(entry, { state, look = 'auto', soon = 'Coming soon' }) {
  return entry.parts.map((p, i) => ({
    id: ruleId(entry.id, i), page: p.page || 'all', sel: p.sel || '', selPhone: p.selPhone || '', devices: ['computer', 'phone'],
    text: '', name: `${entry.name} — ${p.name || 'part'}`, state, soon, note: '',
    look: look !== 'auto' ? look : (LOOKS.includes(p.look) ? p.look : 'auto'), groups: ALL, people: [], except: [],
  }));
}
function setStatus(id, want) {
  const entry = everything().find((e) => e.id === id);
  if (!entry) return null;
  const state = STATES.includes(want.state) ? want.state : 'on';
  const rest = F.list().filter((r) => !r.id.startsWith(`cat-${id}-`));
  const next = state === 'on' ? rest : rest.concat(rulesFor(entry, { state, look: LOOKS.includes(want.look) ? want.look : 'auto', soon: String(want.soon || 'Coming soon').slice(0, 40) }));
  setSetting('feature_rules', F.clean(next));
  return statusOf(entry);
}
/* When an update is installed: the ones ticked are held back, and everything in the catalog now counts as seen. */
function hold(list) {
  const done = [];
  for (const h of Array.isArray(list) ? list.slice(0, 50) : []) {
    if (!h || typeof h.id !== 'string') continue;
    if (!entries().some((e) => e.id === h.id)) continue;
    if (setStatus(h.id, { state: STATES.includes(h.state) && h.state !== 'on' ? h.state : 'soon', look: h.look, soon: h.soon })) done.push(h.id);
  }
  markKnown(entries().map((e) => e.id));
  return done;
}
/* "New" for two weeks after it was added. */
const shape = (e) => ({ ...e, status: statusOf(e), isNew: !!e.added && Date.now() - new Date(e.added).getTime() < 14 * 864e5 });
/* New features: what the updates added, plus what was pinned from All features -- less what was dismissed. */
function shaped() {
  const gone = new Set(dismissed()), pins = new Set(pinned());
  const news = new Set(entries().map((e) => e.id));
  return everything().filter((e) => (news.has(e.id) || pins.has(e.id)) && !gone.has(e.id)).map((e) => ({ ...shape(e), pinned: !news.has(e.id) }));
}
const shapedDismissed = () => { const gone = new Set(dismissed()); return everything().filter((e) => gone.has(e.id)).map(shape); };
const shapedAll = () => { const gone = new Set(dismissed()), pins = new Set(pinned()), news = new Set(entries().map((e) => e.id)); return everything().map((e) => ({ ...shape(e), onList: (news.has(e.id) || pins.has(e.id)) && !gone.has(e.id) })); };
/* Its status was changed: it belongs on the New features list (again). */
function pin(id) {
  if (!everything().some((e) => e.id === id)) return;
  setSetting('catalog_dismissed', dismissed().filter((x) => x !== id));
  if (!entries().some((e) => e.id === id) && !pinned().includes(id)) setSetting('catalog_pinned', pinned().concat(id));
}
/* Off the list. Whatever it was set to goes back to Normal, so nothing stays held back out of sight. */
function dismiss(id) {
  if (!everything().some((e) => e.id === id)) return false;
  setStatus(id, { state: 'on' });
  setSetting('catalog_pinned', pinned().filter((x) => x !== id));
  if (!dismissed().includes(id)) setSetting('catalog_dismissed', dismissed().concat(id));
  return true;
}
const restore = (id) => { setSetting('catalog_dismissed', dismissed().filter((x) => x !== id)); if (!entries().some((e) => e.id === id)) pin(id); };

module.exports = { entries, library, everything, known, markKnown, statusOf, setStatus, hold, shaped, shapedDismissed, shapedAll, pin, dismiss, restore, rulesFor, STATES, LOOKS };
