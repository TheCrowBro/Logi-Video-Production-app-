// Vdex for Organisations, a person's own calendar feed on the server (B4c, idea 17; docs/organisations-design.md §15.16):
// off until the member turns it on; the address's secret is shown once and kept only as a hash; only that member's own
// devices write its text (a calendar, within the size and the writes a day); a calendar app reads it by the address,
// with no-store, within the reads an hour and a day; an address that is no feed costs the guesser; Renew stops the old
// address; Off, leaving, being removed and the team's deletion take it away. Through the real routes of the real Worker.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, feedGetsHour: 5, feedGetsDay: 8, feedMissesHour: 4, feedPutsDay: 5, feedBytes: 4096 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const CAL = (s = 'Booked') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Vdex//Team feed//EN\r\nBEGIN:VEVENT\r\nUID:x@vdex.app\r\nDTSTART:20300101T090000Z\r\nDTEND:20300101T170000Z\r\nSUMMARY:${s}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const ada = await org.person('ada.feed@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const member = async (email, pages) => { const inv = await ada.invite(email, pages, { mail: false }), p = await org.person(email); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(p.req, 'admin'); await p.joined(); await p.sync(); return p; };
    const bea = await member('bea.feed@example.com', ['bookings']), cy = await member('cy.feed@example.com', ['crew']);
    const get = (k, ip = '10.77.0.1', method = 'GET') => org.fetch('/org/cal/' + ada.tid + '/' + k, { raw: true, ip, method });

    r = await bea.api('GET', T + '/feed');
    ok('a member\'s feed is off until they turn it on', r.status === 200 && r.body.feed.on === false, J(r));
    ok('…and nothing is kept for it', (await org.peek({ team: ada.tid })).count.feeds === 0 || !(await org.peek({ team: ada.tid })).tables.includes('feeds'));
    const on = await bea.api('POST', T + '/feed', { do: 'on' });
    const k = on.body.k;
    ok('turned on, the member\'s device is given the secret once: 43 characters (256 bits)', on.status === 200 && on.body.feed.on === true && /^[A-Za-z0-9_-]{43}$/.test(k || ''), J(on));
    const empty = await get(k);
    ok('with no text written yet, the address answers not-found', empty.status === 404, empty.status);
    const put = await bea.api('POST', T + '/feed', { do: 'put', text: CAL('TEAM-FEED Booked') });
    ok('the member\'s device writes the feed\'s text', put.status === 200 && put.body.feed.size > 100, J(put));
    const g = await get(k);
    ok('a calendar app reads it at the address: the text as written, as a calendar, with no-store', g.status === 200 && g.body.toString() === CAL('TEAM-FEED Booked') && /^text\/calendar/.test(g.headers.get('content-type')) && /no-store/.test(g.headers.get('cache-control')) && g.headers.get('x-content-type-options') === 'nosniff' && /noindex/.test(g.headers.get('x-robots-tag') || ''), J([g.status, [...g.headers]]));
    const peek = await org.peek({ team: ada.tid });
    ok('the server keeps the text and a hash of the secret, never the secret itself', peek.count.feeds === 1 && !JSON.stringify(peek).includes(k), J(peek.count));

    /* ---- what is refused ---- */
    const bad = await Promise.all([{ do: 'put', text: 'hello' }, { do: 'put', text: CAL().replace('Booked', 'a\u0000b') }, { do: 'put', text: 7 }, { do: 'sideways' }].map(b => bea.api('POST', T + '/feed', b)));
    ok('only a calendar of plain text lines is taken (bad-request)', bad.every(x => x.status === 400), J(bad.map(x => x.status)));
    const big = await bea.api('POST', T + '/feed', { do: 'put', text: CAL('x'.repeat(5000)) });
    ok('…within the size (too-large)', big.status === 413 && big.body.error === 'too-large', J(big));
    const noFeed = await cy.api('POST', T + '/feed', { do: 'put', text: CAL() });
    ok('a member writes only their own feed: one never turned on is not-found', noFeed.status === 404, J(noFeed));
    const stranger = await org.fetch('/org' + T + '/feed', { method: 'POST', body: { do: 'on' } });
    ok('no sign-in, no feed', stranger.status === 401, J(stranger));
    for (let i = 0; i < 3; i++) await bea.api('POST', T + '/feed', { do: 'put', text: CAL('n' + i) });
    const busy = await bea.api('POST', T + '/feed', { do: 'put', text: CAL('too often') });
    ok('a member writes their feed at most so many times a day (busy-day, until tomorrow)', busy.status === 429 && busy.body.error === 'busy-day', J(busy));
    const offAnyway = await bea.api('GET', T + '/feed');
    ok('…and may still see and turn it off', offAnyway.status === 200 && offAnyway.body.feed.on === true, J(offAnyway));

    /* ---- reads, misses ---- */
    let last = null; for (let i = 0; i < 6; i++) last = await get(k, '10.77.0.' + (10 + i));
    ok('a feed is read at most so many times an hour, whoever asks (busy)', last.status === 429, last.status);
    let miss = null; for (let i = 0; i < 5; i++) miss = await get('A'.repeat(43), '10.78.0.1');
    ok('a requester asking for addresses that are no feed is stopped after a few in an hour', miss.status === 429, miss.status);
    const shortK = await get('short', '10.79.0.1');
    ok('an address that is not one is no route at all', shortK.status === 404, shortK.status);

    /* ---- renew, off ---- */
    await org.flush(); await org.skew(86400e3 + 1000);
    for (const p of [ada, bea, cy]) await p.signIn('join');
    const ren = await bea.api('POST', T + '/feed', { do: 'renew' });
    const oldK = await get(k, '10.80.0.1'), newK = await get(ren.body.k, '10.80.0.2');
    ok('Renew: a new address, and the old one stops at once; the text stays', ren.status === 200 && ren.body.k !== k && oldK.status === 404 && newK.status === 200, J([ren.status, oldK.status, newK.status]));
    const cyOn = await cy.api('POST', T + '/feed', { do: 'on' }); await cy.api('POST', T + '/feed', { do: 'put', text: CAL('cy') });
    // what it shows is the feed's, kept on its row: a write with another choice is refused, with the feed's own (B4c, after review)
    const cySet = await cy.api('POST', T + '/feed', { do: 'put', text: CAL('cy'), fields: ['title'], set: true });
    const cyOld = await cy.api('POST', T + '/feed', { do: 'put', text: CAL('cy'), fields: [] }), cyBad = await cy.api('POST', T + '/feed', { do: 'put', text: CAL('cy'), fields: ['secret'] });
    ok('a write with a choice of fields other than the feed\'s is refused (conflict), naming the feed\'s; a field that is none is bad-request', cySet.status === 200 && J(cySet.body.feed.fields) === '["title"]' && cyOld.status === 409 && cyOld.body.error === 'conflict' && J(cyOld.body.fields) === '["title"]' && cyBad.status === 400, J([cySet, cyOld, cyBad.status]));
    const off = await bea.api('POST', T + '/feed', { do: 'off' }), gone = await get(ren.body.k, '10.80.0.3');
    ok('Off deletes it: the address answers not-found', off.status === 200 && off.body.feed.on === false && gone.status === 404, J([off.body, gone.status]));

    /* ---- leaving or removed, the team deleted ---- */
    ok('(another member\'s feed is there)', (await get(cyOn.body.k, '10.81.0.1')).status === 200);
    await ada.sync();
    const rm = await ada.post('remove', { mid: cy.mid }); await ada.sync();
    const after = await get(cyOn.body.k, '10.81.0.2'), left = await org.peek({ team: ada.tid });
    ok('a member removed from the team: their feed is deleted with them', rm.status === 200 && after.status === 404 && left.count.feeds === 0, J([rm.status, after.status, left.count.feeds]));
    // a guest whose time runs out (B2's lapse): their feed goes at once, as a removed member's does, not only when it is next read
    const gprep = await ada.api('POST', T + '/invite/prepare', { email: 'gus.feed@example.com', role: 'guest' }), gmid = 'm_' + require('crypto').randomBytes(12).toString('base64url').slice(0, 16);
    const ginv = await ada.post('invite', { mid: gmid, ah: gprep.body.ah, pages: ['bookings'], exp: org.now() + 14 * 86400e3, role: 'guest', until: org.now() + 2 * 86400e3 });
    const gus = await org.person('gus.feed@example.com'); await gus.signIn('join'); await gus.join(ada.tid, gmid); await ada.sync(); await ada.admit(gus.req, 'admin'); await gus.joined(); await gus.sync();
    const gOn = await gus.api('POST', T + '/feed', { do: 'on' }), gPut = await gus.api('POST', T + '/feed', { do: 'put', text: CAL('gus') });
    const gBefore = (await org.peek({ team: ada.tid })).count.feeds;
    await org.skew(3 * 86400e3 + 120e3); await ada.signIn('join'); await ada.sync();   // (the clock is set, not moved by: a day already)
    const lapse = await ada.post('lapse', { mid: gmid }), gAfter = (await org.peek({ team: ada.tid })).count.feeds;
    ok('a guest whose time ran out: their feed is deleted as they go, before anything reads it', ginv.status === 200 && gOn.status === 200 && gPut.status === 200 && gBefore === 1 && lapse.status === 200 && gAfter === 0, J([ginv.status, gOn.status, gPut.status, gBefore, lapse.status, gAfter]));
    const off2 = await startOrg({ root: ROOT, vars: {} }), dark = await off2.fetch('/org/cal/' + ada.tid + '/' + k, { raw: true }); await off2.stop();
    ok('with ORG unset, the address answers 503 not-ready like every /org address', dark.status === 503);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    if (org) await org.stop();
  }
})();
