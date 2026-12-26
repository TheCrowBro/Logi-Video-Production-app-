// Vdex for Organisations, signing in with one's company (B6, B2), through the real routes of the real Worker in workerd:
// the limits of a company sign-in's token. It is good for one team, and is held to it twice: by the Worker, at every
// route, before any handler, and by the team's own object, before any operation; it is told of no other team; a renewal
// keeps what it is and never makes it more; the address's own object lets it in only where the address may be; it never
// stands for the primary admin on a new device or in a recovery; a device that asks with one is let in by an admin alone; and the link of a company account goes with the person.
// Then the three open routes as a browser and a device meet them, and the first link's code in an email.
// Last, how a company account and an address become one (org-sso-flow.cjs: from start to finish, with a stand-in Okta):
// the first link's code, one account for one address, and who is not let in, however good their company says they are.
const path = require('path'), fs = require('fs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs')), { ssoOrg } = require(path.join(REPO, 'tests/org-sso-flow.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, refusedPerSignInDay: 5000, trialPeekMs: 0 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 86400e3;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY });
    const { proto } = org.K, READS = proto.ADMINS_READS; let r;
    const test = (p, body) => org.fetch('/_test/' + p, { method: 'POST', body });
    const payload = async token => (await test('token', { token })).body.payload;
    const person = async email => { const p = await org.person(email); p.reads = READS; return p; };
    const newTeam = async email => { const p = await person(email); await p.signIn('start'); r = await p.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body)); await p.signIn('join'); return p; };
    // The same person's token as a company sign-in would have made it.
    const company = async (p, tid, more = {}) => { const { jti, ...was } = await payload(p.token), at = org.now(); void jti; return (await test('token', { payload: { ...was, iat: at, aat: at, exp: at + 30 * DAY, via: 'sso', tid, jti: 'j' + Math.random().toString(36).slice(2), ...more } })).body.token; };
    const as = async (p, token, fn) => { const was = p.token; p.token = token; try { return await fn(); } finally { p.token = was; } };
    const refresh = async (p, token) => { const at = org.now(); return org.fetch('/org/auth/refresh', { method: 'POST', ip: p.ip, body: { token, at, sig: await p.dev.sign('auth', { token, at }) } }); };

    const ada = await newTeam('ada@acme.example'), zed = await newTeam('zed@other.example');
    const joinAs = async (admin, email) => { const p = await person(email), inv = await admin.invite(email, ['bookings']); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync(); await admin.admit(p.req, 'auto'); await p.joined(); await p.sync(); return p; };
    const bea = await joinAs(ada, 'bea@acme.example'), T = '/t/' + ada.tid;

    /* ------------------------------------------------ the first lock ------------------------------------------------ */
    const { TABLE } = await import(path.join(ROOT, 'cloudflare/org/router.mjs')), home = await company(bea, ada.tid), away = await company(bea, zed.tid);
    const fill = tid => ({ t: tid, mid: bea.mid, fid: 'f1', i: 0, room: 'g', cfg: 'c'.repeat(32), cid: 'c'.repeat(proto.CLINK.id) }), open = [], shut = [];
    await org.settle(); const callsOf = async t => (await org.peek({ team: t })).calls, asked = [await callsOf(ada.tid), await callsOf(zed.tid)];
    for (const [name, route] of Object.entries(TABLE)) {
      if (!['token', 'team'].includes(route.needs)) continue;
      const named = proto.ROUTES[name].includes('/:t'); if (!named && (name === 'me' || name === 'join')) continue;
      for (const method of route.methods) {
        const x = await org.fetch(proto.route(name, fill(ada.tid)), { method, token: named ? away : home, ip: bea.ip, ...(method === 'GET' ? {} : { body: {} }) });
        (x.status === 403 && x.body.error === 'forbidden' ? shut : open).push(method + ' ' + name + ' ' + x.status);
      }
    }
    ok('a company sign-in for another team is refused at every route that names a team, and one for this team at every route that names none', open.length === 0 && shut.length >= 40 && shut.some(s => / sso /.test(s)) && shut.some(s => / teams /.test(s)), open.join(', '));
    const askedNow = [await callsOf(ada.tid), await callsOf(zed.tid)];
    ok('…by the Worker itself: no team\'s object was asked for any of them', asked[0] > 0 && J(askedNow) === J(asked), J([asked, askedNow]));
    r = await as(bea, home, () => bea.api('GET', T + '/sync?since='));
    ok('…while its own team is open to it', r.status === 200, J(r));
    const loose = await company(bea, undefined); r = await as(bea, loose, () => bea.api('GET', T + '/sync?since='));
    const looseMe = await as(bea, loose, () => bea.api('GET', '/me'));
    ok('…and one that names no team is good for none, and for nothing', r.status === 403 && looseMe.status === 403, J([r.status, looseMe.status]));

    /* ------------------------------------------------ the second lock ------------------------------------------------ */
    const { iat, aat, ah, did } = await payload(bea.token), x = { ah, did, kind: 'web', iat, aat, tid: ada.tid, reads: READS }, ask = (x, op = 'sync') => test('ask', { tid: ada.tid, op, body: { x, b: {}, p: {} } });
    const inside = [await ask({ ...x, via: 'code' }), await ask({ ...x, via: 'sso', home: ada.tid }), await ask({ ...x, via: 'sso', home: zed.tid }), await ask({ ...x, via: 'sso' }), await ask({ ...x, via: 'code', home: zed.tid }), await ask({ ...x, via: 'sso', home: zed.tid }, 'recovery'), await ask({ ...x, via: 'sso', home: '' })];
    ok('the team\'s own object refuses one that names another team, or none, whatever the Worker let through', J(inside.map(i => i.status)) === J([200, 200, 403, 403, 403, 403, 403]) && inside.slice(2).every(i => i.body.error === 'forbidden'), J(inside.map(i => [i.status, i.body.error])));
    const src = fs.readdirSync(path.join(ROOT, 'cloudflare/org')).filter(f => f.endsWith('.mjs')).map(f => [f, fs.readFileSync(path.join(ROOT, 'cloudflare/org', f), 'utf8')]);
    const old = src.filter(([, s]) => /\{ \.\.\.\(?(?:info\.)?auth\b(?: \|\| \{\}\))?, tid\b/.test(s)).map(([f]) => f);
    ok('no call to a team writes the asked team over the token\'s own (forTeam is the one way)', old.length === 1 && old[0] === 'router.mjs' || old.length === 0, old.join(', '));

    /* ----------------------------------------------- what it is told ----------------------------------------------- */
    const cat = await person('cat@acme.example'), i1 = await ada.invite('cat@acme.example', ['bookings']), i2 = await zed.invite('cat@acme.example', ['bookings']); await cat.signIn('join');
    r = await cat.api('GET', '/me'); const own = await as(cat, await company(cat, ada.tid), () => cat.api('GET', '/me'));
    ok('/me tells a company sign-in of its own team\'s invitation alone, and nothing of a trial; an emailed code is told of both', r.body.invitations.length === 2 && 'trial' in r.body && own.status === 200 && J(own.body.invitations.map(i => i.tid)) === J([ada.tid]) && !('trial' in own.body) && !('in' in own.body) && own.body.ah === cat.ah, J([r.body, own.body]));
    const beaAway = await as(bea, away, () => bea.api('GET', '/me')), beaHome = await as(bea, home, () => bea.api('GET', '/me'));
    ok('…nor of the team the address is in, when that is another', beaAway.status === 200 && !('in' in beaAway.body) && beaHome.body.in && beaHome.body.in.tid === ada.tid && beaHome.body.in.mid === bea.mid, J([beaAway.body, beaHome.body]));
    const forA = await company(cat, ada.tid), zReq = await cat.request(zed.tid, i2.mid); await org.settle(); const zed0 = await callsOf(zed.tid);
    r = [await as(cat, forA, () => cat.api('POST', '/join', { tid: zed.tid, mid: i2.mid, req: zReq })), await as(cat, forA, () => cat.api('GET', '/join?tid=' + zed.tid))];
    const zed1 = await callsOf(zed.tid); ok('…and the Worker refuses by itself: that team\'s object is not asked', zed0 > 0 && zed1 === zed0, J([zed0, zed1]));
    ok('it cannot ask to join another team, or look whether it was let in there', r.every(a => a.status === 403 && a.body.error === 'forbidden') && (await org.peek({ team: zed.tid })).joins.length === 0, J(r));
    r = await as(cat, forA, () => cat.join(ada.tid, i1.mid)); const waits = await as(cat, forA, () => cat.api('GET', '/join'));
    ok('…and can ask its own, where it waits for an admin', r.status === 200 && waits.status === 200 && r.body.state === 'strict' && waits.body.state === 'strict' && (await org.peek({ team: ada.tid })).joins.length === 1, J([r, waits]));

    const eve = await person('eve@acme.example'); await zed.invite('eve@acme.example', ['bookings']); await eve.signIn('join');
    const z0 = await callsOf(zed.tid); r = await as(eve, await company(eve, ada.tid), () => eve.api('GET', '/join')); const z1 = await callsOf(zed.tid), byCodeToo = await eve.api('GET', '/join'), z2 = await callsOf(zed.tid);
    ok('…looking without naming a team, it is told nothing of another that invited the address, and that team is not asked; an emailed code\'s asks it', r.status === 403 && r.body.error === 'not-invited' && z1 === z0 && byCodeToo.status === 403 && z2 === z0 + 1, J([r, z0, z1, z2]));

    /* --------------------------------------------------- renewal --------------------------------------------------- */
    const with2 = await company(bea, ada.tid, { cd: 2 }); r = await refresh(bea, with2); let pl = await payload(r.body.token);
    ok('a renewal keeps how it was made, its team and the length the company sent; that length, shorter than the team\'s, ends it', r.status === 200 && pl.via === 'sso' && pl.tid === ada.tid && pl.cd === 2 && r.body.days === 2 && pl.exp === pl.aat + 2 * DAY, J([r.body, pl]));
    r = await refresh(bea, home); pl = await payload(r.body.token);
    const odd = []; for (const cd of [0, 31, 1.5, '2', null]) { const y = await refresh(bea, await company(bea, ada.tid, { cd })); odd.push(y.body.days); }
    ok('…with none sent, or one that is no whole number of days from 1 to 30, the team\'s own length', r.status === 200 && r.body.days === 30 && pl.via === 'sso' && odd.every(d => d === 30), J([r.body, odd]));
    const nowhere = [await refresh(bea, away), await refresh(bea, loose), await refresh(bea, (await test('token', { payload: { ...(await payload(bea.token)), tid: ada.tid } })).body.token)];
    ok('one for a team the address is not in, one that names no team, and an emailed code\'s that names one are not renewed', nowhere.every(a => a.status === 401 && a.body.error === 'unauthorised'), J(nowhere));
    const only = (await test('token', { payload: { ...(await payload(bea.token)), only: 'forget' } })).body.token; r = await refresh(bea, only); const whole = await refresh(bea, bea.token);
    ok('a sign-in for one action (`only`) is not renewed: it would come back as a whole one', r.status === 401 && whole.status === 200 && (await payload(whole.body.token)).via === 'code', J([r, whole.status]));

    /* ------------------------------------------ the address's own object ------------------------------------------ */
    const box = async a => (await org.peek({ mailbox: a })).m, ssoIn = (a, tid, device) => test('ask', { ah: a, op: 'ssoIn', body: { ah: a, did: device.did, sign: device.dev.pub.sign, kind: 'web', tid } });
    const spare = await person('spare@acme.example'), before = J(await box(bea.ah)); r = await ssoIn(bea.ah, zed.tid, spare);
    ok('a company sign-in for an address in another team is refused `other-team`, and nothing is written', r.status === 409 && r.body.error === 'other-team' && J(await box(bea.ah)) === before, J(r));
    r = await ssoIn(bea.ah, ada.tid, spare); const m = await box(bea.ah);
    ok('…for its own team the device\'s key is kept, and it is told where the address is', r.status === 200 && r.body.in.tid === ada.tid && r.body.in.mid === bea.mid && m.sess[spare.did].sign === spare.dev.pub.sign && !!m.sess[bea.did], J([r, m]));
    r = await ssoIn(cat.ah, zed.tid, spare);
    ok('…and only that team\'s invitations are answered', r.status === 200 && r.body.in === null && J(r.body.invitations.map(i => i.tid)) === J([zed.tid]), J(r));

    /* ------------------------------------------------ the primary admin ------------------------------------------------ */
    const second = await person('ada@acme.example'); await second.signIn('join'); const byCompany = await company(second, ada.tid);
    r = await as(second, byCompany, () => second.join(ada.tid, ada.mid));
    const rec = await as(second, byCompany, () => second.api('GET', T + '/recovery')), byCode = await second.join(ada.tid, ada.mid), recCode = await second.api('GET', T + '/recovery');
    ok('the primary admin\'s new device cannot ask to join by a company sign-in, nor fetch the recovery bundle (sso-link, why primary); by an emailed code it can', [r, rec].every(a => a.status === 409 && a.body.error === 'sso-link' && a.body.why === 'primary') && byCode.status === 200 && recCode.status === 200, J([r, rec.body.error, byCode.status, recCode.status]));

    // …and in a recovery itself: the words on paper and a company's token do not make a device the primary admin's.
    const rex = await newTeam('rex@third.example'), R = '/t/' + rex.tid, rex2 = await person('rex@third.example'); await rex2.signIn('recover');
    const pack = (await rex2.api('GET', R + '/recovery')).body; rex2.tid = rex.tid; await rex2.take(pack.log);
    const paper = await org.K.keys.openRecovery(rex.recovery.secret, pack.bundle, rex2.state.recovery), takes = { prev: rex2.state.head, entries: [await org.K.log.append(rex2.state, paper, 'admit', { mid: rex.mid, device: { did: rex2.did, sign: rex2.dev.pub.sign, dh: rex2.dev.pub.dh }, via: 'recovery' }, org.now())] };
    r = await as(rex2, await company(rex2, rex.tid), () => rex2.api('POST', R + '/log', takes)); const taken = await rex2.api('POST', R + '/log', takes);
    ok('a recovery\'s own entry is refused under a company sign-in (sso-link, why primary), and the same entry taken under an emailed code', r.status === 409 && r.body.error === 'sso-link' && r.body.why === 'primary' && taken.status === 200, J([r, taken]));

    /* ------------------------------------------ each new device is an admin's to let in ------------------------------------------ */
    // Whatever the team's own way of letting devices in, and whether or not company sign-in is still on.
    const inTeam = did => !!org.K.log.memberOf(ada.state, did), device = async () => { const p = await person('bea@acme.example'); await p.signIn('join'); p.code = p.token; p.sso = await company(p, ada.tid); return p; };
    const listed = async (p, did) => { const s = await p.sync(), j = s.body.joins.find(j => j.req.did === did), k = (await p.api('GET', T + '/joins')).body.joins.find(j => j.req.did === did); return J(j) === J(k) ? j : 'not the same'; };
    const kept = await device(), sent = await device(); await ada.sync(); await bea.sync();
    // One asks while it is on; then an admin takes the setup away and goes back to letting devices in by themselves.
    await ada.post('settings', { admit: 'strict' }); await test('sso', { tid: ada.tid, setup: { provider: 'okta', issuer: 'https://acme.okta.com', clientId: '0oa1b2c3d4' }, meta: {}, secret: 's' });
    const asks = await as(sent, sent.sso, () => sent.join(ada.tid, bea.mid)); await test('sso', { tid: ada.tid, clear: true }); const looser = await ada.post('settings', { admit: 'auto' });
    const mine = [await listed(bea, sent.did), await listed(ada, sent.did)], told = await as(sent, sent.sso, () => sent.api('GET', '/join'));
    ok('a request a company sign-in made while it was on stays an admin\'s to answer once it is off and the team lets devices in by itself: no member\'s device is given it, an admin\'s is told so, and the one waiting too', asks.body.state === 'strict' && looser.status === 200 && mine[0] === undefined && mine[1] && mine[1].strict === true && told.body.state === 'strict', J([asks, looser.status, mine, told]));
    await bea.sync(); r = [await bea.admit(sent.req, 'auto'), await ada.admit(sent.req, 'auto')]; await ada.sync();
    ok('…and no device\'s `auto` lets it in, not the member\'s own nor an admin\'s', r.every(a => a.status === 403 && a.body.error === 'forbidden') && !inTeam(sent.did), J(r));
    // The other only kept its token, and asks now.
    const la = await ada.live(), lb = await bea.live(), late = await as(kept, kept.sso, () => kept.join(ada.tid, bea.mid)), frame = await la.wait('join'), twice = await as(kept, kept.sso, () => kept.join(ada.tid, kept.mid)); r = await bea.admit(kept.req, 'auto');
    ok('…nor one that asks later with a token it kept: only the admins\' devices hear of it', late.body.state === 'strict' && twice.body.state === 'strict' && frame && frame.strict === true && frame.req.did === kept.did && !lb.frames.some(f => f.t === 'join') && r.status === 403 && !inTeam(kept.did), J([late, twice, frame, r]));
    r = await ada.admit(sent.req, 'admin'); const sentIn = inTeam(sent.did);
    await as(kept, kept.code, async () => { kept.asked = await kept.join(ada.tid, bea.mid); }); const heard = await lb.wait('join'); await bea.sync(); const auto2 = await bea.admit(kept.req, 'auto'); la.close(); lb.close();
    ok('an admin lets it in by hand; and a device that asks again with an emailed code is let in as any other', r.status === 200 && sentIn && kept.asked.body.state === 'waiting' && heard && !('strict' in heard) && auto2.status === 200, J([r.status, sentIn, kept.asked, heard, auto2.body]));
    // A team's object as an earlier Vdex left it is given what it needs by the request itself.
    const older = await device(); await org.fetch('/_test/old?team=' + ada.tid, { method: 'POST' }); r = await as(older, older.sso, () => older.join(ada.tid, bea.mid));
    ok('…a team from before company sign-in takes a request too, and tells it apart', r.status === 200 && r.body.state === 'strict' && (await org.peek({ team: ada.tid })).joins.some(j => j.did === older.did && j.via === 'sso'), J(r));
    await ada.sync();

    /* ---------------------------------------------- the link goes with the person ---------------------------------------------- */
    const put = a => test('sso', { tid: ada.tid, link: a }), ids = async () => (await org.peek({ team: ada.tid })).ssoIds.map(i => i.ah);
    const dan = await person('dan@acme.example'), i3 = await ada.invite('dan@acme.example', ['bookings']); await dan.signIn('join');
    for (const a of [bea.ah, dan.ah, ada.ah]) await put(a);
    const all = await ids(); await ada.sync(); r = [await ada.post('uninvite', { mid: i3.mid }), await ada.post('remove', { mid: bea.mid })];
    const left = await ids();
    ok('a person removed, or whose invitation is taken back, is no longer linked: whoever has the address next can link their own account', all.length === 3 && r.every(a => a.status === 200) && J(left) === J([ada.ah]), J([all.length, r.map(a => a.body), left]));

    const gus = await person('gus@acme.example'), prep = await ada.api('POST', T + '/invite/prepare', { email: 'gus@acme.example' }), gm = 'm_' + 'g'.repeat(16), until = org.now() + DAY;
    const gi = await ada.post('invite', { mid: gm, ah: prep.body.ah, pages: ['bookings'], exp: until, role: 'guest', until }); await gus.signIn('join'); await gus.join(ada.tid, gm); await ada.sync(); const gin = await ada.admit(gus.req, 'admin'); await put(gus.ah);
    const linked = await ids(); await org.skew(2 * DAY); r = await ada.post('lapse', { mid: gm });
    ok('…nor is a guest whose time has run out', gi.status === 200 && gin.status === 200 && linked.includes(gus.ah) && r.status === 200 && J(await ids()) === J([ada.ah]), J([gi, gin.body, linked, r, await ids()]));

    /* --------------------------------------------------- the open routes --------------------------------------------------- */
    const page = await org.fetch('/org/sso/callback/' + 'a'.repeat(32) + '?code=SECRETCODE&state=x', { raw: true, ip: '10.9.0.1' }), html = page.body.toString();
    ok('a callback nobody started is answered with a plain page, not JSON, that says to start in Vdex, not in the company\'s list of apps, with a link there; it is not kept and gives nothing back of what was sent', page.status === 400 && /text\/html/.test(page.headers.get('content-type')) && /Sign-in not finished/.test(html) && /Open Vdex to sign in/.test(html) && /starts in Vdex, not from your company's list of apps/.test(html) && html.includes('<a href="https://vdex.crowmade.app/">Open Vdex</a>') && !html.includes('SECRETCODE') && /no-store/.test(page.headers.get('cache-control') || ''), J([page.status, html]));
    const post = await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { method: 'POST', raw: true, body: {}, ip: '10.9.0.1' });
    await org.set({ limits: { ssoPerMinute: 2 } }); const many = []; for (let i = 0; i < 3; i++) many.push(await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true, ip: '10.9.0.2' }));
    const other = await org.fetch('/org/sso/finish', { method: 'POST', body: {}, ip: '10.9.0.3' }), elsewhere = await org.fetch('/org/auth/start', { method: 'POST', ip: '10.9.0.2', body: { email: 'new@acme.example', purpose: 'join', terms: proto.ORG_TERMS_VERSION } });
    await org.set({ limits: { ssoPerMinute: null } });
    const isPage = a => /^<!doctype html>/i.test(a.body.toString().trim());
    ok('…so is any other refusal there: another method, and too many from one requester, counted apart from the emailed codes', post.status === 405 && isPage(post) && J(many.map(a => a.status)) === J([400, 400, 429]) && many.every(isPage) && other.status === 400 && elsewhere.status === 200, J([post.status, many.map(a => a.status), other.status, elsewhere.status]));
    await org.set({ limits: { openPerDay: 2 } }); const bad = i => org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true, ip: '10.9.0.' + i }), start = i => org.fetch('/org/auth/start', { method: 'POST', ip: '10.9.0.' + i, body: { email: 'new2@acme.example', purpose: 'join', terms: proto.ORG_TERMS_VERSION } });
    const made = [await bad(4), await bad(4)], after = await start(4), another = await start(5); await org.set({ limits: { openPerDay: ROOMY.openPerDay } });
    ok('…and one that does not check is counted with every other open request as well: made-up ones soon stop that requester', made.every(a => a.status === 400) && after.status === 429 && after.body.error === 'busy' && another.status === 200, J([made.map(a => a.status), after, another.status]));
    await org.set({ vars: { ORG: 'closed' } }); const closed = await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true }); await org.set({ vars: { ORG: 'off' } }); const off = await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true }); await org.set({ vars: { ORG: 'on' } });
    ok('…and closed; with organisations off it is dark like every other address', isPage(closed) && closed.status === 503 && off.status === 503 && JSON.parse(off.body.toString()).error === 'not-ready', J([closed.status, off.status]));
    ok('nothing of a callback\'s query is in the logs', !J(org.logs).includes('SECRETCODE'));

    /* --------------------------------------------------- the emails --------------------------------------------------- */
    const M = await import(path.join(ROOT, 'cloudflare/org/mail.mjs')), link = M.codeMail('123456', 'link'), usual = M.codeMail('123456', 'join');
    ok('the first link\'s code is an email of its own, that says what the code does and never to give it away', link.subject === 'Your Vdex code: 123456' && /to link your company account to your place in the team\. Type it within 15 minutes of signing in with your company\. If you did not just sign in to Vdex with your company, do not give this code to anyone, and tell your admin\./.test(link.text) && usual.subject === '123456 is your Vdex code', J(link));
    await org.stop(); org = null; await linking(o => { org = o; });
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();

/* ================================================= linking, end to end ================================================= */
async function linking(hold) {
  const S = await ssoOrg(), org = S.org, MIN = 60e3; hold(org); let r;
  const ada = await S.team('ada@acme.example', { domain: 'acme.example' }), idp = await S.turnOn(ada, 'okta'), zed = await S.team('zed@other.example'), T = '/t/' + ada.tid;
  const is = (email, sub = 'sub-' + email) => { Object.assign(idp.person, { email, sub, claims: {}, authTime: org.now() }); };
  const errs = a => a.map(x => x.body.error || x.body.link || (x.body.token ? 'in' : '?')), box = async a => (await org.peek({ mailbox: a })).m, forEmail = email => org.mail.filter(m => m.to === email && /^Your Vdex code/.test(m.subject)).length;
  const go = async ms => { await org.flush(); await org.skew(org.now() - Date.now() + ms); }, relinks = async () => ((await ada.api('GET', T + '/activity')).body.entries || []).filter(e => e.ev && e.ev.k === 'sso' && e.ev.w === 'relink');
  const setup = async (what, more = {}, by = ada) => { const at = org.now(), sso = { do: what, ...more }; const a = await by.api('POST', '/t/' + by.tid + '/sso', { ...sso, at, sig: await by.dev.sign('policy', { t: by.tid, sso, at }) }); if (a.status !== 200) throw new Error(what + ' ' + J(a)); return a; };
  const send = async p => { const t = Date.now(), a = await S.finish(p, p.h, { send: true }); return a.status === 200 ? S.code(p.email, t) : a.body; };
  const wrong = code => String(((+code - 100000 + 1) % 900000) + 100000);

  /* the first link's code */
  const bea = await S.member(ada, 'bea@acme.example'); is(bea.email);
  await S.arrive(bea); r = await S.finish(bea, bea.h); ok('a first sign-in shows whose address it is and mails nothing until it is asked to', r.body.link === 'code' && r.body.email === bea.email && forEmail(bea.email) === 0 && !(await S.links(ada)).length, J(r));
  const c1 = await send(bea), usualAt = org.mail.length; await org.fetch('/org/auth/start', { method: 'POST', body: { email: bea.email, purpose: 'join', terms: org.K.proto.ORG_TERMS_VERSION } }); await org.settle();
  const plain = (org.mail.slice(usualAt).find(m => /is your Vdex code/.test(m.subject)) || { subject: '' }).subject.slice(0, 6); r = [plain === c1 ? null : await S.finish(bea, bea.h, { code: plain }), await S.finish(bea, bea.h, { code: c1 })];
  ok('an ordinary sign-in code, which anybody may ask for, neither does in its place nor replaces it', /^\d{6}$/.test(plain) && (!r[0] || r[0].body.error === 'code') && r[1].status === 200, J([plain, r]));
  const L = await S.links(ada); ok('…and then the account and the address are one, both kept scrambled', L.length === 1 && L[0].ah === bea.ah && L[0].did === bea.did && !J(L).includes('sub-'), J(L));

  const cat = await S.member(ada, 'cat@acme.example'); is(cat.email); await S.arrive(cat);
  const c2 = await send(cat), at1 = []; for (let i = 0; i < 5; i++) at1.push(await S.finish(cat, cat.h, { code: wrong(c2) })); at1.push(await S.finish(cat, cat.h, { code: c2 }));
  ok('five wrong codes, and then not the right one either', J(errs(at1)) === J([...Array(5).fill('code'), 'tries']), J(errs(at1)));
  const c3 = await send(cat), once = await Promise.all(Array.from({ length: 9 }, () => S.finish(cat, cat.h, { code: wrong(c3) }))), after = await S.finish(cat, cat.h, { code: c3 });
  ok('…a new code has five tries of its own, also when nine come at once', J(errs(once).sort()) === J([...Array(5).fill('code'), ...Array(4).fill('tries')]) && after.body.error === 'tries', J(errs([...once, after])));
  const c4 = await send(cat), none = await send(cat), old = c4 === c3 ? { body: { error: 'code' } } : await S.finish(cat, cat.h, { code: c3 });
  ok('three codes for one sign-in, no more; the one before the last does nothing', /^\d{6}$/.test(c4) && none.error === 'mail-cap' && none.why === 'sends' && old.body.error === 'code', J([none, old]));
  await S.arrive(cat); const c5 = await send(cat), c6 = await send(cat), c7 = await send(cat), day = (await org.peek({ team: ada.tid })).ssoMails;
  ok('…and five a day for one person, however often they start', /^\d{6}$/.test(c5) && /^\d{6}$/.test(c6) && c7.error === 'mail-cap' && c7.why === 'day' && c7.retry > 0 && day.by[cat.ah] === 5 && day.n === 6, J([c7, day]));
  await go(15 * MIN + 1e3); r = await S.finish(cat, cat.h, { code: c6 }); ok('a code works for 15 minutes', r.status === 410 && r.body.error === 'expired', J(r));
  await go(DAY); is(cat.email); await S.arrive(cat); const c8 = await send(cat), both = await Promise.all([0, 1].map(() => S.finish(cat, cat.h, { code: c8 })));
  ok('the next day again; the same code sent twice at once makes one link', both.some(a => a.status === 200) && (await S.links(ada)).filter(l => l.ah === cat.ah).length === 1, J(errs(both)));
  const twin = await S.person(cat.email); await S.arrive(cat); await S.arrive(twin); r = await Promise.all([S.finish(cat, cat.h), S.finish(twin, twin.h)]); ok('…a second device of the same person needs no code: the account is linked, not the device', J(errs(r)) === J(['in', 'in']) && (await S.links(ada)).length === 2, J(r));

  /* one account, one address */
  const socket = await ada.live(), others = await bea.live(), was = J(await S.links(ada));
  is(bea.email, 'somebody-else'); await S.arrive(bea); const mails = org.mail.length; r = [await S.finish(bea, bea.h), await S.finish(bea, bea.h, { send: true }), await S.finish(bea, bea.h, { code: '123456' })]; const frame = await socket.wait('domainNotice');
  ok('an address the company has given to another account does not carry the first one\'s place over: refused at each step, and no code goes out (sso-relink, with the address)', r.every(a => a.status === 409 && a.body.error === 'sso-relink' && a.body.email === bea.email) && org.mail.length === mails && J(await S.links(ada)) === was, J(r));
  is(cat.email, 'sub-' + bea.email); await S.arrive(cat); r = await S.finish(cat, cat.h); const lines = await relinks();
  ok('…nor does an account take another address, one of a colleague even', r.body.error === 'sso-relink' && r.body.email === cat.email && J(await S.links(ada)) === was, J(r));
  ok('the admins are told who, once for each sign-in; members are not', frame && frame.what === 'sso-relink' && frame.mid === bea.mid && lines.length === 2 && J(lines.map(l => l.ev.mid).sort()) === J([bea.mid, cat.mid].sort()) && socket.frames.filter(f => f.t === 'domainNotice').length === 2 && !others.frames.some(f => f.t === 'domainNotice'), J([frame, lines])); socket.close(); others.close();
  await setup('unlink', { mid: bea.mid }); is(bea.email, 'somebody-else'); r = [await S.trip(bea), await S.link(bea)];
  ok('after an admin unlinks them, the new account is linked with a code to the address, as the first was', r[0].body.link === 'code' && r[1].status === 200 && (await S.links(ada)).length === 2 && J(await S.links(ada)) !== was, J(r));

  /* who may sign in */
  is('new@acme.example'); const fay = await S.person('new@acme.example'); r = await S.trip(fay, { email: 'typed@acme.example' }); ok('a colleague nobody has invited is told so, with the address the company gave, not the one they typed, and mailed nothing', r.status === 403 && J(r.body) === J({ error: 'not-invited', email: fay.email }) && forEmail(fay.email) === 0, J(r));
  const inv = await ada.invite(fay.email, ['bookings']); r = await S.link(fay, { again: 'fresh' });
  ok('…invited, they sign in, are in no team yet, and see the invitation', r.status === 200 && !r.body.in && J(r.body.invitations.map(i => i.tid)) === J([ada.tid]), J(r));
  const asks = await fay.join(ada.tid, inv.mid); await ada.sync(); const lets = await ada.admit(fay.req, 'admin'); await fay.joined(); r = await fay.api('GET', T + '/sync?since='); ok('…and ask to join, which an admin answers', asks.body.state === 'strict' && lets.status === 200 && r.status === 200, J([asks, lets, r.status]));
  is(fay.email); await S.arrive(fay); r = await ada.post('remove', { mid: fay.mid }); const gone = await S.finish(fay, fay.h);
  ok('somebody removed between their company\'s answer and Vdex is not let in, and their link is gone', r.status === 200 && gone.status === 403 && gone.body.error === 'not-invited' && !(await S.links(ada)).some(l => l.ah === fay.ah), J([r.status, gone]));
  await ada.invite(fay.email, ['bookings']); is(fay.email, 'their-successor'); r = await S.link(fay); ok('…invited again, whoever has the address now links their own account', r.status === 200 && (await S.links(ada)).some(l => l.ah === fay.ah), J(r));

  is(zed.email); const deb = await S.member(zed, 'deb@acme.example'); await ada.invite(deb.email, ['bookings']); is(deb.email); await S.arrive(deb);
  const early = await S.finish(deb, deb.h), c9 = await send(deb), boxWas = J(await box(deb.ah)), theirs = await S.finish(deb, deb.h, { code: c9 });
  ok('an address in another team is told so only once it has shown the code; nothing is written at the address, and no link is made (other-team)', J(early.body) === J({ link: 'code', email: deb.email }) && theirs.status === 409 && J(theirs.body) === J({ error: 'other-team', email: deb.email }) && J(await box(deb.ah)) === boxWas && !(await S.links(ada)).some(l => l.ah === deb.ah), J([early, theirs]));

  is(ada.email); r = await S.link(ada); const ada2 = await S.person(ada.email), n = forEmail(ada.email), new2 = await S.trip(ada2), box2 = await box(ada.ah);
  ok('the primary admin signs in with the company on a device the team knows, and not on a new one (sso-link, why primary), which leaves no trace', r.status === 200 && new2.status === 409 && new2.body.error === 'sso-link' && new2.body.why === 'primary' && forEmail(ada.email) === n && !box2.sess[ada2.did], J([r.status, new2]));

  /* bans */
  const meter = (await org.mf.getDurableObjectNamespace('METER')), ban = async key => { const a = await meter.get(meter.idFromName('meter')).fetch('https://object/ban-add', { method: 'POST', body: JSON.stringify({ keys: [key], tid: 'x' + key, mid: 'm' }) }); await a.text(); if (a.status !== 200) throw new Error('no ban ' + a.status); };
  const tag = 'T'.repeat(12), gil = await S.member(ada, 'gil@acme.example'), pc = await S.person(gil.email, { kind: 'desktop' }); is(gil.email); await S.link(gil); await S.arrive(pc);
  const fine = await S.finish(pc, pc.h, { headers: { 'X-Vdex-Install': tag } }); await ban('i:' + tag); const comp = await S.finish(pc, pc.h, { headers: { 'X-Vdex-Install': tag } }), web = await S.trip(gil, { finish: { headers: { 'X-Vdex-Install': tag } } }); await ban('d:' + pc.did); const dev = await S.finish(pc, pc.h); await ban('a:' + gil.ah); const adr = await S.trip(gil);
  ok('a banned computer, device or address does not sign in this way either, and is told whom to write to', fine.status === 200 && web.status === 200 && [comp, dev, adr].every(a => a.status === 403 && a.body.error === 'banned' && /@crowmade\.app$/.test(a.body.contact)), J([fine.status, web.status, comp, dev, adr]));

  /* the setup and the domain */
  is(bea.email, 'somebody-else'); await S.arrive(bea); await S.unprove(ada, 'acme.example'); r = [await S.finish(bea, bea.h), await S.start(bea)]; await S.prove(ada, 'acme.example');
  ok('a domain the team no longer holds: a sign-in under way is refused (sso-link, why off), and none starts', r[0].status === 409 && r[0].body.error === 'sso-link' && r[0].body.why === 'off' && r[1].body.sso === false, J(r));
  await S.arrive(bea); const h1 = bea.h, next = await S.turnOn(ada, 'entra'); Object.assign(next.person, { email: bea.email }); r = [await S.finish(bea, h1), await S.trip(bea), await S.link(bea)];
  ok('another provider begins with no links: a sign-in from the old one is refused, and everybody links once more', r[0].body.error === 'sso-link' && r[0].body.why === 'off' && r[1].body.link === 'code' && r[2].status === 200, J(r));
  const tried = await S.person(bea.email); await S.arrive(tried); await ada.sync(); r = await ada.post('settings', { admit: 'auto' }); const still = await S.finish(tried, tried.h), waits = await tried.join(ada.tid, bea.mid);
  ok('signing in lets no device into the team by itself: a new one still asks, and an admin answers', still.status === 200 && waits.body.state === 'strict', J([r.status, still.status, waits]));

  /* another team: whose time is over, how long a code lasts, and the day's codes */
  const hana = await S.team('hana@hq.example', { domain: 'hq.example' }), okta = await S.turnOn(hana, 'okta', { idp: S.idp('okta', { domain: 'hq.example' }) }), H = '/t/' + hana.tid, are = (email, sub = 'sub-' + email) => Object.assign(okta.person, { email, sub, authTime: org.now() });
  const none0 = async p => r.status === 403 && J(r.body) === J({ error: 'not-invited', email: p.email }) && forEmail(p.email) === 0 && !(await S.links(hana)).some(l => l.ah === p.ah);
  const ivy = await S.person('ivy@hq.example'), iv = await hana.invite(ivy.email, ['bookings'], { days: 1 }); ivy.ah = iv.ah; are(ivy.email); const inTime = await S.trip(ivy); await go(DAY + MIN); are(ivy.email); await S.arrive(ivy); r = await S.finish(ivy, ivy.h, { send: true });
  ok('somebody whose invitation has run out is not let in, though they were a day before: nothing is mailed, and no link is made', J(inTime.body) === J({ link: 'code', email: ivy.email }) && (await none0(ivy)), J([inTime, r]));
  const gus = await S.person('gus@hq.example'), gm = 'm_' + 'g'.repeat(16), until = org.now() + DAY; gus.ah = (await hana.api('POST', H + '/invite/prepare', { email: gus.email })).body.ah; await hana.sync();
  await hana.post('invite', { mid: gm, ah: gus.ah, pages: ['bookings'], exp: until, role: 'guest', until }); await gus.signIn('join'); await gus.join(hana.tid, gm); await hana.sync(); const guest = await hana.admit(gus.req, 'admin');
  are(gus.email); const mailedBefore = forEmail(gus.email), asGuest = await S.trip(gus); await go(DAY + MIN); are(gus.email); await S.arrive(gus); r = await S.finish(gus, gus.h, { send: true });
  ok('…nor is a guest after their last day', guest.status === 200 && mailedBefore === 0 && J(asGuest.body) === J({ link: 'code', email: gus.email }) && (await none0(gus)), J([guest.body, mailedBefore, asGuest, r]));

  const jo = await S.member(hana, 'jo@hq.example'), jo2 = await S.person(jo.email), coded = async () => (await S.row(hana)).filter(x => x.stage === 'code' && x.exp > org.now() && x.sends); are(jo.email); await S.arrive(jo); const c10 = await send(jo), first = await coded();
  are(jo.email, 'another-account'); const took = await S.link(jo2), barred = await S.finish(jo, jo.h); await go(10 * MIN); await setup('unlink', { mid: jo.mid }, hana); r = await S.finish(jo, jo.h); const second = await coded();
  ok('a sign-in refused half-way and taken up again, once the other account is unlinked, has no more time for its code than it had', took.status === 200 && barred.body.error === 'sso-relink' && r.body.link === 'code' && first.length === 1 && second.length === 1 && first[0].exp === second[0].exp, J([took.status, barred, r, first, second]));
  await go(5 * MIN + 1e3); r = await S.finish(jo, jo.h, { code: c10 }); ok('…15 minutes in all', r.status === 410 && r.body.error === 'expired', J(r));

  const kay = await S.member(hana, 'kay@hq.example'); are(kay.email); await S.arrive(kay); const count = async () => { const p = await org.peek({ team: hana.tid }), row = p.ssoback.filter(x => x.stage === 'code' && x.exp > org.now()); return J([(p.ssoMails.by || {})[kay.ah] || 0, p.ssoMails.n, row.map(x => x.sends)]); };
  const c11 = await send(kay), had = await count(); await org.set({ vars: { ORG_EMAILS_PER_DAY: '0' }, limits: { ssoCodesTeamDay: 500 } }); r = []; for (let i = 0; i < 4; i++) r.push(await S.finish(kay, kay.h, { send: true }));
  const has = await count(); await org.set({ vars: { ORG_EMAILS_PER_DAY: '30000' }, limits: { ssoCodesTeamDay: null } }); const c12 = await send(kay);
  ok('when the day\'s emailed codes are used up a person is told so, and none of their own is taken for a code that was not sent', /^\d{6}$/.test(c11) && r.every(a => a.body.error === 'mail-cap' && a.body.why === 'day' && a.body.retry > 0) && has === had && /^\d{6}$/.test(c12), J([r, had, has, c12]));

  // One team, many addresses: with the day's emails as they are set to begin with, codes have 10 and one team's first links 5.
  const crowd = []; for (const n of ['lee', 'mo', 'nia', 'oz']) { const p = await S.person(n + '@hq.example'); await hana.invite(p.email, ['bookings']); crowd.push(p); }
  await go(DAY - org.now() % DAY + DAY / 2); await org.settle(); await org.set({ vars: { ORG_EMAILS_PER_DAY: '30' }, limits: { codesUnpaidShare: 10 } }); r = [];
  for (const p of crowd) { are(p.email); await S.arrive(p); for (let i = 0; i < 3; i++) r.push(await S.finish(p, p.h, { send: true })); }
  const t0 = Date.now(); await org.fetch('/org/auth/start', { method: 'POST', ip: zed.ip, body: { email: zed.email, purpose: 'join', terms: org.K.proto.ORG_TERMS_VERSION } }); const theirsToo = await org.codeFor(zed.email, { after: t0 }), spent = (await org.peek({ team: hana.tid })).ssoMails; await org.set({ vars: { ORG_EMAILS_PER_DAY: '30000' }, limits: { codesUnpaidShare: 1 } });
  ok('one team\'s first links take at most half of the day\'s emailed codes, however many people it has invited, and are then told to come back tomorrow', J(errs(r)) === J([...Array(5).fill('sent'), ...Array(7).fill('mail-cap')]) && r.slice(5).some(a => a.body.why === 'day' && a.body.retry > 0) && spent.n === 5, J([r.map(a => a.body), spent]));
  ok('…so another team\'s member still gets a code to sign in', /^\d{6}$/.test(theirsToo || ''), J(theirsToo));

  const logs = JSON.stringify(org.logs), codes = [c1, c4, c8, c9, c10, c11, c12];
  ok('no code, account or address of these is in the logs or the team\'s records in the clear', codes.every(c => /^\d{6}$/.test(c) && !new RegExp('(?<!\\d)' + c + '(?!\\d)').test(logs)) && !/@(acme|hq)\.example|somebody-else|another-account|sub-/.test(logs + JSON.stringify([await org.peek({ team: ada.tid }), await org.peek({ team: hana.tid })])), logs.slice(0, 600));
}
