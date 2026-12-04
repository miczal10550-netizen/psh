/* The owner's assistant.

   A Claude model the owner can ask about the site: what is going on right
   now, how the server is doing, how something works, how to do something.
   It can look things up through a few read-only tools; it cannot change
   anything.

   What leaves this server: the owner's questions, and whatever the tools
   return to answer them -- server figures, counts, staff names and roles,
   what staff did in the log, and passages of the README. What never does:
   passwords and codes, email addresses, the names or usernames of students,
   and anything written in tickets, chats or forgotten-login conversations.
   (IP addresses are not collected at all.) Log entries about accounts are passed on as "what kind of
   thing happened and when", without their detail.

   It needs an Anthropic API key (ANTHROPIC_API_KEY in the environment, or
   one the owner pastes into the AI page, kept in data/anthropic.key). Each
   question costs a little money on that key. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { db, DATA_DIR, allSettings } = require('./db');
const A = require('./auth');
const presence = require('./presence');

/* Anthropic's library is only loaded when a question is actually sent to a
   Claude model. The built-in assistant (assistant-local.js) uses the lookups
   in this file and nothing else, so it works on a server where the library
   was never installed. */
function sdk() {
  try {
    return { Anthropic: require('@anthropic-ai/sdk'), betaTool: require('@anthropic-ai/sdk/helpers/beta/json-schema').betaTool };
  } catch (err) {
    const e = new Error('The library for talking to Claude is not installed on this server. Run "npm install" in the host\'s console, then restart.');
    e.status = 424; e.code = 'no_sdk';
    throw e;
  }
}

const MODEL = 'claude-opus-5-5';
const KEY_FILE = path.join(DATA_DIR, 'anthropic.key');
const ROOT = path.join(__dirname, '..');
const BOOTED = Date.now();

/* ---------------------------------- the key ---------------------------------- */
function keyInfo() {
  if (process.env.ANTHROPIC_API_KEY) return { source: 'environment', key: process.env.ANTHROPIC_API_KEY };
  try { const key = fs.readFileSync(KEY_FILE, 'utf8').trim(); if (key) return { source: 'saved', key }; } catch { /* none saved */ }
  return { source: null, key: '' };
}
function saveKey(key) {
  const clean = String(key || '').trim();
  if (!clean) { try { fs.rmSync(KEY_FILE, { force: true }); } catch { /* gone */ } return; }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(KEY_FILE, `${clean}\n`, { mode: 0o600 });
}
/* What the page may know about the key: whether there is one, and its last four characters. */
const keyStatus = () => { const k = keyInfo(); return { set: !!k.key, source: k.source, ending: k.key ? k.key.slice(-4) : '' }; };

/* -------------------------------- what it can see -------------------------------- */
const scrub = (text) => String(text == null ? '' : text)
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
  .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '[address]')
  .replace(/\b[0-9a-f]{1,4}(:[0-9a-f]{0,4}){3,7}\b/gi, '[address]');
const mb = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${Math.round(n / 1048576)} MB`);
const span = (ms) => { const s = Math.round(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return [d ? `${d}d` : '', h ? `${h}h` : '', `${m}m`].filter(Boolean).join(' '); };
const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
function folderSize(dir) {
  let total = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) total += e.isDirectory() ? folderSize(path.join(dir, e.name)) : sizeOf(path.join(dir, e.name)); } catch { /* not there */ }
  return total;
}
const count = (sql, ...args) => { try { return db.prepare(sql).get(...args).n; } catch { return null; } };

function serverStatus() {
  const mem = process.memoryUsage();
  let codeNewer = false;
  try { const { stamps } = require('./build'); codeNewer = !!stamps({ is_owner: true }).restart; } catch { /* unknown */ }
  const s = allSettings();
  return {
    time_now: new Date().toString(),
    server_started: new Date(BOOTED).toString(),
    running_for: span(Date.now() - BOOTED),
    needs_restart_because_code_changed: codeNewer,
    node_version: process.version,
    system: `${os.type()} ${os.release()} (${os.arch()})`,
    cpu: `${os.cpus().length} core(s), load ${os.loadavg().map((n) => n.toFixed(2)).join(' / ')} (1, 5, 15 min)`,
    memory_used_by_site: mb(mem.rss),
    memory_javascript_heap: `${mb(mem.heapUsed)} of ${mb(mem.heapTotal)}`,
    memory_free_on_machine: `${mb(os.freemem())} of ${mb(os.totalmem())}`,
    database_file: mb(sizeOf(path.join(DATA_DIR, 'bell.db'))),
    uploaded_files: mb(folderSize(path.join(DATA_DIR, 'uploads'))),
    site_mode: ({ public: 'Open', normal: 'Accounts only', construction: 'Under construction' })[s.site_mode] || s.site_mode,
    signing_in_disabled: s.logins_disabled === true,
    timezone: process.env.TZ || 'the machine default',
  };
}

function whoIsHere() {
  const live = presence.liveNow();
  const staff = db.prepare('SELECT * FROM staff WHERE disabled = 0 ORDER BY name').all().map((st) => {
    const v = A.staffViewer(st);
    const tabs = live.filter((r) => r.who === v.who);
    const front = tabs.find((r) => presence.stateOf(r) === 'online') || tabs[0];
    return { name: st.name, heading: v.title, status: presence.statusOf(v.who), page: front ? front.page : null, last_seen: st.last_seen_at };
  });
  const pages = {};
  for (const r of live) pages[r.page || '/'] = (pages[r.page || '/'] || 0) + 1;
  return {
    browsers_open_now: live.length,
    looking_at_the_site: live.filter((r) => presence.stateOf(r) === 'online').length,
    idle: live.filter((r) => presence.stateOf(r) === 'idle').length,
    signed_in_not_staff: live.filter((r) => r.who && !/^staff:/.test(r.who)).length,
    guests: live.filter((r) => !r.who).length,
    by_page: pages,
    staff,   // staff only: students are counted, never named
  };
}

function siteOverview() {
  const s = allSettings();
  const roles = db.prepare("SELECT key, name FROM roles WHERE key <> 'member' ORDER BY rank DESC").all()
    .map((r) => ({ role: r.name, people: count('SELECT COUNT(*) AS n FROM staff_roles sr JOIN staff st ON st.id = sr.staff_id WHERE sr.role_key = ? AND st.disabled = 0', r.key) }));
  const m0 = new Date(); m0.setHours(0, 0, 0, 0); const w0 = new Date(m0); w0.setDate(w0.getDate() - 6);
  const day = m0.toISOString(), week = w0.toISOString();   // since 12am today; today and the six days before
  return {
    site_name: s.site_name, school_name: s.school_name, site_mode: ({ public: 'Open', normal: 'Accounts only', construction: 'Under construction' })[s.site_mode] || s.site_mode,
    accounts: { total: count('SELECT COUNT(*) AS n FROM students'), switched_off: count('SELECT COUNT(*) AS n FROM students WHERE disabled = 1'), with_roles: count('SELECT COUNT(*) AS n FROM students WHERE staff_id IS NOT NULL'), made_in_last_day: count('SELECT COUNT(*) AS n FROM students WHERE created_at > ?', day), made_in_last_week: count('SELECT COUNT(*) AS n FROM students WHERE created_at > ?', week) },
    staff: { total: count('SELECT COUNT(*) AS n FROM staff WHERE disabled = 0'), by_role: roles },
    support_tickets: { open: count("SELECT COUNT(*) AS n FROM tickets WHERE status = 'open'"), answered_waiting: count("SELECT COUNT(*) AS n FROM tickets WHERE status = 'waiting'"), closed: count("SELECT COUNT(*) AS n FROM tickets WHERE status = 'resolved'"), not_read_by_staff: count("SELECT COUNT(*) AS n FROM tickets WHERE seen_by_staff = 0 AND status <> 'resolved'"), nobody_has_taken: count("SELECT COUNT(*) AS n FROM tickets WHERE claimed_by IS NULL AND status <> 'resolved'") },
    forgotten_login_requests_waiting: count('SELECT COUNT(*) AS n FROM recovery_requests'),
    staff_chat: { chats: count('SELECT COUNT(*) AS n FROM chat_channels'), messages: count('SELECT COUNT(*) AS n FROM chat_messages'), messages_in_last_day: count('SELECT COUNT(*) AS n FROM chat_messages WHERE created_at > ?', day) },
    announcements: count('SELECT COUNT(*) AS n FROM announcements'),
    visitors: { browsers_today: count('SELECT COUNT(*) AS n FROM visitors WHERE last_seen > ?', day), browsers_this_week: count('SELECT COUNT(*) AS n FROM visitors WHERE last_seen > ?', week), browsers_ever: count('SELECT COUNT(*) AS n FROM visitors') },
    devices_set_up_for_notifications: count('SELECT COUNT(*) AS n FROM push_subs'),
    schedule_last_changed: s.schedule_updated_at || null,
  };
}

/* The log. What staff and the system did is passed on in full (minus emails
   and addresses). Entries about accounts -- sign-ups, forgotten logins,
   scans -- carry people's names, so only their kind and time are given. */
const PRIVATE_ACTIONS = /^(student\.|account\.|access\.)/;
function recentActivity({ limit, about }) {
  const n = Math.max(1, Math.min(120, Number(limit) || 40));
  const q = String(about || '').trim().toLowerCase();
  const rows = db.prepare("SELECT actor, action, detail, created_at FROM audit WHERE action <> 'staff.secret_role' ORDER BY id DESC LIMIT 600").all();   // secret roles are never told
  const out = [];
  for (const r of rows) {
    const hidden = PRIVATE_ACTIONS.test(r.action);
    const line = { when: r.created_at, who: hidden ? null : (r.actor === 'system' ? 'the site' : r.actor), what: r.action, detail: hidden ? '(not passed on: it names an account)' : scrub(r.detail).slice(0, 300) };
    if (q && !`${line.what} ${line.detail} ${line.who || ''}`.toLowerCase().includes(q)) continue;
    out.push(line);
    if (out.length >= n) break;
  }
  return { entries: out, note: 'newest first; times are UTC' };
}

/* The README, a section at a time: the site's own description of how each part works. */
let readme = null;
function sections() {
  if (!readme) {
    let text = '';
    try { text = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'); } catch { /* none */ }
    readme = text.split(/\n(?=#{1,4} )/).map((part) => ({ title: (/^#{1,4} (.+)/.exec(part) || [, 'Introduction'])[1].trim(), text: scrub(part.trim()) })).filter((p) => p.text);
  }
  return readme;
}
function howItWorks({ topic }) {
  const words = String(topic || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const all = sections();
  if (!words.length) return { sections_available: all.map((p) => p.title) };
  const scored = all.map((p) => {
    const title = p.title.toLowerCase(), body = p.text.toLowerCase();
    return { p, score: words.reduce((a, w) => a + (title.includes(w) ? 6 : 0) + Math.min(4, body.split(w).length - 1), 0) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 4);
  if (!scored.length) return { found: false, sections_available: all.map((p) => p.title) };
  let room = 9000;
  return { found: true, passages: scored.map(({ p }) => { const text = p.text.slice(0, Math.max(0, room)); room -= text.length; return { section: p.title, text }; }).filter((x) => x.text) };
}

const json = (value) => JSON.stringify(value);
const toolSpecs = [
  ({
    name: 'server_status',
    description: 'How the server is doing right now: the current time, how long it has been running, whether it needs a restart, Node version, CPU load, memory, the size of the database and uploaded files, the site mode, and whether signing in is disabled. Call this for any question about the server, its health, uptime, memory, or "is everything ok".',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => json(serverStatus()),
  }),
  ({
    name: 'who_is_here',
    description: 'Who is on the site at this moment: how many browsers are open, how many are looking at it or idle, how many are signed-in students or guests (counts only), which pages they are on, and every member of staff with their heading, whether they are online, idle or offline, and the page they are on. Call this for "who is online", "what is going on right now", or where a member of staff is.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => json(whoIsHere()),
  }),
  ({
    name: 'site_overview',
    description: 'Counts that describe the whole site: accounts, staff by role, support tickets by state, forgotten-login requests waiting, staff chat size, announcements, visitors today, this week and ever, and devices set up for notifications. Call this for "how is the site doing", "how many ...", or a summary of what needs attention.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => json(siteOverview()),
  }),
  ({
    name: 'recent_activity',
    description: 'The newest entries of the site log: what staff and the site itself did, and when (role and schedule changes, tickets taken or closed, restarts, updates installed, notifications that failed, chats rearranged). Entries about accounts are listed by kind and time only. Call this for "what happened", "what changed", "who did X", or to explain something odd. Use `about` to narrow to a word such as "ticket", "role", "restart" or a staff name.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', description: 'How many entries, 1 to 120. Default 40.' }, about: { type: 'string', description: 'Only entries containing this word.' } }, additionalProperties: false },
    run: (input) => json(recentActivity(input || {})),
  }),
  ({
    name: 'how_it_works',
    description: 'The site\'s own documentation (its README), searched by topic. Returns the passages that describe how a feature works and where it is in the staff console. Call this for any "how do I", "how does ... work", "where is", or "what does ... do" question about the site, before answering from memory. Give a few plain words as the topic, such as "temporary password", "add staff", "updates", "notifications", "roles". With no topic it lists the sections there are.',
    inputSchema: { type: 'object', properties: { topic: { type: 'string', description: 'What to look up, in a few words.' } }, additionalProperties: false },
    run: (input) => json(howItWorks(input || {})),
  }),
];

const SYSTEM = `You are the assistant built into the staff console of a school bell-schedule website called PSH Bell. It is an independent, student-run site for Parkway South High: a live countdown to the next bell, the schedule and calendar, announcements, support tickets, and a staff console with chat, accounts, roles and permissions. The person you are talking to is the owner of the site, who built it and runs it but is not a professional system administrator. Only the owner can reach you.

Your job is to answer the owner's questions about the site: what is happening on it right now, how the server is doing, what changed recently, how a feature works, and how to do something in the staff console.

You have read-only tools that look at the live site. Use them whenever the answer depends on the current state of the site or on how the site itself works, instead of answering from general knowledge: the owner is asking about this site, and a guess that sounds right but is not true of it is worse than saying you could not find out. For a "how do I" or "how does it work" question, look it up with how_it_works first. If a tool does not have what is needed, say plainly what you could not see.

You cannot change anything. If the owner asks you to do something (restart the server, give someone a role, close a ticket), say that you can only look, and tell them where in the staff console to do it.

Some things are deliberately kept from you so that they never leave the server: passwords, email addresses, the names of students, and what is written in tickets, chats and forgotten-login conversations. (IP addresses are not collected anywhere on the site.) If the owner asks for one of those, explain that it is not shared with you and point them to the page of the staff console that shows it.

Answer the way a knowledgeable colleague would in a chat: start with the answer, keep it short, and use plain words. Give numbers with their units. When you list steps, number them and name the exact section and button. Times from the tools are in UTC unless they say otherwise; the school is on US Central time, so convert when you tell the owner a time, and say which zone you mean.`;

/* history: [{ role: 'user' | 'assistant', content: 'text' }], ending with the new question.
   -> { text, usage: { input, output }, tools: ['server_status', ...] } */
async function ask(history) {
  const { key } = keyInfo();
  if (!key) { const err = new Error('No Anthropic API key is set yet. Paste one in below to start.'); err.status = 409; err.code = 'no_key'; throw err; }
  const { Anthropic, betaTool } = sdk();
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120000 });
  const used = [];
  const watched = toolSpecs.map((spec) => betaTool(spec)).map((t) => ({ ...t, run: async (input, ctx) => { used.push(t.name); try { return await t.run(input, ctx); } catch (e) { return json({ error: `this lookup failed: ${e.message}` }); } } }));

  let final;
  const base = { model: MODEL, max_tokens: 16000, system: SYSTEM, tools: watched, messages: history, max_iterations: 8 };
  try {
    try {
      final = await client.beta.messages.toolRunner({
        ...base,
        output_config: { effort: 'medium' },
        // If the model's safety checks decline a request, the API re-runs it on a fallback model by itself.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
    } catch (first) {
      /* The extras above are refused on some keys and accounts. The question matters more than they do: ask again without them. */
      if (!(first instanceof Anthropic.BadRequestError)) throw first;
      console.warn('[assistant] asking again without the optional settings:', first.message);
      used.length = 0;
      final = await client.beta.messages.toolRunner(base);
    }
  } catch (err) {
    console.warn('[assistant] the question failed:', err && err.status ? `${err.status} ` : '', err && err.message);
    const e = new Error(
      err instanceof Anthropic.AuthenticationError ? 'Anthropic did not accept the API key. Check it, or paste a new one.'
      : err instanceof Anthropic.PermissionDeniedError ? 'That API key is not allowed to use this model.'
      : err instanceof Anthropic.NotFoundError ? `This API key cannot use the model the assistant asks for (${MODEL}). Check the key's workspace has access to it.`
      : err instanceof Anthropic.RateLimitError ? 'Anthropic is limiting requests on this key right now. Wait a minute and ask again.'
      : err instanceof Anthropic.BadRequestError ? `Anthropic refused the request: ${err.message}`
      : err instanceof Anthropic.APIConnectionError ? 'The server could not reach Anthropic. The host may not allow outgoing connections, or the network is down.'
      : err instanceof Anthropic.APIError ? `Anthropic answered with an error (${err.status}). Try again in a moment.`
      : `The assistant failed: ${err.message}`);
    /* Not a 5xx: a host's proxy replaces those with its own blank error page, and the reason above never reaches the screen. */
    e.status = 424;
    throw e;
  }

  if (final.stop_reason === 'refusal') return { text: 'The model declined to answer that one. Try asking it another way.', usage: usageOf(final), tools: used };
  const text = final.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return {
    text: text || (final.stop_reason === 'max_tokens' ? 'The answer was cut off before it finished. Ask for a shorter one.' : 'The model gave no answer. Ask again.'),
    usage: usageOf(final), tools: Array.from(new Set(used)),
  };
}
const usageOf = (m) => ({ input: (m.usage && (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0)) || 0, output: (m.usage && m.usage.output_tokens) || 0 });

module.exports = { ask, keyStatus, saveKey, serverStatus, whoIsHere, siteOverview, recentActivity, howItWorks, MODEL };
