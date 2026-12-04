/* Every piece of wording a visitor reads that the owner is allowed to change.

   The text here is the default. An override typed into Staff -> Wording is
   kept in the `words` setting and laid over the top, so removing an override
   brings the default back. {name}, {when} and friends are filled in by the
   page -- leave them in, or that part of the sentence goes missing. */

const WORDS = [
  // group, key, default, note
  ['Top bar', 'nav.countdown', 'Countdown'],
  ['Top bar', 'nav.schedule', 'Schedule'],
  ['Top bar', 'nav.calendar', 'Calendar'],
  ['Top bar', 'nav.notice', 'Notice'],
  ['Top bar', 'nav.announcements', 'Announcements'],
  ['Top bar', 'nav.apps', 'Staff Apps'],
  ['Top bar', 'nav.mystuff', 'My Stuff'],
  ['Top bar', 'nav.staff', 'Staff'],
  ['Top bar', 'nav.support', 'Support'],
  ['Top bar', 'nav.logout', 'Log out'],
  ['Top bar', 'nav.enter', 'Enter password'],

  ['Password page', 'gate.placeholder', 'password'],
  ['Password page', 'gate.enter', 'Enter'],
  ['Password page', 'gate.checking', 'Checking…'],
  ['Password page', 'gate.keep', 'Keep me in on this device'],
  ['Password page', 'gate.show', 'Show password'],
  ['Password page', 'gate.hide', 'Hide password'],
  ['Password page', 'gate.wrong', 'That password is not right.'],
  ['Password page', 'gate.off', 'That account has been switched off.'],

  ['Countdown', 'count.now', 'Now'],
  ['Countdown', 'count.lunch', 'Lunch'],
  ['Countdown', 'count.advisory', 'Advisory'],
  ['Countdown', 'count.passing', 'Passing'],
  ['Countdown', 'count.getTo', 'Get to {name}'],
  ['Countdown', 'count.nextClass', 'next class'],
  ['Countdown', 'count.firstBell', 'First bell'],
  ['Countdown', 'count.beforeSchool', 'Before school'],
  ['Countdown', 'count.schoolOut', 'School is out'],
  ['Countdown', 'count.noSchool', 'No school today'],
  ['Countdown', 'count.back', 'Back {when}'],
  ['Countdown', 'count.nothing', 'Nothing on the calendar'],
  ['Countdown', 'count.nothingSub', 'no upcoming school days are set'],
  ['Countdown', 'count.lastBlock', 'last block of the day'],
  ['Countdown', 'count.predicted', 'predicted — not confirmed'],
  ['Countdown', 'count.ends', 'Ends'],
  ['Countdown', 'count.next', 'Next'],
  ['Countdown', 'count.bell', 'Bell'],
  ['Countdown', 'count.starts', 'Starts'],
  ['Countdown', 'count.out', 'Out at'],
  ['Countdown', 'count.dayType', 'Day'],
  ['Countdown', 'lunch.now', 'Lunch now'],
  ['Countdown', 'lunch.next', 'Next lunch'],
  ['Countdown', 'lunch.left', 'left'],
  ['Countdown', 'lunch.in', 'in'],
  ['Schedule and calendar', 'sched.lunchTimes', 'Lunch times'],
  ['Countdown', 'count.soundOn', 'Sound on'],
  ['Countdown', 'count.soundOff', 'Sound off'],
  ['Countdown', 'count.fullScreen', 'Full screen'],
  ['Countdown', 'bell.headsUp', 'Almost time for class'],
  ['Countdown', 'bell.over', '{name} is over'],
  ['Countdown', 'bell.dismiss', 'Dismiss'],

  ['Schedule and calendar', 'sched.today', 'Today'],
  ['Schedule and calendar', 'sched.noSchoolToday', 'No school today'],
  ['Schedule and calendar', 'sched.noSchool', 'No school'],
  ['Schedule and calendar', 'sched.predicted', 'Predicted'],
  ['Schedule and calendar', 'sched.confirmed', 'Confirmed'],
  ['Schedule and calendar', 'sched.lunch', 'Your lunch'],
  ['Schedule and calendar', 'sched.week', 'The week'],
  ['Schedule and calendar', 'sched.types', 'Day types'],
  ['Schedule and calendar', 'cal.title', 'Calendar'],
  ['Schedule and calendar', 'cal.todayPredicted', 'Today is predicted'],
  ['Schedule and calendar', 'cal.todayConfirmed', 'Today is confirmed'],

  ['Support', 'support.listTitle', 'Your tickets'],
  ['Support', 'support.new', 'New ticket'],
  ['Support', 'support.previous', 'Previous tickets'],
  ['Support', 'support.newTitle', 'New ticket'],
  ['Support', 'support.name', 'Your name (optional)'],
  ['Support', 'support.namePlaceholder', 'So staff know who wrote in'],
  ['Support', 'support.email', 'Your email (optional)'],
  ['Support', 'support.subject', 'Subject'],
  ['Support', 'support.about', 'About'],
  ['Support', 'support.body', 'What is going on?'],
  ['Support', 'support.bodyPlaceholder', 'The more you tell us, the faster it gets fixed.'],
  ['Support', 'support.send', 'Send it'],
  ['Support', 'support.afterSend', 'It lands with staff straight away. Their answer comes back here, on this browser.'],
  ['Support', 'support.replyPlaceholder', 'Write a message…'],
  ['Support', 'support.sendReply', 'Send'],
  ['Support', 'support.none', 'No tickets yet. Press New ticket to write to the staff.'],
  ['Support', 'support.closedNote', 'Staff closed this ticket. Open a new one if you need anything else.'],
  ['Support', 'support.open', 'Open'],
  ['Support', 'support.answered', 'Answered'],
  ['Support', 'support.closed', 'Closed'],

  ['Announcements', 'ann.title', 'Announcements'],
  ['Announcements', 'ann.blurb', 'News from the people who run this site.'],
  ['Announcements', 'ann.empty', 'No announcements right now.'],
  ['Announcements', 'ann.new', 'New'],

  ['Staff Apps', 'apps.title', 'Staff application'],
  ['Staff Apps', 'apps.send', 'Send application'],
  ['Staff Apps', 'apps.update', 'Save changes'],
  ['Staff Apps', 'apps.none', 'You have not sent an application yet.'],
  ['Staff Apps', 'apps.submitted', 'Sent — waiting for staff to read it'],
  ['Staff Apps', 'apps.reviewing', 'Being reviewed'],
  ['Staff Apps', 'apps.accepted', 'Accepted'],
  ['Staff Apps', 'apps.declined', 'Not this time'],
];

const CATALOG = WORDS.map(([group, key, text]) => ({ group, key, text }));
const DEFAULTS = Object.fromEntries(CATALOG.map((w) => [w.key, w.text]));

/* Defaults with the owner's overrides on top. Unknown keys are dropped, so a
   word removed from this file cannot linger in the setting. */
function mergedWords(overrides) {
  const out = { ...DEFAULTS };
  if (overrides && typeof overrides === 'object') {
    for (const [key, value] of Object.entries(overrides)) {
      if (key in DEFAULTS && typeof value === 'string' && value.trim()) out[key] = value;
    }
  }
  return out;
}

module.exports = { CATALOG, DEFAULTS, mergedWords };
