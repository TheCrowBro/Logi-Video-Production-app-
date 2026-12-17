// Vdex for Organisations, client share links on the server (B5a, idea 18; docs/organisations-design.md §15.18): an admin
// or a member with Bookings makes one (Money only with Money; freelancers and guests none, nor members without Bookings);
// the server keeps only the sealed snapshot, a hash of the link's proof and what the list shows; the client page reads it
// only with the proof, with no-store, noindex and no-referrer; a passcode's wrong tries are counted per link and then
// stopped; reads are limited per link and misses per requester; the maker writes it again (same address), the maker or
// an admin revokes it (files and all, at once); it ends on its day; its maker's removal keeps it, frozen (unless their
// scopes no longer allowed it; files not yet sent are given back); a read-only team's links are frozen; caps a team and a booking; files count against the team's storage. Real routes of the real Worker.
const path = require('path');
const crypto = require('crypto');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000, clinkPerTeam: 5, clinkTrialTeam: 5, clinkPerBooking: 2, clinkTriesHour: 3, clinkGetsHour: 6, clinkMissesHour: 5, clinkPutsDay: 4 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const b64 = buf => Buffer.from(buf).toString('base64url');
const rid = () => b64(crypto.randomBytes(16));
const ph = proof => b64(crypto.createHash('sha256').update('vdex-org client proof v1\n' + proof).digest());

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const ada = await org.person('ada.cl@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const member = async (email, pages) => { const inv = await ada.invite(email, pages, { mail: false }), p = await org.person(email); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(p.req, 'admin'); await p.joined(); await p.sync(); return p; };
    const bea = await member('bea.cl@example.com', ['bookings']), cy = await member('cy.cl@example.com', ['crew']), dee = await member('dee.cl@example.com', ['bookings', 'money']);
    // Bookings on the server (a link's room is a booking's: the server knows its record, and that it is not deleted).
    const idOf = {}, bk = async id => { const room = 'b.' + (await ada.push('booking:' + id, { id, title: 'TEAM-SECRET ' + id, date: '2031-01-01' })).item.k; idOf[room] = id; return room; };
    const ROOM = await bk('r1'), ROOM2 = await bk('r2'), pool = []; for (let i = 0; i < 18; i++) pool.push(await bk('p' + i));
    const fresh = () => pool.shift();
    const link = (o = {}) => { const proof = o.proof || b64(crypto.randomBytes(32)), holder = b64(crypto.randomBytes(32)), cid = o.cid || rid(); return { proof, holder, cid, body: { do: 'make', cid, ph: ph(proof), ...(o.pass ? { kh: ph(holder) } : {}), pass: !!o.pass, money: !!o.money, parts: o.parts || ['schedule', 'location', ...(o.money ? ['money'] : []), ...(o.fsizes && o.fsizes.length ? ['files'] : [])], room: o.room === undefined ? ROOM : o.room, exp: org.now() + (o.days || 30) * 86400e3, ct: o.ct || 'SEALED-' + 'x'.repeat(200), mk: 'MK-sealed', fsizes: o.fsizes || [] } }; };
    // `holder`: what only a holder of the link's key sends besides the proof (a passcode link's); null sends none.
    const read = (l, proof = l.proof, ip = '10.66.0.' + (1 + Math.floor(Math.random() * 200)), i, holder = l.holder) => org.fetch('/org/c/' + ada.tid + '/' + l.cid + (i === undefined ? '' : '/' + i), { ip, headers: { ...(proof === null ? {} : { 'X-Vdex-Proof': proof }), ...(holder ? { 'X-Vdex-Holder': holder } : {}) }, raw: i !== undefined });

    /* ---- making ---- */
    const L1 = link();
    r = await bea.api('POST', T + '/clinks', L1.body);
    ok('a member with Bookings makes a client link', r.status === 200 && r.body.link && r.body.link.cid === L1.cid && r.body.link.views === 0 && r.body.link.mk === 'MK-sealed', J(r));
    const peek = await org.peek({ team: ada.tid });
    ok('the server keeps the sealed snapshot and a hash of the proof, never the proof', peek.count.clinks === 1 && !JSON.stringify(peek).includes(L1.proof), J(peek.count));
    const lst = await ada.api('GET', T + '/clinks');
    ok('an admin lists every link: who, when, what it shows, when it ends, views; not the maker\'s sealed note', lst.status === 200 && lst.body.links.length === 1 && lst.body.links[0].mid === bea.mid && J(lst.body.links[0].parts) === '["schedule","location"]' && lst.body.links[0].mk === undefined && lst.body.links[0].ct === undefined, J(lst));
    const noBook = await cy.api('POST', T + '/clinks', link().body), noBookList = await cy.api('GET', T + '/clinks');
    ok('a member without Bookings makes none and lists none', noBook.status === 403 && noBookList.status === 403, J([noBook, noBookList.status]));
    const noMoney = await bea.api('POST', T + '/clinks', link({ money: true }).body), WM = link({ money: true, room: ROOM2 }), withMoney = await dee.api('POST', T + '/clinks', WM.body);
    ok('Money only by someone who holds Money', noMoney.status === 403 && withMoney.status === 200, J([noMoney, withMoney.status]));
    const beaList = await bea.api('GET', T + '/clinks'), deeList = await dee.api('GET', T + '/clinks'), adaList = await ada.api('GET', T + '/clinks');
    ok('a member sees only the links they made (not another\'s id, booking or views); an admin sees every link', beaList.status === 200 && beaList.body.links.length === 1 && beaList.body.links.every(l => l.mid === bea.mid) && deeList.body.links.length === 1 && deeList.body.links[0].mid === dee.mid && adaList.body.links.length === 2, J([beaList.body, deeList.body.links.length, adaList.body.links.length]));
    const bad = await Promise.all([link({ days: 500 }).body, { ...link().body, parts: ['schedule', 'secrets'] }, { ...link().body, money: true }, { ...link().body, extra: 1 }, { ...link().body, cid: 'short' }, { ...link().body, fsizes: [100] }].map(b => bea.api('POST', T + '/clinks', b)));
    const noKh = await bea.api('POST', T + '/clinks', { ...link({ pass: true }).body, kh: undefined }), khNoPass = await bea.api('POST', T + '/clinks', { ...link().body, kh: ph('h') });
    ok('a passcode link comes with the hash of its holder\'s proof, and only a passcode link', noKh.status === 400 && khNoPass.status === 400, J([noKh, khNoPass]));
    ok('refused: an end past the most days, a part that is none, money not ticked, a field that is none, a bad id, files not ticked', bad.every(x => x.status === 400), J(bad.map(x => x.status)));
    const noRoom = await bea.api('POST', T + '/clinks', { ...link().body, room: '' }), notBooking = await bea.api('POST', T + '/clinks', link({ room: 'b.' + 'Q'.repeat(22) }).body);
    ok('a link is of a booking: refused without its room (bad-request), and for a room that is no booking on the server (not-found)', noRoom.status === 400 && notBooking.status === 404, J([noRoom, notBooking]));
    const dup = await bea.api('POST', T + '/clinks', { ...link().body, cid: L1.cid });
    ok('an id already taken is refused (conflict)', dup.status === 409, J(dup));

    /* ---- reading ---- */
    const none = await read(L1, null), wrong = await read(L1, b64(crypto.randomBytes(32))), good = await read(L1);
    ok('without the proof, or with a wrong one: not-found', none.status === 404 && wrong.status === 404 && wrong.body.error === 'not-found', J([none, wrong]));
    ok('with the proof: the sealed snapshot, no-store, noindex, no-referrer, nosniff, framed by no one', good.status === 200 && good.body.ct === L1.body.ct && /no-store/.test(good.headers.get('cache-control')) && /noindex/.test(good.headers.get('x-robots-tag')) && good.headers.get('referrer-policy') === 'no-referrer' && good.headers.get('x-content-type-options') === 'nosniff' && /frame-ancestors 'none'/.test(good.headers.get('content-security-policy')), J([good.status, [...good.headers]]));
    const counted = (await ada.api('GET', T + '/clinks')).body.links.find(l => l.cid === L1.cid);
    ok('a read is counted: a number, nothing about who', counted.views === 1 && !/10\.66/.test(JSON.stringify(await org.peek({ team: ada.tid }))), J(counted));
    let last = null; for (let i = 0; i < 6; i++) last = await read(L1);
    ok('a link is read at most so many times an hour, whoever asks (busy)', last.status === 429, last.status);
    let miss = null; for (let i = 0; i < 6; i++) miss = await read({ cid: rid() }, b64(crypto.randomBytes(32)), '10.67.0.1');
    ok('a requester whose proofs open nothing is stopped after a few in an hour', miss.status === 429, miss.status);

    /* ---- a passcode: tries counted per link, then none ---- */
    const P = link({ pass: true, room: fresh() }); await bea.api('POST', T + '/clinks', P.body);
    const outs = []; for (let i = 0; i < 6; i++) outs.push((await read(P, b64(crypto.randomBytes(32)), '10.68.20.' + i, undefined, i % 2 ? null : b64(crypto.randomBytes(32)))).status);
    const stillOpens = await read(P, P.proof, '10.68.21.1');
    ok('someone with only its address (not its key) is told not-found whatever they send, and uses up none of its tries: its reader still opens it', outs.every(s => s === 404) && stillOpens.status === 200, J([outs, stillOpens.status]));
    const tries = []; for (let i = 0; i < 3; i++) tries.push((await read(P, b64(crypto.randomBytes(32)), '10.68.' + i + '.1')).status);
    const after = await read(P, P.proof, '10.68.9.1'), outsider = await read(P, b64(crypto.randomBytes(32)), '10.68.22.1', undefined, null);
    ok('a wrong passcode (from a holder of its key) is answered as any wrong proof (not-found); after the hour\'s tries even the right one waits (busy); someone without the key is still told only not-found', tries.every(s => s === 404) && after.status === 429 && after.body.retry > 0 && outsider.status === 404, J([tries, after, outsider.status]));
    await org.skew(3600e3 + 1000); for (const p of [ada, bea, cy, dee]) await p.signIn('join');
    const later = await read(P, P.proof, '10.68.10.1');
    ok('…and opens again the next hour', later.status === 200, later.status);

    /* ---- caps ---- */
    const L3 = link(), L4 = link();
    const third = await bea.api('POST', T + '/clinks', L3.body), fourthBooking = await bea.api('POST', T + '/clinks', L4.body);
    ok('at most so many links a booking (links-full)', third.status === 200 && fourthBooking.status === 409 && fourthBooking.body.error === 'links-full' && fourthBooking.body.why === 'booking', J([third.status, fourthBooking]));
    const fifthOk = await bea.api('POST', T + '/clinks', link({ room: fresh() }).body), fifth = await bea.api('POST', T + '/clinks', link({ room: fresh() }).body);
    ok('…and so many a team', fifthOk.status === 200 && fifth.status === 409 && fifth.body.why === 'team', J(fifth));
    await org.set({ limits: { clinkPerTeam: 50 } });
    const trialSixth = await bea.api('POST', T + '/clinks', link({ room: fresh() }).body);
    await org.set({ limits: { clinkPerTeam: 5 } });
    ok('…and a team on its trial (or unpaid) has the smaller cap, CLINK.trialTeam (an outsider\'s trial cannot make 50 links to be read)', trialSixth.status === 409 && trialSixth.body.why === 'team', J(trialSixth));

    /* ---- writing it again, revoking ---- */
    const putBody = { ...L1.body, do: 'put', ct: 'SEALED-NEW', mk: 'MK2' }; delete putBody.ph; delete putBody.pass;
    const notMine = await ada.api('POST', T + '/clinks', putBody), mine = await bea.api('POST', T + '/clinks', putBody), now1 = await read(L1, L1.proof, '10.69.0.1');
    ok('only its maker writes it again; the same address then serves the new snapshot', notMine.status === 403 && mine.status === 200 && now1.status === 200 && now1.body.ct === 'SEALED-NEW', J([notMine.status, mine, now1.status]));
    const passChange = await bea.api('POST', T + '/clinks', { ...putBody, ph: ph('x'.repeat(43)) });
    ok('a link\'s proof (its passcode) is its own: changing it needs a new link', passChange.status === 400, J(passChange));
    const revCy = await cy.api('POST', T + '/clinks', { do: 'revoke', cid: L3.cid }), revAdmin = await ada.api('POST', T + '/clinks', { do: 'revoke', cid: L3.cid });
    ok('a member who did not make it cannot revoke it; an admin can, at once', revCy.status === 403 && revAdmin.status === 200 && (await read(L3, L3.proof, '10.69.0.2')).status === 404, J([revCy.status, revAdmin.status]));

    /* ---- files ---- */
    await bea.api('POST', T + '/clinks', { do: 'revoke', cid: L1.cid }); await bea.api('POST', T + '/clinks', { do: 'revoke', cid: P.cid });
    const u0 = (await org.peek({ team: ada.tid })).usage.files;
    const F = link({ fsizes: [100, 50], room: fresh() }); const fm = await bea.api('POST', T + '/clinks', F.body);
    const uMade = (await org.peek({ team: ada.tid })).usage.files;
    const badSize = await bea.api('PUT', T + '/clinks/' + F.cid + '/0', Buffer.alloc(99, 1), { headers: { 'Content-Type': 'application/octet-stream' } });
    const notMaker = await ada.api('PUT', T + '/clinks/' + F.cid + '/0', Buffer.alloc(100, 1), { headers: { 'Content-Type': 'application/octet-stream' } });
    const put0 = await bea.api('PUT', T + '/clinks/' + F.cid + '/0', Buffer.alloc(100, 7), { headers: { 'Content-Type': 'application/octet-stream' } });
    ok('a file goes in only from its maker, at the size the link names', fm.status === 200 && badSize.status === 400 && notMaker.status === 403 && put0.status === 200, J([fm.status, badSize, notMaker.status, put0]));
    const u1 = (await org.peek({ team: ada.tid })).usage.files;
    ok('its files count against the team\'s storage from when the link is made (all their sizes held then), not only once sent', uMade - u0 === 150 && u1 - u0 === 150, J([u0, uMade, u1]));
    const f0 = await read(F, F.proof, '10.70.0.1', 0), f1 = await read(F, F.proof, '10.70.0.2', 1), fWrong = await read(F, b64(crypto.randomBytes(32)), '10.70.0.3', 0);
    ok('the client page reads it with the proof: bytes as sent, as an attachment of no type; one not sent yet, or without the proof, is not-found', f0.status === 200 && Buffer.compare(f0.body, Buffer.alloc(100, 7)) === 0 && f0.headers.get('content-type') === 'application/octet-stream' && /attachment/.test(f0.headers.get('content-disposition')) && f1.status === 404 && fWrong.status === 404, J([f0.status, [...f0.headers], f1.status, fWrong.status]));
    const keysOf = async () => (await org.fetch('/_test/bucket?prefix=' + encodeURIComponent('t/' + ada.tid + '/cl/'))).body;
    const before = await keysOf();
    await bea.api('POST', T + '/clinks', { do: 'revoke', cid: F.cid }); await new Promise(res => setTimeout(res, 300));
    const afterRev = await keysOf(), u2 = (await org.peek({ team: ada.tid })).usage.files;
    ok('revoked: its files leave the bucket and the team\'s storage', J(before).includes(F.cid) && !J(afterRev).includes(F.cid) && u2 === u0, J([before, afterRev, u2, u0]));

    /* ---- storage held when a link is made ---- */
    const uq = (await org.peek({ team: ada.tid })).usage.files; await org.set({ limits: { quotaFiles: uq + 150 } });
    const Q1 = link({ fsizes: [100], room: fresh() }), Q2 = link({ fsizes: [100], room: fresh() });
    const q1 = await bea.api('POST', T + '/clinks', Q1.body), q2 = await bea.api('POST', T + '/clinks', Q2.body);
    const q1up = await bea.api('PUT', T + '/clinks/' + Q1.cid + '/0', Buffer.alloc(100, 3), { headers: { 'Content-Type': 'application/octet-stream' } });
    await org.set({ limits: { quotaFiles: null } });
    ok('files are held against the quota when a link is made: a second link past it is refused before any byte is sent (so uploads at once cannot overrun it); the first one\'s file still goes in', q1.status === 200 && q2.body.error === 'quota-files' && q1up.status === 200, J([q1.status, q2, q1up.status]));
    await bea.api('POST', T + '/clinks', { do: 'revoke', cid: Q1.cid });
    ok('…and given back when the link goes', (await org.peek({ team: ada.tid })).usage.files === uq, J([(await org.peek({ team: ada.tid })).usage.files, uq]));

    /* ---- its booking deleted or archived ---- */
    const Droom = fresh(), D = link({ room: Droom }), Aroom = fresh(), A = link({ room: Aroom });
    await bea.api('POST', T + '/clinks', D.body); await bea.api('POST', T + '/clinks', A.body);
    const n0 = (await org.peek({ team: ada.tid })).count.clinks, t0 = (await org.peek({ team: ada.tid })).usage.text;
    const del = await ada.push('booking:' + idOf[Droom], null, { gone: true });
    const n1 = (await org.peek({ team: ada.tid })).count.clinks, t1 = (await org.peek({ team: ada.tid })).usage.text, dRead = await read(D, D.proof, '10.72.0.1');
    ok('its booking deleted (the record\'s tombstone): the link is deleted with it, at once, and its bytes freed; the address opens nothing', del.result && del.result.ok && 'b.' + del.item.k === Droom && n1 === n0 - 1 && t0 - t1 >= D.body.ct.length && dRead.status === 404, J([del.result, n0, n1, t0, t1, dRead.status]));
    const ab = { k: Aroom.slice(2), how: 'device', size: 10, at: org.now(), v: 0, keys: [await org.K.keys.blindOf(ada.ring.bookings.blind, 'arch:' + idOf[Aroom])] };
    const nA = (await org.peek({ team: ada.tid })).count.clinks;
    const arc = await ada.api('POST', T + '/archive', { ...ab, sig: await ada.dev.sign('archive', { t: ada.tid, ...ab }) });
    const n2 = (await org.peek({ team: ada.tid })).count.clinks, aRead = await read(A, A.proof, '10.72.0.2');
    ok('its booking archived: the link is deleted with it, at once', arc.status === 200 && n2 === nA - 1 && aRead.status === 404 && !(await ada.api('GET', T + '/clinks')).body.links.some(l => l.cid === A.cid), J([arc, n2, aRead.status]));

    /* ---- the end of a link, its maker, a read-only team ---- */
    const E = link({ days: 2, room: fresh() }); await bea.api('POST', T + '/clinks', E.body);
    const R = link({ room: fresh() }); await bea.api('POST', T + '/clinks', R.body);
    await org.hooks({ mayWrite: 'read-only' });
    const frozenMake = await dee.api('POST', T + '/clinks', link({ room: fresh() }).body), frozenRead = await read(R, R.proof, '10.71.0.1'), frozenRevoke = await dee.api('GET', T + '/clinks');
    ok('a read-only team: no link made or written, but its links are still served (frozen)', frozenMake.status === 402 && frozenRead.status === 200 && frozenRevoke.status === 200, J([frozenMake, frozenRead.status]));
    await org.hooks({ reset: true });
    // The device lock rule (B5d) keeps an older Vdex out of the team's data; the client page is no device of the team
    // and says nothing of what it reads, so a link is served while the rule is on (B5 joint review).
    const LR = org.K.proto.LOCK_READS; ada.reads = LR;
    const lockOn = await ada.push('team:main', { id: 'main', name: 'Links team' }, { lock: { on: true, max: 5, pin: 6, bio: 'any', at: org.now() } });
    const lockedOld = await dee.api('GET', T + '/clinks'), lockedRead = await read(R, R.proof, '10.71.0.4');
    const lockOff = await ada.push('team:main', { id: 'main', name: 'Links team' }, { lock: { on: false } }); delete ada.reads;
    ok('while the team\'s device lock rule is on, a device that does not say it reads it is kept out, but the client page still opens a link', lockOn.result && lockOn.result.ok === true && lockedOld.status === 426 && lockedRead.status === 200 && lockOff.result && lockOff.result.ok === true, J([lockOn.result, lockedOld.status, lockedRead.status, lockOff.result]));
    await org.skew(3 * 86400e3); for (const p of [ada, bea, cy, dee]) await p.signIn('join');
    const ended = await read(E, E.proof, '10.71.0.2');
    ok('a link past its end is not served, and goes', ended.status === 404 && !(await ada.api('GET', T + '/clinks')).body.links.some(l => l.cid === E.cid), ended.status);
    /* ---- its maker no longer in the team (the owner's decision, after B5a): their links stay, frozen ---- */
    // A current member who no longer holds Bookings: their links are not served (the re-check on every read).
    const eve = await member('eve.cl@example.com', ['bookings']), fae = await member('fae.cl@example.com', ['bookings']);
    const X = link({ room: fresh() }), Y = link({ room: fresh() });
    const xm = await eve.api('POST', T + '/clinks', X.body), ym = await fae.api('POST', T + '/clinks', Y.body);
    await ada.sync(); const evePages = await ada.post('pages', { mid: eve.mid, pages: ['crew'] });
    const xRead = await read(X, X.proof, '10.71.1.1');
    ok('a maker still in the team who no longer holds Bookings: their link is not served (checked again on every read), and goes', xm.status === 200 && evePages.status === 200 && xRead.status === 404 && !(await ada.api('GET', T + '/clinks')).body.links.some(l => l.cid === X.cid), J([xm.status, evePages.status, xRead.status]));
    // One whose Bookings was taken away and who then leaves before anything read or listed their links: those links
    // were no longer theirs to keep, so they go with the removal and are not kept as a departed maker's.
    await ada.sync(); await ada.post('pages', { mid: fae.mid, pages: ['crew'] });
    const n5 = (await org.peek({ team: ada.tid })).count.clinks;
    await ada.sync(); const rmFae = await ada.post('remove', { mid: fae.mid });
    const n6 = (await org.peek({ team: ada.tid })).count.clinks, yRead = await read(Y, Y.proof, '10.71.1.2');
    ok('…and a maker who had lost Bookings before they were removed: their links go with the removal, not kept', ym.status === 200 && rmFae.status === 200 && n6 === n5 - 1 && yRead.status === 404, J([ym.status, rmFae.status, n5, n6, yRead.status]));
    // One who held Bookings and Money, whose Money was taken away and who was then removed before anything read or
    // listed their links: the Money link goes with the removal (it was no longer theirs to keep), the plain one stays,
    // frozen; and a file of it not yet sent when they went is given back to the team's storage, never to come.
    const gil = await member('gil.cl@example.com', ['bookings', 'money']);
    const GM = link({ money: true, room: fresh() }), GP = link({ fsizes: [100, 50], room: fresh() });
    const gm = await gil.api('POST', T + '/clinks', GM.body), gp = await gil.api('POST', T + '/clinks', GP.body);
    const gp0 = await gil.api('PUT', T + '/clinks/' + GP.cid + '/0', Buffer.alloc(100, 5), { headers: { 'Content-Type': 'application/octet-stream' } });
    const gU0 = (await org.peek({ team: ada.tid })).usage.files;
    await ada.sync(); const gilPages = await ada.post('pages', { mid: gil.mid, pages: ['bookings'] });
    await ada.sync(); const rmGil = await ada.post('remove', { mid: gil.mid });
    const gMoney = await read(GM, GM.proof, '10.71.2.1'), gPlain = await read(GP, GP.proof, '10.71.2.2');
    const gSees = (await ada.api('GET', T + '/clinks')).body.links.filter(l => l.mid === gil.mid);
    ok('a maker whose Money was taken away and who was then removed at once: their Money link goes, their plain link stays, frozen', gm.status === 200 && gp.status === 200 && gilPages.status === 200 && rmGil.status === 200 && gMoney.status === 404 && gPlain.status === 200 && gSees.length === 1 && gSees[0].cid === GP.cid && gSees[0].gone === true && !gSees[0].money, J([gm.status, gp.status, gilPages.status, rmGil.status, gMoney.status, gPlain.status, gSees]));
    const gF0 = await read(GP, GP.proof, '10.71.2.3', 0), gF1 = await read(GP, GP.proof, '10.71.2.4', 1), gU1 = (await org.peek({ team: ada.tid })).usage.files;
    ok('…its file sent before they went still opens; one not yet sent is given back to the team\'s storage (it can never come now)', gp0.status === 200 && gF0.status === 200 && gF1.status === 404 && gU0 - gU1 === 50, J([gp0.status, gF0.status, gF1.status, gU0, gU1]));
    await ada.api('POST', T + '/clinks', { do: 'revoke', cid: GP.cid });
    const had = (await org.peek({ team: ada.tid })).count.clinks;
    await ada.sync(); const rm = await ada.post('remove', { mid: bea.mid });
    const left = await org.peek({ team: ada.tid });
    const kept = await read(R, R.proof, '10.71.0.3'), adaSees = (await ada.api('GET', T + '/clinks')).body.links.filter(l => l.mid === bea.mid);
    ok('its maker removed from the team: their links are kept, still served until they end, and an admin still sees them, marked as made by someone no longer in the team', rm.status === 200 && had === 3 && left.count.clinks === 3 && kept.status === 200 && kept.body.ct === R.body.ct && adaSees.length === 2 && adaSees.every(l => l.gone === true) && (await ada.api('GET', T + '/clinks')).body.links.filter(l => l.mid !== bea.mid).every(l => !l.gone), J([rm.status, had, left.count.clinks, kept.status, adaSees]));
    const rPut = { ...R.body, do: 'put', ct: 'SEALED-BY-ANOTHER', mk: 'MK3' }; delete rPut.ph; delete rPut.pass;
    const adaPut = await ada.api('POST', T + '/clinks', rPut), afterPut = await read(R, R.proof, '10.71.0.5');
    ok('…frozen: no one writes it again (its key was sealed only to its maker\'s devices)', adaPut.status === 403 && afterPut.status === 200 && afterPut.body.ct === R.body.ct, J([adaPut.status, afterPut.body]));
    const other = adaSees.find(l => l.cid !== R.cid), revGone = await ada.api('POST', T + '/clinks', { do: 'revoke', cid: other.cid });
    ok('…and an admin can still revoke it, at once', revGone.status === 200 && !revGone.body.links.some(l => l.cid === other.cid) && (await org.peek({ team: ada.tid })).count.clinks === 2, J(revGone));
    const deeMoney = (await ada.api('GET', T + '/clinks')).body.links.find(l => l.mid === dee.mid && l.money);
    await dee.sync(); const deeLeft = await dee.post('leave', {});
    const mRead = await read(WM, WM.proof, '10.71.0.7');
    const deeAfter = (await ada.api('GET', T + '/clinks')).body.links.find(l => l.cid === deeMoney.cid);
    ok('a maker who leaves: their links stay too, money included (made by someone who held Money then)', deeLeft.status === 200 && deeAfter && deeAfter.gone === true && deeAfter.money === true && mRead.status === 200 && mRead.body.ct === WM.body.ct, J([deeLeft.status, deeAfter, mRead.status]));
    await ada.sync(); for (const sc of Object.keys(ada.state.scopes).filter(k => ada.state.scopes[k].due)) await ada.rotate(sc);   // (keys changed after the removals, as a device does)
    const delR = await ada.push('booking:' + idOf[R.body.room], null, { gone: true }), rDel = await read(R, R.proof, '10.71.0.6');
    ok('a departed maker\'s link still goes with its booking, deleted or archived', delR.result && delR.result.ok && rDel.status === 404 && (await org.peek({ team: ada.tid })).count.clinks === 1, J([delR.result, rDel.status]));
    await org.skew(31 * 86400e3); await ada.signIn('join');
    const ended2 = (await ada.api('GET', T + '/clinks')).body.links;
    ok('…and ends on its day like any link', ended2.length === 0 && (await org.peek({ team: ada.tid })).count.clinks === 0, J(ended2));
    const off = await startOrg({ root: ROOT, vars: {} }), dark = await off.fetch('/org/c/' + ada.tid + '/' + R.cid, { headers: { 'X-Vdex-Proof': R.proof } }); await off.stop();
    ok('with ORG unset, the address answers 503 not-ready like every /org address', dark.status === 503, dark.status);
  } catch (err) {
    console.log('FAIL the spec crashed — ' + ((err && err.stack) || err));
  } finally {
    if (org) await org.stop();
  }
})();
