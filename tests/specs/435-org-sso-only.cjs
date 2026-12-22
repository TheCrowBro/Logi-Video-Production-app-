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
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY }); let r;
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
      const res = await by.api('POST', P + '/log', { prev: by.state.head, entries: [e], wraps: await by.wraps(list, next) }); if (res.status === 200) await by.take([e]); return res;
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
    open.kim.send({ t: 'mark', room: 'g', seq: 0 }); const marked = await open.kim.wait('bye'); await org.fetch('/_test/bill?team=' + T.tid, { method: 'POST', body: { frames: true } }); const billed = await open.bea.wait('bye');
    ok('an open socket of a person it covers is closed, and told why, as soon as it says something or a word on billing goes out, which it is not sent', marked && marked.why === 'sso' && billed && billed.why === 'sso' && !open.bea.frames.some(f => f.t === 'bill') && open.dan.frames.some(f => f.t === 'bill'), J([marked, billed, open.bea.frames]));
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
    ok('without Enterprise, a live setup or a proven domain it is paused, says which, and emailed codes work; with it back it holds again', !!setup && seen.every(Boolean), J(seen));
    await S.prove(cal, 'new.example'); await S.unprove(cal, 'acme.example'); r = await both();
    ok('…with another domain proven in place of the first, it covers the people there and nobody at the first', J(r) === J([{ session: 30, ssoOnly: true }, 'in']), J(r));
    r = J((await org.fetch('/_test/policy?team=' + T.tid, { method: 'POST', body: {} })).body.stored);
    ok('…and what the admin signed is as it was, to the letter', r === stored, J([r, stored])); for (const s of Object.values(open)) s.close();
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();
