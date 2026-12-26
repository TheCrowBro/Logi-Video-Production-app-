// Vdex for Organisations, the session length (B6, A3), through the real routes of the real Worker in workerd: a token
// carries `aat` (its last real sign-in) and `via`; a renewal copies them and never moves `aat`; a token ends at the
// earlier of its 30 days and `aat` + the team's session (1, 7 or 30 days, the default 30). Any admin sets the session,
// signed by their device (SIGN.policy), kept with its signature, read by every device; a member cannot set it, and a
// forged, replayed, far-dated or unknown value is refused. A shorter session applies at once: the team refuses a token
// past it (`unauthorised`, why `session`), a renewal past it is refused, and the sockets past it are closed (`bye`
// `closed`, why `session`). A token from before `aat` is capped from its `iat`, on renewal and in the team.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 800);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, policyCacheMs: 0 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 86400e3;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY });
    const { proto } = org.K, READS = proto.ADMINS_READS;
    const payload = async token => (await org.fetch('/_test/token', { method: 'POST', body: { token } })).body.payload;
    const person = async email => { const p = await org.person(email); p.reads = READS; return p; };
    const refresh = async p => { const at = org.now(); const r = await org.fetch('/org/auth/refresh', { method: 'POST', ip: p.ip, body: { token: p.token, at, sig: await p.dev.sign('auth', { token: p.token, at }) } }); if (r.status === 200) p.token = r.body.token; return r; };

    ok('proto: SESSION is 1, 7 or 30 days, 30 by default, with the company claim named; SIGN.policy and the policy route are there', J(proto.SESSION) === J({ days: [1, 7, 30], dflt: 30, claim: 'vdex_session_days', claimMax: 30 }) && proto.SIGN.policy === 'vdex-org policy v1\n' && proto.ROUTES.policy === '/t/:t/policy' && proto.ACT.ops.includes('policy') && proto.sessionDays(7) === 7 && proto.sessionDays(3) === 30);

    // Sign-in: aat and via.
    const ada = await person('ada.session@example.com');
    let r = await ada.signIn('start');
    let pl = await payload(ada.token);
    ok('a sign-in\'s token carries aat (its iat: a real sign-in) and via `code`; its end is 30 days on', r.status === 200 && pl.aat === pl.iat && pl.via === 'code' && pl.exp === pl.iat + 30 * DAY && r.body.aat === pl.aat && r.body.days === 30 && r.body.exp === pl.exp, J([r.body, pl]));
    r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid, P = T + '/policy';
    const joinAs = async (email, pages = ['bookings', 'crew']) => {
      const p = await person(email), inv = await ada.invite(email, pages); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync();
      await ada.admit(p.req, 'auto'); await p.joined(); await p.sync(); return p;
    };
    const bea = await joinAs('bea.session@example.com');
    await ada.signIn('join'); // (a sign-in now that the address is in the team: its token follows the team's session)

    // Renewal: aat kept, exp capped.
    await org.skew(3 * DAY);
    const before = await payload(bea.token);
    r = await refresh(bea); pl = await payload(bea.token);
    ok('a renewal copies aat and via and never moves aat: the new token ends at aat + 30 days, before its own 30 days', r.status === 200 && pl.aat === before.aat && pl.via === 'code' && pl.iat > before.iat && pl.exp === before.aat + 30 * DAY && pl.exp < pl.iat + 30 * DAY && r.body.aat === before.aat && r.body.days === 30, J([before, pl, r.body]));

    // The policy.
    r = await bea.api('GET', P);
    ok('every device of the team reads the policy: none set yet, the default 30 days', r.status === 200 && r.body.policy === null && r.body.session === 30, J(r));
    const signed = async (p, session, at = org.now(), t = ada.tid) => ({ policy: { session }, at, sig: await p.dev.sign('policy', { t, policy: { session }, at }) });
    r = await bea.api('POST', P, await signed(bea, 7));
    ok('a member cannot set it (forbidden)', r.status === 403 && r.body.error === 'forbidden', J(r));
    r = await ada.api('POST', P, await signed(ada, 3));
    ok('a session that is not 1, 7 or 30 days is refused (bad-request)', r.status === 400, J(r));
    r = await ada.api('POST', P, { ...(await signed(ada, 7)), sig: (await signed(bea, 7)).sig });
    ok('a value another device signed is refused (forbidden)', r.status === 403 && r.body.error === 'forbidden', J(r));
    r = await ada.api('POST', P, await signed(ada, 7, org.now(), 't_' + 'A'.repeat(22)));
    ok('a value signed for another team is refused (forbidden)', r.status === 403, J(r));
    r = await ada.api('POST', P, await signed(ada, 7, org.now() - 60 * 60e3));
    ok('a value dated far from the server\'s clock is refused (clock)', r.status === 409 && r.body.error === 'clock', J(r));
    // Eight days on, Ada signs in again; Bea's last real sign-in is 8 days old (her token, renewed, runs to day 30).
    await org.skew(8 * DAY);
    await ada.signIn('join');
    r = await bea.api('GET', T + '/sync');
    ok('with 30 days, Bea\'s renewed token opens the team 8 days after her last real sign-in', r.status === 200, J(r.status));
    const seven = await signed(ada, 7);
    const sBea = await bea.live(), sAda = await ada.live();
    r = await ada.api('POST', P, seven);
    ok('an admin\'s device sets 7 days, signed; the answer is the value with its signature and the device that signed it', r.status === 200 && r.body.session === 7 && r.body.policy.session === 7 && r.body.policy.by === ada.did && r.body.policy.sig === seven.sig && r.body.policy.at === seven.at, J(r));
    r = await ada.api('POST', P, seven);
    ok('the same signed value again is refused (replay): an older value is never taken back', r.status === 409 && r.body.error === 'replay', J(r));
    r = await ada.api('GET', P);
    ok('…(the admin\'s own device reads the value, its signature and signer)', r.status === 200 && J(r.body.policy) === J({ session: 7, at: seven.at, by: ada.did, sig: seven.sig }) && r.body.session === 7, J(r.body));
    const fBea = await sBea.wait('bye', 3000), fAda = await sAda.wait('bye', 600);
    ok('shortened from 30 to 7 days: the socket whose sign-in is older than 7 days is closed (bye closed, why session); a newer one stays', !!fBea && fBea.code === 'closed' && fBea.why === 'session' && !fAda, J([fBea, fAda]));
    sAda.close(); sBea.close();
    r = await bea.api('GET', T + '/sync');
    ok('at once, the team refuses Bea\'s token (unauthorised, why session), though the token itself runs to day 30', r.status === 401 && r.body.error === 'unauthorised' && r.body.why === 'session', J(r));
    r = await refresh(bea);
    ok('…and a renewal is refused too (unauthorised, why session)', r.status === 401 && r.body.why === 'session', J(r));
    r = await bea.api('POST', T + '/live-ticket');
    ok('…and no socket ticket is given', r.status === 401 && r.body.why === 'session', J(r));
    r = await bea.api('GET', '/join?tid=' + ada.tid);
    ok('…and GET /org/join, which hands a device that is in the log and its wraps, refuses it too (unauthorised, why session)', r.status === 401 && r.body.error === 'unauthorised' && r.body.why === 'session' && !r.body.wraps, J(r));
    await bea.signIn('join');
    pl = await payload(bea.token);
    ok('a new real sign-in: aat is now, and the token ends 7 days on', pl.aat === pl.iat && Math.abs(pl.aat - org.now()) < 60e3 && pl.exp === pl.aat + 7 * DAY, J(pl));
    r = await bea.api('GET', T + '/sync');
    ok('…and the team opens again', r.status === 200, J(r.status));
    r = await bea.api('GET', P);
    ok('a member reads the policy as signed, to check it against the log', r.status === 200 && J(r.body.policy) === J({ session: 7, at: seven.at, by: ada.did, sig: seven.sig }) && r.body.session === 7, J(r.body));

    // 1 day.
    await ada.signIn('join');
    r = await ada.api('POST', P, await signed(ada, 1));
    ok('an admin sets 1 day', r.status === 200 && r.body.session === 1, J(r));
    await bea.signIn('join'); pl = await payload(bea.token);
    ok('a sign-in now ends a day on', pl.exp === pl.aat + DAY, J(pl));
    await org.skew(8 * DAY + 20 * 3600e3);
    r = await refresh(bea); const pl1 = await payload(bea.token);
    ok('a renewal 20 hours on still ends at aat + 1 day', r.status === 200 && pl1.aat === pl.aat && pl1.exp === pl.aat + DAY, J([r.body, pl1]));
    await org.skew(9 * DAY + 3600e3);
    r = await bea.api('GET', T + '/sync');
    ok('…past it, the team refuses it (why session); the token itself has run out too', r.status === 401, J(r));

    // 30 days again.
    await ada.signIn('join');
    r = await ada.api('POST', P, await signed(ada, 30));
    ok('an admin sets 30 days again', r.status === 200 && r.body.session === 30, J(r));
    await bea.signIn('join'); pl = await payload(bea.token);
    ok('a sign-in now ends 30 days on (its 30 days and aat + 30 agree)', pl.exp === pl.aat + 30 * DAY && pl.exp === pl.iat + 30 * DAY, J(pl));

    // A token from before aat: capped from its iat.
    await org.skew(10 * DAY);
    const old = (await payload(bea.token)), { aat, via, ...without } = old; void aat; void via;
    const oldTok = (await org.fetch('/_test/token', { method: 'POST', body: { payload: { ...without, iat: org.now() - 9 * DAY, exp: org.now() + 21 * DAY } } })).body.token;
    const oldP = await payload(oldTok);
    ok('(a token made as before B6: no aat, no via)', !!oldP && oldP.aat === undefined && oldP.via === undefined, J(oldP));
    r = await org.fetch('/org' + T + '/sync', { token: oldTok, ip: bea.ip, headers: { 'X-Org-Reads': String(READS) } });
    ok('with 30 days, a token from before aat 9 days old opens the team', r.status === 200, J(r.status));
    r = await ada.api('POST', P, await signed(ada, 7));
    r = await org.fetch('/org' + T + '/sync', { token: oldTok, ip: bea.ip, headers: { 'X-Org-Reads': String(READS) } });
    ok('with 7 days, the team refuses it at once: its iat stands for aat (why session)', r.status === 401 && r.body.why === 'session', J(r));
    const at = org.now(); r = await org.fetch('/org/auth/refresh', { method: 'POST', ip: bea.ip, body: { token: oldTok, at, sig: await bea.dev.sign('auth', { token: oldTok, at }) } });
    ok('…and its renewal is refused (why session)', r.status === 401 && r.body.why === 'session', J(r));
    r = await ada.api('POST', P, await signed(ada, 30));
    const at2 = org.now() + 1; r = await org.fetch('/org/auth/refresh', { method: 'POST', ip: bea.ip, body: { token: oldTok, at: at2, sig: await bea.dev.sign('auth', { token: oldTok, at: at2 }) } });
    const renewed = r.status === 200 ? await payload(r.body.token) : null;
    ok('with 30 days again, its renewal takes its iat as aat: the new token carries aat = that iat and ends 30 days from it', r.status === 200 && renewed.aat === oldP.iat && renewed.exp === oldP.iat + 30 * DAY, J([r.body, renewed]));

    // A socket past its session in a quiet team: closed at its next frame, whatever the frame is, and sent no billing.
    await ada.signIn('join');
    r = await ada.api('POST', P, await signed(ada, 7));
    await bea.signIn('join'); await ada.signIn('join');
    const qBea = await bea.live(), qAda = await ada.live();
    await org.skew(18 * DAY + 3600e3);
    const b0 = qAda.frames.length;
    qBea.send({ t: 'mark', room: 'g', seq: 1 });
    const fMark = await qBea.wait('bye', 3000);
    ok('a mark frame from a socket past its session closes it (bye closed, why session): no read mark is taken', !!fMark && fMark.code === 'closed' && fMark.why === 'session', J([fMark, qBea.frames]));
    await org.fetch('/_test/bill?team=' + ada.tid, { method: 'POST', body: { frames: true } });
    const fBill = await qAda.wait('bye', 3000, b0);
    ok('a billing change sends no `bill` frame to a socket past its session: it is closed instead (why session)', !!fBill && fBill.why === 'session' && !qAda.frames.slice(b0).some(f => f.t === 'bill'), J(qAda.frames.slice(b0)));
    qBea.close(); qAda.close();
    await ada.signIn('join'); await org.skew(20 * DAY + 3600e3);
    r = await ada.api('POST', P, await signed(ada, 1));
    ok('(the primary admin, two days after her sign-in, sets a day)', r.status === 200 && r.body.session === 1, J(r));
    r = await org.fetch('/org' + T + '/recovery', { token: ada.token, ip: ada.ip, headers: { 'X-Org-Reads': String(READS) } });
    ok('the recovery bundle is not given to the primary admin\'s sign-in past the session either (why session)', r.status === 401 && r.body.why === 'session' && !r.body.bundle, J(r));

    // The team's own answer for a sign-in (inside the Worker only).
    const policyFor = await org.fetch('/org' + T + '/policyFor', { token: ada.token, ip: ada.ip });
    ok('no route reaches the team\'s policyFor', policyFor.status === 404, J(policyFor));
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
})();
