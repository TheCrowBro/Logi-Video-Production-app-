# Putting Vdex on vdex.crowmade.app (Cloudflare)

Vdex's address is **https://vdex.crowmade.app**. crowmade.app already runs through your Cloudflare account, so the website is hosted there too: it is free, Cloudflare allows commercial use, and it works while the code on GitHub is private. GitHub publishes each new version to it by itself, and on the first publish Cloudflare sets up the address (its DNS record and security certificate) on its own.

Everything on the GitHub side is ready. These are the steps only the owner of the Cloudflare account can do, about 10 minutes, on a computer.

## Step 1. Make a key that lets GitHub publish

1. Sign in at https://dash.cloudflare.com with the account that holds crowmade.app.
2. Top right, your profile icon → **My Profile** → **API Tokens** → **Create Token**. (Newer layouts: **Manage account** → **Account API tokens** → **Create Token**.)
3. Next to **Edit Cloudflare Workers**, press **Use template**.
4. Under **Account Resources** choose your account. Under **Zone Resources** choose **Specific zone** → **crowmade.app**.
5. **Continue to summary** → **Create Token**, and copy the token straight away: Cloudflare shows it only once.

## Step 2. Copy your account ID

Open **Workers & Pages** (left menu). On the right, under **Account Details**, press the copy button next to **Account ID**. (Or press Ctrl+K, or Cmd+K on a Mac, type `Copy account ID` and pick it.)

## Step 3. Give both to GitHub

1. Open https://github.com/TheCrowBro/Logi-Video-Production-app-/settings/secrets/actions
2. Under **Repository secrets**, press **New repository secret** twice:
   - Name `CLOUDFLARE_API_TOKEN`, secret: the token from step 1.
   - Name `CLOUDFLARE_ACCOUNT_ID`, secret: the account ID from step 2.

Use repository secrets, not environment secrets.

## Step 4. Publish

Tell me, or do it yourself: open https://github.com/TheCrowBro/Logi-Video-Production-app-/actions/workflows/pages.yml, press **Run workflow**, keep **main**, and press the green **Run workflow**. A few minutes after the **cloudflare** part turns green, https://vdex.crowmade.app opens Vdex, and https://crowmade.app is unchanged.

If the publish fails with a message about permissions or the domain: in Cloudflare open **Workers & Pages** → the Worker **vdex** (not the Pages project called crowmade) → **Settings** → **Domains & Routes** → **Add** → **Custom Domain**, type `vdex.crowmade.app` and press **Add Custom Domain**. Don't add a DNS record by hand.

## Before the Google Play launch

- **Bot Fight Mode** (Cloudflare → crowmade.app → **Security** → **Settings**) can challenge Google's check of the Android app. If it is on, turn it off.
- Check https://vdex.crowmade.app/.well-known/assetlinks.json shows a short text file naming `app.crowmade.vdex`.

## What it costs

Nothing on Cloudflare while Vdex for Organisations is off: static websites are free with no traffic limit. Teams need **Workers Paid** (5 US dollars a month) from the owner's own beta onwards (`docs/organisations.md`, stage B). With the repository private, GitHub's free plan includes a monthly allowance of build time; each change is tested once to make it last. If builds ever stop for lack of minutes, add a payment method on GitHub or wait for the next month.

## How it works (for the maintainer)

- `.github/workflows/pages.yml` ("Publish the website"): a push to the working branch runs the browser tests; `mirror` moves `main` to the tested commit and starts the workflow on `main`, where `cloudflare-ready` checks the secrets and `cloudflare` runs `npm ci` in `cloudflare/` (its esbuild checks the files stripped of comments), `tools/stamp-build.mjs`, `tools/stage-site.mjs cloudflare/site --cloudflare --no-comments`, then `wrangler deploy` (Wrangler pinned in `cloudflare/package-lock.json`, through `cloudflare/wrangler-action` pinned by commit), and checks the live site (including that `/licence/activate` is answered by the script).
- `tools/stage-site.mjs` copies only the website's files (the pages in `tools/site-files.mjs`, `styles.css`, the manifest, `sw.js`, `js/`, `vendor/`, `icons/`, `.well-known/`) and writes `_headers` (each page's Content-Security-Policy from its own meta tag plus `frame-ancestors 'none'`, no-cache for pages, `sw.js` and the manifest, the right content types) and `_redirects` (`/` serves `index.html`).
- `cloudflare/wrangler.jsonc`: a Worker that serves the static files (`html_handling: "none"`), the Custom Domain `vdex.crowmade.app` as its only route, no workers.dev or preview addresses. Its script, `cloudflare/worker.mjs`, runs only for `/buy`, `/licence/…`, `/google/token`, `/ical` and the organisation routes (`assets.run_worker_first`): selling and activating desktop licences, with the `LICENCES` KV namespace that Wrangler creates on the first publish and secrets set in the dashboard (`keep_vars` keeps them), and `/google/token` (`cloudflare/google-token.mjs`), which keeps Google Drive signed in: it turns Google's one-time sign-in code, or the renewal key a device keeps, into an hour's access, with the client secret of Vdex's Google client held as the Worker secret `GOOGLE_CLIENT_SECRET` (set in the dashboard, never in the repository: `docs/turn-on-sign-in.md`, Google step 8). It answers Vdex's own pages only (`https://vdex.crowmade.app`, and `http://localhost:47831` for the desktop app, with CORS for that origin alone), keeps and logs nothing, and without the secret answers `{ "error": "off" }`, so Vdex signs in to Google an hour at a time as before. Setting up the shop is in `docs/selling-desktop.md`. `/ical` (`cloudflare/ical.mjs`) reads an outside calendar's secret .ics link, sent in a POST body from Vdex's own pages only, from an allowlist of calendar services (Google, Microsoft, iCloud, Yahoo, Fastmail, Proton), and hands it straight back with `Cache-Control: no-store`, logging nothing (keep Workers Logs/Traces off for it: a trace would record the link).
- **Vdex for Organisations** (`cloudflare/org/`; the owner's steps are in `docs/organisations.md`, the design in `docs/organisations-design.md` §10). The same Worker also answers `/org` and `/org/…`. While the variable `ORG` is unset, `/org/status` says `off`, everything else answers `503`, and nothing is kept. What `wrangler.jsonc` adds for it:
  - **Bindings**: three Durable Objects on SQLite, `TEAM` (class `Team`, one for each team), `MAILBOX` (class `Mailbox`, one for each scrambled email address) and `METER` (class `Meter`, one for the whole service: the day's emails, trials, the owner's list); and the R2 bucket `ORG_FILES`.
  - **The migration** `org-1` creates the three classes. Its tag and the three class names are never renamed or removed: that would destroy every team.
  - **The bucket** `vdex-org-files`, in the EU jurisdiction (`"jurisdiction": "eu"`). It is made by hand in the dashboard (R2 → Create bucket → Specify jurisdiction → European Union) **before** the first publish that carries the binding, or that publish fails. The token of step 1 may need **Workers R2 Storage: Edit** added.
  - **Logs**: `observability` is on with `head_sampling_rate` 1. The dashboard shows the month's volume under the Worker's **Observability**; Workers Paid includes 50 GB a month, so lower the rate when a month passes 25 GB.
  - **Variables and secrets** are set in the dashboard (the Worker **vdex** → **Settings** → **Variables and Secrets**), never in this file, and `keep_vars` keeps them. Variables: `ORG`, `ORG_APPS`, `ORG_PLACE`, `ORG_BETA_EMAILS`, `ORG_PLAN`, `ORG_EMAILS_PER_DAY`, `ORG_TRIALS_MAX`, `ORG_TRIALS_PER_30_DAYS`, `ORG_TRIALS_PER_REQUESTER`, `ORG_MAIL_FROM`, `ORG_BUY_URL`, `ORG_SEATS_URL`, `ORG_PAYMENT_LINKS`. Secrets: `ORG_SECRET`, `ORG_TOKEN_SECRET` (and `ORG_TOKEN_SECRET_OLD`, only while changing it), `ORG_STRIPE_SECRET_KEY`, `ORG_STRIPE_WEBHOOK_SECRET`, and `RESEND_API_KEY` (shared with licences). `docs/organisations.md` says what each does. `ORG_PLACE` is set once, before `ORG`, and never changed: it decides where every team is looked for.
- The old address (thecrowbro.github.io/Logi-Video-Production-app-/) is shut down for good: it stopped when the repository went private, and it was only ever used by testers, so nothing is carried across from it. vdex.crowmade.app is the only address.
