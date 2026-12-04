# PSH Bell

A full-screen countdown clock for the school day, plus the back office that
keeps it correct.

Runs on **http://localhost:9243**.

```bash
npm install
npm start
```

---

## Getting in

The front page asks for **one password and nothing else** — no username. Which
password you type is what decides what you get:

| Password | You get |
|---|---|
| student | The countdown, the schedule, the calendar, announcements, support. |
| applicant | All of that, plus the **Staff Apps** tab and its application form. |
| a staff ID's own password | In as that person, with whatever their role allows. |

Only two roles have a shared **role password**: Student and Applicant. Everybody
on staff — the owner included — signs in with the password on their own staff
ID. There is no shared admin or owner password.

No password is ever shown without being asked for. In the console each one is
dots until you press **Show** (Copy works without revealing it), and the
terminal prints none at start-up. If the owner's password is ever lost, start
the server once with

    node server.js --show-passwords

which prints the two role passwords and the owner staff ID's password.
Everything else is under **Staff → Staff IDs**.

There is no sign-up, no `/login`, and no `/account` — those URLs all redirect to
the password page.

A `?next=` on the password page is only followed if it stays on this site.
Pages are sent with `Cache-Control: no-store`, because the same address serves
the password page before you sign in and the countdown after; a stored copy is
what used to bounce people back to the password page until they reloaded.

**Nobody has to reload.** Every open page checks in every 25 seconds, and the
answer says whether anything changed. If the site was updated, your role or its
permissions changed, or the wording or tabs changed, the page reloads itself —
waiting until you are not typing and no dialog is open. If the schedule or the
calendar changed, the page redraws in place. A new announcement moves the
number on the tab.

Every script and stylesheet link is stamped with a hash of the file
(`/js/common.js?v=3f9a1c20be`). Cloudflare keeps its own copy of each asset for
hours and refreshes them one at a time, so after an update people were handed a
mix of old and new scripts until they reloaded. A changed file is now a new
address, so everybody gets the whole new set on their next page load.

### The notice

The first time somebody opens the site on a device, a panel takes over the
screen with the project's disclaimer on it. Its Continue button counts down and
will not work until it reaches zero. Once they click it, that browser never sees
it again — until its site data is cleared, or somebody uses a different browser.

It stays re-readable: **Notice** in the top bar reopens the same panel on any
page, with no wait and a Close button.

Wording and the number of seconds are under **Staff → Settings → First-visit
notice**, which also has a Preview button so you can see a change before saving.

### The shared document

The Google Doc — the one with the notice, the address of this site, and the
password in it — is linked from three places: under the Continue button on the
notice, under the Enter button on the password page, and as the last button in
the top bar. Set it at **Staff → Settings → The site**, along with what the
button says.

Worth knowing: because the link is on the password page, the password is one
click from the front door for anybody who has the site's address. If you would
rather it only be reachable from inside, take the URL out and it disappears from
the gate and the notice while staying in the top bar.

---

## Site modes

**Staff → Site mode**, three settings:

- **Normal** — the front page asks for a password.
- **Public viewer** — anybody can watch the countdown and the schedule with no
  password at all. The staff console still needs one.
- **Under construction** — students get a "back shortly" page with a message you
  write. Anyone who can open the staff console still sees the real site, so you
  can work on the schedule while it is up. The page lets itself back in on its
  own once you switch the mode back.

---

## The countdown

The whole screen is the status. It starts green and warms up as the clock runs
down:

| | Screen |
|---|---|
| Plenty of time | green |
| 10 minutes left | orange |
| 5 minutes left | deeper orange |
| 1 minute left | red |
| Passing period | orange, going red for the last minute |
| Out of school | green |

The clock sheds units as they run out, so the biggest thing on the wall is
always the number that actually matters:

```
2d 16:35:00   →   19:35:00   →   35:00   →   47
```

Bare seconds get the largest type of all; the longer shapes step down so they
still fit on one line at any width. The last minute gives the numbers a slow
pulse so it reads from the back of a room. There is a **Full screen** button in
the footer for projecting it.

The top bar carries the school name, Countdown and Schedule, the live clock down
to the second, today's date, and when the schedule was last saved — that stamp
updates the moment somebody hits save in the console.

---

## How the schedule is put together

There are two moving parts, and they are deliberately separate.

**Day types** (`/staff` → Bell times) are the actual bell times. A day type is an
ordered list of blocks. You do not enter passing periods: any gap between two
blocks *is* the passing period, and the countdown labels it that way.

**The calendar** (`/staff` → Calendar) says which day type each date uses, and a
date is one of exactly two things:

- **Set** — somebody put it there by hand. Shown in full color with a dot in
  the corner. This is treated as certain.
- **Predicted** — nobody set it, so it falls back to the weekly pattern in
  Settings. Shown dimmed, with a hollow swatch and the word *predicted*, and a
  note at the bottom of every calendar saying it is a guess that can be wrong.

Nothing in the app is allowed to blur those two together. The schedule page
badges today as Confirmed or Predicted, the week list gives predicted days a `?`
instead of a date, and the countdown itself adds "predicted — not confirmed" to
its own subtitle.

Students see the calendar too — read-only, at the bottom of `/schedule`.

### Three lunches out of one day type

Every block has a **Who sees it** setting: *Everyone*, or one of the three lunch
waves. A student picks their lunch on the Schedule page, and only sees blocks
marked *Everyone* plus blocks marked with their own wave. The pick is kept in
that browser — the passwords are shared, so there is no account to save it
against — and the countdown follows it straight away, even in another open tab. That is how a single
Purple Day covers all three lunches without three near-identical day types.

The Purple Day that ships with the app is built exactly this way:

| | 1st lunch | 2nd lunch | 3rd lunch |
|---|---|---|---|
| after 5th | **Lunch**, then Period 6 | Period 6 first half, **Lunch**, Period 6 second half | Period 6, then **Lunch** |

Blocks 1, 2, 3, ACLAB, 5, 7 and 8 are marked *Everyone*, so all three waves
share them. Red and Blue days use the same trick around their third block.

### Lunch timers

Separately from the wave system above, each day type can carry a list of
**lunches** — a name and a start and end time each — set under **Staff →
Lunches**. A lunch is not a block: it sits inside a class block. The big
countdown stays on the class, and while a lunch is on, the countdown page shows
a small timer of its own underneath saying which lunch it is and how long is
left. From 20 minutes before a lunch it counts down to it instead. The Schedule
page lists the day's lunch times in the side rail. Lunches may overlap each
other, and "Use the same lunches on" copies one day type's list to others.

### The day types

Typed in from the printed bell chart. Warning bell is 7:28 every day, which is
the 7-minute heads-up setting rather than a block of its own.

| Day type | Blocks | Classes | Out at |
|---|---|---|---|
| Purple Day | 1, 2, 3, 5, 6, 7, 8 — no block 4 | 45 min | 2:30 |
| Red Day | 1, 3, 5, 7 — no ACLAB | 89 min (5th is 97 / 91 / 96 by lunch) | 2:30 |
| Blue Day | 2, 4, 6, 8 — no ACLAB | 89 min (6th is 97 / 91 / 96 by lunch) | 2:30 |
| Red Day + ACLAB | 1, 3, 5, 7 with a 30 min ACLAB | 80 min — **not on the chart, check these** | 2:30 |
| Early Release | 2, 8, 6 | 82 min | 12:30 |
| Half Day | 2, 8, 6 | 75 min, no lunch served | 11:35 |
| Late Start | 1, 2, 3, 5, 6, 7, 8 | **not on the chart — check these** | 2:30 |

Red and Blue run identical times; only the block numbers differ, which is why
one builder in `schedule-defaults.js` produces both.

On a Purple day the long middle stretch holds block 6, lunch and ACLAB in a
different order for each wave:

| | 1st lunch | 2nd lunch | 3rd lunch |
|---|---|---|---|
| 10:53 → 12:48 | Lunch, Block 6, ACLAB | ACLAB, Lunch, Block 6 | Block 6, ACLAB, Lunch |

On block days the long block is split around lunch instead, which is where the
chart's 97 / 91 / 96 minute figures come from.

Two tools in that editor save most of the typing:

- **Set passing time…** chains every *Everyone* block end to end with the same
  gap between them, keeping each block's length. Wave blocks are left alone.
- **Move whole day…** shifts every time by N minutes. A Late Start is a normal
  day plus 120.

The right-hand panel shows the finished day exactly as each of the three lunch
waves will see it, before you save.

---

## Bells

Three warnings, all worked out from the bell times rather than stored anywhere:

| | when | default |
|---|---|---|
| Heads-up | before the **first class of the day** | 7 minutes |
| Tardy warning | before **every** class | 1 minute |
| End of period | when a class lets out | — |

Each shows a banner across the top of the countdown page and plays a short
chime, which students can switch off. The two intervals are in Settings.

---

## Staff IDs

**The page.** On a computer the people are a list down the left (picture, name,
roles, a dot when they are on the site, with a search box), and whoever is
picked shows on the right: their picture and roles, the password on a line of
its own with Show / Copy / New, their details, and Edit, Switch off and
Delete. On a phone the list is the whole screen and a person opens on a screen
of their own. The two role passwords are under the list either way.

**Staff → Staff IDs.** One per person: a name, an email (optional), a role, and
a **password the server generates** — 50 characters, never chosen by the
person. They type it on the front page and come in as themselves. The two
role passwords are on the same page, underneath.

- The password is shown when the ID is created and any time after from the
  list (Show / Copy). **New password** re-rolls it and signs them out.
- **Switch off** pauses an ID and signs it out everywhere; **Delete** removes it.
- The roles on the ID decide everything they can open — tick as many as they
  should have. Changing a role's permissions, or giving or taking a role,
  applies immediately — nobody has to sign in again.
- You can only see, change or read the password of an ID whose role ranks
  **below** your own.
- A **locked** ID — the owner's own, role Owner — cannot be edited, switched
  off or deleted by anybody. An owner can view its password and give it a new
  one; nobody else can see it at all. Owner IDs cannot be created from the
  console. A brand-new site makes one called "Owner" on first start.
  The one exception: its holder can change the name and email on it from
  **My Staff ID → Change name**. A fresh install names it "Owner" until then.
- **Staff → My profile** shows whoever is signed in on a staff ID their own
  details and password, with a button to regenerate it.

**A staff ID is also a profile.** On My profile each person sets their own
**picture** (PNG, JPEG, GIF or WebP; cropped to a square and shrunk before it
is sent), a one-line **status**, and an **about me**. Names stay with whoever
manages the ID. The picture shows in chat, in the Staff IDs list and in the
top bar; clicking a name or picture in chat opens that person's profile card.
Pictures are kept in `data/uploads/avatars/` and only staff can fetch them.
Whoever manages a staff ID can clear its picture, status and about-me
(`DELETE /api/admin/staff/:id/profile`).

**The top-right corner.** Anybody in on a staff ID gets their picture and name
there instead of a Log out button. It opens a menu: My profile, Staff console,
Staff chat, Support, switch theme, Log out. Students keep the plain button.

Like the shared passwords these are stored as typed, so whoever manages staff
can read one out. `data/bell.db` is the file to guard.

## Staff chat

**Staff → Chat.** Chats down the left, the conversation on the right.

- `#` chats are open to everyone whose role has *Use the staff chat*.
- `+` chats are private: only the **people and roles added to them**. Open
  **Members and settings** on a chat to add and remove staff from it. Anybody
  who can manage chats sees all of them. **New chat** makes one.
- **Pings.** Type `@` and pick a person, a role, or `@everyone`. The people
  pinged get a red `@` badge on that chat and the message is highlighted for
  them. Pinging people and roles needs *Ping people and roles*; `@everyone`
  needs *Ping @everyone*. Without the permission the text is left as typed and
  notifies nobody.
- **Links to chats.** Type `#` and pick a chat; it becomes a link that jumps
  there. Only chats the writer can see are linked.
- Unread counts show next to each chat, on the Chat tab, and on Staff in the
  top bar. You can delete your own messages; chat managers can delete anyone's.

Messages are polled every three seconds. Students never see any of it.

**How it looks.** Each person's first line has a round badge with their
initials in their role color, then their name, role and the time; lines they
send within five minutes tuck in underneath without repeating the name. A
**New** line marks where you had read up to. The newest 80 messages load
first, with **Load older messages** at the top. While you are scrolled up, a
**Jump to latest** button shows how many new ones arrived. "Name is typing…"
appears under the messages.

**On each message** (point at it; on a phone, tap it) a small bar floats over
it:

- 👍 ❤️ 😂 and **React** put an emoji on it; click a reaction to add yours or
  take it off, hover to see who reacted.
- **Reply** quotes the message above yours; clicking the quote jumps to it.
- **Edit** changes your own message, marks it "(edited)" and works its pings
  out again. Nobody can edit another person's message.
- **Pin / Unpin** (roles with "Pin messages") keeps a message under **Pinned** at
  the top of the chat, up to 50 per chat.
- **Copy** copies the text. **Delete** removes your own, or anybody's if you
  manage chats.

**The message bar** is one row: a **+** on the left attaches files, the text
goes in the middle with the emoji button at its end, and the arrow sends.
The **+** opens a list that fits the device. On a computer: Upload a file,
Upload a picture, Paste from clipboard, Ping a person or role, Link another
chat, Formatting help, as a small menu beside the button. On a phone: Take a
photo, Photo library, Choose a file and the same three extras, as a sheet
rising from the bottom.

**Permissions for one chat.** Chat settings → *Permissions for this chat*
(needs Manage chats). Like the channel permissions of a Discord server: add a
role or a person, and for each of nine things choose **Default** (their usual
permission), **Allow** or **Deny**, for this chat only:

See this chat · Send messages · Read older messages · Attach files · Add
reactions · Ping people and roles · Ping @everyone · Pin messages · Delete
other people's messages.

- What is set for a **person** wins over what is set for their roles.
- Between roles, an Allow on one of somebody's roles wins over a Deny on
  another.
- With nothing set, their usual permission applies.
- Deny *See this chat* hides an open chat from a role or person; Allow it lets
  them into a private chat without adding them as a member.
- Allow *Send messages* also lets them write in a read-only chat.
- The owner and anybody who manages chats are never affected, so a chat
  cannot be locked so that nobody can put it right.
- Direct messages and groups have no such settings.

Buttons a person is not allowed in a chat are not shown to them there, and the
message box is replaced by a note where they cannot write.

**Sent, delivered, read.** Under your own messages (the last of each run of
them) the chat says how far it has got:

- **Sent**: it is on the server.
- **Delivered**: the other person's device has been told about it. Their app
  has asked the chat for news since (it does that by itself while open), or
  the push for it reached their phone.
- **Read**: they have opened that chat since it was sent.

With one other person it is one word. In a chat or group with several people
it is a count ("Read by 2 of 3"), and clicking it names who has read it, who
has only received it, and who has not yet. It updates by itself within a few
seconds. Other people's messages carry no status. There is no way to hide
your own read status from the others.

**Files in the chat.** Any kind of file can be sent, up to 50 MB each (1 GB
for the whole chat). Pictures show in the page; videos (MP4, MOV, WebM) get a
player; sound gets a player; everything else is a download. Each file has a
Download button. What a file is gets decided by its first bytes, not its
name. Uploads are written to disk as they arrive rather than held in memory.

**What a chat notification says.** The header is the name of whoever wrote
it; the body is the message, with the group or #channel in front unless it
is a direct message. A person's own messages are not announced on their
other devices unless they switch that on from the chat's bell.

**When "Sent" never becomes "Delivered".** A notification can only reach a
closed app on a device that has pressed Allow for this site. Staff IDs → a
person → "Notification devices" lists the devices the site can reach for
them, and for each one when a notification last got through or why the last
one failed. Nothing listed means nothing reaches them until they open the
site. Settings → Check notifications has "Test it with the app shut": it
sends one 30 seconds later, so the app can be closed first. If that one
does not arrive, the phone is holding it back (on a Samsung: take the
browser out of Sleeping apps and set its battery use to Unrestricted).
Pushes are already sent as urgent with a one-day lifetime.

**Names follow the person.** A message shows its writer's name and top role as
they are now, not as they were when it was sent. Rename yourself, or have your
role changed, and every message you ever sent shows the new one: in the chat,
in replies that quote you, in who reacted, in the list of conversations and in
notifications. A chat that is already open picks it up within a few seconds.
Somebody whose staff ID has been deleted keeps the name their messages were
sent under.

**Direct messages and groups.** Under the list of chats is *Direct messages*.
**New message** starts a private conversation with one person; every message
in it notifies them, @ or not. **New group** starts one with several people;
there, only an @ notifies. Whoever started a group renames it and chooses who
is in it; anybody can leave. Direct messages and groups are seen only by the
people in them: not by chat managers and not by the owner.

**Chat permissions** now also include: Read older messages, Edit their own
messages, Delete their own messages, Send direct messages, Create group chats.
Existing roles were given these so nothing changed for anybody.

"Name is typing" shows three moving dots.

**Emoji.** The emoji button and React open a picker with every standard emoji
(about 1,850, in nine groups), a search box, and the ones you used last.

**Chat permissions.** Each is a tick on a role, under *Chat* in Staff → Roles:
See the staff chat, Send messages, Attach files, Add reactions, Ping people
and roles, Ping @everyone, Pin messages, Delete other people's messages,
Manage chats. A role with only "See" can read but not write. When these were
split up, roles that could use the chat were given Send, Attach and React, and
roles that could manage chats were given Pin and Delete, so nobody lost
anything. A chat can also be made **read-only** in its settings: everybody who
can see it reads it, only chat managers write in it.

`**bold**`, `*italic*`, `~~struck~~`, `` `code` `` and web addresses (which become
links) work in messages. Edits, reactions, pins and deletions reach everybody
else within three seconds.

**Files.** *Attach file* on the message box, or paste or drop files onto it:
up to 5 per message, 10 MB each, 500 MB for the whole chat. Pictures (PNG,
JPEG, GIF, WebP) show in the message; anything else is a download link. Files
are kept in `data/uploads/chat/` under random names, never in `public/`, and
are only handed to somebody who can see the chat they were sent in. Deleting a
message or a chat deletes its files. Only real pictures are ever shown in the
page; every other file, whatever it is called, comes back as a download.
*Emoji* opens a small picker.

## Staff Apps

Anybody who types the **applicant password** gets a **Staff Apps** tab in the
top bar with the application form — and nothing in the staff console. Because
that password is shared, the form asks for their name, and each application
belongs to the browser that sent it. (A staff ID given the Applicant role works
too; its application is filed under the ID.)

**Staff → Applications** lists what has come in: read the answers, mark it
reviewing, accept or decline, and leave a note. The applicant sees the decision
and the note on their Staff Apps page. Accepting does not make anyone staff;
create a staff ID for them under Staff IDs.

**Edit the form** on the same page is a form builder: each question is a
one-line text box, a paragraph box, choose-one circles, tick-any checkboxes or
a dropdown, with its own list of choices and a "has to be answered" switch.

## Permissions

**Staff → Permissions** (needs *Create and edit roles*) is the one place for
what every role and every person may do. The page is two short lists, roles
and people. Clicking a row opens a box with every permission sorted into
groups (General, Support, Schedule, Access, Team, Chat, Site), a search box at
the top, and a count per group.

- A **role's** box is ticks. "Tick all shown" and "Untick all shown" work on
  whatever the search is showing.
- A **person's** box has three choices per permission: follow their roles,
  **Give** it to them alone, or **Take away** from them alone. The list then
  says "2 given, 1 taken away" beside that person.
- Somebody who is not the owner can only give or take permissions they hold
  themselves, only for people ranked below them, and never for themselves.
  The owner's own permissions cannot be changed.

Staff → Roles is still where roles are created, colored and put in order.
A role's color can be picked, typed as a code (`#5b8def`), and saved under
"Your colors" (kept in that browser; right-click one to remove it).

## Signing in by scanning

**Staff → My profile → Sign-in barcode** is a barcode (the striped kind, Code
128) with its twenty numbers printed under it. It is hidden until **Show** is
pressed and hidden again whenever the page is reloaded.

- **Every Show makes a new barcode**, and the one before stops working.
- Tick **Keep the same barcode** to get the same one each time instead (for
  one you have printed). The tick is remembered in that browser.

To sign in with it:

1. On the phone, open the password page and press **Scan to sign in**, then
   hold the barcode inside the frame. The numbers under it can be typed in
   instead.
2. The phone says **Waiting for approval**.
3. On any device where that staff ID is already signed in, a box appears by
   itself: "A device wants to sign in as you", with **Approve** and **Deny**.
   It says what kind of device is asking (for example "an iPhone (Safari)")
   and never shows an address.
4. Approve signs the phone in; Deny, or no answer within three minutes, does
   not.

The barcode is not a password. Scanning it only asks, so a photo of it is
useless without somebody signed in pressing Approve. Every scan, approval and
denial is in Logs.

Drawing and reading the barcode is `public/js/barcode.js`, written for this
site. Android phones use their browser's own barcode reader; other phones use
the site's reader on the camera picture.

## Notifications

**Asking.** Whenever the site finds notifications are not on, in the browser or
in the installed app, it asks a few seconds in: **Allow** or **Don't allow**.
It looks when a page opens, each time the page or the app is brought back to
the front, and straight away when the permission is changed from outside (the
phone's settings, the browser's lock menu). It asks at most once every twelve
hours. Students are asked only if the Announcements tab is on.

- **Allow** brings up the browser's own permission question and turns them on.
- If notifications are **blocked** (in the browser's settings, or for the
  installed app in the phone's settings), the site cannot ask again by itself;
  it says so, and Allow shows the steps for that kind of device. Settings also
  shows the state: on, off, or blocked.
- If they are switched on from the phone's settings while the app is open, the
  question goes away by itself and they start working.
- On an **iPhone** that has not installed the site, notifications are not
  possible; it says so, and Allow starts the install.
- **Don't allow** is remembered and the site stops asking. Turning them off
  yourself counts as the same answer.

They can be switched on or off any time from Settings (the menu on a phone, the
profile menu or right-click on a computer).

**What you hear about.**

- **Everybody:** a new announcement.
- **Staff, from chat:** each chat has a **bell** at the top, and each person
  sets their own:
  - **All messages** (what a chat starts on): every message there.
  - **Only @pings:** only when you are named, a role you hold is named, or
    @everyone is used. In a direct message every message counts as a ping.
  - **Nothing:** that chat stays quiet, pings included.
- **Your own messages** are announced on your *other* devices (as "You in
  #chat"), so the phone knows what you sent from the computer. The device you
  sent it from is never told. The bell menu has a switch to turn this off.
- **Pinging yourself** (`@your own name`) always notifies all your devices.

**They arrive even when the site is shut.** A browser that has allowed
notifications is given a push address by its own push service (Google's for
Chrome, Samsung Internet, Edge and Brave on Android; Apple's for Safari and for
the installed app on an iPhone; Mozilla's for Firefox), and hands it to the
site. A ping or an announcement is then sent to that address, and the phone
shows it whether or not the site is open.

- The message is encrypted so that only that browser can read it, and signed
  with a key pair the site makes for itself on first use (kept in the
  database). All of that is `src/push.js`; no outside library is involved.
- The site only ever sends to those push services. An address pointing
  anywhere else is refused when it is offered.
- Signing out, or turning notifications off, removes that browser's address.
  Somebody who is signed out everywhere is not sent to. Deleting a staff ID
  removes theirs.
- A browser with no push support still gets notifications while the site is
  open, as before. The same notification is never shown twice.
- On an iPhone this works only in the installed app (Apple's rule), on iOS
  16.4 or later.
- The server has to be able to reach those push services over https. If the
  host blocks outgoing connections, notifications fall back to the open-page
  kind.

**Pinging from a phone.** Typing @ in the message box opens the list of people
and roles above it; tap one to put the ping in.

**Check notifications.** Settings → *Check notifications* (the menu on a phone,
the profile menu on a computer) tests every step between the site and a
notification appearing on the device you are holding, and says in words which
one fails:

1. this browser can show notifications at all;
2. **this device is signed in on a staff ID** (chat pings are sent to a
   person's staff ID; a device that is only looking at the public site, or is
   in on the student password, is only ever sent announcements);
3. notifications are allowed for this site;
4. the background helper (service worker) is running, and is a copy new enough
   to receive pushes;
5. a notification can be put up on this device (it shows "Test 1 of 2", then
   asks the phone whether it is really on display);
6. this device has a push address, and which company's service gave it;
7. the server can send a push to it (how the push service answered: accepted,
   refused and why, or could not be reached at all);
8. **the push reaches this device**: it waits up to 25 seconds for the
   background helper to say "Test 2 of 2" arrived and was put up. If Google
   accepted it and nothing arrives, the phone is holding it back, and the
   check lists the battery and background settings to change.

It ends by saying what does and does not set a notification off.

*Copy these results* puts the whole list on the clipboard. A push that fails
is also written to Logs (at most once every ten minutes per kind of failure).

## List updates

A tab in the top bar (**List updates**, at `/list-updates`) for staff to write
down updates they would like made to the site. It shows for any role with
**Use List updates** ticked (Staff → Roles, under *Team*); the owner always
has it.

- **Staff:** press **Add** for a new line (a name, a description and a Delete
  button). Add again for another. **Save** sends the whole list; it can be
  changed and saved again at any time. Up to 40 lines at once.
- **Owner:** the same page also has **To review**: every line from everybody,
  grouped under who wrote it, with a number beside the tab for how many are
  waiting. **Update** on a line means it is done, and it disappears from that
  person's list. Finished lines stay under *Marked as updated* (the last 60),
  where **Put back** returns one to its writer and **Delete** removes it.

Saving, marking and deleting are all in Logs.

## Right-click

Right-clicking anywhere on the site opens the site's own menu rather than the
browser's:

- on a **chat message**: Add reaction, Reply, Edit, Pin, Copy text, See
  profile, Delete (whichever of those you are allowed);
- on a **chat in the list**: Open, Chat settings;
- on **selected text**: Copy; on a **link**: Open, Open in a new tab, Copy
  link; on a **picture**: Open picture, Copy picture address;
- everywhere: Back, Forward, Reload, Copy page address, switch theme.

Text boxes keep the browser's own menu, because that is where Paste and the
spelling suggestions are. **Shift + right-click** always gives the browser's
menu.

## Announcements

**Staff → Announcements.** Post a message and it appears on `/announcements`,
newest first. Everyone gets a number next to the **Announcements** tab until
they open the page — each browser remembers the newest one it has seen.

- **Show / hide the tab** takes it out of the top bar without deleting anything.
- **Reset — clear them all** empties the page. The numbers go with it.

## Viewers

**Staff → Viewers** (permission: *See the viewers*).

- **Viewing right now** — every browser with the site open in the last minute.
  Each open page sends a small "still here" every 25 seconds.
- **Ever opened it** — one row per browser, identified by a random cookie.
  Counting starts when this version is first run.
- **Staff** — for each staff ID: whether they are on the site right now and on which page, when they were last
  seen, when they last signed in, and how many devices are signed in.

With the console switch off, Viewers shows no addresses and students are only
counted, never listed. With it on (`logip=yes`, see Logs), an owner also gets
the list of visitors with their IP addresses.

## Wording

**Staff → Wording** (owner only). Every label and sentence a visitor reads —
the tabs, the password page, the countdown, support, announcements, Staff Apps
— with a box next to each to rename it. Leave a box empty to keep the original.
The defaults live in `src/words.js`; only what you changed is stored.

## View as

**Staff → View as** (owner only). Look at the site as a student, as any role,
or as any one staff ID: which tabs they get, what the console shows them. A
strip along the bottom says who you are viewing as and has **Exit preview**.
While it is on the server refuses every change, so nothing can be sent or saved
in somebody else's name.

---

**Exit preview** ends the preview and loads the page again as yourself, from
whichever page you are on (including the staff console).

## Server

**Staff → Server** (owner only) restarts or stops the site itself.

- **Restart** ends the server and starts it again a second later. Everybody
  stays signed in. The Updates page offers the same button when an update asks
  for a restart.
- **Stop** takes the site offline until it is started again from the host's
  panel or console; nothing on the website can start it. It asks for the
  owner's own password.

Restarting works because `node server.js` now starts a small keeper process
(`src/supervisor.js`) which runs the real server as its child and starts a new
one when asked. The console still talks to the server itself. A server that was
started before this was added has to be restarted once by hand first. To run
without the keeper: `node server.js --worker` (the Restart button is then off).

## Updates

**Staff → Updates** (owner only). The code is written on one copy of the site
and visited on another (a host such as Wispbyte). This moves new code across
without uploading the whole site again.

1. **On the copy where the code is edited:** Updates → *Download update file*.
   You get one `.pshupdate` file holding every file that changed since the last
   update you confirmed (the first one holds everything).
2. **On the website:** Updates → press **Upload update** → choose the file → type
   your own password (the account you are signed in to). The site checks the file, sets the files it is about
   to replace aside in `data/updates/replaced/` (the last five updates are
   kept), and writes the new ones.
3. The page then says one of three things: **no restart needed** (only pages,
   scripts and styles changed), **restart the server**, or **run `npm install`,
   then restart**. A yellow box stays at the top of Updates until the restart
   has happened.
4. **Back on the editing copy:** press **Updated** next to that download. From
   then on it counts as installed and the next file only holds what came later.
   If you never press it, the next file simply includes those files again,
   which is harmless.

What an update can and cannot do:

- It never touches `data/` (the database, passwords, tickets, chat) or
  `node_modules/`. An update file that names anything there is refused whole.
- Every file carries a checksum; a damaged or edited file is refused.
- A server file with a syntax mistake is refused before anything is written,
  because it would stop the site from starting.
- Installing asks for the owner's own password again (the account they are
  signed in to), and every download, install and refusal is in Logs.
- A zip is not an update file. The very first copy on a new host still goes up
  as a zip (without `node_modules/`), followed by `npm install` in the host's
  console.

**When the website will not take the file.** Updates → *The website will not
take the update file?* → **Download the whole code as a zip**. Upload the zip
in the host's file manager into the folder the site is in (the one with
`server.js`), unarchive it there so it replaces the files, restart, then press
**Updated** on the editing copy. The zip holds the code only (no `data/`, no
`node_modules/`), so the database is not touched. This was needed once, on
2026-11-17: when staff IDs were replaced by accounts, installing still asked
for a staff ID's password, there were none left to match, and every update
was refused. The check now asks for the password of the account the owner is
signed in to (`ownPassword` in `src/routes/students.js`); an owner still
signed in the old way, with no account yet, is told to make one.

`node src/updates.js note "what changed"` adds a line that shows up beside the
next update on both copies. `node src/updates.js status` lists what is waiting.

## Logs

Two of them, and both say **what changed** — "tagline: “old” → “new”", "Block 2
08:26–09:11 → 08:30–09:15", "can now: Reply to support messages" — rather than
just that something did.

**Staff → Changes** is the ordinary one: the last 300 edits, available to any
role holding `audit.view`. No sign-ins.

**Staff → Logs** is owner only, and deliberately *not* a permission a role can
be given. It carries everything: every edit, every sign-in, every password that
was refused, and which role password or staff ID was used. Filter by kind, by
person or by day, search across all of it, turn on Live to watch it tick, and
click any line for the full entry.

**IP addresses.** Every log entry records the IP address it came from. The Logs
page does not show them unless the switch is on, and the switch is only in the
server's console, not in the website: type `logip=yes` into the running console
to show them and `logip=no` to hide them again. Neither prints anything nor
leaves a log entry; typing just `logip` says which way it is set. While on,
each log entry gains an IP address line when you click it (and search matches
addresses), and Viewers gains a **Visitors** list for the owner: every browser
that opened the site, the address it last came from, who it was last signed in
as, and whether it is here now. Even then every address is dots until you press **Show** next to it.
Addresses keep being recorded while the switch is off and
the choice survives restarts. Entries and visitors from before this was added
have no address.

---

## Passwords

All on **Staff → Staff IDs**.

- **Staff IDs** — one 50-character generated password per person.
- **Role passwords** — student and applicant, 20 characters each, with a
  **Generate** button. Changing one signs out everybody who was using the old
  one, and every retired student or applicant password is kept in the list
  underneath. The old shared admin and owner passwords are deleted, history
  and all.

These are stored **as typed, not hashed**. A password nobody can look up is no
use to the person who has to read it out. That is a deliberate trade: only the
right permission can see them, every change is written to the log, and the file
to guard is `data/bell.db`.

No two passwords — a role's or a staff ID's — can be the same.

---

**Wrong passwords.** A browser gets eight tries; after that it has to wait,
longer each time, up to fifteen minutes. That count belongs to the browser,
not to the internet address, because a whole school comes from one address:
one person's typos never hold anybody else up. (Until this was changed, eight
wrong passwords by anybody locked out everybody at school, right password or
not.) Separately, 400 wrong passwords from one address inside ten minutes
pauses that address for a minute, which only a program guessing would reach.
A space before or after a typed password is ignored. The limits on support
tickets (120 an hour per address, 5 per browser) and staff applications (60 an
hour per address) are sized for a school in the same way.

## Roles and permissions

A role is a name, a color and a set of permissions, and the roles sit in an
**order**, top to bottom, like the role list on a chat server.

- **Order, not numbers.** A role higher in the list outranks one lower down.
  Drag a role by its grip on **Staff → Roles** to move it (or use Move up /
  Move down). Owner is always the top and Student always the bottom; a new
  role starts at the bottom. The "rank" column below is only the starting
  order.
- **Several roles per person.** A staff ID can hold any number of roles. It
  can do everything *any* of them allows. The highest one is its **top role**,
  which decides who it outranks and what color its name is.
- **Color.** Each role has one. Names in the staff chat, the staff list and
  the viewers page take their top role's color. Whatever color is picked is
  lightened or darkened just enough to stay readable in each theme.

The roles form a ladder: each one holds everything the role beneath it does,
plus one step more.

| Rank | Role | Adds at this step | Trust it represents |
|---|---|---|---|
| 5 | Applicant | Staff Apps tab only (the applicant password) | None yet |
| 10 | Trainee | Open the console, use the staff chat | Accepted, being watched |
| 20 | Junior Support | Read tickets, ping people and roles | Can see what students write in |
| 30 | Support | Reply to tickets | Speaks to students for the site |
| 40 | Senior Support | Close, reopen and delete tickets, edit the About list | Can make a ticket disappear |
| 45 | Calendar Helper | Edit the calendar (not bell times) | Can change what day it is for everyone |
| 50 | Schedule Keeper | Edit bell times as well | Can change every countdown in the school |
| 60 | Moderator | Manage chats, ping @everyone, read the change log | Runs the staff room |
| 70 | Staff Manager | Review applications, manage staff IDs | Can see and reset passwords of everyone ranked below |
| 80 | Administrator | Change settings, switch the site mode | Can take the site down or open it to anyone |
| 90 | Head Administrator | Edit roles, role passwords, announcements, viewers | Everything except the owner-only pages |
| 100 | Owner | Logs, Wording, View as, Role ladder, Updates, Server | Fixed; the owner's locked staff ID |

Student (rank 0) is the student password and cannot hold staff permissions.

**Staff → Role ladder** (owner only) shows this table live: "adds at this step"
is worked out from the roles as they stand, and "trust it represents" is each
role's own description, so the page cannot drift from what the roles allow.

Tick and untick permissions at **Staff → Roles**; "Tick all" does a whole group.
A change applies to everyone with that role straight away.

The order stops anyone handing out power above their own level: you cannot
edit or move a role at or above your own top role, you cannot grant a
permission you do not hold yourself, and you can only give a staff ID roles
below yours. Deleting a role takes it off everyone who holds it; it is refused
only if it is somebody's one and only role.

Permissions: open the staff console · read / reply to / manage support tickets
· edit bell times · edit the calendar · change settings · manage roles · read
the change log · see and change the role passwords · switch the site mode ·
manage staff IDs · use the staff chat · ping people and roles · ping @everyone
· manage chats · see the Staff
Apps tab · review applications · post announcements · see who is on the site.

---

## Support

Anyone who is in writes to staff at `/support` with **New ticket**: your name,
an optional email, a subject, what it is about, and what is going on. From then
on the ticket is a chat — messages on both sides, refreshed every few seconds
without reloading. Closed tickets stay in the list under **Previous tickets**,
so everything they were told before is still there to read.

**Staff → Tickets** is the other end:

- **Reply** in the chat.
- **Staff note** — tick it and the message is only for staff. It is how you
  talk a ticket over without the student seeing; it is drawn with a dashed
  outline so it cannot be mistaken for a reply.
- **Close ticket** (or "Close after sending"). A closed ticket takes no more
  replies from the person who opened it until staff **Reopen** it.
- Priority, mark unread, delete.
- **Edit “About” choices** adds, renames, reorders and removes what the form
  offers under About. Tickets already filed under a removed choice keep it.

Nothing is emailed anywhere; it all stays on the site.

A thread belongs to the **browser** that opened it, through a cookie of its own
that carries no access rights — so it works the same with the student password,
a staff ID, or no password at all in public mode. Clear the cookies and that
browser loses its side of the thread, though staff keep it. That is why the
form offers an email.

---

## Tests

```bash
npm test
```

Two checks that need no browser, both written after the bug they would have
caught.

**`test/overlays.js`** — every overlay appended to `<body>` (the notice, modal
dialogs, toasts) still computes to `position: fixed` anchored at the top left,
on every page. `body.flood > *` once out-specified the notice and dropped it out
of the overlay into the page flow, so it rendered *below* the gate instead of
over it. jsdom applies the CSS cascade even though it lays nothing out, which is
enough to catch that.

**`test/mobile.js`** — every page declares a viewport; no multi-column grid is
written as an inline style in JS, because a media query cannot reach those; and
every fixed-width grid in the CSS collapses somewhere. Mark a deliberate
exception with `mobile-ok` in a comment inside the rule.

---

## On a phone

Every page works on a phone, and the site can be added to the home screen
(Share → Add to Home Screen on an iPhone, the ⋮ menu → Install on Android),
where it opens full-screen like an app.

- Two-pane pages become one column, and tapping something in a list scrolls
  what it opened into view.
- The staff console's section list becomes one strip that scrolls sideways and
  stays pinned under the top bar.
- Tables with actions (staff IDs, viewers, the role ladder) become cards, each
  value labelled.
- Dialogs rise from the bottom of the screen; buttons are at least 44px tall.
- Text boxes are 16px, the size below which an iPhone zooms the page when you
  tap one.
- In a chat, Return makes a new line and the Send button sends.
- The countdown scrolls if a short screen cannot fit everything, rather than
  clipping it.
- Dragging to reorder works with a mouse. On a touch screen use the buttons
  beside each item (Up / Down, Higher / Lower, Move up / Move down).

`npm test` checks that every page declares a viewport and that every
fixed-width grid collapses on a narrow screen.

**Installing it as an app.** The site meets what phone browsers look for before
they offer to install a site, so their own menus show it:

- **Chrome (Android):** ⋮ → *Install app* (or *Add to Home screen* → *Install*).
- **Samsung Internet:** ☰ → *Add page to* → *Home screen*, which installs it as
  an app.
- **Edge, Brave, Opera, Firefox (Android):** their menu → *Install* or *Add to
  Home screen*.
- **iPhone / iPad (Safari):** Share → *Add to Home Screen*. Apple gives no
  Install button to any site; this is their equivalent, and it opens
  full-screen with the site's icon.
- Inside the site: the menu drawer has **Install app**, and the first time a
  phone's browser says the site can be installed, the site offers it once on
  the page. Both open the browser's own install dialog.
- If a phone does not offer it: reload the page once, wait a few seconds, and
  look again. If it still does not, that browser has decided not to (it is
  already installed, or the browser is in a private mode).

What makes that work: `public/app.webmanifest` (name, colors, and PNG icons at
192 and 512 pixels, plus full-bleed versions for phones that cut icons to
their own shape), and `public/sw.js`, a service worker registered from every
page. The service worker keeps no copies of the site, so it can never show an
old version; the one thing it keeps is `public/offline.html`, a "No
connection" page shown when the phone is offline. The manifest and the
service worker are never held by a browser or by Cloudflare (a stale manifest
once hid a fix for hours), so a change to either shows at the next load. The icons are drawn by `node tools/make-icons.js`
from the same picture as `public/favicon.svg`; run it again if the icon
changes.

**Getting around on a phone.** Under 780px wide the site has a layout of its
own rather than the computer's made narrower. There is no row of links and no
bar of tabs.

- **Top bar.** A menu button, the site's name, and (for staff) your picture.
  Only the page under it scrolls, so nothing is ever behind it.
- **The drawer.** The menu button slides a panel in from the left: your
  picture and name at the top (it goes to My profile), then every page you can
  open with its badge, then **Settings** and **Log out** (or Enter password).
  A dot on the menu button means some page has something new. Tapping the
  dimmed page, or Escape, shuts it.
- **Settings** opens a sheet from the bottom: Notice, the document link,
  light/dark, notifications, Install as an app.
- **Staff** opens on a full-screen list of its sections, grouped, one row each
  with its badge, like a settings app. A row opens that section full-screen
  with one line above it: an arrow back to the list and the section's name.
  A link straight to a section (`/staff#logs`) still opens that section.
- **Staff chat** is three steps deep: the list of sections, the list of
  conversations, then one conversation full-screen with its own back arrow
  and the message bar at the bottom.
- **Conversations.** The list shows a tall row each: picture (or # for a
  chat), name, what was last said, when, and how many are unread. Each heading
  has a **+** on its right to start a chat, a message or a group.
- **Messages are rows.** Everybody's, yours included, start at the left with
  the picture, name and time, and the text runs the full width. Lines sent
  soon after by the same person tuck in under the first. Tap a message for
  its buttons.
- **Swiping.** Right goes back a step (out of a conversation, out of a staff
  section); with nowhere to go back to, it opens the drawer. Left on the
  drawer shuts it. Down on a sheet shuts it. Screens slide in from the side
  they come from.
- **Pull down to refresh.** Pulling down from the top of a page shows an arrow;
  pull until it turns over and let go to reload. It does not start while
  something under your finger is scrolled down, or inside a chat's messages.
- **Staff IDs.** A list of people (picture, name, roles, a dot when they are
  on the site) with a search box and a + to add somebody. Tapping a person
  opens their own screen: picture and roles, the password with Show / Copy /
  New, their details, and Edit, Switch off and Delete. Swiping right or the
  back line returns to the list. The role passwords are under the list.
- **My profile.** The picture is centred with its buttons under it, and the
  password and barcode buttons run the full width.
- **Bell times and Lunches.** One card per block: the name across the top with
  its remove button in the corner, the start and end times side by side under
  it, then tag, type and who sees it.
- **Everything else.** Tables become cards (the list of earlier role passwords
  included), rows of buttons stack or wrap, form boxes are tall enough to tap
  and use 16px text so the phone does not zoom in, and no box may be wider
  than the screen.

On a computer the links stay along the top and the staff sections down the
left. Whether those top links show icons, words or both is each browser's own
choice (profile menu, or right-click).

## Layout

```
server.js              pages, the CSRF origin check, the view-as guard, static files
src/
  db.js                schema, migrations, first-run seed, the log
  auth.js              sessions, who a password belongs to, throttles
  permissions.js       the permission list and the single can() check
  build.js             the change stamps that tell open pages to refresh
  presence.js          who is on the site now, and the visitor count
  words.js             every piece of wording the owner can change
  watch.js             who may see the countdown in each site mode
  schedule.js          segment validation, the config the browser runs on
  schedule-defaults.js the starter day types, roles and settings
  routes/auth.js       sign in, sign out, view as, the heartbeat
  routes/tickets.js    support tickets, both sides
  routes/chat.js       the staff chat
  routes/site.js       announcements and the Staff Apps form
  routes/admin.js      everything else in the staff console
public/
  js/common.js         helpers, wording lookup, storage, the heartbeat
  js/schedule.js       the schedule engine and the color ladder
  js/gate.js           the password door and the first-visit notice
  js/notice.js         the notice panel, shared by the gate and the top bar
  js/countdown.js      the full-screen countdown
  js/schedulepage.js   the schedule page
  js/chrome.js         the top bar, its counters, the view-as strip
  js/thread.js         the chat log and message box used by support and staff
  js/support.js        the support page
  js/announcements.js  the announcements page
  js/apps.js           the Staff Apps page
  js/staff-*.js        one file per group of staff sections (staff-lunch.js: lunches)
views/                 the html pages
test/                  the checks behind `npm test`
data/bell.db           sqlite; back this up, it is the whole site
                       -- it holds every password in the clear
```

The schedule engine runs in the browser on the local clock, so the countdown
ticks smoothly and keeps working if the network drops. The server only decides
*what* the schedule is, never *what time it is now*.

## Settings you may want

```bash
PORT=9243          # default
HOST=0.0.0.0       # default, so phones on the school wifi can reach it
BELL_DATA_DIR=...  # where bell.db lives, defaults to ./data
TRUST_PROXY=1      # default: one proxy (Cloudflare) in front. 0 if nothing is.
```

## Running it

    npm start        # node --max-old-space-size=384 server.js

That flag caps the JavaScript heap. It is not a cap on the whole process --
buffers and native memory (SQLite) live outside the heap -- so on the school
box the service runs inside a cgroup that the kernel actually enforces:

    systemd-run --user --unit=psh-bell \
      -p MemoryMax=512M -p MemoryHigh=448M -p Restart=on-failure \
      --working-directory=$PWD \
      node --max-old-space-size=384 server.js

    systemctl --user status psh-bell          # is it up
    systemctl --user show psh-bell -p MemoryCurrent
    journalctl --user -u psh-bell -f          # its log
    systemctl --user stop psh-bell

MemoryHigh throttles it at 448 MB, MemoryMax kills it at 512 MB, and
Restart=on-failure brings it straight back. Idle use is about 55 MB.

For it to keep running after you log out of the machine:

    loginctl enable-linger $USER

## Student accounts

A student can make an account on the Account page: a username and a password,
nothing else. It gives what the shared student password gives, plus their own
name for each block ("Algebra II" instead of "Block 1") on the countdown, the
schedule and the live notification, on every device they sign in on.

- The password is stored only as a scrypt hash. Nobody can read it, unlike
  the site's other passwords. Staff → Student accounts (needs "manage
  passwords") can give a new one, switch an account off, or delete it.
- An account can only be made by someone who can already see the site, so it
  is not a way round the password page. Signing in to one works from the
  password page ("Sign in with a student account").
- The owner can switch off new accounts on that staff page.

## Live countdown notification

Settings → "Live countdown in notifications" (per device, needs notifications
on). While school is on, one silent notification stays in the shade and is
rewritten each minute: the block, when it ends, minutes left, what is next.
`src/live.js` works it out with the same engine as the pages, on the school's
clock (setting `timezone`, default America/Chicago). A website cannot make a
true phone "live activity" or tick every second; this is the nearest thing.
iPhones make a sound for every push, so they are only told at each change of
block.

## One kind of login (replaces staff IDs with passwords)

Everybody signs in with an account: a username and a password they chose,
on the green sign-in page (also "Scan to sign in"). Staff are accounts that
were given roles: Staff → Staff → "Give an account roles". The roles,
profile and chat name live in a staff row linked to the account
(`students.staff_id`); taking the roles away leaves an ordinary account.
Sections further up that describe staff IDs with generated passwords are
from before this change.

- Staff ID passwords no longer sign anybody in. The one exception is the
  locked owner's, and only until the owner makes an account (top right →
  Make your account), which becomes the owner login.
- If the owner account is ever lost: make a new account on the site, then
  type `owner=username` in the server console.
- On the first start after this change, every staff ID except the owner's is
  removed. A copy of the database from just before is saved as
  `data/bell-before-accounts.db`; nothing is removed if that copy cannot be
  saved. Chat messages stay.
- Account passwords are scrypt hashes; nobody can read them. Staff → Accounts
  gives a new one.
- My profile is a popup from the name at the top right: picture, status,
  about (staff), username, password, sign-in barcode, classes.

### No shared passwords, one door

The student and applicant passwords are deleted (once, at the first start
after this change; anyone in on one is signed out). The sign-in page is at
`/signin` and is where every visitor lands: username, password, Sign in,
Scan to sign in, Sign up, and Continue as guest when the site mode is
public. With the site not public, an account is required to see anything,
and anyone may sign up. `/gate` only exists until the owner has made an
account; after that it leads to `/signin`. An account with no roles can
fill in the staff application (what the applicant password used to open).

### Forgot your login

Sign-up has three optional boxes, First name, Last name and Email, kept only
so an account can be found again. "Forgot your login?" on the sign-in page
offers three choices:

- **Username**: name and email must match exactly one ordinary account; its
  username is shown. Never for an account with roles.
- **Password** (also needs the username) and **Both**: nothing is shown or
  changed. The request appears under Staff → Accounts → Forgotten logins,
  saying whether it matches an account; staff check it is really that person
  and press New password. The site cannot send email, and a name plus a
  school email is something any classmate knows, so it is not enough to hand
  over an account by itself.

Tries are limited to five an hour per browser.

### Temporary passwords

Staff → Accounts → Reset password (on an account or on a forgotten-login
request) makes a temporary password: eight characters, good for five minutes
and one use. Typing it with the username does not sign anybody in; it is
used up on the spot and leads to a "Choose a new password" screen (twice).
Saving that sets the real password, signs out devices on the old one and
signs the person in. Until then the old password keeps working. The search
box on Accounts finds by username, first name, last name or email, and
"Make staff" on a row opens Give an account roles for it. The staff section
is called "Add and manage staff".


### Account permissions

Accounts opens for anyone holding one of: Reset account passwords
(`passwords.manage`), Rename accounts (`accounts.rename`), Switch accounts off
(`accounts.disable`), Delete accounts (`accounts.delete`). Each button on a
row needs its own permission; the owner has them all. An account with roles
can only be touched by someone ranked above it, and the owner's by nobody
else.

### Support tickets: who answers

A ticket is taken by one member of staff ("Take this ticket", needs the
reply permission). From then on only they answer it, plus anyone they bring
in ("Bring someone in": one person, everybody with a role, or everybody on
the site right now; only people who may reply to tickets) and the owner, who
can always answer. "Give it back" frees it. Everyone who may read tickets can
still read it. Each staff reply shows the writer's current name in their
color and a tag saying in what capacity they answer, to staff and to the
person who wrote in (see *The chain of roles* below for the tags).

Presence has three states: online (a tab of the site is in front of them),
idle (a tab is open but they are in another tab or window), offline (no tab
open). Tabs report every 25 seconds, and at once when they are hidden or
shown; a closed tab, or a device with no connection, counts as offline after about 30 seconds.

### Viewers, live changes

Viewers opens on one box: how many browsers have the site open now, with
online and idle, staff / students / guests, and today / this week / ever
beside it. Under it are three tabs of cards: Here now (every open browser:
picture, name in role color, online or idle, which page), Staff (each
person's status and last seen) and Everyone who has visited. The lists are
always there for anyone with the Viewers permission. IP addresses are added only for the owner while `logip=yes` is on
in the console, each behind a Show button; `logip=no` removes the addresses
and nothing else.

Open pages follow changes by themselves: every page checks in every 12
seconds, and when a role's name, color or order, a staff member's name or
picture, or who holds which role has changed, the page reloads itself
(not while someone is typing or has a box open). A ticket that is closed
leaves the Active list at once.

### Headings and name colors (the three zones)

`src/titles.js` decides the one heading a member of staff is listed under and
the color of their name, from all the roles they hold:

1. **Leadership** (Owner, Head Administrator, Administrator, Moderator): never
   combined; the highest one held wins over everything else.
2. **Operational** (Schedule Keeper, Calendar Helper, Senior Support, Support,
   Junior Support): with no leadership role, two or three of these combine
   into a heading and color of their own (Operations Lead, Senior Scheduler,
   Calendar & Support Helper ...). Of two Support tiers only the higher counts.
3. **Entry** (Trainee, Applicant): stand alone; any role above replaces them.

A role outside the table is used as it is when nothing above applies. The
role colors of the table are applied once to the existing roles; the
combined headings and their colors are fixed in that file.

The staff chat has a member list down its right side: people who are here,
under their heading, highest first, with a dot for online or idle, then
everybody else under Offline. Below 1240px wide it is a panel opened with the
person button in the chat's header.

### Forgotten login: the conversation, and the bell

After "forgot password" or "forgot both", the Request sent screen is a chat
with the staff. The person is not signed in: a secret returned with the
request (kept in that browser) is what lets them read and write it. Staff
open the same conversation from Staff → Accounts → Forgotten logins, ask
whatever they need to be sure who it is, and press Send code, which puts a
temporary password (five minutes, one use; with the username for "forgot
both") into the conversation. Staff messages reach the person only as
"Staff", never by name. "Back to sign in" ends it: what was said is written
to Logs (the temporary password is left out) and the request and its
messages are deleted. A request nobody finishes is ended the same way after
a day.

A bell beside the profile (staff only) shows how many things are waiting:
forgotten-login requests not opened or with unread messages, and unread
support tickets. It checks every four seconds and puts a short note on
screen when something new arrives.

### The owner's assistant

Staff → Assistant (owner only) is a Claude model (`claude-opus-5-5`, through
Anthropic's official `@anthropic-ai/sdk`) that answers questions about the
site. It has five read-only tools (`src/ai.js`): the server's status, who is
on the site, the site's numbers, the log, and this README searched by topic.
It cannot change anything.

It needs an Anthropic API key: `ANTHROPIC_API_KEY` in the environment, or one
pasted into the page, kept in `data/anthropic.key` (never sent back to the
browser, and never part of an update file). Each question costs money on that
key; there is a limit of 40 an hour. If the model's safety checks decline a
request, the API retries it on a fallback model by itself.

Sent to Anthropic: the owner's questions and what the tools return. Never
sent: passwords and codes, IP addresses, email addresses, students' names or
usernames, and anything written in tickets, chats or forgotten-login
conversations. Log entries about accounts are passed on by kind and time
only. The log records that a question was asked and how many tokens it used,
not its words. The conversation is kept on the page only.

The host must allow outgoing connections to api.anthropic.com. After an
update that adds this, run `npm install` once (the Updates page says so).

**The built-in assistant.** With no API key the Assistant page still works:
`src/assistant-local.js` answers by itself, with nothing leaving the server
and no cost. It is not a language model. It recognises the kind of question
from its words (the server, who is online, what happened, what needs
attention, the site's numbers, how to do something), runs the same read-only
lookups, and writes the answer from what they return; common how-tos are
written out by hand and anything else is looked up in this README. Pasting
an Anthropic key switches the page to the Claude model; removing it switches
back.

**Assistant: history and files.** Conversations are saved (`ai_chats`,
`ai_messages`) until the owner deletes them, one at a time or all at once.
Up to four files of 10 MB can be attached to a question; they are kept in
`data/uploads/ai/` and deleted with their chat. The built-in assistant says
what a file is (kind, size, a picture's dimensions, a text file's length and
first lines, whether JSON is valid, a CSV's rows and columns, what a site
update file contains). With a Claude key, pictures, PDFs and text files are
given to the model, which means they are sent to Anthropic.

**Assistant: editing, topics.** A question already asked can be edited: the
new wording is answered again and everything after it in that chat is
replaced. Each chat is given a topic by the site ("Server status", "Add a
member of staff", ...) that follows the latest question; renaming a chat
fixes its name until the name is cleared again. A new chat starts empty.

## The console's look, and the overview

`public/css/console.css` is loaded last on the staff page and is the finish
on top of the other three stylesheets: the two side columns (sections on the
left, members on the right) run edge to edge with the open section between
them and never wider than is comfortable to read; every panel has the same
depth; every section's heading is built by `Staff.header()` in
`public/js/staff.js` and has the same parts: where you are (Staff / People),
the section's picture and name, and the first sentence of its description,
with the rest under **More**. A section shows the grey shape of a page for
the moment it takes to load. `/` puts the cursor in "Find a section". The
browser tab is named after the open section. A phone keeps its own layout.

**Overview** is a live page: it asks `GET /api/admin/dashboard` every five
seconds while it is open, so nothing on it needs a reload.

- **Cards:** on the site now, visitors today, accounts, open tickets, staff.
  Each is only there for somebody whose roles open the section behind it, and
  a number that has just changed says so for a moment.
- **Needs you:** tickets nobody has taken, tickets with something new,
  forgotten-login requests, unread chat, new staff applications.
- **Last 14 days:** one bar a day of visitors, sign-ins, new accounts or
  tickets opened. Visitors are counted per day from the day this arrived
  (`daily_stats`, written by `src/presence.js`: a browser counts once on each
  of the school's days); the days before it are drawn empty, never as nought.
- **Latest changes:** the newest lines of the change log, for somebody who
  may read it.
- **Today:** the school day as a strip of its blocks with a mark at now.
- **Role hierarchy** and **Go to**.

## Accounts keep themselves current

Staff -> Accounts shows how many accounts there are beside its heading, and a
row of filters (All, Staff, Students, Switched off) each with its own number.
The page asks `GET /api/students/stamp` every three seconds: a short hash of
every account's name, username, email, roles, picture and whether it is
switched off, plus the forgotten-login requests. Only when the hash changes
is the list fetched again, so a new account, a rename or a role given
somewhere else appears within a few seconds without a reload, and what is
typed in the search box stays where it is.

## The chain of roles

Top to bottom the roles are: Owner, Head Administrator, Administrator,
Jr. Admin, Moderator, Schedule Keeper, Calendar Helper,
Senior Support, Support, Junior Support, Trainee, Applicant. The order is the
roles' own order (Staff -> Roles, or Role ladder for the owner); the overview
shows it as **Role hierarchy** with how many people hold each role.

Jr. Admin used to sit near the bottom because of how the two admin roles
were renamed long ago. A one-time step in `src/db.js` (`role_chain_fixed`)
moved it to directly under Administrator. Only the order was changed: no
role's permissions were touched. Administrator and Jr. Admin are told apart
by what the role is called before what its key says (`slotOf` in
`src/titles.js`), because on this site the role with the key `admin` is the
one called Jr. Admin.

For headings and name colors the leadership zone is now Owner, Head
Administrator, Administrator, Jr. Admin and Moderator, and the
highest one held (by the order of roles) is the heading.

**Tags on a support ticket.** Beside a staff name on a ticket is the capacity
they answer in, the highest of these they hold (`badgeOf` in
`src/titles.js`): Owner, Head Admin, Admin, Jr Admin, or Support for anybody
holding any Support role with whatever else. These five are drawn as small
lit words: Owner pure red, Head Admin a strong red with a dark red glow,
Admin red, Jr Admin light red, Support dark green (`.neon.g-*` in
`public/css/threads.css`, each color measured against its background).
Anybody holding none of them keeps their usual heading as a plain tag.

## What a password needs

When a password is chosen (signing up, after a temporary password, or
changing it) it needs 8 or more characters, a letter, a number and a special
character. The sign-up page shows nothing about this until somebody tries to
go on with a password that falls short; then the four needs appear as a
checklist in the red box, and each is ticked the moment it is typed. The
server checks the same four (`PASSWORD_RULES` in `src/routes/students.js`).
Passwords made before this rule keep working.

## Emergency staff lockout

Staff -> Accounts -> Advanced options -> **Lock All Staff** (owner only). From
that moment every member of staff, the owner included, is an ordinary account:
no staff console, no roles. Nothing is deleted; the roles are simply not
applied until the lockout is lifted (`src/lockdown.js`).

While it is on, the owner has one extra tab, a lock with no word on it
(`/lock`). The page shows a lock and no instructions:

- **With a keyboard:** hold Alt+Shift, type the first PIN, press Enter, let
  go. A box appears for the second code.
- **On a phone:** hold the lock for 15 seconds, swipe up, type the second code.

The second code unlocks the owner's own account. A warning with one button,
**Unlock All Staff**, then gives everybody their roles back; the same warning
and button are on the Dashboard until it is pressed.

The codes start as 1357 (first PIN) and 1550 (second code) and are changed
under Advanced options -> **Change Codes** (4 to 12 digits, asks for the
owner's password). They are stored scrambled. Ten tries are allowed in fifteen
minutes. If both are forgotten, type `lockout=off` in the server console.

## New code loads by itself

`src/autoreload.js`: the server watches its own files (`server.js`, `src/`,
`package.json`). When they change, because an update was installed or the code
was edited, it restarts itself within a few seconds; nobody presses Restart,
nobody is signed out, and no data is touched. Before it goes it checks the new
code: every file parses, every package is installed, and a second copy of the
new code, started on a spare port against a throwaway copy of the database
with every file loaded, answers a request. If any check fails the server keeps
running the code it has and prints why in the console (`[auto] ...`). It needs
the keeper process the site is normally started with; `BELL_NO_AUTORELOAD=1`
switches it off. A change to `package.json` that needs `npm install` still
needs that run by hand.

## Polls

Staff -> Polls (permission "Run polls"): a question, 2 to 10 answers, and when
voters see the results (after they vote, only when the poll closes, or never).
While a poll is open a **Polls** tab is in the top bar; everybody with an
account chooses one answer, once.

Pages show totals only, to everybody including the people running the poll.
Since 2026-11-20 each vote is also kept in the database (`poll_votes`: who,
which answer, when), and a deleted poll is marked deleted rather than removed
(`src/routes/polls.js`). Older votes from before that were never recorded:
`poll_counts` holds a count per answer, `poll_voted` holds a per-poll scramble
of the account (an HMAC with a secret only the server has) so nobody votes
twice, and nothing joins the two. A vote therefore cannot be changed; the
browser that cast it remembers which answer to mark as "Your answer". The log
records polls being made, closed and deleted, never a vote.

## Strikes

Staff Members -> a person -> **Strikes** -> **Give Strike** (needs "Add and
manage staff", and to outrank them). Each strike has a reason and records who
gave it and when. The third strike removes the person from staff: their roles
go and they are signed out; their account stays as an ordinary one. A strike
can be taken back. The owner cannot be given one. Strikes are in the log.

## My Planner

A **Planner** tab for anybody signed in to an account (`/planner`,
`src/routes/planner.js`). Each item has a name, a type (assignment, test,
quiz, project, other), an optional class, a due date and time, an optional
reminder and notes. **Start of class** / **End of class** fill in the time
from the bell schedule for that day, so it lines up with the countdown.
Items count down to their due time, are grouped by day, and turn red as
**Missing** once overdue; they can be ticked off (Done), edited and deleted.
A reminder is a notification to that account's devices at the chosen time,
sent once. Only the account that made an item can see it; staff cannot.

## Sections that were the owner's alone

Permissions has a **Sections** group: Open Role Ladder, Open System Logs, Open
Site Text, Open Assistant, Open Server, Open Updates. Ticking one puts that
section in a role's staff console. Nobody has them until the owner gives
them. Role Ladder opened this way is read-only unless the role can also edit
roles, and IP addresses in System Logs stay with the owner. View As stays the
owner's.

## Sign-up first

A first visit goes to the sign-in page, which opens on **Sign up** (a browser
that has signed in to an account before opens on Sign in). **Continue as
guest** is remembered in a cookie, so a guest stays a guest across refreshes.
The cookie's value is a version (now `2`): everybody who chose guest under an
older version sees the sign-up page once more after this update.

## Custom background

An account can put a picture of its own behind the countdown, or behind every
page: profile menu (top right) -> **Custom Background**, or Settings ->
Custom Background on a phone. Upload a picture (made smaller in the browser
first; up to 6 MB), choose **Countdown only** or **Every page**, and how much
it is darkened. On the countdown it is tinted with the countdown's own color
so that color still means what it did. It is kept on the account
(`students.bg`, files in `data/uploads/backgrounds/`), so it follows them to
every device; only that account is ever sent the picture.

Guests see the features that need an account with a lock on them (Planner in
the top bar, Background next to Sign up / Log in, Custom Background in
Settings); pressing one takes them to sign in and back.

## Chat moderation: mute

Somebody who manages chats can mute a member of staff they outrank: right-click
one of their messages, or them in the chat's members list -> **Mute…** -> 5
minutes, 1 hour, 6 hours, 1 day, 1 week, or until unmuted. Muted, they can
read everything but cannot write, react, send files, start polls or vote in
a chat's polls; the typing box says until when and why. **Unmute** is in the
same places; a timed mute ends by itself. The owner cannot be muted. Mutes are
in the log (`chat_mutes`, routes in `src/routes/chat.js`).

## Polls in a chat

The + in a chat's typing box -> **Create a Poll** (or a **Poll** button at the
top of the chat for a role that cannot attach files). The poll is a message in
the chat: answers are buttons until you vote, then bars with the totals.
Anybody who can see the chat can vote once; votes are anonymous, as with the
site's polls. Whoever started it, or somebody who manages chats, can close it.
A chat's polls never appear on the public Polls page.

## Flags

Staff chat messages are checked as they are sent or edited (`src/flags.js`):
spam (repeats, bursts, letter walls, piles of pings), bad language (with
number/dot spellings), being mean (insults aimed at someone), rage bait, and
arguments (two people going back and forth with something hostile in it).
The owner's messages are never checked. Roles may also get **Flag messages**
(right-click a message → Flag Message), **See flags** (Staff → Flags) and
**Handle flags** (close flags, choose what is checked, extra and allowed
words). Each flag keeps a copy of the words, so it still reads after the
message is deleted.

## Grades

`/grades` (tab **Grades**, for everybody): **Add Class**, tick the terms the
class is in (Term 1-4; a class can be in some and not others), and type a
percentage for each ticked term; it shows as a letter (A 90+, B 80+, C 70+,
D 60+, F). At the top: the GPA (A = 4 ... F = 0) of each term. **Save** keeps it;
**Discard** deletes every class and grade (after asking). Leaving with
unsaved changes asks first. An account's grades are kept on the account
(`src/routes/grades.js`), a guest's in the browser.

## Voice Chat

Staff → Voice Chat: calls with voice, video and screen sharing. **Start a
Call** needs a name, public or private, and voice or video before it lights
up. Permissions (group *Voice Chat*): Use voice chat, Start calls, Start
private calls, Talk in calls, Use video, Share their screen, Invite people,
Moderate calls, See and join every call (the owner has all; anybody joining
is listed in the call). Whoever starts a call is its host: per person they
can mute / let talk, turn off a camera or screen share, make or remove hosts,
and remove someone (enforced by the server); **Call Settings** sets name,
public/private, video and screen sharing allowed, who can invite, mute on
join, lock, and size; **End for All** ends it.

Two layouts: on a computer the call sits in the console (grid, people list,
control bar); on a phone it takes the whole screen with round buttons (Mute,
Video, Flip camera, Speaker, More, Leave) and can be put away while it keeps
going. Devices (microphone, camera, speaker/headphones where the browser
allows choosing the output), full screen for the call and for one person's
video, click a tile to make it big. Phones choose loudspeaker / earpiece /
Bluetooth themselves in most browsers; screen sharing needs a computer.
Sound and video go browser to browser (WebRTC); the server
(`src/routes/vc.js`) keeps calls in memory and passes connection messages.
Needs https. Public STUN servers by default; set `vc_ice` for a TURN server.
