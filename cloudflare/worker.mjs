// The vdex Worker. Everything at https://vdex.crowmade.app is the static website (served straight from the files in
// ./site), except these few addresses, which this script answers (wrangler.jsonc → assets.run_worker_first):
//
//   /buy                       goes to the Stripe payment page for the 20 USD desktop licence
//   /licence/thanks            where Stripe sends a buyer after paying: shows their licence code
//   /licence/stripe-webhook    Stripe tells us about payments (email the code), refunds and disputes (cancel it), and
//                              disputes closed in the seller's favour (bring back what the dispute cancelled)
//   /licence/activate          a desktop app puts its computer on a code's list (at most 3 computers per code)
//   /licence/release           a desktop app takes its computer off the list
//   /licence/admin             the owner's generator page and Vdex Buyers: look at, clear, cancel or restore a code, and
//                              list the shop's orders or email a code from the licence address (signed requests)
//   /licence/web/…             the website's sign-in: a 6-digit code emailed to a licence holder, then a signed token
//                              (start, verify, check), and a place on the licence for the Google Play app (activate,
//                              release); status says whether licences are on, with a signed note when they are not
//   /licence/apple/claim       the iPhone app bought the licence through the App Store: Apple's signed receipt becomes a licence and a sign-in
//   /licence/apple/notify      App Store Server Notifications: a refund or a revocation cancels that licence
//   /licence/apple/status      whether App Store purchases are switched on (APPLE_BUNDLE_ID set)
//   /licence/apple/email, …/email/verify   an App Store buyer adds an email address (a 6-digit code to it), for the website, Android and the desktop code
//   /licence/apple/code        the desktop code of an App Store licence, for the person's computer
//   /licence/web/forget        Delete my licence records: the sign-in's email links or purchase link, and the devices list
//   /licence/owner/forget      the same for an email address the owner names (a request by email), with FORGET_SECRET;
//                              the address does not exist until that secret is set
//   /licence/price             the price with tax in the country the request comes from (js/tax.js: the UK, the EU and
//                              Australia), for the Buy buttons on the website and in the desktop app
//   /google/token              keeps Google Drive signed in: Google's one-time code or renewal key in, an hour's access
//                              out, with GOOGLE_CLIENT_SECRET (cloudflare/google-token.mjs: Vdex's own pages only;
//                              nothing kept). Without that secret it answers { error: 'off' }
//   /ical                      an outside calendar fetched for the website's and the Android app's page, which cannot
//                              fetch it themselves (cloudflare/ical.mjs: listed calendar services only; nothing kept)
//   /org, /org/…               Vdex for Organisations (cloudflare/org/index.mjs; docs/organisations-design.md). While
//                              the ORG variable is unset: /org/status says off, everything else 503, and nothing is kept
//
// Codes are made and checked by desktop/licence-codes.js, the same file the app and the generator use. The list of
// computers for each code, and which codes are cancelled, are kept in the LICENCES KV namespace (created by Wrangler on
// the first deploy). Secrets, set in Cloudflare (Workers & Pages → vdex → Settings → Variables and Secrets):
//   LICENCE_SHOP_KEY       the shop's private key (key 2), from the generator page; signs paid codes and activations
//   STRIPE_SECRET_KEY      a restricted Stripe key that can only read Checkout Sessions
//   STRIPE_WEBHOOK_SECRET  the signing secret of the webhook endpoint (whsec_…)
//   STRIPE_PAYMENT_LINK    the payment link's ID (plink_…): only payments made through it get a code. Several, separated
//                          by commas, when a new link replaces an old one (a new price): purchases through either count
//   BUY_URL                the payment link's address (https://buy.stripe.com/…)
//   RESEND_API_KEY         Resend, to email codes (optional: without it the code is only shown after paying)
//   MAIL_FROM, REPLY_TO    the email's sender (default "Vdex <licences@vdex.crowmade.app>") and where replies go
//   WEB_SIGN_IN            "on" makes the website and the Google Play app ask for a licence after their 30-day trial;
//                          without it the status answer carries a note, signed with LICENCE_SHOP_KEY, that they do not
//   REVIEW_EMAIL, REVIEW_CODE  the store reviewers' sign-in: an address that signs in with a fixed 6-digit code and is
//                          never emailed one (both must be set, or there is no such address)
//   OWNER_MAILS_PER_DAY    optional: how many emails Vdex Buyers may have sent in a day (default 20)
//   FORGET_SECRET          20 characters or more: lets the owner's generator page delete what is held for an email address
//   GOOGLE_CLIENT_SECRET   the client secret of Vdex's Google client (Google Cloud → Clients → Vdex): switches on
//                          /google/token, which keeps Google Drive signed in
import codes from '../desktop/licence-codes.js';
import { verifyAppleJws } from './apple-jws.mjs';
import { PRICE, withTax } from '../js/tax.js';
import KEYS from '../desktop/licence-keys.json';
import { handleOrg, orgStatus, Team, Mailbox, Meter } from './org/index.mjs';
import { codeSeat, codeBanned, pastFirstWeek, CONTACT } from './org/check.mjs'; // the weekly licence check of desktop codes (§10.13)
import { handleGoogleToken } from './google-token.mjs';
import { handleIcal } from './ical.mjs';

const SITE = 'https://vdex.crowmade.app';
const SHOP_KID = 2;
const DAY = 86400e3;
const SWAPS = 3;                // moving a code to a new computer while all its places are taken: 3 times in 30 days
const enc = new TextEncoder();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
const today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
// Comparing secrets: every character is looked at, so the time taken does not say where two values first differ.
// sameSecret compares digests, so it does not say how long either value is.
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const sameSecret = async (a, b) => same(hex(await sha256('vdex-same|' + a)), hex(await sha256('vdex-same|' + b)));

/* -------------------------------- responses -------------------------------- */
const API_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' };
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...API_HEADERS, ...extra } });
function page(status, title, body, script = '') {
  const nonce = codes.b64u.enc(crypto.getRandomValues(new Uint8Array(16)));
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark light"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="icon" href="/icons/icon.svg" type="image/svg+xml"><style>
:root{--bg:#14110f;--card:#25201b;--line:#3a332b;--text:#f1e6cf;--muted:#a09584;--accent:#e0a43a;color-scheme:dark}
@media (prefers-color-scheme:light){:root{--bg:#efe8da;--card:#fbf7ec;--line:#d4c9b0;--text:#2a2118;--muted:#756a58;--accent:#b87a10;color-scheme:light}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:640px;margin:0 auto;padding:40px 16px 64px}h1{font-size:1.6rem;line-height:1.2;margin:0 0 12px}a{color:var(--accent)}.muted{color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin:18px 0}
textarea{width:100%;font:15px/1.5 ui-monospace,Menlo,Consolas,monospace;color:inherit;background:transparent;border:1px solid var(--line);border-radius:10px;padding:10px;resize:vertical;word-break:break-all}
button,.btn{display:inline-block;font:inherit;font-weight:700;padding:10px 18px;border-radius:10px;border:0;background:var(--accent);color:#14110f;cursor:pointer;text-decoration:none;margin:8px 8px 0 0}
ol li{margin:6px 0}</style></head><body><main>${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
      'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}
async function readJson(request, max = 8000) {
  const text = await request.text().catch(() => '');
  if (!text || text.length > max) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

/* ---------------------------------- keys ----------------------------------- */
// The shop key, checked once against the public key built into the apps: a key that does not match would make codes no
// app accepts, so the shop stays closed until it is fixed.
const shopKeys = new Map();
function shopKey(env) {
  const text = String(env.LICENCE_SHOP_KEY || '').trim();
  if (!text || !KEYS[SHOP_KID]) return Promise.resolve(null);
  if (!shopKeys.has(text)) shopKeys.set(text, (async () => {
    try { const k = await codes.importPrivate(text, true); if ((await codes.publicOf(k)) !== KEYS[SHOP_KID]) { console.error(`LICENCE_SHOP_KEY is not the key ${SHOP_KID} built into the app`); return null; } return codes.importPrivate(text); }
    catch (e) { console.error('LICENCE_SHOP_KEY could not be read: ' + e.message); return null; }
  })());
  return shopKeys.get(text);
}

/* -------------------------------- selling ---------------------------------- */
async function stripeGet(env, path) {
  const r = await fetch('https://api.stripe.com/v1/' + path, { headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } });
  if (!r.ok) { console.error(`Stripe answered ${r.status} for ${path.split('?')[0]}`); return null; }
  return r.json();
}
const paymentLinks = env => String(env.STRIPE_PAYMENT_LINK || '').split(',').map(x => x.trim()).filter(Boolean);
const selling = env => !!(env.STRIPE_SECRET_KEY && paymentLinks(env).length);
// The serial comes from the Checkout Session, so the thank-you page, a reload of it and the email all show the same code.
async function refForSession(id) { const h = await sha256('vdex-order|' + id); const serial = new DataView(h.buffer).getUint32(0) || 1; return { serial, ref: codes.refOf(SHOP_KID, serial) }; }
async function licenceForSession(s, env) {
  if (!s || typeof s !== 'object' || !/^cs_(live|test)_[A-Za-z0-9]{10,250}$/.test(String(s.id))) return { error: 'not-found' };
  if (s.status !== 'complete' || !['paid', 'no_payment_required'].includes(s.payment_status)) return { error: 'not-paid' };
  if (!paymentLinks(env).includes(s.payment_link)) return { error: 'not-ours' };
  const key = await shopKey(env); if (!key) return { error: 'not-ready' };
  const d = s.customer_details || {}, name = codes.fitText(d.name || ''), email = String(d.email || '').trim().toLowerCase();
  const mail = enc.encode(email).length <= 64 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : '';
  const { serial, ref } = await refForSession(s.id);
  const code = await codes.signCode(key, SHOP_KID, { serial, name: name || (mail ? '' : 'Vdex customer'), email: mail, issued: today((Number(s.created) || 0) * 1000 || Date.now()) });
  return { code, ref, name, email: email || '', sessionId: s.id };
}

async function thanks(url, env) {
  const id = url.searchParams.get('session_id') || '';
  if (!selling(env)) return page(503, 'The shop is not open yet', '<h1>The shop is not open yet</h1><p>If you have paid, reply to your receipt email and we will send your licence code.</p>');
  const s = /^cs_(live|test)_[A-Za-z0-9]{10,250}$/.test(id) ? await stripeGet(env, 'checkout/sessions/' + encodeURIComponent(id)) : null;
  const r = await licenceForSession(s, env);
  if (r.error === 'not-paid') return page(202, 'Your payment is on its way', `<h1>Your payment is on its way</h1><p>Some payment methods take a little while to confirm. <a href="/licence/thanks?session_id=${esc(encodeURIComponent(id))}">Reload this page</a> in a minute. ${env.RESEND_API_KEY ? 'We will also email your code as soon as the payment is confirmed.' : ''}</p>`);
  if (r.error) return page(404, 'We could not find that order', '<h1>We could not find that order</h1><p>If you have just paid, wait a minute and reload this page. If it still does not work, reply to your receipt email and we will send your licence code.</p>');
  const who = r.name || r.email, web = await webReady(env);
  return page(200, 'Thank you! Here is your Vdex licence code', `<h1>Thank you! Here is your licence code</h1>
<p>${who ? `Licensed to <b>${esc(who)}</b>. ` : ''}It works on up to 3 of your own devices.${env.RESEND_API_KEY && r.email ? ` We have also emailed it to ${esc(r.email)}.` : ' Keep a copy: this page is the only place it is shown.'}</p>
<div class="card"><label for="code" class="muted">Your licence code</label><textarea id="code" rows="5" readonly>${esc(r.code)}</textarea><button id="copy" type="button">Copy the code</button> <span id="copied" class="muted" role="status"></span></div>
${web ? `<p><b>On the website or in the Android app:</b> press <b>Sign in</b> and use ${r.email ? `<b>${esc(r.email)}</b>` : 'the email address you paid with'}. Vdex emails you a 6-digit code to type in.</p>
<p><b>In the desktop app:</b></p>` : ''}<ol><li><a href="/download.html">Download Vdex</a> and open it, if you haven't yet.</li><li>In Vdex, open <b>Settings → General → About &amp; Licence → Enter licence code</b>.</li><li>Paste the whole code and press <b>Activate</b>.</li></ol>
<p class="muted">The receipt from Stripe is your proof of purchase. Questions? Reply to the email your code comes in.</p>`,
  "document.getElementById('copy').onclick=async()=>{const t=document.getElementById('code'),m=document.getElementById('copied');try{await navigator.clipboard.writeText(t.value);m.textContent='Copied.'}catch(e){t.select();m.textContent='Press Ctrl+C (Cmd+C on a Mac) to copy.'}}");
}

// Stripe signs each webhook: header "t=<time>,v1=<HMAC-SHA256 of '<time>.<body>'>". Older than 5 minutes is refused.
async function stripeEvent(request, env) {
  const raw = await request.text(), header = request.headers.get('Stripe-Signature') || '';
  const t = (header.match(/(?:^|,)\s*t=(\d+)/) || [])[1], sigs = [...header.matchAll(/(?:^|,)\s*v1=([0-9a-f]{64})/g)].map(m => m[1]);
  if (!t || !sigs.length || !env.STRIPE_WEBHOOK_SECRET || Math.abs(Date.now() / 1000 - Number(t)) > 300) return null;
  const key = await crypto.subtle.importKey('raw', enc.encode(env.STRIPE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${raw}`)));
  if (!sigs.some(s => same(s, want))) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
async function webhook(request, env) {
  const ev = await stripeEvent(request, env);
  if (!ev) return json(400, { error: 'bad-signature' });
  const o = (ev.data && ev.data.object) || {};
  if (ev.type === 'checkout.session.completed' || ev.type === 'checkout.session.async_payment_succeeded') {
    const r = await licenceForSession(o, env);
    if (r.error === 'not-ready') return json(503, { error: 'not-ready' }); // Stripe tries again for up to 3 days
    if (r.error) return json(200, { ignored: r.error });
    const v = await readCode(r.code); // the website signs in with the buyer's email; a failure here must not stop their email
    if (v && r.email) await linkEmail(env, r.email, v.licence).catch(e => console.error('Could not link the order\'s email: ' + e.message));
    if (env.RESEND_API_KEY && r.email && !(await sendCode(env, r, await webReady(env)))) return json(502, { error: 'email-failed' });
    return json(200, { ok: true, ref: r.ref });
  }
  // A full refund or a dispute cancels the code bought with that payment. A partial refund keeps it. Each payment's
  // disputes are remembered (dp:<ref>: the open ones, and the closed ones with how they ended), so the order Stripe's
  // events arrive in changes nothing: a dispute closed in the seller's favour (won, or an inquiry the bank dropped)
  // brings the code back only once no dispute on it is open and none was lost; a lost one keeps it cancelled; and a
  // dispute's late or repeated "created" after it closed cancels nothing. A code refunded, or cancelled by the owner,
  // before or since stays cancelled.
  const refunded = ev.type === 'charge.refunded' && !!o.refunded, disputed = ev.type === 'charge.dispute.created';
  const closed = ev.type === 'charge.dispute.closed', settled = closed && ['won', 'warning_closed'].includes(o.status), lost = closed && o.status === 'lost';
  if (refunded || disputed || settled || lost) {
    const pi = typeof o.payment_intent === 'string' ? o.payment_intent : o.payment_intent && o.payment_intent.id;
    if (!pi || !/^pi_[A-Za-z0-9]{6,250}$/.test(pi)) return json(200, { ignored: 'no-payment' });
    const dispute = refunded || !/^d[pu]_[A-Za-z0-9]{6,250}$/.test(String(o.id)) ? '' : o.id; // which dispute, so another one's end changes nothing
    if (closed && !dispute) return json(200, { ignored: 'no-dispute' });
    const list = await stripeGet(env, `checkout/sessions?payment_intent=${encodeURIComponent(pi)}&limit=5`);
    if (!list) return json(502, { error: 'stripe' });
    let n = 0;
    for (const s of list.data || []) {
      if (!paymentLinks(env).includes(s.payment_link)) continue;
      const ref = (await refForSession(s.id)).ref, key = 'x:' + ref, was = await env.LICENCES.get(key, 'json'); // a failed read is a 500: Stripe sends the event again
      if (refunded) { await env.LICENCES.put(key, JSON.stringify({ why: 'refund', at: Date.now() })); n++; continue; }
      const hkey = 'dp:' + ref, h0 = (await env.LICENCES.get(hkey, 'json')) || {}, ids = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);
      const h = { open: ids(h0.open), won: ids(h0.won), lost: ids(h0.lost) }, ended = id => h.won.includes(id) || h.lost.includes(id);
      // A cancellation that names its dispute counts it as open; one written before disputes were told apart names none.
      if (was && was.why === 'dispute' && was.dispute && !ended(was.dispute) && !h.open.includes(was.dispute)) h.open.push(was.dispute);
      if (disputed) {
        if (dispute && ended(dispute)) continue; // closed already: a late or repeated notice changes nothing
        if (dispute && !h.open.includes(dispute)) { h.open.push(dispute); await env.LICENCES.put(hkey, JSON.stringify(h)); }
        if (was && was.why !== 'dispute') continue; // cancelled for another reason already: that reason stands
        await env.LICENCES.put(key, JSON.stringify({ why: 'dispute', at: Date.now(), ...(dispute ? { dispute } : {}) })); n++;
        continue;
      }
      if (!ended(dispute)) { h.open = h.open.filter(x => x !== dispute); (lost ? h.lost : h.won).push(dispute); await env.LICENCES.put(hkey, JSON.stringify(h)); }
      if (lost) { if (!was) { await env.LICENCES.put(key, JSON.stringify({ why: 'dispute', at: Date.now(), dispute })); n++; } continue; } // the chargeback stands
      if (was && was.why === 'dispute' && !h.open.length && !h.lost.length) { await env.LICENCES.delete(key); n++; }
    }
    return json(200, settled ? { ok: true, restored: n } : { ok: true, cancelled: n });
  }
  return json(200, { ignored: ev.type });
}
async function sendCode(env, r, web) {
  const text = `Thank you for buying Vdex.\n\nYour licence code:\n\n${r.code}\n\nTo use it: open Vdex on your computer, go to Settings → General → About & Licence → Enter licence code, paste the whole code and press Activate.${web ? ` On the website (${SITE}) and in the Android app, sign in with this email address instead.` : ''} It works on up to 3 of your own devices.\n\nDownload Vdex: ${SITE}/download.html\n\nKeep this email: it is your copy of the code.${env.REPLY_TO ? ' If you need help, reply to it.' : ''}\n`;
  const html = `<p>Thank you for buying Vdex.</p><p>Your licence code:</p><p style="font:15px/1.5 ui-monospace,Menlo,Consolas,monospace;word-break:break-all;background:#f4efe6;padding:12px;border-radius:8px">${esc(r.code)}</p><p>To use it: open Vdex on your computer, go to <b>Settings → General → About &amp; Licence → Enter licence code</b>, paste the whole code and press <b>Activate</b>.${web ? ` On <a href="${SITE}/">the website</a> and in the Android app, sign in with this email address instead.` : ''} It works on up to 3 of your own devices.</p><p><a href="${SITE}/download.html">Download Vdex</a></p><p>Keep this email: it is your copy of the code.${env.REPLY_TO ? ' If you need help, reply to it.' : ''}</p>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'vdex-licence-' + r.sessionId },
    body: JSON.stringify({ from: env.MAIL_FROM || 'Vdex <licences@vdex.crowmade.app>', to: [r.email], ...(env.REPLY_TO ? { reply_to: env.REPLY_TO } : {}), subject: 'Your Vdex licence code', text, html }),
  }).catch(() => null);
  if (res && (res.ok || res.status === 409)) return true; // 409: this email was already sent (or is being sent) for this order
  console.error('Resend answered ' + (res ? res.status : 'nothing'));
  return false;
}

/* ------------------------------ 3 devices ------------------------------- */
// A device (a computer running the desktop app, or the Google Play app) is listed by the random ID its install made.
// Other devices only ever see a short tag made from it, so one cannot take another off the list except through a
// counted swap.
// After Delete my licence records, each device's place is held for 90 days by its tag alone ({ tag, gone }: nothing
// else about it), so a deletion frees no place: a device that comes back takes its own place again, and any other needs
// a free place or a counted move as before. 90 days is the longest a device can go without a check and stay licensed.
const tagOf = async id => codes.b64u.enc(await sha256('vdex-seat|' + id)).slice(0, 12);
const OS = new Set(['Mac', 'Windows', 'Linux', 'Android', 'iPhone', 'iPad']);
const validInstall = v => typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v);
const KEPT = 90 * DAY;
const keptPlace = c => !c.id && typeof c.tag === 'string' && /^[A-Za-z0-9_-]{12}$/.test(c.tag) && Number.isFinite(c.gone) && Date.now() - c.gone < KEPT;
const tagFor = c => (c.id ? tagOf(c.id) : Promise.resolve(c.tag));
// The entry that is this install: listed by its ID, or a place kept for it by its tag.
const isInstall = (c, install, tag) => c.id === install || (!c.id && c.tag === tag);
async function readCode(text) { try { const r = await codes.verifyCode(String(text || ''), { keys: KEYS }); return r; } catch { return null; } }
async function seats(env, ref) {
  const rec = await env.LICENCES.get('c:' + ref, 'json').catch(() => null);
  const computers = rec && Array.isArray(rec.computers) ? rec.computers.filter(c => c && (validInstall(c.id) || keptPlace(c))) : [];
  return { computers, swaps: rec && Array.isArray(rec.swaps) ? rec.swaps.filter(t => Number.isFinite(t) && Date.now() - t < 30 * DAY) : [] };
}
const shown = computers => Promise.all(computers.map(async c => ({ tag: await tagFor(c), os: c.os || '', added: c.added || '', seen: c.seen || '' })));
// The desktop app (from 1.4.0) sends the turn it was given at its last check, and gets a new one at each: a copy of an
// installation (its licence.json copied to another computer) shows a turn that is out of date as soon as either copy
// has checked. The server cannot tell which copy is the first, so it takes that install off the list and answers
// 'stale': each copy then asks again under a new random ID, needing a place of its own (or a counted move), and a
// computer whose answer was lost on the way gets its place back the same way. Only the latest turn is accepted, never
// the one before, so two copies cannot take turns for ever. Apps that send no turn (the store apps, older desktop
// apps) are answered as before, unless their install was given a turn: then a missing one is out of date too.
const newTurn = () => codes.b64u.enc(crypto.getRandomValues(new Uint8Array(12)));
// The time on the device's clock when it asked (b.clock, from 1.4.0), signed back into its token or receipt as it came
// and kept nowhere here: the device counts its 90 days without a check by its own clock where that is ahead of ours.
const clockOf = b => (b && Number.isSafeInteger(b.clock) && b.clock > 0 ? { clock: b.clock } : {});
// A sign-in token: who signed in, the licence, when, its end date ('' for none: the page judges an end date by the
// token, never by what it stores beside it) and the device's clock.
const tokenFor = (key, who, l, b) => codes.signNote('web', key, SHOP_KID, { ...who, ref: l.ref, iat: Date.now(), expires: l.expires || '', ...clockOf(b) });

async function activate(request, env) {
  const b = await readJson(request); if (!b || !validInstall(b.install)) return json(400, { error: 'invalid' });
  if (!env.LICENCES) return json(503, { error: 'not-ready' });
  const key = await shopKey(env); if (!key) return json(503, { error: 'not-ready' });
  const r = await readCode(b.code); if (!r) return json(400, { error: 'invalid' });
  if (r.status === 'expired') return json(403, { error: 'expired' });
  if (await env.LICENCES.get('x:' + r.licence.ref)) return json(403, { error: 'cancelled' });
  if (r.licence.email) await linkEmail(env, r.licence.email, r.licence); // so the website can sign in with this code's email
  return takeSeat(env, key, r.licence.ref, r.licence.seats, b, r.licence.email);
}
// Puts the install b.install on the licence's list (b.release: the tag of a device to move it from when it is full;
// b.turn: the desktop app's turn, above; mail: the code's address, for the weekly check's notices).
async function takeSeat(env, key, ref, max, b, mail) {
  const rec = await seats(env, ref), now = Date.now(), day = today(now);
  let list = rec.computers, changed = false;
  const turns = typeof b.turn === 'string', mine = list.find(c => c.id === b.install);
  const tag = mine ? '' : await tagOf(b.install), kept = mine ? -1 : list.findIndex(c => !c.id && c.tag === tag); // back after a deletion: its kept place
  if (mine && mine.turn && !(turns && same(b.turn, mine.turn))) { // a copy, or an answer lost: off the list
    await env.LICENCES.put('c:' + ref, JSON.stringify({ computers: list.filter(c => c !== mine), swaps: rec.swaps }));
    await codeSeat(env, ref, 'stale', '', mail);
    return json(409, { error: 'stale' });
  }
  if (!mine && kept < 0 && turns && b.turn) return json(409, { error: 'stale' }); // a turn given to an entry that is no longer listed
  if (kept >= 0) { list = list.filter((_, j) => j !== kept); changed = true; }
  let entry = mine;
  if (mine) { if (!mine.seen || now - Date.parse(mine.seen) > 6 * DAY) { mine.seen = day; changed = true; } }
  else {
    if (await codeBanned(env, ref, tag)) return json(403, { error: 'banned', contact: CONTACT }); // the weekly check (§10.13)
    const settled = kept < 0 && pastFirstWeek(list), swapped = list.length >= max;
    if (list.length >= max) {
      const tags = await Promise.all(list.map(tagFor));
      const i = typeof b.release === 'string' ? tags.indexOf(b.release) : -1;
      if (i < 0) return json(409, { error: 'full', computers: await shown(list), swapsLeft: Math.max(0, SWAPS - rec.swaps.length) });
      if (rec.swaps.length >= SWAPS) return json(429, { error: 'swaps' });
      list = list.filter((_, j) => j !== i); rec.swaps.push(now);
    }
    entry = { id: b.install, os: OS.has(b.os) ? b.os : 'Computer', added: day, seen: day }; list.push(entry); changed = true;
    if (swapped || settled) await codeSeat(env, ref, swapped ? 'swap' : 'add', tag, mail, max);
  }
  if (turns) { entry.turn = newTurn(); changed = true; }
  if (changed) await env.LICENCES.put('c:' + ref, JSON.stringify({ computers: list, swaps: rec.swaps }));
  return json(200, { ok: true, receipt: await codes.signNote('active', key, SHOP_KID, { ref, install: b.install, at: now, ...clockOf(b) }), used: list.length, seats: max, ...(turns ? { turn: entry.turn } : {}) });
}
async function release(request, env) {
  const b = await readJson(request); if (!b || !validInstall(b.install)) return json(400, { error: 'invalid' });
  if (!env.LICENCES) return json(503, { error: 'not-ready' });
  const r = await readCode(b.code); if (!r) return json(400, { error: 'invalid' });
  const ref = r.licence.ref, rec = await seats(env, ref), tag = await tagOf(b.install);
  if (!rec.computers.some(c => isInstall(c, b.install, tag))) return json(404, { error: 'not-listed' });
  await env.LICENCES.put('c:' + ref, JSON.stringify({ computers: rec.computers.filter(c => !isInstall(c, b.install, tag)), swaps: rec.swaps }));
  if (pastFirstWeek(rec.computers)) await codeSeat(env, ref, 'free', ''); // the weekly check: a seat let go (§10.13)
  return json(200, { ok: true });
}

/* ------------------------- emails and licences ------------------------- */
// e:<email> → { licences: [{ ref, seats, name, comp, expires }] }: which licences an email address can sign in with.
const cleanEmail = v => { const e = String(v || '').trim().toLowerCase(); return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; };
async function linkEmail(env, email, lic) {
  email = cleanEmail(email); if (!email || !env.LICENCES || !lic || !lic.ref) return;
  const rec = (await env.LICENCES.get('e:' + email, 'json')) || {}; // a failed read throws: never overwrite the record with less
  const list = Array.isArray(rec.licences) ? rec.licences : [];
  if (list.some(l => l.ref === lic.ref)) return;
  list.push({ ref: lic.ref, seats: lic.seats || 3, name: lic.name || '', comp: !!lic.comp, expires: lic.expires || '' });
  await env.LICENCES.put('e:' + email, JSON.stringify({ licences: list.slice(-20) }));
}
// The licences an email can use now: linked ones that are not cancelled or past their end date. An email with none
// linked is looked up in Stripe too (an order whose webhook never arrived, say).
async function licencesFor(env, email) { return licencesForKey(env, 'e:' + email, email); }
async function licencesForKey(env, key, email = '') {
  const rec = await env.LICENCES.get(key, 'json'); // a storage error becomes a 500, never a 'no licence' answer
  let list = rec && Array.isArray(rec.licences) ? rec.licences : [];
  if (!list.length && email && selling(env)) {
    const sessions = [];
    for (const pl of paymentLinks(env)) { const found = await stripeGet(env, `checkout/sessions?customer_details[email]=${encodeURIComponent(email)}&payment_link=${encodeURIComponent(pl)}&limit=10`); sessions.push(...((found && found.data) || [])); }
    for (const sess of sessions) {
      const r = await licenceForSession(sess, env); if (r.error || cleanEmail(r.email) !== email) continue;
      const v = await readCode(r.code); if (v) { await linkEmail(env, email, v.licence); list = [...list, { ref: v.licence.ref, seats: v.licence.seats, name: v.licence.name, comp: false, expires: '' }]; }
    }
  }
  const out = [];
  for (const l of list) {
    if (l.expires && Date.now() >= Date.parse(l.expires + 'T00:00:00Z') + DAY) continue;
    if (await env.LICENCES.get('x:' + l.ref)) continue;
    out.push(l);
  }
  return out.sort((a, b) => (a.expires ? 1 : 0) - (b.expires ? 1 : 0) || (b.seats || 0) - (a.seats || 0)); // lasting licences first
}
const shownLicence = (l, email) => ({ email, name: l.name || '', ref: l.ref, seats: l.seats || 3, comp: !!l.comp, expires: l.expires || '' });

/* ---------------------------- website sign-in ---------------------------- */
// The website (and the Google Play app, which is the website) asks for a licence after its trial. Someone signs in
// with the email address their licence belongs to: a 6-digit code goes to that address (only if it has a licence, so
// nobody else is emailed), works for 15 minutes and for 5 tries, and becomes a token the page keeps.
const CODE_TTL = 15 * 60e3, CODE_TRIES = 5, CODES_PER_HOUR = 5, CODES_PER_DAY = 4;
// Sign-in emails a day, for everyone together, kept below Resend's daily quota (100 on its free plan) so purchase
// emails always have room. SIGN_IN_EMAILS_PER_DAY raises it on a paid Resend plan.
const emailsPerDay = env => Math.max(1, Number(env.SIGN_IN_EMAILS_PER_DAY) || 60);
async function webReady(env) { return env.WEB_SIGN_IN === 'on' && !!env.LICENCES && !!env.RESEND_API_KEY && !!(await shopKey(env)); }
// Whether the website and the store apps ask for a licence. They do unless this answer carries a note, signed with the
// shop's key, saying they do not (js/licence-web.js checks it with the public keys built into the page), so no answer,
// a blocked one or one made up anywhere else all mean on. The note carries the time it was signed and the page believes
// it for 3 days at most, so a note kept from an earlier answer cannot keep licences off for ever. Without the shop's
// key no note can be signed, so licences are then on too. The request carries nothing about the person.
const STATUS_HEADERS = { 'Cache-Control': 'public, max-age=300' };
// Only while organisations are switched on for everyone (ORG=on) the answer gains one member, `org`, which is how a
// device learns of them without a request of its own; unset, `beta` or `closed`, the answer is what it always was.
async function webStatus(env) {
  const org = await orgStatus(env), more = org ? { org } : {};
  if (await webReady(env)) return json(200, { on: true, ...more }, STATUS_HEADERS);
  const key = await shopKey(env);
  return json(200, { on: false, ...(key ? { note: await codes.signNote('status', key, SHOP_KID, { off: true, at: Date.now() }) } : {}), ...more }, STATUS_HEADERS);
}
// A sign-in token names who signed in: the email a licence belongs to, or (on an iPhone) the App Store purchase.
const appleId = v => (/^(s:)?\d{1,40}$/.test(String(v || '')) ? String(v) : ''); // s: a sandbox purchase (testing and App Review)
const identityKey = v => (v.apple ? 'a:' + v.apple : 'e:' + v.email);
const identityOf = v => (v.apple ? { apple: v.apple } : { email: v.email });
async function webToken(env, token) {
  const v = await codes.readNote('web', token, { keys: KEYS, signers: [SHOP_KID] });
  if (!(v && (cleanEmail(v.email) || appleId(v.apple)) && /^\d{1,3}:\d{1,10}$/.test(String(v.ref)))) return null;
  // Deleted records (Delete my licence records): a sign-in made before the deletion no longer works anywhere.
  if (env.LICENCES) { const z = await env.LICENCES.get(await forgotKey(identityKey(v)), 'json').catch(() => null); if (z && !(Number(v.iat) > z.at)) return null; }
  return v;
}
// Only a scrambled form of the identity is kept for this, never the email address itself.
const forgotKey = async ikey => 'z:' + hex(await sha256('vdex-forgot|' + ikey));
// Delete my licence records (About & Licence; Apple's rule 5.1.1(v) for apps with an account): what the server keeps
// about this sign-in's person goes: the email address's links to its licences or the App Store purchase's link, any
// sign-in code record, and the list of devices on those licences (the times of recent moves stay, without anything
// about the devices, so a deletion cannot reset the limit on moves). Every sign-in made before now stops working;
// signing in again, or restoring the purchase, makes the records afresh. A cancellation stays, so a refunded licence
// cannot come back this way. Stripe, Link and Apple keep their own records of a purchase.
async function webForget(request, env) {
  const b = await readJson(request), v = b && (await webToken(env, b.token));
  if (!v) return json(401, { error: 'signed-out' });
  if (!env.LICENCES) return json(503, { error: 'not-ready' });
  // One exception: the store reviewers' address keeps its link to its licence. A reviewer who tries this button (Apple's
  // do) is signed out and its devices are taken off like anyone's, but the next reviewer can still sign in: nobody at
  // the store has the licence code that would make the link afresh. The owner's own operation below does remove it.
  await forgetRecords(env, identityKey(v), v, { keepLink: !!v.email && isReview(env, v.email) });
  return json(200, { ok: true });
}
// What Delete removes, for the identity under ikey (e:<email> or a:<purchase>); v names the email and licence of the
// sign-in that asked, when there is one. Answers with how many licences and devices it found.
async function forgetRecords(env, ikey, v = {}, { keepLink = false } = {}) {
  const rec = (await env.LICENCES.get(ikey, 'json')) || {};
  const list = Array.isArray(rec.licences) ? rec.licences : [];
  const emails = new Set([v.email, ...list.map(l => l.email)].map(cleanEmail).filter(Boolean));
  const refs = new Set([String(v.ref), ...list.map(l => String(l.ref))].filter(r => /^\d{1,3}:\d{1,10}$/.test(r)));
  let devices = 0;
  for (const ref of refs) {
    const s = await seats(env, ref), at = Date.now(); devices += s.computers.filter(c => c.id).length;
    await env.LICENCES.put('c:' + ref, JSON.stringify({ computers: await Promise.all(s.computers.map(async c => ({ tag: await tagFor(c), gone: c.id ? at : c.gone }))), swaps: s.swaps }));
  }
  for (const e of emails) { if (!keepLink) await env.LICENCES.delete('e:' + e); await env.LICENCES.delete('w:' + e); }
  if (!keepLink) await env.LICENCES.delete(ikey);
  await env.LICENCES.put(await forgotKey(ikey), JSON.stringify({ at: Date.now() }), { expirationTtl: 400 * 86400 });
  return { licences: refs.size, devices };
}
// The same for an email address the owner names: someone who asks by email, or has no device left to press Delete on
// (docs/selling-desktop.md, part 8). The generator page sends the address with FORGET_SECRET, which the owner sets in
// the dashboard (20 characters or more; without it this address answers like any that does not exist). The secret is
// checked before the email address is even read, so without it nothing here says whether an address is known.
const forgetSecret = env => { const s = String(env.FORGET_SECRET || '').trim(); return s.length >= 20 ? s : ''; };
async function ownerForget(request, env) {
  const b = await readJson(request), secret = forgetSecret(env);
  if (!secret || !b || typeof b.secret !== 'string' || !(await sameSecret(b.secret.trim(), secret))) return json(403, { error: 'refused' }, CORS);
  const email = cleanEmail(b.email); if (!email) return json(400, { error: 'invalid-email' }, CORS);
  if (!env.LICENCES) return json(503, { error: 'not-ready' }, CORS);
  return json(200, { ok: true, ...(await forgetRecords(env, 'e:' + email, { email })) }, CORS);
}
async function webStart(request, env) {
  if (!(await webReady(env))) return json(503, { error: 'not-ready' });
  const b = await readJson(request); if (!b) return json(400, { error: 'invalid' });
  let email = cleanEmail(b.email), fromCode = false;
  if (b.code) { // a licence code instead of an email: sign in with the email inside it
    const r = await readCode(b.code); if (!r || r.status !== 'valid') return json(400, { error: 'invalid-code' });
    email = cleanEmail(r.licence.email); if (!email) return json(400, { error: 'no-email' });
    if (!(await env.LICENCES.get('x:' + r.licence.ref))) await linkEmail(env, email, r.licence);
    fromCode = true;
  }
  if (!email) return json(400, { error: 'invalid-email' });
  // The day's limit is checked before anything about the address, so it says nothing about who has a licence.
  const dayKey = 'm:' + today(), usedToday = Number(await env.LICENCES.get(dayKey)) || 0;
  if (usedToday >= emailsPerDay(env)) return json(503, { error: 'busy' });
  if ((await licencesFor(env, email)).length) {
    const sent = await sendCodeTo(env, email, usedToday);
    if (sent === 'email-failed') return json(502, { error: 'email-failed' });
  }
  // The same answer whether or not the email has a licence. With a code, the email it holds (whoever has the code can
  // read it anyway).
  return json(200, { ok: true, ...(fromCode ? { email } : {}) });
}
// A 6-digit code to an address (a sign-in, or an App Store buyer adding the address). At most 5 an hour and 4 a day
// to one address (so nobody can flood an inbox, or use up the day's emails alone): past that, 'limited' and no email,
// and outside the same answer as 'ok'. The day's limit is the caller's to check first.
async function sendCodeTo(env, email, usedToday) {
  const key = 'w:' + email, now = Date.now();
  const rec = (await env.LICENCES.get(key, 'json').catch(() => null)) || {};
  // The store reviewers' address is never emailed a code, and nothing is stored for it. It is answered like any address
  // with a licence, after about the time an email takes to hand over, so the wait does not tell it apart either.
  if (isReview(env, email)) { await new Promise(r => setTimeout(r, 250 + (crypto.getRandomValues(new Uint16Array(1))[0] % 350))); return 'limited'; }
  const sent = (Array.isArray(rec.sent) ? rec.sent : []).filter(t => now - t < 86400e3);
  const lastHour = sent.filter(t => now - t < 3600e3).length, sameDay = sent.filter(t => today(t) === today(now)).length;
  if (!(lastHour < CODES_PER_HOUR && sameDay < CODES_PER_DAY)) return 'limited';
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  const salt = codes.b64u.enc(crypto.getRandomValues(new Uint8Array(12)));
  await env.LICENCES.put(key, JSON.stringify({ h: hex(await sha256(`${salt}|${email}|${code}`)), salt, exp: now + CODE_TTL, tries: 0, sent: [...sent, now] }), { expirationTtl: 86400 });
  if (!(await sendSignIn(env, email, code))) return 'email-failed';
  await env.LICENCES.put('m:' + today(), String(usedToday + 1), { expirationTtl: 2 * 86400 }).catch(e => console.error('Could not count a sign-in email: ' + e.message)); // a count, not a lock
  return 'ok';
}
// Is this the code sent to the address? One answer for every failure (no code sent, run out, wrong, too many tries),
// so it says nothing about who has a licence. A code works once.
async function checkCode(env, email, code) {
  const key = 'w:' + email, rec = await env.LICENCES.get(key, 'json').catch(() => null);
  if (!rec || !rec.h || Date.now() > rec.exp || (rec.tries || 0) >= CODE_TRIES) return false;
  if (hex(await sha256(`${rec.salt}|${email}|${code}`)) !== rec.h) {
    rec.tries = (rec.tries || 0) + 1; await env.LICENCES.put(key, JSON.stringify(rec), { expirationTtl: 86400 });
    return false;
  }
  await env.LICENCES.put(key, JSON.stringify({ sent: rec.sent || [] }), { expirationTtl: 86400 });
  return true;
}
// The store reviewers' sign-in. Google's and Apple's reviewers cannot read a mailbox of ours, so one address
// (REVIEW_EMAIL) signs in with a code that does not change (REVIEW_CODE, 6 digits): asking for a code for it sends no
// email, stores nothing and is answered like any other address, and the fixed code then signs in. The address needs a
// licence like any other (the owner makes it a free one with an end date). With either setting missing, or a code that
// is not 6 digits, there is no such address.
// A code that never changes could be found by trying, and the address may be easy to guess, so wrong tries are counted
// by the UTC day twice over:
//   - for each requester (an IPv4 address, or an IPv6 /64 block, which one home or server is given whole): after
//     REVIEW_TRIES wrong tries that requester is refused until the next day, the right code included. So one
//     connection alone cannot use up the day's tries;
//   - for everyone together: after REVIEW_TRIES_ALL wrong tries the address is refused for everyone until the next day.
//     So someone trying wrong codes from four or more connections can shut it for the rest of the UTC day, and a
//     reviewer then signs in the next day (docs/selling-desktop.md, part 10). A larger cap would make guessing easier.
//     That is what keeps guessing impractical however many addresses someone tries from: one code in a million at 20
//     tries a day takes 25,000 days, about 68 years, on average to find (and the owner changes it after each review);
//     and it is no more than an ordinary address allows (4 sign-in codes a day, 5 tries each).
// A refused try gets the same answer as a wrong code. Both counts are kept in memory before anything is awaited, so tries
// that arrive together are counted before any is answered, and in storage, so they outlive this copy of the script.
// The requester is stored only as a tag scrambled with the shop key and the day, for two days.
const REVIEW_TRIES = 5, REVIEW_TRIES_ALL = 20;
function review(env) {
  const email = cleanEmail(env.REVIEW_EMAIL), code = String(env.REVIEW_CODE || '').trim();
  return email && /^\d{6}$/.test(code) ? { email, code } : null;
}
const isReview = (env, email) => { const r = review(env); return !!r && r.email === email; };
// Who is asking: Cloudflare puts the visitor's address in CF-Connecting-IP (a visitor cannot set it). An IPv6 address
// counts by its first 64 bits.
function requesterOf(request) {
  const ip = String(request.headers.get('CF-Connecting-IP') || '').trim().toLowerCase().slice(0, 64);
  if (!ip.includes(':')) return ip || '?';
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1); // an IPv4 address written the IPv6 way (::ffff:1.2.3.4)
  const [a, b] = ip.split('::'), head = a ? a.split(':') : [], tail = b ? b.split(':') : [];
  const groups = b === undefined ? head : [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail];
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}
const reviewTag = async (env, day, who) => hex(await sha256(`vdex-review|${String(env.LICENCE_SHOP_KEY || '')}|${day}|${who}`)).slice(0, 24);
let reviewTries = { day: '', all: 0, by: new Map() };
async function checkReview(env, code, who) {
  const right = same(code, review(env).code), day = today();
  if (reviewTries.day !== day) reviewTries = { day, all: 0, by: new Map() };
  const t = reviewTries;
  if (t.all >= REVIEW_TRIES_ALL || (t.by.get(who) || 0) >= REVIEW_TRIES) return false; // refused, whatever the code
  if (!right) { t.all++; t.by.set(who, (t.by.get(who) || 0) + 1); }
  const allKey = 'rv:' + day, myKey = allKey + ':' + (await reviewTag(env, day, who));
  const [all, mine] = (await Promise.all([env.LICENCES.get(allKey), env.LICENCES.get(myKey)])).map(v => Number(v) || 0); // a storage error becomes a 500, never a sign-in
  if (all >= REVIEW_TRIES_ALL || mine >= REVIEW_TRIES) { t.all = Math.max(t.all, all); t.by.set(who, Math.max(t.by.get(who) || 0, mine)); return false; }
  if (right) return true;
  const keep = { expirationTtl: 2 * 86400 };
  await Promise.all([env.LICENCES.put(allKey, String(Math.max(all + 1, t.all)), keep), env.LICENCES.put(myKey, String(Math.max(mine + 1, t.by.get(who))), keep)])
    .catch(e => console.error('Could not store a wrong try for the review address: ' + e.message)); // it stays counted here
  return false;
}
async function webVerify(request, env) {
  if (!(await webReady(env))) return json(503, { error: 'not-ready' });
  const b = await readJson(request), email = cleanEmail(b && b.email), code = String((b && b.code) || '').replace(/\D/g, '');
  if (!email || code.length !== 6) return json(400, { error: 'invalid' });
  if (!(isReview(env, email) ? await checkReview(env, code, requesterOf(request)) : await checkCode(env, email, code))) return json(400, { error: 'wrong-code' });
  const list = await licencesFor(env, email); if (!list.length) return json(403, { error: 'no-licence' });
  const token = await tokenFor(await shopKey(env), { email }, list[0], b);
  return json(200, { ok: true, token, licence: shownLicence(list[0], email) });
}
// About once a day: is the signed-in licence still good? Answers with a new token every time (another licence's when
// it moved): the page counts its 90 days without a check from the time signed in it, never from a time it keeps itself.
async function webCheck(request, env) {
  const b = await readJson(request), v = b && (await webToken(env, b.token));
  if (!v) return json(401, { error: 'signed-out' });
  if (!env.LICENCES) return json(503, { error: 'not-ready' });
  const key = await shopKey(env); if (!key) return json(503, { error: 'not-ready' });
  const list = await licencesForKey(env, identityKey(v), v.email), l = list.find(x => x.ref === v.ref) || list[0];
  if (!l) return json(403, { error: (await env.LICENCES.get('x:' + v.ref)) ? 'cancelled' : (await endedFor(env, v)) ? 'expired' : 'signed-out' });
  const token = await tokenFor(key, identityOf(v), l, b);
  return json(200, { ok: true, licence: shownLicence(l, l.email || v.email || ''), token });
}
// Whether the token's licence is still linked but past its end date (a free licence given until a date).
async function endedFor(env, v) {
  const rec = await env.LICENCES.get(identityKey(v), 'json').catch(() => null), l = rec && Array.isArray(rec.licences) && rec.licences.find(x => x.ref === v.ref);
  return !!(l && l.expires && Date.now() >= Date.parse(l.expires + 'T00:00:00Z') + DAY);
}
// The Google Play app takes one of the licence's places, like a computer. When that licence is full and the same email
// has another licence with room, the phone goes there instead (and gets a token for it).
async function webActivate(request, env) {
  const b = await readJson(request), v = b && (await webToken(env, b.token));
  if (!v) return json(401, { error: 'signed-out' });
  if (!b.install || !validInstall(b.install)) return json(400, { error: 'invalid' });
  if (!env.LICENCES) return json(503, { error: 'not-ready' });
  const key = await shopKey(env); if (!key) return json(503, { error: 'not-ready' });
  const os = OS.has(b.os) ? b.os : 'Android';
  const list = await licencesForKey(env, identityKey(v), v.email);
  let l = list.find(x => x.ref === v.ref);
  if (!l && !list.length) return json(403, { error: (await env.LICENCES.get('x:' + v.ref)) ? 'cancelled' : (await endedFor(env, v)) ? 'expired' : 'signed-out' });
  if (!l) { // the signed-in licence ended or was refunded, but the email has another: carry on with that one, as /check does
    l = list[0];
    const res = await takeSeat(env, key, l.ref, l.seats || 3, { install: b.install, os, release: b.release, ...clockOf(b) });
    return json(res.status, { ...(await res.json()), token: await tokenFor(key, identityOf(v), l, b), licence: shownLicence(l, v.email || '') });
  }
  if (!b.release && list.length > 1) {
    const r = await seats(env, l.ref), tag = await tagOf(b.install);
    const room = r.computers.some(c => isInstall(c, b.install, tag)) || r.computers.length < (l.seats || 3);
    for (const other of room ? [] : list) {
      if (other.ref === l.ref) continue;
      const o = await seats(env, other.ref);
      if (o.computers.some(c => isInstall(c, b.install, tag)) || o.computers.length < (other.seats || 3)) {
        const res = await takeSeat(env, key, other.ref, other.seats || 3, { install: b.install, os, ...clockOf(b) });
        const body = await res.json();
        return json(res.status, { ...body, token: await tokenFor(key, identityOf(v), other, b), licence: shownLicence(other, v.email || '') });
      }
    }
  }
  return takeSeat(env, key, l.ref, l.seats || 3, { install: b.install, os, release: b.release, ...clockOf(b) }, v.email);
}

/* ---------------------------- the App Store ---------------------------- */
// The iPhone app sells the licence through Apple (a one-off 'app.crowmade.vdex.licence'). Apple signs the purchase;
// the app sends that signature here, and it becomes an ordinary licence under the shop key, known by the purchase's
// original transaction id (a:<id> → the licences, like e:<email>), with the phone taking one of its places and a
// sign-in token like the website's. A refund or a revocation that Apple notifies cancels it, as a Stripe refund does.
const APPLE_PRODUCT = 'app.crowmade.vdex.licence';
const appleReady = async env => !!(env.LICENCES && env.APPLE_BUNDLE_ID && (await shopKey(env)));
const appleOpts = env => (env.APPLE_ROOT_CA ? { root: Uint8Array.from(atob(env.APPLE_ROOT_CA), c => c.charCodeAt(0)) } : {}); // APPLE_ROOT_CA: the tests' own root; never set it on the real Worker
// Sandbox purchases (TestFlight, the owner's testers, App Review) get refs and records of their own: one can never unlock
// or cancel a real licence.
async function refForApple(id, sandbox = false) { const h = await sha256((sandbox ? 'vdex-apple-sandbox|' : 'vdex-apple|') + id); const serial = new DataView(h.buffer).getUint32(0) || 1; return { serial, ref: codes.refOf(SHOP_KID, serial) }; }
const appleIdOf = (id, sandbox) => (sandbox ? 's:' : '') + id;
// A verified transaction → is it a purchase of the licence in this app? Returns the problem, or the purchase's id.
function applePurchase(tx, env) {
  if (!tx || tx.bundleId !== env.APPLE_BUNDLE_ID) return { error: 'not-ours' };
  if (tx.productId !== APPLE_PRODUCT || (tx.type && tx.type !== 'Non-Consumable')) return { error: 'not-licence' };
  if (tx.environment === 'Sandbox' && env.APPLE_ALLOW_SANDBOX !== 'on') return { error: 'sandbox' };
  if (tx.revocationDate) return { error: 'revoked' };
  const id = String(tx.originalTransactionId || ''); if (!/^\d{1,40}$/.test(id)) return { error: 'invalid' };
  return { id, purchased: Number(tx.originalPurchaseDate || tx.purchaseDate) || Date.now(), sandbox: tx.environment === 'Sandbox' };
}
async function appleClaim(request, env) {
  if (!(await appleReady(env))) return json(503, { error: 'not-ready' });
  const b = await readJson(request, 64000); if (!b || typeof b.jws !== 'string') return json(400, { error: 'invalid' });
  let tx; try { tx = await verifyAppleJws(b.jws, appleOpts(env)); } catch (e) { return json(400, { error: 'bad-signature', detail: e.message }); }
  const p = applePurchase(tx, env); if (p.error) return json(p.error === 'revoked' ? 403 : 400, { error: p.error });
  const key = await shopKey(env), { serial, ref } = await refForApple(p.id, p.sandbox), aid = appleIdOf(p.id, p.sandbox);
  if (await env.LICENCES.get('x:' + ref)) return json(403, { error: 'cancelled' });
  const code = await codes.signCode(key, SHOP_KID, { serial, name: 'App Store customer', email: '', issued: today(p.purchased) });
  const v = await readCode(code); if (!v) return json(500, { error: 'server' });
  const akey = 'a:' + aid, rec = (await env.LICENCES.get(akey, 'json')) || {};
  const list = Array.isArray(rec.licences) ? rec.licences : [];
  // A sandbox purchase (TestFlight, the owner's testers, App Review) licenses the phone for 30 days and nothing else: no desktop code, no email.
  if (!list.some(l => l.ref === ref)) { list.push({ ref, seats: v.licence.seats || 3, name: v.licence.name || '', comp: false, expires: p.sandbox ? today(Date.now() + 30 * DAY) : '' }); await env.LICENCES.put(akey, JSON.stringify({ licences: list.slice(-20), purchased: p.purchased })); }
  const l = list.find(x => x.ref === ref);
  if (l.expires && Date.now() >= Date.parse(l.expires + 'T00:00:00Z') + DAY) return json(403, { error: 'expired' });
  // An App Store purchase works on every iPhone and iPad of the Apple Account (Apple's standard licence), so none of them
  // takes one of the licence's 3 places: those are for its other devices (computers, the Android app, an email sign-in).
  // The desktop code too (with the email once one is added): the same licence on a computer, under Enter licence code.
  const desktopCode = p.sandbox ? undefined : await codes.signCode(key, SHOP_KID, { serial, name: l.name || 'App Store customer', email: l.email || '', issued: today(p.purchased) });
  return json(200, { ok: true, appleDevices: true, token: await tokenFor(key, { apple: aid }, l, b), licence: shownLicence(l, l.email || ''), ...(desktopCode ? { code: desktopCode } : {}) });
}
// The desktop code of an App Store licence, on demand (the app keeps none): for Enter licence code on a computer.
async function appleCode(request, env) {
  if (!(await appleReady(env))) return json(503, { error: 'not-ready' });
  const b = await readJson(request), v = b && (await webToken(env, b.token));
  if (!v || !v.apple) return json(401, { error: 'signed-out' });
  if (v.apple.startsWith('s:')) return json(403, { error: 'sandbox' });
  const rec = (await env.LICENCES.get('a:' + v.apple, 'json')) || {}, l = (Array.isArray(rec.licences) ? rec.licences : []).find(x => x.ref === v.ref);
  if (!l) return json(403, { error: 'signed-out' });
  if (await env.LICENCES.get('x:' + v.ref)) return json(403, { error: 'cancelled' });
  const { serial } = await refForApple(v.apple, false);
  return json(200, { ok: true, code: await codes.signCode(await shopKey(env), SHOP_KID, { serial, name: l.name || 'App Store customer', email: l.email || '', issued: today(rec.purchased || Date.now()) }) });
}
// An App Store buyer adds an email address: a 6-digit code goes to it (as a sign-in does) and, typed in, the address
// is linked to the licence, so the same person signs in on the website and in the Android app with it, and the
// desktop code carries it. Only the purchase's own sign-in (the app's token) can add one.
const EMAILS_PER_PURCHASE = 3; // codes one purchase may send a day (to any addresses): the day's emails are everyone's
async function appleEmailStart(request, env) {
  if (!(await appleReady(env)) || !(await webReady(env))) return json(503, { error: 'not-ready' });
  const b = await readJson(request), v = b && (await webToken(env, b.token));
  if (!v || !v.apple) return json(401, { error: 'signed-out' });
  if (v.apple.startsWith('s:')) return json(403, { error: 'sandbox' });
  const email = cleanEmail(b.email); if (!email) return json(400, { error: 'invalid-email' });
  if (!(await licencesForKey(env, identityKey(v))).some(l => l.ref === v.ref)) return json(403, { error: 'cancelled' });
  const dayKey = 'm:' + today(), usedToday = Number(await env.LICENCES.get(dayKey)) || 0;
  if (usedToday >= emailsPerDay(env)) return json(503, { error: 'busy' });
  const mine = 'ae:' + v.apple + ':' + today(), sentByMe = Number(await env.LICENCES.get(mine)) || 0;
  if (sentByMe >= EMAILS_PER_PURCHASE) return json(503, { error: 'busy' });
  const sent = await sendCodeTo(env, email, usedToday);
  if (sent === 'email-failed') return json(502, { error: 'email-failed' });
  if (sent === 'ok') await env.LICENCES.put(mine, String(sentByMe + 1), { expirationTtl: 2 * 86400 }).catch(() => {});
  return json(200, { ok: true });
}
async function appleEmailVerify(request, env) {
  if (!(await appleReady(env))) return json(503, { error: 'not-ready' });
  const b = await readJson(request), v = b && (await webToken(env, b.token));
  if (!v || !v.apple) return json(401, { error: 'signed-out' });
  if (v.apple.startsWith('s:')) return json(403, { error: 'sandbox' });
  const email = cleanEmail(b.email), code = String((b && b.code) || '').replace(/\D/g, '');
  if (!email || code.length !== 6) return json(400, { error: 'invalid' });
  if (!(await checkCode(env, email, code))) return json(400, { error: 'wrong-code' });
  const akey = 'a:' + v.apple, rec = (await env.LICENCES.get(akey, 'json')) || {}, list = Array.isArray(rec.licences) ? rec.licences : [];
  const l = list.find(x => x.ref === v.ref); if (!l) return json(403, { error: 'signed-out' });
  if (await env.LICENCES.get('x:' + v.ref)) return json(403, { error: 'cancelled' });
  l.email = email; await env.LICENCES.put(akey, JSON.stringify({ ...rec, licences: list }));
  await linkEmail(env, email, l);
  const key = await shopKey(env), { serial } = await refForApple(v.apple.replace(/^s:/, ''), v.apple.startsWith('s:'));
  const desktopCode = await codes.signCode(key, SHOP_KID, { serial, name: l.name || 'App Store customer', email, issued: today(rec.purchased || Date.now()) });
  return json(200, { ok: true, licence: shownLicence(l, email), code: desktopCode });
}
// App Store Server Notifications (version 2): Apple posts a signed payload; a refund or revocation cancels the licence.
async function appleNotify(request, env) {
  if (!(await appleReady(env))) return json(503, { error: 'not-ready' });
  const b = await readJson(request, 200000); if (!b || typeof b.signedPayload !== 'string') return json(400, { error: 'invalid' });
  let note; try { note = await verifyAppleJws(b.signedPayload, appleOpts(env)); } catch (e) { return json(400, { error: 'bad-signature', detail: e.message }); }
  const d = note.data || {};
  if (d.bundleId && d.bundleId !== env.APPLE_BUNDLE_ID) return json(200, { ignored: 'not-ours' });
  let tx = null; if (typeof d.signedTransactionInfo === 'string') { try { tx = await verifyAppleJws(d.signedTransactionInfo, appleOpts(env)); } catch (e) { return json(400, { error: 'bad-signature', detail: e.message }); } }
  const id = tx && /^\d{1,40}$/.test(String(tx.originalTransactionId || '')) ? String(tx.originalTransactionId) : '';
  if (!id || (tx.productId && tx.productId !== APPLE_PRODUCT)) return json(200, { ignored: 'not-licence' });
  const { ref } = await refForApple(id, (tx.environment || d.environment) === 'Sandbox');
  if (note.notificationType === 'REFUND' || note.notificationType === 'REVOKE') { await env.LICENCES.put('x:' + ref, JSON.stringify({ why: note.notificationType === 'REFUND' ? 'refund' : 'revoked', at: Date.now() })); return json(200, { ok: true, cancelled: 1 }); }
  if (note.notificationType === 'REFUND_REVERSED') { await env.LICENCES.delete('x:' + ref); return json(200, { ok: true, restored: 1 }); }
  return json(200, { ignored: note.notificationType || 'unknown' });
}
async function webRelease(request, env) {
  const b = await readJson(request), v = b && (await webToken(env, b.token));
  if (!v || !b.install || !validInstall(b.install)) return json(400, { error: 'invalid' });
  if (!env.LICENCES) return json(503, { error: 'not-ready' });
  const rec = await seats(env, v.ref), tag = await tagOf(b.install);
  if (!rec.computers.some(c => isInstall(c, b.install, tag))) return json(404, { error: 'not-listed' });
  await env.LICENCES.put('c:' + v.ref, JSON.stringify({ computers: rec.computers.filter(c => !isInstall(c, b.install, tag)), swaps: rec.swaps }));
  if (pastFirstWeek(rec.computers)) await codeSeat(env, v.ref, 'free', ''); // the weekly check: a seat let go (§10.13)
  return json(200, { ok: true });
}
async function sendSignIn(env, email, code) {
  const text = `Your code to sign in to Vdex is ${code}\n\nIt works for 15 minutes. If you did not ask to sign in, ignore this email: nobody can sign in without this code.\n`;
  const html = `<p>Your code to sign in to Vdex is</p><p style="font:28px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:4px;font-weight:700">${code}</p><p>It works for 15 minutes. If you did not ask to sign in, ignore this email: nobody can sign in without this code.</p>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || 'Vdex <licences@vdex.crowmade.app>', to: [email], ...(env.REPLY_TO ? { reply_to: env.REPLY_TO } : {}), subject: `${code} is your Vdex sign-in code`, text, html }),
  }).catch(() => null);
  if (res && res.ok) return true;
  console.error('Resend answered ' + (res ? res.status : 'nothing') + ' for a sign-in code');
  return false;
}

/* ------------------------------ the owner ------------------------------- */
// Vdex Buyers, the owner's buyer book (buyers/, on the owner's own computer), signs these two as it signs the others.
//
// orders: the shop's paid orders, a page at a time ({ link, after } from the last answer's `next`), each with its
// licence ref and whether that is cancelled, so the book can tell which code a Stripe payment bought. Codes are not
// listed; { session } gives one order with the code the buyer got (the thank-you page's), for "Show the code".
const CS_ID = /^cs_(live|test)_[A-Za-z0-9]{10,250}$/;
async function orderOf(s, env) {
  const d = s.customer_details || {}, ref = (await refForSession(s.id)).ref;
  const pi = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent && s.payment_intent.id;
  return { session: s.id, created: today((Number(s.created) || 0) * 1000), name: codes.fitText(d.name || ''), email: String(d.email || '').trim().toLowerCase().slice(0, 254),
    amount: Number.isFinite(s.amount_total) ? s.amount_total : null, currency: String(s.currency || ''), tax: s.total_details && Number.isFinite(s.total_details.amount_tax) ? s.total_details.amount_tax : null,
    paid: String(s.payment_status || ''), pi: pi || '', link: String(s.payment_link || ''), ref, cancelled: (await env.LICENCES.get('x:' + ref, 'json')) || null };
}
// Each request carries a nonce and is answered once, as mail's are: a signed request seen by someone else (a proxy, a
// log) cannot be used again to read buyers' names and emails, or a code.
async function useNonce(v, env) {
  if (typeof v.nonce !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(v.nonce)) return json(400, { error: 'bad-nonce' }, CORS);
  if (await env.LICENCES.get('mn:' + v.nonce)) return json(409, { error: 'replayed' }, CORS);
  await env.LICENCES.put('mn:' + v.nonce, '1', { expirationTtl: 1200 }); // longer than the 10 minutes a signed request is good for
  return null;
}
async function adminOrders(v, env) {
  if (!selling(env)) return json(503, { error: 'not-selling' }, CORS);
  if (!env.LICENCES) return json(503, { error: 'not-ready' }, CORS);
  const used = await useNonce(v, env); if (used) return used;
  if (v.session !== undefined) {
    if (!CS_ID.test(String(v.session))) return json(400, { error: 'bad-session' }, CORS);
    const s = await stripeGet(env, 'checkout/sessions/' + encodeURIComponent(v.session));
    const r = await licenceForSession(s, env);
    if (r.error) return json(r.error === 'not-ready' ? 503 : 404, { error: r.error }, CORS);
    return json(200, { ok: true, order: await orderOf(s, env), code: r.code }, CORS);
  }
  const links = paymentLinks(env), i = v.link === undefined ? 0 : v.link;
  if (!Number.isInteger(i) || i < 0 || i >= links.length) return json(400, { error: 'bad-link' }, CORS);
  if (v.after !== undefined && !CS_ID.test(String(v.after))) return json(400, { error: 'bad-after' }, CORS);
  const list = await stripeGet(env, `checkout/sessions?payment_link=${encodeURIComponent(links[i])}&status=complete&limit=100${v.after ? '&starting_after=' + encodeURIComponent(v.after) : ''}`);
  if (!list) return json(502, { error: 'stripe' }, CORS);
  const data = (Array.isArray(list.data) ? list.data : []).filter(s => s && CS_ID.test(String(s.id)) && s.payment_link === links[i]);
  const orders = []; for (const s of data) orders.push(await orderOf(s, env));
  const last = Array.isArray(list.data) && list.data.length ? list.data[list.data.length - 1].id : '';
  const next = list.has_more && CS_ID.test(String(last)) ? { link: i, after: last } : i + 1 < links.length ? { link: i + 1 } : null;
  return json(200, { ok: true, orders, next }, CORS);
}

// mail: emails a licence code from Vdex's licence address. Only fixed texts, and only ever to the address written inside
// the code (a code that checks out against the keys built in; for a purchase, the code re-made from its Checkout
// Session, so the address that paid): a request naming a recipient, subject or text is refused, so even the owner's key
// cannot send anything else to anyone else. Each request carries a nonce and is sent once (Resend keeps the same
// idempotency key for a day); at most 3 a day to one address and OWNER_MAILS_PER_DAY (20) in all.
const MAIL_FIELDS = new Set(['op', 'at', 'nonce', 'kind', 'code', 'session']);
const MAILS_TO_ONE = 3;
const ownerMailsPerDay = env => { const n = Math.floor(Number(env.OWNER_MAILS_PER_DAY)); return n >= 1 && n <= 90 ? n : 20; };
function licenceMail(kind, lic, web) {
  const first = String(lic.name || '').trim().split(/\s+/)[0] || '';
  const hello = first ? `Hello ${first},` : 'Hello,';
  const opening = { gift: 'Here is your Vdex licence, a gift from Vdex.', licence: 'Here is your Vdex licence code.', purchase: 'Thank you for buying Vdex. Here is your licence code again.' }[kind];
  const subject = { gift: 'A Vdex licence for you', licence: 'Your Vdex licence code', purchase: 'Your Vdex licence code (again)' }[kind];
  const until = lic.expires ? ` It works until ${lic.expires}.` : '';
  const how = 'open Vdex on your computer, go to Settings → General → About & Licence → Enter licence code, paste the whole code and press Activate.';
  const webLine = web ? ` On the website (${SITE}) and in the Android app, sign in with this email address instead.` : '';
  const text = `${hello}\n\n${opening}\n\nYour licence code:\n\n${lic.code}\n\nTo use it: ${how}${webLine} It works on up to ${lic.seats} of your own devices.${until}\n\nDownload Vdex: ${SITE}/download.html\n\nKeep this email: it is your copy of the code. If you need help, reply to it.\n`;
  const html = `<p>${esc(hello)}</p><p>${esc(opening)}</p><p>Your licence code:</p><p style="font:15px/1.5 ui-monospace,Menlo,Consolas,monospace;word-break:break-all;background:#f4efe6;padding:12px;border-radius:8px">${esc(lic.code)}</p><p>To use it: open Vdex on your computer, go to <b>Settings → General → About &amp; Licence → Enter licence code</b>, paste the whole code and press <b>Activate</b>.${web ? ` On <a href="${SITE}/">the website</a> and in the Android app, sign in with this email address instead.` : ''} It works on up to ${Number(lic.seats) || 3} of your own devices.${esc(until)}</p><p><a href="${SITE}/download.html">Download Vdex</a></p><p>Keep this email: it is your copy of the code. If you need help, reply to it.</p>`;
  return { subject, text, html };
}
async function adminMail(v, env) {
  if (Object.keys(v).some(k => !MAIL_FIELDS.has(k))) return json(400, { error: 'bad-mail' }, CORS);
  if (!['gift', 'licence', 'purchase'].includes(v.kind)) return json(400, { error: 'bad-kind' }, CORS);
  if (typeof v.nonce !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(v.nonce)) return json(400, { error: 'bad-nonce' }, CORS);
  if (v.kind === 'purchase' ? v.code !== undefined || v.session === undefined : v.session !== undefined) return json(400, { error: 'bad-mail' }, CORS);
  if (!env.RESEND_API_KEY) return json(503, { error: 'no-mail' }, CORS);
  if (!env.LICENCES) return json(503, { error: 'not-ready' }, CORS);
  let text = v.code;
  if (v.kind === 'purchase') {
    if (!selling(env)) return json(503, { error: 'not-selling' }, CORS);
    if (!CS_ID.test(String(v.session))) return json(400, { error: 'bad-session' }, CORS);
    const r = await licenceForSession(await stripeGet(env, 'checkout/sessions/' + encodeURIComponent(v.session)), env);
    if (r.error) return json(r.error === 'not-ready' ? 503 : 404, { error: r.error }, CORS);
    text = r.code;
  }
  const r = await readCode(text);
  if (!r) return json(400, { error: 'bad-code' }, CORS);
  const lic = r.licence;
  if (v.kind === 'gift' && !(lic.comp && codes.OWNER_KIDS.includes(lic.kid))) return json(400, { error: 'bad-code' }, CORS);
  if (r.status !== 'valid') return json(400, { error: 'expired' }, CORS);
  const to = cleanEmail(lic.email); if (!to) return json(400, { error: 'no-email' }, CORS);
  if (await env.LICENCES.get('x:' + lic.ref)) return json(409, { error: 'cancelled' }, CORS);
  if (await env.LICENCES.get('mn:' + v.nonce)) return json(409, { error: 'replayed' }, CORS);
  await env.LICENCES.put('mn:' + v.nonce, '1', { expirationTtl: 1200 }); // longer than the 10 minutes a signed request is good for
  // The limits are counted before sending: each email first takes a place of its own (a key per nonce), then counts the
  // places taken; past the limit it gives its place back and is refused. So requests at the same time cannot all slip
  // under the limit, and a send that fails still counts.
  const day = today(), allKey = `mo:${day}:`, oneKey = `mr:${hex(await sha256('vdex-mail|' + to))}:${day}:`, most = ownerMailsPerDay(env);
  const count = async prefix => { let n = 0, cursor; do { const l = await env.LICENCES.list({ prefix, cursor }); n += l.keys.length; cursor = l.list_complete ? undefined : l.cursor; } while (cursor); return n; };
  await env.LICENCES.put(allKey + v.nonce, '1', { expirationTtl: 2 * 86400 });
  await env.LICENCES.put(oneKey + v.nonce, '1', { expirationTtl: 2 * 86400 });
  const all = await count(allKey), one = await count(oneKey);
  if (all > most || one > MAILS_TO_ONE) {
    await env.LICENCES.delete(allKey + v.nonce); await env.LICENCES.delete(oneKey + v.nonce);
    return all > most ? json(429, { error: 'limited', limit: most, per: 'day' }, CORS) : json(429, { error: 'limited', limit: MAILS_TO_ONE, per: 'address' }, CORS);
  }
  const m = licenceMail(v.kind, lic, await webReady(env));
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'vdex-mail-' + v.nonce },
    body: JSON.stringify({ from: env.MAIL_FROM || 'Vdex <licences@vdex.crowmade.app>', to: [to], ...(env.REPLY_TO ? { reply_to: env.REPLY_TO } : {}), subject: m.subject, text: m.text, html: m.html }),
  }).catch(() => null);
  if (!res || !(res.ok || res.status === 409)) { console.error('Resend answered ' + (res ? res.status : 'nothing') + ' for an owner\'s email'); return json(502, { error: 'email-failed' }, CORS); }
  console.log(`mail ${v.kind} ${lic.ref}`);
  return json(200, { ok: true, to, ref: lic.ref, ...(res.status === 409 ? { already: true } : {}) }, CORS);
}

// Requests from the generator page, signed with the owner's key (1, or the spare 9) and good for 10 minutes.
async function admin(request, env) {
  const b = await readJson(request);
  const v = b && (await codes.readNote('admin', b, { keys: KEYS, signers: codes.OWNER_KIDS }));
  if (!v) return json(403, { error: 'not-signed' }, CORS);
  if (!Number.isFinite(v.at) || Math.abs(Date.now() - v.at) > 10 * 60e3) return json(403, { error: 'stale', now: Date.now() }, CORS);
  if (v.op === 'orders') return await adminOrders(v, env); // Vdex Buyers (buyers/): these two take no ref
  if (v.op === 'mail') return await adminMail(v, env);
  if (!/^\d{1,3}:\d{1,10}$/.test(String(v.ref))) return json(400, { error: 'bad-ref' }, CORS);
  if (!env.LICENCES) return json(503, { error: 'not-ready' }, CORS);
  const ref = v.ref;
  if (v.op === 'clear') await env.LICENCES.delete('c:' + ref);
  else if (v.op === 'cancel') await env.LICENCES.put('x:' + ref, JSON.stringify({ why: 'owner', at: Date.now() }));
  else if (v.op === 'restore') await env.LICENCES.delete('x:' + ref);
  else if (v.op === 'link') { // a free code's email, so its owner can sign in on the website
    const r = await readCode(v.code);
    if (!r || r.licence.ref !== ref || !cleanEmail(r.licence.email)) return json(400, { error: 'bad-code' }, CORS);
    await linkEmail(env, r.licence.email, r.licence);
  } else if (v.op !== 'look') return json(400, { error: 'bad-op' }, CORS);
  const rec = await seats(env, ref), x = await env.LICENCES.get('x:' + ref, 'json').catch(() => null);
  return json(200, { ok: true, ref, computers: await shown(rec.computers), swaps: rec.swaps.length, cancelled: x || null }, CORS);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname, m = request.method;
    if (p === '/org' || p.startsWith('/org/')) return handleOrg(request, env, ctx);
    if (p === '/google/token') return handleGoogleToken(request, env, requesterOf(request)); // never throws, and logs nothing
    if (p === '/ical') return handleIcal(request, requesterOf(request)); // never throws, and logs nothing
    try {
      if (p === '/buy') {
        const to = String(env.BUY_URL || '');
        if (m === 'GET' && /^https:\/\/[^/\s]+\/\S*$/.test(to)) return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });
        return page(200, 'Vdex licence', '<h1>The Vdex licence is not on sale yet</h1><p>A licence will cost 20 USD once, for up to 3 of your own devices. Until then, <a href="/index.html">use Vdex in your web browser</a>.</p>');
      }
      if (p === '/licence/price' && m === 'GET') {
        // Cloudflare says which country the request comes from; the page shows that country's total, if it has one.
        const country = /^[A-Z]{2}$/.test(String(request.cf && request.cf.country)) ? request.cf.country : '';
        return json(200, { price: PRICE.toFixed(2), currency: 'USD', country, taxed: withTax(country) });
      }
      if (p === '/licence/thanks' && m === 'GET') return await thanks(url, env);
      if (p === '/licence/stripe-webhook' && m === 'POST') return await webhook(request, env);
      if (p === '/licence/activate' && m === 'POST') return await activate(request, env);
      if (p === '/licence/release' && m === 'POST') return await release(request, env);
      if (p === '/licence/web/status' && m === 'GET') return await webStatus(env);
      if (p === '/licence/web/start' && m === 'POST') return await webStart(request, env);
      if (p === '/licence/web/verify' && m === 'POST') return await webVerify(request, env);
      if (p === '/licence/web/check' && m === 'POST') return await webCheck(request, env);
      if (p === '/licence/web/activate' && m === 'POST') return await webActivate(request, env);
      if (p === '/licence/web/release' && m === 'POST') return await webRelease(request, env);
      if (p === '/licence/web/forget' && m === 'POST') return await webForget(request, env);
      if (p === '/licence/owner/forget' && forgetSecret(env)) return m === 'OPTIONS' ? new Response(null, { status: 204, headers: CORS }) : m === 'POST' ? await ownerForget(request, env) : json(405, { error: 'method' }, CORS);
      if (p === '/licence/apple/status' && m === 'GET') return json(200, { on: await appleReady(env), product: APPLE_PRODUCT }, { 'Cache-Control': 'public, max-age=300' });
      if (p === '/licence/apple/claim' && m === 'POST') return await appleClaim(request, env);
      if (p === '/licence/apple/notify' && m === 'POST') return await appleNotify(request, env);
      if (p === '/licence/apple/email' && m === 'POST') return await appleEmailStart(request, env);
      if (p === '/licence/apple/email/verify' && m === 'POST') return await appleEmailVerify(request, env);
      if (p === '/licence/apple/code' && m === 'POST') return await appleCode(request, env);
      if (p === '/licence/admin') return m === 'OPTIONS' ? new Response(null, { status: 204, headers: CORS }) : m === 'POST' ? await admin(request, env) : json(405, { error: 'method' }, CORS);
      if (p.startsWith('/licence/')) return json(404, { error: 'not-found' });
    } catch (e) {
      console.error(e && e.stack || e);
      return p.startsWith('/licence/') && p !== '/licence/thanks' ? json(500, { error: 'server' }) : page(500, 'Something went wrong', '<h1>Something went wrong</h1><p>Try again in a minute.</p>');
    }
    return env.ASSETS.fetch(request);
  },
};
export { licenceForSession, refForSession, tagOf, cleanEmail };
// What the organisation routes take from here (cloudflare/org/auth.mjs), and the three objects Cloudflare binds.
export { requesterOf, json, isReview, checkReview, shopKey };
export { Team, Mailbox, Meter };
