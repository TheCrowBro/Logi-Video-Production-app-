// Vdex for Organisations, "company sign-in only" (B6), through the real routes of the real Worker in workerd, with a
// stand-in for the company's provider: once an admin's device has signed it, staff at the team's proven domains are let in
// by a company sign-in alone. Held at every door of the team, for requests, sockets and devices still waiting; the primary
// admin, freelancers, guests and people at other domains keep emailed codes; a change of role, of the primary admin, of a
// domain, of the setup or of Enterprise holds from the next request, and the signed value itself is never touched.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, ssoTeam } = require(path.join(REPO, 'tests/org-harness.cjs')), { ROOMY, VARS } = require(path.join(REPO, 'tests/org-sso-flow.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 1200), DAY = 86400e3;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: { ...ROOMY, ssoAskMs: 0, invitePerTeamDay: 100 } }); let r;
    const { proto, log, keys } = org.K, READS = proto.ADMINS_READS, { TABLE } = await import(path.join(ROOT, 'cloudflare/org/router.mjs'));
    const T = await ssoTeam(org, { domain: 'acme.example' }), { ada, S } = T, P = '/t/' + T.tid, sync = p => p.api('GET', P + '/sync?since=');
    const no = a => a.status === 401 && a.body.error === 'unauthorised' && a.body.why === 'sso', said = a => (a.status === 200 ? 'in' : [a.status, a.body.error, a.body.why].join(' '));
    const as = async (p, token, fn) => { const was = p.token; p.token = token; try { return await fn(); } finally { p.token = was; } };
    const token = async payload => (await org.fetch('/_test/token', { method: 'POST', body: { payload } })).body.token;
    const byCode = async (email, o) => { const p = await S.person(email, o); await p.signIn('join'); p.code = p.token; return p; };

    /* ------------------------------------------------- before the switch ------------------------------------------------- */
    // Everybody in the team signed in with an emailed code.
    const bea = await T.member('bea@acme.example'), dan = await T.member('dan@other.example'), sue = await T.member('sue@sub.acme.example'), cal = await T.member('cal@acme.example'), kim = await T.member('kim@acme.example');
    const roled = async (email, more, pages) => { const p = await S.person(email), prep = await ada.api('POST', P + '/invite/prepare', { email, role: more.role }), mid = 'm_' + keys.b64u.enc(crypto.getRandomValues(new Uint8Array(12))); const inv = await ada.post('invite', { mid, ah: prep.body.ah, pages, exp: org.now() + 9 * DAY, ...more }); await p.signIn('join'); const j = await p.join(T.tid, mid); await ada.sync(); const a = await ada.admit(p.req, 'admin'); if (a.status !== 200) throw new Error('not let in ' + J([inv.body, j.body, a.body])); await p.joined(); await p.sync(); return p; };
    const fred = await roled('fred@acme.example', { role: 'freelancer' }, []), gina = await roled('gina@acme.example', { role: 'guest', until: org.now() + 5 * DAY }, ['bookings']);
    const admins = async (by, mid, body) => {
      await by.sync(); const e = await by.entry('admins', { mid, ...body }), next = await log.reduce(by.state, e), m = by.state.members[mid], had = proto.scopesFor(m.role, m.pages, m.chat), list = [];
      if (body.admin) for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did });
      const res = await by.api('POST', '/t/' + by.tid + '/log', { prev: by.state.head, entries: [e], wraps: await by.wraps(list, next) }); if (res.status === 200) await by.take([e]); return res;
    };
    r = await admins(ada, cal.mid, { admin: true }); if (r.status !== 200) throw new Error('no second admin ' + J(r.body));
    // Devices half-way in: one that waits for an admin, one admitted that has not looked yet, one not asked yet; and one with a join link.
    const waits = await byCode('bea@acme.example'), late = await byCode('bea@acme.example'), let_in = await byCode('bea@acme.example');
    await waits.join(T.tid, bea.mid); await let_in.join(T.tid, bea.mid); await ada.sync(); r = await ada.admit(let_in.req, 'admin'); if (r.status !== 200) throw new Error('not let in ' + J(r.body));
    const inv = await ada.invite('ivy@acme.example', ['bookings'], { link: true }), inv2 = await ada.invite('oz@other.example', ['bookings'], { link: true }), ivy = await byCode('ivy@acme.example'), oz = await byCode('oz@other.example');
    const file = await ada.upload('g', Buffer.from('a film')), hers = await bea.upload('g', Buffer.from('another'), { stopAfter: 0, done: false });
    const pass = await bea.ticket(), open = { kim: await kim.live(), bea: await bea.live(), ada: await ada.live(), dan: await dan.live(), fred: await fred.live(), gina: await gina.live() };
    const fill = { t: T.tid, mid: bea.mid, fid: file.fid, i: 0, room: 'g', cid: 'c'.repeat(proto.CLINK.id) };
    // The doors, one by one: → what each says to the sign-in a person holds.
    const entry = async (p, i) => { p.tid = T.tid; if (!p.pack) { p.pack = (await p.api('GET', P + '/pack/' + i.mid)).body; await p.take(p.pack.log); p.linkDev = await keys.openLink(keys.readLink(new URL(i.link.url).hash).secret, p.pack.pack, p.state.members[i.mid].link, i.mid); } };
    const doors = p => ({
      'a pull': () => sync(p), 'a push': () => p.api('POST', P + '/push', { items: [] }), 'a socket\'s ticket': () => p.api('POST', P + '/live-ticket'), 'the log': () => p.api('GET', P + '/log'), 'a file\'s chunk': () => p.api('GET', P + '/files/' + file.fid + '/0', undefined, { raw: false }),
      'a chunk sent': () => p.api('PUT', P + '/files/' + hers.fid + '/0', hers.chunks[0], { headers: { 'Content-Type': 'application/octet-stream' } }), 'billing': () => p.api('GET', P + '/billing'), 'the policy': () => p.api('GET', P + '/policy'), 'everything there is': () => p.api('GET', P + '/export'),
    });
    const ask = async p => { const out = {}; for (const [k, f] of Object.entries(doors(p))) out[k] = said(await f()); return out; }, all = o => [...new Set(Object.values(o))];
    const before = [await ask(bea), said(await waits.api('GET', '/join')), said(await ivy.api('GET', P + '/pack/' + inv.mid))];
    ok('before it is on, an emailed code opens every door', !Object.values(before[0]).some(v => /^40[13]/.test(v)) && before[1] === 'in' && before[2] === 'in', J(before));
    await entry(ivy, inv); await entry(oz, inv2);

    /* --------------------------------------------------- the switch --------------------------------------------------- */
    await T.only(); const stored = J((await org.fetch('/_test/policy?team=' + T.tid, { method: 'POST', body: {} })).body.stored);
    r = (await ada.api('GET', P + '/policy')).body;
    ok('on: it holds, with what the admin\'s device signed beside it', J(r.effective) === J({ session: 30, ssoOnly: true }) && r.policy.ssoOnly === true, J(r));
    const shut = [await open.kim.wait('bye'), await open.bea.wait('bye')];
    ok('the open sockets of the people it covers are closed as it is turned on, and told why', shut.every(b => b && b.code === 'closed' && b.why === 'sso'), J(shut));
    const after = await ask(bea);
    ok('a member\'s emailed code from before it is refused at every door, and told why', J(all(after)) === J(['401 unauthorised sso']), J(after));
    // …and not only at the ones thought of above: whatever route a team has.
    const other = [], known = { 'GET recovery': '403 forbidden ', 'GET pack': '403 forbidden ' }; let asked = 0; // (these two are the primary admin's and an invited address's)
    for (const [name, route] of Object.entries(TABLE)) for (const method of route.needs === 'team' ? route.methods : []) { const a = said(await org.fetch(proto.route(name, fill), { method, token: bea.token, ip: bea.ip, headers: { 'X-Org-Reads': String(READS), ...(method === 'PUT' ? { 'Content-Type': 'application/octet-stream' } : {}) }, ...(method === 'GET' ? {} : { body: method === 'PUT' ? new Uint8Array(32) : {} }) })); asked++; if (a !== '401 unauthorised sso' && a !== known[method + ' ' + name]) other.push(method + ' ' + name + ' ' + a); }
    ok('…at every route a team has', other.length === 0 && asked >= 45, J([asked, other]));

    r = { waiting: await waits.api('GET', '/join'), 'let in': await let_in.api('GET', '/join'), asking: await late.join(T.tid, bea.mid), 'asking again': await waits.join(T.tid, bea.mid), 'a link\'s package': await ivy.api('GET', P + '/pack/' + inv.mid) };
    ok('so is a device that waits, one just let in, one that asks to join and one that opens a join link', Object.values(r).every(no) && !r['let in'].body.wraps && !r['a link\'s package'].body.pack, J(r));
    const admitBy = async (p, i) => { const e = await p.entry('admit', { mid: i.mid, device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh }, via: 'link', proof: await log.linkProof(p.linkDev, { tid: T.tid, mid: i.mid, did: p.did, prev: p.state.head }) }); return p.api('POST', P + '/log', { prev: p.state.head, entries: [e] }); };
    // (both packages were read before the switch, at the same head: the admission itself is what is asked)
    r = await admitBy(ivy, inv); ok('…and the entry by which a join link lets its own device in, for an address that is covered', no(r), J(r));
    r = await admitBy(oz, inv2); ok('…while an invited person at another domain is let in by theirs', r.status === 200, J(r));

    /* ---------------------------------------------------- the sockets ---------------------------------------------------- */
    const byes = Object.fromEntries(Object.entries(open).map(([k, s]) => [k, s.frames.filter(f => f.t === 'bye').map(f => f.code + ' ' + f.why)]));
    ok('the sockets of everybody it does not cover stay open', J(byes) === J({ kim: ['closed sso'], bea: ['closed sso'], ada: [], dan: [], fred: [], gina: [] }), J(byes));
    const again = org.socket(T.tid, pass, { ip: bea.ip }); ok('…and a ticket given before opens none', (await again.opened) === false);

    /* ---------------------------------------------------- whom it covers ---------------------------------------------------- */
    r = {}; for (const [k, p] of Object.entries({ ada, dan, sue, fred, gina, cal })) r[k] = said(await sync(p));
    ok('the primary admin, a freelancer, a guest, a person at another domain and one at a name under the domain keep emailed codes; a second admin does not', J(r) === J({ ada: 'in', dan: 'in', sue: 'in', fred: 'in', gina: 'in', cal: '401 unauthorised sso' }), J(r));
    const old = async p => { const { dom, ...rest } = await S.payload(p.token); void dom; return as(p, await token(rest), () => sync(p)); };
    r = [await old(dan), await old(ada), await old(fred)]; ok('a member\'s sign-in from before it said its domain counts as covered; nobody else\'s does', no(r[0]) && r[1].status === 200 && r[2].status === 200, J(r.map(said)));
    const trusted = await as(bea, await token({ ...(await S.payload(bea.token)), via: 'trusted' }), () => sync(bea)); ok('…and there is no other way in than a company\'s', no(trusted), J(trusted));

    /* ----------------------------------------------- the company's sign-in ----------------------------------------------- */
    r = await T.signIn(bea); const now = await ask(bea);
    ok('signed in with the company, the same device has every door open again', r.status === 200 && !Object.values(now).some(v => /^40[13]/.test(v)), J([r.status, now]));
    await ada.sync(); await ada.rotate('team'); const live = await bea.live(), hello = await live.wait('hello'); const spoke = await ada.say('g', 'hello'), got = await live.wait('msg');
    ok('…and its socket stays open', !!hello && !!got && !live.frames.some(f => f.t === 'bye'), J([spoke, live.frames])); live.close();
    r = await T.signIn(waits); const w = await waits.api('GET', '/join'); r = [r.status, w.body.state]; ok('…a device that waits signs in with the company and is where it was', J(r) === J([200, 'strict']), J([r, w]));
    r = await T.signIn(cal); const c = await cal.api('GET', P + '/sso'); ok('…the second admin too, with everything an admin has', r.status === 200 && c.status === 200, J([r.status, c]));

    /* ----------------------------------------------------- roles change ----------------------------------------------------- */
    // Another role holds from the next request, also for a sign-in and a socket made before.
    await fred.signIn('join'); const sock = await fred.live(); await sock.wait('hello');
    await ada.sync(); const role = await ada.post('pages', { mid: fred.mid, pages: [], role: 'member' }), bye = await sock.wait('bye'); r = await sync(fred);
    ok('a freelancer made a member is covered from the next request, and their open socket is closed', role.status === 200 && no(r) && bye && bye.why === 'sso', J([role, r, bye])); sock.close();
    // The primary admin steps down to a member, for the second admin.
    await ada.sync(); await cal.sync(); const down = await ada.entry('admins', { mid: ada.mid, admin: false, pages: ['bookings'], heir: cal.mid }), left = await ada.api('POST', P + '/handover', { entry: down });
    const paper = await keys.newRecovery(), half = await log.reduce(cal.state, down), rec = await log.append(half, cal.dev, 'recovery', { ...paper.pub, kc: paper.kc }, org.now() + 2), whole = await log.reduce(half, rec), list = [];
    for (const s of Object.keys(whole.scopes)) for (let e = 1; e <= whole.scopes[s].e; e++) list.push({ s, e, to: 'recovery' });
    const swap = await cal.api('POST', P + '/log', { prev: cal.state.head, entries: [down, rec], bundle: paper.bundle, wraps: await cal.wraps(list, whole) }); if (swap.status === 200) await cal.take([down, rec]);
    r = [said(await sync(ada))]; await cal.signIn('join'); r.push(said(await sync(cal)));
    ok('the primary admin who steps down is covered from the next request, and the new one keeps emailed codes', swap.status === 200 && J(r) === J(['401 unauthorised sso', 'in']), J([left, swap, r]));

    /* ----------------------------------------------------- when it pauses ----------------------------------------------------- */
    const policy = async () => (await cal.api('GET', P + '/policy')).body.effective, both = async () => [await policy(), said(await sync(kim))];
    ok('(a member with an emailed code is out)', J(await both()) === J([{ session: 30, ssoOnly: true }, '401 unauthorised sso']), J(await both()));
    const paused = why => J([{ session: 30, ssoOnly: false, paused: why }, 'in']), on = J([{ session: 30, ssoOnly: true }, '401 unauthorised sso']), seen = [];
    await org.hooks({ ent: false }); seen.push(J(await both()) === paused('enterprise')); await org.hooks({ ent: true }); seen.push(J(await both()) === on);
    const setup = (await org.peek({ team: T.tid })).sso; await S.test('sso', { tid: T.tid, clear: true }); seen.push(J(await both()) === paused('setup'));
    await S.unprove(cal, 'acme.example'); await S.turnOn(cal, 'okta', { idp: T.idp }); seen.push(J(await both()) === paused('domain'));
    await S.prove(cal, 'acme.example'); seen.push(J(await both()) === on);
    // A socket opened while it was paused, once it holds again with no word to anybody.
    await org.hooks({ ent: false }); await fred.signIn('join'); const one = await kim.live(), two = await fred.live(), three = await dan.live(); for (const x of [one, two, three]) await x.wait('hello'); await org.hooks({ ent: true });
    one.send({ t: 'mark', room: 'g', seq: 0 }); const marked = await one.wait('bye'); await org.fetch('/_test/bill?team=' + T.tid, { method: 'POST', body: { frames: true } }); const billed = await two.wait('bye'), told = await three.wait('bill');
    ok('an open socket of a person it covers from then on is closed, and told why, as soon as it says something or a word on billing goes out, which it is not sent', marked && marked.why === 'sso' && billed && billed.why === 'sso' && !two.frames.some(f => f.t === 'bill') && !!told, J([marked, billed, two.frames])); for (const x of [one, two, three]) x.close();
    ok('without Enterprise, a live setup or a proven domain it is paused, says which, and emailed codes work; with it back it holds again', !!setup && seen.every(Boolean), J(seen));
    await S.prove(cal, 'new.example'); await S.unprove(cal, 'acme.example'); r = await both();
    ok('…with another domain proven in place of the first, it covers the people there and nobody at the first', J(r) === J([{ session: 30, ssoOnly: true }, 'in']), J(r));
    r = J((await org.fetch('/_test/policy?team=' + T.tid, { method: 'POST', body: {} })).body.stored);
    ok('…and what the admin signed is as it was, to the letter', r === stored, J([r, stored])); for (const s of Object.values(open)) s.close();

    /* ------------------------------------------------ turning it on and off ------------------------------------------------ */
    await turning(org, S, { admins });
    await aged(org, S);
    await oneDomain(org, S);
    await codes(org, S);
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();

// What turning it on asks for, what it is one value with, and that turning it off asks for nothing.
async function turning(org, S, { admins }) {
  const { proto, keys } = org.K, T = await ssoTeam(org, { domain: 'turn.example' }), { ada } = T, P = '/t/' + T.tid, MIN = 60e3; let r;
  const go = async ms => { await org.flush(); await org.skew(org.now() - Date.now() + ms); }, err = (a, code, why) => a.body.error === code && a.body.why === why;
  const set = async (p, policy, { at = org.now(), signs = policy, ...more } = {}, t = p.tid) => p.api('POST', '/t/' + t + '/policy', { policy, at, sig: await p.dev.sign('policy', { t, policy: signs, at }), ...more }), on = { session: 30, ssoOnly: true };
  const get = async (p = ada) => (await p.api('GET', '/t/' + p.tid + '/policy')).body, back = async U => { const v = (await U.ada.api('GET', '/t/' + U.tid + '/sso')).body.next.v, a = await U.act('on', { v }); if (a.status !== 200) throw new Error('not on again ' + J(a.body)); };
  const cal = await T.member('cal@turn.example'); r = await admins(ada, cal.mid, { admin: true }); if (r.status !== 200) throw new Error('no second admin ' + J(r.body)); await cal.sync();

  await org.hooks({ ent: false }); r = [await set(ada, on)]; await org.hooks({ ent: true });
  await T.act('off'); r.push(await set(ada, on)); await back(T); await S.unprove(ada, T.domain); r.push(await set(ada, on)); await S.prove(ada, T.domain);
  ok('it is not turned on without Enterprise (`enterprise`), a live setup (`sso-only`, why `setup`) or a proven domain (why `domain`)', r[0].status === 402 && r[0].body.error === 'enterprise' && err(r[1], 'sso-only', 'setup') && err(r[2], 'sso-only', 'domain') && r[1].status === 403 && (await get()).policy === null, J(r));
  r = [await set(cal, on)]; await go(61 * MIN); r.push(await set(ada, on));
  ok('…nor by an admin on whose device company sign-in has not worked, whoever else has tried it, or did over an hour ago (why `signin`)', r.every(a => a.status === 403 && err(a, 'sso-only', 'signin')), J(r));
  T.as('jo@turn.example', { authTime: org.now() - 5 * 3600e3 }); T.idp.hostile = { error: 'access_denied' }; const bad = await S.back(ada, (await ada.api('POST', P + '/sso', await tryIt(ada, org))).body.url); T.idp.hostile = {}; r = [await set(ada, on)];
  ok('…a test that did not work is none', bad.why === 'denied' && err(r[0], 'sso-only', 'signin'), J([bad.to, r]));
  // Another setup beside the live one, tested: it says nothing of the live one.
  await T.act('draft', { provider: 'okta' }); r = await T.act('save', { issuer: T.idp.issuer, clientId: T.idp.clientId, secret: T.idp.secret }); await T.test(); const beside = await set(ada, on); await T.act('discard');
  ok('…nor is one of another setup than the live one', r.status === 200 && r.body.next.testedAt === undefined && err(beside, 'sso-only', 'signin'), J([r, beside]));
  const G = await ssoTeam(org, { provider: 'google', domain: 'gone.example' }), was = (await org.peek({ team: G.tid })).sso; await S.prove(G.ada, 'gtwo.example'); await G.act('draft', { provider: 'google' }); r = await G.act('save', { hd: 'gtwo.example' }); G.idp.hd = 'gtwo.example'; G.as('ada@gtwo.example'); await G.test(); const next = (await org.peek({ team: G.tid })).ssoNext, two = await set(G.ada, on);
  ok('…also where both have one redirect address, as Google\'s always do', r.status === 200 && next.cfg === was.cfg && next.testedAt > 0 && err(two, 'sso-only', 'signin'), J([r, next, two]));

  // It works: a test signed in as somebody else at the domain, who last signed in there hours ago.
  T.as('jo@turn.example', { authTime: org.now() - 5 * 3600e3 }); await T.test(); const kim = await T.member('kim@turn.example'), sock = await kim.live(); await sock.wait('hello');
  // It worked a minute ago, but since then the provider refuses Vdex: a member's sign-in has told the server so.
  const secret = T.idp.secret, fails = async () => { T.idp.secret = 'changed'; T.as(kim.email); const a = await S.arrive(kim); T.idp.secret = secret; return a.why; }, seen = async () => (await ada.api('GET', P + '/sso')).body;
  r = [await fails(), (await seen()).fail.why, await set(ada, on)]; T.as('jo@turn.example'); await T.test(); r.push((await seen()).fail, (await seen()).test.why);
  ok('…nor once the live setup has stopped working after a test that worked; a new test puts that right', r[0] === 'client-refused' && r[1] === 'client-refused' && err(r[2], 'sso-only', 'signin') && r[3] === null && r[4] === undefined, J(r));
  r = [await fails(), await T.act('off')]; const off = await seen(); r.push(await T.act('on', { v: off.next.v })); T.as('jo@turn.example', { authTime: org.now() - 5 * 3600e3 }); await T.test(); await back(T);
  ok('…and turning a setup that has stopped working off and on again does not get past that: it is to be tested first', r[1].status === 200 && off.next.testedAt === undefined && off.test === null && err(r[2], 'bad-request', 'test'), J([r, off]));
  r = [await set(kim, on), await set(ada, { ...on, more: 1 }), await set(ada, { session: 30, ssoOnly: 'yes' }), await set(ada, on, { was: 'x' }), await set(ada, on, { signs: { session: 30 } }), await set(ada, on, { at: org.now() - 11 * MIN }), await set(ada, on, { was: 7 })];
  ok('only an admin turns it on, with a value that is whole and signed as it is, now, and made from the one that stands', r[0].status === 403 && r.slice(1, 4).every(a => a.status === 400) && r[4].body.error === 'forbidden' && r[5].body.error === 'clock' && r[6].status === 409 && r[6].body.error === 'conflict' && (await get()).policy === null, J(r));
  r = await set(ada, on, { was: null }); const bye = await sock.wait('bye'), at0 = r.body.policy && r.body.policy.at;
  ok('after a test as somebody else at the domain, who signed in there hours ago, it is turned on, and a member\'s open socket is closed at once', r.status === 200 && J(r.body.effective) === J(on) && r.body.policy.by === ada.did && bye && bye.why === 'sso', J([r, bye]));

  /* ------------------------------------------------- one value ------------------------------------------------- */
  r = [await set(ada, { session: 7 }), await set(ada, { session: 7, ssoOnly: true }, { was: at0 - 1 }), await set(ada, { session: 7, ssoOnly: true }, { at: at0 })];
  ok('a value that leaves the switch out, as an older Vdex sends, is refused while it is on (`proto`, why `policy`); so is one made from a value that is no longer the last (`conflict`), and one as old as it (`replay`)', err(r[0], 'proto', 'policy') && r[1].body.error === 'conflict' && r[2].body.error === 'replay' && (await get()).policy.at === at0, J(r));
  await go(2 * 3600e3); r = await set(ada, { session: 7, ssoOnly: true }, { was: at0 }); const seven = r.body.policy;
  ok('the length is changed with the switch as it was, and needs no new test', r.status === 200 && J(r.body.effective) === J({ session: 7, ssoOnly: true }), J(r));
  r = [await T.act('off'), await T.act('clear')]; await org.hooks({ ent: false }); r.push(await T.act('off'), await T.act('clear')); const still = await get(); await org.hooks({ ent: true });
  ok('while it is on, also paused, the setup is neither turned off nor removed (`sso-only`, why `on`)', r.every(a => a.status === 403 && err(a, 'sso-only', 'on')) && still.effective.paused === 'enterprise' && !!(await org.peek({ team: T.tid })).sso, J(r));
  // Two admins at one moment, each from the same value.
  await T.signIn(cal); const t = org.now(); r = await Promise.all([set(ada, { session: 30, ssoOnly: true }, { was: seven.at, at: t }), set(cal, { session: 1, ssoOnly: true }, { was: seven.at, at: t + 1 })]); const kept = await get();
  ok('two admins at one moment: one is taken, and the other told to look again', J(r.map(a => a.body.error || a.status).sort()) === J([200, 'conflict']) && kept.session === (r[0].status === 200 ? 30 : 1), J([r, kept]));

  /* --------------------------------------------------- off --------------------------------------------------- */
  await ada.signIn('join'); T.idp.secret = 'changed'; r = await set(ada, { session: 30, ssoOnly: false }, { act: keys.b64u.enc(await keys.boxSeal({ magic: proto.ACT.magic, n: 1, to: (await keys.newActKey()).pub, info: proto.ACT.info, aad: 'a', plain: new Uint8Array(proto.padSizes(proto.LIMITS.activitySealed)[0] - 101).fill(32) })) }); await kim.signIn('join'); const inNow = await kim.api('GET', P + '/sync?since='), log = (await ada.api('GET', P + '/activity')).body.entries[0];
  ok('with the company\'s sign-in broken, the primary admin signs in with an emailed code and turns it off; everybody\'s emailed code works again, and it is in the activity log', r.status === 200 && r.body.policy.ssoOnly === false && J(r.body.effective) === J({ session: 30 }) && inNow.status === 200 && !!log.ct && log.by === ada.did, J([r, log, inNow.status]));
  r = [await set(cal, on), await set(cal, { session: 30, ssoOnly: false })]; await go(61 * MIN); const stale = await set(cal, on);
  // The same admin's other device signs in with the company, where they last signed in five days ago.
  const cal2 = await S.person(cal.email); await cal2.signIn('join'); await cal2.join(T.tid, cal.mid); await ada.sync(); const let_in = await ada.admit(cal2.req, 'admin'); if (let_in.status !== 200) throw new Error('not let in ' + J(let_in.body)); await cal2.joined(); await cal2.sync();
  T.idp.secret = secret; T.as(cal.email, { authTime: org.now() - 5 * DAY }); const two2 = await T.signIn(cal2), there = [two2, await set(cal, on), await set(cal2, { session: 1, ssoOnly: true })];
  T.idp.secret = 'changed'; const lost = await S.back(ada, (await ada.api('POST', P + '/sso', await tryIt(ada, org))).body.url); T.idp.secret = secret; there.push(await set(cal2, on)); await T.signIn(cal2); there.push(await set(cal2, on), await set(cal2, { session: 30, ssoOnly: false }));
  ok('it counts on the device it worked on: not on the same admin\'s other one, whose own was over an hour ago', two2.status === 200 && err(there[1], 'sso-only', 'signin') && there[4].status === 200 && there[5].status === 200, J(there));
  ok('…nor with a shorter length in the same value, by which that sign-in would be over', err(there[2], 'sso-only', 'signin'), J(there[2]));
  ok('…nor after another admin\'s test since then has found the provider refusing Vdex, until it works again', lost.why === 'client-refused' && err(there[3], 'sso-only', 'signin'), J([lost.to, there[3]]));
  r.push(await set(ada, { session: 7 }), await T.act('off'));
  ok('an admin who signed in with the company this last hour turns it on, with no test, and an hour later does not; off again, an older Vdex sets the length as ever, and the setup is turned off', r.every(a => a.status === 200) && err(stale, 'sso-only', 'signin') && J(r[2].body.effective) === J({ session: 7 }) && r[3].body.live === null, J([r, stale]));
}
// A test is worth what a sign-in with the same answer would be: a provider that answers with an old one lets nobody in.
async function aged(org, S) {
  const T = await ssoTeam(org, { days: 1, domain: 'aged.example' }), { ada } = T, P = '/t/' + T.tid; let r;
  const on = async session => ada.api('POST', P + '/policy', await T.policy({ session, ssoOnly: true })), off = async session => ada.api('POST', P + '/policy', await T.policy({ session })), refused = a => a.status === 403 && a.body.error === 'sso-only' && a.body.why === 'signin', set = async a => { if (a.status !== 200) throw new Error('not set ' + J(a.body)); };
  const test = async (more = {}) => { T.as('jo@aged.example', { authTime: org.now() - 5 * DAY, ...more }); const b = await S.back(ada, (await ada.api('POST', P + '/sso', await tryIt(ada, org))).body.url); return [b.test === true, b.why, (await ada.api('GET', P + '/sso')).body.test.why]; };
  const bea = await T.member('bea@aged.example'); T.idp.hostile = { ignoresMaxAge: true }; T.as(bea.email, { authTime: org.now() - 5 * DAY }); const real = await S.trip(bea), old = await test(); r = await on(1);
  ok('a test answered with a sign-in from five days ago, in a team of one day, has not worked (`auth-time-old`), as a real sign-in with it does not, and turns nothing on', J(real.body) === J({ again: true }) && J(old) === J([false, 'auth-time-old', 'auth-time-old']) && refused(r), J([real, old, r]));
  const own = await test({ claims: { vdex_session_days: 14 } }); r = [await on(1)]; r.push(await ada.api('POST', P + '/policy', await T.policy({ session: 1, ssoOnly: false })));
  ok('…with a length of the company\'s own that it is within, it has', J(own) === J([true, undefined, undefined]) && r.every(a => a.status === 200), J([own, r]));
  await set(await off(30)); const month = await test(); r = [await on(1), await on(30)];
  ok('…and one that worked in a team of 30 days does not turn it on together with a length of one day, only with one it is within', J(month) === J([true, undefined, undefined]) && refused(r[0]) && r[1].status === 200, J([month, r]));
  T.idp.hostile = {};
}
// Google signs in the accounts of the one domain its setup names, so where the team has proven another as well, that one is
// not covered: company sign-in could never let its people in.
async function oneDomain(org, S) {
  const said = a => (a.status === 200 ? 'in' : [a.status, a.body.error, a.body.why].join(' '));
  for (let i = S.idps.length - 1; i >= 0; i--) if (S.idps[i].provider === 'google') S.idps.splice(i, 1); // (another team's stand-in for Google answers at the same address)
  const { proto } = org.K, T = await ssoTeam(org, { provider: 'google', domain: 'gone.brand.example' }), { ada } = T, P = '/t/' + T.tid; let r;
  await S.prove(ada, 'gtwo.brand.example'); const amy = await T.member('amy@gone.brand.example'), bo = await T.member('bo@gtwo.brand.example');
  const inside = async p => said(await p.api('GET', P + '/sync?since=')), policy = async () => (await ada.api('GET', P + '/policy')).body.effective, on = await T.only();
  const start = await S.start(bo), from = org.mail.length; await org.fetch('/org/auth/start', { method: 'POST', ip: bo.ip, body: { email: bo.email, purpose: 'join', terms: proto.ORG_TERMS_VERSION } }); let code = null; for (let i = 0; i < 100 && !code; i++) { code = org.mail.slice(from).find(m => m.to === bo.email); if (!code) await new Promise(done => setTimeout(done, 30)); }
  r = [on.status, await policy(), await inside(amy), await inside(bo), start.body.sso, (await S.start(amy)).body.sso, code && code.subject];
  ok('with Google it covers the people at the domain the setup names, and not those at another the team has proven: they keep emailed codes, and are not sent to a sign-in that refuses them', J(r.slice(0, 6)) === J([200, { session: 30, ssoOnly: true }, '401 unauthorised sso', 'in', false, true]) && /^\d{6} is your Vdex code$/.test(r[6] || ''), J(r));
  await S.unprove(ada, 'gone.brand.example'); r = [await policy(), await inside(amy), await inside(bo)];
  ok('…and without that one domain it is paused, whatever else is proven', J(r) === J([{ session: 30, ssoOnly: false, paused: 'domain' }, 'in', 'in']), J(r));
}
// Emailed codes while it is on: what is sent, to whom, what a code is worth, and what is told to nobody.
async function codes(org, S) {
  const { proto } = org.K, T = await ssoTeam(org, { domain: 'codes.example' }), { ada } = T, P = '/t/' + T.tid, FIXED = 'Sign in to Vdex with your company'; let r;
  const mails = (email, from = 0) => org.mail.slice(from).filter(m => m.to === email), kind = m => (/^\d{6} is your Vdex code$/.test(m.subject) ? 'code' : m.subject), sixth = m => m.subject.slice(0, 6);
  const signs = (email, from) => org.mail.slice(from).filter(m => (!email || m.to === email) && /Vdex code|with your company/.test(m.subject)); // (an invitation's own email comes seconds after it was made)
  const start = (email, purpose, ip) => org.fetch('/org/auth/start', { method: 'POST', ip, body: { email, purpose, terms: proto.ORG_TERMS_VERSION } });
  const asks = async (p, purpose) => { const from = org.mail.length, a = await start(p.email, purpose, p.ip); for (let i = 0; i < 100 && !signs(p.email, from).length; i++) await new Promise(done => setTimeout(done, 30)); return { a, m: signs(p.email, from) }; };
  const verify = async (p, code, purpose) => { const at = org.now(), a = await org.fetch('/org/auth/verify', { method: 'POST', ip: p.ip, body: { email: p.email, code, purpose, at, device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind: p.kind }, proof: await p.dev.sign('auth', { email: p.email, purpose, did: p.did, at }) } }); if (a.status === 200) { p.token = a.body.token; p.ah = a.body.ah; } return a; };
  const bea = await T.member('bea@codes.example'), eli = await T.member('eli@codes.example'), dan = await T.member('dan@far.example'), nobody = await S.person('nobody@codes.example'), held = await asks(bea, 'join'); r = await T.only(); if (r.status !== 200) throw new Error('not on ' + J(r.body));

  /* ------------------------------------------------ in place of the code ------------------------------------------------ */
  const wrong = String((Number(sixth(held.m[0])) + 1) % 900000 + 100000); r = [await verify(bea, wrong, 'join'), await verify(bea, sixth(held.m[0]), 'join')];
  ok('a code from before it was turned on: wrong digits are a wrong code, and the right ones are told to use the company (`sso-only`), with no sign-in', held.m.length === 1 && r[0].body.error === 'code' && r[1].status === 403 && r[1].body.error === 'sso-only' && !r[1].body.token && !r[1].body.in, J([held, r]));
  const old = await asks(eli, 'forget'), j = await asks(eli, 'join'), rec = await asks(eli, 'recover'), sent = [...j.m, ...rec.m];
  ok('a covered person who asks to sign in, or to come back, is sent one fixed email that says how, with no code and no way in', J(sent.map(kind)) === J([FIXED, FIXED]) && sent.every(m => !/\d{6}/.test(m.text + m.html) && !/https?:/.test(m.text + m.html) && !/codes\.example/.test(m.text + m.html)) && sent[0].text === sent[1].text && /Choose Sign in with your company/.test(sent[0].text), J(sent));
  r = [await verify(eli, sixth(old.m[0]), 'forget')]; for (let i = 0; i < 5; i++) r.push(await verify(eli, '100000', 'recover'));
  const them = await asks(dan, 'recover'), other = []; await verify(dan, sixth(them.m[0]) === '100000' ? '100001' : '100000', 'recover'); for (let i = 0; i < 5; i++) other.push(await verify(dan, '100001', 'recover'));
  ok('…the code sent before it stops working, and typing at it is answered as at any address: wrong, and after five, too many', J(r.map(a => a.body.error)) === J(['code', 'code', 'code', 'code', 'code', 'tries']) && J(other.map(a => a.body.error)) === J(['code', 'code', 'code', 'code', 'tries']), J([r, other]));
  r = await asks(eli, 'start'); ok('…and also when, already in the team, they ask to start another', J(r.m.map(kind)) === J([FIXED]), J(r));
  r = [await asks(ada, 'join'), await asks(dan, 'join')]; ok('…while the primary admin and a member at another domain are sent a code as ever', r.every(x => J(x.m.map(kind)) === J(['code'])), J(r));
  await org.set({ limits: { codesPerAddressHour: 3 } }); const ann = await S.person('ann@codes.example'), far = await S.person('far@far.example'), n = {}; await ada.sync(); await ada.invite(ann.email); await ada.invite(far.email);
  for (const p of [ann, far]) { const from = org.mail.length; for (let i = 0; i < 5; i++) { await start(p.email, 'join', p.ip); await org.settle(); } await new Promise(done => setTimeout(done, 500)); n[p.email] = signs(p.email, from).map(kind); } await org.set({ limits: { codesPerAddressHour: 100 } });
  ok('it is sent as often as a code would be, and no more; an address invited to such a team is covered as well', J(n) === J({ 'ann@codes.example': [FIXED, FIXED, FIXED], 'far@far.example': ['code', 'code', 'code'] }), J(n));

  /* ------------------------------------------------- told to nobody ------------------------------------------------- */
  await S.test('set', { slow: { op: 'policyFor', ms: 2000 } }); const from = org.mail.length, took = []; for (const p of [bea, dan, nobody]) { const t = Date.now(), a = await start(p.email, 'join', '10.91.0.' + took.length); took.push([Date.now() - t < 1000, a.status, J(a.body)]); }
  const atOnce = signs('', from).length; for (let i = 0; i < 100 && signs('', from).length < 2; i++) await new Promise(done => setTimeout(done, 60)); await S.test('set', { slow: null });
  ok('asking for a code is answered alike, and as quickly, for an address it covers, one it does not and one nobody has, however long the team takes to say', took.every(x => J(x) === J([true, 200, took[0][2]])) && atOnce === 0 && J(signs('', from).map(kind).sort()) === J([FIXED, 'code'].sort()), J([took, atOnce, org.mail.slice(from).map(m => [m.to, m.subject])]));
  await S.test('set', { fail: ['team:policyFor'] }); r = [await asks(bea, 'join')]; r.push(await verify(bea, sixth(r[0].m[0]), 'join')); await S.test('set', { fail: [] }); r.push(await bea.api('GET', P + '/sync?since='));
  ok('a team that cannot be asked stops nobody\'s code; it refuses that sign-in itself', J(r[0].m.map(kind)) === J(['code']) && r[1].status === 200 && r[2].status === 401 && r[2].body.why === 'sso', J(r));

  /* -------------------------------------------------- deleting it -------------------------------------------------- */
  const f = await asks(bea, 'forget'); r = await verify(bea, sixth(f.m[0]), 'forget'); const pl = await S.payload(bea.token), at = org.now();
  const uses = [await bea.api('GET', '/me'), await bea.api('GET', P + '/sync?since='), await bea.api('GET', '/join'), await bea.api('POST', '/teams/check', {})], renew = await org.fetch('/org/auth/refresh', { method: 'POST', ip: bea.ip, body: { token: bea.token, at, sig: await bea.dev.sign('auth', { token: bea.token, at }) } }), del = await bea.api('POST', '/auth/forget', { code: sixth(f.m[0]) });
  ok('to delete their sign-in a covered person is sent a code all the same: that sign-in deletes, and is told `sso-only` anywhere else; it is not renewed', J(f.m.map(kind)) === J(['code']) && r.status === 200 && pl.only === 'forget' && pl.onlyWhy === 'sso' && uses.every(a => a.status === 403 && a.body.error === 'sso-only') && renew.status === 401 && del.body.error === 'in-team', J([r, pl, uses, renew, del]));

  /* ------------------------------------------------- invited, in no team ------------------------------------------------- */
  const uma = await S.team('uma@union.example'), ed = await S.person('ed@codes.example'); await ada.sync(); await ada.invite(ed.email); const alone = await asks(ed, 'join'); await uma.sync(); await uma.invite(ed.email); const both = await asks(ed, 'join'); r = await verify(ed, sixth(both.m[0]), 'join');
  ok('somebody invited by such a team and by another one is sent a code, for the other\'s sake', J(alone.m.map(kind)) === J([FIXED]) && J(both.m.map(kind)) === J(['code']) && r.status === 200 && r.body.invitations.length === 2, J([alone, both, r]));
  const free = async p => { const mid = Object.keys(ada.state.members).find(m => ada.state.members[m].ah === p.ah && ada.state.members[m].state !== 'gone'); await ada.sync(); const a = await ada.post(ada.state.members[mid].state === 'invited' ? 'uninvite' : 'remove', { mid }); if (a.status !== 200) throw new Error('not taken out ' + J(a.body)); }; // (a trial has few places)
  const flo = await S.person('flo@codes.example'); await ada.sync(); flo.ah = (await ada.invite(flo.email)).ah; await S.test('set', { fail: ['team:policyFor'] }); const early = await asks(flo, 'join'); await S.test('set', { fail: [] }); r = [await verify(flo, sixth(early.m[0]), 'join'), await asks(flo, 'recover')];
  ok('somebody invited by it alone, with a code from when it could not be asked: the right one is told to use the company, with no sign-in; and to come back is as to join', J(early.m.map(kind)) === J(['code']) && r[0].status === 403 && r[0].body.error === 'sso-only' && !r[0].body.token && J(r[1].m.map(kind)) === J([FIXED]), J([early, r])); await free(flo);
  const begins = await asks(ann, 'start'); r = [await verify(ann, sixth(begins.m[0]), 'start'), await ann.startTeam()]; ok('…and somebody invited by it alone may still start a team of their own', J(begins.m.map(kind)) === J(['code']) && r[0].status === 200 && r[1].status === 201, J([r[1], r[0].status]));

  /* --------------------------------------------- an international domain --------------------------------------------- */
  // Proven in its ASCII form, the only one there is for DNS and for the company's own sign-in.
  await S.prove(ada, 'xn--bcher-kva.example'); const jo = await T.member('jo@b\u00fccher.example'), max = await S.person('max@xn--bcher-kva.example'); await ada.sync(); max.ah = (await ada.invite(max.email)).ah;
  r = [await jo.api('GET', P + '/sync?since='), await S.start(jo), await asks(jo, 'join'), await asks(max, 'join'), await S.start(max)];
  ok('an address with an international domain in its own letters, which a company sign-in could not let in, keeps emailed codes; one in the form that is proven is covered', r[0].status === 200 && r[1].body.sso === false && J(r[2].m.map(kind)) === J(['code']) && J(r[3].m.map(kind)) === J([FIXED]) && r[4].body.sso === true, J(r)); await free(max); await free(jo);

  /* --------------------------------------------- the invitation, the notes --------------------------------------------- */
  const words = async (email, more) => { const was = org.mail.length; await ada.sync(); if (more) { const prep = await ada.api('POST', P + '/invite/prepare', { email, role: more.role }); if (prep.status !== 200) throw new Error('not prepared ' + J(prep.body)); const mid = 'm_' + org.K.keys.b64u.enc(crypto.getRandomValues(new Uint8Array(12))), e = await ada.entry('invite', { mid, ah: prep.body.ah, pages: [], exp: org.now() + 9 * DAY, ...more }); r = await ada.api('POST', P + '/log', { prev: ada.state.head, entries: [e], mail: { mid, email } }); if (r.status !== 200) throw new Error('not invited ' + J(r.body)); await ada.take([e]); } else await ada.invite(email); await org.alarm({ team: T.tid }); await org.settle(); const m = mails(email, was)[0]; return m && [/choose Sign in with your company\. The first time, Vdex also emails you a 6-digit code/.test(m.text), /choose Sign in with your company\./.test(m.html), /and the 6-digit code Vdex emails you/.test(m.text)]; };
  r = [await words('new@codes.example'), await words('new@far.example'), await words('free@codes.example', { role: 'freelancer' }), await words('new@b\u00fccher.example')];
  ok('an invitation to somebody it covers says to sign in with the company; to anybody else, to type the code', J(r) === J([[true, true, false], [false, false, true], [false, false, true], [false, false, true]]), J(r));
  const notes = async () => (await ada.api('GET', P + '/activity')).body.entries.filter(e => e.ev && e.ev.k === 'sso' && e.ev.w === 'primary-code').length, n0 = await notes(); await ada.signIn('join'); let n1; for (let i = 0; i < 50 && (n1 = await notes()) === n0; i++) await new Promise(done => setTimeout(done, 40));
  await T.signIn(ada); await new Promise(done => setTimeout(done, 300)); const n2 = await notes();
  ok('the primary admin\'s sign-in with an emailed code is noted in the activity log while it is on, and one with the company is not', n1 === n0 + 1 && n2 === n1, J([n0, n1, n2]));
  const was = org.mail.length, secret = T.idp.secret; T.idp.secret = 'changed'; T.as(eli.email); await S.arrive(eli); await org.alarm({ team: T.tid }); await org.settle(); T.idp.secret = secret; const broken = mails(ada.email, was).filter(m => /stopped working/.test(m.subject));
  ok('when the company\'s sign-in stops working the primary admin is told that staff have no other way in, that they themselves have, and what they can turn off', broken.length === 1 && /Until then staff cannot sign in once their session ends\. You can, with an emailed code, and you can turn Company sign-in only off\.$/.test(broken[0].text.trim()) && !/people can sign in with an emailed code/.test(broken[0].text), J(broken));

  /* ------------------------------------------------- what is not counted ------------------------------------------------- */
  eli.tid = T.tid; await org.set({ limits: { refusedPerSignInDay: proto.LIMITS.refusedPerSignInDay } }); const left = []; // (the real 20, which the other checks here are spared)
  for (let i = 0; i < 25; i++) left.push(await eli.api('GET', P + '/sync?since=')); r = await T.signIn(eli); const inNow = await eli.api('GET', P + '/sync?since=');
  ok('a tab left open that is refused twenty-five times does not use up the day of the good sign-in after it', left.every(a => a.status === 401 && a.body.why === 'sso') && r.status === 200 && inNow.status === 200, J([left[24], r, inNow.status])); await org.set({ limits: { refusedPerSignInDay: 5000 } });
  r = await T.only(false); const back = await asks(bea, 'join'); await ada.signIn('join'); await new Promise(done => setTimeout(done, 300)); const n3 = await notes(); ok('turned off, everybody is sent a code again, and the primary admin\'s is no longer noted', r.status === 200 && n3 === n2 && J(back.m.map(kind)) === J(['code']) && (await verify(bea, sixth(back.m[0]), 'join')).status === 200, J([r, back, n2, n3]));
}
// The body of an admin's test.
async function tryIt(p, org) { const at = org.now(); return { do: 'test', device: { did: p.did, sign: p.dev.pub.sign, dh: p.dev.pub.dh, kind: p.kind }, back: 'web', at, proof: await p.dev.sign('sso', { email: '', did: p.did, at, back: 'web', kind: p.kind, again: '' }) }; }
