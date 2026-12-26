// Vdex for Organisations, the enforced device lock on the server (B5d, idea 11; docs/organisations-design.md §15.21):
// an admin's team:main item names the rule (`lock`), the server keeps it and says it in every pull to every device of
// the team, and while it is on keeps a Vdex from before the rule out of the team's data: every request that does not
// say it reads LOCK_READS (X-Org-Reads) is refused `proto` (why `lock`), a socket opened under an older ticket is closed
// when the rule comes on, and a ticket for one is refused. Turning the rule off lets an older Vdex in again. The server
// never sees a device's lock: the rule is all it holds. Real Worker in workerd (tests/org-harness.cjs).
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY });
    const { proto } = org.K, R = proto.LOCK_READS;
    const rule = { on: true, max: 5, pin: 6, bio: 'any', at: 1765000000000 };
    ok('the protocol names the lock: LOCK_READS above every level before it, its choices, and a whole rule made of what is given (anything else is no rule)',
      R === 8 && R > proto.BUDGET_READS && J(proto.LOCK.max) === '[0,1,5,15,60]' && proto.LOCK.pinDefault === 6 && J(proto.LOCK.bio) === '["any","bound","off"]' && proto.LOCK.graceMs === 24 * 3600e3
      && J(proto.lockOf(rule)) === J(rule) && J(proto.lockOf({ on: false, max: 3 })) === '{"on":false}' && proto.lockRule({ on: false }) === null && J(proto.lockRule({ ...rule, extra: 1 })) === J(rule)
      && [{ ...rule, max: 3 }, { ...rule, pin: 5 }, { ...rule, bio: 'yes' }, { ...rule, at: -1 }, { ...rule, on: 'yes' }, null, [], 'on'].every(v => proto.lockOf(v) === null), J(proto.LOCK));

    const ada = await org.person('ada.lock@example.com'); await ada.signIn('start');
    const r0 = await ada.startTeam(); if (r0.status !== 201) throw new Error('no team ' + J(r0.body));
    const T = '/t/' + ada.tid;
    const inv = await ada.invite('bea.lock@example.com', ['bookings']), bea = await org.person('bea.lock@example.com');
    await bea.signIn('join'); await bea.join(ada.tid, inv.mid); await ada.sync(); await ada.admit(bea.req, 'admin'); await bea.joined(); await bea.sync();
    await ada.push('team:main', { id: 'main', name: 'Lock team' });
    const syncOf = p => p.api('GET', T + '/sync');

    // Before any rule: a Vdex that says nothing about what it reads (every build before this one) does all it did.
    let s = await syncOf(bea);
    const before = await bea.push('booking:b1', { id: 'b1', title: 'Before the rule', date: '2027-01-10' });
    ok('before a rule, a device that says nothing of what it reads (an older Vdex) pulls and writes, and no pull names a lock', s.status === 200 && !('lock' in s.body) && before.result && before.result.ok === true, J([s.status, s.body.lock, before.result]));
    const oldSock = await bea.live(), oldTicket = await bea.ticket();

    // A member's team:main item that names a rule sets nothing; a rule that is not one is refused.
    const byMember = await bea.push('dev:' + bea.did, { label: 'Bea', kind: 'web' }, { lock: rule });   // (the server cannot tell team:main from any record of the team's scope)
    s = await syncOf(ada);
    const bad = await ada.push('team:main', { id: 'main', name: 'Lock team' }, { lock: { ...rule, max: 7 } });
    ok('a member\'s item of the team\'s scope naming a rule sets none; an admin\'s rule that is not one (a wait not offered) is refused, bad-request', byMember.result.ok === true && !('lock' in s.body) && bad.result && bad.result.error === 'bad-request', J([byMember.result, s.body.lock, bad.result]));

    // The admin turns it on from a current Vdex.
    ada.reads = R;
    const on = await ada.push('team:main', { id: 'main', name: 'Lock team', lock: rule }, { lock: rule });
    const told = [await syncOf(ada), (bea.reads = R, await syncOf(bea))]; delete bea.reads;
    // (B5d review: the day of grace starts when the server first keeps a stricter rule, by its own clock, not at the `at`
    // the admin's device signed, which may be a day old if it was set offline, or wrong if that device's clock is.)
    const ruleAt = (l, at) => !!l && J({ ...l, at: 0 }) === J({ ...rule, at: 0 }) && Math.abs(l.at - at) < 60e3;
    const stamp = org.now();
    ok('an admin\'s team:main item with the rule sets it, and every device\'s pull says it as given', on.result.ok === true && told.every(x => x.status === 200 && J({ ...x.body.lock, at: 0 }) === J({ ...rule, at: 0 })), J([on.result, told.map(x => [x.status, x.body.lock])]));
    ok('…with the day of grace from when the server took it (its own clock), not the `at` the admin\'s device signed long before', told.every(x => ruleAt(x.body.lock, stamp)), J(told.map(x => x.body.lock)));
    const bye = await oldSock.wait('bye', 3000);
    await sleep(200);
    ok('…and a socket opened by a Vdex before the rule is closed (bye `proto`)', !!bye && bye.code === 'proto' && !!oldSock.closed, J([bye, oldSock.closed]));

    // An older Vdex (no X-Org-Reads, or less) is kept out of everything.
    const room = proto.ROOM_GENERAL;
    const asks = {
      sync: await syncOf(bea),
      low: await bea.api('GET', T + '/sync', undefined, { headers: { 'X-Org-Reads': String(R - 1) } }),
      odd: await bea.api('GET', T + '/sync', undefined, { headers: { 'X-Org-Reads': 'eight' } }),
      log: await bea.api('GET', T + '/log?from=0'),
      room: await bea.api('GET', T + '/room/' + room),
      ticket: await bea.api('POST', T + '/live-ticket'),
      shares: await bea.api('GET', T + '/shares'),
      export: await bea.api('GET', T + '/export'),
    };
    const push = await bea.push('booking:b1', { id: 'b1', title: 'TEAM-SECRET older', date: '2027-01-10' });
    const said = await bea.say(room, 'TEAM-SECRET from an older Vdex');
    const refusedAll = Object.values(asks).every(x => x.status === 426 && x.body.error === 'proto' && x.body.why === 'lock' && x.body.min === R);
    ok('while it is on, a Vdex that does not say it reads LOCK_READS (none, less, or not a number) is refused 426 `proto` (why `lock`, min) for its pull, the log, a room, a ticket, its shares and Download everything',
      refusedAll, J(Object.entries(asks).map(([k, x]) => [k, x.status, x.body && x.body.error, x.body && x.body.why])));
    ok('…and for a push and a message: nothing of it is kept', push.status === 426 && push.body.error === 'proto' && said.status === 426 && said.body.error === 'proto', J([push.status, push.body, said.status, said.body]));
    const lateSock = org.socket(ada.tid, oldTicket, { ip: bea.ip }); await lateSock.opened; await sleep(400);
    ok('…a socket opened under a ticket given before the rule is refused', !lateSock.frames.some(f => f.t === 'hello'), J(lateSock.frames));
    // Uploaded by a current Vdex, fetched by an older one: refused.
    ada.reads = R; const up = await ada.upload(room, new Uint8Array(1000).fill(7));
    const chunk = await bea.api('GET', T + '/files/' + up.fid + '/0');
    ok('…and a file\'s chunk, and its state', chunk.status === 426 && (await bea.api('GET', T + '/files/' + up.fid)).status === 426, J([chunk.status, chunk.body]));

    // The same device on a current Vdex is let in at once.
    bea.reads = R;
    const now = { sync: await syncOf(bea), push: await bea.push('booking:b1', { id: 'b1', title: 'Current Vdex', date: '2027-01-10' }), chunk: await bea.api('GET', T + '/files/' + up.fid + '/0') };
    const sock = await bea.live(), hello = await sock.wait('hello', 3000);
    ok('a device that says it reads LOCK_READS (or more) pulls, writes, fetches files and opens its socket as before', now.sync.status === 200 && now.push.result.ok === true && now.chunk.status === 200 && !!hello && (await bea.api('GET', T + '/sync', undefined, { headers: { 'X-Org-Reads': String(R + 3) } })).status === 200, J([now.sync.status, now.push.result, now.chunk.status, !!hello]));
    sock.close();

    // A team:main write that names no rule keeps it; the admin turns it off.
    const keep = await ada.push('team:main', { id: 'main', name: 'Lock team, renamed', lock: rule });
    s = await syncOf(ada);
    const kept = ruleAt(s.body.lock, stamp), was = s.body.lock;
    await org.skew(3600e3);
    const looser = { ...rule, max: 15, at: rule.at + 500 };
    await ada.push('team:main', { id: 'main', name: 'Lock team', lock: looser }, { lock: looser });
    s = await syncOf(ada);
    const loose = J({ ...s.body.lock, at: 0 }) === J({ ...looser, at: 0 }) && s.body.lock.at === was.at;
    const stricter = { ...rule, max: 1, at: rule.at + 1000 };
    await ada.push('team:main', { id: 'main', name: 'Lock team', lock: stricter }, { lock: stricter });
    s = await syncOf(ada);
    const strict = J({ ...s.body.lock, at: 0 }) === J({ ...stricter, at: 0 }) && Math.abs(s.body.lock.at - org.now()) < 60e3 && s.body.lock.at > was.at + 3000e3;
    await org.skew(0);
    ok('a team:main write that names no rule leaves it as it was; a looser one keeps when the grace began; a stricter one replaces it, its grace from the server\'s now', keep.result.ok === true && kept && loose && strict, J([keep.result, was, s.body.lock]));
    const off = await ada.push('team:main', { id: 'main', name: 'Lock team' }, { lock: { on: false } });
    delete bea.reads;
    const again = await syncOf(bea), write = await bea.push('booking:b1', { id: 'b1', title: 'Older again', date: '2027-01-10' });
    ok('turning it off ({ on: false }) lifts it: the pull names no lock, and an older Vdex pulls and writes again', off.result.ok === true && again.status === 200 && !('lock' in again.body) && write.result.ok === true, J([off.result, again.status, again.body.lock, write.result]));
    const peek = await org.peek({ team: ada.tid });
    ok('the server holds the rule and nothing of any device\'s lock', !JSON.stringify(peek).includes('autoLock') && !JSON.stringify(peek).includes('"after"'), '');
  } catch (e) {
    console.error('TEST CRASHED', e); process.exitCode = 1;
  } finally { if (org) await org.stop(); }
})();
