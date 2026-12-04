// Starter data. Everything here is editable from the staff console once the
// server has run once -- these values only seed an empty database.
//
// A template is an ordered list of segments. Gaps between segments are shown
// to students as passing time, so passing is managed by moving start/end times
// (there is an "auto-space" tool in the editor for that).
//
// `wave` is the lunch wave a segment belongs to:
//   null -> everybody sees it
//   'A'  -> 1st lunch only, 'B' -> 2nd lunch only, 'C' -> 3rd lunch only
// Nothing below uses a wave -- lunch is not broken out as its own block, so
// every student sees the same day. Tag segments A/B/C in the editor to bring
// the three lunch waves back; the engine and the lunch picker turn themselves
// back on as soon as one template uses them.

const s = (name, short, kind, start, end, wave = null) =>
  ({ name, short, kind, start, end, wave });

/* Taken off the printed bell chart. Warning bell is 7:28 every day, which is
   the 7-minute heads-up setting rather than a block. */

// 45 minute classes, blocks 1 2 3 5 6 7 8 -- there is no block 4.
// Block 6 runs the whole 10:59-12:48 window the chart gives it; lunch happens
// somewhere inside that window rather than as a block of its own.
const PURPLE = [
  s('Block 1', '1', 'class', '07:35', '08:20'),
  s('Block 2', '2', 'class', '08:26', '09:11'),
  s('Block 3', '3', 'class', '09:17', '10:02'),
  s('Block 5', '5', 'class', '10:08', '10:53'),
  s('Block 6', '6', 'class', '10:59', '12:48'),
  s('Block 7', '7', 'class', '12:54', '13:39'),
  s('Block 8', '8', 'class', '13:45', '14:30'),
];

/* Red and Blue run identical times -- the chart calls them both "normal block
   days" and shares one column of times. Only the block numbers differ, so one
   builder covers both. The middle block holds the whole 10:49-12:55 lunch
   window, which is the 126 minutes the chart gives it end to end. */
const blockDay = (first, second, mid, last) => [
  s(`Block ${first}`, String(first), 'class', '07:35', '09:04'),
  s(`Block ${second}`, String(second), 'class', '09:10', '10:39'),
  s('Announcements', 'A', 'activity', '10:39', '10:43'),
  s(`Block ${mid}`, String(mid), 'class', '10:49', '12:55'),
  s(`Block ${last}`, String(last), 'class', '13:01', '14:30'),
];

/* A block day that also runs ACLAB. Not on the printed chart -- these are the
   times set from the staff console: the four blocks drop from 89 to 75 minutes
   to make room for a 56 minute ACLAB, and the middle block keeps the long
   lunch window. */
const blockDayWithAclab = (first, second, mid, last) => [
  s(`Block ${first}`, String(first), 'class', '07:35', '08:50'),
  s(`Block ${second}`, String(second), 'class', '08:56', '10:11'),
  s('ACLAB', 'S', 'aclab', '10:17', '11:13'),
  s(`Block ${mid}`, String(mid), 'class', '11:19', '13:09'),
  s(`Block ${last}`, String(last), 'class', '13:15', '14:30'),
];

// 82 minute classes, out at 12:30. Blocks 2, 8, 6 per the chart.
const EARLY_RELEASE = [
  s('Block 2', '2', 'class', '07:35', '08:57'),
  s('Block 8', '8', 'class', '09:03', '10:25'),
  s('Announcements', 'A', 'activity', '10:25', '10:27'),
  s('Block 6', '6', 'class', '10:33', '12:30'),
];

// 75 minute classes, out at 11:35.
const HALF_DAY = [
  s('Block 2', '2', 'class', '07:35', '08:50'),
  s('Block 8', '8', 'class', '08:56', '10:11'),
  s('Announcements', 'A', 'activity', '10:11', '10:14'),
  s('Block 6', '6', 'class', '10:20', '11:35'),
];

/* Not on the chart -- a starting point for a two-hour delay, built by pushing
   a Purple day back and shortening it. Check these before you use them. */
const LATE_START = [
  s('Block 1', '1', 'class', '09:35', '10:05'),
  s('Block 2', '2', 'class', '10:11', '10:41'),
  s('Block 3', '3', 'class', '10:47', '11:17'),
  s('Block 5', '5', 'class', '11:23', '11:53'),
  s('Block 6', '6', 'class', '11:59', '13:00'),
  s('Block 7', '7', 'class', '13:06', '13:48'),
  s('Block 8', '8', 'class', '13:54', '14:30'),
];

const TEMPLATES = [
  { key: 'purple', name: 'Purple Day',    subtitle: 'All day — 45 minute classes',   color: '#8b5cf6', sort: 1, segments: PURPLE },
  { key: 'red',    name: 'Red Day',       subtitle: 'Odd — blocks 1, 3, 5, 7 · no ACLAB', color: '#e0555b', sort: 2, segments: blockDay(1, 3, 5, 7) },
  { key: 'red-aclab', name: 'Red Day + ACLAB', subtitle: 'Odd — 1, 3, 5, 7 with ACLAB · check these times',
    color: '#c04a63', sort: 3, segments: blockDayWithAclab(1, 3, 5, 7) },
  { key: 'blue',   name: 'Blue Day',      subtitle: 'Even — blocks 2, 4, 6, 8 · no ACLAB', color: '#3b82f6', sort: 4, segments: blockDay(2, 4, 6, 8) },
  { key: 'blue-aclab', name: 'Blue Day + ACLAB', subtitle: 'Even — 2, 4, 6, 8 with ACLAB · check these times',
    color: '#2f6fb5', sort: 5, segments: blockDayWithAclab(2, 4, 6, 8) },
  { key: 'early',  name: 'Early Release', subtitle: 'Out at 12:30 — 82 minute classes', color: '#2fae7e', sort: 6, segments: EARLY_RELEASE },
  { key: 'half',   name: 'Half Day',      subtitle: 'Out at 11:35 — 75 minute classes',   color: '#5f8fa8', sort: 7, segments: HALF_DAY },
  { key: 'late',   name: 'Late Start',    subtitle: 'Two hour delay — check these times', color: '#e0a01f', sort: 8, segments: LATE_START },
];

// index 0 is Sunday, matching Date#getDay()
const DEFAULT_WEEK = ['none', 'purple', 'red', 'blue', 'red', 'blue', 'none'];

const DEFAULT_SETTINGS = {
  site_name: 'PSH Bell',
  school_name: 'PSH',
  tagline: 'Know exactly how long you have left.',
  week: DEFAULT_WEEK,
  heads_up_minutes: 7,   // "almost time for class"
  tardy_minutes: 1,      // "one minute until tardy"
  passing_minutes: 5,    // used by the auto-space tool
  support_blurb: 'Something wrong with the schedule, or a day marked incorrectly? Tell us and it gets fixed.',

  // Internal keys, kept from older databases; the staff screen shows them as
  // Open / Accounts only / Under construction.
  //   public        Open: anyone can watch the countdown, no account needed
  //   normal        Accounts only: a guest must sign in or make an account
  //   construction  everyone but staff gets the "back shortly" notice page
  site_mode: 'public',
  construction_note: 'The bell schedule is being updated. Check back shortly.',

  // The notice shown the very first time somebody opens the site on a device,
  // and re-readable any time from the Notice button in the top bar.
  notice_title: '',
  notice_body: '\u26a0\ufe0f IMPORTANT NOTICE: This is an independent, student-run project created for '
             + 'Parkway South High students. It is not an official countdown or scheduling page, and it is '
             + 'not hosted, approved, or maintained by Parkway South High School administrators.',
  notice_seconds: 5,

  // The shared document: the notice, the address of this site, and the password.
  // It is linked from the top bar, the notice AND the password page -- so the
  // password is one click from the front door. Clear the URL in Settings to
  // take it off the gate.
  doc_url: 'https://docs.google.com/document/d/1qXktYbzIaWWHlx0h5o0TLSTv4Ih6w_GjyOEWAql7IXI/edit?usp=sharing',
  doc_label: 'Info',

  // When the bell times, the calendar or the settings last changed.
  schedule_updated_at: null,

  // Wording the owner has changed. Only the overrides live here; the defaults
  // are in src/words.js.
  words: {},

  // The "About" choices on the support form. Staff add and remove these.
  ticket_categories: [
    { key: 'schedule', label: 'The schedule is wrong' },
    { key: 'bug', label: 'Something is broken' },
    { key: 'idea', label: 'An idea' },
    { key: 'update', label: 'Request an update' },
    { key: 'other', label: 'Something else' },
  ],

  // Whether the Announcements tab is in the top bar at all.
  announcements_tab: true,

  // What an applicant is asked on the Staff Apps page.
  app_questions: [
    'What grade are you in?',
    'Why do you want to help run the site?',
    'What would you fix or add first?',
  ],
  app_intro: 'Fill this in and send it. Staff read every application, and the answer shows up on this page.',
};


/* The staff ladder. Each role holds everything the one below it does, plus one
   step more -- so moving somebody up a rank only ever adds, and the
   description says what that step means in terms of trust. All of it is
   editable under Staff -> Roles; this is only the starting point. */
const ladder = [];
const rung = (key, name, rank, adds, description, system = 0) => {
  const below = ladder.length ? ladder[ladder.length - 1].permissions : [];
  ladder.push({ key, name, rank, system, description, permissions: [...below, ...adds] });
};
rung('trainee', 'Trainee', 10, ['staff.access', 'chat.use', 'chat.send', 'chat.history', 'chat.edit_own', 'chat.delete_own', 'chat.dm', 'chat.group', 'chat.attach', 'chat.react', 'chat.threads', 'chat.thread_create', 'chat.thread_send', 'chat.thread_own'], 'Accepted, being watched');
rung('junior-support', 'Junior Support', 20, ['tickets.view', 'chat.ping'], 'Can see what students write in');
rung('support', 'Support', 30, ['tickets.reply'], 'Speaks to students for the site');
rung('senior-support', 'Senior Support', 40, ['tickets.manage'], 'Can make a ticket disappear');
rung('calendar-helper', 'Calendar Helper', 45, ['calendar.edit'], 'Can change what day it is for everyone');
rung('scheduler', 'Schedule Keeper', 50, ['schedule.edit'], 'Can change every countdown in the school');
rung('moderator', 'Moderator', 60, ['chat.pin', 'chat.delete_any', 'chat.manage', 'chat.thread_private', 'chat.thread_invite', 'chat.thread_kick', 'chat.thread_rename', 'chat.thread_lock', 'chat.thread_delete', 'chat.thread_see_private', 'chat.ping_everyone', 'audit.view'], 'Runs the staff room');
rung('jr-admin', 'Jr. Admin', 75, ['apps.review', 'staff.manage', 'settings.edit'], 'Can manage staff and change how the site is set up');
rung('admin', 'Administrator', 80, ['site.mode'], 'Can take the site down or open it to anyone');
rung('head-admin', 'Head Administrator', 90, ['roles.manage', 'passwords.manage', 'announcements.manage', 'viewers.view'], 'Everything except your owner-only pages');

/* A starting color for each role. Mid-tones, far enough apart to tell at a
   glance; the page lightens or darkens each one for the theme it is shown in,
   so a name in its role color is always readable. */
const ROLE_COLORS = {
  owner: '#8b1a1a', 'head-admin': '#e0555b', admin: '#e67e22', 'jr-admin': '#f87171',
  moderator: '#8b5cf6', scheduler: '#3b82f6', 'calendar-helper': '#22a6c9',
  'senior-support': '#2fae7e', support: '#45b36b', 'junior-support': '#8bbf3f',
  trainee: '#9aa3b5', applicant: '#7c8496',
};

const DEFAULT_ROLES = [
  {
    key: 'owner', name: 'Owner', rank: 100, system: 1,
    description: 'Full control, including the owner-only pages. Cannot be edited or removed.',
    permissions: ['*'],
  },
  ...ladder.slice().reverse(),
  {
    key: 'applicant', name: 'Applicant', rank: 5, system: 1,
    description: 'None yet',
    permissions: ['apps.access'],
  },
  {
    key: 'member', name: 'Student', rank: 0, system: 1,
    description: 'What the student password gets: the countdown, the schedule, and the support form.',
    permissions: [],
  },
];

/* The shared passwords the site starts with. These are only ever read on a
   brand new database -- after that they live in the password_history table and
   are changed from Staff -> Passwords. Rotate them there, not here. */
const STARTING_PASSWORDS = {
  student: 'x7+oBt}vhg@Wo]kqdBxH',
  admin: null,   // generated on first run so it is never blank
  owner: '@A-)c0U@Y#W!_i~m68aM',
};

/* The shared "role passwords": one password anybody with that role types.
   Only students and applicants have one. Everybody on staff -- the owner
   included -- signs in with the password on their own staff ID. (There used to
   be shared admin and owner passwords; they were retired on 2026-11-13.) */
const ACCESS_LEVELS = ['applicant', 'student'];

module.exports = { TEMPLATES, DEFAULT_SETTINGS, DEFAULT_ROLES, ROLE_COLORS, LADDER: ladder, DEFAULT_WEEK, STARTING_PASSWORDS, ACCESS_LEVELS };
