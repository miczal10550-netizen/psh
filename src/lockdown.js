/* Emergency staff lockout.

   One switch the owner throws. While it is on, nobody has staff access: every
   member of staff, the owner included, is signed in as an ordinary account
   and sees what a student sees. No role is deleted -- they are simply not
   applied -- so lifting the lockout gives everybody back exactly what they
   had.

   It comes off in two steps, and only from the owner's own account:

     1  the owner unlocks themselves on the lock page (the only extra tab they
        have while locked). On a computer: hold Alt+Shift, type the first PIN,
        press Enter, let go; then type the second code. On a phone: hold the
        lock for 15 seconds, swipe up, type the second code.
     2  the owner, now back in the staff console, presses Unlock All Staff.

   The state is one setting:  { on, ownerIn, at, by }
     on        the lockout is in force
     ownerIn   the owner has unlocked themselves (step 1 done)
   The two codes are kept scrambled (scrypt), never as typed. Until the owner
   changes them they are 1357 and 1550. */
const crypto = require('crypto');
const { getSetting, setSetting } = require('./db');

const DEFAULTS = { pin1: '1357', pin2: '1550' };
const hash = (code, salt = crypto.randomBytes(16).toString('hex')) => `scrypt$${salt}$${crypto.scryptSync(String(code), salt, 32).toString('hex')}`;
function same(code, stored) {
  const [kind, salt, want] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !want) return false;
  const got = crypto.scryptSync(String(code), salt, 32), wanted = Buffer.from(want, 'hex');
  return got.length === wanted.length && crypto.timingSafeEqual(got, wanted);
}
/* A code is 4 to 12 digits. */
const valid = (code) => /^\d{4,12}$/.test(String(code || ''));
function checkPin(which, code) {
  if (!valid(code)) return false;
  const stored = getSetting(`lockdown_${which}`, null);
  if (stored) return same(code, stored);
  const a = crypto.createHash('sha256').update(String(code)).digest(), b = crypto.createHash('sha256').update(DEFAULTS[which]).digest();
  return crypto.timingSafeEqual(a, b);
}
const setPin = (which, code) => setSetting(`lockdown_${which}`, hash(code));

const state = () => { const s = getSetting('lockdown', null); return s && s.on ? s : { on: false, ownerIn: false }; };
const start = (by) => setSetting('lockdown', { on: true, ownerIn: false, at: new Date().toISOString(), by });
const letOwnerIn = () => { const s = state(); if (s.on) setSetting('lockdown', { ...s, ownerIn: true }); };
const end = () => setSetting('lockdown', { on: false, ownerIn: false });

/* Is this member of staff shut out right now?  The owner is until they have
   unlocked themselves; everybody else is for as long as the lockout is on. */
function shutOut(staff) {
  const s = state();
  if (!s.on || !staff) return false;
  return staff.locked ? !s.ownerIn : true;
}

/* Passing the first PIN gives a slip that is good for two minutes and one use,
   for the session that earned it. */
const slips = new Map();   // slip -> { session, until }
function slipFor(session) {
  const slip = crypto.randomBytes(18).toString('hex');
  slips.set(slip, { session, until: Date.now() + 2 * 60e3 });
  for (const [k, v] of slips) if (v.until < Date.now()) slips.delete(k);
  return slip;
}
function spend(slip, session) {
  const s = slips.get(String(slip || ''));
  if (!s) return false;
  slips.delete(String(slip));
  return s.session === session && s.until >= Date.now();
}

module.exports = { state, start, letOwnerIn, end, shutOut, checkPin, setPin, valid, slipFor, spend };
