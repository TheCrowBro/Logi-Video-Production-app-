// Vdex for Organisations, a booking's chat for the freelancers and guests it is shared with (B2, the owner's decision of
// 10 December: "Let freelancers see the full set of messages"; design §9.1, §13.7). Once every device of the team reads
// it (ROOM_READS), a booking's messages are sealed with the room's own key: HKDF of the Bookings key, named by the room.
// The admin's device gives that key, for every epoch, inside the share it seals to a freelancer's or guest's devices,
// and names the room on the share, so the server lets them into that room and no other: its list and unread count,
// its pages, read marks, files, live frames, the digest; a freelancer posts there, a guest only reads. Messages from
// before are sealed again under the room's key by the admin's device (the writer's own signature kept). Through the
// real routes of the real Worker in workerd, with js/org/envelope.js and shares.js as a device runs them.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 700);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000', ORG_DIGESTS_PER_DAY: '10' };
const DAY = 86400e3, HOUR = 3600e3;
const rid22 = () => require('crypto').randomBytes(16).toString('base64url').slice(0, 22);

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: ROOMY });
    const S = await import(path.join(ROOT, 'js/org/shares.js'));
    const { keys, envelope, proto, log } = org.K;
    ok('the protocol: a flag for a booking\'s message sealed with its room\'s own key, what a device says it reads for it, the key\'s label, the route that seals older messages again',
      proto.FLAGS.room === 2 && proto.ROOM_READS === 3 && proto.ROOM_READS > proto.ROLE_READS && proto.INFO.room === 'vdex-org room v1' && proto.ROUTES.reseal === '/t/:t/reseal');
    ok('mayRoom: a freelancer or guest is in a booking\'s room shared with them, and in no other; never in a department\'s',
      proto.mayRoom('freelancer', [], 'b.' + 'A'.repeat(22), ['b.' + 'A'.repeat(22)]) && !proto.mayRoom('freelancer', [], 'b.' + 'B'.repeat(22), ['b.' + 'A'.repeat(22)]) && proto.mayRoom('guest', [], 'b.' + 'A'.repeat(22), new Set(['b.' + 'A'.repeat(22)]))
      && !proto.mayRoom('freelancer', ['team'], 'd.' + 'A'.repeat(22), ['d.' + 'A'.repeat(22)]) && !proto.mayRoom('member', [], 'b.' + 'A'.repeat(22), ['b.' + 'A'.repeat(22)]) && !proto.mayRoom('freelancer', [], 'b.' + 'A'.repeat(22)));

    await org.trialClear('ada.rk@example.com');
    const ada = await org.person('ada.rk@example.com'); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid;
    const join = async (email, pages, more = {}) => {
      const prep = await ada.api('POST', T + '/invite/prepare', { email }), mid = 'm_' + rid22().slice(0, 16);
      const inv = await ada.post('invite', { mid, ah: prep.body.ah, pages: [...pages], exp: org.now() + 14 * DAY, ...more }); if (inv.status !== 200) throw new Error('invite ' + J(inv));
      const p = await org.person(email); await p.signIn('join'); await p.join(ada.tid, mid); await ada.sync(); await ada.admit(p.req, 'admin'); await p.joined(); await p.sync(); return p;
    };
    const bea = await join('bea.rk@example.com', ['bookings']), fred = await join('fred.rk@example.com', [], { role: 'freelancer' });
    const gus = await join('gus.rk@example.com', [], { role: 'guest', until: org.now() + 30 * DAY }), hal = await join('hal.rk@example.com', [], { role: 'freelancer' });
    for (const p of [ada, bea, fred, gus, hal]) await p.sync();
    const roomOf = async id => 'b.' + (await keys.blindOf(ada.ring.bookings.blind, 'booking:' + id));
    await ada.push('booking:b1', { id: 'b1', title: 'TEAM-SECRET shoot', date: '2027-01-05' }); await ada.push('booking:b2', { id: 'b2', title: 'TEAM-SECRET other', date: '2027-01-06' });
    const R = await roomOf('b1'), R2 = await roomOf('b2');
    const rk = (e, room = R) => envelope.roomKeyOf(ada.ring.bookings.keys[e], room);

    // ---- before the switch: a booking's message sealed with the Bookings key, as every older Vdex does
    const old = await bea.say(R, 'TEAM-SECRET written before the switch');
    ok('a member writes in the booking\'s chat as before (no room flag)', old.status === 200 && old.msg.f === 0, J(old));

    // ---- the room's own key
    const k1 = await rk(1), k1b = await rk(1, R2);
    ok('the room\'s key is the Bookings key\'s, worked out for that room: another room\'s differs, and neither is the Bookings key', k1.length === 32 && Buffer.compare(Buffer.from(k1), Buffer.from(k1b)) !== 0 && Buffer.compare(Buffer.from(k1), Buffer.from(ada.ring.bookings.keys[1])) !== 0);
    const fredCtx = (keysBy = { [R]: { 1: k1 } }) => ({ ...fred.ctx(), roomKey: (room, e) => (keysBy[room] || {})[e] || null });
    const sealAs = (p, room, text, o = {}) => envelope.sealMessage({ tid: p.tid, me: p.dev, head: p.head, ring: p.ring, room, id: o.id || rid22(), ver: o.ver || 1, after: o.after || p.rooms[room] || [0, '', ''], mid: p.mid, text, mentions: [], files: [], at: org.now(), keyed: true, epoch: p.state.scopes.bookings.e, roomKey: (room2, e) => (o.keys || {})[e] || null, ...(o.more || {}) });
    const keyedA = await envelope.sealMessage({ tid: ada.tid, me: ada.dev, head: ada.head, ring: ada.ring, room: R, id: rid22(), ver: 1, after: [old.body.seq, old.id, bea.mid], mid: ada.mid, text: 'TEAM-SECRET keyed by the admin', mentions: [], files: [], at: org.now(), keyed: true });
    ok('a member\'s device seals a booking\'s message with the room\'s key (flag 2, the scope and epoch of Bookings)', keyedA.f === 2 && keyedA.e === 1, J({ f: keyedA.f, e: keyedA.e }));
    let threw = null; try { await envelope.sealMessage({ tid: ada.tid, me: ada.dev, head: ada.head, ring: ada.ring, room: 'g', id: rid22(), ver: 1, after: [0, '', ''], mid: ada.mid, text: 'x', at: org.now(), keyed: true }); } catch (e) { threw = e.code; }
    ok('…only a booking\'s room has a key of its own (kind)', threw === 'kind', threw);
    r = await ada.api('POST', T + '/msg', { ...keyedA, files: [] }); ada.rooms[R] = [r.body.seq, keyedA.id, ada.mid];
    ok('the server takes it', r.status === 200, J(r));

    // ---- shares naming the room: the freelancer and the guest are in it, nobody else
    const devs = p => Object.fromEntries(Object.entries(ada.state.members[p.mid].devices).map(([d, v]) => [d, v.dh]));
    const share = async (p, room, content, at = org.now()) => ({ ...(await S.seal({ tid: ada.tid, me: ada.dev, mid: p.mid, devices: devs(p), content, blind: ada.ring.bookings.blind, bid: 'b1', at })), ...(room ? { room } : {}) });
    r = await fred.api('GET', T + '/room/' + R);
    ok('before a share names the room, the freelancer is not in it (not-found)', r.status === 404, J(r));
    r = await ada.api('POST', T + '/shares', { put: [await share(fred, null, { kind: 'booking', id: 'b1', title: 'old way' })] });
    r = await fred.api('GET', T + '/room/' + R);
    ok('…nor when a share from an older Vdex names no room', r.status === 404, J(r));
    r = await ada.api('POST', T + '/shares', { put: [await share(fred, 'not-a-room', { kind: 'booking', id: 'b1' })] });
    ok('a share that names something other than a booking\'s room is refused (bad-request)', r.status === 400, J(r));
    const fShare = await share(fred, R, { kind: 'booking', id: 'b1', title: 'TEAM-SECRET shoot', chat: { room: R, keys: { 1: keys.b64u.enc(k1) } } }, org.now() + 1);
    r = await ada.api('POST', T + '/shares', { put: [fShare, await share(gus, R, { kind: 'booking', id: 'b1', chat: { room: R, keys: { 1: keys.b64u.enc(k1) } } }, org.now() + 1)] });
    ok('the admin\'s device shares the booking with the freelancer and the guest, naming its room', r.status === 200 && r.body.taken === 2, J(r));
    const fOpened = await S.open({ tid: fred.tid, me: fred.dev, state: fred.state, item: ((await fred.api('GET', T + '/shares?since=0')).body.shares || []).pop() });
    ok('…and the freelancer\'s device opens the room\'s key from it', fOpened && fOpened.chat && fOpened.chat.room === R && fOpened.chat.keys[1] === keys.b64u.enc(k1), J(fOpened));

    r = await fred.api('GET', T + '/room/' + R);
    const page = r.body.msgs || [];
    ok('the freelancer reads the room\'s pages', r.status === 200 && page.length === 2, J(r));
    const fromAdmin = page.find(m => m.id === keyedA.id), fromOld = page.find(m => m.id === old.id);
    let inner = null; try { inner = await envelope.openMessage({ room: R, ...fromAdmin }, fredCtx()); } catch (e) { inner = e.code; }
    ok('…and opens a message sealed with the room\'s key, checked against the admin\'s signature', inner && inner.text === 'TEAM-SECRET keyed by the admin', J(inner));
    inner = null; try { inner = await envelope.openMessage({ room: R, ...fromOld }, fredCtx()); } catch (e) { inner = e.code; }
    ok('…but not one sealed with the Bookings key before the switch (epoch: it waits)', inner === 'epoch', J(inner));
    inner = null; try { inner = await envelope.openMessage({ room: R2, ...fromAdmin }, fredCtx({ [R2]: { 1: k1 } })); } catch (e) { inner = e.code; }
    ok('the room\'s key opens nothing filed in another room', inner === 'format', J(inner));
    ok('the guest reads it too', (await gus.api('GET', T + '/room/' + R)).status === 200);
    for (const [who, p] of [['another freelancer', hal]]) { r = await p.api('GET', T + '/room/' + R); ok(who + ' the booking is not shared with is not in it (not-found)', r.status === 404, J(r)); }
    r = await fred.api('GET', T + '/room/' + R2);
    ok('the freelancer is in no other booking\'s room', r.status === 404, J(r));

    // ---- the freelancer writes; the guest does not
    const fm = await sealAs(fred, R, 'TEAM-SECRET from the freelancer', { keys: { 1: k1 }, after: ada.rooms[R] });
    r = await fred.api('POST', T + '/msg', { ...fm, files: [] });
    ok('the freelancer posts in the booking\'s chat, sealed with the room\'s key', r.status === 200 && fm.f === 2, J(r));
    fred.rooms[R] = [r.body.seq, fm.id, fred.mid];
    inner = null; try { inner = await bea.openMsg({ room: R, seq: r.body.seq, mid: fred.mid, ...fm }); } catch (e) { inner = e.code; }
    ok('…and a member with Bookings opens it, its signer a freelancer of the team', inner && inner.text === 'TEAM-SECRET from the freelancer', J(inner));
    const fUnkeyed = { ...fm, id: rid22(), f: 0 };
    r = await fred.api('POST', T + '/msg', { ...fUnkeyed, files: [] });
    ok('one without the Bookings key may post only what is sealed with the room\'s own (forbidden)', r.status === 403, J(r));
    const fElse = await sealAs(fred, R2, 'TEAM-SECRET elsewhere', { keys: { 1: k1b } });
    r = await fred.api('POST', T + '/msg', { ...fElse, files: [] });
    ok('…and never in a booking not shared with them (forbidden)', r.status === 403, J(r));
    const gm = await sealAs(gus, R, 'TEAM-SECRET from the guest', { keys: { 1: k1 }, after: fred.rooms[R] });
    r = await gus.api('POST', T + '/msg', { ...gm, files: [] });
    ok('a guest reads and never posts (forbidden)', r.status === 403, J(r));
    inner = null; try { inner = await bea.openMsg({ room: R, seq: 99, mid: gus.mid, ...gm, after: undefined }); } catch (e) { inner = e.code; }
    ok('…and a guest\'s message, should one ever come, opens on no device (writer)', inner === 'writer', J(inner));
    const hm = await sealAs(hal, R, 'TEAM-SECRET forged', { keys: { 1: k1 }, after: fred.rooms[R] });
    r = await hal.api('POST', T + '/msg', { ...hm, files: [] });
    ok('a freelancer it is not shared with cannot post there, whatever key they have (forbidden)', r.status === 403, J(r));
    r = await fred.api('POST', T + '/files', { room: R, size: 1000, n: 1 });
    ok('the freelancer adds files to that chat', r.status === 200, J(r));
    r = await gus.api('POST', T + '/files', { room: R, size: 1000, n: 1 });
    ok('…the guest does not (forbidden)', r.status === 403, J(r));
    const up = await ada.upload(R, new Uint8Array(1500).fill(7));
    const withFile = await ada.say(R, 'TEAM-SECRET a file', { files: [up.meta], after: fred.rooms[R] });
    r = await gus.api('GET', T + '/files/' + up.fid + '/0');
    ok('…and both fetch the files of that chat', withFile.status === 200 && r.status === 200 && (await hal.api('GET', T + '/files/' + up.fid + '/0')).status === 404, J([withFile.status, r.status]));

    // ---- the room in their sync, its unread count, read marks, the live frames
    let fs = (await fred.api('GET', T + '/sync?since=0')).body;
    const fRoom = (fs.rooms || []).find(x => x.room === R);
    ok('the freelancer\'s sync lists that room with its unread count (others\' messages), and no other booking\'s', fRoom && fRoom.n === 3 && !(fs.rooms || []).some(x => x.room === R2), J(fs.rooms));
    r = await fred.api('POST', T + '/read', { marks: { [R]: fRoom ? fRoom.seq : 1 } });
    fs = (await fred.api('GET', T + '/sync?since=0')).body;
    ok('…a read mark there is kept', r.status === 200 && (fs.rooms || []).find(x => x.room === R).n === 0, J(fs.rooms));
    const sockF = await fred.live(), sockH = await hal.live(), sockG = await gus.live();
    await sockF.wait('hello', 4000); await sockH.wait('hello', 4000); await sockG.wait('hello', 4000);
    const live1 = await bea.say(R, 'TEAM-SECRET live', { after: withFile.body ? [withFile.body.seq, withFile.id, ada.mid] : undefined });
    const fFrame = await sockF.wait('msg', 4000).catch(() => null), gFrame = await sockG.wait('msg', 4000).catch(() => null), hFrame = await sockH.wait('msg', 1500).catch(() => null);
    ok('a message there comes live to the freelancer and the guest, and not to a freelancer it is not shared with', live1.status === 200 && fFrame && fFrame.room === R && gFrame && gFrame.room === R && !hFrame, J([live1.status, fFrame && fFrame.room, gFrame && gFrame.room, hFrame]));
    for (const s of [sockF, sockH, sockG]) s.close();

    // ---- what was written before: sealed again under the room's key, by the admin's device only
    const reseal = await envelope.resealMessage({ room: R, ...fromOld }, { ...ada.ctx() });
    ok('the admin\'s device seals an older message again under the room\'s key: the same id, version, epoch and size', reseal.f === 2 && reseal.e === fromOld.e && reseal.ver === fromOld.ver && Buffer.from(reseal.ct, 'base64url').length === Buffer.from(fromOld.ct, 'base64url').length, J({ f: reseal.f, e: reseal.e }));
    r = await bea.api('POST', T + '/reseal', { room: R, items: [reseal] });
    ok('…a member may not (forbidden)', r.status === 403, J(r));
    r = await ada.api('POST', T + '/reseal', { room: R, items: [{ ...reseal, ct: reseal.ct.slice(0, -8) }] });
    ok('…nor anything of another size (bad-request)', r.status === 400, J(r));
    r = await ada.api('POST', T + '/reseal', { room: R, items: [{ ...reseal, f: 0 }] });
    ok('…nor without the room flag (bad-request)', r.status === 400, J(r));
    r = await ada.api('POST', T + '/reseal', { room: R, items: [reseal] });
    ok('…the server takes it from the admin', r.status === 200 && r.body.taken === 1, J(r));
    r = await ada.api('POST', T + '/reseal', { room: R, items: [reseal] });
    ok('…once (sent again, nothing to do)', r.status === 200 && r.body.taken === 0, J(r));
    const again = ((await fred.api('GET', T + '/room/' + R)).body.msgs || []).find(m => m.id === old.id);
    inner = null; try { inner = await envelope.openMessage({ room: R, ...again }, fredCtx()); } catch (e) { inner = e.code; }
    ok('the freelancer now reads what was written before, signed by its own writer', inner && inner.text === 'TEAM-SECRET written before the switch' && inner.by === bea.did, J(inner));
    inner = null; try { inner = await bea.openMsg({ room: R, ...again }); } catch (e) { inner = e.code; }
    ok('…and so does the member, with the Bookings key', inner && inner.text === 'TEAM-SECRET written before the switch', J(inner));
    const tampered = { ...again, ct: (() => { const b = Buffer.from(again.ct, 'base64url'); b[40] ^= 1; return b.toString('base64url'); })() };
    inner = null; try { inner = await envelope.openMessage({ room: R, ...tampered }, fredCtx()); } catch (e) { inner = e.code; }
    ok('…a changed byte opens nowhere (format)', inner === 'format', J(inner));

    // ---- the digest counts the chat shared with them
    r = await fred.api('POST', T + '/digest', { how: 'daily', email: fred.email });
    await org.flush(); await org.skew(DAY + HOUR); for (const p of [ada, bea, fred]) await p.signIn('join');
    await bea.say(R2, 'TEAM-SECRET not theirs');
    await bea.say(R, 'TEAM-SECRET for the digest', { after: [live1.body.seq, live1.id, bea.mid] });
    await org.skew(2 * DAY + 2 * HOUR); for (const p of [ada, bea, fred]) await p.signIn('join');
    await org.alarm({ team: ada.tid }); await org.alarm({ team: ada.tid }); await org.settle();
    const mails = org.mail.filter(m => m.to === fred.email && /What is new in your team/.test(m.subject));
    ok('the freelancer\'s email summary counts the messages in the chat shared with them, and none of another booking\'s', r.status === 200 && mails.length === 1 && /: 1 new message\./.test(mails[0].text), J([r.status, mails.map(m => m.text)]));

    // ---- a new key: the old room key opens nothing written after it
    r = await ada.rotate('bookings'); await bea.sync(); await fred.sync();
    const k2 = await rk(2), after2 = await bea.say(R, 'TEAM-SECRET after the new key', { after: bea.rooms[R] });
    const m2 = ((await fred.api('GET', T + '/room/' + R)).body.msgs || []).find(m => m.id === after2.id);
    const keyed2 = await envelope.sealMessage({ tid: bea.tid, me: bea.dev, head: bea.head, ring: bea.ring, room: R, id: rid22(), ver: 1, after: [m2.seq, m2.id, bea.mid], mid: bea.mid, text: 'TEAM-SECRET keyed at epoch 2', mentions: [], files: [], at: org.now(), keyed: true });
    r = await bea.api('POST', T + '/msg', { ...keyed2, files: [] });
    const m3 = ((await fred.api('GET', T + '/room/' + R)).body.msgs || []).find(m => m.id === keyed2.id);
    inner = null; try { inner = await envelope.openMessage({ room: R, ...m3 }, fredCtx()); } catch (e) { inner = e.code; }
    ok('after the Bookings key changes, a room key of the old epoch opens nothing new (epoch)', r.status === 200 && keyed2.e === 2 && inner === 'epoch', J([r.status, keyed2.e, inner]));
    inner = null; try { inner = await envelope.openMessage({ room: R, ...m3 }, fredCtx({ [R]: { 1: k1, 2: k2 } })); } catch (e) { inner = e.code; }
    ok('…the new epoch\'s room key does', inner && inner.text === 'TEAM-SECRET keyed at epoch 2', J(inner));
    const stale = await sealAs(fred, R, 'TEAM-SECRET at the old epoch', { keys: { 1: k1 }, more: { epoch: 1 } });
    r = await fred.api('POST', T + '/msg', { ...stale, files: [] });
    ok('…and the server takes nothing sealed at the old epoch (epoch)', r.status === 409 && r.body.error === 'epoch', J(r));

    // ---- the share taken away: out of the room
    r = await ada.api('POST', T + '/shares', { del: [await S.unshare({ tid: ada.tid, me: ada.dev, mid: fred.mid, id: fShare.id, at: org.now() + 10 })] });
    const out1 = await fred.api('GET', T + '/room/' + R), out2 = await fred.api('POST', T + '/msg', { ...(await sealAs(fred, R, 'x', { keys: { 2: k2 } })), files: [] }), out3 = (await fred.api('GET', T + '/sync?since=0')).body.rooms || [];
    ok('the share taken away, the freelancer is out of the room: no page, no post, not in their sync', r.status === 200 && out1.status === 404 && out2.status === 403 && !out3.some(x => x.room === R), J([out1.status, out2.status, out3]));
    ok('…while the guest it is still shared with stays in', (await gus.api('GET', T + '/room/' + R)).status === 200);
    // ---- a guest's end passes while their socket is open, before any device has written `lapse`: no more live frames
    const ivy = await join('ivy.rk@example.com', [], { role: 'guest', until: org.now() + 3 * 60e3 });
    r = await ada.api('POST', T + '/shares', { put: [await share(ivy, R, { kind: 'booking', id: 'b1', chat: { room: R, keys: { 2: keys.b64u.enc(k2) } } }, org.now() + 20)] });
    const sockI = await ivy.live(), sockG2 = await gus.live(); await sockI.wait('hello', 4000); await sockG2.wait('hello', 4000);
    const before = await bea.say(R, 'TEAM-SECRET while the guest is in');
    const iIn = await sockI.wait('msg', 4000).catch(() => null);
    ok('(a guest given the booking hears its chat live while they are in)', r.status === 200 && before.status === 200 && iIn && iIn.room === R, J([r.status, before.status, iIn]));
    await org.skew(org.now() - Date.now() + 4 * 60e3);
    const gFrom = sockG2.frames.length, iFrom = sockI.frames.length, sent = await bea.say(R, 'TEAM-SECRET after the guest\'s end');
    const gHeard = await sockG2.wait('msg', 4000, gFrom).catch(() => null), iHeard = await sockI.wait('msg', 1500, iFrom).catch(() => null);
    ok('once a guest\'s end has passed, their open socket is sent nothing more of the chat, while another guest still in hears it', sent.status === 200 && gHeard && gHeard.id === sent.id && !iHeard, J([sent.status, gHeard && gHeard.id, iHeard]));
    ok('…and it is closed (bye), so the device pulls and is refused', !!sockI.frames.find(f => f.t === 'bye') || !!sockI.closed, J(sockI.frames.map(f => f.t)));
    for (const s of [sockI, sockG2]) s.close();
    // ---- the activity log names a booking's chat on a freelancer's device by the booking shared with it
    const A = await import(path.join(ROOT, 'js/org/act.js'));
    const fx = { rows: new Map(), roomKeys: new Map([[R, { keys: {}, who: {}, id: 'b1' }]]), shared: new Map([['s1', { at: 1, content: { kind: 'booking', id: 'b1', title: 'TEAM-SECRET shoot' } }]]) };
    ok('an activity entry made on a freelancer\'s device names the chat by the booking shared with it', A.roomTitle(fx, R) === 'TEAM-SECRET shoot' && A.roomTitle(fx, R2) === '', A.roomTitle(fx, R));
    void log;
  } catch (e) {
    ok('spec ran to the end', false, e && e.stack);
  } finally { if (org) await org.stop(); }
})();
