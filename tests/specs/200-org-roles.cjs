// Vdex for Organisations, roles beyond admin and member (B2, idea 4): a freelancer and a guest. What each may open is
// which scope keys their devices are given (the log's grants, js/org/log.js); what each may change is what a signed
// write by them is taken for, by the server and by every device (proto.js mayWriteKind, mayPost; envelope.js). A guest
// is in until a time, after which any device of the team takes them out (`lapse`), and the server already refuses them.
// Guests take no seat, up to LIMITS.guestsFree (10), each in for at most LIMITS.guestDays (45), which the admin may
// extend. Through the real routes of the real Worker in workerd.
const path = require('path'), fs = require('fs'), os = require('os');
const { execFileSync } = require('child_process');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, guestsFree: 2 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const DAY = 86400e3;
const rid22 = () => require('crypto').randomBytes(16).toString('base64url').slice(0, 22);

// An invitation with a role (the harness's invite() makes members only).
async function invite(admin, email, pages, more = {}) {
  const org = admin.org, prep = await admin.api('POST', '/t/' + admin.tid + '/invite/prepare', { email, ...(more.role ? { role: more.role } : {}) });
  if (prep.status !== 200) return { res: prep };
  const mid = 'm_' + rid22().slice(0, 16), body = { mid, ah: prep.body.ah, pages: [...pages], exp: org.now() + 14 * DAY, ...more };
  const res = await admin.post('invite', body);
  return { mid, res };
}
async function joinAs(org, admin, email, pages, more) {
  const inv = await invite(admin, email, pages, more); if (inv.res.status !== 200) return { inv };
  const p = await org.person(email); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync();
  const a = await admin.admit(p.req, 'admin'); await p.joined(); await p.sync();
  return { p, inv, a };
}

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const { proto, log, envelope } = org.K;
    ok('the roles are admin, member, freelancer and guest; a freelancer and a guest write no record, and a guest sends no message',
      J(proto.ROLES) === J(['admin', 'member', 'freelancer', 'guest']) && proto.mayWriteKind('member', 'booking') && !proto.mayWriteKind('freelancer', 'booking') && !proto.mayWriteKind('guest', 'gear') && !proto.mayWriteKind('freelancer', 'dev')
      && typeof proto.mayPost === 'function' && proto.mayPost('freelancer') && !proto.mayPost('guest'), J(proto.ROLES));
    ok('the scopes each role holds: a freelancer none (the team\'s key with chat), a guest only the pages given, never Money',
      J(proto.scopesFor('freelancer', [])) === '[]' && J(proto.scopesFor('freelancer', [], true)) === '["team"]' && J(proto.scopesFor('guest', ['gear', 'money', 'bookings'])) === '["bookings","gear"]'
      && J(proto.scopesFor('member', ['gear'])) === '["team","gear"]', J(proto.scopesFor('guest', ['gear'])));

    // ---- a team that uses no role writes and reads exactly what it did before
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-roles-')), old = path.join(tmp, 'js/org');
    fs.mkdirSync(old, { recursive: true });
    for (const f of ['log.js', 'proto.js', 'keys.js']) fs.writeFileSync(path.join(old, f), execFileSync('git', ['show', '41e00a6:js/org/' + f], { cwd: REPO }));
    const oldLog = await import(path.join(old, 'log.js'));
    await org.trialClear('zed.roles@example.com'); const zed = await org.person('zed.roles@example.com'); await zed.signIn('start'); await zed.startTeam({ scopes: proto.BASE_SCOPES });   // (the scopes of the build before: a team made before the clients scope, Contacts 1.8.0)
    const zj = await joinAs(org, zed, 'pa.roles@example.com', ['bookings']), pa = zj.p; if (!pa) throw new Error('no join ' + J(zj.inv.res) + J(zed.tid));
    await zed.post('pages', { mid: pa.mid, pages: ['bookings', 'money'] }); await zed.rotate('money');
    await invite(zed, 'qa.roles@example.com', ['gear']); await zed.post('remove', { mid: pa.mid });
    let s0 = null, s1 = null, same = true;
    for (const e of zed.entries) { s0 = await oldLog.reduce(s0, e); s1 = await log.reduce(s1, e); if (JSON.stringify(s0) !== JSON.stringify(s1) && same) { same = false; console.log('DIFF', e.op, JSON.stringify(s0), JSON.stringify(s1)); } }
    ok('a log without roles gives the same state, letter for letter, under the build before roles (' + zed.entries.length + ' entries)', same && zed.entries.length >= 6, zed.entries.length);
    await org.trialClear('ada.roles@example.com'); const ada = await org.person('ada.roles@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;

    // ---- what the log takes
    r = await invite(ada, 'f1.roles@example.com', ['bookings'], { role: 'freelancer' });
    ok('a freelancer given a page is refused (pages)', r.res.status === 422 && r.res.body.why === 'pages', J(r.res));
    r = await invite(ada, 'g1.roles@example.com', ['bookings', 'money'], { role: 'guest', until: org.now() + 3 * DAY });
    ok('a guest given Money is refused (pages)', r.res.status === 422 && r.res.body.why === 'pages', J(r.res));
    r = await invite(ada, 'g2.roles@example.com', ['gear'], { role: 'guest' });
    ok('a guest without an end is refused (format)', r.res.status === 422 && r.res.body.why === 'format', J(r.res));
    r = await invite(ada, 'g3.roles@example.com', ['gear'], { role: 'guest', until: org.now() + (proto.LIMITS.guestDays + 1) * DAY });
    ok('a guest in for longer than ' + proto.LIMITS.guestDays + ' days is refused (expired)', r.res.status === 422 && r.res.body.why === 'expired', J(r.res));
    r = await invite(ada, 'm1.roles@example.com', ['gear'], { until: org.now() + DAY });
    ok('an end for anyone but a guest is refused (format)', r.res.status === 422 && r.res.body.why === 'format', J(r.res));
    r = await invite(ada, 'm2.roles@example.com', ['gear'], { role: 'guest', chat: true, until: org.now() + DAY });
    ok('the team\'s chat for anyone but a freelancer is refused (format)', r.res.status === 422 && r.res.body.why === 'format', J(r.res));
    r = await invite(ada, 'm3.roles@example.com', ['gear'], { role: 'admin' });
    ok('an invitation never makes an admin (format)', r.res.status === 422 && r.res.body.why === 'format', J(r.res));

    // ---- a member, a freelancer, a freelancer with chat and a guest
    const bea = (await joinAs(org, ada, 'bea.roles@example.com', ['bookings', 'money'])).p;
    const fx = await joinAs(org, ada, 'fred.roles@example.com', [], { role: 'freelancer' }), fred = fx.p;
    const cx = await joinAs(org, ada, 'cat.roles@example.com', [], { role: 'freelancer', chat: true }), cat = cx.p;
    const until = org.now() + 2 * DAY, gx = await joinAs(org, ada, 'gus.roles@example.com', ['gear'], { role: 'guest', until }), gus = gx.p;
    await ada.sync();
    ok('the freelancer is let in, holds no key and is given none', fred && fred.state && fred.state.members[fred.mid].role === 'freelancer' && J(log.scopesOf(fred.state, fred.did)) === '[]' && Object.keys(fred.ring).length === 0, J(fx.a && fx.a.status) + J(fred && fred.ring));
    ok('the freelancer with chat holds the team\'s key only', cat && J(Object.keys(cat.ring)) === '["team"]' && J(log.scopesOf(cat.state, cat.did)) === '["team"]', J(cat && Object.keys(cat.ring)));
    ok('the guest holds the key of the page given, and until when', gus && J(Object.keys(gus.ring)) === '["gear"]' && gus.state.members[gus.mid].until === until, J(gus && Object.keys(gus.ring)));

    // what each is sent
    await ada.push('booking:b1', { id: 'b1', title: 'TEAM-SECRET shoot', date: '2027-01-05' });
    await ada.push('gear:g1', { id: 'g1', name: 'Camera A' });
    await ada.push('dir:' + bea.mid, { name: 'Bea', email: 'bea.roles@example.com' });
    for (const p of [fred, cat, gus]) { p.recs = {}; p.cursor = ''; await p.sync(); }
    const kinds = p => Object.values(p.recs).map(x => x.s).sort().join(',');
    ok('a pull gives the freelancer no record at all', fred.last && fred.last.recs.length === 0 && kinds(fred) === '', kinds(fred));
    ok('…the freelancer with chat only the team\'s records (the member list comes with the team\'s chat)', !/bookings|gear/.test(kinds(cat)) && /team/.test(kinds(cat)), kinds(cat));
    ok('…the guest only the page given', kinds(gus) === 'gear', kinds(gus));

    // ---- what each may write
    let g = await gus.push('gear:g1', { id: 'g1', name: 'Camera A (guest was here)' }, { base: 1 });
    ok('the server takes no record from a guest, even of a page they hold', g.result && g.result.error === 'forbidden', J(g.result));
    // …and a device refuses one that came by another way (a server that stored it anyway)
    const item = g.item, cx2 = ada.ctx(); let refused = null;
    try { await envelope.openRecord({ ...item, k: item.k }, { ...cx2, floor: () => 0, held: () => null }); } catch (e) { refused = e.code; }
    ok('…and every device refuses a record a guest signed (writer)', refused === 'writer', refused);
    g = await cat.push('dir:' + bea.mid, { name: 'renamed', email: 'x@example.com' }, { base: 1 });
    ok('the server takes no record from a freelancer over one someone else wrote (since B4b a freelancer in the team\'s chat makes their own days and requests only: fown.mjs)', g.result && g.result.error === 'forbidden', J(g.result));
    // ---- the approvals floor (§15.15): a freelancer is held to it like anyone who writes; a guest is not told it
    { const R = proto.PLAN_READS, on = await ada.push('team:main', { id: 'main', name: 'Roles' }, { reads: R, floor: R });
      const fOld = await cat.push('avail:' + cat.mid, { id: cat.mid, days: [] }), fNew = await cat.push('avail:' + cat.mid, { id: cat.mid, days: [] }, { reads: R });
      const says = async p => ((await p.api('GET', T + '/sync')).body || {}).floor, seen = [await says(bea), await says(cat), await says(gus), await says(fred)];
      const off = await ada.push('team:main', { id: 'main', name: 'Roles' }, { reads: R, floor: 0 });
      ok('with the approvals floor set, a freelancer\'s older Vdex is refused (proto, floor) and an updated one writes; a member and a freelancer in the team\'s chat are told the floor; a guest is not, nor a freelancer without the team\'s key (it would tell them the team needs approvals)', on.result.ok === true && fOld.result.error === 'proto' && fOld.result.why === 'floor' && fNew.result.ok === true && J(seen) === J([R, R, null, null]) && off.result.ok === true, J([on.result, fOld.result, fNew.result, seen, off.result])); }
    let m = await cat.say('g', 'hello from the freelancer');
    ok('a freelancer with the team\'s chat writes in it', m.status === 200, J(m));
    // ---- a department's chat is the admin's and members': never a freelancer's, even one with the team's chat (key)
    const dRoom = 'd.' + rid22(), dSaid = await ada.say(dRoom, 'TEAM-SECRET to the department');
    m = await cat.say(dRoom, 'hello from the freelancer');
    ok('a freelancer with the team\'s chat cannot write in a department\'s (forbidden); the admin can', dSaid.status === 200 && m.status === 403 && m.body.error === 'forbidden', J([dSaid.status, m]));
    const dPage = await cat.api('GET', T + '/room/' + dRoom), aPage = await ada.api('GET', T + '/room/' + dRoom);
    ok('…nor read its history (not-found), which the admin reads', dPage.status === 404 && aPage.status === 200 && aPage.body.msgs.length === 1, J([dPage, aPage.status]));
    r = await cat.api('POST', T + '/files', { room: dRoom, size: 10, n: 1 });
    ok('…nor send a file to it', r.status === 403, J(r));
    await cat.api('POST', T + '/read', { marks: { [dRoom]: 1 } }); await cat.sync();
    ok('…and their pull lists no department room (General only)', cat.last && Array.isArray(cat.last.rooms) && !cat.last.rooms.some(x => x.room.startsWith('d.')) && cat.last.rooms.some(x => x.room === 'g'), J(cat.last && cat.last.rooms));
    let exp = { more: true, cursor: '' }, expRooms = [];
    for (let i = 0; i < 20 && exp.more; i++) { const q = await cat.api('GET', T + '/export' + (exp.cursor ? '?cursor=' + encodeURIComponent(exp.cursor) : '')); if (q.status !== 200) { expRooms.push('status ' + q.status); break; } exp = q.body; expRooms.push(...exp.msgs.map(x => x.room), ...(exp.rooms || []).map(x => x.room)); }
    ok('…nor does Download everything give them its messages', !expRooms.some(x => String(x).startsWith('d.')) && expRooms.includes('g'), J(expRooms));
    gus.ring.team = cat.ring.team; // (a guest that somehow had the key)
    m = await gus.say('g', 'hello from the guest');
    ok('the server takes no message from a guest', m.status === 403 && m.body.error === 'forbidden', J(m));
    r = await gus.api('POST', T + '/files', { room: 'g', size: 10, n: 1 });
    ok('…nor a file', r.status === 403, J(r));
    delete gus.ring.team;
    const env = await (async () => { const { envelope: E } = org.K; return E.sealMessage({ tid: ada.tid, me: gus.dev, head: gus.head, ring: { team: cat.ring.team }, room: 'g', id: rid22(), ver: 1, after: [0, '', ''], mid: gus.mid, text: 'x', mentions: [], files: [], at: org.now() }); })();
    refused = null; try { await envelope.openMessage({ ...env, seq: 99, mid: gus.mid }, { ...ada.ctx(), heldMsg: () => null, floorMsg: () => 0 }); } catch (e) { refused = e.code; }
    ok('…and every device refuses a message a guest signed (writer)', refused === 'writer', refused);

    // ---- seats: a guest takes none; LIMITS.guestsFree of them at most
    let bill = await ada.api('GET', T + '/billing');
    ok('the freelancers take seats and the guest does not', bill.status === 200 && bill.body.members === 3, J(bill.body));
    await org.hooks({ maySeat: 'seats' }); // every seat used
    r = await invite(ada, 'g6.roles@example.com', ['bookings']);
    ok('with every seat used, a member\'s invitation is refused at invite/prepare (seats)', r.res.status === 402 && r.res.body.error === 'seats', J(r.res));
    r = await invite(ada, 'g4.roles@example.com', [], { role: 'guest', until: org.now() + DAY });
    await org.hooks({ reset: true });
    ok('a second guest (the cap is 2 here) is let in, though every seat is used (invite/prepare knows the role)', r.res.status === 200, J(r.res));
    r = await invite(ada, 'g5.roles@example.com', [], { role: 'guest', until: org.now() + DAY });
    ok('…a third is refused (seats, why guests)', r.res.status === 402 && r.res.body.error === 'seats' && r.res.body.why === 'guests', J(r.res));
    r = await ada.post('pages', { mid: bea.mid, pages: [], role: 'guest', until: org.now() + DAY });
    ok('…and so is a member made a guest past the cap', r.status === 402 && r.body.why === 'guests', J(r));

    // ---- a change of role takes keys away, as a page taken away does
    r = await ada.post('pages', { mid: bea.mid, pages: [], role: 'freelancer' });
    ok('the admin makes a member a freelancer', r.status === 200 && ada.state.members[bea.mid].role === 'freelancer', J(r));
    ok('…every key she held is due to change, and the server holds no wrap of them for her devices', ['team', 'bookings', 'money'].every(s => ada.state.scopes[s].due) && !ada.state.scopes.gear.due, J(Object.fromEntries(Object.entries(ada.state.scopes).map(([s, v]) => [s, v.due]))));
    await bea.sync(); bea.recs = {}; bea.cursor = ''; await bea.sync();
    ok('…and her next pull gives her no record', bea.last && bea.last.recs.length === 0 && J(log.scopesOf(bea.state, bea.did)) === '[]', J(bea.last && bea.last.recs.length));

    // ---- a guest's time runs out
    ok('before the end, no device is asked to take the guest out', !log.dueFor(ada.state, ada.did, org.now()).some(d => d.mid === gus.mid));
    await org.skew(2 * DAY + 60e3);
    r = await gus.sync();
    ok('past the end, the server refuses the guest before any device has said so (expired)', r.status === 410 && r.body.error === 'expired', J(r));
    const due = log.dueFor(ada.state, ada.did, org.now());
    ok('…any device of the team is asked to take them out (lapse)', due.some(d => d.do === 'lapse' && d.mid === gus.mid), J(due));
    await fred.sync(); r = await fred.post('lapse', { mid: gus.mid });
    ok('…and a freelancer\'s device may: the guest is gone, and the key they held is due', r.status === 200 && fred.state.members[gus.mid].state === 'gone' && fred.state.scopes.gear.due, J(r));
    await ada.sync();
    r = await gus.sync();
    ok('…then the guest is told they are removed', r.status === 403 && r.body.error === 'removed', J(r));
    // ---- the email summary counts only what each can see: no team chat for a freelancer without it (review, 10 Dec)
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: '10' } });
    const dF = await fred.api('POST', T + '/digest', { how: 'daily', email: fred.email }), dC = await cat.api('POST', T + '/digest', { how: 'daily', email: cat.email });
    await ada.sync(); await ada.rotate('team'); const said1 = await ada.say('g', 'TEAM-SECRET to everyone', { after: ada.rooms.g }); await ada.say(dRoom, 'TEAM-SECRET to the department again', { after: ada.rooms[dRoom] });
    await org.flush(); await org.skew(3 * DAY + 2 * 3600e3);
    await org.alarm({ team: ada.tid }); await org.alarm({ team: ada.tid }); await org.settle();
    const sums = p => org.mail.filter(x => x.to === p.email && /What is new in your team/.test(x.subject));
    ok('a freelancer with the team\'s chat is told of its new message (not the department\'s); one without it is sent nothing of it', dF.status === 200 && dC.status === 200 && sums(cat).length === 1 && /: 1 new message\./.test(sums(cat)[0].text) && said1.status === 200 && sums(fred).length === 0, J([said1.status, dF.status, dC.status, sums(cat).map(x => x.text), sums(fred).map(x => x.text)]));
    await fred.api('POST', T + '/digest', { how: 'off' }); await cat.api('POST', T + '/digest', { how: 'off' }); await org.set({ vars: { ORG_DIGESTS_PER_DAY: '0' } });
    // a lapse that comes too early is refused, by the reducer and by the server
    const early = await joinAs(org, ada, 'gia.roles@example.com', [], { role: 'guest', until: org.now() + DAY });
    r = early.p ? await ada.post('lapse', { mid: early.p.mid }) : { status: 0 };
    ok('a guest is not taken out before the end (time)', r.status === 422 && r.body.why === 'time', J(r));
    // ---- extending a guest (the owner's decision of 10 December 2026): the admin's pages entry moves the end, at most 45
    // days from then; the guest's devices go on past the old end, and nobody takes them out at it
    const gia = early.p; await ada.sync();
    ok('a guest whose end is within 7 days is one their admin is asked about (guestsEnding); not 8 days before, and never a member', typeof log.guestsEnding === 'function' && J(log.guestsEnding(ada.state, org.now()).map(x => x.mid)) === J([gia.mid]) && J(log.guestsEnding(ada.state, ada.state.members[gia.mid].until - 8 * DAY)) === '[]' && J(log.guestsEnding(ada.state, ada.state.members[gia.mid].until + 1)) === '[]', J(typeof log.guestsEnding === 'function' && log.guestsEnding(ada.state, org.now())));
    r = await ada.post('pages', { mid: gia.mid, pages: [], role: 'guest', until: org.now() + 46 * DAY });
    ok('…an extension past 45 days from now is refused (expired)', r.status === 422 && r.body.why === 'expired', J(r));
    const longer = org.now() + 45 * DAY - 60e3; r = await ada.post('pages', { mid: gia.mid, pages: [], role: 'guest', until: longer });
    ok('…45 days from now is taken', r.status === 200 && ada.state.members[gia.mid].until === longer, J(r));
    await org.skew(DAY + 60e3);
    r = await gia.sync();
    ok('…past the old end the guest\'s devices go on (the server reads the new end)', r.status === 200, J(r));
    r = await ada.post('lapse', { mid: gia.mid });
    ok('…no device is asked to take them out at it, and a lapse is refused (time)', !log.dueFor(ada.state, ada.did, org.now()).some(d => d.mid === gia.mid) && r.status === 422 && r.body.why === 'time', J(r));

    let oldSays = null; try { let s = null; for (const e of ada.entries) s = await oldLog.reduce(s, e); } catch (e) { oldSays = e.code; }
    ok('…and a log with a freelancer is refused by that build (format): roles are given only once every device reads them', oldSays === 'format', oldSays);
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (org) await org.stop(); }
})();
