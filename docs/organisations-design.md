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
the owner beta on (§16.2).

Not adopted: keys for an automatically admitted device only from an admin's or the member's own devices. The owner's
decision 5 stands; the choice is in §24.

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
are held by brakes. A team at every cap costs about 23 USD a year in Cloudflare charges against the 1,000 USD it
pays (§16).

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
- **Read marks**: how far each member has read each room.
- **Counts**: how many quote and invoice numbers were handed out; bytes and requests used; devices' last day of use.
- **Archived bookings**: for each, its scrambled id, whether the copy went to Drive or to a device, its size and the day.
- **Billing**: Stripe's ids for the subscriptions, their dates and state. No card data.
- **Cloudflare's own request logs** (decision 19): paths, times, internet addresses, for as long as Cloudflare keeps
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
   that member's device (§7.6); it cannot raise the full history alert.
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
| `js/org/shell.js` | U1 | The switch, the Rolodex per space, badges, `window.vdexTeam` |
| `js/org/first-use.js` | U1 | The first-use question; starting a team; joining; the recovery key screens |
| `js/org/account.js` | U1 | Settings → Account |
| `js/org/members.js` | U2 | Members, invitations, pages, devices and safety codes, strict mode, notices |
| `js/org/billing.js` | U2 | The trial, buying, seats, read-only, the last week, over seats |
| `js/org/people.css` | U2 | Styles for U's screens |
| `js/pages/team.js` | U2 | The Team page |
| `js/org/chat.js` | C | Threads, the composer, photos and files, mentions, edit and delete, unread |
| `js/org/archive.js` | C | The 12-month archive, Download everything, the Drive upload |
| `js/org/chat.css` | C | Styles for C's screens |
| `js/zip-write.js` | C | A streaming zip writer (store only, Zip64) |
| `tools/compat-any.mjs` | D1 | The check on lazily fetched modules (above). Not published |

**The two style files.** A screen loads its stylesheet before it draws (`shell.css(name)` adds one
`<link rel="stylesheet">` and waits for it). `styles.css` has two marker blocks, `org: people` and `org: chat`. They are
for the few rules that change something `styles.css` already styles while a team shows (the top bar's switch, the tab
badge). Each block may hold at most 1,500 bytes; spec 140 checks. Everything else goes in the two files above. Every
class and id the organisation code makes begins `org-`.

**What start-up modules gain.** Nothing organisational, except the one import. They gain small, general abilities, each
useful by its own description. The list is closed: a track that finds it needs another start-up file says so to the
lead first.

| Start-up file | Track | What changes |
|---|---|---|
| `js/app.js` | U1 | The guarded `import('./org/boot.js')` and the first start's wait (§5.8). `window.logiShell` (§25.15). `show()` keeps `logi-tab` as a number for the personal space only. `logiGo()` of an unknown id stays put. A `#team=` fragment on an open page is handed on by the `hashchange` listener. `openStorage()` is always about the personal Vdex. `initCloud()` and the Google preload read the personal copy |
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
| `cloudflare/org/meter.mjs` | The `Meter` object |
| `cloudflare/org/files.mjs` | R2 chunks |
| `cloudflare/org/mail.mjs` | Sending, the shares of the day, the queue; the code and invitation emails (S1) |
| `cloudflare/org/billing.mjs` | The Payment Links, purchase tickets, the webhook, billing states (S2) |
| `cloudflare/org/notices.mjs` | The emails about trials, payments and deadlines: their words and their days (S2) |
| `cloudflare/org/alarms.mjs` | What a team's alarm does when it is due, and what it does not do while `closed` (S2) |
| `cloudflare/org/admin.mjs` | The owner's signed tools (S2) |

S1 and S2 meet in `index.mjs` at one marked block. Until S2 is in, S1's stand-in holds: every team is on trial with no
end, alarms do S1's own work only (the mail queue, uploads, invitations), and `buy`, `billing`, `stripe-webhook`,
`admin` and `price` answer `not-ready` (§25.16).

The Worker imports `js/org/proto.js` and `js/org/log.js` as it already imports `js/tax.js`.

### 4.4 Switches and secrets

Worker variables, set in the Cloudflare dashboard. `keep_vars: true` keeps them across publishes. Values of secrets are
written nowhere in the repository.

| Name | Kind | Meaning |
|---|---|---|
| `ORG` | variable | unset: off. `beta`: only addresses in `ORG_BETA_EMAILS`, and addresses a beta team invited, can sign in. `on`: everyone. `closed`: the emergency stop (§10.11) |
| `ORG_APPS` | variable | `join` (default): the Play and iPhone apps can join and use a team, not start one. `on`: they can start one too (decision 1) |
| `ORG_PLACE` | variable | `eu` or `auto`. **Set once, before `ORG` is, and never changed**, as `ORG_SECRET`: it decides where every object is looked for (§10.1) |
| `ORG_BETA_EMAILS` | variable | Addresses, separated by commas, for `ORG=beta` |
| `ORG_PLAN` | variable | `free` (default) or `paid`. `free` keeps the brakes on unpaid teams and the two extra trial limits on (§16.2). The owner sets `paid` when the first team has paid. (The account itself is on Workers Paid from stage B; this variable is about the brakes, not about that) |
| `ORG_EMAILS_PER_DAY` | variable | Default 30 (decision 15). Raised with Resend Pro |
| `ORG_TRIALS_MAX` | variable | Default 10 (decision 8). `0` stops new trials |
| `ORG_TRIALS_PER_30_DAYS`, `ORG_TRIALS_PER_REQUESTER` | variables | Defaults 20 and 1: trial starts in any 30 days for everyone, and for one internet address. In force only while `ORG_PLAN` is `free` (§12.2) |
| `ORG_BUY_URL`, `ORG_SEATS_URL` | variables | The two Payment Links' addresses |
| `ORG_PAYMENT_LINKS` | variable | `base=plink_…,seats=plink_…`: only payments through these count |
| `ORG_MAIL_FROM` | variable | The sender of organisation email. Default: the `teams` mailbox at vdex.crowmade.app |
| `ORG_SECRET` | secret | 32 random bytes or more, base64. Never changed: address hashes and the mail queue's seal are made from it |
| `ORG_TOKEN_SECRET` | secret | 32 random bytes or more, base64. Sign-in tokens and tickets are signed with keys made from it. It can be changed: every device then signs in again |
| `ORG_STRIPE_SECRET_KEY` | secret | A restricted Stripe key of its own: Checkout Sessions, Subscriptions and Invoices, read only. Not the licence's key, so a sandbox run never touches licences |
| `ORG_STRIPE_WEBHOOK_SECRET` | secret | The signing secret of the endpoint `/org/stripe-webhook` |
| `RESEND_API_KEY` | secret | Already there |
| `LICENCE_SHOP_KEY`, owner key 1 | already there | The owner's tools are signed as `/licence/admin` is |

**How a device learns the switch, with no new request.** The website and the store apps already ask
`GET /licence/web/status` (at most every 6 hours, `js/licence-web.js`). **Only while `ORG` is `on`**, the Worker adds
one member to that answer: `"org": { "mode": "on", "apps": "join" | "on" }`. While `ORG` is unset, `beta` or `closed`
the answer is byte for byte today's, so during the owner beta nobody else's Vdex changes at all. (A beta device comes
in by a team link, §5.8, and `boot.js` itself writes `vdex-org-status` with mode `beta` once that device has signed
in.) `js/licence-web.js` (not a start-up module) keeps the member as `vdex-org-status` in localStorage, removes a stored
`on` when the member is absent, and, the first time it appears, calls
`import('./org/boot.js')`. The desktop app does not ask that address: there the preload bridge carries
`vdexDesktop.org`, which is `true` only in installers built from the stage C release on (`desktop/org.json`), or when
the app is started with `VDEX_ORG=1` for the owner's own tests. The flag only lets `boot.js` load. In the desktop app
`boot.js` then asks `GET /org/status` before it shows anything, and shows nothing unless the answer is `on` (or `beta`
for a device that signed in), so a desktop release ahead of `ORG=on`, or `closed`, shows no Account and no question.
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

Leaving a team deletes `logi-team`, `logi-space` and `logi-team-tab`. It touches nothing else (item 13).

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
| `js/storage-ui.js` (not changed) | Its panels call store functions the guard table pins, so they are always about the personal Vdex. Where they are drawn is U's: `openStorage()` in `js/app.js` (U1) heads the sheet "Your own Vdex" while a team shows, and Settings (U3) leaves Storage out of the team space (§15.2) |
| `js/gear-import.js` | `roomFor()` reads `serialize()` and `logi-db-v1` to see whether an import fits in the browser's storage. In the team space that is the wrong question: there it asks `store.can('room')`, which the space answers from the text quota (U3) |
| `js/calendar.js` | The feed, the two-way sync and the auto-push read and write the personal copy only. "Add to calendar" for one booking works on whichever booking is shown |
| `js/hours.js`, `js/clock.js`, `js/notify.js` | Shifts, the running clock strip and break alerts are the person's own. The clock strip is hidden while a team shows; a booking's Hours box and tile are not drawn there (U3) |
| `moneyNudge()`, `serviceNudge()` | Reminders about the personal copy |
| `js/share-add.js` | A shared link is added to the personal space. If the team is showing, the preview says so and switches first |
| The TC Notes device link (`js/pages/tcnotes.js`, `js/link.js`) | Every log message over the link carries the space (`'personal'` or the team id), not only the greeting, which is sent once. A log from another space is refused with a sentence, never merged. A switch of space closes the link (U3) |
| `js/tutorials.js` | The set-up walkthrough, the money and timecode courses and their practice data belong to the personal space: each shows the personal space before it starts (asking first if the team is showing), and a switch is refused while `tourActive()` (U3) |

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
  build that erases leaves `logi-team` behind: `boot.js` deletes a `logi-team` that has no `logi-space`.
- After a wipe or an erase the server still lists the device. The member joins again, which is routine, and drops the
  old device from Team → My devices.

### 5.5 IndexedDB `logi-team` (version 1)

Six object stores. Every value is `{ iv, ct }`, sealed with the cache key; the additional data is
`utf8(store + '\n' + key)`, so a value moved to another key does not open.

| Store | Key | Value (before sealing) |
|---|---|---|
| `meta` | a name from `META_KEYS`, or `chat:<room>`, `conflict:<rid>`, `upload:<fid>` | see below |
| `recs` | the record's blind key | `{ s, rid, ver, e, hn, ct, ok, base?, local? }`: the sealed record as the server gave it; `ok` once verified; `base` and `local` while an edit waits (§8.8) |
| `log` | `n` | the log entry at `n`, as verified. Every entry is kept: `stateAt()` and the head checks of §8.3 need them |
| `out` | an increasing number | one thing to send: `{ kind: 'rec' \| 'msg' \| 'log' \| 'read' \| 'wrap', … }` |
| `msgs` | `[room, seq]`, or `[room, 'p', id]` for one not yet sent | the sealed message, `ok`, and for a pending one its plain form |
| `blobs` | `[fid, i]` | a chunk of a file being uploaded, or a thumbnail kept for offline reading. Pruned to 50 MB, oldest first |

`meta` values: `session` (`{ token, exp, ah, mid, tid }`), `device` (the two private keys as JWK, and the public
halves), `ring` (`{ scope: { epoch: { key, blind } } }`), `state` (the reducer's state at `head`), `head`
(`{ n, h }`, the highest log head this device has verified: it never goes down), `cursor`, `billing`, `draft` (a team
being started, §11.5), `joining` (a join that waits), `held` (requests `api.held()` keeps, §11.6), `standin` (the stand-in key of §5.4, the one
value that is not sealed), `notices` (new devices, conflicts, alerts not yet seen), `floors`
(`{ blind: ver }` for deleted records and `{ id: ver }` for messages: §8.9, §9.5), `settings`.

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
  Pages keep state of their own across redraws, so each resets it on the store's `'space'` event: the Bookings page
  (`S.id`, `S.view`), `js/pages/venues.js` (`S.id`), `js/pages/tcnotes.js` (`S`: the log, the draft, what is pending,
  the link), `js/callsheet.js` (`E`), `js/prompter.js` (`OPEN`, `REMOTE`). These are U3's.
- **The team's sections**, in order (`TEAM_TABS`): Bookings, Crew, Equipment, Venues, Insurance, **Team**, Field,
  TC Notes, Settings. Team stands where Me stands. A page of `PAGES` is left out when the member lacks it. Team, Field
  and Settings always show, so the drum never has fewer than three. Each section is the personal page's own module,
  drawn on the team's database.
- **Tab memory**: the personal space keeps `logi-tab` as the number it is today, so a page of the build before still
  reads it. The team space keeps `logi-team-tab` by section id.
- **`window.logiGo(id)`** goes to a section of the shown space. For a section the member lacks it stays put and toasts
  "<Page> isn't part of <team> for you."
- **Badges**: `rolodex.badge('team', n)` shows unread messages in the general chat plus booking chats on the Team tab;
  `rolodex.badge('bookings', n)` shows unread booking chats.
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
};
```

  Track C's modules export exactly: `chat.js`: `start()`, `slot(el, opts)`, `open(opts)`, `card(el)`, `unread(room)`;
  `archive.js`: `start()`, `card(el)`, `everythingButton()`, `offers(el)`, `waiting()`, `bannerText(b)`.
  `shell.js` calls both `start()`s once the team is open (after `space.resume()`, a start, a join or a recovery).

### 5.7 Two tabs of Vdex at once

- One tab at a time runs the team's engine. It holds the Web Lock `vdex-team` (exclusive) and is the **leader**: it
  owns the socket, the pulls and the outbox.
- Other tabs are **followers**. They read `logi-team`, write their own changes into `out` and `recs` in one IndexedDB
  transaction, and say so on the BroadcastChannel `vdex-team`. The leader drains. When the leader takes something in,
  it says which records and rooms changed, and followers read those again.
- When the leader's tab closes, the lock passes to a follower, which becomes the leader.
- Leaving, a removal and an erase are broadcast: every tab lets go of the team at once and writes nothing more.
- Without `navigator.locks` (Safari before 15.4) a second tab cannot open the team space. It says "Your team is open in
  another tab of this browser" and offers the personal space. (A heartbeat in `logi-team-tab-lock`, written every 5 s,
  tells it so.)
- The personal space's two-window rules (the `storage` listener, `takeDisk()`) are untouched.

### 5.8 Start-up order (`js/app.js`)

Nothing organisational runs on a personal start. The whole change to the start path is this, placed after
`await lock.ensurePin()` and before the tabs are made:

```js
// Vdex for Organisations. Nothing is fetched unless this device is in a team, was told teams are on, or was opened
// by a team link. Only a device in a team waits, and only for its own cache (its files are kept offline).
const orgAt = k => { try { return localStorage.getItem(k); } catch { return null; } };
const inTeam = !!orgAt('logi-space');
const orgBoot = () => import('./org/boot.js').then(m => m.boot(), () => null);
let org = inTeam || orgAt('vdex-org-status') || /^#team=/.test(location.hash) || (window.vdexDesktop && window.vdexDesktop.org) ? orgBoot() : null;
```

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
  const o = org && await org; if (o && o.flow) await o.flow;                 // the first-use question, if it was asked
  setTimeout(() => startTour(), Math.max(0, 700 - (Date.now() - t0))); }); }
```

  On a first start the licence is therefore asked for at once, not at the idle moment. If the answer takes longer than
  2 s the walkthrough starts, and the question is offered when the walkthrough ends. This timing is the one thing a
  personal first start does differently while `ORG` is unset (the walkthrough starts when the licence is known,
  between 0.7 and 2 s after the app is drawn);
- `hashchange`: a `#team=` fragment put on an open page starts `orgBoot()` as `#add=` starts its sheet.

`boot.js` imports nothing and is under 6 KB. It does nothing unless `window.logiShell` exists (§4.2). `boot()`:

1. **In a team** (`logi-space` is there): imports `shell.js` and `space.js`, opens the cache, and if `show` is `team`
   shows the team before the first page is drawn (it hands `logiShell` the team's sections, which `js/app.js` then
   builds the drum from). After `TIMES.earlyMs` (1.5 s) the start stops waiting: the personal space is drawn, and the
   team opens when it is ready. It remakes the marker cache `logi-org` if the browser dropped it. It never waits for the network; the first pull runs after the page is
   drawn.
2. **A team link** (`#team=…`): takes the fragment out of the address bar, then asks `GET /org/status`. On `off` it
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
`js/org/`, `js/pages/team.js`, `js/zip-write.js`, `org-terms.html` and `org-privacy.html`; and `ORG_SHELL`, which is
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
| Scope blind key `B[s]`, 32 bytes, one per scope, never rotated | The starting device | The same devices; it travels in every wrap | Scrambling record ids for the server |
| Record key | `HKDF(K[s][e], salt = '', info = 'vdex-org rec key v1')` | derived | Sealing records |
| Message key | `HKDF(K[s][e], '', 'vdex-org msg key v1')` | derived | Sealing chat messages |
| File key, 32 random bytes per file | The uploading device | Inside the message that carries the file | Sealing that file's chunks |
| Key check `kc` | `b64u(HKDF(K[s][e], '', 'vdex-org kc v1', 16 bytes))`: 22 characters | in the log, public | Lets a device tell a right key from a wrong one. 128 bits, so nobody can find two keys with one check |
| Recovery key pair (`sign`, `dh`) | The admin's device at the start | Sealed in the recovery bundle on the server; opened only by the recovery secret | Admitting a new admin device; receiving a wrap of every scope |
| Recovery secret, 20 random bytes | The admin's device | The admin, on paper. Never stored (decision 18) | Opening the bundle |
| Link key pair, link secret | The admin's device, for one invitation | In the join link's fragment | §6.7 |
| Cache key | `lock.orgKey()` | memory, while unlocked | Sealing `logi-team` |
| Server keys | the Worker | the Worker | From `ORG_SECRET`, which never changes: `k_addr`, `k_mail`. From `ORG_TOKEN_SECRET`, which can be changed: `k_token`, `k_ticket`. HKDF with a label each; none leaves the server |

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
  given `state.kcs[s][e]` and returns no key that fails it). It keeps only keys for scopes its member holds.
- **The server keeps one wrap per key, device and sender** (`(s, e, to, by)`), and gives a device all of them. One
  good wrap is enough, so a bad one from one sender cannot stand in a good one's way.
- **A wrap that fails** (`sig`, `kc`, `open`, `writer`) is reported: `POST /org/t/:t/wraps/refuse`
  `{ s, e, by, why, at, sig }`, signed by the receiving device over
  `'vdex-org refuse v1\n' + canon({ t, s, e, to, by, why, at })`. The server deletes that wrap, never takes that
  sender's wrap for that key and device again (`wrap-refused`), and the need shows again for every other holder.
  Refusals are counted **per sending member and refusing member**: after 3 (`wrapRefusals`) that sender's wraps are
  no longer taken for that receiver's devices, until the admin has looked. Other members' devices still take them,
  so a receiver that lies about good wraps silences nobody but itself. The admin sees "<receiver>'s Vdex refused
  keys sent by <sender>'s", with both named. **An admin device's wrap is always taken.** This is SEC-08.
- **A device wraps only from its own verified log**: for recipients, and with `dh` keys, that are in its own state.
  The server's `needs` list only tells it where to look; a need its own state does not show is ignored.
- **Needs.** The reducer says which devices lack which keys (`needs(state, have)`). Any open device that holds the key
  supplies it: it wraps and posts. So a new member's keys come from whichever team device is open.
- **The device that makes a scope key also posts a wrap of it to itself**, at the genesis and at every rotation.
  `needs()` lists the maker like any other holder until a wrap for it is there, and its own wrap is how that device
  gets the key back after its cache is lost.
- **Older epochs.** A device new to a scope needs the older epochs too, to read what is already there. Holders wrap
  every epoch they hold that the newcomer lacks.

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
  appends `rotate` with the new `kc`, and in the same request posts wraps of the new key for every device that holds
  the scope, for the recovery key, and for every open join link that carries the scope. `outbox.js` holds back items
  of a due scope until the rotation is in.
- The server refuses a record or message sealed with an epoch older than the scope's current one (`epoch`), and one
  for a scope that is `due` (`epoch`, with `due: true`), so nothing new is written under a key a removed member holds.
- Old epochs' keys are kept by devices to read old records. A record is sealed again under the current epoch the next
  time it is changed.
- Everything about a rotation can be checked from the log: who rotated, when, and the new key's check value.

### 7.5 What the server checks when appending

`POST /org/t/:t/log` `{ prev, entries: [ … ], wraps?: [ … ], bundle?, pack?, mail? }`:

1. the token's device is in the state; the request's `prev` is the current head, or `409 head` with the entries since;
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
   `exp`; the member's entries a day (§7.1);
7. **a `drop` of an older device of the same member, by a device admitted less than 24 hours ago by the server's own
   clock, is refused (`too-new`).** A device that was just let in cannot at once put the member's real devices out.
   This is the server's check, not the reducer's: the reducer has no clock. It protects only with an honest server;
8. a request carries at most 20 entries, in a body of at most 1 MiB, and at most 50 wraps; beside a `recovery` entry,
   up to 2,000 wraps (every scope at every epoch). A full log, or a member's entries for the day used up, answers
   `busy`. An `end` entry is not taken here: it has its own route, which asks for a code (§10.2);
9. everything is stored in one transaction, and a `sync` frame goes to every socket. A socket whose member's pages
   changed, or who was dropped, is closed (`bye`), and opens again with its new grants.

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
- **The full history alert is kept for what only a server can do**: a head that goes down; a log that does not contain
  this device's head; and an `hh` that differs from this device's own entry at a number it holds (`writer`, with
  `detail: 'head'`).
- **Its head never goes down.** A log that does not contain the device's stored head at its place is a rollback or a
  fork: the device stops syncing, shows the **history alert** ("This team's history on the server does not match what
  this device saw"), and tells the person what to do: the admin compares safety codes and heads with the member (Team →
  Devices shows the head's number and first characters); the member can then join again, which takes the admin's log
  afresh.
- **Heads travel in what devices sign.** Every record and message names the head its writer had (`hn`, `hh`). A device
  that opens one whose head is not on its own chain, at a number it has, has caught the server showing two histories.
- Every request carries the device's head; the server answers with the entries since. The socket's `hello` does too.


---

## 8. Records and sync

### 8.1 Scopes, kinds and pages

A **scope** is a key and the things sealed with it. There are eight: `team`, which every member holds, and one for
each page setting. A **kind** is a sort of record; each kind lives in one scope (`KINDS` in `proto.js`). A record's id
is `rid = <kind>:<id>`.

| Scope | Who holds it | Kinds | From the store's |
|---|---|---|---|
| `team` | Every member | `team` (`team:main`: the name and notes; `team:profile`: the business details documents carry), `dir` (one per member: name, address), `dev` (one per device: its label and kind), `role`, `arch` | `profile`, `myRoles` |
| `bookings` | Members with Bookings | `booking`, `tpl`, `chk` (`chk:main`) | `bookings`, `projectTemplates`, `templates` |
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
- `join(kind, core, money) → record`. **`join()` takes money only from the money part.** A money field found in a core
  record is dropped and reported (`refused: 'shape'`), so a member without the Money key cannot plant a budget or a
  rate in a booking for others to take as real.
- A device without Money writes cores only and never touches a money part. A device with Money writes both; they are
  two records, each with its own version, and either can change without the other.
- A booking deleted: both parts get a tombstone, the money part's from a device that holds Money (the admin's always
  does; it tidies money parts whose booking is gone).
- `MONEY_SPLIT` in `proto.js` is the list. A new money field in a form goes into that list in the same commit.
- Equipment values and insurance premiums are not Money: they belong to their own pages.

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
  8. where this device holds the version before (`ver − 1`), `pv` is the hash of its sealed bytes: else `chain`, and
     the history alert (the server gave two devices different versions under one number);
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
  rooms: [ { room, seq, read, n } … ],             // each room's last seq, this member's read mark, unread by others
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
  **Use theirs**. Notices are in `meta` as `conflict:<rid>` and on the Team page.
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
for this; in the personal space it is as today.

### 8.8 The outbox, offline edits and refusals

- `space.changed()` runs after every `update()` on the team's database. It compares each record of the changed lists
  with the copy last assembled (the canonical text of `check(kind, body).body` on both sides, §8.3), and for each that differs writes `local` beside its `recs` row and an
  `out` item naming the rid, in one IndexedDB transaction. Sealing and IndexedDB are asynchronous, so the write is
  not finished when `update()` returns: until it is, the change is held in memory, and a page that is closed in that
  instant is asked to wait (`beforeunload`), as a form with typing is.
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
- `outbox.js` sends in order. For a record it seals **the latest `local`** at send time, with `base` = the last
  confirmed version. While one push of a record is in flight, later edits only update `local`; when the answer comes,
  the confirmed copy becomes the new `base`, and if `local` has moved on it is sent again on top. So an edit made while
  another is on its way is never sent over a merged result, and never lost.
- Offline, edits pile up as one waiting item per record. Back online they go in order. Retries wait 2 s, 5 s, 15 s,
  60 s, then 5 minutes (`outboxRetryMs`), and at once when the connection returns.
- Before it sends, the outbox rotates any due scope this device may rotate (§7.4).
- **Not saved.** An item the server refuses for good (`forbidden`, `too-large`, `quota-text`, a shape refusal, a failed
  merge) moves to a list the person sees: a red dot on the switch, and Team → Not saved, each with what it was, why,
  and **Try again**, **Copy the text** or **Discard**. Nothing typed is ever dropped without a word.
- `read-only` and `over-seats` are not failures of an item: the team's gate has closed. The gate (`space.gate()`)
  refuses the next `update()` with a sentence, as the licence's gate does, and what was already queued waits.
- A device that is removed, or whose team ended, gets `removed` or `ended`: the outbox stops, the person is told what
  was not sent and can copy it, and the team space closes (§11.7).

### 8.9 Tombstones

- Deleting is writing a version with the tombstone flag and no body. `remove()` in the team space leaves the id in
  `db.deleted` as always; `space.changed()` turns that into the tombstone.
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
| A booking's chat | `b.<the booking record's blind key>` | the `bookings` scope's message key | Every member who has Bookings (decision 6) |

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
  files: [ { fid, name, type, size, n, key, nonce, thumb?, w?, h?, secs? } ],   // at most 10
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
  - a message (`{ id, mid }`): both equal `after`'s, else `chain`, and the history alert;
  - **nothing, though this device has fetched the part of the room that covers that number** (`null`): `hole`. The
    caller fetches that part again and opens the message again; if it is still `null`, `chain` and the history
    alert. So the server cannot leave out a message a later writer saw;
  - not fetched yet (`undefined`): nothing to check.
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

### 9.4 Unread counts

- A member's **read mark** for a room is the highest `seq` they have seen. It is stored on the server as a number per
  member and room, so a person's devices agree (`POST …/read`, and the `mark` frame; marks only go up).
- A room is **read** when its thread is on screen, Vdex is in front, and the newest message has been in view.
- **A device counts unread itself** for rooms it holds messages for: messages after the mark, not its member's own,
  not deleted. For rooms it has not fetched it uses the server's `n` from the sync answer, which leaves deleted
  messages out too. A deletion arrives as a `msg` frame (or by the poll), and the count is worked out again at once.
- Where the counts show: on the Team tab (general plus bookings), on the Bookings tab and on each booking's row and
  Chat button (that booking), on the switch while the personal space shows. A mention shows `@` beside the number.
- Counts are announced politely once (`announce('3 new messages in General')`), never for each message.

### 9.5 Edit and delete

- People edit and delete their own messages; the admin can edit or delete any (item 14).
- An edit is the same `id` with `ver + 1`, new text, and `edited: { by, at }`. A deletion is `ver + 1` with the
  tombstone flag and no text or files. Both are signed by the device that made them.
- **The server checks** who may: the token's member is the message's author, or the admin. It keeps the newest version
  only, frees a deleted message's files, and sends a `msg` frame.
- **Every device checks** the same from the signature: the signer's member is the author or the admin at the head the
  message names. An admin's edit shows "edited by <admin>"; a deletion shows "Message deleted", or "deleted by <admin>".
- **No going back** (SEC-10): a device keeps the highest version it has seen of every message (`floors`), for as long
  as it holds the room. A version at or under it is refused. A deleted message cannot be shown again by the server.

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
  An upload not finished in 24 hours is deleted and its bytes freed.
- **Download**: `GET …/files/:fid/:i`, opened chunk by chunk and streamed to a Blob.
- **Photos** are made smaller before sealing: 2,560 pixels on the long side, JPEG at 0.85, unless the person picks
  **Original**. Each gets a thumbnail (320 pixels on the long side). A video gets a poster frame where the browser can
  make one. Position data in a photo is removed with the re-encoding (not with Original, and the sheet says so).
- Files can be picked, dropped, pasted, or taken with the camera (`<input capture>`).
- A file's name and type are inside the sealed message. The server sees sizes only.

### 9.7 @mentions

Typing `@` in the composer opens a list of the members who can read the room (a listbox driven by
`aria-activedescendant`, as the search panel is). A choice puts the name in the text and the member id in `mentions`.
The server cannot see mentions, so devices find them: a `msg` frame carries the sealed message itself, the device opens
it, and if it mentions this member it toasts ("Sam mentioned you in Harbour Brewing") and marks the room `@`. After
time away, the first sync's rooms with new messages are fetched and scanned, newest 50 each.

### 9.8 The live connection

**The socket.**

1. `POST /org/t/:t/live-ticket` (signed in) → `{ k }`: a ticket good for 30 seconds and one use, signed with
   `k_ticket`, naming the team, the device and a random id.
2. `new WebSocket('wss://<host>/org/t/<tid>/live?k=<ticket>')`. The Worker checks the ticket's signature and time
   **before** it calls the team's object, so a request without one costs the team nothing. The object checks the
   ticket's id has not been used, and that the device is still in the log.
3. The object accepts with the WebSocket Hibernation API (`ctx.acceptWebSocket(ws, [did, mid])`), keeps
   `{ did, mid, scopes }` as the socket's attachment, and sets
   `setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))`, so pings never wake it. It sleeps
   between events and is not billed for the time connected.
4. The server sends `hello` (`{ head, cursor, billing }`). The device counts the socket as up only from then.
5. A new socket from a device closes that device's older one (`bye`, `replaced`). Nobody else's socket is ever closed
   to make room: the number of sockets is bounded by the number of devices.

Frames are JSON text, `{ t: <a name from FRAMES>, … }`:

| From the server | Carries | The device then |
|---|---|---|
| `hello` | `head`, `c`, `cursor` (the same number as text), `billing` | Pulls if it is behind `c` |
| `sync` | `c` | Pulls |
| `msg` | `room, seq, id, ver, mid, e, f, at, ct` | Opens it, shows it, counts unread, looks for a mention |
| `read` | `room, seq` | Moves its read mark (another of this member's devices read) |
| `join` | the join request | Admits, or shows it to the admin (§11.3) |
| `bill` | `billing` | Updates the gate and the banners |
| `bye` | `code` | `replaced`: stops, without reconnecting. `closed`: shows teams paused. `removed` and `ended` only make the device pull: it believes the log, not the frame (§7.6). The server sends `removed` both to a dropped device and to a member whose pages changed (there is no other code): either way the device pulls, and decides from the verified log alone |

From the device: `mark` (`{ room, seq }`) only. Everything else a device sends goes over HTTPS, so there is one way to
send, with one outbox.

**The polling fallback, which really polls** (`live.js`).

- Two timers that do not know each other: the **reconnect** timer (1 s doubling to 60 s, with jitter) and the **poll**
  timer.
- The poll timer runs whenever Vdex is in front, online, and **no socket is up and greeted**. Every 60 s, or every
  15 s while a chat is on screen, it pulls (`sync`), which brings records, each room's last `seq` and unread counts,
  and then fetches the tail of every room that moved. It is started when the team opens and stopped only by `hello`.
  A failed reconnect does not touch it.
- After 3 socket failures in a row the socket is tried only every 10 minutes (`socketRetryMs`); polling carries on.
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
  logged and refused). The bucket's jurisdiction is the line above. If the account cannot make an EU bucket at
  stage A, the `jurisdiction` member is taken out and `ORG_PLACE` is `auto` (§24). workerd does not have
  jurisdictions, so every test runs `auto`; `eu` is proven in the owner beta.
- The bucket must exist before the first publish that carries this file, or that publish fails.

### 10.2 Routes

All under `/org`. Every answer is JSON with `Cache-Control: no-store` (but `status` and `price`: `public, max-age=300`)
and `X-Content-Type-Options: nosniff`. A refusal is `{ "error": "<code>" }` with the status `ERR` gives. No route sends
cross-origin headers except `admin` (the owner's tool is a local file). Bodies are JSON of at most 64 KiB, except:
`POST log` 1 MiB, `POST teams` 256 KiB, `POST push` about 11 MiB (8 MiB of sealed bytes, written as base64), the
webhook 1 MiB. A body over its limit is refused from its `Content-Length`, and by a counter while it is read.
"Device" below means: a valid token, whose device is in the team's log now.

**The device's head.** A device sends the number of its own verified log head with every team request, as the header
`X-Org-Head: <n>`. A `removed` or `ended` answer then carries `{ head, log, more }`: the entries since that head (for a
removed device, up to the entry that took it out, and no further), which is the proof §7.6 asks for. Without the
header the log is given from the genesis. `more: true` means ask again with `?from=`.

This section is **as track S1 built it**. `buy`, `price`, `stripe-webhook`, `admin`, `billing` and `/t/:t/buy` are
track S2's; until S2 is in they answer `not-ready`.

**Open routes** (limited per requester, §10.8)

| Method and path | Request → answer | Refusals |
|---|---|---|
| `GET /status` | → `{ mode, apps, v, min, terms }` | none (`mode: 'off'` while unset) |
| `GET /price` | → `{ currency, country, base: { price, taxed }, seat: { price, taxed } }` | `not-ready` |
| `POST /auth/start` | `{ email, purpose: 'start' \| 'join' \| 'recover' \| 'forget', terms }` (`terms` is needed for `start` and `join` only) → `{ sent: true, left }` after a fixed half second, whatever the address; the email goes out after the answer | `bad-request`, `terms`, `beta`, `busy`, `mail-cap`, `closed` |
| `POST /auth/verify` | `{ email, code, purpose, device: { did, sign, dh, kind }, at, proof }` (the proof is over `{ email, purpose, did, at }`, the email exactly as sent) → `{ token, exp, ah, in: { tid, mid, role }?, invitations: [ { tid, mid, exp } ] }` | `code`, `tries`, `bad-request`, `busy` |
| `POST /auth/refresh` | `{ token, at, sig }` (the device signs `'vdex-org auth v1\n' + canon({ token, at })`; `at` must be above the last one used) → `{ token, exp }` | `unauthorised`, `removed` |
| `GET /buy?p=` | → `302` to a Payment Link | `not-found`, `expired` |
| `GET /no-invites?k=` | the link in an invitation email (`k` is signed, and names the address's hash) → a plain page with one button, "Don't invite this address again". The GET changes nothing (mail scanners open links) | `not-found` |
| `POST /no-invites` | the button: `k` as a form field → a plain page: "This address will not be invited again." It means: never emailed an invitation. An invitation made for that address is still listed when the person signs in on the join screen, and that sign-in clears the mark | `not-found` |
| `POST /stripe-webhook` | Stripe's signed event → `{ ok: true }`. Not held to requester limits; its signature is checked before any object is called | `unauthorised`; `server` (Stripe sends it again) |
| `POST /admin` | a request signed with the owner's key, as `/licence/admin` | `unauthorised` |

**Signed-in routes** (a valid token)

| Method and path | Request → answer | Refusals |
|---|---|---|
| `GET /me` | → `{ ah, in?, invitations, trial: 'free' \| 'used' }` | `unauthorised` |
| `POST /auth/forget` | `{ code }` → `{ ok: true, kept: ['trial-mark'] }` | `in-team`, `code` |
| `POST /teams/check` | → `{ trial: 'free' \| 'used' \| 'full', apps }` | `beta`, `other-team` |
| `POST /teams` | `{ genesis, bundle, wraps, terms, email? }` (`email`: the admin's own address, checked against the token and kept sealed, for notices) → `201 { tid, billing }`; the same genesis again, from the same address → `200`, the same answer. Never refused for a used or full trial: the team then starts `unpaid` (§12.2) | `bad-entry`, `other-team`, `apps`, `terms`, `beta`, `busy` |
| `POST /join` | `{ tid, mid, req: { t, mid, did, sign, dh, at, terms, sig }, email? }` (`email`: the joiner's own address, checked and sealed, for the one new-device email; a device always sends it) → `{ state: 'waiting' \| 'admitted' \| 'strict' }`. `req.did` must be the token's device. A device id that was ever in the log, or that the admin refused, answers `not-invited`. Too many waiting (3 a member, 30 a team) answers `busy` | `not-invited`, `expired`, `devices`, `other-team`, `seats`, `terms`, `busy` |
| `GET /join?tid=&from=` | the asker's own request, by its device id → `{ state: 'waiting' \| 'strict' }`, or `{ state: 'admitted', log, wraps, head, more }` (how a waiting device learns it is in; `from` pages a long log) | `not-invited` |

**Team routes** (`/t/:t/…`, a device of that team). The team's object decides from the log's state: a device that was
once in it gets `removed` with the entries up to its removal; anyone else `forbidden`; an ended team answers `ended`.
Only after that does a request count against the team's day (§10.8).

| Method and path | Request → answer | Refusals besides `unauthorised`, `forbidden`, `busy` |
|---|---|---|
| `GET /t/:t/sync?since=` | §8.4. Also `c`, the team's change counter (what `hello` and `sync` frames carry; the cursor is the server's own text and is never read by a device), and for the admin `notes` and `refusals`. Waiting join requests go to every member's device, but in strict mode, and for a device of the admin's own, to the admin only | — |
| `POST /t/:t/push` | §8.5 | per item: `conflict`, `epoch`, `forbidden`, `read-only`, `over-seats`, `quota-text`, `too-large` |
| `GET /t/:t/log?from=` | → `{ head, log, more }`. For devices in the team only: someone invited who never joins cannot read who is in it. A removed device is served up to its removal | — |
| `GET /t/:t/recovery` | a sign-in with the admin's address (no device in the team needed) → `{ bundle, wraps, head, log, more }` (`?from=` pages a long log); 5 a day for a team | `forbidden`, `busy` |
| `GET /t/:t/pack/:mid` | a sign-in with that invitation's address, for an invitation with a link → `{ pack, wraps, head, log, more }` (`?from=`) | `forbidden`, `expired`, `not-found` |
| `POST /t/:t/log` | §7.5 → `{ head }`, and with an invitation's `mail`, `mail: 'sent' \| 'cap'` | `head`, `bad-entry`, `bad-wrap`, `seats`, `read-only`, `other-team`, `devices`, `expired`, `too-new`, `busy` |
| `POST /t/:t/wraps` | `{ wraps: [ … ] }`, at most 50, each sent by the device that made it → `{ taken, refused }` | `bad-wrap`, `wrap-refused` |
| `POST /t/:t/wraps/refuse` | `{ s, e, by, why, at, sig }` → `{ ok: true, left }`. An admin sends `{ clear: { by: <mid>, to: <mid> } }` to take a sender's wraps for that receiver again ("until the admin has looked", §6.4) | `not-found`, `busy` |
| `GET /t/:t/joins` | → `{ joins: [ { mid, req } ] }` | — |
| `POST /t/:t/joins/refuse` | admin (strict mode's Refuse): `{ did }` → `{ ok: true }`; that device id is not taken again | `not-found` |
| `POST /t/:t/invite/prepare` | admin: `{ email }` → `{ ah, mail: true \| false }` (`mail: false`: the day's invitation emails are used up; the invitation can still be made, §11.1) | `self`, `member`, `invited`, `seats`, `over-seats`, `read-only` |
| `POST /t/:t/invite/resend` | admin: `{ mid, email }` → `{ sent: true, left }` | `not-found`, `mail-cap`, `expired` |
| `POST /t/:t/msg` | §9.3 → `{ seq, at }` | `epoch`, `read-only`, `over-seats`, `quota-text`, `too-large`, `forbidden` |
| `GET /t/:t/room/:room?before=&limit=` | → `{ msgs: [ { seq, id, ver, mid, e, f, at, ct } ], more }`, newest first | `not-found` |
| `POST /t/:t/read` | `{ marks: { <room>: seq } }` → `{ ok: true }` | — |
| `POST /t/:t/files` | `{ room, size, n }` → `{ fid, have }` | `quota-files`, `quota-free`, `file-size`, `read-only`, `over-seats` |
| `GET /t/:t/files/:fid` | → `{ size, n, have, done }` | `not-found` |
| `PUT /t/:t/files/:fid/:i` | the sealed chunk, at most 4 MiB + 16 → `{ ok: true }` | `too-large`, `not-found`, `forbidden` |
| `GET /t/:t/files/:fid/:i` | → the sealed chunk | `not-found` |
| `POST /t/:t/files/:fid/done` | → `{ ok: true }` | `bad-request` (chunks missing) |
| `DELETE /t/:t/files/:fid` | the uploader, before `done` → `{ ok: true }` | `not-found` |
| `POST /t/:t/number` | `{ kind }` or admin `{ kind, set }` → `{ n }` | `forbidden`, `read-only` |
| `POST /t/:t/live-ticket` | → `{ k }` | — |
| `GET /t/:t/live?k=` | the WebSocket | `unauthorised` (no upgrade) |
| `GET /t/:t/billing` | → the billing state (§12.5); members get the state without Stripe's ids | — |
| `POST /t/:t/buy` | admin: `{ kind: 'base' \| 'seats' }` → `{ url }` | `apps` (a store-app device), `forbidden` |
| `GET /t/:t/export?cursor=` | → a page of everything this member holds: records, rooms, messages, file lists | — (allowed while read-only) |
| `POST /t/:t/archive` | admin: `{ k, how: 'drive' \| 'device', size, at, sig }`, signed by the device over `'vdex-org archive v1\n' + canon({ t, k, how, size, at })` (it deletes a chat: a token alone is not enough) → `{ ok: true, freed }` | `not-found`, `forbidden` |
| `POST /t/:t/end` | admin: `{ entry, code }`, the code one asked for with purpose `forget` → `{ ok: true }`. The `end` entry goes through the same append as any other | `code`, `bad-entry` |

While a team is read-only these still work: every `GET`, read marks, the socket, `export`, `archive`, `buy`, `end`,
and the log operations §7.5 lists. Records and messages are not taken, tombstones included: a read-only team's
content stays exactly as it is.

### 10.3 Signing in (`auth.mjs`)

The same 6-digit code by email that the website's licence uses, with its own records and limits.

- **A code** is 6 digits, good for 15 minutes and 5 tries. It is stored hashed (`SHA-256(salt | ah | code)`) in the
  address's Mailbox.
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
- The store reviewers' fixed address and code (`REVIEW_EMAIL`, `REVIEW_CODE`) work here as for the licence, with the
  same counted tries, so Apple and Google can join the owner's test team.

### 10.4 The Team object (`team.mjs`)

One per team, named by the team id. SQLite storage:

| Table | Columns | Holds |
|---|---|---|
| `kv` | `k TEXT PRIMARY KEY, v` | `made`, `place`, `billing` (§12.5), `usage`, `pausedAt`, `bundle`, `counter`, `daily` |
| `log` | `n INTEGER PRIMARY KEY, h BLOB, entry TEXT` | The log. The reducer's state is kept in memory and in `kv.state` |
| `wraps` | `s, e, did, by, ct, sig, at, PRIMARY KEY (s, e, did, by)` | One wrap per key, device and sender (`did` may be `recovery` or `link:<mid>`). A dropped device's rows are deleted |
| `refused` | `s, e, did, by, bymid, tomid, why, at` | Wraps a device refused, counted by sending member and refusing member (§6.4) |
| `devs` | `did PRIMARY KEY, mid, kind, seen, since, out` | Each device's kind and last day of use; `since`: the server's own time when it took the admission (for the 24-hour rule, §7.5); `out`: when it left |
| `recs` | `s, k, ver, e, f, size, c, at, ct BLOB, PRIMARY KEY (s, k)`; an index on `c` | The newest version of each record |
| `rooms` | `room PRIMARY KEY, s, seq` | Each room's last `seq` |
| `msgs` | `room, seq, id, ver, mid, e, f, size, at, ct BLOB, PRIMARY KEY (room, seq)`; unique `(room, id)` | The newest version of each message |
| `reads` | `mid, room, seq, PRIMARY KEY (mid, room)` | Read marks |
| `files` | `fid PRIMARY KEY, room, msg, mid, size, n, have BLOB, done, at` | Uploads and files |
| `joins` | `did PRIMARY KEY, mid, req, at, kind, mail` | Join requests that wait, with the device's kind and the joiner's address, sealed. `kv.blocked` holds the device ids the admin refused (the newest 500) |
| `mailq` | `id PRIMARY KEY, kind, to_sealed, due, tries, data` | Emails to send; the address sealed with `k_mail` |
| `tickets` | `id PRIMARY KEY, kind, exp, used` | Socket tickets used; purchase tickets issued, and for 48 hours after one was used at `/org/buy` (§12.3) |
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
raised to now. What stays is the trial mark, and nothing else. What a **team** keeps is separate and is said plainly:
a team's log keeps the scrambled address of everyone who was ever in it, until the team itself is deleted (DOC-1).

### 10.6 The Meter object (`meter.mjs`)

One in all, named `meter`. Counters only, no content and no addresses:

- trials running now (at most `ORG_TRIALS_MAX`, 10), each with its end; a place is freed the day the trial ends, paid
  or not (decision 21); trial starts in the last 30 days (at most 20);
- the day's emails by class (§10.9), with the notices' reserve for last-week emails;
- each team's kind: `paid` and `late` count as paid; every other kind is under the brakes of §16.2;
- per requester (the visitor's address, an IPv6 address by its `/56`, hashed with the day): open requests a minute and a
  day, code emails, start codes, trial starts in 30 days;
- per team: requests today, reported by the Team object in batches of 50;
- the bytes all unpaid teams hold, for the two brakes (§16.2), reported by each Team object when it changes by 1 MB or
  hourly;
- **which team a Stripe subscription belongs to** (`subs`: `sub → tid, kind`, and `customer → tid`), written when a
  checkout completes. Stripe's later events (`invoice.*`, `customer.subscription.*`, `charge.*`) carry no reference of
  ours; this is how the webhook finds their team.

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
| A requester with no sign-in | 30 requests a minute, 300 a day; 5 code emails a day; 3 start codes a day; 3 join requests an hour, 6 a day; while `ORG_PLAN` is `free`, 1 free trial in 30 days | `busy` with `retry` |
| An address | 5 codes an hour, 4 a day; 5 tries a code; 5 open invitations | (silent), `tries` |
| A device | A bucket of 240 requests, refilled 4 a second. Chunk and export requests have a bucket of their own, 60 a minute, so a big upload cannot starve the rest | `busy` with `retry`; the device waits and retries, up to 30 s |
| A member | 5 devices; 20 open uploads; 3 waiting join requests | `devices`, `busy` |
| A team | Requests a day: trial 5,000, paid 100,000, read-only 1,000. **A request counts against a team only once the object has found the token's device in its log.** Requests refused as `removed`, `forbidden` or `unauthorised`, and join requests by people not yet in the team, count against the requester (SEC-02); after 20 refusals in a day from one sign-in the Worker answers without calling the object. One device may use at most a quarter of its team's day | `busy-day` |
| A team | Text: trial 50 MiB, paid 500 MiB. Files: trial 500 MiB, paid 25 GiB plus 2 GiB for each extra seat. A file: 200 MiB | `quota-text`, `quota-files`, `file-size` |
| A team | 50 open invitations; 30 waiting join requests; 20,000 log entries; invitation emails a day: trial 5, paid 10 | `seats`, `busy`, `mail-cap` |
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
| `deleted` | The admin | When the team has been deleted | notices |

- **Shares.** The day's 30 (`ORG_EMAILS_PER_DAY`) are split 4, 10, 8 and 8: codes to start a team, codes to join,
  recover or forget, invitations, notices. A share cannot use another's. Codes to start go to any address, so they
  have the small share: strangers asking for them can never stop a member signing in, and neither they nor
  invitations can stop a last-week warning. Raising the variable scales the shares.
- **Inside the notices' share**: last-week emails go first. What is held back for them on a day is the number of
  last-week emails still due that day (teams in their last week that have not had today's), at most 7
  (`lastWeekReserved`). With none due, all 8 are free. Within what is left, `device` emails go before the other
  notices: a new-device email is a security notice. (S1 built a fixed reserve of 7; S2 changes those lines of
  `meter.mjs` to this rule, §22.5.)
- **A member cannot sign in five new devices in one day**: an address gets 4 codes a day (3 for an unpaid team's
  addresses). The screens say so when the codes run out, and when to try again.
- **One trial team cannot use up the join codes.** Codes to addresses that are in, or invited to, one trial team: at
  most 3 a day for that team (`codesPerTrialTeamDay`). Otherwise one trial admin who invites a few addresses of their
  own could ask for the whole day's share.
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
- The admin's address for notices: the admin's device gives it at the start and after each sign-in; it is kept sealed
  with `k_mail` in `kv`.

### 10.10 Logs (decisions 19 and 23)

- Cloudflare's own request logs stay on (`observability.enabled`), and the privacy notice says so.
- The organisation code logs **errors and refusals only**: one line with the route's name, the error code and the
  team id. Never a line per request, per socket frame or per chunk. Never an address, a token, a code, a ticket, a
  key, a record or a message. Socket pings never run code.
- `head_sampling_rate` starts at 1. `docs/cloudflare.md` and `docs/organisations.md` say where the dashboard shows
  the month's log volume, and when to lower the rate: when a month passes 25 GB of the 50 GB that Workers Paid
  includes.
- Spec 132 reads everything the Worker logged during its run and fails on any address, token or `ct`.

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

**`ORG=closed`, and `ORG` unset after it was set**, is the emergency stop. Exactly:

- every `/org` route answers `closed` (or `not-ready` when unset), and `status` says so; an open socket is closed
  with `bye` at its team's next alarm or its next frame, not the instant the variable is changed;
- **the Stripe webhook is still taken in and acted on**, so no payment, refund or cancellation is lost;
- **alarms delete nothing and send nothing.** An alarm that fires while closed notes `pausedAt` once and sets itself an
  hour on. When it first fires open again, it adds the time closed to the trial's end, the read-only day and the
  deletion day, and carries on. Nothing is lost and nothing is deleted while closed, however long (DOC-6);
- devices keep showing the team from their cache, read-only, with one line: "Teams are paused for maintenance. Your
  work on this device is safe and will be sent when they are back." Edits already queued wait in the outbox.

### 10.12 The owner's tools (`admin.mjs`)

Signed requests from `tools/licence-generator.html`, in a section of their own, as `/licence/admin` is:
look a team up **by the admin's address** (the page never asks for a team id, which Vdex never shows): its state,
dates, seats, usage; give a trial more days; **Allow one more start** for an address (clears its trial mark); the
totals of the Meter; stop new trials. No tool reads content: there is none to read.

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
   will be let in the next time one of them does." and the request waits (for the invitation's life).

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
2. **Name the team** (kept sealed).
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
   so a second send can never make a second team or use a second trial (PPL-01).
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
- **Leave team** (Settings → Account, and the Team page): a confirmation that names what goes ("The team's bookings and
  chats leave this device. Your own Vdex is not touched."), offers Download everything first, then appends `leave`,
  deletes `logi-team`, `logi-space` and `logi-team-tab`, and shows the personal space. Offline, the leave is held.
- **Removed** by the admin: at the next request the device gets `removed`, **with the log entries since its head**.
  Only when those verify and show the removal does the device believe it: it stops syncing, says "You are no longer
  in <team>", and lists anything that was still waiting to be sent so it can be copied. The team's copy stays on the
  device as it was until the person taps **Remove <team> from this device**. A `removed` or `ended`
  answer without entries that prove it is not believed: the device shows the history alert and deletes nothing. The
  team's copy never leaves a device except by the person's own tap (Leave team, Remove from this device) or an erase
  of the device.
- A removed or leaving member's scopes are rotated by the next device that holds them (§7.4).
- **The admin cannot leave.** Team settings → **Delete this team** asks for the team's name typed and a fresh code,
  warns "This address cannot have another free trial", offers Download everything, then appends `end`. The server
  keeps the log alone for 7 more days, so the other devices can verify that the team really ended (§10.11).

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
- A trial's place among the 10 is freed the day it ends, paid or not.
- Paying during the trial starts the paid year on the day of payment.
- An address whose trial is used can still start a team: it begins `unpaid`, with the trial's quotas, read-only until
  paid, and is deleted after 14 days if never paid, with one email to the admin 3 days before (`unpaid-ending`).
  Decision 3's six months are for teams that were used: a trial that ran, or a team that paid.
- A trial that ends unpaid: the team turns read-only that day, and decision 3's six months begin.

### 12.3 Buying (decision 9)

Two Stripe Payment Links (Managed Payments): the base subscription, and the seat subscription with an adjustable
quantity. No API writes to Stripe, no proration, no Customer Portal.

1. The admin taps **Buy** (or **Add seats**) on the Team page, on the website or in the desktop app.
2. `POST /org/t/:t/buy` `{ kind }` → `{ url: '/org/buy?p=<ticket>' }`. The ticket is signed and names the team, the
   kind and a random id the Team object keeps. **The 10 minutes bound only the step to `/org/buy`.** Once a ticket
   has been used there, its id counts for 48 hours (`ticketKeptHours`) and for one payment, so someone who takes their
   time at Stripe's page is never charged for nothing.
3. `/org/buy` answers `302` to the Payment Link with `?client_reference_id=<tid>.<ticket id>` (and
   `&prefilled_email=` the admin's address).
4. Stripe's `checkout.session.completed` reaches the webhook. It counts **only** when the session's `payment_link` is
   one of `ORG_PAYMENT_LINKS` and its reference names a ticket that team issued (SEC-09). The Team object then reads
   the subscription from Stripe with `ORG_STRIPE_SECRET_KEY` and sets its state, and the Meter notes which team that
   subscription and customer belong to (§10.6), so later events find it.
5. The admin's Vdex hears a `bill` frame and shows "Thank you. <team> is paid until <date>."

The owner finds a team from a payment by the admin's address in the owner's tool; in Stripe, the reference is on the
**Checkout Session**, not on the subscription (DOC-7).

### 12.4 Extra seats

Each purchase through the seats link is its own yearly subscription with its own quantity and renewal day. A team's
seats are 10 plus the quantities of its live seat subscriptions. Seats are added the moment the webhook says so. A seat
subscription that ends takes its seats away on its last day (§12.8).

### 12.5 States and the webhook (decision 20)

```js
billing = { state: 'trial' | 'paid' | 'late' | 'readonly' | 'unpaid' | 'ended',
            trialEnds, paidUntil, readonlySince, deleteOn, lateSince,
            seats: 10 + extra, members, invitations, over: { since, readonlyOn }?,
            base: { sub, cancelAtEnd }?, seatSubs: [ { sub, qty, until } ] }      // Stripe's ids only for the admin
```

| Event | Effect |
|---|---|
| `checkout.session.completed`, base link | `paid`; `paidUntil` from the subscription; the trial's place is freed |
| `checkout.session.completed`, seats link | A seat subscription is added |
| `invoice.paid` | `paidUntil` moves on; `late` clears |
| `invoice.payment_failed` on the base | `late`: still fully usable; the admin is told at once, by banner and email (decision 22). Stripe goes on retrying |
| `customer.subscription.updated` / `deleted`, base, status `unpaid` or `canceled`, or its period ended | `readonly` from that day; `deleteOn` = that day + 183 days |
| the same, for a seat subscription | Its seats go. If members then outnumber seats: the over-seats case (§12.8). Nothing is deleted |
| `charge.refunded` (in full; a part refund changes nothing), `charge.dispute.created` | The payment is found through its invoice. A base payment undone puts the team back where it would be without it: a trial still inside its 14 days runs on to its own end; otherwise `readonly`. A seat payment undone removes those seats |
| `charge.dispute.closed`, won | What the dispute undid is put back |

- Every event is checked (Stripe's signature, 5 minutes), counted once (its id), and answered `200` only when stored.
- The state is always read back from Stripe's subscription, never taken from the event's own fields, so events out of
  order cannot leave a wrong state.
- Paying again at any time before deletion makes a read-only team fully editable again (decision 3).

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
| The base subscription ends unpaid, or the trial ends unpaid (`readonly`) | A banner on every team screen: "<team> is read-only: its subscription has ended. Ask your admin." Nothing can be changed; everything can be read, and Download everything works | The same banner with **Pay to carry on** (not in the store apps), the date of deletion, and one email |
| The six months | The same | The same |
| **The last 7 days** | A stronger banner on every team screen: "<team> will be deleted on <date>. Download everything now." A sheet each time the team space is opened, with Download everything | The same banner and sheet, with Pay, Download everything and Archive now; **an email each day** |
| The deletion day | "<team> has been deleted from Vdex's server." The device keeps its copy, read-only, and offers **Remove from this device** (a deletion for non-payment has no log entry to prove it, §11.7) | An email. The team is deleted on the server (§10.11) |

Read-only is enforced twice: the server refuses writes (`read-only`), and the team's gate refuses `update()` with a
sentence, so no page pretends to save.

### 12.8 More members than seats (decisions 10 and 20)

- **At once**: no new invitations (`seats`). The admin's Team page says "<m> members and <i> invitations for <s> seats.
  Remove someone or add seats by <date>, or members become read-only on that day." (Members and invitations are counted
  apart. PPL-11.)
- **After 14 days' notice** (`over.readonlyOn`): members are read-only (`over-seats`); the admin can still edit, remove
  members, cancel invitations and buy seats. Members see "<team> has more members than seats, so it is read-only for
  members until your admin sorts it out."
- Nobody is removed automatically, and nothing is deleted. The moment members fit the seats again, it lifts.
- Open invitations that no seat is left for stay waiting; a join under one is refused with `seats` until there is room.

### 12.9 The store apps (decision 1)

In the Google Play app and the iPhone app (`where.js` knows them as `js/install.js` and `js/licence-web.js` do: the
`src=play` mark, the Android referrer, the stored mark; Capacitor's iOS platform) **no organisation price, no Buy, no
Add seats and no link to a place to buy is ever drawn**, in any state. Where another app shows them, the store apps
show this one sentence, and it is the only wording about buying in the store apps, the terms and the store answers
(banners that say a team is read-only say that, and "Ask your admin", in every app):

> "This team's subscription is managed by its admin. It can't be bought or changed in this app."

- `billing.js` builds every price, Buy and seats control through one function, `sell()`, which returns nothing in a
  store app. The server refuses `/t/:t/buy` and `/teams` (while `ORG_APPS` is `join`) for a device of kind `play` or
  `ios` as well.
- Members of a paid team sign in and use it in the store apps exactly as elsewhere.
- With `ORG_APPS=join` the store apps' first-use question offers Personal and Join a team. `ORG_APPS=on` adds Start a
  team (a trial; still no price). That switch needs no app release.
- **The Play mark is shared with Chrome.** The Play app is Chrome without its bar, and the mark that says "this is
  the Play app" lives in storage Chrome shares. So Chrome on a phone that once opened the Play app counts as the Play
  app: it can join and use a team, and shows no price. The guides and the organisation terms say so ("on an Android
  phone with the Vdex app, buy on a computer").
- **The personal licence's bar** (`js/licence.js`) is not the organisation's: on the iPhone it can carry the App
  Store's price for the personal licence. While a team shows it is hidden when the personal licence is fine, and
  otherwise reads "Your own Vdex is read-only. Your team is not affected." with no price and no Buy (U3).
- Spec 136 opens every team screen in every billing state on the Play and iPhone stand-ins and fails on any currency
  amount, "Buy", "seats" control, or link to `/org/buy`, `/buy` or `download.html` anywhere on a team screen.

---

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
this device**. The Team tab carries a dot while any wait.

**The archive only ever starts from the admin's tap.** No timer, no start-up run, no "a Google sign-in happens to be
there" run. Each tap archives every booking that waits, one after another, and can be stopped. (DOC-2.)

For each booking, `archive.js`:

1. builds a zip with `js/zip-write.js`, streamed, never whole in memory:
   `booking.json` (the booking with its money part), `chat.json` (every message in order: who, when, the text, its
   files' names), `files/<n>-<name>` (each file, opened), `README.txt` (what this is, and that it opens in any zip
   tool);
2. **Archive now**: uploads it to the admin's Google Drive in a folder "Vdex archive", with Google's resumable upload
   in pieces of 8 MiB, using the `drive.file` permission (Vdex sees only files it made). The sign-in window opens from
   the tap, as Google needs. The upload code is in `archive.js` itself; it takes `googleToken` and `loadGIS` from
   `js/providers.js`, which the live build exports, and `js/providers.js` is not changed;
   **Save to this device**: hands the zip to the browser's download, or the phone's save sheet;
3. **confirms the copy**: for Drive, the finished upload's answer names the file and its size, and the size must equal
   the bytes written; for this device, a question, "Is <name> saved where you can find it?", with **Yes, delete it from
   the team** and **Not yet**. Without a confirmed copy nothing is deleted, however long it waits;
4. tells the server (`POST …/archive`), which deletes the booking's room, messages and files and frees their bytes; the
   device then writes tombstones for the booking and its money part, and an `arch` record (title, dates, when, where
   the copy went, the Drive file's name) so the Team page can list **Archived bookings**.

A run that is interrupted starts that booking's zip again; bookings already confirmed are done. A booking not yet
archived stays on the server and counts toward the quota; the card says how much room archiving would free.

### 14.3 Download everything

One button (`everythingButton()`), on the Team page, in Settings → Account, on the read-only banners, in the last
week's sheet, and before leaving or deleting. **One tap, and never by itself.** It works in every billing state.

It makes `vdex-<team>-<date>.zip`: `team.json` (everything this member holds, in the shape of a Vdex backup, so it can
be opened with Import backup in a personal Vdex), `chats/<room>.json`, `files/…`, `README.txt`. The admin's holds
everything; a member's holds their pages. It pages through `GET …/export`, shows progress, and can be stopped.

### 14.4 An unpaid team

Decision 3 applies: read-only for six months, then deleted. Download everything is offered all through. In the last
week the banner and the sheet also offer the archive (`offers(el)`): Archive now for everything that is due, and
Download everything for the rest. While a team is **paid**, nothing of a booking is deleted without a confirmed copy.

---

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
only when `window.vdexOrg` exists (so never while `ORG` is unset), and its body comes from `account.js`.

| The device is | Account shows |
|---|---|
| In no team | "This Vdex is personal." **Start a team** (not in the store apps while `ORG_APPS` is `join`), **Join a team** |
| In a team | The team's name, your role, "Showing: My Vdex / <team>" with **Switch**; **Download everything**; **My devices**; **Leave team** (the admin: **Delete this team**, under Team settings) |
| Either | **Delete my organisation sign-in** (asks for a code; refused while in a team, with the reason) |

**Settings in the team space.** Settings is one page for both spaces, and most of it is about the device or the
person's own Vdex. While the team shows (U3):

| Section | In the team space |
|---|---|
| Report a problem | As today |
| Account | As above |
| General → Display & accessibility | As today (the device's) |
| General → Profile | Not drawn. The team's business details are in Team settings, for the admin (`team:profile`) |
| General → About & Licence | As today (the personal licence), with the sentence below. Take the tour: switches to the personal space first |
| Work & billing → Project templates, Workflow templates, Quotes & invoices | The team's. The admin edits them; a member sees them read-only (Quotes & invoices only with Money) |
| Work & billing → Hours & breaks | Not drawn (hours are personal) |
| Calendar & email | Not drawn (the calendar link is personal) |
| Field tool defaults | As today (the device's) |
| Storage, sync & backups | Not drawn. One line instead: "Your team's copy is kept on the team's server." with Download everything |
| Security | As today (the device's PIN) |
| Install | As today |

The About line in Settings → General → About & Licence gains one sentence while in a team: "Your team's licence is
separate from this one." Nothing else in About changes.

### 15.3 The switch

§5.6. It is in the top bar on every screen while the device is in a team, and nowhere otherwise.

### 15.4 The Team page (`js/pages/team.js`)

A section like any other (`{ id: 'team', label: 'Team', icon: '🤝' }`), drawn from cards, top
to bottom:

1. **Banners**: read-only, the last week, the card failing, over seats, the history alert, teams paused. One at a time,
   the most serious first.
2. **General chat** (`chatCard(el)`).
3. **Notices**: new devices to check, merge notices, Not saved, problems (refused records), each with its action.
4. **Members**: everyone's name and role. The admin sees pages, devices and invitations, with Invite, a member's
   sheet (pages, devices with safety codes, Remove), and for a waiting invitation Send again and Cancel.
5. **Devices**: this member's devices and safety codes; the admin's approvals in strict mode.
6. **Archive** (`archiveCard(el)`, admin) and **Archived bookings**.
7. **Download everything**.
8. **Team settings** (admin): name; business details for documents; billing settings and price list, checklist and
   project templates (links to the same panels Settings uses, on the team's database); Approve each device myself; Make
   a new recovery key; the subscription (trial days left, paid until, seats, Buy, Add seats: through `sell()`, so the
   store apps show §12.9's sentence); Delete this team.
9. **Usage**: text and files used of the quota, as two meters with numbers.

---

## 16. Quotas and the cost model (decisions 13 and 15)

### 16.1 Quotas

| | Trial, and unpaid | Paid |
|---|---|---|
| Files (photos and files in chats) | 500 MiB | 25 GiB, plus 2 GiB for each extra seat |
| Text (records, messages, the log) | 50 MiB | 500 MiB |
| One file | 200 MiB | 200 MiB |
| Devices per person | 5 | 5 |
| Requests a day | 5,000 | 100,000 (read-only: 1,000) |

At 80% of a quota the admin sees a line on the Team page; at 100% uploads (or text writes) are refused with words that
say what to do: archive old bookings, delete files, or add seats.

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
| Rows written: 50 million a month included | A record push writes about 3 rows, a message 4, a log append 5 or more: far inside. S2 and D2 still batch what they can (§22.5), and it is measured in the review at the end |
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
the beta; the owner now sets `ORG_PLAN=paid`. **Resend Pro, 20 USD a month**, only when organisation and licence emails
together pass 100 a day or 3,000 a month; the owner then raises `ORG_EMAILS_PER_DAY`.

Each team, **at every cap, for a whole year** (Cloudflare's prices as noted in November 2026):

| What | Sum | USD a year |
|---|---|---|
| R2 storage | 25 GB × 0.015 × 12 | 4.50 |
| R2 operations | well inside the free million writes and ten million reads a month | under 0.25 |
| Durable Object storage | 0.5 GB × 0.20 × 12 | 1.20 |
| Durable Object requests | 100,000 a day = 36.5 million × 0.15 a million | 5.48 |
| Worker requests | 36.5 million × 0.30 a million (before the 10 million a month that are included) | 10.95 |
| Rows written, duration | inside what Workers Paid includes; sockets sleep (hibernation) | 0 |
| **A team at every cap** | | **about 23** |
| Each extra seat | 2 GB × 0.015 × 12 | 0.36, against 100 paid |

A usual team (11 people, 5 GB of files, a few thousand requests a day) costs 1 to 2 USD a year.

Payment fees (Stripe Managed Payments, with Link as the seller of record): about 64 to 96 USD of each 1,000 USD,
depending on the card's country and currency. So of 1,000 USD a team pays, at least about 880 USD is left after its own
worst-case running cost and fees; the account's fixed 60 USD a year is covered by the first team many times over. No
team can cost more than it pays: every cost above is bounded by a quota or a cap in `proto.js`.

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

Spec numbers 130 to 140 are the organisation's. Where two tracks share a number, each has a file of its own, so no
spec file is in two tracks.

| Spec file | Track | Proves |
|---|---|---|
| `130-org-crypto.cjs` | K | Identities and ids; `canon()` and what it refuses; hashes that leave the signature out (a re-encoded signature changes no id); wraps (open, wrong recipient, wrong key check, tampering); envelopes (round trip, every `REFUSED` code, **a money part sealed under the bookings key is refused as `kind`**, a `dev` record for another device, flag and body out of step, `pv` and `after` chains, padding sizes, the sealed limit at its boundary); file chunks (swap, truncation); safety codes; the recovery bundle (right and wrong secret, typing forms); the join link and package; keys carried as `d` and imported as JWK. **Needs** fixture keys made in Safari and Firefox for the cross-engine import; until supplied, that case is skipped with a printed note and stays on the beta list. `split`/`join` (money planted in a core is dropped) and `foreign()`; `merge3` (each rule of §8.6, `__proto__` inert, deep nesting refused not thrown, a log merged as `store.mergeLog` merges it); `shape` per kind |
| `131-org-log.cjs` | K | `proto.js` loads in Node, Chromium and workerd and nothing on the start-up path imports `js/org/`; every reducer rule of §7.3 with its mutation: above all, **an admission needs the device's own request for that member**, a device id is never admitted twice, an admin device is never admitted automatically, a member cannot sign an admin or link admission, recovery removes the admin's other devices and locks the log to the recovered device, link expiry, cancellation and use make scopes due (SEC-07), any member may `lapse` and only past the time; the time rule (a slow clock appends; a fast one cannot stall); chains, rollback and fork detection; `needs`, `dueFor`, `checkWrap`, `stateAt` |
| `132-org-worker.cjs` | S1 | Every route of §10.2 that S1 owns, with each refusal; the three objects; sign-in (uniform answers and timing, `left`, the second answer to a right code, tries counted for unknown addresses too, a code bound to its purpose); invitations and their codes (PPL-10), an invitation made at the email cap; joining, **an `admit` with no stored join request refused**, the device limit's own code (PPL-05), the atomic one-team claim under a race; compare-and-swap; chat order and idempotence; files and quotas; tickets and the socket (closed when grants change); wraps per sender and the refusal route (SEC-08); the recovery and package routes; the log's time rule and per-member limit; processor time of a full batch of wraps; `closed` and unset for S1's routes; the logs hold no address, token or content (decision 23); with `ORG` unset, `beta` or `closed` the licence's status answer is byte-identical to today's |
| `139-org-abuse.cjs` | S1 | SEC-01 to SEC-06 and SEC-11 as attacks, each refused: a stranger's address cannot be claimed; join requests cost the team nothing; a removed member or a stranger with the team id costs the team nothing (the Worker stops calling the object); one device cannot use the team's whole day; one member cannot fill the log; `+tag` trials; code emails per requester and the shares; sockets without a ticket never reach the object; the invitation email carries no supplied text; the caps of §10.8 and both brakes of §16.2 |
| `138-org-billing-worker.cjs` | S2 | Billing and every webhook event, out of order and repeated; a payment without the team's ticket counts for nothing, and one made 11 minutes after the ticket still counts (SEC-09); later events find their team through the Meter's index; the trial, `unpaid` teams and their 14 days with one email; read-only, six months, the last week's daily emails; over seats (PPL-11's counts); refunds in full and in part, disputes; alarms; `closed` and unset (nothing deleted, the webhook still taken, time added back: DOC-6); the owner's tools; prices with tax |
| `133-org-store-lock.cjs` | D1 | With a stand-in space: the guard table of §5.2 row by row and the lock's five guard points, each with its mutation: team data never in `logi-db-v1`, the vault, the cloud copy, a backup or the calendar, and the reverse; `requirePaid` and its kin answered by the space; lock and unlock (`onLock`), hidden without a lock (nothing dropped); a PIN change; wipe and erase; the service worker's two lists and the marker's three rules; the desktop pass-through (own page only, `/org/` only, the flag) |
| `133-org-sync.cjs` | D2 | The cache's sealing and the kept log; pull, verify, assemble; push, conflict and merge with two and three devices; no edit lost while another is in flight; admin-only kinds put back; `FOREIGN` fields kept; tombstones and no resurrection; stale heads, heads ahead held; `pv` catching two version 7s; rotation and `lapse` before sending; the outbox across reloads; offline then back; two tabs (leader, follower, hand-over, leave); a `removed` answer without proof deletes nothing; polling when the socket fails |
| `134-org-shell.cjs` | U1 | The first-use question and when it shows, before the walkthrough when the status answer is in time and after it when not; starting a team (the recovery key typed back; a reload before; a lost answer and the automatic resend: PPL-01/02); the join screens from the email's own steps on a fresh profile (PPL-04); the switch (the order of §5.6: a deferred save lands in its own space, sheets, focus, announcements, tab memory, refused during a walkthrough); Account; held requests really retried (PPL-06); recovery end to end; 320 and 360 px, large text, keyboard |
| `140-org-dark.cjs` | U1 | §17's six points; and with `ORG=on`, that a personal user who answers Personal is left with exactly today's Vdex plus the Account section, and that no start waits for the network |
| `134-org-people.cjs` | U2 | Inviting (both ways in, shown side by side); automatic admission and the notice on the admitting device; strict mode and its "read out the code" sheet; the admin's second device; the join link; the sixth device; a member's pages changed and taken away; devices and safety codes; leaving, being removed (believed only with proof; the copy stays until the tap), deleting a team; the Team page at 320 px in the CI font at Extra large |
| `136-org-store-apps.cjs` | U2 | On the Play and iPhone stand-ins: no price, Buy, seats control or link to buy on any team screen in any state (§12.9), the one sentence instead, the personal licence's bar reworded; join only while `ORG_APPS=join`, Start once it is `on`; the server's own refusals by device kind; the desktop flag off and on; the beta checklist's store-app steps (DOC-4) |
| `138-org-billing.cjs` | U2 | The trial's screens and days; `used` and `full` before starting (PPL-03); Buy and Add seats through tickets; each state's banners for members and admin; the last week's banner and sheet; paying again restores; over seats, both stages, counts worded apart (PPL-11) |
| `134-org-pages.cjs` | U3 | The existing pages in the team space: **a member with Bookings alone saves a booking and its crew, kit and venue survive**; a log keeps its booking; what a member without Money sees on every page, by every route (the drum, `logiGo`, search, links); admin-only controls absent for members and the net under them; Settings section by section (§15.2); tutorials and practice data stay personal; the licence bar; page state reset on a switch; the TC Notes link refusing another space |
| `135-org-chat.cjs` | C | Threads, order, sending offline; photos (smaller, thumbnails that shrink with the count) and files (chunks, resume after a reload, 200 MiB refused, an upload that survives the tab going to the background); mentions; edit and delete (own, admin's labels, a member cannot edit another's); a deleted message cannot come back (SEC-10) and stops counting as unread at once (PPL-09); a swapped or reordered message caught by `after`; unread counts in every place; **the polling fallback with WebSockets blocked and no chat open** (SEC-06); read-only composer |
| `137-org-archive.cjs` | C | The day a booking leaves every list; nothing archived without the tap, also with a fresh Google sign-in present (DOC-2); the zip's contents and Zip64; the Drive upload against a stand-in, its size check, a failed upload deleting nothing; Save to this device and its question; the `arch` note; Download everything in every billing state, its file importable as a backup |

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
6. Stripe's sandbox: buy the base, add seats, fail a card, cancel, refund; the Team page follows each.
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
  free trial; a team's membership history keeps a member's scrambled address until the team is deleted (DOC-1);
- the emails Vdex sends, and that an invitation goes to someone who did not ask, with how to stop them ("Don't
  invite this address again" means no more invitation emails; an invitation can still be waiting when that person
  chooses to sign in);
- who else handles data: Cloudflare, Stripe (Link), Resend, and Google Drive only when the admin archives there;
- what a removed member keeps: what their device already had.

### 21.2 `org-terms.html`: Vdex for Organisations terms (new, a draft for the owner's lawyer; decision 2)

With the data processing agreement as its own annex. Marked "Draft: not in force" until the lawyer has finished both.
It covers: who the customer is (the organisation; the admin acts for it); seats; the trial; price, renewal, tax; what
happens when payment stops (§12.7, with the dates); over seats; the archive and that copies are the customer's to keep;
the recovery key and what losing it means; acceptable use; the end-to-end limit; liability; the consumer-law saving
clauses where a customer is a consumer. The store apps: §12.9's sentence, word for word (DOC-9). The flows show it
with a tick box and record `ORG_TERMS_VERSION` (in the log for the admin; in the join request for a member).

Both new pages carry `<meta name="robots" content="noindex">`, are linked from nowhere while `ORG` is unset, and are in
`ORG_SHELL`, not `SHELL`.

### 21.3 The pages that exist already

**Not changed in this build**: `terms.html`, `privacy.html`, `js/terms.js` and `TERMS_VERSION`, their dates
(decision 16; the brief). Their promises ("Vdex never sees your work") stay true of the personal Vdex, which is all
they speak of while `ORG` is unset. Track W writes, in `docs/organisations.md`, the exact sentences to scope in
`privacy.html`, `terms.html`, `delete-account.html`, `download.html`, `README.md` and `docs/full-guide.md` at stage C
("your own Vdex", and a pointer to the organisation notice), for the lead to put in with the compliance release.

### 21.4 Guides

- `docs/organisations.md` (new): every owner step of §22.4 in order, each setting named exactly as the Worker reads
  it; the beta checklist; how to read log volume; how to find a team (by the admin's address); what `closed` does.
- `docs/developers.md`: a section on the two spaces, the guard table, the rule for lazy modules, the two offline lists.
- `docs/cloudflare.md`: the bindings, the migration, the bucket, the variables.
- `docs/selling-desktop.md`: the two products and links, the webhook's events, the restricted key.
- `docs/google-play.md`, `docs/apple-app-store.md`: Data safety and privacy-label answers (the scrambled addresses and
  membership are account data; sealed content the developer cannot read is described as such), and the two written
  questions to send (Google: consumption-only; Apple: guideline 3.1.3). Their wording about payments is §12.9's.
- `SECURITY.md`: the threat model in short, and the stated limits of §3.4.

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

Ten tracks. No file is in two tracks. Where one file is shared, the lines are split by a named marker, and the
marker's owner is given.

| Track | Goal | Owns (only these) | Depends on | Specs |
|---|---|---|---|---|
| **K: Keys and log** | The pure core, shared by browser and Worker | `js/org/keys.js`, `log.js`, `envelope.js`, `merge3.js`, `split.js`, `shape.js` | step 0 | 130, 131 |
| **D1: The store and the shell under it** | The two spaces in the store, the lock's guard points, the pinned modules, the two offline lists, the desktop pass-through, the compat check, the byte budget | `js/store.js`; `js/lock.js`; `js/calendar.js`; `js/backup.js`; `js/search.js`; `js/money.js`; `js/hours.js`; `js/clock.js`; `js/notify.js`; `sw.js` (all but the `WORKER_ROUTES` line); `tools/stamp-build.mjs`; `tools/stage-site.mjs`; `tools/compat-any.mjs`; `tests/fixtures/baseline-exports.json`; `desktop/main.js`, `desktop/preload.js`, `desktop/org.json`; `tests/desktop.mjs` | step 0 (it builds against a stand-in space, §25.9) | `133-org-store-lock`; edits to 30, 50, 99 (offline lists) |
| **S1: Server core** | The router, sign-in, the three objects, records, chat, files, the socket, limits, the code and invitation emails, the harness | `cloudflare/org/index.mjs` (all but the block `/* ---- org: S2 ---- */`), `router.mjs`, `secrets.mjs`, `auth.mjs`, `team.mjs`, `mailbox.mjs`, `meter.mjs`, `files.mjs`, `mail.mjs`; `cloudflare/worker.mjs`; `cloudflare/wrangler.jsonc`; the `WORKER_ROUTES` line of `tools/site-files.mjs` and of `sw.js`; `tests/org-harness.cjs`, `tests/org-worker-entry.mjs`, `tests/lib.mjs` | K | 132, 139; edits to 99 (routes), 102 |
| **D2: Device data** | The sealed cache, the team's engine, sync, the outbox, the socket and polling, files | `js/org/api.js`, `idb.js`, `space.js`, `sync.js`, `outbox.js`, `live.js`, `files.js`, `image.js` | K, S1, D1 | `133-org-sync` |
| **S2: Billing and time** | The Payment Links, tickets, the webhook, billing states, the notices, alarms and deadlines, `closed`, the owner's tools | `cloudflare/org/billing.mjs`, `notices.mjs`, `alarms.mjs`, `admin.mjs`; the block `/* ---- org: S2 ---- */` of `index.mjs`; `js/tax.js`; `tools/licence-generator.template.html` and the generated `tools/licence-generator.html` | S1 | `138-org-billing-worker`; edit to 114 |
| **U1: The shell** | The one import, the switch, the drum per space, first use, starting and joining, Account, the proof of darkness | `js/org/boot.js`, `where.js`, `shell.js`, `first-use.js`, `account.js`, `shell.css`; `js/app.js`; `js/rolodex.js`; `js/licence-web.js`; `js/menu.js` (only if it must change); `styles.css` (the `org: people` block); `tests/helpers.cjs` | D1, D2, S1 | `134-org-shell`, 140 |
| **U2: People and billing screens** | The Team page, members and pages, invitations, devices and safety codes, strict mode, the billing screens, store-app hiding | `js/org/members.js`, `billing.js`, `people.css`; `js/pages/team.js` | U1, D2, S2 | `134-org-people`, 136, `138-org-billing` |
| **U3: The existing pages** | Every page of today's Vdex right in the team space; tutorials; the licence's bar | `js/pages/bookings.js`, `crew.js`, `gear.js`, `venues.js`, `insurance.js`, `tcnotes.js`, `settings.js`; `js/workflow.js`; `js/callsheet.js`; `js/price-list.js`; `js/gear-import.js`; `js/prompter.js`; `js/share-add.js`; `js/link.js`; `js/tutorials.js`; `js/licence.js` | U1, D1, D2 | `134-org-pages`; edits to 70, 115, 117 |
| **C: Chat and archive** | Threads, the composer, photos and files in chat, mentions, unread, edit and delete; the zip writer; the archive; Download everything | `js/org/chat.js`, `archive.js`, `chat.css`; `js/zip-write.js`; `styles.css` (the `org: chat` block) | D2; U1's slots (§5.6, §25.14), so C builds against stubs while U1 is built | 135, 137 |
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

**Step 0 → K → D1 → S1 → D2 → S2 → U1 → U2 → U3 → C → W**, into `work/org`.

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
- The owner sets `ORG_PLACE` (before anything else, and tests `eu` live: §20.4 point 5), `ORG_BETA_EMAILS`, the Stripe sandbox links, key and webhook
  secret, then `ORG=beta`, and runs §20.4's checklist.
- Decided at the end of B: the place (named in the notice), and Stripe's written answers on tax.

**C. Website and desktop.**
- The lawyer has finished the organisation terms and the annex (decision 2). An independent security review of
  `keys.js`, `log.js` and `envelope.js` is done.
- One release: `ORG_TERMS_VERSION` raised; the scoped sentences of §21.3 go into the existing pages with the
  compliance release; `desktop/org.json` is switched on; `js/version.js` raised; its entry in `js/whats-new.js`; a
  desktop release.
- The owner sets the live Stripe links, key and webhook secret, then `ORG=on`, with `ORG_APPS=join`.
- A section on crowmade.app only through the "Cloudflare Website Maintenance" session and `tools/deploy-crowmade.sh`.
- At the first payment: `ORG_PLAN=paid` (Workers Paid has been on since stage B).

**D. Starting teams in the store apps.** `ORG_APPS=on`, after written answers from Apple and Google.

### 22.5 Notes for the tracks

Found by the two reviews. None changes the design; each is for the track named to handle and to cover with a case.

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
- Newer Stripe API versions dropped `charge.invoice`. Check in the sandbox how a refund finds its invoice with the
  restricted key (S2 uses the answer).

**S2**
- **The notices' share** (§10.9): S1 built a fixed reserve of 7 of 8 for last-week emails, which leaves one email a
  day for every other notice of every team. Change the lines of `cloudflare/org/meter.mjs` that hold the reserve:
  held back on a day is the number of last-week emails still due that day, at most `lastWeekReserved`; with none
  due, all 8 are free; within what is left, `device` emails go before the other notices. S1 is merged, so: the
  smallest change, in a commit of its own, with a case that fails without it.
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
  syncing goes on. A wrong `hh` at a number this device holds comes from `openRecord()` as `writer` with
  `detail: 'head'`: that one is the history alert.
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
  under the older epoch. This narrows §3.4 point 4.
- `floors` for messages grows for ever in one sealed value: keep it per room, and drop a room's with the room.
- A device that may write a kind and holds a good earlier version pushes it on top of a refused newer one (§8.3).
- `idb.js` closes on `versionchange`; an orphaned `logi-team` is deleted at boot and before a join (§5.4).

**U1**
- When the day's codes for an address run out (4 a day; 3 for an unpaid team's addresses), say what happened and when
  to try again. This is also why a member cannot sign in five new devices in one day.
- `logiShell` must take a list before the drum exists (the team's sections arrive before `createRolodex` runs).
  `show()` writes `logi-tab` as an index; `logiGo` falls to the first section for an unknown id; both change (§4.2).
- A join link's secret can sit in the browser's history before the fragment is removed. Remove it first thing, and
  say in the invitation sheet that a link is for one person and one use.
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
  disk exists, and say how many parts there are.
- `googleToken()` reuses the personal Google sign-in and its account hint. Name the account on the Archive card before
  uploading ("Archive to <account>'s Google Drive"), with **Use another account**.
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
27. **One admin, and no hand-over in the first version.** The recovery key is the answer to a lost admin device.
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
   In the beta, also check that teams are really kept in the EU (the checklist's point 5): no test can.
3. **Stripe, in writing, before selling**: that the tax code for hosted software for business suits both products;
   how VAT is handled for a business buyer when no VAT number is taken; whether the Billing fee of 0.7% applies.
4. **The lawyer**: the organisation terms with the data processing annex, and the organisation privacy notice.
   Nothing is switched on for customers before that.
5. **An independent security review** of three files (`keys.js`, `log.js`, `envelope.js`) before selling.
   Recommended: every mistake there is a security mistake.
6. **Apple and Google, in writing**, before teams can be started inside the store apps.
7. **A sender address for team emails** (a `teams` mailbox at vdex.crowmade.app, verified in Resend), or say the
   licence's sender should be used for both.

**To know**

8. **Being added to a team needs a teammate's Vdex to be open**, because only a teammate's device holds the keys. An
   invited person signs in and then waits until anyone in the team next opens Vdex (usually moments; overnight if
   nobody does). The **join link** has no wait, so the invitation sheet shows both ways side by side.
9. **How new devices are let in.** As you decided, any open teammate's Vdex lets a signed-in device in. The price: a
   dishonest server could let in a device of its own under a teammate's name, and read the pages that person has,
   until the admin changes the keys. The Vdex that let it in shows a notice, and no other does. It could do this more
   than once. Admin rights, and pages only the admin has, are never exposed this way. A stricter choice is possible
   later: a new device gets its keys only from the admin's devices or the person's own. Then the server can gain
   nothing unseen, but a new member's first join waits for the admin's Vdex to be open (no tap needed). Teams that
   want certainty today use the join link, or turn on "Approve each device myself" and have the code read out.
10. **Free trials have two extra limits until the first team has paid**: 20 trials started in any 30 days for
    everyone, and one from one internet connection in 30 days. They keep the cost before the first sale at the 5
    dollars a month and no more. They are settings you can change, and they end when you set `ORG_PLAN` to `paid`.
11. **A team started after its free trial was used, and never paid for, is deleted after 14 days**, with one email 3
    days before. (The six months of read-only are for teams that were really used.)
12. **30 team emails a day is small for a public launch.** It is enough for the beta. Sign-in codes and invitations
    stop for the day when their share is used (people already signed in are not affected, and an invitation still
    works without its email). Consider Resend's paid plan at the public launch, not only "when needed".
13. **On an Android phone that has the Vdex app, Chrome also counts as the app**: a team can be joined and used there,
    but not bought. Buying is on a computer, or on a phone without the app.
14. **A lost device should be removed from the team at once.** A short PIN does not protect a copied phone for long.
15. **A person can add at most about four devices in one day**, because each needs a sign-in code and an address gets
    4 a day. The screens say so and when to try again.
16. **"Don't invite this address again"** in an invitation email stops the emails. If that person later chooses to
    sign in to join, an invitation that is waiting for them still works.
17. **After you delete a team, the list of who was in it is kept 7 more days**, so teammates' devices can check the
    team really ended. Everything else goes at once.

---

## 25. Interfaces between tracks

What each module exports, exactly enough for one track to build against another's stub. Names, arguments, results
and errors are fixed here; a change is a change to step 0. Everything asynchronous returns a Promise (written `→`
with the resolved value). Bytes are `Uint8Array`; `b64u` strings where they cross JSON.

§25.1 to §25.6 are **as track K built them** (specs 130 and 131 hold them in Node, Chromium and workerd). §25.7 on are
still the plan.

Errors are classes with a `code`: `OrgLogError` (`log.js`), `EnvelopeError` (`envelope.js`, a code of `REFUSED`, and a
`detail`), `MergeError` (`merge3.js`: `depth`, `shape`), `KeyError` (`keys.js`: `format`, `sig`, `open`, `kc`), `ApiError` (`api.js`: a code of `ERR`, or
`offline`, `timeout`; with `status`, `retry`, `body`), `CacheError` (`idb.js`: `locked`, `gone`).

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
kcOf(key) → string (22)                  blindOf(blind, rid) → string (22)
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
        // own head is used. A wrong hh → 'writer' with detail 'head' (D2: the history alert, §7.6).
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
request(name, { params, query, body, bytes, signal, quiet }) → json | bytes  // name: a key of ROUTES. throws ApiError
        // adds the token; waits and retries on `busy` up to TIMES.busyWaitMs; refreshes a token near its end
status({ fresh }) → { mode, apps, v, min, terms }     // GET /org/status, kept for TIMES.statusTeamMs
signIn.start(email, purpose) → { left }               signIn.verify(email, code, purpose, me: Device) → session
session() → { token, exp, ah, mid, tid } | null       signOut()
held(name, fn) → { done: Promise, cancel() }          // §11.6: kept in meta.held; retried on `online`, a timer, next start
online() → boolean                                    on('online' | 'offline' | 'signed-out', fn) → off()
```

### 25.8 `js/org/idb.js` (D2; used by C for `blobs` and `msgs`)

```js
open() → Db                                           // throws CacheError('locked') with no key, ('gone') if deleted
Db = { get(store, key) → value | undefined, put(store, key, value), del(store, key),
       all(store, { from, to, limit, reverse }) → [ { key, value } ],
       tx(stores, fn(t) → result) → result,           // one transaction; t has get, put, del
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
recover({ tid }, typed) → Team                        // then team.admin.newRecovery() must follow
show(on: boolean)                                     // binds or unbinds the store; called by the shell only
leave() → held                                        remove()                 // remove(): this device's copy, on a tap
```

```js
Team = { tid, name, me: { mid, did, role, pages, safety }, state, db, billing,
  gate(opts), can(what), allows(what), changed(),     // the store's stand-in, above
  members() → [ { mid, name, email, role, pages, state, devices: [ { did, label, kind, safety, me } ] } ],
  member(mid), head() → { n, h },
  on(event, fn) → off(),   // 'change' (rids), 'unread', 'billing', 'refused', 'conflict', 'notice', 'gone', 'alert', 'sync'
  notices() → [ … ], conflicts() → [ { rid, fields } ], useTheirs(rid, path), notSaved() → [ … ], retry(id), discard(id),
  pending() → { n }, usage() → { text, files, quota: { text, files } },
  numbers: { next(kind) → n | null },                 // null: offline, the document waits
  archiveDue() → [ booking ],
  admin: { invite({ email, name, pages, link }) → { mid, link?, mailed }, resend(mid), uninvite(mid), pages(mid, pages),
           remove(mid), drop(did), admit(req), refuse(did), settings({ admit }), rename(name),
           newRecovery.draft() → { secret }, newRecovery.confirm(typed), end(code) },
  my: { drop(did), label(text) } }
```

Every `admin.*` and `my.*` call resolves when the server has taken it, and throws `ApiError` or `OrgLogError`.

### 25.10 `js/org/sync.js` (D2; used by C)

```js
pull(team, { why }) → { recs: [rid], rooms: [room], log: n }                // verify, keep, assemble, emit
room(team, room, { before, limit }) → [ message ]     // opened and verified; from the cache first, then the server
message = { room, seq, id, ver, mid, at, text, mentions, files, reply, edited, gone, sys, mine, pending, failed }
exportPages(team, onPage(page)) → void                // GET …/export, page by page, opened
assemble(team) → void                                 // rebuilds team.db from verified records
```

### 25.11 `js/org/outbox.js` (D2; used by C)

```js
record(team, rid)                                     // called by team.changed()
message(team, { room, id, ver, text, mentions, files, reply, gone }) → { id }    // new, edit or deletion
read(team, room, seq)                                 log(team, op, body, { wraps, bundle, pack, mail }) → entry
drain(team) → void                                    pause()        resume()
list(team) → [ { id, kind, what, tries, error } ]     retry(id)      discard(id)
```

### 25.12 `js/org/live.js` (D2; used by C)

```js
connect(team)            close()            state() → 'socket' | 'poll' | 'off'
on(frame, fn) → off()                                 // frame: a key of FRAMES, or 'state'
watch(room | null)                                    // a chat is on screen: poll every TIMES.pollChatMs while polling
mark(room, seq)
```

### 25.13 `js/org/files.js` and `image.js` (D2; used by C)

```js
upload(team, { room, blob, name, type, onProgress, signal }) → { fid, name, type, size, n, key, nonce }
pending(team) → [ { fid, name, sent, n } ]            resume(team, fid, { onProgress, signal }) → file     cancel(team, fid)
download(team, file, { onProgress, signal }) → Blob   stream(team, file) → ReadableStream of bytes
image.prepare(file, { original, budget }) → { blob, thumb, w, h }           image.poster(file) → { thumb, w, h, secs } | null
```

### 25.14 `window.vdexTeam` (U1's `shell.js`; used by U2, U3, C and the pages)

As §5.6 gives it. It is `null` until a team is open on this device. `vdexTeam.team` is the `Team` of §25.9 for
organisation modules; pages use only `can()`, `show()`, `unread()` and the slots.

### 25.15 `window.logiShell` (U1's `js/app.js`; used by `shell.js`)

```js
logiShell = {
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
(`/* ---- org: S2 ---- */`, created empty) with `Object.assign(hooks, { … })`, and changes nothing else in S1's files
(but the reserve lines of `meter.mjs`, §22.5).

```js
hooks = {
  billing(team, { admin }) → billing,                 // §12.5's state; members get it without Stripe's ids.
                                                      // Stand-in: { state: 'trial', trialEnds: null, seats: 10, members, invitations }
  mayWrite(team, mid) → true | 'read-only' | 'over-seats',                  // stand-in: true
  maySeat(team) → true | 'seats' | 'over-seats' | 'read-only',              // stand-in: members + invitations < 10
  quota(team) → { text, files, requestsDay },                               // stand-in: the trial's
  onStart(team, { trial }),                           // a team was made; `trial`: whether it took a free trial's place
  onAlarm(team, now, { paused }) → next time | null,  // S1's alarm calls it after its own work. `paused`: milliseconds the
                                                      // server was closed since the alarm last ran open: add them to
                                                      // every deadline (§10.11)
  call(team, name, body, me) → { status, body },      // runs inside the team's object, for a route of S2's
  mail(team, kind, data) → { subject, text, html },   // the words of a queued notice of S2's kinds. Stand-in: null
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
  broadcast(frame, pred),                             billingChanged(),      // a `bill` frame to every socket
  setAlarm(at),                                       queueMail(kind, data), // to the admin
  adminAddress(),                                     ticket(kind, id, exp),
  destroy({ keepLog }),                               // keepLog: the admin's end (7 days of log); false: nothing kept
  sql, object }
```

Also there for S2: `signTicket()` and `readTicket()` in `secrets.mjs`; the Meter's operations `sub-set`, `sub-get`,
`sub-drop`, `trial-end`, `trial-clear`, `team-gone`, `totals`; the `events` and `tickets` tables. The Meter counts team
kinds `paid` and `late` as paid, and everything else as under the brakes.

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
org.fetch(path, { method, body, token, ip, head, headers, raw }) → { status, body, headers }   // head → X-Org-Head
org.set({ vars, limits, skew, reset })                org.skew(ms)           org.now()
org.mail                                              // every email "sent": { to, from, subject, text, html, key, at }
org.codeFor(email, { after }) → code | null           org.settle()           org.mailStatus
org.logs                                              // every line the Worker logged: { level, message }
org.peek({ team | mailbox | trial | meter | name })   org.alarm({ team | mailbox | meter })
org.cpu({ entries, wraps })                           // processor time of reduce() and checkWrap(), inside workerd
org.hooks({ mayWrite, maySeat, seats, state, quota } | { reset: true })      // stands in for S2 through the real `hooks`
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
