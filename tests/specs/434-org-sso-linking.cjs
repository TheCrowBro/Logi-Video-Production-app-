// Vdex for Organisations, signing in with one's company (B6, B2), through the real routes of the real Worker in workerd:
// the limits of a company sign-in's token. It is good for one team, and is held to it twice: by the Worker, at every
// route, before any handler, and by the team's own object, before any operation; it is told of no other team; a renewal
// keeps what it is and never makes it more; the address's own object lets it in only where the address may be; it never
// stands for the primary admin on a new device or in a recovery; a device that asks with one is let in by an admin alone; and the link of a company account goes with the person.
// Then the three open routes as a browser and a device meet them, and the first link's code in an email.
const path = require('path'), fs = require('fs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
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
    const forA = await company(cat, ada.tid), zReq = await cat.request(zed.tid, i2.mid);
    r = [await as(cat, forA, () => cat.api('POST', '/join', { tid: zed.tid, mid: i2.mid, req: zReq })), await as(cat, forA, () => cat.api('GET', '/join?tid=' + zed.tid))];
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
    ok('a callback nobody started is answered with a plain page, not JSON, that says to go back to Vdex; it is not kept and gives nothing back of what was sent', page.status === 400 && /text\/html/.test(page.headers.get('content-type')) && /Sign-in not finished/.test(html) && /Go back to Vdex and try again/.test(html) && !html.includes('SECRETCODE') && /no-store/.test(page.headers.get('cache-control') || ''), J([page.status, html]));
    const post = await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { method: 'POST', raw: true, body: {}, ip: '10.9.0.1' });
    await org.set({ limits: { ssoPerMinute: 2 } }); const many = []; for (let i = 0; i < 3; i++) many.push(await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true, ip: '10.9.0.2' }));
    const other = await org.fetch('/org/sso/finish', { method: 'POST', body: {}, ip: '10.9.0.3' }), elsewhere = await org.fetch('/org/auth/start', { method: 'POST', ip: '10.9.0.2', body: { email: 'new@acme.example', purpose: 'join', terms: proto.ORG_TERMS_VERSION } });
    await org.set({ limits: { ssoPerMinute: null } });
    const isPage = a => /^<!doctype html>/i.test(a.body.toString().trim());
    ok('…so is any other refusal there: another method, and too many from one requester, counted apart from the emailed codes', post.status === 405 && isPage(post) && J(many.map(a => a.status)) === J([400, 400, 429]) && many.every(isPage) && other.status === 503 && elsewhere.status === 200, J([post.status, many.map(a => a.status), other.status, elsewhere.status]));
    await org.set({ limits: { openPerDay: 2 } }); const bad = i => org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true, ip: '10.9.0.' + i }), start = i => org.fetch('/org/auth/start', { method: 'POST', ip: '10.9.0.' + i, body: { email: 'new2@acme.example', purpose: 'join', terms: proto.ORG_TERMS_VERSION } });
    const made = [await bad(4), await bad(4)], after = await start(4), another = await start(5); await org.set({ limits: { openPerDay: ROOMY.openPerDay } });
    ok('…and one that does not check is counted with every other open request as well: made-up ones soon stop that requester', made.every(a => a.status === 400) && after.status === 429 && after.body.error === 'busy' && another.status === 200, J([made.map(a => a.status), after, another.status]));
    await org.set({ vars: { ORG: 'closed' } }); const closed = await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true }); await org.set({ vars: { ORG: 'off' } }); const off = await org.fetch('/org/sso/callback/' + 'a'.repeat(32), { raw: true }); await org.set({ vars: { ORG: 'on' } });
    ok('…and closed; with organisations off it is dark like every other address', isPage(closed) && closed.status === 503 && off.status === 503 && JSON.parse(off.body.toString()).error === 'not-ready', J([closed.status, off.status]));
    ok('nothing of a callback\'s query is in the logs', !J(org.logs).includes('SECRETCODE'));

    /* --------------------------------------------------- the emails --------------------------------------------------- */
    const M = await import(path.join(ROOT, 'cloudflare/org/mail.mjs')), link = M.codeMail('123456', 'link'), usual = M.codeMail('123456', 'join');
    ok('the first link\'s code is an email of its own, that says what the code does and never to give it away', link.subject === 'Your Vdex code: 123456' && /to link your company account to your place in the team\. It works for 15 minutes\. If you did not just sign in to Vdex with your company, do not give this code to anyone, and tell your admin\./.test(link.text) && usual.subject === '123456 is your Vdex code', J(link));
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();
