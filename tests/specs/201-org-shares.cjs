// Vdex for Organisations, bookings shared with a freelancer or a guest (B2, idea 4; design §13.7). They hold no key of
// the Bookings page: an admin's device seals each booking they may see to each of their devices and signs it; the server
// keeps it and gives it only to them; their device opens only what an admin's device of its own log signed. Through the
// real routes of the real Worker in workerd, with js/org/shares.js as a device runs it.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 86400e3;
const rid22 = () => require('crypto').randomBytes(16).toString('base64url').slice(0, 22);

async function invite(admin, email, pages, more = {}) {
  const prep = await admin.api('POST', '/t/' + admin.tid + '/invite/prepare', { email });
  const mid = 'm_' + rid22().slice(0, 16), res = await admin.post('invite', { mid, ah: prep.body.ah, pages: [...pages], exp: admin.org.now() + 14 * DAY, ...more });
  return { mid, res };
}
async function joinAs(org, admin, email, pages, more) {
  const inv = await invite(admin, email, pages, more); if (inv.res.status !== 200) throw new Error('invite ' + J(inv.res));
  const p = await org.person(email); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync();
  await admin.admit(p.req, 'admin'); await p.joined(); await p.sync();
  return p;
}
// A second device of the same person, let in by the admin.
async function second(org, admin, p) {
  const d = await org.person(p.email); await d.signIn('join'); d.tid = p.tid; d.mid = p.mid;
  d.req = await d.request(p.tid, p.mid); const r = await d.api('POST', '/join', { tid: p.tid, mid: p.mid, req: d.req });
  if (r.status !== 200) throw new Error('second ' + J(r)); await admin.sync(); await admin.admit(d.req, 'admin'); await d.joined(); return d;
}

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const S = await import(path.join(ROOT, 'js/org/shares.js'));
    const { keys } = org.K;
    const booking = { id: 'b1', title: 'TEAM-SECRET shoot', client: 'Acme', date: '2027-01-05', notes: 'bring the long lens', crew: ['c1', 'c2'], crewCall: { c1: '07:00' }, gear: ['g1'], venueId: 'v1',
      stakeholders: [{ name: 'Client Cath', phone: '0700 000 000' }], hires: [{ id: 'h1', name: 'Hired Hal', phone: '0711' }], checks: { x: 1 }, quote: { lines: [{ price: 999 }] } };
    const content = S.shareOf(booking, { crew: id => ({ c1: { name: 'Fred', role: 'Gaffer', rate: 400, phone: '0799' }, c2: { name: 'Bea', role: 'DoP' } })[id], venue: () => ({ name: 'Studio 4', address: '1 Road', contact: 'Vic' }), gear: () => ({ name: 'Camera A', value: 9000 }), team: 'TEAM' });
    const text = JSON.stringify(content);
    ok('what a booking becomes for them: its own fields, the crew by name, role and call, the venue\'s name and address, the gear by name',
      content.title === 'TEAM-SECRET shoot' && content.notes === 'bring the long lens' && J(content.crew) === J([{ name: 'Fred', role: 'Gaffer', call: '07:00', status: '' }, { name: 'Bea', role: 'DoP', call: '', status: '' }]) && J(content.venue) === J({ name: 'Studio 4', address: '1 Road' }) && J(content.gear) === '["Camera A"]', text);
    ok('…never money, rates, phones, stakeholders, hired people\'s details or another page\'s ids', !/999|400|9000|0799|0700|0711|Cath|Hal|Vic|"c1"|"g1"|"v1"|quote|checks/.test(text), text);

    await org.trialClear('ada.share@example.com');
    const ada = await org.person('ada.share@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const bea = await joinAs(org, ada, 'bea.share@example.com', ['bookings']);
    const fred = await joinAs(org, ada, 'fred.share@example.com', [], { role: 'freelancer' });
    const gus = await joinAs(org, ada, 'gus.share@example.com', [], { role: 'guest', until: org.now() + 5 * DAY });
    const fred2 = await second(org, ada, fred); await fred.sync(); await ada.sync();

    const want = S.wanted(ada.state, mid => ({ [fred.mid]: { crew: 'c1' }, [gus.mid]: { shares: ['b2', 'nope'] } })[mid], [booking, { id: 'b2', crew: ['c2'] }, { id: 'b3', crew: ['c1'] }]);
    ok('who is shared what: a freelancer every booking their crew card is on, a guest the bookings the admin picked (that exist); never a member',
      Object.keys(want).length === 2 && J(want[fred.mid]) === J(['b1', 'b3']) && J(want[gus.mid]) === J(['b2']), J(want)); // (in whatever order the members come)

    const devs = p => Object.fromEntries(Object.entries(ada.state.members[p.mid].devices).map(([d, v]) => [d, v.dh]));
    const blind = ada.ring.bookings.blind;
    const item = await S.seal({ tid: ada.tid, me: ada.dev, mid: fred.mid, devices: devs(fred), content, blind, bid: 'b1', at: org.now() });
    ok('the server sees an opaque id and tag, and no word of the booking', /^[A-Za-z0-9_-]{22}$/.test(item.id) && /^[A-Za-z0-9_-]{22}$/.test(item.tag) && !/TEAM-SECRET|Fred|Acme|long lens/.test(item.ct + item.id), item.ct.slice(0, 200));
    r = await bea.api('POST', T + '/shares', { put: [item] });
    ok('a member cannot share (forbidden)', r.status === 403, J(r));
    r = await ada.api('POST', T + '/shares', { put: [{ ...item, at: item.at + 1 }] });
    ok('a share whose signature does not cover it is refused (forbidden)', r.status === 403, J(r));
    const toBea = await S.seal({ tid: ada.tid, me: ada.dev, mid: bea.mid, devices: devs(bea), content, blind, bid: 'b1', at: org.now() });
    r = await ada.api('POST', T + '/shares', { put: [toBea] });
    ok('nothing is shared with a member (they hold the page: not-found)', r.status === 404, J(r));
    const usage0 = (await ada.sync()).body.usage.text;
    r = await ada.api('POST', T + '/shares', { put: [item] });
    ok('the admin\'s device shares a booking with a freelancer', r.status === 200 && r.body.taken === 1, J(r));
    ok('…and it counts against the team\'s room for text', (await ada.sync()).body.usage.text === usage0 + item.ct.length);

    const ctx = p => ({ tid: p.tid, me: p.dev, state: p.state });
    r = await fred.api('GET', T + '/shares?since=0');
    const got = r.body.shares || [], opened = got.length === 1 ? await S.open({ ...ctx(fred), item: got[0] }) : null;
    ok('the freelancer is given it and opens it on each of their devices', r.status === 200 && opened && opened.title === 'TEAM-SECRET shoot' && J(await S.open({ ...ctx(fred2), item: got[0] })) === J(opened), J(r.body));
    r = await gus.api('GET', T + '/shares?since=0');
    ok('the guest is given nothing made for another', r.status === 200 && r.body.shares.length === 0, J(r.body));
    gus.state = fred.state;
    ok('…and could not open it if given it (no key sealed for their device)', (await S.open({ ...ctx(gus), item: got[0] })) === null);
    r = await bea.api('GET', T + '/shares?all=1');
    ok('only the admin may list every share', r.status === 403, J(r));
    r = await ada.api('GET', T + '/shares?all=1');
    ok('…the admin\'s list holds members, ids and tags, never bytes', r.status === 200 && J(r.body.all) === J([{ mid: fred.mid, id: item.id, tag: item.tag }]), J(r.body));
    r = await ada.api('GET', T + '/shares?all=1');
    ok('…at most once a minute for the whole team (it reads every share: what bounds its cost, §16.3)', r.status === 429 && r.body.error === 'busy', J(r));
    let skewed = 0; const later = () => org.skew(skewed += 61e3);

    // a share signed by anyone but an admin's device is not opened
    const forged = await S.seal({ tid: ada.tid, me: bea.dev, mid: fred.mid, devices: devs(fred), content: { ...content, title: 'forged' }, blind, bid: 'b1', at: org.now() });
    ok('a device opens no share a member signed, whatever the server says', (await S.open({ ...ctx(fred), item: { ...forged, by: bea.did, c: 9 } })) === null);
    ok('…nor one that was changed', (await S.open({ ...ctx(fred), item: { ...got[0], ct: got[0].ct.replace(/"v":1/, '"v":1 ') } })) === null);

    // an older version does not replace a newer one; a deletion leaves a mark the device follows
    const newer = await S.seal({ tid: ada.tid, me: ada.dev, mid: fred.mid, devices: devs(fred), content: { ...content, title: 'moved' }, blind, bid: 'b1', at: org.now() + 5 });
    await ada.api('POST', T + '/shares', { put: [newer] }); r = await ada.api('POST', T + '/shares', { put: [item] });
    ok('an older version of a share is not taken over a newer', r.status === 200 && r.body.taken === 0, J(r.body));
    r = await fred.api('GET', T + '/shares?since=' + got[0].c);
    ok('…the device is given the newer one since its cursor', r.body.shares.length === 1 && (await S.open({ ...ctx(fred), item: r.body.shares[0] })).title === 'moved', J(r.body));
    const c1 = r.body.c;
    r = await ada.api('POST', T + '/shares', { del: [await S.unshare({ tid: ada.tid, me: ada.dev, mid: fred.mid, id: item.id, at: org.now() + 10 })] });
    r = await fred.api('GET', T + '/shares?since=' + c1);
    ok('a share taken away comes as gone, with no bytes', r.body.shares.length === 1 && r.body.shares[0].gone === true && r.body.shares[0].ct === undefined, J(r.body));

    // the member's shares go with them, or when they become a member
    const again = await S.seal({ tid: ada.tid, me: ada.dev, mid: fred.mid, devices: devs(fred), content, blind, bid: 'b9', at: org.now() + 20 });
    const toGus = await S.seal({ tid: ada.tid, me: ada.dev, mid: gus.mid, devices: devs(gus), content, blind, bid: 'b9', at: org.now() + 20 });
    await ada.api('POST', T + '/shares', { put: [again, toGus] });
    r = await ada.post('pages', { mid: fred.mid, pages: ['bookings'] });
    await later();
    let all = (await ada.api('GET', T + '/shares?all=1')).body.all;
    ok('a freelancer made a member: what was shared with them goes', r.status === 200 && J(all.map(a => a.mid)) === J([gus.mid]), J(all));
    r = await ada.post('remove', { mid: gus.mid });
    await later();
    all = (await ada.api('GET', T + '/shares?all=1')).body.all;
    ok('a guest removed: what was shared with them goes', r.status === 200 && all.length === 0, J(all));
    ok('…and the room it took is given back', (await ada.sync()).body.usage.text <= usage0 + 64 * 1024, (await ada.sync()).body.usage.text - usage0);
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (org) await org.stop(); }
})();
