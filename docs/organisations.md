# Vdex for Organisations: the owner's guide

Teams in Vdex: a second space beside each person's own Vdex, shared by a team, sealed on its devices, kept on Vdex's own
Cloudflare account. The design is `docs/organisations-design.md`; this page is what **you, the owner**, do and need
to know, in order. The code is in the repository and switched off: while the Worker variable `ORG` is unset, nothing
of it shows anywhere (spec 140 proves it).

Every value below that is a **secret** you type into a dashboard yourself. This page names each one and never shows
or asks for a value; none is written anywhere in the repository.

- [The settings the Worker reads](#the-settings-the-worker-reads)
- [Going live, step by step](#going-live-step-by-step): A dark, B your beta, C website and desktop, D the store apps
- [Your beta checklist](#your-beta-checklist-stage-b)
- [The sentences to change in the existing pages at stage C](#the-sentences-to-change-at-stage-c)
- [Running it](#running-it): finding a team, the owner's tools, the emergency stop, logs, the lines that need you
- [Things to know](#things-to-know)

## The settings the Worker reads

All in the Cloudflare dashboard: **Workers & Pages** → the Worker **vdex** → **Settings** → **Variables and Secrets**.
`keep_vars` keeps them across every publish.

| Name | Kind | What it does |
|---|---|---|
| `ORG` | variable | Unset: off. `beta`: only the addresses in `ORG_BETA_EMAILS`, and addresses a beta team invited, can sign in. `on`: everyone. `closed`: the emergency stop (below) |
| `ORG_APPS` | variable | `join` (the default): the Google Play and iPhone apps can join and use a team, not start one. `on`: they can start one too (stage D) |
| `ORG_PLACE` | variable | Exactly `eu`: teams kept in Cloudflare's EU jurisdiction, as the privacy notice says. **Organisations stay off until it is**: unset, `EU`, ` eu ` or anything else and `/org/status` says `off` and every route answers `not-ready`, so no team is ever made elsewhere. **Set it before `ORG`, and never change it or unset it**: it decides where every team is looked for, and without it every team, sign-in and payment record is out of reach until it is put back |
| `ORG_BETA_EMAILS` | variable | The addresses allowed to start teams while `ORG=beta`, separated by commas |
| `ORG_PLAN` | variable | `free` (the default) or `paid`. `free` keeps the brakes on unpaid teams and the two extra trial limits. Set `paid` when the first team has paid. (The account itself is on Workers Paid from stage B: this setting is about the brakes, not the plan) |
| `ORG_EMAILS_PER_DAY` | variable | Organisation emails a day for the whole service. Default 30, split 4 / 10 / 8 / 8 between codes to start a team, codes to join, recover or delete, invitations, and notices. Raise it with Resend's paid plan, to what that plan really allows a day, before `ORG=on` (stage C): it is there to bound the bill, and at 30 a few strangers asking for codes use up a day's share for everyone |
| `ORG_CODE_CHECK` | variable | `on`: the weekly check of desktop licence codes runs too (below). Leave it unset until privacy.html and terms.html describe that check to desktop buyers (with a dated change, and the terms' version raised), as it reaches every desktop buyer, not only teams |
| `ORG_CHECK_EMAIL` | variable | Where the weekly licence check's summary goes (below, **The weekly licence check**). Unset: support@crowmade.app |
| `ORG_TURNSTILE_SITE`, `ORG_TURNSTILE_SECRET` | variable, secret | Cloudflare Turnstile: the check a person passes before a code to start a team is sent. Off while either is unset. With both set, a start code is sent only with a check Cloudflare passed (codes to join, recover or delete need none). **The app does not show the check yet**: leave both unset until a release that does, or nobody can start a team |
| `ORG_TRIALS_MAX` | variable | Free trials running at once. Default 10. `0` stops new trials (a new team then starts unpaid) |
| `ORG_TRIALS_PER_30_DAYS`, `ORG_TRIALS_PER_REQUESTER` | variables | Defaults 20 and 1: trials started in any 30 days for everyone, and from one internet connection. Only while `ORG_PLAN` is `free` |
| `ORG_MAIL_FROM` | variable | The sender of team emails. Default `Vdex <teams@vdex.crowmade.app>`, which must be verified in Resend; or set it to the licence emails' sender |
| `ORG_BUY_URL`, `ORG_SEATS_URL` | variables | The Stripe Payment Links' addresses for the team plan and for seats (`https://buy.stripe.com/…`) |
| `ORG_ENT_URL` | variable | The Payment Link's address for Enterprise. Enterprise is on sale only with this **and** `ent=plink_…` in `ORG_PAYMENT_LINKS`: without either no admin is shown **Add Enterprise**, so no team can have company sign-in, a staff list, more than one admin or Frame.io links |
| `ORG_DIGESTS_PER_DAY` | variable | How many email summaries (idea 19) the whole service may send a day, apart from the 30 of the other emails; unset or 0: none is sent, and the summary is switched off: members are not offered it and cannot turn it on (keep it so until a team asks for it). Set it with the Resend plan in mind (each team's members who turn it on, daily or weekly) |
| `ORG_STORAGE_URLS` | variable | Extra storage's Payment Links' addresses, by size: `store50=https://…,store200=…` (idea 24; optional) |
| `ORG_PAYMENT_LINKS` | variable | `base=plink_…,seats=plink_…,ent=plink_…` (and extra storage's, `store50=plink_…`): only payments through these links count |
| `ORG_SECRET` | secret | 32 random bytes or more, base64. **Never changed** once set: every scrambled address and the mail queue's seal are made from it |
| `ORG_TOKEN_SECRET` | secret | 32 random bytes or more, base64. Sign-ins and tickets are signed with keys made from it. Changing it alone signs every device out (each signs in again with a code); with `ORG_TOKEN_SECRET_OLD` (below) nobody is signed out |
| `ORG_TOKEN_SECRET_OLD` | secret | Unset, except while `ORG_TOKEN_SECRET` is being changed without signing anyone out: the old value. Sign-ins and tickets signed with it are still taken; nothing new is signed with it. Removed 30 days later. A value that is not a key is ignored (log `org token secret old unusable`) |
| `ORG_STRIPE_SECRET_KEY` | secret | A **restricted** Stripe key of its own (stage B, step 2). Not the licence shop's key |
| `ORG_STRIPE_WEBHOOK_SECRET` | secret | The signing secret (`whsec_…`) of the endpoint `/org/stripe-webhook` |
| `RESEND_API_KEY` | secret | Already set for the licence emails; teams use it too |
| `REPLY_TO` | variable, already set | Where replies to the licence emails and the team emails go (the support address) |
| `REVIEW_EMAIL`, `REVIEW_CODE` | already set | The app stores' reviewers sign in to a team with these, as for licences |
| `ORG_GOOGLE_CLIENT_ID`, `ORG_GOOGLE_CLIENT_SECRET` | variable, secret | Vdex's own client at Google Cloud, for teams on Enterprise whose company sign-in is Google Workspace. Its one redirect address is the one the setup shows for Google. Without both, Google cannot be chosen; other providers need nothing here |
| `ORG_AUTH0_DOMAIN` | variable | For SAML company sign-in: the tenant's own address at Auth0, `<name>.eu.auth0.com` (another region is not taken, as the list of sub-processors says European Union). Without it, or any other `ORG_AUTH0_…` that is not optional, SAML cannot be chosen, and teams that use it cannot sign in with it: unsetting this one switches SAML off. **Before you unset it**, wait until **Totals for all teams** shows 0 being deleted and names nobody waiting to be deleted there: with it unset Vdex can delete nothing there, and forgets who was waiting after 14 days. If you cannot wait, delete the tenant at Auth0 afterwards |
| `ORG_AUTH0_SIGNIN` | variable, optional | The address of ours that people pass through on the way (a custom domain at Auth0, such as `signin.crowmade.app`). **Decide before the first customer**: it is in what every customer types at their provider, so it cannot change once one uses it |
| `ORG_AUTH0_CLIENT_ID`, `ORG_AUTH0_CLIENT_SECRET` | variable, secret | The sign-in application at Auth0 |
| `ORG_AUTH0_MGMT_CLIENT_ID`, `ORG_AUTH0_MGMT_CLIENT_SECRET` | variable, secret | The management application at Auth0, with which Vdex makes, changes and removes each customer's connection |
| `ORG_AUTH0_MAX` | variable, optional | How many customers' connections there may be at once (1 when unset). Keep it at what the plan at Auth0 pays for |

While any Stripe setting is unset nothing can be bought, and every team stays as it is (on its trial, or as Stripe
last said): no trial runs out, no team turns read-only or is deleted for not being paid for, and no warning is sent.
The time stands still for those deadlines, as during the emergency stop, and is added to each of them once everything
is set and something is on sale. The owner's tools are signed with your licence key (key 1, or the spare 9) in
`tools/licence-generator.html`, as an organisation request: no secret travels.

## Going live, step by step

You approve every step that publishes. Each later step needs the one before.

### A. Dark

1. **The storage bucket.** Cloudflare → **R2** → **Create bucket**, name `vdex-org-files`, location: **Specify
   jurisdiction** → **European Union (EU)**. It must exist before the first publish that carries the organisation
   code (`cloudflare/wrangler.jsonc` names it with `"jurisdiction": "eu"`). If Cloudflare will not make an EU bucket
   on this account, stop and say so before anything is published: the place is fixed for good once the first team
   exists.
2. **Check that GitHub's publishing token can use it.** The token in the repository secret `CLOUDFLARE_API_TOKEN`
   (`docs/cloudflare.md`, step 1) needs to publish a Worker with an R2 bucket and Durable Objects. If the publish
   fails with a permission message, edit the token in **My Profile** → **API Tokens** and add **Workers R2 Storage:
   Edit**.
3. **Two secrets**: `ORG_SECRET` and `ORG_TOKEN_SECRET` (above). Make each with a password manager's generator, or
   `openssl rand -base64 32` on a computer, and type it straight into the dashboard. **Keep both in your password
   manager for good**: Cloudflare never shows a secret again, and a deleted Worker or a secret typed over by mistake
   can only be put back from your copy. A different `ORG_SECRET` loses every team's link to its members' addresses
   (who is in which team, the trial marks, the sealed admin addresses): never change it, and if it was changed by
   mistake, put the old value back before anything else.
4. **Leave `ORG` unset.**
5. The organisation branch goes into the working branch only as a whole, with your go-ahead, after the checks in
   `CLAUDE.md` (every branch, the other sessions, the working branch merged again just before the push). The push
   publishes the Durable Object migration `org-1` and the bucket binding. Nothing is visible to anyone.

### B. Your own beta

1. **Move the Cloudflare account to Workers Paid first** (5 US dollars a month): **Workers & Pages** → **Plans**. The
   team server was measured: its heavier requests need 13 to 15 thousandths of a second of processor time and more,
   where the free plan allows 10. Leave `ORG_PLAN` at `free`: that keeps the limits on unpaid teams.
2. **`ORG_PLACE=eu`, before anything else**, and test it live (checklist point 8): no test in the repository can,
   because the local runtime cannot place objects in a jurisdiction.
3. `ORG_BETA_EMAILS`: your own addresses for the beta.
4. **The sender of team emails**: verify the `teams` mailbox at vdex.crowmade.app in Resend (**Domains** already has
   vdex.crowmade.app if licence emails go from it), or set `ORG_MAIL_FROM` to the licence emails' sender.
5. **Stripe, in the sandbox now** (again in live mode at stage C). In Stripe's Dashboard:
   1. **Three Payment Links** (Managed Payments): the base subscription, yearly, 1,000 USD; the seats, yearly, 100 USD,
      with **an adjustable quantity**, its maximum set to 200 (a team counts at most 200 extra seats; a purchase past
      that is cancelled and put on the owed list, and you refund it by hand). No trial at Stripe's end, no proration, and **Allow promotion codes**
      off: Vdex counts only money paid, so a subscription in a Stripe-side trial, or paid at 0 USD, pays for nothing. **Enterprise**:
      monthly, 200 USD, its quantity fixed at 1 (**not** adjustable), with the same settings. All three products with the tax code
      `txcd_10103001`. Put their addresses in `ORG_BUY_URL`, `ORG_SEATS_URL` and `ORG_ENT_URL`, and their ids in
      `ORG_PAYMENT_LINKS` as `base=plink_…,seats=plink_…,ent=plink_…`. Then a team that is paid for shows **Add Enterprise** under
      Team, Team settings, Subscription.
      **Extra storage** (idea 24), once the owner sets its prices: one more Payment Link for each size, yearly, with an
      adjustable quantity, the same settings and tax code: 50 GiB (50 USD), 200 GiB (200 USD), 1,000 GiB (2,000 USD)
      (`ADDON` in `js/org/proto.js`; a team counts at most 2,000 GiB, a purchase past that is cancelled and put on the
      owed list). Their ids go in `ORG_PAYMENT_LINKS` too (`store50=plink_…,store200=plink_…,store1000=plink_…`), their
      addresses in `ORG_STORAGE_URLS` (`store50=https://buy.stripe.com/…,…`). A size with no link and address is not
      offered; with none, nothing about extra storage is shown.
   2. **A restricted key** (**Developers** → **API keys** → **Create restricted key**) with exactly these permissions
      and nothing else:
      - **Checkout Sessions: Read** (a payment is matched to its team by the Checkout Session);
      - **Invoices: Read** (a refund or a dispute finds the payment it undoes through its invoice);
      - **Subscriptions: Write**. Write includes Read: the server reads every subscription to know whether a team is
        paid for. It writes **one thing only**: it cancels a subscription at once, with no refund, when the team it
        pays for is deleted (by its admin, or for not being paid for), and when a payment through your links paid for
        nothing (for a team that is gone, under a purchase already paid or never valid, a second base subscription
        beside one that runs on, an older base that was refunded, a second Enterprise subscription, or an Enterprise one for a
        team whose plan is not paid for), and a team's Enterprise subscription once its plan has ended. If Stripe refuses a cancellation, the server
        goes on as if it could only read, and lists the subscription for you as still being charged. So before it
        sends anyone to pay, the server tries a cancellation of a subscription that does not exist: while Stripe
        refuses it, nothing is sold ("Not on sale just now"), the log says `org stripe key-cannot-cancel`, and the
        owner's `totals` show `cancels: no`. Check that they show `cancels: yes` once the key is in.

      Type it into `ORG_STRIPE_SECRET_KEY`. A sandbox key goes with the sandbox endpoint, a live key with the live
      one: a key of the other mode is refused, with the log line `org webhook mode`.
   3. **The webhook endpoint** (**Developers** → **Webhooks** → **Add endpoint**): `https://vdex.crowmade.app/org/stripe-webhook`,
      payload style **Snapshot**, API version `2025-03-31.basil`, and these **12 events**:
      `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`,
      `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded`,
      `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.funds_withdrawn`,
      `charge.dispute.funds_reinstated`, `charge.dispute.closed`. Its signing secret goes in
      `ORG_STRIPE_WEBHOOK_SECRET`. (Thin payloads are ignored, with the log line `org webhook shape`.)
   4. **Billing** → **Revenue recovery** → **Retries**: "If all retries for a payment fail" → **Cancel the
      subscription**. (The server stops counting a failing payment 30 days after the last period paid in any case.)
   5. **Two questions only the sandbox can answer** (checklist point 10), before selling:
      - **May a Managed Payments seller cancel a subscription by the API?** Delete a test team that has a
        subscription and see it cancelled. If Stripe refuses, the server goes on as if it could only read, and you
        stop such subscriptions by hand from your list.
      - **Do the `charge.*` events (refunds and disputes) reach the webhook under Managed Payments?** Refund a test
        payment and see the team turn read-only.
6. **Two guards in Cloudflare, before `ORG=beta`** (they stay for `ORG=on`):
   1. **A rate-limiting rule on `/org/`.** Cloudflare → the zone **crowmade.app** → **Security** → **WAF** →
      **Rate limiting rules** → **Create rule**, named `vdex-org`. When incoming requests match, press **Edit expression**
      and put exactly this:

      ```
      starts_with(http.request.uri.path, "/org/") and not starts_with(http.request.uri.path, "/org/scim/")
      ```

      (Where the plan offers the hostname too, add ` and http.host eq "vdex.crowmade.app"` at the end.) The second half
      matters: `/org/scim/` is where a company's provider (Okta, Microsoft Entra) tells Vdex who has left. All their
      customers call from a few shared addresses, and a first sync sends more than any person's device, so a rule that
      counted them would block a removal just when it is wanted. There a team's own server keeps the count instead: 600
      requests a minute, and 120 more for changes, one of which may be a removal. If the editor will not take the
      expression, say so before going on: do not leave out its second half, and do not drop the rule. If the rule is
      there already as `/org/` alone, change it before the first team connects a staff list. Count by
      **IP**; **600 requests** in **1 minute**; action **Block**, for **1 minute**. The Worker's own limits live in each
      running copy of it: this rule is the bound across them all. A device's own allowance is 240 at once and then 4 a
      second, so 600 a minute from one address leaves an office of a few devices room; you may lower it. On
      Cloudflare's Free plan a rule counts over 10 seconds only, blocks for 10 seconds only and matches on the path
      alone: there make it **100 requests in 10 seconds**, **Block** for **10 seconds** (the same rate). The Free plan
      has one such rule: if the zone already uses it, say so before going on. (Workers Paid also offers a Rate
      Limiting binding inside the Worker; it is not used.)
   2. **A billing alert.** **Manage Account** → **Billing** → **Billable Usage** → **Create budget alert**: a name
      (`vdex usage`), a threshold of **20 USD**, and your own address as the recipient. It emails you once in a billing
      period when the spend beyond the 5 USD of Workers Paid passes 20 USD, and it stops nothing. (**Billing** →
      **Spend Management** can also set a monthly limit on Workers or on Durable Objects that stops them when it is
      reached: that would stop every team and the licence check too, so leave it unset unless you choose it.)
7. Then `ORG=beta`, and run [the checklist](#your-beta-checklist-stage-b).
8. Decided at the end of B: Stripe's written answers on tax (below). (The place is not a decision left for later: it
   is `eu`, set at step 2 before any team exists, and the server stays off without it.)

### C. Website and desktop

1. **The lawyer**: a review of the organisation terms (`org-terms.html`) with the data processing agreement in its
   annex, and of the organisation privacy notice (`org-privacy.html`). Both are drafts marked "Draft: not in force".
   Nothing is switched on for customers before that.
2. **Stripe, in writing**: that the tax code `txcd_10103001` (hosted software for business) suits all three products; how
   VAT is handled for a business buyer when no VAT number is taken (Managed Payments cannot take one); whether the
   0.7% Billing fee applies.
3. **An independent security review** of `js/org/keys.js`, `js/org/log.js` and `js/org/envelope.js`.
4. **One release**: `ORG_TERMS_VERSION` raised in `js/org/proto.js` (and listed in `ORG_TERMS_ACCEPTED`) once the
   lawyer's text is in; the drafts' "Draft: not in force" banners taken off; the sentences below changed in the
   existing pages, with the compliance release; `desktop/org.json` set to `{ "on": true }`; `js/version.js` raised
   with its entry in `js/whats-new.js`; a desktop release.
5. **Stripe in live mode**: the links, the restricted key, the webhook and Revenue recovery as at B, typed into the
   same settings.
6. **Before `ORG=on`, the doors**: `ORG_EMAILS_PER_DAY` raised to what Resend's paid plan allows a day, and, once a
   release shows the check, Turnstile: Cloudflare → **Turnstile** → **Add widget**, hostname `vdex.crowmade.app`,
   mode **Managed**; its site key in `ORG_TURNSTILE_SITE` and its secret key in `ORG_TURNSTILE_SECRET` (a secret).
   Then `ORG=on`, with `ORG_APPS=join`.
7. A section on crowmade.app, only through the "Cloudflare Website Maintenance" session and
   `tools/deploy-crowmade.sh`.
8. **At the first payment**: `ORG_PLAN=paid`.
9. **The guides for a company's IT** (`org-sso-setup.html`, `org-saml-setup.html`, `org-scim-setup.html`, and `org-security.html`
   if you want it public). Until then they are published nowhere and no screen links to them. For each, in one commit:
   - every provider's part followed from start to end on a real account, or taken out;
   - the day of that in `tried` (`tests/org-guide-facts/`), and under the part's heading: `<p data-f="-">Steps last checked on
     <time datetime="2027-01-12">12 January 2027</time></p>`, on one line;
   - its name moved from `HELD` to `PAGES` in `tools/site-files.mjs`, its "Not published yet." paragraph and its `noindex` taken off;
   - `GUIDES` in `js/org/guides.js` filled: `sso: { page: 'org-sso-setup.html', parts: ['okta', 'entra', 'google', 'oidc', 'renew',
     'trouble', 'locked-out'] }`, `saml` with `trouble`, `scim` with `okta`, `entra`, `other` and `trouble`; no part that was taken out.
     This is what puts the links in Vdex.
   - For Google: the client ID of Vdex's own sign-in at Google at hand. A company that blocks apps it does not know asks
     support for it. It is not a secret.

   Specs 470 and 474 name whatever was forgotten.

### D. Starting teams in the store apps

`ORG_APPS=on`, only after written answers from Apple (guideline 3.1.3) and Google (consumption-only apps): see
`docs/apple-app-store.md` and `docs/google-play.md`. No app release is needed.

## Your beta checklist (stage B)

Tick each on real devices. Where a step fails, stop and say which.

**The website** (Chrome on a computer, and Safari on an iPhone)
1. Open `https://vdex.crowmade.app/index.html#team=start`. Choose **Organisation** → **Start a team**, tick the terms,
   type one of the beta addresses, **Email me a code**, type the code, name the team.
2. The recovery key: copy or print it, type it back. Keep it.
3. Team → **Invite**: a second address of yours. The email comes from the team sender, names your address, and has
   "Don't invite this address again".
4. On another device open the email's link, sign in with the second address and its code. With the first device's
   Vdex open, the second is let in within moments. Compare the safety code on both: the same.

**The Play app and the iPhone app**
5. Bookings → **Add from a link**, paste the invitation's link, sign in, join. Look on every team screen: no price, no
   Buy, no seats control, anywhere. Team → the subscription line says only "This team’s subscription is managed by its
   admin. It can’t be bought or changed in this app."

**The desktop app**
6. Your own build, started with `VDEX_ORG=1` in the environment. (The released desktop app shows nothing of teams
   until stage C.)

**Across browsers**
7. An iPhone on iOS 15 or 16 if one is at hand: close Safari, open again: the team opens. Start a team in Chrome on a
   computer; recover it with the recovery key in Safari on an iPhone and in Firefox. Open a join link made in one
   browser in another.

**The EU place** (nowhere else can test it)
8. With `ORG_PLACE=eu` set before anything else: start the first team, sign in, sync, send a file. In Cloudflare,
   **Durable Objects** shows the objects in the EU jurisdiction, and R2's `vdex-org-files` holds the file's chunks. If
   Cloudflare refuses, stop before any real team exists.

**Stripe's sandbox**
9. Buy the base on the Team page; add seats; fail a card (Stripe's test card that declines); cancel at Link; refund a
   payment in Stripe. The Team page follows each.
10. The two questions of stage B step 5.5. Delete a test team that has a subscription: it is cancelled in Stripe. Let
    a test card fail every retry: Revenue recovery cancels the subscription.

**Chat, files, the archive**
11. Chat between two phones on mobile data; a 150 MB file; **Archive now** with no recent Google sign-in, to a real
    Drive; **Save to this device**; **Download everything**.

**People**
12. Remove a member; take Bookings away and give it back; lose a device and recover with the recovery key.

## The sentences to change at stage C

`privacy.html`, `terms.html`, `delete-account.html`, `download.html`, `README.md` and `docs/full-guide.md` are **not**
changed before stage C: while `ORG` is unset they speak only of a person's own Vdex, and every promise in them stays
true of it. At stage C, with the compliance release (and a new `TERMS_VERSION` only if the lawyer says people must
agree again), these change. Each says "your own Vdex" where it speaks of it, and points to the organisation's pages.

**privacy.html**
- "The short version", first point. Now: "Vdex has no advertising, no analytics and no tracking, and no account for
  your work. Its only server of its own checks licences (by email sign-in on the website), and never sees your work."
  Becomes: "Vdex has no advertising, no analytics and no tracking. Your own Vdex has no account for your work: its only
  server for it checks licences (by email sign-in on the website), and never sees your work. A team in Vdex for
  Organisations is different: its work is kept on our team server, sealed so that we cannot read it, as the
  [organisation privacy notice](org-privacy.html) says."
- Second point. Now: "Everything you type stays on your phone or computer. The people who make Vdex never receive it."
  Becomes: "Everything you type in your own Vdex stays on your phone or computer. The people who make Vdex never
  receive it."
- Section 1, "Who is responsible". "Everything else this policy describes stays on your own device or goes to a
  service named below; your work never reaches us." Becomes: "… your own Vdex's work never reaches us. For teams in
  Vdex for Organisations, the [organisation privacy notice](org-privacy.html) says who is responsible for what, and
  what our team server keeps."
- Section 4, "The services Vdex may contact", a new row: Service "Vdex's team server (on Cloudflare)"; When "Only if
  you start or join a team"; What it receives "What the organisation privacy notice lists".

**terms.html**
- "The short version", a new first point: "These terms cover your own Vdex. A team in Vdex for Organisations has
  terms of its own."
- Section 1, "Agreeing to these terms", a new last paragraph: "These terms cover your own Vdex. A team in Vdex for
  Organisations is covered by the [Vdex for Organisations terms](org-terms.html), which whoever starts or joins a team
  agrees to separately. A seat in a team is not a licence for your own Vdex, and a licence is not a seat."
- Section 11, the paragraph "A 30-day free trial, then a licence": "because it keeps no account for you" becomes
  "because your own Vdex keeps no account for you".

**delete-account.html**
- The opening paragraph. Now: "Vdex has no account for your work: everything you type stays on your own device."
  Becomes: "Your own Vdex has no account for your work: everything you type there stays on your own device." A new
  paragraph after it: "If you are or were in a team in Vdex for Organisations: Settings → Account → **Delete my
  organisation sign-in** deletes what our team server keeps for your address, once you are in no team. The
  [organisation privacy notice](org-privacy.html) says what stays."

**download.html**
- The lead. "with your work kept on your computer" becomes "with your own work kept on your computer". "No
  subscription." becomes "No subscription for your own Vdex."
- The price table gains the team prices, in a row of their own: "Vdex for Organisations: 1,000 US dollars a year for
  the admin and 10 seats, and 100 US dollars a year for each extra seat, plus any tax where you live. 14 days free. Enterprise: 200 US
  dollars a month on top."
  with a link to `org-terms.html`.

**README.md**
- The opening paragraph. "no subscription, and no account for your work. Your information stays on your own phone or
  computer unless you choose to copy it somewhere." becomes "no subscription and no account for your own work. Your
  own information stays on your own phone or computer unless you choose to copy it somewhere. Vdex for Organisations
  adds a team space, kept sealed on Vdex's own server, with terms and a privacy notice of its own."
- "**Your work is never sent to us.**" becomes "**Your own work is never sent to us.**"

**docs/full-guide.md**
- "**No subscription, and no server for your work.**" becomes "**No subscription, and no server for your own
  work.**"
- A new section, "Teams (Vdex for Organisations)": how to start or join a team; that being let in needs a teammate's
  Vdex open, or the join link; that a person can add about 4 devices in one day; that on an Android phone where the
  Vdex app has been opened, Chrome counts as the app (join and use; buy on a computer); "Don't invite this address again"; **Download
  everything**; the 12-month archive.

**SECURITY.md** already says which parts are about your own Vdex and which about teams.

## Running it

**Finding a team.** Vdex never shows a team's id. In `tools/licence-generator.html`, section **5. Teams**, **Look up the
team** by its admin's email address: its state, dates, seats, usage, and Stripe's ids for its subscriptions (each
flagged while Stripe shows nothing of it). In Stripe, a payment's team is on the **Checkout Session**
(`client_reference_id`: the team id followed by the ticket id), not on the subscription.

**The owner's tools** (same section): **Money to give back** (the owed list: what the server cancelled whose buyer
should have money back, and what Stripe would not let it cancel, still being charged) with **Taken care of** for each (type
the `sub_…` id; it changes nothing in Stripe); **Give the trial more days** (1 to 90); **Allow one more start** (clears
an address's free-trial mark); **Totals for all teams**; **End every team** (the wind-down only: below).
New trials are stopped with `ORG_TRIALS_MAX=0`, no tool needed. No tool reads a team's content: there is none to read.

**The weekly licence check.** Every team is checked once a week, at its own random day and hour, for a licence shared
or got round (design §10.13): one member's sign-in used from two countries in the same hours on 3 days of a week (6 when one of the devices is a
phone or tablet, whose data roams home); 4
new devices on one sign-in in a week; seats passed round (members taken out and others let in, more than normal); more
used than paid for. Desktop licence codes too: 3 computers (and 30% of its seats) coming onto a code in a week in
place of others, or 2 copies of one installation; computers put into free seats are not counted. It looks only at what the server holds anyway (when devices are used, the country, the member list, what
is paid), never at content. The admin (or a code's buyer) is warned by email, with how to contest it (a reply to
support@crowmade.app). If the same member (or code) is still found at the next 3 weekly checks, nothing is
banned: a **case** opens for you. Only you ban, after looking at the evidence (a person decides, never the check
alone: that is what GDPR Article 22 asks). **Ban**: that member can no longer sign in to any team (their address,
devices and desktop computers), or a code's new computers or the code itself stop working, until you lift it.
**Dismiss**: nothing is banned and their count starts again from zero; the admin (or buyer) is told there is nothing to
act on. A case you leave for 7 days closes as dismissed by itself. More used than paid for never opens a case.

- **Once a week, a summary email** comes to `ORG_CHECK_EMAIL` (support@crowmade.app if unset): how many teams
  were checked, how many found something, the cases opened and your bans, **the open cases waiting for you** (each
  with the day it closes by itself) and those that closed undecided, and the teams on the list by id.
- **Licence checks** (section 5 of the owner's page) lists the open cases first (who, the team, when it opened, what a
  ban would cover, each week's evidence), then every team found, with its admin's address, the week of four and the
  evidence (kinds, counts, countries), the ban list, the desktop codes found, and your last decisions.
- **Ban** or **Dismiss**: paste the case (`m:t_…:m_…`, or `c:1:1234` for a desktop code) from the list. Read any reply
  to support@crowmade.app first.
- **Lift ban**: a team id alone (the team's count starts again, for a finding that was normal use), a team and member
  id (that member signs in again), or a desktop code's reference (`1:1234`). Answer every reply to support@crowmade.app
  about a warning or a ban yourself, after looking at the evidence: a person reviews every contested case. A VPN that
  switches countries can look like a shared sign-in; travel alone does not.

**What deleting a team does to its subscriptions.** Whether the admin deletes it or it is deleted for not being paid
for, every subscription of the team is **cancelled at Stripe first, at once, and nothing is refunded automatically**.
What a buyer should have back goes on **Money to give back**: refund it in Stripe by hand, then mark it **Taken care
of**. If Stripe refuses a cancellation, the team is deleted all the same and the subscription is listed as still being
charged: cancel it in Stripe's Dashboard. (When the admin deleted the team, the admin is emailed how to stop it only if
one of the day's notice emails was free at that moment.) If Stripe does not answer a cancellation, the team is not deleted: the
admin's delete is refused (and tells the admin which subscriptions were cancelled already) and the team carries on with
the others running (nothing is cancelled later for that delete, and nothing stays on Money to give back for them), and
on the deletion day the alarm tries again, a minute on, then 2, 4… up to 6 hours, asking Stripe first each time: a team
paid for meanwhile (the open invoice paid at Link) is kept, and its subscription is not cancelled. A payment that bought nothing is
taken at once and its cancellation waits in the team's own queue the same way (`org stripe 5xx cancel` in the log each
time Stripe fails it). A team may hold at most 20 seat subscriptions (each Add seats is one).

**The emergency stop: `ORG=closed`.** Every `/org` address answers `closed`, except what lets people leave (the terms
promise they always can): a code to delete, **Delete my organisation sign-in** and an admin's **Delete** of their team
still work, and so do your own signed tools. Someone still in a team who asks to delete their sign-in is told that
leaving is a change that waits until teams are back: their admin can delete the team now, or they wait, leave, and then
delete it (the terms' maintenance clause). Each team's live connection closes at
its next alarm or frame. Stripe's webhook is still taken in and acted on, so no payment, refund or cancellation is
lost. Alarms delete nothing and send nothing, except a team its admin deletes (its content goes at once; the week its
log is kept waits for the server to open) and a team you are winding down (below); when the server opens again, the trial's end, the deletion day, the last
week and the end of the seats' notice move on by the time it was closed and one day more. (A failing payment's 30
days are not moved: a team whose 30 days ran out while closed is read-only on the day they ran out.) Devices keep showing the team from
their own copy, read-only, with "Teams are paused for maintenance. Your work on this device is safe and will be sent
when they are back." Unsetting `ORG` after it was set does the same, except that the addresses answer `not-ready`.

**Log volume.** Cloudflare's request logs are on (`observability.enabled`, `head_sampling_rate` 1). See the month's
volume in **Workers & Pages** → **vdex** → **Observability** (and the account's **Billing** → usage). Workers Paid
includes 50 GB of logs a month; past that each GB costs 0.25 US dollars, and what is kept (7 days) a little more, from
about 43 GB a month (Cloudflare's Observability pricing page, read 24 December 2026). When a month passes 25 GB, lower
`head_sampling_rate` in `cloudflare/wrangler.jsonc` (for example to 0.5). The team server itself writes one line only
for an error or a refusal (the route, the error, at most a team id), never an address, a code, a token, a key, a record
or a message.

**The price of files.** Cloudflare raises R2 storage from 0.015 to 0.0185 US dollars a GB a month: for an account that has
R2 already, on 15 March 2027 (its R2 pricing page, read 24 December 2026). A team's 25 GiB then costs about 50 cents a
month. What a team costs in all is in the design, §16.3.

**The log lines that need you.** Search the Worker's logs for `org `. Each names a team id at most.

| Line | What it means | What you do |
|---|---|---|
| `org owed <tid>` | Something a buyer should have back went on your list, or a cancellation could not be made | Open **Money to give back**; refund in Stripe by hand, or stop the subscription; mark it **Taken care of** |
| `org subscription-outlives-team <tid>` | A team was deleted (or is being) with a subscription Stripe would not cancel | Cancel it in Stripe's Dashboard; refund what is owed |
| `org stripe key-cannot-cancel` | The Stripe key may not cancel (tried on a subscription that does not exist, and refused): nothing is sold until it may | Give the restricted key Subscriptions: Write, in the same mode as the key; the owner's `totals` show `cancels` |
| `org stripe <status> cancel` | Stripe refused or did not answer a cancellation (`403`: the key lacks Subscriptions: Write) | Check the restricted key's permissions; see the `owed` line beside it |
| `org alarm subscription-missing <tid>` | A deletion is held, a day at a time, by a subscription Stripe shows nothing of, until it is taken as ended (7 days of that and past its paid period; one that never paid, its start plus 7 days). It ends by itself | Look the team up; check the key is of the right account and mode |
| `org alarm deleted-untold <tid>` | A team was deleted after a week with no place for its last email | Tell the admin by hand if it matters |
| `org webhook mode` | The key's mode and the events' mode differ (a sandbox key with live events, or the other way) | Put in the key of the same mode as the webhook |
| `org webhook shape` | An event came without its object: the endpoint sends thin events, and every event is ignored | Set the endpoint to **Snapshot** payloads |
| `org team place <tid>` | A team was found under another `ORG_PLACE` than the one it was made in: every request to it is refused | `ORG_PLACE` was changed: put it back |
| `org secret changed` | `ORG_SECRET` is not the value the server started with: organisations are off (every address's hash would differ) | Put the old value back from your password manager; never change it |
| `org token secret old unusable` | `ORG_TOKEN_SECRET_OLD` is set but is not a key (too short, or not base64): it is ignored, so devices still on the old value are signed out | Paste the old value again exactly, or delete `ORG_TOKEN_SECRET_OLD` if the change is over |
| `org secret unchecked` | The server could not ask for the fingerprint it keeps of `ORG_SECRET` (a Durable Object did not answer): it is not ready for a minute, then asks again | Nothing if it stops by itself; otherwise look at Cloudflare's status |
| `org <route> not-ready` while `ORG` is set | A secret, a binding or `ORG_PLACE` (exactly `eu`) is missing: organisations are off | Put back what is missing |
| `org webhook team-unknown <tid>` | A payment names a team the server cannot find (a forged reference, or `ORG_PLACE` changed): nothing is cancelled | If `ORG_PLACE` was changed, put it back; otherwise look the payment up in Stripe and refund it by hand |
| `org webhook no-ticket <tid>`, `org webhook second-base <tid>`, `org webhook seats-max <tid>`, `org webhook second-ent <tid>`, `org webhook ent-alone <tid>` | A payment came that bought nothing (no good ticket, a second base, seats past the team's 200, a second Enterprise, or Enterprise for a team whose plan is not paid for); it was cancelled and listed | Refund it by hand (see `owed`) |
| `org webhook team-ended <tid>` | An event came for a team that is gone | Look the team up; refund by hand if it was charged |
| `org auth0 <step> <status>` | Auth0 refused or did not answer (`0`) one request for SAML sign-in: `token` the management keys, `con-…` a connection, `org-…` an organization, `who-drop` a person's deletion. One now and then needs nothing, as deletions are tried again | If they go on: check Auth0's status page, then the management application's secret and scopes. An email comes for what needs you |

**Changing `ORG_TOKEN_SECRET`.** There are two ways.

*Without signing anyone out* (a planned change, or one after a suspicion that it leaked):

1. In the Worker's **Variables and Secrets**, add the secret `ORG_TOKEN_SECRET_OLD` with the **current** value of
   `ORG_TOKEN_SECRET` (from your password manager). Deploy it.
2. Make a new value (32 random bytes, base64) and set it as `ORG_TOKEN_SECRET`. Keep it in your password manager. From
   now on everything is signed with the new value; what was signed with the old one is still taken.
3. Wait **30 days** (a sign-in's longest life, `tokenDays`): each device that is used meanwhile renews its sign-in in its
   last week, onto the new value, without anyone noticing. Then **delete** `ORG_TOKEN_SECRET_OLD`. A device not opened in
   those 30 days would have been signed out by then anyway. The "Don't invite this address again" link in invitation
   emails sent before step 2 stops working once the old value is gone (later invitations carry a new one).

While `ORG_TOKEN_SECRET_OLD` is set, anyone who holds the old value can still sign as the server: if it **has** leaked
and someone may be using it, use the second way.

*Signing every device out at once* (it has leaked): change `ORG_TOKEN_SECRET` and leave `ORG_TOKEN_SECRET_OLD` unset.
Each person signs in again with an emailed code. Codes are capped (per internet address: 5 a day, and up to 30 as `ORG_EMAILS_PER_DAY` is raised; per address; and
`ORG_EMAILS_PER_DAY` for the whole service), so a large team behind one office connection could need days. Before
changing it, raise `ORG_EMAILS_PER_DAY` (and Resend's plan if needed) for the days after, and tell the admins.

**How long the emergency stop may last.** While `ORG` is closed, people can still delete their team or their
sign-in, but nothing else is deleted: not an unpaid team, not a stale upload, not an ended team's log after its week.
While `ORG` is unset nothing at all is deleted and nobody can ask (every address answers `not-ready`), so use `closed`
for a stop, never unset. The privacy notice's retention times stand still meanwhile. Keep a stop to days, not weeks;
for longer, wind the service down (below) instead. A member who is still in a team cannot delete their sign-in while
closed (they must leave the team first, and leaving is a change the stop refuses): their admin can delete the team.

**Telling every admin.** Only the server knows the admins' addresses (it keeps them sealed), so your page's **Email
every admin** asks every team to email its own admin, in fixed words: you choose one of three notices and give a date,
and nothing else. **The service will close**: its last day, at least 60 days ahead (the terms promise 60 days' notice;
the server refuses a nearer day). **A security breach**: the day it was found; the email says the team server's
security may have been breached, what the server can and cannot read of a team (with a link to section 3 of the
privacy notice), and to check the team's members and devices. The terms promise a breach notice without undue delay,
with what we know: anything known beyond those words you must tell by hand, answering admins from the support address.
**A new sub-processor**: the day a company starts to handle teams' information for us, or takes another's place, at least 30
days after the emails go (the annex of the terms and the list promise 30 days; the server refuses a nearer day). Change
`org-subprocessors.html` first, as the email only points to it. An admin who objects answers the email.
Before pressing, raise `ORG_EMAILS_PER_DAY` (and Resend's plan with it) so the day's notices have room for one email to
each admin: what finds no room goes the next day. The page sends the signed request `notice-all` in batches and shows
how many admins are to be emailed, how many were told already, how many teams are gone and how many busy; press again
until none is busy (nobody is emailed twice for the same notice and date). Emails are not sent while `ORG` is closed:
they wait for it to open.

**Winding the service down** (the terms promise admins 60 days' notice before the service stops):

1. Decide the last day, at least 60 days ahead. Set `ORG_TRIALS_MAX=0` so no new team starts, and turn off every Payment
   Link in Stripe so nothing more is sold.
2. Tell every admin by email: in your page's **Teams** section choose **The service will close**, give the last day
   and press **Email every admin** (below, "Telling every admin"). The email gives the last day, how to keep a copy
   (**Download everything** in Team) and that the unused part of a year paid for is refunded.
3. Leave `ORG=on` until the last day, so admins can export and delete their own teams.
4. On the last day set `ORG=closed` (no team can start from then on; people can still delete their sign-in), and
   raise `ORG_EMAILS_PER_DAY` so that the day's notices have room for one email to each admin (and Resend's plan with
   it). Then, in your page's **Teams** section, press **End every team** and type `end every team`. It sends the
   signed request `wind-down` in batches until the server says it has reached the end, and shows how many teams were
   marked, how many were gone already and how many were busy. Press it again until it marks none and none is busy.
5. Each marked team then ends by itself within minutes (one whose admin opened a Buy page in the last 24 hours waits
   until that page has closed at Stripe, so a payment made on it is found and cancelled too), whatever `ORG` says: its subscriptions are cancelled at Stripe
   (what was paid for time not used goes on **Money to give back**: refund each in Stripe, then mark it **Taken care
   of**), its admin is emailed that the service has closed and the team is deleted, and the team is deleted. An email
   that finds no room in the day waits for the next, at most a week (`org alarm deleted-untold <tid>` when it never
   went). A subscription Stripe would not cancel is listed as still being charged: cancel it in Stripe's Dashboard.
6. When **Totals for all teams** shows no team, and **Money to give back** is done, empty the `vdex-org-files` R2
   bucket and publish a migration that deletes the Team, Mailbox and Meter classes (`deleted_classes` in
   `cloudflare/wrangler.jsonc`), which erases every object's storage (sign-ins, trial marks, the Meter's counts), so
   nothing is kept past what the privacy notice says.

**A team's company sign-in.** A team on Enterprise sets it up by itself: its admin opens **Team**, **Company sign-in**, and
goes through the parts in order. You have nothing to do but keep Google's client set (above) if a team is to use Google
Workspace. If an admin asks you:

- The order is: prove the email domain (a DNS record, or a code emailed to a mailbox such as postmaster), choose the provider
  and copy its settings in, **Test it**, **Turn it on**. Until it is turned on, nobody but the admin's own test is affected.
- "Your provider refused the client ID or secret" is nearly always a secret copied wrong, or one that ran out. On Microsoft it
  is the secret's **Value**, which is shown once. They make a new one there and type it in; what is in use stays until then.
- **Company sign-in only** makes staff at the proven domains use it. (With Google that is the one domain chosen there, as
  Google's accounts at any other are refused: staff at the others keep emailed codes.) The primary admin never has to, so they can always sign in
  with an emailed code and turn it off. That is the way out when a company's sign-in stops working; you cannot turn it off for
  them.
- While it is on, proving another domain takes in the staff at that domain at once: those signed in with an emailed code are
  signed out. The card says how many before the admin goes on.
- When Enterprise ends, company sign-in only is paused (everyone can use a code), and is on again by itself if the team
  comes back to Enterprise.
- *Somebody says they are locked out and asks you to release their domain* (**Release the domain** in the licence generator):
  do it only after they have put a fresh DNS record on that domain that you gave them, because emailed codes work again for
  everybody there once it is released. Whoever can only write to you has shown nothing.

**SAML company sign-in, through Auth0.** For companies whose provider speaks only SAML. It is not in use yet: until the first
run against the real service has passed, leave the settings unset and "Not in use yet" on the list of sub-processors. To
set it up:

**If any team exists already, tell them first.** The terms' annex promises each team's admin an email at least 30 days
before a sub-processor is added (**A new sub-processor**, above). In the licence generator, **Notice to every team**,
choose the notice of a new sub-processor and a date at least 31 days ahead (later still if there are more teams than the
day's notices have room for, as each admin must have 30 days), and put the settings in on that date, not before. The same goes for any other change to the list (a different email service, say). With no team yet there is nobody
to tell.

1. Make a tenant at Auth0 in the **European Union** region, used for nothing else, with a second factor on your account; and
   a second, free one for testing.
2. Make a **Regular Web Application**: client secret sent by POST, RS256, the grant **Authorization Code** only, and
   under **Login experience** *Business users*, with an organization required and no prompt for it. Its one callback
   address is the one that **Totals for all teams** in the licence generator shows once the settings are in; no other address
   goes in any box. Set the tenant's error page to the same address.
3. Make a **Machine to Machine** application for the Management API with exactly these scopes: `create:connections`,
   `read:connections`, `update:connections`, `update:connections_options`, `delete:connections`,
   `create:organizations`, `read:organizations`, `delete:organizations`, `create:organization_connections`, `delete:users`.
4. Delete the database and the Google connection that a new tenant starts with. No Actions; account linking stays off.
5. Put the settings above in, and set `ORG_AUTH0_MAX` to what the plan allows. Before a second customer, move to a plan that
   has room, then raise it.

- **What it costs.** Every connection has a place in the plan, whether anyone signs in or not: also a setup that is turned off but
  not removed, and that of a team whose Enterprise has ended, as its sign-in goes on. A team gives its place back when its admin
  removes the setup, when the team ends, or fourteen days after saving one that was never turned on.
- **Totals for all teams** shows the places taken and allowed, how many are being deleted, and the made-up names of any
  that could not be deleted for a week. Look those up at Auth0 and delete them by hand.
- **Emails to you**, each kind at most once a day: a team found no place free; Auth0 refuses the management keys, or the sign-in
  keys; something at Auth0 is no longer what Vdex made (it is left alone); something could not be deleted.
- Never rename or edit a connection or organization at Auth0 by hand. Their names are made up and say nothing of the customer.
- When Auth0 is down, nobody can sign in with SAML; those who are signed in go on working.
- An admin is told by Vdex 30, 7 and 1 days before their company's certificate runs out. The new one goes in under **Team**,
  **Company sign-in**, **New certificate**; the one before can be put back for seven days.

**A team's staff list from Okta or Microsoft Entra.** A team on Enterprise can have its provider tell Vdex who starts and
who leaves (providers call this provisioning, or SCIM). Its admin sets it up alone, under **Team**,
**Staff list from your provider**. You have
nothing to do but the rate rule (stage B, step 6.1). What it does:

- **Somebody new waits.** Nobody is let in, and nobody is emailed, on the provider's word: a new person shows under
  **Waiting to be invited** until an admin taps **Invite**. They take no seat until then.
- **Somebody removed there is locked out at once.** Their devices are signed out of the team, and nothing goes to them or
  comes from them. What is on them stays, as it was, and what they had not sent is kept. An admin then finishes: **Hand
  over and remove** or **Remove from the team**, which is what changes the team's keys and frees the seat. Or **Let them back in**, if
  it was a mistake.
- **Only members at a proven domain are locked out.** Admins, freelancers, guests, and anybody at an address of another
  domain never are: the card says that Vdex has *not* locked them out, and an admin decides.

If an admin asks you:

- *Before they start*: the company's email domain proven, **Approve each device myself** turned on, and Enterprise. Allow a
  quarter of an hour for the steps, which the card lists for each provider, and which can be sent to whoever looks after the
  provider. The token is shown once and is not in what is sent. A lost one is no harm: they make another.
- *Okta*: this may need a second app beside the one for company sign-in; people are then assigned to both. **Deactivate Users**
  must be on, or Vdex is never told who leaves. Suspending somebody in Okta sends nothing: they deactivate them, or take
  Vdex away from them. Okta calls only when something changes, so a quiet week is normal.
- *Entra*: it calls about every 40 minutes, so a removal can take that long. If somebody must be out now, remove them in
  Vdex. People in a group inside a group are not sent. With **accidental deletions prevention** on, Entra may hold a
  real leaver back until somebody there allows it: it emails them. When Vdex has heard nothing for a day, the card says so.
- *The primary admin leaves*: Vdex locks no admin out. They use **Step down** themselves before they go (**Team**, **Members**), or somebody
  with the recovery key takes it back. A second admin is worth having.
- *The admin who made the token goes*: the token stops with them, as they may still have it. The card says so, and another admin makes a new
  one. Until it is pasted in at the provider, leavers have to be removed by hand.
- *Somebody says they are locked out and should not be*: only an admin of their team can let them back in, in **Staff list from
  your provider**. You cannot. Then they
  sign in again on the same device, and what they had not sent goes to the team.
- *Everybody was locked out*: somebody took Vdex away from them all at the provider, or has the token who should not. The admin
  switches the token off first, then **This was a mistake**.
- *Enterprise ends*: the provider is still listened to for 30 days, then refused, and the card says to remove leavers by hand.
  Those locked out stay so, and an admin can still let them back in or remove them.

Not promised, and worth saying when asked: what a locked-out person already has on a device stays readable there; links they
made for clients stay open until they are removed; and a domain that stops being proven stops new lock-outs for it.

## Things to know

- **Being added to a team needs a teammate's Vdex to be open**, because only a teammate's device holds the keys. An
  invited person signs in, then waits until anyone in the team next opens Vdex (usually moments; overnight if nobody
  does). The **join link** has no wait, so the invitation sheet offers both.
- **How new devices are let in.** By default any open teammate's Vdex lets a signed-in device in. A dishonest server
  could use that to let in a device of its own under a teammate's name and read that teammate's pages until the admin
  changes the keys; only the Vdex that let it in would show a notice. Admin rights and pages only the admin has are
  never exposed this way. It could also give a person joining without the join link a team of its own making, and
  read what they write in it. Teams that want certainty use the join link, which closes both; **Approve each device
  myself**, with the code read out, closes only the first.
- **Photos and files are made smaller on the sender's device** before they are sealed (Team settings → **Photos and
  files**, the admin's: Standard, the default; High; Original). Standard and High make each photo as small as it can be
  while it still looks the same (High keeps finer detail, and up to 4,096 pixels on the long side where Standard keeps
  2,560) and leave out where it was taken; other files are packed without losing a byte, and a teammate gets back
  exactly what was picked (checked against a hash). Original sends every file as it is. Anyone can choose another level for one message, and the sender is told what was saved.
  **PDFs** are made smaller too: their large pictures drawn again at the level (as photos are) and their pages packed,
  never their text, drawings or fonts. A PDF that is signed, protected with a password, has scripts or a form, or that
  could not be made smaller goes exactly as it was, and the sender is told why. Choose Original for a PDF whose
  pictures must stay exactly as they are (a scan kept as evidence, artwork for print).
  **Videos** go as filmed unless the sender chooses **Review copy, 1080p** for that message (under **Videos**, beside
  **Send at**): a much smaller copy made on their device, for watching and notes, named so (`… (review copy, 1080p).mp4`).
  The original on their device is never changed. A clip over 200 MB, which cannot go as filmed, can go as a review copy
  (only that clip: the choice is still the sender's for the other videos in the message).
  Where a phone cannot make one, or it would not be smaller, the original goes and the sender is told.
- **Sending defaults** (Team settings → **Sending defaults**, the admin's): which parts are ticked to begin with when
  anyone in the team sends a booking. For **Share with crew**, the sheet opens at the team's ticks every time in the
  team (a tick changed is for that send only; the device's own memory of the ticks belongs to the person's own Vdex and
  is neither used nor changed in the team). For **New call sheets**, a call sheet whose parts were never chosen and that
  has not been sent starts from them; once the call sheet itself is saved, it keeps them as its own (editing something
  else in the booking, such as its title, does not), and one that already had its own choices, or was sent, is left as
  it is. Only the parts Vdex's own sheets offer can be ticked: prices,
  rates, budgets, quotes, invoices and kit values are never sent. The setting is sealed in the team's main record like
  its name, read by every member; members cannot change it. Outside a team nothing changes.
- **Rate cards** (Team page → **Rate cards**, the admins'; seen only by those with Money): the team's prices for
  each crew role and each item or category of equipment (day, half day, hour, overtime, kit fee), with currency and
  tax rate; one card is the default, others are for clients by name. A team booking's suggested quote and invoice
  lines, and a person hired onto a booking, start from the client's card (or the default), and a new quote or
  invoice takes the card's tax rate and name; a card in another currency than your documents is pointed out (its
  prices are not converted). Every figure stays editable. Rates can be pasted from a spreadsheet. The personal price list is not changed. Rate cards can be made
  once every device in the team has the newest Vdex.
- **Quote and invoice numbers** (Team page → **Quote and invoice numbers**, the admins' with Money): each number is
  handed out by the team's server, so no two devices use the same one; a document made offline is a draft that takes
  its number when that device is back online. **Number format** sets the prefix, the year, whether numbers start
  again each year, the digits and where the next number starts (never lower). In a team a numbered invoice is never
  deleted: Delete makes it void and it keeps its number; the list marks each gap, with why. The server learns only a
  count.
- **My calendar feed** (Team page, everyone's own, freelancers and guests included): a private address Google, Apple or Outlook calendar can subscribe
  to, with the person's own team work. It is the one thing of a team the server keeps readable, so it is off until
  the person turns it on after a warning; by default each event says just "Booked" with its times, and the title,
  place, call time, notes and unavailable days are each their choice, the same on all their devices. Times are the
  bookings' own, wherever the phone is. A freelancer's or guest's feed has only the shared bookings they are crewed on.
  Renew makes a new address (the old one stops);
  Turn off deletes it; it is deleted when they leave or are removed, when a guest's time ends, or the team is deleted. Each feed is read at most
  60 times an hour and 600 a day, written at most 48 times a day, 256 KiB at most. No one else, admins included, can
  turn it on or see its address. An admin can turn calendar links off for the whole team (the card's **For the whole
  team**): every feed is then deleted from the team's server at once, no one can turn one on, and each person's card
  says the team's admin has turned calendar links off. Allow them again and each person may turn theirs on again;
  none comes back by itself.
- **Client links** (a booking's page, **Client links**; and a card on the Team page, listing every link for an admin and
  their own for a member): a read-only page of one booking
  for a client, an agency or a venue, opened in any browser with no Vdex account. Only admins and members with
  Bookings make them; they tick what it shows (schedule, place, crew, crew phone numbers and emails, call sheet,
  deliverables, notes, files from the booking's chat, and money only for someone with Money; never crew pay rates).
  The link holds its own key after the `#`, so the server keeps only a sealed copy; a passcode is optional. A link
  lasts 30 days unless changed (at most 180), can be written again or kept up to date by the maker's device, and the
  maker or an admin can revoke it at once. It is deleted when its booking is deleted or archived, or when its maker,
  still in the team, loses Bookings (or Money, for a link with money), and stops being changeable while the team is
  read-only. When its maker leaves or is removed, their links stay open until they end, frozen (no one can update
  them, since only the maker's devices held their key, so "keep it up to date" stops, and the page goes on showing the
  booking, names and contact details included, as it was when they left); the Team page's card shows each as made by
  them, no longer in the team, and an admin can revoke it. The person who left still has those links' addresses, so
  they too can still open them until an admin revokes them: removing someone (Remove, or Remove and hand over) says
  how many links they made and offers "Revoke them too". Revoke those a client should no longer have, and every one
  when someone is removed for cause. Guests never make links. A paid team has at most 50 live links (5 on a trial), 5 a booking; each
  is read at most 120 times an hour and 1,000 a day. Anyone with a link can pass it on: the terms make the team
  responsible for whom it gives links to.
  A link shows one booking: a link to a whole project is not built yet, so a project's client is sent one link for
  each of its bookings.
- **Device lock** (Team page → **Device lock**, the admins'): "Every device must use Vdex's lock", with the longest
  wait before Vdex locks (straight away, 1, 5, 15 minutes or 1 hour), the shortest PIN (4 to 12 digits, 6 unless
  changed) and whether a fingerprint, face or Windows Hello may unlock it (yes; only where the device ties Vdex's key
  to it; or the PIN only). A device that does not keep to it is told when it next opens the team and has a day to put
  it right on the spot (the day counts from when the rule reaches the server, so a rule set offline still gives a whole day); after that the team is closed on that device until it does (the person's own Vdex still
  opens, and nothing of the team comes to that device or leaves it until then), and while in the team Settings refuses a change the rule does not allow, with a sentence. While it is on, a
  device on an older Vdex is kept out of the team's data until it is updated (an admin's too). Each admin's and
  member's device says how its lock stands (lock on, after how long, PIN long enough, what unlocks it: never the PIN),
  sealed so only admins and the person's own devices read it; the card lists it for each device with **Remove this
  device**. Guests' and freelancers' devices say it too: they hold no team key, so their word goes to the server sealed
  the same way and signed by the device (so the server cannot make one up), kept against their member, counted in the
  team's text quota, readable only by admins and themselves, and gone when they leave, are removed, a guest's time
  ends, or the rule is turned off (privacy notice: t-lockword). If the card could not reach the server it says so for
  those devices. Be clear with your teams: the
  server cannot see a device's lock, so this is kept by every current Vdex, not proof against a changed copy of the
  app (privacy notice: t-lock, device-lock). Beside the rule, **Calendar links while the lock is required**: Keep
  working (the default) or Stop. Stopped, no one's calendar feed is served while the rule is on (calendar apps get
  nothing new) and each person's feed card says why; nothing is deleted, so the feeds work again at the same
  addresses when you choose Keep working or turn the rule off. While it says Stop, a device on a Vdex from before this
  choice is kept out of the team until it is updated, an admin's too (it would otherwise undo the Stop): update every
  device, yours and your other admins' first, before you choose Stop.
- **Budget** (on the team's drum after Bookings, for those with Money; the team's sections are in alphabetical order, as your own are): the team's money in one place, worked out on
  each device (the server never sees an amount). An admin sets the team's tax region in **Finance settings** (US states
  and DC, the UK with Scotland apart, the EU's 27, Canada, Australia) and the **buffer**, 2 percentage points unless
  changed: an extra set-aside on its own line, never added to a client's bill. An admin can type the team's own rate
  for any region; it keeps the date it was typed until it is changed, and a rate more than 12 months old is pointed out. A shoot can have a region of its own (the booking's
  **Shoot budget** card), and a new quote or invoice is offered that region's real VAT, GST or sales tax (a rate
  card's tax still comes first). The section shows the company overview, each shoot against its budget with its
  margin after tax and buffer, the cost of the team (crew day rates from the rate cards times the days booked, plus
  the salaries, retainers, payroll extras and running costs an admin types in under **+ Pay or running cost**, plus the
  team's plan, seats and storage), totals by project, client and department, a forecast from confirmed bookings, a
  **What if…** that saves nothing, and **Reports for the accountant** (profit and loss by month, project, client and
  department; the tax reserve; the cost of the team; the equipment's value), printed or saved as a spreadsheet.
  Amounts in another currency are kept apart unless an admin types an exchange rate in. Members with Money read it
  all; only admins change it. Pay can be typed in once every device in the team has the newest Vdex. Every figure is
  a planning estimate, not tax advice.
- **Remove and hand over.** On a member's sheet, the admin can take someone out in one step: their place on every open
  booking goes to the member you choose, then they are removed with every device, and the keys they
  held change. A short summary says what was done. If it is interrupted, run it again: it finishes what is left.
- **Freelancers and guests.** Besides members, the admin can invite a **freelancer** (sees only the bookings their crew
  card is on, never money or rates, never the team's people beyond the names on those bookings and on their chats; each of those bookings' whole chat,
  earlier messages included, in which they also write; changes no booking; takes a seat; the team's chat only if the admin ticks it, which also shows them the member list) or a **guest** (read-only, the
  pages the admin ticks, never Money, and bookings the admin picks, with their chats, which a guest reads but cannot write in, for up to 45 days, then taken out by themselves;
  free, at most 10 at once). From a week before a guest's access ends, the admin is asked as Vdex opens the team (once
  then, and again on the last day) to **Extend 45 days**, **Remove guest** or decide **Later**, and the Team page's
  Notices keep it until one is done; extending gives 45 days from that day, never more. A guest given longer before
  10 December 2026 keeps the end they were given; saving their **Role and sharing** keeps it too unless the days are changed. Set in the invitation and later in the member's **Role and sharing**. Their devices are
  given only the keys of what they may see, and the bookings shared with them are sealed to their devices by the admin's
  Vdex, at most a minute after a change while the admin's Vdex is open. Roles can be given only once every device in the
  team runs a Vdex that reads them, and the bookings' chats are shared with them once every admin's and member's device
  runs a Vdex that reads a booking chat's own key (until then a freelancer or guest sees the bookings without their chats).
  When a booking is no longer shared with someone, or a freelancer or guest leaves or is removed, the admin's Vdex changes
  the bookings' key, so they cannot read what is written after. A freelancer is in one team at a time, like everyone (decision 7).
- **A person can add at most about 4 devices in one day**: each new device needs a sign-in code, and an address gets 4
  codes a day (for a team that has not paid, its addresses together get 3 codes a day), and the service's share of
  codes for the day can run out for everyone. The screens say so, and when to try again.
- **On an Android phone where the Vdex app from Google Play has been opened, Chrome counts as that app too** (they
  share the mark the app leaves): a team can be joined and used there, but not bought. Buying is on a computer, or on a phone without the app.
- **"Don't invite this address again"** in an invitation email stops invitation emails to that address, from every
  team. If that person later chooses to sign in to join, an invitation waiting for them still works, and signing in
  lifts the mark.
- **After an admin deletes a team, some of it is kept 7 more days**, so teammates' devices can check the team really
  ended: the signed membership log, the list of devices and the team's small records (the admin's sealed address, the
  sealed recovery bundle, join-link packages, Stripe's ids and dates, counts, notes, the start record). Content, files
  and the sealed page keys go at once. Then only the team's id and the day remain. A team deleted for not being paid
  for has everything deleted at once.
- **A subscription Stripe shows nothing of holds a deletion** until it is taken as ended: 7 days of that, and past
  the period it paid for.
- **Download everything counts against the team's requests for the day.** While a team is read-only, one member can
  save about 1 GiB of files a day: tell an admin with a large team to start early, and to share the work.
- **The archive rule.** On the Archive card the admin chooses how many months after its last day a booking leaves the
  lists (6, 12, 18, 24 or 36; 12 unless changed), and may tick **Archive automatically to my Google Drive**: then the
  admin's own Vdex archives what waits by itself, once a day at most, whenever it opens the team while Google Drive is
  still signed in. If Google needs a sign-in, the card says so and waits for a tap.
- **The Team page's groups.** Its sections are in seven groups that open and close, A to Z: Chat & notices, Devices &
  sign-in, Files & storage, Money, People, Planning & clients, and Your team (Team settings, or Leave the team). Each
  closed group names what is in it and says what waits there; a device remembers which are open.
- **Activity log.** On the Team page an admin can show the team's activity log: who invited or removed whom, changed
  pages, created, edited, archived or deleted bookings and other records, added or removed files in chats, changed
  settings or keeping, and the team's payments, seats and storage. Search it, filter it, and Export CSV. Each device
  seals its own entries so that only admins' devices can read them; the server cannot. Entries are kept 1 year unless the
  admin chooses 90 or 180 days or 2 or 3 years (Keeping), at most the newest 20,000 entries or 32 MB. Devices on an
  older Vdex add no entries of their own: the log still names the bookings and other records they created, edited or
  deleted (without what changed, and a deleted record's title only when the log saw it created), but not files they add
  to or remove from chats, archives or keeping changes. An admin who comes back with the recovery key after
  losing every device reads the log only from then on, unless another admin device still holds the key.
- **Keeping.** On the Team page the admin chooses how long the team's server keeps chat messages (30 days to 3 years
  after each was last written), photos and files sent in chats (the same), and the notes of archived bookings (1 to 7
  years after archiving); unless changed, everything is kept while the team exists. Once a day the server deletes what is
  older, for everyone, without opening it; it cannot be brought back. Tell an admin who shortens it to archive or
  download first what they must keep (records, taxes).
- **"Archive without them".** A booking whose chat or files cannot all go into the copy is skipped; after a second try
  at least a day later the admin may archive it without them. The copy names what was left out, and the server
  deletes that with the rest.
- **Departments** (Team page → Departments, the admin's) group members, filter People, put a whole department's crew on
  a booking (Add a department, on the booking's page) and give each a chat. A department's chat is sealed with the
  team's key like General: everyone in the team can open it, so it is not for secrets kept from the rest of the team.
- **Select several** (Members, the admin's; Bookings → More, in a team) does one thing to many at once. Each person or
  booking is changed on its own, so the summary may say some were not done, and why; the rest stand. Archive there
  marks bookings Archived in the pipeline; it is not the 12-month archive with its copy.
- **Import** (Members, the admin's; Bookings → More, in a team) brings people or bookings from a CSV or Excel file. The
  file is read on the device and never sent. Invitations stop at the team's free seats; a large team's import sends
  only the day's share of invitation emails, and the rest are made without an email: the list at the end names them
  (Invited, with something left to do), with what to do (Send again tomorrow, a join link, or tell them to sign in).
- **Who has what** (Equipment, in a team). Each item's card says who has it, since when and when it is due back
  (overdue in red), with Check out… and Check in; a kit or a booking's whole gear list goes out at once; Who has what
  lists everything out. Each check-out and check-in is signed by the device that made it and kept as the item's
  history (the newest 50). Admins and members with Equipment check gear out and in; a freelancer can hold gear only for
  a booking they are crewed on, and sees it on that booking, never its value; a guest only looks. **Labels…** prints
  QR labels from the print dialog: the QR holds only a random code of the item's. **Scan** reads a label (the camera
  only when Use the camera is tapped; nothing of the picture leaves the device) or a typed code, and offers Check in
  or Check out; with a booking's gear list open, it ticks the item Out, then In. An item in repair or retired is said
  so on the scan and on Check out…, which then asks before it checks it out. The privacy notice says all this
  (gear-checkout, gear-labels, gear-camera).
- **Double-booking warnings.** In a team, a booking whose dates overlap another that needs the same item (more of it
  than the team owns on one day) or the same crew card (a whole department or a freelancer's card included) says so
  under its summary, and the booking editor asks before saving a change that brings a new clash (Change it, or Save
  anyway). Equipment in repair or retired on a booking is said too. Cancelled bookings and those at the Archived stage
  do not count. It is worked out on each device from what it holds: nothing new is sent or stored, and a booking or
  person the device cannot see is not named.
- **Maintenance and damage log.** In a team, each item's service log keeps services, repairs and damage with who wrote each
  (signed by their device: an entry that names someone else, or was changed afterwards, says "writer not confirmed"),
  the booking it happened on and a photo; its condition (in use, in repair, retired); and service reminders (a date,
  every so many months or days, or every so many uses). **Report damage** (on the item, or on a booking's gear list)
  marks it in repair; its photo is made smaller and sent in that booking's chat, or the general chat. Costs are Money:
  only those with the Money page see them, and they can be kept only once every device of the team runs this Vdex.
  Costs logged with an older Vdex stay in the item until then (members with Equipment hold them but are not shown
  them); the first device with Money then moves them to Money by itself.
  Admins are reminded of what is due when the team opens.
- **Reports** (Team page, the admin's). **Insurance and assets** lists every item of the team's equipment with its
  serial number, the day it was bought, what was paid (type it in the report's Paid column, on a device that holds Money,
  or bring it in with a Purchase price column of a list you import), its replacement value, its condition, who has it now and the
  insurance policy that covers it; link an item or a whole kit to one of the team's policies right there (a kit covers
  only as many of an item as it holds: 2 of your 4 lights leave 2 uncovered). Items no policy
  in force covers are marked, with totals by category and by policy. Filter by the day bought and by condition, save it
  as a spreadsheet (CSV) or print it. It is worked out on your device: nothing about it is sent anywhere. What was paid
  and the replacement value are money: only admins and people whose pages include Money can read them (they are kept
  under the Money key); everyone else with Equipment sees the gear without them, on the Equipment page too. A team
  from before keeps them in each item's record until every device in the team has the newest Vdex; then a device with
  Money and Equipment moves them, by itself, and an admin's device then marks the team. The privacy notice says so
  (asset-report, pages-keys).
  **How things are used** (the admin and members with Bookings; never freelancers or guests): for a period you choose,
  how many days each item was booked and checked out, by item and category, the most and least used and the idle ones;
  the days each person was crewed, by person and department; and bookings by month and status, with small charts and a
  spreadsheet (CSV). A member sees only what their pages show them. Each item keeps its last 50 check-outs and
  check-ins, so for an item that goes out very often the days checked out may start later than the period: the report
  and the spreadsheet say from which day for each such item.
- **Projects** (Team page → Projects; the admin and members with Bookings). A project groups several bookings (a
  series, a campaign, a production over several days): its name, client, status, colour, notes and links to its
  shared files. Put a booking in one from the booking editor (**In project**), from the booking's page (**Add to a
  project…**) or from the project (**Add bookings…**). A project's sheet shows its bookings in date order, who and what
  is on which day, and its totals: days, crew days, and what was quoted and invoiced (void invoices left out) only on a
  device with Money.
  **Archive the project…** offers to mark its bookings Archived too (archiving needs no approval once every device runs this Vdex). Projects appear only once every device in the team
  runs a Vdex that reads them (until then the card says so). A freelancer or guest shared a booking in a project sees
  the project's name and colour with it, nothing more (the privacy notice says so: projects).
- **Templates** (Team page → Templates; the admin and members with Bookings). Make one from a booking's page (**Make a
  template…**): the whole booking, or only its call sheet, gear list, shot list or schedule. Dates are left out, and so
  are people's names and contacts unless you tick them in (the crew become their roles, to fill, in the quote and
  budget lines too). The quote, budget and
  rates go in only if you have Money and tick them, and only people with Money ever see them. Everyone with Bookings
  starts from one: **New booking from it** (Team page, or Bookings → More → From a team template) or **Use a
  template…** on a booking's page. The card says who made each and when; only its maker or an admin renames or deletes
  it. Like projects, templates appear once every device in the team runs a Vdex that reads them (privacy notice:
  templates).
- **Frame.io links** (a booking's page, under Delivery; teams on Enterprise). The admins and members with Bookings paste up
  to 10 review or share links from Frame.io and name them: **Add Frame.io links**. Everyone who sees the booking can open
  them, also a freelancer or guest it is shared with; client links, calendar feeds and templates never carry them. Vdex
  only keeps the address, sealed with the booking: Frame.io decides who can watch. When Enterprise ends they can still be
  changed for 30 days, then only opened.
- **Availability** (Team page → Availability; everyone but guests). **My days** marks your own days: unavailable, on
  hold for something, available, or time off, all day or the morning or afternoon, with a note. The note and what kind
  of day it is are read only by you and the team's admins; everyone else sees busy or free (except time off that needs
  approval: everyone in the team's chat can see that those days are time off asked for, and whether it was approved,
  because the request is kept under the team's key). To set one day, choose its square in the grid: a small
  menu says Free, Busy, Busy in the morning or afternoon, On hold, Time off or Clear this day, and saves at once
  (**More days, or a note** opens the longer sheet). An admin can do this for anyone, and the record says the admin
  did; everyone else only in their own row. The grid shows people down and days across, a week
  or a month, filtered by department or role, with **B** on the days someone is already on a team booking. In the
  booking editor each crew member shows their days for the booking's dates, and adding someone who is not free asks
  first (**Save anyway**). A freelancer marks their own days only if you put them in the team's chat (which holds the key
  the days are sealed with); otherwise you mark them for them. Days more than 60 days past are dropped when next saved.
  Like projects, it appears once every device in the team runs a Vdex that reads it (privacy notice: availability).
- **Approvals** (Team page → Approvals → **What needs approval…**, admins). Tick what needs approval: a booking moving to
  Confirmed, time off, a booking whose costs are above an amount you type (only devices with Money know the amount, and
  only they ask about it; a member without Money who moves such a booking is not stopped, and it then shows on the
  Approvals card of whoever holds Money as set without approval). Choose who approves: any admin, or the department's lead (set each department's lead there).
  Equipment marked "needs approval" is not built yet. When someone asks, approvers see a count on the Approvals card and
  a notice on their device (no email); **Approve** or **Decline** with a note. Until it is approved the booking stays
  at its stage before and shows **Waiting for approval**. Moving a booking to Archived (or Cancelled) never needs
  approval, from anywhere, once every device in the team runs this Vdex (until then archiving asks too, as an older
  Vdex would let an archived booking out past Confirmed); but a booking archived before it was approved needs approval
  to come back to Confirmed or later; time off counts as busy only once approved. The person who
  asked can **Withdraw**. Each step is signed by the device that took it and kept as the request's **History**. Nobody
  approves their own request, unless they are the only admin (it says so). While anything needs approval, a device on
  an older Vdex changes nothing in the team: the team's server turns its changes away, and that device lists each under
  **Not saved** ("This Vdex is out of date for teams…"), kept there, until it is updated and **Try again** is tapped (a booking it moved to Confirmed is then sent at its
  stage before, to be asked for). It
  can still read the team and chat, and leave it. Turning everything off again (untick all and Save) lets older devices
  write again. A Vdex from before this rule is not stopped by it, so a booking such a device set to Confirmed still
  shows on every newer device's Approvals card (**Keep it** or **Put it back**) (privacy notice: approvals).
- **Team Budget: claims, the wish list and the managers' cards** (track tb2; design §15.17). These are written only once
  every admin's and member's device runs this Vdex (reads 7); until then each card says why, and What needs approval…
  shows no Team Budget boxes: saving it then leaves the Team Budget approvals as they were (also if the last device
  updates while it is open). Once any Team Budget
  approval is ticked, a device on a Vdex from before Team Budget changes nothing in the team until it is updated
  (Not saved, as above), since it would otherwise drop those approvals when it saved the rule.
  - **Expense claims** (Team page → Expense claims → **Claim an expense**): a member, or a freelancer in the team's chat,
    claims back what they paid, with up to 3 receipt photos made smaller on their phone. Only they and those with Money
    read what and how much. Approval is optional (What needs approval… → Expense claims) and is decided only by someone
    with Money; a claim made once approval is needed is not paid back without it (if its request did not go through, it
    shows **Needs approval** and its claimant opens it and taps **Ask for approval**). Those with Money see **To pay back**, by person; an admin marks a person's claims paid. A freelancer
    outside the team's chat cannot claim: an admin adds it for them.
  - **Gear wish list** (Team page, with Equipment): anyone with Equipment adds what to buy and why; those with Money add
    its price, what is set aside and a day's hire, and see **Rent or buy** (what hiring one cost over the last year
    against the price) and **Due to be replaced** (items older than 5 years, or marked retired). Buying may need
    approval (Buying gear from the wish list). **Bought it** puts the item into Equipment with its cost (under Money).
  - **The managers' cards** (Team Budget section, devices with Money): This week (new costs, shoots over budget, tax to
    set aside with the team's buffer: a planning estimate, not tax advice), Shoots near or over budget (the forecast cost against the budget with
    its contingency, as the Budget section shows them; with approval of an overspend where it
    is ticked: it asks once, by itself, from the device whose change took the shoot over; an approval covers the forecast
    of the shoot's budget lines, so crew booked without a line of their own does not undo it), Department budgets (an admin
    sets them; the department's lead with Money approves where it is ticked), Owed back, and **Make a quote…** from a
    shoot's budget with a markup and a deposit asked for. A quote uses the client's real tax rate: the team's buffer is
    never added to a client's bill, and is in the team's currency: a shoot budgeted in another currency needs its exchange
    rate in Finance settings first. A shoot's figures show in its own currency, and amounts with no exchange rate are kept
    apart rather than added in. Alerts at 80% and over appear only on admins' and leads' own devices, whether or not Team Budget is open: no email.
  (Privacy notice: claims, gear-wishes, tb-managers.)
- **Each shoot day's chat** (track B5b; design §15.19). A booking over more than one day (and each booking of a project)
  has, under its Chat button and on its call sheet, **Each day's chat**: a button for each day ("Chat for Day 2, Tue 12
  Jan") with its unread count, opening a chat with that day's call time, place and weather pinned at the top (read from
  the booking on the device). The admin and members with Bookings and Crew choose **Who is on each day…**; a day that
  names nobody has the booking's whole crew. A freelancer sees and writes only the chats of their days (their Shared
  with you card lists them); a guest reads every day's. Taking a freelancer off a day changes the Bookings key, as
  taking a booking away does. Moving the shoot keeps each day's chat with its day; a day taken off the booking keeps
  its chat to read, and it goes into the booking's archive copy (`days/` in the zip) when the booking is archived. At
  most 60 day chats a booking. Older Vdex shows none of them and is not disturbed by them; an admin's device on an
  older Vdex cannot archive a booking that has day chats (the server refuses it, so nothing is deleted that its copy
  lacks): archive from an updated Vdex. A day's chat that could not all be copied (for example messages the keeping
  rule removed) is offered under **Archive without them**, as the booking's own chat is. Freelancers' and guests'
  email summaries count their days' chats. (Privacy notice: t-dayshares, unit-days.)
- **Deadlines fall at noon UTC on the day after the date an email names**, so nobody anywhere loses a day.
- **A team started after its free trial was used, and never paid for, is deleted after 14 days**, with one email 3
  days before. The six months of read-only are for teams that were really used.
- **30 team emails a day is small for a public launch.** Enough for the beta. Codes and invitations stop for the day
  when their share is used (people already signed in are not affected, and an invitation still works without its
  email). Consider Resend's paid plan at the launch.
- **A lost device should be removed from the team at once** (Team → My devices → Remove). A short PIN does not protect
  a copied phone for long.
- **Losing every admin device and the recovery key** loses admin rights and every page only the admin had, for good.
- **Behind a web proxy, the desktop app has no live connection to a team.** Its requests follow the computer's proxy
  settings, but the live connection cannot (`desktop/main.js`), so behind a proxy the app asks the server at intervals
  instead: chat and changes arrive within a minute rather than at once.
- **Extra seats count up to 200** a team. Add seats is refused once a team has them, and a purchase that would take
  it past 200 (the buyer chooses the quantity at Stripe) is cancelled at once and put on the owed list (`seats-max`):
  you refund it by hand. Set the seats link's maximum quantity to 200 too (stage B step 5.1), so fewer get that far.
- **Favourites** (the menu ☰ → **Favourites**): each person's own bar of shortcuts, on every page (`js/favs.js`). In a
  team it can hold the team's pages, new things and single sections of the Team page and of Settings, only those the
  person may see. The list is the same on all of an admin's or a member's devices (`js/org/favs-sync.js`), and only that
  person can read it: not teammates, not admins, not the server. So nobody can bring it back for someone who loses their
  only device, and a new device has it once one of the person's others has opened the team again. A freelancer's or
  guest's stays on their device. A teammate's device can tell that somebody keeps a list, when it was last changed and
  for how many devices, but not what is in it. In their own Vdex the list goes with their own data. Leaving the team
  takes the team's list off the device.
- **Names.** Starting a team asks for **Your name** (it may be left empty: the team then sees the address). An admin
  changes anyone's name, their own too, under Team → People → Members → the person → **Change name**; a member asks an
  admin. Every screen shows the new name once each device has synced. Files already saved, and an @mention already typed
  in a chat, keep the old one. Whoever started a team before this is offered **Add your name** at the top of the Team
  page, until they add it or press **Not now**.
  A freelancer's calendar feed finds their bookings by their name (a member's too, where their crew card has neither
  their address nor a link to them), so keep the name the same as on the crew card: the sheet says so there.
