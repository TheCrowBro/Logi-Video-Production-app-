// Vdex for Organisations, the server (cloudflare/org/, docs/organisations-design.md §10): the real Worker in workerd
// (tests/org-harness.cjs), with K's modules (js/org/keys.js, log.js, envelope.js) as the client. An honest team's whole
// life through the real routes, and at each step what the server must refuse: the sign-in, starting a team, inviting,
// joining (automatic, strict, by link), wraps and the refuse route, records by compare-and-swap, chat, files in chunks,
// the socket behind its ticket, polling, devices, leaving, removal, rotation, recovery, read-only, `closed`, deleting a
// team, and everything dark while ORG is unset. Needs `npm ci --prefix cloudflare`. The abuse cases are spec 139.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 300);
// A body over its limit is refused from its length, before it is read: sent on a connection of its own (`alone`), and
// the refusal is the 413 or a connection the server closed without reading on.
const refused413 = r => r.cut === true ? r.status === 0 || r.status === 413 : r.status === 413 && (!r.body || typeof r.body !== 'object' || r.body.error === 'too-large');
const DAY = 86400e3, MIN = 60e3, HOUR = 3600e3, MiB = 1024 * 1024;
const walk = d => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);

(async () => {
  const stops = [], secrets = new Set(); // every token, code and sealed text this run saw: none may be in the logs
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  try {
    /* ============================== dark while ORG is unset (§17) ============================== */
    {
      // Nothing bound at all: no objects, no bucket, no secrets. If any /org route touched one, it would be a 500.
      const off = await open({ bindings: false }), { proto } = off.K;
      const st = await off.fetch('/org/status', { raw: true });
      ok('with ORG unset, /org/status answers exactly {"mode":"off"}', st.status === 200 && st.body.toString() === '{"mode":"off"}' && /max-age=300/.test(st.headers.get('cache-control')), st.body.toString());
      const fill = { t: 't_' + 'A'.repeat(22), mid: 'm_' + 'B'.repeat(16), fid: 'f1', i: 0, room: 'g', cfg: 'c'.repeat(32), rid: 'd'.repeat(32), rest: '' }, bad = [];
      for (const name of Object.keys(proto.ROUTES)) for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
        if (name === 'status' && method === 'GET') continue;
        const r = await off.fetch(proto.route(name, fill), { method, ...(method === 'GET' ? {} : { body: { email: 'pat@example.com', purpose: 'start' } }) });
        if (r.status !== 503 || r.body.error !== 'not-ready') bad.push(method + ' ' + name + ' ' + r.status);
      }
      ok('…and every other /org address, by every method, answers 503 not-ready, with nothing bound to store anything in', bad.length === 0 && Object.keys(proto.ROUTES).length >= 36, bad.join(', '));
      const odd = await Promise.all(['/org', '/org/', '/org/nothing', '/org/t/x/sync'].map(p => off.fetch(p)));
      ok('…as do /org itself and addresses that are no route', odd.every(r => r.status === 503 && r.body.error === 'not-ready'), odd.map(r => r.status).join(','));
      const sock = off.socket(fill.t, 'v1.x.y'); await sock.opened; await sleep(200);
      ok('…and the socket address opens no socket', !sock.frames.length && sock.ws.readyState !== 1);
      const lic = await off.fetch('/licence/web/status', { raw: true });
      ok('the licence\'s status answer has no `org` member', lic.status === 200 && lic.body.toString() === '{"on":false}', lic.body.toString());
      ok('nothing was logged for any of it', off.logs.length === 0, J(off.logs));
      // Everything bound, ORG still unset: no object is made. The objects' storage folder stays without a single file.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-org-dark-'));
      const dark = await open({ persist: dir, limits: { authStartMs: 0 } });
      for (const name of Object.keys(proto.ROUTES)) await dark.fetch(proto.route(name, fill), { method: name === 'status' ? 'GET' : 'POST', body: name === 'status' ? undefined : { email: 'pat@example.com', purpose: 'start', terms: proto.ORG_TERMS_VERSION } });
      const stored = () => walk(path.join(dir, 'do')).filter(f => /[0-9a-f]{64}\.sqlite$/.test(f)).length; // one file an object that has stored anything
      const before = stored();
      await dark.set({ vars: { ORG: 'on' } });
      const lit = await dark.fetch('/org/auth/start', { method: 'POST', ip: '10.1.1.1', body: { email: 'pat@example.com', purpose: 'start', terms: proto.ORG_TERMS_VERSION } });
      await dark.settle(); await sleep(300);
      ok('with everything bound and ORG unset, no object is made (and the same request with ORG on makes them)', before === 0 && lit.status === 200 && stored() >= 2, before + ' → ' + stored());
      await dark.stop(); stops.pop(); fs.rmSync(dir, { recursive: true, force: true });
      // The licence's status answer, with the shop's key there: the same members whatever ORG is, but `on`.
      const codes = require(path.join(ROOT, 'desktop/licence-codes.js')), shop = await codes.newKeyPair();
      const lit2 = await open({ keys: { 2: shop.publicKey }, vars: { LICENCE_SHOP_KEY: codes.b64u.enc(shop.pkcs8) } });
      const shape = async () => { const r = await lit2.fetch('/licence/web/status', { raw: true }), text = r.body.toString(), b = JSON.parse(text); return { text, b, same: text === JSON.stringify({ on: false, note: b.note }) }; };
      const unset = await shape(); await lit2.set({ vars: { ORG: 'beta' } }); const beta = await shape(); await lit2.set({ vars: { ORG: 'closed' } }); const closed = await shape();
      await lit2.set({ vars: { ORG: 'on' } }); const on = await shape(); await lit2.set({ vars: { ORG: 'on', ORG_APPS: 'on' } }); const apps = await shape();
      ok('the licence\'s status answer is the same, member for member, while ORG is unset, beta or closed', unset.same && beta.same && closed.same && !!unset.b.note, J([unset.text.length, beta.same, closed.same]));
      ok('…and gains `org` only while ORG is on: { mode: "on", apps }', !on.same && J(on.b.org) === J({ mode: 'on', apps: 'join' }) && J(Object.keys(on.b)) === J(['on', 'note', 'org']) && apps.b.org.apps === 'on', J(on.b.org));
      await lit2.set({ vars: { ORG: 'on', ORG_SECRET: 'c2hvcnQgc2VjcmV0' } }); // 12 bytes, where 32 are asked
      const unready = await shape(), st2 = await lit2.fetch('/org/status'), r2 = await lit2.fetch('/org/me');
      ok('ORG on without its secrets is still off: no `org` member, status off, routes not-ready', unready.same && st2.body.mode === 'off' && r2.status === 503 && r2.body.error === 'not-ready', J([st2.body, r2.body]));
    }

    /* ======================================== the server, switched on ======================================== */
    // The day's email shares, a trial team's three codes a day and an address's four are spec 139's; here they are set
    // out of the way, because this one run signs in more devices than a day allows.
    const ROOMY = { authStartMs: 0, codesPerTrialTeamDay: 1000, codesPerAddressDay: 100, codesPerAddressHour: 100 };
    const org = await open({ vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', REVIEW_EMAIL: 'reviewer@store.example', REVIEW_CODE: '424242' }, limits: { ...ROOMY, codesPerRequesterDay: 5 } }); // (5: what it is with the day's own 30 emails; it grows with them)
    const { keys, log, envelope, proto } = org.K, T = proto.ORG_TERMS_VERSION;
    const post = (p, body, extra = {}) => org.fetch('/org' + p, { method: 'POST', body, ...extra });
    const note = p => { if (p && p.token) secrets.add(p.token); return p; };
    let n = 0; const ip = () => '10.2.' + Math.floor(++n / 200) + '.' + (n % 200 + 1);
    {
      const st = await org.fetch('/org/status');
      ok('switched on, /org/status says so: mode, apps, the protocol and the terms', J(st.body) === J({ mode: 'on', apps: 'join', v: proto.PROTO_V, min: proto.PROTO_V, terms: T }) && /max-age=300/.test(st.headers.get('cache-control')), J(st.body));
      const nf = await org.fetch('/org/nothing'), meth = await org.fetch('/org/auth/start'), anon = await org.fetch('/org/me');
      const s2 = await Promise.all([org.fetch('/org/price', { ip: ip() }), org.fetch('/org/buy?p=x', { ip: ip() }), post('/stripe-webhook', { id: 'evt_1' }), post('/admin', { op: 'look' })]);
      ok('with no Stripe setting there is nothing to buy: the price, buy and the Stripe webhook answer 503 not-ready; the owner\'s tools answer a request that is not signed 401 (track S2, spec 138)', s2.slice(0, 3).every(r => r.status === 503 && r.body.error === 'not-ready') && s2[3].status === 401 && s2[3].body.error === 'unauthorised', J(s2.map(r => r.status)));
      ok('an address that is no route is 404, a wrong method 405, a signed-in route without a token 401', nf.status === 404 && nf.body.error === 'not-found' && meth.status === 405 && meth.body.error === 'method' && anon.status === 401 && anon.body.error === 'unauthorised' && /no-store/.test(anon.headers.get('cache-control')) && anon.headers.get('x-content-type-options') === 'nosniff' && !anon.headers.get('access-control-allow-origin'), J([nf.status, meth.status, anon.status]));
    }

    /* ---------------------------------------------- signing in (§10.3) ---------------------------------------------- */
    const ada = await org.person('ada@one.example');
    {
      const bad1 = await post('/auth/start', { email: 'nobody', purpose: 'start', terms: T }, { ip: ip() }), bad2 = await post('/auth/start', { email: 'x@one.example', purpose: 'steal', terms: T }, { ip: ip() }), noTerms = await post('/auth/start', { email: 'x@one.example', purpose: 'start' }, { ip: ip() }), big = await post('/auth/start', { email: 'x@one.example', purpose: 'start', terms: T, pad: 'x'.repeat(70000) }, { ip: ip(), alone: true });
      ok('auth/start refuses what is not an address or a purpose (400), terms not agreed (409), a body over 64 KiB (413)', bad1.status === 400 && bad2.status === 400 && noTerms.status === 409 && noTerms.body.error === 'terms' && refused413(big), J([bad1.status, bad2.status, noTerms.body, big.status]));
      // Uniform answers and timing: an address the server knows (its device is signed in) and one it never heard of,
      // both asking for a code to delete a sign-in, which only a known address is sent.
      const kay = await org.person('kay@one.example'); note((await kay.signIn('start')).body);
      await org.set({ limits: { authStartMs: null } });
      const mails = org.mail.length, t0 = Date.now(), known = await post('/auth/start', { email: kay.email, purpose: 'forget' }, { ip: ip() }), t1 = Date.now();
      const unknown = await post('/auth/start', { email: 'ghost@nowhere.example', purpose: 'forget' }, { ip: ip() }), t2 = Date.now();
      await org.settle();
      const sent = org.mail.slice(mails);
      ok('auth/start answers { sent: true, left } the same for an address that gets a code and one that gets none', known.status === 200 && J(known.body) === J({ sent: true, left: 4 }) && J(unknown.body) === J(known.body), J([known.body, unknown.body]));
      ok('…after the same half second, whoever the address is', t1 - t0 >= 480 && t2 - t1 >= 480 && Math.abs((t1 - t0) - (t2 - t1)) < 250, (t1 - t0) + ' ms, ' + (t2 - t1) + ' ms');
      ok('…and only the first is emailed: from the teams mailbox, a 6-digit code, fixed words', sent.length === 1 && sent[0].to === kay.email && /^Vdex <teams@vdex\.crowmade\.app>$/.test(sent[0].from) && /^\d{6} is your Vdex code$/.test(sent[0].subject) && /confirm a deletion in Vdex/.test(sent[0].text) && !org.mail.some(m => /ghost/.test(m.to)), J(sent.map(m => [m.to, m.from, m.subject])));
      await org.set({ limits: { authStartMs: 0 } });
      await post('/auth/start', { email: ada.email, purpose: 'start', terms: T }, { ip: ada.ip });
      // The phantom code: an unknown address is told `code` five times and then `tries`, exactly as a known one is.
      const tryCode = async (who, email, purpose, code) => { const at = org.now(), proof = await who.dev.sign('auth', { email, purpose, did: who.did, at }); return post('/auth/verify', { email, code, purpose, device: { did: who.did, sign: who.dev.pub.sign, dh: who.dev.pub.dh, kind: 'web' }, at, proof }, { ip: who.ip }); };
      const ghost = await org.person('ghost@nowhere.example'), real = await org.codeFor(ada.email);
      secrets.add(real);
      const wrong = real === '111111' ? '222222' : '111111', g = [], k = [];
      for (let i = 0; i < 6; i++) g.push((await tryCode(ghost, ghost.email, 'join', wrong)).body.error);
      const purpose = await tryCode(ada, ada.email, 'join', real); // a `start` code does not verify a `join`
      for (let i = 0; i < 4; i++) k.push((await tryCode(ada, ada.email, 'start', wrong)).body.error);
      const spent = await tryCode(ada, ada.email, 'start', real);
      ok('a wrong code is `code` five times, then `tries`: for an address that was sent nothing as for one that was', J(g) === J(['code', 'code', 'code', 'code', 'code', 'tries']) && J(k) === J(['code', 'code', 'code', 'code']) && purpose.status === 403 && purpose.body.error === 'code' && spent.status === 403 && spent.body.error === 'tries', J([g, purpose.body, k, spent.body]));
      const never = await tryCode(ghost, 'never@nowhere.example', 'join', wrong);
      ok('…and an address nobody asked a code for is `code` too', never.status === 403 && never.body.error === 'code');
      // `left` counts this requester's own asks for the address: 3, 2, 1, 0, and then the day's 5 asks are used up.
      await org.set({ limits: { codesPerAddressDay: null, codesPerAddressHour: null } });
      const lefts = []; const one = ip();
      for (let i = 0; i < 5; i++) lefts.push((await post('/auth/start', { email: 'left@one.example', purpose: 'join', terms: T }, { ip: one })).body.left);
      const sixth = await post('/auth/start', { email: 'left@one.example', purpose: 'join', terms: T }, { ip: one });
      await org.settle();
      await org.set({ limits: ROOMY });
      ok('`left` says how many more codes this requester may ask for (PPL-08), and the sixth ask of a day is `busy` with when to try again', J(lefts) === J([3, 2, 1, 0, 0]) && sixth.status === 429 && sixth.body.error === 'busy' && sixth.body.retry > 0 && sixth.body.retry <= DAY, J([lefts, sixth.body]));
      // A right code, bound to the device that signs for it.
      const v = note((await ada.signIn('start')).body);
      ok('a right code signs in: a token, when it runs out, the address\'s hash, no team yet, no invitations', !!v.token && v.exp > org.now() + 29 * DAY && /^[A-Za-z0-9_-]{22}$/.test(v.ah) && !v.in && J(v.invitations) === '[]', J(Object.keys(v)));
      const code = await org.codeFor(ada.email); secrets.add(code);
      const again = await tryCode(ada, ada.email, 'start', code), other = await org.person(ada.email), stolen = await tryCode(other, ada.email, 'start', code);
      ok('for 10 minutes the same code from the same device answers again (a lost answer, PPL-07); from another device it is used up', again.status === 200 && !!again.body.token && again.body.token !== v.token && stolen.status === 403 && stolen.body.error === 'code', J([again.status, stolen.body]));
      note(again.body);
      await org.skew(11 * MIN); const late = await tryCode(ada, ada.email, 'start', code); await org.skew(0);
      ok('…and after the 10 minutes not from that device either', late.status === 403, J(late.body));
      const slow = await org.person('slow@one.example'), asked = Date.now(); await post('/auth/start', { email: slow.email, purpose: 'start', terms: T }, { ip: slow.ip }); const slowCode = await org.codeFor(slow.email, { after: asked - 1000 }); secrets.add(slowCode);
      await org.skew(16 * MIN); const expired = await tryCode(slow, slow.email, 'start', slowCode); await org.skew(14 * MIN); const inTime = await tryCode(slow, slow.email, 'start', slowCode); await org.skew(0);
      ok('a code is good for 15 minutes: after them it is `code`, like any wrong one', expired.status === 403 && expired.body.error === 'code' && inTime.status === 200, J([expired.body, inTime.status]));
      note(inTime.body);
      const at = org.now(), forged = await other.dev.sign('auth', { email: ada.email, purpose: 'start', did: ada.did, at });
      const unbound = await post('/auth/verify', { email: ada.email, code, purpose: 'start', device: { did: ada.did, sign: ada.dev.pub.sign, dh: ada.dev.pub.dh, kind: 'web' }, at, proof: forged }, { ip: ip() });
      const wrongId = await post('/auth/verify', { email: ada.email, code, purpose: 'start', device: { did: other.did, sign: ada.dev.pub.sign, dh: ada.dev.pub.dh, kind: 'web' }, at, proof: forged }, { ip: ip() });
      ok('a sign-in whose proof the device\'s own key did not sign, or whose id is not the id of its keys, is refused (400)', unbound.status === 400 && wrongId.status === 400, J([unbound.body, wrongId.body]));
      // The token.
      const meRes = await ada.api('GET', '/me');
      ok('GET /org/me: the address\'s hash, no team, no invitations, the free trial still there', meRes.status === 200 && J(meRes.body) === J({ ah: ada.ah, invitations: [], trial: 'free' }), J(meRes.body));
      const parts = ada.token.split('.'), payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      const forgedTok = parts[0] + '.' + Buffer.from(JSON.stringify({ ...payload, ah: 'A'.repeat(22) })).toString('base64url') + '.' + parts[2];
      // signed wrongly: one character in the middle of the signature, changed to another for certain (the last
      // characters would not do: they may be the ones the token ends in already)
      const mid = Math.floor(parts[2].length / 2), spoiled = parts[0] + '.' + parts[1] + '.' + parts[2].slice(0, mid) + (parts[2][mid] === 'A' ? 'B' : 'A') + parts[2].slice(mid + 1);
      const k1 = await org.fetch('/org/me', { token: forgedTok }), k2 = await org.fetch('/org/me', { token: spoiled });
      await org.skew(31 * DAY); const k3 = await ada.api('GET', '/me'); await org.skew(0);
      ok('a token names its address (scrambled, and its domain), device and kind; changed, signed wrongly or run out after 30 days it is 401', J(Object.keys(payload).sort()) === J(['aat', 'ah', 'did', 'dom', 'exp', 'iat', 'jti', 'kind', 'via']) /* (aat, via: the last real sign-in and how, B6 A3; dom: the address's domain, for company sign-in only) */ && payload.dom === ada.email.split('@')[1] && payload.did === ada.did && payload.kind === 'web' && spoiled !== ada.token && spoiled.length === ada.token.length && k1.status === 401 && k2.status === 401 && k3.status === 401, J([k1.status, k2.status, k3.status]));
      const sign = async (who, token, when) => ({ token, at: when, sig: await who.dev.sign('auth', { token, at: when }) });
      const when = org.now(), fresh = await post('/auth/refresh', await sign(ada, ada.token, when), { ip: ada.ip });
      const replay = await post('/auth/refresh', await sign(ada, ada.token, when), { ip: ada.ip }), thief = await post('/auth/refresh', await sign(other, ada.token, when + 5), { ip: ip() });
      ok('a token is renewed by a challenge its device signs; the same challenge again, or another device\'s signature, is 401', fresh.status === 200 && !!fresh.body.token && fresh.body.exp > org.now() && (await org.fetch('/org/me', { token: fresh.body.token })).status === 200 && replay.status === 401 && thief.status === 401, J([fresh.status, replay.body, thief.body]));
      note(fresh.body);
      // The store reviewers' fixed address and code, as for the licence: no email, the same answer, counted tries.
      const rev = await org.person('reviewer@store.example'), before = org.mail.length;
      const revStart = await post('/auth/start', { email: rev.email, purpose: 'start', terms: T }, { ip: rev.ip }); await org.settle();
      const revWrong = await tryCode(rev, rev.email, 'start', '111111'), revRight = await tryCode(rev, rev.email, 'start', '424242');
      ok('the store reviewers\' address signs in with its fixed code and is never emailed one', J(revStart.body) === J({ sent: true, left: 2 }) /* a requester's start codes: 3 a day */ && org.mail.length === before && revWrong.status === 403 && revWrong.body.error === 'code' && revRight.status === 200 && !!revRight.body.token, J([revStart.body, org.mail.length - before, revWrong.body, revRight.status]));
      note(revRight.body);
      // Delete my organisation sign-in.
      const leaver = await org.person('leaver@one.example'); note((await leaver.signIn('start')).body);
      const noCode = await leaver.api('POST', '/auth/forget', { code: '000000' });
      await post('/auth/start', { email: leaver.email, purpose: 'forget' }, { ip: leaver.ip });
      const fcode = await org.codeFor(leaver.email, { after: Date.now() - 2000 }); secrets.add(fcode);
      const gone = await leaver.api('POST', '/auth/forget', { code: fcode }), after = await leaver.api('GET', '/me'), box = await org.peek({ mailbox: leaver.ah });
      ok('Delete my organisation sign-in needs a fresh `forget` code, empties the address\'s records, and voids every token made before', noCode.status === 403 && noCode.body.error === 'code' && /confirm a deletion/.test(org.mail[org.mail.length - 1].text) && gone.status === 200 && J(gone.body) === J({ ok: true, kept: ['trial-mark'] }) && after.status === 401 && J(Object.keys(box.m)) === J(['floor']), J([noCode.body, gone.body, after.status, box.m]));
    }

    /* ------------------------------------------ starting a team (§11.5) ------------------------------------------ */
    let tid;
    {
      const check = await ada.api('POST', '/teams/check');
      ok('teams/check: the free trial is there, and what the store apps may do', J(check.body) === J({ trial: 'free', apps: 'join' }), J(check.body));
      const made = await ada.makeTeam();
      // What the server refuses before it makes anything.
      const other = await org.person('mallory@two.example'); note((await other.signIn('start')).body);
      const notMine = await other.api('POST', '/teams', { genesis: made.genesis, bundle: made.bundle, wraps: made.wraps, terms: made.terms });
      const badSig = await ada.api('POST', '/teams', { ...made, genesis: { ...made.genesis, sig: made.genesis.sig.slice(0, -4) + 'AAAA' } });
      const fewer = await ada.api('POST', '/teams', { ...made, wraps: made.wraps.slice(1) });
      const terms = await ada.api('POST', '/teams', { ...made, terms: 'another' });
      const noBundle = await ada.api('POST', '/teams', { ...made, bundle: 'AAAA' });
      const ahead = await log.genesis({ me: ada.dev, admin: { mid: made.mid, ah: ada.ah }, recovery: { sign: made.recovery.pub.sign, dh: made.recovery.pub.dh, kc: made.recovery.kc }, kcs: made.genesis.body.scopes && Object.fromEntries(proto.SCOPES.map(s => [s, made.genesis.body.scopes[s].kc])), terms: T, at: org.now() + 11 * MIN });
      const early = await ada.api('POST', '/teams', { ...made, genesis: ahead.entry });
      const phone = await org.person('ada@one.example', { kind: 'play' }); note((await phone.signIn('start')).body);
      const apps = await phone.api('POST', '/teams', { genesis: made.genesis, bundle: made.bundle, wraps: made.wraps, terms: made.terms });
      ok('a start is refused: by another address than the genesis names (403), with a signature that does not check (422 bad-entry sig), with a key not wrapped for the device and the recovery key (422 bad-wrap), terms not agreed (409), no bundle (400), a time over 10 minutes ahead (422 bad-entry time), from the Play app while ORG_APPS is join (403 apps)',
        notMine.status === 403 && badSig.status === 422 && badSig.body.error === 'bad-entry' && fewer.status === 422 && fewer.body.error === 'bad-wrap' && fewer.body.why === 'missing' && terms.status === 409 && terms.body.error === 'terms' && noBundle.status === 400 && early.status === 422 && early.body.why === 'time' && apps.status === 403 && apps.body.error === 'apps',
        J([notMine.status, badSig.body, fewer.body, terms.body, noBundle.status, early.body, apps.body]));
      ok('…and nothing was made by any of them', (await org.peek({ team: made.tid })).exists === false && !(await ada.api('GET', '/me')).body.in);
      const t0 = Date.now(), start = await ada.startTeam({ made }), wall = Date.now() - t0;
      tid = ada.tid;
      const peek = await org.peek({ team: tid }), again = await ada.startTeam({ made }), me = await ada.api('GET', '/me');
      ok('POST /org/teams makes the team: 201, its id the hash of its first entry, on trial; the same start sent again is 200 and the same team (PPL-01)', start.status === 201 && start.body.tid === tid && tid === 't_' + (await keys.hashOf(made.genesis)).slice(0, 22) && start.body.billing.state === 'trial' && start.body.billing.seats === 10 && again.status === 200 && again.body.tid === tid && peek.count.log === 1 && peek.count.wraps === 18 && peek.made.trial === true && peek.admin === true, J([start.status, start.body, again.status, peek.count]) + ' — ' + wall + ' ms');
      ok('the address is now in that team, as its admin, and can start no other', J(me.body.in) === J({ tid, mid: ada.mid, role: 'admin' }) && (await ada.api('POST', '/teams/check')).body.error === 'other-team' && (await ada.api('POST', '/teams', await ada.makeTeam())).status === 409, J(me.body));
      const forget = await ada.api('POST', '/auth/forget', { code: '123456' });
      ok('…nor delete its sign-in while it is in a team (`in-team`)', forget.status === 409 && forget.body.error === 'in-team', J(forget.body));
      const s = await ada.sync();
      ok('the first sync: the head, this device\'s own wraps of all nine keys, nothing needed, the billing stand-in, usage', s.status === 200 && s.body.head.n === 0 && s.body.wraps.length === 9 && s.body.wraps.every(w => w.to === ada.did) && s.body.needs.length === 0 && s.body.recs.length === 0 && s.body.billing.state === 'trial' && s.body.usage.text > 0 && s.body.more === false, J([s.body.head, s.body.wraps.length, s.body.needs, s.body.usage]));
      const bill = await ada.api('GET', '/t/' + tid + '/billing'), buy = await ada.api('POST', '/t/' + tid + '/buy', { kind: 'base' });
      ok('…a team\'s billing route says it is on its trial with nothing for sale, and its buy route answers 503 not-ready (track S2, spec 138)', bill.status === 200 && bill.body.state === 'trial' && bill.body.sell === false && buy.status === 503 && buy.body.error === 'not-ready', J([bill.status, bill.body, buy.status]));
      const stranger = await other.api('GET', '/t/' + tid + '/sync'), nowhere = await other.api('GET', '/t/t_' + 'Z'.repeat(22) + '/sync'), logRead = await other.api('GET', '/t/' + tid + '/log');
      ok('a signed-in stranger with the team\'s id is 403 on every team route, the same as for an id that is no team', stranger.status === 403 && stranger.body.error === 'forbidden' && J(nowhere.body) === J(stranger.body) && logRead.status === 403 && (await org.peek({ team: 't_' + 'Z'.repeat(22) })).exists === false, J([stranger.body, nowhere.body]));
    }

    /* --------------------------------------- inviting and joining (§11.1 to §11.3) --------------------------------------- */
    // One helper for the honest path: invite, sign in, ask, be let in by `by`, take the log and keys.
    const member = async (admin, email, pages, { by = admin, kind } = {}) => {
      const inv = await admin.invite(email, pages), p = await org.person(email, kind ? { kind } : {});
      note((await p.signIn('join')).body);
      await p.join(admin.tid, inv.mid, { email });
      if (by !== admin) await by.sync();
      const adm = await by.admit(p.req);
      await p.joined(); p.cursor = '';
      return Object.assign(p, { inv, adm });
    };
    let bob, cy, dee;
    {
      const prepBad = await ada.api('POST', '/t/' + tid + '/invite/prepare', { email: 'not an address' }), self = await ada.api('POST', '/t/' + tid + '/invite/prepare', { email: 'Ada@One.example' });
      const sock = await ada.live(), mailBefore = org.mail.length;
      const inv = await ada.invite('bob@two.example', ['bookings', 'crew', 'gear', 'venues']);
      await org.settle();
      const email = org.mail.slice(mailBefore).find(m => m.to === 'bob@two.example');
      ok('invite/prepare gives the address\'s hash and whether an email can go; the admin\'s own address is `self`', inv.prep.status === 200 && /^[A-Za-z0-9_-]{22}$/.test(inv.prep.body.ah) && inv.prep.body.mail === true && prepBad.status === 400 && self.status === 409 && self.body.error === 'self', J([inv.prep.body, prepBad.status, self.body]));
      ok('the `invite` entry is taken, and the invitation is emailed: the admin\'s own address, the steps, the join link, the date it runs out, "Don\'t invite this address again"', inv.res.status === 200 && inv.res.body.head.n === 1 && inv.res.body.mail === 'sent' && !!email && email.text.includes('ada@one.example invited you to their team on Vdex.') && email.text.includes('https://vdex.crowmade.app/index.html#team=join') && /Add from a link/.test(email.text) && /runs out on \d{4}-\d\d-\d\d/.test(email.text) && /Don't invite this address again: https:\/\/vdex\.crowmade\.app\/org\/no-invites\?k=v1\./.test(email.text), email ? email.subject : J(inv.res.body));
      const twice = await ada.api('POST', '/t/' + tid + '/invite/prepare', { email: 'bob@two.example' });
      const dup = await ada.entry('invite', { mid: 'm_' + 'C'.repeat(16), ah: inv.ah, pages: ['bookings'], exp: org.now() + DAY }), dupRes = await ada.api('POST', '/t/' + tid + '/log', { prev: ada.state.head, entries: [dup] });
      ok('an address already invited is `invited`, at prepare and again at the entry itself, which the reducer alone would take (PPL-10)', twice.status === 409 && twice.body.error === 'invited' && twice.body.mid === inv.mid && dupRes.status === 409 && dupRes.body.error === 'invited', J([twice.body, dupRes.body]));
      const wrongMail = await ada.entry('invite', { mid: 'm_' + 'D'.repeat(16), ah: (await ada.api('POST', '/t/' + tid + '/invite/prepare', { email: 'eve@two.example' })).body.ah, pages: ['bookings'], exp: org.now() + DAY });
      const wm = await ada.api('POST', '/t/' + tid + '/log', { prev: ada.state.head, entries: [wrongMail], mail: { mid: 'm_' + 'D'.repeat(16), email: 'someone-else@two.example' } });
      ok('an invitation\'s email address must be the address its entry\'s hash is of (400)', wm.status === 400, J(wm.body));
      // Send again: ten minutes apart, three sends in all, each counted (DOC-5).
      const soon = await ada.api('POST', '/t/' + tid + '/invite/resend', { mid: inv.mid, email: 'bob@two.example' });
      await org.skew(11 * MIN); const second = await ada.api('POST', '/t/' + tid + '/invite/resend', { mid: inv.mid, email: 'bob@two.example' });
      await org.skew(22 * MIN); const third = await ada.api('POST', '/t/' + tid + '/invite/resend', { mid: inv.mid, email: 'bob@two.example' });
      await org.skew(33 * MIN); const fourth = await ada.api('POST', '/t/' + tid + '/invite/resend', { mid: inv.mid, email: 'bob@two.example' });
      const wrongAddr = await ada.api('POST', '/t/' + tid + '/invite/resend', { mid: inv.mid, email: 'eve@two.example' });
      await org.skew(0); await org.settle();
      ok('Send again: refused within 10 minutes (`mail-cap` with when), then sent with how many are left, three sends in all; for another address `not-found`', soon.status === 429 && soon.body.error === 'mail-cap' && soon.body.retry > 9 * MIN && J(second.body) === J({ sent: true, left: 1 }) && J(third.body) === J({ sent: true, left: 0 }) && fourth.status === 429 && wrongAddr.status === 404 && org.mail.filter(m => m.to === 'bob@two.example' && /invited/.test(m.subject)).length === 3, J([soon.body, second.body, third.body, fourth.body, wrongAddr.status]));
      // Signing in to join.
      bob = await org.person('bob@two.example');
      const v = note((await bob.signIn('join')).body);
      ok('the invited address signs in and is shown its invitation; it is in no team yet (SEC-01)', v.invitations.length === 1 && v.invitations[0].tid === tid && v.invitations[0].mid === inv.mid && !v.in, J(v.invitations));
      const eve = await org.person('eve@two.example'); note((await eve.signIn('start')).body);
      const notInv = await eve.join(tid, inv.mid), noMid = await bob.api('POST', '/join', { tid, mid: 'm_' + 'E'.repeat(16), req: await bob.request(tid, 'm_' + 'E'.repeat(16)) });
      const others = await bob.api('POST', '/join', { tid, mid: inv.mid, req: await eve.request(tid, inv.mid) });
      const req = await bob.request(tid, inv.mid), forged = await bob.api('POST', '/join', { tid, mid: inv.mid, req: { ...req, at: req.at + 1 } });
      ok('a join request is refused from an address that is not the invitation\'s (403 not-invited), for a member id that is no invitation, for another device than the token\'s (400), or with a signature that does not check (400)', notInv.status === 403 && notInv.body.error === 'not-invited' && noMid.status === 403 && others.status === 400 && forged.status === 400, J([notInv.body, noMid.body, others.status, forged.status]));
      const framesBefore = sock.frames.length, asked = await bob.join(tid, inv.mid, { email: bob.email, req }), frame = await sock.wait('join', 3000, framesBefore);
      const repeat = await bob.join(tid, inv.mid, { req }); await sleep(200);
      const waiting = await bob.api('GET', '/join?tid=' + tid), viaBox = await bob.api('GET', '/join'), nosy = await eve.api('GET', '/join?tid=' + tid), nosy2 = await eve.api('GET', '/join');
      ok('GET /org/join answers only the asker\'s own request: anyone else is `not-invited`', nosy.status === 403 && nosy.body.error === 'not-invited' && nosy2.status === 403, J([nosy.body, nosy2.status]));
      ok('the request waits, and rides in one `join` frame to the team\'s open sockets; the same device asking again changes nothing and tells nobody (SEC-02)', asked.status === 200 && asked.body.state === 'waiting' && !('fresh' in asked.body) && !!frame && frame.mid === inv.mid && frame.req.did === bob.did && repeat.body.state === 'waiting' && sock.frames.filter(f => f.t === 'join').length === 1 && waiting.body.state === 'waiting' && viaBox.body.state === 'waiting' && !waiting.body.log, J([asked.body, frame && frame.mid, sock.frames.filter(f => f.t === 'join').length, waiting.body]));
      // An admission with no stored join request is refused, though the reducer takes it: the device's own signed
      // request is genuine, but it was never posted under a token of that member's address (§7.5 step 4).
      const zed = await org.person('zed@two.example'), zreq = await zed.request(tid, inv.mid);
      const sneak = await ada.post('admit', { mid: inv.mid, device: { did: zed.did, sign: zed.dev.pub.sign, dh: zed.dev.pub.dh }, via: 'auto', req: zreq });
      ok('an `admit` for a device with no stored join request is refused (403), though its own signed request is in the entry', sneak.status === 403 && sneak.body.error === 'forbidden' && ada.state.n === 1, J(sneak.body));
      const peekT = await org.peek({ team: tid });
      const adm = await ada.admit(req);
      await org.settle();
      const got = await bob.joined(); bob.cursor = '';
      ok('any member\'s device lets the waiting device in (`admit` via auto, with the request in it) and supplies its keys; the request is gone', adm.status === 200 && adm.supplied.body.taken === 6 && peekT.joins.length === 1 && (await org.peek({ team: tid })).joins.length === 0, J([adm.body, adm.supplied.body]));
      ok('the new device learns it is in from GET /org/join: the whole log, which verifies against the team\'s id, and its wraps, which open to the keys the log names', got.body.state === 'admitted' && bob.state.n === 2 && bob.state.tid === tid && J(Object.keys(bob.ring).sort()) === J(['bookings', 'clients', 'crew', 'gear', 'team', 'venues']) && !(bob.refusedWraps || []).length, J([got.body.state, Object.keys(bob.ring)]));
      const dmail = org.mail.find(m => m.to === 'bob@two.example' && /new device/.test(m.subject)), bobMe = await bob.api('GET', '/me');
      ok('the address is claimed for the team only now, by its own join; the member gets one new-device email', J(bobMe.body.in) === J({ tid, mid: inv.mid, role: 'member' }) && J(bobMe.body.invitations) === '[]' && !!dmail && /a web browser/.test(dmail.text) && !/bob|ada/i.test(dmail.text), J([bobMe.body, dmail && dmail.subject]));
      const isMember = await ada.api('POST', '/t/' + tid + '/invite/prepare', { email: 'bob@two.example' }), notAdmin = await bob.api('POST', '/t/' + tid + '/invite/prepare', { email: 'x@two.example' });
      ok('…and is now `member` at invite/prepare; a member cannot invite (403)', isMember.body.error === 'member' && notAdmin.status === 403, J([isMember.body, notAdmin.body]));
      // A member's own device admits the next person (decision 5): cy has Money too.
      cy = await member(ada, 'cy@three.example', ['bookings', 'crew', 'gear', 'venues', 'money'], { by: bob });
      ok('a member\'s open device admits and gives the keys it holds; the keys of pages it lacks are listed as needed and come from a device that has them', cy.adm.status === 200 && cy.state.n === 4 && !cy.ring.money && cy.ring.bookings && (await ada.sync()).body.needs.some(x => x.s === 'money' && x.to === cy.did), J([cy.adm.body, Object.keys(cy.ring)]));
      await ada.supply(); await cy.sync();
      ok('…and then open', !!cy.ring.money && !cy.ring.insurance, J(Object.keys(cy.ring)));
      // The admin's own second device is never let in automatically (§7.3).
      const ada2 = await org.person('ada@one.example'); note((await ada2.signIn('join')).body);
      const a2 = await ada2.join(tid, ada.mid);
      await bob.sync();
      const hidden = !bob.last.joins.some(j => j.mid === ada.mid), auto = await bob.post('admit', { mid: ada.mid, device: { did: ada2.did, sign: ada2.dev.pub.sign, dh: ada2.dev.pub.dh }, via: 'auto', req: ada2.req });
      await ada.sync();
      const shown = ada.last.joins.some(j => j.mid === ada.mid);
      const byAdmin = await ada.post('admit', { mid: ada.mid, device: { did: ada2.did, sign: ada2.dev.pub.sign, dh: ada2.dev.pub.dh }, via: 'admin', req: ada2.req });
      await ada.supply(); await ada2.joined();
      ok('the admin\'s second device waits for the admin (`strict`), is shown to admin devices only, cannot be admitted `auto` (422 bad-entry via), and is let in by an admin device', a2.body.state === 'strict' && hidden && auto.status === 422 && auto.body.why === 'via' && shown && byAdmin.status === 200 && Object.keys(ada2.ring).length === 9, J([a2.body, hidden, auto.body, shown, byAdmin.status, Object.keys(ada2.ring).length]));
      ada.second = ada2;
      sock.close();
    }

    /* ---------------------------------- the device limit and the one-team claim ---------------------------------- */
    {
      // Bob's devices 2 to 5 join; the sixth is refused with a code of its own (PPL-05).
      const more = [];
      for (let i = 2; i <= 5; i++) { const d = await org.person('bob@two.example'); note((await d.signIn('join')).body); await d.join(tid, bob.mid, { email: d.email }); await ada.sync(); const a = await ada.admit(d.req); more.push(a.status); await d.joined(); bob['d' + i] = d; }
      await org.settle();
      ok('the new-device email goes to a member once a day at most, however many devices join', org.mail.filter(m => m.to === 'bob@two.example' && /new device/.test(m.subject)).length === 1 && (await org.peek({ team: tid })).mailq.length === 0);
      const sixth = await org.person('bob@two.example'); note((await sixth.signIn('join')).body);
      const full = await sixth.join(tid, bob.mid);
      ok('a member has five devices; the sixth is refused with `devices` (409), not with a limit for the day (PPL-05)', J(more) === J([200, 200, 200, 200]) && full.status === 409 && full.body.error === 'devices' && Object.keys(ada.state.members[bob.mid].devices).length === 5, J([more, full.body]));
      // One team a person: fay is invited to two teams and both admit at the same moment. Exactly one wins.
      const gus = await org.person('gus@four.example'); note((await gus.signIn('start')).body); await gus.startTeam();
      const i1 = await ada.invite('fay@five.example'), i2 = await gus.invite('fay@five.example');
      const f1 = await org.person('fay@five.example'); const fv = note((await f1.signIn('join')).body);
      const f2 = await org.person('fay@five.example'); note((await f2.signIn('join')).body);
      await f1.join(tid, i1.mid); await f2.join(gus.tid, i2.mid);
      await ada.sync(); await gus.sync();
      const [r1, r2] = await Promise.all([ada.post('admit', { mid: i1.mid, device: { did: f1.did, sign: f1.dev.pub.sign, dh: f1.dev.pub.dh }, via: 'auto', req: f1.req }), gus.post('admit', { mid: i2.mid, device: { did: f2.did, sign: f2.dev.pub.sign, dh: f2.dev.pub.dh }, via: 'auto', req: f2.req })]);
      const won = [r1, r2].filter(r => r.status === 200).length, lost = [r1, r2].find(r => r.status !== 200) || { body: {} }, box = await org.peek({ mailbox: f1.ah });
      ok('an address invited to two teams (both invitations stand, SEC-01) and admitted by both at one moment is in exactly one: the other admission is `other-team` (409) and nothing of it is stored', fv.invitations.length === 2 && won === 1 && lost.status === 409 && lost.body.error === 'other-team' && box.m.in.tid === (r1.status === 200 ? tid : gus.tid) && (r1.status === 200 ? gus.state.n : ada.state.n) === (r1.status === 200 ? 1 : ada.state.n), J([r1.status, r2.status, lost && lost.body, box.m.in]));
      const loserTeam = r1.status === 200 ? gus : ada, loser = r1.status === 200 ? f2 : f1, again = await loser.api('POST', '/join', { tid: loserTeam.tid, mid: r1.status === 200 ? i2.mid : i1.mid, req: loser.req });
      await loserTeam.sync();
      ok('…and asking the other team again says `other-team` to the person', again.status === 200 || (again.status === 409 && again.body.error === 'other-team'), J(again.body));
      dee = r1.status === 200 ? f1 : null; // fay, if she ended in ada's team
      if (dee) { await ada.supply(); await dee.joined(); dee.cursor = ''; } else await ada.post('uninvite', { mid: i1.mid }); // else her invitation here, and its waiting request, are cancelled
      await ada.sync();
    }

    /* ------------------------------------------------ strict mode (§11.4) ------------------------------------------------ */
    {
      const set = await ada.post('settings', { admit: 'strict' }), inv = await ada.invite('hal@six.example'), hal = await org.person('hal@six.example'); note((await hal.signIn('join')).body);
      const j = await hal.join(tid, inv.mid); await bob.sync(); await ada.sync();
      const auto = await bob.post('admit', { mid: inv.mid, device: { did: hal.did, sign: hal.dev.pub.sign, dh: hal.dev.pub.dh }, via: 'auto', req: hal.req });
      const asAdmin = await bob.post('admit', { mid: inv.mid, device: { did: hal.did, sign: hal.dev.pub.sign, dh: hal.dev.pub.dh }, via: 'admin', req: hal.req });
      ok('in strict mode a request answers `strict`, shows on admin devices only, and a member\'s device can admit neither `auto` (422 via) nor as `admin` (422 admin)', set.status === 200 && j.body.state === 'strict' && !bob.last.joins.length && ada.last.joins.length === 1 && (await bob.api('GET', '/t/' + tid + '/joins')).body.joins.length === 0 && auto.status === 422 && auto.body.why === 'via' && asAdmin.status === 422 && asAdmin.body.why === 'admin', J([j.body, auto.body, asAdmin.body]));
      const notAdmin = await bob.api('POST', '/t/' + tid + '/joins/refuse', { did: hal.did }), refuse = await ada.api('POST', '/t/' + tid + '/joins/refuse', { did: hal.did }), twice = await ada.api('POST', '/t/' + tid + '/joins/refuse', { did: hal.did });
      const back = await hal.join(tid, inv.mid), late = await ada.post('admit', { mid: inv.mid, device: { did: hal.did, sign: hal.dev.pub.sign, dh: hal.dev.pub.dh }, via: 'admin', req: hal.req });
      ok('Refuse (admin only) deletes the request and blocks that device id: it cannot ask again, and cannot be admitted', notAdmin.status === 403 && J(refuse.body) === J({ ok: true }) && twice.status === 404 && back.status === 403 && back.body.error === 'not-invited' && late.status === 403, J([refuse.body, twice.status, back.body, late.body]));
      const hal2 = await org.person('hal@six.example'); note((await hal2.signIn('join')).body); await hal2.join(tid, inv.mid); await ada.sync();
      const letIn = await ada.post('admit', { mid: inv.mid, device: { did: hal2.did, sign: hal2.dev.pub.sign, dh: hal2.dev.pub.dh }, via: 'admin', req: hal2.req });
      await ada.supply(); await hal2.joined();
      ok('the admin lets a device in (`admit` via admin)', letIn.status === 200 && !!hal2.ring.team, J(letIn.body));
      await ada.post('settings', { admit: 'auto' });
      ada.hal = hal2; hal2.mid = inv.mid;
    }

    /* ---------------------------------------------- the join link (§6.7) ---------------------------------------------- */
    {
      const inv = await ada.invite('ivy@seven.example', ['bookings', 'crew'], { link: true, mail: false });
      const peek = await org.peek({ team: tid }), ivy = await org.person('ivy@seven.example'); note((await ivy.signIn('join')).body);
      const link = keys.readLink(new URL(inv.link.url).hash), wrongWho = await bob.api('GET', '/t/' + tid + '/pack/' + inv.mid), noLink = await ivy.api('GET', '/t/' + tid + '/pack/' + bob.mid);
      const pack = await ivy.api('GET', '/t/' + tid + '/pack/' + inv.mid);
      ok('an invitation with a join link stores its package and the link\'s wraps; GET pack gives them and the log to a sign-in with the invited address only (403 for another)', inv.res.status === 200 && !inv.res.body.mail && link.tid === tid && link.mid === inv.mid && wrongWho.status === 403 && noLink.status === 403 && pack.status === 200 && pack.body.wraps.length === 4 && pack.body.log.length === ada.state.n + 1 && peek.count.wraps > 0, J([inv.res.body, wrongWho.status, pack.status, pack.body.wraps && pack.body.wraps.length]));
      await ivy.take(pack.body.log); ivy.tid = tid; ivy.mid = inv.mid;
      const me = ivy.state.members[inv.mid], dev = await keys.openLink(link.secret, pack.body.pack, me.link, inv.mid);
      const body = { mid: inv.mid, device: { did: ivy.did, sign: ivy.dev.pub.sign, dh: ivy.dev.pub.dh }, via: 'link', proof: await log.linkProof(dev, { tid, mid: inv.mid, did: ivy.did, prev: ivy.state.head }) };
      // someone else with the link's keys but not the invited address's sign-in cannot use it
      const thief = await org.person('thief@seven.example'); note((await thief.signIn('start')).body); thief.tid = tid; thief.state = ivy.state;
      const stolen = await thief.post('admit', { mid: inv.mid, device: { did: thief.did, sign: thief.dev.pub.sign, dh: thief.dev.pub.dh }, via: 'link', proof: await log.linkProof(dev, { tid, mid: inv.mid, did: thief.did, prev: ivy.state.head }) });
      const used = await ivy.post('admit', body);
      ok('the invited person\'s own device appends its admission with the link\'s proof: no other device open, no join request; with the link but not the invited address\'s sign-in it is 403', stolen.status === 403 && used.status === 200 && ivy.state.members[inv.mid].state === 'member', J([stolen.body, used.body]));
      // the link's wraps open to the keys the log names, for the invitation's own pages
      const ring = {}; for (const w of pack.body.wraps) { const k = await keys.unwrap(w, { tid, me: dev, byPub: ivy.signer(w.by), kc: ivy.state.kcs[w.s][w.e] }); ring[w.s] = { blind: k.blind, keys: { [w.e]: k.key } }; }
      ivy.ring = ring;
      const after = await ivy.api('GET', '/t/' + tid + '/pack/' + inv.mid), p2 = await org.peek({ team: tid });
      await ada.sync();
      ok('a link is used once: its package and wraps are deleted, its scopes fall due in the log, and the pack is no longer served', J(Object.keys(ring).sort()) === J(['bookings', 'clients', 'crew', 'team']) && after.status === 404 && ada.state.scopes.bookings.due && ada.state.scopes.crew.due && ada.state.scopes.clients.due && ada.state.scopes.team.due && !ada.state.scopes.gear.due && !p2.devs.some(d => d.did === 'link:' + inv.mid), J([after.status, ada.state.scopes.bookings]));
      for (const s of ['team', 'bookings', 'crew']) await ada.rotate(s);
      await ada.supply();
      // An expired link.
      const inv2 = await ada.invite('jo@eight.example', ['bookings'], { link: true, mail: false, days: 1 }), jo = await org.person('jo@eight.example'); note((await jo.signIn('join')).body);
      // jo takes the package in time, but uses it two days late with an entry dated before the invitation ran out: the
      // reducer has no clock and would take it; the server's own clock is past the time (§7.5 step 4).
      const early2 = await jo.api('GET', '/t/' + tid + '/pack/' + inv2.mid); jo.tid = tid; await jo.take(early2.body.log);
      const link2 = keys.readLink(new URL(inv2.link.url).hash), dev2 = await keys.openLink(link2.secret, early2.body.pack, jo.state.members[inv2.mid].link, inv2.mid);
      const backdated = await log.append(jo.state, jo.dev, 'admit', { mid: inv2.mid, device: { did: jo.did, sign: jo.dev.pub.sign, dh: jo.dev.pub.dh }, via: 'link', proof: await log.linkProof(dev2, { tid, mid: inv2.mid, did: jo.did, prev: jo.state.head }) }, 0);
      await org.skew(2 * DAY);
      note((await jo.signIn('join')).body);
      const lateAdmit = await jo.api('POST', '/t/' + tid + '/log', { prev: jo.state.head, entries: [backdated] });
      ok('an admission under a run-out invitation is refused by the server\'s own clock (410 expired), whatever time the entry names', backdated.at < jo.state.members[inv2.mid].exp && lateAdmit.status === 410 && lateAdmit.body.error === 'expired', J(lateAdmit.body));
      const gone = await jo.api('GET', '/t/' + tid + '/pack/' + inv2.mid), tooLate = await jo.join(tid, inv2.mid);
      await org.alarm({ team: tid });
      const p3 = await org.peek({ team: tid }), lapse = await bob.sync().then(() => bob.post('lapse', { mid: inv2.mid }));
      await org.skew(0);
      ok('a run-out invitation serves no package (410 expired) and takes no join; the server deletes the link\'s wraps by its own clock, and any member\'s device signs `lapse`, which makes the link\'s scopes due (SEC-07)', gone.status === 410 && gone.body.error === 'expired' && tooLate.status === 410 && lapse.status === 200 && bob.state.scopes.bookings.due && bob.state.members[inv2.mid].state === 'gone', J([gone.body, tooLate.body, lapse.body, p3.count.wraps]));
      await ada.sync(); for (const s of ['team', 'bookings']) await ada.rotate(s);
      const early = await ada.invite('kim@nine.example', ['bookings'], { mail: false, days: 5 / (24 * 60) }), tooSoon = await ada.post('lapse', { mid: early.mid });
      // The log's own time runs two days ahead here (the entry above was signed by a fast clock), so the reducer, which
      // has no clock, would take a `lapse` dated after the invitation's end. The server's clock says it has 5 minutes left.
      const fast = await log.append(ada.state, ada.dev, 'lapse', { mid: early.mid }, ada.state.members[early.mid].exp + 1000), fastRes = await ada.api('POST', '/t/' + tid + '/log', { prev: ada.state.head, entries: [fast] });
      ok('`lapse` before the time is refused (422 bad-entry time) by the server\'s own clock, whatever time the entry and the log name', tooSoon.status === 422 && tooSoon.body.why === 'time' && fast.at > ada.state.members[early.mid].exp && ada.state.members[early.mid].exp > org.now() && fastRes.status === 422 && fastRes.body.why === 'time', J([tooSoon.body, fastRes.body]));
      await ada.post('uninvite', { mid: early.mid });
      ada.ivy = ivy;
    }
    for (const p of [bob, cy, ada.second]) await p.sync();

    /* ------------------------------------------- wraps and the refuse route (SEC-08) ------------------------------------------- */
    {
      // bob's second device needs every key bob has, at the newest epoch; cy can supply them.
      // The admin rotates Equipment. A new key is taken only with a wrap for every device that holds the scope after the
      // entry (and the recovery key): with one for itself and the recovery key only, every other holder would be left
      // without the key the server now asks everyone to write with.
      const b2 = bob.d2, e2 = ada.state.scopes.gear.e + 1, fresh = keys.newScope().key, rot = await ada.entry('rotate', { s: 'gear', e: e2, kc: await keys.kcOf(fresh, ada.ring.gear.blind) }), nextSt = await log.reduce(ada.state, rot);
      const wasRing = ada.ring.gear, holds = log.holders(nextSt, 'gear'), toAll = holds.map(to => ({ s: 'gear', e: e2, to }));
      ada.ring.gear = { blind: ada.ring.gear.blind, keys: { ...ada.ring.gear.keys, [e2]: fresh } };
      const rotWith = async list => ada.api('POST', '/t/' + tid + '/log', { prev: ada.state.head, entries: [rot], wraps: await ada.wraps(list, nextSt) });
      const bare = await rotWith([{ s: 'gear', e: e2, to: ada.did }]), few = await rotWith([{ s: 'gear', e: e2, to: ada.did }, { s: 'gear', e: e2, to: 'recovery' }]);
      const butOne = [];
      for (const to of holds.filter(h => h !== ada.did && h !== 'recovery')) butOne.push([to, await rotWith(toAll.filter(w => w.to !== to))]);
      const unmoved = (await ada.api('GET', '/t/' + tid + '/log?from=' + nextSt.n));
      // (every holder at once is more than a batch of wraps may be: shown here with a batch of 5)
      await org.set({ limits: { wrapsBatch: 5 } }); const rotated = await rotWith(toAll); await org.set({ limits: { wrapsBatch: null } });
      await ada.take([rot]);
      const missing = (r, to) => r.status === 422 && r.body.error === 'bad-wrap' && r.body.why === 'missing' && r.body.s === 'gear' && r.body.e === e2 && (to === undefined ? holds.includes(r.body.to) && r.body.to !== ada.did : r.body.to === to);
      ok('a rotation must come with the new key wrapped for every device that holds the scope after it and for the recovery key (422 bad-wrap missing, naming one left out): for itself only, for itself and the recovery key only, for all but any one holder', holds.length >= 5 && holds.includes(b2.did) && holds.includes(cy.did) && missing(bare) && missing(few) && few.body.to !== 'recovery' && butOne.length === holds.length - 2 && butOne.every(([to, r]) => missing(r, to)), J([holds.length, bare.body, few.body, butOne.map(([to, r]) => [r.status, r.body.to === to])]));
      ok('…nothing of a refused rotation is kept (the log has not moved); with a wrap for every holder it is taken, all of them in the one request though they are more than a batch', holds.length > 5 && unmoved.status === 200 && unmoved.body.entries.length === 0 && unmoved.body.head.n === nextSt.n - 1 && rotated.status === 200 && rotated.body.head.n === nextSt.n, J([unmoved.body && unmoved.body.head, rotated.body]));
      // bob's second device reports the admin's wrap as one it would not take, so it lacks the newest key and the need
      // shows for the other holders: cy can supply it.
      const refusal = async (who, w, why, at = org.now()) => ({ s: w.s, e: w.e, by: w.by, why, at, sig: await who.dev.sign('refuse', { t: tid, s: w.s, e: w.e, to: who.did, by: w.by, why, at }) });
      note(await b2.api('POST', '/t/' + tid + '/wraps/refuse', await refusal(b2, { s: 'gear', e: e2, by: ada.did }, 'kc')));
      await b2.sync(); await bob.sync(); await cy.sync();
      ok('…and every holder that syncs has the new key at once, with nothing more asked of anyone', !!bob.ring.gear.keys[e2] && !!cy.ring.gear.keys[e2] && !b2.ring.gear.keys[e2] && wasRing !== ada.ring.gear, J([Object.keys(bob.ring.gear.keys), Object.keys(cy.ring.gear.keys), Object.keys(b2.ring.gear.keys)]));
      const need = { s: 'gear', e: e2, to: b2.did };
      const mine = await cy.wraps([need]), notMine = await bob.api('POST', '/t/' + tid + '/wraps', { wraps: mine });
      const badSig = await cy.api('POST', '/t/' + tid + '/wraps', { wraps: [{ ...mine[0], sig: mine[0].sig.slice(0, -4) + 'AAAA' }] });
      const forHal = await ada.wraps([{ s: 'money', e: 1, to: b2.did }]).catch(() => []), toNonHolder = await ada.api('POST', '/t/' + tid + '/wraps', { wraps: [await keys.wrap({ tid, s: 'money', e: 1, key: ada.ring.money.keys[1], blind: ada.ring.money.blind, to: b2.did, toDh: b2.dev.pub.dh, by: ada.dev })] });
      const tooMany = await cy.api('POST', '/t/' + tid + '/wraps', { wraps: Array(51).fill(mine[0]) });
      ok('a wrap is refused when its poster is not its sender (422 writer), its signature does not check (422 sig), or its recipient does not hold the scope (422 writer); 51 in one request are refused (400)', notMine.status === 422 && notMine.body.error === 'bad-wrap' && notMine.body.why === 'writer' && badSig.status === 422 && badSig.body.why === 'sig' && toNonHolder.status === 422 && toNonHolder.body.why === 'writer' && tooMany.status === 400 && forHal.length === 1, J([notMine.body, badSig.body, toNonHolder.body, tooMany.status]));
      // A wrap that will not open: right signature, wrong key inside. Only the receiving device can tell.
      const bad = await keys.wrap({ tid, s: 'gear', e: need.e, key: keys.newScope().key, blind: cy.ring.gear.blind, to: b2.did, toDh: b2.dev.pub.dh, by: cy.dev });
      const took = await cy.api('POST', '/t/' + tid + '/wraps', { wraps: [bad] });
      b2.refusedWraps = []; await b2.sync();
      const told = b2.refusedWraps.find(r => r.w.by === cy.did);
      const unsigned = await b2.api('POST', '/t/' + tid + '/wraps/refuse', { ...(await refusal(b2, bad, 'kc')), sig: (await refusal(bob, bad, 'kc')).sig });
      const refused = await b2.api('POST', '/t/' + tid + '/wraps/refuse', await refusal(b2, bad, 'kc')), twice = await b2.api('POST', '/t/' + tid + '/wraps/refuse', await refusal(b2, bad, 'kc'));
      ok('the server cannot tell a wrap with the wrong key inside (it takes it); the device it is for can (`kc`), and reports it signed: the wrap is deleted', took.status === 200 && took.body.taken === 1 && !!told && told.why === 'kc' && !b2.ring.gear.keys[e2] && unsigned.status === 403 && refused.status === 200 && J(refused.body) === J({ ok: true, left: 2 }) && twice.status === 404, J([took.body, told && told.why, unsigned.status, refused.body, twice.status]));
      const retry = await cy.api('POST', '/t/' + tid + '/wraps', { wraps: mine }), adaNeeds = (await ada.sync()).body.needs, cyNeeds = (await cy.sync()).body.needs;
      ok('…that sender\'s wrap for that key and device is never taken again (409 wrap-refused), the need shows again for every other holder and not for that sender', retry.status === 409 && retry.body.error === 'wrap-refused' && adaNeeds.some(x => x.s === 'gear' && x.to === b2.did) && !cyNeeds.some(x => x.s === 'gear' && x.e === need.e && x.to === b2.did), J([retry.body, adaNeeds.length, cyNeeds]));
      await ada.supply(); await b2.sync();
      ok('…and a good wrap from another device gives the key: one bad sender cannot stand in its way', !!b2.ring.gear && !!b2.ring.gear.keys[need.e]);
      // Three refusals between the same two members silence that sender for that receiver's devices; the admin's wrap is always taken.
      for (const [s, d] of [['venues', bob.d3], ['crew', bob.d3]]) {
        await d.sync();
        const e = cy.state.scopes[s].e, w = await keys.wrap({ tid, s, e, key: keys.newScope().key, blind: cy.ring[s].blind, to: d.did, toDh: d.dev.pub.dh, by: cy.dev });
        await cy.api('POST', '/t/' + tid + '/wraps', { wraps: [w] });
        await d.api('POST', '/t/' + tid + '/wraps/refuse', await refusal(d, w, 'kc'));
      }
      await bob.d4.sync();
      const quiet = await cy.api('POST', '/t/' + tid + '/wraps', { wraps: await cy.wraps([{ s: 'gear', e: need.e, to: bob.d4.did }]) }), seen = (await ada.sync()).body.refusals;
      const adminBad = await keys.wrap({ tid, s: 'venues', e: ada.state.scopes.venues.e, key: keys.newScope().key, blind: ada.ring.venues.blind, to: bob.d4.did, toDh: bob.d4.dev.pub.dh, by: ada.dev });
      await ada.api('POST', '/t/' + tid + '/wraps', { wraps: [adminBad] });
      const refAdmin = await bob.d4.api('POST', '/t/' + tid + '/wraps/refuse', await refusal(bob.d4, adminBad, 'kc')), adminAgain = await ada.api('POST', '/t/' + tid + '/wraps', { wraps: await ada.wraps([{ s: 'venues', e: ada.state.scopes.venues.e, to: bob.d4.did }]) });
      ok('after three refusals between two members that sender\'s wraps are not taken for any device of that receiver; the admin sees the pair counted; an admin device\'s wrap is always taken, even after a refusal', quiet.status === 409 && quiet.body.error === 'wrap-refused' && seen.some(r => r.bymid === cy.mid && r.tomid === bob.mid && r.n === 3) && refAdmin.status === 200 && adminAgain.status === 200 && adminAgain.body.taken === 1, J([quiet.body, seen, refAdmin.body, adminAgain.body]));
      // A silenced sender still changes a key: its wraps for that receiver are left out (the receiver is given the key
      // by another holder, as a need), and the rotation is taken. One member's refusals stop nobody else's new key.
      const invZ = await ada.invite('zed@ten.example', ['gear'], { mail: false }), zed = await org.person('zed@ten.example'); note((await zed.signIn('join')).body);
      await zed.join(tid, invZ.mid); await ada.sync();
      note((await ada.post('admit', { mid: invZ.mid, device: { did: zed.did, sign: zed.dev.pub.sign, dh: zed.dev.pub.dh }, via: 'auto', req: zed.req })).body);
      await zed.joined(); zed.cursor = ''; await zed.sync();
      const zDrop = await zed.post('drop', { did: zed.did }); await cy.sync();
      const eZ = cy.state.scopes.gear.e + 1, cyRot = await cy.rotate('gear'); await ada.sync(); await bob.d4.sync();
      const bobDevs = Object.keys(cy.state.members[bob.mid].devices), keyFirst = !!bob.d4.ring.gear.keys[eZ];
      const needed = (await ada.sync()).body.needs.filter(n => n.s === 'gear' && n.e === eZ).map(n => n.to);
      await ada.supply(); await bob.d4.sync();
      await ada.sync(); note((await ada.rotate('team')).body); for (const d of [bob, cy, bob.d4]) await d.sync();   // (zed's drop made the team's own page due too)
      ok('a member whose wraps one receiver\'s member has refused three times can still change a key that member holds: the rotation is taken, none of its wraps for that member\'s devices is delivered, and another holder gives them the key', zDrop.status === 200 && cyRot.status === 200 && cy.state.scopes.gear.e === eZ && !!ada.ring.gear.keys[eZ] && bobDevs.length >= 2 && !keyFirst && bobDevs.every(d => needed.includes(d)) && !needed.includes(ada.did) && !!bob.d4.ring.gear.keys[eZ], J([zDrop.status, cyRot.status, cyRot.body, keyFirst, bobDevs.length, needed]));
      const notAdmin = await bob.api('POST', '/t/' + tid + '/wraps/refuse', { clear: { by: cy.mid, to: bob.mid } }), cleared = await ada.api('POST', '/t/' + tid + '/wraps/refuse', { clear: { by: cy.mid, to: bob.mid } }), heard = await cy.api('POST', '/t/' + tid + '/wraps', { wraps: await cy.wraps([{ s: 'gear', e: need.e, to: bob.d4.did }]) });
      ok('…until the admin has looked and cleared the pair (admin only)', notAdmin.status === 403 && cleared.status === 200 && heard.status === 200 && heard.body.taken === 1, J([notAdmin.status, cleared.body, heard.body]));
      await ada.supply();
      // A holder answers a newcomer's needs first, with the right key and another blind key (what records are filed
      // under). The log's check covers both, so the newcomer's device refuses it as it refuses a wrong key, reports it
      // against that sender, and keeps the admin's honest wrap that follows: it reads and writes where everyone does.
      const invN = await ada.invite('nia@seven.example', ['gear'], { mail: false }), nia = await org.person('nia@seven.example'); note((await nia.signIn('join')).body);
      await nia.join(tid, invN.mid, { email: nia.email }); await ada.sync();
      const admN = await ada.post('admit', { mid: invN.mid, device: { did: nia.did, sign: nia.dev.pub.sign, dh: nia.dev.pub.dh }, via: 'auto', req: nia.req });
      const needsN = (await cy.sync()).body.needs.filter(n => n.to === nia.did && cy.ring[n.s] && cy.ring[n.s].keys[n.e]), other = [];
      for (const n of needsN) other.push(await keys.wrap({ tid, s: n.s, e: n.e, key: cy.ring[n.s].keys[n.e], blind: keys.newScope().blind, to: nia.did, toDh: nia.dev.pub.dh, by: cy.dev }));
      const tookN = await cy.api('POST', '/t/' + tid + '/wraps', { wraps: other }), early = await ada.supply();
      await nia.joined(); nia.cursor = ''; nia.refusedWraps = []; await nia.sync();
      const badN = nia.refusedWraps.filter(r => r.w.by === cy.did), reportsN = [];
      for (const r of badN) reportsN.push((await nia.api('POST', '/t/' + tid + '/wraps/refuse', await refusal(nia, r.w, r.why))).status);
      ok('a wrap with the right key and another blind key: the server takes it (it cannot tell), the device it is for refuses every one of them as `kc`, keeps no key from them, and reports them against their sender', admN.status === 200 && needsN.length >= 2 && tookN.status === 200 && tookN.body.taken === needsN.length && badN.length === needsN.length && badN.every(r => r.why === 'kc') && Object.keys(nia.ring).length === 0 && reportsN.every(c => c === 200), J([admN.status, needsN.length, tookN.body, early.body, badN.map(r => r.why), Object.keys(nia.ring), reportsN]));
      const late = await ada.supply(); nia.refusedWraps = []; await nia.sync();
      const rightBlind = ['team', 'gear'].every(sc => nia.ring[sc] && Buffer.from(nia.ring[sc].blind).equals(Buffer.from(ada.ring[sc].blind)) && !nia.ring[sc].blinds);
      const gid = 'gnia1', wrote = await nia.push('gear:' + gid, { id: gid, name: 'Slider', qty: 1 }), whereN = await keys.blindOf(ada.ring.gear.blind, 'gear:' + gid); await ada.sync();
      const readN = await ada.openRec(ada.recs['gear|' + whereN]).then(i => i.body.name, e => e.code);
      ok('…and the honest wrap that follows is taken and never reported for differing: the newcomer holds the scope\'s own blind key, files its record where every holder looks, and the admin opens it', late.status === 200 && late.body.taken >= needsN.length && nia.refusedWraps.length === 0 && rightBlind && !!wrote.result && wrote.result.ok === true && wrote.item.k === whereN && readN === 'Slider', J([late.body, nia.refusedWraps.map(r => r.why), rightBlind, wrote.result, wrote.item && wrote.item.k === whereN, readN]));
      for (const p of [bob, cy]) await p.sync();
    }
    /* ------------------------ the test server's pass-through, for later tracks' browser specs ------------------------ */
    {
      // tests/lib.mjs serve() runs in the runner; a spec's harness tells it where it is with <root>/.org-harness.json.
      const { serve } = await import(path.join(REPO, 'tests/lib.mjs')), root = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-org-pass-'));
      const server = await serve(root, 0, ''), base = 'http://127.0.0.1:' + server.address().port, get = async (p, init) => { const r = await fetch(base + p, init); return { status: r.status, text: await r.text() }; };
      const offStatus = await get('/org/status'), offOther = await get('/org/me'), offLicence = await get('/licence/web/status');
      fs.writeFileSync(path.join(root, '.org-harness.json'), JSON.stringify({ url: org.url }));
      const onStatus = await get('/org/status'), onLicence = await get('/licence/web/status'), passed = await get('/org/t/' + tid + '/sync', { headers: { Authorization: 'Bearer ' + bob.token, 'X-Test-IP': bob.ip } });
      const ws = new WebSocket(base.replace('http', 'ws') + '/org/t/' + tid + '/live?k=' + encodeURIComponent(await bob.ticket())), frames = [];
      ws.onmessage = e => frames.push(String(e.data)); await new Promise(r => { ws.onopen = () => { ws.send('ping'); r(); }; ws.onerror = () => r(); }); await sleep(400); ws.close();
      fs.rmSync(path.join(root, '.org-harness.json')); const after = await get('/org/status');
      server.close(); fs.rmSync(root, { recursive: true, force: true });
      ok('the test server answers /org as the live Worker does with ORG unset while no harness has said where it is', offStatus.text === '{"mode":"off"}' && offOther.status === 503 && offOther.text === '{"error":"not-ready"}' && offLicence.text === '{"on":false}' && after.text === '{"mode":"off"}', J([offStatus, offOther, offLicence]));
      ok('…and passes /org requests, the socket upgrade and the status answer\'s `org` member through to a harness that has', JSON.parse(onStatus.text).mode === 'on' && onLicence.text === '{"on":false,"org":{"mode":"on","apps":"join"}}' && passed.status === 200 && JSON.parse(passed.text).head.n === bob.state.n && frames.some(f => /"t":"hello"/.test(f)) && frames.includes('pong'), J([onStatus.text, onLicence.text, passed.status, frames.length]));
    }
    await second(org, { ada, bob, cy, dee, tid, member, note, post, secrets, ip });
    /* ------------------------------------------------- the logs (decision 23) ------------------------------------------------- */
    {
      // (workerd itself may note a connection the other side dropped; those are not the Worker's lines.)
      const lines = org.logs.map(l => l.message).filter(l => l.startsWith('org ')), all = lines.join('\n');
      const leaked = [...secrets].filter(s => s && all.includes(s));
      ok('the Worker logged errors and refusals only: one line each, the route\'s name, the code and the team id', lines.length > 20 && lines.every(l => /^org [A-Za-z]+ [a-z0-9-]+( t_[A-Za-z0-9_-]{22})?$/.test(l)), J(lines.filter(l => !/^org [A-Za-z]+ [a-z0-9-]+( t_[A-Za-z0-9_-]{22})?$/.test(l)).slice(0, 5)));
      ok('…never an address, a token, a code or anything sealed', !/@|\.example|v1\.[A-Za-z0-9_-]{20}|Bearer/.test(all) && leaked.length === 0 && secrets.size > 20, leaked.length + ' of ' + secrets.size);
      ok('…and no server error anywhere in the run', !lines.some(l => / server/.test(l)) && org.logs.every(l => l.message.startsWith('org ') || /disconnected|Broken pipe|kj::/.test(l.message)), J(lines.filter(l => / server/.test(l)).slice(0, 5)));
    }
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    for (const h of stops) await h.stop().catch(() => {});
  }
})();

// The second half: records, chat, files, the socket, devices, removal, rotation, recovery, read-only, closed, the end.
async function second(org, c) {
  const { ada, bob, cy, tid, member, note, secrets } = c;
  const { keys, log, envelope, proto } = org.K, T = '/t/' + tid, LIM = proto.LIMITS;
  const all = async (...ps) => { for (const p of ps) await p.sync(); };
  const usage = async () => (await org.peek({ team: tid })).usage;

  /* ----------------------------------------- records: compare-and-swap (§8.5) ----------------------------------------- */
  const lee = await member(ada, 'lee@ten.example', ['crew']); // a member without Bookings
  await all(ada, bob, cy, lee);
  let room; // the booking's chat room: b.<the record's blind key>
  {
    const first = await bob.push('booking:b1', { id: 'b1', title: 'Harbour shoot', date: '2026-12-10' });
    secrets.add(first.item.ct.slice(0, 60));
    const resent = (await bob.api('POST', T + '/push', { items: [first.item] })).body.results[0];
    room = 'b.' + first.item.k;
    await all(cy, lee, ada);
    const got = cy.last.recs.find(r => r.k === first.item.k), opened = got && (await cy.openRec(got));
    ok('a sealed record is pushed (base 0, version 1) and answers its place in the change order; sent again after a lost answer it is `ok` again with the same place', first.status === 200 && first.result.ok === true && first.result.c > 0 && J(resent) === J(first.result), J([first.result, resent]));
    ok('another member who holds the page pulls exactly those bytes, and they open: the server kept them unread and whole', !!got && got.ct === first.item.ct && got.ver === 1 && opened.body.title === 'Harbour shoot' && opened.by === bob.did, J(got && [got.s, got.ver]));
    const leeSees = lee.last.recs.some(r => r.s === 'bookings'), leePush = (await lee.api('POST', T + '/push', { items: [{ ...first.item, base: 1, ver: 2 }] })).body.results[0];
    ok('a member without the page is sent none of its records, and a write to it is `forbidden`', !leeSees && lee.last.recs.every(r => ['team', 'crew'].includes(r.s)) && leePush.error === 'forbidden', J([leeSees, leePush]));
    // Two devices change version 1 at once: the first wins, the second is told and given what is there.
    const mine = await bob.push('booking:b1', { id: 'b1', title: 'Harbour shoot, day 2', date: '2026-12-10' });
    const theirs = await cy.push('booking:b1', { id: 'b1', title: 'Harbour shoot (cy)', date: '2026-12-10' });
    const merged = await cy.push('booking:b1', { id: 'b1', title: 'Harbour shoot (merged)', date: '2026-12-10' });
    const skip = await cy.seal('booking:b1', { id: 'b1', title: 'x', date: '2026-12-10' }, { base: 3, ver: 5 }), skipped = (await cy.api('POST', T + '/push', { items: [skip] })).body.results[0];
    ok('compare-and-swap: of two writers from version 1 the first is taken; the second gets `conflict` with the version that is there, and its next push, on top of that, is taken', mine.result.ok && theirs.result.error === 'conflict' && theirs.result.cur.ver === 2 && theirs.result.cur.ct === mine.item.ct && merged.result.ok === true && merged.item.ver === 3 && skipped.error === 'conflict' && skipped.cur.ver === 3, J([mine.result, theirs.result.error, merged.result, skipped.error]));
    // What the server can check of bytes it cannot open: the size class, the header, the limit.
    const raw = Buffer.from(first.item.ct, 'base64url'), item = (ct, more = {}) => ({ ...first.item, base: 3, ver: 4, ct: Buffer.from(ct).toString('base64url'), ...more });
    const res = async it => (await bob.api('POST', T + '/push', { items: [it] })).body.results[0];
    const odd = await res(item(Buffer.concat([raw, Buffer.alloc(7)]))), huge = await res(item(Buffer.concat([raw, Buffer.alloc(LIM.recordSealed + 65536 - raw.length)])));
    const otherScope = await res(item(raw, { s: 'crew', e: bob.state.scopes.crew.e })), flag = await res(item(raw, { f: 1 })), noMagic = await res(item(Buffer.concat([Buffer.from('VXM1'), raw.subarray(4)])));
    const many = await bob.api('POST', T + '/push', { items: Array(51).fill(first.item) });
    ok('a sealed size that is not a size class (400), a record over 1 MiB (too-large), bytes whose header is another scope\'s, another flag\'s or not a record\'s (400), and 51 items in one push (400) are refused', odd.error === 'bad-request' && huge.error === 'too-large' && otherScope.error === 'bad-request' && flag.error === 'bad-request' && noMagic.error === 'bad-request' && many.status === 400, J([odd, huge, otherScope, flag, noMagic, many.status]));
    // A push of 50 items moves the team's counter by exactly 50, each item with a number of its own in the order sent,
    // and a device that syncs from where it stood is given all 50. (The counter's row is written once for the request.)
    await bob.sync(); await cy.sync();
    const stood = cy.cursor, c50 = (await cy.api('GET', T + '/sync?since=' + encodeURIComponent(stood))).body.c, fifty = [];
    for (let i = 0; i < 50; i++) fifty.push(await bob.seal('booking:w' + i, { id: 'w' + i, title: 'Shoot ' + i, date: '2026-12-11' }));
    const held0 = (await org.peek({ team: tid })).usage.text, size50 = fifty.reduce((n, it) => n + Buffer.from(it.ct, 'base64url').length, 0);
    const push50 = await bob.api('POST', T + '/push', { items: fifty }), pull50 = await cy.api('GET', T + '/sync?since=' + encodeURIComponent(stood)), peek50 = await org.peek({ team: tid }), held50 = peek50.usage.text;
    const nums = push50.body.results.map(r => r.c), got50 = pull50.body.recs.map(r => r.k);
    ok('a push of 50 items leaves the counter exactly 50 higher, each item numbered in the order sent, and a sync from the counter before it returns all 50; what the team holds and the counter\'s own row are written with them', held50 === held0 + size50 && size50 > 0 && peek50.counter === c50 + 50 && push50.status === 200 && push50.body.results.every(r => r.ok === true) && J(nums) === J(fifty.map((x, i) => c50 + 1 + i)) && pull50.body.c === c50 + 50 && pull50.body.recs.length === 50 && J(pull50.body.recs.map(r => r.c)) === J(nums) && fifty.every(it => got50.includes(it.k)), J([c50, nums.slice(0, 3), pull50.body.c, pull50.body.recs.length]));
    // …an item that is not taken has no number and moves nothing: of three, with the middle one a conflict, the counter is 2 higher.
    const trio = [await bob.seal('booking:v1', { id: 'v1', title: 'One', date: '2026-12-12' }), { ...(await bob.seal('booking:v2', { id: 'v2', title: 'Two', date: '2026-12-12' })), base: 4, ver: 5 }, await bob.seal('booking:v3', { id: 'v3', title: 'Three', date: '2026-12-12' })];
    const push3 = await bob.api('POST', T + '/push', { items: trio }), again3 = await bob.api('POST', T + '/push', { items: trio }), c53 = (await cy.api('GET', T + '/sync?since=' + encodeURIComponent(stood))).body;
    ok('…an item that is not taken has no number and moves nothing; the same push again answers the same and moves nothing', J(push3.body.results.map(r => r.ok ? r.c : r.error)) === J([c50 + 51, 'conflict', c50 + 52]) && J(again3.body.results.map(r => r.ok ? r.c : r.error)) === J([c50 + 51, 'conflict', c50 + 52]) && c53.c === c50 + 52 && c53.recs.length === 52, J([push3.body.results.map(r => r.ok ? r.c : r.error), again3.body.results.map(r => r.ok ? r.c : r.error), c53.c, c53.recs.length]));
    await bob.sync(); await cy.sync();
    await bob.sync();
    const gone = await bob.push('booking:b1', null, { gone: true }), back = await bob.push('booking:b1', { id: 'b1', title: 'Harbour shoot again', date: '2026-12-10' });
    ok('a deletion is a version like any other, and what is written after it carries on from its number', gone.result.ok && gone.item.f === 1 && gone.item.ver === 4 && back.result.ok && back.item.ver === 5, J([gone.result, back.item.ver]));
    const u = await usage(); await org.hooks({ quota: { text: u.text + 300 } });
    const full = await bob.push('booking:b2', { id: 'b2', title: 'No room', date: '2026-12-11' });
    await org.hooks({ reset: true });
    const roomy = await bob.push('booking:b2', { id: 'b2', title: 'Quay shoot', date: '2026-12-11' });
    ok('a write past the team\'s text quota is `quota-text`; with room it is taken', full.result.error === 'quota-text' && roomy.result.ok === true, J([full.result, roomy.result]));
    // Quote and invoice numbers (§8.7).
    const noMoney = await bob.api('POST', T + '/number', { kind: 'quote' }), n1 = await cy.api('POST', T + '/number', { kind: 'quote' }), n2 = await cy.api('POST', T + '/number', { kind: 'quote' }), inv1 = await cy.api('POST', T + '/number', { kind: 'invoice' });
    const memberSet = await cy.api('POST', T + '/number', { kind: 'quote', set: 500 }), set = await ada.api('POST', T + '/number', { kind: 'quote', set: 100 }), n3 = await cy.api('POST', T + '/number', { kind: 'quote' }), backwards = await ada.api('POST', T + '/number', { kind: 'quote', set: 50 }), what = await cy.api('POST', T + '/number', { kind: 'receipt' });
    ok('quote and invoice numbers come from the server, one after another, for members with Money only; the admin sets where they stand, never backwards', noMoney.status === 403 && n1.body.n === 1 && n2.body.n === 2 && inv1.body.n === 1 && memberSet.status === 403 && set.body.n === 100 && n3.body.n === 101 && backwards.status === 400 && what.status === 400, J([noMoney.status, n1.body, n2.body, set.body, n3.body, backwards.status]));
    // The approvals floor (§15.15, the owner's decision of 13 December): once an admin's device turns approvals on, its
    // team:main item names the level a writer needs (`floor`), and the server takes no record from a push that declares
    // less (`reads`; a build from before declares nothing), each item refused `proto` (why `floor`), which an older Vdex
    // already shows as "out of date: update". Reading and chat stay open; a device that updates is let in at once.
    {
      const R = proto.PLAN_READS, cur = async p => ((await p.api('GET', T + '/sync')).body || {}).floor || 0;
      const before = await bob.push('booking:f0', { id: 'f0', title: 'Before the floor', date: '2026-12-12' });
      const byMember = await bob.push('avail:' + bob.mid, { id: bob.mid, days: [] }, { reads: R, floor: R }), memberSays = await cy.push('avail:' + cy.mid, { id: cy.mid, days: [] }, { reads: R, floor: R });
      const onAfterMember = await cur(bob);
      const set = await ada.push('team:main', { id: 'main', name: 'Floor team', approve: { who: 'admin', what: ['confirm'] } }, { reads: R, floor: R }), on = await cur(bob), onCy = await cur(lee);
      const old = await bob.push('booking:f1', { id: 'f1', title: 'Older Vdex', status: 'Confirmed', date: '2026-12-12' });
      const low = await bob.push('booking:f1', { id: 'f1', title: 'A level below', status: 'Confirmed', date: '2026-12-12' }, { reads: R - 1 });
      const odd = await bob.push('booking:f1', { id: 'f1', title: 'Not a number', date: '2026-12-12' }, { reads: '9' });
      const adminOld = await ada.push('booking:f2', { id: 'f2', title: 'The admin\'s older device', date: '2026-12-12' });
      await all(cy); const seen = cy.last.recs.filter(r => r.k === old.item.k).length;
      const reads = await bob.api('GET', T + '/sync'), chat = await bob.say('b.' + before.item.k, 'Can\'t save: my Vdex says update');
      const updated = await bob.push('booking:f1', { id: 'f1', title: 'Updated', date: '2026-12-12' }, { reads: R });
      const newer = await bob.push('booking:f3', { id: 'f3', title: 'A later Vdex', date: '2026-12-12' }, { reads: R + 1 });
      // …and shares (B2), the other way a booking's fields leave an admin's device: an older admin device (no `reads`)
      // could seal its refused edit into a freelancer's or guest's share. Its puts are refused as pushes are, before
      // anything in them is looked at; a removal stays open, so taking someone's access away always works.
      const bogus = { mid: 'm_' + 'Q'.repeat(16), id: 'Q'.repeat(22), tag: 'Q'.repeat(22), at: org.now(), ct: 'AAAA', sig: 'x' };
      const shOld = await ada.api('POST', T + '/shares', { put: [bogus] }), shLow = await ada.api('POST', T + '/shares', { put: [bogus], reads: R - 1 });
      const shNew = await ada.api('POST', T + '/shares', { put: [bogus], reads: R }), shDel = await ada.api('POST', T + '/shares', { del: [{ mid: bogus.mid, id: bogus.id, at: bogus.at, sig: 'x' }] });
      // The floor is a fixed level, the one at which the push gate and the outbox's approval gate exist (APPR_READS), not
      // whatever a build reads (PLAN_READS rises with each feature): an admin's later build names the same floor, and a
      // device of this build, which enforces approvals fully, is never shut out by it.
      const A = proto.APPR_READS, src = fs.readFileSync(path.join(ROOT, 'js/org/outbox.js'), 'utf8'), floorOfSrc = (src.match(/const floorOf = [^\n]*/) || [''])[0];
      const later = await ada.push('team:main', { id: 'main', name: 'Floor team', approve: { who: 'admin', what: ['confirm'] } }, { reads: R + 1, floor: A }), laterFloor = await cur(bob);
      const atA = await bob.push('booking:f5', { id: 'f5', title: 'This build, under a later admin build', date: '2026-12-12' }, { reads: A });
      const badFloor = await ada.push('team:main', { id: 'main', name: 'Floor team' }, { reads: R, floor: -1 }), bigFloor = await ada.push('team:main', { id: 'main', name: 'Floor team' }, { reads: R, floor: 1000 });
      const keep = await ada.push('team:main', { id: 'main', name: 'Floor team, renamed' }, { reads: R }), still = await cur(bob);
      const off = await ada.push('team:main', { id: 'main', name: 'Floor team' }, { reads: R, floor: 0 }), lifted = await cur(bob);
      const after = await bob.push('booking:f4', { id: 'f4', title: 'Older Vdex, approvals off', date: '2026-12-12' });
      ok('before approvals the server takes a push that declares nothing; a member\'s item naming a floor sets none', before.result.ok === true && byMember.result.ok === true && memberSays.result.ok === true && onAfterMember === 0, J([before.result, byMember.result, memberSays.result, onAfterMember]));
      ok('an admin\'s team:main item with `floor` sets it: every device\'s sync says so', set.result.ok === true && on === R && onCy === R, J([set.result, on, onCy]));
      ok('…then a push that declares nothing (an older Vdex), a lower level or not a number is refused item by item, `proto` (why `floor`, the level needed), and nothing is stored', old.status === 200 && old.result.error === 'proto' && old.result.why === 'floor' && old.result.min === R && low.result.error === 'proto' && odd.result.error === 'proto' && seen === 0, J([old.status, old.result, low.result, odd.result, seen]));
      ok('…the admin\'s own older device too', adminOld.result.error === 'proto', J(adminOld.result));
      ok('…while reading and the team\'s chat stay open to it', reads.status === 200 && Array.isArray(reads.body.recs) && chat.status === 200, J([reads.status, chat.status]));
      ok('…and the same device, updated, is let in at once (its level, or a later one)', updated.result.ok === true && newer.result.ok === true, J([updated.result, newer.result]));
      ok('…and an admin\'s share put that declares nothing or less is refused too (`proto`, why `floor`), before anything is checked; one that declares the level goes on to the usual checks, and a removal is never held', shOld.status === 426 && shOld.body.error === 'proto' && shOld.body.why === 'floor' && shOld.body.min === R && shLow.body.error === 'proto' && shNew.body.error !== 'proto' && shNew.status === 404 && shDel.body.error !== 'proto' && shDel.status === 403, J([shOld.status, shOld.body, shLow.body, shNew.status, shNew.body, shDel.status, shDel.body]));
      ok('the floor a rule needs is a fixed level (APPR_READS), at or below what this build reads, never PLAN_READS: floorFor names it while anything needs approval, else 0, and the outbox sends that; while a Team Budget approval is on (which the build before drops), TB_READS, and every push declares what this build reads (BUDGET_READS)', Number.isSafeInteger(A) && A === 5 && A <= R && typeof proto.floorFor === 'function' && proto.floorFor({ who: 'admin', what: ['confirm'] }) === A && proto.floorFor({ who: 'admin', what: [] }) === 0 && proto.floorFor(undefined) === 0 && proto.floorFor({ who: 'admin', what: [], more: ['claim'] }) === proto.TB_READS && proto.floorFor({ who: 'admin', what: ['confirm'], more: ['dept'] }) === proto.TB_READS && proto.floorFor({ who: 'admin', what: ['confirm'], more: [] }) === A && proto.TB_READS === proto.BUDGET_READS && /reads: BUDGET_READS, /.test(src) && !/PLAN_READS/.test(String(proto.floorFor)) && /floorFor\(/.test(floorOfSrc) && !/PLAN_READS/.test(floorOfSrc), J([A, R, floorOfSrc]));
      ok('…an admin on a later build (declaring more) keeps the floor at that level, and a device declaring that level still writes', later.result.ok === true && laterFloor === A && atA.result.ok === true, J([later.result, laterFloor, atA.result]));
      ok('a floor that is not a whole number from 0 to 99 is refused (400 bad-request), and a team:main write that names none leaves it as it was', badFloor.result.error === 'bad-request' && bigFloor.result.error === 'bad-request' && keep.result.ok === true && still === R, J([badFloor.result, bigFloor.result, keep.result, still]));
      ok('turning approvals off (floor 0) lifts it: an older Vdex writes again', off.result.ok === true && lifted === 0 && after.result.ok === true, J([off.result, lifted, after.result]));
    }
  }

  /* ---------------------------------------------------- chat (§9) ---------------------------------------------------- */
  let fileUsage;
  {
    await all(ada, bob, cy, lee);
    const m1 = await bob.say('g', 'Call time moved to 07:00'), m2 = await cy.say('g', 'Got it', { after: [m1.body.seq, m1.id, bob.mid] });
    secrets.add(m1.msg.ct.slice(0, 60));
    const resent = await bob.api('POST', T + '/msg', { ...m1.msg, files: [] });
    const page = await ada.api('GET', T + '/room/g'), opened = await ada.openMsg({ room: 'g', ...page.body.msgs.find(m => m.id === m1.id) });
    ok('a message takes the room\'s next seq; the same id and version again answers the same seq, so a retry never doubles it', m1.status === 200 && m1.body.seq === 1 && m2.body.seq === 2 && resent.body.seq === 1 && resent.body.at === m1.body.at, J([m1.body, m2.body, resent.body]));
    ok('a room is read back a page at a time, newest first, each message under its author\'s member id, and opens to what was written', page.status === 200 && page.body.msgs.length === 2 && page.body.msgs[0].seq === 2 && page.body.msgs[1].mid === bob.mid && page.body.more === false && opened.text === 'Call time moved to 07:00' && (await ada.api('GET', T + '/room/g?limit=1')).body.more === true, J(page.body.msgs.map(m => [m.seq, m.mid])));
    // Edit and delete: the author, or the admin (§9.5).
    const edit = await bob.say('g', 'Call time moved to 07:30', { id: m1.id, ver: 2, edited: { by: bob.mid, at: org.now() }, after: m1.after });
    const notAuthor = await cy.api('POST', T + '/msg', { ...edit.msg, ver: 3, files: [] });
    const jump = await bob.api('POST', T + '/msg', { ...edit.msg, ver: 5, files: [] }), again1 = await bob.api('POST', T + '/msg', { ...m2.msg, id: m1.id, ver: 1, files: [] });
    const byAdmin = await ada.say('g', 'Call time is 07:30 (admin)', { id: m1.id, ver: 3, edited: { by: ada.mid, at: org.now() }, after: m1.after });
    const p2 = await cy.api('GET', T + '/room/g');
    ok('an edit is the same message one version on, at the same seq, by its author or the admin; another member is 403; a version that skips, or version 1 again with other bytes, is 409 replay', edit.status === 200 && edit.body.seq === 1 && notAuthor.status === 403 && jump.status === 409 && jump.body.error === 'replay' && again1.status === 409 && byAdmin.status === 200 && byAdmin.body.seq === 1 && p2.body.msgs[1].ver === 3 && p2.body.msgs[1].mid === bob.mid, J([edit.body, notAuthor.status, jump.body, again1.status, byAdmin.body]));
    // A booking's room is sealed with the Bookings key: lee, without Bookings, neither posts nor reads there.
    const b1 = await bob.say(room, 'Lens list is in the booking');
    const leePost = await lee.api('POST', T + '/msg', { ...b1.msg, id: 'L'.repeat(22), files: [] }), leeRead = await lee.api('GET', T + '/room/' + room), noRoom = await ada.api('GET', T + '/room/b.' + 'Z'.repeat(22));
    await all(lee, cy);
    ok('a booking\'s room is for members with Bookings: without it a post is 403, the room reads as not there (404) and is in no sync', b1.status === 200 && b1.body.seq === 1 && leePost.status === 403 && leeRead.status === 404 && noRoom.status === 404 && !lee.last.rooms.some(r => r.room === room) && cy.last.rooms.some(r => r.room === room), J([leePost.status, leeRead.status, lee.last.rooms]));
    // Read marks and unread counts (§9.4).
    const before = cy.last.rooms.find(r => r.room === 'g'), sock = await bob.d2.live();
    const mark = await bob.api('POST', T + '/read', { marks: { g: 2, [room]: 1, 'b.nowhere': 9 } }), frame = await sock.wait('read');
    await bob.api('POST', T + '/read', { marks: { g: 1 } }); await bob.sync(); const lower = bob.last.rooms.find(r => r.room === 'g').read;
    const adaRoom = (await ada.sync()).body.rooms.find(r => r.room === 'g');
    await cy.say('g', 'One more', { after: [m2.body.seq, m2.id, cy.mid] });
    sock.send({ t: 'mark', room: 'g', seq: 99 }); await sleep(250); await bob.sync();
    ok('a read mark is a number for a member and room that only goes up (a lower one changes nothing, one past the room\'s end stops at its end); the member\'s other devices hear it in a `read` frame; a device sends its own with a `mark` frame', mark.status === 200 && !!frame && frame.room === 'g' && frame.seq === 2 && lower === 2 && bob.last.rooms.find(r => r.room === 'g').read === 3 && before.read === 0, J([frame, lower, bob.last.rooms]));
    ok('sync gives each room\'s last seq, this member\'s mark and how many messages by others are unread', before.seq === 2 && before.n === 1 && adaRoom.n === 2 && adaRoom.read === 0 && bob.last.rooms.find(r => r.room === 'g').n === 0 && bob.last.rooms.find(r => r.room === 'g').seq === 3, J([before, adaRoom]));
    sock.close();

    /* ------------------------------------------------ files (§9.6) ------------------------------------------------ */
    const u0 = await usage(), bytes = new Uint8Array(LIM.chunk + 1000); for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i % 251;
    const up = await cy.upload('g', bytes, { stopAfter: 1, done: false }), F = T + '/files/' + up.fid, put = (who, i, body) => who.api('PUT', F + '/' + i, body, { headers: { 'Content-Type': 'application/octet-stream' } });
    const st1 = await cy.api('GET', F), early = await cy.api('POST', F + '/done'), unfinished = await cy.say('g', 'photo', { files: [up.meta] });
    const short = await put(cy, 1, up.chunks[1].subarray(0, 500)), long = await put(cy, 1, Buffer.concat([up.chunks[1], Buffer.alloc(8)])), tooBig = await cy.api('PUT', F + '/1', Buffer.alloc(LIM.chunkSealed + 1), { headers: { 'Content-Type': 'application/octet-stream' }, alone: true }), notMine = await put(bob, 1, up.chunks[1]), noChunk = await put(cy, 2, up.chunks[1]);
    const peekEarly = await bob.api('GET', F + '/0'), doneByOther = await bob.api('POST', F + '/done');
    const good = await put(cy, 1, up.chunks[1]), st2 = await cy.api('GET', F), done = await cy.api('POST', F + '/done'), doneAgain = await cy.api('POST', F + '/done'), lateChunk = await put(cy, 1, up.chunks[1]);
    ok('a file is reserved against the quota, then sent as sealed chunks: which are there can be asked after a break, and `done` is refused while one is missing (400)', up.res.status === 200 && up.n === 2 && J(st1.body) === J({ size: bytes.length, n: 2, have: [0], done: false }) && early.status === 400 && unfinished.status === 403 && good.status === 200 && J(st2.body.have) === J([0, 1]) && done.status === 200 && doneAgain.status === 200 && lateChunk.status === 403, J([st1.body, early.body, st2.body, done.body]));
    ok('a chunk of the wrong size (400), over 4 MiB + 16 (413), from another member (403) or past the file\'s end (404) is refused', short.status === 400 && long.status === 413 && refused413(tooBig) && notMine.status === 403 && noChunk.status === 404, J([short.status, long.status, tooBig.status, notMine.status, noChunk.status]));
    ok('an unfinished upload is its uploader\'s alone: another member can neither read its chunks (404) nor finish it (403)', peekEarly.status === 404 && doneByOther.status === 403, J([peekEarly.status, doneByOther.status]));
    const c0 = await bob.api('GET', F + '/0', undefined, { raw: true }), c1 = await bob.api('GET', F + '/1', undefined, { raw: true });
    const plain = Buffer.concat([await envelope.openChunk(up.file, up.fid, 0, 2, new Uint8Array(c0.body)), await envelope.openChunk(up.file, up.fid, 1, 2, new Uint8Array(c1.body))]);
    ok('another member who holds the room downloads the chunks as they were sealed, and they open to the file', c0.status === 200 && Buffer.compare(c0.body, Buffer.from(up.chunks[0])) === 0 && plain.length === bytes.length && Buffer.compare(plain, Buffer.from(bytes)) === 0);
    const u1 = await usage();
    const stolen = await bob.say('g', 'not mine', { files: [up.meta] }), posted = await cy.say('g', 'the lens list', { files: [up.meta] }), twice = await cy.say('g', 'again', { files: [up.meta] });
    ok('a message may name only finished uploads by its own writer, each in one message', stolen.status === 403 && posted.status === 200 && twice.status === 403, J([stolen.status, posted.status, twice.status]));
    const del = await cy.say('g', '', { id: posted.id, ver: 2, gone: true, after: posted.after }), u2 = await usage(), goneChunk = await bob.api('GET', F + '/0');
    ok('deleting the message frees its files: the bytes go back to the quota and the chunks are gone', del.status === 200 && u1.files - u0.files === bytes.length + 32 && u2.files === u0.files && goneChunk.status === 404, J([u0.files, u1.files, u2.files, goneChunk.status]));
    // A file in a booking's room, for the archive later; and the limits.
    const small = new Uint8Array(3000).fill(9), bf = await bob.upload(room, small), bm = await bob.say(room, 'call sheet', { files: [bf.meta] });
    const leeChunk = await lee.api('GET', T + '/files/' + bf.fid + '/0'), leeState = await lee.api('GET', T + '/files/' + bf.fid);
    ok('a file in a booking\'s room is not there for a member without Bookings (404)', bm.status === 200 && leeChunk.status === 404 && leeState.status === 404, J([bm.status, leeChunk.status]));
    const tooLarge = await cy.api('POST', T + '/files', { room: 'g', size: LIM.fileBytes + 1, n: 51 }), wrongN = await cy.api('POST', T + '/files', { room: 'g', size: 5000, n: 3 }), leeRoom = await lee.api('POST', T + '/files', { room, size: 10, n: 1 });
    await org.hooks({ quota: { files: (await usage()).files + 1000 } });
    const overQuota = await cy.api('POST', T + '/files', { room: 'g', size: 2000, n: 1 });
    await org.hooks({ reset: true });
    ok('a file over 200 MiB is `file-size` (413), a chunk count that is not the size\'s is 400, a room the member lacks 403, and one past the team\'s files quota `quota-files` (402)', tooLarge.status === 413 && tooLarge.body.error === 'file-size' && wrongN.status === 400 && leeRoom.status === 403 && overQuota.status === 402 && overQuota.body.error === 'quota-files', J([tooLarge.body, wrongN.status, leeRoom.status, overQuota.body]));
    const u3 = await usage(), ups = [];
    for (let i = 0; i < 21; i++) ups.push(await cy.api('POST', T + '/files', { room: 'g', size: 100, n: 1 }));
    const dropped = await cy.api('DELETE', T + '/files/' + ups[0].body.fid), notUploader = await bob.api('DELETE', T + '/files/' + ups[1].body.fid), u4 = await usage();
    ok('a member has 20 uploads open at most (the 21st is `busy`); the uploader can drop an unfinished one, and its reservation is given back', ups.slice(0, 20).every(r => r.status === 200) && ups[20].status === 429 && ups[20].body.error === 'busy' && dropped.status === 200 && notUploader.status === 404 && u4.files === u3.files + 19 * 116, J([ups[20].body, dropped.body, notUploader.status, u4.files - u3.files]));
    // A finished upload no message names yet (its message still waiting in a device's outbox) is kept 7 days (X3a, 11).
    const kept = await cy.upload('g', new Uint8Array(500).fill(4)), uk = await usage();
    await org.skew(25 * HOUR); await org.alarm({ team: tid }); const u5 = await usage(), p = await org.peek({ team: tid }); await org.skew(0);
    ok('an upload not finished in 24 hours is deleted and its bytes freed; a finished file in a message stays, and so does a finished one no message names yet (X3a, 11)', u5.files === uk.files - 19 * 116 && p.files.length === 2 && p.files.some(f => f.fid === bf.fid && f.done === 1) && p.files.some(f => f.fid === kept.fid && f.done === 1 && f.msg === null), J([u3.files, uk.files, u5.files, p.files]));
    await org.skew(7 * DAY + HOUR); await org.alarm({ team: tid }); const u6 = await usage(), p6 = await org.peek({ team: tid }); await org.skew(0);
    const late = await cy.say('g', 'TEAM-SECRET the file at last', { files: [kept.meta] }), other = await cy.say('g', 'TEAM-SECRET not mine', { files: [bf.meta] });
    ok('…7 days after it finished with no message naming it, it is deleted and its bytes freed; a message naming it then is `not-found` (404) with why `file` and that file\'s id, so the device can say which file to send again; a file there but not the sender\'s is still `forbidden`', u6.files === u3.files && p6.files.length === 1 && p6.files[0].fid === bf.fid && late.status === 404 && late.body.error === 'not-found' && late.body.why === 'file' && J(late.body.fids) === J([kept.fid]) && other.status === 403, J([u3.files, u6.files, p6.files.length, late.status, late.body, other.status]));
    // The sweep deletes what it chose before it waits on the bucket: a message that comes while it waits finds its file
    // already gone and is refused, never taken for a file deleted after it (X3a review, 1).
    const race = []; for (let i = 0; i < 3; i++) race.push(await cy.upload('g', new Uint8Array(300 + i).fill(6)));
    await org.skew(7 * DAY + HOUR); await org.set({ r2Wait: 400 });
    const sweeping = org.alarm({ team: tid }); await sleep(150);
    const raced = []; for (const f of race) raced.push(await cy.say('g', 'TEAM-SECRET named while the sweep runs', { files: [f.meta] }));
    await sweeping; await org.set({ r2Wait: 0 }); const p7 = await org.peek({ team: tid }), u7 = await usage(); await org.skew(0);
    const takenGone = raced.filter((r, i) => r.status === 200 && !p7.files.some(f => f.fid === race[i].fid));
    ok('a message sent while the upload sweep waits on the bucket never names a file the sweep then deletes: each is refused `not-found` with why `file`, or its file is kept', !takenGone.length && raced.every((r, i) => (r.status === 404 && r.body.why === 'file' && J(r.body.fids) === J([race[i].fid])) || (r.status === 200 && p7.files.some(f => f.fid === race[i].fid && f.msg))) && u7.files === u6.files + raced.reduce((n, r, i) => n + (r.status === 200 ? race[i].size + 16 : 0), 0), J([raced.map(r => [r.status, r.body]), p7.files, u6.files, u7.files]));
    fileUsage = u7.files; c.bf = bf;
  }

  /* ------------------------------------------ the live connection (§9.8) ------------------------------------------ */
  {
    await all(ada, bob, cy, lee);
    const calls = async id => (await org.peek({ team: id })).calls, before = await calls(tid);
    const none = org.socket(tid, ''), junk = org.socket(tid, 'v1.' + 'A'.repeat(40) + '.' + 'B'.repeat(43)), k = await bob.ticket(); secrets.add(k);
    const elsewhere = org.socket('t_' + 'Q'.repeat(22), k), parts = k.split('.'), forged = org.socket(tid, parts[0] + '.' + Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(parts[1], 'base64url').toString()), did: ada.did })).toString('base64url') + '.' + parts[2]);
    await Promise.all([none.opened, junk.opened, elsewhere.opened, forged.opened]); await sleep(300);
    const noUpgrade = await org.fetch('/org' + T + '/live?k=' + encodeURIComponent(await bob.ticket()));
    ok('a socket without a ticket, with a made-up one, with a ticket for another team or one whose payload was changed never opens, and the team\'s object is not called for any of them (SEC-05)', [none, junk, elsewhere, forged].every(s => s.ws.readyState !== 1 && !s.frames.length) && (await calls(tid)) === before + 2 /* the two tickets asked for */ && (await calls('t_' + 'Q'.repeat(22))) === 0 && noUpgrade.status === 401, J([[none, junk, elsewhere, forged].map(s => s.ws.readyState), before, await calls(tid)]));
    const s1 = org.socket(tid, k, { ip: bob.ip }); await s1.opened; const hello = await s1.wait('hello');
    const reuse = org.socket(tid, k); await reuse.opened; await sleep(200);
    const oldK = await bob.ticket(); await org.skew(31e3); const late = org.socket(tid, oldK); await late.opened; await sleep(200); await org.skew(0);
    ok('with a ticket the socket opens and is greeted: the head, the change counter and billing; the server answers `ping` itself', !!hello && hello.head.n === bob.state.n && hello.head.h === bob.state.head && hello.c > 0 && hello.billing.state === 'trial' && !!(await s1.wait('pong', 1000)), J(hello));
    ok('a ticket is good once and for 30 seconds', reuse.ws.readyState !== 1 && !reuse.frames.length && late.ws.readyState !== 1 && !late.frames.length);
    const sCy = await cy.live(), sLee = await lee.live(), s2 = await bob.live(), bye = await s1.wait('bye'); await sleep(200);
    ok('a new socket from a device closes that device\'s older one (`bye` replaced) and nobody else\'s', !!bye && bye.code === 'replaced' && !!s1.closed && sCy.ws.readyState === 1 && sLee.ws.readyState === 1 && s2.ws.readyState === 1 && (await org.peek({ team: tid })).sockets === 3, J([bye, s1.closed]));
    // Frames: a change tells the devices that hold its scope to pull; a message rides in its frame.
    const f0 = [s2.frames.length, sLee.frames.length, sCy.frames.length];
    const pushed = await cy.push('booking:b3', { id: 'b3', title: 'Pier shoot', date: '2026-12-12' }), fr = await s2.wait('sync', 3000, f0[0]);
    const said = await cy.say(room, 'Pier is booked'), mf = await s2.wait('msg', 3000, f0[0]), g = await cy.say('g', 'All hands at 7'), lf = await sLee.wait('msg', 3000, f0[1]); await sleep(200);
    ok('a pushed record sends `sync` to the sockets that hold its scope; a message rides sealed in a `msg` frame to those that hold its room, and to no others', pushed.result.ok && !!fr && fr.c >= pushed.result.c && !!mf && mf.room === room && mf.seq === said.body.seq && mf.ct === said.msg.ct && mf.mid === cy.mid && !!lf && lf.room === 'g' && lf.id === g.id && !sLee.frames.slice(f0[1]).some(f => f.t === 'sync' || f.room === room) && !sCy.frames.slice(f0[2]).some(f => f.t === 'msg'), J([fr, mf && mf.room, sLee.frames.slice(f0[1]).map(f => f.t)]));
    // Polling: with no socket at all, a pull brings the same news (§9.8).
    await ada.sync(); const a0 = ada.last; await cy.push('booking:b3', { id: 'b3', title: 'Pier shoot, 07:00', date: '2026-12-12' }); await cy.say('g', 'Bring rain covers'); await ada.sync();
    ok('where no socket can be had, polling `sync` brings the changed records, each room\'s last seq and the unread count', ada.last.recs.length === 1 && ada.last.recs[0].ver === 2 && ada.last.rooms.find(r => r.room === 'g').seq === a0.rooms.find(r => r.room === 'g').seq + 1 && ada.last.rooms.find(r => r.room === 'g').n === a0.rooms.find(r => r.room === 'g').n + 1 && ada.last.c > a0.c, J([ada.last.recs.length, ada.last.rooms]));
    // Grants change: the socket is closed, and opens again with what the member now holds.
    const pages = await ada.post('pages', { mid: bob.mid, pages: ['bookings', 'crew', 'gear'] }), byeB = await s2.wait('bye'); await sleep(200);
    await bob.sync(); const s3 = await bob.live(); await s3.wait('hello');
    const f3 = s3.frames.length; await cy.sync();
    ok('when a member\'s pages change their sockets are closed (`bye`), the device pulls and believes the log, and opens again', pages.status === 200 && !!byeB && byeB.code === 'removed' && !!s2.closed && !bob.state.members[bob.mid].pages.includes('venues') && s3.ws.readyState === 1 && sCy.ws.readyState === 1, J([byeB, s2.closed]));

    /* ----------------------------------- epochs and due scopes (§7.4, §8.5) ----------------------------------- */
    const old = { blind: cy.ring.venues.blind, keys: { ...cy.ring.venues.keys } };
    const due = await cy.push('venue:v1', { id: 'v1', name: 'Pier 3' });
    const nd = await bob.entry('rotate', { s: 'gear', e: bob.state.scopes.gear.e + 1, kc: 'A'.repeat(22) }), notDue = await bob.api('POST', T + '/log', { prev: bob.state.head, entries: [nd] }), lost = await bob.entry('rotate', { s: 'venues', e: bob.state.scopes.venues.e + 1, kc: 'A'.repeat(22) }), lostRes = await bob.api('POST', T + '/log', { prev: bob.state.head, entries: [lost] });
    const rot = await cy.rotate('venues'); await sleep(150);
    ok('taking a page away makes its scope due: nothing sealed with it is taken (`epoch`, due) until a holder rotates it; a member cannot rotate what is not due (422 not-due) nor a scope they do not hold (422 signer)', due.result.error === 'epoch' && due.result.due === true && notDue.status === 422 && notDue.body.why === 'not-due' && lostRes.status === 422 && lostRes.body.why === 'signer' && rot.status === 200 && cy.state.scopes.venues.due === false, J([due.result, notDue.body, lostRes.body, rot.body]));
    const fresh = await cy.push('venue:v1', { id: 'v1', name: 'Pier 3' }), newRing = cy.ring.venues; cy.ring.venues = old;
    const stale = await cy.seal('venue:v2', { id: 'v2', name: 'Old key' }); cy.ring.venues = newRing;
    const staleRes = (await cy.api('POST', T + '/push', { items: [stale] })).body.results[0], bobPush = (await bob.api('POST', T + '/push', { items: [{ ...fresh.item, base: 1, ver: 2 }] })).body.results[0];
    await ada.sync();
    ok('after the rotation the new key\'s records are taken and the old key\'s are `epoch`; the member who lost the page is `forbidden`, was sent no wrap of the new key, and the server holds none of the old ones for them', fresh.result.ok && staleRes.error === 'epoch' && !staleRes.due && bobPush.error === 'forbidden' && !bob.ring.venues.keys[cy.state.scopes.venues.e] && !(await bob.sync()).body.wraps.some(w => w.s === 'venues') && !!ada.ring.venues.keys[cy.state.scopes.venues.e], J([fresh.result, staleRes, bobPush]));
    ok('…and the rotation told the holders\' sockets to pull', s3.frames.slice(f3).some(f => f.t === 'sync'));
    // A dropped device.
    const d5 = bob.d5; await d5.sync(); const s5 = await d5.live(); await s5.wait('hello');
    const k5 = await d5.ticket(), drop = await ada.post('drop', { did: d5.did }), bye5 = await s5.wait('bye'), ticket5 = await d5.api('POST', T + '/live-ticket');
    const late5 = org.socket(tid, k5); await late5.opened; await sleep(250);
    ok('a dropped device\'s socket is closed (`bye` removed), it is given no ticket, and a ticket it took before opens nothing after', drop.status === 200 && !!bye5 && bye5.code === 'removed' && ticket5.status === 403 && ticket5.body.error === 'removed' && late5.ws.readyState !== 1 && !late5.frames.length, J([bye5, ticket5.body, late5.ws.readyState]));
    for (const s of [s3, sCy, sLee]) s.close();
    c.d5 = d5;
  }

  /* ---------------------------- devices, leaving, being removed, the log's own rules ---------------------------- */
  {
    const d5 = c.d5, headBefore = d5.state.n;
    // More happens in the team after the drop: the removed device must not be shown it.
    await ada.sync(); await ada.rotate('gear'); await ada.supply();
    const gone = await d5.api('GET', T + '/sync'), pushGone = await d5.api('POST', T + '/push', { items: [] });
    await d5.take(gone.body.log);
    const tail = await d5.api('GET', T + '/log?from=0'), after = await d5.api('GET', T + '/log?from=' + (d5.state.n + 1));
    ok('a removed device is answered `removed` (403) with the log entries since its head: they verify, and show its removal', gone.status === 403 && gone.body.error === 'removed' && pushGone.status === 403 && gone.body.log.length === d5.state.n - headBefore && gone.body.log[gone.body.log.length - 1].op === 'drop' && log.memberOf(d5.state, d5.did) === null && gone.body.head.n === d5.state.n && gone.body.head.h === d5.state.head, J([gone.body.error, gone.body.log.map(e => e.op), gone.body.head]));
    ok('…and nothing after it: who joined or what was rotated since is not for a device that is out', d5.state.n < ada.state.n && tail.status === 200 && tail.body.entries.length === d5.state.n + 1 && tail.body.head.n === d5.state.n && after.body.entries.length === 0, J([d5.state.n, ada.state.n, tail.body.entries.length]));
    // The 24-hour rule (§7.5 step 7): a device that was just let in cannot put its member's older devices out.
    const d6 = await org.person('bob@two.example'); note((await d6.signIn('join')).body); await d6.join(tid, bob.mid); await ada.sync(); await ada.admit(d6.req); await d6.joined();
    const tooNew = await d6.post('drop', { did: bob.d4.did }), own = await bob.d3.sync().then(() => bob.d3.post('drop', { did: bob.d3.did }));
    await org.skew(25 * HOUR); await d6.sync(); const later = await d6.post('drop', { did: bob.d4.did }); await org.skew(0);
    ok('a device admitted less than 24 hours ago cannot drop its member\'s older devices (409 too-new); a day later it can, and a device can always drop itself', tooNew.status === 409 && tooNew.body.error === 'too-new' && own.status === 200 && later.status === 200, J([tooNew.body, own.status, later.body]));
    // The time rule (§7.1): the entry above was signed a day ahead. A device whose clock is right appends after it, one
    // past it, and is taken; an entry simply dated ahead is not.
    await ada.sync();
    const next = await ada.entry('settings', { admit: 'auto' }), ahead = { ...(await log.append(ada.state, ada.dev, 'settings', { admit: 'auto' }, ada.state.at + 3 * HOUR)) };
    const aheadRes = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: [ahead] }), nextRes = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: [next] });
    await ada.take([next]);
    ok('an entry dated more than 10 minutes ahead of the server is refused (422 time), unless it is exactly one past the entry before: one fast clock cannot stall the others', next.at === ada.state.at && next.at > Date.now() + 23 * HOUR && aheadRes.status === 422 && aheadRes.body.why === 'time' && nextRes.status === 200, J([aheadRes.body, nextRes.body]));
    // A stale head.
    const staleHead = bob.state.head, e = await log.append(bob.state, bob.dev, 'drop', { did: d6.did }, org.now()), headRes = await bob.api('POST', T + '/log', { prev: staleHead, entries: [e] });
    const batch = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: Array(21).fill(next) }), endHere = await ada.entry('end', {}), endRes = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: [endHere] });
    ok('an append on a head that has moved is 409 `head` with the entries since; more than 20 entries in one request are 400; `end` is not taken on the log route', headRes.status === 409 && headRes.body.error === 'head' && headRes.body.head.n === ada.state.n && headRes.body.log.length === ada.state.n - bob.state.n && batch.status === 400 && endRes.status === 403, J([headRes.body.head, headRes.body.log.length, batch.status, endRes.status]));
    await bob.take(headRes.body.log);
    // Leaving.
    const hal = ada.hal; await hal.sync();
    const adminLeave = await ada.post('leave', {}), left = await hal.post('leave', {}), halSync = await hal.api('GET', T + '/sync'), halMe = await hal.api('GET', '/me');
    await ada.sync();
    ok('a member leaves with a `leave` entry their own device signs (the admin cannot): the device is then `removed`, the address is in no team and can join another, and every scope the member held is due', adminLeave.status === 422 && adminLeave.body.why === 'admin' && left.status === 200 && halSync.status === 403 && halSync.body.error === 'removed' && halMe.status === 200 && !halMe.body.in && ada.state.scopes.team.due && ada.state.scopes.bookings.due && !ada.state.scopes.money.due, J([adminLeave.body, left.body, halSync.body.error, halMe.body]));
    await third(org, { ...c, lee, d6, T });
  }
}

// The third part: removal, recovery, read-only, export and archive, `closed`, deleting the team, processor time.
async function third(org, c) {
  const { bob, cy, lee, tid, T, note, secrets, post } = c; let { ada } = c;
  const { keys, log, proto } = org.K, LIM = proto.LIMITS;
  const usage = async () => (await org.peek({ team: tid })).usage;
  const refreshOf = async who => { const at = org.now(); return post('/auth/refresh', { token: who.token, at, sig: await who.dev.sign('auth', { token: who.token, at }) }, { ip: who.ip }); };

  /* ------------------------------------------------- being removed ------------------------------------------------- */
  {
    await lee.sync();
    const self = await ada.post('remove', { mid: ada.mid }), byMember = await bob.sync().then(() => bob.post('remove', { mid: lee.mid }));
    await ada.sync(); const rm = await ada.post('remove', { mid: lee.mid });
    const gone = await lee.api('GET', T + '/sync'), me = await lee.api('GET', '/me'), fresh = await refreshOf(lee), again = await lee.api('POST', '/join', { tid, mid: lee.mid, req: lee.req });
    await lee.take(gone.body.log);
    ok('only the admin removes a member, and never themselves', self.status === 422 && self.body.why === 'admin' && byMember.status === 422 && byMember.body.why === 'admin' && rm.status === 200, J([self.body, byMember.body, rm.body]));
    ok('a removed member\'s device is answered `removed` with the entries that prove it; its token is void everywhere (401), cannot be renewed (`removed`), and the old invitation lets nothing back in', gone.status === 403 && gone.body.error === 'removed' && lee.state.members[lee.mid].state === 'gone' && me.status === 401 && fresh.status === 403 && fresh.body.error === 'removed' && again.status === 401 && again.body.error === 'unauthorised', J([gone.body.error, me.status, fresh.body, again.status, again.body]));
    // Everyone the removals and leavings touched: the due scopes are rotated by a device that holds them.
    await ada.sync(); const dues = proto.SCOPES.filter(s => ada.state.scopes[s].due);
    const blocked = await cy.sync().then(() => cy.push('crew:c1', { id: 'c1', name: 'Sam' }));
    for (const s of dues) await ada.rotate(s);
    await ada.supply(); await cy.sync(); await bob.sync();
    const open = await cy.push('crew:c1', { id: 'c1', name: 'Sam' });
    ok('what a removed or leaving member held is due and takes no writes until rotated; after the rotation the others write on, with keys the removed member was never sent', dues.includes('crew') && dues.includes('team') && blocked.result.error === 'epoch' && blocked.result.due === true && open.result.ok === true && !lee.ring.crew.keys[ada.state.scopes.crew.e], J([dues, blocked.result, open.result]));
  }

  /* ------------------------------------------------ recovery (§6.6) ------------------------------------------------ */
  {
    const adaR = await org.person('ada@one.example'); note((await adaR.signIn('recover')).body);
    const asBob = await bob.api('GET', T + '/recovery'), got = await adaR.api('GET', T + '/recovery');
    adaR.tid = tid; adaR.mid = ada.mid; await adaR.take(got.body.log);
    const before = adaR.state, R = await keys.openRecovery(ada.recovery.secret, got.body.bundle, before.recovery);
    let wrongKey = null; try { await keys.openRecovery('0000 0000 0000 0000 0000 0000 0000 0000', got.body.bundle, before.recovery); } catch (e) { wrongKey = e.code; }
    ok('GET recovery gives the sealed bundle, the recovery key\'s wraps and the log to a sign-in with the admin\'s address only (403 for a member); the bundle opens with the recovery key from paper and with nothing else', asBob.status === 403 && got.status === 200 && got.body.log.length === before.n + 1 && got.body.wraps.length >= 8 && got.body.wraps.every(w => w.to === 'recovery') && R.did === 'recovery' && wrongKey === 'open', J([asBob.status, got.body.wraps.length, wrongKey]));
    const admit = d => log.append(before, R, 'admit', { mid: ada.mid, device: { did: d.did, sign: d.dev.pub.sign, dh: d.dev.pub.dh }, via: 'recovery' }, org.now());
    const thief = await org.person('thief2@seven.example'); note((await thief.signIn('start')).body);
    const stolen = await thief.api('POST', T + '/log', { prev: before.head, entries: [await admit(thief)] });
    const entry = await admit(adaR), res = await adaR.api('POST', T + '/log', { prev: before.head, entries: [entry] });
    await adaR.take([entry]);
    const oldDev = await ada.api('GET', T + '/sync'), oldSecond = await ada.second.api('GET', T + '/sync'), locked = await bob.sync().then(() => bob.post('drop', { did: bob.d2.did }));
    ok('the recovery key admits a new admin device (an entry it signs, under a sign-in with the admin\'s address; anyone else with the key is 403); that removes every other device of the admin, and locks the log to the recovered device until the key is replaced', stolen.status === 403 && res.status === 200 && oldDev.status === 403 && oldDev.body.error === 'removed' && oldSecond.status === 403 && locked.status === 422 && locked.body.why === 'recovering' && Object.keys(adaR.state.members[ada.mid].devices).length === 1, J([stolen.status, res.body, oldDev.body.error, locked.body]));
    // The recovered device opens every key from the recovery wraps (each checked against the log), then replaces the
    // recovery key, which comes with a wrap of every scope at every epoch for the new key.
    for (const w of got.body.wraps) { const mid = log.memberOf(before, w.by), k = await keys.unwrap(w, { tid, me: R, byPub: before.members[mid].devices[w.by].sign, kc: before.kcs[w.s][w.e] }); adaR.ring[w.s] = adaR.ring[w.s] || { blind: k.blind, keys: {} }; adaR.ring[w.s].keys[w.e] = k.key; }
    const epochs = proto.SCOPES.reduce((n, s) => n + adaR.state.scopes[s].e, 0), fresh = await keys.newRecovery();
    const e2 = await adaR.entry('recovery', { sign: fresh.pub.sign, dh: fresh.pub.dh, kc: fresh.kc }), wraps = [];
    for (const s of proto.SCOPES) for (let e = 1; e <= adaR.state.scopes[s].e; e++) wraps.push(await keys.wrap({ tid, s, e, key: adaR.ring[s].keys[e], blind: adaR.ring[s].blind, to: 'recovery', toDh: fresh.pub.dh, by: adaR.dev }));
    const noBundle = await adaR.api('POST', T + '/log', { prev: adaR.state.head, entries: [e2], wraps }), oneShort = await adaR.api('POST', T + '/log', { prev: adaR.state.head, entries: [e2], wraps: wraps.slice(1), bundle: fresh.bundle });
    const t0 = Date.now(), replaced = await adaR.api('POST', T + '/log', { prev: adaR.state.head, entries: [e2], wraps, bundle: fresh.bundle }), took = Date.now() - t0;
    await adaR.take([e2]);
    ok('every key the team ever had opens from the recovery wraps; a new recovery key is taken only with its bundle (400 without) and a wrap of every scope at every epoch (422 bad-wrap if one is missing)', Object.keys(adaR.ring).length === 9 && wraps.length === epochs && noBundle.status === 400 && oneShort.status === 422 && oneShort.body.why === 'missing' && replaced.status === 200, J([epochs, noBundle.status, oneShort.body, replaced.body]) + ' — ' + wraps.length + ' wraps in one request, ' + took + ' ms');
    const stale = await adaR.api('GET', T + '/recovery');
    for (const s of proto.SCOPES) await adaR.rotate(s);
    await adaR.supply(); await bob.sync(); await cy.sync();
    const tries = []; for (let i = 0; i < 4; i++) tries.push((await adaR.api('GET', T + '/recovery')).status);
    ok('the server then holds the new bundle and only the new key\'s wraps; every scope was due and is rotated; the bundle is given 5 times a day for a team and no more (`busy`)', stale.body.bundle === fresh.bundle && stale.body.wraps.length === epochs && proto.SCOPES.every(s => !adaR.state.scopes[s].due) && !!cy.ring.bookings.keys[adaR.state.scopes.bookings.e] && J(tries) === J([200, 200, 200, 429]), J([stale.body.wraps.length, tries]));
    adaR.recovery = fresh; ada = adaR;
  }

  /* ----------------------------- invitations at the email cap, and "don't invite me" ----------------------------- */
  let ned;
  {
    await org.set({ limits: { invitePerTeamDay: 0 } });
    const mails = org.mail.length, capped = await ada.invite('ned@eleven.example'); await org.settle();
    await org.set({ limits: { invitePerTeamDay: null } });
    ned = await org.person('ned@eleven.example'); const v = note((await ned.signIn('join')).body);
    ok('with the day\'s invitation emails used up the invitation is made all the same: prepare says no email can go, the entry answers `cap`, and the person joins with their address and code alone', capped.prep.body.mail === false && capped.res.status === 200 && capped.res.body.mail === 'cap' && !org.mail.slice(mails).some(m => /invited/.test(m.subject)) && v.invitations.length === 1 && v.invitations[0].mid === capped.mid, J([capped.prep.body, capped.res.body, v.invitations]));
    ned.inv = capped;
    const pam = await ada.invite('pam@twelve.example'); await org.settle();
    const email = org.mail.filter(m => m.to === 'pam@twelve.example').pop(), stop = email.text.match(/https:\/\/vdex\.crowmade\.app(\/org\/no-invites\?k=\S+)/)[1];
    const page = await org.fetch(stop, { raw: true }), html = page.body.toString(), bad = await org.fetch('/org/no-invites?k=v1.AAAA.' + 'B'.repeat(43)), ah = pam.ah;
    const untouched = (await org.peek({ mailbox: ah })).m.noInvites;
    const pressed = await org.fetch('/org/no-invites', { method: 'POST', body: 'k=' + encodeURIComponent(stop.split('k=')[1]), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, raw: true });
    await org.skew(11 * MIN); const n0 = org.mail.length, resend = await ada.api('POST', T + '/invite/resend', { mid: pam.mid, email: 'pam@twelve.example' }); await org.settle(); const quiet = org.mail.length === n0;
    const p = await org.person('pam@twelve.example'); const pv = note((await p.signIn('join')).body);
    await org.skew(22 * MIN); const n1 = org.mail.length; await ada.api('POST', T + '/invite/resend', { mid: pam.mid, email: 'pam@twelve.example' }); await org.settle(); await org.skew(0);
    ok('"Don\'t invite this address again": the link shows a plain page with one button and changes nothing by itself (mail scanners open links); a made-up link is 404', page.status === 200 && /<form method="post" action="\/org\/no-invites">/.test(html) && /Don't invite this address again<\/button>/.test(html) && !/<script/i.test(html) && /default-src 'none'/.test(page.headers.get('content-security-policy')) && !untouched && bad.status === 404, J([page.status, untouched, bad.status]));
    ok('…the button stops invitation emails to that address, and the admin is told nothing of it; the person\'s own sign-in to join lifts it', pressed.status === 200 && /will not be invited again/.test(pressed.body.toString()) && J(resend.body) === J({ sent: true, left: 2 }) && quiet && pv.invitations.length === 1 && !(await org.peek({ mailbox: ah })).m.noInvites && org.mail.length === n1 + 1, J([pressed.status, resend.body, quiet, pv.invitations.length, org.mail.length - n1]));
    await ada.post('uninvite', { mid: pam.mid });
    // An email that cannot be handed over is tried 3 times over an hour, then dropped and noted for the admin.
    org.mailStatus = 500; const lost = await ada.invite('lost@sixteen.example'); await sleep(300);
    const tries = [(await org.peek({ team: tid })).mailq.map(q => q.tries)];
    for (let i = 1; i <= 2; i++) { await org.skew(i * 21 * MIN); await org.alarm({ team: tid }); tries.push((await org.peek({ team: tid })).mailq.map(q => q.tries)); }
    org.mailStatus = 200; await org.skew(0); const notes = (await ada.sync()).body.notes, memberNotes = (await bob.sync()).body.notes;
    ok('an invitation email that fails is tried 3 times over an hour, then dropped and noted for the admin (and for nobody else); the invitation itself stands', lost.res.status === 200 && J(tries) === J([[1], [2], []]) && notes.some(x => x.kind === 'mail-failed' && x.what === 'invite' && x.mid === lost.mid) && memberNotes === undefined && ada.state.members[lost.mid].state === 'invited' && !org.mail.some(m => m.to === 'lost@sixteen.example'), J([tries, notes]));
    await ada.post('uninvite', { mid: lost.mid });
  }

  /* ------------------------------------ read-only and seats, through S2's hooks ------------------------------------ */
  {
    await bob.sync(); await cy.sync();
    const sock = await cy.live(); await sock.wait('hello');
    await org.hooks({ mayWrite: 'read-only', state: 'readonly' });
    const push = await bob.push('booking:b9', { id: 'b9', title: 'Late', date: '2026-12-20' }), tomb = await bob.push('booking:b2', null, { gone: true }), msg = await bob.say('g', 'anyone?'), file = await bob.api('POST', T + '/files', { room: 'g', size: 10, n: 1 }), num = await cy.api('POST', T + '/number', { kind: 'quote' });
    const prep = await ada.api('POST', T + '/invite/prepare', { email: 'new@thirteen.example' }), settings = await ada.post('settings', { admit: 'strict' });
    ok('a read-only team takes no records (tombstones included), messages, files, numbers, invitations or settings: each is `read-only` (402)', push.result.error === 'read-only' && tomb.result.error === 'read-only' && msg.status === 402 && msg.body.error === 'read-only' && file.status === 402 && num.status === 402 && prep.status === 402 && prep.body.error === 'read-only' && settings.status === 402, J([push.result, msg.body, file.body, num.body, prep.body, settings.body]));
    const sync = await bob.sync(), roomG = await bob.api('GET', T + '/room/g'), read = await bob.api('POST', T + '/read', { marks: { g: 3 } }), exp = await bob.api('GET', T + '/export'), s2 = await bob.live(), hello = await s2.wait('hello');
    const drop = await bob.d2.sync().then(() => bob.d2.post('drop', { did: bob.d2.did })), unin = await ada.sync().then(() => ada.post('uninvite', { mid: ned.inv.mid }));
    await ada.sync(); const rot = await ada.rotate('gear');
    ok('…while everything can still be read: sync, rooms, read marks, export, the socket (which says the state); and what takes away is still taken: a device dropped, an invitation cancelled, a due scope rotated', sync.status === 200 && sync.body.billing.state === 'readonly' && roomG.status === 200 && read.status === 200 && exp.status === 200 && !!hello && hello.billing.state === 'readonly' && drop.status === 200 && unin.status === 200 && rot.status === 200, J([sync.status, roomG.status, exp.status, hello && hello.billing.state, drop.status, unin.status, rot.status]));
    s2.close();
    await org.hooks({ mayWrite: 'over-seats' }); for (const s of proto.SCOPES.filter(x => ada.state.scopes[x].due)) await ada.rotate(s);
    await ada.supply(); await bob.sync();
    const mPush = await bob.push('booking:b9', { id: 'b9', title: 'Late', date: '2026-12-20' }), aPush = await ada.push('booking:b9', { id: 'b9', title: 'Late', date: '2026-12-20' });
    ok('over seats past the notice, members are read-only (`over-seats`) and the admin still edits', mPush.result.error === 'over-seats' && aPush.result.ok === true, J([mPush.result, aPush.result]));
    await org.hooks({ seats: 1 });
    const full = await ada.api('POST', T + '/invite/prepare', { email: 'new@thirteen.example' }), ent = await ada.entry('invite', { mid: 'm_' + 'S'.repeat(16), ah: 'A'.repeat(22), pages: ['bookings'], exp: ada.state.at + DAY }), fullLog = await ada.api('POST', T + '/log', { prev: ada.state.head, entries: [ent] });
    await org.hooks({ reset: true });
    const inv = await ada.invite('ned@eleven.example', undefined, { mail: false }); note((await ned.signIn('join')).body);
    await org.hooks({ seats: 1 }); const noSeat = await ned.join(tid, inv.mid); await org.hooks({ reset: true }); const seat = await ned.join(tid, inv.mid);
    ok('with every seat taken an invitation is refused with `seats` (402) at prepare and at the entry; an invitation no seat is left for waits, and a join under it is `seats` until there is room', full.status === 402 && full.body.error === 'seats' && fullLog.status === 402 && fullLog.body.error === 'seats' && noSeat.status === 402 && noSeat.body.error === 'seats' && seat.status === 200 && seat.body.state === 'waiting', J([full.body, fullLog.body, noSeat.body, seat.body]));
    await ada.sync(); await ada.admit(ned.req); await ned.joined();
    sock.close();
  }

  /* -------------------------------------- Download everything and the archive (§14) -------------------------------------- */
  {
    await cy.sync(); await bob.sync();
    const money = await cy.push('bmoney:b1', { rows: {} });
    const everything = async who => { const out = { recs: [], msgs: [], rooms: [], files: [], pages: 0 }; let cursor = ''; for (;;) { const r = await who.api('GET', T + '/export?cursor=' + encodeURIComponent(cursor)); if (r.status !== 200) return { status: r.status }; out.pages++; for (const k of ['recs', 'msgs', 'rooms', 'files']) out[k].push(...r.body[k]); if (!r.body.more) return out; cursor = r.body.cursor; } };
    const forCy = await everything(cy), forBob = await everything(bob), room = 'b.' + cy.recs[Object.keys(cy.recs).find(k => k.startsWith('bookings|'))].k;
    ok('export pages through everything a member holds, sealed as it is: records of their pages, every room\'s messages, the files\' sizes; a member without Money gets no money record', money.result.ok && forCy.recs.some(r => r.s === 'money') && forCy.recs.some(r => r.s === 'bookings') && forCy.msgs.some(m => m.room === 'g') && forCy.msgs.some(m => m.room.startsWith('b.')) && forCy.files.some(f => f.fid === c.bf.fid && f.size === 3000) && forCy.rooms.length >= 2 && forCy.pages >= 2 && !forBob.recs.some(r => r.s === 'money' || r.s === 'venues') && forBob.recs.some(r => r.s === 'bookings'), J([forCy.recs.length, forCy.msgs.length, forCy.files.length, forCy.pages, forBob.recs.map(r => r.s)]));
    void room;
    // The archive: the booking with the chat and the file from before. Its room is b.<its blind key>.
    const k = await keys.blindOf(ada.ring.bookings.blind, 'booking:b1'), at = org.now();
    const signed = async (who, body) => ({ ...body, sig: await who.dev.sign('archive', { t: tid, ...body }) });
    // The room's change counter `v` (rulings-7, 9): in op_room and the export; up by one for a message, an upload that
    // finishes (also one no message names yet, which the export lists so a device sees it), a file freed.
    const vOf = async () => (await ada.api('GET', T + '/room/b.' + k + '?limit=1')).body.v, exportV = async () => { const e = await everything(ada); return [(e.rooms.find(r => r.room === 'b.' + k) || {}).v, e.files.filter(f => f.room === 'b.' + k)]; };
    const v0 = await vOf(), [ev0] = await exportV(), loose = await cy.upload('b.' + k, new Uint8Array(500).fill(7)), v1 = await vOf(), [, filesNow] = await exportV();
    const said = await cy.say('b.' + k, 'TEAM-SECRET one more word before the archive'), v2 = await vOf();
    ok('a room has a change counter `v`, the same in op_room and the export, up by one for an upload that finishes and for a message; the export lists an upload no message names (msg null) beside the others', Number.isInteger(v0) && v0 > 0 && ev0 === v0 && v1 === v0 + 1 && v2 === v1 + 1 && said.status === 200 && filesNow.some(f => f.fid === loose.fid && f.msg === null) && filesNow.some(f => f.msg !== null), J([v0, ev0, v1, v2, filesNow]));
    const stale = { k, how: 'drive', size: 123456, at, v: v0, keys: ['N'.repeat(22)] }, moved = await ada.api('POST', T + '/archive', await signed(ada, stale)), stillThere = await cy.api('GET', T + '/room/b.' + k);
    ok('…a booking\'s copy is confirmed only at the counter it was made at: one made before the room changed is refused (409 `conflict`, why `moved`) and nothing is deleted; the counter is signed with the rest (rulings-7, 9)', moved.status === 409 && moved.body.error === 'conflict' && moved.body.why === 'moved' && stillThere.status === 200 && stillThere.body.msgs.length > 0, J([moved.status, moved.body, stillThere.status]));
    const body = { k, how: 'drive', size: 123456, at, v: v2, keys: ['N'.repeat(22)] }, u0b = await usage();
    const unsigned = await ada.api('POST', T + '/archive', { ...body, sig: (await signed(ada, { ...body, size: 1 })).sig }), otherV = await ada.api('POST', T + '/archive', { ...body, sig: (await signed(ada, { ...body, v: v2 + 1 })).sig }), member = await cy.api('POST', T + '/archive', await signed(cy, body)), unknown = await ada.api('POST', T + '/archive', await signed(ada, { ...body, k: 'Z'.repeat(22) })), how = await ada.api('POST', T + '/archive', await signed(ada, { ...body, how: 'cloud' }));
    const roomsBefore = (await org.peek({ team: tid })).count.rooms;
    const done = await ada.api('POST', T + '/archive', await signed(ada, body)), u1 = await usage(), p = await org.peek({ team: tid });
    ok('the archive deletes a booking\'s chat and files only on a request the admin\'s device signed: a wrong signature or a member is 403, an unknown booking 404', unsigned.status === 403 && otherV.status === 403 && member.status === 403 && unknown.status === 404 && how.status === 400 && done.status === 200 && done.body.ok === true, J([unsigned.status, member.status, unknown.status, done.body]));
    ok('…and frees their bytes: the room, its messages and the files\' chunks are gone (the upload no message named too, only now that the copy is confirmed), and the note of the archive stays', done.body.freed === (u0b.text - u1.text) + (u0b.files - u1.files) && u0b.files - u1.files === 3016 + 516 && (await cy.api('GET', T + '/files/' + loose.fid)).status === 404 && u0b.text > u1.text && (await cy.api('GET', T + '/room/b.' + k)).status === 404 && (await cy.api('GET', T + '/files/' + c.bf.fid + '/0')).status === 404 && p.count.arch === 1 && p.files.length === 0, J([done.body, u0b, u1]));
    // Nothing more is written there: a device that has not heard of the archive yet must not begin the room again
    // from 1 under the numbers other devices still hold (they would see other messages at their places).
    const into = await cy.say('b.' + k, 'TEAM-SECRET into an archived room'), upload = await cy.api('POST', T + '/files', { room: 'b.' + k, size: 100, n: 1 });
    const marked = await cy.api('POST', T + '/read', { marks: { ['b.' + k]: 2 } }), listed = (await cy.api('GET', T + '/sync?since=')).body.rooms.map(r => r.room), p2 = await org.peek({ team: tid });
    ok('…and nothing more is written in an archived booking\'s room: a message or a file there is 404, a read mark there is not kept, nobody is shown the room, and its numbering is kept, never begun again from 1', into.status === 404 && into.body.error === 'not-found' && upload.status === 404 && marked.status === 200 && p2.count.reads === p.count.reads && !listed.includes('b.' + k) && listed.includes('g') && p.count.rooms === roomsBefore && p2.count.rooms === roomsBefore, J([into.status, into.body, upload.status, marked.status, p.count.reads, p2.count.reads, listed, roomsBefore, p.count.rooms, p2.count.rooms]));
    // A booking whose chat never had a message, where an upload was begun and given back: its counter moved, and a
    // device can read it in op_room and the export all the same, so its copy can be confirmed (review of X2).
    { const pb = await ada.push('booking:b9', { id: 'b9', title: 'TEAM-SECRET quiet one', date: '2025-01-01' }), k9 = await keys.blindOf(ada.ring.bookings.blind, 'booking:b9'), room9 = 'b.' + k9;
      const begun = await cy.api('POST', T + '/files', { room: room9, size: 100, n: 1 }), given = await cy.api('DELETE', T + '/files/' + begun.body.fid);
      const asRoom = await ada.api('GET', T + '/room/' + room9 + '?limit=1'), e9 = await everything(ada), inExport = e9.rooms.find(r => r.room === room9) || null;
      const done9 = await ada.api('POST', T + '/archive', await signed(ada, { k: k9, how: 'drive', size: 10, at: org.now(), v: asRoom.status === 200 ? asRoom.body.v : 0, keys: ['N'.repeat(22)] }));
      const after9 = await ada.api('GET', T + '/room/' + room9 + '?limit=1');
      ok('a booking whose chat never had a message but whose counter moved (an upload begun and given back) answers op_room with no messages and its counter, the export lists it with the same, and its copy is confirmed at that counter; once archived it is not found', pb.result.ok && begun.status === 200 && given.status === 200 && asRoom.status === 200 && asRoom.body.msgs.length === 0 && asRoom.body.more === false && asRoom.body.v >= 1 && !!inExport && inExport.v === asRoom.body.v && inExport.seq === 0 && done9.status === 200 && after9.status === 404, J([pb.result, begun.status, given.status, asRoom.status, asRoom.body, inExport, done9.status, done9.body, after9.status])); }
  }

  /* ----------------------------------------- the emergency stop (§10.11) ----------------------------------------- */
  {
    const up = await cy.api('POST', T + '/files', { room: 'g', size: 100, n: 1 }), sock = await bob.live(); await sock.wait('hello');
    await org.set({ vars: { ORG: 'closed' } });
    const st = await org.fetch('/org/status'), sync = await bob.api('GET', T + '/sync'), start = await post('/auth/start', { email: 'x@one.example', purpose: 'start', terms: proto.ORG_TERMS_VERSION }), tk = await org.fetch('/org' + T + '/live?k=x');
    ok('ORG=closed: every /org route answers `closed` (503) and status says so', st.body.mode === 'closed' && sync.status === 503 && sync.body.error === 'closed' && start.status === 503 && start.body.error === 'closed' && tk.status === 503, J([st.body, sync.body, start.body]));
    await org.alarm({ team: tid }); const bye = await sock.wait('bye'), noted = (await org.peek({ team: tid })).pausedAt;
    await org.skew(30 * HOUR); await org.alarm({ team: tid });
    const during = await org.peek({ team: tid });
    ok('…sockets are closed with `bye` closed; an alarm that fires while closed notes the time once, deletes nothing (an upload a day past its time stays) and sets itself an hour on', !!bye && bye.code === 'closed' && noted > 0 && during.pausedAt === noted && during.files.some(f => f.fid === up.body.fid) && during.alarm > Date.now() + 50 * MIN && during.alarm < Date.now() + 70 * MIN, J([bye, noted, during.files.length]));
    await org.set({ vars: { ORG: '' } }); const unset = await bob.api('GET', T + '/sync'); await org.alarm({ team: tid }); const stillThere = (await org.peek({ team: tid })).files.length;
    await org.set({ vars: { ORG: 'on' } }); await org.alarm({ team: tid });
    const back = await org.peek({ team: tid }), ok1 = await bob.api('GET', T + '/sync');
    await org.skew(30 * HOUR + 25 * HOUR); await org.alarm({ team: tid }); const late = await org.peek({ team: tid }); await org.skew(0);
    ok('…ORG unset after it was set is the same stop (503 not-ready, nothing deleted); open again, the time closed is added to the deadline: the upload gets its day back, and only then runs out (DOC-6)', unset.status === 503 && unset.body.error === 'not-ready' && stillThere === 1 && back.pausedAt === null && back.files.some(f => f.fid === up.body.fid) && ok1.status === 200 && !late.files.some(f => f.fid === up.body.fid), J([unset.body, stillThere, back.pausedAt, back.files.length, late.files.length]));
    sock.close();
  }

  /* --------------------------------------------- deleting the team (§11.7) --------------------------------------------- */
  {
    await ada.sync(); await bob.sync(); await cy.sync();
    const sock = await cy.live(); await sock.wait('hello');
    const entry = await ada.entry('end', {}), byMember = await bob.api('POST', T + '/end', { entry, code: '123456' }), wrong = await ada.api('POST', T + '/end', { entry, code: '000000' });
    await post('/auth/start', { email: ada.email, purpose: 'forget' }, { ip: ada.ip }); const code = await org.codeFor(ada.email, { after: Date.now() - 3000 }); secrets.add(code);
    const done = await ada.api('POST', T + '/end', { entry, code }), bye = await sock.wait('bye');
    ok('Delete this team: the admin\'s `end` entry and a fresh code (a member is 403, a wrong code `code`)', byMember.status === 403 && wrong.status === 403 && wrong.body.error === 'code' && done.status === 200 && done.body.ok === true && !!bye && bye.code === 'ended', J([byMember.status, wrong.body, done.body, bye]));
    const told = await bob.api('GET', T + '/sync'); await bob.take(told.body.log);
    const p = await org.peek({ team: tid }), bobMe = await bob.api('GET', '/me'), adaMe = await ada.api('GET', '/me'), meter = await org.peek({ meter: 1 });
    const stranger = await org.person('zoe@fourteen.example'); note((await stranger.signIn('start')).body);
    ok('its devices are answered `ended` (410) with the entries that prove it; everything the team stored is deleted at once, the members\' addresses are free again, and the Meter forgets the team', told.status === 410 && told.body.error === 'ended' && bob.state.ended === true && p.count.recs === 0 && p.count.msgs === 0 && p.count.wraps === 0 && p.count.files === 0 && p.count.log === bob.state.n + 1 && !bobMe.body.in && !adaMe.body.in && !meter.teams.some(t => t.tid === tid) && (await stranger.api('GET', T + '/sync')).status === 403, J([told.body.error, p.count, bobMe.body, meter.teams.length]));
    await org.skew(8 * DAY); await org.alarm({ team: tid }); const p2 = await org.peek({ team: tid }); note((await bob.signIn('start')).body); const after = await bob.api('GET', T + '/sync'); await org.skew(0);
    ok('a week later the log goes too: what is left is one mark, and the answer `ended` with nothing to prove it (a device then deletes nothing by itself)', J(p2.tables) === J(['kv']) && !!p2.gone && p2.head === null && after.status === 410 && after.body.error === 'ended' && !after.body.log, J([p2.tables, p2.gone, after.body]));
    // The trial mark stays: the address can start again, and the new team waits for payment (PPL-03).
    note((await ada.signIn('start')).body);
    const check = await ada.api('POST', '/teams/check'), again = await ada.startTeam(), made = (await org.peek({ team: ada.tid })).made;
    ok('the address that had a trial can start a team again; it gets no second free trial (`used`), and is never refused for that', check.body.trial === 'used' && again.status === 201 && ada.tid !== tid && made.trial === false && made.why === 'used', J([check.body, again.status, made]));
  }

  /* ------------------------------- processor time, measured inside workerd (§16.2) ------------------------------- */
  {
    // A full batch of each: 20 log entries (reduce() checks one signature an entry) and 50 wraps (checkWrap() one each),
    // and a new recovery key's worth of 500. Nothing here waits on storage or the network, so the time that passes in
    // workerd is time spent computing. Workers Free allows 10 ms a request.
    const a = await org.person('cpu@fifteen.example'); a.ah = 'A'.repeat(22);
    const made = await a.makeTeam(); a.tid = made.tid; a.ring = made.ring; await a.take([made.genesis]);
    const entries = [made.genesis];
    for (let i = 0; i < 19; i++) { const e = await a.entry('invite', { mid: 'm_' + String(i).padStart(16, 'x'), ah: String(i).padStart(22, 'B'), pages: ['bookings'], exp: a.state.at + DAY }); await a.take([e]); entries.push(e); }
    const wraps = []; for (let i = 0; i < 500; i++) wraps.push((await a.wraps([{ s: proto.SCOPES[i % 8], e: 1, to: i % 2 ? 'recovery' : a.did }]))[0]);
    await org.cpu({ entries, wraps: wraps.slice(0, 50) }); // once to warm up: the first call compiles
    const runs = []; for (let i = 0; i < 5; i++) runs.push(await org.cpu({ entries, wraps: wraps.slice(0, 50) }));
    const big = await org.cpu({ entries: [made.genesis], wraps }), med = k => runs.map(r => r[k]).sort((x, y) => x - y)[2];
    ok('processor time in workerd for a full batch: 20 log entries and 50 wraps (reported; Workers Free allows 10 ms a request)', runs.every(r => r.entries === 20 && r.wraps === 50) && med('entriesMs') >= 0 && med('wrapsMs') < 500, `20 entries ${med('entriesMs').toFixed(1)} ms, 50 wraps ${med('wrapsMs').toFixed(1)} ms (median of 5); 500 wraps, as a new recovery key can need, ${big.wrapsMs.toFixed(1)} ms`);
  }
}
