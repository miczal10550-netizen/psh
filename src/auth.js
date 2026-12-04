const crypto = require('crypto');
const { db, now, log, currentPassword } = require('./db');
const { ACCESS_LEVELS } = require('./schedule-defaults');
const { can } = require('./permissions');

const COOKIE = 'bell_session';
const SHORT_SESSION_HOURS = 24 * 400;   // nobody is signed out for time either way
const REMEMBER_DAYS = 400;   // and moved on every day the device is used: an active device is never signed out

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

/* ---------- cookies that carry no access rights ---------- */

/* Who a support thread belongs to. Deliberately NOT the sign-in session: in
   public viewer mode nobody has one, and somebody who types the password
   later should still find the messages they already sent. Losing it only
   costs you your side of the thread -- staff keep every message either way. */
const THREAD_COOKIE = 'bell_thread';
/* Which browser this is, for counting visitors. A random number and nothing
   else: it is never tied to a name or an address. */
const VISITOR_COOKIE = 'bell_visitor';
const LONG_DAYS = 400;

function longCookie(name, req, res) {
  let id = req.cookies ? req.cookies[name] : null;
  let fresh = false;
  if (!id || !/^[a-f0-9]{32,96}$/.test(id)) {
    id = crypto.randomBytes(24).toString('hex');
    fresh = true;
    if (res) {
      res.cookie(name, id, { httpOnly: true, sameSite: 'lax', path: '/', secure: false, maxAge: LONG_DAYS * 864e5 });
    }
    if (req.cookies) req.cookies[name] = id;
  }
  return { key: hashToken(id), fresh };
}

const threadKey = (req, res) => longCookie(THREAD_COOKIE, req, res).key;
const hasThreadCookie = (req) => !!(req.cookies && /^[a-f0-9]{32,96}$/.test(req.cookies[THREAD_COOKIE] || ''));
const visitorKey = (req, res) => longCookie(VISITOR_COOKIE, req, res);

/* ---------- sessions ---------- */

/* A session is opened by a password and nothing else. `level` is one of the
   shared passwords; `staffId` is a staff ID's own password. */
function openSession({ level = null, staffId = null, studentId = null, remember, agent = '' }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ms = remember ? REMEMBER_DAYS * 864e5 : SHORT_SESSION_HOURS * 36e5;
  db.prepare(`INSERT INTO sessions (token_hash, user_id, access_level, staff_id, student_id, created_at, expires_at, remember, agent, last_seen_at)
              VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(hashToken(token), level, staffId, studentId, now(), new Date(Date.now() + ms).toISOString(), remember ? 1 : 0,
         String(agent || '').slice(0, 200), now());
  return { token, maxAge: remember ? ms : null };
}

function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

function sweepSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
}

/* ---------- which password was that? ---------- */

const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();

/* Compare against every password there is rather than returning early, so a
   wrong one takes the same time whichever it nearly matched. A shared password
   outranks a staff ID if somebody managed to make them the same.

   -> { level } | { staff } | { disabled: staff } | null */
function identify(submitted) {
  const given = digest(submitted);
  let found = null;

  /* There are no shared passwords any more. Staff sign in with an account now. The one staff password that still
     opens anything is the locked owner's, and only until an account has been
     attached to it -- so the owner cannot be locked out by the change. */
  /* ...and that last exception is closed too: the owner's account is attached
     from the server console (owner=username), so no password of this kind
     opens anything. The loop is kept so the timing stays the same. */
  for (const staff of []) {
    if (crypto.timingSafeEqual(given, digest(staff.password)) && !found) {
      found = staff.disabled ? { disabled: staff } : { staff };
    }
  }
  return found;
}

/* True when some other password -- shared or a staff ID's -- is already this. */
function passwordTaken(password, { exceptLevel = null, exceptStaffId = null } = {}) {
  for (const level of ACCESS_LEVELS) {
    if (level === exceptLevel) continue;
    const row = currentPassword(level);
    if (row && row.password === password) return `the ${level} password`;
  }
  const clash = db.prepare('SELECT id, name FROM staff WHERE password = ?').get(password);
  if (clash && clash.id !== exceptStaffId) return `the staff ID for ${clash.name}`;
  return null;
}

/* ---------- viewers ---------- */

const roleByKey = (key) => db.prepare('SELECT * FROM roles WHERE key = ?').get(key);

function rolePermissions(role) {
  if (!role) return [];
  try { const list = JSON.parse(role.permissions); return Array.isArray(list) ? list : []; } catch { return []; }
}

/* Somebody in on a shared role password, shaped like a user so can() and
   every route work on it unchanged. The student password gets the Student
   role, which holds nothing; the applicant password gets whatever the
   Applicant role currently allows. Neither is ever an owner. */
function accessViewer(level) {
  if (!ACCESS_LEVELS.includes(level)) return null;

  const roleKey = level === 'applicant' ? 'applicant' : 'member';
  const role = roleByKey(roleKey);
  const name = level === 'applicant' ? 'Applicant' : 'Student';

  return {
    id: null,
    staff_id: null,
    access_level: level,
    who: `level:${level}`,
    username: name,
    display_name: name,
    email: '',
    is_owner: false,
    disabled: false,
    role_key: roleKey,
    role_name: role ? role.name : name,
    role_rank: role ? Math.min(role.rank, 99) : 0,
    role_keys: [roleKey],
    roles: role ? [{ key: role.key, name: role.name, color: role.color || '' }] : [],
    color: role ? (role.color || '') : '',
    permissions: level === 'applicant' ? rolePermissions(role).filter((p) => p !== 'staff.access') : [],
  };
}

/* The roles one staff ID holds, highest first. */
/* Temporary changes still in force for one person (see routes/admin.js):
   roles added or taken away, permissions given or taken away, each until a
   time; after it they simply stop counting. */
function tempOf(staffId) {
  try { return db.prepare('SELECT kind, ref FROM staff_temp WHERE staff_id = ? AND until > ?').all(staffId, new Date().toISOString()); }
  catch { return []; }
}
function rolesOfStaff(staff) {
  let held = db.prepare(`SELECT r.* FROM staff_roles sr JOIN roles r ON r.key = sr.role_key
                           WHERE sr.staff_id = ? ORDER BY r.rank DESC, r.name`).all(staff.id);
  const temp = tempOf(staff.id);
  if (temp.length) {
    const gone = new Set(temp.filter((t) => t.kind === 'role_remove').map((t) => t.ref));
    if (gone.size && held.length && held.every((r) => gone.has(r.key) && r.key !== 'owner') && !temp.some((t) => t.kind === 'role_add')) {
      const member = roleByKey('member'); return member ? [member] : [];   // every role taken away for now
    }
    const extra = temp.filter((t) => t.kind === 'role_add' && !held.some((r) => r.key === t.ref)).map((t) => roleByKey(t.ref)).filter((r) => r && r.key !== 'owner');
    held = [...held.filter((r) => !gone.has(r.key) || r.key === 'owner'), ...extra].sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
  }
  if (held.length) return held;
  const one = roleByKey(staff.role_key) || roleByKey('member');
  return one ? [one] : [];
}

/* Somebody in on their own staff ID. They can do everything ANY of their roles
   allows. Their top role -- the highest in the order -- is the one that
   decides who outranks whom, and whose color their name takes. A staff ID
   holding the Owner role is an owner in every sense; that role cannot be
   handed out from the console (see routes/admin.js). */
function staffViewer(staff) {
  if (!staff) return null;
  const roles = rolesOfStaff(staff);
  const top = roles[0] || null;
  const head = require('./titles').titleOf(roles);
  /* The owner is the owner: the locked staff record that is theirs, whatever
     roles it holds -- even none. (Holding the Owner role still counts, for
     databases from before.) */
  const owner = !!staff.locked || roles.some((r) => r.key === 'owner');
  /* What their roles allow, plus anything given to this one person, minus
     anything taken from them. */
  const list = (text) => { try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const temp = tempOf(staff.id);
  const denied = new Set([...list(staff.perms_deny), ...temp.filter((t) => t.kind === 'perm_deny').map((t) => t.ref)]);
  /* Secret roles (src/secret-roles.js) give their permissions too, but are not among `roles`, so nothing shown to others changes. */
  let secret = [];
  try { secret = require('./secret-roles').rolesOf(staff.id); } catch { secret = []; }
  const permissions = owner ? [] : Array.from(new Set([...roles.flatMap((r) => rolePermissions(r)), ...secret.flatMap((r) => rolePermissions(r)), ...list(staff.perms_allow), ...temp.filter((t) => t.kind === 'perm_allow').map((t) => t.ref)])).filter((p) => !denied.has(p));
  return {
    id: null,
    staff_id: staff.id,
    access_level: 'staff',
    who: `staff:${staff.id}`,
    username: staff.name,
    display_name: staff.name,
    email: staff.email || '',
    avatar: avatarUrl(staff), about: staff.about || '', status: staff.status || '',
    is_owner: owner,
    disabled: !!staff.disabled,
    role_key: top ? top.key : 'member',
    role_name: top ? top.name : 'Student',
    role_rank: owner ? 1e6 : top ? top.rank : 0,
    role_keys: roles.map((r) => r.key),
    roles: roles.map((r) => ({ key: r.key, name: r.name, color: r.color || '' })),
    /* The heading they are listed under and the color of their name: the
       three-zone rules in titles.js, not simply their top role. */
    title: head.title || (top ? top.name : ''), title_key: head.key, title_order: head.order,
    color: head.color || (top ? (top.color || '') : ''),
    permissions,
  };
}

/* Point staff.role_key at each person's top role again -- after their roles
   change, or after the order of the roles does. */
function syncTopRoles(staffId = null) {
  const list = staffId ? [findStaff(staffId)].filter(Boolean) : db.prepare('SELECT * FROM staff').all();
  for (const s of list) {
    const top = rolesOfStaff(s)[0];
    if (top && top.key !== s.role_key) db.prepare('UPDATE staff SET role_key = ? WHERE id = ?').run(top.key, s.id);
  }
}

/* Roles are kept in an order, top to bottom, the way a chat server lists them.
   Nobody types a rank any more; the number is worked out from the position and
   only used to compare two roles. Owner is always the top, Student always the
   bottom, and everything else is numbered upward from just above Student. */
/* Every role a number from the top down. The Owner role is a role like the
   others in the order (only the owner can move it, so roles can sit above
   it); an order given without it keeps it where it was. */
function renumberRoles(order = null) {
  const all = db.prepare("SELECT id, key FROM roles WHERE key <> 'member' ORDER BY rank DESC, id").all();
  let sorted = all;
  if (order) {
    const listed = order.map((key) => all.find((r) => r.key === key)).filter(Boolean);
    const rest = all.filter((r) => !order.includes(r.key) && r.key !== 'owner');
    sorted = [...listed, ...rest];
    const owner = all.find((r) => r.key === 'owner');
    if (owner && !order.includes('owner')) sorted.splice(Math.max(0, all.indexOf(owner)), 0, owner);
  }
  sorted.forEach((r, i) => db.prepare('UPDATE roles SET rank = ? WHERE id = ?').run(sorted.length - i, r.id));
  db.prepare("UPDATE roles SET rank = 0 WHERE key = 'member'").run();
  syncTopRoles();
}

const findStaff = (id) => db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
/* Suspended: staff access is taken away until a set time, then comes back by itself. */
const isSuspended = (staff) => !!(staff && staff.suspended_until && staff.suspended_until > new Date().toISOString());

/* "View as": the owner looking at the site the way somebody else would.
   target is 'student', 'role:<key>' or 'staff:<id>'. */
function previewViewer(target) {
  const text = String(target || '');
  if (text === 'student') {
    return { ...accessViewer('student'), preview: { target: text, label: 'a student' } };
  }
  if (text.startsWith('role:')) {
    const role = roleByKey(text.slice(5));
    if (!role || role.key === 'owner') return null;
    return {
      id: null, staff_id: null, access_level: 'staff', who: `preview:${role.key}`,
      username: role.name, display_name: role.name, email: '',
      is_owner: false, disabled: false,
      role_key: role.key, role_name: role.name, role_rank: Math.min(role.rank, 99),
      role_keys: [role.key], roles: [{ key: role.key, name: role.name, color: role.color || '' }], color: role.color || '',
      permissions: rolePermissions(role),
      preview: { target: text, label: `the ${role.name} role` },
    };
  }
  if (text.startsWith('staff:')) {
    const staff = findStaff(Number(text.slice(6)));
    if (!staff) return null;
    return { ...staffViewer(staff), disabled: false, preview: { target: text, label: staff.name } };
  }
  return null;
}

/* -> { user, real, session } or null. `real` is who actually signed in; `user`
   is who the pages should treat them as, which only differs during a preview. */
function resolveToken(token) {
  if (!token) return null;
  const session = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hashToken(token));
  if (!session) return null;
  /* Nobody is signed out for time while they keep using the site: each day a
     device is used, its sign-in is moved on to a full term from then. */
  if (new Date(session.expires_at) > new Date() && new Date(session.expires_at) - Date.now() < (REMEMBER_DAYS - 1) * 864e5) {
    try { db.prepare('UPDATE sessions SET expires_at = ?, remember = 1 WHERE token_hash = ?').run(new Date(Date.now() + REMEMBER_DAYS * 864e5).toISOString(), session.token_hash); } catch { /* next time */ }
  }
  if (new Date(session.expires_at) < new Date()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash);
    return null;
  }

  let real = null;
  const drop = () => { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash); return null; };
  if (session.student_id) {
    /* An account. Given roles, it is staff: the linked staff row says which.
       Otherwise it is what the shared student password gives, under the
       account's own name. */
    const student = db.prepare('SELECT * FROM students WHERE id = ?').get(session.student_id);
    if (!student || student.disabled) return drop();

    const staff = student.staff_id ? findStaff(student.staff_id) : null;
    /* Suspended staff are an ordinary account until the suspension runs out. */
    /* An emergency lockout shuts every member of staff out, the owner too
       (lockdown.js): they are an ordinary account until it is lifted. The
       owner's is marked, so the lock page knows whose it is. */
    const shut = !!staff && require('./lockdown').shutOut(staff);
    real = staff && !staff.disabled && !isSuspended(staff) && !shut
      ? { ...staffViewer(staff), student_id: student.id, account: student.username }
      : { lock_owner: shut && staff.locked ? staff.id : null,
          /* Suspended: still an ordinary account for now, but told so -- the Staff tab stays and shows until when and why. */
          suspended: staff && !staff.disabled && isSuspended(staff) ? { until: staff.suspended_until, reason: staff.suspended_reason || '', by: staff.suspended_by || '', since: staff.suspended_at || null, name: staff.name } : null,
          ...accessViewer('student'), who: `student:${student.id}`, student_id: student.id, account: student.username, username: student.username, display_name: student.username, avatar: student.avatar ? `/api/students/avatar/${student.id}?v=${student.avatar.slice(0, 10)}` : null };
  } else if (session.staff_id) {
    // Only the owner's own password, before an account is attached to it (see identify).
    const staff = findStaff(session.staff_id);
    if (!staff || staff.disabled || !staff.locked || db.prepare('SELECT 1 FROM students WHERE staff_id = ?').get(staff.id)) return drop();
    real = require('./lockdown').shutOut(staff)
      ? { ...accessViewer('student'), who: `staff:${staff.id}`, username: staff.name, display_name: staff.name, lock_owner: staff.id }
      : staffViewer(staff);
  } else {
    return drop();   // in on a shared password: those are gone
  }
  if (!real) return null;

  /* A preview ("View as") belongs to one tab: the tab says so on each request
     (attachUser), so the owner's other tabs stay the owner. */
  return { user: real, real, session };
}

/* ---------- public shape sent to the browser ---------- */

/* Where a staff ID's picture is served from; the stamp changes when the
   picture does, so a new one is never hidden behind a cached old one. */
const avatarUrl = (staff) => (staff && staff.avatar ? `/api/admin/avatar/${staff.id}?v=${encodeURIComponent(staff.avatar.slice(0, 10))}` : null);

function publicUser(u) {
  if (!u) return null;
  return {
    id: null,
    staffId: u.staff_id || null,
    studentId: u.student_id || null,   // signed in with an account
    dnd: (() => { try { return u.who ? require('./dnd').get(u.who) : { on: false, until: '' }; } catch { return { on: false, until: '' }; } })(),   // Do Not Disturb
    account: u.account || null,        // that account's username
    ui: (() => { try { return require('./ui').forUser(u); } catch { return null; } })(),   // may switch to the beta UI
    who: u.who,
    username: u.username,
    email: u.email,
    displayName: u.display_name || u.username,
    avatar: u.avatar || null, about: u.about || '', status: u.status || '',
    role: { key: u.role_key, name: u.role_name, rank: u.role_rank, color: u.color || '' },
    title: u.title || u.role_name,   // the heading they are listed under
    // Every role they hold, highest first. `role` above is the first of these.
    roles: u.roles || [],
    // Their own picture behind the pages, for an account that has chosen one.
    background: (() => {
      if (!u.student_id || u.preview) return null;
      try { const s = db.prepare('SELECT id, bg, bg_scope, bg_dim FROM students WHERE id = ?').get(u.student_id); return s && s.bg ? { url: `/api/students/background/${s.id}?v=${s.bg.slice(0, 10)}`, scope: s.bg_scope === 'all' ? 'all' : 'countdown', dim: s.bg_dim } : null; } catch { return null; }
    })(),
    // A signed-in account that has not set its 6-digit recovery PIN yet: the
    // pages show the one-time "set a recovery PIN" pop-up.
    needRecoveryPin: (() => {
      if (!u.student_id || u.preview || u.testing) return false;
      try { const s = db.prepare('SELECT recovery_pin_hash FROM students WHERE id = ?').get(u.student_id); return !!(s && !s.recovery_pin_hash); } catch { return false; }
    })(),
    // An account with no email on it yet: the pages show a small warning asking for one.
    needEmail: (() => {
      if (!u.student_id || u.preview) return false;
      try { const s = db.prepare('SELECT email FROM students WHERE id = ?').get(u.student_id); return !!(s && !s.email); } catch { return false; }
    })(),
    // Person permissions: what this member of staff may do to whom ([{ action, target }]).
    grants: u.staff_id && !u.preview ? (() => { try { return require('./grants').mine(u); } catch { return []; } })() : [],
    isOwner: u.is_owner,
    // The owner, shut out by an emergency lockout: they get the lock tab and nothing else of staff.
    lockedOwner: !!u.lock_owner,
    // On staff but suspended for now: until when, why, by whom.
    suspended: u.suspended || null,
    permissions: u.is_owner ? ['*'] : u.permissions,
    isStaff: can(u, 'staff.access'),
    // 'student' | 'applicant' | 'staff' -- which kind of password got them in
    accessLevel: u.access_level || null,
    // set while the owner is looking at the site as somebody else
    preview: u.preview || null,
    /* They have sent a staff application: they keep the Staff Apps tab (to follow it, and for the chat staff may open) even after applications close. */
    hasApp: (() => { try { return !u.preview && !!((u.staff_id && db.prepare('SELECT 1 FROM applications WHERE staff_id = ?').get(u.staff_id)) || (u.student_id && db.prepare('SELECT 1 FROM applications WHERE account_id = ?').get(u.student_id))); } catch { return false; } })(),
    testAccount: u.testing || null,   // the owner trying the site as a temporary test student (this tab only)
  };
}

/* ---------- express glue ---------- */

function attachUser(req, res, next) {
  const token = req.cookies ? req.cookies[COOKIE] : null;
  const found = resolveToken(token);
  req.sessionToken = token || null;
  /* The owner's tab is previewing: "x-view-as" names who (a role, a member of
     staff, or the temporary test student account made for this preview). */
  if (found && found.real && found.real.is_owner) {
    const want = String(req.get('x-view-as') || '').slice(0, 60);
    if (want.startsWith('test:')) {
      const s = require('./testaccount').find(want.slice(5));
      if (s) { found.user = { ...accessViewer('student'), who: `student:${s.id}`, student_id: s.id, account: s.username, username: s.username, display_name: s.username, avatar: null, testing: { target: want, label: s.username } }; req.testing = true; }
    } else if (want) {
      const preview = previewViewer(want);
      if (preview) found.user = preview;
    }
  }
  req.user = found ? found.user : null;
  req.realUser = found ? found.real : null;
  req.session = found ? found.session : null;
  next();
}

/* Was this browser signed in to an account that staff then switched off? */
const disabledNotice = (req) => { try { return !!(req.sessionToken && db.prepare('SELECT 1 FROM disabled_notice WHERE token_hash = ?').get(hashToken(req.sessionToken))); } catch { return false; } };
const ackDisabledNotice = (req) => { try { if (req.sessionToken) db.prepare('DELETE FROM disabled_notice WHERE token_hash = ?').run(hashToken(req.sessionToken)); } catch { /* fine */ } };

function setSessionCookie(res, session) {
  res.cookie(COOKIE, session.token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: false, // the school network reaches it over plain http as well
    ...(session.maxAge ? { maxAge: session.maxAge } : {}),
  });
}

const clearSessionCookie = (res) => res.clearCookie(COOKIE, { path: '/' });

const requireAuth = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: 'You need to be signed in.' });

const requirePerm = (permission) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (!can(req.user, permission)) return res.status(403).json({ error: 'Your role does not allow that.' });
  next();
};

const requireOwner = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (!req.user.is_owner) return res.status(403).json({ error: 'Owner only.' });
  next();
};

/* The owner, or somebody the owner gave this one permission to. */
const requireOwnerOr = (permission) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'You need to be signed in.' });
  if (!req.user.is_owner && !can(req.user, permission)) return res.status(403).json({ error: 'Your role does not allow that.' });
  next();
};

/* Nobody can act on someone who outranks them, and nobody can hand out a role
   at or above their own level. The owner is exempt from both. */
function outranks(actor, targetRank) {
  if (actor.is_owner) return true;
  return actor.role_rank > targetRank;
}

/* ---------- throttles (in memory, per process) ---------- */

/* The address is also used to slow down somebody guessing passwords. Here it
   is only a key held in memory, forgotten when the wait runs out. Behind Cloudflare the real
   address is in its own header; without it, the connection's address is used. */
const clientKey = (req) => String(req.get('cf-connecting-ip') || req.ip || 'unknown');

const attempts = new Map();
const FREE_TRIES = 8;

function throttleCheck(key) {
  const rec = attempts.get(key);
  if (!rec) return { ok: true };
  if (Date.now() > rec.until) { attempts.delete(key); return { ok: true }; }
  if (rec.count < FREE_TRIES) return { ok: true };
  return { ok: false, seconds: Math.ceil((rec.until - Date.now()) / 1000) };
}

function throttleFail(key) {
  const rec = attempts.get(key) || { count: 0, until: 0 };
  rec.count += 1;
  rec.until = Date.now() + Math.min(15 * 60e3, 20e3 * Math.pow(2, Math.max(0, rec.count - FREE_TRIES)));
  attempts.set(key, rec);
}

const throttleReset = (key) => attempts.delete(key);

/* A plain "no more than N in this many minutes" counter, for things that are
   not a password -- sending support messages, mostly. */
const windows = new Map();
function allowWithin(key, max, minutes) {
  const cutoff = Date.now() - minutes * 60e3;
  const hits = (windows.get(key) || []).filter((t) => t > cutoff);
  if (hits.length >= max) { windows.set(key, hits); return false; }
  hits.push(Date.now());
  windows.set(key, hits);
  return true;
}

/* ---------- who is being slowed down when a password is wrong ----------

   It used to be the address. But a whole school comes from one address, so
   eight mistyped passwords by anybody locked every student out -- right
   password or not -- for up to a quarter of an hour, and each further typo
   made the wait longer.

   Now it is the browser: each one has its own eight tries and its own wait
   (it is told apart by the same anonymous cookie that counts visitors).
   Nobody else's typing affects it.

   Something that throws its cookie away to get eight fresh tries each time
   is still held back by the address, only far more loosely: 400 wrong
   passwords from one address inside ten minutes pauses that address for a
   minute. A class of thirty all fumbling it a few times never gets near
   that, and it is still hopeless for guessing a twenty-character password. */
const ADDRESS_LIMIT = 400, ADDRESS_MINUTES = 10;
function signInGate(req, res, what) {
  const browser = `${what}:b:${visitorKey(req, res).key}`;
  const address = `${what}:a:${clientKey(req)}`;
  const mine = throttleCheck(browser);
  if (!mine.ok) return { ok: false, seconds: mine.seconds };
  const cutoff = Date.now() - ADDRESS_MINUTES * 60e3;
  const recent = (windows.get(address) || []).filter((t) => t > cutoff);
  if (recent.length >= ADDRESS_LIMIT) return { ok: false, seconds: 60 };
  return {
    ok: true,
    fail() { throttleFail(browser); recent.push(Date.now()); windows.set(address, recent); },
    pass() { throttleReset(browser); },
  };
}

/* Entries are only dropped when that same key comes back, so a burst from a
   lot of places would sit in memory for good. Tiny records, but this process
   runs for months on a fixed memory budget. */
function sweepThrottle() {
  const nowMs = Date.now();
  for (const [key, rec] of attempts) if (nowMs > rec.until) attempts.delete(key);
  for (const [key, hits] of windows) if (!hits.some((t) => t > nowMs - 2 * 36e5)) windows.delete(key);
}

module.exports = {
  COOKIE, hashToken, openSession, identify, passwordTaken,
  destroySession, sweepSessions,
  accessViewer, staffViewer, previewViewer, findStaff, isSuspended, roleByKey, rolePermissions, rolesOfStaff, syncTopRoles, renumberRoles,
  publicUser, avatarUrl, attachUser, disabledNotice, ackDisabledNotice, setSessionCookie, clearSessionCookie,
  requireAuth, requirePerm, requireOwner, requireOwnerOr, outranks,
  threadKey, hasThreadCookie, visitorKey, VISITOR_COOKIE,
  clientKey, signInGate, throttleCheck, throttleFail, throttleReset, allowWithin, sweepThrottle, log,
};
