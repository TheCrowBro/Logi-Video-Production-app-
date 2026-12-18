// Vdex Buyers' two owner-signed operations on the licence server (cloudflare/worker.mjs, /licence/admin):
//   orders  the shop's paid Checkout Sessions, page by page, each with its licence ref and whether it is cancelled
//           (and, for one session, the code the buyer got), so the book can match a Stripe payment to its code;
//   mail    emails a licence code from Vdex's licence address through Resend, with fixed texts only, to the address
//           written inside the code (never one the request names), once per nonce, and a few a day at most.
// Run in Cloudflare's own runtime (Miniflare) with Stripe and Resend faked, as spec 102 does.
const fs = require('fs');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const REPO = path.resolve(__dirname, '../..');
const NM = path.join(REPO, 'cloudflare/node_modules');
const codes = require(path.join(ROOT, 'desktop/licence-codes.js'));

(async () => {
  if (!fs.existsSync(path.join(NM, 'miniflare'))) { console.log('FAIL the Worker spec needs Wrangler\'s runtime — run: npm ci --prefix cloudflare'); process.exit(1); }
  const esbuild = require(path.join(NM, 'esbuild'));
  const { Miniflare, convertV4MiniflareOptions } = require(path.join(NM, 'miniflare'));
  const open = [];
  try {
    const owner = await codes.newKeyPair(), shop = await codes.newKeyPair(), spare = await codes.newKeyPair(), stranger = await codes.newKeyPair();
    const KEYS = { 1: owner.publicKey, 2: shop.publicKey, 9: spare.publicKey };
    const key = p => codes.importPrivate(codes.b64u.enc(p.pkcs8));
    const ownerKey = await key(owner), shopKey = await key(shop), spareKey = await key(spare), strangerKey = await key(stranger);
    const out = await esbuild.build({ entryPoints: [path.join(ROOT, 'cloudflare/worker.mjs')], bundle: true, format: 'esm', platform: 'browser', conditions: ['workerd', 'worker', 'browser'], write: false, logLevel: 'silent',
      plugins: [{ name: 'test-keys', setup(b) { b.onLoad({ filter: /licence-keys\.json$/ }, () => ({ contents: JSON.stringify(KEYS), loader: 'json' })); } }] });
    const script = out.outputFiles[0].text;
    // The shop's ref for an order, as cloudflare/worker.mjs refForSession makes it (also checked below against the code
    // the thank-you page shows for the same session).
    const refForSession = async id => { const h = require('crypto').createHash('sha256').update('vdex-order|' + id).digest(); return { ref: codes.refOf(2, h.readUInt32BE(0) || 1) }; };

    const calls = [];
    const sessions = new Map();
    const T = Date.parse('2026-11-02T12:00:00Z') / 1000;
    const session = (id, link, extra = {}) => ({ id, object: 'checkout.session', status: 'complete', payment_status: 'paid', payment_link: link, created: T, amount_total: 2400, currency: 'usd', total_details: { amount_tax: 400 }, payment_intent: 'pi_' + id.slice(-14), customer_details: { name: 'Pat Buyer', email: 'Pat@Example.com' }, ...extra });
    for (let i = 0; i < 3; i++) { const id = `cs_test_oldLink00000000000${i}`; sessions.set(id, session(id, 'plink_old', { customer_details: { name: 'Old ' + i, email: `old${i}@example.com` } })); }
    for (let i = 0; i < 2; i++) { const id = `cs_test_newLink00000000000${i}`; sessions.set(id, session(id, 'plink_vdex', { customer_details: { name: 'New ' + i, email: `new${i}@example.com` } })); }
    sessions.set('cs_test_otherShop0000000000', session('cs_test_otherShop0000000000', 'plink_somebody_else'));
    let resendStatus = 200;
    const outbound = async request => {
      const u = new URL(request.url), body = request.method === 'POST' ? await request.text() : '';
      calls.push({ url: u.href, method: request.method, headers: Object.fromEntries(request.headers), body });
      if (u.hostname === 'api.stripe.com') {
        if (request.headers.get('authorization') !== 'Bearer rk_test_key') return new Response('{"error":{}}', { status: 401 });
        const m = u.pathname.match(/^\/v1\/checkout\/sessions\/(cs_[A-Za-z0-9_]+)$/);
        if (m) return sessions.has(m[1]) ? Response.json(sessions.get(m[1])) : new Response('{"error":{}}', { status: 404 });
        if (u.pathname === '/v1/checkout/sessions') { // pages of 2, so paging is exercised
          const all = [...sessions.values()].filter(s => s.payment_link === u.searchParams.get('payment_link') && (!u.searchParams.get('status') || s.status === u.searchParams.get('status')));
          const after = u.searchParams.get('starting_after'), start = after ? all.findIndex(s => s.id === after) + 1 : 0;
          return Response.json({ object: 'list', data: all.slice(start, start + 2), has_more: start + 2 < all.length });
        }
      }
      if (u.hostname === 'api.resend.com') return new Response(JSON.stringify({ id: 'email_1' }), { status: resendStatus });
      return new Response('unexpected', { status: 599 });
    };
    const base = { LICENCE_SHOP_KEY: codes.b64u.enc(shop.pkcs8), STRIPE_SECRET_KEY: 'rk_test_key', STRIPE_PAYMENT_LINK: 'plink_old, plink_vdex', RESEND_API_KEY: 're_test', REPLY_TO: 'help@crowmade.app', WEB_SIGN_IN: 'on' };
    const make = env => { const m = new Miniflare(convertV4MiniflareOptions({ modules: true, script, compatibilityDate: '2026-10-01', kvNamespaces: ['LICENCES'], bindings: env, outboundService: outbound, serviceBindings: { ASSETS: () => new Response('static') } })); open.push(m); return m; };
    const mf = make(base);
    const SITE = 'https://vdex.crowmade.app';
    const post = (m, body) => m.dispatchFetch(SITE + '/licence/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const call = async (value, { m = mf, k = ownerKey, kid = 1 } = {}) => { const r = await post(m, await codes.signNote('admin', k, kid, { at: Date.now(), ...value })); return { status: r.status, cors: r.headers.get('access-control-allow-origin'), ...(await r.json()) }; };
    let n = 0; const nonce = () => 'nonce' + String(++n).padStart(12, '0') + 'ab';
    const mails = () => calls.filter(c => c.url === 'https://api.resend.com/emails');

    const gift = await codes.signCode(ownerKey, 1, { name: 'Robin Giftee', email: 'robin@example.com', comp: true, issued: '2026-12-01' });
    const giftRef = (await codes.verifyCode(gift, { keys: KEYS })).licence.ref;

    /* ------------------------------- mail ------------------------------- */
    const before = mails().length;
    const unsigned = await post(mf, { kid: 1, data: JSON.stringify({ op: 'mail', at: Date.now(), nonce: nonce(), kind: 'gift', code: gift }), sig: 'AAAA' });
    ok('mail: an unsigned request is refused', unsigned.status === 403 && (await unsigned.json()).error === 'not-signed');
    ok('mail: a request signed by the shop key or a stranger is refused', (await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift }, { k: shopKey, kid: 2 })).status === 403 && (await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift }, { k: strangerKey, kid: 1 })).status === 403);
    const staleMail = await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift, at: Date.now() - 3600e3 });
    ok('mail: an old signed request is refused as stale', staleMail.status === 403 && staleMail.error === 'stale');
    ok('mail: no nonce, or a short one, is refused', (await call({ op: 'mail', kind: 'gift', code: gift })).error === 'bad-nonce' && (await call({ op: 'mail', nonce: 'short', kind: 'gift', code: gift })).error === 'bad-nonce');
    const withTo = await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift, to: 'victim@example.net' });
    const withText = await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift, text: 'Click here' });
    ok('mail: a request naming a recipient, subject or text of its own is refused outright', withTo.status === 400 && withTo.error === 'bad-mail' && withText.error === 'bad-mail' && (await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift, subject: 'x' })).error === 'bad-mail' && (await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift, email: 'x@example.net' })).error === 'bad-mail');
    ok('mail: an unknown kind of email is refused', (await call({ op: 'mail', nonce: nonce(), kind: 'news', code: gift })).error === 'bad-kind');
    ok('mail: nothing was sent by any refused request', mails().length === before);

    const nGift = nonce();
    const sent = await call({ op: 'mail', nonce: nGift, kind: 'gift', code: gift }, { k: spareKey, kid: 9 });
    const m1 = mails().at(-1), b1 = m1 && JSON.parse(m1.body);
    ok('mail: a gift is sent (the spare key 9 signs it as well as key 1), and the answer says where it went', sent.status === 200 && sent.ok && sent.to === 'robin@example.com' && sent.ref === giftRef && sent.cors === '*', JSON.stringify(sent));
    ok('mail: …to the address inside the code, from Vdex\'s licence address, replies to REPLY_TO', b1 && JSON.stringify(b1.to) === '["robin@example.com"]' && b1.from === 'Vdex <licences@vdex.crowmade.app>' && b1.reply_to === 'help@crowmade.app');
    ok('mail: …with the gift\'s fixed subject and text holding the code and the first name', b1 && b1.subject === 'A Vdex licence for you' && b1.text.includes(gift) && /^Hello Robin,/.test(b1.text) && /a gift from Vdex/.test(b1.text) && b1.html.includes(gift));
    ok('mail: …and Resend is given the nonce as its idempotency key, so it is sent once', m1 && m1.headers['idempotency-key'] === 'vdex-mail-' + nGift);
    const again = await call({ op: 'mail', nonce: nGift, kind: 'gift', code: gift });
    ok('mail: the same nonce a second time is refused as replayed, and nothing more is sent', again.status === 409 && again.error === 'replayed' && mails().length === before + 1);

    const evil = await codes.signCode(ownerKey, 1, { name: '<b>Evil</b> "x"', email: 'evil@example.com', comp: true, issued: '2026-12-01' });
    await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: evil });
    const bE = JSON.parse(mails().at(-1).body);
    ok('mail: a free code\'s "licence" email has its own fixed subject, and a name with markup is escaped in the HTML', bE.subject === 'Your Vdex licence code' && !bE.html.includes('<b>Evil') && bE.html.includes('&lt;b&gt;Evil'));

    const paid = await codes.signCode(shopKey, 2, { serial: 77, name: 'Paid One', email: 'paid@example.com', issued: '2026-12-01' });
    ok('mail: a gift must be a free code made with the owner\'s key: a paid code is refused', (await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: paid })).error === 'bad-code');
    const notFree = await codes.signCode(ownerKey, 1, { name: 'Hand Sold', email: 'hand@example.com', comp: false, issued: '2026-12-01' });
    ok('mail: …and so is an owner-made code that is not marked free', (await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: notFree })).error === 'bad-code');
    const forged = await codes.signCode(strangerKey, 1, { name: 'Forged', email: 'forged@example.com', comp: true, issued: '2026-12-01' });
    ok('mail: a code that does not check out against the built-in keys is refused', (await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: forged })).error === 'bad-code' && (await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: 'VDEX-NOPE' })).error === 'bad-code');
    const noMail = await codes.signCode(ownerKey, 1, { name: 'No Address', email: '', comp: true, issued: '2026-12-01' });
    ok('mail: a code with no email address in it is refused', (await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: noMail })).error === 'no-email');
    const old = await codes.signCode(ownerKey, 1, { name: 'Ex Pired', email: 'ex@example.com', comp: true, issued: '2026-01-02', expires: '2026-02-01' });
    ok('mail: an expired code is refused', (await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: old })).error === 'expired');
    const cx = await codes.signCode(ownerKey, 1, { name: 'Can Celled', email: 'can@example.com', comp: true, issued: '2026-12-01' });
    await call({ op: 'cancel', ref: (await codes.verifyCode(cx, { keys: KEYS })).licence.ref });
    const cxr = await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: cx });
    ok('mail: a cancelled code is refused', cxr.status === 409 && cxr.error === 'cancelled');
    const sentSoFar = mails().length;

    // Limits: 3 a day to one address, 20 a day in all.
    let r3; for (let i = 0; i < 3; i++) r3 = await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: gift });
    const fourth = await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: gift });
    ok('mail: at most 3 a day go to one address (robin had 1, then 2 more, then refused)', r3.error === 'limited' && fourth.status === 429 && fourth.error === 'limited' && fourth.limit === 3 && mails().length === sentSoFar + 2, JSON.stringify(fourth));
    const m2 = make({ ...base, OWNER_MAILS_PER_DAY: '4' });
    const each = async i => call({ op: 'mail', nonce: nonce(), kind: 'licence', code: await codes.signCode(ownerKey, 1, { name: 'P' + i, email: `p${i}@example.com`, comp: true, issued: '2026-12-01' }) }, { m: m2 });
    const four = []; for (let i = 0; i < 5; i++) four.push(await each(i));
    ok('mail: the day\'s total is limited too (OWNER_MAILS_PER_DAY, 20 when unset; here 4)', four.slice(0, 4).every(x => x.ok) && four[4].status === 429 && four[4].error === 'limited' && four[4].limit === 4, JSON.stringify(four[4]));
    const m3 = make(base); const twenty = []; for (let i = 0; i < 21; i++) twenty.push(await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: await codes.signCode(ownerKey, 1, { name: 'Q' + i, email: `q${i}@example.com`, comp: true, issued: '2026-12-01' }) }, { m: m3 }));
    ok('mail: …20 a day in all by default: the 21st is refused', twenty.slice(0, 20).every(x => x.ok) && twenty[20].status === 429 && twenty[20].limit === 20);

    const quiet = make({ ...base, RESEND_API_KEY: '' });
    const nm = await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift }, { m: quiet });
    ok('mail: without Resend the server says so clearly (503 no-mail), so the app can open the email program instead', nm.status === 503 && nm.error === 'no-mail');
    resendStatus = 409;
    const dup = await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: evil });
    ok('mail: Resend saying it was already sent counts as sent', dup.ok && dup.already === true);
    resendStatus = 500;
    const bad = await call({ op: 'mail', nonce: nonce(), kind: 'licence', code: evil });
    ok('mail: Resend failing is said as email-failed', bad.status === 502 && bad.error === 'email-failed');
    resendStatus = 200;
    // The limits are counted before sending, so requests at the same time, or failed sends, cannot go past them.
    const m4 = make({ ...base, OWNER_MAILS_PER_DAY: '2' });
    const one4 = async i => call({ op: 'mail', nonce: nonce(), kind: 'licence', code: await codes.signCode(ownerKey, 1, { name: 'R' + i, email: `r${i}@example.com`, comp: true, issued: '2026-12-01' }) }, { m: m4 });
    resendStatus = 500; const failedSend = await one4(0); resendStatus = 200;
    const afterFail = [await one4(1), await one4(2)];
    ok('mail: a send that fails still counts towards the day\'s limit (counted before sending)', failedSend.error === 'email-failed' && afterFail[0].ok && afterFail[1].status === 429, JSON.stringify(afterFail[1]));
    const m5 = make({ ...base, OWNER_MAILS_PER_DAY: '3' });
    const burst = await Promise.all([0, 1, 2, 3, 4, 5].map(async i => call({ op: 'mail', nonce: nonce(), kind: 'licence', code: await codes.signCode(ownerKey, 1, { name: 'S' + i, email: `s${i}@example.com`, comp: true, issued: '2026-12-01' }) }, { m: m5 })));
    ok('mail: six asked for at once with a limit of 3: no more than 3 are sent', burst.filter(x => x.ok).length <= 3, JSON.stringify(burst.map(x => x.ok || x.error)));

    // purchase: the paid code re-made from the Checkout Session; the recipient is who paid.
    const ps = 'cs_test_newLink000000000001';
    const pr = await call({ op: 'mail', nonce: nonce(), kind: 'purchase', session: ps });
    const bP = JSON.parse(mails().at(-1).body);
    const thanks = await (await mf.dispatchFetch(SITE + '/licence/thanks?session_id=' + ps)).text();
    const thanksCode = (thanks.match(/<textarea id="code"[^>]*>([^<]+)</) || [])[1];
    ok('mail: a purchase is resent to the address that paid, with the very code the thank-you page shows', pr.ok && pr.to === 'new1@example.com' && JSON.stringify(bP.to) === '["new1@example.com"]' && bP.text.includes(thanksCode) && bP.subject === 'Your Vdex licence code (again)', JSON.stringify(pr));
    ok('mail: a purchase from another shop\'s payment link is refused', (await call({ op: 'mail', nonce: nonce(), kind: 'purchase', session: 'cs_test_otherShop0000000000' })).error === 'not-ours');
    ok('mail: a purchase must name a session, not a code', (await call({ op: 'mail', nonce: nonce(), kind: 'purchase', code: gift })).error === 'bad-mail' && (await call({ op: 'mail', nonce: nonce(), kind: 'gift', code: gift, session: ps })).error === 'bad-mail');

    /* ------------------------------ orders ------------------------------ */
    const kv = await mf.getKVNamespace('LICENCES');
    const old1 = await refForSession('cs_test_oldLink000000000001');
    await kv.put('x:' + old1.ref, JSON.stringify({ why: 'refund', at: 1 }));
    const pages = []; let req = {};
    for (let i = 0; i < 10; i++) { const p = await call({ op: 'orders', nonce: nonce(), ...req }); pages.push(p); if (!p.next) break; req = p.next; }
    const all = pages.flatMap(p => p.orders || []);
    ok('orders: pages through every payment link, two pages for the old one, then the new one, then stops', pages.length === 3 && all.length === 5 && pages[0].next.link === 0 && pages[0].next.after === 'cs_test_oldLink000000000001' && pages[1].next.link === 1 && pages[2].next === null, JSON.stringify(pages.map(p => p.next)));
    ok('orders: only sessions from the shop\'s own links, never another\'s', !all.some(o => o.session === 'cs_test_otherShop0000000000'));
    const o0 = all.find(o => o.session === 'cs_test_newLink000000000000');
    ok('orders: each order has its name, email, amount with tax, currency, payment intent, day and payment link', o0 && o0.name === 'New 0' && o0.email === 'new0@example.com' && o0.amount === 2400 && o0.tax === 400 && o0.currency === 'usd' && o0.pi === 'pi_' + 'cs_test_newLink000000000000'.slice(-14) && o0.created === '2026-11-02' && o0.paid === 'paid' && o0.link === 'plink_vdex', JSON.stringify(o0));
    let refsOk = true; for (const o of all) refsOk = refsOk && o.ref === (await refForSession(o.session)).ref;
    ok('orders: each ref is the one the shop gave that order\'s code', refsOk);
    ok('orders: a cancelled order says so and why; the others say not cancelled', all.find(o => o.session === 'cs_test_oldLink000000000001').cancelled.why === 'refund' && all.filter(o => o.cancelled).length === 1);
    ok('orders: no code is given out in a list', all.every(o => !('code' in o)));
    const one = await call({ op: 'orders', nonce: nonce(), session: ps });
    ok('orders: one session gives that order and the very code the thank-you page shows', one.ok && one.code === thanksCode && one.order.session === ps && one.order.ref === (await refForSession(ps)).ref && (await codes.verifyCode(one.code, { keys: KEYS })).licence.ref === one.order.ref);
    ok('orders: a session from another shop gives no code', (await call({ op: 'orders', nonce: nonce(), session: 'cs_test_otherShop0000000000' })).error === 'not-ours');
    ok('orders: a made-up page or link is refused', (await call({ op: 'orders', nonce: nonce(), link: 7 })).error === 'bad-link' && (await call({ op: 'orders', nonce: nonce(), after: 'nope' })).error === 'bad-after');
    ok('orders: refused unless signed by the owner', (await call({ op: 'orders', nonce: nonce() }, { k: shopKey, kid: 2 })).status === 403);
    const noNonce = await call({ op: 'orders', session: ps });
    ok('orders: a request without a nonce is refused (a signed request seen by someone else cannot be used again)', noNonce.status === 400 && noNonce.error === 'bad-nonce' && (await call({ op: 'orders' })).error === 'bad-nonce');
    const nOrd = nonce(), firstOrd = await call({ op: 'orders', nonce: nOrd, session: ps }), replay = await call({ op: 'orders', nonce: nOrd, session: ps });
    ok('orders: …and the same nonce twice is refused as replayed, so the code is given out once per request', firstOrd.ok && replay.status === 409 && replay.error === 'replayed' && !replay.code);
    const closed = make({ ...base, STRIPE_SECRET_KEY: '' });
    ok('orders: while the shop is not open the server says so', (await call({ op: 'orders', nonce: nonce() }, { m: closed })).error === 'not-selling');

    /* ---------------------------- unchanged ---------------------------- */
    const lk = await call({ op: 'look', ref: giftRef });
    ok('the existing operations are unchanged: look still answers for a ref, and still needs one', lk.ok && lk.ref === giftRef && (await call({ op: 'look' })).error === 'bad-ref');
    const src = fs.readFileSync(path.join(ROOT, 'cloudflare/worker.mjs'), 'utf8');
    ok('the server logs no email address for these emails (only the kind and the ref)', /console\.log\(`mail \$\{[a-z.]+\} \$\{[a-z.]+\}`\)/.test(src) && !/console\.(log|error)\([^)]*\bto\b[^)]*\)/.test(src.slice(src.indexOf('async function adminMail'), src.indexOf('async function admin('))));
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    for (const m of open) await m.dispose().catch(() => {});
  }
})();
