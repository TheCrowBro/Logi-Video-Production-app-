# Vdex for Organisations: the design to build from

Step 0 of the rebuild, 2 December 2026. Written on Vdex 1.6.0 (branch `work/org`). Revised the same day after two
independent reviews, one of its security and one of whether it can be built (§0.5).

This file and `js/org/proto.js` are the contract. Every build track works from them. `js/org/proto.js` holds the
numbers and names as data; where this text and that file differ, the file wins and this text is wrong.

Nothing here is switched on. With the Worker's `ORG` variable unset, Vdex is exactly what it is today (§17).

---

## 0. About this document

### 0.1 How it was made, and what it rests on

A first design was written on 20 November 2026 and built on 20 and 21 November. That build was lost with its machine
before it was pushed. What survived: the owner's requirements, decisions 1 to 23, the judges' comparison of three
designs, the lost design's headings and build plan, the reports of every build track, and a final review that confirmed
34 problems. This document is a new design in the old one's shape. It keeps what worked, and it changes whatever the
build reports and the review showed to be wrong.

The backbone is the same as before:

- a **signed, ordered membership log** per team, so the server cannot add a device or a member without it showing;
- **one Durable Object per team**, holding only sealed data, built beside the store Vdex already has;
- **people-first flows**: the admin types an address, the member signs in with a 6-digit code and is added.

It was checked against the code as it stands: `js/store.js` (the clock rules of 1.5.0), `js/lock.js`, `js/app.js`,
`cloudflare/worker.mjs`, `sw.js`, `tools/stamp-build.mjs`, specs 50, 99 and 102.

Three things could not be checked from here and are on the owner beta's list (§20.4): Safari on iOS 15 and 16 with
P-256 keys kept in IndexedDB; Cloudflare's EU jurisdiction for Durable Objects (workerd does not have it); Stripe
Managed Payments with subscriptions sold by Payment Link. Cloudflare's and Stripe's prices in §16 are the ones in the
notes of November 2026; track W reads the price pages again before the documents are final.

### 0.2 The first review's 34 problems, and how this design prevents each

Each is prevented by the design, not left for a repair. A spec case proves each one (§20).

| Id | The problem | How this design prevents it | Where |
|---|---|---|---|
| SEC-01 | A trial admin could put a stranger's address "in a team": it was then locked out of every other team | An invitation never claims an address. Only the person's own join, after their own 6-digit code, claims it. An address can hold 5 open invitations and is in no team until it joins | §10.5, §11.2 |
| SEC-02 | In strict mode an invited stranger used up the team's requests: each repeated join request made every admin device fetch | A join request is counted against the requester, never the team. The same device asking again is the same request and tells nobody. The request itself rides in the `join` frame, so no device fetches anything for it | §10.8, §11.4 |
| SEC-03 | One inbox could hold all 10 trial places: each `+tag` was a new address | The trial mark is kept for the address with its `+tag` taken off (and Gmail's dots). One free trial per requester in 30 days. 20 trials in any 30 days for everyone. A place is freed when the trial ends (decision 21). A mail domain that is not a public mail service has one trial mark for the whole domain, and IPv6 requesters are counted by `/56`. **Partly**: someone with several domains and several internet addresses can still take trial places. The brakes of §16.2 bound what that can cost, and `ORG_TRIALS_MAX=0` stops it | §10.5, §10.6, §12.2 |
| SEC-04 | Join codes had no limit per requester: one requester used up the day's emails for everyone | 5 code emails a day per requester, 4 a day and 5 an hour per address. Codes to start a team, codes to join, invitations and notices each have their own share of the day's 30 emails. **Partly**: several requesters who know members' addresses can still use up a day's join codes. Devices already signed in are not touched by that, and an invitation works without its email | §10.8, §10.9 |
| SEC-05 | An outsider with only the team id opened sockets without limit and pushed members off the live connection | A socket needs a ticket: 30 seconds, one use, signed, given only to a signed-in device. The Worker checks it before the team's object is touched. A new socket replaces only the same device's older one | §9.8 |
| SEC-06 | Where WebSockets are blocked the fallback never polled unless a chat was open | The poll timer is its own timer. It runs whenever no socket is open and greeted, and a failed reconnect never restarts it. After 3 failures the socket is tried only every 10 minutes | §9.8 |
| SEC-07 | An expired, unused join link kept its keys current | Expiry is a log operation (`lapse`) with the same effect as cancelling: the scopes the link carried fall due and are rotated. Any member's device signs `lapse`, and does so before it sends anything in those scopes. A used link's scopes are rotated too. The server deletes the link's wraps at expiry by its own clock. What remains: nothing is rotated while no device of the team is open | §6.7, §7.2, §7.4 |
| SEC-08 | A member's device could deny another device a key for good: the server kept the first wrap | `POST /org/t/:t/wraps/refuse`: the device a wrap is for reports it. The server deletes it, never takes that sender's wrap for that key and device again, and lists the need for every other holder. Wraps are kept per sender, refusals are counted against the sending member, and an admin device's wrap is always taken, so hostile senders cannot use up a device's chances | §6.4, §10.2 |
| SEC-09 | Anyone with a team's id could end its trial: pay through `/org/buy`, then dispute | `/org/buy` needs a purchase ticket only the admin's session gets. The webhook counts a payment only when its reference names a ticket the team issued. A ticket used at `/org/buy` counts for 48 hours, so a slow payer never pays for nothing. A refund or dispute puts the team back where it was: a trial runs on to its own end | §12.3, §12.5 |
| SEC-10 | A hostile server could bring back a chat message its author deleted | A message has a version, an edit or a deletion is a signed higher version, and every device keeps the highest version it has seen for each message. A lower or equal one is refused, as for records | §9.5 |
| SEC-11 | A trial admin could make the server email their own text to anyone | An invitation email carries no text from anyone: no team name (the server never knows it), no name. It names the admin's own verified sign-in address and nothing else. Sends are capped per invitation, per team and per day, and an address can ask never to be invited again | §10.9, §11.1 |
| PER-01 | A new device's first start waited up to 3 s for `GET /org/status` | No start waits for the network. Whether organisations are on arrives inside an answer the page already asks for after it has started (§4.4). A start waits at most 1.5 s, and only for this device's own cache, and only when the device is in a team | §5.8, §17 |
| PER-02 | Any link ending `#org=beta` silently switched a device to the beta; Settings then showed Account while organisations were off | No link switches anything. A `#team=` link only makes the page ask the server; with `ORG` unset the answer is `off` and nothing is kept, shown or changed. With `ORG=beta` the person must sign in with an address on the server's list before anything shows | §4.4, §15.1, §17 |
| PER-03 | Every personal start and update carried organisation code: +14 KB gzip a start, +24 files an update | `index.html` and its preload list are unchanged. The only organisational line in a start-up module is one guarded `import()` in `js/app.js`. Everything else is in `js/org/`, which is left out of the offline list of a device that is in no team. The organisation's styles are files under `js/org/`. A spec holds the start-up modules to a byte budget | §4.2, §5.8, §17 |
| PPL-01 | A lost answer to "Start the team" left a team with its recovery key lost and the trial used | The recovery key is shown and typed back before anything is sent. The team's id is the hash of its first log entry, so sending the same start again is the same team. The device keeps the start until the server has answered, and sends it again by itself | §11.5 |
| PPL-02 | A reload during "Save your recovery key" opened the team with the key never typed back | Nothing exists on the server until the key was typed back. A reload before that throws the start away and begins again with a new key | §11.5 |
| PPL-03 | After a trial team was deleted, that address could never start a team again, even to pay | The trial mark only stops a second free trial. The address can always start a team that waits for payment. The screen says so before the team is deleted, and before the next one is started | §11.5, §12.2 |
| PPL-04 | With `ORG=beta` the invitation email's steps could not be followed on a fresh device | The email's link is `index.html#team=join`, which works on any device in every mode but `off`. Its steps for the apps name a control that is there (Add from a link). Spec 134 follows the email's own steps on a fresh profile | §11.1, §15.1 |
| PPL-05 | A sixth device was told "That's the limit for today" | The device limit has its own code, `devices`, and its own words, which name the limit and what to do | §11.3 |
| PPL-06 | Offline taps on the join and start screens promised "Vdex will try again" and nothing did | Each of those requests is held and retried by one helper (`api.held()`): it retries when the connection returns, on a timer, and at the next start. The words are only shown where it is used. A first visit that is offline says so and blames nothing else | §11.6, §18 |
| PPL-07 | A lost answer to the code check made a correct code read "wrong or out of date" | For 10 minutes a code that was right answers again for the same device | §10.3 |
| PPL-08 | After 4 codes in a day "Another code is on its way" was shown and nothing arrived | The answer says how many more codes this requester may ask for. At none, the button is off and the words say when to try again | §10.3 |
| PPL-09 | A deleted message stayed counted as unread until a reconnect | A deletion travels as a `msg` frame like any message. Unread counts are worked out from the messages a device holds, deleted ones left out | §9.4 |
| PPL-10 | Inviting someone already invited, a member, or oneself said "The team's server didn't understand that" | `invite/prepare` answers `invited`, `member` or `self`, each with words of its own | §11.1 |
| PPL-11 | The over-seats line said "Invitations are paused until then" and counted open invitations as members | Members and open invitations are counted and worded apart. The line says what is true at each stage | §12.8 |
| DOC-1 | After Delete my organisation sign-in the team still kept the scrambled address; the policy said otherwise | The design says what stays: a team's log keeps a member's scrambled address until the team is deleted. The notice says exactly that. Outside every team, everything goes at once but the trial mark | §10.5, §21.1 |
| DOC-2 | The archive went to Google Drive by itself when a recent Google sign-in was on the device | The archive only ever starts from the admin's tap on Archive now. There is no timer, no start-up run and no silent run | §14.2 |
| DOC-3 | The cost pages bounded trials by "10 at once", but an ended trial keeps its data | The bound is on all unpaid teams together: 20 trial starts in 30 days, and two brakes on what unpaid teams may store in all | §16.2 |
| DOC-4 | A step of the beta checklist could not be done on the desktop app or the iPhone app | The checklist is written per platform from controls that exist, and spec 136 walks the store-app steps on the stand-ins. The released desktop app is not part of the beta; the owner's own build is started with a named setting | §20.4 |
| DOC-5 | "20 invitations a day for each team" did not count Send again | Every invitation email counts, a first send or a resend | §10.9 |
| DOC-6 | `ORG=closed` was called a stop where nothing is deleted, but alarms went on deleting | While `ORG` is `closed` or unset, alarms delete nothing and send nothing, and the time is added to every deadline. Stripe's events are still taken in | §10.11 |
| DOC-7 | The owner was told to find a team by "the subscription's client_reference_id" | The owner looks a team up by the admin's address in the owner's tool. The guide says the reference is on the Checkout Session | §10.12, §12.3 |
| DOC-8 | The policy said only the admin sees a member's devices and pages; every device downloads the whole log | The design says what every member's Vdex can see: who is in the team, each member's pages and devices. The notice says the same. Device labels are sealed records, not log entries. A device's kind (website, Play, iPhone, desktop) is known to the server, and §3.3 lists it | §3.3, §7.1, §21.1 |
| DOC-9 | The terms said the store apps show "no seats"; the store answers said the app "does not point to the website" | One sentence, written once in §12.9, is the only wording about payments in the store apps. The terms, the store answers and the screens use it | §12.9, §21 |
| (build 1) | Found in the lost build, not in the review: a removed member, or any signed-in stranger with the team id, could use up a team's requests for the day | A request counts against a team only once the object has found the token's device in its log. Refused ones count against the requester, and after 20 in a day from one sign-in the Worker answers without calling the object. One device may use a quarter of its team's day at most | §10.8 |

### 0.3 Left out of the first version, and why that is safe

| Left out | Why it is safe to leave |
|---|---|
| More than one team per person (decision 7) | Everything is keyed by team id, so it is screen work later |
| Choosing per booking who reads its chat (decision 6) | Booking chats are already separate rooms on the server |
| Handing the admin role to another member | The recovery key covers a lost admin device. A change of admin is: start again, or ask support |
| Alerts while Vdex is closed (push) | Not asked for. Unread counts show at the next open |
| Proration, the Customer Portal, a Stripe-run trial | Managed Payments cannot be relied on for them. Two Payment Links cover the requirement |
| Hours and shifts in the team space | A person's worked hours stay in their own Vdex |
| The calendar feed, cloud copy and backups of the team space | The team's copy is the server. Download everything is its backup |
| Files outside chat | Photos and files live in chats. A booking's chat is where its files go |
| A team space in a second browser tab on Safari before 15.4 | That Safari has no Web Locks. The second tab says the team is open elsewhere |

### 0.4 Where the notes did not agree, and what this design follows

- The lost plan had **seven scopes**. This design has eight: one for every page setting, and one for the team. Every
  page that is off is then locked by a key the member never gets, not only held back by the server.
- The lost design signed with **Ed25519** in places. This design signs with **ECDSA P-256** on devices (§6.1).
- The first build asked `GET /org/status` from every personal user. This design asks nothing new while `ORG` is unset.
- Track H of the first build (hardening) is not a track here. Its rules are part of tracks K, S and D from the start.

### 0.5 Revised after two reviews (2 December)

Two reviewers read the first form of this file against the code. Their findings are applied here, each checked
against the design and the code first. The larger changes:

- **Admission** is tied to a join request the server stored for that address, and a device id is never admitted
  twice (§7.3, §7.5). A device believes it was removed only from log entries it has verified (§11.7).
- **Formats**: a record names its team and the version before it; a message names its team and the message before
  it; an entry's hash leaves its signature out; key checks and head marks are 22 characters; recovery and link keys
  travel as the raw private number, not PKCS#8 (§6, §7.1, §8.3, §9.2).
- **Recovery** removes the admin's other devices and re-wraps everything (§6.6).
- **The lock**: the team's keys are not dropped when Vdex is hidden; the socket closes and the outbox pauses at the
  lock (§5.4).
- **Pages**: a member who lacks a page can no longer wipe the ids a booking keeps for it (`FOREIGN`, §13.2); writes to
  kinds only the admin may write are put back (§8.8); the licence's gates and bar follow the space (§5.2, §13.4).
- **No start waits for the network** (§5.8); the service worker's two lists have their rules (§5.8).
- **The tracks are split** into ten (§22), with the interfaces between them fixed in §25.

A second check of the security fixes followed the same day, and is applied too: the key check has its place in
`unwrap()`; the state remembers every device it ever saw; hash lengths, and who signs a link admission, are said one
way; `after` names the author and has a rule for a missing message; the 24-hour rule for a new device's `drop` is the
server's; and §3.4 claims only what `pv` and `after` give.

As tracks were built the design was brought into line with them: §25.1 to §25.6 with track K; §10.2, §25.16 and
§25.17 with track S1. S1's measurements changed one of the owner's decisions: the account needs Workers Paid from
the owner beta on (§16.2). On 3 December it was brought into line with D2, X1, S2, U1 and C, and then with U2, U3, X2 and the press fix;
§0.6 lists what changed.

Not adopted: keys for an automatically admitted device only from an admin's or the member's own devices. The owner's
decision 5 stands; the choice is in §24.

### 0.6 Changes since the build began (3 December 2026)

Each brought in from what D2, X1, S2, U1 and C built, or from the lead's rulings, and checked against the code:

- §3.4, §7.6: one member's device that names another history gets a `history` notice, once a day a member; the alert
  (`fork`) needs devices of two or more current members. The alert's reasons are as built; `recheck()` is Check again.
- §5.5: a conflict is kept under the blind key; `out` holds `rec`, `msg` and `read`; chat jobs in `msgs`; an upload's
  chunks are outside the 50 MB tidy; due bookings stay sealed and off the lists.
- §5.6: `logiGo` toasts for a section not on the drum; `vdexTeam` gains `roomOf`, `paused` and `sell()`; the
  `'org-change'` event; the shell counts unread itself.
- §5.7: only the leader writes `recs`; followers hand edits over with `from`, merged by `merge3()`; no Web Locks gives
  `CacheError('tab')`.
- §5.8, §4.4: the link's fragment is kept in memory before the lock; the wait for `boot.js` is inside the 2 s; the
  desktop app keeps the status answer 6 hours; `licence-web.js` keeps only `on`.
- §6.2, §6.4, §7.4: `kc` covers the key and the blind key, and a rotation keeps the blind key; a rotation's wraps for
  every holder (up to 2,000) or `bad-wrap` `missing`; a silenced sender's wraps count as given.
- §7.5, §10.2: `POST log` answers members' devices only; `GET log` answers `entries`; invitation mail `full`.
- §8.6, §8.8: an edit over a copy the page never saw is merged onto it; conflicts add up; the outbox probes once a
  minute while the gate is closed.
- §9.2, §9.3, §9.4, §9.6, §9.8: a hole raises nothing and is retried; sealed messages wait for their key; archived
  rooms answer `not-found`; `readable()`'s read marks; chat jobs; seven file types shown; the poll's timings.
- §10.4, §10.6: `bill` in `kv`; the Meter maps subscriptions only, and keeps `lastweek` and `owed`.
- §10.8, §16.1: the day is shared per member; an admin's log entries in `DAY_FREE_OPS` (`drop`, `remove`, `uninvite`,
  `lapse`, `rotate`, `pages`, `end`; not `invite` or `admit`) are never refused for the day;
  nor are an admin's billing look and Buy (a member's billing look counts and can be refused).
- §10.9: the notices' reserve as built; `deleted` counts with the last week's and waits up to 7 days; a notice is
  worded when sent and dropped if no longer true; dates are last days (12:00 UTC the day after).
- §10.11: cancellation before deletion; Stripe asked on the deletion day; a stop given back with a day more.
- §10.12, §4.4: the owner's tools are signed with the licence key; `owed` and `owed-done`.
- §4.4, §12.3, §12.5, §22.4, §24: the server cancels subscriptions (Subscriptions: Write); no separator in
  `client_reference_id`; the pinned API version; the 12 events; Revenue recovery; `lateGraceDays`; disputes,
  inquiries, late wins; 404s.
- §12.2: a trial's place is freed by a payment that cleared; `ORG_TRIALS_MAX=0`.
- §14.2, §14.3: Skip with Open its chat; parts of 500 MB and 100 MB; one question; Download everything's added files.
- §20.2, §20.4: what S2's spec proves, and the Stripe checks left for the sandbox.
- §22.2, §22.5: the build's state; notes for U2, U3 and W; open items for the lead.
- §25: every export as built, with new entries §25.18 to §25.23.

Later the same day, from what U2, U3 and X2 built, the press fix, and the lead's rulings on the open items
(rulings-7), each checked against the code of `work/org`:

- §5.3: the "This goes to your own Vdex" sheet; the link's gate in a team, with `OTHER` and `OLDER`; "Switch to My
  Vdex?" before a walkthrough.
- §5.6, §25.14: `sell()` works; C's three asks are met; the Team tab's archive dot; `team.line()`; no redraw under a
  press (`unpressed()`), and a redraw keeps the selection.
- §5.7, §11.7, §15.2: a held leave is stopped from any tab; a follower's chat asks through the leader.
- §7.5, §25.16: `append()` is `verify()`, then `onEnd` for `end`, then `commit()`.
- §8.8: `extra.still()` before a log entry is sent; the money part drawn as none.
- §9.8, §10.2, §12.5: one billing view per device on every road (`deviceBilling`); the socket's ticket carries the
  device's kind; Stripe's ids only for an admin's device that is not a store app.
- §10.2, §10.4, §14.2: the room's change counter `v`, `409` `moved`, uploads no message names; "Archive without them".
- §10.6, §10.11, §10.12: `owed-cancelled`; the 404 rule (`missing`, then `gone`); the owner's look.
- §10.8, §10.9, §12.5, §16.1, §21.2: the day's count and the noon rule each stated once.
- §11.5: throwing a held start away, and what Account says after.
- §12.3: the wider cancellation confirmed. §12.7, §12.9: U2's words, and the store apps' and desktop's buying.
- §15.2, §15.4: Settings and the licence in a team as U3 built them; the Team page as U2 built it.
- §20.2: spec 141 for U2's billing screens, and the cases later tracks added.
- §22.2, §22.5: X2 and U2, U3 built; the press fix next; X3a and X3b in progress; the open items and what is left
  for the final review.
- §22.4, §24: the email sender for teams; the Stripe key's permissions; `ORG_PLACE=eu` tested live; the lawyer's
  review of both team pages; the two sandbox questions.
- §25: X2's changes, and new entries §25.24 to §25.26 (U2, U3, `js/util.js`).

---

## 1. Summary

Vdex stays one app, with one listing in each store and one desktop download.

Everyone keeps their own private Vdex exactly as today. A person can also be in **one team**. The team is a second
space on the same device. A switch at the top shows either their own Vdex or the team.

**Where the team's data is.** On Vdex's own Cloudflare account, in one Durable Object per team, with photos and files
in R2. Every record, message and file is sealed on the device with keys only the team's devices hold. The publisher
cannot read them. The server still sees some facts: who is in the team (as scrambled addresses), which pages each member
has, when things were written, how big they are, and who posted each chat message. §3.3 lists every one.

**Joining.** The admin types a member's address. Vdex emails an invitation. The member opens Vdex, signs in with the
6-digit code and is added. Their keys arrive from any team member's Vdex that is open. Every new device is announced to
its owner and to the admin, with a safety code. An admin can choose to approve each device (strict mode), or send a join
link that needs no other device.

**Pages.** The admin ticks which pages each member sees: Bookings, Crew, Equipment, Venues, Money, Insurance and TC
Notes. A new member has the first four. A page that is off is never sent to that member's devices, and its key is never
given to them.

**Chat.** Each booking has a chat, and the Team page has a general one. Chat has photos and files up to 200 MB,
@mentions, editing and deleting, and unread counts. Messages arrive almost at once over a live connection, and by
polling where that is blocked. What is written offline is sent later.

**Paying.** A 14-day trial with no card. Then two Stripe Payment Links: 1,000 USD a year for the admin plus 10 seats,
and 100 USD a year for each extra seat, plus tax. Sold only on the website and in the desktop app. The Play and iPhone
apps show no price and no way to buy, and a spec proves it. A team that stops paying becomes read-only for six months,
with Download everything always there, then is deleted, with warnings every day of the last week.

**The archive.** Twelve months after a booking ends, it leaves everyone's lists. The admin's Vdex saves it as a zip to
their Google Drive, with one tap, and only then does the server delete its chat and files.

**Cost.** The server needs Cloudflare's Workers Paid plan, 5 USD a month, from the owner's own beta on: measured, its
work does not fit the free plan's processor time. Beyond that nothing is paid until the first team buys: unpaid teams
are held by brakes. A usual team costs about 9 USD a year in Cloudflare charges, and one at its caps as a team
would use them about 40 USD a month, against the 1,000 USD a year it pays; every team's worst case at its caps costs
less than it pays (a heavy team's about 755 USD a month against about 1,750), and an unpaid trial's about 2.50 USD
(§16.3).

**Building.** Ten tracks in separate worktrees (K, D1, S1, D2, S2, U1, U2, U3, C, W), merged in that order, then switched on in four
steps the owner approves (§22).

---

## 2. Requirements and where each is met

| Requirement | Met in |
|---|---|
| Item 4: the same app, one listing, one download | §4, §17 |
| Item 4: one admin, seats for members; the licence covers the admin plus 10 members | §7.3, §12.1 |
| Item 4: 1,000 USD a year, 100 USD a year for each extra seat, plus tax as the personal licence shows it | §12.1, §12.6 |
| Item 4: a 14-day trial | §12.2 |
| Item 4: members join by email invitation and the 6-digit code; no Google account | §10.3, §11 |
| Item 4: the admin picks which pages each member sees | §13 |
| Item 4: organisation payments hidden in the Play and iPhone apps, with a test; members still use them | §12.9, §20 (spec 136) |
| Item 4: the data on Vdex's own server, end-to-end encrypted, unreadable by the publisher | §3, §6, §8.3 |
| Item 12: the first-use question: Personal or Organisation; then start a team or join one | §15.1 |
| Item 13: the account type changed in Settings; the personal Vdex stays separate; a switch at the top; leaving leaves personal data untouched | §5.1, §5.2, §15.2, §15.3 |
| Item 14: a chat for each booking; a general chat on a new Team page | §9.1, §9.9, §15.4 |
| Item 14: photos and files, @mentions, edit and delete (own messages; the admin any), unread counts | §9.4 to §9.7 |
| Item 14: a booking's chat is for the members who can see that booking | §9.1 |
| Item 14: live for 12 months after the booking ends, then zipped to the admin's Google Drive and off the lists | §14 |
| Item 14: close to instant; no alerts while closed | §9.8 |
| Constraints: no build step, `h()`, the store, the PIN lock, 35 start-up modules, the offline copy, CSP | §4.2, §5, §17 |
| Constraints: its own terms and privacy sections; tests; release rules; no address, phone or secret anywhere | §21, §20, §22.4 |
| 20 November: running costs covered by the licence, quotas per team, what is paid before the first team buys | §16 |

| Decision | What it says, in short | Met in |
|---|---|---|
| 1 | Store apps join only at launch (`ORG_APPS=join`); a server switch turns starting on | §4.4, §12.9, §15.1 |
| 2 | A lawyer finishes the terms and the processing agreement before customers; until then the owner beta | §21, §22.4 |
| 3 | Unpaid: read-only for six months with Download everything, then deleted; a banner, a sheet and a daily email in the last week; paying again restores | §12.7, §14.4 |
| 4 | New members see Bookings, Crew, Equipment and Venues; Money has its own key; Insurance and TC Notes off | §8.2, §13 |
| 5 | Automatic admission with announcements and safety codes; strict mode; the join link | §6.5, §6.7, §11.3, §11.4 |
| 6 | A booking's chat: every member who can see Bookings | §9.1 |
| 7 | One team per person | §10.5, §11.2 |
| 8 | Vdex runs the trial: no card, one per admin address, 10 at once; paying starts the year that day | §12.2 |
| 9 | Extra seats: each purchase its own yearly subscription, a second Payment Link, no proration | §12.4 |
| 10 | Over seats: invitations blocked at once; members read-only after 14 days' notice; nobody removed | §12.8 |
| 11 | The archive: off the lists on the day; the admin's tap; Drive or this device; never deleted without a confirmed copy while paid | §14 |
| 12 | A seat does not license the person's own Vdex | §5.2, §12.1 |
| 13 | Quotas: trial 500 MB and 50 MB; paid 25 GB plus 2 GB a seat, and 500 MB; 200 MB a file; 5 devices | §10.8, §16.1 |
| 14 | The EU jurisdiction if the account allows it; decided before the first team | §4.4, §10.1, §24 |
| 15 | Workers Free until the first team pays (changed by what was measured: Workers Paid from the owner beta on, §16.2); Resend Pro only when needed; 30 organisation emails a day | §10.9, §16 |
| 16 | Personal users are not asked to agree again | §21.3 |
| 17 | Tax code `txcd_10103001`; confirm business VAT with Stripe | §12.6, §24 |
| 18 | The recovery key: required, typed back, never stored or shown again | §6.6, §11.5 |
| 19 | Cloudflare's request logs stay on, and the notice says so | §10.10, §21.1 |
| 20 | Six months and deletion follow the base subscription or the trial; a seat subscription ending is the over-seats case | §12.5, §12.8 |
| 21 | A trial's place is freed when the trial ends | §10.6, §12.2 |
| 22 | The admin is told from the first failed payment; members when the team turns read-only | §12.7 |
| 23 | Logs stay light: errors and refusals only, never content, addresses or tokens | §10.10 |

---

## 3. Threat model: what the server can and cannot do

### 3.1 What is protected

A team's records, chat messages, photos and files, the names and addresses in its directory, the team's name, device
labels, and the money parts. All of it is sealed on a device before it leaves, with keys the server never holds.

### 3.2 Who it is protected from

| Someone who | Can they read team content? | Can they change it unseen? |
|---|---|---|
| Runs the server (the publisher, Cloudflare), or steals its storage | No, except as §3.4 point 2 says while admission is automatic (the default) | No: every record, message and log entry is signed; a rolled-back or forked log is refused (§7.6) |
| Is a member without a page | Not that page: they never get its key | No: readers check the writer's grants |
| Was a member and is removed | What they saw before. Nothing written after the keys were changed | See §3.4 |
| Was invited and never joined | Nothing | No |
| Has only the team's id | Nothing, and can do nothing: every route but `status` and `price` needs a sign-in or a ticket | No |
| Takes a locked device | Not through Vdex's lock screen. A copy of the browser's storage is protected only by the PIN's length and the device's own disk encryption (a 4-digit PIN can be tried out quickly on a copy; a fingerprint unlock that keeps its key on the device needs no PIN at all). Remove a lost device from the team at once | No |

### 3.3 What the server holds and sees

The privacy notice must list exactly these (§21.1). Nothing else is kept.

- **Each address in a team**, scrambled with a secret key (an HMAC, §10.3). The address itself is seen in passing when a
  code or an invitation is emailed, and is kept in the mail queue until that email is sent.
- **The admin's address**, for as long as the team exists, so that notices about the trial and payments can be sent.
  It is sealed at rest with a key of the server's own, which the server can open.
- **Each device's kind** (website, Play app, iPhone app, desktop app), because the server must refuse buying and
  starting from the store apps (§12.9).
- **The membership log**: member ids, scrambled addresses, which pages each member has, each device's public keys, when
  each entry was made, who signed it. And beside it: which device wrapped which key for which device. Every member's Vdex downloads the whole log, so **every member can see who is in
  the team, each member's pages, and how many devices each has**.
- **For each record**: its scope (which page it belongs to), a scrambled id, a version number, a size class, a time, and
  which key version sealed it. Never its kind beyond the page, never its contents.
- **For each chat message**: its room (the general room, or a booking's scrambled id), who posted it (the member id),
  when, its size class, its files' sizes. Never the text, names or file names.
- **Read marks**: how far each member has read each room, and how many messages there they have not read (kept so a sync need not count them again, §9.4).
- **Counts**: how many quote and invoice numbers were handed out; bytes and requests used; devices' last day of use.
- **Archived bookings**: for each, its scrambled id, whether the copy went to Drive or to a device, its size and the day.
- **Billing**: Stripe's ids for the subscriptions, their dates and state. No card data.
- **Cloudflare's own request logs** (decision 19): paths (not what follows a `?`), times, internet addresses, for as long as Cloudflare keeps
  them. The organisation code writes errors and refusals only (§10.10).

### 3.4 Stated limits

These are true of the design and are said in the documents. None is a bug to repair later.

1. **The code comes from the website.** Encryption protects against the server's storage and its operator reading data.
   It does not protect against hostile code served by the publisher or by someone who takes over the Cloudflare
   account. The desktop app, whose code ships in its installer, is the stronger case.
2. **Automatic admission (the default, decision 5) trusts the server for two things**: that a device asking to join
   really signed in with the address it names, and that the team a joining device is given is the one it was invited
   to. Said plainly, this is what a hostile server gains while admission is automatic:
   - it can forge a join request under a member's or an invited person's name and show it to one open device of the
     team. That device lets the server's own device in and gives it every key that person's pages have and it holds
     itself: for everything written so far, and for what is written afterwards, until that page's key is next
     changed. The server can do this again, for another person or another device;
   - the device that did it shows the new-device notice itself, at once, and keeps the entry in its own log. That
     notice is the only trace: the server can keep the entry from every other device, so nobody else is told, and
     Remove on that notice does not help if the server swallows it too. The notice says: tell your admin if you did
     not expect this. Only the admin's change of keys on the team's real history shuts the device out;
   - it can give a new member a team of its own making in place of the real one, and read what they write there. The
     real admin never sees a request for that person; it shows only as an invitation that stays waiting on the
     admin's list.
   **The join link closes all of this. Strict mode, with the code read out, closes the first two.** The admin's own
   devices are never admitted automatically (§7.3), so admin rights and the pages only the admin holds are never
   given this way.
3. **A removed member keeps what they already saw.** New keys protect what is written afterwards.
4. **A removed member working with a hostile server** can still get a new record or message accepted by other devices,
   if it names a log head from before the removal and is sealed with the key of that time, and no device holds a newer
   version of that record. Readers cannot tell it from old work delivered late. An honest server refuses it (the
   token is void, and the key version is old). Devices refuse it wherever they hold a version that names a later
   head, and wherever its key version is not the one of the head it names (§8.3, steps 4 and 7).
5. **A member's device is trusted while it is a member.** It can write nonsense into pages it has. Shape checks keep
   that from breaking other devices (§8.6), and every write names its signer. A member's device can also sign
   something that names team history which does not exist. Other devices refuse it and show a notice that names
   that member's device, at most once a day for each member (§7.6). One member alone cannot raise the full history
   alert: that takes devices of two or more current members.
6. **The server orders, and can withhold or delay.** Exactly:
   - it can hold back the newest records and messages from a device, and serve an older version of a record to a
     device that has not seen a newer one;
   - it cannot forge or alter a record or a message;
   - it cannot bring back, on a device that saw it replaced or deleted, an older version (§8.9, §9.5);
   - it cannot give two devices two different versions under one number without the next version showing it to any
     device that is sent that version: every version names the sealed bytes of the one it replaces (`pv`, §8.3). A
     device that is sent only a later version cannot tell;
   - it cannot swap, reorder or leave out a message at a place a later writer saw, on a device that has that part of
     the room: every message names the message before it that its writer held, and who wrote it (`after`, §9.2). It
     can still leave out a message that no later message it delivers names;
   - it cannot show two devices different membership histories without the next record or message between them
     revealing it (§7.6).
7. **Losing every admin device and the recovery key** loses admin rights and every page only the admin held, for good.
8. **Metadata**: §3.3 is what a server operator learns. Sizes are rounded up to classes; times are not hidden.

---

## 4. Architecture

### 4.1 Picture

```
 ┌───────────────────────────── a device (browser, Play app, iPhone app, desktop app) ─────────────────────────────┐
 │  js/app.js ── one guarded import() ──►  js/org/boot.js ──► shell, first use, Account, Team page, chat, archive  │
 │  js/store.js: `db` shows the PERSONAL copy or the TEAM copy                                                     │
 │     personal: localStorage + vault + the person's own cloud (as today)                                          │
 │     team:     memory, from IndexedDB `logi-team` (sealed) ◄── js/org/space.js, sync.js, outbox.js, live.js      │
 │  keys: device keys and scope keys, sealed under the PIN's key (js/lock.js orgKey())                             │
 └───────────────┬─────────────────────────────────────────────────────────────────────────────────────────────────┘
                 │ HTTPS /org/…  and  WSS /org/t/<team>/live      (the desktop app: through its own local server)
 ┌───────────────▼──────────────────────────── vdex.crowmade.app (the Worker) ─────────────────────────────────────┐
 │  cloudflare/worker.mjs ──► cloudflare/org/index.mjs: router, sign-in, rate limits, tickets                      │
 │     Team    (Durable Object, SQLite, one per team): log, wraps, sealed records and messages, usage, billing     │
 │     Mailbox (Durable Object, one per scrambled address): codes, the one team it is in, invitations, trial mark  │
 │     Meter   (Durable Object, one in all): trials, email shares, requester limits, unpaid totals                 │
 │     R2 bucket vdex-org-files: sealed file chunks                                                                │
 └───────────────┬───────────────────────────────────────────────┬─────────────────────────────────────────────────┘
                 │ Stripe: two Payment Links, webhook            │ Resend: codes, invitations, notices
```

### 4.2 Client modules

All organisation code is in `js/org/`, and every file there is reached only by `import()` (written with no space, so
spec 50's reading of static imports never sees it). A module in `js/org/` may import other `js/org/` modules statically.
A page still running the build before can fetch new files after a deploy. So a lazily fetched module takes from a
**start-up** module only names the baseline (Vdex 1.6.0, this branch's start) exports too, or reaches a newer name
through a namespace import with a fallback (`store.personalDb ? store.personalDb() : store.db`). `tools/compat-any.mjs`
(track D1; it starts from the lead's checker in the notes) checks this in the repository: it looks only at imports
whose target is a start-up module of the baseline, allows the guarded use of the new names listed in it, and reads the
baseline's export names from a fixture file (`tests/fixtures/baseline-exports.json`), not from git. Acceptance is "no
name beyond the 1.6.0 baseline". And one rule on top: **`boot.js` does nothing unless `window.logiShell` exists**, so an
old page that fetches a new `js/licence-web.js` never runs organisation code against an old store.

| File | Track | What it is |
|---|---|---|
| `js/org/proto.js` | step 0 | The protocol as data. Frozen |
| `js/org/keys.js` | K | Encodings, device identities, wraps, key checks, safety codes, the recovery key and bundle, the join link |
| `js/org/log.js` | K | The log entry, the reducer, verification, heads and forks. The same file runs in the Worker |
| `js/org/envelope.js` | K | Sealing and opening records, messages and file chunks; padding |
| `js/org/merge3.js` | K | The three-way merge |
| `js/org/split.js` | K | Money split out of a booking and a person, and joined back |
| `js/org/shape.js` | K | Per-kind shape checks, so a bad record is refused and never breaks a page |
| `js/org/api.js` | D2 | One request helper: the token, retries, `busy`, held requests |
| `js/org/idb.js` | D2 | IndexedDB `logi-team`, every value sealed |
| `js/org/space.js` | D2 | The team's engine: open, resume, show, the team database in memory, gates, leave |
| `js/org/sync.js` | D2 | Pull, verify, assemble; push by compare-and-swap; conflicts |
| `js/org/outbox.js` | D2 | What waits to be sent, in order, across restarts |
| `js/org/live.js` | D2 | The socket and the polling fallback |
| `js/org/files.js` | D2 | Chunked, resumable, sealed upload and download |
| `js/org/image.js` | D2 | Photos made smaller, thumbnails, video posters |
| `js/org/boot.js` | U1 | The one module `js/app.js` imports. Small, no imports. Decides what, if anything, to load |
| `js/org/where.js` | U1 | Which app this is (website, Play, iPhone, desktop), and what the server's switches allow here |
| `js/org/shell.js` | U1 | The switch, the Rolodex per space, badges, `window.vdexTeam`, the places C's modules fill (§5.6) |
| `js/org/first-use.js` | U1 | The first-use question; starting a team; joining; the recovery key screens |
| `js/org/account.js` | U1 | Settings → Account |
| `js/org/members.js` | U2 | Members, invitations, pages, devices and safety codes, strict mode, notices |
| `js/org/billing.js` | U2 | The trial, buying, seats, read-only, the last week, over seats |
| `js/org/people.css` | U2 | Styles for U's screens |
| `js/pages/team.js` | U2 | The Team page |
| `js/org/chat.js` | C | Threads, the composer, photos and files, mentions, edit and delete, unread |
| `js/org/archive.js` | C | The 12-month archive, Download everything, the Drive upload |
| `js/org/chat.css` | C | Styles for C's screens. `chat.js` loads it itself |
| `js/zip-write.js` | C | A streaming zip writer (store only, Zip64) |
| `tools/compat-any.mjs` | D1 | The check on lazily fetched modules (above). Not published |

**The two style files.** A screen loads its stylesheet before it draws (`shell.css(name)` adds one
`<link rel="stylesheet">` and waits for it). `styles.css` has two marker blocks, `org: people` and `org: chat`. They are
for the few rules that change something `styles.css` already styles while a team shows (the top bar's switch, the tab
badge). Each block may hold at most 1,500 bytes; spec 140 checks. Everything else goes in the two files above. Every
class and id the organisation code makes begins `org-`. As built, U1's `org: people` block in `styles.css` holds about
1,102 of its 1,500 bytes; U1's own rules are a third file, `js/org/shell.css`, of about 4 KB with no budget of its own;
and C needed nothing in `org: chat`: that block is empty of use (§22.5).

**What start-up modules gain.** Nothing organisational, except the one import. They gain small, general abilities, each
useful by its own description. The list is closed: a track that finds it needs another start-up file says so to the
lead first.

| Start-up file | Track | What changes |
|---|---|---|
| `js/app.js` | U1 | The guarded `import('./org/boot.js')` and the first start's wait (§5.8). `window.logiShell` (§25.15). `show()` keeps `logi-tab` by section id for the personal space only. `logiGo()` of an unknown id stays put. A `#team=` fragment on an open page is handed on by the `hashchange` listener. `openStorage()` is always about the personal Vdex. `initCloud()` and the Google preload read the personal copy |
| `js/rolodex.js` | U1 | `destroy()` and `badge(id, text)` on what `createRolodex` returns |
| `js/store.js` | D1 | The two spaces (§5.2) |
| `js/lock.js` | D1 | `orgKey()`, `onLock()`, and the guard points (§5.4) |
| `js/calendar.js`, `js/backup.js`, `js/hours.js`, `js/clock.js`, `js/notify.js` | D1 | Pinned to the personal copy where they must be (§5.3) |
| `js/money.js` | D1 | `store.can('money')`; `nextNumber()` through the space (§8.7); no write to the billing settings by a member (§8.8) |
| `js/pages/bookings.js` | U3 | The hooks (`'booking'`, `'booking-row'`); what a member lacks is left out: the Hours box and tile, the Money tile, the crew, kit and venue boxes of the form (§13.2), saving a template |
| `js/pages/gear.js`, `js/pages/venues.js`, `js/workflow.js`, `js/callsheet.js` | U3 | What §13 and §15.2 ask of each: boxes left out, admin-only panels read-only, page state reset on `'space'`, the call sheet's draft committed before a switch |

`js/tour.js`, `js/form.js`, `js/storage-ui.js`, `js/providers.js` and the rest of the start-up graph are not changed.

**The byte budget.** The 35 start-up modules are 687,738 bytes at step 0, and stay 35. Through this build they may
grow by at most **16,000 bytes**: 6,000 for D1, 4,000 for U1, 6,000 for U3 (`BUDGET` in `proto.js`). The baseline is a
constant in spec 50, not in `proto.js`: when the lead merges the working branch into `work/org` (a 1.6.x fix), the lead
raises the constant by what that merge added, so fixes to Vdex never spend the organisation's budget. The check lands
with D1, in spec 50, beside the module count. `index.html` stays byte for byte as it is: spec 140 holds its SHA-256.

### 4.3 Server files

| File | What it is |
|---|---|
| `cloudflare/worker.mjs` | As little as will do: the import; `fetch(request, env, ctx)` gains its third argument; `if (p === '/org' \|\| p.startsWith('/org/')) return handleOrg(request, env, ctx)`; the export of the three classes; one member added to the status answer (§4.4); and the exports the organisation code needs from it (`requesterOf`, `json`, `cleanEmail`, the review address's check) |
| `cloudflare/org/index.mjs` | `handleOrg`; exports `Team`, `Mailbox`, `Meter` |
| `cloudflare/org/router.mjs` | Paths to handlers; body size limits; the `ORG` modes; requester limits |
| `cloudflare/org/secrets.mjs` | Keys made from `ORG_SECRET` (address hashes, the mail queue's seal) and from `ORG_TOKEN_SECRET` (tokens, tickets) |
| `cloudflare/org/auth.mjs` | Codes, tokens, tickets |
| `cloudflare/org/team.mjs` | The `Team` object |
| `cloudflare/org/mailbox.mjs` | The `Mailbox` object |
| `cloudflare/org/domains.mjs`, `cloudflare/org/domainlock.mjs` | A company's email domains: the proofs, and the lock that keeps one to one team (§12.11) |
| `cloudflare/org/oidc.mjs` | Company sign-in's protocol: OpenID Connect, and nothing of Vdex's own (§12.11) |
| `cloudflare/org/ssosetup.mjs`, `cloudflare/org/sso.mjs` | Company sign-in: its setup by an admin; start, callback and finish, and who is linked (§12.11) |
| `cloudflare/org/saml.mjs`, `cloudflare/org/auth0.mjs`, `cloudflare/org/samlmeter.mjs` | SAML company sign-in: its setup by an admin; what is made, changed and deleted at Auth0; the list of what exists there and the deleting, in the Meter (§12.11) |
| `cloudflare/org/scim-proto.mjs`, `cloudflare/org/scim.mjs`, `cloudflare/org/scimtell.mjs` | The staff list from a company's provider: SCIM 2.0 itself; the provider's road in, the lock-outs and the admins' side; how the admins hear of it (§12.11) |
| `cloudflare/org/rid.mjs` | A team's routing number, which the addresses given to its company's provider carry (§12.11) |
| `cloudflare/org/meter.mjs` | The `Meter` object |
| `cloudflare/org/files.mjs` | R2 chunks |
| `cloudflare/org/mail.mjs` | Sending, the shares of the day, the queue; the code and invitation emails (S1) |
| `cloudflare/org/billing.mjs` | The Payment Links, purchase tickets, the webhook, billing states (S2) |
| `cloudflare/org/notices.mjs` | The emails about trials, payments and deadlines: their words and their days (S2) |
| `cloudflare/org/alarms.mjs` | What a team's alarm does when it is due, and what it does not do while `closed` (S2) |
| `cloudflare/org/admin.mjs` | The owner's signed tools (S2) |

S1 and S2 meet in `index.mjs` at one marked block. S2 is in: the block fills S1's hooks from `billing.mjs`,
`alarms.mjs` and `admin.mjs` (§25.16). While a Stripe setting is unset, `buy` and `price` still answer `not-ready`,
and every team stays as it is.

The Worker imports `js/org/proto.js` and `js/org/log.js` as it already imports `js/tax.js`.

### 4.4 Switches and secrets

Worker variables, set in the Cloudflare dashboard. `keep_vars: true` keeps them across publishes. Values of secrets are
written nowhere in the repository.

| Name | Kind | Meaning |
|---|---|---|
| `ORG` | variable | unset: off. `beta`: only addresses in `ORG_BETA_EMAILS`, and addresses a beta team invited, can sign in. `on`: everyone. `closed`: the emergency stop (§10.11) |
| `ORG_APPS` | variable | `join` (default): the Play and iPhone apps can join and use a team, not start one. `on`: they can start one too (decision 1) |
| `ORG_PLACE` | variable | `eu`, exactly: anything else (unset, `EU`, `auto`) leaves organisations off (not-ready). **Set once, before `ORG` is, and never changed**, as `ORG_SECRET`: it decides where every object is looked for (§10.1) |
| `ORG_BETA_EMAILS` | variable | Addresses, separated by commas, for `ORG=beta` |
| `ORG_PLAN` | variable | `free` (default) or `paid`. `free` keeps the brakes on unpaid teams and the two extra trial limits on (§16.2). The owner sets `paid` when the first team has paid. (The account itself is on Workers Paid from stage B; this variable is about the brakes, not about that) |
| `ORG_EMAILS_PER_DAY` | variable | Default 30 (decision 15). Raised with Resend Pro |
| `ORG_TRIALS_MAX` | variable | Default 10 (decision 8). `0` stops new trials |
| `ORG_TRIALS_PER_30_DAYS`, `ORG_TRIALS_PER_REQUESTER` | variables | Defaults 20 and 1: trial starts in any 30 days for everyone, and for one internet address. In force only while `ORG_PLAN` is `free` (§12.2) |
| `ORG_BUY_URL`, `ORG_SEATS_URL` | variables | The two Payment Links' addresses |
| `ORG_PAYMENT_LINKS` | variable | `base=plink_…,seats=plink_…`: only payments through these count |
| `ORG_MAIL_FROM` | variable | The sender of organisation email. Default: the `teams` mailbox at vdex.crowmade.app |
| `ORG_SECRET` | secret | 32 random bytes or more, base64. Never changed: address hashes and the mail queue's seal are made from it. Its fingerprint (a MAC of a fixed text under `k_addr`) is kept by the first server that runs, in a Mailbox named `fingerprint`; a server whose secret gives another is not ready and logs `org secret changed` |
| `ORG_TOKEN_SECRET` | secret | 32 random bytes or more, base64. Sign-in tokens and tickets are signed with keys made from it. It can be changed: alone, every device then signs in again; with `ORG_TOKEN_SECRET_OLD`, nobody does |
| `ORG_TOKEN_SECRET_OLD` | secret | Unset except during a change of `ORG_TOKEN_SECRET` (docs/organisations.md): the old value. `k_token` and `k_ticket` are also made from it, for verification only (a token or ticket is taken if either key's MAC matches); signing always uses the new keys. Removed after `tokenDays` (30), when every token signed with it has run out. A value that is not a key is ignored and logs `org token secret old unusable` |
| `ORG_STRIPE_SECRET_KEY` | secret | A restricted Stripe key of its own, with exactly the permissions of §22.4 B step 2 (Subscriptions: Write is what lets the server cancel, §12.3). Not the licence's key, so a sandbox run never touches licences |
| `ORG_STRIPE_WEBHOOK_SECRET` | secret | The signing secret of the endpoint `/org/stripe-webhook` |
| `RESEND_API_KEY` | secret | Already there |
| owner keys 1 and 9 | already there | The owner's tools are signed with the owner's licence key, as `/licence/admin` is, as an organisation request (§10.12). No secret travels |

**How a device learns the switch, with no new request.** The website and the store apps already ask
`GET /licence/web/status` (at most every 6 hours, `js/licence-web.js`). **Only while `ORG` is `on`**, the Worker adds
one member to that answer: `"org": { "mode": "on", "apps": "join" | "on" }`. While `ORG` is unset, `beta` or `closed`
the answer is byte for byte today's, so during the owner beta nobody else's Vdex changes at all. (A beta device comes
in by a team link, §5.8, and `boot.js` itself writes `vdex-org-status` with mode `beta` once that device has signed
in.) `js/licence-web.js` (not a start-up module) keeps the member as `vdex-org-status` in localStorage, only when its
mode is `on`, removes a stored `on` when the member is absent, and, the first time it appears, calls
`import('./org/boot.js')`. A `beta` mark is `boot.js`'s alone: older than 6 hours, `boot.js` asks `GET /org/status`
again and drops the mark unless the answer still says beta. The desktop app does not ask that address: there the preload bridge carries
`vdexDesktop.org`, which is `true` only in installers built from the stage C release on (`desktop/org.json`), or when
the app is started with `VDEX_ORG=1` for the owner's own tests. The flag only lets `boot.js` load. In the desktop app
`boot.js` then asks `GET /org/status` before it shows anything (three seconds at most), keeps the answer for 6 hours,
and shows nothing unless the answer is `on` (or `beta` for a device that signed in), so a desktop release ahead of `ORG=on`, or `closed`, shows no Account and no question.
Organisation code that has been loaded asks `GET /org/status` itself, at most once an hour while in a team, so a
team's device hears `closed` quickly.

---

## 5. The device: two spaces

### 5.1 What is kept where

| Thing | Personal space | Team space |
|---|---|---|
| The database | `logi-db-v1` in localStorage, sealed in `logi-vault` by the lock, as today | Memory only, built from IndexedDB `logi-team` |
| Its copy elsewhere | The person's own cloud storage, as today | The team's object on the server |
| Backups, the calendar feed and sync, hours, break alerts, reminders | As today | None: these always act on the personal copy |
| Read-only rule | The personal licence (`js/licence.js`) | The team's billing state and the member's standing (§12, §13). The personal licence is never asked (decision 12) |
| Erased by | Erase all data, the wrong-PIN wipe | The same two, and Leave team |

Leaving a team deletes `logi-team`, `logi-space`, `logi-team-tab`, `logi-team-open` and `logi-team-name`. It touches nothing else (item 13).

### 5.2 `js/store.js`: two databases behind one live binding

Pages read `db`, a live binding, and change it through `update()`. That stays. The store gains a second database that
can stand in the binding's place.

```js
let personal = load();            // what `db` is today: always the personal copy
export let db = personal;         // what pages see: `personal`, or a team's database while one is shown
let space = null;                 // { id, db, gate(opts), can(what), allows(what), changed() } while a team is shown

export const personalDb = () => personal;
export const spaceShown = () => (space ? space.id : null);
export function showSpace(next) { space = next || null; db = space ? space.db : personal; rev++; emit('space'); }
export const can = what => !space || !space.can || space.can(what);     // 'money', a page, 'edit'
export function updatePersonal(fn, opts) { … }                          // update() as it is today, always on `personal`
```

`update(fn, opts)` while a team is shown:

1. asks `space.gate()` in place of the personal gate, and returns `false` when it refuses;
2. runs `fn(db)` on the team's database and stamps `db.updatedAt` exactly as today (the clock rules of 1.5.0 run
   unchanged: `stamps()`, `outrank()`, the seats);
3. calls `space.changed()`, which finds what changed and queues it (§8.8);
4. emits, and returns `true`. It never calls `persistLocal()` or `schedulePush()`.

Everything else in the store keeps meaning the personal copy. This is the **guard table**; spec 133 has a case for each
row, and each case fails when its guard is taken out.

| Store function | While a team is shown |
|---|---|
| `serialize()`, `exportJSON()` | The personal copy (the vault, the cloud copy and backups read these) |
| `vaultRevision()` (new) | Counts changes to the personal copy only. `js/lock.js` uses it where it used `revision()` |
| `revision()` | Counts changes to whichever copy is shown (the search index follows it) |
| `personalUpdatedAt()` (new) | The personal copy's `updatedAt`, for the lock's unseal |
| `reload()`, `flush()`, `setSealed()`, `takeDisk()`, the `storage` listener | The personal copy |
| `sync()`, the push, `autoBackup()`, `writeFeed()`, `setFeed()`, `unlinkCloud()`, `replaceAll()`, `loadSample()`, `eraseAll()` | The personal copy. `replaceAll()` and `loadSample()` first show the personal space |
| `initCloud()` (its `update()` calls on `calSync`) | `updatePersonal()`: it can run after a team is already showing |
| `erasedElsewhere()` | The personal copy, and it closes the space first (`showSpace(null)`), so nothing of a team is left bound |
| `mergeLog(a, b, globalDead)` | Its default third argument is the shown copy's `deleted`, as today; `assemble()` and `merge3.js` always pass their own |
| `blankDb()` (new: `blank()` exported) | A fresh empty database, for the team's copy |
| `upsert()`, `remove()`, `byId()`, `bookingsOn()` and the other readers | Whichever copy is shown |
| `setGate()`, `canChange()`, `canChangeQuietly()` | `setGate` sets the personal gate. The two questions ask the shown space's gate |
| `requirePaid(what)`, `requireLicence(what)`, `linksAllowed()` | **Answered by the space while a team shows** (`space.allows(what)`): allowed while the team is on trial, paid or late; `'cloud'` and `'backup'` are refused with words of their own ("Your team's copy is on the team's server. Download everything saves a copy."). In the personal space, the personal licence, as today. So the call sites in `js/share-out.js`, `js/prompter.js`, `js/hours.js`, `js/pages/tcnotes.js` and `js/calendar.js` need no change (§13.4) |
| `backupsAllowed()`, `isPaid()`, `setPaid()`, `loadLicence()` | The personal licence |

The team's database has the shape `blankDb()` gives, so every page works on it unchanged. Lists for pages the member
lacks are empty. `shifts` is always empty, and `calSync` is the blank one.

### 5.3 Modules pinned to the personal space

A module that must never touch team data reads `personalDb()` and writes with `updatePersonal()`.

| Module | Pinned how |
|---|---|
| `js/lock.js` | The vault holds `serialize()`; its revision is `vaultRevision()`; unsealing compares `personalUpdatedAt()` |
| The cloud sync in `js/store.js` | By the guard table |
| `js/backup.js` | Export, import, restore and the backup reminder act on the personal copy (D1) |
| `js/storage-ui.js` (not changed) | Its panels call store functions the guard table pins, so they are always about the personal Vdex. Where they are drawn is U's: `openStorage()` in `js/app.js` (U1) heads the sheet "Your own Vdex" while a team shows, and Settings (U3) draws no storage panel in the team space (§15.2) |
| `js/gear-import.js` | `roomFor()` reads `serialize()` and `logi-db-v1` to see whether an import fits in the browser's storage. In the team space that is the wrong question: there it asks `store.can('room')`, which the space answers from the text quota (U3) |
| `js/calendar.js` | The feed, the two-way sync and the auto-push read and write the personal copy only. "Add to calendar" for one booking works on whichever booking is shown |
| `js/hours.js`, `js/clock.js`, `js/notify.js` | Shifts, the running clock strip and break alerts are the person's own. The clock strip is hidden while a team shows; a booking's Hours box and tile are not drawn there (U3) |
| `moneyNudge()`, `serviceNudge()` | Reminders about the personal copy |
| `js/share-add.js` | A shared link is added to the personal space. If the team is showing, a sheet "This goes to your own Vdex" says so ("What a shared link holds is added to your own Vdex, never to your team's…") with **Show My Vdex** (switches, then shows what the link holds) and **Cancel** (U3) |
| The TC Notes device link (`js/pages/tcnotes.js`, `js/link.js`) | Every log message over the link carries the space (`'personal'` or the team id), not only the greeting, which is sent once. The page tells `link.js` how to know the shown space (`spaceFrom(fn)`). A log from another space is refused, never merged, and `link.error` is `OTHER` ("The linked device is showing another Vdex than this one…"). In a team, nothing but the link's own control messages goes out until the other device's greeting names the same space; a greeting that names none (an older Vdex) ends the link with `OLDER` ("…runs an older Vdex, which cannot keep your team's Vdex apart from its own…"). A switch of space closes the link (U3) |
| `js/tutorials.js` | The set-up walkthrough, the money and timecode courses and their practice data belong to the personal space: each shows the personal space before it starts, and a switch is refused while `tourActive()` (U3). If the team is showing, `personalFirst(what)` asks first, in a sheet "Switch to My Vdex?" with **Switch to My Vdex** and **Not now**; Not now (or closing the sheet) starts nothing |

`js/search.js` follows the shown space: its index reads `store.db`, its placeholder names the space, and the lock's
"forget" drops it as today.

### 5.4 The PIN lock and the team's keys at rest

Every device has a PIN (`ensurePin()`), and the PIN's key already protects the personal data. The team's keys rest
under the same protection.

- `lock.orgKey()` resolves to a non-extractable AES-256-GCM key, or `null` (it is async):
  `HKDF-SHA-256(ikm = the lock's data key, salt = utf8('vdex-org'), info = utf8('vdex-org cache v1'))`. The data key
  does not change when the PIN is changed, so the cache survives a PIN change.
- With no PIN there is no data key. That happens only under the specs' `logi-lock-setup = skip`, and for the one visit
  where a first PIN could not be stored. Then `js/org/idb.js` uses a stand-in: a non-extractable AES key it makes and
  keeps in `logi-team`. When a PIN exists at a later open, everything is sealed again under `orgKey()` and the stand-in
  is deleted.
- **At the lock** (`lock.onLock(fn)`, new: `fn(true)` when the lock screen goes up, `fn(false)` at the unlock; today's
  `onChange` fires for neither), `space.js` closes the socket and pauses the outbox and the pulls. At the unlock it
  carries on.
- **When Vdex is only hidden, nothing is dropped.** The lock itself keeps its data key in memory while hidden and
  while locked, so dropping the team's keys would protect nothing, and it would break an upload in a background tab,
  the camera (the page is hidden while it is up) and the archive's Google sign-in window. What is at rest in
  `logi-team` is ciphertext at all times; nothing of a team is ever written in plain.
- **Guard points in `js/lock.js`** (track D1; each has a case in spec `133-org-store-lock`):
  1. `writeVault()` and `sealSync()` use `vaultRevision()` and the personal `serialize()`;
  2. `unseal()` compares `personalUpdatedAt()`;
  3. `wipe()` deletes IndexedDB `logi-team` and the cache `logi-org` (its `logi-` localStorage keys go with the rest);
  4. `store.eraseAll()` does the same, and its `KEEP` list does not hold `logi-space`;
  5. `onLock()` is called where `S.locked` changes.
  `vdex-org-status` and `vdex-org-asked` are not `logi-` keys and survive a wipe and an erase. That is meant: they say
  what the server offers and that the question was answered, nothing about a person.
- `idb.js` closes its connection on `versionchange`, so a wipe in one tab is not held up by another. A tab on an old
  build that erases leaves `logi-team` behind. A `logi-team` with no `logi-space` is an orphan only when it holds a
  verified head and no `draft` and no `joining` (or cannot be read at all). Then `space.resume()` (run at a start
  through first-use `carryOn()`, and by the shell on a device in a team) deletes it and its offline mark, and so do a
  start's draft, a join and a recovery before they begin (`tidy()` in `space.js`). A held start, a waiting join or a
  bare sign-in is kept.
- After a wipe or an erase the server still lists the device. The member joins again, which is routine, and drops the
  old device from Team → My devices.

### 5.5 IndexedDB `logi-team` (version 1)

Six object stores. Every value is `{ iv, ct }`, sealed with the cache key; the additional data is
`utf8(store + '\n' + key)`, so a value moved to another key does not open.

| Store | Key | Value (before sealing) |
|---|---|---|
| `meta` | a name from `META_KEYS`, or `chat:<room>`, `conflict:<blind key>`, `upload:<fid>` | see below |
| `recs` | the record's blind key | `{ s, rid, ver, e, hn, ct, ok, base?, local? }`: the sealed record as the server gave it; `ok` once verified; `base` and `local` while an edit waits (§8.8) |
| `log` | `n` | the log entry at `n`, as verified. Every entry is kept: `stateAt()` and the head checks of §8.3 need them |
| `out` | an increasing number | one thing to send: `{ kind: 'rec' \| 'msg' \| 'read', … }`, and `from` on what a follower tab handed over (§5.7). Log entries are not kept here: one refused with 409 is made again from the new head |
| `msgs` | `[room, seq]`, `[room, 'p', id]` for one not yet sent, `[room, 'j', id]` for a chat job (a photo being made smaller, a file being sent, §9.6) | the sealed message, `ok`, and for a pending one its plain form |
| `blobs` | `[fid, i]` | a chunk of a file being uploaded, a thumbnail, or a downloaded file of up to 8 MB kept for offline reading. What was kept for reading is pruned to 50 MB, oldest first; the chunks of an upload not yet finished are outside that count and never pruned |

`meta` values: `session` (`{ token, exp, ah, mid, tid }`), `device` (the two private keys as JWK, and the public
halves), `ring` (`{ scope: { epoch: { key, blind } } }`), `state` (the reducer's state at `head`), `head`
(`{ n, h }`, the highest log head this device has verified: it never goes down), `cursor`, `billing`, `draft` (a team
being started, §11.5), `joining` (a join that waits), `held` (requests `api.held()` keeps, §11.6), `standin` (the stand-in key of §5.4, the one
value that is not sealed), `notices` (new devices, conflicts, alerts not yet seen), `floors`
(`{ blind: ver }` for deleted records and `{ id: ver }` for messages: §8.9, §9.5), `settings`.

A conflict is kept under the record's blind key, so it follows the record through a change of keys (§8.6). A booking
the archive is due to take stays sealed in `recs` and is left off every list. Writes made with `tx()` are atomic: all
of them land or none does.

### 5.6 The switch, the Rolodex, tab memory and the slots

- **`logi-space`** in localStorage is `{ v: 1, tid, show: 'personal' | 'team' }`. It is there exactly while this device
  is in a team. It holds no name: the team's name is sealed in the cache and shows once Vdex is unlocked.
- **The switch** is a button `#orgSwitch` that `shell.js` puts in the top bar between the brand and the search. It shows
  the space's name (at 360 px and narrower, its first letter in a chip) and opens a small menu with two radio items:
  **My Vdex** and the team's name. The menu behind the hamburger gets the same two as rows. While the personal space
  shows and the team has unread messages, the switch carries a dot and its name says so.
- **Switching** (`window.vdexTeam.show('personal' | 'team')`), in this order, because a box that saves a moment after
  it is left would otherwise write a personal value into the team:
  1. refused, with a sentence, while a walkthrough runs (`tourActive()`);
  2. open sheets are closed (a sheet with something typed asks: **Back to the form** or **Discard**);
  3. the focused control is blurred, and one task is waited, so a deferred save lands in the space it was typed in;
  4. the call sheet's draft is committed (`commitDraft()`), the prompter is closed, the TC Notes device link is closed;
  5. the search forgets; `store.showSpace()` rebinds `db`; `logiShell.retab()` rebuilds the drum;
  6. the change is announced (`announce('Now showing …')`), and focus goes to the switch.
  Pages keep state of their own across redraws, so each resets it on the store's `'space'` event: Bookings (`S.view`
  back to the month, `S.id`), Venues (the view, `S.id`, the search), TC Notes (the log, the draft, what is pending,
  and the device link, which it also ends), and the Crew and Equipment filters (the search, and the role and "only"
  filter, or the category and place). These are U3's. The call sheet's draft and the prompter need no listener of
  their own: step 4 of the switch commits the draft and closes the prompter.
- **The team's sections**, in order (`TEAM_TABS`), alphabetical by the names shown as on the personal drum since Vdex
  1.7.14: Bookings, Budget (with Money, §15.17), Crew, Equipment, Field, Insurance, Settings, TC Notes, **Team**,
  Venues. Team stands in place of Me. A page of `PAGES` is left out when the member lacks it. Team, Field
  and Settings always show, so the drum never has fewer than three. Each section is the personal page's own module,
  drawn on the team's database.
- **Tab memory**: the personal space keeps `logi-tab` by section id (since 1.7.13; a number saved by 1.7.12 or earlier
  is read through the old order in `startAt()`). The team space keeps `logi-team-tab` by section id.
- **`window.logiGo(id)`** goes to a section of the shown space. For a section not on the team's drum `js/app.js` stays
  put, and the shell's wrapper (`logiGo.org`) toasts "<Page> isn't part of <team> for you."
- **Badges**: `rolodex.badge('team', n)` shows unread messages in the general chat plus booking chats on the Team tab;
  `rolodex.badge('bookings', n)` shows unread booking chats. As built the shell counts them itself, from
  `team.rooms()`.
- **`'org-change'`** is a window event the shell fires when a team opens, is shown or hidden, or is removed from the
  device: Settings → Account draws itself again on it.
- **`window.logiHook(name, …)`** is how start-up pages offer a place without knowing who fills it. `shell.js` sets it.
  Two hooks exist: `'booking'` (`root, b, go`), called where a booking's page is drawn, where the shell adds the
  **Chat** button with its unread count and the archive line (§14.1); and `'booking-row'` (`el, b`), called for each
  booking's row in the day and month lists, where the shell adds the unread count.
- **The menu's rows** are in `index.html`, which does not change: `shell.js` adds its two rows to `#menu .menu-list` by
  script. `js/menu.js` finds rows when it opens and needs no change (U1 checks; if it does need one, it is U1's).
- `#navSearch` sits inside the drum's binder: `logiShell.retab()` keeps it when the drum is rebuilt.
- **`window.vdexTeam`** is the shell's interface for pages and for track C. It is fixed here, so U and C build
  against it at the same time:

```js
window.vdexTeam = {
  id, name, me: { mid, role, pages },         // the team shown or joined; null fields until unlocked
  show(space),                                // 'personal' | 'team'  → Promise
  can(what),                                  // a page name, 'money', 'edit', 'admin'
  team,                                       // the Team of §25.9, for organisation modules
  member(mid),                                // { mid, name, email, role, pages, devices } from the directory
  members(),                                  // every member, the admin first
  billing(),                                  // the last billing state heard (§12)
  on(event, fn),                              // 'change' | 'unread' | 'billing' | 'refused' | 'conflict' | 'notice' → off()
  unread(room),                               // { n, mention } for a room; with no room, the totals
  // slots track C fills (js/org/chat.js, js/org/archive.js); U draws a "could not be loaded" line if the import fails
  chatSlot(el, { room, compact }),            // mounts a thread; → destroy()
  openChat({ room, title }),                  // the thread in a sheet
  chatCard(el),                               // the Team page's General chat card (latest lines, a composer)
  archiveCard(el),                            // the Team page's Archive card (admin)
  everythingButton(),                         // the Download everything button
  offers(el),                                 // what the last week's banner and sheet offer (archive, Download everything)
  roomOf(booking),                            // the booking's chat room id; '' until the booking has been sent once
  paused,                                     // the server last said teams are switched off for now
  sell(),                                     // true only where Buy, prices and seats may be drawn (§12.9)
};
```

  As built (§25.14): `unread()` with no room gives `{ n, mention, bookings }` (`bookings`: the part of `n` in booking
  chats); `on()` takes only the six events above (a page listens to `alert`, `gone` and `sync` through `team.on`).
  `sell()` is false in a store app, and elsewhere true only while the server's last billing view said `sell: true`.
  Since X2 every road that brings billing (the sync answer, the `bill` frame, `GET billing`, the POST /teams answer)
  carries the device's own view with `sell` in it (§12.5), so `sell()` is true for an admin on the website or desktop
  while Vdex sells teams, and false for everyone else.
  The unread totals come from `chat.unread()` once `chat.js` has arrived (until then the shell counts what the device
  holds by the same rules). The switch's dot also stands for changes waiting to be sent and notices not yet read, and
  its name says each. The Team tab shows its unread count, or a dot when there is none and bookings wait to be
  archived (`archive.waiting()`); its name says both ("…, 3 unread, 2 bookings are ready to archive, …").
  The Team page's module also gives `line()`: why this device's changes cannot reach the team now (the read-only or
  over-seats sentence, and "N changes made on this device wait…"), or `''` while they can. U2 built it; X3b draws it
  near the switch and where a member types.
  Each slot fetches its module once; where it cannot be fetched the place says so with **Try again**.
  When a pull or another tab brings records in, the shell redraws the shown page on the team's `change` event (it
  calls `store.touch()` when the event names records or the log, as `shell.js` does with `t.on('change', redraw)`):
  pages need no listener of their own, and the store itself does not redraw for the team.
  A redraw never lands under a finger: `unpressed(draw)` in `js/util.js` waits while any press is held anywhere on the
  page (up to 0.7 s from the press: one `pointerdown` listener on the document, in the capture phase) and runs one
  redraw for many asked meanwhile; `js/app.js`'s redraw, the Team page's parts, `chat.js`, `archive.js`'s card and
  offers, the member sheet and Account use it. A redraw keeps what is typed, the focus and the selection
  (`redrawKeeping`, which restores the selection even when the text did not change). The press fix is built on
  `work/org-u3fix` and is being checked; it is not yet merged (§22.5).

  Track C's modules export exactly: `chat.js`: `start()`, `slot(el, opts)`, `open(opts)`, `card(el)`, `unread(room)`;
  `archive.js`: `start()`, `card(el)`, `everythingButton()`, `offers(el)`, `waiting()`, `bannerText(b)` (and the pure
  `silentPick()`, the automatic run's choice of token, which spec 195 checks).
  `shell.js` calls both `start()`s once the team is open (after `space.resume()`, a start, a join or a recovery), as
  `Promise.resolve(m.start()).catch(…)` inside a `try`, so a start that fails at once or later is caught and logged.

### 5.7 Two tabs of Vdex at once

- One tab at a time runs the team's engine. It holds the Web Lock `vdex-team` (exclusive) and is the **leader**: it
  owns the socket, the pulls and the outbox.
- Other tabs are **followers**. They read `logi-team` and hand their edits over: a follower writes an `out` item that
  carries `from` (the version its edit started from), and says so on the BroadcastChannel `vdex-team`. **Only the
  leader writes `recs`**: it merges what a follower handed over onto what it holds with `merge3()`, never by putting the
  follower's whole body in place, and then drains. When the leader takes something in, it says which records and rooms
  changed, and followers read those again. A follower's read mark goes the same way (`read` with `from`).
  After each pull the leader also says `{ t: 'sync' }`, so a follower's open threads ask for their newest page as the
  leader's do; a follower asks for a room's newest page through the leader (`x.tail(room)`), which fetches it and tells
  every tab which room changed.
- When the leader's tab closes, the lock passes to a follower, which becomes the leader.
- Leaving, a removal and an erase are broadcast: every tab lets go of the team at once and writes nothing more.
- A held leave (§11.7) is kept in the cache's meta `held`, which every tab reads: each tab asks `stillHeld('leave')`
  once the entry is signed and just before it is sent (`extra.still()`, §8.8), so a leave stopped in one tab is sent by
  none. **Stay in the team** in any tab clears it and says `{ t: 'leave-cancel' }`, and every other tab stops the leave
  it holds.
- Without `navigator.locks` (Safari before 15.4) a second tab cannot open the team space. It says "Your team is open in
  another tab of this browser" and offers the personal space. (A heartbeat, written every 5 s, tells it so; the second
  tab's open fails with `CacheError('tab')`.)
- The personal space's two-window rules (the `storage` listener, `takeDisk()`) are untouched.

### 5.8 Start-up order (`js/app.js`)

Nothing organisational runs on a personal start. The whole change to the start path is this, placed after
`await lock.ensurePin()` and before the tabs are made:

```js
// Near the top, before lock.gate(): a team's link leaves the address bar at once and is kept in memory only.
const parkTeam = () => { const m = /^#team=(.+)/.exec(location.hash); if (m) { window.__vdexLink = m[1]; history.replaceState(null, '', location.pathname + location.search); } return !!m; };
const teamLink = parkTeam();
// … the lock, the terms and the PIN …
// Vdex for Organisations. Nothing is fetched unless this device is in a team, was told teams are on, or was opened
// by a team link. Only a device in a team waits, and only for its own cache (its files are kept offline).
const orgAt = k => { try { return localStorage.getItem(k); } catch { return null; } };
const inTeam = !!orgAt('logi-space');
const orgBoot = () => import('./org/boot.js').then(m => m.boot(), () => null);
let org = inTeam || orgAt('vdex-org-status') || teamLink || (window.vdexDesktop && window.vdexDesktop.org) ? orgBoot() : null;
```

- a `#team=` fragment is taken out of the address at once and kept in memory only (`window.__vdexLink`), before
  the lock screen is drawn, so the link's key is never shown behind the lock or kept in history; `boot()` takes it from
  there and clears it;
- where the drum is made: `if (inTeam) await Promise.race([org, new Promise(r => setTimeout(r, 1500))]);`. **A device
  in no team never waits**: there `boot.js` loads beside the start, from the network, and whatever it shows comes
  after the page is drawn. A device in a team has `boot.js` and the rest in its offline copy (`ORG_SHELL`), so this
  wait is for the device's own cache, never for the network, and it ends after 1.5 s (`TIMES.earlyMs`) whatever
  happens;
- where the first start begins the set-up walkthrough (today a plain 700 ms timer): the walkthrough **waits for the
  licence's status answer, 2 seconds at most** (`TIMES.firstUseWaitMs`; the answer is what says whether organisations
  are on, and in practice it is there sooner), so the first-use question comes before the walkthrough where
  organisations are on:

```js
if (firstStart) { const t0 = Date.now(); Promise.race([store.licenceKnown(), new Promise(r => setTimeout(r, 2000))]).then(async () => {
  if (!org && orgAt('vdex-org-status')) org = orgBoot();
  const o = org && await Promise.race([org, new Promise(r => setTimeout(r, 2000 + t0 - Date.now()))]); if (o && o.flow) await o.flow;
  setTimeout(() => startTour(), Math.max(0, 700 - (Date.now() - t0))); }); }
```

  On a first start the licence is therefore asked for at once, not at the idle moment. If the answer takes longer than
  2 s the walkthrough starts, and the question is offered when the walkthrough ends. The wait for `boot.js` itself
  is inside the same 2 s. This timing is the one thing a
  personal first start does differently while `ORG` is unset (the walkthrough starts when the licence is known,
  between 0.7 and 2 s after the app is drawn);
- `hashchange`: a `#team=` fragment put on an open page starts `orgBoot()` as `#add=` starts its sheet.

`boot.js` imports nothing and is under 6 KB. It does nothing unless `window.logiShell` exists (§4.2). `boot()`:

1. **In a team** (`logi-space` is there): imports `shell.js` and `space.js`, opens the cache, and if `show` is `team`
   shows the team before the first page is drawn (it hands `logiShell` the team's sections, which `js/app.js` then
   builds the drum from). After `TIMES.earlyMs` (1.5 s) the start stops waiting: the personal space is drawn, and the
   team opens when it is ready. A team that opens later than that while a sheet of the person's own Vdex is open is
   not put on show under it: it waits behind the switch, and a toast says it is open. It remakes the marker cache
   `logi-org` if the browser dropped it. It never waits for the network; the first pull runs after the page is
   drawn.
2. **A team link** (`#team=…`, kept by `js/app.js` as above): asks `GET /org/status`. On `off` it
   does nothing more, keeps nothing, and resolves at once (the request runs beside the start, not before it). On any
   other mode it opens the first-use flow at Join or Start, once the app is drawn.
3. **Told that teams are on** (`vdex-org-status`): sets `window.vdexOrg = { account() }`, so Settings draws an Account
   section (§15.2), and, on a first start, asks the first-use question (§15.1). Nothing is fetched but `boot.js`.
4. Resolves, with `{ flow }` when it opened the first-use flow on this start (a promise that settles when that flow
   is closed), so the set-up walkthrough comes after it. Any failure resolves too: a team that cannot load never
   stops Vdex from starting.

On a brand-new device nothing is known yet, so there is no hint and no import. The answer arrives with the licence's
status request, which the first start waits for (above); `js/app.js` then starts `boot.js`, which asks the first-use
question. Later answers (a device that was open before `ORG=on`) reach `boot.js` through `js/licence-web.js`; it asks
nothing of someone already using Vdex (§15.1).

**Offline copy.** `tools/stamp-build.mjs` writes two lists into `sw.js`: `SHELL`, which leaves out everything under
`js/org/`, `js/pages/team.js`, `js/zip-write.js` and every top-level page named `org-….html`; and `ORG_SHELL`, which is
exactly those. The rules (D1):

1. **`logi-org` is a marker only**: an empty cache whose presence says "this device is in a team". A device makes it
   when it joins or starts a team, remakes it at every start in a team, and deletes it when it leaves. The service
   worker's tidy (`dropOld`) keeps it, as it keeps `logi-share`.
2. **While the marker exists**, `ORG_SHELL` counts as the app's own files: precached at install, put back by `refill()`,
   served from this build's cache only. The device asks the worker to fetch the list when it first joins (a message).
3. **While it does not**, a request for an `ORG_SHELL` file goes to the network and is **not kept**. (Today any file
   outside `SHELL` is served stale-while-revalidate and stored in the build's cache; for some 25 modules that depend
   on each other that would let one cache hold a mix of builds.)
4. `tools/stage-site.mjs` and spec 99 check `ORG_SHELL` against the published files as they check `SHELL`; spec 30's
   list of "every script" becomes the two lists together.

So a personal user's update downloads none of it, and a team's device has all of it offline, as one build. A service
worker from before the split does nothing harmful: no organisation code runs on a page it controls.

---

## 6. Keys

### 6.1 Encodings and identities

- **Bytes in JSON** are base64url without padding (`b64u`). **Text to sign or hash** is canonical JSON: keys sorted,
  no spaces, UTF-8 (`canon()`), behind a purpose line from `SIGN`. `canon()` refuses what does not have one form: a
  lone surrogate in a string, a number that is not finite, `undefined`, anything that is not plain data.
- **A hash of a signed thing leaves its signature out.** An ECDSA signature has two valid forms, so a hash that
  covered it could be changed by anyone. `prev`, `head` and the team id are hashes of the entry without `sig`.
- **Hash lengths.** `hashOf()` returns the full 43 characters of a b64u SHA-256. `prev`, `state.head` and the `h` of
  every `head: { n, h }` are full. `hh` in a record or message, and the 22 characters after `t_` in a team id, are
  its first 22 (`CHARS` in `proto.js`).
- **Primitives** (Web Crypto only, the same calls in every supported browser, in workerd and in Node):
  - signatures: **ECDSA, P-256, SHA-256**; the signature is the 64 raw bytes `r ‖ s` Web Crypto gives;
  - key agreement: **ECDH, P-256**, `deriveBits` 256;
  - derivation: **HKDF-SHA-256**; hashing: **SHA-256**; keyed hashing: **HMAC-SHA-256**;
  - sealing: **AES-256-GCM**, a 12-byte nonce, a 16-byte tag.
- **Why P-256 and not X25519 and Ed25519.** Safari 15 and 16, which Vdex supports, have neither in Web Crypto.
  `vendor/ed25519.js` can sign in script, but a key it signs with is plain bytes that script can read and copy.
  P-256 keys can be made non-extractable everywhere. **Ed25519 stays where it is today**: the shop's key signs licence
  tokens and status notes, and `vendor/ed25519.js` checks those where the browser cannot. The organisation code never
  loads it.
- **A device** has two key pairs, made on the device: `sign` (ECDSA) and `dh` (ECDH). Public keys travel as the 65 raw
  bytes of the uncompressed point. The private keys are made extractable once, exported as JWK, sealed under the
  cache key into `meta.device`, and from then on imported as non-extractable for use.
- **A private key that travels** (the recovery keys, a join link's keys: made in one browser, opened in another) is
  carried as its 32-byte number `d` and imported as JWK `{ kty: 'EC', crv: 'P-256', d, x, y }`, with `x` and `y` from
  the public half the log holds. PKCS#8 is not used: its import has failed between engines before. Spec 130 needs
  fixture keys made in Safari and in Firefox to prove the import in each direction; until someone supplies them, that
  case is on the owner beta's list (§20.4).
- **Ids**: `did = 'd_' + b64u(SHA-256(sign.pub ‖ dh.pub))[0..22)`. `mid = 'm_' + 16 random b64u characters`, chosen by
  the admin's device at the invitation. `tid = 't_' + b64u(SHA-256(utf8(canon(genesis entry without sig))))[0..22)`. A team's id
  is therefore fixed by its first entry, and a device can check any log against the id it joined.
- **An address's hash**: `ah = b64u(HMAC-SHA-256(k_addr, lower-cased address))[0..22)`, made by the server only, with
  `k_addr` from `ORG_SECRET`. Devices treat it as an opaque name. The address itself lives in the sealed directory.

### 6.2 Every key

| Key | Made by | Held by | Used for |
|---|---|---|---|
| Device `sign` | the device | that device (sealed at rest) | Signing log entries, records, messages, wraps, join requests |
| Device `dh` | the device | that device | Receiving wraps |
| Scope key `K[s][e]`, 32 bytes, for each scope `s` and epoch `e` | The device that starts the team (epoch 1), or that rotates | Every device of every member who holds the scope | Root for that scope and epoch |
| Scope blind key `B[s]`, 32 bytes, one per scope, never rotated: a new key of the scope is made beside the blind key the scope already has | The starting device | The same devices; it travels in every wrap | Scrambling record ids for the server |
| Record key | `HKDF(K[s][e], salt = '', info = 'vdex-org rec key v1')` | derived | Sealing records |
| Message key | `HKDF(K[s][e], '', 'vdex-org msg key v1')` | derived | Sealing chat messages |
| File key, 32 random bytes per file | The uploading device | Inside the message that carries the file | Sealing that file's chunks |
| Key check `kc` | `kcOf(K[s][e], B[s])`: the check of the key and the blind key together (`K[s][e] ‖ B[s]`), 22 characters | in the log, public | Lets a device tell a right key, and a right blind key, from a wrong one. 128 bits, so nobody can find two keys with one check. A key whose wrap opens and whose `kc` checks is always taken: an epoch that came with a different blind key keeps that blind key beside the ring (`blinds`, `blindAt()`, `ringWith()`, §25.1), and when that epoch is lower than any held, its blind key becomes the scope's and places are worked out again (`x.reblind`). Since the check covers the blind key, no such key is refused for differing from another |
| Recovery key pair (`sign`, `dh`) | The admin's device at the start | Sealed in the recovery bundle on the server; opened only by the recovery secret | Admitting a new admin device; receiving a wrap of every scope |
| Recovery secret, 20 random bytes | The admin's device | The admin, on paper. Never stored (decision 18) | Opening the bundle |
| Link key pair, link secret | The admin's device, for one invitation | In the join link's fragment | §6.7 |
| Cache key | `lock.orgKey()` | memory, while unlocked | Sealing `logi-team` |
| Server keys | the Worker | the Worker | From `ORG_SECRET`, which never changes: `k_addr`, `k_mail`, `k_sso` (company sign-in: the seal on a sign-in's state and on a client secret). From `ORG_TOKEN_SECRET`, which can be changed: `k_token`, `k_ticket` (during a change, also from `ORG_TOKEN_SECRET_OLD`, for verification only). HKDF with a label each; none leaves the server |

### 6.3 Keys at rest and the PIN

§5.4. In short: device private keys and the ring of scope keys are in `logi-team`, sealed under the cache key, which
comes from the lock's data key, which the PIN (or the enrolled fingerprint or face) unwraps.

### 6.4 Wrapping a scope key for a device

A wrap gives one device one scope's key for one epoch. Layout (`VXW1`, 166 bytes, with the signature beside it):

```
magic 'VXW1' (4) | scope id (1) | epoch (u32 BE, 4) | ephemeral ECDH public key (65) | nonce (12) | ct (64 + tag 16)
plaintext = K[s][e] (32) ‖ B[s] (32)
key  = HKDF-SHA-256(ikm = ECDH(ephemeral private, recipient dh public), salt = SHA-256(ephemeral pub ‖ recipient dh pub),
                    info = utf8('vdex-org wrap v1'))
aad  = utf8(canon({ t: tid, s: scope, e: epoch, to: did, by: did of the wrapper }))
```

The wrap travels as `{ s, e, to, by, ct, sig }`, with `sig` the wrapper's ECDSA signature over
`'vdex-org wrap v1\n' + canon({ t, s, e, to, by, h: b64u(SHA-256(ct)) })`.

- **The server checks** (it cannot open a wrap): `by` is a device in the log's state that holds scope `s`; `to` is a
  device that holds scope `s`; `e` is the scope's current epoch, or an older epoch the device lacks; the signature.
- **The device checks** on receipt: the signature and that `by` held the scope (`checkWrap(state, wrap)`); then that
  the wrap opens and that the opened key's `kc` equals the log's `kc` for that scope and epoch (`unwrap()`, which is
  given `state.kcs[s][e]` and returns no key that fails it). It keeps only keys for scopes its member holds. The
  signature is checked before anything is opened.
- **The server keeps one wrap per key, device and sender** (`(s, e, to, by)`), and gives a device all of them. One
  good wrap is enough, so a bad one from one sender cannot stand in a good one's way.
- **A wrap that fails** (`sig`, `kc`, `open`, `writer`) is reported: `POST /org/t/:t/wraps/refuse`
  `{ s, e, by, why, at, sig }`, signed by the receiving device over
  `'vdex-org refuse v1\n' + canon({ t, s, e, to, by, why, at })`. The server deletes that wrap, never takes that
  sender's wrap for that key and device again, and the need shows again for every other holder.
  Refusals are counted **per sending member and refusing member**: after 3 (`wrapRefusals`) that sender's wraps are
  no longer taken for that receiver's devices, until the admin has looked. Other members' devices still take them,
  so a receiver that lies about good wraps silences nobody but itself. The admin sees "<receiver>'s Vdex refused
  keys sent by <sender>'s", with both named (a `wrap-refusals` notice). **An admin device's wrap is always taken.**
  This is SEC-08. A silenced sender's wraps are left out quietly: posted with log entries they count as given
  (another holder supplies that need), and `POST log` is never refused for them. Only `POST wraps` with nothing but
  silenced wraps answers `wrap-refused`.
- **A device wraps only from its own verified log**: for recipients, and with `dh` keys, that are in its own state.
  The server's `needs` list only tells it where to look; a need its own state does not show is ignored.
- **Needs.** The reducer says which devices lack which keys (`needs(state, have)`). Any open device that holds the key
  supplies it: it wraps and posts. So a new member's keys come from whichever team device is open.
- **A new key of a scope comes with its wraps for every holder at once** (the rotation's `POST log`, up to 2,000
  wraps): a holder left out is refused with `bad-wrap`, why `missing`. A new recovery key comes with a wrap of every
  scope at every epoch the same way.
- **The device that makes a scope key also posts a wrap of it to itself**, at the genesis and at every rotation.
  `needs()` lists the maker like any other holder until a wrap for it is there, and its own wrap is how that device
  gets the key back after its cache is lost.
- **Older epochs.** A device new to a scope needs the older epochs too, to read what is already there. Holders wrap
  every epoch they hold that the newcomer lacks.
- **A key nobody gave an admin's device** (ruling 5; `lostKeys()` in `sync.js`). An admin's device that, after a whole
  pull, holds no key for a scope's newest epoch although it held the scope when that key was made (a wrap missing or
  refused) makes the next key itself, with wraps for every holder, once for that epoch (the rotation is taken only
  while the scope is still at that epoch), and raises a `lost-key` notice naming the device that made the key (§22.5).
  A scope that is due is left to the ordinary rotation. A rotation refused or not reached is tried again after the next
  whole pull, with no backoff of its own (left for the final review, §22.5).

### 6.5 Safety codes

A device's safety code is 25 digits in five groups:
`h = SHA-256(utf8('vdex-org safety v1\n' + tid + '\n' + did))`; group `i` is the 16-bit number at bytes `2i..2i+1`,
written as 5 digits. It is shown on the device itself (Team → My devices) and beside each device in the admin's list
and in every new-device notice. Two people compare them by voice or side by side. A match proves the device in the log
is that physical device.

### 6.6 Recovery (decision 18)

- **At the start** the admin's device makes the recovery secret `R` (20 random bytes) and shows it as 32 characters of
  Crockford base32 in 8 groups of 4. The person types it back; the form takes any spacing and case, and reads `O` as
  `0` and `I` and `L` as `1`. Only then can the start go on.
- It makes the recovery key pair and the **bundle** (`VXB1`):
  `magic (4) | salt (16) | nonce (12) | AES-256-GCM(key = HKDF(R, salt, 'vdex-org recovery v1'), d of sign (32) ‖ d of dh (32))`
  (112 bytes: 4 + 16 + 12 + 64 + 16).
  The bundle goes to the server with the genesis. The public halves and a key check of `R` go in the log
  (`kc = b64u(HKDF(R, no salt, 'vdex-org kc v1', 16 bytes))`). The bundle and the package carry no additional data.
- `R` is never stored and never shown again. Team settings offers **Make a new recovery key**, which shows a new one,
  has it typed back, and appends a `recovery` entry with a new bundle **and with wraps for the new recovery `dh` key of
  every scope at every epoch** (the admin's device holds them all; the server counts them and refuses the entry with
  `bad-wrap` if one is missing). The entry makes every scope due: the old paper, with the server's old bundle and
  wraps, could otherwise open what is written next.
- Every rotation and the genesis wrap each scope's key for the recovery `dh` key too (a wrap with `to: 'recovery'`).
- **Recovering** (a new device, every admin device lost): sign in with the admin's address → choose "I have the
  recovery key" → type `R` → the device fetches the bundle, the recovery wraps and the log
  (`GET /org/t/:t/recovery`, for a sign-in with the admin's address) → opens the bundle, checks the public halves
  against the log, appends `admit` with `via: 'recovery'` signed by the recovery `sign` key, and opens the recovery
  wraps. `openRecovery()` does not trust that the private numbers match the log's public halves: it signs and
  verifies with the log's `sign` key and makes one ECDH round trip with the log's `dh` key, else `KeyError('open')`
  (`openLink()` the same). **That admission removes every other device of the admin** (they are lost, or stolen), and is not held to the
  five-device limit. Then the recovered device, and only it, must at once, **in this order**: append `recovery`
  (a new recovery key; the old one is used up), **then** rotate every scope. A `recovery` entry makes every scope due,
  so the other order would rotate everything twice. The screen walks through both and does not open the team before
  they are done.
- A wrong `R` fails to open the bundle; the server counts tries (5 a day for a team).

### 6.7 The optional join link (decision 5)

On the invitation sheet the admin can tick **Make a join link**. The device then:

1. makes a link key pair (`sign`, `dh`) and a 16-byte link secret `L`;
2. puts the link's public halves and an expiry in the `invite` entry (`link: { sign, dh }`);
3. wraps, for the link's `dh` key, the keys of the scopes the invitation grants (wraps with `to: 'link:' + mid`);
4. uploads a **package** (`VXP1`): the link's two private numbers (`d`, 32 bytes each) sealed under
   `HKDF(L, salt, 'vdex-org link v1')`, laid out as the bundle is;
5. shows the link: `https://vdex.crowmade.app/index.html#team=` + b64u of `tid ‖ mid ‖ L`. The admin sends it
   themselves, by a channel they trust. The server never sees `L`: a fragment is not sent.

The invited person opens the link, signs in with the 6-digit code as always, and their device fetches the package,
the link's wraps and the log (`GET /org/t/:t/pack/:mid`, for a sign-in with the invited address), opens it with `L`, checks the keys against the log's `invite` entry, and appends its own `admit` with `via: 'link'`,
carrying a signature by the link's `sign` key over `'vdex-org link v1\n' + canon({ t, mid, did, prev })`. No other
device has to be open, and the server is trusted for nothing.

- A link is used once: after its `admit`, the reducer takes no other, and the server deletes the package and wraps.
  **Its scopes fall due then too**: the link went through a channel Vdex does not control.
- **While a link is open, every rotation of a scope it carries wraps the new key for the link** (`to: 'link:' + mid`),
  as for a device. Otherwise the link would open nothing after the first rotation.
- The page takes the fragment out of the address at once (`history.replaceState`), before anything else runs.
- **Cancelled or expired, a link's scopes fall due** (§7.4), because whoever holds the link and the server's copy could
  open the wraps. Expiry is the log operation `lapse`, which **any member's device** signs once the time has passed,
  and which a device signs before it sends anything in those scopes. This is SEC-07.
- Keys opened from a package are kept only where they match the log (`kc`), and only for the invitation's own pages.

---

## 7. The team log: signed, ordered membership

### 7.1 Entries

```js
{ v: 1, t: 't_…',          // the team ('' in the genesis, whose hash makes the id)
  n: 12,                   // position, from 0
  prev: '<b64u SHA-256 of utf8(canon(entry n-1 without sig))>',   // '' in the genesis
  at: 1796212345678,       // max(the signer's clock, the previous entry's at + 1)
  by: 'd_…',               // the signing device ('recovery' for a recovery admission; a link admission is signed by the device it admits)
  op: 'invite', body: { … },
  sig: '<b64u ECDSA over "vdex-org log v1\n" + canon(entry without sig)>' }
```

An entry is at most 8 KiB. The log holds no names, labels or addresses.

- **Time.** A signer sets `at` to its clock, or to one past the entry before if its clock is behind that. So a device
  with a slow clock can always append, and one fast clock cannot stall the others. The server refuses an entry whose
  `at` is more than 10 minutes ahead of its own clock, unless it is exactly one past the entry before; it sets no
  lower bound, so a start sent again hours later (§11.5) is still taken. Entries other than the genesis are signed
  when they are sent, never held signed.
- **Size.** A log holds at most 20,000 entries (`logEntries`). So that no member can fill it, the server counts, for
  each member and day: `drop` and `leave` entries signed by that member's devices, and `admit` entries that let in a
  device of that member, whoever signed them. At most 30 in all (`logPerMemberDay`), of which at most 5 admissions
  (`admitsPerMemberDay`). **`rotate` and `lapse` are never counted** (they are work a device does for the team, often
  because of what someone else did), and **an admin device's entries are not limited by day**. Admin devices' entries
  are also taken up to 2,000 past the limit (`logAdminExtra`), so the admin can always remove and rotate.

### 7.2 Operations

| `op` | `body` | Who may sign |
|---|---|---|
| `genesis` | `{ admin: { mid, ah }, device: { did, sign, dh }, recovery: { sign, dh, kc }, scopes: { <scope>: { kc } … all eight }, admit: 'auto', terms: ORG_TERMS_VERSION }` | The device it names |
| `invite` | `{ mid, ah, pages, exp, link?: { sign, dh } }`. `exp` is the admin device's own clock plus at most 14 days | An admin device |
| `uninvite` | `{ mid }` | An admin device |
| `lapse` | `{ mid }`; valid only when `at` is past the invitation's `exp` (the server also checks its own clock) | Any member's device |
| `admit` | `{ mid, device: { did, sign, dh }, via, req?, proof? }`. `req` is the new device's own signed join request (§11.3), required for `auto` and `admin` | `auto`: any member's device. `admin`: an admin device. `link`: the new device itself, with `proof`. `recovery`: the recovery key |
| `drop` | `{ did }` | A device of the same member, or an admin device |
| `remove` | `{ mid }` | An admin device; never the admin's own `mid` |
| `leave` | `{}` | A device of the leaving member; never the admin |
| `pages` | `{ mid, pages }` | An admin device |
| `rotate` | `{ s, e, kc }`, with `e` the epoch before plus 1 | A device that holds scope `s` |
| `settings` | `{ admit: 'auto' \| 'strict' }` | An admin device |
| `recovery` | `{ sign, dh, kc }`; comes with wraps for the new key of every scope at every epoch | An admin device |
| `terms` | `{ v }` | An admin device |
| `end` | `{}` | An admin device. Nothing follows it |

### 7.3 The reducer, grants and admission rules (`js/org/log.js`, the same file on both sides)

`reduce(state, entry) → state`, or throws an `OrgLogError` with a code. `verify(entries, tid) → state` checks the chain
from the genesis. The state:

```js
{ tid, n, head, at,                               // head: hashOf(the last entry), 43 characters; at: the last entry's time
  admin: 'm_…', admit: 'auto',
  members: { 'm_…': { ah, role, pages, state: 'invited' | 'member' | 'gone', since, exp?, link?: { sign, dh, used },
                      devices: { 'd_…': { sign, dh, since } } } },
  seen: { 'd_…': true },                          // every device ever admitted, the genesis's included; never shrinks
  scopes: { bookings: { e: 3, kc, since, due: false }, … },
  kcs: { bookings: { 1: kc, 2: kc, 3: kc }, … },  // every epoch's key check
  recovery: { sign, dh, kc, used: false, did? }, terms, ended: false }   // did: the recovered device, while used is true
```

A member's and a device's `since` is the `at` of the entry that made it. States are deeply frozen: `reduce()` returns
a new one.

Rules, each with a spec case that takes it out and sees a forged log accepted:

1. The chain: `n` counts up by one, `prev` is the hash before, `t` is the team id, `at` is later than the entry before.
2. The signer `by` is a device in the state before the entry, and its signature checks with that device's `sign`
   key. Three exceptions: the genesis (signed by the device it names), an `admit` via `link` (signed by the device
   it admits, with the keys in the entry), and an `admit` via `recovery` (`by` is `'recovery'`, signed by the
   recovery `sign` key in the state).
3. Only an admin device signs the operations marked so. There is one admin, the genesis's.
4. `invite`: `mid` is new; `pagesOk(pages)`; `exp` is at most 14 days after `at`.
5. `admit`: the member is `invited` or `member`, and has fewer than 5 devices (`devices`); the device id matches its
   keys; **the device id was never in this log before** (it is not in `state.seen`; a dropped device cannot come back under
   its old keys). For a
   member still `invited`, `at` is not past the invitation's `exp`. For `auto` and `admin`, `req` is there: the
   device's own signed join request, checked with `device.sign`, whose `t`, `mid`, `did` and keys equal the entry's. So
   nobody can sign a device in under a member's name with keys of their own choosing unless that device asked for
   exactly that. And by `via`:
   - `auto`: the team's `admit` is `auto`, **and `mid` is not the admin**. A device for the admin is let in only by an
     admin device (`via: 'admin'`) or by recovery. An admin right can therefore never be handed out without the admin's
     own tap.
   - `admin`: an admin device signed. In strict mode this is the only way besides link and recovery.
   - `link`: the member is `invited` with a `link` not yet used and not expired; `proof` checks with the link's `sign`
     key; the signer is the new device. The link's scopes become `due`.
   - `recovery`: `mid` is the admin; the signature is the recovery key's; `recovery.used` is false; it sets `used`. It
     is not held to the device limit, and **it removes every other device of the admin**.
   The first admission turns `invited` into `member`. **By whatever route it came, it closes an open join link of
   that invitation and makes the link's scopes `due`**: the link would otherwise stay a recipient of wraps for ever.
6. `drop`, `remove`, `leave`, and `pages` that take a page away: every scope the device or member held becomes `due`.
7. `uninvite` and `lapse` of an invitation with a link: the link's scopes become `due`. `lapse` is valid only when
   its `at` is past the invitation's `exp`. (A device decides when to sign one from its own clock:
   `dueFor(state, did, now)` compares `exp` with `now`, never with the log's times.)
8. `rotate`: the scope is `due`, or the signer is an admin device; `e` is the next epoch; clears `due`.
9. After a `recovery` admission every scope is `due`, and no operation but `rotate` and `recovery` is taken, **and
   those only from the recovered device**, until a `recovery` entry replaces the used key. A `recovery` entry makes
   every scope `due`.
10. After `end`, nothing.

Helpers every track uses: `scopesOf(state, did)`, `roleOf(state, did)`, `holders(state, scope)`,
`dueFor(state, did, now)` (the due scopes this device may rotate, and the invitations past their `exp` by `now`, the
device's own clock), `needs(state, have)`,
`checkWrap(state, wrap)`, `stateAt(entries, n)` (the state as it was at entry `n`, for judging old writers).

Seats, trial and billing are **not** in the reducer: the server refuses an `invite` it has no seat for, with its own
codes, before the reducer runs (§12.8).

### 7.4 Rotation, checkable from the log

- A scope is `due` when someone who held its key should no longer read what is written next.
- A device that holds a due scope rotates it **before it sends anything sealed with that scope** (and posts a wrap
  of the new key to itself with the others, §6.4): it makes a new key,
  appends `rotate` with the new `kc` (over the new key and the scope's unchanged blind key, §6.2), and in the same
  request posts wraps of the new key for every device that holds the scope, for the recovery key, and for every open
  join link that carries the scope. The server refuses a rotation that leaves a holder out (`bad-wrap`, why
  `missing`). `outbox.js` holds back items
  of a due scope until the rotation is in.
- The server refuses a record or message sealed with an epoch older than the scope's current one (`epoch`), and one
  for a scope that is `due` (`epoch`, with `due: true`), so nothing new is written under a key a removed member holds.
- Old epochs' keys are kept by devices to read old records. A record is sealed again under the current epoch the next
  time it is changed.
- Everything about a rotation can be checked from the log: who rotated, when, and the new key's check value.

### 7.5 What the server checks when appending

`POST /org/t/:t/log` `{ prev, entries: [ … ], wraps?: [ … ], bundle?, pack?, mail? }`:

1. the token's device is in the state: the log answers members' devices only. Anyone else is told what `sync` would
   tell them (`forbidden`, or `removed` with the entries up to their removal), with one exception: the single entry
   that admits this very device by a join link or by the recovery key, from a token whose address that admission is
   for. Such a caller (a `stranger`) is never shown the head or an entry, and what it is refused for counts against
   its sign-in. The request's `prev` is the current head, or `409 head` with the entries since (to a member only);
2. each entry runs through the same `reduce()`: a refusal is `422 bad-entry` with the reducer's code;
3. its own rules: seats for `invite` (§12.8); the read-only rules (§12.7: while read-only, only `drop`, `remove`,
   `leave`, `uninvite`, `lapse`, `rotate`, `recovery`, `end` are taken); the time rule of §7.1 (`at` not more than 10 minutes ahead of its
   clock);
4. **an `admit` via `auto` or `admin` is taken only if `joins` holds this `did` for this `mid`**, stored by
   `POST /join` under a token whose address is that member's and whose device is this one; the row is deleted in the
   same transaction; else `forbidden`. (The reducer's `req` check stops a member; this stops a member who forges a
   request for someone else's name: the server knows which address really asked.) An `admit` via `link` or `recovery`
   needs a token whose address is the invitation's, or the admin's. **An `admit` of a member still `invited` is
   refused (`expired`) when the server's own clock is past the invitation's `exp`**, whatever the entry's `at` says
   (a link's holder could otherwise sign an old time), as `lapse` needs the server's clock past it;
5. for a member's first `admit`, the Mailbox claims the address for this team (`other-team` if another team has it);
6. the wraps are checked against the state **after** the entries (§6.4); a `recovery` entry must come with a wrap for
   every scope and epoch; a dropped or removed device's wraps are deleted; `lapse` needs the server's own clock past
   `exp`; the member's entries a day (§7.1). How the request counts against the team's day, and which an admin's
   device is never refused (`DAY_FREE_OPS`), is §10.8's;
7. **a `drop` of an older device of the same member, by a device admitted less than 24 hours ago by the server's own
   clock, is refused (`too-new`).** A device that was just let in cannot at once put the member's real devices out.
   This is the server's check, not the reducer's: the reducer has no clock. It protects only with an honest server;
8. a request carries at most 20 entries, in a body of at most 1 MiB, and at most 50 wraps; beside a `recovery` entry,
   up to 2,000 wraps (every scope at every epoch); beside a `rotate`, up to 2,000 too (every holder). A full log, or a
   member's entries for the day used up, answers
   `busy`. An `end` entry is not taken here: it has its own route, which asks for a code (§10.2);
9. everything is stored in one transaction, and a `sync` frame goes to every socket. A socket whose member's pages
   changed, or who was dropped, is closed (`bye`), and opens again with its new grants.

As built, an append is two steps (rulings-7, 10). `verify()` runs steps 1 to 4 and 6 to 8 and stores nothing (it
does count the request against the team's day, and the member's entries against the member's day, as step 6 says).
`commit()` then makes step 5's Mailbox claims and an invitation's listing in the invited address's Mailbox (a claim
can still be refused there, `other-team`, and every claim made is then released), then the one transaction and the
frames (step 9). The admin's `POST end` runs S2's `onEnd` between the two (§10.2): an `end` entry has no claims and no
invitations, so once `onEnd` has run, `commit()` takes it, and the subscriptions are cancelled only for an entry the
log will take. `onEnd` repeats none of the checks. Since the final review (finding 24) `onEnd` runs outside the team's
queue, with the team marked `ending` (no write taken meanwhile), and `verify()` runs again just before `commit()`.

The server never signs an entry and cannot make one that verifies.

### 7.6 Verifying on the device, and detecting forks

- A device verifies every entry from the genesis once, then only new entries on top of its stored `state` and `head`.
  It keeps every entry (the `log` store), because judging an old record means knowing who held what at that entry.
- **A device believes the log, never the server's word.** That it was dropped or removed, or that the team ended, it
  believes only from entries it has verified on top of its own head. A `removed` or `ended` answer carries the entries
  since the device's head; without them the device stops syncing and shows the history alert, **and deletes nothing**
  (§11.7).
- **A record or message that names a head above this device's** (`hn` greater than its `n`) makes the device pull
  the log. If the pull reaches `hn`, the item is opened as usual. If the server's head stays below `hn`, the item is
  refused (`ahead`) and never shown, and the device raises a **notice**, not the history alert, that names the signing
  device and its member: "<name>'s device sent something that names team history the server has not shown this
  device. Tell your admin." At most once a day for one signer. Syncing goes on. (`hn` is sealed, so the server cannot
  see it, and any member's device can write a number far ahead: an alert for it would let one member stop every
  device.)
  The signer is named only when its signature checks with the key the log gives it.
- **A member's device that names another history** than this device holds (an `hh` that differs from this device's
  own entry at a number it holds, a `pv` that is not the version before, an `after` that is not the message before)
  gets its item refused and a **`history` notice** that names that member: "<name>'s device and this device do not
  agree about the team's history. If <name> did not do this on purpose, tell your admin." At most once a day for each
  member. Any member's device can write such a thing, so by itself it is never the alert.
- **The full history alert is kept for what only a server can do.** Its reasons (`why`), as built: `rollback` (the
  server's head is below this device's); `fork` (another entry or another hash at a number this device holds, or the
  devices of **two or more current members** have named another `hh` than this device holds: who did is kept in
  `settings.differ`, each member counts once, and a member who has left is not counted); `chain` (two versions of a
  record under one number, or another message at a place this device holds); `log` (an entry that does not verify,
  or a malformed answer); `removed-unproven` and `ended-unproven` (the server says so and shows no entry that does,
  §11.7). A wrong `pv` or `after` alone is a notice; a hole (a message not yet delivered, or one whose key has not
  come) names nobody, raises nothing, and is tried again when its key arrives (§9.2). The alert is kept in
  `settings`, so it is still there at the next start. An older version served again is a replay: refused, nothing
  more; the same version with other bytes is `chain`.
- **Check again.** Under the alert the person can ask `team.recheck()`: the device pulls the whole log from 0,
  checks that every entry verifies, that it is this team's, that it holds this device's own head at its number, and
  that the server's head is its end. Then the alert is lifted, every tab is told, and syncing goes on from where it
  stopped (what was refused stays refused; a fault still there is found again). It answers `false` when the check
  fails and throws `ApiError` when the server cannot be reached. A paused team still answers it.
- **Its head never goes down.** A log that does not contain the device's stored head at its place is a rollback or a
  fork: the device stops syncing, shows the **history alert** ("This team's history on the server does not match what
  this device saw"), and tells the person what to do: the admin compares safety codes and heads with the member (Team →
  Devices shows the head's number and first characters); the member can then join again, which takes the admin's log
  afresh, or tap **Check again** once the cause is put right (below).
- **Heads travel in what devices sign.** Every record and message names the head its writer had (`hn`, `hh`). A device
  that opens one whose `hh` is not on its own chain at a number it holds refuses it and raises a `history` notice
  (above); once devices of two or more current members have done so, it is the alert (`fork`): that is how a server
  showing two histories is caught.
- Every request carries the device's head; the server answers with the entries since. The socket's `hello` does too.


---

## 8. Records and sync

### 8.1 Scopes, kinds and pages

A **scope** is a key and the things sealed with it. There are eight: `team`, which every member holds, and one for
each page setting. A **kind** is a sort of record; each kind lives in one scope (`KINDS` in `proto.js`). A record's id
is `rid = <kind>:<id>`.

| Scope | Who holds it | Kinds | From the store's |
|---|---|---|---|
| `team` | Every member | `team` (`team:main`: the name and notes; `team:profile`: the business details documents carry), `dir` (one per member: name, address), `dev` (one per device: its label and kind), `role` | `profile`, `myRoles` |
| `bookings` | Members with Bookings | `booking`, `tpl`, `chk` (`chk:main`), `arch` (the note an archived booking leaves: its title, client and dates are the booking's, so only members with Bookings read it) | `bookings`, `projectTemplates`, `templates` |
| `crew` | Members with Crew | `crew` | `crew` |
| `gear` | Members with Equipment | `gear`, `kit` | `gear`, `kits` |
| `venues` | Members with Venues | `venue` | `venues` |
| `money` | Members with Money | `bmoney`, `cmoney`, `billing` (`billing:main`), `pricelist` (`pricelist:main`) | parts of `bookings` and `crew`; `billing`, `priceList` |
| `insurance` | Members with Insurance | `policy` | `insurance` |
| `tcnotes` | Members with TC Notes | `log` | `logs` |

Kinds only an admin's device may write: `team`, `dir`, `arch`, `tpl`, `chk`, `billing`, `pricelist` (`ADMIN_KINDS`).
A `dev` record is written by the device it names. Any member writes the rest, in the scopes they hold.

`assemble()` in `sync.js` builds the team's database from verified records: each list from its kind, each setting
from its single record, bookings and people joined with their money parts when the device holds Money.

### 8.2 Money split out (`js/org/split.js`), decision 4

Money has its own key, so a member without it must hold records with no money in them at all.

- `split('booking', b) → { core, money }`. `money` (`bmoney:<id>`) takes `quote`, `invoice`, `quoteGoneAt`,
  `invoiceGoneAt`, `budget`, and from each row of `hires` its `rate`, `rateUnit`, `days`, of `rentals` its `cost`, of
  `licences` its `cost`, as `{ rows: { hires: { <row id>: { rate, rateUnit, days } }, … } }`. `core` is the rest.
- `split('crew', c)`: `cmoney:<id>` takes `rate` and `rateUnit`.
- `split('gear', g)`: `gmoney:<id>` takes each log entry's `cost` (B3, `GEAR_READS`) and, by an owner's decision after
  B4, the item's replacement value (`value`) and what it was bought for (`price`): admins and the Money page only, so a
  member with Equipment but not Money holds the gear without them, by the keys. An older Vdex refuses a money part
  with fields it does not know, so until every admin's and member's device says it reads them (`VALUE_READS`,
  `space.js valuesReady`) they stay in the item's own record: a device with Money writes them there as typed, one
  without writes back what the record had (it never saw them), and `assemble` shows them with Money only and takes
  them for no planted money. Once every device reads them, a device with Money and Equipment moves each item's into its
  money part (as B3 moved costs), and when none is left in a record an admin's device marks the team (`team:main
  gearVals`, which only an admin's device writes); from then on a value or price in an item's record is planted:
  dropped and reported. Download everything keeps an unmoved one for a Money holder only. The Equipment page hides
  the value field and totals without Money (`logiHook('gear-money')`). (Spec 294.) In a marked team a value or price
  typed always goes to the money part, whatever a device joining later says it reads: the record may not hold it, so it
  would be lost, and an older Vdex takes the part in when it is updated. (Spec 295.)
- **A device that has said nothing** (`log.js allRead`, behind every `…Ready` above and below but `packs`): every Vdex a
  team was ever offered in writes its level (`dev:` `reads`) in the first thing it sends, so a device of an admin or a
  member with no record at all, once a whole pull is in, is one that joined and was closed at once. It counts as reading
  everything, so it holds back nothing for the team; a level said that is lower still counts as an older Vdex. Only the mark
  (`gearVals`) waits until each device has said so itself: Vdex 1.8.3 loses a new item's value after the mark while a
  device has said nothing, and keeps it before. A change that an older device does keep from being written (a project, pay, an
  item's cost: `space.js changed()`) is put back as before, and now said ("Not saved: not every device in the team has the
  newest Vdex yet.").
- `join(kind, core, money) → record`. **`join()` takes money only from the money part.** A money field found in a core
  record is dropped and reported (`refused: 'shape'`), so a member without the Money key cannot plant a budget or a
  rate in a booking for others to take as real.
- A device without Money writes cores only and never touches a money part. A device with Money writes both; they are
  two records, each with its own version, and either can change without the other.
- A booking deleted: both parts get a tombstone, the money part's from a device that holds Money (the admin's always
  does; it tidies money parts whose booking is gone).
- `MONEY_SPLIT` in `proto.js` is the list. A new money field in a form goes into that list in the same commit.
- Insurance premiums and a policy's sum insured are not Money: they belong to the Insurance page. Equipment values
  are (above).

### 8.3 The envelope (`js/org/envelope.js`)

A sealed record (`VXR1`); a message is the same with `VXM1` and the message key:

```
magic (4) | flags (1) | scope id (1) | epoch (u32 BE, 4) | nonce (12) | ciphertext … | tag (16)
key  = the record key of K[scope][epoch]                (§6.2)
aad  = utf8(canon({ t: tid, k: blind, v: ver, f: flags }))
plaintext = utf8(canon(inner)) | 0x80 | 0x00 … up to the padded size
```

- **Blind key** (what the server files the record under): `blind = b64u(HMAC-SHA-256(B[scope], utf8(rid)))[0..22)`.
- **Inner**:

```js
{ v: 1, t: 't_…', rid: 'booking:k3f9…', ver: 7,
  pv: '<16 characters: b64u SHA-256 of the sealed bytes of version 6>',   // '' for a first version
  by: 'd_…', at: 1796212345678,        // the writer and its clock (shown; never used to order)
  hn: 41, hh: '<the first 22 characters of the writer's log head>',
  body: { … },                         // absent in a tombstone
  sig: '<b64u ECDSA over "vdex-org rec v1\n" + canon(inner without sig)>' }
```

- **Flags**: bit 0 marks a tombstone (`FLAGS.gone`). It is part of the additional data, so it cannot be flipped.
- **Padding and size.** The sealed size is always one of `padSizes(max)`: 256 bytes doubling to 32 KiB, then steps of
  64 KiB. `padTo(plainBytes, max)` picks it, counting the 38 bytes of header and tag, and answers 0 for too large. The
  limits (`recordSealed` 1 MiB, `messageSealed` 64 KiB) are on the **sealed** size, on both sides, and are themselves
  sizes of the list. So nothing the envelope makes is ever refused by the server for size. (This was K3.)
- **Opening** (`openRecord(ct, ctx) → inner`, or throws `EnvelopeError` with a code of `REFUSED`):
  1. the header parses, the scope's key for that epoch is in the ring, the tag checks: else `format` or `epoch`;
  2. `inner.t` is this team; `inner.rid` scrambles to the blind key it was filed under; `inner.ver` is the version it
     was filed as; the tombstone flag is set exactly when `body` is absent: else `format`;
  3. **the header's scope is the scope of the record's kind** (`scopeOfRid(inner.rid)`; for a message,
     `scopeOfRoom(inner.room)`): else `kind`. Without this a member without Money could seal a money part under the
     bookings key and have it taken for real;
  4. the writer `by` was a device **at the head it names** (`stateAt(hn)`, and `hh` is the first 22 characters of that entry's hash), held the
     scope there, and may write the kind (`mayWriteKind`); a `dev:<did>` record's `did` is `by`; the epoch **equals**
     the scope's epoch at that head: else `writer`;
  5. the signature checks with that device's key: else `sig`;
  6. the version is higher than any this device has seen for the record (§8.9): else `replay`;
  7. `hn` is not lower than the `hn` of the version this device holds: else `stale-head`;
  8. where this device holds the version before (`ver − 1`), `pv` is the hash of its sealed bytes: else `chain`. As
     built that is the signer's word against this device's: a `history` notice (§7.6). Two different sealed versions
     under one number, which only a server can show, are the history alert (`chain`);
  9. the body passes the kind's shape check (`shape.js`): else `shape`.
- **Sealing checks what opening checks.** `sealRecord()` and `sealMessage()` refuse (`kind`, `shape`, `format`, `size`,
  `epoch`) anything a reader would refuse, so nothing bad is ever sent, and they seal with the highest epoch in the
  ring. A row's `s`, `e` and `f` must equal the header's (`format`). A list kind's `body.id` must be the rid's id
  (`shape`). `chk`, `billing` and `pricelist` take only `:main`; `team` only `:main` or `:profile` (`format`). Any
  valid size class opens: minimal padding is not enforced on opening.
- **A lone surrogate** (half of an emoji, which `quote()` in `js/prompter-stage.js` can leave) has no canonical form.
  In a body or a message's text it is sealed as U+FFFD. So change detection must compare `check(kind, body).body`,
  the body as it will be sealed, or such a record would be queued again for ever (§8.8).
- `stateAt(hn)` answering nothing is `ahead` (§7.6).
- A refused record is never shown and never throws into a page: it is counted, kept sealed, and listed under
  Team → Problems for the admin (`'refused'` event). A device that holds a good earlier version and may write the
  kind pushes its good version on top, so one bad write does not stand. Body keys named `__proto__`, `constructor` or `prototype` are
  dropped by the reader before anything else.

### 8.4 Pulling

`GET /org/t/:t/sync?since=<cursor>` answers, for the scopes the device's member holds at the current head:

```js
{ head: { n, h }, log: [ entries after the device's head ],
  wraps: [ { s, e, to, by, ct, sig } … for this device, from every sender ], needs: [ { s, e, to } … this device could supply ],
  recs: [ { s, k, ver, e, f, c, ct } … ],          // in the order of the change counter c
  rooms: [ { room, seq, read, n, v } … ],          // each room's last seq, this member's read mark, unread by others, change counter (B2)
  joins: [ … waiting join requests ],
  billing: { … }, usage: { text, files }, cursor: '<c>', more: false }
```

A page holds at most 200 records or 4 MiB. The device takes it in this order: log (verify, §7.6) → wraps (check, keep)
→ needs (supply) → records (open, §8.3) → assemble → rooms. A scope the member newly holds is pulled from the start
(`since` per scope is kept in `cursor`). A scope the member lost is dropped from the cache and the ring at once.

When does a device pull? When the team opens; on a `sync` frame; after its own push; when Vdex comes to the front; when
the connection returns; and by the poll timer while no socket is up (§9.8).

### 8.5 Pushing: compare-and-swap

`POST /org/t/:t/push` `{ items: [ { s, k, base, ver, e, f, ct } … ] }`, at most 50 items and 8 MiB.

For each item the server checks: the member holds scope `s` (`forbidden`); the scope is not due and `e` is its current
epoch (`epoch`); the team may be written (`read-only`, `over-seats`); the size is a pad size within the limit
(`too-large`); the text quota (`quota-text`); and then the swap: **the stored version equals `base`, and `ver` is
`base + 1`**. A new record has `base` 0. Each item answers by itself:

```js
{ results: [ { ok: true, c: 9141 } | { error: 'conflict', cur: { ver, e, f, ct } } | { error: 'epoch', due: true } | … ] }
```

- Version numbers never go back: a tombstone is a version, and what is written after it carries on from its number.
- The server stores the newest version of each record only. History is not kept.
- The writer puts `pv` in the inner: the hash of the sealed bytes it is replacing (the `ct` its `base` came as).
- The same item sent twice (a lost answer) answers `ok` again: the stored `ct` is the same bytes.

### 8.6 Merging a conflict (`js/org/merge3.js`)

A `conflict` means another device changed the record first. The device opens `cur` (theirs) and merges three ways:
`base` (what this device's edit started from, kept in `recs`), `mine`, `theirs`.

- Objects merge key by key. Lists of things with ids merge by id (a row added on either side stays, a row deleted on
  one side and untouched on the other goes). Other lists and plain values are atoms.
- Changed on one side only: that side's value. Changed on both to the same: that value.
- Changed on both to different values: **mine** is kept, and the field is noted with their value. The person sees a
  merge notice on the record ("Sam changed the call time to 07:00 while you were editing. Yours was kept.") with
  **Use theirs**. Notices are in `meta` as `conflict:<blind key>` and on the Team page. A record that has a conflict
  and meets another keeps both: the fields add up (`keepConflict`).
- A timecode log merges as `mergeLog()` does: notes are the union by id, each by its own time; the script by its time.
- Deleted by them, edited by me: the record goes to **Not saved** with the question "Deleted while you were editing.
  Restore it?". Edited by them, deleted by me: the deletion wins, and a notice says so.
- A record this device adds as new under an id that was once deleted (a role's id comes from its name) is simply sent
  on top of the tombstone's version. No question.
- The merged record is pushed with `base` = their version. Any error inside the merge (depth, shape) makes the item
  **Not saved** with reason `merge`, never a crash.
- `shape.js` checks every body before it is assembled and before it is pushed: types, list-ness, id-ness, lengths and
  counts, dates as dates, numbers within sane ranges (a booking's `endDate` not more than 5 years after `date`, at most
  400 edit days, and so on). A new field type in a form goes into `shape.js` in the same commit.

### 8.7 Quote and invoice numbers

Two members must never take the same number. `POST /org/t/:t/number` `{ kind: 'quote' | 'invoice' }` → `{ n }`: the
server adds one to a counter and answers it (members with Money only). The prefix and padding come from the billing
settings, on the device. Offline, a new document is saved with no number and says "Gets its number when you are
online"; it cannot be sent or printed until then. The admin sets where the counters start
(`{ kind, set: n }`, admin only, never backwards). `nextNumber()` in `js/money.js` asks `store.can` and the space
for this; in the personal space it is as today. B4c (§15.16) adds a year (`y`) for teams whose numbers start again
each year, `peek`, the admins' format and list, drafts that take their numbers once back online, and void, not delete.

### 8.8 The outbox, offline edits and refusals

- `space.changed()` runs after every `update()` on the team's database. It compares each record of the changed lists
  with the copy last assembled (the canonical text of `check(kind, body).body` on both sides, §8.3), and for each that differs writes `local` beside its `recs` row and an
  `out` item naming the rid, in one IndexedDB transaction. Sealing and IndexedDB are asynchronous, so the write is
  not finished when `update()` returns: until it is, the change is held in memory, and a page that is closed in that
  instant is asked to wait (`beforeunload`), as a form with typing is.
  The write waits its turn behind a push or a pull on its way, which may hang for as long as a request may take. So an
  edit that has to wait is also put into `out` at once as an `edit` item (as a following tab hands one over, with `own`,
  this page's mark): the next start takes it in, and the transaction that writes the edit itself deletes it (`jot()`).
  Where the record beside it has moved on meanwhile (merged with a newer version, or sent), the copy is the older and is
  dropped. A tab that opens while another leads reads the cache as a follower from the first, so it takes in neither.
- **Two things `space.changed()` puts right before it queues anything:**
  1. **A kind the member may not write** (`mayWriteKind`: the team's settings and profile, templates, billing
     settings, the price list) is never queued. The assembled copy is put back in the team's database, and the person
     is told once: "Only your admin can change that." The pages hide these controls from members (§13.2), so this is
     the net under them: `saveDoc()` in `js/money.js`, for one, writes the billing settings whenever a document is
     sent.
  2. **Fields a device cannot see into** (`FOREIGN` in `proto.js`): a booking keeps the ids of its crew, kit and
     venue, and a log the id of its booking. On a device that lacks that other page, those fields are taken from the
     copy before the edit, whatever the form wrote. Without this, a member with Bookings and no Crew would wipe a
     booking's crew by pressing Save, because the form's tick list was empty (§13.2). One exception inside it:
     `crewStatus` and `crewCall` are keyed by crew ids **and** by the ids of the booking's own hired people
     (`hires[].id`). Only the entries whose key is not a hire row's id are taken from the copy before; a member's own
     changes to a hired person's status and call time stand.
- **An edit made while the page shows an older copy.** A page draws what the device held when it was drawn
  (`x.drawn`). If another version came in before Save, only what the person changed of what they saw is put on the
  newer copy (`merge3(drawn, typed, now)`): a field typed over a change they never saw is a conflict, kept as above;
  a record they deleted that has changed since stays deleted and a `deleted-over` notice says so; a record that was
  deleted in the gap follows §8.6. An edit typed while the cache is still being read waits for it.
- **A record missing from its list is a deletion.** A record of a team kind that is no longer in its list after an
  update is turned into a tombstone, whether or not its id is in `db.deleted` (as built, `changed()` does not read
  `db.deleted` for the team's kinds). `shifts` (hours are the person's own) and a missing `deleted` make the assembled
  copy be put back, so `shifts` is always empty in the team space. **A page must never write a list that leaves out
  records it did not mean to delete**: rewriting a list without one of its records, or replacing a list wholesale with
  a shorter one, deletes those records for everyone in the team.
- `outbox.js` sends in order. For a record it seals **the latest `local`** at send time, with `base` = the last
  confirmed version. While one push of a record is in flight, later edits only update `local`; when the answer comes,
  the confirmed copy becomes the new `base`, and if `local` has moved on it is sent again on top. So an edit made while
  another is on its way is never sent over a merged result, and never lost.
- Offline, edits pile up as one waiting item per record. Back online they go in order. Retries wait 2 s, 5 s, 15 s,
  60 s, then 5 minutes (`outboxRetryMs`), and at once when the connection returns.
- Before it sends, the outbox rotates any due scope this device may rotate (§7.4).
- A log entry the outbox signs for a screen (`out.log(fn)`) may carry `extra.still()`: it is asked once the entry is
  signed, last thing before it is sent, and `false` sends nothing. A leave uses it, so a leave stopped in another tab
  in that instant is not sent (§5.7).
- **A money part drawn as none.** A page may have drawn a booking with no money part at all (`x.drawn` holds `null`
  for `bmoney:<id>`) while another admin device was making one. An edit made in that gap, even of a core field only, is
  merged from the drawn `null` too (`merge3` from nothing), so it no longer writes an empty or older money part over
  the newer one (X2).
- **Not saved.** An item the server refuses for good (`forbidden`, `too-large`, `quota-text`, a shape refusal, a failed
  merge) moves to a list the person sees: a red dot on the switch, and Team → Not saved, each with what it was, why,
  and **Try again**, **Copy the text** or **Discard**. Nothing typed is ever dropped without a word.
- `read-only` and `over-seats` are not failures of an item: the team's gate has closed. The gate (`space.gate()`)
  refuses the next `update()` with a sentence, as the licence's gate does, and what was already queued waits. While
  it is closed the outbox tries one push a minute, in case nobody said it opened. `can(page)` is false until that
  page's key has arrived.
- A device that is removed, or whose team ended, gets `removed` or `ended`: the outbox stops, the person is told what
  was not sent and can copy it, and the team space closes (§11.7).

### 8.9 Tombstones

- Deleting is writing a version with the tombstone flag and no body. `remove()` in the team space leaves the id in
  `db.deleted` as always, and takes the record off its list; it is the record's absence from the list that
  `space.changed()` turns into the tombstone (§8.8), with or without the `db.deleted` entry.
- The server keeps a tombstone (512 bytes sealed: the inner with its signature is about 280) until the team is deleted. Devices keep, for every record, the highest
  version they have seen (`floors`), also after the record is gone. A version at or under the floor is refused
  (`replay`). So neither the server nor a removed member can bring back what was deleted, on any device that saw it
  deleted or saw a later version.
- `mergeDb()`'s clean-up (a deleted person taken off bookings, a deleted booking off a log) runs in `assemble()` the
  same way, from tombstones.

### 8.10 How this sits with the store's clock rules (1.5.0)

- **`update()`** runs unchanged on the team's database: it stamps `updatedAt`, and while the copy holds a time ahead of
  the clock it moves the stamp past it (`outrank()`). Pages rely on these times for display and sorting, so they stay
  true.
- **Order is the server's, not the clock's.** Which change wins is decided by compare-and-swap and the three-way merge.
  `later()` and the times decide nothing between devices in the team space, so a wrong clock cannot make one member's
  work beat another's. The times ride inside the sealed bodies.
- **Incoming records** are put into the team's database by `assemble()`, not by `update()`: no gate, no stamping, no
  outbox. That is the team's equal of `update(fn, { keepTimes: true })`: what came from another device keeps its
  times. `db.updatedAt` rises to the newest time taken in, as `keepTimes` does, so a change made here afterwards is
  stamped later than what came in.
- **The TC Notes device link** still merges with `update(fn, { keepTimes: true })`, in whichever space both ends show,
  and refuses a mismatch (§5.3). In the team space that merge then goes out through the outbox like any edit.
- **Deletion marks** in the team's `db.deleted` are rebuilt from tombstones at each assemble, so the three-year rule
  has nothing to do there.

---

## 9. Chat

### 9.1 Rooms and who may use them

| Room | Id on the server | Sealed with | Read and written by |
|---|---|---|---|
| General | `g` | the `team` scope's message key | Every member |
| A booking's chat | `b.<the booking record's blind key>` | the `bookings` scope's message key; once every admin's and member's device reads it (`ROOM_READS`), the room's own key (below) | Every member who has Bookings (decision 6), and each freelancer and guest the booking is shared with (§13.7; a guest only reads) |
| A shoot day's chat (B5b, §15.19) | `b.<the booking's blind key>.d<n>` (the day's stable id) | always the room's own key | Admins and members who have Bookings; a freelancer in the days that are theirs; a guest given the booking reads |

**A booking room's own key** (B2, the owner's decision of 10 December, "Let freelancers see the full set of messages";
`envelope.js roomKeyOf`): HKDF-SHA-256 of the Bookings key of an epoch, no salt, info `'vdex-org room v1\n' + room`. A
message sealed with it carries the envelope flag `FLAGS.room` (2) beside the Bookings scope and epoch, and its message
key is derived from the room key as from a scope key. Every holder of the Bookings key works it out; a freelancer or
guest is given it, for every epoch, in the share of that booking (§13.7), and it opens that room and nothing else (one
room's key is not another's, and the Bookings key cannot be worked back from it). A device opens such a message with the
Bookings key where it holds it, else with the room key it was given (`ctx.roomKey`); its writer is one who holds
Bookings or a freelancer (`writer()`), at the epoch of the head it names, as any message. Older Vdex refuses the flag
(`format`), so a device seals with it only once every admin's and member's device of the team says it reads it (`dev:`
`reads` ≥ `ROOM_READS`, 3; `team.roomsReady`), as Make smaller did (§9.6.1); until then booking rooms are sealed with the
Bookings key as before, and freelancers and guests are given the bookings without their chats. A device's first record
already says `ROOM_READS` (`settle`), so a new device of this Vdex never counts as an older one; while an older
one holds the team back, the admin's device takes no chat already given out of
its shares (`given`: the rooms the server's shares name) and seals nothing again there, so the older device still reads
what is written meanwhile, which is sealed again once every device reads room keys. Freelancers and guests
write no record, so cannot say what they read: theirs is a Vdex that opens shares, and a share's chat is new to it
(an older one shows the booking without it).

A room exists from its first message. A member who loses Bookings loses the `bookings` key at the next rotation and is
sent no more booking rooms; their device drops those rooms from its cache. Given Bookings back, they get the rooms
back, with the older keys (§6.4).

### 9.2 A message

Sealed like a record (`VXM1`), with `aad = utf8(canon({ t, room, id, v: ver, f: flags }))`. Inner:

```js
{ v: 1, t: 't_…', room: 'b.Zk…', id: '<22 random b64u characters>', ver: 1,
  after: [ 41, '<id>', 'm_…' ],                    // the newest message its writer held in the room: its seq, id and author; [0, '', ''] for none
  by: 'd_…', mid: 'm_…', at: 1796212345678, hn: 41, hh: '…',
  text: 'Call time moved to 07:00 @Sam',           // at most 4,000 characters (code points, not UTF-16 units)
  mentions: ['m_…'],                               // at most 50
  files: [ { fid, name, type, size, n, key, nonce, thumb?, w?, h?, secs?, z?, raw?, hash? } ],   // at most 10 (z, raw, hash: §9.6.1)
  reply: '<id>'?, edited?: { by: 'm_…', at }, sys?: 'archived' | 'joined' | …,
  sig: '<b64u ECDSA over "vdex-org msg v1\n" + canon(inner without sig)>' }
```

Field rules (`sealMessage()` and `openMessage()` hold both):

- a live message **always** has `text`, `mentions` and `files` (empty where there is nothing); a deleted one has none
  of `text`, `mentions`, `files`, `reply`, `edited`, `sys`;
- a version above 1 that is not a deletion **must** carry `edited`, and `edited.by` is the signer's member;
- version 1 is always written under the signer's own `mid`: not even the admin writes a first version as someone else;
- a file's `fid` matches `[A-Za-z0-9_-]{1,64}`; `key` and `nonce` are b64u strings (32 and 8 bytes); a `thumb` is text
  (base64), and the thumbs of one message total at most 41,000 characters (30,000 bytes);
- a message has no `pv`, and `stale-head` does not apply to it.

A message is opened by the same steps as a record (§8.3), with these of its own:

- `mid` is the member of `by`; in an edit or a deletion it is the `mid` of the version the device holds, and never
  changes between versions (else `writer`);
- the tombstone flag is set exactly when `text` and `files` are absent (a message has no `body`): else `format`;
- **`after`** is `[seq, id, mid]`. Its number is lower than the `seq` the message sits at (else `chain`). Then, by
  what this device holds at that number (`ctx.heldAt(room, seq)`):
  - a message (`{ id, mid }`): both equal `after`'s, else `chain`. That is the signer's word against this device's,
    so it is a `history` notice that names the signer (§7.6), not the alert; the message is not shown and its place
    is kept;
  - **nothing, though this device has fetched the part of the room that covers that number** (`null`): `hole`. The
    caller fetches that part again and opens the message again. If it is still missing, the message is not shown, its
    place is kept, and it is tried again when the missing message (or its key) comes. A hole names nobody and raises
    no notice: the server numbers messages, so it is nobody's word. The server cannot make a device show a message
    whose `after` it left out;
  - held back sealed until its key arrives, or not fetched yet (`undefined`): nothing to check.
  Another message at a number this device holds is the history alert (`chain`, §7.6).
  An edit or a deletion carries the same `after` as the version the device holds (else `chain`).

Sealed, a message is at most 64 KiB. Thumbnails share 30,000 bytes a message: `image.js` makes them smaller as more
files are attached (30,000 divided by the count, never under 2,000 each), so ten photos still fit in one message.

### 9.3 Sending, order and the outbox

- `POST /org/t/:t/msg` `{ room, id, ver, e, f, ct, files: [fid…] }`. The server checks the scope, the epoch, the size,
  that the named files are finished uploads by this member, and for `ver` 1 gives the message the room's next `seq`. It
  answers `{ seq, at }` and sends a `msg` frame to every socket that holds the room's scope.
- **Order is `seq`**: the order the server took the messages in. A device shows its own unsent messages under the
  rest, marked "Sending…"; once sent they take their place.
- Sending the same `id` and `ver` twice answers the same `seq`. So the outbox can retry freely, and a message written
  offline is sent when the connection is back, in the order it was written.
- A message that is refused for good goes to Not saved (§8.8) with its text, so it can be copied.
- A message whose key has not come yet waits sealed in its place (`epoch`), and is opened in place when the key comes
  (`retrySealed`), with the messages refused only for naming it. A room pages down past refused messages, up to 20
  pages (`GAP_PAGES`), to find what it can show.
- **What a device holds of a room is let go only for a page that verifies** (ruling 6). When the newest page does
  not join what is held, what is held stays until at least one of the page's messages has opened and verified (signed
  by a member's device under the room's key, and new to this device); only then is what came before let go, and the
  last held (`seq`, `id`, writer) is kept as an anchor, so another message at that place is still caught (`chain`). A
  page of which nothing verifies changes nothing, and is asked for again at the next sync. So a server cannot make a
  device forget its cached chat by serving a bad page.
- A room whose booking was archived is refused by the server with `not-found` (its `rooms` row stays, §14.2), and
  devices drop it from their cache.

### 9.4 Unread counts

- A member's **read mark** for a room is the highest `seq` they have seen. It is stored on the server as a number per
  member and room, so a person's devices agree (`POST …/read`, and the `mark` frame; marks only go up).
- A room is **read** when its thread is on screen, Vdex is in front, and the newest message has been in view. As
  built (`readable()` in `chat.js`) the mark goes no further than the lower of the room's count and the number the
  room's newest page came back to (`sure`), and stops below any message this device keeps that did not open: one
  held back for its key, a hole, or one refused for naming another history (each is kept as `{ ok: false, why }`).
  Only a refusal that is not kept (a bad signature, shape or format, and the like) is read past; a message that will
  still come stays unread. A thread fetches its newest page again each time it is
  drawn.
- **A device counts unread itself** for rooms it holds messages for: messages after the mark, not its member's own,
  not deleted. For rooms it has not fetched it uses the server's `n` from the sync answer, which leaves deleted
  messages out too. A deletion arrives as a `msg` frame (or by the poll), and the count is worked out again at once.
- **The server keeps its `n`** for each member and room (table `unread`, made by any team that lacks it the first time
  it wakes): the count of what lies between two numbers, for the mark it was counted at. A sync counts only the
  messages that came since (and keeps the count again once 4 or more came); a mark takes away only what it passes; a
  deletion takes the message away from the counts that held it. So what a member has not read is never counted twice,
  and a sync's unread work is the messages new since that member's last sync, not every room's unread rows. A count
  is first made among the room's newest `unreadCounted` (1,000), and again so when more than that came since.
  A deletion and an archived room find the room's counts by an index on the room (`unread_by_room`), never by reading
  every count of the team; a member who leaves or is removed takes their counts and read marks along.
- Where the counts show: on the Team tab (general plus bookings), on the Bookings tab and on each booking's row and
  Chat button (that booking), on the switch while the personal space shows. A mention shows `@` beside the number.
- Counts are announced politely once (`announce('3 new messages in General')`), never for each message.

### 9.5 Edit and delete

- People edit and delete their own messages; the admin can edit or delete any (item 14).
- An edit is the same `id` with `ver + 1`, new text, and `edited: { by, at }`. A deletion is `ver + 1` with the
  tombstone flag and no text or files. Both are signed by the device that made them.
- **The server checks** who may: the token's member is the message's author, or the admin. It keeps the newest version
  only, frees a deleted message's files, and sends a `msg` frame. A deleted message stays deleted: a later version
  without the tombstone flag is `bad-request` (no device sends one; it keeps the kept unread counts right, §9.4).
- **Every device checks** the same from the signature: the signer's member is the author or the admin at the head the
  message names. An admin's edit shows "edited by <admin>"; a deletion shows "Message deleted", or "deleted by <admin>".
- **No going back** (SEC-10): a device keeps the highest version it has seen of every message (`floors`), for as long
  as it holds the room. A version at or under it is refused. A deleted message cannot be shown again by the server.
  What a device lets go to stay small leaves a note (its place, version, author and signature): the version last seen is
  taken again only when an earlier page is asked for and all four are the same. The floors stay.

### 9.6 Photos, files and size limits

- A file is at most 200 MiB (decision 13) and a message carries at most 10.
- **Sealing.** The device makes a file key (32 bytes) and a nonce prefix (8 bytes). The file is cut into chunks of
  4 MiB. Chunks are numbered from 0. Chunk `i` of `n` is `AES-256-GCM(file key, nonce = prefix ‖ u32(i), aad = utf8('vdex-org file v1\n' + fid +
  '\n' + i + '/' + n))`. Naming `n` in every chunk means a file cannot be cut short or its chunks swapped unseen.
  **One file key seals one sequence of bytes only**: a resumed upload sends the same sealed chunks again, never a
  fresh sealing of changed bytes under the same key and number (that would use a nonce twice).
- **Upload** (`files.js`), resumable:
  1. `POST …/files` `{ room, size, n }` → `{ fid, have: [] }`. This reserves the bytes against the quota
     (`quota-files`, `quota-free`, `file-size`). A member may have 20 uploads open.
  2. `PUT …/files/:fid/:i` with the sealed chunk as the body, in any order, two at a time.
  3. After a break, `GET …/files/:fid` says which chunks are there; the rest are sent. Chunks not yet sent wait in
     `blobs`, so a reload does not lose the file.
  4. `POST …/files/:fid/done`, then the message that names the `fid`.
  An upload not finished in 24 hours, or finished but named by no message 24 hours after it finished, is deleted
  by the team's alarm and its bytes freed; this moves the room's counter `v` (§10.4). (`POST done` sets the upload's
  time to the moment it finished; time the server was closed is added to it, §10.11.) This is shorter than
  rulings-7, 9, which kept such an upload until the booking's archive was confirmed: §22.5 lists it for the lead.
- **Download**: `GET …/files/:fid/:i`, opened chunk by chunk and streamed to a Blob.
- **Photos** are made smaller before sealing (Make smaller, §9.6.1), unless the person picks **Original**. Each gets a
  thumbnail (320 pixels on the long side). A video gets a poster frame where the browser can make one. Position data in
  a photo is removed (not with Original, and the sheet says so).
- Files can be picked, dropped, pasted, or taken with the camera (`<input capture>`).
- **Sending is a job.** A photo being made smaller or a file being sent is kept as a job in `msgs` (`[room, 'j', id]`,
  sealed), so a reload loses nothing that had begun; a file not yet begun cannot be kept (only the person can pick it
  again). One tab sends a job: the one holding its Web Lock `vdex-chat-job-<id>`; another tab shows it as being sent
  elsewhere and takes it up if that tab closes. A job whose message already reached the outbox is not sent again
  (`handedOver()`).
- **Showing a file.** Only seven types are shown in the page: JPEG, PNG, WebP and GIF in `<img>`, MP4, WebM and
  QuickTime in `<video>`. Everything else is saved, never opened, as `application/octet-stream` under a cleaned name
  of at most 180 characters. A thumbnail is shown only as `data:image/jpeg`. A downloaded file of up to 8 MB is kept,
  sealed, in `blobs` for offline reading.
- **The composer.** Enter sends where there is a keyboard and pointer; on a touch screen it starts a new line and Send
  sends. Shift+Enter is always a new line.
- A file's name and type are inside the sealed message. The server sees sizes only.

### 9.6.1 Make smaller (idea 26)

Every file a team stores is made as small as it can be at a base quality, on the device, before it is sealed: the
server only ever sees sealed chunks, so this cannot be done anywhere else (`js/org/smaller.js`, with `image.js`).

- **Photos** (`image.prepare(file, { level })`). The picture is drawn again within the level's edge (Standard 2,560
  pixels, High 4,096) and written as JPEG and as WebP (where the browser can write WebP) at qualities found by halving
  between 0.3 and 0.95; the lowest whose picture keeps the level's **floor** wins. The score is SSIM of brightness,
  averaged over 2 × 2 pixels (a photo is seen smaller than its pixels), in 8 × 8 windows stepped by 4, on up to 6 × 6
  tiles of 128 pixels spread over the picture: the mean must reach the floor (Standard 0.97, High 0.985) and no tile
  may fall more than 0.04 under it. WebP is taken over JPEG only when a tenth smaller (JPEG opens everywhere).
  The file itself, with only what is not the picture taken out (`strip()`: JPEG's Exif, XMP, other APPn blocks and
  comments, keeping JFIF, Adobe's colour note and an ICC profile, and an Exif block of 36 bytes that only says how the
  photo is turned; PNG's text, time and Exif chunks; WebP's EXIF and XMP), is a candidate too, and the smallest
  candidate is sent: so a photo is **never bigger** than it came, and never carries where it was taken. A see-through
  PNG or WebP is never made a JPEG. A picture that moves (a GIF, an animated PNG or WebP) is only stripped. Where no
  lossy candidate keeps the floor (a drawing, words), the stripped file or a lossless PNG goes. A thumbnail is made as
  before. The photo's name takes the extension of what is sent.
  - *A file that cannot be stripped* (a HEIC or AVIF: `strip()` reads only JPEG, PNG and WebP; a PNG or WebP whose
    Exif turns it) has no candidate its own size. Where the picked one is bigger than the file, `within()` takes, of
    JPEG and WebP, the highest quality that fits in the file's bytes (the better score of the two), and if none does at
    0.3, the picture is drawn a quarter smaller, up to three times. So the floor gives way before the size does.
  - *A photo the browser cannot read* (a HEIC or AVIF it has no decoder for, a damaged file) is stripped as a file
    where its kind allows, and sent without a thumbnail. Where it cannot be stripped either, it is refused below
    Original (`SmallerError`, code `needs-original`): the message is not sent, and the sender is told the photo can
    only go at Original. The same for a moving PNG or WebP that cannot be stripped. (A GIF goes as it is:
    cameras do not write where a photo was taken into one.)
- **Any other file** (`pack()`), unless it is a video or its kind is packed already (by its first bytes: zip, gzip,
  PDF, an ISO media file, 7z, RAR, bzip2, xz, zstd, Ogg, FLAC, MP3, Matroska, a picture; or by its name or type: office
  documents, archives, audio and video but WAV and AIFF): deflated with the browser's `CompressionStream`, and sent
  packed only when that is smaller (a file over 1 MiB is tried on its first MiB first, and left as it is when that
  saves under 5%). Its message then carries `z: 'deflate'` and `raw`, the size it unpacks to (`size` stays what the
  server stores and counts), and every file sent carries `hash`: SHA-256 over the SHA-256 of each 4 MiB piece of what
  the person gets back (so it is made, and checked, a piece at a time).
- **Getting it back** (`files.download()`, `files.stream()`, `smaller.opened()`): the chunks are opened, unpacked as
  they come, never past `raw`, and the hash is checked at the end. Bytes that do not unpack, unpack to more or less than
  `raw`, or do not match the hash end it as an `EnvelopeError`: the chat says the file could not be opened and saves
  nothing; an archive lists it among the files that did not open. A message without `hash` (sent before this) is opened
  as before. `openMessage()` refuses a `z` other than `deflate`, a `raw` above 200 MiB, `z` without `raw` or the other
  way round, and a `hash` that is not 43 b64u characters.
- The person sees a file's size as it opens (`raw`), in the chat and in an archive.
- **Older Vdex on a device of the team.** A Vdex from before Make smaller refuses a message whose files carry `z`,
  `raw` or `hash` (its `openMessage()` knows only `thumb`, `w`, `h`, `secs`), and with it the message's text. So each
  device says what it reads in its own record: `dev:<did>` `reads` (`FILE_READS` in `proto.js`, 1 for `z`, `raw` and
  `hash`). A device writes it when it settles into a team, and a device updated from an older Vdex writes it the first
  time a whole pull is in after it opens the team (`space.js reads()`). `team.packs` is true only when every device of
  every member who has not left says so; until then the chat sends files as an older Vdex did: not packed, no hash
  (photos are still made smaller: their keys are ones an older Vdex reads). The rollout is therefore one release: the
  reader and the writer ship together, and the writer waits on the team's devices. A key added to a file later takes
  the next `FILE_READS`. (A device on an older Vdex that joins after packed files were sent cannot open those messages:
  organisations were never switched on for a build without this, so the only such builds are ones from before
  organisations opened, and a sign-in gate on the build's version is the remedy if that ever matters.)
- **Levels.** `SMALLER_LEVELS` (`proto.js`): `standard` (the default), `high`, `original`. The team's level is the field
  `smaller` of `team:main` (the admin's sealed record, beside the name; `shape.js` refuses another value; `team.smaller`
  reads it, `team.admin.smaller(level)` writes it), chosen in Team settings → **Photos and files**
  (`smaller-ui.js levelRow()`). The composer shows **Send at** (`levelPick()`) for every message with files, starting at
  the team's level; a choice holds for that message only. Original sends photos and files untouched (a job kept by an
  older Vdex with `original: true` is sent at Original). PDFs made smaller and review copies of videos: §15.20 (B5c).
- **Saved.** When a message's files have gone, the sender is told how much was kept off the team's storage
  (`Saved 3.2 MB`: the picked sizes less the stored ones), where it is at least 1 KB.
- Nothing new is sent to or kept by the server: it stores fewer sealed bytes, and the level and `reads` travel sealed
  (a device rewrites its own record once, when it is updated). So the
  privacy notice and the terms are unchanged, and the server does no more work (§16.3: storage per team can only fall).

### 9.7 @mentions

Typing `@` in the composer opens a list of the members who can read the room (a listbox driven by
`aria-activedescendant`, as the search panel is). A choice puts the name in the text and the member id in `mentions`.
The server cannot see mentions, so devices find them: a `msg` frame carries the sealed message itself, the device opens
it, and if it mentions this member it toasts ("Sam mentioned you in Harbour Brewing") and marks the room `@`. After
time away, the first sync's rooms with new messages are fetched and scanned, newest 50 each.

### 9.8 The live connection

**The socket.**

1. `POST /org/t/:t/live-ticket` (signed in) → `{ k }`: a ticket good for 30 seconds and one use, signed with
   `k_ticket`, naming the team, the device, the device's kind as its token gives it (the kind of its latest sign-in),
   and a random id. The Worker hands the kind on to the team's object, so the socket shows that device what its
   latest sign-in may see (§12.9), not what it was admitted as.
2. `new WebSocket('wss://<host>/org/t/<tid>/live?k=<ticket>')`. The Worker checks the ticket's signature and time
   **before** it calls the team's object, so a request without one costs the team nothing. The object checks the
   ticket's id has not been used, and that the device is still in the log.
3. The object accepts with the WebSocket Hibernation API (`ctx.acceptWebSocket(ws, [did, mid])`), keeps
   `{ did, mid, admin, scopes, kind }` as the socket's attachment, and sets
   `setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))`, so pings never wake it. It sleeps
   between events and is not billed for the time connected.
4. The server sends `hello` (`{ head, c, cursor, billing }`). The device counts the socket as up only from then.
5. A new socket from a device closes that device's older one (`bye`, `replaced`). Nobody else's socket is ever closed
   to make room: the number of sockets is bounded by the number of devices.

Frames are JSON text, `{ t: <a name from FRAMES>, … }`:

| From the server | Carries | The device then |
|---|---|---|
| `hello` | `head`, `c`, `cursor` (the same number as text), `billing` (this device's view, §12.5) | Pulls if it is behind `c` |
| `sync` | `c` | Pulls |
| `msg` | `room, seq, id, ver, mid, e, f, at, ct` | Opens it, shows it, counts unread, looks for a mention |
| `read` | `room, seq` | Moves its read mark (another of this member's devices read) |
| `join` | the join request | Admits, or shows it to the admin (§11.3) |
| `bill` | `billing`: this device's own view (§12.5; one frame is made for each pair of role and device kind) | Updates the gate and the banners |
| `bye` | `code` | `replaced`: stops, without reconnecting. `closed`: shows teams paused. Any other code only makes the device pull: it believes the log, not the frame (§7.6). The server sends `removed` both to a dropped device and to a member whose pages changed (there is no other code): either way the device pulls, and decides from the verified log alone |

From the device: `mark` (`{ room, seq }`) only. Everything else a device sends goes over HTTPS, so there is one way to
send, with one outbox. A frame that is not a mark (not JSON, another type, a room that is no room's name, a number
that is not whole) closes the socket at once (`1008 bad-frame`): every frame but `ping` wakes the team's object and is
billed, and such a frame would count for nothing against the day. `ping` is answered by the runtime and never reaches
the object.

**The polling fallback, which really polls** (`live.js`).

- Two timers that do not know each other: the **reconnect** timer (1 s doubling to 60 s, with jitter) and the **poll**
  timer.
- The poll timer runs whenever the device is online and **no socket is up and greeted**. Every 60 s, every 15 s
  while a chat is on screen, and every 5 minutes while Vdex is hidden, it pulls (`sync`), which brings records, each room's last `seq` and unread counts,
  and then fetches the tail of every room that moved. It is started when the team opens and stopped only by `hello`.
  A failed reconnect does not touch it.
- The socket is tried at once when the team opens, then after about 2 and 4 s (1, 2 and 4 s after a socket that was
  up and greeted drops); after 3 failures in a row it is tried only every 10 minutes
  (`socketRetryMs`); polling carries on. Coming back to the front pulls at once and tries the socket again.
- Spec 135 blocks WebSockets, opens no chat, and sees a message from another device arrive and be counted.

**The desktop app** reaches the server through its own local server (`desktop/main.js`, track D1), so that in every
app the organisation's addresses are the page's own origin: `index.html`'s policy (`connect-src 'self' https:`) already
allows them, the socket included (checked: Chromium allows a same-host WebSocket under `'self'` and blocks `wss:` to
another host), and the server needs no cross-origin headers on `/org/`. That local server answers any page on the
computer, so the pass-through is strict:

- it forwards only paths under `/org/`, and only when the request's `Origin` (or `Sec-Fetch-Site: same-origin`) says the
  app's own page and its `Host` is the app's own, as the sign-in routes of that server already check. Anything else
  gets the 404 or 405 it gets today;
- HTTP goes out with Electron's `net.fetch`, as `desktop/licence.js` does, so the system's proxy settings hold. It adds
  no header of its own and keeps nothing;
- the WebSocket upgrade is passed on with Node's `tls`, which does not know system proxies. A desktop behind one gets
  no socket, and polls;
- the page is sandboxed, so the preload script cannot read a file: `desktop/org.json` is read by `main.js` (absent
  means false) and handed over through `additionalArguments`. The file is listed in `package.json`'s `build.files`
  (track W's line; until then the default holds);
- **Buy** in the desktop app opens `https://vdex.crowmade.app/org/buy?p=…` in the system browser, never the local
  address.
A browser whose policy check does not count `wss:` on its own host as `'self'` blocks the socket; that device polls.
The device sends `ping` as soon as a socket opens (Miniflare delivers nothing to a socket that never spoke).

### 9.9 Where chat appears

- **The Team page**: a General chat card with the latest messages and a composer; tapping it opens the whole thread.
- **Each booking**: a **Chat** button with its unread count on the booking's page (through the `'booking'` hook),
  which opens the thread as a view of the booking; and a count on the booking's row in the day and month lists.
- **A thread**: messages by day, the author's name and time, own messages on one side; "New messages" above the first
  unread; older messages fetched 50 at a time on scrolling up; the newest 200 of each room kept sealed on the device
  for offline reading.
- In a read-only team the composer is replaced by one line that says why. Reading and downloading files still work.

---

## 10. The server

### 10.1 Configuration (`cloudflare/wrangler.jsonc`, additions)

```jsonc
"assets": { …, "run_worker_first": ["/buy", "/licence/*", "/org", "/org/*"] },
"durable_objects": { "bindings": [
  { "name": "TEAM", "class_name": "Team" }, { "name": "MAILBOX", "class_name": "Mailbox" }, { "name": "METER", "class_name": "Meter" } ] },
"migrations": [ { "tag": "org-1", "new_sqlite_classes": ["Team", "Mailbox", "Meter"] } ],
"r2_buckets": [ { "binding": "ORG_FILES", "bucket_name": "vdex-org-files", "jurisdiction": "eu" } ],
"observability": { "enabled": true, "head_sampling_rate": 1 }
```

- The three class names and the tag `org-1` are **never renamed or removed**: that would destroy every team.
- `tools/site-files.mjs` and `sw.js`: `WORKER_ROUTES = ['/buy', '/licence/*', '/org', '/org/*']`, so the service worker
  never answers `/org/` from a cache.
- **Place** (decision 14). Every object is looked for with `env.TEAM.jurisdiction('eu')` when `ORG_PLACE` is `eu`, and
  plainly when it is `auto` (`Mailbox` and `Meter` the same). The two are different objects, and the place has to be
  known before an object can be found, so **`ORG_PLACE` is set once and never changed**: changing it would orphan
  every team, sign-in and trial mark. A team's row records the place it was made in only as a check (a mismatch is
  logged and refused). The bucket's jurisdiction is the line above. The privacy notice promises the EU, so the server
  is ready only when `ORG_PLACE` is exactly `eu`: unset, `EU`, ` eu ` or `auto` leave organisations off. (If the
  account cannot make an EU bucket at stage A, organisations stay off until it can: the notice would not be true.)
  workerd does not have jurisdictions, so the tests run `auto` under a test-only switch (`testing.anyPlace`); `eu` is
  proven in the owner beta.
- The bucket must exist before the first publish that carries this file, or that publish fails.

### 10.2 Routes

All under `/org`. Every answer is JSON with `Cache-Control: no-store` (but `status`: `public, max-age=300`, and
`price`: `private, max-age=300`, since it differs by country)
and `X-Content-Type-Options: nosniff`. A refusal is `{ "error": "<code>" }` with the status `ERR` gives. No route sends
cross-origin headers except `admin` (the owner's tool is a local file). Bodies are JSON of at most 64 KiB, except:
`POST log` 1 MiB, `POST teams` 256 KiB, `POST push` about 11 MiB (8 MiB of sealed bytes, written as base64), the
webhook 1 MiB. A body over its limit is refused from its `Content-Length`, and by a counter while it is read.
"Device" below means: a valid token, whose device is in the team's log now.

**The device's head.** A device sends the number of its own verified log head with every team request, as the header
`X-Org-Head: <n>`. A `removed` or `ended` answer then carries `{ head, log, more }`: the entries since that head (for a
removed device, up to the entry that took it out, and no further), which is the proof §7.6 asks for. Without the
header the log is given from the genesis. `more: true` means ask again with `?from=`.

This section is **as tracks S1 and S2 built it**. `buy`, `price`, `stripe-webhook`, `admin`, `billing` and
`/t/:t/buy` are S2's; while a Stripe setting is unset, `price` and the two buy routes answer `not-ready`.

**Open routes** (limited per requester, §10.8)

| Method and path | Request → answer | Refusals |
|---|---|---|
| `GET /status` | → `{ mode, apps, v, min, terms }` | none (`mode: 'off'` while unset) |
| `GET /price` | → `{ currency, country, base: { price, taxed }, seat: { price, taxed } }` | `not-ready` |
| `POST /auth/start` | `{ email, purpose: 'start' \| 'join' \| 'recover' \| 'forget', terms }` (`terms` is needed for `start` and `join` only) → `{ sent: true, left }` after a fixed half second, whatever the address; the email goes out after the answer | `bad-request`, `terms`, `beta`, `busy`, `mail-cap`, `closed` |
| `POST /auth/verify` | `{ email, code, purpose, device: { did, sign, dh, kind }, at, proof }` (the proof is over `{ email, purpose, did, at }`, the email exactly as sent) → `{ token, exp, ah, in: { tid, mid, role }?, invitations: [ { tid, mid, exp } ] }` | `code`, `tries`, `bad-request`, `busy` |
| `POST /auth/refresh` | `{ token, at, sig }` (the device signs `'vdex-org auth v1\n' + canon({ token, at })`; `at` must be above the last one used) → `{ token, exp }` | `unauthorised`, `removed` |
| `GET /buy?p=` | → `302` to a Payment Link, with `client_reference_id=<team id><ticket id>` and the admin's address prefilled where known. A person's browser comes here, so a refusal is a plain page: 404 "This link does not work"; 410 "This link has run out"; 409 for a ticket that has paid already ("This payment is done"), a base that is already paid for, or one whose payment can still be completed at Link; 503 "Not on sale just now". Nothing is charged on any of them | `not-ready` (JSON, nothing on sale) |
| `GET /no-invites?k=` | the link in an invitation email (`k` is signed, and names the address's hash) → a plain page with one button, "Don't invite this address again". The GET changes nothing (mail scanners open links) | `not-found` |
| `POST /no-invites` | the button: `k` as a form field → a plain page: "This address will not be invited again." It means: never emailed an invitation. An invitation made for that address is still listed when the person signs in on the join screen, and that sign-in clears the mark | `not-found` |
| `POST /stripe-webhook` | Stripe's signed event → `{ ok: true }`. Not held to requester limits; its signature is checked before any object is called | `unauthorised`; `server` (Stripe sends it again) |
| `POST /admin` | a request signed with the owner's licence key (key 1 or 9) as an organisation request, good for 10 minutes (§10.12) | `unauthorised` |

**Signed-in routes** (a valid token)

| Method and path | Request → answer | Refusals |
|---|---|---|
| `GET /me` | → `{ ah, in?, invitations, trial: 'free' \| 'used' }` | `unauthorised` |
| `POST /auth/forget` | `{ code }` → `{ ok: true, kept: ['trial-mark'] }` | `in-team`, `code` |
| `POST /teams/check` | → `{ trial: 'free' \| 'used' \| 'full', apps }` | `beta`, `other-team` |
| `POST /teams` | `{ genesis, bundle, wraps, terms, email? }` (`email`: the admin's own address, checked against the token and kept sealed, for notices) → `201 { tid, billing }` (the device's view, §12.5); the same genesis again, from the same address → `200`, the same answer. Never refused for a used or full trial: the team then starts `unpaid` (§12.2) | `bad-entry`, `other-team`, `apps`, `terms`, `beta`, `busy` |
| `POST /join` | `{ tid, mid, req: { t, mid, did, sign, dh, at, terms, sig }, email? }` (`email`: the joiner's own address, checked and sealed, for the one new-device email; a device always sends it) → `{ state: 'waiting' \| 'admitted' \| 'strict' }`. `req.did` must be the token's device. A device id that was ever in the log, or that the admin refused, answers `not-invited`. Too many waiting (3 a member, 30 a team) answers `busy` | `not-invited`, `expired`, `devices`, `other-team`, `seats`, `terms`, `busy` |
| `GET /join?tid=&from=` | the asker's own request, by its device id → `{ state: 'waiting' \| 'strict' }`, or `{ state: 'admitted', log, wraps, head, more }` (how a waiting device learns it is in; `from` pages a long log) | `not-invited` |

**Team routes** (`/t/:t/…`, a device of that team). The team's object decides from the log's state: a device that was
once in it gets `removed` with the entries up to its removal; anyone else `forbidden`; an ended team answers `ended`.
Only after that does a request count against the team's day (§10.8).

| Method and path | Request → answer | Refusals besides `unauthorised`, `forbidden`, `busy` |
|---|---|---|
| `GET /t/:t/sync?since=` | §8.4; its `billing` is this device's view (§12.5). Also `c`, the team's change counter (what `hello` and `sync` frames carry; the cursor is the server's own text and is never read by a device), and for the admin `notes` and `refusals`. Waiting join requests go to every member's device, but in strict mode, and for a device of the admin's own, to the admin only | — |
| `POST /t/:t/push` | §8.5 | per item: `conflict`, `epoch`, `forbidden`, `read-only`, `over-seats`, `quota-text`, `too-large` |
| `GET /t/:t/log?from=` | → `{ head, entries, more }` (as built the list is `entries`, not `log`). For devices in the team only: someone invited who never joins cannot read who is in it. A removed device is served up to its removal. An admin's read is counted as needed (§10.8). `team.recheck()` reads the log this way from 0 | — |
| `GET /t/:t/recovery` | a sign-in with the admin's address (no device in the team needed) → `{ bundle, wraps, head, log, more }` (`?from=` pages a long log); 5 a day for a team | `forbidden`, `busy` |
| `GET /t/:t/pack/:mid` | a sign-in with that invitation's address, for an invitation with a link → `{ pack, wraps, head, log, more }` (`?from=`) | `forbidden`, `expired`, `not-found` |
| `POST /t/:t/log` | §7.5 → `{ head }`, and with an invitation's `mail`, `mail: 'sent' \| 'cap' \| 'full'` (`full`: the address holds too many open invitations; this one is not listed for it and not emailed, so the admin sends the link instead). Members' devices only (§7.5 step 1) | `head`, `bad-entry`, `bad-wrap`, `seats`, `read-only`, `other-team`, `devices`, `expired`, `too-new`, `busy` |
| `POST /t/:t/wraps` | `{ wraps: [ … ] }`, at most 50, each sent by the device that made it → `{ taken, refused }` | `bad-wrap`, `wrap-refused` (every wrap was a silenced sender's, §6.4) |
| `POST /t/:t/wraps/refuse` | `{ s, e, by, why, at, sig }` → `{ ok: true, left }`. An admin sends `{ clear: { by: <mid>, to: <mid> } }` to take a sender's wraps for that receiver again ("until the admin has looked", §6.4) | `not-found`, `busy` |
| `GET /t/:t/joins` | → `{ joins: [ { mid, req, strict? } ] }` (`strict`: made with a company sign-in, for an admin to answer, §12.11) | — |
| `POST /t/:t/joins/refuse` | admin (strict mode's Refuse): `{ did }` → `{ ok: true }`; that device id is not taken again | `not-found` |
| `POST /t/:t/invite/prepare` | admin: `{ email }` → `{ ah, mail: true \| false }` (`mail: false`: the day's invitation emails are used up; the invitation can still be made, §11.1) | `self`, `member`, `invited`, `seats`, `over-seats`, `read-only` |
| `POST /t/:t/invite/resend` | admin: `{ mid, email }` → `{ sent: true, left }`, or `{ sent: false, mail: 'full', left }` when the address holds too many open invitations (nothing went) | `not-found`, `mail-cap`, `expired` |
| `POST /t/:t/msg` | §9.3 → `{ seq, at }` | `epoch`, `read-only`, `over-seats`, `quota-text`, `too-large`, `forbidden`, `not-found` (an archived booking's room) |
| `POST /t/:t/reseal` | admin (B2, §13.7): `{ room, items: [{ id, ver, e, f, ct }] }`, at most 50: a booking's messages sealed with the Bookings key, sealed again under the room's own key (the same id, version, epoch and size, the room flag added) → `{ taken }` | `forbidden`, `bad-request`, `read-only`, `not-found` (an archived booking's room) |
| `GET /t/:t/room/:room?before=&limit=` | → `{ msgs: [ { seq, id, ver, mid, e, f, at, ct } ], more, v }`, newest first; `v` is the room's change counter (§10.4). A room with no message yet whose counter an upload moved answers `{ msgs: [], more: false, v }`. With `unkeyed=1` (an admin's device, a booking's room; B2, §13.7): only its messages not yet sealed with the room's own key, whatever their number; with `after=<seq>` too, `seq` (the room's last number) and `who` (the members who wrote after `after`) | `not-found` (a room never used, or one whose booking was archived); `forbidden` (`unkeyed` asked by another than an admin, or of another room than a booking's) |
| `POST /t/:t/read` | `{ marks: { <room>: seq } }` → `{ ok: true }` | — |
| `POST /t/:t/files` | `{ room, size, n }` → `{ fid, have }` | `quota-files`, `quota-free`, `file-size`, `read-only`, `over-seats`, `not-found` (an archived booking's room) |
| `GET /t/:t/files/:fid` | → `{ size, n, have, done }` | `not-found` |
| `PUT /t/:t/files/:fid/:i` | the sealed chunk, at most 4 MiB + 16 → `{ ok: true }` | `too-large`, `not-found`, `forbidden` |
| `GET /t/:t/files/:fid/:i` | → the sealed chunk | `not-found` |
| `POST /t/:t/files/:fid/done` | → `{ ok: true }` | `bad-request` (chunks missing) |
| `DELETE /t/:t/files/:fid` | the uploader, before `done` → `{ ok: true }` | `not-found` |
| `POST /t/:t/number` | `{ kind }` or admin `{ kind, set }` → `{ n }` | `forbidden`, `read-only` |
| `POST /t/:t/live-ticket` | → `{ k }` | — |
| `GET /t/:t/live?k=` | the WebSocket | `unauthorised` (no upgrade) |
| `GET /t/:t/billing` | → this device's view of the billing state (§12.5), made as on every other road. An admin's look is never refused for the team's day; a member's counts and can be refused (§10.8) | `busy-day` (a member) |
| `POST /t/:t/buy` | admin: `{ kind: 'base' \| 'seats' }` → `{ url }` (`/org/buy?p=<ticket>`, good for 10 minutes). Never refused for the team's day | `apps` (403, a store-app device), `forbidden`, `not-ready`, `bad-request` with `why`: `paid` (a base runs on), `link` (one can still be paid for), `base-first` (seats before a base), `seat-subs` (the team holds `LIMITS.seatSubsMax`, 20, seat subscriptions, counting a seats ticket used with no payment yet: each Add seats is one, and deleting the team cancels each), `seats-max` (the team counts `LIMITS.extraSeatsMax`, 200, extra seats, §12.4) |
| `GET /t/:t/export?cursor=` | → a page of everything this member holds: records, then messages. The last page also carries `rooms` (each with its change counter `v`, the rooms with no message yet among them at `seq` 0) and `files`: every finished upload of a room this member reads, `{ fid, room, msg, size, n }`, with `msg` null for an upload no message names | — (allowed while read-only) |
| `POST /t/:t/archive` | admin: `{ k, how: 'drive' \| 'device', size, at, v, sig }`, signed by the device over `'vdex-org archive v1\n' + canon({ t, k, how, size, at, v })` (it deletes a chat: a token alone is not enough). `v` is the room's change counter the copy was made at. → `{ ok: true, freed }`: the room's messages and every file of it, those no message names included, are deleted, and its `rooms` row stays | `not-found`, `forbidden`, `bad-request`; `409 conflict` with `why: 'moved'` when the room's counter is no longer `v` (nothing is deleted; `moved` is not a code of `ERR`, which is frozen, so it rides in `why`) |
| `POST /t/:t/end` | admin: `{ entry, code }`, the code one asked for with purpose `forget` → `{ ok: true }`. The code and the entry are checked first, in the team's queue, like any entry (`verify()`, §7.5), and the team is marked `ending`: from then every write is refused at once, `busy` with `why: 'ending'` and `retry` (10 s), never held in the queue. Out of the queue the server then cancels every subscription of the team at Stripe (§12.3), with 5 seconds for each call to Stripe; back in the queue the entry is checked again and the log takes it (`commit()`). It is never refused for the team's day | `code` (and `tries` once the code's tries are used up), `head` (`prev` is not the current head), `bad-entry`, `bad-request` (no `end` entry, or a body of the wrong shape), `busy` (the log is full; or `why: 'ending'`, another `end` is under way), `server` (Stripe could not be reached: the team stays and takes writes again; `cancelled` lists the subscriptions that were cancelled all the same), `not-ready` (the Stripe key is unset while the team has subscriptions) |

While a team is read-only these still work: every `GET`, read marks, the socket, `export`, `archive`, `buy`, `end`,
and the log operations §7.5 lists. Records and messages are not taken, tombstones included: a read-only team's
content stays exactly as it is.

### 10.3 Signing in (`auth.mjs`)

The same 6-digit code by email that the website's licence uses, with its own records and limits.

- **A code** is 6 digits, good for 15 minutes and 5 tries. It is stored hashed (`SHA-256(salt | ah | code)`) in the
  address's Mailbox. It is made and recorded only once the day's email share for it has been taken from the Meter
  (Mailbox `op_issue`, ruling 8). An ask refused for the share spends nothing of the address's hourly or daily counts,
  and a code already sent stays good, with the tries it has left.
- **Who gets one.** `start`: any address (in `beta`: only the listed ones). `join` and `recover`: only an address that
  is invited or a member somewhere. `forget`: only an address the server holds something for. Anyone else gets no
  email, and **the answer is the same**: `{ sent: true, left }`, after a fixed half second, with the email itself sent
  from the queue afterwards. Neither the answer nor its timing says whether an address is known.
- **`left`** is how many more codes this requester may ask for today for this address (it counts the requester's own
  asks, so it says nothing about the address). At 0 the screen's button is off and it says "That was the last code for
  today. A code can take a few minutes: check your spam folder. You can ask again tomorrow." (PPL-08.)
- **A code is for one purpose**: a `join` code does not verify a `forget` or a `start`.
- **Verifying** binds the sign-in to a device: `proof` is the device's signature over
  `'vdex-org auth v1\n' + canon({ email, purpose, did, at })`, checked with the `sign` key it sends. A right code is used up, but **for
  10 minutes the same code from the same device answers again** with a fresh token (PPL-07). A wrong code counts a try
  and answers `code`; after 5, `tries`. **An unknown address behaves exactly as a known one**: `auth/start` for an address that
  gets no email records a code with no hash and the same expiry, under the same limits, and `verify` counts tries per
  address against whichever is there, 5 in all for everyone together. So neither `code` nor `tries` tells the two
  apart, and a real code never has more than 5 guesses.
- **The token**: `v1.<b64u(canon({ ah, did, kind, iat, exp, jti }))>.<b64u(HMAC-SHA-256(k_token, the payload))>`, with
  `kind` the device's kind as it signed in (the server refuses buying and starting by it, §12.9), good for
  30 days, sent as `Authorization: Bearer`. The device renews it by signing a challenge (`/auth/refresh`), so a token
  copied off a device stops working when it runs out. A Mailbox keeps a floor: tokens issued before it are void
  (Delete my organisation sign-in, a removal).
- **The session length (B6).** Every team asks everyone to sign in again with a code at least every 1, 7 or 30 days
  (`SESSION`, 30 by default), counted from their last real sign-in, whatever they do in between. Any admin chooses it;
  the server keeps it as a policy of the team (Team kv `policy`, `policy.mjs`), never as a log entry, with the signature
  of the admin's device that set it (`SIGN.policy` over `{ t, policy, at }`), which every device checks against the log
  before it says who set it. A token also carries `aat` (its last real sign-in) and `via` (`code` or `trusted`); a
  renewal copies them and never moves `aat`, and every token ends at the earlier of its 30 days and `aat` + the session
  (a token from before them counts its `iat` as `aat`). The team refuses a token past that at once (`unauthorised`, why
  `session`), so a shorter session applies at once, and closes a socket past it (`bye` `closed`, why `session`). The
  device renews in a token's last quarter (at most its last week), says "Vdex will ask you to sign in again tomorrow" a
  day before (two hours before a day's session) with Sign in now, and past it signs in again as after any refusal,
  keeping the team's copy and what waits to be sent.
- The store reviewers' fixed address and code (`REVIEW_EMAIL`, `REVIEW_CODE`) work here as for the licence, with the
  same counted tries, so Apple and Google can join the owner's test team.

### 10.4 The Team object (`team.mjs`)

One per team, named by the team id. SQLite storage:

| Table | Columns | Holds |
|---|---|---|
| `kv` | `k TEXT PRIMARY KEY, v` | `made` (`{ at, place, trial, why }`: the place the team was made in is `made.place`), `x:bill` (S2's billing record, §12.5; S2's own keys carry the `x:` prefix), `usage`, `pausedAt`, `bundle`, `counter`, `daily` (the day's requests, in all and by member: `n`, `by`) |
| `log` | `n INTEGER PRIMARY KEY, h BLOB, entry TEXT` | The log. The reducer's state is kept in memory and in `kv.state` |
| `wraps` | `s, e, did, by, ct, sig, at, PRIMARY KEY (s, e, did, by)` | One wrap per key, device and sender (`did` may be `recovery` or `link:<mid>`). A dropped device's rows are deleted |
| `refused` | `s, e, did, by, bymid, tomid, why, at` | Wraps a device refused, counted by sending member and refusing member (§6.4) |
| `devs` | `did PRIMARY KEY, mid, kind, seen, since, out` | Each device's kind as it was admitted (a request uses the kind its token carries, which follows the latest sign-in; this column only stands in where there is none) and last day of use; `since`: the server's own time when it took the admission (for the 24-hour rule, §7.5); `out`: when it left |
| `recs` | `s, k, ver, e, f, size, c, at, ct BLOB, PRIMARY KEY (s, k)`; an index on `c` | The newest version of each record |
| `rooms` | `room PRIMARY KEY, s, seq` | Each room's last `seq`. An archived booking's row stays, so its numbers are never given again; the room itself answers `not-found` |
| `roomv` | `room PRIMARY KEY, v` | Each room's change counter (rulings-7, 9): one more for every message taken or changed, every file linked or freed, and every upload of the room finished. `GET room` and the export give it; `POST archive` must name it (§10.2). A room can have a counter before its first message (an upload) |
| `msgs` | `room, seq, id, ver, mid, e, f, size, at, ct BLOB, PRIMARY KEY (room, seq)`; unique `(room, id)` | The newest version of each message |
| `reads` | `mid, room, seq, PRIMARY KEY (mid, room)` | Read marks |
| `files` | `fid PRIMARY KEY, room, msg, mid, size, n, have BLOB, done, at` | Uploads and files |
| `joins` | `did PRIMARY KEY, mid, req, at, kind, mail, via` | Join requests that wait, with the device's kind and the joiner's address, sealed; `via` is `sso` for one made with a company sign-in, else null (B6, §12.11). `kv.blocked` holds the device ids the admin refused (the newest 500) |
| `mailq` | `id PRIMARY KEY, kind, to_sealed, due, tries, data` | Emails to send; the address sealed with `k_mail` |
| `tickets` | `id PRIMARY KEY, kind, exp, used` | Socket tickets used; purchase tickets issued; tests of company sign-in (§12.11), by a hash. A used purchase ticket's row is kept 5 days plus 48 hours (its `exp` is set 5 days past its use, and the alarm deletes a row 48 hours past its `exp`); it counts for one payment for 48 hours after its use at `/org/buy` (§12.3) |
| `events` | `id PRIMARY KEY, at` | Stripe event ids seen, kept 30 days |
| `arch` | `k PRIMARY KEY, how, size, at` | Bookings whose copy was confirmed |
| `num` | `kind PRIMARY KEY, n` | Quote and invoice counters |

An ended team keeps its `log` table alone for 7 days, then one mark in `kv` (§10.11). Every write that changes more
than one table is one transaction. The object keeps no plaintext of anything a team
wrote: `ct` columns are sealed on devices. A value is at most 1 MiB, inside SQLite's 2 MB limit for a row.

### 10.5 The Mailbox object (`mailbox.mjs`)

One per address, named by `ah`. It holds:

- `codes`: the current code's hash, expiry, tries, and the times codes were sent;
- `in`: `{ tid, mid, role, since }`, or nothing. **Only the person's own verified join or start writes this**
  (`claim(tid)`, called by the Team object inside the admission, answers `other-team` when another team holds it). One
  team per person (decision 7) is this one atomic claim, so two joins at the same moment cannot both win;
- `invitations`: up to 5 open ones `{ tid, mid, exp }`. An invitation claims nothing and blocks nothing (SEC-01);
- `noInvites`: set when the person follows "Don't invite this address again" in an invitation email. It means the
  address is **never emailed an invitation**. An invitation made for it is still kept and listed (else the person
  could never get a join code again); `invite/prepare` answers `mail: false`, and the invitation sheet says the
  email will not be sent. The person's own sign-in on the join screen clears the mark;
- `sess`: for each device that signed in, its `sign` key, kind and the time of its last refresh, for 30 days;
- `floor`: tokens issued before it are void;
- `trial`: `{ at, tid }`, kept under the **trial name** of the address: the address lower-cased, a `+tag` taken off,
  and for Gmail's two domains the dots taken out, then hashed as `ah` is. For a domain that is not one of about 45
  public mail services listed in `secrets.mjs`, the trial name is the domain alone: one free trial for a company's
  domain. (Someone at a public service that is not in the list shares their domain's trial; the owner's tool can
  allow one more start.) A second Mailbox under that name holds only this mark.

**Delete my organisation sign-in** (`/auth/forget`, with a fresh `forget` code): refused with `in-team` while the
address is in a team ("Leave the team first"). Otherwise the Mailbox is emptied at once: codes, invitations, floor
raised to now. What stays is the trial mark and, if the person chose it, `noInvites` (their word that no invitation
emails go to the address is not part of their sign-in), and nothing else. What a **team** keeps is separate and is said plainly:
a team's log keeps the scrambled address of everyone who was ever in it, until the team itself is deleted (DOC-1).

### 10.6 The Meter object (`meter.mjs`)

One in all, named `meter`. Counters only, no content and no addresses:

- trials running now (at most `ORG_TRIALS_MAX`, 10), each with its end; a place is freed the day the trial ends, paid
  or not (decision 21); trial starts in the last 30 days (at most 20);
- the day's emails by class (§10.9), with the notices' reserve for last-week emails;
- each team's kind: `paid` and `late` count as paid; every other kind is under the brakes of §16.2;
- per requester (the visitor's address, an IPv6 address by its `/56`, hashed with the day): code emails and start codes
  a day, trial starts in 30 days (open requests a minute and a day are counted in the Worker's own memory, below);
- per team: requests today, reported by the Team object in batches of 50;
- the bytes all unpaid teams hold, for the two brakes (§16.2), reported by each Team object when it changes by 1 MB or
  hourly;
- **which team a Stripe subscription belongs to** (`subs`: `sub → tid, kind`), written when a checkout completes.
  Stripe's later events (`invoice.*`, `customer.subscription.*`, `charge.*`) carry no reference of ours; this is how
  the webhook finds their team. As built it maps subscriptions only, not customers; a subscription it does not know is
  looked up by its Checkout Session at Stripe;
- **`lastweek`**: the teams in their last 7 days before deletion (with an address to write to), so the day's notices
  can hold places back for them (§10.9);
- **`owed`**: the subscriptions the server cancelled whose buyer should have money back, and those Stripe would not
  let it cancel, which are still being charged. The owner's tools list it (§10.12); the server refunds nothing. When a
  later cancellation of a subscription listed as `uncancelled` succeeds (`owed-cancelled`), its entry is dropped, or,
  where money is owed for it, kept with the new reason (rulings-7, 5).

The Meter is one object, so it must not sit on every request's path: per-requester limits for ordinary requests are
counted in the Worker's own memory and in the address's Mailbox, and reach the Meter only in batches. Only what must
be exact for everyone (trial places, the day's emails) asks it each time.

Counts kept in memory are written every 50 changes; a count lost when an object is put away errs toward allowing.
The limits the Worker keeps in its own memory (open requests, the device bucket, join requests, the 20 refusals) are
per running copy of the Worker: where Cloudflare runs several, each counts for itself.

### 10.7 R2

Bucket `vdex-org-files`. A chunk's key is `t/<tid>/f/<fid>/<i>`. Chunks are sealed on the device; R2 holds no names.
Chunks go through the Worker (`PUT`, `GET`), streamed, never held whole in memory. A team's deletion lists and deletes
by the prefix `t/<tid>/`.

### 10.8 Rate limits and caps

All numbers are in `proto.js` (`LIMITS`, `QUOTA`, `EMAILS`).

| Who | Limit | Refusal |
|---|---|---|
| A requester with no sign-in | 30 requests a minute, 300 a day; 5 code emails a day, or up to 30 (`codesPerOfficeDay`) where `ORG_EMAILS_PER_DAY` is raised: half of the day's share for codes, as a whole office may share one address; 3 start codes a day; 3 join requests an hour, 6 a day; while `ORG_PLAN` is `free`, 1 free trial in 30 days | `busy` with `retry` (why `codes` for the codes) |
| An address | 5 codes an hour, 4 a day; 5 tries a code; 5 open invitations | (silent), `tries` |
| A device | A bucket of 240 requests, refilled 4 a second. Chunk and export requests have a bucket of their own, 60 a minute, so a big upload cannot starve the rest | `busy` with `retry`; the device waits and retries, up to 30 s |
| A live-chat socket | One a device (`socketsPerDevice`). 60 frames at once, then one a second (`socketFramesBurst`, `socketFramesPerSecond`): every frame wakes the team's object and is billed. A frame that is not a valid read mark closes it at once; a read mark counts against the team's day as a request does, so a socket's billed frames are the day's requests plus at most one bucket | closed `1008 bad-frame` at a frame that is not a mark; `1008 busy` past the frames; `1008 busy-day` past the day |
| A member | 5 devices; 20 open uploads; 3 waiting join requests | `devices`, `busy` |
| A team | Requests a day: trial 5,000, paid 100,000, read-only 1,000. **A request counts against a team only once the object has found the token's device in its log.** Requests refused as `removed`, `forbidden` or `unauthorised`, and join requests by people not yet in the team, count against the requester (SEC-02); after 20 refusals in a day from one sign-in the Worker answers without calling the object. **One member** (all their devices together, so more devices are not more of the day) may use at most a quarter of the team's day (`deviceShareOfDay`). **What an admin's device needs to put the team right is counted but never refused** for the day, the quarter or the brake: log requests whose entries are all `drop`, `remove`, `lapse`, `uninvite`, `rotate`, `pages` or `end` (`DAY_FREE_OPS`). **An admin's `sync` and reading of the log** have an allowance of their own past the day (or the quarter): 2,000 a day (`adminReadsDay`), then `busy-day`. **Nor are an admin's billing look and the ticket for Buy** (`BILL_FREE_HOOKS`; the pass is only for an admin's device, so a member's billing look counts and can be refused), so a team that has used its day can still pay. The Meter is told at most the team's own day (`reqs()`), so these never count twice against the brakes | `busy-day` |
| A team | Text: trial 50 MiB, paid 500 MiB. Files: trial 500 MiB, paid 25 GiB plus 2 GiB for each extra seat. A file: 200 MiB | `quota-text`, `quota-files`, `file-size` |
| A team | 50 open invitations; 30 waiting join requests; 20,000 log entries; invitation emails a day: trial 5, paid 10 | `seats`, `busy`, `mail-cap` |
| A team | Pushed records a day: twice its requests a day in items (`writesPerRequest`: trial 10,000, paid 200,000) and 64 KiB a request in bytes (`writeBytesPerRequest`: trial about 312 MiB, paid about 6.1 GiB), team-wide, so a push counts its work and not only one request | `busy-day` with `why: 'writes'` |
| A team | Keys changed a day that are not due: 60 (`rotatesPerDay`; each is a wrap for every holder, kept); a due key is always changed. Buy tickets: 20 a day, and one unused of a kind at a time (`buyTicketsDay`). Seat subscriptions: 20 (`seatSubsMax`); extra seats counted: 200 (`extraSeatsMax`). A room's unread count is first made among its newest 1,000 messages (`unreadCounted`), then kept for each member and changed by what comes, what is read and what is deleted (§9.4) | `busy` with `retry`; `bad-request` `seat-subs`, `seats-max` |
| The Worker | A team's `busy-day` (and a braked unpaid team's) is remembered by the running copy of the Worker for that device and route, up to 10 minutes or the `retry`, so a device past its day is answered without waking the object (`busyKeptMs`, in code). Never for log writes, what is sent to the staff list, billing or Buy, nor a push refused for `writes` | `busy-day` |
| Cloudflare, in front of the Worker | The zone's rate-limiting rule (the owner's, in the dashboard, not in `proto.js`; `docs/organisations.md`, stage B): 600 requests a minute from one internet address to `/org/`, then blocked for a minute. The Worker's own limits live in each running copy; this one holds across them. It counts requests, not a socket's frames | Cloudflare's own block page (429) |
| Everyone | 30 organisation emails a day, in four shares (§10.9); 10 trials at once; while `ORG_PLAN` is `free`, 20 trial starts in 30 days (a team past these starts `unpaid`, §12.2) | `mail-cap` |
| Every unpaid team together, while `ORG_PLAN` is `free` | 8 GiB of files, 3 GiB of text, 60,000 requests a day | `quota-free`, `busy-day` |

A body over its limit is refused from its `Content-Length` before it is read; a body with no length is read through a
counter that stops at the limit.

### 10.9 Emails (`mail.mjs`)

Sent through Resend from `ORG_MAIL_FROM`. Every email is plain: fixed words, the one link `https://vdex.crowmade.app/…`,
and nothing a user typed.

| Kind | To | When | Share of the day |
|---|---|---|---|
| `code` | The address signing in | On request | to start a team: 4; to join, recover or forget: 10 |
| `invite` | The invited address | When an `invite` entry is stored; and Send again | invitations: 8 |
| `device` | The member whose address a new device joined under (the address the device sent with `POST /join`) | On an `admit`; at most one a day a member | notices: 8, before every notice but last-week |
| `trial-ending`, `trial-ended` | The admin | 3 days before the trial's end; on the day | notices |
| `unpaid-ending` | The admin | 3 days before a team that never paid is deleted (§12.2) | notices |
| `card-failing` | The admin | Stripe's first failed payment (decision 22) | notices |
| `readonly` | The admin | The day the team turns read-only | notices |
| `last-week` | The admin | Each of the last 7 days before deletion (decision 3). These go first within the notices' share | notices, first |
| `over-seats` | The admin | Day 0 and day 11 of the 14 days' notice | notices |
| `deleted` | The admin | When the team has been deleted for not being paid for; and when its admin deleted it and Stripe would not let the server cancel a subscription (to say what is still charged and how to stop it) | notices, with last-week |

- **Shares.** The day's 30 (`ORG_EMAILS_PER_DAY`) are split 4, 10, 8 and 8: codes to start a team, codes to join,
  recover or forget, invitations, notices. A share cannot use another's. Codes to start go to any address, so they
  have the small share: strangers asking for them can never stop a member signing in, and neither they nor
  invitations can stop a last-week warning. Raising the variable scales the shares.
- **Inside the notices' share**: last-week emails go first, and the `deleted` email counts with them. What is held
  back for them on a day is the number of last-week emails still due that day (teams in the Meter's `lastweek` that
  have not had today's), at most 7 (`lastWeekReserved`). With none due, all 8 are free. Of what is left, the last
  free place is kept for a `device` email: another notice needs two free places, a new-device email one.
- **A notice is worded when it is sent.** A warning that waited in the queue is looked at again then: its words are
  made from the team as it is, and it is dropped without a word if it is no longer true (the trial was bought, the
  members came back under the seats). One that found no place today goes the next day.
- **The `deleted` email goes before the team does** (it cannot wait in a queue that goes with the team). On the
  deletion day of an unpaid team, with no place today the deletion waits for the next day's, for at most 7 days; then
  the team goes all the same, and the log says the email did not (`org alarm deleted-untold`). The admin's own `end`
  waits for nothing: when a subscription could not be cancelled, the email saying it is still charged goes only if a
  notice place is free at that moment; otherwise it is not sent and no line says so, though the `org owed` and
  `org subscription-outlives-team` lines are still logged (§22.5 lists this for the lead).
- **Dates in notices are last days**, by the noon rule of §12.5.
- **A member cannot sign in five new devices in one day**: an address gets 4 codes a day (3 for an unpaid team's
  addresses). The screens say so when the codes run out, and when to try again.
- **One trial team cannot use up the join codes.** Codes to addresses that are in, or invited to, one trial team: at
  most 3 a day for that team (`codesPerTrialTeamDay`). Otherwise one trial admin who invites a few addresses of their
  own could ask for the whole day's share. **Nor can many**: addresses in no paid team (trial and unpaid teams, and
  people in no team) take at most 6 of the codes' 10 a day together (`EMAILS.codesUnpaidShare`, scaled with
  `ORG_EMAILS_PER_DAY`; the Meter's `code:free` count), so throwaway teams never leave a paying member without a code to
  sign in, recover or delete. (A Turnstile check on codes to join, recover or delete is not asked: the desktop app's
  page cannot show one.)
- **An invitation does not depend on its email.** When the day's invitation emails are used up, the invitation is made
  all the same, and the admin is told: "The email could not be sent today. Tell <address> to open
  vdex.crowmade.app/index.html#team=join and sign in." Joining needs only the address and its code.
- **An invitation email** names the admin's verified sign-in address, says "invited you to their team on Vdex", gives
  the steps (§11.1), the link, the date it runs out, and "Don't invite this address again". It carries no team name
  and no person's name (the server knows neither) (SEC-11).
- **Every invitation email counts** against the invitation (3 sends, 10 minutes apart), the team's day and the share,
  whether it is the first or Send again (DOC-5).
- The queue is in the Team object. An email that fails is tried 3 times over an hour, then dropped and noted for the
  admin ("The invitation email could not be sent"). Two drains at once cannot send the same email: a row is claimed in
  a transaction before it is sent.
- The admin's address for notices: the admin's device gives it at the start and after each sign-in, and whoever takes over as
  the primary admin (B6) gives theirs with the acceptance, checked against their scrambled address and written with the
  step-down; it is kept sealed with `k_mail` in `kv`. A notice that finds no address waits for one: it is marked as told
  only once its email is queued.

#### 10.9.1 The email summary (idea 19, December 2026)

A member may have the team's server email them a summary, once a day or once a week (`DIGEST_HOW`), from the Team
page's **Email summary** card (`js/org/digest.js`, loaded with `import()`). `POST /t/:t/digest { how, email }` turns it
on with the address the device signed in with (the server checks `ahOf(email)` against the token, as a join does, and
keeps it sealed in the `digest` table) or off; `GET` answers this member's choice and whether the service sends
summaries now (`open`). The team's alarm (`digestTick()` in `cloudflare/org/digest.mjs`) takes each member whose
summary is due: a member who has left or been removed is deleted with their address; otherwise three counts since the
last one, in what that member can see (`scopesFor()`): chat messages first written since by others (`ver = 1`) in the
team chat and, with Bookings, the bookings' chats, and, with the team's key, the departments' chats (`d.%`, B2: the
server cannot tell whose department a room is, so it counts every one the member can read); records of the Bookings page written since by anyone (bookings,
templates, checklists and archive notes alike: the server cannot tell them apart, so the email says "changes in
Bookings", not bookings); files finished since by others in
those rooms. Nothing new: no email, and the next is due a period on. Otherwise the summary takes a place in the day's
share of summaries (the Meter's class `digest`, `ORG_DIGESTS_PER_DAY`, 0 unless the owner sets it: apart from the 30 a
day of codes, invitations and notices, so a summary never takes their place); with none left it waits a day and still
counts from the last one sent. The email (`digestMail()`) holds the counts and the day they count from, a link to Vdex
and a signed link that turns it off (`GET /org/digest-off?k=` shows one button, `POST` is the button), also given as
`List-Unsubscribe` with `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), so a mail app turns it off in
one click. It goes through the team's mail queue like the other emails, in seconds (the alarm that queues it looks at
the queue again after `digestTick()`), and one the member turns off while it waits is dropped, not sent. Cost: §16.3.

**Switched off until a team asks** (the owner's decision of 10 December). While `ORG_DIGESTS_PER_DAY` is 0 or unset
the summary is not offered: `GET` answers `open: false` and the card stays hidden (a member who turned it on before
sees their choice, that Vdex is not sending summaries just now, and only Off); `POST` with `daily` or `weekly` is
refused `digest-off` (409), so nobody turns on what is never sent; `off` is never refused. Rows already in the table are
left alone and simply not sent. The owner turns it on by setting `ORG_DIGESTS_PER_DAY` above 0; everything then works
as above.

### 10.10 Logs (decisions 19 and 23)

- Cloudflare's own request logs stay on (`observability.enabled`), without the part of an address after the `?`
  (`redact_query_string`), and the privacy notice says so.
- The organisation code logs **errors and refusals only**: one line with the route's name, the error code and the
  team id. Never a line per request, per socket frame or per chunk. Never an address, a token, a code, a ticket, a
  key, a record or a message. Socket pings never run code.
- `head_sampling_rate` starts at 1. `docs/cloudflare.md` and `docs/organisations.md` say where the dashboard shows
  the month's log volume, and when to lower the rate: when a month passes 25 GB of the 50 GB that Workers Paid
  includes.
- Spec 132 reads everything the Worker logged during its run and fails on any address, token or `ct`.
- **Lines that ask the owner to act** (ruling A: a team whose subscription could not be cancelled is never deleted
  without a line the owner sees). Each names a team id at most:

| Line | What it means | What the owner does |
|---|---|---|
| `org owed <tid>` | Something a buyer should have back went on the owner's list, or a cancellation could not be made | Open "Money to give back" in the owner's tool; refund in Stripe by hand, or stop the subscription, and mark it taken care of |
| `org subscription-outlives-team <tid>` | A team was deleted (or is being) with a subscription Stripe would not cancel | Cancel it in Stripe's Dashboard; refund what is owed |
| `org stripe <status> cancel` | Stripe refused or did not answer a cancellation (`403`: the key lacks Subscriptions: Write) | Check the restricted key's permissions; see the `owed` line beside it |
| `org alarm subscription-missing <tid>` | A deletion is held, a day at a time, by a subscription Stripe has shown nothing of, until it is taken as ended (7 days of that, and past its paid period, or, if it never paid, past its start plus 7 days, §10.11). It ends by itself then | Look the team up; check that the key is of the right account and mode |
| `org alarm deleted-untold <tid>` | A team was deleted after a week without a place for its `deleted` email | Tell the admin by hand if it matters |
| `org webhook mode` | The key's mode and the events' mode differ (a sandbox key with live events, or the other way) | Put in the key of the same mode as the webhook |
| `org webhook shape` | An event came without its object: the endpoint sends thin events, and every event is ignored | Set the endpoint to Snapshot payloads (§22.4 B step 3) |
| `org team place <tid>` | A team was found under another `ORG_PLACE` than the one it was made in: every request to it is refused `not-ready` | `ORG_PLACE` was changed: put it back (§10.1) |
| `org webhook no-ticket <tid>`, `org webhook second-base <tid>`, `org webhook seats-max <tid>` | A payment came that bought nothing (no good ticket, a second base, or seats past the team's 200); it was cancelled and listed | Refund it by hand (see `owed`) |
| `org webhook team-ended <tid>` | An event came for a team that is gone | Look the team up; refund by hand if it was charged |

### 10.11 Alarms, and what `closed` means

Each Team object has one alarm, set to the next thing due: the mail queue; an upload's expiry; an invitation's expiry
(deleting a link's package and wraps); the trial's end; the read-only day; the last week's daily email; the deletion
day; the over-seats day; a usage report; old Stripe event ids.

**A team deleted for non-payment leaves no log entry** (the server cannot sign one). Its devices are answered
`ended` with no entry to prove it, so they delete nothing by themselves (§11.7): the team's copy stays on the device,
read-only, with **Remove from this device**.

**Deleting a team** (an unpaid team's deletion day, or the admin's `end`): R2 by prefix, then every table, then the
members' Mailboxes are released (`in` cleared), then the object's storage is emptied (`deleteAll()`). It is done in
steps an alarm can resume.

**After the admin's `end`, the log alone is kept 7 days**, so a device that was away can fetch the `end` entry and
verify it (§7.6). Content, files, wraps and the Mailbox claims go at once. After the 7 days, and at once for a
deletion with no entry, one mark remains (the team id and the day), and every asker gets `ended` with no proof.

**Before a team is deleted** its subscriptions are cancelled at Stripe (§12.3), and on the deletion day Stripe is asked
first about every subscription that could still be alive: a team is never deleted on old news. If Stripe cannot be
asked, the deletion waits an hour. A subscription Stripe shows nothing of (a `404`; a key of the wrong account or
mode is shown nothing too) is in doubt: the day Stripe first showed nothing is noted (`missing`), and while it is in
doubt it holds the deletion, a day at a time, with the log line of §10.10. **It never holds it for ever** (rulings-7,
6): one still shown nothing 7 days on, and past the period it paid for (one that never paid: 7 days past its start), is
taken as ended (`gone`, the day it was first missing; `missing` is dropped), and holds nothing more. The deletion
day asks Stripe about it once more: if Stripe still shows nothing it goes on the owner's list as not cancelled
(`uncancelled`), the team is deleted, and its last email says a subscription may still be charged. A refunded base that is cancelled for a new one is taken as ended the same way. A purchase begun before
the deletion day holds it for 24 hours and a minute after its ticket's use. Every team with a deadline wakes at least
once a day, and asks Stripe about each subscription that is not over once a day.

**`ORG=closed`, and `ORG` unset after it was set**, is the emergency stop. Exactly:

- every `/org` route answers `closed` (or `not-ready` when unset), and `status` says so, except, while `closed`, what
  lets people leave, which the terms promise always works (review 36): `auth/start` and `auth/verify` for the purpose
  `forget`, `auth/forget`, a team's `end`, and the owner's signed `admin`; an open socket is closed
  with `bye` at its team's next alarm or its next frame, not the instant the variable is changed;
- **the Stripe webhook is still taken in and acted on**, so no payment, refund or cancellation is lost;
- **alarms delete nothing and send nothing.** An alarm that fires while closed notes `pausedAt` once and sets itself an
  hour on. When it first fires open again, it adds the time closed, and one day more (the stop was first noticed by an
  alarm, which can come up to a day after it began), to the trial's end, the read-only day and the deletion day, and
  carries on. Until that first open alarm a team is shown as it was when the stop began. Nothing is lost and nothing
  is deleted while closed, however long (DOC-6), except what a person asked for: a team its admin ends while closed
  loses its content at once (only the week its log is kept waits for the server to open), and a team the owner's
  `wind-down` marked ends (§10.12);
- devices keep showing the team from their cache, read-only, with one line: "Teams are paused for maintenance. Your
  work on this device is safe and will be sent when they are back." Edits already queued wait in the outbox.

### 10.12 The owner's tools (`admin.mjs`)

Signed requests from `tools/licence-generator.html`, in a section of their own. Each is a note signed with the
owner's licence key (key 1, or the spare 9: the keys `/licence/admin` trusts) **as an organisation request**, so a
note made for a licence never counts here, nor the other way round; it is good for 10 minutes. Whatever is wrong with
one, the answer is the same `unauthorised`. No secret travels: the key never leaves the owner's page. The operations:

- `look`: a team found **by the admin's address** (the page never asks for a team id, which Vdex never shows): its
  state, dates, seats, usage, and Stripe's ids for its subscriptions, each flagged `missing` (since when) while Stripe
  shows nothing of it. As built, one taken as ended after 7 days of that (`gone`, §10.11) is no longer flagged; X3a
  adds that flag (§22.5);
- `owed`: the Meter's list, "Money to give back" (subscriptions the server cancelled whose buyer should have money
  back) and those it could not cancel, still being charged; `owed-done` takes one off ("Taken care of"). The owner
  refunds by hand, in Stripe;
- `trial-days`: give a trial 1 to 90 more days (the same note twice gives them once);
- `allow-start`: clear an address's trial mark, so it can start one more team with a free trial;
- `totals`: the Meter's totals: trials, the day's emails, what teams hold, the brakes, and what is on sale.
- `checks`, `decide` and `lift` (Licence checks, Ban, Dismiss, Lift ban): the weekly licence check's list, its open
  cases and the owner's decisions on them, and its bans (§10.13).
- `wind-down` (with `confirm: 'end every team'`): for the service's end (docs/organisations.md). It walks the Meter's
  team ids (teams, trials and subscriptions) in batches of `n` (1 to 100) from `after`, and marks each team (S2's
  `down`): it takes no more writes (`busy`, why `ending`), and its alarm, whatever `ORG` says (once every Buy page
  opened before the mark has closed at Stripe: `heldUntil`, as on the deletion day), cancels every
  subscription through the cancellation queue (what was paid goes on the owner's list as `wind-down`), queues the
  `wound-down` notice to its admin in its own mail queue and sends it within the day's notices (waiting at most a
  week), then deletes the team as the deletion day does. → { teams, marked, gone, busy, next }.
- `notice-all` (with `confirm: 'email every admin'`, a `kind` and a `date`, and no other field): the owner's notice
  to every admin, which only the server can send (it alone opens the admins' sealed addresses). Three fixed kinds,
  fixed words (notices.mjs), nothing typed but the date: `service-notice`, the service closes after `date`, its last day, at
  least 60 days ahead (the terms' `stop-service`); `breach`, the team server's security may have been breached, found
  on `date` (not ahead), with what the server can and cannot read of a team and a link to §3 of the privacy notice
  (the terms' `dpa-breach`); `subprocessor`, one is added to the list of sub-processors, or replaced, from `date`, at
  least 30 days ahead, with a link to that list (the terms' annex). It walks the Meter's team ids in batches as `wind-down` does; each team queues one email
  to its own admin in its own mail queue, sent within the day's notices (raise `ORG_EMAILS_PER_DAY` first; what finds
  no room waits for the next day), and keeps a mark (S2's `notices`: kind and date → when) so that the same notice is
  never queued twice. A team ended, being deleted or winding down counts as `gone`; one whose admin's end is under way
  is `busy`. Like every notice, it is not sent while `ORG` is closed: it waits for the server to open. A
  `service-notice` still waiting after its last day is dropped. → { teams, queued, already, gone, busy, next }.

New trials are stopped with `ORG_TRIALS_MAX=0`, which needs no tool. No tool reads content: there is none to read.

### 10.13 The weekly licence check (`check.mjs`)

The owner's request (4 December): every team checked once a week, at its own random day and hour, for a licence
shared or got round; the owner told, the admin warned, and a ban after four weekly checks in a row that find the same
team. The owner's decision of 10 December: no ban by the check alone. Four weeks in a row open a case, and only the
owner's Ban, after looking at the evidence, bans (GDPR Art. 22: no decision with legal or similarly significant effect
based solely on automated processing). It uses only what the server holds anyway (the content is sealed, §3), and keeps
it short.

**What is noted.** At each request of a device (team.mjs `device()`), once an hour: the hour, the device and its
coarse place (`request.cf` country and region, `GB-ENG`: never a town or the internet address) in `chk_seen`; for a
desktop sign-in, its install tag (`b64u(SHA-256('vdex-seat|' + install id))`, the 12 characters worker.mjs `tagOf`
gives; desktop/main.js sends the id only to `/org/auth/verify` and `/org/sso/finish`, as `X-Vdex-Install`) in `chk_dev`, and in its token
(`it`). The check deletes the week's hours when it runs; an install tag goes with its device.

**When.** The team's alarm (`weekly()` in `tick()`): its first check falls at a random moment of the week after the
team is first seen (`checkFirstMs` in tests), then every 7 days at the same hour. The window is the week since the
last check (at most 7 days), so nothing is counted twice.

**What is found** (each a `flag`, with counts and country codes only). The thresholds are in LIMITS, set so that a
person's normal use stays below them: one person with a phone, a laptop and the desktop app; a computer replaced;
travel with every device in the same country, whatever the number of countries; a VPN now and then. Travel with a
phone is not one country at a time: abroad, its mobile data usually comes home (roaming), so Cloudflare names the home
country while the laptop on hotel or venue Wi-Fi names the local one; and a work laptop on an always-on VPN that
leaves from another country clashes with the phone every working day. So a clash in which one of the two devices is a
phone or tablet (`play`, `ios`) is weak, and counts only on `checkClashDaysWeak` (6) days of the week.

| Kind | Found when, in one week | Why that number |
|---|---|---|
| `shared` | two devices of one member used in the same hour from two countries, on `checkClashDays` (3) days; on `checkClashDaysWeak` (6) when one of the two is a phone or tablet (roaming, a laptop's VPN) | one person cannot be in two countries in the same hour; a flight that crosses a border at the top of an hour, or a VPN switched on and off, makes one such day, rarely two. Region alone (England and Scotland) is never a clash |
| `devices` | `checkNewDevices` (4) new devices for one member, past their first week | a new phone, a reinstalled laptop and a browser are three at most; the first week, when a member sets up all their devices, is not counted |
| `seats` | members taken out and new members let in, at least `checkSwapMin` (3) and `checkSwapShare` (30 %) of the seats each way, or `checkReturns` (2) people taken out and let in again | a team's normal comings and goings are one or two people a week; the admin's doing, so the admin is the member it is about |
| `paid` | more members than seats with no over-seats notice running, stored more than `checkQuotaOver` (105 %) of the quota while trial or paid, or counted paid with its last period ended 2 days ago | the server's or Stripe's mistake as often as anyone's: it never bans |

For a desktop licence code (worker.mjs `takeSeat()`, only while `ORG` is on and `ORG_CODE_CHECK` is `on`: it reaches every
desktop buyer, who agreed only to terms.html and privacy.html, so it waits until those describe it): `checkCodeNew` (3) computers, and at
least `checkCodeShare` (30 %) of the code's seats, coming onto the code in a week past its first week in place of
others (a swap when full, or an `add` into a seat let go that week: release notes `free`), or `checkCodeCopies` (2)
copies of one installation (the `stale` answer). A computer put into a seat that was free is not noted at all: using
the seats the buyer paid for is not sharing. One or two replaced computers a week is normal; a lost answer makes one
`stale`, not two.

**What happens.** Each check reports to the Meter (`check-report`: the owner's list and the week's counts) and, when it
found something, warns the admin (the `check-warning` email and a `check` notice on the Team page: what was found,
about whom, week N of `checkWeeks`, how to contest). The count is each member's own (`chk.runs`, by member id): a
check that finds the member counts one more, a check that does not, or one more than 9 days after the last, starts
that member's count again, and `paid` counts for nobody (its warning says nothing of a ban). A member found at
`checkWeeks` (4) checks in a row is not banned: a **case** is opened for the owner (`chk.cases` in the team, the
Meter's `chk_cases` row `m:<tid>:<mid>`: when it opened, the keys a ban would cover, and the evidence of the weeks in a
row, kinds and counts only). One case per member at a time: while it is open the weekly checks go on, and each week that
finds the member again adds its evidence to it (the team sends its open cases with each report, so a case the Meter
missed is made again). From the fourth week the admin's warning says a person at Vdex will review it and may then
suspend that member's sign-in, and that nothing changes unless they decide so. The owner decides in the owner's tools
(§10.12 `decide`): **Ban** does what the check used to do by itself: the Meter's ban list gets `a:` their address hash,
`d:` each device and `i:` each install tag; their sockets close (`1008 banned`); the admin gets `check-ban`.
**Dismiss** bans nothing, the member's count starts again from zero (their findings cleared, as Lift ban does), and the
admin gets `check-closed` ("nothing to act on") and a `check-closed` note on the Team page. A case not decided within
`CASE_DAYS` (7) closes by itself as dismissed (the Meter's alarm, `caseLapses()`, asks the team, an hour on again if it
does not answer). Each decision goes on the owner's log (`decided`, the last 100), shown with the list. Sign-in (`/org/auth/verify`, renewal, starting or joining a team) asks the Meter `ban-peek` and answers
`403 banned` with the contact address; a banned member's device is refused at the team too. A code asked for with
purpose `forget` is the exception: a banned person gets a sign-in marked `only: 'forget'`, which reaches Delete my
organisation sign-in (`/org/auth/forget`) and nothing else (index.mjs answers `banned` to any other route), so the
erasure org-privacy.html §8 promises stays open to them. The rest of the team keeps
working; the count starts again for whatever is found next. For a desktop code the Meter does the same at the code's
own random moment: the buyer (the code's address, sealed) is warned; at the fourth a case `c:<ref>` is opened, with
the weeks' evidence (`chk_codes.weeks`), and the tags of the computers that came on are kept while it is open. The
owner's Ban takes the computers that came on in those weeks off the code's list, bans their tags, and the code takes no
new computer (`n:`), or where copies were found (in the case's last week) every computer is taken off and the code is
banned (`c:`); a refused computer gets `403 banned`. Dismiss, or no decision within 7 days, starts the code's count
again; the buyer is emailed the outcome either way (`code-ban`, `code-closed`). A code's email
that cannot be sent (no notice left in the day's share, Resend failing) is kept on its row (`owe`) and tried at each
Meter alarm, at least hourly, until sent; while a warning is owed the code's count waits at week 3 and no case opens, so
no buyer comes before the owner without having been warned. The notice is counted only once an email is sent.

**The owner.** A weekly summary email (the Meter's alarm) at `ORG_CHECK_EMAIL`, else support@crowmade.app: counts,
the open cases waiting for a decision (with the day each closes by itself), those that closed undecided that week, and
team ids, no address. A summary that cannot be sent (no notice left in the day's share, no Resend key, Resend
failing) keeps its week and is tried again (`sum.retry`: the next UTC day, or an hour on); its notice is counted only
once it is sent, and the Meter's alarm is never set less than 5 minutes ahead for it. The owner's page lists the open cases with their evidence, every team found (with its admin's address, opened only
there), the ban list, the desktop codes and the last decisions (§10.12 `checks`), decides a case (`decide` with
`ban` or `dismiss`), and lifts a ban (`lift` with a team, a team and member,
or a code): the team's count starts again. A Meter that does not answer never refuses a sign-in or a licence (fails
open).

**Kept.** `chk_seen` a week; `chk_dev` while the device is in the team; the team's findings (`chk`) `checkKeptWeeks`
(5) weeks; a case until decided, at most 7 days; a ban until lifted; the Meter's team row while something is found or a ban stands; a code's row while
something is found or a ban stands, its sealed address with it. Disclosed in org-privacy.html §3, §6 and §7 and
org-terms.html §13 (`check`, `t-check`, `c-check`, `check-contest`, `long-check`, `check-emails`, `check-terms`,
`check-dpa` in spec 80's map). Specs 150, 151, 153, 154. Cost: §16.3.

### 10.14 The admins' activity log (B2, idea 9)

Who did what and when, so a team can answer "who deleted this?". Only the team's admins read it; the server never can.

**Three sources, one list on the admin's device** (`js/org/activity.js`, loaded with `import()` only):
- **The signed membership log** (§7), which every device already holds: invited, invitation cancelled or run out, a
  device let in or taken out, removed, left, pages (and, with the roles track, roles) changed, admission settings, a new
  recovery key, terms agreed, the team deleted. Nothing new is stored for these. `rotate` is left out (its cause is its
  own entry); an operation a newer Vdex adds shows by its name.
- **Entries sealed by the device that did the thing** (`js/org/act.js`): records created, edited (the top-level fields
  that changed; for team:main the values of `name`, `archive` and `smaller`), deleted; a booking archived (its
  tombstones are not listed again as deletions); files added to or taken from a chat (count and names); keeping changed.
  An entry is `{ v, t, id, by, mid, nm, at, a: [{ i, op, k, r, t, f?, x? }], sig }`, signed by the device (`SIGN.act`),
  padded to a size class of `LIMITS.activitySealed` (16 KiB; too large, the fields go, then titles are cut, then actions),
  sealed as a box (`keys.js` `boxSeal`: ECDH P-256 with an ephemeral key, HKDF, AES-256-GCM, `VXA1`, the key's number;
  additional data `'vdex-org act\n' + tid + '\n' + n`) to the team's activity key. It travels as `act` in the body of
  the request that does the thing (push, msg, archive, keep): no request of its own. `i` is the item's place in its push;
  the server keeps the push's answers beside the entry (`ok`, e.g. `"10"`), so an action the server refused is never
  shown. A device's own `dev:` label is not logged. An entry that cannot be made (no key yet, an error) is left out: the
  action never waits for it. Once the team has a key, a push always carries an entry, even with no action in it.
- **What each push took, as the server noted it** (review fix): with or without an entry, the server keeps beside it
  the sending device (`by`) and each item's scrambled id and version (`its`: `k.ver,…`, in the push's order). The
  admin's device believes a record's action only if the record at its place `i` is the one the action names (the
  admin holds every scope's blind key, so `k` maps to the record id), and an entry only if its signer is `by`. A taken
  record no checked action names becomes a row of its own, from what the admin's device holds: created (version 1),
  deleted (the version it holds is that one, a tombstone, and its signature names the device) or edited (what changed
  not known); for an opened entry that simply left it out, only a deletion is shown. So a device on an older Vdex, or
  one changed to write no entry or a false one, cannot hide a deletion or blame another record. A deletion's title comes
  from another row about the same record (its creation's), when the log has one. Messages' files, archives and keeping
  from an older Vdex are still not listed.
- **The server's own events** (`cloudflare/org/activity.mjs` `actBill`, from `billing.mjs` `change()`): the billing
  state, seats, extra storage, a payment (the paid period moved on), a cancellation at the period's end. No content.

**The key.** A P-256 ECDH pair made by an admin's device after a whole pull when team:main has none (`upkeep()`, from
`sync.js`, when the log head moved or every `ACT.upkeepMs`). Its public half is written into team:main as
`act: { n, pub, kc, to }` (`kc`: the first 22 characters of the hash of `pub`; `to`: the admin devices it was given
to), an `ADMIN_KINDS` record, so no member and not the server can swap it. Its private half, with every older one the
device holds (the ring, at most `ACT.ring`), is boxed (`VXK1`) for each admin device's `dh` key and signed
(`SIGN.actkey` over `{ t, to, by, n, kc, h }`); the server keeps one box per (device, sender), takes them only from and
for admin devices (`POST …/activity { keys }`) and drops those of devices that are no longer an admin's. A device boxes
its whole ring to itself too, so keys given by a device that has left stay. When a device in `to` is no longer an
admin's, the next admin device to look makes key n + 1; old entries stay readable from the ring. A device not given the
current key yet leaves the boxing to one that has it. A new key's boxes are posted before the key is written into
team:main, so a request that fails publishes nothing; a key in team:main that no admin device holds a box of (lost by
an older build) is replaced by the next admin device to look. Two admin devices that make key n at the same moment both
box their own for every admin device: the ring keeps both (by n and kc), an entry is tried with every key of its number,
and team:main's merge decides which one is current. Not built: boxing the ring for the recovery key, so an admin who
loses every device and comes back with the recovery key reads the log only from the new key on (stated in the guide).

**Reading** (`page()`, `read()`): `GET …/activity?before=&limit=` (admin devices only; counted as a read, §10.8),
newest first, `LIMITS.activityPage` a page. Each entry is opened with the ring, its signature checked against the
signing key the log gave that device (also a device that has since left), and its `mid` against the member that device
was let in for: an entry that fails is left out and counted ("could not be opened on this device"). Rows are merged
with the log's, newest first, the same action sent twice (a retried request) shown once. Searched by words and filtered
by kind on the device; Export CSV (`backup.js` `csvText`, so a cell that looks like a formula stays text).

**Kept.** `act (seq, at, size, ok, ct, ev)` and `actkeys (did, by, n, kc, ct, sig, at)`, `kv actuse` (the totals). At
most `activityRows` (20,000) entries and `activityBytes` (32 MiB), the oldest first; each entry `KEEP.actDays` (90, 180,
365, 730 or 1,095 days; `actDefault` 365) after it came, by the team's alarm (`actTick`), chosen with the other keeping
choices (`POST …/keep` `set.act`, signed; an older Vdex's set of three leaves it as it is). Deleted at once with the
team's content (`actForget()` in `destroy()`). Disclosed in org-privacy.html §2, §3 and §6 and org-terms.html §3
(`act-sealed`, `t-act`, `long-act`, `activity` in spec 80's map). Specs 220, 221. Cost: §16.3.

**Older Vdex.** An older build ignores `act` in team:main (shape lets unknown fields through, and every build writes
team:main back with the fields it holds), sends no entries and never asks for the log: its members' actions show only
through the membership log. The server takes every request without `act` as before.

---

## 11. Invitations and joining

### 11.1 Inviting

The admin opens Team → Members → **Invite**, types an address, a name (kept in the sealed directory), ticks pages
(Bookings, Crew, Equipment and Venues are ticked; Money, Insurance and TC Notes are not: decision 4). The sheet then
shows the two ways in, side by side, with their difference in a line each: **Email an invitation** ("They are added
the next time someone in the team has Vdex open") and **Make a join link** ("They are added at once. Send the link
yourself, by a way you trust").

1. `invite/prepare` `{ email }` → `{ ah }`, or a refusal with words of its own:
   `self` "That is your own address."; `member` "<name> is already in the team."; `invited` "<address> is already
   invited. Send the invitation again?"; `seats` "All <n> seats are taken. Remove someone or add seats."; `over-seats`,
   `read-only` (§12). With `mail: false` the invitation is made without its email, and the sheet says what to tell the
   person (§10.9).
2. The device appends `invite` (with `mail: { mid, email }`, which the server checks against `ah` and uses once for
   the email) and writes the `dir` record.
3. The server emails the invitation. Its steps, which spec 134 follows word for word on a fresh profile:
   "1. Open this link on the phone or computer where you want to use Vdex: `https://vdex.crowmade.app/index.html#team=join`
   2. In the Vdex app from Google Play, the App Store or the desktop download instead: on the Bookings page tap **Add
   from a link**, and paste that link. 3. Type this address and the 6-digit code Vdex emails you."
   (**Add from a link** is on the Bookings, Crew and Equipment pages today: `openAddFromLink()` in
   `js/share-add.js`. Track U3 makes it hand a `#team=` link to `boot.js`.)
4. The invitation runs 14 days. The admin's list shows it as waiting, with **Send again** and **Cancel**.

### 11.2 Signing in to join

The join screen asks for the address, then the code. `verify` answers with the invitations for that address. With one,
the screen shows "<admin's address> invited you to their team" and **Join**; with several, a choice; with none, "No
invitation was found for this address. Ask your admin to check the address they typed." (the same words whether the
address is unknown or the code was right for an address with nothing waiting). The person ticks the organisation terms
(§21.2) before Join.

A person in a team already (on any device) can only add this device to that team. Joining another is refused with
`other-team`: "This address is already in a team. Leave it first (Settings → Account)."

### 11.3 Being let in (automatic, the default)

1. The new device makes its keys and posts `/join` with a signed request
   (`'vdex-org join v1\n' + canon({ t, mid, did, sign, dh, at, terms })`, `terms` being the version it ticked).
2. The server checks: the token's address is the invitation's or the member's `ah`, and the token's device is the
   request's; fewer than 5 devices; not expired; a seat is free. It stores the request and sends a `join` frame, with the request in it, to every socket of the team.
   The same device asking again changes nothing and sends no frame.
3. **Any member's open Vdex** checks the request's signature and the log, appends `admit` (`via: 'auto'`, with the
   request in it), and posts wraps of every key the new member's pages need, to keys from its own verified log only.
   **It raises the new-device notice itself, at once**, and so does **any device that supplies a key to a device
   admitted `via: 'auto'`**, whoever signed the admission: "Your Vdex gave a new device the keys for Sam's pages.
   Safety code …. If you did not expect a new device for Sam, tell your admin: only your admin can shut it out." So a
   device that gave keys away always says so, whatever the server shows the others. If two do it at once, one's append answers `head` and it sees the
   work is done.
4. The new device, waiting on `GET /join` (every 3 s, then slower), gets the log and its wraps, verifies the log
   against the team id, checks every wrap, and opens the team.
5. **Everyone who should know is told**: the member's other devices and the admin's show a notice ("A new device joined
   as Sam: iPhone. Safety code 12345 67890 …. If this was not you, remove it."), with **Remove**; the member gets one
   `device` email. The notice stays until seen.
6. If no team device is open, the screen says "Waiting for someone in your team to open Vdex. You can close this: you
   will be let in the next time one of them does. Until then, what you add in Vdex is in your own Vdex, not in the
   team." and the request waits (for the invitation's life).
7. Let in behind a closed screen, the team does not take the place of the person's own Vdex. Once nothing is open over
   the app and they are not typing, a sheet says "You are looking at your own Vdex. What you add here is only yours",
   with **Open <team>** and **Stay in my own Vdex**; it is asked again at the next start if Vdex was closed before they
   answered (`logi-team-offer`).

**The admin's own second device** is never let in automatically (§7.3). Its screen says "Open Vdex on a device where
you are already in the team, and approve this one there (Team → Devices)", and shows its safety code to compare. Or:
"I have the recovery key".

**The sixth device** is refused with `devices`: "You already use this team on 5 devices. Remove one first: Team → My
devices, on one of them. Or ask your admin to remove one." (PPL-05.)

### 11.4 Strict mode

Team settings → **Approve each device myself**. Then only the admin's devices admit (`via: 'admin'`). A join request
shows on the admin's Team page with the member's name, the device's kind and its safety code, and **Let in** or
**Refuse**. The Let in sheet says: "Ask <name> to read you the code on their screen. Let them in only if it is the
same as this one." Strict mode protects only when that is done. The waiting device shows its own safety code and "Waiting for your admin". Refuse deletes the request and
blocks that device id: the server refuses it at `/join` from then on (`not-invited`).

Join requests cost the team nothing: they are limited per requester (3 an hour, 6 a day) and per member (3 waiting),
and a repeat is no new request.

### 11.5 Starting a team

1. **Sign in** with the admin's address (`start`), tick the organisation terms. `teams/check` says whether the free
   trial is there: `free`; `used` ("This address has had its free trial. You can start the team and pay to use it.");
   `full` ("All free trials are taken just now. You can start and pay, or try again in a few days.").
2. **Name the team** (kept sealed), and **Your name** beside it: filled in from the person's own profile where it has
   one, and never required. It is sealed with the start (`person` in `meta.draft`) and written into their `dir` record
   as the team opens. Left empty, the team sees their address, and the Team page offers it once (§15.4).
3. **The recovery key.** The device makes everything locally: its keys, all eight scope keys, the recovery key and
   bundle, the genesis entry. It shows the recovery key with **Copy**, **Print**, and "Write it down. Vdex cannot show
   it again. Without it, losing your devices loses the team's admin rights for good." Nothing has been sent.
   **A reload here throws all of it away** and the flow starts again with a new key (PPL-02).
4. **Type it back.** Only a match goes on. Then the device seals the start (everything but the recovery secret) into
   `meta.draft` and posts `/teams`.
5. **The answer.** `201`, or `200` for the same genesis sent again from the same address: the team is open; `logi-space` is written; the
   draft is deleted. **If no answer comes**, the screen says "Could not reach Vdex. Your team is saved on this device
   and Vdex will finish starting it when the connection is back." and that is true: the draft is sent again when the
   connection returns, every 30 s while the screen is open, and at the next start. The team id is the genesis's hash,
   so a second send can never make a second team or use a second trial (PPL-01). As built (`first-use.js`):
   - A start that finishes while its sheet is open is shown at once ("<name> is ready."). One that finishes after its
     sheet was closed opens **behind the switch**, with the toast "<name> is ready. Use the switch at the top to open
     it.", so a team is never put on show under what the person is typing. A start finished at the next start is shown
     only when nothing is over the app and no walkthrough runs; otherwise it waits behind the switch with the same
     toast.
   - A held start **refused for good** (`terms`, `beta`, `apps`, `ended`, `bad-entry`, `bad-request`, `bad-wrap`,
     `other-team`, `in-team`) is thrown away, and the person is told why and "Nothing of it was kept: you can start a
     team again, or join one." `forbidden` and `unauthorised` keep it.
   - A **waiting join refused at a start** (`not-invited`, `expired`, `not-found`, `other-team`, `in-team`, `devices`,
     `terms`, `ended`) is cancelled and said in words: "This device was not let in to the team. Ask your admin." or
     "Your request to join the team has ended. …". A held start and a waiting join are both taken up at a start.
   - A **waiting join whose own sign-in has ended** (its length ran out, or the team takes the company's sign-in only
     since; B6) keeps its request, and the person is told to sign in again: on the screen that waits, or by a sheet
     once a visit, and in Account (**Sign in again**, **Cancel my request**). The request goes on with the new sign-in.
   - Account offers, for a held start, **Finish starting it**, **Join a team** and **Discard this team** (which asks
     first: **Throw it away** or **Keep it**), §15.2. Throwing it away (`first-use.js discard()`, on the engine's
     `start.discard()`) stops the start on its way, deletes the sealed draft and, when the cache then holds no team and
     no join that waits, the cache with it. It answers what happened, and Account says it: `'gone'` ("The team you
     started was thrown away."); `'ready'` (the start had reached the server first: its own sheet or toast says the
     team is ready); `'open'` ("It had already reached Vdex's server: your team is open."); `'kept'` (the cache was
     locked: "Nothing was thrown away. Try again.").
6. In the Play and iPhone apps while `ORG_APPS` is `join`, Start is not offered, and the server refuses it (`apps`) by
   the device's kind as well.

### 11.6 Held requests

`api.held(name, request)` is the one way a screen may say "Vdex will try again": it keeps the request in `meta`, retries
on `online`, on a timer and at the next start, and tells the screen when it is through. It is used for the start, the
join request, an admission, and leaving. Any other screen that fails says "Check the connection and try again", and
has a button. On a very first visit with no connection, before the service worker has the team's files, the screen
says "Vdex needs a connection the first time you set up a team." (PPL-06.)

### 11.7 Devices, leaving and being removed

- **Team → My devices** lists this member's devices with labels (from `dev` records), each one's safety code, "this
  device", and **Remove**. The admin sees everyone's.
- **Leave team** (Settings → Account; the Team page's **Leave team…** only leads there): a confirmation that names
  what goes ("The team's bookings and chats leave this device. Your own Vdex is not touched."), offers Download
  everything first, then appends `leave`, deletes `logi-team`, `logi-space` and `logi-team-tab`, and shows the
  personal space. Offline, the leave is held ("Could not reach Vdex. You will leave the team when the connection is
  back. Until then, Stay in the team takes it back."), and Account says so with **Stay in the team**, which takes it
  back: for any held leave, whether this page asked for it, another tab did, or it was held when Vdex was last closed
  (`space.leave.pending()`, `space.leave.cancel()`, and every tab told, §5.7). If the server had already taken it,
  Account says "You have left <team>." instead.
  Under the history alert there is no Leave: the device cannot sign for the team, so Account says to Check again
  first or ask the admin to remove the member.
- **Removed** by the admin: at the next request the device gets `removed`, **with the log entries since its head**.
  Only when those verify and show the removal does the device believe it: it stops syncing, says "You are no longer
  in <team>", and lists anything that was still waiting to be sent so it can be copied. The team's copy stays on the
  device as it was until the person taps **Remove <team> from this device**. A `removed` or `ended`
  answer without entries that prove it is not believed: the device shows the history alert and deletes nothing. The
  team's copy never leaves a device except by the person's own tap (Leave team, Remove from this device) or an erase
  of the device.
- A removed or leaving member's scopes are rotated by the next device that holds them (§7.4).
- **The admin cannot leave.** Team settings → **Delete this team** asks for the team's name typed and a fresh code,
  warns "This address cannot have another free trial", offers Download everything, then appends `end`. The
  subscriptions are cancelled at Stripe first (§12.3); nothing is refunded automatically. The server
  keeps the log alone for 7 more days, so the other devices can verify that the team really ended (§10.11).

### 11.8 Remove and hand over (B2, idea 10)

One action on a member's sheet for the admin (`js/org/offboard.js`, loaded only when opened). The admin picks who
takes over (an admin or member) and which crew card is the person's, and which takes their place (each preset to the
card with the member's address, else the one card with their name, else the directory link, §13.6; with no card to take
the place the person is only taken off the crew, and the summary says so rather than "moved"). Then, in
this order, each step skipping what is already done, so running it again after an interruption finishes the job and
moves nothing twice:

1. Every open booking (not cancelled, not ended) with the person's crew card on it gets the new member's card in its
   place, with its call time and status; a booking the new member is already on keeps them once. One ordinary write
   of the team's records (§7), signed as usual. Gear has no holder in Vdex yet, so none is handed over and the screens
   promise none; B3's check-out by person (idea 1) brings a holder, and its hand-over joins this step then.
2. The person is removed (§11.7): their devices are dropped, and an invitation still open is withdrawn instead.
3. The keys they held are changed (§8.4), as after any removal.

The admin sees a short summary: what moved to whom, that the person and their devices are out, and whether the keys
changed. Nothing new on the server: steps 1 to 3 are the writes and log entries the team already uses. Past bookings
keep the person's card, so the record of who worked them stays true. Tasks have no assignee yet, so none are handed
over.

---

## 12. Billing

### 12.1 What is sold

- **Vdex for Organisations**: 1,000 USD a year for the admin plus 10 seats. Each extra seat: 100 USD a year. Plus any
  tax where the buyer lives.
- A seat is a place for one member. The admin needs none. Open invitations hold a seat while they wait.
- A seat does not license anyone's own personal Vdex (decision 12): the personal space keeps its own trial and licence,
  and in the team space the personal licence is never asked.

### 12.2 The trial (decisions 8 and 21)

- 14 days from the start, no card. Vdex runs it; Stripe knows nothing of it. The days run from the server's own
  clock when it takes the genesis, never from a time in the log.
- One per admin address, by the address's trial name (§10.5). At most 10 running at once (`ORG_TRIALS_MAX`).
- Two further limits hold only while `ORG_PLAN` is `free` (until the first team has paid), to keep the cost before the
  first payment at nothing: 20 trials started in any 30 days for everyone (`ORG_TRIALS_PER_30_DAYS`), and one from one
  internet address in 30 days (`ORG_TRIALS_PER_REQUESTER`). They are Worker variables the owner can change, and they
  stop when `ORG_PLAN` is `paid`.
- A trial's place among the 10 is freed the day it ends, paid or not, or when the team is paid for; a first payment
  that has not cleared frees nothing.
- `ORG_TRIALS_MAX=0` stops new trials: a team started then begins `unpaid`.
- Paying during the trial starts the paid year on the day of payment.
- An address whose trial is used can still start a team: it begins `unpaid`, with the trial's quotas, read-only until
  paid, and is deleted after 14 days if never paid, with one email to the admin 3 days before (`unpaid-ending`).
  Decision 3's six months are for teams that were used: a trial that ran, or a team that paid.
- A trial that ends unpaid: the team turns read-only that day, and decision 3's six months begin.

### 12.3 Buying (decision 9)

Two Stripe Payment Links (Managed Payments): the base subscription, and the seat subscription with an adjustable
quantity. No proration, no Customer Portal. Every read asks for one pinned API version (`2025-03-31.basil`), so an
answer's shape does not follow the account's own setting.

**The one write: the server cancels a subscription**, at once, with no refund, in two cases: every subscription of a
team that is being deleted (by its admin's `end`, or by a deadline), before the team's data goes; and a subscription
that pays for nothing (it came for a team that is gone, under a ticket that had paid already or was never good, or as
a second base beside one that runs on, or an older base that was refunded). The lead confirmed this wider rule
(rulings-7, 7), and the organisation terms say it (§21.2). This is the one place the rule is stated. The server
never refunds: what a buyer should have back goes on the owner's list (`owed`, §10.6, §10.12), and the owner
refunds by hand. Stripe's answer to a cancellation: `200`, or `404` (nothing running), is done; `408`, `409`, `429`, a
`5xx` or no answer is tried again; any other `4xx` (`403` when the key lacks Subscriptions: Write) is a refusal: the
server goes on as if it could only read and puts the subscription on the owner's list as still charged (`org owed` in
the log). When the team is being deleted, the admin's `deleted` email also says how to stop it at Link (§10.9); a
payment that bought nothing is told to nobody but the owner.

**Every call to Stripe is given 5 seconds** (`stripeMs`); no answer in time is `server`, as no answer at all is
(ruling C18). Webhooks and alarms read Stripe outside the team's queue before they act, so a slow read holds up no
write; and no cancellation is made inside it either (final review, finding 24). In the queue a cancellation is only
decided: a row of the team's own cancellation queue (`cancelq`: the subscription, why, what it last took, whether that
is owed, the tries so far and when the next is due), put on the owner's list first when money is owed. Whoever held
the queue makes the cancellations once it has let go of it, before it answers (a webhook, the admin's billing look,
the alarm); one Stripe does not answer stays in `cancelq`, due again 1 minute on, then 2, 4… up to 6 hours, and the
team's alarm comes for it. A cancellation that was decided is therefore never lost to a slow Stripe, and the payment
that led to it is kept at once (an older refunded base the team still counts is shown as ended once Stripe has
cancelled it). The admin's `end` (§11.7) marks the team `ending` in the queue, asks Stripe about every subscription
and for any payment whose event has not come, out of the queue, decides the cancellations in a short second turn,
makes them out of the queue, and takes the `end` entry in a third; if Stripe did not answer about one, `ending` is
cleared, the team stays, the refusal names what was cancelled already, and the rest of what it decided is taken out of
`cancelq` (and off the owner's list, `owed-withdraw`): a failed end cancels nothing later. The deletion day does the
same in the alarm: decided in its run, made once the run has let go of the queue, and the team deleted in a last short
turn. A row is looked at again before each try (billing.mjs stillDue()): an `ended` one stands only while the end is
under way, and a `deleted` one only while the team is still read-only or unpaid past its deletion day, and it is made
only by the alarm that has just asked Stripe about every subscription (a payment made meanwhile keeps the team). A team
holds at most `LIMITS.seatSubsMax` (20) seat subscriptions (`POST buy` refuses `seat-subs`), so an `end` makes a
bounded number of calls: about 3 for each subscription, each at most 5 seconds.

1. The admin taps **Buy** (or **Add seats**) on the Team page, on the website or in the desktop app.
2. `POST /org/t/:t/buy` `{ kind }` → `{ url: '/org/buy?p=<ticket>' }`. The ticket is signed and names the team, the
   kind and a random id the Team object keeps. **The 10 minutes bound only the step to `/org/buy`.** Once a ticket
   has been used there, its id counts for 48 hours (`ticketKeptHours`) and for one payment, so someone who takes their
   time at Stripe's page is never charged for nothing.
3. `/org/buy` answers `302` to the Payment Link with `?client_reference_id=<tid><ticket id>` (and
   `&prefilled_email=` the admin's address). There is no separator: Stripe takes letters, digits, dashes and
   underscores there and drops anything else without a word, and a team id is always 24 characters. Its refusals are
   pages (§10.2).
4. Stripe's `checkout.session.completed` reaches the webhook. It counts **only** when the session's `payment_link` is
   one of `ORG_PAYMENT_LINKS` and its reference names a ticket that team issued and saw used not more than 48 hours
   before the session was made, and that has paid for nothing else (SEC-09). The Team object then reads the
   subscription from Stripe with `ORG_STRIPE_SECRET_KEY` and sets its state, and the Meter notes which team that
   subscription belongs to (§10.6), so later events find it. A ticket used with no payment 5 minutes later makes the
   team ask Stripe itself, in case the event was lost.
5. The admin's Vdex hears a `bill` frame and shows "Thank you. <team> is paid until <date>."

The owner finds a team from a payment by the admin's address in the owner's tool; in Stripe, the reference is on the
**Checkout Session**, not on the subscription (DOC-7).

### 12.4 Extra seats

Each purchase through the seats link is its own yearly subscription with its own quantity and renewal day. A team's
seats are 10 plus the quantities of its live seat subscriptions, of which it counts at most `LIMITS.extraSeatsMax` (200).
Seats are added the moment the webhook says so. A seat subscription that ends takes its seats away on its last day
(§12.8). Seats past the 200 are never sold: `POST buy` refuses `seats-max` once a team counts 200 extra seats, and a
seat purchase that would take it past 200 (the link's quantity is the buyer's to choose) pays for nothing: takeSession
cancels it and puts it on the owner's list (`seats-max`), whether its event comes or a look finds it. (A quantity Stripe
changes later on a seat subscription already counted is not refused: the team still counts at most 200.)

### 12.5 States and the webhook (decision 20)

```js
billing = { state: 'trial' | 'paid' | 'late' | 'readonly' | 'unpaid',     // ('ended': below)
            trialEnds, paidUntil, readonlySince, deleteOn, lateSince,
            seats: 10 + extra, members, invitations, over: { since, readonlyOn }?,
            base: { sub, cancelAtEnd }?, seatSubs: [ { sub, qty, until } ],       // Stripe's ids: §12.9's devices only
            lateEnds?,                                  // the admin's, whenever the base shown has a period not yet paid
                                                        // (state `late`, or `paid` while a renewal is still open): the
                                                        // last period paid, or the start if none was, plus 30 days
            sell }                                      // true only where a price and Buy may be drawn (§12.9)
```

`'ended'` is in `BILLING.states` (`proto.js`), and `js/org/billing.js` reads it as a deleted team, but the server never
sends it (`view()` makes none of it): a device knows a team is deleted from its log (the `end` entry, §7.6), or from
`deleteOn` having passed (§12.7).

`paidUntil` is the end of the last period actually paid for, never of one nobody has paid for yet (ruling D).

**Every device sees its own view, on every road.** One function (`deviceBilling()` in `billing.mjs`, the hook of the
same name, §25.16) makes what a device is shown, and every road uses it: the answer to `POST /teams`, the sync answer,
`hello`, the `bill` frame and `GET billing` (rulings-7, 1 and 2). Stripe's ids (`base`, `seatSubs`) go only to an
admin's device that is not a store app; `sell` is true only for such a device, and only while the base is on sale
(the link, the key and the webhook all set). A store app is the kind the request's token carries (`play` or `ios`),
also over a socket (§9.8). `lateEnds` is a date, not an id, and goes to every admin's device, the store apps' too.
There the late banner and the subscription line say "The team stays editable through <last day>." (no price, no
payment, no link), followed by §12.9's sentence. As built `lateEnds` is the last period paid (or the start) plus 30
days to the millisecond, not moved to noon by `dayAfter()` as every other deadline is; X3a is putting that right
(§22.5).

| Event | Effect |
|---|---|
| `checkout.session.completed`, base link | `paid`; `paidUntil` from the subscription; the trial's place is freed |
| `checkout.session.completed`, seats link | A seat subscription is added |
| `invoice.paid` | `paidUntil` moves on; `late` clears |
| `invoice.payment_failed` on the base | `late`: still fully usable; the admin is told at once, by banner and email (decision 22). Stripe goes on retrying |
| `customer.subscription.updated` / `deleted`, base, status `unpaid` or `canceled`, or its period ended | `readonly` from that day; `deleteOn` = that day + 183 days. A subscription has ended only when Stripe says so: one Stripe shows nothing of (`404`) is taken as ended only after 7 days of that, and only past its paid period (§10.11) |
| the same, for a seat subscription | Its seats go. If members then outnumber seats: the over-seats case (§12.8). Nothing is deleted |
| `charge.refunded` (in full; a part refund changes nothing), `charge.dispute.created`, `.updated`, `.funds_withdrawn` | The payment is found through its invoice (`/v1/invoice_payments`, which a restricted key may read with Invoices: Read). A base payment undone puts the team back where it would be without it: a trial still inside its 14 days runs on to its own end; otherwise `readonly`, and with no trial the 183 days run from then. A seat payment undone removes those seats. A refund in full, or a dispute lost, lets the team buy again |
| `charge.dispute.closed` or `.funds_reinstated`, won | What the dispute undid is put back, also after it was first lost (a late win) |
| An inquiry (a dispute whose status is `warning_…`) | Nothing changes |

- The endpoint is sent 12 events, as snapshot payloads: `checkout.session.completed`,
  `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`,
  `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded`, `charge.dispute.created`,
  `charge.dispute.updated`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`,
  `charge.dispute.closed`.
- Every event is checked (Stripe's signature, 5 minutes), counted once (its id), and answered `200` only when stored.
  An event whose team cannot be reached is answered with an error, so Stripe sends it again; one for a team that is
  gone is noted and left. A key of the other mode beside the events (a sandbox key with live events) is refused, never
  read as so many cancellations.
- A payment that is failing counts as paid for 30 days past the last period that was paid (`lateGraceDays`, a limit
  the Worker reads with that default; `proto.js` has no such name), however long Stripe goes on showing it as running.
  In Stripe's Dashboard, Billing → Revenue recovery, "if all retries for a payment fail" is set to **cancel the
  subscription** (§22.4).
- Only money paid counts. A subscription Stripe shows in a trial of its own (`trialing`) counts for nothing until an
  invoice is paid, and one whose paid invoices are all of 0 USD (a promotion code) counts for nothing (`free`). The
  Payment Links have neither (§22.4); this keeps a mistake in their settings from making a team paid that was not.
- The key's one write is checked before anything is sold: `/org/buy` first tries a cancellation of a subscription
  that does not exist (`sub_probe000000`; Stripe answers 404 to a key that may cancel and 403 to one that may not).
  While it is refused nothing is sold, the log says `org stripe key-cannot-cancel`, and the owner's `totals` show
  `cancels: no`. The answer is kept an hour (a minute when it is not yes) in each copy of the Worker.
- The state is always read back from Stripe's subscription, never taken from the event's own fields, so events out of
  order cannot leave a wrong state.
- Paying again at any time before deletion makes a read-only team fully editable again (decision 3).
- **The noon rule.** Deadlines take effect at 12:00 UTC on the day after the date the emails and screens name
  (`dayAfter()`), so nowhere on earth does a deadline come before its date is over. The emails name that last day,
  and so do the screens (`lastDay()` in `members.js`: "deleted from Vdex's server after <date>"). This is the one
  place the rule is stated; §10.9, §21.2 and §24 point here. The deletion day is never less than 8 days from the
  moment it is set, so the whole last week of warnings is always sent.

### 12.6 Tax

As the personal licence shows it. `js/tax.js` gains an optional amount (`withTax(country, amount)`), and
`GET /org/price` answers both prices with the total for the request's country where the law asks for it up front (the
UK, the EU, Australia): "1,200.00 USD a year in the United Kingdom, including 20% VAT". Elsewhere: "1,000 USD a year
plus any tax where you live". Both Stripe products carry the tax code `txcd_10103001` (decision 17). Managed Payments
cannot take a VAT number, so no reverse charge is offered and the total shown is what is charged; the owner confirms
this with Stripe in writing before stage C (§24). `download.html`'s price table gets the two prices at stage C.

### 12.7 Not paid: read-only, six months, the last week (decisions 3, 20, 22)

| When | What members see | What the admin sees and gets |
|---|---|---|
| A payment fails (`late`) | Nothing | A banner on the Team page: "The card for <team> was declined. Stripe will try again. Update the card to keep the team editable." and one email |
| The base subscription ends unpaid, the trial ends unpaid, or a payment is undone (`readonly`) | A banner on the Team page: "<team> is read-only. Ask your admin." (and, once X3b draws it, `team.line()` near the switch and where members type, §5.6). Nothing can be changed; everything can be read, and Download everything works | "<team> is read-only.", the last day before deletion ("deleted from Vdex's server after <date>"), **Pay to carry on** (not in the store apps: §12.9's sentence instead), and one email |
| The six months | The same | The same |
| **The last 7 days** | A stronger banner on the Team page: "<team> will be deleted from Vdex's server after <date>. Download everything now." A sheet (`lastWeekSheet()`) when the last week begins, with Download everything | The same banner and sheet, with Pay, Download everything and Archive now; **an email each day** |
| The deletion day | "<team> has been deleted from Vdex's server." The device keeps its copy, read-only, and offers **Remove from this device** (a deletion for non-payment has no log entry to prove it, §11.7) | An email. The team is deleted on the server (§10.11) |

Read-only is enforced twice: the server refuses writes (`read-only`), and the team's gate refuses `update()` with a
sentence, so no page pretends to save.

A team is also read-only when a payment was **undone** (a refund in full or a dispute, §12.5). Its read-only email
says "the payment was undone", not "your subscription has ended" (ruling C9). The billing state does not say which
cause made a team read-only, so no screen names a cause: the words above fit every one (`closedLine()` and `banner()`
in `js/org/billing.js`; members' refusals in `members.js` `say()`). One place still names one: the team's gate in
`space.js` (`WORDS['read-only']`, the toast when a change is refused) says "its subscription has ended"; X3a is
changing it (§22.5).

As built (U2): the read-only line also counts what waits on this device ("<n> changes made on this device wait, and
cannot be sent while it is read-only."). The last week's sheet opens when the Team page opens in that week, once a
visit, and when the week begins while the page is open; X3b makes the shell show it when the team space opens
(§22.5). A team past its deletion day (or `ended`) shows "<team> has been deleted from Vdex's server." with
**Remove from this device**, once on the page, and nothing to pay for (`deletedNow()`). A team whose first payment
has not gone through says so, never a date of 1970. Neither banner nor sheet is shown while the device is out of the
team (removed, or under the history alert).

### 12.8 More members than seats (decisions 10 and 20)

- **At once**: no new invitations (`seats`). The admin's Team page says "<m> members and <i> invitations for <s> seats.
  Remove someone or add seats by <last day>, or members become read-only on the day after." (the noon rule: the last
  day is `lastDay(over.readonlyOn)`, §12.5). Once members are read-only it says "Members are read-only until they fit
  the seats again. Remove someone or add seats: you can still edit, remove members and cancel invitations." (Members
  and invitations are counted apart. PPL-11.)
- **After 14 days' notice** (`over.readonlyOn`): everyone but the primary admin is read-only (`over-seats`); the primary
  admin can still edit, remove members, cancel invitations and buy seats. Another admin (B6: each takes a seat) can remove
  members, cancel invitations, buy seats and stop being an admin, and is told so in words of their own. Members see "<team> has more members than seats, so it is read-only for
  members until your admin sorts it out."
- Nobody is removed automatically, and nothing is deleted. The moment members fit the seats again, it lifts.
- Open invitations that no seat is left for stay waiting; a join under one is refused with `seats` until there is room.
- **Only the committed log moves the over-seats days** (as built, `view()` in `billing.mjs`). A log request that is
  refused changes neither the 14 days nor their emails: while a batch is being checked its answer comes from the
  batch's counts, and nothing is written. Within one request, an invitation is judged by the members the request's
  removals leave (`seats`, not `over-seats`). The over-seats state, its emails and any queued warning are lifted at the
  next request after members fit (the billing state is read on every request).

### 12.9 The store apps (decision 1)

In the Google Play app and the iPhone app (`where.js` knows them as `js/install.js` and `js/licence-web.js` do: the
`src=play` mark, the Android referrer, the stored mark; Capacitor's iOS platform) **no organisation price, no Buy, no
Add seats and no link to a place to buy is ever drawn**, in any state. Where another app shows them, the store apps
show this one sentence, and it is the only wording about buying in the store apps, the terms and the store answers
(banners that say a team is read-only say that, and "Ask your admin", in every app):

> "This team's subscription is managed by its admin. It can't be bought or changed in this app."

- `billing.js` builds every price, Buy and seats control through one function, `window.vdexTeam.sell()` (its
  `sells()`), which is false in a store app, and elsewhere true only while the device's billing view says
  `sell: true`. Every road a device hears billing by carries that view (§12.5), so the device stores `sell` with the
  rest; and no road gives a store-app device, or a member's, a Stripe id. Spec 138 reads every answer and frame a
  store-app admin's device gets, also after it signed in again from the web as a store app, and finds none. Where a
  store app's address has used its trial, the first-use screens say the same sentence. The server refuses
  `/t/:t/buy` (`apps`) and `/teams` (while `ORG_APPS` is `join`) for a device of kind `play` or `ios` as well.
- In the store apps the admin's words leave out what would steer to a payment (U2): the over-seats banner says
  "Remove someone" with no "or add seats" (and no Add seats button), and the refusals (`say()` in `members.js`, for
  `seats` and `over-seats`) say "Remove someone first."; the late banner and the subscription line drop Stripe, Link
  and the card and say §12.9's sentence; Delete this team does not name Link.
- In the desktop app **Buy** and **Add seats** open `https://vdex.crowmade.app/org/buy?p=…` (`SITE` in
  `js/version.js`) in the system browser, never the app's local address.
- Members of a paid team sign in and use it in the store apps exactly as elsewhere.
- With `ORG_APPS=join` the store apps' first-use question offers Personal and Join a team. `ORG_APPS=on` adds Start a
  team (a trial; still no price). That switch needs no app release.
- **The Play mark is shared with Chrome.** The Play app is Chrome without its bar, and the mark that says "this is
  the Play app" lives in storage Chrome shares. So Chrome on a phone that once opened the Play app counts as the Play
  app: it can join and use a team, and shows no price. The guides and the organisation terms say so ("on an Android
  phone with the Vdex app, buy on a computer").
- **The personal licence's bar** (`js/licence.js`) is not the organisation's: on the iPhone it can carry the App
  Store's price for the personal licence. While a team shows it is drawn only when the person's own Vdex is
  read-only, and then reads "Your own Vdex is read-only. Your team is not affected." with no price and no Buy (the
  trial's last week and a pending payment draw no bar there). Its **Details** in a team are one fixed line ("Your own
  Vdex can still be changed.", or the read-only line), "This is about your own Vdex. Your team is not affected; its
  licence is separate. Show My Vdex to put this right.", and no buttons (U3).
- Spec 136 opens every team screen in every billing state on the Play and iPhone stand-ins and fails on any currency
  amount, "Buy", "seats" control, or link to `/org/buy`, `/buy` or `download.html` anywhere on a team screen.

---

### 12.10 Extra storage, and what takes the room (idea 24, December 2026)

A paid team's admin buys extra storage for files as seats are bought (§12.3, §12.4): a Payment Link for each size
(`ADDON` in `js/org/proto.js`: `store50`, `store200`, `store1000`, in GiB, at 50, 200 and 2,000 USD a year), each purchase
a yearly subscription of its own with an adjustable quantity, through a ticket of its kind (`buy:store50`…), read back
from Stripe and counted once. `ORG_PAYMENT_LINKS` names each link's kind, `ORG_STORAGE_URLS` its address; a size with
neither is not sold (`shop().sells`). `view()` gives every device `storage`, the GiB the team counts (the subscriptions
that count, `live()`, times their quantity, at most `LIMITS.storageAddGiB`, 2,000), and the admin `storageSubs` and,
where Buy may be drawn, `sellStorage`; `quota()` adds it to the room for files of a paid team, and the devices' meters
(`filesQuotaWith()`) the same. Add storage is refused to a team that is not paid for (`base-first`), at the most
(`storage-max`), and past `LIMITS.storageSubsMax` purchases, counting tickets still at Stripe's page (`storage-subs`);
a purchase that arrives past the most pays for nothing and is cancelled at once (`takeSession`, `storage-max`), as
seats are. Every storage subscription is cancelled with the team (`toEnd()` takes every kind). One that ends takes
its room with it at the end of its year: nothing is deleted; new files are refused while the team holds more.

Every member's Team page has the Usage card's meters (text, files) with the room the extra storage adds, and the
Storage card (`js/org/storage.js`, loaded with `import()` when the page opens). The admin's card also shows what each
kind of thing takes, from `GET /t/:t/space` (`cloudflare/org/usage.mjs`, admin only, counted like any request): the
records' sizes by page, the chat messages' and the files' by room kind (the team chat, the bookings' chats, the departments' chats: a row of their own, B2), summed
from what the server already holds. It opens nothing and stores nothing new. Cost: each extra GiB is 0.02 USD a month
in R2 (0.24 a year), so 50 GiB costs about 12 USD a year against 50 paid, 1,000 GiB about 240 against 2,000; the admin's
look is a few grouped scans, at most the day's requests (§16.3).

### 12.11 Enterprise (B6, December 2026)

A paid team's admin adds Enterprise (`ENTERPRISE` in `js/org/proto.js`: kind `ent`, 200 USD a month, up to 3 admins) as
storage is added (§12.10): a Payment Link of its own (`ent=plink_…` in `ORG_PAYMENT_LINKS`, its address in `ORG_ENT_URL`;
without both it is not sold), a ticket of its kind (`buy:ent`), read back from Stripe and counted once. It is sold only
to a team whose base is paid for (`base-first`), and once (`ent-held`; a second that arrives all the same, or one with no
base, pays for nothing: cancelled at once and owed). `view()` gives every device `ent` (true only while the base is paid
or late and an Enterprise subscription counts), the admin `entSub`, and, where Buy may be drawn, `sellEnt`. It never
outlives the base: once no base counts (cancelled, ended, undone), and when the team is deleted or wound down, it is
cancelled at Stripe and what was paid past then goes on the owner's list (`entAlone()`, `endSubs()`). `isEnterprise(team)`
is the hook every Enterprise-only route asks; without it they refuse `enterprise`. Team Budget counts it as a monthly
running cost. The extra admins, company sign-in and provisioning it brings are built on top of it.

When Enterprise stops (cancelled, its renewal unpaid, wound down with the base), what it adds carries on for 30 days
(`lateGrace()`), counted from when the last paid Enterprise subscription stopped: the end of its paid period, or its
cancellation if sooner. A late renewal is those same 30 days (it counts while Stripe retries), not 30 more; one whose
payment was undone, or a team that is not paying, has none. `view()` gives `entGrace` (when the grace ends) while it
runs and `entEnded` after it, and `isEnterprise()` is true through it. After it: no promotions (`enterprise`); the extra
admins stay (the server cannot sign a demotion), take a seat as they always do, and are asked on the Team page to step
down to one. A server-held policy that needs Enterprise is never rewritten: policy.mjs works out what applies beside the
signed value (`effective`), so "company sign-in only" is paused (email codes work again) and the app shows it as "On,
paused: Enterprise ended"; the session length is every team's and does not change.

**Company sign-in only** (`policy.mjs`; `ssoOnly` in the team's signed policy). While it is on, staff at the team's proven
domains are let in by a company sign-in alone. Covered (`covered()`): members and admins whose address is at a domain that
stands now and that the live setup signs in (`ssoReach()`: with Google only the setup's `hd`, as Google accounts of any other
domain are refused, so staff there keep codes), but not the primary admin, who must be able to put a broken setup right with an emailed code; never a
freelancer or a guest. The address's domain is compared as it is written (`mailDomain`), as company sign-in itself does, so
an address with an international domain in its own letters, which no company sign-in could let in, keeps codes; a token
too old to say its domain (`dom`) counts as covered. It is worked out at every request and kept nowhere, so another role, a step-down or a lost domain holds from the next one. It holds only while the team is on
Enterprise, a setup is live and a domain it signs in stands: `effective` then says `ssoOnly: true`, and otherwise `false` with `paused`
naming the first that is missing (`enterprise`, `setup`, `domain`); the signed value stays as it is. A covered person's token
that no company sign-in made is refused `unauthorised`, why `sso`, at every door (`ssoGate`, after `sessionGate`): whatever
asks `device()`, a join request, a device that waits or was just let in, a join link's package and the entry that uses it.
A socket is held to the same two rules (`cutOff`) when it opens, when it says something and before any frame goes to it: it
is closed, `bye` `closed`, why `session` or `sso`; when it is turned on, or the length is shortened, those it cuts off are
closed at once.

The policy is one signed value, `{ session, ssoOnly? }`: `POST /t/:t/policy { policy, at, sig, was?, act? }`, signed over
`{ t, policy, at }` as sent. `was` is the `at` of the value it was made from (null where none was set); if that is no longer
the last, `conflict`. A value that leaves `ssoOnly` out while it is on comes from an older Vdex, whose admin only meant the
length: `proto`, why `policy`. Turning it on needs Enterprise (`enterprise`), a live setup, a proven domain, and a company
sign-in that worked on this admin's device in the last hour (`SSO.recentMin`): their test of exactly the live setup
(`setupHash`), as whoever at the domain, or the company sign-in through its links (`linkSet`) that they send this with, by
the server's records and not by when the company says they signed in; otherwise `sso-only`, why `setup`, `domain` or
`signin`. It does not count once the live setup has stopped working (`ssoFail`), until it works again, nor if a sign-in that
long ago would not be taken with the length in the same value. Turning it off needs nothing
but an admin's device, so the primary admin's emailed code is always enough for it. While it is signed on, in force or paused, `off` and
`clear` of the setup are refused (`sso-only`, why `on`): the admin's device turns the switch off first.

Emailed codes while it is on (`auth.mjs standing()`): the team refuses a covered person's token itself, so what follows is
for the words. Somebody covered who asks for a code to sign in is sent one fixed email instead (`ssoOnlyMail`), which says to
sign in with the company. It goes after the answer, takes its place in the same counts, and the address's `Mailbox` holds a
code nobody knows, so neither the answer, its timing nor what a typed code is told says that the address is covered. Once a
code was right (one from before it was turned on), sign-in answers `sso-only`. Purpose `forget` still gets a code, for a
sign-in that deletes and nothing else (`only: 'forget'`, `onlyWhy: 'sso'`; `sso-only` anywhere else). An address in no team
counts as covered only if every team that invites it covers it, and never when it asks to start a team. A refusal `unauthorised`
with why `sso` or `session` does not count towards the 20 a day of a sign-in, or a tab left open would use up the day of
the good one after it. The primary admin's sign-in with a code is noted in the activity log (`{ k: 'sso', w: 'primary-code' }`);
the email that the company's sign-in stopped working says that staff have no other way in; and an invitation to a
covered address says to sign in with the company.

**On a member's device** (`js/org/company.js`, `company-words.js`; `signIn.company` in `js/org/api.js`). Somebody who joins, or
signs in again, is asked for their address and nothing else: Vdex asks whether its domain signs in with a company, and any
answer but a yes means an emailed code in the same press. Signing in again, it asks as the sheet opens. The company's
page is opened only on a press, once its host has been shown. How it is opened and come back to is `signIn.company.way()`:

| `back` | How |
|---|---|
| `web`, `android` | The page is left; the answer opens Vdex again (`#team=sso.…`), behind the PIN. What must outlast the trip is sealed in `ssoGoing` |
| `desktop` (with `port`, beside the signed fields) | The person's web browser. `desktop/main.js` takes `?sso=…&n=…` on its local address and hands it to the page that waits; `n` is the first 22 characters of `b64u(SHA-256(state))`, so only the sign-in it waits for is taken, once. The window goes nowhere, and Vdex is never opened in the web browser by it |
| `ios` | The phone's sign-in window, which ends on `vdex://signin?sso=…&n=…`; the page stays |

An answer that comes while Vdex is locked waits for the PIN. A desktop app without `companySignIn` in its bridge uses emailed
codes. A session whose length the company set is kept with `own: true`, and the team's length does not shorten it.

**Company email domains** (`domains.mjs`, `domainlock.mjs`, `js/org/domains.js`, `js/org/domain-name.js`; `DOMAIN` in
`proto.js`). Company sign-in is only for addresses at a domain the team has proven. An admin of a team on Enterprise adds
a domain (`GET`/`POST /t/:t/domains`, signed `SIGN.policy` over `{ t, domains: { do, domain }, at }`), at most 10 a team,
and proves it one of two ways:

- by DNS: a TXT record `_vdex-challenge.<domain>` = `vdex-org=<32 random bytes>`, made for that team and domain, looked
  up over HTTPS at Cloudflare's resolver and compared exactly. It is looked up again every 7 days; missing, the admin is
  told, it is looked up daily, and after 14 days the proof lapses. A resolver that does not answer is no failure;
- by a 6-digit code mailed to admin, administrator, hostmaster, postmaster, webmaster or it at the domain: 15 minutes, 5
  tries, 3 codes a day to a domain and 10 a day from a team, out of the notices' share of the day's email. Good for a
  year; the admin is told 30, 7 and 1 days before its end.

A domain is written in lowercase ASCII (`xn--` for others). Public mail services (`PUBLIC_MAIL`), a small list of shared
endings and crowmade.app are refused. A domain stands for itself alone, never for the names under it.

One team has a domain. Its lock is a `Mailbox` object named `d:` and the domain's scrambled form (`domOf`, under
`k_addr`), so there is no new kind of object and no migration; it is taken only once a proof is good. A second team is
answered `domain-held` with the kind of proof, never whose. A DNS proof takes a domain from a team that holds it by a
code only: that team's admins are told at once (`FRAMES.domainNotice`, an email, the list), and 7 days later the lock
moves, unless they have proven it by DNS by then. The team that loses it is told, and stops counting it, before the lock
moves, so it is never two teams' at once. If the holder lets go during those 7 days, the waiting team
is told and looks its record up again at once; until it has the domain, or leaves its place, no emailed code proves it for
anyone else. A team that removes a domain, or ends, lets go of its lock (the end waits until it has); the owner's page can
release one (`domain-release`).

Adding a domain and proving one for the first time need Enterprise (its 30 days included). Keeping one proven, and
removing one, do not, since company sign-in carries on. Inside the Worker, `provenDomains()`
says what a team has proven now, and `holderOf(env, domain)` which team to ask.

**Company sign-in** (`ssosetup.mjs`, `sso.mjs`, `oidc.mjs`, `rid.mjs`; `SSO` in `proto.js`). One team's
first-link codes take at most half of the day's share for codes, so no team can use up what every team depends on.

| Route | Who | What |
|---|---|---|
| `GET`/`POST /t/:t/sso` | an admin's device | The setup, never with its secret; saving, testing and turning it on or off, signed |
| `POST /sso/start` | anyone | An address and a device that signs: where to go to sign in, or that the address uses a code |
| `GET /sso/callback/:cfg` | the person's browser | The provider's answer. `cfg` names the setup, so an answer meant for another is refused before its code is sent anywhere. Answered with a page, never JSON |
| `POST /sso/finish` | the device that started | It signs, and has its token. A person's first time also needs a code sent to their address |

A sign-in, or an admin's test, comes back where the device that started it asked (`back`, `backOk()`), which travels sealed
in the state: `https://vdex.crowmade.app/index.html#team=sso.<word>` for the web and Android;
`http://127.0.0.1:<port>/?sso=<word>&n=<n>` for the desktop app, which opens the sign-in in the person's own web browser and
listens on that port (1024 or over, sent with `start`); `vdex://signin?sso=<word>&n=<n>` for the iPhone app, whose sign-in
window it ends. The word is the hand-back's ticket, `x.<why>`, or `t` for a test. `n` is the first 22 characters of the SHA-256 (base64url)
of the state, which both apps have from the address they opened: an answer without the right one is not for it.

The three open routes are counted by requester apart from the others (`ssoLimit`), as a whole office signs in from one
address on one morning; what does not check there counts as any open request too (`openLimit`). The part of an address
after the `?` is left out of Cloudflare's logs (`redact_query_string`), since a callback's holds the code.

Setting it up is `{ do, …, at, sig, act? }`, signed with the purpose `policy` over `{ t, sso: { do, … }, at }` (a secret
goes into the signed text as its hash):

| `do` | Needs | What |
|---|---|---|
| `draft { provider }` | Enterprise | Starts a draft, whose redirect address the admin gives the provider |
| `save { issuer, clientId, secret, tenant, hd, auth, secretEnds }` | Enterprise, `admit: strict`, a proven domain | Checks it, reads the provider's document and keeps it as the draft, untested |
| `save { saml }` | as `save`, and a draft of provider `auth0` | SAML's details: `{ url, pick? }`, a metadata address the server reads itself (`pick`: the mark of one of its certificates), or `{ signIn, cert, entity?, bind? }`. `cert` goes into the signed text as its hash. The connection is made at Auth0 |
| `renew { saml? }` | a live SAML setup; Enterprise, unless `url` is the one in use and names the same provider | Other details in place of the live ones. Answers `same: true` if they are those in use. Without `saml`: gives Auth0 again what it has not said it has |
| `back` | details from before the last change, at most 7 days old | Puts those back |
| `test { device, back, port?, at, proof, email?, again?, live? }` (a sign-in's own signature, over `email`, `did`, `at`, `back`, `kind` and `again`) | Enterprise | Where to go for a sign-in that lets nobody in. `port`: the desktop app's, with `back: 'desktop'`. `again`: `fresh` for a sign-in made now, `other` for another account. It tries the draft, if one is saved; `live: true` tries the settings in use all the same, as the switch's own **Test it** does |
| `on { v }` | as `save`, and a test of exactly this draft in the last 24 hours | The draft becomes the live setup; links of another issuer or app go. `v` is `next.v` as the admin's device was shown it: if the draft is another by now, `conflict` |
| `off` | company sign-in only is off | The live setup becomes the draft, still tested, unless it had stopped working; links stay |
| `discard`, `clear`, `unlink { mid }` | nothing; for `clear`, as `off` | Drops the draft; drops everything but the routing number; drops one person's link |

The live setup and the draft stand side by side, so a new secret or another provider is tried while people go on signing
in. "Exactly this draft" is `setupHash`: everything that decides where people go and what is taken from there, not the
provider's document, which is read again once a day (the last good one stays if that fails). A secret may be left out of a
save only while provider, issuer and client id are those it was given for, so it is never sent to another issuer. The
redirect address stays the same while a draft that has never passed a test is corrected, and for a new secret of the same
app; any other change makes a new one. Google has one client, Vdex's own (`ORG_GOOGLE_CLIENT_ID`,
`ORG_GOOGLE_CLIENT_SECRET`), and without it cannot be chosen. When the live setup's provider refuses Vdex's secret or does
not answer, the admins are told at most once a day, also when it works in between; the next sign-in or test of it that
works clears `ssoFail`. Nothing is turned off by itself. Every test is remembered by the hash of its state until it runs
out (`tickets`, kind `ssotest`), so an answer to one that another test has replaced is never taken for a sign-in. A test
passes only if a sign-in with the same answer would be taken: one from longer ago than a session is `auth-time-old`. The
primary admin has an email when it is turned on or off: only the last word of those still waiting, and at most 3 a day
(`ssoMailsTeamDay`), after which the last word goes the next day, so a team cannot use up the day's notices.

**SAML** (`saml.mjs`, `auth0.mjs`, `samlmeter.mjs`; `js/org/saml.js` reads a company's metadata, on the device and again on the
server). To Vdex such a setup is a company sign-in like the others, whose provider (`auth0`) is Auth0 by Okta, in the
European Union: Auth0 speaks SAML with the company, and OpenID Connect with Vdex. Each setup has one connection and one organization
there, both under one made-up name (`vdex-` and 16 hex digits), chosen with the draft, so the two addresses the company's provider asks for can be
shown before anything is made. Auth0 is given the sign-in address, the certificate and nothing else of the company; neither
a metadata address nor the document.

- **A certificate is who the company is.** Whoever holds its key can sign in as anyone there. So the people linked are linked
  to the details too: `saml.key`, random and new with every other certificate, sign-in address or provider's name, is part of `linkSet`, and after
  a change everyone needs a code by email once. Only when the new certificate was read from the very address in use, with the
  same name and sign-in address, and that address is the company's own (where its sign-in page is, or at a proven domain), does
  the key stay: the company put it there itself. Anywhere else an admin may have, so the card says where it is and that everyone
  will need a code (`asks`). An address is kept only together with a new key, never when the details it shows are those in use.
- **What is not said stays.** The link read again goes on with the certificate in use while that is there and no other is new,
  whichever lasts longest. A certificate given alone, for the same sign-in address, keeps the provider's name and how it is asked (Redirect or POST).
- **Order.** The Meter is asked for a place and writes the name down (`auth0-take`) before anything is made; the ids follow each step, and a
  save that broke off is taken up where it stopped. A change of the live details writes the record, with its new key, before Auth0 is asked; putting
  the old ones back asks Auth0 first. So whatever Auth0 has when an answer is lost, no link counts with a certificate it
  was not made for. `open` says that Auth0 has not said yes; `fresh` that nobody has signed in since Auth0 took the change (it is set again as Auth0 says so, since whoever got in before may have done so with the old certificate), during
  which "company sign-in only" is paused. Details nobody ever got in with keep that mark while they are the ones to go back to, and when they are back. Nothing of this waits in the team's queue, so a slow Auth0 holds up no one else; the work at Auth0
  itself is done one act after another.
- **Removal.** A team tells the Meter which names it has (`auth0-keep`), after every change and once a day; what is no longer
  among them the Meter deletes, again and again until it is gone. A saved draft that was never turned on goes after 14 days (`SAML.draftDays`).
- **Signing in.** The company is asked every time (`max_age` 0), since Auth0's own session would let in someone the company has shut out.
  Only this team's organization and this setup's connection are taken (`org_id`, and `sub` beginning `samlp|<connection>|`). A sign-in begun
  before the last change is `changed`, and its code is sent nowhere. A draft is tested twice in a row by one admin with one account: a
  provider that gives another identifier each time is `saml-name`, after which both tests begin again. What is wrong at Auth0 or with Vdex's app there is never told to the
  team's admins as their fault: `client-refused` goes to the owner (`auth0-tell`).
- **With a staff list.** Whoever the company's staff list has locked out (below) is refused at the finish as with any other provider, before a code is
  mailed. They are deleted at Auth0 like everyone else, and a new certificate they came with has been shown to work (`fresh` ends).
- **People.** Auth0 notes everyone who passes. `samlSeen` has the Meter delete them there `SAML.forgetMin` minutes after each sign-in,
  successful or not, and an admin's test at once.
- **The certificate's end.** The primary admin has an email 30, 7 and 1 days before (`saml-ends`; one only, if several are due), which names what can be done: without Enterprise only a saved link can be read again.
- **Limits.** `ORG_AUTH0_MAX` connections at once for everyone, three new setups a day for one team.

**On the Team page** (`js/org/sso.js`, for admins, after Team settings): the domains' card, the provider's settings, the test,
the people linked and "company sign-in only", one part open at a time. The page is drawn again with every change that
arrives; this card is carried into the new page as it stands, so nothing half typed is lost. What is typed and not saved
is kept in the team's sealed cache (`meta.ssoTyped`), but never the client secret. Choosing a provider makes a `draft` at once, for
its redirect address. A test leaves the page like any company sign-in (`meta.ssoGoing`, purpose `test`), and its result is
read from `GET /sso` once the admin is back. "Company sign-in only" is one signed value with the session length
(`js/org/session-ui.js` `read()` and `set()`): the device signs the whole of it from what the server has, names the one it
was made from (`was`), and does not sign a switch for which it could not check an admin's signature. Turning off or
removing company sign-in turns the switch off first, as a signed change of its own; if the second step fails, the first
stands and the card says so. A change the server has taken stands even if the settings cannot be read again after it: an admin
whom the switch covers is signed out by it, and is told to sign in with the company. Off, clear and discard name no version
to the server, so the card reads the settings again just before and stops, saying so, if they are not the ones it showed.
Two other steps put the switch into force for people at once, and say whom, and ask, first: proving another domain, and
turning on a setup while the switch waits for one. In the desktop app a test waits in the web browser with the card still
usable, and can be opened again or cancelled. Who the switch is about is worked out on the device, which knows the addresses. SAML's half
of the card is `js/org/saml-ui.js`, fetched once a setup is SAML's or an admin chooses it. It reads a file, a pasted text or a certificate on the device, and sends what was
read, never the file. A change that Auth0 did not answer about stands and is shown as not sure, with **Try again** (`renew` without `saml`); after each
change of a certificate the card reads the policy again, as the switch may wait for it. Changes go
in the activity log as `policy` entries (`r` `sso` or `only`); the server's own events there are `{ k: 'sso', w }`.
`notice()` in `js/org/domains.js` words the `domainNotice` frames, on whatever page the admin is, and is fetched only as one comes.
When an admin changes the setup or the policy, the other admins' devices get one with `what: 'setup'` or `'policy'`, which
says nothing: an open card reads the settings again. `recent` in `GET /sso` says whether the server would take the switch
from this device now, and the card offers it only then.

What a team keeps: `sso` (live) and `ssoNext` (a draft) with the secret sealed, `ssoTest`, `ssoFail`, the provider's keys
(`jwks:…`), all in `kv`; `sso_ids`, who is linked: the account's id at the provider, scrambled (`subOf`), one for an
address and one address for it in a set of links (`linkSet`: issuer, app and connection), taken out when the person leaves;
`ssoback`, a sign-in waiting for its device, sealed, at most 20 minutes: 5 to come back (`handbackSec`), then, for a
person's first, 15 for the code (`linkMin`), set once and not moved by a code sent again. Turning it off keeps the setup, as
a draft that can be turned on again; removing it deletes the setup and the links. All of it goes at once when the team ends. The
addresses given to a provider carry the team's routing number (`rid`, 32 random hex digits), never its id; the way back
is a `Mailbox` object named `r:` and the number.

A company's token has `via: 'sso'`, the one team it is good for (`tid`) and, if the company sent one, a session length
(`cd`); every token has the domain of its address (`dom`), since the team knows addresses by their hash alone. It is held to that team twice: by the Worker before any handler (`ownRoute`: a route that names no team is closed
to it, but for `/me` and `/join`, which then tell only of that team), and by the team's object before any operation (the
token's own team goes along as `home`, `forTeam`). A renewal keeps all of it, and ends if the address is in another team
by then. A session is as long as the company says, longer or shorter than the team's, or the team's when it says nothing
(`ssoDays`, `daysOf`); finish then answers `own: true`. A socket's ticket and the socket carry `via`, `dom` and `cd` on
(`madeBy`), so they end when the token would.

What a company's word is not enough for: each new device is still let in by an admin, so company sign-in needs the team's
`admit` to be `strict`, and `strict` cannot be left while it is on (`sso-strict`). The rule is the request's own too: one
made with a company's token is kept as such (`joins.via`), is shown to admins' devices only, and is never let in by `auto`,
also once company sign-in is off or removed and the team is back to `auto`. The same device asking again with an emailed
code is let in as any other. And the primary admin adds a device,
and takes the team back, with an emailed code only (`sso-link`, why `primary`), since whoever runs the company's sign-in
is not them. A sign-in with a company tells nothing of the address outside that team: an address in another team is
refused with nothing written (`ssoIn`).

**The staff list from a provider** (`scim-proto.mjs`, `scim.mjs`, `scimtell.mjs`, `rid.mjs`; `js/org/scim.js`; `SCIM` in `proto.js`). A
company's Okta or Entra sends Vdex the people it has assigned (SCIM 2.0, `Users` alone). Its word lets nobody in and signs
nothing: only an admin's device can write the log. So it does two things. A new person waits until an admin invites them, as
anyone is invited. And a member who is switched off or deleted there is locked out (`held`) in the same transaction as the
write; an admin's device then signs the removal, or lets them back in.

| Route | Who | What |
|---|---|---|
| `/scim/v2/:rid…` (GET, POST, PUT, PATCH, DELETE) | the provider, by its token | SCIM. Every answer is in SCIM's form, refusals too. No token, a wrong one, another team's, no such number and an ended team are one same 401. The part after the number is passed on undecoded. Too many wrong tries in a minute are 429, counted by requester and team (by requester alone where the token and the address name no one team), so that nobody else at an internet address a provider's customers share holds up a team's own |
| `GET`/`POST /t/:t/people` | an admin's device | The list; `{ do: 'setup' }`, `make` and `revoke` a token, `lift` a lock-out, `hide` a person |

The token (`vsc1.<rid>.<32 random bytes>`) is made on the admin's device, which shows it once and sends its hash alone,
signed (`SIGN.policy` over `{ t, scim: { do, hash, was, revokeNow }, at }`), so other admins' devices can check who made it.
Making one needs Enterprise, a proven domain and `admit: strict` (with automatic admission a mailbox made at the company
would be let in with nobody looking), and `strict` cannot be left while one stands (`sso-strict`, why `scim`). An older one
goes on for 7 days unless it is stopped at once. A token ends when the admin who made it stops being one: they may still have it; the
older one ends so too, and the sheet where they stop being one says it while the new one has not been used. The
provider is not counted against the team's day and goes on while the team is read-only; without Enterprise it is refused, after the 30 days.

Who is locked out: somebody whose role is `member`, or who is invited as one, at an address whose domain is proven now. Everyone
else switched off is `told`: the admins are asked to look, in words that say first that Vdex has not locked them out. An admin who is `told` and is
then made a member is locked out in that same entry. So is a freelancer or guest; both sheets say so before it and after. A lock-out has an id of its own, apart from the provider's rows, so
nothing the provider sends ends it, not even switching the person on again: only an admin's signed word that names the id
(`SIGN.scimLift` over `{ t, mid, hold, at }`), or an entry of the log that takes them out. Hearing the same `off` again after that
does nothing; it takes a new `on` and a new `off`. Somebody deleted there and made again, switched on, is switched on again:
who was `told` is no more, and who was locked out stays so, with the admins told that they are back.

At every door of the team the order is: membership, locked out (`heldGate`), a guest's end, the session, company sign-in only.
The answer is `unauthorised`, why `held`, and not `removed`: a device believes `removed` only with the entry that proves it, and
otherwise raises the history alert, and here there is no entry. `unauthorised` signs it out and keeps its copy and
what it had not sent. Its sockets are closed with `removed`, the word on which every Vdex, older ones too, asks at once. At
the end of signing in, by a code or a company, the answer is `removed`, why `held`: nothing there looks for proof, and an older Vdex has
words for it. It comes only after a right code, or the company's own word. Asked for a code, the server sends such a person an email that says so in its
place (`heldMail`), and neither the answer nor its timing tells anybody else. None of these refusals count towards the day's. Purpose `forget` still gets a code.
An admin who lets a locked-out person's device in, promotes them or sends their invitation again is refused `forbidden`, why `held`.
Their calendar feed is not served and their summary email not sent, and both go on after a lift. Client links they made stay open until they are removed.
There is no word of it in a Mailbox: a renewed token opens nothing, as every door asks, and a word left there would
stop a device that was offline through a lock-out and its lift.

On the person's own device (`js/org/api.js` `signedOutWhy()` is `held`, kept in the cache for the next start and told to the other tabs): the
line under the top bar, one sheet by itself, Account and the end of a sign-in say the same thing, from one place (`STOPPED`
in `js/org/where.js`). None of them says that a sign-in ran out or that a code did not come. **Sign in again** stays, since it is
the way in once an admin has let them back; nothing asks the server again by itself. They cannot leave the team or delete their sign-in meanwhile, and are pointed to
their admin. A device that was waiting to be let in is told that its request has gone, and makes a new one with its next sign-in.
Once a sign-in tells them that an admin has removed them, the device says that instead: there is nothing to be let back in to.
Nobody is emailed about being locked out or let back in, but for the email in place of a code.

The admins hear of it (`scimtell.mjs`) in their notes, in the activity log and, for the primary admin, by email: an hour after
somebody first needs an admin, and again on the next two days while anyone still does; and once when a token stopped with its maker. An email says how many, never who. An admin
it is about is sent none of it, and is not on the list they are shown.

What a team keeps: the table `scim_users`, a row a person, with what the provider sent sealed (`sealText`, a key of the
server's: the provider reads it back) and scrambled forms to find it by; in `kv`, `scim` (the token's record), `scimOff`,
`scimAt`, `scimSet`, `scimMiss`, `scimSaid`, `held` and `told`. All of it goes at once when the team ends. How a row stands (waiting,
invited, member, removed …) is worked out from the log each time and never kept.

## 13. Pages and permissions (decision 4)

### 13.1 What the admin sets

For each member, on the invitation and later (Team → Members → a member): seven tick boxes, one for each of `PAGES`.

| Page | New member | What having it means |
|---|---|---|
| Bookings | on | The Bookings section, every booking (without money), booking chats, project and checklist templates |
| Crew | on | The Crew section (without rates) |
| Equipment | on | The Equipment section: items, kits, the service log |
| Venues | on | The Venues section |
| Money | **off** | Quotes, invoices, budgets, crew and hire rates, rental and licence costs, the billing settings and the price list. Needs Bookings |
| Insurance | **off** | The Insurance section |
| TC Notes | **off** | The TC Notes section: the team's timecode logs |

The admin has every page, always. Team, Field and Settings are not page settings: everyone has them.

### 13.2 What a page setting does, in four layers

1. **The log** records the member's pages (`invite`, `pages`). Every device and the server read the same list.
2. **The server** sends a device only the scopes its member holds, and takes writes only for those.
3. **Keys**: a member's devices are wrapped only the keys of their scopes. Taking a page away makes that scope due, and
   it is rotated, so what is written afterwards cannot be read with the key the member still has.
4. **The device** shows only the sections it has, drops a lost scope's records from its cache, and offers no route to
   the others: not the drum, not `logiGo()`, not search (the index is built from the team's database, which has
   nothing of them), not a link in a booking.

**What a booking keeps of a page the member lacks.** A booking holds only ids for its crew, kit and venue; the names
are in the other pages' records, which this device does not have. So without Crew a booking shows "3 crew" (a count,
no names), without Equipment "12 items", without Venues the booking's own address line and no venue card. The
booking's form leaves those boxes out, and whatever a form writes there, `space.changed()` keeps the ids as they were
(`FOREIGN`, §8.8). A booking's hired people are its own rows, not Crew records: a member without Crew still sees them
and can set their status and call time, and those changes stand. The same goes for a timecode log's booking for a
member with TC Notes and no Bookings. Spec 134
has the case: a member with Bookings alone edits and saves a booking, and its crew, kit and venue are still there for
everyone else.

A page that writes a team list must keep every record it did not mean to delete: in the team space a record missing
from its list after an update is a deletion for everyone (§8.8).

Permissions are view settings, as the owner decided: a member who has a page can change what is on it. Only these are
the admin's alone: the team's settings and business details, members and their pages, the billing settings and price
list, the project and checklist templates, and the archive. For a member, the controls that write them are left out
or read-only (U3), and `space.changed()` is the net under them (§8.8). The call sites:

| What | Where it is written today | For a member in the team space |
|---|---|---|
| Billing settings (`db.billing`) | `js/money.js`: `setBilling()`, and `saveDoc()` whenever a document is sent (it keeps the next number) | Not written: numbers come from the server (§8.7). The Quotes & invoices panel is read-only |
| The price list (`db.priceList`) | `js/price-list.js` | Read-only: lines can be picked, not edited |
| The business details (`db.profile`) | `js/pages/settings.js` (Profile, the currency box); `js/tutorials.js` (the set-up walkthrough) | Not drawn (§15.2); the walkthrough runs in the personal space only |
| Project and checklist templates | `js/workflow.js` (Save as a template, the template panels) | Templates can be used, not saved or edited |

### 13.3 A member without Money

- Bookings and people arrive with no money in them (§8.2). `store.can('money')` is false, and `js/money.js` draws no
  Money block, no Budget block, no rates on hired people, no costs on rentals and licences, and no money entries in
  search. `js/pages/crew.js` leaves the rate out of the form and the card.
- What such a member saves is a core record. The money part is untouched, because their device never held it.
- The Money overview, quotes and invoices open only with Money.

### 13.4 What the team allows that the personal licence would gate

While a team shows, the store's licence questions are answered by the space, not by the personal licence (the guard
table, §5.2). `space.allows(what)`:

| `what` | Asked by | In the team space |
|---|---|---|
| `'link'` (`requireLicence`, `linksAllowed`) | `js/share-out.js`: contact cards, equipment links | Allowed while the team is on trial, paid or late |
| `'prompter'` | `js/prompter.js` | The same |
| `'export'` (spreadsheets, PDFs) | `js/hours.js`, `js/money.js`, `js/pages/tcnotes.js`, `js/calendar.js` | The same, for pages the member holds |
| `'cloud'`, `'backup'` | `js/storage-ui.js`, `js/backup.js` | Refused, with words of their own: the team's copy is on the team's server, and Download everything saves a copy |

In a read-only team the first three are refused with the team's own sentence. None of those files changes: they ask
the store, and the store asks the space.

### 13.5 Changing pages

`pages` takes effect at each device's next sync, which a `sync` frame makes immediate for open devices. A section that
is on screen when it is taken away is replaced by the Team page with a toast: "Your admin changed the pages you see."

### 13.6 Freelancers and guests (B2, idea 4)

Two roles beside admin and member, each enforced by the keys a device is given and by what a signed write by it is
taken for, never by hiding screens alone (`proto.js` `scopesFor`, `mayWriteKind`, `mayPost`; `log.js` `roleOk`):

- **Freelancer**: holds no page's key, so no record of any page reaches or opens on their devices. What they see is the
  bookings they are crewed on, which an admin's device shares to their own devices one by one (§13.7), with each one's
  whole chat, in which they also write: never money, never the team's people beyond the names on those bookings and in
  their chats. With `chat` (the admin's choice) they also hold the team's
  key, for the team's chat; that key also opens the team's member list (`dir:`), which the invitation screen says. A
  freelancer takes a seat.
- **Guest**: read-only. Holds the keys of the pages the admin gives (never Money), and is shared single bookings like a
  freelancer, with their chats, which a guest reads and never writes in (§13.7). In until `until` (at most `LIMITS.guestDays`): after it the server refuses their devices (`expired`) and any
  device of the team appends `lapse` for them (`dueFor`), which takes them out as `remove` does, so the keys they held
  change. Guests take no seat, up to `LIMITS.guestsFree` (10) at once (`seats`, why `guests`, past it).

  How long (the owner's decision of 10 December 2026): at most `LIMITS.guestDays` (45) days from the entry that gives
  or moves the end, judged by every device and the server in `roleOk` (`expired`). An entry signed before
  `LIMITS.guestDaysCut` (10 December 2026, 00:00 UTC) could name `guestDaysWas` (90) and stands: a log is never
  rewritten, and every device replays it, so lowering the bound for old entries would refuse whole logs. A guest given
  longer then keeps that end (nobody is cut off early), and a change of their pages may keep it as it is; moving it is
  held to 45 days from the change. Older builds took up to 90 days and so read every entry this build writes.

  Before the end (`js/org/guest-ends.js`, fetched only when such a guest exists): from `LIMITS.guestRemindDays` (7)
  days before it (`log.js` `guestsEnding`), the admin who invited the guest is asked to extend it or remove them. That
  is the member whose device signed the guest's invitation (or the change that made them a guest); only the admin's
  devices sign either (rule 3 of §7.3) and a team has one admin, whose member id stays through a recovery, so it is
  the team's admin; were that member no longer an admin, or gone, every admin would be asked. A sheet is shown as the
  team opens (after its first pull, while nothing else is open over the app) or as the Team page opens: once as the
  last week begins and once more on the last day, never twice in a day for a guest on that device (kept in the team's
  sealed `settings`, `guestsAsked`; an end that moved starts again). It offers Extend 45 days (the `pages` entry with
  the same role and pages and an end 45 days from now, so the server lets the guest's devices in past the old end and
  no device lapses them at it), Remove guest (Remove, §11) and Later; the Team page's Notices keep a row with the first
  two until one is done. The activity log reads a guest's later end as "extended the access of" (§10.14). Nothing is
  asked of the guest; their Team page says until when they are one. No email is sent for it: the server would need a
  reminder alarm and a new kind of email for what the app already asks.

Neither writes a record: the server refuses their pushes, and every device refuses a record they signed (`writer`). A
guest sends no message or file. The role is given in `invite` (`role`, `chat`, `until`) and changed with `pages` (which
names the whole grant: role, pages, chat, until; absent role is member). A change that takes keys away makes them due,
as a page taken away does (§13.5); a guest made anything else needs a free seat.

Older builds: their reducer refuses an entry with these fields (`format`), and with it the whole log. So an admin's
device gives these roles only once every device of the team says in its own record that it reads them (`dev:` `reads`
≥ `ROLE_READS`), as Make smaller did (§9.6.1); a team that uses no role writes exactly the entries it did before, and
its state is the same letter for letter (spec 200).

### 13.7 Shared bookings (B2, idea 4)

A freelancer or guest holds no key of Bookings, so the bookings they may see come one at a time (`js/org/shares.js`,
`cloudflare/org/shares.mjs`, spec 201). An admin's device, at most once a minute after a pull, works out for each
freelancer and guest the bookings they should see: for a freelancer every booking their crew card is on (`dir:<mid>`
`crew`, the admin's choice), and for either the bookings the admin picked (`dir:<mid>` `shares`), at most
`sharesPerMember` each (the picked ones, then the upcoming ones soonest first, then the past latest first). It takes away
what is no longer wanted before it puts anything, and puts each person's in requests of their own, so one the server
refuses (`busy`) holds up no one else. For each it makes
the content (the booking's own fields a call sheet carries, the crew on it by name, role and call time, the venue's name
and address, the gear by name: never money, a phone or an address of a person, another page's ids), seals it with a
fresh key, seals that key to each of the person's devices (ECDH as a wrap, `keys.js` `sealFor`, `INFO.share`), and signs
`{ t, mid, id, tag, at, h }` with the purpose `share`. `id` and `tag` are HMACs with the Bookings blind key: the server
learns nothing from them, and `tag` changes only when the content or the person's devices do, so the device seals only
what changed. The server (table `shares`) keeps the newest of each by `at`, gives a member only their own (GET
`/t/:t/shares?since=`, paged by bytes), lists `mid, id, tag, by, room` to the admin only (`?all=1`, at most once a minute a team, `sharesAllEvery`, §16.3; a share whose
`by` is no admin's device now, one dropped as a lost phone is, opens nowhere, so the admin's device seals it again), counts the bytes against the
team's text, and deletes a member's shares when they leave, are removed, lapse, or are made a member. Their device opens
a share only when an admin's device of its own verified log signed it for this member, and keeps the opened bookings in
memory only.

**Their bookings' chats** (B2, the owner's decision of 10 December; `shares.js`, `shares.mjs`, specs 204, 205). Once the
team is ready (`roomsReady`, §9.1), each share also carries, sealed with the booking, `chat`: the booking's room, the
room's own key for every epoch of the Bookings key the admin's device holds, and the names of those who have written in
that chat (`who`, by member id: whoever wrote in a chat is named in it); and the share names the room to the server
(`room`, `b.<key>`: the record's own server key, which the server knows already; a put that names no room, as an
admin's device on an older Vdex makes, keeps the one it had). The server lets a freelancer or guest
into a booking's room only while a live share of theirs names it (`inRoom` in `shares.mjs`, asked on every road to a
room: the room list and unread counts, its pages, read marks, uploads and files, the live frames, the export and the
digest). A freelancer posts there, and only what is sealed with the room's own key; a guest only reads (`mayPost`), and
their composer says so. So a freelancer sees the whole chat of each booking shared with them: earlier messages, files,
replies, edits and deletions, and live updates, with unread counts on their Bookings count and a Chat button on Shared
with you; nothing of any other booking's chat, and never a department's.

- **Earlier messages.** What was sealed with the Bookings key (before the switch, or while a device on an older Vdex held
  it back) is opened by the admin's device, its writer's signature checked, and sealed again unchanged under the room's
  key at the same epoch and size (`resealMessage`; `POST /t/:t/reseal`, admin only, 50 a request; the server checks the
  id, version, epoch, size and that only the room flag was added, and moves the room's change counter). The admin's
  device does this for each room shared with someone, asking the server for only the messages there not yet sealed so
  (`unkeyed`, whatever their number: an edit keeps its own, so one sealed with the Bookings key at an old number by a
  device that had not yet seen the last device record is found too) and for who wrote since it last looked. It keeps
  (`meta` `rk:<room>`) the room's last number and change counter as it last looked (each pull lists every room's
  counter): no request while neither moved, and none for a chat with no message yet, which no pull lists. A message
  that does not open yet (this device's log or keys are behind), one its writer changed meanwhile (the server skips it)
  and a run cut short are looked at again on the next run; one that will never open is left as it is. Nobody can change a word that way: every device checks the writer's own signature.
  A freelancer's device fetches again what it holds sealed with the Bookings key (at most every 5 minutes a room).
- **Taken away.** When a share that carried a room's key is taken away (noted on the admin's device before it is sent,
  by the room the server's share names, whether or not every device reads room keys at that moment), or since the Bookings key
  last changed a freelancer or guest left, was removed, ran out, lost a device or had their role changed, the admin's
  device changes the Bookings key (the log lets an admin change a key at any time; within `rotatesPerDay`), at once
  once a room's key was ever given out (`roomsGiven`), even while a device holds the team back. Every share
  that carries keys then changes (its content names the new epoch's key), and is sealed again to those it is still
  shared with. So one who is no longer shared a booking reads nothing written in its chat after the change, even from
  the server's copy; until it, the server already gives them nothing. A freelancer's message waits ("Sending…") until
  the room's key of the new epoch has come.
- **Stated limits.** The server learns which booking chat each freelancer or guest is let into, as it learns who reads
  and posts where. A room's key of an epoch opens what was written in it in that epoch: someone whose share was taken
  away and who kept a copy of the server's bytes (only with the server) could read what came before the next key change,
  which the admin's device makes at its next run (about a minute while it is open). Mentions of freelancers are made
  from the names in `who` on their own devices; a member's device lists for `@` the members who hold Bookings.

---

## 14. The 12-month archive and Download everything (decision 11)

### 14.1 The day a booking leaves the lists

A booking is **due** when its last day (`endOf(b)`, edit days included) is 12 months back or more, by the device's own
date. From that day `assemble()` leaves it out of `db.bookings` on every device, so it is on no list, in no search and
on no calendar. Its chat leaves the chat lists with it. Nothing has been deleted: the admin's device keeps due bookings
in a list of their own (`space.archiveDue()`), and members' devices drop them from their caches.

For the 30 days before, the booking's page carries one line (through the `'booking'` hook, `archive.bannerText(b)`):
"This booking will be archived on <date>."

### 14.2 Archiving, with one tap, never by itself

The admin's Team page has an **Archive** card: "<n> bookings are ready to archive", with **Archive now** and **Save to
this device**. The Team tab shows its unread count, or a dot when there is none and bookings wait to be archived
(`archive.waiting()`, drawn by the shell's Team badge); its name says both.

**The archive only ever starts from the admin's tap.** No timer, no start-up run, no "a Google sign-in happens to be
there" run. Each tap archives every booking that waits, one after another, and can be stopped. (DOC-2.)

**Changed by the owner (idea 23, December 2026): the team's archive rule.** The admin chooses, on the Archive card, how
many months after its last day a booking leaves the lists (6, 12, 18, 24 or 36; 12 unless chosen: `KEEP.archiveMonths`,
`archiveRule()`), and may turn on **Archive automatically to my Google Drive**. The rule is sealed in `team:main` as
`archive: { auto, months }` (an admin kind: only an admin's device writes it, and the server cannot read it); every
device's `assemble()` takes it for the day a booking is due. With `auto` on, an admin's device that has the team open
runs the same archive as the tap, to Google Drive only (a copy on the device needs the person's yes), at most once a day
on that device (`archAuto` in the cache's meta `settings`), and only with a Google sign-in that needs no window (this
visit's own, or the person's own Vdex's for `drive.file`, renewed without a window where Vdex's server can). Without one
nothing happens and the card says to tap Archive now. Everything else of this section stands: the copy is confirmed by
Google, the chat is checked again, nothing is deleted without it; a skip waits for a person.

For each booking, `archive.js`:

1. builds a zip with `js/zip-write.js`, streamed, never whole in memory:
   `booking.json` (the booking with its money part), `chat.json` (every message in order: who, when, the text, its
   files' names), `files/<n>-<name>` (each file, opened), `README.txt` (what this is, which booking and team, when it
   was made, and that it opens in any zip tool). Where no stream to disk exists a zip is cut into parts of at most
   500 MB, and in the phone app, which is handed a file whole, 100 MB;
2. **Archive now**: uploads it to the admin's Google Drive in a folder "Vdex archive", with Google's resumable upload
   in pieces of 8 MiB, using the `drive.file` permission (Vdex sees only files it made). The sign-in window opens from
   the tap, as Google needs. The upload code is in `archive.js` itself; it takes `googleToken` and `loadGIS` from
   `js/providers.js`, which the live build exports, and `js/providers.js` is not changed. As built it keeps its own
   sign-in in memory for the visit, names the Google account it will use, and offers **Use another account**;
   **Save to this device**: hands the zip to the browser's download, or the phone's save sheet;
3. **confirms the copy**: for Drive, the finished upload's answer names the file and its size, and the size must equal
   the bytes written; for this device, one question for every file of the tap ("Is <name> saved where you can find
   it?", or "Are these <n> files saved…"), with **Yes, delete it from the team** and **Not yet**. Without a confirmed
   copy nothing is deleted, however long it waits;
4. **checks the chat again just before the server deletes it**: the room as the server holds it now, every
   message's number, id and version (`serverRoom()`), must be what went into the copy. A new or changed message, a
   number this device could not read and verify, a file the server holds that no message names, or a file that did
   not open makes that booking a **Skip**: nothing of it is deleted, the card says why in words, with **Open its chat**
   where the person can put it right, and the run goes on to the next booking. A file the server holds that no
   message names includes a finished upload whose message was never sent: the export lists every finished upload,
   with `msg` null for those (§10.2), so the copy can see it and the booking is skipped until the admin agrees to
   leave it out (below). Such an upload usually goes by itself within a day (the 24 hours of §9.6), before "Archive
   without them", which needs two runs a day apart, can offer it;
5. tells the server (`POST …/archive`) with the room's change counter `v` as the device read it (§10.2), which
   deletes the booking's messages and files, uploads no message names included, and frees their bytes (its `rooms`
   row stays, and the room answers `not-found` from then). A message, an edit, a freed file or a finished upload
   since the copy was read has moved the counter: the server answers `409 conflict` with `why: 'moved'`, deletes
   nothing, and the booking is a Skip ("The chat of "…" changed on the team's server while it was being archived (a
   message, or a file), so this copy is not the chat as it is now. Nothing was deleted. Tap again to archive it as it
   is now."). Otherwise the device writes tombstones for the booking and its money part, and an `arch` record (title,
   dates, when, where the copy went, the Drive file's name) so the Team page can list **Archived bookings**. An
   archived booking's room is never fetched again. A room with uploads but no message yet has a counter too, and is
   archived the same way.

A skipped booking stays due and is tried again at the next tap. **A booking that can never be copied whole** (a
message this device cannot read and check, or a file no message names) is cleared by the admin's word, never by
itself (rulings-7, 8):

- Each skip of that kind is kept on the device, per booking, in the cache's meta `settings` as `archSkips`
  (`{ first, last, leftOut }`, where `leftOut` is `{ messages: [seq…], files: [{ id, size }…] }`).
- Skipped again a day or more after the first time, the card offers **Archive without them** under the skip's words.
  Tapped, it names what would be left out and asks: "Archive "<title>" without 2 messages this device could not read
  and check (numbers 3, 7 of the chat) and 1 file that no message names (file …, 2 MB)? They are left out of the copy
  and deleted from the team's server with the chat. The copy's README and chat.json list them." with **Archive without
  them** and **Not now**.
- A file no message names has no name this device can read (names travel in the messages), so the question names
  it by its id and size, not by a file name as rulings-7, 8 put it.
- The yes runs that booking again with `without`, a Map from the booking's id to the `leftOut` agreed. If more is
  missing by then than was agreed (`within()` is false: an upload or a message came between the question and the
  yes), nothing is deleted, and the card asks again, naming it all: "More of the chat of "…" could not be copied since
  you were asked: …. Nothing was deleted." (Skip `more`).
- The copy says what it leaves out: `chat.json` has `leftOut { messages: [seq…], files: [{ id, size }…] }`, and
  `README.txt` says "Left out, as you chose ("Archive without them"): …". The last check before the server deletes
  (step 4) accepts the left-out numbers, and nothing else.
- An archived booking's skip record is dropped.

A run that is interrupted starts that booking's zip again; bookings already confirmed are done. A booking not yet
archived stays on the server and counts toward the quota; the card says how much room archiving would free.

### 14.3 Download everything

One button (`everythingButton()`), on the Team page, in Settings → Account, on the read-only banners, in the last
week's sheet, and before leaving or deleting. **One tap, and never by itself.** It works in every billing state.

It makes `vdex-<team>-<date>.zip`: `team.json` (everything this member holds, in the shape of a Vdex backup, so it can
be opened with Import backup in a personal Vdex), `profile.json` (the team's business details, kept out of
`team.json` so an import does not overwrite the person's own), `members.json`, `archived.json` (the archived bookings
and where their copies went), `chats/<room>.json`, `files/…`, `Files that did not open.txt` where any did not, and
`README.txt`. It is cut into parts as the archive's zips are. The admin's holds
everything; a member's holds their pages. It pages through `GET …/export`, shows progress, and can be stopped.

### 14.4 An unpaid team

Decision 3 applies: read-only for six months, then deleted. Download everything is offered all through. In the last
week the banner and the sheet also offer the archive (`offers(el)`): Archive now for everything that is due, and
Download everything for the rest. While a team is **paid**, nothing of a booking is deleted without a confirmed copy.

---

### 14.5 How long a team keeps things (idea 25, December 2026)

The admin chooses, on the Team page's **Keeping** card (`js/org/keeping.js`, loaded with `import()` when the Team page
opens), how long the team server keeps three things; every member sees the choice. `KEEP` in `js/org/proto.js` holds the
offered values, in days, 0 meaning while the team exists (the default, and the privacy notice's longest):

- chat messages, from when each was last written (its `at`: a post, an edit or a deletion): 30, 90, 180, 365, 730, 1095;
  a message deleted this way takes the files it names;
- photos and files sent in chats, from when the upload finished (`files.at`, `done = 1` and named by a message): same;
- the notes of archived bookings, from the archive's day (`arch.at`): 365, 730, 1095, 1825, 2555. The server cannot tell
  which records belong to a booking, so the admin's device names them when it confirms the archive: `keys` in
  `POST …/archive` (the note `arch:<id>`'s and the money part `bmoney:<id>`'s blind keys, under the archive's
  signature, required: an archive without them, from a build before the rule, is refused `bad-request`, so no note
  outlives it), kept in the `keepnote` table. With them goes the booking's tombstone; the `arch` row stays (`how`
  `kept-out`), so the booking's room stays closed.

`GET /t/:t/keep` answers `{ keep: { chat, files, arch } }` to any device; `POST` takes `{ set, at, sig }` from an admin's
device, signed with the purpose `keep` over `{ t, set, at }` (`SIGN.keep`), and stores `kv keep`. The team's alarm
(`keepTick()` in `cloudflare/org/keeping.mjs`, a method of `Team`) runs it at most once a day (`kv kept`: the day, and
whether a run left more), deletes by the times the server already holds and opens nothing: at most `KEEP.perRun` rows of
each kind a run, then again a minute later until done. Deleted messages move their room's change counter (`bump()`), so
an archive copy made before is not taken as the room as it is; the unread counts below the cut are dropped and made
afresh at the next sync; the bytes are given back to the team's usage. A team that keeps everything costs nothing more:
`keepTick()` returns before any query. The cost: one alarm a day per team that chose to keep less, a few indexed
queries (§16.3).

The member list (the signed log) is not trimmed: every device verifies it from its first entry, so it is kept while the
team exists (§10.11), and the privacy notice says so.

## 15. First use, Account, the switch and the Team page

### 15.1 The first-use question (item 12)

Shown once per device (`vdex-org-asked`), as a sheet, when all of these hold: the server's switch is `on` (or `beta`
and this device signed in from a team link); the device is in no team; this is the device's first start (the set-up
walkthrough has not been finished, or it finished in this visit); nothing else is on screen.

> **How will you use Vdex?**
> **Personal**: your own bookings, crew and equipment, on this device. *(Vdex as it is.)*
> **Organisation**: a team that shares bookings, with a chat for each one.

Personal closes the sheet and Vdex carries on as today. Organisation asks: **Start a team** (you become its admin; 14
days free) or **Join a team** (with an email invitation). In the Play and iPhone apps while `ORG_APPS` is `join`, only
Join is offered.

- A team link (`#team=join`, `#team=start`, or a join link) opens the same flow at that step, on any start.
- On a brand-new device the first start waits up to 2 seconds for the licence's status answer before the set-up
  walkthrough (§5.8), so where organisations are on, the question comes first: someone who picks Organisation is not
  walked through setting up a personal Vdex first. If the answer comes later than that, the walkthrough starts, and
  the question is offered when it ends.
- The set-up walkthrough, and the money and timecode courses, always run in the personal space (§5.3).
- Someone who was using Vdex before organisations were switched on is not asked. They find it in Settings.

### 15.2 Account in Settings (item 13)

A section **Account**, the first in Settings under Report a problem, in both spaces. `js/pages/settings.js` draws it
only when `window.vdexOrg` exists (so never while `ORG` is unset), and its body comes from `account.js`, which is
fetched when the section is first opened, not when Settings opens (U3): a device that never opens Account fetches
nothing more.

| The device is | Account shows |
|---|---|
| In no team | "This Vdex is personal." **Start a team** (not in the store apps while `ORG_APPS` is `join`), **Join a team** |
| In a team | The team's name, your role, "Showing: My Vdex / <team>" with **Switch**; **Download everything**; **My devices**; **Leave team** (the admin: **Delete this team**, under Team settings) |
| A start waiting for the server | "A team you started is saved on this device and is not on Vdex's server yet." **Finish starting it**, **Join a team**, **Discard this team** (asks first: **Throw it away**, **Keep it**; what happened is said after, §11.5) |
| A join waiting to be let in | "This device is waiting to be let in to a team." **Cancel my request** |
| A leave waiting for the connection | "Leaving <team> is waiting for the connection." **Stay in the team**, which takes back any held leave: this page's, another tab's, or one held from an earlier start (§11.7); **Leave team** is not offered again |
| Either | **Delete my organisation sign-in** (asks for a code; refused while in a team, with the reason) |

**Settings in the team space.** Settings is one page for both spaces, and most of it is about the device or the
person's own Vdex. While the team shows (U3):

| Section | In the team space |
|---|---|
| Report a problem | As today |
| Account | As above |
| (above General) The team note | A card: the templates, price list, quote and invoice settings and numbers are the team's, the same for everyone (the admin changes them; the team's business details are under Team); the lock, display, field tools and installing are the person's own on this device; their own profile, hours, calendars, storage and backups are under My Vdex |
| General → Display & accessibility | As today (the device's) |
| General → Profile | Not drawn. The team's business details are in Team settings, for the admin (`team:profile`) |
| General → About & Licence | As today (the personal licence), with the sentence below. Take the tour: asks "Switch to My Vdex?" first (`personalFirst()`, §5.3) |
| Work & billing → Project templates, Workflow templates, Quotes & invoices | The team's. The admin edits them; a member sees them read-only (Quotes & invoices only with Money). The admin's quote and invoice number boxes ask the server (§8.7), keep its last answer for 60 s so a redraw does not lose it, and say a refusal in words: read-only or over seats ("<team> is read-only, so its numbers cannot be changed until it can be edited again."), `forbidden` ("Only your team's admin can change its numbers."), no connection, or anything else ("Your team's server could not do that just now. Try again in a moment."); a read-only team sends nothing |
| Work & billing → Hours & breaks | Not drawn (hours are personal); nor are the Bookings page's Hours & statistics tile and a team booking's Hours box |
| Calendar & email | Not drawn (the calendar link is personal); nor is the Bookings page's Calendar & email tile |
| Field tool defaults | As today (the device's) |
| Storage, sync & backups | Drawn, with the summary "on the team's server" and, instead of the panels, "Your team's copy is kept on the team's server. Your own Vdex's storage and backups are under My Vdex." with Download everything |
| Security | As today (the device's PIN) |
| Install | As today |

The About line in Settings → General → About & Licence gains one sentence while in a team: "Your team's licence is
separate from this one." Nothing else in About changes. In a team the licence bar shows only when the person's own
Vdex is read-only (not the trial's last week, not a pending purchase), and the licence's Details show a fixed line for
its state with no price (the read-only line, or "Your own Vdex can still be changed."), say "This is about your own
Vdex…", and have no buttons (U3, §12.9).

On a team's booking the workflow draws no arrow to Hours logged, and no "Open: …" arrow to a page the member lacks
(Venues, Insurance, TC Notes, the quote, the invoice): before, such an arrow did nothing (U3).

### 15.3 The switch

§5.6. It is in the top bar on every screen while the device is in a team, and nowhere otherwise.

### 15.4 The Team page (`js/pages/team.js`)

A section like any other (`team = { id: 'team', label: 'Team', icon: '🤝', render(root) → cleanup, line() }`, U2;
`line()` is in §5.6). Under the banners every card is in one of seven twirl-downs (30 December 2026), the groups A to Z
and the sections in each A to Z:

| Group (`data-group`) | Its sections (`data-section`) |
| --- | --- |
| Chat & notices (`chat`) | Email summary, General chat, Notices |
| Devices & sign-in (`devices`) | Activity log, Company sign-in, Device lock, Devices, Staff list |
| Files & storage (`files`) | Archive, Download everything, Keeping, Storage, Usage |
| Money (`money`) | Expense claims, Gear wish list, Quote and invoice numbers, Rate cards |
| People (`people`) | Availability, Departments, Members |
| Planning & clients (`planning`) | Approvals, Client links, My calendar feed, Projects, Reports, Shared with you, Templates |
| Your team (`team`) | Leave the team, Team settings |

A group is closed until it is opened, and the device remembers which are open (`logi-team-open`, deleted with the team).
Its line names the sections this person has and says what waits in it: unread messages, notices, devices to let in,
bookings to archive, room running out, claims to pay back, approvals, a subscription that needs attention. A section is
drawn, and its module fetched, the first time its group opens (company sign-in and the staff list are drawn at once: their
notices come from them; so is the email summary, named only where it is offered). A person's days and claims are sealed
again for whoever may read them now as the page opens, whatever is closed. A section or group with nothing for this person
is not shown. `reveal(id)` in
`js/pages/team.js` opens the page, the group and goes to the section: anything that leads to one uses it. The cards:

1. **Banners.** Above everything, while this device is out of its team: the history alert's reason and the shell's
   note (**Check again**, `team.recheck()`, and **Remove from this device**). Then one banner (`bannerKind()`), the
   most serious first: deleted from the server (with **Remove from this device**), the last week, read-only, over
   seats (members, once read-only), the card failing (admin), over seats (admin), teams paused. While the device is
   removed or the team ended, no banner: the note says it. Under the history alert a banner can show below the note.
2. **General chat** (`chatCard(el)`).
3. **Notices**: new devices to check, merge notices, Not saved, problems (refused records), each with its action. The
   kinds, with suggested words, are in §22.5; a kind with no words of its own is still shown.
4. **Members**: everyone's name and role. The admin sees pages, devices and invitations, with Invite, a member's
   sheet (pages, devices with safety codes, Remove), and for a waiting invitation Send again and Cancel. **Change name**
   is on every row for an admin, their own too (`admin.named()`: the name in `dir:<mid>`, the rest of the record kept);
   a member who is no admin asks one, since other devices take a `dir` record from admins alone. An admin with no name
   of their own is offered **Add your name** at the top of the page until they add it or press **Not now**
   (`logi-team-name` holds the team's id on that device).
5. **Devices**: this member's devices and safety codes; the admin's approvals in strict mode.
6. **Archive** (`archiveCard(el)`, admin) and **Archived bookings**.
7. **Download everything**.
8. **Team settings** (admin): name; business details for documents; billing settings and price list, checklist and
   project templates (links to the same panels Settings uses, on the team's database); Approve each device myself;
   Photos and files (Make smaller, §9.6.1); Sending defaults (§15.13); Make
   a new recovery key; the subscription (trial days left, paid until, seats, Buy, Add seats: through `sell()`, so the
   store apps show §12.9's sentence); Delete this team (it says the subscriptions are cancelled at once and nothing is
   refunded by itself, §12.3).
9. **Leave the team** (members, not while the device is out of its team): **Leave team…** opens Settings → Account,
   where leaving is done (§11.7).
10. **Usage**: text and files used of the quota, as two meters with numbers; for the admin, the 80% and 100% line
   under them (§16.1).

As built by U2 (`js/org/members.js`, `js/org/billing.js`, §25.24):

- **The PIN** is asked at five points: removing a member, turning strict mode off, letting the admin's own device in,
  a new recovery key, and deleting the team. A device with no PIN goes ahead without asking, since there is nothing to
  check. A wrong PIN changes nothing: "That PIN is not right. Nothing was changed."
- **Under the history alert** (`out()`), nothing that signs for the team is offered: Invite, the member's sheet's acts,
  Rename and Remove, and the notices' acts are hidden, and one called anyway is refused with a toast and sends
  nothing. The settings card shows "Team settings" with the alert's words. The page draws everything again on `alert`
  and `gone`.
- **Keep mine** on a conflict lasts for the visit only (kept in memory per team): the engine has no way yet to
  dismiss a conflict, so a conflict kept with Keep mine shows again after a reload. **Use theirs** uses
  `team.useTheirs`.
- **Problems** (records another device sent that this one refused) are kept in memory for the visit, since nothing
  stores refused events. This device's own refusals show under Not saved only.
- A strict-mode join that died (invitation cancelled or expired, person removed, device already in) leaves Devices and
  Notices and is not counted; **Let in** on it says "That request is no longer there … Nothing was changed."
- Device and gave-keys notices tell the admin to compare the safety code and remove the device if it is not theirs;
  members are told to tell their admin.
- **Change pages** opens over the member's sheet; Save (or Done once the keys have changed) comes back to the member's
  sheet, updated. A change that rotates keys waits until the team's log shows the change (`keysChange(team, F,
  since)`); in a tab that follows, by reading the cache again each second.
- An invitation answered `full` stays made; **Make a join link instead** cancels it and invites again with a link.
- **The admin's billing look** (`GET billing`, for Stripe's ids) is made when the subscription card draws, at most once
  a minute, and again after each `billing` event.
- The last week's sheet opens when the Team page opens, once a visit, and when the last week begins while the page is
  open (§12.7).

---

### 15.6 Departments (B2, idea 8)

The admin groups members into departments (Camera, Sound, Edit, Office…); a member may be in several. Built
(`js/org/depts.js`, spec 210):

- **Where they are kept.** The list is `team:main`'s `depts`, `[{ id, name, crew }]` (at most `DEPTS.max`, 50; a name
  at most 40 characters), beside the team's name: a `team` record of another id would be refused by an older Vdex's
  envelope check (`ridOk`), while a field it does not know in `team:main` is let through and kept by its writes. The
  departments a member is in are in their `dir:<mid>` record (`depts`, ids), so moving one member is one signed write
  of its own (bulk actions, §15.7). Both are `team`-scope records only an admin's device writes (`ADMIN_KINDS`): the
  server sees neither a name nor who is in what. `shape.js` checks both (a name that is not empty; ids unique).
- **People** gets a Department filter (Everyone, or one department) and each person's line names their departments.
- **A crew group.** A department's crew is the crew cards the admin ticked for it plus the crew card of each of its
  members (a crew card with that member's address). A booking's page in a team has **Add a department** (with Crew and
  while the team can be changed): those cards go onto its crew list once each, as an ordinary edit of the booking.
- **A chat room** `d.<id>` (`roomOfDept`, `scopeOfRoom` → `team`), sealed with the team key like General: the admin
  and every member can open it, never a freelancer (even one given the team's chat, which holds the team key) or a
  guest. The server keeps to that on every road to a room (`mayRoom` in `proto.js`: the room list and unread counts,
  `msg`, `room`, read marks, files, the export and the live frames), and the digest counts `d.` rooms only for an
  admin or a member. The Departments card on the Team page gives each department its Chat button with its
  unread count; the chats of the departments a member is in count in their unread totals (`unread().departments`,
  in the Team tab's number) and every `d.` room in the email summary (§ the digest). A key per department (a room only its members can read) would be a scope of its own, with wraps and
  rotation on every move: not built. An older Vdex's `scopeOfRoom` answers null for `d.` rooms, so it lists none and
  refuses none. The server takes it as any team-scope room (no new table; `GET /t/:t/room/:room` takes `d.<id>` as it takes a booking's `b.<key>`, router.mjs `PARAM.room`). Download everything files
  it under "Department <name>".

### 15.7 Bulk actions (B2, idea 20)

`js/org/bulk.js` (spec 211), loaded by `import()` from the Members card's **Select several** (the admin's) and the
Bookings page's More → **Select several** (in a team, for any member who may change bookings):

- **People:** Change pages; Change role (member, freelancer, guest: offered only once the team has the roles track's
  `admin.role` and `t.rolesReady`; each change is one `role(mid, grant)` from `grantFor()`, and the keys change after,
  as for a removal); Add to a department; Take out of a department; Remove from the team (an invitation among them is cancelled; one PIN
  question for the lot, and the keys change once, after the last removal; the summary then says whether they were
  changed, in the words of a single removal: changed, not yet (keep Vdex open), or stopped).
- **Bookings:** Archive (the pipeline's last stage, `Archived`: not the 12-month archive of §14, which needs a confirmed
  copy and stays the Archive card's), Change status, Add a crew member, Add a department (§15.6).
- One list to tick (Select all shown; People filtered by department, Bookings by a Find box), one confirmation naming
  what and how many, a progress line (`n of N: name`), then a summary and three lists: not done (with why, in the
  words of `say()`), waiting to be sent, and left as they were (already so; the admin; not in that department).
- **Each item is its own signed write**, done one after the other: a log entry (pages, remove, uninvite), or one record
  (the member's `dir:`, or the booking) through the outbox. `run()` follows each record until the server has it, or the
  outbox's Not saved names why it was refused (then it is "not done"), or 20 seconds pass with it still on the device
  (then "waiting", and it goes when the connection is back, like any edit). Nothing is batched into one write, so
  nothing is half applied: an item is done whole or not at all, and one that fails leaves the others done.
- No server change: the writes are those a person makes one at a time, under the same limits (`pushItems`, the
  team's day of writes, the log's limits), so the cost model is unchanged.

### 15.8 Spreadsheet import (B2, idea 21)

`js/org/import.js` (spec 212), loaded by `import()` from the Members card's **Import** (the admin's: people) and the
Bookings page's More → **Import from a spreadsheet** (in a team: bookings). Equipment keeps its own import
(Equipment → Import, `js/gear-import-ui.js`), which already writes a team's gear when the team shows.

- **On the device only.** `js/table-read.js` (no library; an .xlsx is unzipped with the browser's own
  `DecompressionStream`) reads a CSV, TSV or .xlsx file, or pasted rows. The raw file is never sent: only what Import
  makes goes to the team, sealed, as a record made by hand.
- **Which column is which**: guessed from the headings (`guess()`: a heading that is one of a field's words, then one
  that contains one), with a select for each field to change it, and a tick for "the first row is headings".
  People: name, email (needed), role, departments (split on `,` `;` `/` `|`). Bookings: title and date (needed), end
  date, client, status, start and end time, address, notes. Dates as typed (2026-03-14, 14/03/2026, 14.3.26) or an
  .xlsx date cell.
- **The preview** marks each row's problem (no or a bad address, in the team already or invited, twice in the file, a
  second admin; no title, no date or one that cannot be read, an end before the start, a booking with that title on
  that day already or on an earlier row, so an import done again after a partial failure makes no second booking) and notes what it will do (a
  word that is no role: invited as a member; a freelancer or guest before `t.rolesReady`: left out; a department not there yet: made; a status not known: Enquiry).
- **Limits, before anything is sent** (`fit()`): an invitation holds a seat, so only as many people as the team has
  seats left (and `LIMITS.invitationsOpen` waiting at once); bookings only while the team's room for text lasts
  (each counted at its padded size). Rows past them are left out, with why.
- **Import** goes through bulk's confirmation, progress and summary (§15.7): each person is an `invite` log entry, their
  `dir:` record and their departments (a freelancer's or guest's role is the invitation's own: `invite({ role, days })`;
  the invitation first, then its departments, matched by the name as saved, `D.clean()`, so a refused invitation
  leaves no department behind and a long name on several rows is one department); each booking one record. The
  invitation emails follow the day's caps (`EMAILS.invitePerTeamDay`): past them an invitation is made without its email,
  as on the invitation sheet, and the summary lists those people under "Invited, with something left to do" with why (the day's
  emails used up, or too many invitations on that address) and what to do (a step may answer `{ rids, note }`). No
  server change.

### 15.9 Gear check-out, labels and scan (B3a, ideas 1 and 16)

`js/org/checkout.js`, `gear-ops.js` (+ `gear-ops.css`), `labels.js`, `scan.js` and `js/gear-ticks.js` (specs 230 to
235). `js/pages/gear.js` draws the Equipment page as before and calls `window.logiHook('gear', root)` after each draw
(one line, 91 bytes of start-up: spec 50 and spec 134's BASE say so); only a team's shell answers it, by fetching
`gear-ops.js` (no start-up module imports js/org/, spec 140). Everything else is fetched when used.

- **Fields on the team's gear record** (shape-checked in `shape.js`; an older Vdex lets them through as plain data,
  §8.6): `out` `{ id, to, at, due, bk, by }` or null (who has it now: a member id, since when, the day due back, the
  booking, who checked it out); `outLog` (its history, newest last, at most `HISTORY` 50) of
  `{ id, a: 'out' | 'in', to, due, bk, at, by, d, hn, sig }`; `label`, the item's label code. The other gear tracks read
  these defensively (absent: not checked out). No new kind: an older Vdex would refuse a record of one.
- **Two devices offline.** `merge3()` (§8.6) never merges `out` field by field: after the history merges by id, `out`
  is its newest entry (by `at`, then id), whole, or null when that is a check-in, and nothing about it is noted to
  settle. So two check-outs made offline end with one holder, the later, whichever synced last, never one holder with
  the other's due day or booking (spec 236).
- **Signed twice.** Each check-out or check-in is a new version of the item's record, signed and sealed as every record
  is (§8.3), and its history entry is signed again by itself with the purpose `gout` over
  `{ t, g: <gear id>, …entry }` (`T.gearSign`), naming the device `d`, its member `by` and its log head `hn`. Every
  device checks each entry (`T.gearCheck`): the device was the member's at that head, held Equipment and could write
  gear, and the signature checks. An entry that does not (written by hand, or copied onto other words) and a current
  holder with no entry that checks are shown as not confirmed. So whoever writes the item next cannot change who did
  what, or when, unseen. They can still drop entries (the list is theirs to write): a stated limit.
- **Who.** Admins and members with Equipment check out and in (`mayWrite`). An item goes to an admin or member; to a
  freelancer only for a booking their crew card is on (`holders()`, the booking then named); never to a guest. A
  guest with Equipment sees who has what (as "a team member": a guest is not given the team's people) and changes
  nothing. A freelancer holds no key of Equipment: the booking's share (§13.7, `shareOf(…, { mid })`) carries
  `held`, the booking's gear checked out to them by name and due day, never a value, only where there is some.
- **The page.** On each item's card: who has it, since when, for which booking, due back (overdue in red), with
  Check out… / Check in and History; on a kit's card, Check out the kit…; above the list, the overdue items, Who has
  what, Check out a booking's gear…, Labels… and Scan.
- **Labels.** `labels.js` prints, through `printElement`, a sheet of labels: a QR code, the item's name and its short
  code. The QR holds only `VXG:` and the code (8 of Crockford's 32 letters, random, `newCode()`), given to an item the
  first time a label is printed for it and kept. The generator is `js/qr.js` (vendor/qrcode.js), lazy.
- **Scan.** `scan.js` asks for the camera only on Use the camera and stops it when a code is read or the sheet closes;
  it reads with `BarcodeDetector` where the browser has one, else with the jsQR decoder Vdex already has for shared
  links (`js/qr.js`, lazy, no new bytes); a code can always be typed (`readCode()` takes O for 0, I and L for 1, any
  case, spaces and dashes). The code is looked up in this device's copy of the team's gear, so a scan works offline
  and its change waits in the outbox (§8.8). Pictures never leave the device.
- **In repair or retired** (the condition of §15.11). The scan says it, with why; Check out to me then asks first
  (Check out all the same, or Cancel), and the Check out… sheet (an item, a kit, a booking's gear) names each such item
  and keeps Check out until "Check out all the same" is ticked. Asked, never forbidden: a repair may be checked out to
  whoever takes it to be mended (`gear-ops.js` `conditionWords`, spec 234).
- **Gear lists ticked on screen.** `js/gear-ticks.js`, with a booking's gear list (personal and team): Out and In for
  each item, kept on the booking as `gearTicks { out: { <gear id>: time }, in: { … } }` (merged key by key, §8.6). In a
  team, Scan to tick ticks the scanned item as a tap does: Out first, then In. Only a viewer whose change to the booking
  the team takes ticks (an admin, or a member with Bookings, while the team takes changes): a guest sees the ticks as
  status, with no Scan to tick, and `setTick`/`tickNext` answer false without writing (spec 235).
- **Cost.** No route and no server work of its own: a check-out is one item of an ordinary push, within the write
  budget (§10.8); an item's history adds at most about 16 KB to its sealed record, within the team's text quota.

### 15.10 Double-booking warnings (B3, idea 14)

`js/org/clash.js` (spec 240), fetched as a team opens (`shell.js`), never in the person's own Vdex. Pure work on the
device's own copy of the team (`find(booking, { bookings, gear, crew })`): no request, no record, no server change.

- **Gear**: an item on overlapping bookings is double-booked only when, on one day of this booking, more units are
  needed than `qty` (the peak over the days another booking starts and, on one day, the times one starts: not the sum of every overlap). **Crew**: the same
  crew card on two overlapping bookings, whoever put it there (one by one, Add a department, a freelancer's card).
  On one and the same day, two bookings whose start and end times are both given and do not meet do not clash.
- Cancelled bookings and the Archived stage do not count; one archived under §14 is on no list. Edit days do not count
  (as `gearClash()`).
- **Condition** (B3b's field, §15.11): equipment `repair` or `retired` on a booking that is not over is said.
- **Names**: another booking is named only if the device may show it (`seen`), else "another booking"; a crew card the
  device cannot open (no Crew page) is "Someone on the crew"; equipment it cannot open is not judged.
- **Where**: the shell's `booking` hook puts the warning under the booking's summary; the booking editor's Save calls
  the shell's `booking-save` (one line in `js/pages/bookings.js`, 177 start-up bytes, spec 50 and 134's numbers raised
  with a note), which asks with a sheet (Change it: the form again with what was typed; Save anyway) only when the
  change brings a clash the saved booking did not have.

### 15.11 The maintenance and damage log (B3, idea 15)

`js/org/upkeep.js` (spec 241), loaded by the shell when a team's Equipment page asks (`window.logiHook` 'gear-log',
'gear-card', 'gear-page', 'gear-line': four calls in `js/pages/gear.js` and `bookings.js`, 187 start-up bytes, spec 50
and 134's numbers raised with a note). The personal Vdex's service log is untouched; in a team the 🔧 opens this one.

- **In the item's record** (`gear:`, Equipment key; every version signed, §8.3): the log `log[]` (the personal kinds and
  `damage`; each entry `by` its writer's member id, `bookingId` when reported from a booking, `photo`), `condition`
  (`ok`, `repair`, `retired`; with `conditionNote`, `conditionAt`, `conditionBy`), and reminders `serviceDue` (a date),
  `serviceDays`, `serviceUses` beside the personal `serviceEvery` months. Anyone who may write Equipment (an admin, a
  member with the page; never a guest or freelancer) writes them. Any of them writes the whole record, so who wrote an
  entry, or set the condition, is signed apart (`SIGN.gear`): the writing device signs the entry's `id`, `date`, `kind`,
  `note`, `by` and `bookingId` (the condition's four fields), with the item, the team, its own id and the log entry it
  stood at (`signed: { dev, hn, sig }`, `conditionSigned`). Another device names the writer only when the signature
  checks with that device's key as the verified log gives it (now, or at `hn` for a device since taken out:
  the sync's `stateAt`) and the device is the member's that `by` names; otherwise "writer not confirmed". An entry changed
  after it was written no longer checks: entries stay as written, or are removed. Checked on the device as the log is
  shown (a few signatures, cached); nothing new on the server. An older Vdex takes the field as any other it does not
  know. The condition's five fields (with `conditionSigned`) are one signed set: `merge3()` (§8.6) never merges them
  field by field. Set on both sides while offline to the same condition, the earlier set stands (whoever reported it
  first); to different conditions, the later one (`conditionAt`; the same time: mine). Either stands whole, the team gets
  no notice, and nothing about it is left to settle, so the writer named is the one whose signature it carries (each side's `damage`
  entry stays in the log, which merges by id; spec 236).
- **Costs are money**: `MONEY_SPLIT.gear` moves each entry's `cost` into the item's money part `gmoney:<gear id>` under
  the Money key, so a member without Money, a guest or a freelancer never holds it, and a cost in the core is dropped
  and said (as a booking's). An older Vdex refuses a kind it does not know, so a device's record says `reads: 4`
  (`GEAR_READS`) and a cost is written only once every admin's and member's device of the team says so (`t.gearReady`;
  until then no Cost box, and a cost given is not written). Every Vdex before this one kept an entry's cost in the
  item's record, and an older one in the team still does: while the item has no money part, such a cost is not taken
  for one planted. A device with Money shows it, a device without drops it from what it shows (`join`), every edit
  keeps it where it was (`split.keepRows` in `changed()`: nothing else may hold it yet, and a member without Money never
  saw it), and once the team is `gearReady` the first device with Money that may write Equipment looks at the record
  again (sync.js assemble) and moves the costs into `gmoney:`. Only after that is a cost in the record planted: dropped
  and said. Until it is moved the devices of members with Equipment hold it sealed and do not show it (the privacy
  notice's `pages-keys` says so).
- **Report damage** (the item's card, its log, a booking's gear list): a note, and an optional photo; the item is set to
  `repair` and a `damage` entry is added. The photo goes through Make smaller (`image.prepare`, the team's level) and the
  chat's sealed files (`files.upload`), in a message in the booking's chat (from a booking) or the general chat; the
  entry keeps the message's room and id and a thumbnail of at most 8,000 bytes (the newest 30 in a record).
- **Reminders**: what is due by a date, every N days (from the last service, or the purchase), or every N uses (bookings
  with the item, not cancelled, that ended since the last service; an archived one is a finished job and counts, as
  in the utilisation report) is said on the item's card and in a
  notice on the Equipment page (with what is in repair); an admin is told by a toast as the team opens, at most every
  three days. A retired item is due for nothing: `serviceState` in `js/pages/gear.js` (the months) says nothing of one
  either (72 start-up bytes, spec 50 and 134's numbers raised with a note), so the card, the page's 🔧 Due line, the
  log and the admins' toast agree. Equipment in repair or retired is said on a booking (§15.10).

### 15.12 Reports: insurance and assets, and how things are used (B3c, ideas 22 and 6)

`js/org/reports.js` (the Team page's **Reports** card, fetched by `import()` when the page opens, not for a freelancer or
guest) offers each report this device may draw; each is fetched only when opened. Both are worked out on the device from
the team's records it holds: no route, no request and nothing stored on the server for them (§16.3).

- **Insurance and assets** (`js/org/asset-report.js`, spec 250): the admin's, on a device holding Equipment and
  Insurance (`mayAssets`). Every item with its serial, the day bought (`purchased`), what was paid for one (`price`, new:
  typed in the report's Paid column, `setPrice`, only where the device holds Money; and read from an imported list's
  purchase-price column when another column gives the value, js/gear-columns.js; not on the Equipment form, which is a
  start-up module with no budget left, spec 50),
  its replacement value (`value`), its condition (track B3b's `condition`, read defensively: absent or unknown is OK),
  who has it now (track B3a's `out.to`, by the member's name; absent is nobody) and the policy that covers it: an item's
  own `policy` (new: an insurance record's id), else that of a kit it is in (`kit.policy`, new), for only as many units as
  the kit holds (its `gearQty`, none named: 1; two kits' units are never added, as kits may share them). A policy past its renewal
  date, or one that is gone, covers nothing, and the item is flagged. Totals by category and by policy (a policy whose sum
  insured is below its items' value is marked) and the items not covered. Filters: bought between two days (an item with
  no day is then left out) and condition. **Spreadsheet (CSV)** (a cell a spreadsheet would run as a formula is saved as
  text) and **Print** (`printElement`, the browser's print dialog). The links are made in the report (a select per item
  and per kit): each is one ordinary write of that record. The new fields are let through by an older Vdex's `shape.js`
  (fields it does not know, §8.6) and kept by its writes; this build checks `price` as a number and `policy` as an id.
- **How things are used** (`js/org/use-report.js`, spec 251): the admin and members holding Bookings (`mayUse`), never a
  freelancer or guest. For a period (Last 30 days, Last 3 months, the default, This year, Last 12 months, or two days):
  bookings per month (a booking running into the period counts in its first month) and by status; with Equipment, each
  item's days booked (each unit a booking takes, a cancelled booking none, clipped to the period), its days checked out
  (track B3a's `outLog`, each `out` until the next `in`, and `out` still held until now; read defensively; a history
  that starts with an `in`, its `out` trimmed, counts that day) and its use
  (days booked against the period's days for every unit owned), by item and by category, the five most and least used
  and the idle items; with Crew, each crew card's days and bookings, and each department's person-days (its crew group,
  §15.6). A part the member's pages do not give is not worked out, and the sheet says which. Small horizontal bar charts
  drawn in SVG (`bars()`: one colour, a tooltip a bar, the numbers in the table beside), and a CSV. No money.
  The check-out history keeps an item's newest 50 entries (`HISTORY`, §15.9), so for a busy item it may not reach the
  period's first day: when it is full and its oldest entry is later, the item's days out are counted from that day
  (`outFrom`), and the sheet (a line naming each such item and its day) and the CSV (a column) say so (spec 251). A
  tally of days out kept on the item was weighed and left out: it would be a new unsigned field that an older Vdex's
  check-ins never add to, that two devices checking in offline would both add to (a conflict in the record's notice),
  and that any member could change; the history it would stand for is signed entry by entry.
- **Money.** What was paid and what an item is worth are drawn and saved only where the device holds Money (an admin's
  always does): without it the report has no figure, the CSV no money column. `price` and `value` are kept in the
  item's money part (`gmoney:`, under the Money key: §8.2, an owner's decision after B4, superseding B3c's keeping them
  on the gear record), so only Money holders can read them; the privacy notice says so (asset-report, pages-keys).

### 15.13 Sending defaults (the owner's request, December 2026)

The admin chooses which parts are ticked to begin with when anyone in the team sends a booking. Built
(`js/org/send-defaults.js`, spec 252):

- **Where it is kept.** `team:main`'s `send`, `{ share: { part: true | false }, sheet: { part: true | false } }`, beside
  the team's name (as `depts` and `smaller`: a `team` record of another id would be refused by an older Vdex's `ridOk`,
  while a field it does not know in `team:main` is let through and kept by its writes). The parts are proto.js `SEND`:
  `share` is js/crew-link.js `PARTS`' keys, `sheet` js/callsheet.js `INCLUDE`'s; `sendDefaults(main)` reads only those,
  and only booleans. A part not chosen keeps Vdex's own default. Only an admin's device writes it (`team` is in
  `ADMIN_KINDS`; `team.admin.sendDefaults(set)`, forbidden to anyone else), every member's device reads it
  (`team.sendDefaults()`); the server sees neither. `shape.js` checks each part it knows as a boolean and lets a part it
  does not know through, so a later Vdex may add one.
- **Merging.** Each tick is saved when changed, and only that tick is written (`admin.sendDefaults({ share: { kit: false
  } })`), so `merge3`'s key-by-key merge keeps both of two admins' devices' offline changes of different ticks, also
  the first time either sets any.
- **Where it is set.** Team page → Team settings (§15.4 point 8) → **Sending defaults**: two groups of ticks, Share with
  crew and New call sheets, fetched by `import()` the first time the card draws. The words say prices, rates, budgets,
  quotes, invoices and kit values are never sent, whatever is ticked: the parts are the personal sheets' own, so
  nothing the personal Vdex leaves out of a send can be ticked on.
- **Share with crew.** js/crew-link.js asks `window.logiHook('send-defaults', 'share')`, which only a team's shell
  answers, and only while the team shows. In the team, the sheet starts from the team's defaults every time it opens,
  and a tick changed is for that send; the device's own memory (`logi-crew-share`) is neither read nor written there.
  Why not let the device's memory win: the same phone sends for the person's own business and for the team, and what a
  person chose for their own clients (client contacts on, say) must not carry into a team that chose otherwise, nor the
  team's choice into their own Vdex. Outside a team the sheet reads and writes its memory as before (crew-link.js is
  loaded on first use: no start-up bytes).
- **New call sheets.** As the team's bookings are assembled (js/org/sync.js), a booking whose `callSheet` has no
  `include` and no `sentAt` gets the team's `sheet` defaults as its `include`, before the raw texts the next edit is
  measured against, so drawing them is no edit. The call sheet, its print and its PDF show them. They become the
  sheet's own only when the call sheet itself is saved (js/callsheet.js writes all six parts, through `sheetOf`); from
  then on later changes of the defaults leave it alone. Any other edit of the booking (its title, say) does not save
  them: js/org/space.js `unsent()` takes `include` out of an edit whose copy before had none and whose `include` is
  exactly the defaults drawn in, before it is compared, merged or queued. Otherwise a rename made offline would carry
  defaults nobody chose to the server and, merged over another member's choice of the sheet's parts, keep its own
  values with a conflict about parts that person never touched. A sheet that has its own `include`, or has been sent, is never touched (a sent sheet's print would read as
  changed). js/callsheet.js is not changed: it is a start-up module, and spec 50's organisation budget and spec 134's
  share are spent.
- **Not included.** Sharing a booking with a freelancer or guest (§13) is about who may see a booking, not what a send
  holds: its fields are fixed (`SHARE_FIELDS`). Share calendar event and Email send fixed fields with no ticks. The
  call sheet's Save PDF and Share use its include toggles, so they follow it.

### 15.14 Projects and shared templates (B4a, ideas 5 and 13)

**Projects as data** (spec 260). A project groups several bookings (a series, a campaign, a multi-day production):

- **A kind of its own**, `project:<id>` under the Bookings key (`KINDS.project`, listed as the team's `projects`,
  `LIST_KIND`): `{ id, name, client, status, statusAt, statusBy, notes, colour, links: [{ id, label, url }], by, at,
  updatedAt }` (`PROJECT.statuses`: Planning, Active, On hold, Wrapped, Archived; `PROJECT.colours`, a colour never the
  only sign). A booking names its project by `projectId` (absent or empty: none), a field an older Vdex's `shape.js` lets
  through and its writes keep. Who may write follows Bookings: the admin and members with the page (`mayWriteKind`, not an
  admin kind); a freelancer or guest never writes one. The server sees a sealed record of the Bookings scope and nothing
  more: no route, no table.
- **Older devices.** An older Vdex refuses a kind it does not know, so a device now says `reads: 5` (`PLAN_READS`) in its
  own record and no project is written, made or changed, until every admin's and member's device says so
  (`t.plansReady`; `changed()` puts the list back as the team holds it). A guest's device cannot write its `dev:` record:
  a guest given Bookings on an older Vdex refuses the records on its own device (its Problems list), and nothing else.
  Counting guests in `plansReady` was weighed and left out: a guest's device says nothing of what it reads, so a team
  with a guest given Bookings would never have projects or templates. Instead, once that guest updates, the newer Vdex
  takes up again, at its next pull, each version an older build refused as a kind it did not know (sync.js `retryHeld`:
  a `kind` refusal carries the `reads` of the build that made it, and one from a build that read less is tried once more).
- **Two devices offline** (`merge3`): the status is one set (`status`, `statusAt`, `statusBy`) as a gear item's
  condition is (§15.11): set on both sides to the same status the earlier set stands, to different ones the later
  (`statusAt`; the same time: mine), whole, with no notice. Other fields merge key by key: different fields both kept,
  one field changed to two values noted to settle (Use theirs / Keep mine) as any record's. A booking joins or leaves a
  project by its own `projectId`, so moving bookings never conflicts on the project record.

**The Projects card and a project's sheet** (`js/org/projects.js` + `projects.css`, spec 261), fetched by `import()`
when the Team page opens (`team.js` `projectSlot`); worked out on the device from the team's records it holds, no
request:

- **The card** lists the projects (the archived behind **Show archived (n)**), each a button with its colour, name,
  status, client, date span (its bookings' days), bookings, and the people and items across them (counted only where the
  device holds Crew or Equipment). **New project** (admin, members with Bookings, while the team takes changes and
  `plansReady`; else a line says every device must update first).
- **A project's sheet**: its bookings in date order (each with Open and Take out), **Add bookings…** (a find box and
  ticks; a booking in another project says which, and moves), **Day by day** (who and what is on which day; a crew card
  or item this device cannot open is counted as "other"), its notes, its **Files and links** (labelled web addresses:
  the team's shared files live in its chats and in each member's cloud, so a project points to them; only `http(s)` is
  kept or opened), and **Totals**: bookings, days, crew days (each person on each day), and only on a device holding
  Money what was quoted and invoiced (js/money.js `totals`; a void invoice is not invoiced). A cancelled booking counts for none of them.
- **Edit** (name, client, status, colour as named radio buttons, notes, links) and **Delete** (its bookings stay, in no
  project). **Archive the project…** sets its status to Archived and offers to archive its bookings too: each is marked
  Archived (the pipeline's last stage) through bulk's confirmation, progress and summary (§15.7), one signed write each
  (archiving never needs approval: §15.15, an owner's decision);
  **Only the project** leaves them as they are. The 12-month archive (§14) stays the Archive card's.
- **From the booking.** The booking editor asks the shell for its fields (`window.logiHook('booking-fields', b)`, one
  call in `js/pages/bookings.js`, 84 start-up bytes: spec 50's `START_BYTES` and spec 134's BASE raised with a note);
  only a team's shell answers, with **In project** (No project, or each project not archived) for one who may write
  projects, at once from `store.db.projects` (shell.js `projectFields`). The booking's page (the shell's existing
  `booking` hook, no start-up bytes) names its project with a button to open it, or offers **Add to a project…**.

**Freelancers and guests** (spec 262). A freelancer holds no Bookings key: the share of a booking they are crewed on
(§13.7, `shareOf(…, { project })`) names its project, `{ id, name, colour }`, only where there is one, never its notes,
links, money or other bookings (an older Vdex's share card ignores the field). Their Projects card groups their shared
bookings by it. A guest given Bookings holds the key and sees the team's projects read-only (no New project, no In
project; `mayWrite` is false for a freelancer or guest). The privacy notice's `projects` says so (spec 80's map).

**Shared templates** (`js/org/templates.js`, spec 263). The team's own templates, beside each member's project
templates (`tpl:`, the admin's, Settings → Project templates), which stay as they were:

- **Records.** `ttpl:<id>` under the Bookings key (`LIST_KIND.teamTemplates`): `{ id, name, what, by, at, from, people,
  days, … }` where `what` is one of `TEMPLATE_KINDS` (booking, callsheet, gear, shots, schedule) and the rest are a
  booking's own fields, checked as a booking's are (`shape.js` reuses their types). Its money is split as a booking's
  is (`MONEY_SPLIT.ttpl`): `quote` and `budget`, and the hired people's `rate`, `rateUnit` and `days`, go to
  `tmoney:<id>` under the Money key, so a device without Money never holds them, and the split, not the page, is what
  keeps them away. Both kinds are new: written only once every device reads them (`PLAN_READS`, as projects).
- **Made from a booking** (`make()`; the booking's page **Make a template…**, or the Team page's **Make a template…**
  then a booking): a name, what it is made of, **Include people's names and contact details** (off: each crew card and
  each hired person becomes a row with their role only, the client's contacts and the call sheet's emergency line are
  left out; on: the crew ids, the contacts and the hired people by name) and, on a device with Money, **Include the
  quote, budget and rates** (off). No dates: the booking's length as `days`, the schedule's lines without their day,
  no sent time, deliverables by name and length only, shots not done, the quote with no number, status or payments,
  the budget with no actuals. Its quote and budget lines lose their rate-card mark (`rc`, the client's card); made
  without names, a crew member's or hired person's line names their role instead ("Crew: Camera"), without the `crew:` or
  `person:` source and suggested quantity that tied it to them.
- **Started from.** **New booking from it** (Team page; Bookings → More → **From a team template**, in a team,
  `bookings-cal.js`, not a start-up module) asks for the start date and opens the booking editor filled in
  (`bookingFrom()`, then `newBookingFrom()`): the end date from `days`, fresh row ids, the quote as a Draft and the
  budget only where this device holds Money. **Use a template…** on a booking's page (the shell's `booking` hook) is one
  edit of that booking (`parts()`): gear and kits added (quantities the larger), shots and crew added, deliverables added
  once each by name, the call sheet's or schedule's fields taken, a quote or budget only where it has none.
- **Who.** Made and used by the admin and members with Bookings while the team takes changes; renamed and deleted by
  its maker or an admin (`mayChange`, by the template's `by`). Every reader keeps that rule too, so a changed Vdex cannot
  get round it (envelope.js `makerOk`, at step 4 of opening a record): a template's first version must be signed by a
  device of the member its `by` names; a later version must name the same maker as the version the device holds and be
  signed by that member or an admin; a deletion likewise. A refused version is a `writer` refusal like any other, and a
  device of the maker or an admin that holds the good version writes it back on top (§8.3; a member's device does not,
  since its own put-right would be refused). So "Made by" names the member who signed a non-admin's version. What is
  left: a device that never held the template cannot tell a member's re-made copy of the same id (naming themselves as
  maker) from the first, until a device that held it puts it right; and an admin's edit is trusted to keep `by`. Guests with Bookings see the
  list read-only; freelancers have none (no Bookings key).
### 15.15 Crew availability and approvals (B4b, ideas 2 and 3)

**A person's days as data** (spec 270). Each member and freelancer marks their own days, or part of a day (morning,
afternoon): unavailable, on hold for something, available, or time off asked for (§ approvals below).

- **A kind of its own**, `avail:<mid>` under the team's key (`KINDS.avail`, listed as the team's `availability`):
  `{ id: <mid>, days: [{ id, from, to, part: '' | 'am' | 'pm', busy, ask }], box: { <did>: sealed }, by, updatedAt }`.
  What everyone with the team's key reads is each span's dates, part of the day and busy or free (`busy`; `ask`: the
  approval a time-off span waits for, busy only once approved). What kind of day it is and the note (`AVAIL.note`, 200
  characters) are sealed again inside the record: one box (`keys.js sealFor`, ECDH to the device's `dh` key, bound to
  the team, the person and the device) for each of the person's own devices and each admin device, as the log has
  them when the record is written (at most `AVAIL.boxes`). So others see only busy or free, except time off that needs
  approval: a span's `ask` and its request (`what: 'timeoff'`, `ref`: the span) are under the team's key, so everyone
  who holds it can tell those days are time off asked for, and its state; the privacy notice says so (spec 270; moving
  `ask` into the box would not hide it, since the request itself names the span, and sealing requests for approvers
  only would cost a box per approver device on every step); a device added later reads
  the kinds and notes once the person (or an admin) saves again. Spans that ended more than 60 days ago are dropped on
  the next save; at most 500 spans.
- **Who writes it.** Only the person's own devices or an admin's (`envelope.js`: an `avail` record whose id is not the
  writer's member, written by anyone but an admin, is refused as `writer`; `space.js changed()` puts such an edit back
  before it is sent). The record's signed writer says when an admin marked the days for someone (`writerOf`). A
  freelancer writes their own days when they hold the team's key (team chat on): `FREELANCER_KINDS` (§ server below).
- **Older devices.** An older Vdex refuses a kind it does not know, so a device says `reads: 5` (`PLAN_READS`, shared
  with B4a) and no availability or approval is written until every admin's and member's device says so
  (`t.plansReady`); Save says why.
- **Two devices offline** (`merge3`): spans are rows with ids, so both sides' spans are kept; the boxes are one set,
  the later side's (`updatedAt`) whole, with no notice. A span the later box does not hold shows as busy or free until
  the next save.

**A freelancer's own days** (spec 271). A freelancer holds no page's key; one the admin gave the team's chat holds the
team's key, and with it marks their own days and asks for time off (`FREELANCER_KINDS`: `avail`, `appr`). The server cannot
read a record's kind, so it keeps a freelancer to the records they made (`cloudflare/org/fown.mjs`, table `fown`: a record's
key and the freelancer's id, one row each): a record of the team's key that is not there yet may be made (at most 200 for
one freelancer), and one they made may be written again; any other is refused `forbidden`, so a freelancer never
overwrites a record anyone else wrote, even by calling the server directly. Every device still checks kind and writer. A
freelancer without the team's key is told their admin marks their days (an admin may write anyone's). An admin's write
of a freelancer's days names them to the server (`own` on the push item, `outbox.js ownOf`; `fownGive`), which makes the
record theirs: so a freelancer in the chat who works out another freelancer's record key from the team's blind key and
writes it first does not lock that person out for good: every device refuses the record as `writer`, and the admin's
Availability card writes it back, empty, for its person (`avail.js repair`; spec 271). A member made a freelancer goes on writing
their days and requests: the admin's device sends their server keys with the change of role (`pages` entry's request,
`own`; `space.js ownKeys`), which the server makes theirs; a freelancer made a member again loses their rows (spec 271). A freelancer's rows
go when they leave or are removed, and all of them with the team (`fownForget`; privacy notice `t-fown`); their records
stay, written from then on by an admin or member only.

**On screen** (spec 272; `js/org/avail-ui.js` and `avail.css`, loaded only when used):

- **The Team page's Availability card** (not for a guest): people down and days across, a week or a month (‹ › to move),
  filtered by department (B2's departments) and role. Each cell says busy (✕), busy part of the day (◐), free (✓), time
  off asked for (?) or nothing, and B where the person is already on a team booking (a booking, not cancelled or
  archived, with a crew card carrying their address). An admin's cells name the kind of day and its note; everyone
  else's only busy or free. The grid scrolls inside its own box; every cell is a 44px button (or a labelled image) whose
  label says it all in words. A person with no name shows their address on one line, cut with … and whole in its title.
- **A day's menu** (spec 277): choosing a square opens the app's own menu (`util.js openMore`) beside it: Free, Busy, Busy in
  the morning or the afternoon, On hold, Time off, Clear this day, and More days, or a note (the sheet below). A choice is
  saved at once (`setDay`), in place of all that day said; a longer span is cut around it and keeps its kind, note and
  approval on both sides (`avail.js without`). An admin has it for anyone, everyone else in their own row only: other
  squares are plain labelled images. Time off that needs approval is asked for as from the sheet, and its request is
  withdrawn when the last day of it goes; an admin marking someone else's decides it. Time off already there without a request
  (decided so) is not asked for again when other days are set. A day past `AVAIL.keepDays` has no menu: it is not kept. Where this device cannot open the
  person's kinds of day at all, the sheet opens instead, which says so before anything is written over. The squares are
  one stop for Tab, then the arrow keys, Home and End. The card moves into the page drawn again after a save, so the
  menu, the focus and the scrolling stay.
- **My days**: a sheet that lists the person's spans (Change, Remove) and adds one (From, To, Part of the day, What it is,
  a note for the admins). An admin opens anyone's from their day's menu to mark days for them ("Days of …", recorded as theirs; the sheet then
  says who last marked them).
- **The booking editor.** Its crew list gets each person's days for the dates in the form (Unavailable, Busy part of the
  day, Time off asked for, Free), kept up to date as the dates change (the shell watches the form; `js/form.js` gives a
  checkbox its value, 90 bytes of start-up). Save warns first (`org-av-warn`: Change it, Save anyway) when the change
  puts someone busy on the booking's dates who was not so before, then B3's double-booking warnings follow as before
  (`shell.js planSave`). Nothing of it loads while nobody in the team has marked a day.

**Approvals** (spec 273; `js/org/approvals.js`, loaded only while the team has a rule or a request).

- **The rule**, team:main `approve: { who, what, since }` (only an admin's device writes it, and only once every device
  reads approvals: `admin.approve`): what needs approval (`APPROVE.what`: a booking moving to Confirmed or past it; time
  off; a booking whose costs are above an amount; equipment marked "needs approval", not built yet) and who approves (any
  admin, or the department's lead, `depts[].lead`, B2's departments; an admin may always). The amount is money:
  billing:main `approveOver`, so only devices holding Money know it, and they ask for it (a device without Money cannot
  see the costs and is not asked about them). On a device with Money every way of moving such a booking past Confirmed
  is put back until approved (the editor, a stage tab, a bulk change: `gate`; a bulk change asks
  first, `held` through `T._.apprHeld`, and lists such a booking as left alone, "needs approval", never as done); one moved on a device without Money is
  shown there as set without approval, "its costs are above your team's amount" (spec 275). No flag of it goes into the
  booking's team-readable part: a freelancer the booking is shared with would learn something of its money. So costs
  approval holds only where Money is held, and is shown, not stopped, otherwise.
- **Archived never needs approval** (an owner's decision, spec 293), as Cancelled never does: from the editor, a stage
  tab, a bulk change or a project's archive sheet a booking moves to Archived at once (`FREE` in approvals.js; `held`
  says no to bulk's Archive). So the rule cannot be got round, a booking archived without passing approval (no
  approved request of its own, not `kept`: `passed`) counts as before Confirmed: bringing it back to Confirmed or past
  it asks (the editor offers Ask for approval, `from: 'Archived'`), and `gate` puts it back to Archived until approved.
  One archived from past Confirmed is marked `approval: 'kept'` as it is written, so it may come back freely and an
  approval it named is not carried out on it again. An archived booking is never listed as set without approval.
  The rule depends on every device being on this build: the build before lets a booking out of Archived to any later
  stage without asking, and a record that arrives is never gated, so a booking archived freely could be brought past
  Confirmed there. So Archived is free only once every admin's and member's device says it reads `VALUE_READS`
  (`free()`, `T.valuesReady`); until then moving a booking to Archived asks as every stage past Confirmed does, and a
  bulk Archive leaves such a booking alone (spec 293).
- **A request** is a record of its own, `appr:<id>` under the team's key: `{ id, what, ref, mid, dept, want, from, about,
  steps: [{ id, op, mid, did, at, note, hn, sig }] }`. `ref` names the booking or the time-off span; no title is in it,
  and no sign of money: a booking's request is `what: 'confirm'` whether the stage or its costs asked for it (a freelancer
  in the team's chat holds the team's key), and a device with Money adds "its costs above the amount" on screen.
  Each step (ask, yes, no, withdraw) is signed by its writer's device (`SIGN.appr`, over the team, the request, what the
  request is about, `sub: { what, ref, want, dept, mid }`, and the step: `t.apprSign`, `t.apprCheck` against the log at
  the head it names), so a request rewritten to name another booking, stage or asker has no step that checks and is
  approved by nothing (spec 275; a state worked out before is not used once the record names something else), and
  whoever writes the record next can add
  steps but not change who decided what: a changed step no longer checks ("not confirmed" in its history) and counts
  for nothing. The state is worked out on each device from the steps that check, in the order they were added (not by
  the signer's clock, so a step dated earlier cannot jump ahead), none naming a head or a time before the ask: the first
  is the asker's ask, then the first withdraw (by the asker) or decision stands. A decision counts from one who could
  decide at the head they signed at (their role and the number of admins then, so an only admin's own approval stays
  when a second admin joins) and still may now (a former approver's step, at an old head, counts for nothing). Once a
  device has seen a request decided it keeps that (`meta` `apprDone`), so a lead or "who approves" changed later does not
  turn an approval back into waiting there; a device that first looks after such a change works it out by today's lead
  and rule. What an admin decided stands once they are an admin no more (B6): an admin's device that saw it decided adds
  the same decision as its own (`carry()`), before it takes them out of the admins and at each later look; a decision by someone else is kept in the history
  and changes nothing. An approver cannot decide their own request unless they are the team's only admin (the card
  says so). A declined or withdrawn request stays; asking again is a new request.
- **Until approved it does not take effect.** The booking editor's Save asks first (`org-appr-ask`: Ask for approval,
  Change it); asked, the booking is saved with the other changes at its stage before, naming the request
  (`booking.approval`), and once approved the approver's device (or the asker's, whichever may write bookings) moves it
  to the stage asked for. Any other way of moving a booking from Enquiry or Quoted to Confirmed or past it on a newer
  device (a stage button, a bulk action) is put back by `space.js changed()` (`x.apprGate`), with a line that says why.
  Time off asked for (`avail` span `ask`) is not busy until approved; withdrawn or declined it says nothing.
- **Approvers are told** on their own device: the Team page's Approvals card lists what waits for them, with its count
  on the card's heading, and a notice (the device's own notices, as §7.6's: the switch's dot and the Team page) is
  raised once for each request; no email (team email summaries are off). The card also lists one's own requests
  (History, Withdraw), and for the admin What needs approval… (the rule, the amount where they hold Money, and each
  department's lead).
- **Older devices are kept out of writing** (the owner's decision of 13 December; spec 132's floor checks, spec 276).
  The server reads no record, so it cannot tell a move to Confirmed from any other write; it is told two numbers
  instead. Every push says what its build reads (`reads`, the push's body: the newest level the build reads,
  `BUDGET_READS` since Team Budget (the builds before said `PLAN_READS`, 5); the body, not a
  header, so the desktop app's local server, which passes on only the headers it knows, carries it unchanged). An
  admin's push of team:main names, on that item, the level its rule needs of every writer (`floor`: `APPR_READS`, 5,
  while `approve.what` is not empty, else 0; `TB_READS`, 7, while `approve.more` is not empty, §15.17; `proto.js
  floorFor`, `outbox.js floorOf`). That level is fixed where the
  push's and the outbox's approval gates came in, not `PLAN_READS`, which rises with later features: an admin on a
  later build names the same floor, so a device of this build, which enforces approvals fully, is never shut out by it
  (raise it only for an approval kind that needs a newer build). It is sent with every team:main an admin's device writes, so the
  server's floor follows the rule as merged, whichever admin wrote it last; a member's `floor` is ignored, one that is
  not a whole number 0 to 99 is `bad-request`. The server keeps it (`kv` `floor`, kept in memory too, written with the
  push's own transaction) and, while it is above 0, refuses each item of a push that declares less, or nothing (every
  build before this one), as `proto` (`{ why: 'floor', min }`), after the same-item check (a lost answer still answers
  ok) and before anything is stored. `proto` is the refusal every Vdex with teams already words: such a device moves the
  change to Not saved, "This Vdex is out of date for teams. Close it, open it again so it updates, and try once more",
  keeps it there with what was typed, and does not send it again by itself (the outbox sends a Not saved item only on
  Try again: no loop); a refusal of the whole request would instead have been kept quietly in its outbox. Record
  pushes are held, and so are the puts of shares (§13.7, `POST /shares`: each request says `reads` too, `shares.js
  reconcile`; one that declares less is refused whole, `proto` with `{ why: 'floor', min }`, before anything in it is
  looked at), since an admin's older device would otherwise seal an edit the server refused it into a freelancer's or
  guest's share; a share's removal is never held, so taking someone's access away always works (spec 132). Nothing
  else is: the device still pulls and reads, chats (no message can move a booking or decide a request), sends
  read marks, takes numbers, uploads, leaves, and signs log entries (a removal, a key change: closing those could stall
  the team's keys). Everyone who pushes is held, the admin's own older devices included: a freelancer's days and
  requests too (a guest writes nothing). An updated device declares its level with its next push and is let in at
  once; its waiting change goes with Try again, through the approval gate as it is sent (`outbox.js pushRecords` runs
  `x.apprGate` on a booking against the version the team has, as `space.js changed()` does on the page: a move past
  Confirmed made on the older Vdex is sent at its stage before, with the toast that says why; spec 276). Turning approvals off (nothing ticked) writes team:main with `floor` 0,
  which lifts it. Each pull says the floor (`floor`, when above 0; `t.floor`) only to those who hold the team's key: admins, members
  and a freelancer in the team's chat (spec 200). A guest, or a freelancer outside the team's chat, is not told it: it
  would tell them the team needs approvals, which only the team's key holders may read, and the admin's What needs approval says
  that older devices can read and chat but not change anything until updated. The declared level is a promise of an
  honest build, not a proof: a device that lies about it is a device that could also skip the gate, which is what the
  flag below is for. Cost: one kv row read per object wake (then memory), one row written when the floor changes
  (§16.3: +0.00). The privacy notice says the server keeps that number (approvals).
- **The flag stays as a backstop.** A Vdex before approvals knows neither the rule nor requests, and could move a
  booking to Confirmed directly while there is no floor: a rule set by an admin's device from before the floor names
  none (until an admin's newer device writes team:main again), and a change made before the floor was set may still be
  waiting. It is not silent: when the rule is first set, the
  admin's device marks the bookings already past Confirmed `approval: 'kept'` (only then: a newer device editing such a
  booking later leaves it unmarked, and a 'kept' on a booking an older Vdex put back before Confirmed is taken off by the
  next newer device that may write it, spec 275); a booking past Confirmed that names no request, one this device does not
  have, one for another booking, or one not approved, shows "Set to … without approval" on its page and in the admin's card (Keep it: a
  request asked and approved in one, by the admin; Put it back: to Quoted). The rule cannot be set while a device of an
  admin or member is older (PLAN_READS), so this happens only when an older device joins later. Once the rule is set, a device on an older Vdex
  joining later no longer stops days and requests being written (`t.apprReady`: `plansReady`, or a rule set): it lists
  them as refused, as it does any kind it does not know, and the team's approvals go on (spec 275); before, every request
  and decision stalled, and gate() still put back every move to Confirmed, so nobody could confirm a booking.
### 15.16 Rate cards, invoice numbering and calendar feeds (B4c, ideas 7 and 17)

Built in three parts, each lazily loaded (spec 50's start-up budget grew by 453 bytes, for the four `logiHook` calls
in js/money.js and js/workflow.js; spec 134's BASE by 100 for workflow.js):

- **Rate cards (idea 7; `js/org/rates.js`, `js/org/rates-ui.js`, specs 280, 281).** A kind of its own, `rcard:<id>`,
  under the Money key (`KINDS.rcard = 'money'`), written only by admins (`ADMIN_KINDS`), listed as `db.rateCards`. A
  card: name, currency, tax rate and its label, `isDefault` (with `defAt`: of two cards marked default offline, the
  later mark wins), `clients` (the bookings of a client by that name use it), and up to `RATES.rows` (500) rows, each
  a crew role (by name), an equipment item (by id) or a category, with day, half day, hour, overtime and kit fee.
  `shape.js` checks it. An older Vdex refuses a kind it does not know, so rate cards can be made only once every
  device of the team reads `PLAN_READS` (5, the number B4a and B4b use too: `team.plansReady`); until then the card
  says so and `space.js` puts back a pushed card. The Team page's **Rate cards** card shows only with Money; members
  with Money read the cards. A team booking's suggested quote and invoice lines ask `window.logiHook('rate-lines', …)`
  (js/money.js) and a person hired onto a booking `logiHook('hire-rate', …)` (js/workflow.js): only a team's shell
  answers, with the client's card (or the default): crew by role, an item by its id or else its category, the kit
  fee as a line of its own; every figure stays editable. A new quote or invoice asks `logiHook('rate-doc', b, kind)`
  (js/money.js `editMoney`): the card's tax rate and its label become the document's (still editable; a card with no
  tax leaves the team's), and when the card's currency is not the one the documents are written in (`£` and `GBP`
  are the same) a toast says its prices are not converted (`rates.js` `docTerms`). No exchange rates: converting
  would need a source online and a rate to trust. The personal price list (js/price-list.js) is untouched.
  Rates can be pasted from a spreadsheet into a card (js/table-read.js, as B2's import reads tables: a row whose name
  is an item becomes that item's rate, a category a category's, anything else a role's); B2's booking import is not
  changed, because a booking sheet holds no rates.
- **Invoice numbering (idea 7; `js/org/numbers.js`, spec 282; §8.7).** The server hands out every number from a
  counter of the team's; only a device online takes one. Why not ranges or per-device prefixes: they jump between
  devices, leave every unused range as a gap, and break the plain run clients and accountants expect, while a number
  is only needed to send a document, which needs a connection anyway. A document made offline is a draft "Gets its
  number when you are online"; the device remembers it (`vdex-org-numlater:<tid>` in this device's storage) and takes
  its number at the next sync without being opened. The format is the team's `billing:main` (admins): the prefixes,
  `numYear` (the year in the number), `numYearly` (start again at 1 each year: the server keeps a counter per kind
  and year, `y`), `numPad` (3 to 6 digits). A number that shows the year but comes from the one counter names its
  year too (`{ y, plain: true }`): that year's counter keeps the highest number written with the year either way and
  the one counter jumps past it, so turning the yearly restart on or off never writes a number twice (a build from
  before sends `y` only for yearly numbers). The admin's **Number format** sheet moves the next quote and the next
  invoice number on, never back
  (the server refuses it). In a team a numbered invoice is never deleted: Delete makes it void (`status: 'Void'`,
  `voidAt`) and it keeps its number (`logiHook('doc-delete', …)`); Delete on a void one leaves it as it is. The admins' **Quote and invoice numbers** card lists
  each number with its booking and marks every gap, with why there can be one (a booking deleted or archived, a
  document deleted before it was sent, or two devices numbering one document at once). `peek` shows the next number
  without taking it. The server learns only a count (and the year).
- **Calendar feeds (idea 17; `cloudflare/org/feeds.mjs`, `js/org/feed.js`, specs 283, 284).** The one thing of a team
  the server keeps readable, because a calendar app cannot open what is sealed. Each person's own, off until they turn
  it on after a warning they tick (Team page → **My calendar feed**, drawn for every role: members, freelancers and guests). Their device writes the text (an iCalendar of at
  most `FEED.events` events and `FEED.bytes`): only their own work (bookings with their crew card, `offboard.js`
  `cardOf`; hire rows with their address; the bookings shared with a freelancer or guest whose crew names them; their unavailable days from B4b's
  `availability`, if present, busy as B4b counts it: `avail.js` `busyOf`, so time off counts once its request is approved
  (`T._.apprState`) and an approval or withdrawal changes the text, which the watcher then writes), each event "Booked" with its times by default and the calendar named "Vdex: my team
  work"; the booking's title (and then the team's name), its place, their call time and its notes are each a choice,
  as are the unavailable days. Timed events are written floating (the booking's own wall-clock times, no zone), so a
  device in another time zone writes the same instants. The device writes it again only when what it says changes, at
  most every 30 minutes while the team is open (`watch()`, one per open team, started by the shell on a device that
  keeps a feed and, through `logiHook('feed-watch')`, as soon as the feed is turned on or renewed there). What it shows
  is the feed's, kept on its row (`fields`, the ticked names): a write with another choice is refused `conflict` with
  the feed's own, which the device takes and writes again, so a device with an older choice never writes fields the
  person turned off; "What it shows…" sets it (`set: true`) and is offered only on a device that has the address
  (elsewhere only Renew, never a silent renew). Routes: `GET/POST
  /org/t/:t/feed` (`{ do: 'on' | 'renew' | 'put' | 'off' }`; a member's own only; writes counted against the day and
  at most `FEED.putsDay` a day, refused `busy-day` with `why`, so the Worker does not hold back the route and Off still
  answers) and the public `GET /org/cal/:t/:k`, where `k` is 43 characters of a 256-bit random secret shown once to
  the device and kept by the server only as a SHA-256 hash (`feeds` table: `mid`, `kh`, `text`, `at`, `day`, `n`, `fields`).
  Served `no-store, private`, `nosniff`, `no-referrer`, `noindex`; at most `FEED.getsHour` and `FEED.getsDay` reads a
  feed, and a requester asking for addresses that are no feed is stopped after `FEED.missesHour` in an hour (both
  counted in the Worker's memory, as router.mjs counts). Renew replaces the hash (the old address stops at once); Off
  deletes the row; leaving, removal or a guest's lapse deletes it in the same transaction (`feedForget`), and the team's deletion
  deletes every feed at once; a feed whose member is not in the team, or is a guest past their end (the log's `until`, before any device writes
  the lapse), is deleted when read. With `ORG` unset the
  address answers 503 like every `/org` address. Disclosed in org-privacy.html (`cal-feed`, `t-feeds`; spec 80).
  **Off for the whole team (owner's decision, spec 292).** An admin may turn calendar links off for the team (the
  feed card's **For the whole team**, drawn for admins only). The choice is sent as `{ do: 'team', off, at, sig }`,
  signed by the admin's device with the purpose `SIGN.feeds` over `{ t, off, at }` (as the keeping choices are,
  `keeping.mjs`). The last choice the server takes stands, whatever each device's clock says (two admins' devices, or
  one a few minutes fast, never block each other): `at` is checked only to be within five minutes of the server's clock
  (`TEAM_SKEW`; `clock`, 409, otherwise, which the device words as its clock being wrong, so one far off cannot block
  every later change), and a choice sent again within that time is refused `replay` by its signature. The server keeps
  it in the kv as `feedset` `{ off, at, seen }` (`at` the server's time; `seen` the signatures and dates taken within
  the five minutes; cleared with the feeds when the team is deleted). Turned off, it deletes every row of `feeds` at once,
  refuses `on`, `renew` and `put` with `feeds-off` (409; `off` and a look still answer), and serves no feed (`calGet`
  not-found); every look says `teamOff: true`, and the card says the team's admin has turned calendar links off, shows
  no Turn on, and the device forgets the address (its watcher too, on `feeds-off`). Allowed again, nothing comes back
  by itself: each person turns theirs on again if they want to.
  **Stopped while the device lock is required (owner's decision, spec 386).** Beside the device lock rule (§15.21) an
  admin chooses "Calendar links while the lock is required: keep working / stop". It is a field of the signed rule
  (`feeds: 'stop'`; kept with it in kv `lock`), so it needs no switch of its own. While the rule is on and says stop,
  `calGet` serves no feed (not-found, as a feed that is not there: a calendar app shows nothing new) and nothing is
  deleted: the rows of `feeds` and their address hashes stay, `on`, `renew` and `put` still answer (so a feed is up to
  date when it is served again), and every look says `lockStop: true`, which the card words (`data-feed-lock`). Set
  back to keep, or the rule turned off, every feed is served again at the same address. Unlike **Off for the whole
  team**, which deletes every feed, this is a pause. `calGet` looks the address up first, and only a real feed's
  answers `why: 'stopped'` (inside the Worker; the public answer is the same 404), which `calFeed` counts as a read of
  that feed and not as a miss: people are told to stay subscribed, so calendar apps keep asking, and from a shared
  address (Google's) that would otherwise stop other teams' working feeds after `FEED.missesHour`. An address that is
  no feed still counts as a miss. While it says stop the server holds every device to `LOCK_FEEDS_READS` (9), not
  `LOCK_READS` (§15.21): a Vdex from before the choice would write the rule without it on any change of team:main
  (its `lockItem`, or its `deviceLock` dropping the field) and start the feeds again unseen, so it is kept out of the
  team, an admin's too, until it is updated (B5d review, spec 386). The person's card goes by the server's look
  (`lockStop`), which is what it enforces, and asks again when this device's copy of the rule changes; this device's
  copy is used only before the first look.

### 15.17 Team Budget (the owner's request, December 2026)

The personal Budget section (`js/pages/budget.js`, `js/budget-calc.js`, specs 300 to 303) gets a team version on the
team's drum, after Bookings since 1.7.14 (after Insurance before): **Budget** (`TEAM_TABS`), drawn by `js/org/tbudget-ui.js` from the sums in
`js/org/tbudget.js` (spec 331, a made-up company in `tests/fixtures/tbudget-db.cjs`) and the dated tax table in
`js/org/tax-regions.js` (spec 320). All of it is loaded with `import()`, so nothing is added at start-up (spec 50 and
spec 134's BASE are unchanged). It shows only to those with the Money page (`shell.js` `budgetFor`); a link there
without it says Budget isn't part of their pages. Everything is worked out on the device; the server sees no amount
and no new table or route was added (§16.3 is unchanged).

- **Where the figures live.** Pay and running costs an admin types in are a kind of their own, `tpay:<id>` (`KINDS.tpay =
  'money'`, `ADMIN_KINDS`, `db.teamPay`): a salary, retainer, payroll extra or overhead (`TBUDGET.pay`), its amount,
  how often (`TBUDGET.every`: week, month, year, once), from and to dates, currency, and optionally the crew card,
  tax region, department and project it is for. The team's finance settings are `tfin` in the billing settings
  (`billing:main`, Money): the team's region, its buffer (`TBUDGET.buffer`, 2 percentage points by default, at most
  `bufferMax`), `fed` (a US state adds the federal rate), the admins' own rates for any region (`over`: an income
  rate and a sales rate, each dated) and typed exchange rates (`fx`, at most `TBUDGET.currencies`). A shoot's lines
  (category, planned, actual) and its own region, contingency, department and currency are in the booking's budget
  (`bmoney`, Money). `shape.js` checks all three.
- **Older devices.** An older Vdex refuses a kind it does not know, so `tpay` is written only once every device of the
  team reads `BUDGET_READS` (7; `team.budgetReady`), and `space.js` puts back a pushed one until then; the section
  says so to the admin. The new fields in `billing:main` and `bmoney` are let through by an older build, which keeps
  them. `APPR_READS` stays where it was. A device that refused a `tpay`, `claim`, `gwish` or `gwmoney` record as a kind
  it did not know takes it up again once it updates: a `kind` refusal is marked with the newest level the build reads
  (`BUDGET_READS`), not `PLAN_READS`, and `retryHeld` compares with that, so the one marked 5 by the build before (which
  read 6) is tried once more (spec 330). Both rise with every new level.
- **Region tax (`taxFor(team, region, kind)`).** Income: the region's rate for setting aside, with the buffer on a line
  of its own (`total = rate + buffer`). Sales: the VAT, GST or sales tax a client is charged, never with the buffer.
  A shoot's region wins over a crew member's (`tpay.region`), which wins over the team's. An admin's own rate for a
  region (`over`) replaces the table's and is dated the day it is typed; saving the finance settings keeps the date
  (and note) of each rate that was not changed, so an old rate stays warned of until someone changes it. A rate whose date is more than exactly 12
  months old (`TBUDGET.staleMonths`) is warned of, wherever it shows. A state's or province's line names its own rate
  and the federal part counted (`parent.part`: Quebec counts 0.835 of the federal rate after its abatement). A new quote or invoice of a team booking asks
  `logiHook('rate-doc', …)`: a rate card's tax still comes first (§15.16), else the shoot's or the team's region gives
  its real sales rate and label (`docTax`), still editable. Always "a planning estimate, not tax advice".
- **A shoot (`shootBudget(db, b)`).** Planned against actual by line, plus the booking's crew at their rate cards' day
  rates (`rates.js` `personRate`) times its days, for crew with no line of their own; salaried people (a `tpay`
  salary or retainer on their crew card) are not costed by the day as well. Contingency on top of the plan. Money in
  is the paid or invoiced amount before the client's tax, else the accepted quote. Margin, tax set aside, buffer and
  what is left after both. Shown on the booking (`bookingCard`, after its own Budget, through the 'booking' hook) and
  in the section, over-budget shoots marked.
- **The cost of the team (`teamCost(db, span)`).** Crew day rates times booked days, plus each `tpay` record spread
  over the days of the period it covers, plus the running costs alongside: the team's plan at list prices in USD
  (`BILLING`, seats) and storage add-ons (`ADDON`: 50 GB $50, 200 GB $200, 1000 GB $2000 a year), only while paid; by
  person, shoot and month. For all time each record runs from its own start date (one with none from the team's
  first booking or payment received, or this January if that is later) to today (`allTime`).
- **Totals (`totals(db, span, by)`).** By month, project, client, department or shoot: money in, costs, profit, tax,
  buffer, after; what is invoiced and unpaid, overdue, quoted. The company overview is the same for the whole period
  (this month, a calendar year or all time), with bars by month.
- **Currencies.** Amounts are summed per currency and kept apart; a currency counts into the team's own only with an
  exchange rate an admin typed in (`fx`), and what has none is listed apart. Nothing is fetched.
- **Forecast (`forecast(db, { months })`).** Confirmed to Delivered bookings still to come, with their quotes and
  crew costs, and pay from today, month by month.
- **What if (`whatIf(db, span, w)`).** The period again with prices, crew rates or pay changed by a percentage, more
  shoots at a given income and cost, more running costs or another buffer. Nothing is saved.
- **Reports for the accountant (`report(db, kind, span)`, `reportCsv`).** Profit and loss by month, project, client and
  department, the tax reserve, the cost of the team and the gear's value (B3c's values, §15.12): on screen, printed
  (`printElement`) and as CSV, each with its period and currency. Money only.
- **For other parts.** tb2's cards (claims, the gear wish list, department budgets) are added through `addCards(fn)` or
  the window event `tb-cards` (`detail: { team, el, ctx }`), drawn for every member who can open the section. The
  managers' cards go in a place of their own in the section, for those with Money only, through the shell's `tb-cards`
  hook: one set for each draw of the section, the last draw's set let go (its listeners with it), and a set whose place
  has left the page lets its listeners go at the next change.

Specs: 330 (the kind, the settings, the gate, on real devices), 331 (the sums), 332 (the section and the booking's
card on real devices, with 320 and 360px in Large and Extra large text, 44px targets, labels, the keyboard and
contrast in both schemes), 134 (the drum), 80 (`team-budget`).

#### Claims, the gear wish list, approvals and the managers' cards (track tb2)

Built beside track tb1's part of §15.17 (the section on the drum, its settings, shoot budget lines, people's costs and
`js/org/tbudget.js`). tb2 calls tb1's `shootBudget(db, b)`, `teamCost(db, span)`, `totals(db, span, by)` and
`taxFor(team, region, kind)` and `docTax(db, b)` by those names when the module is there, with plain stand-ins until then
(`tb-cards.js calcs()`, `useCalcs()`; `useCalcs(null)` loads tb1's module again), and puts its managers' cards into the section through the shell's `tb-cards`
hook (`window.logiHook('tb-cards', el)`). Every money figure is under the Money key, or sealed for Money holders.

- **Older devices** (`proto.js TB_READS`, 7). Claims (`claim:`), wish-list items (`gwish:` with `gwmoney:`) and the new
  approvals are written only once every admin's and member's device says it reads 7 (`space.js budgetReady`,
  `t.budgetReady`; `TB_KINDS` are put back otherwise). The new approval kinds live in team:main `approve.more`
  (`TB.approve`: 'overbudget', 'claim', 'gear-buy', 'dept'), which an older Vdex lets through unread, so the B4b rule it
  reads is unchanged. But the build before, saving the rule, writes `approve` again without `more` and `moreAt`, which
  would turn every Team Budget approval off for the team; so while `approve.more` is not empty `floorFor` names
  `TB_READS` (7) as the floor (§15.15), and a device on the build before (which declares 5) changes nothing in the
  team until it updates, as with approvals before; with only `approve.what` it stays `APPR_READS`. Every push and share
  request of this build declares `BUDGET_READS` (spec 276, 132). An older device that still
  receives an approval of a Team Budget `what` (a freelancer's, or one added later) refuses it as its `shape`; a `shape`
  refusal is marked with the level the build reads (`BUDGET_READS`) as a `kind` refusal is, and `retryHeld` tries one
  with no level or a lower one once more, so the device shows the approval once it updates (spec 340).
  Until the team is ready the approvals form shows no Team Budget boxes, and saving it sends no `more`
  (`approvals.js`; `space.js approve` also reads an empty `more` then as none), so `approve.more` and `moreAt` are kept
  (spec 342). The form decides from the boxes it was built with, so this holds too when the team becomes ready while it
  is open.
- **Expense claims** (`js/org/claims.js`, spec 340). `claim:<mid>.<id>` under the team's key: `{ id, mid, at, ct, box,
  by, updatedAt }`. `ct` is AES-GCM under a key of its own (aad: `TB.magic`, the team, the claim) holding `{ mid, c: {
  what, cat, date, amount, currency, note, dept, photos }, sig, paid }`; `box` seals that key (`keys.js sealFor`) for
  each device of the claimant and of every Money holder (admins; members with the Money page), at most `TB.boxes`, the
  claimant's own devices first.
  The claimant's device signs the claim (`t.apprSign` with `a: 'claim:<id>'` and `sub.what: 'claim-body'`, over the
  content's hash), and an admin's "paid" is signed likewise (`'claim-paid'`), so an amount changed afterwards no longer
  checks. Writers: the id begins with the claimant's member id; `envelope.js` refuses any other writer except an admin
  (who marks it paid); `space.js changed()` puts such an edit back first. A freelancer in the team's chat claims their own
  (`FREELANCER_KINDS`; the server's `fown` keeps them to the records they made). Photos: at most `TB.photos`, shrunk to
  `TB.photoEdge` pixels and `TB.photoBytes`, sealed as their bytes after the claim's JSON (a 0x01, the JSON's length, the
  JSON, the photos), so `ct` stays within the claim's shape and `LIMITS.recordSealed`. When who holds Money changes (or a device is added or removed), the
  claimant's device or an admin's seals the claim again under a new key (`reseal`), so one who lost Money reads no later
  version. Approval (`approve.more` 'claim'): `appr` `what: 'claim'`, `ref`: the claim; it names no amount. Approved
  (or none needed), it is owed back (none needed: claimed, by its signed time, before `approve.moreAt.claim`, when the rule
  began to need it; a claim whose ask never went through shows Needs approval, and its claimant asks); an admin marks it paid; To pay back lists it by person and currency.
- **Who decides a money approval** (`approvals.js mayDecide`): 'overbudget', 'claim', 'gear-buy' and 'dept' only by one
  who holds Money (an admin, or a member with Money who is the department's lead where leads approve). A department's
  budget ('dept', `ref`: the department) is decided by its lead when the lead holds Money and did not set it themselves; otherwise by another admin.
- **The gear wish list** (`js/org/wishes.js`, spec 341). `gwish:<id>` under the Equipment key (name, why, category,
  priority, wanted by, who asked, their department, its approval, state, the item bought); price, set aside and a day's
  hire in `gwmoney:<id>` (`MONEY_SPLIT.gwish`). Buying asks where `approve.more` has 'gear-buy'; "Bought it" refuses
  until approved (a request counts only when it is 'gear-buy' for that wish), then adds the item to Equipment with `purchased` and (with Money) `value` and `price`, which go to its
  money part as every item's do. Rent or buy: a year's hire of a matching item (rentals by name, and budget lines in a
  hire category that are not one of those rentals, `src` 'hire:<id>') across shoots that are not cancelled, against the price, with the days of hire that pay for it.
  Replacement: items older than billing:main `replaceYears` (5 by default) or retired.
- **The managers' cards** (`js/org/tb-cards.js`, spec 342), only on a device with Money: a quote from a shoot's budget
  (in the team's currency: a shoot budgeted in another one is priced through tb1's `inBase` and its exchange rate, and
  refused while there is none) (each planned line, and each hired person not already a line of it (`src` 'person:<id>', from Fill from booking), with the markup; a missing rate from the client's rate card; the tax is the
  client's real rate from the card, else the shoot's own region's sales tax (`budget.region`), else the team's region's,
  both from tb1's `docTax(db, b)`, else the team's own;
  the buffer is never added; the deposit asked for is words and `depositAsk` on the quote); shoots at 80% of their budget
  or over, judged as tb1 judges them (its `forecast`, actuals where known with the plan for the rest and the crew booked
  without a line, against its `budgeted`, the plan with its contingency), an overspend asking for approval once, from the device that wrote the change (its money part is waiting to be
  sent from there, or that device wrote the version held; its runs, from the shell and from each draw of the cards, go one at
  a time, and none asks once another request has been filed since it looked), and again once costs pass what was approved
  (`budget.overOk: { appr, upTo, salt }` in the booking's money part, `upTo` the forecast of its budget lines asked for (`cover`: without the crew booked
  with no line, whose cost each device works out from the Crew page and rate cards it sees, so every device with Money
  judges an approval alike); the request names no amount, only `want`: a hash of
  the shoot, `upTo` and `salt`, which every step signs, so only a request for this shoot's overspend counts and an amount
  raised after the decision asks again); department budgets in
  billing:main `deptBudgets` (amount, per month, quarter or year), spend = the department's people's approved or paid
  claims + gear bought from the wish list that they asked for + their share of tb1's `teamCost` by person (each member linked to a
  crew card, `people` keyed 'crew:<id>': their days and pay) + the pay and running costs typed in with the department's
  `dept` for someone not counted already (an amount with no exchange rate kept apart); alerts at
  `TB.warn` (80%) and over as the device's own notices (`tb:shoot:…`, `tb:dept:…`) for admins (every shoot and
  department) and a department's lead with Money (their department), never email (worked out by the shell after each
  change and sync on a device with Money, Team Budget open or not, as is a shoot's own request for its overspend); the week's card (new costs: shoots
  dated in the week and claims made in it; shoots over budget; the tax to set aside: tb1's `totals` tax and buffer, with the team's plan, seats and storage counted as the section
  counts them).
- **Currencies in the managers' cards.** A shoot's figures are shown in its own budget currency; the week's costs and a
  department's spend add a shoot's or a claim's amount in another currency through its exchange rate (tb1 `inBase`), and
  keep it apart by currency, never added in, while there is none, as the section does.
- Disclosed in org-privacy.html (`claims`, `gear-wishes`, `tb-managers`; spec 80). No server change: nothing new is
  stored there beyond records, and a freelancer's claims count in the `fown` rows they already have (at most 200), so
  §16.3 does not change.

### 15.18 Client share links (B5a, idea 18)

A read-only page of one booking for people outside the team (a client, an agency, a venue), with no Vdex account and
nothing to install. Sealed like the rest: the server keeps a sealed snapshot it cannot open, and the key is only in the
link's `#fragment`, which no browser sends to a server.

- **Who.** An admin, or a member with Bookings (`clinks.js` `mayMake`, the server's `mayShare`); never a freelancer or a
  guest. Money is offered, and accepted by the server, only from someone with Money (`money` must equal whether
  `parts` holds `'money'`, and `mayShare` checks the scopes of a maker still in the team again on every read). Crew pay rates, hires, budget
  lines and anything not ticked are never in a snapshot: `snapshotOf()` builds it from a list of fields, not by copying
  the booking and leaving things out.
- **What it shows.** The maker ticks parts (`CLINK.parts`): schedule and call times, location, crew (names, roles,
  calls), crew contacts (phone and email, only with crew), call sheet, deliverables, notes, files chosen from the
  booking's chat, money (quote and invoice amounts). Defaults are schedule and location.
- **The key.** `#<tid>.<cid>.<key>[.p]`: `cid` is 128 random bits (22 characters), `key` 256 (43). A passcode
  (`.p`, at least `CLINK.passMin` characters) is stretched with PBKDF2 (`CLINK.pbkdf`, 310,000 rounds, salted with the
  team and link) and joined to the key before HKDF, which gives the sealing key and a proof key. The page sends only
  `proof = HMAC(proofKey, 'proof|tid|cid')`; the server keeps `SHA-256` of it (`ph`) and compares in constant time
  (`same`). So the server cannot open the snapshot, and a guess at the passcode costs PBKDF2 on the guesser's side
  plus a request the server counts. A passcode link also has a holder's proof, `HMAC(HKDF(key alone, 'vdex-org client
  holder v1'), 'holder|tid|cid')` (sent as `X-Vdex-Holder`; the server keeps its hash, `kh`): it is checked first, and
  without it the answer is `not-found` with nothing counted. So someone who has only the address (from a proxy's or
  the server's log, or the list of links) cannot tell a passcode link from none, nor use up its tries to lock the
  client out; only someone who holds the key can (they were given the link), and the maker can then make a new one.
- **On the server (`cloudflare/org/clinks.mjs`, the team's object, table `clinks`).** Routes: `GET/POST
  /org/t/:t/clinks` (`{ do: 'make' | 'put' | 'revoke' }`), `PUT /org/t/:t/clinks/:cid/:i` (a chosen file, sealed under
  its own key and nonce listed inside the snapshot, streamed to the bucket under the team's prefix), and the public
  `GET /org/c/:t/:cid` and `/org/c/:t/:cid/:i`. A wrong proof answers `not-found`, the same as no link (no oracle); on a
  passcode link it also counts against the link's tries, from a holder of the key only (see the key above) (`CLINK.triesHour` 5, `triesDay` 20), after which even the
  right proof waits (`busy`). A requester whose proofs open nothing is stopped after `CLINK.missesHour` in an hour; each
  link is read at most `CLINK.getsHour` and `getsDay` times. Answers carry `no-store`, `nosniff`, `no-referrer`,
  `noindex`, `Cross-Origin-Resource-Policy: same-origin` and `frame-ancestors 'none'`; a file is always
  `application/octet-stream` with `attachment`. `views` is a count only. Caps: `CLINK.perTeam` (50) live links,
  `CLINK.trialTeam` (5) on a trial or unpaid team, `perBooking` (5), a snapshot `snapBytes` (512 KiB, in the text
  quota), `files` (10) of at most `fileBytes` (25 MiB) and `linkBytes` (100 MiB) a link (in the files quota, all
  their sizes held from when `make` or `put` names them, so uploads started at once cannot pass it),
  the device says both limits (files in all, the sealed snapshot's length) before it fetches or sends anything,
  `putsDay` (48) writings a link a day, expiry `days` (30) by default and `maxDays` (180) at most.
- **The page (`client.html`, `js/org/client-page.js`, `js/org/client.css`).** No manifest, no service worker, no
  install prompt; `<meta name="robots" content="noindex, nofollow">`, `referrer` `no-referrer`, and a CSP of
  `default-src 'none'` with only `'self'` scripts, styles and connections and `blob:` images; the stage adds
  `Referrer-Policy`, `X-Robots-Tag` and `Cross-Origin-Opener-Policy` headers (`tools/stage-site.mjs`). It reads the
  fragment, asks for the passcode when the link has one, opens the snapshot and draws it with `textContent` only.
  Images (JPEG, PNG, WebP, GIF, AVIF, by the type sealed inside the snapshot) are shown from `blob:` addresses; every
  other file, SVG included, is offered only as a download. Framed by another page, it hides itself. Errors say only
  that the link is not there, ran out or was revoked.
- **Keeping it.** The maker's own note of each link (`mk`: the key, the passcode, what was ticked, the files) is
  sealed to their devices (`sealFor`), so only they can write the link again (`put`: a new snapshot at the same address;
  files whose size changed go from the bucket and are sent again). "Keep up to date" (`kept()`, this device's
  storage `vdex-org-clinks:<tid>`) starts `watch()` from the shell while the team is open: every `CLINK.keepEvery`
  (10 minutes) and after a sync it compares the snapshot it would make with the one it made (`stale()`) and writes it
  again only if it differs, and only if this device's person may still make it (Money again for money).
- **Where they are listed.** The booking's page (team only: the shell's `logiHook('booking')`, a **Client links**
  button that loads `js/org/clinks-ui.js`) lists that booking's links and makes new ones, with a tick "I understand
  anyone with the link can see what it shows" before a link is made; the Team page's **Client links** card lists the
  team's live links (who made it, when, what it shows, when it ends, views) for admins; a member with Bookings sees
  only the links they made, there and in `GET clinks` (so no one else's link id, booking or views).
  The maker and admins revoke; the server deletes the row and its files at once.
- **When links end.** On expiry (swept on any list, read or write of links; there is no alarm of its own). While its
  maker is in the team, when they no longer hold Bookings (or Money, for a link with money): a role or pages changed,
  found on the next list or read (`mayShare`), as before.
- **A maker who goes (the owner's decision of 17 December 2026, changing B5a as built).** When the maker leaves or is
  removed, their links are not deleted: they stay open until they end, frozen, and the admins
  still see them (the Team page's card: "Made by <name>, no longer in the team", or "Made by someone no longer in the
  team" when no name is known, and a line that it is frozen) and can revoke them. A guest never holds a link (`mayShare`
  makes and keeps none for a guest, and `clinkDepart` drops any held by a role other than admin or member), so a guest's
  time ending keeps nothing. Frozen because the key is sealed only to the maker's devices (`mk`), which went with them: no one can
  write the link again (`put` and a file's upload are the maker's alone), so "keep it up to date" stops. A client
  given a link before someone left keeps the page they were promised, and the team keeps a way to end it. The server
  serves such a link on the strength of its having been made while the maker had the right: `servable()` asks
  `departed(st, mid)` (their member state in the log is `gone`) before `mayShare`, so the check on every
  read stays for a maker still in the team. Money links of a departed maker stay too: they were made, and checked on
  every read until then, while the maker held Money, and an admin can revoke one. What is kept is what was theirs to
  keep when they went: `clinkDepart(this, mid, st)` (team.mjs, on `remove`, `leave` and a guest's `lapse`, with the
  log's state from before the entry) deletes at once any of their links that their scopes then no longer allowed (a
  Bookings or Money taken away before anything listed or read them), so a page change followed at once by a removal
  cannot leave a link kept that the next read would have dropped. A file a kept link names but that had not arrived
  when they went can never come (only the maker sends one): `clinkDepart` names it with no size and gives what it held
  back to the team's storage, so the client page says that file could not be opened (review). A kept page shows the
  booking as it was when its maker left, the names and contact details in it included (a person who has since left, the
  maker among them), since nothing writes it again; the privacy notice says so. The departed maker still has the links'
  addresses (their own note, a clipboard, whatever they sent) and can still open them until they end, so the Remove and
  the Remove and hand over sheets say how many links the person made, that they stay open and that the person still has
  their addresses, with a "Revoke them too" choice (`departNote` in `js/org/clinks-ui.js`, loaded when the sheet opens,
  revoking each once the person is removed); the owner's guide says so too. A kept link still counts against the
  team's caps and quotas until it goes (§16.3); a member with Bookings sees only their own links, so when the
  per-booking or team cap is full they are told to revoke one of theirs or ask an admin to revoke one (frozen links of
  someone who left may be what fills it). When the team is deleted (`clinkForget(this)`, the
  files with the team's prefix). When its booking is deleted (its record's tombstone taken by `op_push`) or archived
  (`op_archive`): `clinkRoomGone()` deletes its links at once, and every sweep and read also drops a link whose room
  is no longer a live booking (`clinkRoomLive()`: the record there, not a tombstone, not archived), so a cancelled
  shoot's page never outlives it. A link is always of a booking the server holds: `make` refuses a room that is none
  (so the per-booking cap cannot be got round). While the team is read-only (unpaid, or over its seats) links are frozen: they can
  still be opened until they run out, and revoked, but none can be made or written again (`mayWrite`).
- **A project's link (B4a) is not built yet.** The brief offered "one booking, or one project". Only bookings are
  built: a link is tied on the server to one booking's room (its per-booking cap, and its deletion with the booking:
  `clinkRoomLive`), and its maker's device keeps it up to date by comparing one booking's snapshot. A project's link
  would show several bookings, each with its own room, deletion and changes, and the project's own records (§15.14),
  so it needs a room of the project's, a rule for when it goes (the project deleted, or a booking leaving it) and a
  snapshot of each booking with the same parts and the same rules for money and crew rates. Until then, a client of a
  project gets one link per booking; the owner's guide says so.
- **Older Vdex.** Nothing here is a record or a message: older builds never see a link, so none can refuse one. An
  admin's device on a build from before the decision above is sent `gone: true` with a departed maker's link and
  ignores it: it shows the link as an ordinary one, named after the maker (or "Someone who has left"), with Revoke and
  no frozen line; revoking it works the same.
- **Start-up.** Nothing is loaded until the button or card is used, or the device keeps a link up to date; the
  shell gains a few lines (team only), `js/pages/team.js` one slot; spec 50's and spec 134's budgets did not grow.
- Specs 350 (server), 351 (sealing), 352 (the page), 353 (screens); spec 80's map (`client-links`, `t-clinks`,
  `clinks-terms`); §16.3's cost and spec 139.

### 15.19 B5b: a chat for each shoot day, the unit (idea 12)

A booking that runs over more than one day (and each booking of a B4a project) has, beside its own chat, a chat for
each shoot day: the "unit" of that day. Everyone crewed on the day talks there; the booking's chat stays for the whole
shoot. Specs 360 (the rooms and the server), 361 (the days and their ids), 362 (freelancers' and guests' days), 363
(the screens) and 137 group `u` (the archive).

- **The room.** A day's room is the booking's room and the day's stable id: `b.<key>.d2` (`proto.js` `roomOfDay`,
  `dayOfRoom`, `DAY_ID`; `scopeOfRoom` gives it the Bookings scope). It is a booking room in every other way: sealed
  always with its own room key (`FLAGS.room`; `outbox.js` seals a day room keyed whatever `roomsReady` says, for only
  Vdex that knows day rooms writes there), its messages, photos and files go through the outbox and `files.js` as
  any (Make smaller included), it has its unread count and read mark, and the server checks who may read and post as
  for its booking's room. A device's room list (`T.rooms()`, chat.js `liveRooms`) counts a day's room with its
  booking's; the booking's row on the Bookings page adds its days' unread to its own.
- **The days and their ids** (`js/org/unit.js`). A booking's days are the dates from `date` to `endDate`. Each has an id
  that does not change as the dates move, kept in the booking itself as `unitDays` (`[{ id, date, gone?, crew? }]`,
  `shape.js`; at most `UNIT.rooms`, 60): absent, the days are `d1`, `d2`… in order. When the booking's dates change
  (`unit.onSave`, from the booking editor's Save through the shell's `booking-save` hook), the list is lined up: a day
  keeps its id where its date is still there; when the whole booking moves by the same number of days, each day keeps
  its place; dates left over take the ids left over in order, then new ids worked out from the date (`idOfDate`: `d100`
  to `d999`, never a place's `d1`–`d60`; an id in the list, a deleted day's too, is passed over), so two devices that
  each add a day while offline never give two dates one id, and give one date the same one; a day whose date went is kept as `gone` (its chat archived, read
  only), and comes back if its date does. A device that reads a booking whose list no longer matches its dates lines it
  up the same way before it shows it, so every device names the same rooms. A booking with days and no list (made
  before B5b, on an older Vdex, by a template or an import) has its list saved the first time its days are shown to
  an admin or a member who may change it (`unit-ui.js keepDays`), so a later change of its dates that skips the
  editor (an older Vdex, a calendar move) moves no room to another day. The server learns only room names.
- **Who is on a day.** A day may name its crew (`crew`: crew card ids, from **Who is on each day…** on the booking's
  page, for the admin and members with Bookings and Crew); a day that names nobody has the booking's whole crew.
- **Keys: the stricter choice.** A day's room key is worked out from the Bookings key and the room's name
  (`envelope.js roomKeyOf`), as a booking room's is, so it costs nothing to give one day's key without the others'.
  Admins and members with Bookings work out every day's key (they read the booking's chat, decision 6, and a day's is
  part of it). A freelancer is given, in the share of the booking (§13.7, `shares.js daysFor`), only the keys of the
  days that name their crew card (every day where the day names nobody, or the admin picked the booking for them by
  hand); a guest every day's, to read. The share's put tells the server which day rooms are theirs (`days`, kept in
  `dayshares`, `cloudflare/org/unit.mjs`), and it lets them into those alone (not-found for the others, as for a room not
  shared). Put on a day, a freelancer reads all of that day's chat from its start (the key opens it all, as a booking
  chat's does when the booking is shared). Taken off a day, the server lets them in no more at once, and the admin's
  device changes the Bookings key (`roomOwed`, as when a share is taken away), so nothing written after is sealed with a
  key they held. What they already read stays on their device, as with a booking's chat.
- **Who may post.** As in the booking's chat: the admins, members with Bookings, and freelancers in their own days;
  guests read and never post (`mayPost`).
- **The email summary** (`digest.mjs digestCounts`) counts a day room's messages and files as its booking's: for
  members with Bookings among the booking rooms, for a freelancer or guest by the share's day rows (`dayshares`).
- **Where it opens** (`js/org/unit-ui.js`, loaded when shown; `unit.css`). Under the booking's Chat button on its page
  (the shell's `booking` hook): **Each day's chat**, a button for each day ("Chat for Day 2, Tue 12 Jan") with its
  unread count (and "you were mentioned"), the days taken off the booking under a fold, and Who is on each day…; on
  the call sheet (one call, `window.logiHook('callsheet-days')`, that only a team's shell answers: spec 134's BASE
  for `js/callsheet.js` + 99 bytes); and on a freelancer's or guest's Shared with you card, only their days. A day's chat
  opens as the booking's does (chat.js `open`), titled with the day, with that day's call time, place and weather
  pinned at its top, read from the booking on this device (the day's own first schedule time, lines with no date
  being the first day's; the call sheet's general call on the first day and for a day with no time of its own; the
  venue, by id as the call sheet reads it; the call sheet's weather): never copied anywhere, and no message carries them. A day taken off the
  booking opens to read, with no composer and the reason said (`opts.shut`).
- **Moved and deleted days.** A room follows its day's id, not its date: moving the shoot moves the days' labels, never
  their chats. A deleted day's room keeps its messages, read only on every device, and goes with the booking when the
  booking is archived.
- **Archive (decision 11).** The server deletes a booking's day rooms with its chat (`op_archive`), and every change in a
  day room moves the booking room's change counter too, so a copy made before it is refused (rulings 7 and 9). The
  copy (`archive.js daysInto`) holds `days/<Day 2 date>.json` and the day's files under `files/days/`; a day's chat that
  is not whole (a message this device cannot check, one the team's keeping rule deleted, a file no message names) stops
  the booking as its own chat would, and after two runs a day apart is named, with the booking's, by the question that
  offers to archive without what is missing (`leftOut.days`; the day's file lists it under `leftOut`). Download
  everything names a day's chat by its booking and day.
  The request carries, signed, how many day rooms the copy holds (`days`): the server refuses a booking that has day
  rooms archived without it (`proto`, `why: 'days'`: an older Vdex's copy holds the booking's chat only, so its day
  chats are never deleted unseen) and one whose copy holds fewer than the server has (`conflict`, `why: 'moved'`).
- **Bounds and cost.** At most `UNIT.rooms` (60) day rooms a booking: the first message or upload of one more is
  refused (`forbidden`, `why: 'days'`). A share's days count against the team's day of writes when they change, and
  nothing when it is put again unchanged. §16.3 has the cost.
- **Older Vdex.** An older device's `scopeOfRoom` knows no day room, so it skips them in a sync, a live frame and an
  export, and shows nothing of them; `unitDays` in a booking is a field it lets through and keeps; the `days` of a share
  are a field its share reader ignores. An admin's device on an older Vdex puts a share without `days`: the server
  keeps the share's day rows, and the freelancer's or guest's device keeps the days it had (`shares.js pull`); this
  Vdex always says (`days: []` where none of a booking's days is theirs), so their device lets go only when told. A message in a day room is always sealed with the room key, which only this
  Vdex writes; no older device is asked to read one.
- Disclosed in org-privacy.html (`unit-days`; spec 80) and the owner's guide.

### 15.20 B5c: review copies of videos and smaller PDFs (ideas 26b and 26c, December 2026)

Two more parts of Make smaller (§9.6.1), on the sender's device only: nothing is processed on the server, which still
stores sealed chunks and fewer of them. Both are loaded only when used (`js/org/pdf.js`; `js/org/review.js` with
`js/org/mp4.js` and `js/org/webm.js`), written for Vdex with no library (about 32 KB; 14, 19 and 16 KB, unminified).

**PDFs (26c).** Below Original, `chat.js` runs a PDF (by its type or name, then its first bytes) through
`pdf.shrink(file, { level, signal, onProgress })` → `{ blob, why }` before it is sealed.
- *Reading* (`read()`, `get()`): `startxref`, then each cross-reference section back along `/Prev` (a classic table, a
  table with `/XRefStm`, or a cross-reference stream with PNG predictors 10–15); the newest entry for each object wins.
  Objects in object streams are read from them. Only FlateDecode is unpacked (with a limit: 64 MiB for an object or
  cross-reference stream). A stream whose `/Length` is wrong is found by its `endstream` and never changed.
- *Never rewritten* (`facts()`; the person's file goes byte for byte and `why` says so): an encrypted PDF (`/Encrypt`),
  a signed one (`/FT /Sig`, `/Type /Sig`, `/ByteRange` with `/Contents`, `/Perms`, `/SigFlags`: any rewrite breaks a
  signature), one with JavaScript or a form (XFA, or any field to fill in: `/FT`), one it cannot read, one that would not be smaller, and one whose
  rewrite does not read back with the same pages and pictures (and every changed picture a three-colour JPEG at its
  new size). The words are `pdf.WHY`; the chat toasts them after "Saved …".
- *What changes:* (1) pictures (`shrinkImages()`): a JPEG, or a picture stored deflated (PNG predictors read) or bare,
  8 bits, in DeviceRGB, DeviceGray or an ICC profile of three colours (kept as it is), over 32 KB, is drawn again
  within the level's edge (`PDF_LEVEL`: Standard 2,000 px, High 3,000) and written as a JPEG at the lowest quality
  that keeps the level's floor (`smaller.search()`, as a photo), only where that saves a tenth; its dictionary keeps
  every other key (/Interpolate, /Intent, /Metadata …) with the new /Width, /Height, /Filter and /Length; a grey
  picture becomes DeviceRGB (a browser writes JPEGs of three colours). Left byte for byte: CMYK and every other colour
  space, pictures with a mask and pictures used as one, stencils, /Decode arrays, JBIG2, JPX, CCITT. Where a picture
  sits on its page never changes (a PDF draws a picture into the box the page gives it). (2) Streams stored without
  packing are deflated (not XMP metadata, kept readable as PDF/A asks). Text, drawings and fonts are never changed.
- *Writing* (`rebuild()`): the original header, then every object in use in number order, copied byte for byte unless
  changed; objects in object streams stay there; old cross-reference streams are left out; one fresh cross-reference
  section (a classic table, or a cross-reference stream where objects are packed) and a trailer with /Root, /Info and
  /ID only. A linearised PDF comes out not linearised (its hint tables would be stale; readers then read it whole).
- Memory: a PDF is read whole (at most 200 MiB, a file's most); one picture is drawn at a time (at most 40 million
  pixels).

**Review copies of videos (26b).** A message with a video offers **Videos**: *Original video, as filmed* (the default)
or *Review copy, 1080p* (`smaller-ui.js reviewPick()`, only where `canReview()`: VideoEncoder, VideoDecoder,
VideoFrame and OffscreenCanvas). The original on the device is never changed; a copy goes instead of it only when
the person chose it (each item keeps its own `review`: a video over 200 MiB always, the others as chosen; with one
over 200 MiB beside smaller ones the choice stays open and its hint says it is for the others).
- `review.reviewCopy(file, { level, signal, onProgress })` → `{ blob, name, type, w, h, secs, sound }`. The file is
  read a window of at most 8 MiB at a time (`mp4.read()`: MP4/MOV, H.264, HEVC, VP9, AV1, AAC, Opus, the track's turn;
  not fragmented files; `webm.read()`: WebM/Matroska, VP8, VP9, AV1, H.264, Opus, Vorbis, AAC, laced blocks, segments
  and clusters of unknown size). Frames are decoded, drawn upright within the size (`sizeFor()`: Standard the longest
  edge at most 1,920 and the shortest at most 1,080, so never more than the 1080p the choice names, whatever the
  clip's shape; High the shortest edge at most 1,080, up to 4,096 long, and never smaller than Standard; the message's
  level, Original counting as Standard) and encoded again: H.264 in an MP4 (`Mp4Writer`) where the browser can, else VP9 or VP8 in a WebM
  (`WebmWriter`, with Cues). A key frame every 2 seconds. The rate: 5 Mbit/s (Standard) or 8 (High) for 1080p at 30
  frames, scaled by pixels and frames, and held within a team file of 200 MiB (`too-long` below 0.6 Mbit/s).
- Sound: copied as it is where the copy's container holds it (AAC into an MP4, Opus into either), else encoded again
  (AAC, else Opus at 48 kHz), else left out and the sender told (`sound: 'dropped'`).
- Bounded: the decoder and encoder queues are kept at a few frames (the page stays responsive: spec 374 measures it),
  each frame is closed as soon as it is drawn, and the writers keep what they write as Blobs of a few MiB. It stops on
  `signal` (Stop and discard), stops as soon as the copy outgrows the original or 200 MiB (`not-smaller`), and reads
  the finished file back (`checkCopy()`: its picture at the size made, every frame encoded in it, as long as the clip
  within half a second or 5 %); a copy that is not is never sent (`codec`: the original goes). Errors are `VideoError`s: `unsupported`, `container`, `codec`, `too-long`, `not-smaller`.
- In the chat (`chat.js reviewOf()`): the job's line says *Making a review copy of … · n%*. Where no copy can be made
  or it would not be smaller, the original goes and the sender is told why (`review.WHY`). A video over 200 MiB, which
  cannot go as filmed, is taken into a message only where this device can make a copy, and then only as one; if none
  can be made, nothing is sent and the sender is told.
- **The mark.** A copy's name says what it is: `A001_C002 (review copy, 1080p).mp4` (`reviewName()`; the shorter edge
  in the tag), and the chat shows *Review copy, 1080p* under it. No new key travels in the message, so an older Vdex
  opens it as any video (spec 193's rule; no `reads` level is needed), and a saved copy keeps its name.

**Privacy, terms, cost.** Nothing new is stored or sent: the server keeps sealed chunks (fewer), a file stays within
200 MiB, and names travel sealed. org-privacy.html, org-terms.html and spec 80's map are unchanged. §16.3 does not
change (no server work; storage per team can only fall).

**Tests.** 370 (the PDF reader and writer, checked by a reader of the spec's own and by poppler where present), 371
(pictures in PDFs), 372 (PDFs sent in chat), 373 (the MP4 and WebM readers and writers, checked by the browser's own
player), 374 (review copies against the browser's own playing of the original), 375 (review copies sent in chat). Test
videos are made at run time with the browser's encoders (`tests/org-video-clip.cjs`); no video or PDF is committed.

### 15.21 B5d: every device must use Vdex's lock (idea 11, its second half)

An admin can ask every device of the team to use Vdex's own lock (js/lock.js: a PIN, fingerprint, face or Windows
Hello, the vault, auto-lock). Single sign-on, the first half of idea 11, is a later batch. Specs 380 to 386.

- **The rule** (`js/org/proto.js` `LOCK`, `lockOf`, `lockRule`, `lockFeedsStop`, `lockProblems`, `lockShut`): `{ on, max, pin, bio, at, feeds? }`.
  `max` the longest wait before Vdex locks (`LOCK.max`: 0, 1, 5, 15 or 60 minutes; 5 by default; "only when Vdex is
  closed" never keeps to a rule), `pin` the shortest PIN (`LOCK.pin`: 4 to 12 digits, 6 by default), `bio` what else
  may unlock: `any` (fingerprint, face or Windows Hello as Vdex offers them), `bound` (only where the device ties Vdex's
  key to it: WebAuthn PRF, js/lock.js mode `prf`; a key kept on the device, mode `device`, does not keep to it) or
  `off` (the PIN only), `at` when it last became stricter (`lockAt`). Where a device has no biometrics the PIN alone
  keeps to any rule. `feeds` (owner's decision, spec 386): the admin's choice for people's calendar links while the
  rule is on, `LOCK.feeds` `keep` (the default) or `stop`; `lockOf` keeps it only when `stop`, so a rule that keeps
  them is byte for byte one written before the choice, and a rule an older device signed, with no `feeds`, keeps them.
  An older device cannot drop a stop: while the rule says stop the server holds every device to `LOCK_FEEDS_READS` (9),
  so a Vdex from before the choice is kept out, an admin's too, and never writes team:main (below).
  Anything else is no rule. It asks nothing of a device, so it never moves `at` (`lockAt` ignores it). While it says
  stop the server serves no calendar feed and deletes none (§15.16, "Stopped while the device lock is required"); the
  card says "Calendar links stop while it is on" with the rule, and each person's feed card says why. An admin sets it on the Team page's **Device lock** card (`js/org/devlock-admin.js`, fetched by
  `team.js` `lockSlot` when the page opens) through `t.admin.deviceLock()`; it is written signed in `team:main` (`lock`;
  `shape.js` checks it) and named again in the admin's push item (`outbox.js` `lockItem`), so the server keeps it (kv
  `lock`) and tells every device in each sync (`lock`): a guest or a freelancer holds no team key and could not read it
  otherwise. A device keeps the last rule it heard (`vdex-org-lock`, not secret) so a team opened offline is held to it.
- **An older Vdex is kept out** (`cloudflare/org/team.mjs` `lockGate`, spec 380). Every request of a current Vdex says
  what it reads (`X-Org-Reads`, `api.js`; a live socket's ticket carries it as `rd`). While a rule is on, `device()`
  refuses a request without `LOCK_READS` (8) or more with `proto` (`why: 'lock'`), which every Vdex with teams already
  words as out of date, and a socket of such a Vdex is closed when the rule is turned on. While the rule also stops
  calendar links the level is `LOCK_FEEDS_READS` (9; `lockMin`, the `min` the refusal names), and sockets below it are
  closed when an admin chooses stop: a Vdex from before that choice would write the rule without it. This is the minimum-version
  mechanism of approvals (§15.15, `floor`), but for reading too: an older Vdex does not know the rule, so it must not
  hold the team's data. An admin's own older device is kept out too, until it is updated.
- **A device that does not keep to it** (`js/org/devlock.js`, loaded by the shell only while there is a rule; spec 383).
  At the team's open, each sync, each change and each change of the lock, `look()` compares the rule with
  `lock.config()`. Missing something, the device is told at once (a sheet with the rule in words and the fix on the
  spot: set a PIN, a longer one, lock sooner, turn biometrics off) and keeps the team for a day of grace
  (`LOCK.graceMs`, 24 hours from `at`). After that the team is closed on it: the shell does not show it (`go()` refuses,
  `follow()` returns to the person's own Vdex) and a sheet says why with the same fix; once it keeps to the rule the
  team opens again. **Closed means nothing flows** (review): while closed, the device's live socket is closed, its
  pulls do nothing (`sync.js`, `x.shut`) and its outbox is held (`space.js` `shutCheck`, as at the app's own lock), so
  no new record, message or key of the team reaches a device that does not keep to the rule (one with no PIN keeps the
  team's copy under a stand-in key, and one locking "only when closed" keeps keys in memory). It asks only the rule
  (GET keep, which says `lock` too: nothing of the team's data), every hour and when the person tries the switch; when
  the rule no longer closes it (turned off, made looser, or new with a day of its own) the connection is made again and
  the usual pull brings what it missed. A signed rule the server does not hold yet (the admin's own change, unsent)
  closes nothing, or it would never be sent. The closed sheet, once put aside, is opened again only by the switch or
  a new rule, not by each pull, so the person's own Vdex is theirs to use (spec 385). **Why a day:** someone mid-shoot when the admin turns it on is not shut out of the call sheet; a
  day is short enough that the rule means something, and the fix is one screen. A device that joins after the grace
  has none. A rule made less strict keeps its `at`; one made stricter starts a new day. **The day runs from the server's
  clock** (review): the server stamps its own `at` when it first keeps a stricter rule (`op_push`, `lockAt` against the
  rule it held) and says that one in each sync; a device goes by the later of it and the `at` the admin's device signed.
  So a rule set offline (on a plane, sent a day later) or on an admin's clock that runs behind still gives every device
  its whole day. Each device then counts against its own clock, which on a phone or computer kept by the network is
  right to a few seconds. While in such a team, Settings
  → Security refuses a change the rule does not allow (a longer wait, a shorter PIN, biometrics it does not allow,
  removing the PIN) with a sentence (`logiHook('lock-set')`, answered by the shell), and says the team's rule
  (`logiHook('lock-note')`). A change made outside Settings closes the team at once (no new grace).
- **Each device's word** (`devlock-admin.js` `report`, `statusIn`; spec 384). An admin's or a member's device writes how
  its lock stands into its own `dev:` record (`lock: { box }`): on, the wait, whether the PIN is long enough, what
  unlocks it besides the PIN (`off`, `bound`, `kept`), whether that keeps to the rule and which rule (`at`). Never the
  PIN and nothing secret. It is sealed (`keys.js` `sealFor`, a box for each device, at most `LOCK.boxes`, as a person's
  days are in avail.js) for every admin's device and the person's own devices, so the rest of the team and the server
  cannot read it. It is written only when it changed or who may read it changed, kept through a rename (`my.label`),
  and taken back when the rule is off. The admin's card lists each device's word, older words marked as against an
  earlier rule, devices with no word ("on an older Vdex, or not opened since the rule") and **Remove this device**
  (members.js `removeDevice`, the path that was there).
- **A freelancer's or a guest's word** (owner's decision after B5d; `cloudflare/org/lockword.mjs`, `devlock-admin.js`
  `reportOutside`, `outsideWords`; spec 386). They hold no team key and write no record, so while a rule is on their
  device gives the same word, sealed the same way (a box for each admin's device and each of their own, `sealFor`, as
  client links seal to the maker's devices), to the server: POST /t/:t/lockword `{ box }`. The server cannot open it and
  keeps it against the device and its member (table `lockword`: did, mid, the boxes, when, the day's count). Its checks:
  only a freelancer's or guest's device writes there (a member's or admin's is `forbidden`: theirs is in its `dev:`
  record), only its own device's word (the row is the asking device's), sealed only for devices the log names as an
  admin's or that person's, at most `LOCK.boxes` boxes of at most `LOCK.wordChars` (1,024) characters, and at most
  `LOCK.wordsDay` (24) words a person a day, all their devices together (`busy-day`, why `lockword`); `{ box: null }`
  takes it back and is never refused. What the boxes hold is counted in the team's text quota (`addUsage` as it writes,
  given back as a word goes). GET gives an admin's device every word with only its own box, the person's
  devices their own with who each is sealed for (so a device writes only when its status or its readers change; what
  it last gave is kept in memory, `lockWord`, forgotten while the person is a member, since the server lets the word go
  then, and asked of the server again at least once an hour for a change the device did not see happen; a new rule
  changes the status itself), anyone else none (with no rule there is none to give: they
  went when it was turned off). Told `busy-day` or `busy`, the device sends nothing more until the `retry` the server
  gave (`lockWordUntil`): a refused request still counts against the team's day. A word goes with its device
  (`dropDevice`: a device removed, its person leaving, removed, or a guest's lapse), when a guest's time is over even
  before any device has written the lapse (GET lets it go then, as feeds.mjs does a past-end guest's feed), when its
  person is made a member or an admin, every word when the rule is turned off, and with the team (`destroy`). The table
  is made only by the route itself, never inside the transaction of a log entry or a push that takes words away (a
  rollback would undo it). A device the rule has closed gives none (nothing goes from it). The admin's card asks for
  these words when it opens, then at most every 15 seconds however often the team pulls, only while the team has a
  freelancer or a guest; when it could not ask, it says so for those devices instead of "no word yet".
  **Against the server** (§3): unlike a member's word, which sits inside a `dev:` record signed under the team's key,
  this one is a box the server stores, and a box anyone can seal for an admin's public key. So the device signs its word
  inside the box (`SIGN.lockword`, over the status with its device, the team and `at`, by the device's key the log
  holds), and the admin's device shows it only when that signature holds (`signedWord`): the server cannot make a word
  up or pass one device's off as another's. It could still serve an older word of the same device again; a device that
  has seen a newer one keeps the newer (`at`, in memory), and one that has not shows the older, marked against an
  earlier rule if it was. The server can also withhold a word: the card then shows "no word yet", never "keeps to the
  rule".
- **What the vault covers of a team** (spec 382). The team's copy (IndexedDB `logi-team`: records, log, messages,
  files, the outbox, and the device's own keys in `meta.device`) is sealed value by value at all times under
  `lock.orgKey()`, made from the lock's data key (js/org/idb.js); a device with no PIN uses a stand-in key kept in the
  database itself, which protects nothing at rest, and everything is sealed again under `orgKey()` at the first open
  with a PIN: under a rule that is soon. What a team keeps in the browser's storage outside it is not secret (the
  space mark, the server's status, the section, the ids of drafts waiting for a number, the rule) except the secret
  of the person's calendar feed address (`vdex-org-feed:<team>`), which was in plain: B5d adds it to what the vault
  seals while Vdex is locked, in the background or closed. Not covered: while Vdex is locked but open, the keys stay
  in memory (as the person's own data key does), and a biometric key kept on the device (mode `device`) unlocks
  without the PIN, which is why `bound` exists.
- **What it is not.** The server cannot see a device's lock. The rule is kept by every device that runs a current
  Vdex; a changed copy of the app can ignore it and write any word it likes. The admin's card and the privacy notice
  say so. Disclosed in org-privacy.html (`t-lock`, `device-lock`; spec 80) and docs/organisations.md. Start-up: js/lock.js
  grew by about 400 bytes (the two hooks; spec 133's lock.js budget says so); the shell's part is in `shell.js`, the rest
  loads with `import()`. Cost: §16.3, "What B5d adds".

### 15.22 B6: Frame.io links on a booking (Enterprise)

A booking keeps links to its reviews on Frame.io (specs 460 to 462). They are only links to tap: neither the app nor the
server fetches one (no preview, no icon), and Vdex sends Frame.io nothing.

- **The data.** `frameio` on the booking: at most 10 rows of `{ id, label, url }` (`js/org/frameio.js` `FRAMEIO`: a label
  of 80 characters, an address of 2,000). It is in the booking's core record under the Bookings key, never in its money
  part, so the server cannot see it. Rows have ids, so two devices' changes merge row by row (§8.6). Two lists that
  together pass ten make a record the shape refuses: that edit goes to Not saved on the device that made it.
- **What counts as an address** (`ok()`, one check for the record's shape, the sheet and every place that draws a link):
  `https:` only, the host `f.io`, `frame.io` or a name under `frame.io` as the browser reads it, no user name, password or
  port, no space or backslash. It is kept as given; the sheet only takes spaces off its ends and puts `https://` before an
  address with no scheme.
- **On screen** (`js/org/frameio-ui.js` + `frameio.css`, fetched by `import()`): in the Delivery part of the booking's
  page, each an `<a>` with `target="_blank"` and `rel="noopener noreferrer"`, by its label or "Frame.io review". Whoever may
  change the booking (the admins, members with Bookings, while the team takes changes) gets **Add / Change Frame.io links**
  while the team is on Enterprise, its 30 days' grace included (§12.11). After it the links open and cannot be changed, and
  the page says why; on a team without Enterprise a booking with none shows nothing. The app alone holds this, since the
  server cannot see the field: a changed copy of the app could write links all the same, into the team's own data.
- **Where they go.** Into a freelancer's or guest's share of the booking (`SHARE_FIELDS`, §13.7; on their Shared with you
  card, checked again before they are drawn). Not into calendar feeds, client links, Share with crew or templates, each of
  which picks its fields by name.
- **A form or a sheet open meanwhile.** The booking's own form is filled once, as it opens, and writes every field, those it
  does not show too. In a team its Save therefore puts what was changed in it on top of the booking as it is then
  (`js/org/form-merge.js`, §8.6), so links, deliverables or anything else changed elsewhere meanwhile stand. The links'
  sheet does the same with its rows. Where both sides changed the same box or link, the one saved here stands and the
  other is noted under Changes that met.
- **Older Vdex.** An older build lets the field through and keeps it, also when it saves the booking from its own form
  while it is offline and the links change elsewhere (spec 462), and shows nothing. No `*_READS` level rises. Two limits
  while such a build is in use. Its form, open online as a change of the links arrives, saves the links as they were when
  the form opened (as it does every field the form does not show). And an admin's device on it puts shares without the
  links: a freelancer's or guest's device keeps the ones it holds, but one that starts anew shows none until an updated
  admin's device next starts and puts the share again.

### 15.23 A person's favourites on all their devices (the owner's choice, 30 December 2026)

`js/favs.js` is the bar; `js/org/favs-sync.js` (fetched only where a list is or was kept) carries a team's list between
the person's own devices. No rule in `proto.js` and no server code changed.

- **On the device.** `logi-team-favs`: the ids in the list, in order; no key, and nothing is fetched at a start.
  `logi-team-favs-at`: `{ v, tid, m }`, where `m` is `{ id: [when, place, 1 | 0] }`; 0 is taken out. An id only the first
  key has is taken in with the time 1, so it never beats what another device did. Both go when the team leaves the device.
- **In the team.** `dev:<did>` `favs: { box: { <device id>: sealed } }`: `m`, with the team, member and device it is
  from, padded to a multiple of 2,048 bytes and sealed (`keys.js` `sealFor`) for each of the **person's own** devices and
  nobody else's, at most 40. The record is signed by its device, which alone may write it, and the activity log leaves
  `dev:` out. `my.label()`, `my.lockReport()` and `my.favs()` each keep what the others wrote.
- **Merging.** Item by item: the later time wins, a tie by the text, alike on every device. An id a device does not know
  stays in. At most 200 are kept.
- **Writing.** Three seconds after the last tap, and only when no record of the person's current devices holds all this
  device knows for all of them. So a change is one write; a device that joins costs one more, and two devices changed
  apart about one more each. Nothing is written while the team is read-only, locked or closed on this device; the list on
  the device changes all the same and goes later. A page is not drawn again for such a record.
- **Who.** Admins and members. A freelancer's and a guest's device may not write a `dev:` record, so theirs stays on the
  device, which the sheet says.
- **Limits.** Nobody can bring back the list of someone who loses their only device. A new device has none until another of
  theirs has opened the team since it joined. A teammate's device can see that a record has boxes, for how many devices
  and when it was last written.
- **Older Vdex.** 1.8.3 lets the field through and shows nothing; it leaves the field out of its own device's record
  only. A page of an older build has no `my.favs`: its list stays on the device until it is updated.
- **Their own Vdex.** `js/store.js` `favs`: `{ id, pos, updatedAt }`, merged, marked as deleted, restored and stamped as
  every other list is. A device on 1.8.3 leaves it out of the cloud copy it writes, and the next updated device puts it
  back; until every device is updated, each of the two builds uploads at its syncs.

## 16. Quotas and the cost model (decisions 13 and 15)

### 16.1 Quotas

| | Trial, and unpaid | Paid |
|---|---|---|
| Files (photos and files in chats) | 500 MiB | 25 GiB, plus 2 GiB for each extra seat |
| Text (records, messages, the log) | 50 MiB | 500 MiB |
| One file | 200 MiB | 200 MiB |
| Devices per person | 5 | 5 |
| Requests a day | 5,000 | 100,000 (read-only: 1,000) |
| Pushed records a day (`writesPerRequest`, `writeBytesPerRequest`) | 10,000 items, about 312 MiB | 200,000 items, about 6.1 GiB |
| An admin's syncs and log reads past the day (`adminReadsDay`) | 2,000 | 2,000 |
| Keys changed a day that are not due (`rotatesPerDay`) | 60 | 60 |
| Buy tickets a day (`buyTicketsDay`) | 20 | 20 |
| A live-chat socket's frames (`socketFramesBurst`, `socketFramesPerSecond`) | 60, then 1 a second | 60, then 1 a second |

How the day is counted, and what an admin's device is never refused for it (`DAY_FREE_OPS`, `BILL_FREE_HOOKS`, the
Meter told at most the team's own day), is §10.8's row "A team": so a team that has used its day can still be put
right, deleted, or paid for. An admin's syncs and log reads past the day have their own allowance (`adminReadsDay`),
and the other limits in the table above are §10.8's too.

At 80% of a quota the admin sees a line under the Usage meters on the Team page; at 100% uploads (or text writes) are
refused with words that say what to do: archive old bookings, delete files, or add seats ("add seats" only where
`sell()` is true).

### 16.2 Before the first team pays: Workers Paid from the beta on, and nothing beyond it

**The server does not fit Workers Free.** This was decided from measurements and from Cloudflare's own limits.

Measured by track S1, inside workerd (spec 132):

| What | Processor time |
|---|---|
| 20 log entries through `reduce()` | 5 to 6 ms |
| 50 wraps through `checkWrap()` | 8 to 9 ms |
| A full batch (20 entries with 50 wraps) | 13 to 15 ms |
| 500 wraps (a new recovery key in an old team) | 54 to 85 ms (0.11 to 0.17 ms a wrap) |

Whole requests on one machine, client and transfer included: a push of 50 records of 32 KiB, 67 ms; of 8 records of
1 MiB, 321 ms; a 4 MiB sync page, 231 ms. Most of that is base64 and JSON.

Cloudflare's limits (its documentation, read 2 December 2026):

- **Workers Free: 10 ms of processor time an invocation**, and a Durable Object has the same limit as any Worker (the
  30 seconds in the Durable Objects table is the Paid default).
- Durable Objects on Free: SQLite only; a day's allowance of 100,000 requests, 100,000 rows written, 5 million rows
  read and 13,000 GB-s; 5 GB stored in all. Over one of them, operations of that kind fail until 00:00 UTC. Incoming
  WebSocket messages count 20 to 1.
- R2 free: 10 GB-months, 1 million class A and 10 million class B operations a month, no charge for egress.
- **Workers Paid: 5 USD a month for the account**, including 10 million requests, 30 million ms of processor time,
  1 million Durable Object requests, 400,000 GB-s, 25 billion rows read, 50 million rows written and 5 GB-months.

A full batch of entries and wraps is over 10 ms, and large pushes and sync pages are far over. So **the account moves
to Workers Paid at stage B, the owner's own beta, not at the first payment** (this changes decision 15; §24). That is
**5 USD a month from the beta on**, the one cost before the first team pays, and the first paying team covers it many
times over. Resend stays on its free plan.

Beyond those 5 USD, nothing is paid before the first team pays. What keeps that true, whatever anyone does, is
`ORG_PLAN=free`: the brakes on every unpaid team together, and the two extra trial limits.

| Allowance | What bounds unpaid teams inside it |
|---|---|
| Workers Paid's included requests (10 million a month; 1 million Durable Object requests) | All unpaid teams together get 60,000 organisation requests a day, then `busy-day`. Static files are not counted by Cloudflare. At the brake for a whole month this is about 0.8 million object requests over what is included: about 0.12 USD |
| Durable Object storage: 5 GB-months included | The text brake: all unpaid teams together hold at most 3 GiB of text (`quota-free`) |
| R2: 10 GB-months free, shared with `vdex-downloads` | The files brake: all unpaid teams together hold at most 8 GiB of files (`quota-free`: "Photos and files are paused for trial teams just now. Text still works.") |
| Rows written: 50 million a month included | A changed record writes about 2 rows (a new one about 3), a message 8, a log append 5 or more: far inside. A push is written once (X1); S2 and D2 batch what they can (§22.5), and it is measured in the review at the end |
| Resend: 100 emails a day | Organisation email is capped at 30 a day, beside the licence's 60 |
| KV | The organisation code writes none of its own |

- An ended trial keeps its data for six months (decisions 3 and 21), so "10 trials at once" does not bound storage by
  itself. The bound is: at most 20 trial starts in any 30 days while `ORG_PLAN` is `free` (`ORG_TRIALS_PER_30_DAYS`;
  decision 8's own limits are one per address and 10 at once), so at most about 130 unpaid teams exist at once (10
  running, 120 ended and waiting), **and the brakes, which hold whatever the count** (DOC-3).
- If a brake is ever reached, the owner sees it in the owner's tool (the Meter's totals) and can end trials early or
  lift the brakes. It cannot cost more than pennies first.
- **`ORG_PLAN`** stays `free` through the beta and the launch. The owner sets `ORG_PLAN=paid` when the first team has
  paid: that lifts the brakes and the two extra trial limits. Workers Paid is there already by then.

### 16.3 After the first team pays

Fixed, for the whole account, paid from the licence: **Workers Paid, 5 USD a month (60 USD a year)**, running since
the beta (stage B, §22.4); the owner now sets `ORG_PLAN=paid`. **Resend Pro, 20 USD a month**, only when organisation and licence emails
together pass 100 a day or 3,000 a month; the owner then raises `ORG_EMAILS_PER_DAY`.

What each team adds to the account's bill, **a month**, with the limits of §10.8 and §16.1 as they are now
(recalculated 24 December 2026, after the rows written most often were made to change in place, from rows counted on the
test server and Cloudflare's prices as published that day). The prices for Workers Paid, each from Cloudflare's own page,
all read on 24 December 2026:

| What | Price past what the account includes | Page (developers.cloudflare.com) |
|---|---|---|
| Worker requests; processor time | 0.30 USD a million past 10 million; 0.02 USD a million ms past 30 million | /workers/platform/pricing/ |
| Object requests, a socket's incoming frames counted 20 to 1; duration | 0.15 USD a million past 1 million; 12.50 USD a million GB-s past 400,000 | /durable-objects/platform/pricing/ |
| Rows read; rows written (an index row, a deleted row and each alarm set count too); object storage | 0.001 USD a million past 25 billion; 1 USD a million past 50 million; 0.20 USD a GB-month past 5 | /durable-objects/platform/pricing/ |
| R2 storage | **0.0185 USD a GB-month** past 10, for an account that subscribed before 1 January 2027 from 15 March 2027 (0.015 until then), for a new one from 1 January | /r2/pricing/ |
| R2 operations | class A 4.50 USD a million past 1 million; class B 0.36 USD a million past 10 million; deleting is free | /r2/pricing/ |
| Workers Logs, by size since 1 December 2026, no longer by event | 0.25 USD a GB taken in past 50, and 0.10 USD a GB-month kept past 10 (kept 7 days: about 0.27 USD a GB in all) | /observability/pricing/ |

**Idle time is not billed.** An object that waits with nothing to do and could hibernate costs no duration, also in the
seconds before it does, and its open sockets cost nothing meanwhile (/durable-objects/platform/pricing/, "Compute
billing"). The team's object takes its sockets through the hibernation API and answers pings without waking, so only the
moments it works count.

**Rows written**, counted on the test server (spec 139-org-cost holds the first four as the most they may be):

| What | Rows written |
|---|---|
| A message | 8 (it was 11) |
| A deletion | 5, and one for each member who had counted the message and not yet read it (7 and those) |
| 50 changed records in one push | 104 (156) |
| A read mark that moves | 2 a room, 3 the first time in that room (4) |

The figures below are one team's share once a thousand teams have used what the account includes, with R2 at 0.0185; the
first teams fit inside it. About 180 usual teams fit inside the rows written that are included (about 130 before). Two
things in them are assumed, not measured: how much a team does, and that a log event is 2 KB (at 5 KB the usual team is
about 0.17 more, a team at its caps about 6 more). To be checked in the account's own figures during the beta.

| A team | What it does in the model | USD a month | Most of it |
|---|---|---|---|
| Usual | 11 people, 3,000 requests a day (most of them syncs of about 1,000 rows: records, and four small rows for each of about 30 rooms), 18,000 messages, 5 GB of files, sockets open in working hours | about 0.50 (about 6 a year) | rows written (0.22), logs, R2 |
| Paid, at its caps as a team would use them | 100,000 requests and 2,000 admin reads a day; the day's writes used up (200,000 items, about 2 rows each); 40,000 messages; 20,000 read marks; syncs of 200 rooms; 500 MiB of text, 25 GiB of files | about 39, against about 83 it pays | rows written (about 28), logs, rows read, R2 operations |
| Paid, worst case its admin can make (10 seats) | as above, but a third of the day's requests messages, a third deleting them before anybody reads them, a third read marks that pass them one at a time for every member | about 69, against about 83 it pays | rows written (about 59) |
| Heavy, worst case a paying admin can make: reads | 210 seats (1,050 devices); 425 GiB of files churned; 2,000 rooms of 1,000 messages that nobody marks read; every request of the day a sync (about 14,800 rows each: the kept counts are read, not counted again); every member's counts made afresh once a month; the object never idle | about 95, against about 1,750 it pays | rows read (about 46), rows written (about 15), R2 operations (about 14) |
| Heavy, worst case a paying admin can make: writes | as above, but a third of the day's requests messages, a third deleting them before anybody reads them, a third read marks that pass them one at a time for every member | about 761, against about 1,750 it pays | rows written (about 724) |
| Unpaid, started by an outsider | trial limits for its 14 days: 10 people, 50 sockets, every read mark it may send over them, a week of messages and a week of syncs | about 1.30 for its life (about 3 if the object were never idle) | rows written (about 1) |

Each message costs each member at most 3 rows: 1 when it is deleted while it is counted and not yet read, and 2 when the
mark then passes it (a mark moves over a deleted message too; one deleted after the mark writes nothing there). The two
worst cases count these 3, and 1 more for every 4 messages, when a sync keeps the count again. By the same sums, with the
rows as they were written before and the prices of today, the ten-seat worst case came to about 100, more than the 83 such
a team pays; it is about 69 now.

**The additions below** were each worked out on the date they give, on the table and the prices as they then were (usual
about 0.75, paid at its caps about 40, paid worst about 65, heavy about 105 and 756, an unpaid team about 2.50). What
each adds stands, as the most it can be: rows changed in place only lower it, and R2 storage has been put right where it is
named. The totals they give are from that table and not made again: with today's the two worst cases for writes are about 3
and 5 higher, the others lower. The largest single addition for a ten-seat team (8.41, the shoot days' chats) on top of
the worst case above is about 77, against about 83 it pays, before the payment fees below. All of them added up would be
about 97, more than it pays; most of them share the same day's requests and writes, so they cannot all happen at once.

What B1's ideas add to these rows (recalculated 10 December 2026 with the same prices; one team among a thousand):

- **Keeping (idea 25, §14.5)**, for a team whose admin chose to keep less: one alarm a day, scans of the messages and
  files the team holds by time (no index on `at`, so no write is added to every message), and each message deleted
  once with its room's unread rows below the cut: usual +0.05 (about 0.80); paid at its caps +2.50 (about 42, against
  about 83 it pays); paid worst +2.10 (about 67, against about 83); heavy worst +13 for reads (about 118) and +15 for
  writes (about 770), against about 1,750 it pays. A team that keeps everything adds nothing.
- **Extra storage (idea 24, §12.10)**: R2 at 0.0185 USD a GB-month from 15 March 2027, so each 50 GiB bought costs about 1 a
  month (about 12 a year, against 50 it pays), and a team at the most, 2,000 GiB, about 40 a month (about 480 a year,
  against at least 4,000 a year it pays for that much); with Stripe's fees (about 10%) every size is paid for several
  times over. The admin's look at what takes the room reads each record, message and file row once (the heavy
  team's 2 million messages: 2 million rows, about 0.002 USD), and counts against the team's day.
- **The email summary (idea 19, §10.9.1)**, every member daily: three scans by time for each member a day (no index on
  `at`, so no write is added to every message) and one queued email: usual +0.07 (about 0.81); paid at its caps +0.17
  (about 40, against about 83 it pays); heavy worst +14 for reads (about 119) and +14 for writes (about 770), against
  about 1,750 it pays. With keeping as well, the heavy worst is about 785, against about 1,750 it pays. The emails
  themselves are Resend's: at most `ORG_DIGESTS_PER_DAY` a day for the whole service, which the owner sets with the
  Resend plan in mind (none until set).

What B5c adds (16 December 2026): nothing on the server. Review copies of videos and smaller PDFs are made on the
sender's device (§15.20); the server stores fewer sealed bytes, a file stays within 200 MiB, and the requests are the
same, so every figure above stands.

What B2's roles add (recalculated 10 December 2026 with the same prices; one team among a thousand):

- **Shared bookings (idea 4, §13.7)**: each a counted request within the team's day, each sealed booking within the
  text quota, so no cap grows. A freelancer's or guest's sync asks once more for what is new for them (their own rows
  only, at most about 400, against up to 12,800 of a sync); the admin's device lists every share once a session, and
  the server answers that list at most once a minute for the whole team (`sharesAllEvery`: 210 seats with 200 shares
  each is 42,000 rows); a changed booking is one row. Usual +0.01 (about 0.75); paid at its caps +0.16 (about 40,
  against about 83 it pays); heavy worst +1.90 for reads (about 107, against about 1,750 it pays). A guest's end is one
  log entry, and so is each extension (asked of the admin on their device: no request, alarm or email of its own). Remove and hand over (§11.8) adds nothing: it is the writes and entries a team already makes.

- **Booking chats for freelancers and guests (the owner's decision of 10 December, §9.1, §13.7)**: a freelancer's or
  guest's request asks the server once which rooms are shared with them (an index on the room: their own shares' rows,
  at most `sharesPerMember`, 200); a booking's message asks once who it is shared with, for its live frames (a few rows);
  the digest counts their shared rooms in the same query. Their reading and posting are a member's, within the same
  day and quarter, and a freelancer takes a seat (guests at most `guestsFree`). Earlier messages are sealed again once
  each (one row read and written, 50 a request, the room's counter one row), and an admin's device asks a shared room
  only when its last number or change counter moved (a sync lists each room's counter: one more row a room, joined),
  and then reads only the messages not yet sealed with the room's key (an index of those alone) and the writers of what
  came since (the new rows). A share taken away changes the Bookings key: one log entry and a wrap for
  every holder, within `rotatesPerDay` (60), and every share that carries keys is put again (at most 200 a freelancer or
  guest, each a row and a share of a counted request). Usual +0.01 (about 0.75, a few keys changed a month); paid at
  its caps +0.30 (about 40, against about 83 it pays, a key changed every working hour with 10 freelancers on 50
  bookings each); paid worst +3.60 (about 44, against about 83 it pays: 60 keys changed a day, each putting 2,000
  shares again); heavy worst +3.60 for writes (about 765, against about 1,750 it pays).

- **Departments (idea 8, §15.6)**: no route or table of their own (one check, `mayRoom`); each department's chat is a team-scope room,
  so a sync reads its few rows like any room's: usual +0.00 with 10 departments (about 0.74); paid at its caps +0.34
  with 50 (about 40, against about 83 it pays). The heavy worst cases already count 2,000 rooms: unchanged.

What B2's activity log adds (recalculated 10 December 2026 with the same prices; one team among a thousand):

- **The activity log (idea 9, §10.14)**: no request of its own; an entry rides in the body of the push, message,
  archive or keeping change it records (a push that took an item, a message that adds or takes files). Each is three
  rows written (the entry, its sequence, the totals); once the team holds its cap of 20,000 entries or 32 MiB, the
  oldest goes with each new one (up to 100 rows read, two more written). An admin's read of it is one of the day's
  admin reads (`adminReadsDay`), at most 201 entries and 60 key boxes; the alarm deletes what is past the team's keeping
  once a day. Storage at most 32 MiB a team. Usual +0.07 (about 0.81, 600 entries a day); paid at its caps +0.79
  (about 41, against about 83 it pays); paid worst, every message with files +5.80 (about 71, against about 83 it
  pays); heavy worst +0.63 for reads (about 105) and +5.80 for writes (about 761, against about 1,750 it pays); an
  unpaid trial about 2.90 for its life.

What B3b adds (recalculated 11 December 2026 with the same prices; one team among a thousand):

- **Double-booking warnings (idea 14, §15.10)**: worked out on the device; no request, row or route. +0.00.
- **The maintenance and damage log (idea 15, §15.11)**: no route or table of its own. An entry's cost is a record of
  its own (`gmoney:`), so an entry with a cost is one more record in a push (3 rows written, one item of the day's
  write budget) and one more changed record for the syncs after it; a damage photo is a chat file and message. Usual
  +0.00 with 20 entries with costs a day (about 0.74); paid at its caps and heavy worst unchanged, because the day's
  write budget and a sync's 800 records are already their caps (paid about 40, against about 83 it pays; heavy worst
  for reads about 105, and for writes about 761, against about 1,750).

What B3c's reports add (recalculated 11 December 2026 with the same prices): nothing. **The insurance and asset report
and the utilisation report (ideas 22 and 6, §15.12)** are worked out on the device from records it already holds: no
route, request, row, alarm or email of their own; linking an item or a kit to a policy is an ordinary push of that
record. Every figure above is unchanged (+0.00).

What B4a's projects and templates add (recalculated 12 December 2026 with the same prices): nothing. **Projects and
shared templates (ideas 5 and 13, §15.14)** are records of the team like any other (`project:`, `ttpl:`, `tmoney:`),
sent in ordinary pushes within the write budget (§10.8) and kept within the team's text quota; a project's totals and
day-by-day view are worked out on the device, and a freelancer's share of a booking gains its project's name. No route,
table, alarm, email or request of their own. Every figure above is unchanged (+0.00).
What B4b's availability and approvals add (recalculated 12 December 2026 with the same prices; one team among a
thousand): **Crew availability and approvals (ideas 2 and 3, §15.15)** are records of the team like any other (`avail:`,
`appr:`), sent in ordinary pushes within the write budget (§10.8); the grid, the warnings and an approval's state are
worked out on the device, and a notice of a request is the device's own (no email). The one piece of server work is
`fown.mjs`, for a freelancer's pushed items only: a look-up of the record's maker by key (one row read), and for a record
not there yet a count of that freelancer's rows (an index on them: at most `FOWN_MAX`, 200, rows read) and one row
written (two with its index), at most 200 a freelancer; and for an admin's push of a freelancer's days (`fownGive`,
§15.15) a look-up by key, written only when the record's freelancer changes (the same +0.01 at the caps). Usual +0.00 (about 0.74); paid at its caps with every item of
the day a freelancer's +0.01 (about 40, against about 83 it pays); paid worst, every item of the day a refused claim,
+1.21 (about 41, against about 83 it pays); heavy worst for writes +1.29 (about 757, against about 1,750 it pays).
The approvals floor (§15.15, 13 December 2026) adds to a push one kv row read when the team's object wakes (then held
in memory) and one row written when an admin changes the rule; no route, table, alarm or email (+0.00).
What B4c adds (recalculated 12 December 2026 with the same prices; one team among a thousand):

- **Rate cards (idea 7, §15.16)**: records of the team like any other (`rcard:`, under Money), in ordinary pushes
  within the day's write budget; offering a rate is worked out on the device. +0.00.
- **Quote and invoice numbers (idea 7, §15.16)**: one counted request of the team's day for each number (POST
  `…/number`: one row read, one written; a team whose numbers start again each year keeps one more row a kind and
  year). Bounded by the day's requests; at 2,000 numbers a day it is a few cents of rows.
- **Calendar feeds (idea 17, §15.16)**: a person's device writes their feed at most `FEED.putsDay` (48) times a day,
  each a counted request of the day and at most `FEED.bytes` (256 KiB) kept; the public address is not counted
  against the day, so it is bounded per feed instead: at most `FEED.getsHour` (60) reads an hour and `FEED.getsDay`
  (600) a day, each one Worker request, one object request (3 rows read) and two log events. Usual +0.00 (4 feeds
  read hourly, about 0.74); paid at its caps with 10 feeds at their limits about 40.30 (from about 39.84), against
  about 83 it pays; heavy worst with 210 feeds at their limits, for reads about 115 (from about 105) and for writes
  about 766 (from about 756), against about 1,750; an unpaid team's 14-day life with 10 feeds at their limits about
  2.69 (from about 2.50). A team's feeds hold at most 2.5 MB with 10 people and 52.5 MB with 210. A requester asking
  for addresses that are no feed is stopped after `FEED.missesHour` (20) in an hour in each running copy of the
  Worker; across copies the Cloudflare rate-limiting rule on `/org/*` bounds them.

What B5a's client links add (recalculated 16 December 2026 with the same prices; one team among a thousand):
**Client links (idea 18, §15.18)**: a link's making and each writing again is a counted request of the team's day (2
rows read, 1 written), at most `CLINK.putsDay` (48) a link a day, and its changed files streamed to the bucket again
(one class A operation each); a team keeps at most `CLINK.perTeam` (50) live links, `CLINK.trialTeam` (5) on its trial
or unpaid, each snapshot at most `CLINK.snapBytes` (512 KiB) counted in the team's text quota and its files in the files
quota, so the storage figures do not grow. The public address is not counted against the day, so it is bounded per
link: at most `CLINK.getsHour` (120) reads an hour and `CLINK.getsDay` (1000) a day, snapshot and files together, each
one Worker request, one object request (3 rows read; a snapshot's read writes one row, `views`), two log events and,
for a file, one class B read; a requester whose proofs open nothing is stopped after `CLINK.missesHour` (20) in an
hour in each running copy of the Worker. Usual +0.01 (3 links read 10 times a day, about 0.75); paid at its caps with
50 links at their limits and every writing again sending 10 files about 47.75 (from about 40.30), against about 83 it
pays; paid worst for writes about 73 (from about 65.64), against about 83; heavy worst for reads about 124 (from about
115) and for writes about 775 (from about 766), against about 1,750; an unpaid team's 14-day life with its 5 links at
their limits about 3.04 (from about 2.69). Most of the rise at the caps is the bucket's class A operations of files
sent again (about 4.6), which only a team that re-publishes every link with ten changed files 48 times a day reaches.
A link kept after its maker has left (§15.18, frozen until it ends) is read as any other and counts against the same
caps and quotas until it goes (only a file of it that never arrived is given back when its maker goes), and it is
never written again, so these figures stand.

What B5d adds (recalculated 16 December 2026 with the same prices; one team among a thousand):

- **The device lock rule (idea 11, §15.21)**: kept in the kv (`lock`), read once while the object is awake and kept in
  memory; at worst one more row read for each object request. Every request carries `X-Org-Reads` (a header, nothing
  stored) and a sync answer the rule (about 80 bytes; the calendar-links choice adds 15 when it says stop, and while
  it does, a calendar app's read of a feed costs what a served one does (its row read; the rule is in memory) and
  counts against that feed's `FEED.getsHour` and `FEED.getsDay`, not as a miss). Each admin's and member's device writes its `dev:` record again
  only when its lock or its readers change: an ordinary counted push within the day's write budget, at most
  `LOCK.boxes` (60) sealed boxes, about 16 KB a device. Usual +0.00 (about 0.74); paid at its caps, every device
  writing once a day, about 39.85 (from about 39.84), against about 83 it pays; heavy worst with 1,050 devices once a
  day, for reads about 104.89 (from about 104.71), against about 1,750, and for writes about 755.72
  (from about 755.53), against about 1,750; an unpaid team's 14-day life unchanged (about 2.50). A team's words hold
  at most 16.4 MB with 1,050 devices. A device the rule closes stops polling and its socket (review) and asks the
  rule once an hour (GET keep, one row read): fewer requests than before, not more; the figures stand.
- **Favourites (§15.23)**: a `dev:` record written again when its person changes their list, at most once every three
  seconds of tapping: an ordinary counted push within the day's write budget, about 2.9 KB for each device the person
  has. Not worked out in money; the caps on a day's writes are unchanged.
- **Freelancers' and guests' words (owner's decision after B5d)**: one row a device in `lockword`, written only when
  its lock or its readers change (at most `LOCK.wordsDay`, 24, a person a day; at most `LOCK.boxes` boxes of 1,024
  characters, about 61 KB at the very worst, usually two or three boxes, under 1 KB), read by an admin's Team page card
  when it opens, then at most every 15 seconds, however often the team pulls: one row read each, no file, no R2, no
  mail. A guest's or freelancer's device writes as a member's does, with a request of its own instead of a push, and
  told busy it sends nothing more until the server's `retry`; the admin's reads are a few more requests a day within
  the day's count. The figures above stand (each moves by less than 0.01); the most a team's words can hold is the
  devices of its freelancers and guests times 61 KB, counted in the team's text quota (`addUsage`) and the Meter's
  figures as records are, and given back as each word goes.

The two terms the final review found larger than what a team pays are bounded (X4G):

- **A room's unread count** is kept for each member and room (§9.4): a sync reads the kept counts (one row a room)
  and counts only messages new since that member's last sync (at most 3 a room before the count is kept again). A
  count is made afresh (up to `unreadCounted`, 1,000 rows) once per member and room. What remains grows with
  messages, not with syncs: a moving mark writes two rows a room, a deletion one row for each member who counted it and has not read it,
  and each message can be passed by a mark and deleted once, so these rows are at most a few for each member and
  message (the "writes" rows above). A deletion reads only its room's counts (an index on the room), and the counts
  and read marks of a member who leaves or is removed go with them, so the table holds only members' rows.
- **A socket's frames**: a frame that is not a valid read mark closes the socket at once (`1008 bad-frame`), and marks
  count against the team's day, so a month's billed frames are at most the day's requests (marks, and the tickets that
  open sockets again) for 30 days, and so are their log events. With `head_sampling_rate` 1 each frame may still be a
  Workers Logs event; whether an object's `webSocketMessage` makes one is to be checked in the account's Workers Logs
  during the beta (the rate-limiting rule in front of the Worker counts requests, never frames).


What B5b's shoot days' chats add (recalculated 16 December 2026 with the same prices; one team among a thousand;
§15.19): **A chat for each shoot day (idea 12)** is a booking room like any other, its messages within the day's
requests and the text quota. What the server does that it did not: each change in a day room moves its booking room's
change counter too (one row written); a new message there looks up whether the room is there (two rows read), and a day
room's first message or upload counts the booking's day rooms (a scan of the rooms, at most two rows a room), at most
`UNIT.rooms`, 60, a booking; a freelancer's or guest's request that touches a day room reads their days once (at most
`sharesPerMember` × `UNIT.rooms`, 12,000 rows, a few in practice); a share's days are written only when they change, each
day an item of the day's write budget (`writesDay`), and read (at most 60 rows) when the share is put again. Usual +0.00
(about 0.74); paid at its caps with every message in a day room and 10 freelancers on 50 bookings of 10 days +1.51
(about 41, against about 83 it pays); paid worst with every freelancer at 200 shares of 60 days +8.41 (about 48, against
about 83 it pays); heavy worst +36.72 for reads (about 141, against about 1,750 it pays) and +2.29 for writes (about 758,
against about 1,750 it pays); an unpaid team's 14-day life adds nothing that shows.

The weekly licence check (§10.13) adds, for each device, one row an hour it is used (`chk_seen`, its index a second
row), one an hour for a desktop computer's install tag (`chk_dev`), and once a week the reading and deleting of the
week's rows; and one Meter request at each sign-in and renewal (`ban-peek`). Counted that way: about 0.03 USD a month
for a usual team (22 devices, 10 hours a day), 0.18 at its caps (50 devices all day), 3.80 for a heavy team (1,050
devices all day), within the figures above. A desktop code's notes go to the Meter only when its list changes past its
first week, and its weekly check is one row read and written.

The staff list from a provider (B6, §12.11), Enterprise's alone (worked out 22 December 2026 with the same prices, from rows and calls
measured on the test server). A request from the provider is one request of the Worker and one call of the team's object, and one of the
routing number's now and then; it does not count against the team's day. A change to a person writes 8 rows (the person's row
with its indexes), one that adds, locks out or puts back somebody 8 to 22; looking somebody up reads about 5 rows, and a page of the list
two for each person kept. Usual, 100 people with Entra asking every 40 minutes: under 0.01. A provider's address that is nobody's, or a token that is wrong, is
one call of the number's object, and one of the team where there is such a team; after 30 wrong ones in a minute from one address, none (spec 139). The most
that `SCIM.perMin` and `leaveMin` let through is 720 changes a minute. Kept up day and night for a month, which no provider does and only somebody
with a team's own token could, that is about 31 million changes: about 290, nearly all of it rows written, against about 283 that
the smallest team on Enterprise pays (83, and 200 for Enterprise). It is the one road on which such a team could cost more than it pays; the budget alert below shows it within
a day or two.

The owner's protection beyond these limits stays the account's budget alert (`docs/organisations.md`, stage B) and
the owner's tools (`totals`, the Meter's figures). Other things the limits bound but do not charge to a team: wraps
kept for keys changed (60 changes a day × each holder, not in the text quota), and the second object call of each
file chunk (`chunkKept`, not counted against the day).

Each extra seat: 2 GiB of files, about 0.04 USD a month in R2 at its quota, against 100 USD a year.

Payment fees (Stripe Managed Payments, with Link as the seller of record): about 64 to 96 USD of each 1,000 USD,
depending on the card's country and currency. So of 1,000 USD a team pays, about 400 USD is left after fees and a year
at its caps used as a team would; the account's fixed 60 USD a year is covered by the first team many times over. A
team costs less than it pays at its caps, used as a team would or in the worst way its admin can make, heavy teams included
(but for a staff list's token used without pause, above).

---

## 17. What stays dark while `ORG` is unset, and how that is proven

With the Worker's `ORG` variable unset (stage A, and today):

| | What a personal user gets |
|---|---|
| Screens | Nothing new: no first-use question, no Account section, no switch, no Team page, no new line anywhere |
| Requests | None new. `GET /licence/web/status` answers byte for byte as today (during the owner beta too), so `vdex-org-status` is never written, so `js/app.js`'s guard is false, so `js/org/boot.js` is never fetched |
| Start-up | `index.html` and its preload list unchanged; 35 modules; at most 16,000 bytes more in them, none of it organisation code but the one guarded import |
| Updates | The offline list (`SHELL`) holds nothing under `js/org/`, nor the Team page, the zip writer or the two organisation documents |
| A `#team=` link | The page fetches `js/org/boot.js` and asks `GET /org/status` once. The answer is `off`: nothing is stored, shown or changed, and the fragment is taken out of the address. This is the only way anything organisational is ever fetched while off, and it takes a link nobody is sent |
| The server | `/org/status` answers `{ "mode": "off" }`; every other `/org/` address answers `503 not-ready`; no object is made |
| The desktop app | `vdexDesktop.org` is false in every installer before the stage C release; with it true, `boot.js` still asks the server before showing anything (§4.4) |
| A first start | The set-up walkthrough starts when the licence is known, 0.7 to 2 s after the app is drawn, where it started at 0.7 s (§5.8). Nothing else differs |

**Proven by spec 140** (track U1), which must run in CI as it is: the workflows check out one commit only, so the spec
uses constants and fixtures, never `git show`.

1. `index.html` has the SHA-256 the spec holds as a constant (step 0's).
2. No start-up module has an `import(` of anything under `./org/`, nor a static import of it, except the one in
   `js/app.js`. (Comments may name `js/org/`.) Spec 50 holds the 35 modules and the byte budget (§4.2). The two marker
   blocks of `styles.css` hold at most 1,500 bytes each.
3. A personal profile is driven through the first start, the terms, the PIN, the walkthrough, every section, Settings,
   search, sharing, import, the lock and two tabs, on the website and on the Play, iPhone and desktop stand-ins, with
   the test server answering as the live Worker does with `ORG` unset. The spec records every request and fails on any
   to `/org/` or to a file under `js/org/`, and on any element with a class or id that begins `org-`.
4. The same profile opened at `index.html#team=join`: exactly two extra requests, nothing drawn, nothing in storage.
5. `sw.js` as stamped: `SHELL` has no organisation file; `ORG_SHELL` is fetched only while the cache `logi-org` exists.
6. `tools/compat-any.mjs` passes against the fixture of the baseline's export names
   (`tests/fixtures/baseline-exports.json`, written once by that tool from 1.6.0).

Not in the spec, because it needs the live build's files: **a profile updated from the live build with data and a PIN
set loses nothing**. The lead runs that by hand before stage A, with a full checkout, and says so in the merge.

Spec 132 proves the server half: with `ORG` unset the licence's status answer is byte-identical to today's and every
`/org/` route is shut.

---

## 18. Offline

- **The personal space** is exactly as today.
- **Opening the team offline**: from the cache, after the unlock. Everything the device has seen is there: records,
  the newest 200 messages of each room, thumbnails. Full files not yet downloaded are not; they say so.
- **Editing offline**: every change goes to the outbox and shows at once. A line on the Team page and a dot on the
  switch say "<n> changes waiting to be sent". They go when the connection returns, in order.
- **Chat offline**: messages are written, shown as "Sending…", and sent later. A file waits with its chunks kept.
- **What needs a connection**, and says so: signing in, starting a team, joining, inviting, taking a quote or invoice
  number, archiving, Download everything, buying.
- **Coming back** after a long time away: the device pulls, verifies the log, takes its new keys, merges, and sends.
  If it was removed meanwhile it learns that first (§11.7).
- **The team's files offline**: precached while the device is in a team (§5.8). On the visit where a team is first set
  up, before the service worker has them, a module that cannot be fetched says so with a Try again button.
- **Device storage that vanished** (Safari's seven days, the browser clearing site data): `logi-space` and `logi-team`
  go together or not at all for the person: with `logi-team` gone and `logi-space` still there, the device says "This
  device's copy of <team> is gone. Join again to get it back.", and what was only in its outbox is lost. The documents
  say this.

---

## 19. Accessibility

Every new screen follows what the app's sheets and pages already do.

- **Keyboard**: everything reachable and usable with a keyboard; `sheet()` keeps Tab inside; Escape closes; focus
  returns to what opened it. The switch is a button with a menu of two radio items. The mention list and the member
  list are list boxes driven by `aria-activedescendant`. Arrow keys in a thread move between messages; each message's
  actions are a menu button.
- **Names and roles**: every control has a name in words; icons are `aria-hidden`; badges say their number in the
  control's name ("Team, 3 unread").
- **Live regions**: `announce()` for a switch of space, a new message while the thread is open (politely, batched),
  sent and failed states, read-only turning on; banners are `role="status"`, the last week's and the history alert
  `role="alert"`.
- **The recovery key** is selectable text in groups, with Copy and Print, and the type-back form takes any spacing
  and case and says which group is wrong.
- **Safety codes** are text in five groups, read digit by digit (`aria-label` spells them out).
- **Size and motion**: 320 and 360 px wide with no sideways scroll, in the CI runner's wider font, at Large and Extra
  large text; nothing relies on colour alone (read-only has words, unread has a number); `prefers-reduced-motion`
  stops the chat's scroll animation.
- **Touch**: targets at least 44 px; a long press on a message opens the same menu as its button.
- Specs 134 and 135 check the widths, the text sizes, the keyboard paths and the names; specs 115 and 117 gain the
  Team page.

---

## 20. The test plan

### 20.1 The Worker in tests

`tests/org-harness.cjs` (track S1) does for the organisation routes what spec 102 does for the licence (its interface
as built is §25.17):

- bundles `tests/org-worker-entry.mjs` with esbuild as Wrangler does; that entry is `cloudflare/worker.mjs` plus test
  routes under `/_test/` that exist only there: the clock (`skew`), the `ORG` switches, lifting a limit, the last
  emails "sent", a code for an address, a Stripe event signed with the test secret;
- runs it in workerd through Miniflare with
  `durableObjects: { TEAM: { className: 'Team', useSQLite: true }, MAILBOX: { className: 'Mailbox', useSQLite: true }, METER: { className: 'Meter', useSQLite: true } }`
  (without `useSQLite` the objects have no SQL), `r2Buckets: ['ORG_FILES']`, the `LICENCES` namespace, `ORG_PLACE`
  `auto`, and Stripe and Resend faked by the outbound service;
- gives each device, socket and browser context an internet address of its own (`CF-Connecting-IP`), so requester
  limits behave as they will live;
- for browser specs: the test server runs in the runner and each spec in a process of its own, so a spec's harness
  **writes its address to `<VDEX_ROOT>/.org-harness.json`** when it starts and removes the file when it stops.
  `tests/lib.mjs`'s `serve()` reads that file at each `/org/…` request, at a WebSocket upgrade, and for the `org`
  member of `/licence/web/status`, and passes them through. With no file it answers as the live Worker does with `ORG`
  unset: `/org/status` → `off`, everything else `503`.

Pure modules (`keys`, `log`, `envelope`, `merge3`, `split`, `shape`, `proto`) are tested three ways: in Node, in
Chromium, and bundled into workerd.

**Fixed test vectors.** Spec 130 ends with vectors made once by Node and by Chromium, so that an engine tested later
(Safari, Firefox) can be checked against bytes another engine made. They hold private test keys and one recovery
secret, labelled as made for the file and protecting nothing, as a standard's test vectors are. The rule against keys
in the repository is about real keys, and these stay.

**Mutation rule.** For every security rule (a signature checked, a key withheld, a refusal) there is a case that
breaks the rule and is refused, and the track's builder removes each rule once and sees its case fail. The reviewer of
a track does the same before merging.

### 20.2 Which spec proves what

Spec numbers 130 to 141 are the organisation's. Where two tracks share a number, each has a file of its own, so no
spec file is in two tracks.

| Spec file | Track | Proves |
|---|---|---|
| `130-org-crypto.cjs` | K | Identities and ids; `canon()` and what it refuses; hashes that leave the signature out (a re-encoded signature changes no id); wraps (open, wrong recipient, wrong key check, tampering); envelopes (round trip, every `REFUSED` code, **a money part sealed under the bookings key is refused as `kind`**, a `dev` record for another device, flag and body out of step, `pv` and `after` chains, padding sizes, the sealed limit at its boundary); file chunks (swap, truncation); safety codes; the recovery bundle (right and wrong secret, typing forms); the join link and package; keys carried as `d` and imported as JWK. **Needs** fixture keys made in Safari and Firefox for the cross-engine import; until supplied, that case is skipped with a printed note and stays on the beta list. `split`/`join` (money planted in a core is dropped) and `foreign()`; `merge3` (each rule of §8.6, `__proto__` inert, deep nesting refused not thrown, a log merged as `store.mergeLog` merges it); `shape` per kind |
| `131-org-log.cjs` | K | `proto.js` loads in Node, Chromium and workerd and nothing on the start-up path imports `js/org/`; every reducer rule of §7.3 with its mutation: above all, **an admission needs the device's own request for that member**, a device id is never admitted twice, an admin device is never admitted automatically, a member cannot sign an admin or link admission, recovery removes the admin's other devices and locks the log to the recovered device, link expiry, cancellation and use make scopes due (SEC-07), any member may `lapse` and only past the time; the time rule (a slow clock appends; a fast one cannot stall); chains, rollback and fork detection; `needs`, `dueFor`, `checkWrap`, `stateAt` |
| `132-org-worker.cjs` | S1 | Every route of §10.2 that S1 owns, with each refusal; the three objects; sign-in (uniform answers and timing, `left`, the second answer to a right code, tries counted for unknown addresses too, a code bound to its purpose); invitations and their codes (PPL-10), an invitation made at the email cap; joining, **an `admit` with no stored join request refused**, the device limit's own code (PPL-05), the atomic one-team claim under a race; compare-and-swap; chat order and idempotence; files and quotas; tickets and the socket (closed when grants change); wraps per sender and the refusal route (SEC-08); the recovery and package routes; the log's time rule and per-member limit; processor time of a full batch of wraps; `closed` and unset for S1's routes; the logs hold no address, token or content (decision 23); with `ORG` unset, `beta` or `closed` the licence's status answer is byte-identical to today's |
| `139-org-abuse.cjs` | S1 | SEC-01 to SEC-06 and SEC-11 as attacks, each refused: a stranger's address cannot be claimed; join requests cost the team nothing; a removed member or a stranger with the team id costs the team nothing (the Worker stops calling the object); one device cannot use the team's whole day; one member cannot fill the log; `+tag` trials; code emails per requester and the shares; sockets without a ticket never reach the object; the invitation email carries no supplied text; the caps of §10.8 and both brakes of §16.2 |
| `138-org-billing-worker.cjs` | S2 | Billing and every webhook event, out of order and repeated; a payment without the team's ticket counts for nothing, and one made 11 minutes after the ticket still counts (SEC-09); later events find their team through the Meter's index; the trial, `unpaid` teams and their 14 days with one email; read-only, six months, the last week's daily emails; over seats (PPL-11's counts); refunds in full and in part, disputes, an inquiry, a late win; the server's cancellations and Stripe refusing them (the owner's list); the noon rule; alarms; `closed` and unset (nothing deleted, the webhook still taken, time added back with a day more: DOC-6); the owner's tools, signed with the licence key; prices with tax. Stripe itself is a stand-in |
| `133-org-store-lock.cjs` | D1 | With a stand-in space: the guard table of §5.2 row by row and the lock's five guard points, each with its mutation: team data never in `logi-db-v1`, the vault, the cloud copy, a backup or the calendar, and the reverse; `requirePaid` and its kin answered by the space; lock and unlock (`onLock`), hidden without a lock (nothing dropped); a PIN change; wipe and erase; the service worker's two lists and the marker's three rules; the desktop pass-through (own page only, `/org/` only, the flag) |
| `133-org-sync.cjs` | D2 | The cache's sealing and the kept log; pull, verify, assemble; push, conflict and merge with two and three devices; no edit lost while another is in flight; admin-only kinds put back; `FOREIGN` fields kept; tombstones and no resurrection; stale heads, heads ahead held; `pv` catching two version 7s; rotation and `lapse` before sending; the outbox across reloads; offline then back; two tabs (leader, follower, hand-over, leave); a `removed` answer without proof deletes nothing; polling when the socket fails |
| `134-org-shell.cjs` | U1 | The first-use question and when it shows, before the walkthrough when the status answer is in time and after it when not; starting a team (the recovery key typed back; a reload before; a lost answer and the automatic resend: PPL-01/02); the join screens from the email's own steps on a fresh profile (PPL-04); the switch (the order of §5.6: a deferred save lands in its own space, sheets, focus, announcements, tab memory, refused during a walkthrough); Account; held requests really retried (PPL-06); recovery end to end; 320 and 360 px, large text, keyboard |
| `140-org-dark.cjs` | U1 | §17's six points; and with `ORG=on`, that a personal user who answers Personal is left with exactly today's Vdex plus the Account section, and that no start waits for the network |
| `134-org-people.cjs` | U2 | Inviting (both ways in, shown side by side); automatic admission and the notice on the admitting device; strict mode and its "read out the code" sheet; the admin's second device; the join link; the sixth device; a member's pages changed and taken away; devices and safety codes; leaving, being removed (believed only with proof; the copy stays until the tap), deleting a team; the Team page at 320 px in the CI font at Extra large |
| `136-org-store-apps.cjs` | U2 | On the Play and iPhone stand-ins: no price, Buy, seats control or link to buy on any team screen in any state (§12.9), the one sentence instead (organisation elements only: the personal licence's bar is U3's case, in `134-org-pages`); join only while `ORG_APPS=join`, Start once it is `on`; the server's own refusals by device kind; the desktop flag off and on; the beta checklist's store-app steps (DOC-4) |
| `141-org-billing-screens.cjs` | U2 | The trial's screens and days; `used` and `full` before starting (PPL-03); Buy and Add seats through tickets; each state's banners for members and admin; the last week's banner and sheet; paying again restores; over seats, both stages, counts worded apart (PPL-11); the noon rule in the words (the trial's last day, "editable through"); no 1970 for a first payment not yet through; a deleted team offers no Pay; desktop Buy through the website; `sell()` from the device's own billing view |
| `134-org-pages.cjs` | U3 | The existing pages in the team space: **a member with Bookings alone saves a booking and its crew, kit and venue survive**; a log keeps its booking; what a member without Money sees on every page, by every route (the drum, `logiGo`, search, links); admin-only controls absent for members and the net under them; Settings section by section (§15.2); tutorials and practice data stay personal; the licence bar; page state reset on a switch; the TC Notes link refusing another space |
| `135-org-chat.cjs` | C | Threads, order, sending offline; photos (smaller, thumbnails that shrink with the count) and files (chunks, resume after a reload, 200 MiB refused, an upload that survives the tab going to the background); mentions; edit and delete (own, admin's labels, a member cannot edit another's); a deleted message cannot come back (SEC-10) and stops counting as unread at once (PPL-09); a swapped or reordered message caught by `after`; unread counts in every place; **the polling fallback with WebSockets blocked and no chat open** (SEC-06); read-only composer |
| `137-org-archive.cjs` | C | The day a booking leaves every list; nothing archived without the tap, also with a fresh Google sign-in present (DOC-2); the zip's contents and Zip64; the Drive upload against a stand-in, its size check, a failed upload deleting nothing; Save to this device and its question; the `arch` note; Download everything in every billing state, its file importable as a backup |

As built, later tracks added cases to these files: X2 to 132 (the room's counter `v`, the export), 133-org-sync
(`sell`, the money part drawn as none, a version served before its key), 134-org-shell (Stay for a held leave, the
start thrown away), 135 (a follower's chat), 137 ("Archive without them", its second question, `409` `moved`, a room
with uploads and no message) and 138 (the device's own billing view on every road, `owed-cancelled`, the 404 rule);
U2 to 134-org-people (the PIN points, the history alert, Keep mine for the visit, a follower's key change) and 136;
U3 to 134-org-pages and 140; the press fix (on `work/org-u3fix`) to 134-org-people and 135 (a press as the page is
drawn again).

Edits to existing specs, each by one track: 30 (D1: the two offline lists), 50 (D1: the byte budget beside the module
count), 102 (S1: the organisation sender among the sending addresses; the status answer; its assertion that
`run_worker_first` equals `['/buy', '/licence/*']`), 114 (S2: `withTax` with an amount), 70, 115 and 117 (U3: the Team
page and Account in their sweeps), 80 and 85 (W: the documents), `tests/desktop.mjs` (D1). Spec 99 is edited three
times, in merge order, each track only its own cases: D1 (the offline lists), S1 (the Worker's routes), W (the pages).

### 20.3 Before each merge

The track merges `work/org` into itself, runs the whole suite in both fonts (`FONTCONFIG_FILE` as `docs/developers.md`
says), the desktop test, and `tools/compat-any.mjs`. One whole-suite run at a time on the machine.

### 20.4 The owner beta's checklist (stage B)

Written out in `docs/organisations.md` by track W, each step with the exact taps, one list per app. In short:

1. The website in Chrome and in Safari on an iPhone: start the test team from `index.html#team=start`; the recovery
   key; invite a second address; join on another device from the email's link; safety codes match.
2. The Play app and the iPhone app: Bookings → **Add from a link**, paste the invitation's link, join. No price
   anywhere.
3. The desktop app: the owner's own build, started with `VDEX_ORG=1`. The released desktop app is not in the beta.
4. An iPhone on iOS 15 or 16 if one is at hand: keys survive closing Safari; the team opens after a restart. And
   across browsers: start a team in Chrome on a computer, recover it with the recovery key in Safari on an iPhone and
   in Firefox; open a join link made in one browser in another (spec 130 lacks fixtures from those two engines).
5. The EU place, **tested here and nowhere else** (workerd cannot run it, so no spec does): with `ORG_PLACE=eu` set
   before anything else, start the first team, sign in, sync, send a file; the objects are made and found in the EU
   jurisdiction. If Cloudflare refuses, tell the lead before any real team exists.
6. Stripe's sandbox: buy the base, add seats, fail a card, cancel, refund; the Team page follows each. And what no
   spec can show, because the specs answer for Stripe: that a sandbox restricted key with Subscriptions: Write may
   cancel a Managed Payments subscription by the API (if Stripe refuses, the server goes on as if it could only read:
   check the owner's list shows it); that the `charge.*` events reach the webhook under Managed Payments; delete a
   test team that has a subscription and see it cancelled; let a test card fail every retry and see Revenue recovery
   cancel it.
7. Chat between two phones on mobile data; a 150 MB file; Archive now with no recent Google sign-in, to a real Drive;
   Save to this device; Download everything.
8. Remove a member; take Bookings away and give it back; lose a device and recover with the recovery key.

---

## 21. Documents to write, and the promises they make

Track W writes them last, against the code as merged. Every sentence that says what Vdex, its server or the owner
does is checked against the code, with `ORG` unset, `beta` and `on`. No street address, phone number or personal
email address anywhere; the only public address is support@crowmade.app.

### 21.1 `org-privacy.html`: the organisation privacy notice (new, a draft)

It must say, and may promise no more than:

- who is responsible: the organisation for its team's content; the publisher as its processor;
- the team's content is sealed on devices; the publisher cannot read it; **and the limit**: the code comes from the
  website (§3.4, point 1);
- **exactly what the server keeps**: §3.3, one entry for each table of §10.4, §10.5 and §10.6;
- what every member can see: who is in the team, each member's pages and devices (DOC-8);
- Cloudflare's request logs, kept on, and for how long (decision 19);
- where teams are kept: the one place chosen at stage B, named, not "if";
- how long: while the team exists; after the admin deletes a team, its membership log alone for 7 more days; an unpaid team six months, then deleted; an archived booking's chat and files when
  its copy is confirmed; unfinished uploads a day; Stripe event ids 30 days;
- after **Delete my organisation sign-in**: outside every team everything goes but the mark that this address had a
  free trial and, if chosen, "Don't invite this address again"; a team's membership history keeps a member's scrambled address until the team is deleted (DOC-1);
- the emails Vdex sends, and that an invitation goes to someone who did not ask, with how to stop them ("Don't
  invite this address again" means no more invitation emails; an invitation can still be waiting when that person
  chooses to sign in);
- who else handles data: Cloudflare, Stripe (Link), Resend, and Google Drive only when the admin archives there;
- what a removed member keeps: what their device already had.

### 21.2 `org-terms.html`: Vdex for Organisations terms (new, a draft for the owner's lawyer; decision 2)

With the data processing agreement as its own annex. Marked "Draft: not in force" until the lawyer has finished both.
It covers: who the customer is (the organisation; the admin acts for it); seats; the trial; price, renewal, tax; what
happens when payment stops (§12.7, with the dates: the noon rule of §12.5, and after a maintenance stop every
deadline moves on by the time stopped and a day more); deleting a team cancels its subscriptions at once and refunds
nothing automatically, and a subscription that pays for nothing (for a team that is gone, a ticket spent or never
good, a second base, an older refunded base) is cancelled at once and listed for a refund by hand (§12.3, ruling 7);
over seats; the archive and that copies are the
customer's to keep; the recovery key and what losing it means; acceptable use; the end-to-end limit; liability; the
consumer-law saving clauses where a customer is a consumer. The store apps: §12.9's sentence, word for word (DOC-9).
The flows show it with a tick box and record `ORG_TERMS_VERSION` (in the log for the admin; in the join request for a
member).

`org-subprocessors.html` (B6, a draft): the sub-processors, each with what it processes, where and why, kept equal to
the list in `cloudflare/org/subprocessors.mjs`, which names the file and the call behind each; the terms' annex and the
privacy notice link to it. Its 30 days' notice of a change is the annex's.

All three pages carry `<meta name="robots" content="noindex">`, are linked from nowhere while `ORG` is unset, and are in
`ORG_SHELL`, not `SHELL`.

### 21.3 The pages that exist already

**Not changed in this build**: `terms.html`, `privacy.html`, `js/terms.js` and `TERMS_VERSION`, their dates
(decision 16; the brief). Their promises ("Vdex never sees your work") stay true of the personal Vdex, which is all
they speak of while `ORG` is unset. Track W writes, in `docs/organisations.md`, the exact sentences to scope in
`privacy.html`, `terms.html`, `delete-account.html`, `download.html`, `README.md` and `docs/full-guide.md` at stage C
("your own Vdex", and a pointer to the organisation notice), for the lead to put in with the compliance release.

### 21.4 Guides

- `docs/organisations.md` (new): every owner step of §22.4 in order, each setting named exactly as the Worker reads
  it; the beta checklist; how to read log volume; how to find a team (by the admin's address); what `closed` does;
  the log lines that ask the owner to act and what to do for each (§10.10); what deleting a team does to its
  subscriptions (cancelled at once, nothing refunded automatically).
- `docs/developers.md`: a section on the two spaces, the guard table, the rule for lazy modules, the two offline lists.
- `docs/cloudflare.md`: the bindings, the migration, the bucket, the variables.
- `docs/selling-desktop.md`: the two products and links, the webhook's events, the restricted key.
- `docs/google-play.md`, `docs/apple-app-store.md`: Data safety and privacy-label answers (the scrambled addresses and
  membership are account data; sealed content the developer cannot read is described as such), and the two written
  questions to send (Google: consumption-only; Apple: guideline 3.1.3). Their wording about payments is §12.9's.
- `SECURITY.md`: the threat model in short, and the stated limits of §3.4.
- **For a company's IT**, public pages of vdex.crowmade.app: `org-sso-setup.html` (company sign-in with Okta, Microsoft Entra,
  Google Workspace or another OpenID Connect provider), `org-saml-setup.html` (a provider with SAML alone),
  `org-scim-setup.html` (the staff list) and `org-security.html` (what an IT reviewer asks). A wrong step there locks a
  company out, so every sentence carries a mark (`data-f`), and `tests/org-guide-facts/` holds what is behind each: the
  code's own words, a number of `proto.js`, a question put to the real module, or the check of another spec. Spec 470 holds
  the pages to them, 475 reads them on a phone and tries the links, 474 keeps the publishing rules.
- They are **held** (`HELD` in `tools/site-files.mjs`): published nowhere, in no offline copy, and linked from no screen,
  because `GUIDES` in `js/org/guides.js` is null. One is published once each provider's part has been followed on a real
  account, and says on which day. How: stage C of `docs/organisations.md`. A section's id never changes after that.

---

## 22. Build plan

### 22.1 Step 0, the contract (this commit, on `work/org`)

- `docs/organisations-design.md`: this file.
- `js/org/proto.js`: complete and **frozen**. A change after this commit needs every track's agreement and is one
  commit of its own on `work/org`, which every track then merges.
- `styles.css`: two empty marker blocks at its end, `/* ---- org: people ---- */ … /* ---- end org: people ---- */` and
  the same for `org: chat`.

Each track works in its own worktree:
`git worktree add /home/user/vdex-wt/org-<key> -b work/org-<key> work/org`, with the two `node_modules` links.

### 22.2 Tracks

Ten tracks, and three of fixes after them (X1, X2, and X3 in two halves). No file is in two tracks. Where one file is shared, the lines are split by a named marker, and the
marker's owner is given.

**Where the build stands (3 December 2026).** Built and merged into `work/org`: K, D1, S1, D2, X1 (fixes after D2 for
the review's findings across K, S1 and D2: the key check over the blind key, the history notice, `recheck()`, the
rotation's wraps, the per-member day), S2, U1, C, U2, U3 with its rename fix, and X2 (fixes after U2 and U3, on the
lead's rulings: the device's own billing view, the room's counter, "Archive without them", the 404 rule, the held
leave and the start thrown away in every tab, a follower's chat). The press fix (`unpressed()`, §5.6) is built on
`work/org-u3fix` and being checked; it merges next. In progress beside each other, from `work/org` with the press fix:
**X3a** (the engine and the server) and **X3b** (the screens), §22.5. Then **W**, and the final review.

| Track | Goal | Owns (only these) | Depends on | Specs |
|---|---|---|---|---|
| **K: Keys and log** (built) | The pure core, shared by browser and Worker | `js/org/keys.js`, `log.js`, `envelope.js`, `merge3.js`, `split.js`, `shape.js` | step 0 | 130, 131 |
| **D1: The store and the shell under it** (built) | The two spaces in the store, the lock's guard points, the pinned modules, the two offline lists, the desktop pass-through, the compat check, the byte budget | `js/store.js`; `js/lock.js`; `js/calendar.js`; `js/backup.js`; `js/search.js`; `js/money.js`; `js/hours.js`; `js/clock.js`; `js/notify.js`; `sw.js` (all but the `WORKER_ROUTES` line); `tools/stamp-build.mjs`; `tools/stage-site.mjs`; `tools/compat-any.mjs`; `tests/fixtures/baseline-exports.json`; `desktop/main.js`, `desktop/preload.js`, `desktop/org.json`; `tests/desktop.mjs` | step 0 (it builds against a stand-in space, §25.9) | `133-org-store-lock`; edits to 30, 50, 99 (offline lists) |
| **S1: Server core** (built) | The router, sign-in, the three objects, records, chat, files, the socket, limits, the code and invitation emails, the harness | `cloudflare/org/index.mjs` (all but the block `/* ---- org: S2 ---- */`), `router.mjs`, `secrets.mjs`, `auth.mjs`, `team.mjs`, `mailbox.mjs`, `meter.mjs`, `files.mjs`, `mail.mjs`; `cloudflare/worker.mjs`; `cloudflare/wrangler.jsonc`; the `WORKER_ROUTES` line of `tools/site-files.mjs` and of `sw.js`; `tests/org-harness.cjs`, `tests/org-worker-entry.mjs`, `tests/lib.mjs` | K | 132, 139; edits to 99 (routes), 102 |
| **D2: Device data** (built; X1's fixes on top) | The sealed cache, the team's engine, sync, the outbox, the socket and polling, files | `js/org/api.js`, `idb.js`, `space.js`, `sync.js`, `outbox.js`, `live.js`, `files.js`, `image.js` | K, S1, D1 | `133-org-sync` |
| **S2: Billing and time** (built) | The Payment Links, tickets, the webhook, billing states, the notices, alarms and deadlines, `closed`, the owner's tools | `cloudflare/org/billing.mjs`, `notices.mjs`, `alarms.mjs`, `admin.mjs`; the block `/* ---- org: S2 ---- */` of `index.mjs`; `js/tax.js`; `tools/licence-generator.template.html` and the generated `tools/licence-generator.html` | S1 | `138-org-billing-worker`; edit to 114 |
| **U1: The shell** (built) | The one import, the switch, the drum per space, first use, starting and joining, Account, the proof of darkness | `js/org/boot.js`, `where.js`, `shell.js`, `first-use.js`, `account.js`, `shell.css`; `js/app.js`; `js/rolodex.js`; `js/licence-web.js`; `js/menu.js` (only if it must change); `styles.css` (the `org: people` block); `tests/helpers.cjs` | D1, D2, S1 | `134-org-shell`, 140 |
| **U2: People and billing screens** (built) | The Team page, members and pages, invitations, devices and safety codes, strict mode, the billing screens, store-app hiding | `js/org/members.js`, `billing.js`, `people.css`; `js/pages/team.js` | U1, D2, S2 | `134-org-people`, 136, `141-org-billing-screens` |
| **U3: The existing pages** (built) | Every page of today's Vdex right in the team space; tutorials; the licence's bar | `js/pages/bookings.js`, `crew.js`, `gear.js`, `venues.js`, `insurance.js`, `tcnotes.js`, `settings.js`; `js/workflow.js`; `js/callsheet.js`; `js/price-list.js`; `js/gear-import.js`; `js/prompter.js`; `js/share-add.js`; `js/link.js`; `js/tutorials.js`; `js/licence.js` | U1, D1, D2 | `134-org-pages`; edits to 70, 115, 117 |
| **C: Chat and archive** (built) | Threads, the composer, photos and files in chat, mentions, unread, edit and delete; the zip writer; the archive; Download everything | `js/org/chat.js`, `archive.js`, `chat.css`; `js/zip-write.js`; `styles.css` (the `org: chat` block) | D2; U1's slots (§5.6, §25.14), so C builds against stubs while U1 is built | 135, 137 |
| **X2: Fixes after U2 and U3** (built) | rulings-7's items 1 to 16 across the engine, the server and the archive | what it had to change in D2's, S1's, S2's, U1's and C's files, with the lead's leave: `space.js`, `sync.js`, `outbox.js`; `team.mjs`, `index.mjs`, `meter.mjs`; `billing.mjs`; `first-use.js`, `account.js`, `shell.js`; `chat.js`, `archive.js`; the harness | U2, U3 | 132, 133-org-sync, 134-org-shell, 135, 137, 138 |
| **X3a: The engine's and the server's follow-ups** (in progress) | §22.5's list for X3a | `cloudflare/org/*.mjs` (not `proto.js`); `js/org/space.js`, `sync.js`, `outbox.js`, `live.js`, `members.js`, `billing.js`; the harness | X2, the press fix | 132, 133-org-sync, 133-org-store-lock, 134-org-people, 138, 139, 141 |
| **X3b: The screens' follow-ups** (in progress) | §22.5's list for X3b | `js/org/shell.js`, `shell.css`, `first-use.js`, `account.js`, `boot.js`, `where.js`, `chat.js`, `archive.js`; `js/pages/*.js`; `js/gear-import-ui.js`; `js/share-in.js`; `styles.css`; `tests/desktop.mjs` | X2, the press fix | 134-org-shell, 134-org-pages, 135, 137, 140, 50 |
| **W: Words** | Every published promise matches the code | `org-terms.html`, `org-privacy.html` (new); the `PAGES` line of `tools/site-files.mjs`; `package.json` (`build.files`, with `desktop/org.json`); `docs/organisations.md` (new), `docs/developers.md`, `docs/cloudflare.md`, `docs/selling-desktop.md`, `docs/google-play.md`, `docs/apple-app-store.md`; `SECURITY.md` | Drafts start at once; the final words follow S2, U2, U3 and C as merged | edits to 80, 85, 99 (pages) |

**Files that need no change, and why** (so no track goes looking): `js/storage-ui.js` (its store calls are pinned,
§5.3); `js/share-out.js`, and the `requirePaid` call sites in other files (the store answers for the space, §13.4);
`js/form.js` (the pages leave boxes out; `FOREIGN` is the net); `js/tour.js` (`tourActive()` is enough);
`js/providers.js` (§14.2); `js/feedback.js`, `js/whats-new.js`. `js/menu.js` only if U1 finds the menu does not pick
up rows added by script.

Not owned by any track, and not to be changed in this build: `index.html`, `js/providers.js`, `js/terms.js`,
`js/tour.js`, `terms.html`, `privacy.html`, `delete-account.html`, `download.html`, `js/version.js` and
`js/whats-new.js` (the lead, with the release), `.github/workflows/`, `crowmade/`, `android/`, `apple/`.

**Acceptance, for every track**: its specs pass with every mutation caught; the whole suite passes in both fonts;
spec 50 still counts 35 and the byte budget holds; `tools/compat-any.mjs` reports no name beyond the 1.6.0 baseline
(once D1 has merged; before that, the lead's checker in the notes, read the same way); with the harness answering as
`ORG` unset, a personal profile sees and requests nothing new; no secret, address or phone number in any file or
commit; the commit message says what was run.

**Acceptance, by track:**

- **K**: `log.js`, `keys.js` and `envelope.js` run unchanged in Node, Chromium and workerd; every rule of §7.3 and
  every `REFUSED` code has a breaking case; nothing in K imports anything outside `js/org/`; its exports are exactly
  §25.1 to §25.6.
- **D1**: each row of the guard table and each guard point has a case that fails without it; a personal-only profile's
  storage is identical before and after a stand-in team was shown and closed; the stamped `sw.js` passes specs 30 and
  99 with both lists; the desktop test passes with the pass-through refusing a foreign page; its share of the byte
  budget holds (6,000).
- **S1**: every route and refusal of §10.2 it owns answers as written; `proto.js`'s `ERR` is the only source of status
  codes; with `ORG` unset the Worker's every existing answer is byte-identical; the logs of a whole spec run hold no
  address, token or sealed text; a team works end to end with S1's stand-in for billing (every team on trial).
- **D2**: two devices never lose an edit; nothing of a team is ever written in plain; a device deletes its copy only
  on the person's tap; its exports are exactly §25.7 to §25.13.
- **S2**: every event of §12.5 in any order ends in the state Stripe's own subscription shows; nothing is deleted or
  sent while `closed`.
- **U1**: spec 140 passes; `index.html` is untouched; no start waits for the network; its share of the budget (4,000).
- **U2**: every team screen works at 320 px in DejaVu Sans at Extra large; the store-app stand-ins show no price in any
  state.
- **U3**: spec `134-org-pages` passes; the personal space behaves exactly as before on every page it touched (the
  existing specs for those pages pass unchanged); its share of the budget (6,000).
- **C**: the polling case passes with WebSockets blocked; nothing is archived without a tap; `js/providers.js` is
  untouched.
- **W**: every sentence in the two new pages maps to a section here and to code; spec 80 holds the map.

### 22.3 Merge order

**Step 0 → K → D1 → S1 → D2 → S2 → U1 → U2 → U3 → C → W**, into `work/org`, as planned. As it went: K, D1, S1, D2,
X1, S2, U1, C, U2, U3, X2; then the press fix, X3a and X3b, W, and the final review.

- What can be built side by side: K and D1 from step 0; S1 once K is in; D2 once S1 and D1 are in, beside S2; U2, U3
  and C once U1 is in (C from D2 on, against U1's slots as stubs).
- Each track is attacked by a second pair of eyes before it merges (§20.1's mutation rule, a hostile server, a removed
  member, two devices, offline, a personal user with organisations off).
- A track that merges after another was built beside it first merges `work/org` into itself, swaps its stubs for the
  real modules, and runs the specs of both before its own review.

### 22.4 Going live (the owner approves every step that publishes)

**A. Dark.**
- The owner: creates the R2 bucket `vdex-org-files` (EU jurisdiction; §24) and checks CI's token can publish with it;
  sets `ORG_SECRET` and `ORG_TOKEN_SECRET`; leaves `ORG` unset.
- `work/org` goes into `claude/videographer-gear-app-xlg8eb` only as a whole, with the owner's go-ahead, after the
  CLAUDE.md checks (every branch, the other sessions, the working branch merged again just before the push).
- The push publishes the migration `org-1` and the bucket binding. Spec 140 has proven nothing is visible.

**B. Owner beta.**
- **The account moves to Workers Paid first** (5 USD a month): the server does not fit the free plan's processor
  time (§16.2). `ORG_PLAN` stays `free`: that keeps the brakes on unpaid teams.
- The owner sets `ORG_PLACE` (before anything else, and tests `eu` live: §20.4 point 5), `ORG_BETA_EMAILS`, the
  sender of team emails (`ORG_MAIL_FROM`: the `teams` mailbox at vdex.crowmade.app verified in Resend, or the
  licence's sender; §24 item 7), the Stripe sandbox's set-up below, the zone's rate-limiting rule on `/org/` (600
  requests a minute from one address, §10.8) and a budget alert at 20 USD (`docs/organisations.md`, B.6), then
  `ORG=beta`, and runs §20.4's checklist.
- **Stripe, in the sandbox now and again in live mode at C**, in the Cloudflare dashboard (the `vdex` Worker,
  Variables and Secrets) and in Stripe's:
  1. two Payment Links: the base subscription, yearly; the seats, yearly, with an adjustable quantity; no trial at
     Stripe's end. Their addresses go in `ORG_BUY_URL` and `ORG_SEATS_URL`, their ids in `ORG_PAYMENT_LINKS`
     (`base=plink_…,seats=plink_…`);
  2. a **restricted key** with exactly **Checkout Sessions: Read, Invoices: Read and Subscriptions: Write**, as
     `ORG_STRIPE_SECRET_KEY`. It reads subscriptions with Write, which includes Read. Write is there for one thing:
     the server cancels a subscription (§12.3). If Stripe refuses a cancellation the server goes on as if it could
     only read and lists the subscription as still charged; for a team being deleted it also says so in the admin's
     `deleted` email (§10.9). A sandbox key goes with
     the sandbox endpoint and a live key with the live one: a key of the other mode is refused;
  3. a webhook endpoint at `https://vdex.crowmade.app/org/stripe-webhook`, with **Snapshot** payloads and API version
     `2025-03-31.basil`, sent the **12 events** of §12.5; its signing secret is `ORG_STRIPE_WEBHOOK_SECRET`;
  4. Billing → Revenue recovery → Retries: "If all retries for a payment fail" → **Cancel the subscription**;
  5. in the sandbox, §20.4 point 6's checks: that a Managed Payments seller may cancel by the API, and that
     `charge.refunded` and `charge.dispute.*` reach the endpoint.
  While any of these is unset nothing can be bought, and every team stays as it is.
- Decided at the end of B: the place (named in the notice), and Stripe's written answers on tax.

**C. Website and desktop.**
- The lawyer has finished the organisation terms and the annex (decision 2). An independent security review of
  `keys.js`, `log.js` and `envelope.js` is done.
- One release: `ORG_TERMS_VERSION` raised; the scoped sentences of §21.3 go into the existing pages with the
  compliance release; `desktop/org.json` is switched on; `js/version.js` raised; its entry in `js/whats-new.js`; a
  desktop release.
- The owner sets the live Stripe links, key, webhook and Revenue recovery as at B, then `ORG=on`, with
  `ORG_APPS=join`.
- A section on crowmade.app only through the "Cloudflare Website Maintenance" session and `tools/deploy-crowmade.sh`.
- At the first payment: `ORG_PLAN=paid` (Workers Paid has been on since stage B).

**D. Starting teams in the store apps.** `ORG_APPS=on`, after written answers from Apple and Google.

### 22.5 Notes for the tracks

Found by the two reviews, and since by the tracks as they were built. Those for K, S1, S2, D1, D2, U1, U2, U3 and C
are done unless a line says otherwise, and W's are for W; what is built since, what X3a, X3b and W build against,
what is in progress, and the open items follow them.

**K**
- `mergeLog()` and `mergeDb()`'s clean-up are private to `js/store.js`. `merge3.js` and D2's `assemble()` implement
  them again; a case compares the result with `store.mergeLog`.

**S1**
- The device that makes a scope key also posts a wrap of it to itself (§6.4): take it like any other, and expect it
  with the genesis and with every `rotate`.
- The reducer does not refuse a second invitation for an address already in the team. That is the server's own check
  (`invited`, `member`, at `invite/prepare` and again when the `invite` entry is appended).
- Measure processor time in workerd for a full batch of entries and of wraps (spec 132): `reduce()` checks one
  signature an entry, `checkWrap()` one a wrap.
- `append()` only builds and signs an entry. The caller runs `reduce()`, on both sides.
- The 24-hour rule for a `drop` by a newly admitted device is the server's (§7.5 step 7, `too-new`), by the time the
  server took the admission (kept beside the device in `devs`).
- `requesterOf`, the review address's check, `shopKey` and `json` are not exported from `cloudflare/worker.mjs` today,
  and `fetch(request, env)` has no `ctx`: §4.3 counts these. The review address's check writes KV (`rv:` keys); that is
  the licence's own counter, and the only KV the organisation routes touch.
- The trial mark does not catch a mail domain of the person's own with any name before the `@`, and one IPv6 `/48` is
  65,536 requesters by `/64`. Keep the trial mark by domain for domains that are not public mail services, and count
  IPv6 requesters by `/56`.
- `codesPerAddressHour` (5) can never be reached beside `codesPerAddressDay` (4); both are kept because they equal the
  licence's limits.
- Processor time was measured in spec 132 (§16.2): a full batch is 13 to 15 ms, so the account is on Workers Paid
  from stage B.
- Newer Stripe API versions dropped `charge.invoice`. Done by S2: a payment finds its invoice through
  `/v1/invoice_payments` (Invoices: Read), under the pinned API version (§12.5).

**S2**
- **The notices' share** (§10.9): done as written there, with the Meter's `lastweek` table; the `deleted` email counts
  with the last week's.
- Batch the counter and usage writes of one request into one write where it can (rows written a day).
- The hooks and the team's facade are as built (§25.16). `hooks.call` and `info.hook()` are built but no spec
  exercises them yet: S2's specs are their first use. The webhook is handed to S2's hook in every `ORG` mode.
- The Meter treats team kinds `paid` and `late` as paid; everything else is under the brakes. `sub-set`, `sub-get`,
  `sub-drop`, `trial-end`, `trial-clear`, `team-gone` and `totals` are its operations for S2; `signTicket` and
  `readTicket` are in `secrets.mjs`; the `events` and `tickets` tables are in the team's object.
- A deletion for non-payment calls `destroy({ keepLog: false })`: nothing is kept but the mark (§10.11).
- No case yet for the tidy alarms of the Mailbox and the Meter, the log's 20,000-entry cap, or 30 waiting joins a
  team: add them where S2's specs pass by.
- A part refund changes nothing (§12.5).

**D1**
- `orgKey()` is async; `removePin()` is called nowhere today and stays unsupported for a device in a team.
- `nextNumber()` in `js/money.js` is synchronous and called when the form opens. In the team space it must become a
  draft with no number until the server has answered (§8.7).
- The upgrade path in `desktop/main.js` cannot use the system's proxy: say so in `docs/organisations.md` (through W).

**D2**
- **Send `X-Org-Head: <n>` on every team request** (§10.2). `removed` and `ended` answers then carry
  `{ head, log, more }`; page with `?from=` while `more` is true.
- **A `bye` frame with `removed` means "pull the log and believe the log"**, never "you are removed": the server
  sends it for a change of pages too. A spec case has a hostile server send it to a device that is still in the
  log: the device pulls, finds itself there, and carries on.
- **`api.js` sends `email` with `POST /teams` and with `POST /join`, always.** Without it the member gets no
  new-device email, which is a security notice.
- `auth/verify` carries `at` beside `proof`. `GET /join` takes `?tid=` and `?from=`. Room pages come newest first.
  `POST wraps` answers `{ taken, refused }`. The sync answer's `c` is the number frames carry; the cursor is the
  server's text.
- Batch what is pushed: one request of many items writes fewer rows than many requests of one.
- The as-built notes at the top of `cloudflare/org/index.mjs` are the short form of all this.
- **`hn` above the head** (§7.6): pull; if the server's head stays below, refuse the item as `ahead`, never show it,
  and raise the notice that names the signer's device and member, at most once a day a signer. No history alert, and
  syncing goes on. A wrong `hh` at a number this device holds comes from `openRecord()` as `writer`: since X1 that is
  a `history` notice, and the alert (`fork`) only once devices of two or more current members have done it (§7.6).
- The device that makes a scope key also posts a wrap of it to itself (§6.4), at the start and at every rotation.
- `stateAt()` replays with full verification, one signature check an entry on every call. Keep the states by number
  (in memory, and the ones old records name in the cache) and hand `ctx.stateAt` a lookup.
- `openRecord()` compares against whatever `ctx.floor` returns. When re-opening its own cache, pass a floor below the
  held version, or every cached record reads as a replay.
- One file key seals one sequence of bytes only (§9.6): keep the sealed chunks of an upload until it is done.
- Change detection compares `check(kind, body).body` (§8.3, §8.8).
- `merge3()` gives a conflict's `path` as an array of keys and row ids, and `undefined` for a deleted row; "use theirs"
  is D2's to write. `REFUSED`'s `merge` is D2's code; K never throws it.
- `foreign()` with no copy before returns the record as written (a new record has nothing to restore).
- Once a device has pulled to `more: false` past a rotation, it can refuse versions it had not seen that are sealed
  under the older epoch (`epoch-old`, through `x.full`). This narrows §3.4 point 4. A version this device was served
  before and kept sealed (it had no key for it yet, or it was ahead of its log) is not one of those: when it is taken
  again (`retryHeld`) it is opened without that check (`served`, §25.10), since a whole pull may come between
  (rulings-7, 12).
- `floors` for messages grows for ever in one sealed value: keep it per room, and drop a room's with the room.
- A device that may write a kind and holds a good earlier version pushes it on top of a refused newer one (§8.3).
- `idb.js` closes on `versionchange`; an orphaned `logi-team` (a verified head, no `logi-space`, no `draft`, no
  `joining`) is deleted by `space.resume()` at a start (through `carryOn()`) and before a start, join or recovery
  (§5.4); a held start, a waiting join or a bare sign-in is kept.

**U1**
- When the day's codes for an address run out (4 a day; 3 for an unpaid team's addresses), say what happened and when
  to try again. This is also why a member cannot sign in five new devices in one day.
- `logiShell` must take a list before the drum exists (the team's sections arrive before `createRolodex` runs).
  `show()` writes `logi-tab` as an index; `logiGo` falls to the first section for an unknown id; both change (§4.2).
- A join link's secret can sit in the browser's history before the fragment is removed. Done: `js/app.js` takes it
  out first thing and keeps it in memory only (§5.8). The invitation sheet (U2) says a link is for one person and one
  use.
- Menu rows are added by script; check that `js/menu.js` finds them at opening.

**U2**
- The invitation sheet says when the email will not be sent (`invite/prepare` answers `mail: false`: the day's share
  is used, or that address asked not to be emailed), and what to tell the person instead (§10.9).
- The same words as U1's when codes run out, on the screens that add a device.
- The admin's "until the admin has looked" for refused wraps is `POST wraps/refuse` with `{ clear: { by, to } }`.
- Ask for the PIN (`lock.askSecret()` and `checkPin()`) before: letting an admin device in, making a new recovery key,
  turning strict mode off, removing a member, deleting the team.

**U3**
- `serviceNudge()` lives in `js/pages/gear.js` and is about the personal copy (§5.3).

**C**
- "Streamed, never whole in memory" holds for the Drive upload. Save to this device and Download everything cannot
  stream everywhere: the iPhone app's save takes a whole file as base64, and only desktop Chromium has a save picker.
  Make the zip in parts of a fixed size (`vdex-<team>-<date>-1.zip`, `-2.zip`, 500 MB each) wherever no stream to
  disk exists, and say how many parts there are. Done; the phone app's parts are 100 MB (§14.2).
- `googleToken()` reuses the personal Google sign-in and its account hint. Name the account on the Archive card before
  uploading ("Archive to <account>'s Google Drive"), with **Use another account**. Done, with a sign-in of its own
  kept in memory for the visit.
- `team.json` is read by `replaceAll()`, which replaces what it carries and marks deletions. It must leave out the
  lists the member lacks, `shifts`, `calSync` and `profile`, and its README says that importing replaces those lists
  in a personal Vdex.
- An `archive` request is signed by the device (§10.2).

**W**
- `org-privacy.html` says what the log holds and that after an admin deletes a team its log alone is kept 7 days.
- "Don't invite this address again" is worded as built: no more invitation emails; an invitation is still listed
  when that person signs in on the join screen.
- The guide says a member cannot sign in five new devices in one day, and why.
- `docs/organisations.md`: Workers Paid at stage B; `ORG_PLAN=paid` at the first payment; `ORG_PLACE=eu` tested live.
- The two new pages need a Content-Security-Policy `meta` tag (`tools/stage-site.mjs` refuses a page without one), an
  entry in `PAGES`, and spec 99's exact list of published files.
- The guides say: Chrome on a phone with the Play app counts as the Play app (§12.9); being added needs a teammate's
  Vdex open, or the join link (§11.3).

**As built by D2, X1, S2, U1 and C** (the differences are taken into the sections named; these are what is left to
say)
- D2: `space.js` keeps internals C relies on (`team._.ridKey`, `ring.bookings.blind`, `sync.tail`, `run`, `leader`,
  `byMsg`, `req('room')`, and since X2 `tail`). They are not §25's interface: a change to one is said to C's owner
  first.
- X1: more than 1,000 refused messages in a row can still hide what is below them from a device (`GAP_PAGES`, 20
  pages): left for the final review (below).
- U1: the start-up budget stands at shell 3,527 of 4,000, `boot.js` 5,800 of 6,000 bytes, the `org: people` block
  of `styles.css` about 1,102 of 1,500 (`markerBlockBytes`); `js/org/shell.css` is a separate file of about 4 KB that
  `BUDGET` sets no cap for.
  `sw.js`'s `ORG_SHELL` must list `boot.js`, `where.js`, `shell.js`, `first-use.js`, `account.js` and `shell.css`.
- U1: no Leave is offered under the history alert (the device cannot sign it: Check again first, or the admin removes
  the member). A join refused at a start is cancelled, and said in words.
- C: `chat.css` loads itself; the `org: chat` block of `styles.css` is unused (X3b takes it out).
- C's three asks of U1 are met (§5.6): `start()` as `Promise.resolve(m.start()).catch(…)`, the totals from
  `chat.unread()`, the Team tab's dot from `archive.waiting()`.

**As built by U2, U3, X2 and the press fix** (taken into the sections named)
- X2, on rulings-7: the device's own billing view on every road, with `sell` and with Stripe's ids only for an
  admin's device that is not a store app (§12.5, §9.8, §10.2); `leave.pending()`, `leave.cancel()` and
  `start.discard()`, with every tab told (§5.7, §11.5, §11.7); a follower's chat through the leader (§5.7); an
  `uncancelled` entry taken off when a later cancellation succeeds (§10.6); the 404 rule (§10.11); the wider
  cancellation confirmed (§12.3); "Archive without them" (§14.2); the room's change counter `v` and uploads no message
  names (§10.2, §10.4, §14.2); `append()` split into `verify()` and `commit()` with `onEnd` between (§7.5); the
  Meter's test peek with `lastweek` and `owed`, and `org.flush()` (§25.17); `x.recheck` renamed `x.typed` (§25.9);
  `epoch-old` traced and fixed (a version served before was kept sealed, and is now opened with `served`: §22.5's
  note on refusing older epochs, §25.10);
  the money part drawn as none (§8.8); the 138 flake, to its root: one object's alarms run one at a time, and the
  specs run what is due before they move the clock (§25.17).
- U2: the Team page and its sheets (§15.4, §25.24); the words of §12.7 for every cause; the noon rule in the words
  (`lastDay`); no PIN on the device, no PIN asked; Keep mine and Problems for the visit; the 80% line under Usage
  (§16.1); desktop Buy through the website (§12.9).
- U3: the personal modules kept to the personal space (§5.3), Settings and the licence in a team (§15.2), and §25.25.
- The rename fix (`work/org-u3`, merged): `redrawKeeping()` keeps the selection when the text is the same (§25.26).
  The same fault is in `release-1.6`.
- The press fix (`work/org-u3fix`, being checked): `unpressed()` (§5.6, §25.26).

**What X3a, X3b and W build against**
- **Notices** (`team.notices()`, `seen(id)`, the `notice` event). Kinds and fields, with suggested words:
  - `history` `{ did, mid }`: "<name>'s device and this device do not agree about the team's history. If <name> did
    not do this on purpose, tell your admin." (the shell's words, `noticeText()`); one id per member per day;
  - `ahead` `{ did, mid }`: "<name>'s device sent something that names team history the server has not shown this
    device. Tell your admin.";
  - `device` `{ mid, did, via, safety }`: "A new device joined as <name>. Its safety code is <code>. If you did not
    expect this, tell your admin.";
  - `gave-keys` `{ mid, did, safety }`: "This device let <name>'s new device in and gave it the keys to their pages.
    Its safety code is <code>.";
  - `join` `{ mid, did, req, safety }` (the admin, in strict mode or for the admin's own device): "<name> asks to add a
    device. Compare the code <code> with them, then Let in or Refuse.";
  - `deleted-over` `{ rid }`: "Something you deleted had been changed by someone else. It stays deleted.";
  - `lost-key` `{ s, e, did, mid }`: "A new key for <page> never reached this device. Vdex is making another.";
  - `wrap-refusals` `{ by, to, n }` (the admin): "<to>'s Vdex refused keys sent by <by>'s <n> times.", with the
    button that takes them again (`POST wraps/refuse` with `clear`);
  - server notes `{ kind, what, mid, at }`: the only kind is `mail-failed` ("The <invitation> email could not be
    sent."). A kind this build has no words for is still shown, never dropped.
- **The alert**: `team.on('alert')`, `why` one of `log`, `fork`, `rollback`, `chain`, `removed-unproven`,
  `ended-unproven` (`head` is no longer raised). **Check again** calls `team.recheck()`: on `true` redraw (the event
  is `change` with `log: true`); on `false` keep the alert; on `ApiError`, say the server could not be reached.
- **Invitations**: `admin.invite()` answers `mail: 'sent' | 'cap' | 'full' | ''`; `admin.resend(mid)` answers
  `{ sent, left, mail }`. For `full`: "<address> has too many open invitations, so this one was not emailed. Send them
  the link instead." For a `hole` there is no notice to word. A message to an archived room fails with `not-found`.
- **Billing**: draw prices, Buy and Add seats only when `window.vdexTeam.sell()` is true. Every road brings the
  device's own view, `sell` included (§12.5); an admin's screen that needs Stripe's ids asks `team.lookBilling()`.
  `POST buy`'s `why: 'link'` reads: "Your payment can still be completed at Link, where you paid. Do that instead of
  paying again." Open the answer's URL as a top-level page within 10 minutes, and ask `GET billing` again when the
  person comes back: it finds the payment even with no event. `lateEnds` is the day a failing payment stops counting.
  The delete-team screen says: the subscriptions are cancelled at once; nothing is refunded automatically (the owner
  may refund); if Stripe refuses, the admin gets an email saying how to stop it at Link.
- **U1's places**: the Team page is `js/pages/team.js`'s export `team = { id: 'team', label: 'Team', icon: '🤝',
  render(root), line() }` (the shell stands in while it cannot load); `window.vdexTeam` (§5.6, §25.14) with its slots;
  `window.logiShell` (§25.15); `window.logiHook('booking', root, b, go)` and `('booking-row', el, b)`; the window
  event `'org-change'`.
- **The pages**: in the team space a record missing from its list after an update is a deletion for everyone,
  `db.deleted` or not (§8.8): no page may rewrite or replace a list in a way that leaves out records it did not mean
  to delete. Pages need no listener to redraw for the team (§5.6); a part that redraws on an event goes through
  `unpressed()`, reached from a module fetched later through a namespace import with a test (`U.unpressed ?
  U.unpressed(f) : f()`), since a name newer than 1.6.0 may not be imported by name.
- **C's exports** (§25.18, §25.19): chat and archive are reached through the shell's slots, never imported by the
  pages.
- **W**: the notices are the 8 kinds of §10.9, plain, with no price and one link; `deleted` has a form for a team its
  admin deleted; a sentence that a subscription is still charged is added to `readonly`, `last-week` and `deleted`
  when one is. Emails name the last day D; things happen at 12:00 UTC on D + 1. Chat shows only the seven picture and
  video kinds; anything else, an SVG or a web page among them, is only saved.

**In progress**

- **X3a**, the engine and the server (`work/org-x3a`):
  1. `lateEnds` worked out with `dayAfter`, like every other deadline (the noon rule; `billing.mjs` today uses
     `lateEnd(top)`, §12.5);
  2. the engine tells the other tabs when the log changes, so `members.js`'s own reread on the team's tab channel
     (`vdex-team`, §5.7) goes;
  3. no log entry signed or queued while the team is gone (`x.gone`);
  4. a conflict dismissed for good: Keep mine kept in the cache, cleared when the record changes again;
  5. a strict-mode join's notice marked seen when the log closes it;
  6. `space.js`'s read-only words as §12.7's, not "its subscription has ended" for every cause;
  7. `outbox.list()` names a record by its title or name and kind, never by its rid alone;
  8. a page given back after being taken away is filled again (`dropScopes` resets its cursor);
  9. `alarms.mjs`'s unused `onEnd` taken out; the deletion day's hold skips subscriptions already over; the owner's
     look flags a subscription taken as ended from 404s (`gone`), not only `missing`;
  10. three flakes, each to its root: 139 "fetch failed" after the oversize body; 133-org-sync's blind-key edit;
      133-org-sync's Remove from this device under load;
  11. `moved` stays a `409 conflict` with `why: 'moved'`; `proto.js` stays frozen.
- **X3b**, the screens (`work/org-x3b`):
  1. `account.js` exports `leave(T)`, used where U2's screens leave a team by hand;
  2. signing in again when the server answers `unauthorised`, keeping what waits to be sent, never in a loop;
  3. `team.line()` near the switch and where members type; the last week's sheet once when the space opens in a team's
     last week (§12.7);
  4. the unlink check in `shell.js` with a flag of its own, not the resource-timing list (which stops at 250 entries);
  5. the storage-quota sentence in `gear-import-ui.js` and `share-in.js` true for a team (the team's limit, the admin
     to ask);
  6. the unused `org: chat` block of `styles.css` taken out; C's asks checked (they are met, §5.6);
  7. `shell.js`'s `follow()` redraws the drum through `unpressed()`;
  8. `tests/desktop.mjs`: a vdex.crowmade.app link in the desktop app goes to `openExternal`;
  9. two flakes, each to its root: 134-org-pages' older linked Vdex; 135's long press on a message.

**Open, for the lead**
- The press fix: merge `work/org-u3fix` once its check's findings are fixed; X3a and X3b build on it.
- `tools/compat-any.mjs` gains `'js/util.js': ['unpressed']` in `NEWER` with the press fix: a name newer than the
  1.6.0 release, which the tool says is a decision somebody makes (§25.26).
- `redrawKeeping()`'s selection fault is in `release-1.6` too: whether to bring the fix there.
- `js/org/billing.js`'s `look()` asks `team._.req('billing')` and keeps its own copy, rather than calling
  `team.lookBilling()`, which X2 made for it (§25.24). It works; one way would be simpler.
- Spec 137 (around line 511) archives with no `v`: it passes only because that room's counter is 0.
- U2's admin look starts again on every billing event even while one is on its way (small).
- Unconfirmed against Stripe itself (§20.4 point 6, §24 item 8): a Managed Payments seller cancelling by the API;
  `charge.*` events reaching the webhook; `trialing` counted as paying; the mode check knows `rk_` and `sk_` keys
  only.
- `GET log` answers `entries`; the `removed` and `ended` proofs still carry `log` (rulings-7, 14: the design follows the
  code).

**Left for the final review** (rulings-7, 12)
- C18 in part: done since (final review, finding 24): no call to Stripe is made inside the team's queue (§12.3,
  `cancelq`).
- No per-scope backoff in `outbox.js` for a refused rotation: a rotation of `lostKeys()` refused for another reason
  than `wrap-refused` is tried again after every whole pull (§6.4).
- More than 1,000 refused messages in a row can hide older ones from a device (`GAP_PAGES`, 20 pages, §9.3).
- `gear-import-ui.js` (in no track's row today): close the 20-second Undo bar on the store's `'space'` event, and
  show "Undo that import" only when `last.done.sp` is the space shown (`store.spaceShown()`). Today both follow the
  person into the other Vdex; `undoGearImport()` refuses there, so nothing breaks, but the control is offered
  (report-U3-fix, item 5).
- A finished upload no message names is deleted 24 hours after it finished (§9.6), not kept until the booking's
  archive is confirmed as rulings-7, 9 put it. So "Archive without them" (§14.2) rarely meets one: whether that is
  what the ruling wanted, or the sweep should spare an upload whose room has a booking not yet archived.
- The admin's `end` with a cancellation Stripe refused: the email about the subscription still charged goes only if a
  notice place is free at that moment; otherwise nothing is sent and no `deleted-untold` line is logged (§10.9).
  Whether to log `org alarm deleted-untold` there too, as the deletion day does.
- `'ended'` is in `BILLING.states` (`proto.js`) and `js/org/billing.js` handles it, but the server never sends it
  (§12.5): a deleted team is known from its log. Harmless; whether to keep it.

---

## 23. Decided here

Where the notes did not say, this design decides. Each with its reason.

1. **Eight scopes, one for every page.** Every page that is off is locked by a key, not only held back by the server.
   The cost is a few more wraps at a rotation.
2. **P-256 for device keys (ECDSA and ECDH); Ed25519 only where the shop's key already signs.** Safari 15 and 16 have
   no Ed25519 or X25519 in Web Crypto, and a key the vendored library signs with cannot be made non-extractable.
3. **A device learns the switch from the licence's status answer**, which it already asks for; the desktop app from a
   flag in its installer. So with `ORG` unset there is no new request at all, and no start ever waits (PER-01, PER-02).
4. **A `#team=` link makes the page ask the server once.** It is the only thing that fetches organisation code while
   off, it shows and keeps nothing, and without it an invited person on a new device would meet the personal set-up
   first.
5. **Organisation files are left out of a personal device's offline copy** (`ORG_SHELL`, the `logi-org` cache), and
   **organisation styles are files under `js/org/`**. The two marker blocks in `styles.css` are kept to 1,500 bytes
   each. Together with the byte budget (16,000 bytes over the whole build, its baseline kept in spec 50) this is what
   makes PER-03 impossible rather than small.
6. **`js/providers.js` is not changed**: the Drive upload lives in `archive.js` and uses names the live build exports.
7. **The desktop app reaches `/org/` through its own local server.** `index.html`'s policy then needs no change (the
   socket is the page's own origin in every app), and the server sends no cross-origin headers for teams.
8. **The socket needs a 30-second ticket, checked before the team's object is touched** (SEC-05). Devices send over
   HTTPS only; the socket carries news one way, and read marks.
9. **Records are ordered by the server (compare-and-swap) and merged three ways; clocks decide nothing between
   devices.** The store's clock rules run unchanged underneath for display.
10. **On a true conflict, mine is kept and theirs is offered** ("Use theirs"), with a notice. Silent loss either way
    is worse than a question.
11. **A team id is the hash of its first entry**, so starting is idempotent and a device can check any log against the
    id it joined (PPL-01).
12. **An invitation claims nothing; only the person's own join does** (SEC-01), by one atomic claim in the address's
    Mailbox, which also closes the two-teams race.
13. **Sign-in answers are uniform**, and `left` counts the requester's own asks, so the screen can be honest about
    the limit without saying anything about the address (PPL-08).
14. **The day's emails are split into four shares** (4 codes to start, 10 codes to join, 8 invitations, 8 notices), so
    no kind can starve another, and an invitation works even when its email cannot be sent. Last-week warnings go
    first among notices.
15. **Trial abuse**: the trial mark ignores `+tags` and Gmail dots; an address whose trial is used can still start a
    team and pay (PPL-03). While `ORG_PLAN` is `free`, two more limits hold, as Worker variables the owner
    can change: 20 trial starts in 30 days for everyone, one per internet address (§12.2, §24).
16. **Brakes on everything unpaid** (8 GiB of files, 3 GiB of text, 60,000 requests a day while `ORG_PLAN` is `free`),
    so the cost before the first payment is bounded by construction, not by estimate (DOC-3). Since the measurements
    of track S1 that cost is Workers Paid's 5 USD a month from the beta on, and nothing beyond it (§16.2).
17. **"Six months" is 183 days.** "12 months" for the archive is the same day of the month a year on.
18. **`closed` and unset pause the clock**: alarms delete and send nothing, deadlines move by the time closed, and
    Stripe's events are still taken (DOC-6).
19. **A refund or dispute puts a team back where it would have been**, and a payment counts only with the team's own
    ticket (SEC-09).
20. **Hours, the calendar, backups and cloud storage stay personal.** The team's backup is Download everything, whose
    file imports into a personal Vdex.
21. **Team settings, the directory, templates, billing settings and the archive are the admin's to write.** Everything
    else on a page is editable by whoever has the page, as the owner's "view settings" says.
22. **Device labels and kinds are sealed records, not log entries**, so the server and the log hold less (DOC-8).
23. **The existing terms and privacy pages are not touched in this build.** The organisation gets its own notice and
    terms, unlinked while off; the sentences to scope in the existing pages wait for the compliance release
    (decision 16 and the brief).
24. **The terms version a client knows is accepted while it is in `ORG_TERMS_ACCEPTED`**, and the admin is asked again
    (a `terms` entry) when a newer one exists, so an older desktop app is not locked out by a new version.
25. **New classes and ids begin `org-`** (the switch is `#orgSwitch`), which is how spec 140 can prove none is drawn.
26. **A join request rides in its socket frame**, and a repeat is no new request (SEC-02).
27. **Up to three admins on Enterprise (B6), one otherwise.** The primary admin (the log's `admin`) keeps the recovery
    key, ending the team, new terms and their own devices; the others are members whose role is `admin`, made and
    unmade by the `admins` operation, and each takes a seat. The primary hands over by stepping down to another admin,
    who accepts with a new recovery key in the same batch, so the old key opens nothing written after it. The recovery
    key is still the answer to a lost admin device.
28. **The owner beta leaves the released desktop app out**; the owner's own build is started with `VDEX_ORG=1`
    (DOC-4).
29. **An admission needs the device's own signed request, and the server's record that the member's address asked**
    (§7.3, §7.5). Either alone leaves a way to sign a device in under someone else's name.
30. **A device believes the log, never the server's word.** Removal and the team's end are believed only from verified
    entries; a device's copy of a team is deleted only by the person's tap (§7.6, §11.7).
31. **Decision 5 stands as the owner made it**: any open member's device lets a signed-in device in and gives it its
    keys. The tightening a reviewer proposed (keys only from an admin's or the member's own devices) is not adopted;
    it is the owner's to choose later (§24). What automatic admission gives a hostile server is said plainly in §3.4.
32. **A record names its team and the version before it; a message names its team and the message before it.** That is
    what makes §3.4 point 6 true as worded.
33. **Hashes leave signatures out; key checks and head marks are 22 characters; private keys travel as `d`.**
34. **Recovery removes the admin's other devices** and is not held to the device limit; making a new recovery key
    re-wraps everything and makes every scope due.
35. **Any member's device may sign `lapse`**, wraps are kept per sender, and refusals count against the sender.
36. **Log time is `max(clock, last + 1)`**, with only an upper bound at the server, so a slow clock can always append
    and a start can be sent again hours later.
37. **Nothing is dropped when Vdex is hidden.** The lock keeps its own key in memory then, so dropping the team's
    would protect nothing and would break uploads, the camera and the Google window. At the lock the socket closes
    and sending pauses.
38. **`FOREIGN` fields**: a device that lacks a page keeps the ids a record holds for it exactly as they were.
39. **While a team shows, the store's licence questions are answered by the team**, and the personal licence's bar
    steps back.
40. **The first start waits up to 2 seconds for the licence's status answer before the walkthrough** (the lead's
    ruling), so the first-use question comes first where organisations are on.
41. **`ORG_PLACE` is set once and never changed**; tests run `auto`.
42. **Tokens and tickets are signed with `ORG_TOKEN_SECRET`**, which can be changed; `ORG_SECRET` cannot.
43. **Ten tracks, not six**, with `mail.mjs` in S1 (sign-in codes cannot be built or tested without it) and the
    notices in S2; one spec file per track where two share a number.
44. **A team that never paid and never had a trial is deleted after 14 days**, with one email 3 days before. Decision
    3's six months are for teams that were used.
45. **`after` is `[seq, id, mid]`, with a rule for a hole**: a device that has that part of a room and finds nothing
    at the number fetches again, and then alerts. Without it `after` would pin nothing.
46. **A new device cannot drop its member's older devices for 24 hours**: the server's check, by its own clock
    (`too-new`), because the reducer has no clock. It holds only with an honest server, and the design says so.
47. **Wrap refusals are counted per sender and refuser**, so a device that lies about good wraps silences only itself.
48. **Expiry is judged by real clocks**: the server's for an admission and a `lapse`, the device's own for deciding to
    sign a `lapse`; the trial's days run from the server's clock. Log times order entries and nothing else.
49. **An unknown address gets a phantom code** with the same tries, so sign-in answers cannot tell it from a known
    one.

---

## 24. For the owner

In plain words. Each has a recommendation; nothing here stops the build.

**To do**

1. **The storage bucket, before the first dark publish.** Create the R2 bucket `vdex-org-files` with the EU
   jurisdiction, and check the publishing token can use it. If Cloudflare will not make an EU bucket on this account,
   say so and teams will use Cloudflare's default placement instead. Whichever it is, it is fixed for good once the
   first team exists.
2. **Two secrets in Cloudflare**: `ORG_SECRET` (never changed afterwards) and `ORG_TOKEN_SECRET`.
   **And, before your own beta: move the Cloudflare account to the Workers Paid plan, 5 US dollars a month.** You
   decided to stay on the free plan until the first team pays. That cannot hold: the team server was measured, and
   its heavier requests need 13 to 15 thousandths of a second of processor time and more, where the free plan allows
   10 (Cloudflare's own figures, read 2 December 2026). So the 5 dollars a month start with the beta. They are the
   only cost before the first sale, and the first paying team covers them many times over. Leave the setting
   `ORG_PLAN` at `free` until the first team has paid, then set it to `paid`: it keeps the limits on unpaid teams.
   In the beta, set `ORG_PLACE=eu` before anything else and check live that teams are really kept in the EU (the
   checklist's point 5): no test can.
3. **Stripe, in writing, before selling**: that the tax code for hosted software for business suits both products;
   how VAT is handled for a business buyer when no VAT number is taken; whether the Billing fee of 0.7% applies.
4. **The lawyer**: a review of the organisation terms (`org-terms.html`) with the data processing annex, and of the
   organisation privacy notice (`org-privacy.html`). Nothing is switched on for customers before that.
5. **An independent security review** of three files (`keys.js`, `log.js`, `envelope.js`) before selling.
   Recommended: every mistake there is a security mistake.
6. **Apple and Google, in writing**, before teams can be started inside the store apps.
7. **A sender address for team emails** (a `teams` mailbox at vdex.crowmade.app, verified in Resend), or say the
   licence's sender should be used for both.
8. **Stripe's set-up for teams**, first in the sandbox at your beta, then in live mode: the two Payment Links; a
   restricted key with exactly Checkout Sessions: Read, Invoices: Read and Subscriptions: Write; the webhook with
   Snapshot payloads and its 12 events; and Revenue recovery set to cancel a subscription when every retry fails. The
   steps are in §22.4. "Write" is there so the server can stop charging for a team that is deleted, or for a payment
   that bought nothing; it is used for nothing else. Two things only Stripe can answer, to find out in the sandbox
   before selling (§20.4 point 6): **whether a Managed Payments seller may cancel a subscription by the API** (if not,
   the server goes on as if it could only read, and you stop such subscriptions by hand from your list), and
   **whether the `charge.*` events (refunds and disputes) reach the webhook** under Managed Payments.

**To know**

9. **Being added to a team needs a teammate's Vdex to be open**, because only a teammate's device holds the keys. An
   invited person signs in and then waits until anyone in the team next opens Vdex (usually moments; overnight if
   nobody does). The **join link** has no wait, so the invitation sheet shows both ways side by side.
10. **How new devices are let in.** As you decided, any open teammate's Vdex lets a signed-in device in. The price: a
   dishonest server could let in a device of its own under a teammate's name, and read the pages that person has,
   until the admin changes the keys. The Vdex that let it in shows a notice, and no other does. It could do this more
   than once. Admin rights, and pages only the admin has, are never exposed this way. A stricter choice is possible
   later: a new device gets its keys only from the admin's devices or the person's own. Then the server can gain
   nothing unseen, but a new member's first join waits for the admin's Vdex to be open (no tap needed). Teams that
   want certainty today use the join link, or turn on "Approve each device myself" and have the code read out.
11. **Free trials have two extra limits until the first team has paid**: 20 trials started in any 30 days for
    everyone, and one from one internet connection in 30 days. They keep the cost before the first sale at the 5
    dollars a month and no more. They are settings you can change, and they end when you set `ORG_PLAN` to `paid`.
12. **A team started after its free trial was used, and never paid for, is deleted after 14 days**, with one email 3
    days before. (The six months of read-only are for teams that were really used.)
13. **30 team emails a day is small for a public launch.** It is enough for the beta. Sign-in codes and invitations
    stop for the day when their share is used (people already signed in are not affected, and an invitation still
    works without its email). Consider Resend's paid plan at the public launch, not only "when needed".
14. **On an Android phone that has the Vdex app, Chrome also counts as the app**: a team can be joined and used there,
    but not bought. Buying is on a computer, or on a phone without the app.
15. **A lost device should be removed from the team at once.** A short PIN does not protect a copied phone for long.
16. **A person can add at most about four devices in one day**, because each needs a sign-in code and an address gets
    4 a day. The screens say so and when to try again.
17. **"Don't invite this address again"** in an invitation email stops the emails. If that person later chooses to
    sign in to join, an invitation that is waiting for them still works.
18. **After you delete a team, the list of who was in it is kept 7 more days**, so teammates' devices can check the
    team really ended. Everything else goes at once.
19. **The server cancels subscriptions, and never refunds.** When a team is deleted (by its admin or for not being
    paid for), every subscription of it is cancelled at Stripe first, so nobody is charged for a team that is gone.
    A payment that bought nothing is cancelled too: one for a team that is gone, one under a purchase ticket already
    spent or never good, a second base beside one that runs on, and an older base that was refunded. What a buyer
    should have back is listed in your tool, under "Money to give back"; you refund it in Stripe by hand and mark it
    "Taken care of". If Stripe ever refuses a cancellation, the subscription is listed as still being charged. For a
    team being deleted, the team is still deleted, and the admin is emailed how to stop it at Link (when the admin
    deleted it, only if a notice place is free at that moment, §10.9); for a payment that bought nothing, nobody but
    you is told. The log lines that need you (§10.10, and `docs/organisations.md`) say when this happened.
20. **Deadlines fall at noon, UTC, on the day after the date an email names** (§12.5), so nobody anywhere loses a
    day. After a maintenance stop, every deadline moves on by the time stopped and one day more.

---

## 25. Interfaces between tracks

What each module exports, exactly enough for one track to build against another's stub. Names, arguments, results
and errors are fixed here; a change is a change to step 0. Everything asynchronous returns a Promise (written `→`
with the resolved value). Bytes are `Uint8Array`; `b64u` strings where they cross JSON.

§25.1 to §25.6 are **as track K built them**, with X1's changes (specs 130 and 131 hold them in Node, Chromium and
workerd). §25.7 to §25.13 are as D2 and X1 built them, §25.14 and §25.15 and §25.20 to §25.23 as U1 built them, §25.18
and §25.19 as C built them, §25.16 and §25.17 as S1 and S2 built them, §25.24 and §25.25 as U2 and U3 built them,
and §25.26 as U3 and the press fix built it. X2's changes are in each (§25.9 to §25.11, §25.16, §25.17, §25.19).
Each was checked against the code of `work/org` after X2's merge on 3 December 2026; where the code and this section
differ, the code wins and this section is corrected.

Errors are classes with a `code`: `OrgLogError` (`log.js`), `EnvelopeError` (`envelope.js`, a code of `REFUSED`, and a
`detail`), `MergeError` (`merge3.js`: `depth`, `shape`), `KeyError` (`keys.js`: `format`, `sig`, `open`, `kc`),
`ApiError` (`api.js`: a code of `ERR`, or `offline`, `timeout`; with `status`, `retry`, `body`), `CacheError` (the
class is in `idb.js`, which throws `locked` and `gone`; `space.js` throws `tab` when it opens the team, in `resume()`
or after a start, join or recovery, §5.7). An `EnvelopeError` carries `by` (the signer's device) only for a
disagreement about history (§7.6), and is raised only after the signature has been checked.

### 25.1 `js/org/keys.js` (K; used by S1, D2, U1)

What is a b64u string: public keys, `sig`, `ct`, `bundle`, `pack`, a file's `key` and `nonce`. What is a `Uint8Array`:
a scope's `key` and `blind`, ring keys, a link's `secret`, chunk bytes. A function that reads bytes takes either form.

```js
// synchronous
b64u.enc(bytes) → string                 b64u.dec(string) → bytes            utf8(string) → bytes
        // dec and utf8 are strict: padding, another alphabet, stray bits or a lone surrogate throw KeyError('format')
canon(value) → string                    // throws KeyError('format') for what has no one form (§6.1)
newScope() → { key, blind }              // two Uint8Array(32)
readSecret(text) → string | null         // the secret as 8 groups of 4 with single spaces; any spacing and case in; O→0, I and L→1
readLink(fragment) → { tid, mid, secret } | null
// asynchronous
sha256(bytes) → bytes                    hashOf(obj) → string (43)           // b64u SHA-256 of utf8(canon(obj without sig)), in full
newDevice() → { did, pub: { sign, dh }, jwk: { sign, dh } }                 // jwk is for the sealed cache only
openDevice(jwk, pub) → Device            // throws KeyError('format') when the private numbers are not those of pub
  Device = { did, pub: { sign, dh }, sign(purpose, obj) → sig }             // frozen. purpose: a key of SIGN. The dh private
                                                                            // key never leaves keys.js: only unwrap() uses it
verify(signPub, purpose, obj, sig) → boolean   // false for anything malformed; throws only for a purpose not in SIGN
        // sign() and verify() both leave a top-level `sig` out of the object
didOf(pub) → string                      // imports both keys: a point off the curve throws KeyError('format')
kcOf(key, blind) → string (22)           blindOf(blind, rid) → string (22)    // kc covers the key and the blind key
blindAt(entry, e) → blind                // the blind key to hand on with epoch e (entry.blinds[e], else entry.blind)
ringWith(held, e, key, blind) → { blind, keys, blinds? }                    // a ring entry with epoch e added; `blinds`
        // holds any epoch made with another blind key than the lowest epoch's
wrap({ tid, s, e, key, blind, to, toDh, by: Device }) → { s, e, to, by, ct, sig }
unwrap(wrap, { tid, me: Device, byPub, kc }) → { key, blind }               // kc: state.kcs[s][e]; without one, KeyError('kc')
        // checks in order: signature ('sig'); recipient and layout, opening ('open'); the key check ('kc').
        // Anything malformed is 'open', so every failure is a word of WRAP_REFUSALS
safetyCode(tid, did) → '12345 67890 12345 67890 12345'
newRecovery() → { secret, pub: { sign, dh }, kc, bundle }                   // secret: 8 groups of 4, single spaces
openRecovery(secret, bundle, pub) → Device (did 'recovery')                 // proves d matches pub (sign and verify; an ECDH
        // round trip); checks pub.kc too when it is given. throws KeyError('open')
newLink({ tid, mid }) → { url, pub: { sign, dh }, pack, device: Device (did 'link:<mid>') }
        // url is always https://vdex.crowmade.app/index.html#team=…; a test on localhost takes the fragment from it
openLink(secret, pack, pub, mid) → Device                                   // the same proof. throws KeyError('open')
```

### 25.2 `js/org/envelope.js` (K; used by D2, C)

```js
sealRecord({ tid, me: Device, head: { n, h }, ring, rid, ver, pv, body, at }) → { s, k, ver, e, f, ct }
        // body null: a tombstone. Seals with the highest epoch in the ring.
        // throws EnvelopeError('size' | 'epoch' | 'kind' | 'shape' | 'format'): whatever a reader would refuse
openRecord({ s, k, ver, e, f, ct }, ctx) → inner                            // throws EnvelopeError(code of REFUSED, detail)
  ctx = { tid, ring, stateAt(n) → state | null, headAt?(n) → h (43) | null, floor(k) → ver, held(k) → { ver, hn, ct } | null }
        // ctx callbacks may answer at once or with a Promise. stateAt(hn) null → 'ahead'. Without headAt, the state's
        // own head is used. A wrong hh → 'writer' with detail 'head' and `by` set (a history notice, §7.6).
        // floor(k): the version must be above it (re-opening the cache: pass one below the held version)
sealMessage({ tid, me, head, ring, room, id, ver, after, mid, text, mentions, files, reply, edited, gone, sys, at })
        → { room, id, ver, e, f, ct }                                       // the field rules of §9.2; throws as sealRecord
openMessage({ room, seq, id, ver, mid, e, f, ct }, ctx) → inner             // seq and mid are needed. 'hole': fetch again, reopen
  ctx adds: heldAt(room, seq) → { id, mid } | null | undefined              // null: that part is fetched and nothing is there;
                                                                            // undefined: not fetched
            heldMsg(id) → { ver, mid, after } | null, floorMsg(id) → ver
  after: [seq, id, mid]                                                     // [0, '', ''] for none
pvOf(ct) → string (16)
newFile() → { key, nonce }                                                  // synchronous; b64u strings (32 and 8 bytes)
sealChunk(file, fid, i, n, bytes) → bytes      openChunk(file, fid, i, n, bytes) → bytes      // i from 0; throws 'size' | 'format'
ring: { [scope]: { blind, keys: { [epoch]: bytes } } }                      // what D2 keeps in meta.ring
```

### 25.3 `js/org/log.js` (K; used by S1, D2, U1, U2)

```js
// asynchronous (everything that checks or makes a signature)
genesis({ me: Device, admin: { mid, ah }, recovery: { sign, dh, kc }, kcs: { [scope]: kc }, terms, at }) → { entry, tid }
append(state, me: Device, op, body, at) → entry       // builds and signs only: n, prev, t, at = max(at, last at + 1), sig.
                                                      // The caller runs reduce(). `me` may be the recovery Device, or the
                                                      // new device for an admit via link
reduce(state | null, entry) → state                   // throws OrgLogError. The state is deeply frozen
verify(entries, tid) → state
stateAt(entries, n) → state                           // replays with full verification: keep states by number, do not call it often
checkWrap(state, wrap) → true                         // throws OrgLogError('bad-wrap') with .why 'sig' | 'writer' (the words of
                                                      // the refuse route): sender, recipient, epoch, the header's s and e, signature
joinRequest(me: Device, { tid, mid, terms, at }) → req                      checkJoin(req) → boolean
linkProof(link: Device, { tid, mid, did, prev }) → string
// synchronous
scopesOf(state, did) → scope[]                        roleOf(state, did) → 'admin' | 'member' | null
memberOf(state, did) → mid | null                     recipient(state, id) → { dh } | null   // a did, 'recovery', 'link:<mid>'
holders(state, scope) → id[]                          // devices, 'recovery', and open links that carry the scope
dueFor(state, did, now) → [ { do: 'lapse', mid } …, { do: 'rotate', s } … ]                  // lapses first
needs(state, have: [ { s, e, to } ]) → [ { s, e, to } ]                     // the maker of a key too, until `have` holds its own wrap
```

While a recovery waits for its new key (`recovery.used`): `'recovery'` is not among `holders()`,
`recipient(state, 'recovery')` is null, and `dueFor()` is empty for every device (the recovered device appends
`recovery` first; the scopes are due after that).

`OrgLogError` codes, by rule of §7.3: 1 `chain` (`n`, `prev`, `t`), `time` (`at`); 2 `signer`, `sig`; 3 `admin` (also
the admin removed or leaving, and `pages` for the admin); 4 `member` (the `mid` is not new), `pages`, `expired` (`exp`
too far); 5 `member` (no such member, or gone), `devices`, `format` (the id does not match the keys, or a key is off
the curve), `known-device`, `expired`, `req`, `via`, `proof`; 6 and 7 `member` (a `drop`, `pages`, `uninvite` or
`lapse` of something not there; `remove` of someone still invited: that is `uninvite`), `time` (`lapse` before
`exp`); 8 `not-due`, `epoch`, `signer` (a `rotate` by a device that does not hold the scope); 9 `recovering`; 10
`ended`; anything malformed `format` (also: a genesis whose `admit` is not `'auto'`; a `recovery` entry whose keys are
the current ones); `checkWrap` `bad-wrap`. The server answers `bad-entry` with `{ why: <code> }` (and `devices` as
itself).

### 25.4 `js/org/merge3.js` (K; used by D2)

```js
merge3(kind, base, mine, theirs) → { merged, conflicts: [ { path, mine, theirs } ], gone: null | 'mine' | 'theirs' }
        // synchronous. base, mine, theirs: a body, or null for deleted. throws MergeError('depth' | 'shape')
```

- `path` is an array of keys and row ids. A conflict's `mine` or `theirs` is `undefined` for a deleted row.
- `gone`: `'theirs'`: they deleted and I edited, `merged` is mine. `'mine'`: I deleted and they edited, `merged` is
  null. `null`: deleted on one side and untouched on the other, or on both.
- `updatedAt`, `editedAt` and `upd` take the later value and are never a conflict.
- A booking's `shared.rows.strips` is joined, as `mergeBooking()` does.
- A log's notes, script and deletion marks follow `mergeLog()` exactly (with no global marks). Its other fields merge
  three ways, so both sides' changes are kept where the store would take the newer copy whole.

### 25.5 `js/org/split.js` (K; used by D2)

```js
// all synchronous
split(kind, record) → { core, money }                 // money null where the kind has none, or nothing to move.
                                                      // A row with no id loses its money fields (form-made rows all have ids)
join(kind, core, money) → { record, dropped: [name] } // dropped: money found in a core, as 'budget' or 'hires.rate'
foreign(kind, record, before, scopes) → record        // FOREIGN fields of scopes not held, taken from `before`; with no
                                                      // `before`, the record as written. crewStatus and crewCall: only the
                                                      // entries whose key is not one of record.hires[].id (§8.8)
kindOfList(list) → kind | null                        listOfKind(kind) → list | null
```

### 25.6 `js/org/shape.js` (K; used by D2)

```js
check(kind, body) → { ok: true, body } | { ok: false, why }   // synchronous; never throws; body cleaned of inert keys and
                                                              // of lone surrogates (U+FFFD); why: the place, as 'booking.crew'
```

Known fields are checked leniently (a number may be `''` or short text, as forms leave it). Fields no table names
pass as plain data. The money kinds take only the fields of `MONEY_SPLIT`.

### 25.7 `js/org/api.js` (D2; used by U1, U2, C)

```js
request(name, { params, query, body, bytes, signal, quiet, head, method }) → json | bytes  // name: a key of ROUTES
        // throws ApiError. `head`: this device's verified log head, sent as X-Org-Head; `method`: only where a path
        // has more than one (DELETE). Adds the token; waits and retries on `busy` up to TIMES.busyWaitMs; refreshes a
        // token near its end. A refused refresh does not sign the device out when another tab already holds a newer one
status({ fresh }) → { mode, apps, v, min, terms }     // GET /org/status, kept for TIMES.statusTeamMs
signIn.kind                                           // 'web' | 'play' | 'ios' | 'desktop': the shell sets it before
                                                      // the first sign-in (otherwise guessed from the desktop bridge
                                                      // and Capacitor's platform)
signIn.start(email, purpose) → { left }
signIn.verify(email, code, purpose, me?: Device) → { ...session, role, invitations }  // role: null when not in a team
session() → { token, exp, ah, mid, tid, aat?, days? } | null   signOut()   // aat, days: the last real sign-in and the team's session length (B6)
sessionEnd(session) → ms | null                       renewWindow(session) → ms   // B6: when Vdex asks to sign in again; how long before a token's end it is renewed
signedOutWhy() → '' | 'session'                       // B6: why the server last ended this device's sign-in, if it said
followDays(days, tid?) → boolean                      // B6: the team's session length as GET policy says it now, kept with
                                                      // this sign-in (its end, notice and renewal window follow it at once)
held(name, fn) → { done: Promise, cancel() }          // §11.6: kept in meta.held; retried on `online`, a timer, next start
held.names() → [ name ]                               // what is held, so whoever asked can give fn again at a start
online() → boolean                                    on('online' | 'offline' | 'signed-out', fn) → off()
ApiError                                              // the class
```

### 25.8 `js/org/idb.js` (D2; used by C for `blobs` and `msgs`)

```js
open() → Db                                           // throws CacheError('locked') with no key, ('gone') if deleted
CacheError                                            // the class; ('tab') is thrown by space.js, not here: resume()
                                                      // and opening the team after a start, join or recovery, where a
                                                      // second tab without Web Locks cannot open it (§5.7)
Db = { get(store, key) → value | undefined, put(store, key, value), del(store, key),
       all(store, { from, to, limit, reverse, keys }) → [ { key, value } ],  // keys: true → [ { key, size, at } ]
       tx(stores, fn(t) → result) → result,           // one transaction, atomic for its writes; t has get, put, del
       close() }
destroy() → void                                      // deletes logi-team; every tab's Db closes
exists() → boolean
```

### 25.9 `js/org/space.js` (D2; used by U1, U2, U3, C) and the store's stand-in

What `store.showSpace()` takes (D1 builds against this, with a stand-in in its spec):

```js
{ id, db, gate(opts) → boolean, can(what) → boolean, allows(what) → true | string, changed() → void }
```

The engine:

```js
resume() → Team | null                                // from logi-space and the cache; no network
current() → Team | null
start.draft({ name, email }) → { secret }             // makes everything locally; nothing sent
start.confirm(typed) → { ok: true } | { ok: false, group }                  // group: the first wrong group, 1 to 8
start.send() → held                                   // POST /teams; resolves to Team
start.pending() → boolean                             // a draft that was confirmed and not yet answered
join({ tid, mid, link }) → 'waiting' | 'strict' | Team                      join.pending() → { tid, mid } | null
join.wait() → Team                                    join.cancel()            // a join that waits: its end, or let go
start.discard() → boolean                             // true: the start was thrown away; false: it had reached the
                                                      // server first (the team is open). Stops the start on its way,
                                                      // deletes the draft, and a cache left with no team and no join
leave.pending() → boolean                             // a leave waits on this device (this visit, or held from before)
leave.cancel() → boolean                              // "Stay in the team": true when stopped; false when the server
                                                      // had taken it. Clears meta `held`, tells every tab
                                                      // { t: 'leave-cancel' } (§5.7)
recover({ tid }, typed) → Team                        // then team.admin.newRecovery() must follow
show(on: boolean)                                     // binds or unbinds the store; called by the shell only
leave() → held                                        remove()                 // remove(): this device's copy, on a tap
```

```js
Team = { tid, name, me: { mid, did, role, pages, safety }, state, db, billing,
  gate(opts), can(what), allows(what), changed(),     // the store's stand-in, above
  members() → [ { mid, name, email, role, pages, state, exp?, link?, devices: [ { did, label, kind, safety, me } ] } ],
  member(mid), head() → { n, h },
  on(event, fn) → off(),   // 'change' ({ rids, log }), 'unread', 'billing', 'refused', 'conflict', 'notice', 'gone',
                           // 'alert', 'sync'. 'gone' { why: 'removed' | 'ended' | 'alert' | 'left' } ('left': this
                           // device's copy is going, by a leave, a removal from this device or an erase, in this tab
                           // or another); 'refused' { why, rid? | k? | room?, id?, wrap?, item?, by? } (`by`: the
                           // signing device, for a refusal about history or an item ahead of the log)
  notices() → [ { id, kind, at, seen, … } ], seen(id),                      // the kinds: §22.5
  recheck() → boolean,                                // "Check again" on the history alert (§7.6); throws ApiError
  lookBilling() → billing,                            // GET billing, written into team.billing as every road's view
                                                      // is (§12.5): the one way for a screen to ask for it
  conflicts() → [ { rid, fields } ], useTheirs(rid, path), notSaved() → [ … ], retry(id), discard(id),
  pending() → { n }, usage() → { text, files, quota: { text, files } },
  rooms() → [ { room, seq, read, n, mention } ],      // every room this device knows of
  numbers: { next(kind) → n | null, set(kind, n) → n },  // null: offline, busy, server, closed or read-only: it waits
  archiveDue() → [ booking ],                         // the admin's; [] for a member
  archived() → [ arch ],
  admin: { invite({ email, name, pages, link, mail = true }) → { mid, link?, mailed, mail: 'sent' | 'cap' | 'full' | '' },
           resend(mid) → { sent, left, mail? }, uninvite(mid), pages(mid, pages),
           remove(mid), drop(did), admit(req), refuse(did), settings({ admit }), rename(name),
           archive(id, { how, size, where = '', v = 0 }) → { ok, freed },     // v: the room's change counter as
                                                      // read (§10.2); ApiError conflict, body.why 'moved', when it moved
           newRecovery.draft() → { secret }, newRecovery.confirm(typed), end(code) },
  my: { drop(did), label(text) },
  _ }                                                 // internals C uses (§22.5); not an interface
```

Every `admin.*` and `my.*` call resolves when the server has taken it, and throws `ApiError` or `OrgLogError`.
`team.billing` always carries `sell` (§12.5). Internals renamed or added since D2 (`_`, not an interface): `x.typed`
(was `x.recheck`: something was typed while the cache was read), `x.tail(room)` (a room's newest page, through the
leading tab), and the tab messages `{ t: 'sync', why }` and `{ t: 'leave-cancel' }`.

### 25.10 `js/org/sync.js` (D2; used by C)

```js
pull(team, { why }) → { recs: [rid], rooms: [room], log: n }                // verify, keep, assemble, emit
room(team, room, { before, limit }) → [ message ]     // opened and verified, oldest first, this device's unsent ones
        // after; from the cache first, then the server (the leading tab only); an archived booking's room: []
message = { room, seq, id, ver, mid, at, text, mentions, files, reply, edited, gone, sys, mine, pending, failed }
exportPages(team, onPage(page)) → void                // GET …/export, page by page, opened:
        // page = { recs: [ { rid, ver, at, by, body | null } ], msgs: [message], rooms, files, refused }
        // on the last page: rooms [ { room, seq, v } ] (a room with a counter and no message: seq 0), and files
        // [ { fid, room, msg, size, n } ] for every finished upload in the member's scopes (msg null: an upload
        // no message names). (A room's newest page is the internal x.sync.tail(room); a tab that follows asks the
        // leading tab through x.tail, §5.7)
assemble(team) → void                                 // rebuilds team.db from verified records
```

Inside (not an interface): `takeRec(x, rec, { served })` opens one record from the server. With `served` (a version
this device was served before and kept sealed, for want of its key or of its log, taken again by `retryHeld`) it skips
the `epoch-old` check against `x.full`, which was made when the version first came (rulings-7, 12; §22.5).

### 25.11 `js/org/outbox.js` (D2; used by C)

```js
record(team, rid)                                     // called by team.changed()
message(team, { room, id, ver, text, mentions, files, reply, gone }) → { id }    // new, edit or deletion
read(team, room, seq)                                 log(team, op, body, { wraps, bundle, pack, mail, still }) → entry
        // still(): asked once the entry is signed, just before it is sent; false sends nothing (→ null)
drain(team) → void                                    pause()        resume()
list(team) → [ { id, kind, what, tries, error, rid? | room? } ]          retry(id)      discard(id)
        // `out` holds kind 'rec', 'msg' and 'read' only; a log entry is made again from the head after a 409
```

### 25.12 `js/org/live.js` (D2; used by C)

```js
connect(team)            close()            state() → 'socket' | 'poll' | 'off'
on(frame, fn) → off()                                 // frame: a key of FRAMES, or 'state'
watch(room | null)                                    // a chat is on screen: poll every TIMES.pollChatMs while polling
        // hidden: every 5 × TIMES.pollMs; the socket: at once, then after about 2 and 4 s (1, 2 and 4 s after a
        // socket that was up drops), then every TIMES.socketRetryMs
mark(room, seq)
```

### 25.13 `js/org/files.js` and `image.js` (D2; used by C)

```js
upload(team, { room, blob, name, type, onProgress, signal }) → { fid, name, type, size, n, key, nonce }
pending(team) → [ { fid, name, sent, n, whole } ]     resume(team, fid, { onProgress, signal }) → file     cancel(team, fid)
        // whole: every chunk was sealed and kept, so the upload can be taken up again
download(team, file, { onProgress, signal }) → Blob   stream(team, file) → ReadableStream of bytes
image.prepare(file, { original, budget }) → { blob, thumb, w, h }           image.poster(file, { budget }) → { thumb, w, h, secs } | null
```

### 25.14 `window.vdexTeam` (U1's `shell.js`; used by U2, U3, C and the pages)

As §5.6 gives it, with `roomOf(b)`, `paused` and `sell()` (true only for an admin's device on the website or desktop
while Vdex sells teams, §5.6, §12.9). It is `null` until a team is open on this device.
`vdexTeam.team` is the `Team` of §25.9 for organisation modules; pages use only `can()`, `show()`, `unread()`,
`sell()` and the slots. `on()` takes the six events §5.6 names. `window.logiHook(name, …)` is set beside it (§5.6),
and the window event `'org-change'` is fired when a team opens, shows, hides or is removed.

### 25.15 `window.logiShell` (U1's `js/app.js`; used by `shell.js`)

```js
logiShell = {
  first,                                              // this start holds the walkthrough back for a question; false
                                                      // once it lets it go
  tabs() → [ { id, label, icon } ],                   // the sections now on the drum
  retab(list, startId),                               // list: [ { id, label, icon, load() → page } ]. Before the drum
                                                      // exists it is kept and used when the drum is made
  personal(),                                         // back to the personal sections and the tab `logi-tab` holds
  current() → id,
  badge(id, text | null),
  onShow(fn(id)) → off() }
```

### 25.16 Between S1 and S2 (`cloudflare/org/index.mjs`), as built

S1's code calls S2's through one object, `hooks`, which S1 fills with stand-ins. S2 replaces them in its marked block
(`/* ---- org: S2 ---- */`) with `Object.assign(hooks, { billing, deviceBilling, mayWrite, maySeat, quota, onStart,
onAlarm, mail, onEnd, call, routes: { buy, buyTicket, billing: billingRoute, webhook, admin, price } })`, and changed in
S1's files only what the merge with S1 agreed (§22.5): the notices' reserve and the `lastweek` and `owed` tables of
`meter.mjs`, `op_end`'s call to `onEnd`, `DAY_FREE_OPS` and `BILL_FREE_HOOKS` in `team.mjs`. X2 (rulings-7) added
`deviceBilling`, moved `onEnd` into `billing.mjs`, and split `append()` (below).

```js
hooks = {
  billing(team, { admin }) → billing,                 // §12.5's state; members get it without Stripe's ids.
                                                      // Stand-in: { state: 'trial', trialEnds: null, seats: 10, members, invitations }
  deviceBilling(team, { admin, store }) → billing,    // what one device is shown, on every road (§12.5): Stripe's ids
                                                      // and `sell` only for an admin's device that is not a store app.
                                                      // store: the token's kind is play or ios. Stand-in: billing() with
                                                      // sell: false
  mayWrite(team, mid) → true | 'read-only' | 'over-seats',                  // stand-in: true
  maySeat(team) → true | 'seats' | 'over-seats' | 'read-only',              // stand-in: members + invitations < 10
  quota(team) → { text, files, requestsDay },                               // stand-in: the trial's
  onStart(team, { trial }),                           // a team was made; `trial`: whether it took a free trial's place
  onAlarm(team, now, { paused }) → next time | null,  // S1's alarm calls it after its own work. `paused`: milliseconds the
                                                      // server was closed since the alarm last ran open: add them to
                                                      // every deadline (§10.11)
  onEnd(team) → { all, done, left, none },            // the admin's POST end, OUTSIDE the team's queue (finding 24),
                                                      // after the entry passed verify() and the team was marked
                                                      // `ending`, before commit() (op_end passes the body too; it
                                                      // is ignored): cancels the subscriptions (`done`); if Stripe
                                                      // cannot be reached (a refusal, or `left` not empty) the team
                                                      // stays; if Stripe refuses a cancellation (`all` false) the
                                                      // team is still deleted. It repeats none of the entry's
                                                      // checks. Stand-in: none
  onEnded(team, what onEnd answered),                 // in the queue, once commit() took the `end`: the Meter
                                                      // forgets the subscriptions, and when `all` is false the
                                                      // admin is emailed only if a notice place is free at that
                                                      // moment (§10.9). Stand-in: none
  call(team, name, body, me) → { status, body },      // runs inside the team's object, for a route of S2's. The names:
                                                      // buyTicket, buyUse, billing, checkout, subscription, undo, admin
  mail(team, kind, queued) → { subject, text, html } | null,               // the words of a queued notice, made when
                                                      // it is sent; null: no longer true, dropped without a word
  routes: { buy, buyTicket, billing, webhook, admin, price } }              // each (request, env, ctx, info) → Response.
                                                                            // Stand-in: not-ready
info = { url, params, auth,                           // auth: a token's payload, or null
         who,                                         // the requester
         mode,                                        // ORG's mode; the webhook is handed over in every mode
         hook(name, body, need) → { status, body } }  // reaches call() inside the team's object; need: 'admin' | 'device' | ''
```

`team` is the facade `face()` of `team.mjs` gives:

```js
team = { tid, env, now(), state,                      // state: the log's state
  made,                                               // { at, place, trial, why: 'free' | 'used' | 'full' }
  kv: { get(k), put(k, v) },                          // S2's own keys in the team's storage
  counts() → { members, invitations },                usage() → { text, files },
  broadcast(frame, pred),                             billingChanged(),      // a `bill` frame to every socket, each
                                                                            // with that device's own view
  setAlarm(at),                                       queueMail(kind, data), // to the admin
  adminAddress(),                                     ticket(kind, id, exp),
  destroy({ keepLog }),                               // keepLog: the admin's end (7 days of log); false: nothing kept
  sql, object }
```

Also there for S2: `signTicket()` and `readTicket()` in `secrets.mjs`; the trial box's (the Mailbox under the trial
name) `trial-clear`; the Meter's operations `sub-set`, `sub-get`, `sub-drop`, `trial-end`, `team-gone`, `totals`, and
S2's own `last-week`, `owed-put`, `owed-list`, `owed-drop`, `owed-cancelled` (`{ sub, why }`: an `uncancelled` entry a
later cancellation put right, §10.6), and `mail-take` with the notice's `kind`; the `events` and `tickets` tables.

`team.mjs` as built by X2, beside S1's (internals, not hooks): `verify(b, x, opts)` (steps 1 to 4 and 6 to 8 of §7.5;
stores nothing, but counts the request and the member's entries for the day, and sets `pending`) → what `commit()`
takes; `commit()` makes step 5's claims and the invitations' listings (still refusable, `other-team`), then the one
transaction and the frames; `hooks.onEnd` runs between them for `end` (§7.5); `device(x)` gives `kind`, from the token
(`kindOf(x)`; the `devs` row only where the token has none), and a socket's attachment is `{ did, mid, admin, scopes,
kind }`; `billingFor(me)` calls `deviceBilling`; `billFrames()` sends each socket its own `bill` frame; `bump(room)`
and `roomV(room)` keep the `roomv` counters (§10.4); `roomsFor(me, { quiet })` lists rooms through one scope test,
with the rooms that have a counter and no message when `quiet`. The Meter counts team kinds `paid` and `late` as paid,
and everything else as under the brakes.

S2's modules export, as built:

```js
// billing.mjs
PAYING, OVER, HOLD                                    // Stripe's paying states; those never come back from; a held purchase
deviceBilling(team, { admin, store }), onEnd(team), onEnded(team, out) // the hooks of those names (X2; onEnded: finding 24)
lateGrace() → ms                                      dayAfter(t) → 12:00 UTC on the day after t's date
moved(t, add)                                         shop(env) → { links, base, seats, key, hook, sells(kind) }
                                                      // links: a Payment Link's id → 'base' | 'seats'; key and hook
                                                      // are the Stripe key and the webhook secret: never in an
                                                      // answer or a log
stripe(env, path) → body | null                       cancel(env, id) → 'done' | 'refused' (or throws 'server')
stripeEvent(raw, header, secret, t) → event | null    load(team), save(team, bill), forget(team)
real(team, at), soon(team), clock(team), awake(team, t)                    view(team, { admin }) → §12.5's state
billing, mayWrite, maySeat, quota                     // the hooks
untrue(kind, view), change(team, fn), ask(team, ids), keep(team, bill, got), endAsk(team) → got, endSubs(team, why, got) → all
                                                      // (endSubs only puts the cancellations in `cancelq`)
cancels(team, { all, deleting }) → { done, refused, left }, nextCancel(team, { deleting }), dropEnded(team) // makes the cancellations in `cancelq`, outside the queue
askSession, takeSession, askClaims, heldUntil, nextClaim
calls                                                 // { buyTicket, buyUse, billing, checkout, subscription, undo }
price, buyTicket, buy, billingRoute, webhook          // the routes
// notices.mjs
dateOf(t), NOTICES (the 8 kinds), noticeMail(kind, data), stale(team, kind, data), mail(team, kind, queued),
noticesDue(bill, view, t), nextNotice(bill, view, t)
// alarms.mjs
onStart(team), onAlarm(team, t, { paused })           // (its old onEnd(team, body) is still exported and called by
                                                      // nothing: X3a takes it out)
// admin.mjs
admin (the route), adminCall(team, body)              // ops: look, owed, owed-done, trial-days, allow-start, totals, wind-down
```

### 25.17 The test harness (`tests/org-harness.cjs`, S1), as built

Used by every spec that needs the server (S2, D2, U1, U2, U3, C). Its full description is at the top of the file.

```js
const { startOrg } = require('../org-harness.cjs');
const org = await startOrg({ vars, limits, bindings, publish, persist, outbound, keys, root });
  // vars: Worker variables (ORG is unset unless given; ORG_PLACE is auto)
  // limits: limits made small (authStartMs, requestsDay, quotaText, quotaFiles, fileBytes, wrapsBatch, deviceBurst,
  //         openPerMinute, openPerDay, refusedPerSignInDay, codesPerRequesterDay, codesPerTrialTeamDay, clockSkewMs …)
  // bindings: false → no objects, bucket or secrets bound at all
  // publish: true → writes <VDEX_ROOT>/.org-harness.json, so tests/lib.mjs serve() passes /org/…, the socket upgrade
  //          and the status answer's `org` member through (browser specs); stop() removes it
  // outbound: async request → Response | undefined, asked before the built-in fakes (S2: Stripe)

org.url                                               // 'http://127.0.0.1:<port>'
org.fetch(path, { method, body, token, ip, head, headers, raw, alone }) → { status, body, headers }   // head → X-Org-Head;
        // alone: a body the server refuses from its length, before reading it
org.set({ vars, limits, skew, reset })                org.skew(ms)           org.now()
org.mail                                              // every email "sent": { to, from, subject, text, html, key, at }
org.codeFor(email, { after }) → code | null           org.settle()           org.mailStatus
org.logs                                              // every line the Worker logged: { level, message }
org.peek({ team | mailbox | trial | meter | name })   org.alarm({ team | mailbox | meter })    // the Meter's peek
                                                      // includes `lastweek` and `owed`
org.cpu({ entries, wraps })                           // processor time of reduce() and checkWrap(), inside workerd
org.hooks({ mayWrite, maySeat, seats, state, quota } | { reset: true })      // stands in for S2 through the real `hooks`
                                                      // (deviceBilling too)
org.flush(within = 6000) → { ran }                    // POST /_test/flush: runs now every team's alarm that is due
                                                      // within that many ms, up to 10 rounds (each Team object also
                                                      // answers /_due?within; the Mailbox's and the Meter's alarms are
                                                      // not flushed). A spec calls it before it moves the clock, so an
                                                      // alarm set for before the jump runs at its own time. One team's
                                                      // alarms run one at a time, as on Cloudflare (rulings-7, 15)
org.trialClear(name)                                  // POST /_test/trial-clear: the trial name may start a trial again
org.socket(tid, ticket, { ip }) → { ws, frames, wait(type, ms), send(obj), close(), opened }
org.person(email, { kind, ip }) → Person              org.K                  // { keys, log, envelope, proto }
org.stop()
```

A `Person` is one device of one address, with K's modules as its client. It keeps what a device keeps: its keys,
token, verified log (`state`, `entries`), key ring and cursor.

```js
p.signIn(purpose = 'join', { code, terms })           p.api(method, path, body, extra)
p.makeTeam(), p.startTeam({ email })                  p.sync()               p.post(op, body, extra)      p.entry(op, body)
p.invite(email, pages, { link, mail })                p.request(tid, mid)    p.join(tid, mid, { email })  p.joined()
p.admit(req, via = 'auto')                            p.supply()             p.wraps(list)                p.rotate(scope)
p.seal(rid, body, opts), p.push(rid, body, { base, ver, gone })              p.say(room, text, { id, ver, files, gone, edited, after })
p.upload(room, bytes, { stopAfter, done })            p.openRec(rec)         p.openMsg(msg)
p.ticket()                                            p.live()
```

`X-Test-IP` sets the requester's address. With no harness file, `serve()` answers as `ORG` unset. The harness runs
`ORG_PLACE=auto` only (§10.1).

### 25.18 `js/org/chat.js` (C; reached by the shell's slots)

```js
start()                                               // once the team is open; listens, loads its own chat.css
slot(el, { room, compact }) → destroy()               // a thread mounted in el. room: an id, or { booking }
open({ room, title }) → { close }                     // the thread in a sheet
card(el) → destroy()                                  // the Team page's General card: the latest lines and a composer
unread(room) → { n, mention }                         // with no room, the totals: { n, mention, general, bookings, departments }
```

A room of a page the member lacks counts for nothing, and neither does the chat of a booking that has left the lists.

### 25.19 `js/org/archive.js` and `js/zip-write.js` (C)

```js
// archive.js
start()                                               // loads the styles; no run begins here
card(el, opts) → destroy()                            // the admin's Archive card on the Team page
everythingButton(opts) → element                      // Download everything (§14.3)
waiting() → n                                         // bookings waiting for the admin's tap; 0 for a member
bannerText(b) → string                                // the line of a booking's last 30 days on the lists, or ''
offers(el, opts) → destroy()                          // what the last week's banner and sheet offer
silentPick(tok, account, t) → token | '' | null       // the automatic run's token: this visit's, '' (ask), null (Vdex's own)
        // A run (inside the card) takes `without`: a Map of booking id → the leftOut the admin agreed to (§14.2).
        // Skips the device keeps per booking: meta settings.archSkips { [id]: { first, last, leftOut } }.
        // A Skip's code: 'holes', 'missing', 'more', 'moved', 'unopened', …; a Skip with `without` offers
        // "Archive without them". chat.json gains leftOut { messages: [seq], files: [{ id, size }] }.
// zip-write.js
crc32(bytes, crc = 0) → number                        safeName(name) → string
zipSize([ { name, size, streamed } ], { zip64 }) → bytes                   // exact, while nothing needs Zip64
planParts(entries, partBytes, fixed = 0) → [ [entry…] … ]                 // a file too large for a part gets its own
zipWriter(write, { zip64 }) → { add(name, data, { date, size }), close(), size }
```

### 25.20 `js/org/boot.js` (U1; imported by `js/app.js` and `js/licence-web.js`)

```js
boot(link) → { flow? } | null                         // §5.8; never throws. link: a #team= fragment, else the one
                                                      // js/app.js kept in window.__vdexLink
told()                                                // sets window.vdexOrg = { account() → element } for Settings
```

### 25.21 `js/org/where.js` (U1)

```js
app() → 'web' | 'play' | 'ios' | 'desktop'            storeApp() → boolean
switches() → { mode: 'on' | 'beta' | 'off', apps: 'join' | 'on' }        keep(mode, apps)
mayStart(apps) → boolean                              maySell() → boolean    // never in a store app
css(name) → Promise                                   // js/org/<name>.css, once; resolves also when it fails
```

### 25.22 `js/org/shell.js` (U1)

```js
open(t, { front }) → Team                             // a Team has opened; front: show it now
bring(t) → boolean                                    // show it, unless something is open over the app (then it waits
                                                      // behind the switch)
resume() → Team | null                                // at a start in a team, from the cache alone
show(to)                                              // 'personal' | 'team', in §5.6's order
goneWhy() → '' | 'alert' | 'removed' | 'ended'                             noticeText(notice) → string
removeAsk()                                           // "Remove <team> from this device?"
outNote() → element | null                            // the line said under an alert or after a removal
css                                                   // where.js's
```

### 25.23 `js/org/first-use.js` and `js/org/account.js` (U1)

```js
// first-use.js
ask()                                                 // the first-use question, once per device
open(at, { mode, apps })                              // at: 'start' | 'join' | 'choose' | a link's fragment
carryOn()                                             // a held start or join goes on at a start; an orphan is dropped
pending() → 'start' | 'join' | ''
discard() → 'gone' | 'ready' | 'open' | 'kept'        // throw a held start away (start.discard()); 'ready': it had
                                                      // reached the server and this tab's start says so; 'open':
                                                      // another tab had opened it; 'kept': locked, nothing done
newKey(t, F)                                          // the new recovery key after a recovery
why(error) → string                                   // an error in words
// account.js
draw(el)                                              // Settings → Account
```

### 25.24 `js/org/members.js`, `js/org/billing.js` and `js/pages/team.js` (U2)

```js
// pages/team.js
team = { id: 'team', label: 'Team', icon: '🤝', render(root) → cleanup, line() → string }
        // line(): why this device's changes cannot reach the team now, or '' (§5.6, §15.4)
// members.js: words and steps
plural(n, one, many), dateOf(t) → '' | 'd Month yyyy' (UTC, the month's full name), lastDay(t)   // lastDay: the noon rule (§12.5)
STORE                                                 // the store apps' sentence (§12.9)
deviceName(d), codeEl(code), REFUSED_WORDS, say(e, c), said(text) → Error
out(team) → '' | 'alert' | 'removed' | …, outWords(team), refusedOut(team) → boolean     // the history alert (§15.4)
pinOk(what) → boolean                                 // asks the PIN; true at once with no PIN on the device
flow(title, { keeps }) → F, act(F, label, fn, cls, ctx)
keysChange(team, F, since = -1) → 'done' | 'later' | 'stopped'
        // waits up to 60 s until none of this device's scopes is due (and, in a tab that follows, the log is past
        // `since`); 'later': still due after 60 s; 'stopped': this device stopped syncing meanwhile. A leading tab
        // drains the outbox every 5 s; a following tab asks for a reread each second
noticeWords(team, n), ALERT_WORDS, alertWords(why), watch(team)   // watch: keeps other devices' refusals as Problems
// members.js: cards and sheets
noticesCard, membersCard, devicesCard, strictRow (team, redraw); memberSheet(team, mid, redraw),
inviteSheet(team, redraw), pagesSheet(team, mid, after), removeMember(team, mid, from, redraw),
removeDevice(team, mid, did, after), letIn(team, n, after), recoverySheet(team)
// billing.js
sells() → boolean                                     // vdexTeam.sell()
bill(team) → billing                                  // the newest of team.billing and the admin's look
look(team) → billing                                  // GET billing for an admin (Stripe's ids)
why(team), closedLine(team), deletedNow(team) → boolean, bannerKind(team), banner(team), lastWeekSheet(team),
stateLine(team, b), subscriptionCard(team, redraw), buy(team, 'base' | 'seats'), thank(team, was, now) → boolean,
follow(team, redraw) → off, deleteSheet(team), usageCard(team)
```

`buy()` opens the website's buy ticket; in the desktop app it resolves the ticket against the website (`SITE` in
`js/version.js`), elsewhere against the page's own address, and it does nothing where `sells()` is false. As built,
`look()` asks `team._.req('billing')` and keeps the answer in a map of its own rather than calling
`team.lookBilling()` (§25.9), which X2 added for it (§22.5). `members.js` still asks a tab that follows to read the
cache again by posting `{ t: 'in', log: true }` on the team's tab channel (`vdex-team`, `STORAGE.lock`, §5.7); X3a
takes that out.

### 25.25 What U3 added to the personal modules

```js
// js/link.js
spaceFrom(fn)                                         // how the shown space is known (tcnotes.js sets it)
OTHER, OLDER                                          // link.error's two sentences (§5.3)
// js/tutorials.js
personalFirst(what) → boolean                         // "Switch to My Vdex?" when a team shows; false: start nothing
```

Inside modules (not exports): `js/share-add.js`'s "This goes to your own Vdex" sheet; `js/pages/tcnotes.js`'s
`keepLog(id)` (the last log opened is remembered only for the personal space); `js/pages/settings.js`'s
`numberBoxes()` and `teamNote()`; `js/pages/gear.js`'s `importList()` (a full team says so before an import starts);
`js/gear-import.js` keeps the space an import went into (`out.sp`), and `undoGearImport()` refuses to undo it while
another Vdex shows; `js/pages/bookings.js` draws no Hours arrow in a team.

### 25.26 `js/util.js`: redraws that keep what the person is doing

```js
redrawKeeping(root, draw, { typed = true })           // keeps what is typed, the focus and the selection (also when
                                                      // the text did not change)
unpressed(draw)                                       // draws now, or once the press has ended (at most 0.7 s held);
                                                      // one draw however often asked. On work/org-u3fix, not merged
```

`unpressed` is new in a personal module, so `tools/compat-any.mjs` lists it as newer than the last release
(`NEWER: { 'js/util.js': ['unpressed'] }`); that entry needs the lead's yes (§22.5).

### 25.27 `js/org/tbudget.js` and `js/org/tbudget-ui.js` (Team Budget, §15.17)

The sums, for the section and for the other parts of Team Budget (claims, the gear wish list, department budgets).
`db` is the team's store (`O.store.db` in a team); every amount is in the team's own currency unless it says
otherwise; `opts` (optional) is `{ now, buffer, region, ... }` and is how a caller passes today's date in a test.

```js
taxFor(db, region, kind, opts)  // (db, or a team: its db) kind 'income' → { code, name, rate, buffer, total, effective, source, overridden, stale } | null
                                // kind 'sales'  → { code, name, label, rate, buffer: 0, total, effective, stale } | null
                                // region '' is the team's own (tfin.region); the buffer is never on 'sales'
docTax(db, b)                   // → { values: { taxRate, taxLabel }, region, stale } | null  (a new quote or invoice)
shootBudget(db, b, opts)        // → { lines, crew, crewCost, planned, contingency, budgeted, actual, forecast, quoted, invoiced,
                                //     income, margin, tax, buffer, after, over, region, sales, dept, currency }
teamCost(db, span, opts)        // span { from, to } (ISO days) → { crew, pay, running, total, days, people, shoots, months }
totals(db, span, by, opts)      // by '' | 'month' | 'project' | 'client' | 'dept' | 'shoot' → { income, costs, profit, tax, buffer,
                                //     after, owed, apart, region, groups? }
forecast(db, { months, now })   // whatIf(db, span, w, opts)   report(db, kind, span, opts)   reportCsv(rep, { cell, text }, f)
TBUDGET, BUDGET_READS           // js/org/proto.js: the limits and the reads level (7) a new kind of Team Budget uses
addCards(fn)                    // tbudget-ui.js: fn(team, el, ctx) draws a card into the section; also window 'tb-cards'
```

### 25.28 `js/org/unit.js`, `js/org/unit-ui.js` and `cloudflare/org/unit.mjs` (B5b, §15.19)

```js
// js/org/proto.js
UNIT                            // { rooms: 60 (day rooms a booking), idMax: 999, crew: 500 (crew ids a day) }
DAY_ID                          // /^d[1-9][0-9]{0,2}$/
roomOfDay(bookingRoom, id)      // → 'b.<key>.d2'
dayOfRoom(room)                 // → { booking: 'b.<key>', day: 'd2' } | null
// js/org/unit.js (no imports from the page; used by shell.js, shares.js, archive.js, unit-ui.js)
days(b)                         // → [{ id, date, n, gone, crew }] lined up with the booking's dates (§15.19)
roomOf(bookingRoom, day)        // crewOf(b, day) → crew ids on that day (the booking's crew where it names none)
onSave(b, was)                  // the booking as it is saved, its unitDays lined up with its dates
label(day, { long })            // → 'Day 2, Tue 12 Jan' | 'A deleted day, …'
// js/org/unit-ui.js (loaded with import() when shown)
dayList(team, b)                // → an element: each day's chat button with its unread, Who is on each day…
openDay(team, b, day)           // the day's chat, its call time, place and weather pinned (chat.js open({ room, title, pin, shut }))
pinOf(b, day)   whoSheet(team, b)   daysFor(team, b)
// cloudflare/org/unit.mjs (methods of the Team object)
inDay(me, room)   dayWith(room)   unitPut(mid, id, days, gone)   unitDrop(mid)   unitAll()   unitRoom(room)   unitRooms(bookingRoom)
parentOf(room)   unitDaysOk(days, room)
```

