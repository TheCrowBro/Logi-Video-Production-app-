# Selling Vdex

Vdex is ready to sell: a **30-day free trial**, then **20 US dollars once** (plus the tax where the buyer lives) for up to **3 devices**, bought through Stripe, plus **free codes you make yourself**. The licence covers the desktop app for Windows, Mac and Linux (each computer takes one of the 3 places), the Android app from Google Play (each phone takes a place too), and the website, where people sign in with the email address they bought with. This guide is everything only the owner can do. Do the parts in order; each says roughly how long it takes.

## What happens until you finish

Nothing changes for anyone yet. The app checks codes with licence keys that are built into it, and there are none until part 1 is done, so until then the desktop app works fully for everyone, as now. **Every computer that runs Vdex before then keeps it free for good**, which is how existing desktop users get their free licence. People only see a trial once you have sent me your public keys (part 1) and a new version has gone out.

## How it works, in short

- **Buying:** the **Buy** buttons (in the app and on the download page) open `vdex.crowmade.app/buy`, which goes to your Stripe payment page. After paying, Stripe sends the buyer to a thank-you page that shows their code, and the code is emailed to them too.
- **The code** is a long line starting `VDEX-` with the buyer's name and email inside, signed so it can't be made up or changed.
- **3 computers:** the first time a code is used on a computer, the app activates it at vdex.crowmade.app, which keeps a list of the computers on each code (a random number for that install and "Mac", "Windows" or "Linux"; nothing about the person or the hardware). A fourth computer is offered to move the code from one of the others, up to 3 times a month. A copy of an installation made by copying its files to another computer counts as another computer from its next check (a copy that is kept from ever reaching the licence server is not noticed: it goes on working for as long as its files are copied again, at least once every 90 days, from a computer that checks). The app checks about once a week, and needs the internet at least once every 90 days.
- **A code entered with no internet:** it is kept, and Vdex can be edited on that computer for 14 days while it waits to be activated. That happens once for each code on a computer: Vdex remembers when the wait began, also after **Remove the code**, so entering the code again starts no new 14 days. While a code waits it is not yet a licence for cloud storage, backup files or spreadsheets: those start when the computer has been added to the code's list online.
- **Refunds:** refund in Stripe as usual. The code is cancelled automatically, and the app becomes read-only on its computers within about a week.
- **Payment disputes (chargebacks):** a dispute cancels the code as a refund does. If the dispute is closed in your favour, Stripe tells the shop and the code works again by itself; a code you refunded or cancelled yourself in the meantime stays cancelled.
- **Free codes:** you make them on your own computer, in Vdex Buyers (part 11), which has the licence server email them from Vdex's licence address; or with the licence generator page, and email them yourself.
- **After the trial, without a code:** the app is read-only. Everything opens and prints; nothing can be changed.
- **From the start, without a licence (trial included):** cloud storage, backup files and spreadsheet (CSV) files are locked: pressing them explains and offers a licence. A storage someone linked before is paused (nothing read or written) and starts syncing again by itself once they have a licence. A desktop code that is still waiting to be activated online counts as no licence here. PDFs, printing and client and crew links always work. Desktop installs that ran before selling started, and licences switched off, are not affected.
- **The website and the Android app** (once you switch them on in part 9): a 30-day trial in each browser, then read-only until the person presses **Sign in** and types the 6-digit code Vdex emails to their licence's address.

## What it costs

| | Cost |
|---|---|
| Stripe with Managed Payments (Link is the seller, and handles sales tax and VAT) | about 1.58 USD of each 20 USD US card sale (2.9% + 30¢ + 3.5%), about 1.88 USD on a non-US card. No monthly fee. |
| Resend (emails the codes) | free up to 3,000 emails a month (100 a day) |
| Cloudflare (the shop, the activation list and the downloads) | free within the allowances (100,000 shop requests a day, 10 GB of downloads storage) |
| Apple Developer Program (signs the Mac app) | 99 USD a year |
| Azure Artifact Signing (signs the Windows app) | 9.99 USD a month |

Signing both is about 219 USD a year, so roughly 12 sales a year pay for it.

---

## Part 1. Make your licence keys (15 minutes, on your own computer)

1. Get the file **licence-generator.html** (I send it to you; it is also in the repository at `tools/licence-generator.html`). Save it on your computer and double-click it: it opens in your web browser, works with no internet, and sends nothing anywhere while making keys and codes.
2. Under **First time only: make your keys**, type a passphrase of 12 or more characters twice and press **Make my keys**. Use a passphrase you will not forget, and keep it in your password manager: without it the key files are useless, to you as well.
3. Three files land in your Downloads:
   - `vdex-licence-key-1.json`: your key, for making free codes.
   - `vdex-licence-key-2-shop.json`: the shop's key (Cloudflare uses it; you need the file only if you ever have to set the shop up again).
   - `vdex-licence-key-9-spare.json`: a spare that replaces your key if it is ever lost or leaked.

   Copy all three to two safe places, for example a USB stick and your password manager or cloud drive. Keep the spare apart from the others.
4. The page then shows three boxes:
   - **Public keys**: copy the whole line and send it to me. It is not secret. I build it into the app, and from that version on, new installs get the trial.
   - **The shop key**: you paste this into Cloudflare in part 2. **Never email it or share it.**
   - **Paper backups**: write both down on paper and keep them like cash. Anyone holding one can make codes.

## Part 2. Give the shop its key (5 minutes)

1. Sign in at https://dash.cloudflare.com → **Workers & Pages** → the Worker **vdex** → **Settings** → **Variables and Secrets** → **Add**.
2. Type: **Secret**. Variable name: `LICENCE_SHOP_KEY`. Value: the shop key from part 1, step 4. Press **Deploy** (or **Save**).

Every setting in this guide that goes into Cloudflare goes in the same place, as a **Secret**. Publishing a new version of the website keeps them.

## Part 3. Stripe (about 40 minutes, plus Stripe's checks)

1. **Account.** Sign up at https://dashboard.stripe.com/register (skip if you have one). Under **Settings → Business**, fill in: United States; Individual / Sole proprietor; your legal name, date of birth, SSN, home address and phone; industry Software; website `https://vdex.crowmade.app`; product description "One-time licence for the Vdex desktop app (downloadable software)"; statement descriptor **VDEX APP** (it must be 5 to 22 characters); and your bank account for payouts.
2. **Support email.** **Settings → Business details**: set a customer support email you read. Stripe sends buyers' questions there and may refund a buyer itself if nobody answers within 48 hours. Where Stripe lets you choose how buyers' refund requests are handled, choose **Email me for approval**, so a refund waits for your answer (for those 48 hours).
3. **Managed Payments.** Open https://dashboard.stripe.com/settings/managed-payments, switch it on and accept its terms. Stripe checks you are eligible (the US is supported). This makes Link, Stripe's checkout, the seller of record, so it works out, collects and pays sales tax and VAT for you, including California's new tax on downloaded software from 1 January 2027. If Stripe refuses, tell me: there are other ways.
4. **Checkout links.** **Settings → Checkout**: add the terms (`https://vdex.crowmade.app/terms.html`) and privacy policy (`https://vdex.crowmade.app/privacy.html`).
5. **Product.** **Product catalog → Create product**: name "Vdex licence", description "One-off licence to use Vdex, for one person, on up to 3 devices", product tax code **Downloadable Software - business use**, price **One-off, 20.00 USD**, with **Include tax in price** set to **No**: the checkout adds the tax where the buyer lives (VAT, GST or sales tax, worked out on the 20 USD). UK, EU and Australian law ask that consumers see the whole price before they buy, so Vdex shows it there: the download page lists the total with tax for the UK, Australia and each EU country, and the Buy button in Vdex shows the buyer's own (24.00 USD with VAT in the UK, for example). **Add product**. If you made the product before Vdex 1.4.0, it is still called "Vdex desktop licence", for "up to 3 computers": open it, press **Edit product**, change the name and description to these, and save. The price and the payment link stay as they are.
6. **Payment link** (on the website, not the Stripe phone app). **Payment Links → New**, choose the product, quantity 1. Check **Enable Managed Payments** is ticked (it can't be changed later). In **After the payment**, choose to redirect customers to your website, with this address, exactly as written, braces included:

   `https://vdex.crowmade.app/licence/thanks?session_id={CHECKOUT_SESSION_ID}`

   Under **Advanced options → Add custom text → Near the Pay button**, paste: `You are buying a licence to use Vdex, not ownership of a copy. It can be cancelled in the cases the terms describe: vdex.crowmade.app/terms.html` (California's law on digital goods asks for this before anyone pays; the app's Buy buttons say it too). If the link already exists, edit it to add the text.

   Optionally tick **Allow promotion codes**. **Create link**.

   **Tax rates, currencies and changing the price.** The totals with tax come from `js/tax.js` (the standard rates as at November 2026); if a country changes its rate, ask me to update it, and the download page changes with it. Stripe shows buyers the price in their own currency at its exchange rate, which adds 2 to 4% (they can choose US dollars instead); Vdex says so next to Buy. A Stripe price can't be edited, so to change the price later: in the product, **Add another price**, make a new payment link with it exactly as in this step (Managed Payments ticked, the same address after payment, the same custom text), then in Cloudflare (step 7) set `BUY_URL` to the new link's address and `STRIPE_PAYMENT_LINK` to both IDs, new first, separated by a comma (`plink_new…,plink_old…`), so earlier purchases keep their codes and their sign-ins. Archive the old price so nobody buys it by mistake, and ask me to change the price in Vdex, on the download page and in the terms.
7. In Cloudflare (as in part 2), add two secrets:
   - `BUY_URL`: the link's address, starting `https://buy.stripe.com/`.
   - `STRIPE_PAYMENT_LINK`: the link's ID, starting `plink_`. It is at the end of the address bar when you open the link in the Stripe Dashboard. Only payments through this link get a code.
8. **Restricted key.** https://dashboard.stripe.com/apikeys → **Create restricted key** → start from zero permissions → name "Vdex licence Worker" → **Checkout Sessions: Read**, everything else None → **Create key**. Copy the value starting `rk_` straight away (Stripe never shows it again) and add it in Cloudflare as `STRIPE_SECRET_KEY`.
9. **Webhook.** **Workbench → Webhooks → Create an event destination** → Your account → tick these five events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `charge.dispute.created` and `charge.dispute.closed` → **Webhook endpoint** → address `https://vdex.crowmade.app/licence/stripe-webhook` → **Create**. On its page press **Reveal** under the signing secret and add the value starting `whsec_` in Cloudflare as `STRIPE_WEBHOOK_SECRET`.

   `charge.dispute.closed` is new in Vdex 1.4.0: it is how the shop learns that a dispute ended, so a code the dispute cancelled works again when you win. If your webhook was made before that, open it in **Workbench → Webhooks**, edit its events and add `charge.dispute.closed` (the address and the signing secret stay as they are). Without it nothing breaks: you restore the code by hand (part 8).

Stripe has a test mode ("Sandbox") with its own link, keys and webhook. You can do steps 5 to 9 there first and try a test card, then do them again in live mode and replace the four Cloudflare secrets with the live ones.

## Part 4. Emailing the codes (10 minutes)

1. Sign up at https://resend.com/signup.
2. **Domains → Add domain** → `vdex.crowmade.app` → press **Sign in to Cloudflare** and allow it, so Resend adds its records itself. Wait for **Verified**.
3. **API Keys → Create API key** → name "Vdex licences", permission **Sending access**, domain `vdex.crowmade.app`. Copy the value starting `re_` and add it in Cloudflare as `RESEND_API_KEY`.
4. Add `REPLY_TO` in Cloudflare: the email address where buyers' replies should go (your support address). The emails come from `Vdex <licences@vdex.crowmade.app>`; to change that, add `MAIL_FROM` too.

Without Resend the shop still works: buyers see their code on the thank-you page, which tells them to keep a copy.

## Part 5. The download address (15 minutes)

The installers are too big for the website, so they go in Cloudflare's file storage, R2, at `https://download.crowmade.app/vdex/`.

1. https://dash.cloudflare.com → **Storage & databases → R2** → complete the sign-up for R2 (it asks for a payment method; the free allowance still applies). Add a billing notification while you are there.
2. **Create bucket** → name `vdex-downloads`, location Automatic, storage class Standard → **Create bucket**.
3. In the bucket: **Settings → Custom Domains → Add** → `download.crowmade.app` → **Continue** → **Connect Domain**. Wait until it says **Active**. Leave the r2.dev address off.
4. The key GitHub already uses for the website can upload here too. To check: profile icon → **My Profile → API Tokens** → the token you made for GitHub → **Edit**, and look for a row "Account · Workers R2 Storage · Edit". If it is missing: **+ Add more** → Account → Workers R2 Storage → Edit → **Update token**. Nothing changes in GitHub.

## Part 6. Signing the apps (about 1½ hours over a few days)

Without signing, Windows shows "Windows protected your PC" and a Mac needs a trip to System Settings before Vdex opens, and an unsigned Mac app can't update itself. Buyers can still get past both (the download page explains how), but expect support emails. If you can do only one, do the Mac first.

**Mac (Apple Developer Program, 99 USD a year)**

1. https://developer.apple.com/programs/enroll → enroll as an Individual / Sole Proprietor with an Apple Account that has two-factor authentication and your legal name. Your legal name is shown as the developer.
2. **Certificates, IDs & Profiles → Certificates → +** → **Developer ID Application** → upload a certificate signing request (made on a Mac in Keychain Access → Certificate Assistant → Request a Certificate From a Certificate Authority; or ask me and I make one) → download the certificate. Export it with its private key from Keychain Access as a `.p12` file with a password, then turn it into text: on a Mac, `base64 -i cert.p12 | pbcopy`.
3. https://account.apple.com → **Sign-In and Security → App-Specific Passwords** → generate one named "Vdex notarize". Your Team ID is under **Membership details** on developer.apple.com.
4. In GitHub (https://github.com/TheCrowBro/Logi-Video-Production-app-/settings/secrets/actions → **New repository secret**), add `MAC_CERT_P12` (the base64 text), `MAC_CERT_PASSWORD`, `APPLE_ID` (your Apple Account email), `APPLE_APP_PASSWORD` and `APPLE_TEAM_ID`.

**Windows (Azure Artifact Signing, 9.99 USD a month)**

1. https://portal.azure.com → create a **Pay-As-You-Go** subscription with a card (free and trial subscriptions are refused). Your billing account must be an Individual one with your legal name and address exactly as on your driving licence or passport.
2. **Subscriptions → your subscription → Resource providers → Microsoft.CodeSigning → Register**. Then search **Artifact Signing Accounts → Create**: resource group `vdex-signing`, account name e.g. `vdexsigning`, region West US 2, pricing Basic.
3. In that account: **Access control (IAM) → Add role assignment → Artifact Signing Identity Verifier** → yourself. Then **Objects → Identity validations → Individual → New identity → Public**, and finish the ID check on your phone (photo ID and selfie, then the Verified ID in Microsoft Authenticator).
4. **Objects → Certificate profiles → Create → Public Trust** → name `vdexpublic` → your completed validation, street address and postal code unticked. Note the CN exactly as shown: it is your legal name.
5. **Microsoft Entra ID → App registrations → New registration** → `vdex-github-signing` → copy the Application (client) ID and Directory (tenant) ID → **Certificates & secrets → New client secret** (24 months) → copy its value. Back in the signing account: **Access control (IAM) → Add role assignment → Artifact Signing Certificate Profile Signer** → `vdex-github-signing`.
6. In GitHub, add the secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET`, and on the **Variables** tab the variables `AZURE_SIGNING_ENDPOINT` = `https://wus2.codesigning.azure.net`, `AZURE_SIGNING_ACCOUNT` = `vdexsigning`, `AZURE_SIGNING_PROFILE` = `vdexpublic` and `AZURE_SIGNING_PUBLISHER` = the CN.
7. Put two reminders in your calendar: renew the client secret after 23 months, and renew the identity check when Microsoft's emails start.

Even signed, a new Windows app shows a milder "not commonly downloaded" prompt naming you, until enough people have installed it.

## Part 7. Release and try it (30 minutes)

1. Tell me you are ready (or, in GitHub: **Actions → Build desktop installers → Run workflow**, tick **Publish**, **Run workflow**). When it is green, `https://download.crowmade.app/vdex/latest.yml` shows the new version and https://vdex.crowmade.app/download.html downloads work.
2. Install Vdex on a computer that has never had it. Settings → General → About & Licence should show the free trial.
3. Buy a licence yourself through **Buy a licence**. Check the thank-you page shows a code, the email arrives, and **Enter licence code** activates it.
4. Refund yourself in Stripe. Within about a week, Vdex says the code was cancelled. To see it at once: **Release this computer**, then **Enter licence code** with the same code, and Vdex says it has been cancelled. Stripe keeps its fee on a refund.
5. Make a free code in the generator page (part 8) and try it on a second computer.

## Part 8. Everyday

Use **Vdex Buyers** (part 11) for all of this: it keeps your list of buyers, and every button below is on a buyer's page in it. The generator page still does each of these and is the fallback (for example on another computer, or before you have set up Vdex Buyers).

**A free licence for someone.** In Vdex Buyers: **Make a licence** → their name and email → **Free** or **Gift** (set an end date if it is for a limited time) → **Make and email**. It makes the code, links it for website sign-in, and the licence server emails it from `licences@vdex.crowmade.app` (replies go to your `REPLY_TO`). If Resend is not set up yet (part 4), it opens your email program with the code and the steps instead. To send a code again, open the person → **Email the code**. At most 3 emails a day go to one address and 20 a day in all (`OWNER_MAILS_PER_DAY` changes the 20).

On the generator page (the fallback): open the generator page → unlock `vdex-licence-key-1.json` with your passphrase → open your ledger (`ledger.csv`, after the first time) → fill in their name and email (leave **Free licence** ticked; set an end date if it is for a limited time) → **Make code** → **Write the email** opens your email program with the code and the steps → **Save ledger**. Keep the ledger with your key files: it is the only list of the free codes you have made.

**Someone lost a computer or phone, or their licence is full.** In the app they can move it themselves 3 times a month. Beyond that: in Vdex Buyers, search for them → **Look up** shows its devices → **Clear its devices**. Or on the generator page → **Look up, clear or cancel a code** → paste their code (or the ref from your ledger; the email they bought with is in Stripe) → **Look up** shows its devices → **Clear its computers** lets them activate afresh.

**Someone can't sign in on the website.** They must use the email address their licence belongs to (for a purchase, the one they paid with). If you made them a free code before part 9, open them in Vdex Buyers (or paste the code in the generator page) and press **Link for website sign-in**.

**A code posted online, or a chargeback.** Chargebacks and refunds cancel the code automatically. To cancel any other code: Vdex Buyers → the person → **Cancel** (or generator page → paste it → **Cancel the code**). **Restore** undoes it.

**A dispute you won.** When Stripe closes a dispute in your favour (or the bank drops an inquiry), it tells the shop, and the code that dispute cancelled works again by itself: a computer picks it up at its next daily check (at once if the person enters the code again), and a browser or phone that learned of the cancellation from Vdex 1.4.0 or later signs in again by itself within a day (on one that learned of it from an earlier version, the person signs in again). To check, look the code up in the generator page: if it still says `CANCELLED (dispute)` (the webhook lacks `charge.dispute.closed`, part 3 step 9, or Stripe did not send it), press **Restore a cancelled code**. A code that says `CANCELLED (refund)` or `CANCELLED (owner)` was cancelled for that reason and is not brought back by a dispute's end.

**Someone asks you to delete what you hold about them.** In Vdex they can do it themselves on a phone or the website (About & Licence → **Delete my licence records**). The desktop app has no such button, and some people write instead (the deletion page, vdex.crowmade.app/delete-account.html, tells them to, and promises it within 30 days). Then:

1. Once, in Cloudflare (as in part 2): add a Secret named `FORGET_SECRET`. Its value is a password you make up for this alone: 20 characters or more, random, from your password manager. Until it is set (or if it is shorter than 20 characters) the operation does not exist on the server.
2. Check the request comes from the email address it is about (reply to it and wait for an answer if in doubt). In the same reply, ask whether a computer still has their licence code: one that does puts itself, and the email address inside the code, back on the server at its next weekly check, so they press **Release this computer** (or **Remove the code**) in Vdex on each computer first.
3. In Vdex Buyers: search for the address → open them → **Delete this person's records** → paste the secret → **Delete**. It does the server's part below and also removes them from your book and from its backup copies (step 5's ledger part is done by it). If the secret is not set up yet, or the server cannot be reached, the book part is still done and Vdex Buyers says the server part was not: do that part on the generator page, as below. Or open the generator page → **4. Delete what the licence server holds about someone** → type their email address and paste the secret → **Delete this address's records**. It does what the button in Vdex does: the address's links to its licences, a sign-in code waiting for it and what the list of devices on those licences says about each device are deleted (each device's place stays held for 90 days by a scrambled tag, so the deletion frees no place), and every sign-in made with the address stops working. The licence is not cancelled. The page says how many licences and devices there were, or that the address had none.
4. If a computer still had the code when you did step 3, do it once more after they have released it.
5. The server is not the only place. Vdex Buyers removes them from your book itself, keeping only a scrambled note so that your next Stripe import does not bring them back. If you still use the old ledger: delete their row from your `ledger.csv` if you gave them a free code (the code in that row carries their name and email address; cancel the code first if it should stop working, because you cannot look it up afterwards), and delete their emails from your mailbox if they ask for that. Their order stays in Stripe, which keeps payment records as the law requires; what can be removed there is for Stripe's support to say.

**Your key is lost.** Unlock the spare (`vdex-licence-key-9-spare.json`) and carry on; tell me, and I make you a new key in the next version. Codes already made keep working. If a key file and its passphrase leaked, tell me straight away.

## Part 9. The website and the Android app (5 minutes, when you are ready)

Until you do this, the website stays free for everyone. Once you do it, every browser (including people who already use the website) gets a 30-day trial from their next visit, and is then read-only until they sign in with a licence. The Android app works the same way, and each phone also takes one of the licence's 3 places.

1. Make sure part 4 (Resend) is done: signing in works by emailing a code. Resend's free plan sends at most 100 emails a day (3,000 a month), shared with purchase emails, so Vdex sends at most 60 sign-in codes a day in all (and at most 4 a day to any one address) and keeps the rest for purchases; when the 60 are used up, sign-in says to try again tomorrow. Once many people use the website, take a paid Resend plan (from about 20 USD a month for 50,000 emails) and add the Cloudflare setting `SIGN_IN_EMAILS_PER_DAY` with a higher number, such as `1000`.
2. Update the Google Play Data safety answers (docs/google-play.md) if the Android app is already listed: signing in collects an email address.
3. In Cloudflare (as in part 2), add a **Text** variable (or a Secret) named `WEB_SIGN_IN` with the value `on`. Within about 6 hours every open copy of Vdex picks it up. To switch it off again, delete it: trials then pause, and carry on where they were if you switch it on again. Switched off, the Worker answers with a note signed with the shop's key (part 2), and only that note switches licences off in a browser, for 3 days at a time: without the key, or in a browser that has had no note from the Worker in the last 3 days, licences are on.
4. Try it: in a private browser window open https://vdex.crowmade.app, Settings → General → About & Licence → **Sign in**, with a licence that is live: for example a free code you made for your own email address in part 7 (the generator links it). A refunded test purchase, or one made in Stripe's test mode, cannot sign in.

Who can sign in: anyone who bought through the shop (with the email they paid with, found in Stripe if needed), anyone you made a free code for with an email address (the generator page links it when you make the code, or press **Link for website sign-in** later), and anyone who has entered their code in the desktop app. Someone with a code can also use **Have a licence code? Use it instead**: the sign-in code then goes to the email address inside it.

The Android app on Google Play should be a **free** download (docs/google-play.md): people pay for the licence on the website. Google Play does not allow a Play app to link to another way to pay, so inside the Android app Vdex shows no price and no Buy button, only **Sign in**.

Cloudflare's free plan allows 1,000 changes a day to the licence storage; each sign-in uses about three, so it is enough for about 300 sign-ins a day. Beyond that, Cloudflare's Workers Paid plan (5 USD a month) raises it to a million.

**Don't** stop the vdex Worker or delete the `vdex-licences` storage in Cloudflare: buyers' apps need it to activate and to keep working. If Vdex ever stops being sold, tell me first, and I publish a version that no longer needs it, as the terms promise.

## Part 10. A sign-in for the stores' reviewers (10 minutes, before each review)

Google's and Apple's reviewers have to see what a licence unlocks, and they cannot read a mailbox of yours to fetch a sign-in code. So one email address of your choosing signs in with a code that does not change, and asking for a sign-in code for that address sends no email. This needs part 9 done: there is no **Sign in** until the website's licence check is on.

1. Choose the **review address**: an address at a domain of your own that nothing else uses. It needs no mailbox, because no sign-in code is ever sent to it, and it may be easy to guess: the code, and the limits on wrong tries below, are what keep it safe. Choose the **review code**: 6 digits from a random number generator, not a date or a pattern. Keep both in your password manager. Neither is written anywhere in Vdex's files, which anyone can read while the repository is public.
2. In Cloudflare (as in part 2), add two Secrets: `REVIEW_EMAIL` (the address) and `REVIEW_CODE` (the 6 digits). With either one missing, or a code that is not exactly 6 digits, there is no review sign-in: the address is then like any other, and would be emailed a code.
3. Give the address a licence, as it needs one like any other: generator page → name "Store review", the review address as the email, **Free licence** ticked, **Computers** 20 (each reviewer's phone takes a place, and the stores test on several), and an end date a few weeks ahead → **Make code**, while online, so it is linked for sign-in. Nobody needs the code itself.
4. Try it in a private browser window: https://vdex.crowmade.app → Settings → General → About & Licence → **Sign in** → the review address → **Email me a code** (no email is sent) → the review code.
5. Give the stores this, with your two values in place of the brackets (the whole text to paste is in docs/google-play.md, "The reviewers' sign-in", and docs/apple-app-store.md, Step 6): "Sign in with `<review address>` and the code `<review code>`. The code does not change and no mailbox is needed."
6. After the review, change `REVIEW_CODE` to new digits, or delete both settings (the sign-in then no longer exists), and let the licence end on its date. Do not leave an old code in place: once the address's licence has ended, the right code is answered with "no licence" and a wrong one with "wrong code", so the code would give itself away to anyone trying. For the next review, set a new code and make a new free licence for the address with a new end date.

Wrong codes are counted, so that the code cannot be found by trying. After 5 wrong tries in a day from one internet connection (one IP address; with IPv6, one network block of addresses), that connection is refused until the next day, the right code included; reviewers anywhere else are not affected. After 20 wrong tries in a day from everyone together, the review address is refused for everyone until the next day. Days change at midnight UTC. The counts are kept in Cloudflare's storage, which takes up to about a minute to reach all of Cloudflare's locations, so tries sent at the same moment from many places can go past the 20 by what arrives in that minute; each connection is still held to about 5. At 20 tries a day, finding a 6-digit code by trying takes about 68 years on average, which is why the code can stay the same during a review. This means someone trying wrong codes from four or more connections (a phone, a VPN and a home connection, say) can shut the review address for everyone until midnight UTC. A reviewer who says the code "stopped working" most likely mistyped it 5 times, or someone tried 20 wrong codes that day: they should try again the next day, when it works again. On a day when Vdex has already sent all its sign-in emails (part 9, step 1), the review address is told to try again tomorrow, like everyone else.

Reviewers also try **Delete my licence records** (Apple checks that it is there and works). For the review address it signs the phone out and deletes what the server knows about the devices as for anyone (each device's place stays held for 90 days by a scrambled tag, so set **Computers** high enough), but the address keeps its licence, so the next reviewer can still sign in. To remove the address's records for good, use the generator page (part 8).

## Part 11. Vdex Buyers, your book of buyers (20 minutes, once)

Vdex Buyers is a small app of its own for your Windows PC. It keeps one list of everyone with a Vdex licence: people who paid through Stripe, free and gift codes you made, Google Play buyers (if Vdex ever sells there) and teams (once they are on sale). It is not published anywhere: you build it on GitHub and install it yourself.

The list holds buyers' names, email addresses and licence codes, so it is kept encrypted with your passphrase, in a folder you choose on your PC. The privacy policy says you keep it, and that it is never put online: so the folder must not be in OneDrive, Dropbox or Google Drive (Vdex Buyers refuses one that is), and you back it up to a USB drive instead.

**Get it and install it**

1. On GitHub, open the repository → **Actions** → **Build Vdex Buyers (owner only)** → **Run workflow** → **Run workflow**.
2. Wait for the green tick (about 10 minutes). Open the run.
3. Under **Artifacts**, click **vdex-buyers-windows**. A zip downloads. Open it: inside is `Vdex-Buyers-Setup-1.0.0.exe`.
4. Double-click it. Until Windows signing is set up (part 6), Windows says "Windows protected your PC": click **More info** → **Run anyway**. Windows then asks "Do you want to allow this app to make changes to your device?": click **Yes** (it installs into Program Files, for the whole PC, where other programs cannot change it). It installs in a few seconds and adds **Vdex Buyers** to the Start menu. (Once part 6's Windows signing is set up, the next build is signed too: the same settings sign both, with nothing more to do.)

**First start**

5. Open **Vdex Buyers** from the Start menu. Click **Choose a folder**. Go to your own user folder, `C:\Users\<your name>` (not Documents or Desktop: on many PCs those are in OneDrive). Click **New folder**, name it `Vdex Buyers`, open it and click **Select folder**.
6. Click **Choose the key file** → your `vdex-licence-key-1.json`. (You can skip it; then you cannot make codes or ask the server anything.)
7. Type your passphrase twice. Use the same one as your key file: then one passphrase opens both. Click **Create the book**. If you forget it, the book cannot be opened.

**Fill it**

8. Stripe payments: go to https://dashboard.stripe.com → **Transactions** (or **Payments**) → **Export**. Time zone: **UTC**. Date range: **All time**. Columns: **All** (or **Custom** with every box ticked). Click **Export** and save the CSV.
9. In Vdex Buyers: **Import a file** → choose that CSV. It says what it added and what it skipped. Then click **Match with the shop**: the licence server tells it which licence code each payment bought (Stripe's file does not say).
10. Your old free codes: **Import a file** → your `ledger.csv` from the generator page.
11. Teams (only once Vdex for Organisations is on sale): Stripe → **Billing** → **Subscriptions** → **Export** → **All** → **Export**, then **Import a file**. Open one of the new rows and fill in **Name this price** once for each price (for example "Team licence", "Extra seats", "Storage add-on").
12. Google Play (only if Vdex ever sells there; today the Android app is free, so there is nothing): Play Console → **Download reports** → **Financial** → choose the month → download **Estimated sales** → **Import a file** → the .zip as it is. Google's reports have no names or email addresses.
13. Click **Check all with the server**: every licence shows Active or Cancelled, and on how many devices.
14. Back it up: the book is one file, `vdex-buyers.book`, with a `backups` folder beside it (a dated copy at most once an hour and before every import, the newest 30 kept, and the newest of each of the last 30 days). **About** → **Show it in the folder** shows where. Once a month, copy the whole `Vdex Buyers` folder to a USB drive you keep somewhere safe (it stays encrypted). Never email the book, and never put it in OneDrive.

**Every month**

15. Export Stripe's payments for **Last 3 months** (as in step 8) and import it. Stripe picks the rows by the date the payment was made, so a refund or dispute in December on a payment from October is only in a file that reaches back to October: 3 months catches nearly all of them (use **All time** now and then; rows already in the book are never added twice). New sales are added, and refunds and disputes are updated.
16. Then **Match with the shop** and **Check all with the server**. Check all catches any refund or dispute too: such a licence shows **Cancelled (refund)** or **Cancelled (dispute)**.

**Good to know**

- Every change is saved straight away. There is no Save button and nothing to lose.
- After 30 minutes without use it locks itself. **Lock** locks it at once.
- If a change cannot be saved (the folder is gone, or the disk is full), a red note says so at the bottom and the change stays in the window: fix it, then press **Try saving again**. Closing asks first.
- **Export** → **Export to a spreadsheet (CSV)** gives you a copy for Excel. It is saved in the book's folder (never in OneDrive). That copy is not encrypted: delete it when you are done.
- People you delete at their request (part 8) are removed from the book and from its backup copies, and stay deleted: a later import skips them, and restoring a backup leaves them out. Delete any CSV export you made before.
- Once a year, delete people whose licence was refunded or ended more than 6 years ago (how long the law has you keep sales records): open them → **Delete this person's records**. The privacy policy says you keep the record only as long as you need it.
- App Store (iPhone) buyers are not in the book.
- A new version: run the workflow again and install over the old one. Your book stays where it is.

## Part 12. Vdex for Organisations (later: the owner's beta, stage B)

Teams are sold apart from licences, with Stripe things of their own, so a sandbox test never touches licences. The full order of steps is in `docs/organisations.md`; this is the Stripe part. Do it in the sandbox at stage B and again in live mode at stage C. Every value goes into Cloudflare (as in part 2) under the names below, and none is written anywhere else.

1. **Two products** (**Product catalog → Create product**), each with the product tax code `txcd_10103001` (software as a service, business use; confirm it with Stripe in writing before selling):
   - the **base**: "Vdex for Organisations", a team for a year with its admin and 10 seats; price **Recurring, yearly, 1,000.00 USD**, **Include tax in price: No**;
   - the **seats**: "Vdex for Organisations: extra seats", price **Recurring, yearly, 100.00 USD** a seat, **Include tax in price: No**.
2. **Two Payment Links** (Managed Payments ticked), one for each product, with no free trial at Stripe's end (Vdex runs the 14-day trial itself). On the seats link, tick **Let customers adjust quantity** and set its maximum to 200: a team counts at most 200 extra seats, and seats bought past that add nothing (refund them by hand). Nothing is needed after the payment: the team's Vdex shows it by itself. In live mode, once the organisation terms are in force, add near the Pay button: `A yearly subscription for a team in Vdex for Organisations, under its terms: vdex.crowmade.app/org-terms.html`. In Cloudflare: `ORG_BUY_URL` (the base link's address), `ORG_SEATS_URL` (the seats link's address) and `ORG_PAYMENT_LINKS` as `base=plink_…,seats=plink_…`. Only payments through these two links count for a team.
3. **A restricted key of its own**, not the licence's: **Create restricted key** → start from zero → name "Vdex teams Worker" → exactly **Checkout Sessions: Read**, **Invoices: Read** and **Subscriptions: Write**, everything else None. Checkout Sessions find which team a payment is for; Invoices find the payment a refund or a dispute undoes; Subscriptions: Write includes Read, which tells the server whether a team is paid for, and lets it do one thing more: cancel a subscription at once, with no refund, when the team it pays for is deleted or when it paid for nothing. Add it in Cloudflare as the secret `ORG_STRIPE_SECRET_KEY`. A sandbox key goes with the sandbox webhook, a live key with the live one.
4. **A webhook of its own**: **Workbench → Webhooks → Create an event destination** → Your account → payload style **Snapshot**, API version `2025-03-31.basil` → these 12 events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`, `charge.dispute.closed` → address `https://vdex.crowmade.app/org/stripe-webhook` → **Create**. Its signing secret (`whsec_…`) goes in Cloudflare as `ORG_STRIPE_WEBHOOK_SECRET`.
5. **Billing → Revenue recovery → Retries**: "If all retries for a payment fail" → **Cancel the subscription**. (This setting is for the whole account; licences are one-off payments and are not affected.)
6. In the sandbox, before selling: delete a test team that has a subscription and see Stripe cancel it, and refund a test payment and see the team turn read-only. These answer the two questions only Stripe can: whether a Managed Payments seller may cancel by the API, and whether refunds and disputes reach the webhook.

Nothing is ever refunded by the server. What a buyer should have back is listed in the generator page's **5. Teams** section, **Money to give back**: refund it in Stripe by hand, then mark it **Taken care of**.

## The Cloudflare settings, at a glance

| Name (Secret) | From | Needed for |
|---|---|---|
| `LICENCE_SHOP_KEY` | the generator page, part 1 | everything: activation and paid codes |
| `BUY_URL` | Stripe payment link, part 3 | the Buy buttons |
| `STRIPE_PAYMENT_LINK` | Stripe payment link ID, part 3 | paid codes |
| `STRIPE_SECRET_KEY` | Stripe restricted key, part 3 | paid codes |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook, part 3 | emails and refunds |
| `RESEND_API_KEY` | Resend, part 4 | emails |
| `REPLY_TO` | your support email, part 4 | emails |
| `MAIL_FROM` (optional) | | emails |
| `WEB_SIGN_IN` | `on`, part 9 | the website and the Android app asking for a licence |
| `SIGN_IN_EMAILS_PER_DAY` (optional) | a number, part 9 | more than 60 sign-in emails a day, on a paid Resend plan |
| `REVIEW_EMAIL` and `REVIEW_CODE` (optional) | you choose them, part 10 | the store reviewers' sign-in, while a review is under way |
| `FORGET_SECRET` (optional) | you make it up, part 8 | deleting what the server holds for an email address, from Vdex Buyers or the generator page |
| `OWNER_MAILS_PER_DAY` (optional) | a number, part 8 | how many emails Vdex Buyers may have the server send in a day (gifts and codes sent again); 20 when not set |

For teams, the settings are listed in `docs/organisations.md` ("The settings the Worker reads"): `ORG_BUY_URL`, `ORG_SEATS_URL`, `ORG_PAYMENT_LINKS`, `ORG_STRIPE_SECRET_KEY` and `ORG_STRIPE_WEBHOOK_SECRET` (part 12), beside the `ORG` switch and the rest.

The list of devices for each licence, which email addresses belong to which licences, and the cancelled codes are kept in the KV namespace `vdex-licences`, which Cloudflare made by itself the first time the new version was published.
