/* The built-in assistant: no outside service, no key, nothing leaves the server.

   It is not a language model. It works out what is being asked from the
   words (forgiving typos), looks the answer up in the site's own data, and
   writes it out. It reads one question at a time but remembers the
   conversation: "and yesterday?", "what about him?", "more" carry on from
   the question before. It follows plain directions about the answer --
   short, in detail, just the number, the last 5, no bullets.

   What it can look up: the server, who is here, any person or account by
   name, counts of anything, lists (staff, accounts, tickets, roles), who has
   a role or a permission, today's schedule and any day's, the log filtered
   by person, topic and time, settings, updates, and the written how-tos and
   documentation. Outside that it says so and offers the nearest things it
   does know. Only the owner can ask, so it names people freely. */
const ai = require('./ai');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { db, getSetting, allSettings } = require('./db');

const zone = () => { try { return String(getSetting('timezone', 'America/Chicago')); } catch { return 'America/Chicago'; } };
const at = (iso) => { try { return new Date(iso).toLocaleString('en-US', { timeZone: zone(), weekday: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return String(iso); } };
const ago = (iso) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const PAGE = { '/': 'the countdown', '/schedule': 'the schedule', '/calendar': 'the calendar', '/announcements': 'announcements', '/support': 'support', '/staff': 'the staff console', '/apps': 'Staff Apps', '/signin': 'the sign-in page', '/list-updates': 'List updates' };
const page = (p) => PAGE[p] || p || 'the site';

/* How-tos written out by hand: the things an owner asks most. Each has the
   words that bring it up and the steps. Anything else is looked up in the
   documentation. */
const HOWTO = [
  { keys: ['add staff', 'make staff', 'new staff', 'give role', 'give roles', 'promote', 'hire'], title: 'Add a member of staff',
    steps: ['The person signs up on the site first (username and password).', 'Open **Add and manage staff** and press **Add staff**.', 'Search for them, press their name, tick their roles, and press **Add staff**.'], note: 'On the Accounts page, **Make staff** on someone\'s card opens the same box with them already chosen.' },
  { keys: ['remove staff', 'fire', 'take roles', 'remove role', 'demote'], title: 'Remove someone from staff',
    steps: ['Open **Add and manage staff** and pick the person.', 'Press **Edit** to untick roles, or **Delete** to remove them from staff altogether.'], note: 'Their account stays as an ordinary one, and their chat messages stay.' },
  { keys: ['reset password', 'forgot password', 'forgot login', 'temporary password', 'new password', 'locked out'], title: 'Help someone who forgot their password',
    steps: ['Open **Accounts**. If they sent a request it is under **Forgotten logins**: press **Open chat**.', 'Ask what you need to be sure it is really them.', 'Press **Send code**. A temporary password appears on their screen: it works once, for 5 minutes, and then they choose a new one.'], note: 'With no request, find their card on Accounts, open it and press **Reset password**, then give them the temporary password yourself.' },
  { keys: ['restart', 'reboot', 'stop server', 'stop the server'], title: 'Restart or stop the server',
    steps: ['Open **Server** (owner only).', 'Press **Restart**. The site goes away for a few seconds and comes back; everybody stays signed in.'], note: 'When the server\'s code has changed since it started, a bar at the bottom of the page offers **Restart now**.' },
  { keys: ['update', 'install update', 'deploy', 'upload update', 'pshupdate'], title: 'Put new code on the website',
    steps: ['On the copy where the code is edited, open **Updates** and press **Download update file**.', 'On the website, open **Updates**, press **Upload update** and choose that file.', 'Restart when it says to (and run npm install first if it says so).', 'Back on the first copy, press **Updated** so the next file only holds newer changes.'], note: 'Installing asks for your own password. If the website will not take the file, the same page has **Download the whole code as a zip**: upload it in the host\'s file manager, unarchive it over the site\'s files and restart.' },
  { keys: ['role color', 'role color', 'change color', 'change color', 'color of', 'color of'], title: 'Change a role\'s color',
    steps: ['Open **Roles** and pick the role.', 'Use the color picker, a ready color, or type a code such as #991b1b in **Color code**.', 'Press **Save**. Open pages pick it up by themselves within seconds.'], note: 'A person\'s name color comes from their heading: the highest leadership role they hold, or the combined title of their operational roles.' },
  { keys: ['permission', 'permissions', 'allow', 'what can', 'access to'], title: 'Change what someone can do',
    steps: ['Open **Permissions**.', 'Pick a role (or one person) and tick or untick what they may do.', 'Save. It applies straight away.'], note: 'Roles are edited under **Roles**; the owner always has everything.' },
  { keys: ['disable login', 'lock site', 'lockdown', 'sign everyone out', 'log everyone out', 'kick everyone'], title: 'Lock the site down',
    steps: ['Open **Accounts** and press **Advanced options**.', '**Disable login** stops everybody but you from signing in or signing up.', '**Sign everyone out** signs out every device except yours.'], note: 'Each one asks for your password. Disable login first, then sign everyone out.' },
  { keys: ['delete account', 'disable account', 'rename account', 'switch off account', 'ban'], title: 'Delete, disable or rename an account',
    steps: ['Open **Accounts** and search for the person.', 'Press their card. The popup has **Rename**, **Disable** and **Delete**.'], note: 'An account with roles has to lose them first before it can be deleted.' },
  { keys: ['bell time', 'bell times', 'schedule', 'block times', 'edit schedule', 'day type', 'lunch'], title: 'Change the bell times',
    steps: ['Open **Bell times** in the staff console.', 'Pick the day type, change the start and end of each block, and save.', 'Which day type a date uses is set under **Calendar**.'] },
  { keys: ['announcement', 'announce', 'post news'], title: 'Post an announcement',
    steps: ['Open **Announcements** in the staff console.', 'Write the title and text and post it.'], note: 'People who turned notifications on are told.' },
  { keys: ['ip', 'ip address', 'ip addresses', 'see ips', 'logip'], title: 'IP addresses',
    steps: ['IP addresses are never stored: not in the database, not in a log, and no page shows one, not even to the owner.', 'If Staff → Locations is switched on, a visitor’s address is looked up on this server for a moment to get an approximate city and state. Only the city and state are kept, with a scrambled fingerprint of the address that lets a ban recognize it but cannot be turned back into the address.'] },
  { keys: ['ticket', 'tickets', 'support ticket', 'take ticket', 'claim', 'answer ticket'], title: 'Answer a support ticket',
    steps: ['Open **Tickets** and pick one.', 'Press **Take this ticket**. From then on only you answer it.', 'To get help, press **Bring someone in** and choose people, a role, or everyone online.'], note: 'The owner can always reply to a ticket somebody else has taken. A closed ticket leaves the Active list.' },
  { keys: ['owner', 'become owner', 'make owner', 'lost owner', 'owner account'], title: 'Make an account the owner',
    steps: ['Sign up for an account on that copy of the site.', 'In the server console type `owner=yourusername`.'], note: 'The local copy and the website have separate databases, so it is done once on each.' },
  { keys: ['chat order', 'rearrange chat', 'move chat', 'reorder'], title: 'Rearrange the chats',
    steps: ['In **Chat**, drag a chat up or down the list.', 'Or right-click it and choose **Move up** or **Move down**.'] },
  { keys: ['live countdown', 'countdown notification', 'live notification'], title: 'The live countdown notification',
    steps: ['On the device, turn notifications on, then open Settings and choose **Live countdown in notifications**.', 'While school is on, one silent notification stays in the notification shade and is rewritten every minute: the block, when it ends, minutes left, what is next.'], note: 'It is per device. It is not a true phone "live activity" (those need a real app), and iPhones are only told at each change of block.' },
  { keys: ['hide from members', 'hide someone', 'hide person', 'hide myself', 'hidden', 'hide list', 'members list', 'member list', 'hide staff'], title: 'Hide someone from the members list',
    steps: ['Open **Add and manage staff** and pick the person (it can be you).', '**Hide person from the list** takes them off the members list for everybody.', '**Hide list from person** stops that one person seeing the members list at all.'], note: 'The same buttons undo it. Your own members list can also be put away with the × at its top; a tab at the edge brings it back.' },
  { keys: ['class name', 'class names', 'name their class', 'block name', 'block names', 'rename block', 'students name'], title: 'Class names on blocks',
    steps: ['Students with an account open their profile (top right) → **Edit my classes** and type a class for each block.', 'Open **Class names** in the staff console to choose which blocks they may name: **Remove** takes one off, **Add** puts one on.', 'A new block on **Bell times** shows up there by itself.'], note: 'Only the student sees their own class names.' },
  { keys: ['profile picture', 'avatar', 'pfp', 'picture'], title: 'Profile pictures',
    steps: ['Press your picture at the top right to open your profile.', 'Under **Profile picture** press **Add a picture** (PNG, JPEG, GIF or WebP, up to 2 MB).', '**Change picture** and **Remove picture** are in the same place.'], note: 'Students and staff do it the same way. A student\'s picture is seen only by them and by staff.' },
  { keys: ['direct message', 'close dm', 'delete dm', ' dm ', ' dms ', 'close chat', 'delete chat', 'delete conversation'], title: 'Close or delete a direct message',
    steps: ['Open the direct message in **Chat** (or right-click it in the list).', '**Close** takes it off your own list; nothing is deleted and it comes back when either of you writes.', '**Delete** removes the whole conversation for both people, after asking you to confirm.'] },
  { keys: ['sidebar', 'side bar', 'hide sections', 'collapse', 'find a section', 'navigation'], title: 'Getting around the staff console',
    steps: ['The list on the left is in five groups; press a group\'s name to fold it shut.', 'Type in **Find a section** and press Enter to jump to one.', 'The arrow beside the search box hides the whole list; the tab at the left edge brings it back.'] },
  { keys: ['viewers', 'who visited', 'visitor list', 'see visitors'], title: 'See who is on the site',
    steps: ['Open **Viewers**. The big number is how many browsers have the site open now.', 'The tabs under it are **Here now**, **Staff** and **Everyone** who has visited.', 'It refreshes by itself.'] },
  { keys: ['scan to sign in', 'barcode', 'scan'], title: 'Sign in by scanning',
    steps: ['On a device that is already signed in, open your profile (top right) and press **Show** under Sign-in barcode.', 'On the new device press **Scan to sign in** and point it at the barcode.', 'A box appears on the first device: press **Approve**.'], note: 'Nobody gets in unless you approve it.' },
  { keys: ['role hierarchy', 'hierarchy', 'chain of roles', 'role chain', 'role order', 'order of roles', 'who outranks', 'rank of roles'], title: 'The role hierarchy',
    steps: ['Open **Overview**: the **Role hierarchy** card lists every role, highest first, with how many people hold each.', 'To change the order, open **Roles** and drag a role up or down (the owner can also use **Role ladder**).', 'A role can manage the roles under it, never the ones above.'], note: 'On a support ticket the tag beside a name is Owner, Head Admin, Admin, Jr Admin or Support, whichever is the highest they hold.' },
  { keys: ['password rules', 'password requirements', 'password need', 'password needs', 'strong password', 'minimum requirements', 'password must'], title: 'What a password needs',
    steps: ['8 or more characters.', 'A letter, a number, and a special character such as ! ? # or @.'], note: 'On the sign-up page a red checklist appears if a password falls short, and ticks each line off as it is typed. Passwords made before this rule still work.' },
  { keys: ['assistant', 'this ai', 'claude', 'api key'], title: 'This assistant',
    steps: ['It works by itself with no key and nothing leaves the server: it works out the kind of question and looks the answer up in the site\'s own data.', 'It is not a language model, so it cannot reason about anything or write things for you. It answers what it can look up, and says so when it cannot.'] },
  { keys: ['notification', 'notifications', 'push', 'not getting notifications'], title: 'Sort out notifications',
    steps: ['On the device, open Settings and choose **Check notifications**: it goes through each step and says which one fails.', 'Use **Test it with the app shut** to see whether the phone holds notifications back while the app is closed.', 'On **Add and manage staff**, a person\'s **Notification devices** shows whether the last one got through.'] },
];

const has = (q, ...words) => words.some((w) => q.includes(w));
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
const rows = (sql, ...a) => safe(() => db.prepare(sql).all(...a), []);
const row = (sql, ...a) => safe(() => db.prepare(sql).get(...a), null);
const num = (sql, ...a) => { const r = row(sql, ...a); return r ? Number(r.n) || 0 : 0; };
const day = (iso) => { try { return new Date(iso).toLocaleDateString('en-US', { timeZone: zone(), month: 'short', day: 'numeric', year: 'numeric' }); } catch { return String(iso); } };
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

/* ------------------------------ reading the question ------------------------------ */

/* The schedule engine the pages use, run here so "what block is it" gets the
   same answer the countdown shows. It reads the local clock, so the clock is
   put on the school's time first. */
let engine = null;
function sched() {
  safe(() => { process.env.TZ = zone(); });
  if (!engine) {
    const ctx = vm.createContext({ window: {}, localStorage: { getItem: () => '{}' }, console });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'schedule.js'), 'utf8'), ctx);
    engine = { S: ctx.window.Sched, date: (ms) => vm.runInContext(`new Date(${Number(ms)})`, ctx) };
  }
  return engine;
}

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1) + (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] && a[i - 1] !== b[j - 1] ? -1 : 0));
    prev = cur;
  }
  return prev[b.length];
}

/* Words the assistant acts on. A mistyped one ("tikets", "sever", "anouncement")
   is read as the word it is closest to. Names of people and roles are added so
   they are never "corrected" into something else. */
const WORDS = ('server uptime memory storage database restart running online offline idle ticket tickets account accounts student students staff schedule tomorrow yesterday today tonight week month '
  + 'announcement announcements permission permissions role roles visitor visitors viewer viewers password restart update updates version settings setting timezone calendar lunch block period bell '
  + 'countdown notification notifications message messages chat owner disabled hidden list show many happened changed recent activity attention overview summary number total count '
  + 'school class classes signed sign login logins logged device devices application applications short brief detail detailed everything problems issues status report email username profile '
  + 'monday tuesday wednesday thursday friday saturday sunday morning afternoon minutes hours delete rename reset temporary forgot install download upload color color member members open closed taken untaken '
  + 'what when where which who whose how many much does there their they have that this with from about tell give please thanks thank hello should could would '
  + 'these those after again before being every first going great other right since still thing things think under until while write never always because really person people doing between another '
  + 'something anything everything nothing someone anyone everyone somebody anybody everybody without within during around against already almost enough might maybe often quite rather shall today there where '
  + 'three seven eight using check looks seems makes takes gives needs wants works shows tells means comes named called asked start starts ended ends begin left right later early newer older').split(' ');
function fixTypos(text, extra) {
  const known = new Set([...WORDS, ...extra]);
  const pool = Array.from(known).filter((w) => w.length >= 5);
  return text.split(' ').map((tok) => {
    if (tok.length < 5 || known.has(tok) || /[^a-z]/.test(tok)) return tok;
    if (tok.endsWith('s') && known.has(tok.slice(0, -1))) return tok;
    const max = tok.length >= 8 ? 2 : 1;
    let best = null, bestD = 9, tie = false;
    for (const w of pool) { const d = lev(tok, w); if (d < bestD) { best = w; bestD = d; tie = false; } else if (d === bestD && w !== best) tie = true; }
    return best && bestD <= max && !(tie && bestD > 1) ? best : tok;
  }).join(' ');
}

/* Directions about the answer itself, taken out of the question once read. */
function styleOf(raw) {
  let q = raw;
  const take = (re) => { const m = re.exec(q); if (m) q = q.replace(re, ' '); return m; };
  const style = { brief: false, detail: false, plain: false, numberOnly: false, limit: 0 };
  if (take(/\b(just|only) (the |a )?(number|count|total)\b/)) { style.numberOnly = true; style.brief = true; }
  if (take(/\b(in |with )?(no|without) (bullets?|bullet points?|formatting|markdown|bold|lists?)\b/) || take(/\b(as |in )?plain text\b/)) style.plain = true;
  if (take(/\b(keep it |make it |be |in )?(short|shorter|brief|briefly|quick|quickly|concise|simple|one line|one sentence|a sentence|tldr|tl dr|summari[sz]ed?|in short)\b/)) style.brief = true;
  if (take(/\b(in |with |give |more )?(detail|details|detailed|in depth|full|fully|long|longer|everything about|all the info|more info|more information|as much as you can)\b/)) style.detail = true;
  const lim = take(/\b(?:top|last|latest|first|newest|recent|past|show|give me|list)\s+(\d{1,3})\b(?!\s*(?:hours?|days?|minutes?|mins?|weeks?|am|pm|:))/) || take(/\b(\d{1,3})\s+(?:entries|items|results|lines|rows|of them)\b/);
  if (lim) style.limit = Math.max(1, Math.min(100, Number(lim[1])));
  take(/\b(please|pls|plz|kindly|can you|could you|would you|i want you to|i need you to|i want to know|i need to know|i wanna know|tell me|let me know|give me|do you know|i was wondering|hey|hi|hello|yo|ok|okay|so|um|uh)\b/g);
  return { style, q: q.replace(/\s+/g, ' ').trim() };
}

/* "today", "yesterday", "this week", "last 3 hours" -> { since, until, label }. */
function rangeOf(q) {
  safe(() => { process.env.TZ = zone(); });
  const now = new Date(), start = new Date(now); start.setHours(0, 0, 0, 0);
  const back = (ms, label) => ({ since: new Date(now - ms), until: null, label });
  let m;
  if (/\byesterday\b/.test(q)) return { since: new Date(start - 864e5), until: start, label: 'yesterday' };
  if (/\b(today|this morning|tonight|this afternoon|this evening|so far)\b/.test(q)) return { since: start, until: null, label: 'today' };
  if ((m = /\b(?:last|past|in the last|in the past|within)\s+(\d{1,3})\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\b/.exec(q))) {
    const n = Number(m[1]), unit = m[2][0] === 'm' ? 6e4 : m[2][0] === 'h' ? 36e5 : m[2][0] === 'd' ? 864e5 : 6048e5;
    return back(n * unit, `in the last ${n} ${m[2]}`);
  }
  if (/\b(last|past) hour\b/.test(q)) return back(36e5, 'in the last hour');
  if (/\b(this|last|past) week|7 days|lately\b/.test(q)) return back(6048e5, 'in the last 7 days');
  if (/\b(this|last|past) month|30 days\b/.test(q)) return back(2592e6, 'in the last 30 days');
  return null;
}

/* ------------------------------------ people ------------------------------------ */

const A = () => require('./auth');
const presence = () => require('./presence');
const NOT_NAMES = new Set(['the', 'and', 'for', 'who', 'what', 'when', 'how', 'are', 'was', 'has', 'have', 'his', 'her', 'him', 'she', 'they', 'them', 'you', 'not', 'can', 'did', 'does', 'may', 'will', 'mark', 'max', 'art', 'guy', 'chat', 'staff', 'owner', 'student', 'guest', 'test', 'user', 'account', 'online', 'offline', 'idle', 'today', 'role', 'roles', 'ticket', 'list', 'show', 'all', 'new', 'last', 'site', 'server', 'school', 'block', 'time', 'name', 'find', 'about', 'with', 'that', 'this', 'there', 'their', 'many', 'more', 'open', 'any']);
function everybody() {
  const staff = rows('SELECT * FROM staff');
  const accounts = rows('SELECT id, username, first_name, last_name, email, disabled, created_at, last_seen_at, staff_id, classes FROM students');
  const out = [];
  for (const s of staff) out.push({ staff: s, account: accounts.find((a) => a.staff_id === s.id) || null });
  for (const a of accounts) if (!a.staff_id || !staff.some((s) => s.id === a.staff_id)) out.push({ staff: null, account: a });
  for (const p of out) {
    p.label = p.staff ? p.staff.name : p.account.username;
    const full = [p.staff && p.staff.name, p.account && p.account.username, p.account && `${p.account.first_name} ${p.account.last_name}`.trim()].filter(Boolean).map((x) => x.toLowerCase());
    p.full = Array.from(new Set(full));
    p.tokens = Array.from(new Set(p.full.join(' ').split(/[^a-z0-9._-]+/).filter((w) => w.length >= 3 && !NOT_NAMES.has(w))));
  }
  return out;
}
/* Whole names and usernames always count; a first name alone only when the
   question is plainly about a person (`loose`). */
function findPeople(q, loose) {
  const list = everybody(), word = (w) => new RegExp(`(^|[^a-z0-9])@?${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(q);
  const strict = list.filter((p) => p.full.some((f) => f.length >= 3 && word(f)));
  if (strict.length || !loose) return strict;
  return list.filter((p) => p.tokens.some(word));
}
function personText(p, style) {
  const lines = [];
  if (p.staff) {
    const s = p.staff, v = safe(() => A().staffViewer(s), null);
    const roles = safe(() => A().rolesOfStaff(s).map((r) => r.name), []);
    const status = safe(() => presence().statusOf(`staff:${s.id}`), 'offline');
    const here = safe(() => presence().liveNow().find((r) => r.who === `staff:${s.id}`), null);
    lines.push(`**${s.name}** — ${v && v.title ? v.title : roles[0] || 'staff'}${roles.length > 1 ? ` (roles: ${roles.join(', ')})` : ''}`);
    lines.push(status === 'offline' ? `- Offline${s.last_seen_at ? `, last seen ${ago(s.last_seen_at)}` : ', never been on'}.` : `- ${cap(status)} right now, on ${page(here && here.page)}.`);
    if (style.brief) return lines.join('\n');
    if (p.account) lines.push(`- Account: @${p.account.username}${p.account.email ? `, ${p.account.email}` : ''}.`);
    lines.push(`- Last signed in: ${s.last_signin_at ? `${at(s.last_signin_at)} (${ago(s.last_signin_at)})` : 'never'}.`);
    lines.push(`- Signed in on ${plural(num('SELECT COUNT(*) AS n FROM sessions WHERE staff_id = ?', s.id), 'device')}; ${plural(num('SELECT COUNT(*) AS n FROM push_subs WHERE who = ?', `staff:${s.id}`), 'device')} set up for notifications.`);
    lines.push(`- On staff since ${day(s.created_at)}${s.created_by ? `, added by ${s.created_by}` : ''}.`);
    const flags = [s.disabled ? 'switched off' : '', s.hidden ? 'hidden from the members list' : '', s.no_members ? 'cannot see the members list' : '', s.locked ? 'the owner' : ''].filter(Boolean);
    if (flags.length) lines.push(`- Also: ${flags.join(', ')}.`);
    if (s.status) lines.push(`- Status line: "${s.status}"`);
    return lines.join('\n');
  }
  const a = p.account, name = `${a.first_name} ${a.last_name}`.trim();
  const status = safe(() => presence().statusOf(`student:${a.id}`), 'offline');
  lines.push(`**@${a.username}**${name ? ` (${name})` : ''} — an account with no roles${a.disabled ? ', **switched off**' : ''}`);
  lines.push(status === 'offline' ? `- Offline${a.last_seen_at ? `, last seen ${ago(a.last_seen_at)}` : ''}.` : `- ${cap(status)} right now.`);
  if (style.brief) return lines.join('\n');
  lines.push(`- Made ${day(a.created_at)} (${ago(a.created_at)}).`);
  lines.push(`- Email: ${a.email || 'none given'}.`);
  const classes = a.classes && a.classes !== '{}' ? (String(a.classes).startsWith('enc1:') ? 1 : safe(() => Object.keys(JSON.parse(a.classes)).length, 0)) : 0;
  lines.push(`- ${classes ? (String(a.classes).startsWith('enc1:') ? 'Has named their classes (kept encrypted)' : `Has named ${plural(classes, 'class')}`) : 'Has not named any classes'}; ${plural(num("SELECT COUNT(*) AS n FROM tickets WHERE account_id = ?", a.id), 'support ticket')} sent.`);
  return lines.join('\n');
}
/* One thing about one person, when that is all that was asked. */
function personAspect(p, q) {
  const s = p.staff, a = p.account, name = `**${p.label}**`;
  if (has(q, 'email', 'e-mail', ' mail ')) { const e = (a && a.email) || (s && s.email); return e ? `${name}'s email is ${e}.` : `${name} has no email on file.`; }
  if (has(q, 'username', ' account name', ' login name', ' sign in with')) return a ? `${name} signs in as **@${a.username}**.` : `${name} has no account attached.`;
  if (has(q, ' role', ' rank', ' title', ' position', ' permissions')) {
    if (!s) return `${name} has no roles: it is an ordinary account.`;
    const roles = safe(() => A().rolesOfStaff(s).map((r) => r.name), []), v = safe(() => A().staffViewer(s), null);
    return `${name} has ${roles.length ? `the role${roles.length === 1 ? '' : 's'} **${roles.join(', ')}**` : 'no role'}${v && v.title && v.title !== roles[0] ? `, listed as ${v.title}` : ''}.`;
  }
  if (has(q, ' sign up', ' signed up', ' join', ' created', ' made ', ' how long', ' since ')) return s ? `${name} has been on staff since ${day(s.created_at)}${a ? `; their account was made ${day(a.created_at)}` : ''}.` : `${name}'s account was made ${day(a.created_at)} (${ago(a.created_at)}).`;
  if (has(q, 'online', 'offline', ' idle', ' here ', ' active', 'last seen', ' last on', ' around', ' on the site', ' last sign', ' last log') || /\bon( now| rn| right now)? $/.test(q)) {
    const who = s ? `staff:${s.id}` : `student:${a.id}`, status = safe(() => presence().statusOf(who), 'offline'), seen = s ? s.last_seen_at : a.last_seen_at;
    const here = safe(() => presence().liveNow().find((r) => r.who === who), null);
    const yn = /^ (is|are|was) /.test(q);
    return status === 'offline' ? `${yn ? 'No, ' : ''}${name} is offline${seen ? `; last seen ${ago(seen)} (${at(seen)})` : ' and has never been on'}.` : `${yn ? 'Yes, ' : ''}${name} is ${status} right now, on ${page(here && here.page)}.`;
  }
  if (has(q, 'device', 'notification')) return s ? `${name} is signed in on ${plural(num('SELECT COUNT(*) AS n FROM sessions WHERE staff_id = ?', s.id), 'device')}, with ${plural(num('SELECT COUNT(*) AS n FROM push_subs WHERE who = ?', `staff:${s.id}`), 'device')} set up for notifications.` : null;
  if (has(q, 'ticket') && a) return `${name} has sent ${plural(num('SELECT COUNT(*) AS n FROM tickets WHERE account_id = ?', a.id), 'support ticket')}.`;
  return null;
}
function peopleAnswer(list, style, q = '') {
  if (list.length === 1) return (!style.detail && personAspect(list[0], q)) || personText(list[0], style);
  if (list.length <= 4) return list.map((p) => personText(p, { ...style, brief: !style.detail })).join('\n\n');
  return `${list.length} people match that: ${list.slice(0, 15).map((p) => `**${p.label}**`).join(', ')}${list.length > 15 ? ', …' : ''}. Say which one, by full name or username.`;
}

/* ------------------------------- roles and permissions ------------------------------- */

const allRoles = () => rows("SELECT * FROM roles WHERE key <> 'member' ORDER BY rank DESC");
/* The role a question names. Role names are compared the way the question is
   read (no dots or other marks, so "jr admin" finds "Jr. Admin"), longest
   first so "head administrator" is not taken for "administrator". Short
   forms -- admin, jr admin, head admin, mod -- go by which rung of the chain
   the role is, not by the first name that happens to hold the word. */
const plainName = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const roleIn = (q) => {
  const roles = allRoles();
  const named = roles.slice().sort((a, b) => b.name.length - a.name.length).find((r) => plainName(r.name) && q.includes(plainName(r.name)));
  if (named) return named;
  const { slotOf } = require('./titles');
  const slot = /\bhead admin/.test(q) ? 'head-admin' : /\b(jr|junior) admin/.test(q) ? 'jr-admin' : /\b(admin|admins|administrators?)\b/.test(q) ? 'admin' : null;
  if (slot) return roles.find((r) => slotOf(r) === slot) || null;
  if (/\b(mod|mods)\b/.test(q)) return roles.find((r) => /moderator/i.test(r.name)) || null;
  return null;
};
const holders = (role) => rows('SELECT st.* FROM staff st JOIN staff_roles sr ON sr.staff_id = st.id WHERE sr.role_key = ? ORDER BY st.name', role.key);
function roleMembers(role) {
  const who = holders(role);
  if (!who.length) return `Nobody has the **${role.name}** role.`;
  return `**${role.name}** — ${plural(who.length, 'person')}: ${who.map((s) => `**${s.name}**${s.disabled ? ' (switched off)' : ''}`).join(', ')}.`;
}
function rolePerms(role, style) {
  const { PERMISSIONS } = require('./permissions');
  if (role.key === 'owner') return 'The **Owner** can do everything: no permission is ever withheld from the owner.';
  const held = safe(() => JSON.parse(role.permissions || '[]'), []);
  const mine = PERMISSIONS.filter((p) => held.includes(p.key));
  if (!mine.length) return `**${role.name}** has no permissions of its own.`;
  if (style.brief) return `**${role.name}** has ${plural(mine.length, 'permission')}: ${mine.map((p) => p.label.toLowerCase()).join('; ')}.`;
  const groups = new Map();
  for (const p of mine) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p.label); }
  return [`**${role.name}** can (${mine.length} of ${PERMISSIONS.length} permissions):`, ...Array.from(groups, ([g, l]) => `- ${g}: ${l.join('; ')}`), 'Change it under Permissions.'].join('\n');
}
function whoCan(q) {
  const { PERMISSIONS } = require('./permissions');
  const skip = new Set(['who', 'can', 'the', 'able', 'allowed', 'and', 'has', 'have', 'permission', 'which', 'roles', 'role', 'staff', 'people', 'their', 'own', 'other', 'any']);
  const words = q.split(/[^a-z]+/).filter((w) => w.length > 2 && !skip.has(w)).map((w) => w.replace(/(ing|s)$/, ''));
  if (!words.length) return null;
  const best = PERMISSIONS.map((p) => { const t = `${p.label} ${p.key}`.toLowerCase(), n = (p.note || '').toLowerCase(); return { p, score: words.reduce((a, w) => a + (t.includes(w) ? 3 : n.includes(w) ? 1 : 0), 0) }; }).sort((a, b) => b.score - a.score)[0];
  if (!best || best.score < 3) return null;
  const roles = allRoles().filter((r) => r.key !== 'owner' && safe(() => JSON.parse(r.permissions || '[]'), []).includes(best.p.key));
  const extra = rows('SELECT name, perms_allow FROM staff WHERE disabled = 0').filter((s) => safe(() => JSON.parse(s.perms_allow || '[]'), []).includes(best.p.key)).map((s) => s.name);
  return [`**${best.p.label}** — ${best.p.note}`,
    `- The owner, always.`,
    roles.length ? `- Roles: ${roles.map((r) => `**${r.name}** (${holders(r).filter((s) => !s.disabled).map((s) => s.name).join(', ') || 'nobody has it'})`).join('; ')}.` : '- No role has it.',
    extra.length ? `- Given to them personally: ${extra.join(', ')}.` : ''].filter(Boolean).join('\n');
}

/* ------------------------------------ schedule ------------------------------------ */

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
function scheduleAnswer(q, style) {
  const { S, date } = sched();
  const cfg = require('./schedule').publicConfig();
  const now = date(Date.now());
  let when = now, label = 'today';
  const wd = WEEK.findIndex((d) => q.includes(d) || new RegExp(`\\b${d.slice(0, 3)}\\b`).test(q));
  if (/\btomorrow\b/.test(q)) { when = date(Date.now() + 864e5); label = 'tomorrow'; }
  else if (/\byesterday\b/.test(q)) { when = date(Date.now() - 864e5); label = 'yesterday'; }
  else if (wd !== -1 && wd !== now.getDay()) { const ahead = (wd - now.getDay() + 7) % 7; when = date(Date.now() + ahead * 864e5); label = `on ${cap(WEEK[wd])}`; }
  const isToday = label === 'today';
  const d = S.buildDay(cfg, when, 'A');
  if (!d.hasSchool) {
    const next = isToday ? S.stateAt(cfg, now, 'A').nextDay : null;
    return `No school ${label}${d.note ? ` (${d.note})` : ''}.${next ? ` The next school day is ${next.date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}, a ${next.template.name}, starting ${S.clock(next.startsAt)}.` : ''}`;
  }
  const subject = label.startsWith('on ') ? label.slice(3) : cap(label);
  const head = `${subject} is a **${d.template.name}**: ${S.clock(d.startsAt)} to ${S.clock(d.endsAt)}, ${plural(d.classes.length, 'block')}${d.overridden ? ' (set by hand on the calendar)' : ''}.`;
  const st = isToday ? S.stateAt(cfg, now, 'A') : null;
  const mins = (to) => plural(Math.max(1, Math.ceil((to - now) / 60000)), 'minute');
  const nowLine = !st ? '' : st.phase === 'in' ? `Right now it is **${st.segment.name}**, until ${S.clock(st.segment.endsAt)} (${mins(st.segment.endsAt)} left).${st.next ? ` Next: ${st.next.name} at ${S.clock(st.next.startsAt)}.` : ' That is the last block.'}`
    : st.phase === 'passing' ? `Right now it is a passing period: ${st.next ? st.next.name : 'the next block'} starts at ${S.clock(st.segment.endsAt)} (${mins(st.segment.endsAt)}).`
    : st.phase === 'before' ? `School has not started: ${st.next.name} begins at ${S.clock(st.target)} (${mins(st.target)}).`
    : `School is over for today (it ended ${S.clock(d.endsAt)}).${st.nextDay ? ` Next: ${st.nextDay.date.toLocaleDateString('en-US', { weekday: 'long' })}, a ${st.nextDay.template.name}, starting ${S.clock(st.nextDay.startsAt)}.` : ''}`;
  /* one block asked for by number or name */
  const m = /\b(?:block|period|hour|class)\s*#?\s*(\d{1,2})\b/.exec(q) || /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:block|period|hour)\b/.exec(q);
  const segs = d.classes.filter((c) => (m && (String(c.short) === m[1] || new RegExp(`\\b(block|period|hour)\\s*${m[1]}\\b`, 'i').test(c.name || ''))) || (!m && c.name && c.name.length > 3 && q.includes(c.name.toLowerCase())));
  const seg = segs[0];
  if (m || seg) {
    if (!seg) return `There is no block ${m[1]} ${label}. ${head}`;
    if (segs.length > 1) {
      const last = segs[segs.length - 1];
      return [`**Block ${m ? m[1] : seg.name}** ${label} runs ${S.clock(seg.startsAt)} to ${S.clock(last.endsAt)}, in ${segs.length} parts:`, ...segs.map((c) => `- ${c.name}: ${S.clock(c.startsAt)} – ${S.clock(c.endsAt)}`)].join('\n');
    }
    return `**${seg.name}** ${has(q, ' end', ' over', ' finish') ? `ends at **${S.clock(seg.endsAt)}** ${label} (it starts ${S.clock(seg.startsAt)})` : has(q, ' start', ' begin') ? `starts at **${S.clock(seg.startsAt)}** ${label} (until ${S.clock(seg.endsAt)})` : `${label} is ${S.clock(seg.startsAt)} to ${S.clock(seg.endsAt)}`}.${isToday && now >= seg.startsAt && now < seg.endsAt ? ` It is on now, ${mins(seg.endsAt)} left.` : isToday && now < seg.startsAt ? ` It starts in ${mins(seg.startsAt)}.` : isToday ? ' It is over.' : ''}`;
  }
  const asksNow = isToday && has(q, ' now', 'current', 'next', ' left', 'what block', 'which block', 'what period', 'what class', 'how long', 'until');
  const asksEnds = has(q, ' end', ' over', 'get out', 'let out', ' start', 'begin', 'dismiss', 'what time');
  const asksType = has(q, 'day type', 'what day', 'which day', 'kind of day', 'is there school', 'do we have school', 'school today', 'school tomorrow', 'no school');
  if (asksNow) return nowLine;
  if (asksEnds && !asksType && !has(q, 'schedule', 'blocks', 'bell times', 'all ')) {
    const ends = has(q, ' end', ' over', 'get out', 'let out', 'dismiss'), starts = has(q, ' start', 'begin');
    const line = ends && !starts ? `School ends at **${S.clock(d.endsAt)}** ${label}` : starts && !ends ? `School starts at **${S.clock(d.startsAt)}** ${label}` : `School runs **${S.clock(d.startsAt)} to ${S.clock(d.endsAt)}** ${label}`;
    return `${line} (a ${d.template.name}).${isToday && st && st.phase === 'after' ? ' It is already over.' : ''}`;
  }
  if (asksType && !has(q, 'schedule', 'blocks', 'bell times', 'all ')) return [head, isToday && !style.brief ? nowLine : ''].filter(Boolean).join('\n');
  if (style.brief) return [head, nowLine].filter(Boolean).join('\n');
  return [head, ...d.classes.map((c) => `- ${c.name}: ${S.clock(c.startsAt)} – ${S.clock(c.endsAt)}`), nowLine, 'Lunch times depend on which lunch a student has; these are the blocks everybody shares.'].filter(Boolean).join('\n');
}

/* ------------------------------- counts, lists, tickets ------------------------------- */

const iso = (d) => d.toISOString();
const within = (range) => (range ? [iso(range.since), range.until ? iso(range.until) : '9999'] : null);
function countAnswer(q, style, range) {
  const w = within(range), lab = range ? ` ${range.label}` : '';
  const say = (n, text, extra) => (style.numberOnly ? `**${n}**` : [`**${n}** ${text}`, style.brief ? '' : extra].filter(Boolean).join(' '));
  const onlineAsk = has(q, 'online', 'right now', ' now ', 'on the site', 'viewing', 'active');
  if (has(q, 'ticket')) {
    if (w) return say(num('SELECT COUNT(*) AS n FROM tickets WHERE created_at >= ? AND created_at < ?', ...w), `${'ticket'}s were opened${lab}.`);
    if (has(q, 'closed', 'resolved', 'done')) return say(num("SELECT COUNT(*) AS n FROM tickets WHERE status = 'resolved'"), 'tickets are closed.');
    if (has(q, 'untaken', 'nobody', 'unclaimed', 'not taken')) return say(num("SELECT COUNT(*) AS n FROM tickets WHERE status <> 'resolved' AND claimed_by IS NULL"), 'open tickets have not been taken by anyone.');
    if (has(q, 'unread')) return say(num('SELECT COUNT(*) AS n FROM tickets WHERE seen_by_staff = 0'), 'tickets have something staff have not read.');
    const open = num("SELECT COUNT(*) AS n FROM tickets WHERE status <> 'resolved'"), total = num('SELECT COUNT(*) AS n FROM tickets');
    return has(q, 'open', 'active', 'waiting') ? say(open, `ticket${open === 1 ? ' is' : 's are'} open.`, `(${total} in all.)`) : say(total, `ticket${total === 1 ? '' : 's'} in all,`, `${open} open and ${total - open} closed.`);
  }
  if (has(q, 'staff', ' mods', 'moderator', 'admin', 'team member') || roleIn(q)) {
    const role = roleIn(q);
    if (role && !/\bstaff\b/.test(q)) { const n = holders(role).filter((s) => !s.disabled).length; return say(n, `${n === 1 ? 'person has' : 'people have'} the ${role.name} role.`); }
    if (onlineAsk) { const here = rows('SELECT id FROM staff WHERE disabled = 0').filter((s) => safe(() => presence().statusOf(`staff:${s.id}`), 'offline') !== 'offline').length; return say(here, `staff ${here === 1 ? 'member is' : 'members are'} on the site right now.`); }
    const n = num('SELECT COUNT(*) AS n FROM staff WHERE disabled = 0'), off = num('SELECT COUNT(*) AS n FROM staff WHERE disabled = 1');
    return say(n, `${n === 1 ? 'person is' : 'people are'} on staff.`, off ? `(${off} more switched off.)` : '');
  }
  if (has(q, 'account', 'student', 'user', 'signed up', 'sign up', 'signup', 'registered', 'kids', 'people have joined', 'joined')) {
    if (onlineAsk) { const live = safe(() => presence().liveNow(), []); const n = live.filter((r) => r.who && !/^staff:/.test(r.who)).length; return say(n, `signed-in student${n === 1 ? ' is' : 's are'} on the site right now.`); }
    if (has(q, 'disabled', 'switched off', 'banned')) return say(num('SELECT COUNT(*) AS n FROM students WHERE disabled = 1'), 'accounts are switched off.');
    if (w) return say(num('SELECT COUNT(*) AS n FROM students WHERE created_at >= ? AND created_at < ?', ...w), `accounts were made${lab}.`);
    const n = num('SELECT COUNT(*) AS n FROM students');
    return say(n, `account${n === 1 ? '' : 's'} in all.`, `${num('SELECT COUNT(*) AS n FROM students WHERE staff_id IS NOT NULL')} of them on staff, ${num('SELECT COUNT(*) AS n FROM students WHERE created_at >= ?', iso(new Date(Date.now() - 6048e5)))} made in the last 7 days.`);
  }
  if (has(q, 'message', 'chat')) {
    if (w) return say(num('SELECT COUNT(*) AS n FROM chat_messages WHERE created_at >= ? AND created_at < ?', ...w), `staff chat messages were sent${lab}.`);
    return say(num('SELECT COUNT(*) AS n FROM chat_messages'), 'messages are in the staff chat in all.', `${num('SELECT COUNT(*) AS n FROM chat_messages WHERE created_at >= ?', iso(new Date(Date.now() - 864e5)))} in the last day.`);
  }
  if (has(q, 'announcement')) return say(num('SELECT COUNT(*) AS n FROM announcements'), 'announcements are posted.');
  if (has(q, 'application')) return say(num("SELECT COUNT(*) AS n FROM applications WHERE status = 'submitted'"), 'staff applications are waiting for an answer.', `(${num('SELECT COUNT(*) AS n FROM applications')} in all.)`);
  if (has(q, ' role')) return say(allRoles().length, 'roles exist:', `${allRoles().map((r) => r.name).join(', ')}.`);
  if (has(q, 'device', 'notification')) return say(num('SELECT COUNT(*) AS n FROM push_subs'), 'devices are set up for notifications.');
  if (has(q, 'signed in', 'logged in', 'session')) return say(num('SELECT COUNT(*) AS n FROM sessions WHERE staff_id IS NOT NULL OR student_id IS NOT NULL'), 'devices are signed in to an account.');
  if (has(q, 'forgot', 'recovery', 'login request')) return say(num('SELECT COUNT(*) AS n FROM recovery_requests'), 'forgotten-login requests are waiting.');
  if (has(q, 'visit', 'viewer', 'people', 'browser', 'online', 'on the site', ' here ', 'watching', 'viewing')) {
    const live = safe(() => presence().liveNow(), []), sum = safe(() => presence().summary(), {});
    if (w && range.label === 'today') return say(sum.today || 0, 'browsers have opened the site today.', `(${live.length} on it right now.)`);
    if (w && /7 days/.test(range.label)) return say(sum.week || 0, 'browsers have opened the site in the last 7 days.');
    if (has(q, 'ever', 'all time', 'in total', 'overall', 'so far')) return say(sum.ever || 0, 'browsers have ever opened the site,', `${sum.visits || 0} visits in all.`);
    return say(live.length, `browser${live.length === 1 ? ' has' : 's have'} the site open right now.`, `${sum.today || 0} today, ${sum.week || 0} this week, ${sum.ever || 0} ever.`);
  }
  return null;
}

function ticketAnswer(q, style) {
  const closed = has(q, 'closed', 'resolved', 'done', 'finished');
  const list = rows(`SELECT * FROM tickets WHERE status ${closed ? '=' : '<>'} 'resolved' ORDER BY updated_at DESC`);
  if (!list.length) return closed ? 'No tickets have been closed.' : `No tickets are open. (${num('SELECT COUNT(*) AS n FROM tickets')} closed in all.)`;
  const n = style.limit || (style.brief ? 3 : style.detail ? 30 : 10);
  const name = (id) => (id ? (row('SELECT name FROM staff WHERE id = ?', id) || {}).name || 'somebody' : null);
  const lines = list.slice(0, n).map((t) => `- #${t.id} "${String(t.subject || 'no subject').slice(0, 60)}" — ${closed ? `closed ${ago(t.closed_at || t.updated_at)}${t.closed_by ? ` by ${t.closed_by}` : ''}` : `${t.claimed_by ? `taken by **${name(t.claimed_by)}**` : '**nobody has taken it**'}, opened ${ago(t.created_at)}${t.seen_by_staff ? '' : ', unread'}`}`);
  return [`${plural(list.length, closed ? 'closed ticket' : 'open ticket')}:`, ...lines, list.length > n ? `…and ${list.length - n} more on the Tickets page.` : ''].filter(Boolean).join('\n');
}

function listAnswer(q, style, range) {
  const n = style.limit || (style.brief ? 5 : style.detail ? 60 : 15);
  const more = (total) => (total > n ? `…and ${total - n} more.` : '');
  const role = roleIn(q);
  if (role && !has(q, ' roles')) return roleMembers(role);
  if (has(q, ' roles')) return `The roles, highest first: ${allRoles().map((r) => `**${r.name}** (${holders(r).length})`).join(', ')}.`;
  if (has(q, 'ticket')) return ticketAnswer(q, style);
  if (has(q, 'hidden')) { const h = rows('SELECT name FROM staff WHERE hidden = 1'); return h.length ? `Hidden from the members list: ${h.map((s) => `**${s.name}**`).join(', ')}.` : 'Nobody is hidden from the members list.'; }
  if (has(q, 'staff', 'team', ' mods', 'members')) {
    if (has(q, 'online', ' here ', ' now ')) return whoAnswer(' who is on ');
    const list = rows('SELECT * FROM staff ORDER BY disabled, name');
    return [`${plural(list.filter((s) => !s.disabled).length, 'person')} on staff:`, ...list.slice(0, n).map((s) => `- **${s.name}** — ${safe(() => A().rolesOfStaff(s).map((r) => r.name).join(', '), '') || 'no role'}${s.disabled ? ' (switched off)' : ''}`), more(list.length)].filter(Boolean).join('\n');
  }
  if (has(q, 'account', 'student', 'user', 'signed up', 'signup', 'sign up', 'joined', 'registered')) {
    const w = within(range), off = has(q, 'disabled', 'switched off', 'banned');
    const list = off ? rows('SELECT * FROM students WHERE disabled = 1 ORDER BY username_key')
      : w ? rows('SELECT * FROM students WHERE created_at >= ? AND created_at < ? ORDER BY created_at DESC', ...w)
      : rows(`SELECT * FROM students ORDER BY ${has(q, 'new', 'recent', 'latest', 'last', 'joined', 'signed up') ? 'created_at DESC' : 'username_key'}`);
    if (!list.length) return off ? 'No accounts are switched off.' : `No accounts${range ? ` were made ${range.label}` : ''}.`;
    return [`${plural(list.length, 'account')}${off ? ' switched off' : range ? ` made ${range.label}` : ''}:`, ...list.slice(0, n).map((a) => `- **@${a.username}**${`${a.first_name} ${a.last_name}`.trim() ? ` (${`${a.first_name} ${a.last_name}`.trim()})` : ''} — made ${ago(a.created_at)}${a.staff_id ? ', on staff' : ''}${a.disabled && !off ? ', switched off' : ''}`), more(list.length)].filter(Boolean).join('\n');
  }
  if (has(q, 'announcement')) {
    const list = rows('SELECT * FROM announcements ORDER BY id DESC');
    return list.length ? [`${plural(list.length, 'announcement')}:`, ...list.slice(0, n).map((x) => `- "${x.title}" — ${x.author || 'staff'}, ${ago(x.created_at)}`), more(list.length)].filter(Boolean).join('\n') : 'No announcements are posted.';
  }
  if (has(q, 'application')) {
    const list = rows('SELECT * FROM applications ORDER BY id DESC');
    return list.length ? [`${plural(list.length, 'application')}:`, ...list.slice(0, n).map((x) => `- **${x.name || 'no name'}** — ${x.status}, ${ago(x.updated_at || x.created_at)}`), more(list.length)].filter(Boolean).join('\n') : 'No staff applications have been sent in.';
  }
  if (has(q, 'permission')) { const { PERMISSIONS } = require('./permissions'); return `There are ${PERMISSIONS.length} permissions: ${PERMISSIONS.map((p) => p.label.toLowerCase()).join('; ')}.`; }
  if (has(q, 'online', 'on the site', ' here ', 'viewer', 'visitor')) return whoAnswer(' who is on ');
  return null;
}

/* Database keys -> what the staff screen calls each mode. */
const MODE_LABEL = { public: 'Open', normal: 'Accounts only', construction: 'Under construction' };
const modeName = (m) => MODE_LABEL[m] || m || 'Open';

function settingsAnswer(q) {
  const s = allSettings();
  if (has(q, 'time zone', 'timezone')) return `The site runs on **${zone()}** time.`;
  if (has(q, 'site mode', ' mode', 'construction', 'public')) return `The site is in **${modeName(s.site_mode)}** mode.${s.site_mode === 'construction' ? ' Everybody who is not staff sees the notice page, not the countdown.' : s.site_mode === 'normal' ? ' A guest must sign in or make an account to see it.' : ''} Change it under Site mode.`;
  if (has(q, 'school name', 'site name', 'called', 'name of the')) return `The site is called **${s.site_name}**, for **${s.school_name}**.`;
  if (has(q, 'login', 'log in', 'sign in', 'signing in')) return s.logins_disabled === true ? '**Signing in is disabled** for everybody but you. Switch it back under Accounts → Advanced options.' : 'Signing in is on: anybody with an account can sign in.';
  if (has(q, 'logip', ' ip')) return 'IP addresses are never stored anywhere on the site, and nobody can see one, not even the owner. If Staff → Locations is switched on, an address is looked up on this server for a moment to get an approximate city and state; that, and a scrambled fingerprint of the address used for bans, is all that is kept.';
  if (has(q, 'warning', 'heads up', 'tardy', 'passing')) return `Bell warnings: ${s.heads_up_minutes} min heads-up before the first class, ${s.tardy_minutes} min tardy warning, ${s.passing_minutes} min passing time.`;
  return null;
}
function versionAnswer() {
  const u = safe(() => require('./updates').status(), null);
  if (!u) return null;
  const last = (u.installed || [])[0];
  const pend = u.pending ? (u.pending.changed || []).length + (u.pending.deleted || []).length : 0;
  return [`This copy is running **version ${u.running}**; the server last started ${at(u.startedAt)} (${ago(u.startedAt)}).`,
    last ? `- Last update installed here: version ${last.id}, ${ago(last.at)}${last.by ? ` by ${last.by}` : ''}.` : '- No update has been installed here through the Updates page.',
    pend ? `- ${plural(pend, 'file')} changed here since the last confirmed update, ready to download for the website.` : '',
    u.restart ? '- **A restart is waiting** to finish the last update.' : ''].filter(Boolean).join('\n');
}

function serverAnswer() {
  const s = ai.serverStatus();
  const lines = [
    `The server has been running for **${s.running_for}** (started ${at(s.server_started)}).`,
    `- Memory: the site is using ${s.memory_used_by_site}; the machine has ${s.memory_free_on_machine} free.`,
    `- CPU: ${s.cpu}.`,
    `- Storage: the database is ${s.database_file}, uploaded files ${s.uploaded_files}.`,
    `- Node ${s.node_version} on ${s.system}.`,
    `- Site mode: ${modeName(s.site_mode)}${s.signing_in_disabled ? '. **Signing in is disabled.**' : '.'}`,
  ];
  if (s.needs_restart_because_code_changed) lines.push('**It needs a restart:** its code was changed after it started. Open Server and press Restart.');
  else lines.push('Nothing looks wrong: no restart is waiting.');
  return lines.join('\n');
}

function whoAnswer(q) {
  const w = ai.whoIsHere();
  const named = w.staff.find((p) => q.includes(p.name.toLowerCase()) || p.name.toLowerCase().split(/\s+/).some((part) => part.length > 2 && new RegExp(`\\b${part.replace(/[^a-z0-9]/g, '')}\\b`).test(q)));
  if (named && !has(q, 'who is on', 'who\'s on', 'whos on', 'everyone', 'anybody', 'anyone')) {
    return named.status === 'offline'
      ? `**${named.name}** (${named.heading}) is offline${named.last_seen ? `, last seen ${ago(named.last_seen)}` : ''}.`
      : `**${named.name}** (${named.heading}) is ${named.status}, on ${page(named.page)}.`;
  }
  const here = w.staff.filter((p) => p.status !== 'offline');
  const lines = [w.browsers_open_now
    ? `**${plural(w.browsers_open_now, 'browser')}** ${w.browsers_open_now === 1 ? 'has' : 'have'} the site open: ${w.looking_at_the_site} looking at it, ${w.idle} idle.`
    : 'Nobody has the site open right now.'];
  if (w.browsers_open_now) {
    lines.push(`- ${plural(w.signed_in_not_staff, 'signed-in student')}, ${plural(w.guests, 'guest')}.`);
    const pages = Object.entries(w.by_page).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${n} on ${page(p)}`);
    if (pages.length) lines.push(`- ${pages.join(', ')}.`);
  }
  lines.push(here.length ? `Staff here: ${here.map((p) => `**${p.name}** (${p.status}, ${page(p.page)})`).join(', ')}.` : 'No staff are on the site.');
  const away = w.staff.filter((p) => p.status === 'offline');
  if (away.length && away.length <= 12) lines.push(`Offline: ${away.map((p) => p.name).join(', ')}.`);
  return lines.join('\n');
}

function attention(o, s) {
  const out = [];
  if (s.needs_restart_because_code_changed) out.push('The server needs a restart (its code changed after it started).');
  if (s.signing_in_disabled) out.push('Signing in is disabled for everybody but you.');
  if (o.forgotten_login_requests_waiting) out.push(`${plural(o.forgotten_login_requests_waiting, 'forgotten-login request')} waiting (Accounts).`);
  if (o.support_tickets.not_read_by_staff) out.push(`${plural(o.support_tickets.not_read_by_staff, 'support ticket')} nobody has read (Tickets).`);
  if (o.support_tickets.nobody_has_taken) out.push(`${plural(o.support_tickets.nobody_has_taken, 'open ticket')} nobody has taken.`);
  if (s.site_mode === 'construction') out.push('The site is under construction: students see the notice page.');
  return out;
}

function overviewAnswer(onlyAttention) {
  const o = ai.siteOverview(), s = ai.serverStatus();
  const need = attention(o, s);
  if (onlyAttention) return need.length ? `These want your attention:\n${need.map((n) => `- ${n}`).join('\n')}` : 'Nothing needs your attention right now: no unread tickets, no forgotten-login requests, and the server does not need a restart.';
  const roles = o.staff.by_role.filter((r) => r.people).map((r) => `${r.people} ${r.role}`).join(', ');
  return [
    `**${o.site_name}** is in ${modeName(o.site_mode)} mode.`,
    `- Accounts: ${o.accounts.total} in all (${o.accounts.made_in_last_day} new in the last day, ${o.accounts.switched_off} switched off).`,
    `- Staff: ${o.staff.total}${roles ? ` (${roles})` : ''}.`,
    `- Tickets: ${o.support_tickets.open} need a reply, ${o.support_tickets.answered_waiting} answered, ${o.support_tickets.closed} closed.`,
    `- Staff chat: ${plural(o.staff_chat.chats, 'chat')}, ${plural(o.staff_chat.messages_in_last_day, 'message')} in the last day.`,
    `- Visitors: ${o.visitors.browsers_today} browsers today, ${o.visitors.browsers_this_week} this week, ${o.visitors.browsers_ever} ever.`,
    `- ${plural(o.devices_set_up_for_notifications, 'device')} set up for notifications; ${plural(o.announcements, 'announcement')} posted.`,
    need.length ? `Wants attention:\n${need.map((n) => `- ${n}`).join('\n')}` : 'Nothing is waiting on you.',
  ].join('\n');
}

const SAY = {
  'role.updated': 'changed a role', 'role.created': 'made a role', 'role.deleted': 'deleted a role', 'staff.created': 'added staff', 'staff.deleted': 'removed staff', 'staff.updated': 'changed a staff member',
  'ticket.taken': 'took a ticket', 'ticket.replied': 'replied to a ticket', 'ticket.closed': 'closed a ticket', 'ticket.released': 'gave a ticket back', 'ticket.invited': 'brought staff into a ticket', 'ticket.noted': 'left a staff note', 'ticket.deleted': 'deleted a ticket',
  'server.restart': 'restarted the server', 'server.stop': 'stopped the server', 'update.installed': 'installed an update', 'push.failed': 'a notification did not go out', 'chat.reordered': 'rearranged the chats',
  'settings.updated': 'changed site settings', 'schedule.updated': 'changed the schedule', 'ai.asked': 'asked the assistant', 'ai.key': 'changed the assistant\'s key',
  'student.signup': 'somebody signed up', 'student.reset': 'a temporary password was given', 'student.deleted': 'an account was deleted', 'student.renamed': 'an account was renamed', 'student.off': 'an account was switched off', 'student.on': 'an account was switched on',
  'account.recovery': 'a forgotten-login request ended', 'account.temp_used': 'a temporary password was used', 'account.password': 'somebody chose a new password', 'account.logins': 'signing in was switched', 'account.signout_all': 'everybody was signed out', 'account.owner': 'the owner account was set', 'account.forgot': 'a forgotten username was shown',
  'access.signin': 'somebody signed in', 'access.refused': 'a sign-in was refused', 'access.scan': 'a sign-in barcode was scanned', 'access.scan_approved': 'a scan sign-in was approved', 'access.scan_denied': 'a scan sign-in was denied',
};

/* How well a how-to's phrase fits the question: the phrase as written, or all
   of its words in any order ("delete an account", "account ... delete"). */
const KEY_SKIP = new Set(['what', 'can', 'the', 'of', 'to', 'with', 'a', 'an', 'this']);
function keyScore(q, key) {
  if (q.includes(key)) return key.length + 2;
  const parts = key.trim().split(' ');
  if (parts.length < 2 || parts.some((w) => KEY_SKIP.has(w) || w.length < 3)) return 0;
  return parts.every((w) => new RegExp(`\\b${w}(s|es|d|ed|ing)?\\b`).test(q)) ? key.length : 0;
}
function howAnswer(q) {
  const hit = HOWTO.map((h) => ({ h, score: h.keys.reduce((a, k) => a + keyScore(q, k), 0) })).filter((x) => x.score).sort((a, b) => b.score - a.score)[0];
  if (hit) {
    const h = hit.h;
    return { text: [`**${h.title}**`, ...h.steps.map((s, i) => `${i + 1}. ${s}`), h.note || ''].filter(Boolean).join('\n'), used: [] };
  }
  /* The documentation, but only a passage that is really about the question:
     one of the question's own words has to be in the section's title. */
  const STOP = new Set(['what', 'how', 'does', 'do', 'the', 'and', 'for', 'with', 'this', 'that', 'work', 'works', 'can', 'where', 'are', 'you', 'about', 'tell', 'explain', 'when', 'why', 'who', 'which', 'meaning', 'mean', 'have', 'has', 'from', 'into', 'its', 'there', 'their', 'they']);
  const words = q.split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
  const found = words.length ? ai.howItWorks({ topic: words.join(' ') }) : { found: false };
  const GENERIC = new Set(['list', 'lists', 'update', 'updates', 'staff', 'site', 'page', 'pages', 'members', 'member', 'someone', 'people', 'person', 'thing', 'things', 'section', 'make', 'change', 'want', 'need', 'get', 'see', 'show', 'use', 'new', 'from', 'button']);
  const aboutIt = (p) => { const t = p.section.toLowerCase(), hits = words.filter((w) => t.includes(w)); return hits.some((w) => !GENERIC.has(w) && w.length >= 4) || hits.length >= 2; };
  if (found.found) found.passages = found.passages.filter(aboutIt);
  if (found.found && found.passages.length) {
    const first = found.passages[0];
    const body = first.text.replace(/^#{1,4} .+\n+/, '').replace(/\n{3,}/g, '\n\n').trim();
    const cut = body.length > 1100 ? `${body.slice(0, body.lastIndexOf('. ', 1100) + 1 || 1100)} …` : body;
    const more = found.passages.slice(1, 4).map((p) => p.section);
    return { text: [`From the site's documentation, **${first.section}**:`, '', cut, more.length ? `\nRelated sections: ${more.join('; ')}.` : ''].join('\n'), used: ['how_it_works'] };
  }
  return null;
}

/* The log, filtered by who did it, what it was about and when. Only the owner
   reads this, so account entries are shown in full (never the address). */
const TOPICS = [['ticket', ['ticket.']], ['role', ['role.']], ['restart', ['server.']], ['update', ['update.']], ['password', ['password', 'student.reset', 'account.password', 'account.temp']],
  ['signup', ['student.signup']], ['signed up', ['student.signup']], ['sign up', ['student.signup']], ['account', ['student.', 'account.']], ['staff', ['staff.']],
  ['schedule', ['template.', 'calendar.', 'schedule']], ['bell', ['template.']], ['calendar', ['calendar.']], ['chat', ['chat.']], ['setting', ['settings.', 'site.']], ['mode', ['site.mode']],
  ['notification', ['push.']], ['sign in', ['access.', 'session.']], ['signed in', ['access.signin']], ['login', ['access.', 'session.']], ['logged in', ['access.signin']], ['refused', ['access.refused']], ['wrong password', ['access.refused']], ['announce', ['announce.']], ['view as', ['view.as']]];
function logAnswer(q, style, range, people) {
  const topic = TOPICS.find(([word]) => q.includes(word) && !(word === 'staff' && people.length));
  const names = people.map((p) => p.label.toLowerCase());
  let list = rows('SELECT actor, action, detail, created_at FROM audit ORDER BY id DESC LIMIT 1500').filter((e) => e.action !== 'ai.asked' && e.action !== 'staff.secret_role');
  if (topic) list = list.filter((e) => topic[1].some((t) => e.action.includes(t)));
  if (names.length) list = list.filter((e) => names.some((nm) => String(e.actor || '').toLowerCase().includes(nm) || String(e.detail || '').toLowerCase().includes(nm)));
  if (range) list = list.filter((e) => { const t = new Date(e.created_at); return t >= range.since && (!range.until || t < range.until); });
  const LABEL = { 'signup': 'sign-ups', 'signed up': 'sign-ups', 'sign up': 'sign-ups', 'sign in': 'signing in', 'signed in': 'signing in', 'login': 'signing in', 'logged in': 'signing in', 'refused': 'refused sign-ins', 'wrong password': 'refused sign-ins', 'staff': 'staff', 'chat': 'the chat', 'view as': 'View as', 'mode': 'the site mode', 'announce': 'announcements' };
  const what = `${topic ? ` about ${LABEL[topic[0]] || `${topic[0]}s`}` : ''}${names.length ? ` involving ${people.map((p) => p.label).join(', ')}` : ''}${range ? ` ${range.label}` : ''}`;
  if (!list.length) return `Nothing in the log${what}.`;
  const n = style.limit || (style.brief ? 5 : style.detail ? 40 : 12);
  const lines = list.slice(0, n).map((e) => `- ${at(e.created_at)} — ${e.actor && e.actor !== 'system' ? `**${e.actor}** ` : ''}${SAY[e.action] || e.action.replace(/[._]/g, ' ')}${e.detail ? `: ${String(e.detail).slice(0, 130)}` : ''}`);
  return [`${plural(list.length, 'log entry').replace('entrys', 'entries')}${what}${list.length > n ? `; the newest ${n}` : ''} (${zone().replace(/^.*\//, '').replace('_', ' ')} time):`, ...lines, list.length > n ? `Say "more" for a longer list, or open Logs for all of it.` : ''].filter(Boolean).join('\n');
}

/* Things it can answer, for "did you mean". */
const EXAMPLES = ['How is the server doing?', 'Who is online right now?', 'What needs my attention?', 'How many accounts are there?', 'How many accounts were made this week?', 'List the staff', 'List the open tickets',
  'Who has the Moderator role?', 'What can the Support role do?', 'Who can delete accounts?', 'What block is it right now?', 'What is the schedule tomorrow?', 'When does block 3 end?', 'Is there school on Friday?',
  'What happened today?', 'What did (a name) do yesterday?', 'Tell me about (a name or username)', 'What version is the site running?', 'What mode is the site in?', 'How do I add staff?', 'How do I reset a password?', 'How do I install an update?', 'List the newest accounts', 'How many visitors today?', 'What changed with roles this week?'];
function suggest(q, lead = 'I could not work out what to look up for that.') {
  const words = q.split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const scored = EXAMPLES.map((e) => ({ e, score: words.reduce((a, w) => a + (e.toLowerCase().includes(w.replace(/s$/, '')) ? w.length : 0), 0) })).sort((a, b) => b.score - a.score);
  const top = scored.filter((x) => x.score > 3).slice(0, 4).map((x) => x.e);
  return [lead, top.length ? 'The closest things I can answer:' : 'Things I can answer:', ...(top.length ? top : ['How is the server doing?', 'Who is online right now?', 'What needs my attention?', 'What happened today?', 'Tell me about (a name or username)', 'What is the schedule tomorrow?', 'How do I add staff?']).map((e) => `- ${e}`),
    'I look things up on this site and cannot answer questions about anything else. Ask it another way, or name the thing you mean (a person, tickets, accounts, the server, the schedule).'].join('\n');
}

const HELP = [
  'I look things up on this site. Ask in your own words; typos are fine. For example:',
  '- **The server:** how is it doing, does it need a restart, what version is it',
  '- **People:** who is online, tell me about (a name), is (a name) on, who has the Moderator role, who can delete accounts',
  '- **Counts and lists:** how many accounts this week, list the staff, list open tickets, newest accounts',
  '- **The schedule:** what block is it, when does block 3 end, what is tomorrow, is there school Friday',
  '- **The log:** what happened today, what did (a name) do yesterday, what changed with roles',
  '- **How-tos:** how do I add staff, reset a password, install an update, lock the site down',
  'You can tell me how to answer: "short", "in detail", "just the number", "last 5", "no bullets". A follow-up like "and yesterday?", "what about (a name)?" or "more" carries on from your last question.',
  'I only read; I cannot change anything, and I am not a general AI.',
].join('\n');

const tidy = (question) => ` ${String(question || '').toLowerCase().replace(/[’`]/g, '\'').replace(/'s\b/g, ' ').replace(/'/g, '').replace(/[?!.,:;"()]+/g, ' ').replace(/\s+/g, ' ').trim()} `;

/* One question -> { text, tools } or null when nothing fits. */
function resolve(q, ctx) {
  const { style, range } = ctx;
  const out = (text, ...tools) => (text ? { text, tools } : null);
  const words = q.trim().split(' ').length;
  const howTo = has(q, ' how do ', ' how can ', ' how to ', ' how would ', ' how should ', ' where do i ', ' where can i ', ' steps to ', ' way to ', ' how i ');
  const explain = has(q, ' explain', ' what does ', ' what is a ', ' what is an ', ' how does ', ' how do the', ' how it works', ' how they work', ' mean ');

  if (words <= 5 && has(q, ' thanks', ' thank you', ' thx ', ' ty ', ' cool ', ' nice ', ' great ', ' good job', ' perfect ')) return { text: 'You are welcome.', tools: [], chat: true };
  if (has(q, ' what can you', ' who are you', ' what are you', ' are you ai', ' are you an ai', ' are you a ', ' what do you do', ' what do you know') || (words <= 2 && has(q, ' help ', ' hi ', ' hello ', ' hey '))) return { text: HELP, tools: [], chat: true };
  if (/^ [\d\s+\-*/().%x]+ $/.test(q.replace(/\b(what is|whats|calculate|equals?)\b/g, '')) && /\d\s*[+\-*/x%]\s*\d/.test(q)) {
    const v = safe(() => Function(`"use strict"; return (${q.replace(/\b(what is|whats|calculate|equals?)\b/g, '').replace(/x/g, '*')})`)(), null);
    if (typeof v === 'number' && Number.isFinite(v)) return out(`**${Math.round(v * 1e6) / 1e6}**`);
  }

  if (has(q, 'going on', ' whats up', ' what is up', 'status report', ' catch me up', ' update me', ' brief me', ' what did i miss', ' anything new')) {
    const s = ai.serverStatus();
    return out([whoAnswer(q), overviewAnswer(true), `Server: running for ${s.running_for}, using ${s.memory_used_by_site}${s.needs_restart_because_code_changed ? ', **needs a restart**' : ', no restart waiting'}.`, logAnswer(' ', { ...style, limit: style.limit || 5 }, range, []).replace(/^[^\n]*\n/, 'Latest in the log:\n').replace(/\nSay "more"[^\n]*$/, '')].join('\n\n'), 'who_is_here', 'site_overview', 'server_status', 'recent_activity');
  }

  /* roles and permissions: before the how-tos, so "what can Support do" is looked up, not explained */
  const role = roleIn(q);
  if (has(q, ' who can ', ' who is able ', ' who is allowed ', ' which roles can ', ' which role can ', ' who has permission')) { const t = whoCan(q); if (t) return out(t, 'permissions'); }
  if (role && has(q, ' what can ', ' permissions', ' allowed to ', ' able to ', ' what does ', ' can do', ' can the ') && !howTo) return out(rolePerms(role, style), 'permissions');
  if (role && !howTo && has(q, ' who has ', ' who is a ', ' who is an ', ' who are ', ' who is the ', ' with the ', ' with role', ' has the ', ' have the ', ' which staff', ' list ', ' show ', ' members of', ' people with') && !has(q, 'how many', 'number of')) return out(roleMembers(role), 'roles');

  /* An order ("delete test1234", "restart the server"): it cannot act, so it says so and gives the steps. */
  if (/^ (delete|remove|restart|reboot|stop|ban|unban|disable|enable|rename|reset|add|create|change|set|post|close|hide|unhide|promote|demote|kick|lock|unlock|install|turn|switch|sign out|log out|make .* (staff|owner|admin|mod)) /.test(q) && !has(q, ' how ')) {
    const h = howAnswer(q) || (findPeople(q, true).length ? howAnswer(`${q} account `) || howAnswer(`${q} staff `) : null);
    return out(`I cannot change anything: I only look things up.${h ? ` Here is how to do it yourself:\n\n${h.text}` : ' That is done from the staff console.'}`, ...(h ? h.used : []));
  }
  if (has(q, 'restart') && !howTo && has(q, ' need', ' should ', ' does ', ' do i ', ' is ', ' waiting', ' require', ' have to')) {
    const s = ai.serverStatus();
    return out(s.needs_restart_because_code_changed ? `**Yes.** The server's code was changed after it started (it has been running for ${s.running_for}). Open Server and press Restart.` : `**No.** The server is running its current code (up for ${s.running_for}); no restart is waiting.`, 'server_status');
  }
  if (howTo || explain) { const h = howAnswer(q); if (h) return out(h.text, ...h.used); }

  if (has(q, ' what time is it', ' the time ', ' current time', ' time now', ' what is the date', ' todays date', ' what date', ' what is today ') && !has(q, 'school', 'block', 'period', 'end', 'start')) {
    return out(`It is **${new Date().toLocaleString('en-US', { timeZone: zone(), weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}** (${zone().replace(/^.*\//, '').replace('_', ' ')} time).`);
  }

  const logWords = has(q, ' happen', ' changed', ' change ', ' recent', ' log ', ' logs ', ' who did', ' activity', ' lately', ' what did', ' did ', ' history', ' been doing', ' done ', ' who changed', ' who deleted', ' who added', ' who made', ' who closed', ' who took', ' who restarted', ' who installed');
  const countWords = has(q, ' how many', ' number of', ' count ', ' total ', ' amount of', ' how much');
  const listWords = has(q, ' list', ' show ', ' which ', ' who are ', ' name the', ' names of', ' all the ', ' all of the ', ' every ', ' what are the ', ' see the ', ' see all', ' display', ' newest', ' latest', ' recent ');

  if (!logWords && !countWords && has(q, 'schedule', ' block', ' period', ' bell', 'school', 'day type', ' what day', ' which day', ' lunch', ' next class', ' class now', ' class is it', ' get out', ' dismiss') || WEEK.some((d) => q.includes(d)) && has(q, 'school', 'schedule', 'day')) {
    const t = safe(() => scheduleAnswer(q, style), null); if (t) return out(t, 'schedule');
  }

  /* a person: asked about by name, or carried over from the question before */
  const personWords = has(q, ' who is ', ' about ', ' find ', ' look up', ' lookup', ' search ', ' info ', ' profile', ' last seen', ' last sign', ' last on', ' role does', ' roles does', ' what role', ' is ', ' account ', ' email', ' when did', ' when was', ' check ', ' details ', ' user ');
  const people = ctx.people || findPeople(q, personWords || logWords || words <= 3);
  if (people.length && logWords) return out(logAnswer(q, style, range, people), 'recent_activity');
  if (people.length && !countWords && !(listWords && !personWords) && (personWords || words <= 4 || ctx.people)) return out(peopleAnswer(people, style, q), 'people');

  const asksPerson = /\b(?:who is|whos|tell me about|about|find|look up|lookup|search for|search|info on|profile of|check on|check)\s+@?([a-z0-9._-]{2,30})(?: ([a-z0-9._-]{2,30}))? $/.exec(q);
  if (!people.length && asksPerson && !['on', 'online', 'here', 'the', 'a', 'an', 'my', 'it', 'this', 'that', 'staff', 'owner', 'active', 'idle', 'offline', 'around', 'up', 'new', 'everyone', 'everything', 'school', 'tickets', 'accounts'].includes(asksPerson[1]) && !roleIn(q) && !has(q, 'server', 'site', 'ticket', 'account', 'schedule', 'update', 'role')) {
    return out(`Nobody on staff and no account matches "${[asksPerson[1], asksPerson[2]].filter(Boolean).join(' ')}". I look for staff names, usernames, and the first and last names people gave when signing up.`, 'people');
  }
  if (countWords && !has(q, 'memory', ' ram ', ' cpu', 'storage', ' disk', 'database', ' space', 'uptime', ' running')) { const t = countAnswer(q, style, range); if (t) return out(t, 'counts'); }
  if (listWords && !logWords) { const t = listAnswer(q, style, range); if (t) return out(t, 'lists'); }
  if (has(q, 'ticket') && !logWords) return out(ticketAnswer(q, style), 'tickets');

  const parts = [], tools = [];
  const wantsServer = has(q, 'server', 'uptime', 'memory', ' ram ', ' cpu', ' load ', ' running', 'health', ' disk', 'storage', 'database', 'how big', ' size', ' space', 'node version', 'is it up', 'crash', ' slow', ' lag');
  const wantsWho = has(q, ' who is on', ' whos on', ' who is here', 'online', 'offline', ' idle', 'right now', 'on the site', 'viewing', ' whos here', 'anyone on', 'anybody on', ' anyone here', ' who is active', ' active ');
  if (has(q, 'version', ' last update', ' latest update', ' pending update', ' up to date')) { const t = versionAnswer(); if (t) { parts.push(t); tools.push('updates'); } }
  if (wantsServer) {
    const full = serverAnswer().split('\n');
    const pick = has(q, 'memory', ' ram ') ? '- Memory' : has(q, ' cpu', ' load ') ? '- CPU' : has(q, 'storage', ' disk', 'database', 'how big', ' size', ' space') ? '- Storage' : has(q, 'node version', ' node ') ? '- Node' : null;
    const one = pick && !style.detail ? full.find((l) => l.startsWith(pick)) : null;
    const up = !one && !style.detail && has(q, 'uptime', 'how long', ' been running', ' been up', ' since when') ? full[0] : null;
    parts.push(one ? one.replace(/^- /, '') : up || (style.brief ? full.filter((l, i, a) => i === 0 || i === a.length - 1).join('\n') : full.join('\n')));
    tools.push('server_status');
  }
  if (wantsWho && !wantsServer) { parts.push(whoAnswer(q)); tools.push('who_is_here'); }
  if (has(q, 'attention', 'need to do', 'waiting on me', ' should i ', 'anything wrong', ' to do ', 'problem', 'issue', ' urgent', ' pending', ' waiting ')) { parts.push(overviewAnswer(true)); tools.push('site_overview', 'server_status'); }
  else if (has(q, 'overview', 'summary', 'how is the site', 'site doing', ' numbers', ' stats', 'statistics', ' how is everything', ' how are things')) { parts.push(overviewAnswer(false)); tools.push('site_overview', 'server_status'); }
  if (logWords) { parts.push(logAnswer(q, style, range, [])); tools.push('recent_activity'); }
  if (!parts.length) { const t = settingsAnswer(q); if (t) { parts.push(t); tools.push('settings'); } }
  if (!parts.length && has(q, 'announcement')) { const t = listAnswer(' list announcement ', style, range); parts.push(t); tools.push('lists'); }
  if (!parts.length && range) { parts.push(logAnswer(q, style, range, [])); tools.push('recent_activity'); }   // "today?" by itself: what happened then
  if (parts.length) return out(parts.join('\n\n'), ...tools);

  const h = howAnswer(q);   // last: a how-to or the documentation, whatever the wording
  return h ? out(h.text, ...h.used) : null;
}

/* A question may hold more than one ("how many accounts and who is online"). */
function resolveAll(q, ctx) {
  const pieces = q.trim().split(/\s+(?:and also|also|and then|plus|and)\s+(?=(?:who|what|how|when|where|which|is|are|list|show|tell|give|does|do|did)\b)/).map((p) => ` ${p.trim()} `).filter((p) => p.trim());
  if (pieces.length > 1 && pieces.length <= 4) {
    const each = pieces.map((p) => resolve(p, { ...ctx, range: rangeOf(p) || ctx.range }));
    if (each.every(Boolean)) return { text: each.map((e) => e.text).join('\n\n'), tools: each.flatMap((e) => e.tools) };
  }
  return resolve(q, ctx);
}

/* One turn of the conversation. `prev` is the question before it as it was
   finally understood ({ q, style }), so "and yesterday?", "list them",
   "what about him", "more" and "just the number" carry on from it.
   -> { res, eff } where eff is this turn as understood, for the next one. */
const LEAD = /^\s*(and|what about|how about|also|but|then|same for|now|or|ok and|so)\b/;
const COUNT_WORDS = /\b(how many|number of|count|total|amount of|how much)\b/g, LIST_WORDS = /\b(list|show|which|who are|name the|names of|see the|see all|display)\b/g;
const NOUNS = /\b(accounts?|students?|users?|staff|tickets?|roles?|visitors?|viewers?|messages?|announcements?|applications?|devices?|permissions?)\b/g;
const TIME_WORDS = /\b(today|yesterday|tonight|tomorrow|this morning|this (week|month)|(last|past) (week|month|hour)|(last|past) \d+ \w+|lately)\b/g;
function turn(text, prev, known) {
  const first = tidy(text);
  if (/^ (hi|hello|hey|yo|sup|help|hi there|hello there|hey there|good (morning|afternoon|evening)) $/.test(first)) return { res: { text: HELP, tools: [] }, eff: prev, style: {} };
  const s = styleOf(first.trim());
  let style = s.style, q = ` ${fixTypos(s.q, known)} `;
  const bare = q.trim(), words = bare ? bare.split(' ').length : 0;

  /* nothing but a direction ("shorter", "just the number") or "more": the same question again */
  if (prev && (bare === '' || /^(more|show more|go on|continue|keep going|and|the rest|all of (it|them)|again|repeat|redo|same|more of (it|them|that))$/.test(bare))) {
    const longer = !style.brief && !style.numberOnly;
    style = { ...prev.style, ...Object.fromEntries(Object.entries(style).filter(([, v]) => v)) };
    if (longer) { style.detail = true; style.brief = false; style.numberOnly = false; style.limit = s.style.limit || 40; }
    else { style.detail = false; }
    return { res: resolveAll(prev.q, { style, range: rangeOf(prev.q), people: null }), eff: { q: prev.q, style }, style };
  }

  /* "is he on", "what did she do": the person the conversation was about */
  let carried = null;
  if (prev && /\b(he|she|him|her|his|hers|they|them|their|that person|that user|that account|same person)\b/.test(q) && !findPeople(q, false).length) {
    const f = findPeople(prev.q, true);
    if (f.length) { carried = f; q = `${q}${f.map((p) => p.full[0]).join(' ')} `; }
  }
  const pointsBack = prev && words <= 4 && /\b(them|those|these|it|that|ones|there)\b/.test(q) && !carried;
  let res = pointsBack ? null : resolveAll(q, { style, range: rangeOf(q), people: carried });

  /* a short follow-up that means little alone: read it together with the question before */
  const hasNoun = () => { NOUNS.lastIndex = 0; return NOUNS.test(q); };
  const leans = LEAD.test(q) || pointsBack || !!rangeOf(q) || /\btomorrow\b/.test(q) || hasNoun() || !!roleIn(q) || findPeople(q, true).length > 0;
  if (prev && (!res || LEAD.test(q) || pointsBack) && leans && (LEAD.test(q) || words <= 5)) {
    const now = q.replace(LEAD, ' ');
    let base = prev.q;
    if (rangeOf(now) || /\btomorrow\b/.test(now)) base = base.replace(TIME_WORDS, ' ');
    if (LIST_WORDS.test(now)) base = base.replace(COUNT_WORDS, ' ');
    if (COUNT_WORDS.test(now)) base = base.replace(LIST_WORDS, ' ');
    LIST_WORDS.lastIndex = 0; COUNT_WORDS.lastIndex = 0; NOUNS.lastIndex = 0;
    if (NOUNS.test(now) || roleIn(now)) { NOUNS.lastIndex = 0; base = base.replace(NOUNS, ' '); const r0 = roleIn(base); if (r0) base = base.split(r0.name.toLowerCase()).join(' '); }
    NOUNS.lastIndex = 0;
    const named = findPeople(now, true);
    if (named.length) for (const p of findPeople(base, true)) for (const f of [...p.full, ...p.tokens]) base = base.split(f).join(' ');
    const both = ` ${base} ${now.replace(/\b(them|those|these|ones)\b/g, ' ')} `.replace(/\s+/g, ' ');
    const merged = { ...prev.style, numberOnly: false, limit: 0, ...Object.fromEntries(Object.entries(style).filter(([, v]) => v)) };
    if (!style.brief && prev.style.numberOnly) merged.brief = false;
    const again = resolveAll(both, { style: merged, range: rangeOf(now) || rangeOf(base), people: named.length ? named : null });
    if (again) return { res: again, eff: { q: both, style: merged }, style: merged };
  }
  return { res, eff: res && !res.chat ? { q, style } : prev, style, q };
}

/* -> { text, tools }.  `earlier` is the conversation so far ([{ role, content }]). */
function answer(question, earlier = []) {
  const known = safe(() => [...everybody().flatMap((p) => p.tokens), ...allRoles().flatMap((r) => r.name.toLowerCase().split(/\s+/)), ...rows('SELECT name FROM templates').flatMap((t) => String(t.name).toLowerCase().split(/\s+/))], []);
  let prev = null;
  for (const m of (earlier || []).filter((x) => x.role === 'user').slice(-6)) prev = safe(() => turn(String(m.content || ''), prev, known).eff, prev);
  const { res, style } = turn(question, prev, known);
  const q = tidy(question);
  let text = res ? res.text : suggest(q, /\b(why|because|should i|think|opinion|recommend|write|draft|essay|translate|joke|weather|homework|sky|meaning of)\b/.test(q)
    ? 'That needs reasoning, writing or knowledge from outside this site, which I cannot do: I only look things up here.' : 'I could not work out what to look up for that.');
  if (style.brief && res && text.split('\n').length > 4) text = text.split('\n').slice(0, 4).join('\n');
  if (style.plain) text = text.replace(/\*\*/g, '').replace(/^- /gm, '').replace(/`/g, '');
  return { text, tools: res ? Array.from(new Set(res.tools)) : [], usage: { input: 0, output: 0 }, builtIn: true };
}

/* A short topic for a conversation, from what was asked. */
function topic(question, fileNames = []) {
  const raw = String(question || '').replace(/\s+/g, ' ').trim();
  const q = tidy(raw);
  if (/^what (is|are) th(is|ese) files?\??$/i.test(raw) && fileNames.length) return fileNames.length === 1 ? fileNames[0].slice(0, 48) : `${fileNames.length} files`;
  const how = HOWTO.map((h) => ({ h, score: h.keys.reduce((a, k) => a + (q.includes(k) ? k.length : 0), 0) })).filter((x) => x.score).sort((a, b) => b.score - a.score)[0];
  const asksHow = has(q, ' how do', ' how can', ' how to', ' how does', ' where is', ' where do', ' explain', ' what does');
  if (how && (asksHow || how.score >= 8)) return how.h.title;
  if (has(q, 'going on', 'whats up', 'status report', 'catch me up')) return 'What is going on';
  if (has(q, 'attention', 'need to do', 'anything wrong', 'problems', 'issues')) return 'What needs attention';
  if (has(q, ' block', ' period', 'schedule', 'school', ' bell')) return 'The schedule';
  if (has(q, 'server', 'uptime', 'memory', ' ram', 'cpu', ' load', 'health', 'disk', 'storage', 'database', 'how big', 'slow', 'crash')) return 'Server status';
  if (has(q, 'online', 'offline', ' idle', 'who is on', 'whos on', 'who is here', 'right now')) return 'Who is online';
  if (has(q, 'happen', 'changed', 'recent', ' log', 'who did', 'activity', 'yesterday', 'what did')) return 'Recent activity';
  if (has(q, 'ticket')) return 'Tickets';
  if (has(q, 'how many', 'overview', 'summary', 'site doing', 'numbers', 'stats', ' list')) return 'Site numbers';
  if (how) return how.h.title;
  const short = raw.replace(/^(hi|hello|hey|please|can you|could you|tell me|i want to know|what is|what are|what's|how do i|how can i|how to)\b[\s,]*/i, '').replace(/[?!.]+$/, '');
  const text = (short || raw || 'Conversation').slice(0, 48);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

module.exports = { answer, topic };
