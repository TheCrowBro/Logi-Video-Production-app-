// Vdex for Organisations, a guest's calendar feed at the end of their time (B4c after its joint review;
// docs/organisations-design.md §15.16, §13.6): the server knows a guest's end (the team's log, `until`), so once it is
// past, the feed's address answers not-found and the feed is deleted, even before any device has written the guest's
// lapse. Through the real routes of the real Worker.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const CAL = s => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Vdex//Team feed//EN\r\nBEGIN:VEVENT\r\nUID:x@vdex.app\r\nDTSTART:20300101T090000Z\r\nDTEND:20300101T170000Z\r\nSUMMARY:${s}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const ada = await org.person('ada.gfeed@example.com'); await ada.signIn('start');
    const r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const get = (k, ip) => org.fetch('/org/cal/' + ada.tid + '/' + k, { raw: true, ip });

    const gprep = await ada.api('POST', T + '/invite/prepare', { email: 'gus.gfeed@example.com', role: 'guest' }), gmid = 'm_' + require('crypto').randomBytes(12).toString('base64url').slice(0, 16);
    const ginv = await ada.post('invite', { mid: gmid, ah: gprep.body.ah, pages: ['bookings'], exp: org.now() + 14 * 86400e3, role: 'guest', until: org.now() + 2 * 86400e3 });
    const gus = await org.person('gus.gfeed@example.com'); await gus.signIn('join'); await gus.join(ada.tid, gmid); await ada.sync(); await ada.admit(gus.req, 'admin'); await gus.joined(); await gus.sync();
    const on = await gus.api('POST', T + '/feed', { do: 'on' }), put = await gus.api('POST', T + '/feed', { do: 'put', text: CAL('gus') });
    const before = await get(on.body.k, '10.93.0.1');
    ok('(a guest\'s feed is served while they are in their time)', ginv.status === 200 && on.status === 200 && put.status === 200 && before.status === 200, J([ginv.status, on.status, put.status, before.status]));

    await org.skew(3 * 86400e3);   // (past the guest's end; no device has written their lapse)
    const after = await get(on.body.k, '10.93.0.2'), left = (await org.peek({ team: ada.tid })).count.feeds;
    ok('past a guest\'s end, before any device writes their lapse: the address answers not-found', after.status === 404, J([after.status, String(after.body || '').slice(0, 80)]));
    ok('…and the feed is deleted then', left === 0, J(left));
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    if (org) await org.stop();
  }
})();
