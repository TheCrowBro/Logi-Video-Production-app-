// Vdex for Organisations, the admin activity log on the server (B2, idea 9; cloudflare/org/activity.mjs): entries sealed
// on devices to the team's activity key come with the requests that do the things (push, msg, archive, keep) and are
// kept as sealed bytes the server cannot open; only an admin's device may read them, and only admin devices may be given
// the key; the push's own answers say which records were taken; the team's keeping setting and two caps bound what is
// kept; a deleted team's log goes with it. Through the real routes of the real Worker in workerd (tests/org-harness.cjs).
// A "day" of keeping is one second here (the limit keepDayMs).
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const SEC = 1000;

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: { ...ROOMY, keepDayMs: SEC } });
    const { proto, keys } = org.K, { ACT, LIMITS, KEEP, padSizes } = proto;
    ok('the protocol names the log: its route, its two purposes, its caps, its keeping choices (a year unless the admin chooses)', proto.ROUTES.activity === '/t/:t/activity' && proto.SIGN.act && proto.SIGN.actkey && LIMITS.activityRows === 20000 && LIMITS.activityBytes === 32 * 1024 * 1024 && J(KEEP.actDays) === '[90,180,365,730,1095]' && KEEP.actDefault === 365 && ACT.magic === 'VXA1', J([proto.ROUTES.activity, KEEP.actDays]));

    // the boxes: sealed to a public key, opened only with its private half and the same additional data
    const k1 = await keys.newActKey(), k2 = await keys.newActKey(), enc = new TextEncoder(), dec = new TextDecoder();
    const plain = enc.encode('TEAM-SECRET who deleted the shoot');
    const box = await keys.boxSeal({ magic: ACT.magic, n: 3, to: k1.pub, info: ACT.info, aad: 'a', plain });
    const opened = dec.decode(await keys.boxOpen(box, { magic: ACT.magic, info: ACT.info, aad: 'a', key: k1 }));
    const tries = await Promise.all([{ key: k2, aad: 'a' }, { key: k1, aad: 'b' }].map(o => keys.boxOpen(box, { magic: ACT.magic, info: ACT.info, ...o }).then(() => 'opened', e => e.code)));
    ok('a box opens with its key and the additional data it was sealed with, and with nothing else (KeyError open); it names its key\'s number', opened === 'TEAM-SECRET who deleted the shoot' && J(tries) === '["open","open"]' && keys.boxN(box, ACT.magic) === 3 && keys.boxN(box, ACT.box) === 0 && k1.kc === await keys.actKc(k1.pub), J([opened, tries]));

    const ada = await org.person('ada.act@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const inv = await ada.invite('bea.act@example.com', ['bookings']), bea = await org.person('bea.act@example.com');
    await bea.signIn('join'); await bea.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(bea.req, 'admin'); await bea.joined(); await bea.sync();
    // An entry as a device makes it (js/org/act.js): signed, padded to a size class, sealed to the activity key.
    const entry = async (who, a, { key = k1, n = 1, size } = {}) => {
      const inner = { v: 1, t: ada.tid, id: 'x'.repeat(22), by: who.did, mid: who.mid, nm: 'TEAM-SECRET name', at: org.now(), a };
      const p = enc.encode(JSON.stringify({ ...inner, sig: await who.dev.sign('act', inner) })), s = size || padSizes(LIMITS.activitySealed).find(z => z >= p.length + 101);
      const pad = new Uint8Array(s - 101).fill(32); pad.set(p);
      return keys.b64u.enc(await keys.boxSeal({ magic: ACT.magic, n, to: key.pub, info: ACT.info, aad: 'vdex-org act\n' + ada.tid + '\n' + n, plain: pad }));
    };
    const peek = () => org.peek({ team: ada.tid }), rows = async () => (await peek()).count.act || 0;
    const look = (who, q = '') => who.api('GET', T + '/activity' + q);

    r = await look(ada);
    const byMember = await look(bea);
    ok('only an admin\'s device reads the log (a member is refused, 403); at first it is empty, kept for a year', r.status === 200 && J(r.body.entries) === '[]' && r.body.more === false && r.body.keep === 365 && J(r.body.mine) === '[]' && byMember.status === 403, J([r.body, byMember.status]));

    // with a push: the push's answers are kept beside it
    await ada.push('booking:b2', { id: 'b2', title: 'first', date: '2027-01-10' }); await ada.push('booking:b9', { id: 'b9', date: '2027-01-10' }); // (Bea's versions of these will meet them: conflicts)
    const i1 = await bea.seal('booking:b1', { id: 'b1', title: 'TEAM-SECRET shoot', date: '2027-01-10' }), i2 = await bea.seal('booking:b2', { id: 'b2', title: 'TEAM-SECRET other', date: '2027-01-10' });
    const pushed = await bea.api('POST', T + '/push', { items: [i1, i2], act: await entry(bea, [{ i: 0, op: 'new', k: 'booking', r: 'b1', t: 'TEAM-SECRET shoot' }, { i: 1, op: 'edit', k: 'booking', r: 'b2', t: 'TEAM-SECRET other' }]) });
    r = await look(ada);
    const e1 = r.body.entries[0];
    ok('a member\'s push brings its entry: kept with the time it came and which records were taken ("10": the second was a conflict)', pushed.status === 200 && pushed.body.results[0].ok && pushed.body.results[1].error === 'conflict' && r.body.entries.length === 3 && e1.ok === '10' && typeof e1.ct === 'string' && Math.abs(e1.at - org.now()) < 60e3 && !('ev' in e1), J([pushed.body, r.body]));
    ok('…with the device that sent it and what the push took, record by record (scrambled id and version), so the admin\'s device can check the entry\'s claims; a push without an entry (an older Vdex) is noted all the same', e1.by === bea.did && e1.its === i1.k + '.1,' + i2.k + '.' + i2.ver && r.body.entries.slice(1).every(e => !e.ct && e.by === ada.did && e.ok === '1' && /^[A-Za-z0-9_-]{22}\.1$/.test(e.its)), J(r.body.entries.map(e => [e.by, e.its, !!e.ct])));
    const inner = JSON.parse(dec.decode(await keys.boxOpen(keys.b64u.dec(e1.ct), { magic: ACT.magic, info: ACT.info, aad: 'vdex-org act\n' + ada.tid + '\n1', key: k1 })).trimEnd());
    ok('…the admin opens it with the activity key and checks it was signed by the device it names', inner.by === bea.did && inner.a.length === 2 && await keys.verify(bea.signer(bea.did), 'act', inner, inner.sig), J(inner));
    const bad = await bea.seal('booking:b3', { id: 'b3', title: 'x', date: '2027-01-10' });
    const none = await bea.api('POST', T + '/push', { items: [await bea.seal('booking:b9', { id: 'b9', date: '2027-01-10' })], act: await entry(bea, [{ i: 0, op: 'edit', k: 'booking', r: 'b9', t: 'x' }]) });
    const b4 = await bea.seal('booking:b4', { id: 'b4', date: '2027-01-10' }), odd = await bea.api('POST', T + '/push', { items: [bad], act: 'QUFBQQ' }), odd2 = await bea.api('POST', T + '/push', { items: [b4], act: (await entry(bea, [{ op: 'new' }])).slice(0, -8) });
    ok('a push none of whose records was taken keeps no entry; a malformed one (not a box, not a size class) is left out quietly and the records are still taken (noted as a push without an entry)', none.status === 200 && none.body.results[0].error === 'conflict' && odd.status === 200 && odd.body.results[0].ok && odd2.status === 200 && odd2.body.results[0].ok && (await rows()) === 5 && (await look(ada, '?limit=2')).body.entries.every(e => !e.ct && e.by === bea.did && e.its), J([none.body, odd.body, odd2.body, await rows()]));

    // with a message (files), an archive and keeping
    const m2 = await bea.say('g', 'TEAM-SECRET words'); // (the helper sends it without an entry: none is kept)
    const room = 'b.' + i1.k, up = await ada.upload(room, new Uint8Array(3000).fill(1));
    const { envelope } = org.K, mm = await envelope.sealMessage({ tid: ada.tid, me: ada.dev, head: ada.head, ring: ada.ring, room, id: 'f'.repeat(22), ver: 1, after: [0, '', ''], mid: ada.mid, text: 'here', mentions: [], files: [up.meta], at: org.now() });
    const withFiles = await ada.api('POST', T + '/msg', { ...mm, files: [up.fid], act: await entry(ada, [{ op: 'files+', k: 'msg', r: 'f:1', t: 'TEAM-SECRET shoot', x: { n: 1, names: ['TEAM-SECRET.jpg'] } }]) });
    const at = org.now(), noteK = await keys.blindOf(ada.ring.bookings.blind, 'arch:b4'), body = { k: b4.k, how: 'device', size: 10, at, v: 0, keys: [noteK] };
    const archived = await ada.api('POST', T + '/archive', { ...body, sig: await ada.dev.sign('archive', { t: ada.tid, ...body }), act: await entry(ada, [{ op: 'archive', k: 'booking', r: 'b1', t: 'TEAM-SECRET shoot', x: { how: 'device' } }]) });
    ok('a message with files and an archive bring their entries, kept beside the server\'s answer', withFiles.status === 200 && archived.status === 200 && (await rows()) === 7, J([withFiles.status, archived.body, await rows(), m2.status]));
    const keep = async (who, set, extra = {}) => { const a2 = org.now(); return who.api('POST', T + '/keep', { set, at: a2, sig: await who.dev.sign('keep', { t: ada.tid, set, at: a2 }), ...extra }); };
    const k90 = await keep(ada, { chat: 0, files: 0, arch: 0, act: 90 }, { act: await entry(ada, [{ op: 'keep', k: 'team', r: 'keep', t: 'Keeping', x: { act: 90 } }]) });
    const oldSet = await keep(ada, { chat: 30, files: 0, arch: 0 }), afterOld = (await ada.api('GET', T + '/keep')).body.keep;
    const odd3 = await keep(ada, { chat: 0, files: 0, arch: 0, act: 7 }), odd4 = await keep(ada, { chat: 0, files: 0, arch: 0, act: 0 });
    const a3 = org.now(), unsignedAct = await ada.api('POST', T + '/keep', { set: { chat: 0, files: 0, arch: 0, act: 1095 }, at: a3, sig: await ada.dev.sign('keep', { t: ada.tid, set: { chat: 0, files: 0, arch: 0 }, at: a3 }) });
    ok('the admin sets how long entries are kept, signed (90 days), with its entry; an older Vdex\'s set of three leaves it as it is', k90.status === 200 && k90.body.keep.act === 90 && oldSet.status === 200 && afterOld.act === 90 && afterOld.chat === 30 && (await rows()) === 8, J([k90.body, afterOld]));
    ok('…a choice that is not one of the five, or "while the team exists", is refused (bad-request); so is an `act` the signature does not cover (forbidden)', odd3.status === 400 && odd4.status === 400 && unsignedAct.status === 403, J([odd3.status, odd4.status, unsignedAct.status]));
    r = await bea.api('GET', T + '/keep');
    ok('…and every member can see how long the log is kept', r.status === 200 && r.body.keep.act === 90, J(r.body));

    // the key's boxes: for admin devices only, from admin devices only, signed
    const ring = keys.b64u.enc(await keys.boxSeal({ magic: ACT.box, n: 1, to: ada.dev.pub.dh, info: ACT.boxInfo, aad: 'vdex-org actkey\n' + ada.tid + '\n' + ada.did, plain: enc.encode(JSON.stringify({ keys: [{ n: 1, pub: k1.pub, d: k1.d, kc: k1.kc }] })) }));
    const boxOf = async (who, to, ct = ring, n = 1) => ({ to, n, kc: k1.kc, ct, sig: await who.dev.sign('actkey', { t: ada.tid, to, by: who.did, n, kc: k1.kc, h: keys.b64u.enc(await keys.sha256(keys.b64u.dec(ct))) }) });
    const toMember = await ada.api('POST', T + '/activity', { keys: [await boxOf(ada, bea.did)] }), fromMember = await bea.api('POST', T + '/activity', { keys: [await boxOf(bea, ada.did)] });
    const wrongSig = await ada.api('POST', T + '/activity', { keys: [{ ...(await boxOf(ada, ada.did)), sig: (await boxOf(ada, ada.did, ring, 2)).sig }] }), wrongN = await ada.api('POST', T + '/activity', { keys: [await boxOf(ada, ada.did, ring, 2)] });
    const good = await ada.api('POST', T + '/activity', { keys: [await boxOf(ada, ada.did)] });
    r = await look(ada, '?limit=0');
    const mine = r.body.mine[0], back = mine ? JSON.parse(dec.decode(await keys.boxOpen(keys.b64u.dec(mine.ct), { magic: ACT.box, info: ACT.boxInfo, aad: 'vdex-org actkey\n' + ada.tid + '\n' + ada.did, me: ada.dev }))) : null;
    ok('the key is given only to an admin\'s device (a member\'s: forbidden), only by one (a member: forbidden), signed (forbidden), with the number it is sealed under (bad-request)', toMember.status === 403 && fromMember.status === 403 && wrongSig.status === 403 && wrongN.status === 400 && good.status === 200, J([toMember.status, fromMember.status, wrongSig.status, wrongN.status, good.status]));
    ok('…and the admin\'s device is given back its box, which only it opens; limit=0 answers no entries', r.status === 200 && r.body.entries.length === 0 && J(r.body.held) === J([{ did: ada.did, by: ada.did, n: 1, kc: k1.kc }]) && back && back.keys[0].d === k1.d, J(r.body));

    // paging
    r = await look(ada, '?limit=2'); const p2 = await look(ada, '?limit=2&before=' + r.body.entries[1].seq);
    ok('pages go newest first: two, then the two before them', r.body.entries.length === 2 && r.body.more === true && p2.body.entries.length === 2 && p2.body.entries[0].seq < r.body.entries[1].seq, J([r.body.entries.map(e => e.seq), p2.body.entries.map(e => e.seq)]));

    // the server learns nothing it could read
    const dump = J((await peek())) + J((await look(ada)).body);
    ok('nothing of what the entries say reaches the server in a form it can read (no name, title or file name)', !/TEAM-SECRET/.test(dump) && !org.logs.some(l => /TEAM-SECRET/.test(l.message)), dump.slice(0, 200));

    // keeping: entries older than the team keeps them go at the alarm
    await org.set({ limits: { ...ROOMY, keepDayMs: SEC, activityRows: 20000 } });
    const before = await rows(); await org.set({ skew: 91 * SEC }); // (a "day" is a second: 90 of them have passed)
    const fresh = await bea.api('POST', T + '/push', { items: [await bea.seal('booking:b5', { id: 'b5', date: '2027-01-10' })], act: await entry(bea, [{ i: 0, op: 'new', k: 'booking', r: 'b5', t: 'x' }]) });
    await org.alarm({ team: ada.tid });
    ok('the alarm deletes the entries older than the team keeps them (90 "days"), and keeps the newer one', before === 8 && fresh.status === 200 && (await rows()) === 1, J([before, await rows()]));

    // caps: over activityRows, the oldest go first
    await org.set({ limits: { ...ROOMY, keepDayMs: SEC, activityRows: 3 } });
    for (let i = 0; i < 5; i++) await bea.api('POST', T + '/push', { items: [await bea.seal('booking:c' + i, { id: 'c' + i, date: '2027-01-10' })], act: await entry(bea, [{ i: 0, op: 'new', k: 'booking', r: 'c' + i, t: 'x' }]) });
    r = await look(ada);
    ok('over the cap of entries the oldest go first (3 kept: the newest)', r.body.entries.length === 3 && (await rows()) === 3, J([r.body.entries.map(e => e.seq), await rows()]));
    const one = keys.b64u.dec(r.body.entries[0].ct).length + r.body.entries[0].its.length + r.body.entries[0].by.length; // (what the server counts of a row)
    await org.set({ limits: { ...ROOMY, keepDayMs: SEC, activityBytes: 2 * one } });
    await bea.api('POST', T + '/push', { items: [await bea.seal('booking:d1', { id: 'd1', date: '2027-01-10' })], act: await entry(bea, [{ i: 0, op: 'new', k: 'booking', r: 'd1', t: 'x' }]) });
    ok('…and over the cap of bytes likewise (room for two)', (await rows()) === 2, J([one, await rows()]));
    await org.set({ limits: { ...ROOMY, keepDayMs: SEC } });

    // the team deleted: its log goes with it
    await ada.sync();
    const endEntry = await ada.entry('end', {}); await org.fetch('/org/auth/start', { method: 'POST', body: { email: ada.email, purpose: 'forget' }, ip: ada.ip }); const code = await org.codeFor(ada.email, { after: Date.now() - 3000 });
    const ended = await ada.api('POST', T + '/end', { entry: endEntry, code });
    const after = await peek();
    ok('a deleted team\'s entries and boxes go with its content', ended.status === 200 && !(after.count.act > 0) && !(after.count.actkeys > 0), J([ended.status, after.count]));
  } catch (e) { console.log('FAIL the spec ran to its end — ' + (e && e.stack)); }
  finally { if (org) await org.stop(); }
})();
