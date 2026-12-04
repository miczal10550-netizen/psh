/* The emergency staff lockout, as the pages reach it. What it is and how it
   comes off is written at the top of src/lockdown.js. */
const express = require('express');
const { log } = require('../db');
const A = require('../auth');
const lock = require('../lockdown');

const router = express.Router();

/* The owner while shut out: an ordinary account that the lockout marked as theirs. */
const lockedOwner = (req, res, next) => (req.user && req.user.lock_owner ? next() : res.status(404).json({ error: 'No such endpoint.' }));
/* Ten tries in a quarter of an hour, across both codes. A four-digit code
   cannot be guessed at that rate in any useful time. */
const slow = (req, res) => {
  if (A.allowWithin(`lockdown:${req.user.who}`, 10, 15)) return true;
  log(null, 'lockdown.refused', 'too many wrong codes on the lock page; tries are paused', req);
  res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  return false;
};

/* For the owner, in or out: is it on, and how far has it been undone? */
router.get('/state', (req, res) => {
  if (!req.user || !(req.user.is_owner || req.user.lock_owner)) return res.status(404).json({ error: 'No such endpoint.' });
  const s = lock.state();
  res.json({ on: !!s.on, ownerIn: !!s.ownerIn, at: s.at || null, locked: !!req.user.lock_owner });
});

/* Throw the switch. Everybody on staff, the owner included, is shut out from
   their very next click. */
router.post('/start', A.requireOwner, (req, res) => {
  lock.start(req.user.display_name);
  log(req.user, 'lockdown.on', 'emergency staff lockout switched ON: all staff, the owner included, are shut out', req);
  res.json({ on: true });
});

/* Step 1 on a computer: the first PIN, typed with Alt+Shift held. */
router.post('/pin', lockedOwner, (req, res) => {
  if (!slow(req, res)) return;
  if (!lock.checkPin('pin1', (req.body || {}).pin)) return res.status(403).json({ error: 'No.' });
  res.json({ slip: lock.slipFor(req.session.token_hash) });
});

/* Step 1, the end of it: the second code. It needs the slip from the first
   PIN, or (on a phone) to come from the hold-and-swipe on the lock page. */
router.post('/unlock', lockedOwner, (req, res) => {
  if (!slow(req, res)) return;
  const b = req.body || {};
  const came = b.hold === true || lock.spend(b.slip, req.session.token_hash);
  if (!came || !lock.checkPin('pin2', b.code)) {
    log(null, 'lockdown.refused', 'a wrong code on the lock page', req);
    return res.status(403).json({ error: 'That code is not right.' });
  }
  lock.letOwnerIn();
  log(null, 'lockdown.owner', 'the owner unlocked their own account; the rest of staff are still shut out', req);
  res.json({ ok: true });
});

/* Step 2: everybody gets their roles back. */
router.post('/release', A.requireOwner, (req, res) => {
  lock.end();
  log(req.user, 'lockdown.off', 'emergency staff lockout lifted: all staff have their roles back', req);
  res.json({ on: false });
});

/* New codes. Asks for the owner's own password. */
router.put('/pins', A.requireOwner, (req, res) => {
  const b = req.body || {};
  const sure = require('./students').helpers.ownPassword(req, b.password);
  if (!sure.ok) return res.status(sure.status).json({ error: sure.error, field: 'password' });
  for (const [key, label] of [['pin1', 'The first PIN'], ['pin2', 'The second code']]) {
    if (b[key] !== undefined && b[key] !== '' && !lock.valid(b[key])) return res.status(400).json({ error: `${label} has to be 4 to 12 digits.`, field: key });
  }
  const changed = ['pin1', 'pin2'].filter((key) => b[key]);
  if (!changed.length) return res.status(400).json({ error: 'Type at least one new code.', field: 'pin1' });
  for (const key of changed) lock.setPin(key, b[key]);
  log(req.user, 'lockdown.pins', `lockout ${changed.map((k) => (k === 'pin1' ? 'first PIN' : 'second code')).join(' and ')} changed`, req);
  res.json({ ok: true });
});

module.exports = router;
