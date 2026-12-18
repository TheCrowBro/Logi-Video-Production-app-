# Notes for Claude Code sessions on this repository

## Other sessions work here too

The owner runs several Claude sessions. Some work on this repository, each on its own branch, and some publish to the same
places: vdex.crowmade.app, the shared site crowmade.app, and download.crowmade.app. A session sees another's work only if it
looks, so before changing or publishing anything:

1. **Look at every branch, not only yours.** `git fetch origin`, then `git branch -r --sort=-committerdate`, and for the files
   you will touch, `git log origin/<branch> --since="2 weeks ago" --stat -- <paths>` on each recently updated branch. Bring in
   what touches your files (merge it, or check those files out from it) and say so in your commit message.
2. **Look at the other sessions.** Where the `list_sessions` tool is available, it lists the owner's sessions with a summary of
   what each did last; read one with `list_events` when its summary mentions the files or the site you are about to change. A
   session that is still running can be asked with `send_message`.
3. **Publish only committed and pushed work**, so the next session can fetch exactly what is live. vdex.crowmade.app publishes
   itself from `main`, which follows `claude/videographer-gear-app-xlg8eb` once the tests pass (`.github/workflows/pages.yml`):
   base your work on that branch, and merge it again just before you push.
4. **crowmade.app** (the home page and the Vdex and Valheim Easy Server pages, in `crowmade/`) is published only with
   `tools/deploy-crowmade.sh`. It refuses uncommitted or unpushed work, a deploy that would remove a live page, and one that
   would undo what another session published since this branch last did (`tools/crowmade-published.json` records what went
   live: commit and push it after publishing). If it refuses, bring that work in; never get round it. Little Journee's pages
   (`/journee/`) are a Worker of their own, published from the Children-Schedule-App repository.

## crowmade.app (the shared website)

Before making any change to crowmade.app, including building or publishing `crowmade/` with `tools/deploy-crowmade.sh`, first check
what the owner's other sessions have changed in the content the site describes, and confirm the site matches it:

1. **Read the other sessions.** List the owner's Claude sessions and read the latest results of each one working on an app the site
   covers: Vdex (this repository), Little Journee (Children-Schedule-App, once Little Log), Tourbook (TheCrowBro/Gdex) and
   Valheim Easy Server (Valheim-Easy-Server-), plus any new app.
2. **Read the repositories.** Fetch each app's latest default branch and compare its README, store texts, screenshots, prices, names
   and addresses with what the site says.
3. **Read the live site** (https://crowmade.app and https://crowmade.pages.dev) and the Cloudflare account (Pages projects, Workers
   and their deployments), in case another session published something since.
4. **Update the site to match, then tell the owner what changed.** The owner (6 December 2026): "Please always update the site." When an
   app changes, update and publish crowmade.app without waiting for a go-ahead, and report afterwards (each session's changes and how the
   site changed). If something can't be confirmed (a session is mid-change, or a repository can't be read), say so instead of guessing.

**Design:** the owner gave the "Cloudflare Website Maintenance" session (session_013RbmKx6XL267rrFPgHBgAf) the final say on
crowmade.app's design: the look, layout and structure of the home page and every app's page. Other sessions keep
their app's facts on those pages right (prices, features, links, screenshots), and should ask that session (`send_message`) before
changing the design.

**Every app gets a card.** The owner wants every app they make on crowmade.app: a card on the home page (with its status:
available, early access, coming soon), a page of its own at crowmade.app/<app>/, a place in the menu and a footer column with its
privacy policy and terms (`NAV` and the footer in `tools/build-crowmade.mjs`). Today that is Little Journee, Vdex, Tourbook
(TheCrowBro/Gdex, at tourbook.crowmade.app), Budgie Budget (once Family Budget; TheCrowBro/BudgetApp, at budgie.crowmade.app, page /budget/, /budgie/ forwards there)
and Easy Game Server (once Valheim Easy Server, page /game-server/). When a session starts a new app, the site gets its card
as soon as the app has an address people can open. Keep each page to what is true and live now: say "coming soon" for what isn't.

**Visitor stats: sites yes, apps no.** The owner (13 December 2026): "We should have visitor stats for site use not for any data
in apps." Cloudflare Web Analytics is injected automatically across the crowmade.app zone (and laurenceofcinema.com): keep it on the
website pages, and keep it off every app (vdex., tourbook., budgie.crowmade.app and any new one). An app's Worker keeps it off by
sending `Cache-Control: no-cache, no-transform` on its HTML (Cloudflare never injects into no-transform responses); the API token
cannot change the zone's analytics rules. The one exception, the owner's own choice (17 December 2026, "Keep as is now", in the Little Journee session): Little
Journee's website pages (/journee/, its privacy policy and terms) stay without visitor stats until the owner says otherwise there.

Who publishes what on crowmade.app:

- The home page, `/vdex/` and `/valheim/`: this repository, `crowmade/`, published only by `tools/deploy-crowmade.sh` (point 4
  above) to the Cloudflare Pages project `crowmade`.
- `/tourbook/` is this repository's page about Tourbook; the app itself is tourbook.crowmade.app, its own Worker, published from
  TheCrowBro/Gdex with the owner's go-ahead.
- `/journee/` (and the old `/littlelog/` addresses): Little Journee's own Worker, published from the Children-Schedule-App repository.
  Never publish Little Journee's pages from here.
- Vdex itself: https://vdex.crowmade.app, a Worker of its own, published from this repository's main branch by CI (point 3 above).

## Telling the sessions that build their own sites

The owner (5 December 2026): whenever an app changes in a way that may show on a site another session builds (a new feature,
a removed one, a renamed tool or button, a new version, new screenshots, a price, a name, a link or a download), the "Cloudflare
Website Maintenance" session tells that session with `send_message`: what changed, checked against the live app, and which
parts of its site it may touch (text, screenshots, links). Today that is the "Videography Website" session
(session_016kxM2zx2mu2wzDUdkGRDkk), whose laurenceofcinema.com/vdex presents Vdex and whose /apps page (from 10 December 2026) presents
every app with its name, status, one-line description, platforms, address and crowmade.app icon: tell it about status changes and
new apps too, as soon as an app has an address people can open. Add any other session that starts showing
the owner's apps on a site of its own. Tell it even when the change seems small; it decides its own content.

## laurenceofcinema.com (the owner's videography website)

Who decides what (the owner, 4 December 2026): the "Videography Website" session (session_016kxM2zx2mu2wzDUdkGRDkk) decides
laurenceofcinema.com's design and content. The "Cloudflare Website Maintenance" session publishes it and reviews it: that session
commits and pushes to `main`, messages this one with what changed, and this one runs `tools/deploy.sh` and checks the live site.
This is the one exception: the "Cloudflare Website Maintenance" session has the final say on the design of all the owner's other
websites (crowmade.app and every app page on it, and any new site).

- Source: TheCrowBro/laurenceofcinema-site (`main` is what is live); its CLAUDE.md and README.md are the rules. Hosting: the
  Cloudflare Pages project `laurenceofcinema` and the mail Worker `laurenceofcinema-mail`. Domains: laurenceofcinema.com (www and
  lawrenceofcinema.com redirect there).
- Publish with its `tools/deploy.sh` after committing; check with `node scripts/check-site.cjs https://laurenceofcinema.com <folder>`
  (every check should pass; it never sends a real email).
- The owner's rules there: Workday content only on the hidden /portfolio (the build fails otherwise); prices only on Weddings;
  no test inquiries to the owner's inbox without asking; US spelling.
- **Its Vdex page (laurenceofcinema.com/vdex).** The owner (4 December 2026): whenever Vdex or this site changes, review that page
  against Vdex as it is live (vdex.crowmade.app, its README, cloud-config.js, the terms) and suggest the changes it needs. Suggest
  them to the owner (and, once they agree, to the Videography Website session, whose page it is); don't edit it from here. The facts
  live in the Vdex page's sections and `vdexFaq` in `src/App.tsx`; `vdex.play` in `OFF_BY_DEFAULT` hides the Google Play link.
  Pending suggestion, held by the owner (18 December 2026: "Ask again the next time Vdex pushes a big update"): its privacy section
  says "Vdex's own server only checks licenses"; since 17 December the licence server also sends owner-requested emails (gift
  and resent codes), so suggest "only handles licenses". Ask the owner once, with the next major Vdex release, then remove this note.
- Cloudflare's edge keeps PDFs for 4 hours: after changing the collections PDF, bump the date on `COLLECTIONS_PDF` in `src/App.tsx`.
- Include it in every site review, and publish what the Videography Website session pushes once it says so: read the Videography Website session, fetch the repository, read the live site and its
  Cloudflare deployments, and tell the owner what changed before editing or publishing.
