// Vdex for Organisations, how long a company sign-in lasts (B6), through the real routes of the real Worker in workerd,
// with a stand-in for the company's provider: as long as the company says, longer or shorter than the team's own length,
// counted from the last time the person really signed in there; the same end for the token, a request, a socket and a
// renewal; how lately people are asked to have signed in, and what happens with a provider that does not heed it; and
// an account the company has closed.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const { startOrg, ssoTeam } = require(path.join(REPO, 'tests/org-harness.cjs')), { ROOMY, VARS } = require(path.join(REPO, 'tests/org-sso-flow.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 900), DAY = 86400e3, HOUR = 3600e3;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: process.env.VDEX_ROOT || REPO, vars: VARS, limits: ROOMY }); let r;
    const go = async ms => { await org.flush(); await org.skew(org.now() - Date.now() + ms); }, till = t => go(t - org.now());
    const renew = async p => { const at = org.now(); return org.fetch('/org/auth/refresh', { method: 'POST', ip: p.ip, body: { token: p.token, at, sig: await p.dev.sign('auth', { token: p.token, at }) } }); };
    const ended = a => a.status === 401 && a.body.error === 'unauthorised' && a.body.why === 'session', sync = p => p.api('GET', '/t/' + p.tid + '/sync?since=');
    // The end of a session is told by the token's own `exp` before the team is asked. So that the team's word is heard too,
    // the same sign-in in a token that says it runs on (as one made before the team chose a shorter length does).
    const longer = async p => Object.assign(Object.create(Object.getPrototypeOf(p)), p, { token: (await org.fetch('/_test/token', { method: 'POST', body: { payload: { ...(await S.payload(p.token)), exp: org.now() + 60 * DAY } } })).body.token });

    /* ----------------------------------------- the company's length, both ways ----------------------------------------- */
    const three = await ssoTeam(org, { claim: 3, domain: 'three.example' }), month = await ssoTeam(org, { claim: 30, days: 1, domain: 'month.example' }), S = three.S;
    for (const [T, days, name] of [[three, 3, 'the company says 3 days and the team 30'], [month, 30, 'the company says 30 days and the team 1']]) {
      const bea = await T.member('bea@' + T.domain); r = await T.signIn(bea); const pl = await S.payload(bea.token), end = pl.aat + days * DAY;
      ok(`${name}: the sign-in is good for ${days}, and the answer says the length is the company's`, r.status === 200 && r.body.days === days && r.body.own === true && r.body.exp === end && pl.exp === end && pl.cd === days && pl.dom === T.domain, J([r.body, pl]));
      const re = await renew(bea), p2 = await S.payload(re.body.token || '');
      ok('…a renewal keeps that end, and all it says of how it was made', re.status === 200 && re.body.days === days && p2.exp === Math.min(end, p2.iat + 30 * DAY) && p2.aat === pl.aat && p2.cd === days && p2.dom === T.domain && p2.via === 'sso', J([re.body, p2]));
      await till(end - HOUR); const before = [await sync(bea), await renew(bea)], kept = await longer(bea), live = await kept.live(), hello = await live.wait('hello'); live.close();
      ok('…an hour before it the team, a socket and a renewal still take it', before.every(a => a.status === 200) && !!hello, J([before.map(a => a.status), hello]));
      await till(end - 10e3); const [a, b] = [await kept.ticket(), await kept.ticket()], inTime = S.org.socket(bea.tid, a, { ip: bea.ip }), opened = await inTime.opened; await till(end + 5e3); const late = await S.org.socket(bea.tid, b, { ip: bea.ip }).opened, token = await sync(bea); r = [await sync(kept), await renew(kept)];
      inTime.send({ t: 'mark', room: 'g', seq: 0 }); const bye = await inTime.wait('bye');
      ok('…and just past it none does: a request, a renewal, the open socket and one more opened with a ticket given in time', opened && !late && token.status === 401 && r.every(ended) && bye && bye.code === 'closed' && bye.why === 'session', J([opened, late, token, r, bye])); inTime.close();
      await S.org.set({ limits: { refusedPerSignInDay: S.org.K.proto.LIMITS.refusedPerSignInDay } }); r = []; for (let i = 0; i < 25; i++) r.push(await sync(kept)); // (the real 20 refusals a day: a tab left open does not use them up)
      const again = await T.signIn(bea, { again: 'fresh' }), on = await sync(bea); await S.org.set({ limits: { refusedPerSignInDay: 5000 } }); ok('…signing in there again moves it on, also after twenty-five refusals', r.every(ended) && again.status === 200 && again.body.aat > pl.aat && on.status === 200, J([again, on.status, r[24]]));
    }
    // An emailed code in the team of one day is held to that day, whatever a company sends for others.
    const cal = await month.member('cal@month.example'); await cal.signIn('join'); r = await S.payload(cal.token);
    ok('an emailed code keeps the team\'s own length there, says its address\'s domain and nothing of a company', r.exp === r.aat + DAY && r.dom === 'month.example' && r.via === 'code' && !('cd' in r) && !('tid' in r), J(r));

    /* ------------------------------------------ what is no length ------------------------------------------ */
    const week = await ssoTeam(org, { days: 7, domain: 'week.example' }), dan = await week.member('dan@week.example'), odd = [];
    for (const claim of [0, 31, 2.5, 'x', undefined]) { week.as(dan.email, { claims: claim === undefined ? {} : { vdex_session_days: claim } }); const a = await week.signIn(dan), pl = await S.payload(dan.token); odd.push([claim, a.status, a.body.days, 'own' in a.body, 'cd' in pl, pl.exp - pl.aat === 7 * DAY]); }
    ok('0, 31, 2.5 and a word are no length, nor is none at all: the team\'s own, and not said to be the company\'s', odd.every(o => J(o.slice(1)) === J([200, 7, false, false, true])), J(odd));

    /* ---------------------------------------------- how lately ---------------------------------------------- */
    const age = async (T, p) => new URL((await S.start(p)).body.url).searchParams.get('max_age'), was = [];
    const last = await ssoTeam(org, { days: 1, domain: 'last.example' }), lee = await last.member('lee@last.example');
    for (const session of [1, 7, 30]) { r = await last.ada.api('POST', '/t/' + last.tid + '/policy', await last.policy({ session })); was.push([session, r.status, await age(last, lee)]); }
    last.as(lee.email, { claims: { vdex_session_days: 14 } }); await last.signIn(lee); was.push([14, 200, await age(last, lee)]);
    ok('people are asked to have signed in at their company within half the shortest session there: the team\'s, or the company\'s', J(was) === J([[1, 200, '43200'], [7, 200, '302400'], [30, 200, '1296000'], [14, 200, '604800']]), J(was));
    const goog = await ssoTeam(org, { provider: 'google', domain: 'goog.example', days: 7 }), gil = await goog.member('gil@goog.example'); r = await S.start(gil);
    ok('Google, which never signs a person in again, is not asked', r.body.sso === true && (await age(goog, gil)) === null, J(r));

    /* --------------------------------------------- renewed, or signed in again --------------------------------------------- */
    const t0 = await S.payload(dan.token); for (let i = 0; i < 3; i++) { await go(DAY); r = await renew(dan); if (r.status === 200) dan.token = r.body.token; } const t1 = await S.payload(dan.token), said = r;
    ok('however often it is renewed, the last real sign-in stays where it was, and so does the end', said.status === 200 && t1.iat > t0.iat + 2 * DAY && t1.aat === t0.aat && t1.exp === t0.exp, J([t0, t1]));
    r = await week.signIn(dan, { again: 'fresh' }); const t2 = await S.payload(dan.token);
    ok('…signing in again does move it, by all of the days since', r.status === 200 && t2.aat > t1.aat + 2 * DAY && t2.exp === t2.aat + 7 * DAY, J([t1, t2, r.body]));

    // A provider that takes no notice: what it says is judged by the person's own length, not by the half that was asked for.
    const stale = async days => { week.idp.hostile = { ignoresMaxAge: true }; week.as(dan.email, { authTime: org.now() - days * DAY }); const a = await S.trip(dan); week.idp.hostile = {}; return a; };
    const six = await stale(6), pl6 = await S.payload(dan.token), eight = await stale(8); week.as(dan.email, { authTime: org.now() - 8 * DAY }); const fresh = await S.trip(dan, { again: 'fresh' });
    ok('a provider that answers with an old sign-in: taken while it is within the session, for what is left of it', six.status === 200 && Math.abs(pl6.exp - (org.now() + DAY)) < 60e3, J([six.body, pl6]));
    ok('…past it nobody is signed in, and the app is told to ask for a new one, which gets in', J(eight.body) === J({ again: true }) && fresh.status === 200 && fresh.body.aat > org.now() - 60e3, J([eight, fresh.body]));

    /* ------------------------------------------ the doors of those not in yet ------------------------------------------ */
    // An invited person's token is not held to the team's length when it is made, as they are in no team: the team holds them to it.
    const strict = await ssoTeam(org, { days: 1, domain: 'strict.example' }), A = strict.ada, P = '/t/' + strict.tid, { keys, log } = org.K, inv = {}, who = {};
    for (const n of ['waiting', 'asking', 'linked']) { inv[n] = await A.invite(n + '@strict.example', ['bookings'], { link: n === 'linked' }); who[n] = await S.person(n + '@strict.example'); await who[n].signIn('join'); }
    const w = who.linked, i = inv.linked; w.tid = strict.tid; r = [await who.waiting.join(strict.tid, inv.waiting.mid), await who.waiting.api('GET', '/join'), await w.api('GET', P + '/pack/' + i.mid)]; const pack = r[2].body; await w.take(pack.log);
    const dev = await keys.openLink(keys.readLink(new URL(i.link.url).hash).secret, pack.pack, w.state.members[i.mid].link, i.mid), admit = async () => { const e = await w.entry('admit', { mid: i.mid, device: { did: w.did, sign: w.dev.pub.sign, dh: w.dev.pub.dh }, via: 'link', proof: await log.linkProof(dev, { tid: strict.tid, mid: i.mid, did: w.did, prev: w.state.head }) }); return w.api('POST', P + '/log', { prev: w.state.head, entries: [e] }); };
    await go(DAY + HOUR); const doors = [await who.waiting.api('GET', '/join'), await who.asking.join(strict.tid, inv.asking.mid), await w.api('GET', P + '/pack/' + i.mid), await admit()]; await w.signIn('join'); const inNow = await admit();
    ok('a device that waits, one that asks to join, one that opens a join link and one that lets itself in by it are held to the team\'s length as well; signed in anew it goes on', r.every(a => a.status === 200) && doors.every(ended) && inNow.status === 200, J([r.map(a => a.status), doors, inNow]));

    /* ------------------------------------------- closed at the company ------------------------------------------- */
    week.idp.hostile = { error: 'access_denied' }; const works = await sync(dan), away = await S.arrive(dan); await till(fresh.body.exp + 5e3); r = [await sync(dan), await S.arrive(dan)]; const members = (await (async () => { await week.ada.signIn('join'); await week.ada.sync(); return week.ada.state.members[dan.mid].state; })());
    ok('an account the company has closed: Vdex works to the end of the session and no sign-in gets past the company; the person is still in the team', works.status === 200 && away.why === 'denied' && r[0].status === 401 && r[1].why === 'denied' && members === 'member', J([works.status, away.to, r, members]));
    week.idp.hostile = {}; r = await week.signIn(dan, { again: 'fresh' }); ok('…and once it is open again they are in as before', r.status === 200 && r.body.in.mid === dan.mid && (await sync(dan)).status === 200, J(r));
  } catch (e) { ok('the spec ran to its end', false, String((e && e.stack) || e)); } finally { if (org) await org.stop(); }
})();
