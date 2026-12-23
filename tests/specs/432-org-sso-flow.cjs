// Vdex for Organisations, signing in with one's company (B6, B2), from start to token through the real routes of the
// real Worker in workerd, with stand-ins for Okta, Entra, Google and any other provider: start and what it says, the
// provider's way back and what it refuses before anything is asked, the hand-back that only the device that started can
// finish, how lately people are asked to have signed in, a provider that stops working, an admin's test, and the limits.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const { ssoOrg } = require(path.join(REPO, 'tests/org-sso-flow.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900), DAY = 86400e3, MIN = 60e3;
const q = url => new URL(url).searchParams;

(async () => {
  let org = null;
  try {
    const S = await ssoOrg(); org = S.org; const { proto } = org.K, seen = []; let r;
    const go = async ms => { await org.flush(); await org.skew(org.now() - Date.now() + ms); };
    const ended = [];

    /* ------------------------------------------- each provider, to the end ------------------------------------------- */
    const teams = {}, D = { okta: 'acme.example', entra: 'entra.example', google: 'goog.example', oidc: 'other.example' };
    for (const kind of Object.keys(D)) {
      const ada = await S.team('ada@' + D[kind], { domain: D[kind] }), idp = await S.turnOn(ada, kind, { idp: S.idp(kind, { domain: D[kind] }) }), bea = await S.member(ada, 'bea@' + D[kind]); Object.assign(idp.person, { email: 'bea@' + D[kind] });
      teams[kind] = { ada, idp, bea };
      const s = await S.start(bea), u = new URL(s.body.url), b = await S.back(bea, s.body.url); bea.token = null; const first = await S.finish(bea, b.h), after = Date.now(), sent = await S.finish(bea, b.h, { send: true }), code = await S.code(bea.email, after), done = await S.finish(bea, b.h, { code }), pl = await S.payload(done.body.token || '');
      seen.push(b.to, b.sent.split('?')[0], s.body.url); ended.push(done.body.token, code);
      ok(`${kind}: start names the provider's address and its host, and the way back is a page of Vdex with nothing but a hand-back after the #`, s.status === 200 && s.body.sso === true && Object.keys(s.body).length === 3 && s.body.host === u.host && u.href.startsWith(idp.at.authorize) && b.status === 303 && b.to.startsWith('https://vdex.crowmade.app/index.html#team=sso.v1.'), J([s, b.to]));
      ok(`${kind}: the first time a code is asked for, after the address is shown; then the device is signed in, for its team alone`, J(first.body) === J({ link: 'code', email: bea.email }) && J(sent.body) === J({ link: 'sent', email: bea.email }) && done.status === 200 && done.body.email === bea.email && done.body.in.tid === ada.tid && done.body.in.mid === bea.mid && pl.via === 'sso' && pl.tid === ada.tid && pl.did === bea.did && pl.ah === bea.ah, J([first, sent, done, pl]));
      const works = await bea.api('GET', '/t/' + ada.tid + '/sync?since='), again = await S.trip(bea);
      ok(`${kind}: the token opens the team, and the next time no code is asked for`, works.status === 200 && again.status === 200 && !!again.body.token, J([works.status, again]));
    }
    const { ada, idp, bea } = teams.okta, calls = async () => J([(await org.peek({ team: ada.tid })).calls, (await org.peek({ meter: 1 })).calls]);

    /* --------------------------------------------------- start --------------------------------------------------- */
    r = [await S.start(bea, { email: 'nobody@acme.example' }), await S.start(bea, { email: 'x@nowhere.example' }), await S.start(bea, { email: 'x@sub.acme.example' })];
    ok('start says the same for an address nobody has at a domain that uses company sign-in; a domain that does not, or a name under it, uses a code', r[0].body.sso === true && J(r.slice(1).map(a => a.body)) === J([{ sso: false }, { sso: false }]), J(r));
    r = await S.start(bea, { email: ' Bea@Acme.Example ' }); ok('an address is taken as typed, capitals and spaces too, and given to the provider as one', r.status === 200 && q(r.body.url).get('login_hint') === 'bea@acme.example', J(r));
    const at = org.now(), good = await S.body(bea), bad = {
      'another address than it signed for': { ...good, email: 'zed@acme.example' }, 'another way back': { ...good, back: 'android' }, 'another kind of device': { ...good, device: { ...good.device, kind: 'play' } }, 'an `again` it did not sign': { ...good, again: 'fresh' }, 'another device\'s id': { ...good, device: { ...good.device, did: ada.did } },
      'no signature': { ...good, proof: undefined }, 'an unknown way back': await S.body(bea, { back: 'nowhere' }), 'the desktop app\'s way back, from a browser': await S.body(bea, { back: 'desktop', port: 47800 }), 'the iPhone app\'s, from a browser': await S.body(bea, { back: 'ios' }), 'a port, for a page': await S.body(bea, { port: 47800 }), 'an unknown `again`': await S.body(bea, { again: 'none' }), 'no address': await S.body(bea, { email: 'nobody' }),
    }, wrong = []; for (const [k, body] of Object.entries(bad)) { const a = await org.fetch('/org/sso/start', { method: 'POST', body }); if (a.status !== 400 || a.body.error !== 'bad-request') wrong.push([k, a.status, a.body]); }
    ok('a start that is not what the device signed, or asks for what there is not, is refused', wrong.length === 0, J(wrong));
    r = [await S.start(bea, { at: at - 3600e3 }), await S.start(bea, { terms: '2020-01-01' })];
    ok('…so is one signed an hour ago (clock), or for terms that are not today\'s (terms)', r[0].body.error === 'clock' && r[1].body.error === 'terms', J(r));
    const prompts = []; for (const k of ['okta', 'entra', 'google', 'oidc']) { const row = []; for (const again of ['fresh', 'other']) { const x = q((await S.start(teams[k].bea, { again })).body.url); row.push(x.get('prompt'), x.has('login_hint')); } prompts.push(row); }
    ok('"sign in again" and "another account" are asked for as each provider knows them; the address goes along unless accounts are to be chosen', J(prompts) === J([['login', true, 'login', true], ['login', true, 'select_account', false], ['select_account', false, 'select_account', false], ['login', true, 'login', true]]), J(prompts));
    await org.set({ limits: { ssoStartMs: 300 } }); const t0 = Date.now(); await S.start(bea, { email: 'x@nowhere.example' }); const took = Date.now() - t0; await org.set({ limits: { ssoStartMs: 0 } });
    ok('an answer is never quicker than its 300 ms', took >= 295, String(took));
    await org.set({ vars: { ORG: 'closed' } }); r = await S.start(bea); await org.set({ vars: { ORG: 'on' } }); ok('while organisations are closed nobody starts', r.status === 503 && r.body.error === 'closed', J(r));
    const gvars = { ORG_GOOGLE_CLIENT_ID: null, ORG_GOOGLE_CLIENT_SECRET: null }; await org.set({ vars: gvars }); r = await S.start(teams.google.bea); await org.set({ vars: { ORG_GOOGLE_CLIENT_ID: teams.google.idp.clientId, ORG_GOOGLE_CLIENT_SECRET: teams.google.idp.secret } });
    ok('Google without Vdex\'s own client there: an emailed code', J(r.body) === J({ sso: false }), J(r));

    /* ------------------------------------------------- the way back ------------------------------------------------- */
    const started = async (p = bea, o) => S.visit((await S.start(p, o)).body.url), where = await started(), u = new URL('https://x' + where), state = u.searchParams.get('state');
    const before = await calls(), forged = [];
    for (const x of ['?state=nonsense&code=1', '?code=1', '', '?state=' + state.slice(0, -2) + (state.endsWith('AA') ? 'BB' : 'AA') + '&code=1', '?state=' + 'f'.repeat(32) + state.slice(32) + '&code=1']) forged.push(await S.callback(bea, u.pathname + x));
    forged.push(await S.callback(bea, '/org/sso/callback/' + 'a'.repeat(32) + u.search));
    ok('a state this server did not make, one changed, one for another team, and one brought to another setup\'s address: the plain page', forged.every(f => f.status === 400 && !f.to && /Sign-in not finished/.test(f.page)), J(forged.map(f => [f.status, f.to])));
    ok('…and no object is asked for any of them', before === (await calls()), J([before, await calls()]));
    const one = await S.callback(bea, where), two = await S.callback(bea, where), row = await S.row(ada);
    ok('a state is good once: brought again it gives no second hand-back', !!one.h && two.why === 'used' && row.length === 1 + 2, J([one.to, two.to, row]));
    ok('the answer is kept by no cache and tells no page where it came from; nothing of the provider\'s code or state is in it', one.headers.get('cache-control') === 'no-store' && one.headers.get('referrer-policy') === 'no-referrer' && !one.to.includes(state.slice(40, 80)) && !one.to.includes(u.searchParams.get('code')), J([...one.headers]));
    const late = await started(); await go(11 * MIN); r = await S.callback(bea, late); ok('ten minutes after it was started a sign-in is too late: the plain page', r.status === 400 && !r.to, J([r.status, r.to]));
    idp.hostile = { error: 'access_denied' }; r = await S.arrive(bea); idp.hostile = { error: 'temporarily_unavailable' }; const r2 = await S.arrive(bea); idp.hostile = {};
    ok('a provider\'s refusal comes back as one word of Vdex\'s own, never its description', r.to.endsWith('#team=sso.x.denied') && r2.to.endsWith('#team=sso.x.provider-error') && r.sent.includes('error_description') && r.page === '' && !/words/.test(r.to), J([r.to, r2.to]));
    const hostile = [[{ claims: { aud: 'x' } }, 'aud'], [{ alg: 'none' }, 'alg'], [{ claims: { nonce: 'x' } }, 'nonce'], [{ iss: 'https://elsewhere.example' }, 'mix-up'], [{ userinfo: { email: 'bea@elsewhere.example' } }, 'domain'], [{ userinfo: { email_verified: false } }, 'email-unverified']], got = [];
    for (const [h, want] of hostile) { idp.hostile = h; const a = await S.arrive(bea); if (a.why !== want) got.push([want, a.to]); } idp.hostile = {};
    ok('an answer that does not check gives its reason and no hand-back', got.length === 0, J(got));

    /* --------------------------------------------------- finish --------------------------------------------------- */
    const h1 = (await S.arrive(bea)).h, hers = async () => (await S.row(ada)).find(x => x.stage === 'new'), was = await hers();
    r = [await S.finish(ada, h1), await S.finish(bea, h1, { proof: await ada.dev.sign('ssoFinish', { h: h1, did: bea.did, at: org.now() }), at: org.now() }), await S.finish(bea, h1, { proof: await bea.dev.sign('ssoFinish', { h: h1 + 'x', did: bea.did, at: 1 }) })];
    ok('another device cannot finish a hand-back, nor one that signs for something else (forbidden), and its tries spend nothing', r.every(a => a.status === 403 && a.body.error === 'forbidden') && J(await hers()) === J(was), J(r));
    r = await S.finish(bea, h1, { at: org.now() - 3600e3 }); ok('…a proof signed an hour ago is refused (clock)', r.body.error === 'clock' && J(await hers()) === J(was), J(r));
    r = []; for (let i = 0; i < 4; i++) r.push(await S.finish(bea, h1));
    ok('its own device can, and again if the answer was lost, three times in all', J(r.map(a => a.status)) === J([200, 200, 200, 410]) && r[3].body.error === 'expired' && new Set(r.slice(0, 3).map(a => a.body.token)).size === 3, J(r.map(a => [a.status, a.body.error])));
    const phone = await S.person(bea.email, { kind: 'play' }), there = await S.arrive(phone, { back: 'android' }), onPhone = await S.finish(phone, phone.h), itsOwn = await S.payload(onPhone.body.token || '');
    ok('the Google Play app starts, comes back to the same page of Vdex and is signed in, as the kind of device it is', there.status === 303 && there.to.startsWith('https://vdex.crowmade.app/index.html#team=sso.v1.') && onPhone.status === 200 && itsOwn.kind === 'play' && itsOwn.did === phone.did && itsOwn.via === 'sso' && itsOwn.tid === ada.tid, J([there.to, onPhone, itsOwn]));
    // The desktop app, in the person's own web browser, and the iPhone app, in the phone's sign-in window.
    const desk = await S.person(bea.email, { kind: 'desktop' }), pocket = await S.person(bea.email, { kind: 'ios' }), port = 47811, ownN = async url => org.K.keys.b64u.enc(await org.K.keys.sha256(org.K.keys.utf8(q(url).get('state')))).slice(0, 22);
    const s5 = await S.start(desk, { back: 'desktop', port }), atDesk = await S.back(desk, s5.body.url), inDesk = await S.finish(desk, atDesk.h), pd = await S.payload(inDesk.body.token || '');
    ok('the desktop app is answered at its own address on that computer, with the hand-back and the mark of the very sign-in it started, and nothing else', atDesk.status === 303 && atDesk.to === `http://127.0.0.1:${port}/?sso=${atDesk.h}&n=${await ownN(s5.body.url)}` && inDesk.status === 200 && pd.kind === 'desktop' && pd.did === desk.did, J([atDesk.to, inDesk]));
    const s7 = await S.start(pocket, { back: 'ios' }), atPhone = await S.back(pocket, s7.body.url), inPhone = await S.finish(pocket, atPhone.h); ok('…and the iPhone app at an address of its own, which ends its sign-in window, with that mark too', atPhone.status === 303 && atPhone.to === `vdex://signin?sso=${atPhone.h}&n=${await ownN(s7.body.url)}` && inPhone.status === 200 && (await S.payload(inPhone.body.token)).kind === 'ios', J([atPhone.to, inPhone]));
    idp.hostile = { error: 'access_denied' }; const s6 = await S.start(desk, { back: 'desktop', port }), n6 = await ownN(s6.body.url), no5 = await S.back(desk, s6.body.url), s8 = await S.start(pocket, { back: 'ios' }), no6 = await S.back(pocket, s8.body.url); idp.hostile = {};
    ok('…a refusal comes back the same way, with its one word', no5.to === `http://127.0.0.1:${port}/?sso=x.denied&n=${n6}` && no6.to === `vdex://signin?sso=x.denied&n=${await ownN(s8.body.url)}` && n6 !== atDesk.n, J([no5.to, no6.to]));
    r = []; for (const v of [undefined, 80, 65536, '47811', 47811.5, null]) r.push((await S.start(desk, { back: 'desktop', ...(v === undefined ? {} : { port: v }) })).body.error); r.push((await S.start(desk, { back: 'ios' })).body.error, (await S.start(pocket, { back: 'ios', port })).body.error);
    ok('…a port that is none, or none at all, is not taken, nor the other app\'s way back', r.every(e => e === 'bad-request'), J(r));
    const h2 = (await S.arrive(bea)).h; await go(299e3); const near = await S.finish(bea, h2), h3 = (await S.arrive(bea)).h; await go(301e3); r = await S.finish(bea, h3);
    ok('a hand-back is good for five minutes', near.status === 200 && r.status === 410 && r.body.error === 'expired', J([near.status, r]));
    const parts = h3.split('.'); r = [await S.finish(bea, parts[0] + '.' + parts[1] + '.' + 'A'.repeat(43)), await S.finish(bea, 'sso')]; const asked = await calls(); r.push(await S.finish(bea, 'v1.' + Buffer.from(J({ r: idp.rid, i: 'x' })).toString('base64url') + '.' + 'B'.repeat(43)));
    ok('one made up is refused, and the team is not asked', r.every(a => a.status === 410) && asked === (await calls()), J(r));
    r = []; for (const body of [{}, { h: h3 }, { h: h3, did: bea.did, at: 'now', proof: 'x' }, { h: h3, did: bea.did, at: 1, proof: 'x'.repeat(86), send: 'yes' }, { h: h3, did: bea.did, at: 1, proof: 'x'.repeat(86), code: '12' }]) r.push((await org.fetch('/org/sso/finish', { method: 'POST', body })).body.error); ok('…and one that says less than it must', r.every(e => e === 'bad-request'), J(r));

    /* ------------------------------------------------ how lately, how long ------------------------------------------------ */
    const age = async (t = teams.okta) => q((await S.start(t.bea)).body.url).get('max_age');
    ok('people are asked to have signed in within half the team\'s session; Google is not asked', (await age()) === String(15 * 86400) && (await age(teams.google)) === null, J([await age(), await age(teams.google)]));
    const cat = await S.member(ada, 'cat@acme.example'); Object.assign(idp.person, { email: 'cat@acme.example', sub: 'cat-1', authTime: org.now() - 2 * DAY, claims: { vdex_session_days: 1 } });
    const old = await S.trip(cat), fresh = await S.link(cat, { again: 'fresh' }), pl = await S.payload(fresh.body.token || '');
    ok('the company lets a sign-in last one day, and theirs was two days ago: asked to sign in there once more, and then in', J(old.body) === J({ again: true }) && fresh.status === 200 && fresh.body.days === 1 && pl.cd === 1 && pl.exp === pl.aat + DAY, J([old, fresh.body, pl]));
    ok('…from then on everybody at that company is asked for half a day, so the address says nothing of one person', (await age()) === '43200' && (await age(teams.oidc)) === String(15 * 86400), await age());
    Object.assign(idp.person, { claims: { vdex_session_days: 7 }, authTime: org.now() - 8 * DAY }); idp.hostile = { ignoresMaxAge: true }; r = await S.trip(cat); idp.hostile = {};
    ok('a provider that does not heed the question costs one more sign-in, not an error; the length it sent is kept with the link', J(r.body) === J({ again: true }) && (await S.links(ada)).find(l => l.ah === cat.ah).days === 7, J([r, await S.links(ada)]));
    idp.person.authTime = org.now() - 31 * DAY; idp.hostile = { ignoresMaxAge: true }; r = await S.arrive(cat); idp.hostile = {}; idp.person.authTime = org.now();
    ok('…past the longest session there is, it is refused on the way back', r.why === 'auth-time-old', J(r.to));
    idp.person.claims = {}; r = await S.trip(cat); ok('a company that sends no length any more: the team\'s own', r.status === 200 && r.body.days === 30 && (await S.links(ada)).find(l => l.ah === cat.ah).days === null && (await age()) === String(15 * 86400), J(r));

    /* ------------------------------------------- a provider that stops working ------------------------------------------- */
    await org.settle(); const from = org.mail.length, told = () => org.mail.slice(from).filter(m => m.subject === 'Your company sign-in has stopped working').length, secret = idp.secret;
    const guess = new URL('https://x' + (await started(cat))); guess.searchParams.set('code', 'made-up'); r = await S.callback(cat, guess.pathname + guess.search);
    ok('a made-up code is `exchange`, and nobody is told that the setup is broken', r.why === 'exchange' && (await org.peek({ team: ada.tid })).ssoFail === null, J(r.to));
    idp.secret = 'changed'; r = [await S.arrive(cat), await S.arrive(cat)]; idp.secret = secret; await org.flush(); await org.settle(); const fail = (await org.peek({ team: ada.tid })).ssoFail;
    ok('Vdex\'s secret no longer taken: the person is told in a word, and the admin by one email', r.every(a => a.why === 'client-refused') && fail && fail.why === 'client-refused' && told() === 1, J([r.map(a => a.to), fail, told()]));
    r = await S.trip(cat); ok('…and the next sign-in that works puts it right', r.status === 200 && (await org.peek({ team: ada.tid })).ssoFail === null, J(r));

    /* --------------------------------------------- an admin's test, and changes --------------------------------------------- */
    const T = '/t/' + ada.tid + '/sso', act = async (what, more = {}) => { const at = org.now(), sso = { do: what, ...more }; return ada.api('POST', T, { ...sso, at, sig: await ada.dev.sign('policy', { t: ada.tid, sso, at }) }); };
    const testing = async ({ kind = 'web', back = 'web', ...more } = {}) => { const at = org.now(); return ada.api('POST', T, { do: 'test', device: { did: ada.did, sign: ada.dev.pub.sign, dh: ada.dev.pub.dh, kind }, back, at, proof: await ada.dev.sign('sso', { email: '', did: ada.did, at, back, kind, again: '' }), ...more }); };
    const state0 = async () => { const p = await org.peek({ team: ada.tid }); return J([p.ssoback.length, p.ssoIds, (await org.peek({ mailbox: cat.ah })).m, (await org.peek({ mailbox: ada.ah })).m.sess]); };
    const s0 = await state0(), t1 = await testing(), w1 = await S.visit(t1.body.url), pair = await Promise.all([S.callback(ada, w1), S.callback(ada, w1)]), b1 = pair.find(b => b.test) || pair[0], k1 = await org.peek({ team: ada.tid }), s1 = await state0(), b2 = await S.back(ada, (await testing()).body.url.replace('response_type=code', 'response_type=none')), k2 = await org.peek({ team: ada.tid });
    ok('an admin\'s test comes back as a test: noted as passed, also when its answer is brought twice at once, with no hand-back, link or sign-in', t1.status === 200 && b1.test === true && pair.some(b => b.why === 'used') && !b1.h && k1.ssoTest.at > 0 && !k1.ssoTest.why && s0 === s1, J([t1, b1.to, k1.ssoTest, s0 === s1]));
    ok('…and one that failed says why, to the admin alone', b2.why === 'provider-error' && k2.ssoTest.why === 'provider-error' && k2.ssoFail === null, J([b2.to, k2.ssoTest]));
    const td = await testing({ kind: 'desktop', back: 'desktop', port }), nd = await ownN(td.body.url), bd = await S.back(ada, td.body.url), ti = await testing({ kind: 'ios', back: 'ios' }), bi = await S.back(ada, ti.body.url); r = [await testing({ back: 'desktop', port }), await testing({ kind: 'desktop', back: 'desktop' })];
    ok('…a test from the desktop or iPhone app comes back there, as a test', bd.to === `http://127.0.0.1:${port}/?sso=t&n=${nd}` && bi.to === `vdex://signin?sso=t&n=${await ownN(ti.body.url)}` && r.every(a => a.status === 400), J([bd.to, bi.to, r]));
    const away = await started(cat), hb = (await S.arrive(cat)).h; r = await act('off'); const off1 = await S.callback(cat, away), off2 = await S.finish(cat, hb), off3 = await S.start(cat);
    ok('turned off while somebody was away: `off` on the way back, refused at finish (sso-link, why off), and no new start', r.status === 200 && off1.why === 'off' && off2.status === 409 && off2.body.error === 'sso-link' && off2.body.why === 'off' && off3.body.sso === false, J([r.status, off1.to, off2, off3]));
    // Turned off while the provider is being asked: from inside its token address, as the team waits for the answer.
    await S.turnOn(ada, 'okta', { idp }); const rows0 = (await S.row(ada)).length, handle = idp.handle; let during = null;
    idp.handle = async request => { if (request.url === idp.at.token && !during) during = await act('off'); return handle(request); };
    r = await S.arrive(cat); idp.handle = handle; ok('…and turned off while the provider was answering: `off`, and no hand-back is left', during && during.status === 200 && r.why === 'off' && (await S.row(ada)).length === rows0, J([during, r.to]));

    /* ------------------------------------------------ a team that is ending ------------------------------------------------ */
    // Its files are deleted first, which can take a while: until the rest goes too, the setup and the hand-backs are still there.
    {
      const { ada: eva, bea: ned } = teams.entra, where = await started(ned), h = (await S.arrive(ned)).h, asked = Date.now();
      await org.fetch('/org/auth/start', { method: 'POST', ip: eva.ip, body: { email: eva.email, purpose: 'forget' } }); const code = await org.codeFor(eva.email, { after: asked }); await eva.sync(); const entry = await eva.entry('end', {});
      await S.test('set', { r2Wait: 5000 }); const ends = eva.api('POST', '/t/' + eva.tid + '/end', { entry, code }); let p = null; for (let i = 0; i < 100 && !(p && p.going); i++) p = await org.peek({ team: eva.tid });
      const asks = () => J(S.idps.map(i => i.hits)), hits0 = asks();
      r = [await S.callback(ned, where), await S.finish(ned, h), await S.start(ned)]; p = await org.peek({ team: eva.tid }); const hits1 = asks(); await S.test('set', { r2Wait: 0 }); const end = await ends;
      ok('a team that is being ended signs nobody in: `off` on the way back, the hand-back run out, and an emailed code for who starts', r[0].why === 'off' && r[1].body.error === 'expired' && J(r[2].body) === J({ sso: false }) && !!p.going && !!p.sso && p.ssoback.length > 0 && end.status === 200, J([r[0].to, r[1], r[2].body, p.going, p.ssoback, end]));
      ok('…and its company\'s provider is not asked who came back', hits1 === hits0, J([hits0, hits1]));
      r = [await S.callback(ned, where), await S.finish(ned, h), await S.start(ned)]; ok('…nor does one that has ended', r[0].why === 'off' && r[1].body.error === 'expired' && J(r[2].body) === J({ sso: false }), J([r[0].to, r[1], r[2].body]));
    }

    /* --------------------------------------------------- the limits --------------------------------------------------- */
    const O = teams.oidc, other = await S.person('new@other.example'); await go(MIN);
    r = []; for (let i = 0; i < 5; i++) r.push(...(await Promise.all(Array.from({ length: 26 }, () => S.start(other))))); const free = await S.trip(O.bea);
    ok('one requester\'s flood of starts is stopped at 120 a minute, and stops nobody else', r.filter(a => a.status === 200).length === 120 && r.filter(a => a.status === 429).length === 10 && free.status === 200, J([r.filter(a => a.status === 200).length, free.status]));
    r = []; for (let i = 0; i < 8; i++) r.push(...(await Promise.all(Array.from({ length: 50 }, async (_, n) => org.fetch('/org/sso/start', { method: 'POST', ip: '10.' + (20 + i) + '.0.' + n, body: await S.body(other) })))));
    const still = await S.trip(O.bea); ok('…nor do hundreds for one domain from everywhere: there is no limit a stranger could lock a company out with', r.every(a => a.status === 200 && a.body.sso) && still.status === 200, J([r.length, still.status]));
    await org.set({ limits: { openPerMinute: null, openPerDay: null } }); const office = '10.77.0.1'; O.bea.ip = office; let inside = 0; r = null;
    for (let i = 0; i < 150; i++) { if (i % 30 === 0) await go(MIN); const a = await S.trip(O.bea); if (a.status === 200 && a.body.token) inside++; else r = a; }
    const usual = await org.fetch('/org/auth/start', { method: 'POST', ip: office, body: { email: 'new@other.example', purpose: 'join', terms: proto.ORG_TERMS_VERSION } });
    ok('150 people behind one internet address sign in on one morning, and emailed codes still go from there', inside === 150 && usual.status === 200, J([inside, r, usual.status]));
    r = []; for (let i = 0; i < 31; i++) r.push(await org.fetch('/org/sso/finish', { method: 'POST', ip: '10.78.0.1', body: { h: 'v1.x.y', did: other.did, at: org.now(), proof: 'x'.repeat(86) } }));
    ok('…while hand-backs that are made up are counted as any open request: 30 a minute', J(r.map(a => a.status)) === J([...Array(30).fill(410), 429]), J(r.map(a => a.status)));
    const minute = () => go(MIN - org.now() % MIN + 100), proofless = { ...(await S.body(other)), proof: 'x'.repeat(86) }; r = [];
    await minute(); proofless.at = org.now(); for (let i = 0; i < 31; i++) r.push(await org.fetch('/org/sso/start', { method: 'POST', ip: '10.78.0.2', body: proofless }));
    ok('…so are starts whose proof does not check', J(r.map(a => a.status)) === J([...Array(30).fill(400), 429]), J(r.map(a => a.status)));
    await minute(); const real = (await S.arrive(O.bea)).h; r = []; for (let i = 0; i < 31; i++) r.push(await S.finish(other, real, { ip: '10.78.0.3' })); const hersStill = await S.finish(O.bea, real);
    ok('…and a real hand-back that another device tries to finish; its own still can', J(r.map(a => a.status)) === J([...Array(30).fill(403), 429]) && hersStill.status === 200, J([r.map(a => a.status), hersStill.status]));

    /* ------------------------------------------------- what is nowhere ------------------------------------------------- */
    const all = J([]) + JSON.stringify(org.logs), secrets = [...ended, ...[...Object.values(teams)].map(t => t.idp.secret), state.slice(40, 90)].filter(Boolean);
    ok('no token, code, secret or address is in a log', secrets.every(s => !all.includes(s)) && !/@(acme|entra|goog|other)\.example/.test(all), all.slice(0, 600));
    ok('…nor in an address the browser opened at Vdex', seen.filter(x => /^(https:\/\/vdex\.crowmade\.app)?\//.test(x)).every(x => !/@|%40/.test(x) && secrets.every(s => !x.includes(s))));
    const kept = JSON.stringify(await org.peek({ team: teams.okta.ada.tid })); ok('the address and the provider\'s own id for a person are kept nowhere in the clear', !/bea@|cat@/.test(kept) && !kept.includes(idp.person.sub), kept.slice(0, 300));
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();
