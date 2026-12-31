// Vdex for Organisations, up to three admins and older builds (B6, A2): a Vdex from before the `admins` operation
// cannot reduce a log that holds one, so the server keeps each device's level (devs.rd, from the X-Org-Reads header
// every request of a current build carries) and refuses a team's first `admins` entry while any device of the team is
// below ADMINS_READS or has said nothing (`proto`, why `admins`, naming those devices). Once the team has had one,
// every request below it is told to update (`proto`), a join request too. A team that never promotes is unchanged for
// older builds. Through the real routes of the real Worker in workerd.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 800);
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 100, codesPerAddressHour: 100, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

(async () => {
  let org = null;
  try {
    org = await startOrg({ root: ROOT, vars: VARS, limits: ROOMY });
    const { proto, log } = org.K, READS = proto.ADMINS_READS;
    await org.hooks({ ent: true });
    ok('ADMINS_READS is one more than every level before it', READS === 10 && READS === proto.LOCK_FEEDS_READS + 1, READS);
    const person = async (email, reads) => { const p = await org.person(email); if (reads !== undefined) p.reads = reads; return p; };
    const ada = await person('ada.older@example.com', READS); await ada.signIn('start');
    let r = await ada.startTeam(); if (r.status !== 201) throw new Error('no team ' + J(r.body));
    const T = '/t/' + ada.tid, LOG = T + '/log';
    const joinAs = async (email, reads, { sync = true } = {}) => {
      const p = await person(email, reads), inv = await ada.invite(email, ['bookings']); await p.signIn('join'); await p.join(ada.tid, inv.mid); await ada.sync();
      await ada.admit(p.req, 'auto'); await p.joined(); if (sync) await p.sync(); return p;
    };
    const bea = await joinAs('bea.older@example.com', READS), old = await joinAs('old.older@example.com', proto.LOCK_FEEDS_READS), mute = await joinAs('mute.older@example.com', undefined), quiet = await joinAs('quiet.older@example.com', READS, { sync: false });
    const promote = async (by, mid) => {
      await by.sync();
      const e = await by.entry('admins', { mid, admin: true }), next = await log.reduce(by.state, e), m = by.state.members[mid], had = proto.scopesFor(m.role, m.pages), list = [];
      for (const did of Object.keys(m.devices)) for (const s of proto.SCOPES) if (next.scopes[s] && !had.includes(s)) list.push({ s, e: next.scopes[s].e, to: did });
      const res = await by.api('POST', LOG, { prev: by.state.head, entries: [e], wraps: await by.wraps(list, next) });
      if (res.status === 200) await by.take([e]); return res;
    };
    const rds = (await org.peek({ team: ada.tid })).rds;
    ok('the server keeps each device\'s level: ' + READS + ' where its requests said so, ' + proto.LOCK_FEEDS_READS + ' for an older build, nothing for one that said nothing', rds[ada.did] === READS && rds[bea.did] === READS && rds[old.did] === proto.LOCK_FEEDS_READS && rds[mute.did] === null, J(rds));
    ok('…and nothing for a device let in that has not asked for anything since (it counts as not ready)', rds[quiet.did] === null, J(rds[quiet.did]));
    r = await promote(ada, bea.mid);
    const named = r.body && r.body.devices;
    ok('the team\'s first `admins` entry is refused `proto` (426), why admins, while devices are not ready', r.status === 426 && r.body.error === 'proto' && r.body.why === 'admins' && r.body.min === READS, J(r));
    ok('…naming exactly those devices: the older build, the one that said nothing and the one not seen since', Array.isArray(named) && J(named) === J([old.did, mute.did, quiet.did].sort()), J(named));
    // Each updates (or is dropped), and the promotion goes through.
    old.reads = READS; await old.sync(); await quiet.sync();
    await ada.sync(); await ada.post('drop', { did: mute.did });
    r = await promote(ada, bea.mid);
    ok('once each has updated or been dropped, the promotion is taken', r.status === 200, J(r));
    ok('…and the team keeps that it has had one (kv adminsAt)', !!(await org.peek({ team: ada.tid })).adminsAt);
    // Afterwards, every request below ADMINS_READS is told to update.
    old.reads = proto.LOCK_FEEDS_READS;
    r = await old.api('GET', T + '/sync');
    ok('afterwards an older build\'s pull is refused `proto`, why admins', r.status === 426 && r.body.error === 'proto' && r.body.why === 'admins', J(r));
    r = await old.api('POST', T + '/live-ticket');
    ok('…as is its socket ticket, and its billing', r.status === 426 && (await old.api('GET', T + '/billing')).status === 426, J(r));
    delete old.reads;
    ok('…and a request that says nothing', (await old.api('GET', T + '/sync')).status === 426);
    old.reads = READS;
    ok('the same device on a current build pulls as before', (await old.api('GET', T + '/sync')).status === 200);
    const late = await person('late.older@example.com', proto.LOCK_FEEDS_READS), inv = await ada.invite('late.older@example.com', ['bookings']); await late.signIn('join');
    r = await late.join(ada.tid, inv.mid);
    ok('an older build\'s join request is refused `proto` too (it could not read the log it would be given)', r.status === 426 && r.body.why === 'admins', J(r));
    late.reads = READS; r = await late.join(ada.tid, inv.mid);
    ok('…and taken from a current build', r.status === 200, J(r));
    // Every road that hands out the log holds to it too: a join request's answer (waiting, and let in), a join link's
    // package and the recovery bundle.
    late.reads = proto.LOCK_FEEDS_READS; r = await late.api('GET', '/join?tid=' + ada.tid);
    ok('an older build that filed its request before: polling it (GET /org/join) is refused `proto`, why admins', r.status === 426 && r.body.why === 'admins', J(r));
    late.reads = READS; r = await late.api('GET', '/join?tid=' + ada.tid);
    ok('…a current build is told it waits', r.status === 200 && r.body.state === 'waiting', J(r));
    old.reads = proto.LOCK_FEEDS_READS; r = await old.api('GET', '/join?tid=' + ada.tid);
    ok('a device already let in, on an older build, gets no log from GET /org/join either (`proto`)', r.status === 426 && r.body.why === 'admins' && !r.body.log, J(r));
    old.reads = READS; r = await old.api('GET', '/join?tid=' + ada.tid);
    ok('…and on a current build, the log as before', r.status === 200 && r.body.state === 'admitted' && Array.isArray(r.body.log), J(r && r.body && r.body.state));
    const linked = await person('linked.older@example.com', proto.LOCK_FEEDS_READS), linv = await ada.invite('linked.older@example.com', ['bookings'], { link: true }); await linked.signIn('join');
    r = await linked.api('GET', T + '/pack/' + linv.mid);
    ok('a join link\'s package (GET pack) is refused to an older build (`proto`)', r.status === 426 && r.body.why === 'admins' && !r.body.log, J(r));
    linked.reads = READS; r = await linked.api('GET', T + '/pack/' + linv.mid);
    ok('…and given to a current build', r.status === 200 && !!r.body.pack, J(r && r.body && Object.keys(r.body)));
    ada.reads = proto.LOCK_FEEDS_READS; r = await ada.api('GET', T + '/recovery');
    ok('the recovery bundle (GET recovery) is refused to an older build (`proto`)', r.status === 426 && r.body.why === 'admins' && !r.body.bundle, J(r));
    ada.reads = READS; r = await ada.api('GET', T + '/recovery');
    ok('…and given to a current build', r.status === 200 && !!r.body.bundle, J(r && r.body && Object.keys(r.body)));

    // A team that never promotes is unchanged for older builds.
    await org.trialClear('zed.older@example.com'); const zed = await person('zed.older@example.com'); await zed.signIn('start'); r = await zed.startTeam(); if (r.status !== 201) throw new Error('no second team ' + J(r));
    const zold = await person('zold.older@example.com'); const zi = await zed.invite('zold.older@example.com', ['bookings']); if (!zi.mid) throw new Error('no invitation ' + J(zi.res)); await zold.signIn('join');
    r = await zold.join(zed.tid, zi.mid); await zed.sync(); await zed.admit(zold.req, 'auto'); await zold.joined();
    const zs = await zold.sync();
    ok('a team that never promotes: a build that says nothing joins, pulls and writes as before', r.status === 200 && zs.status === 200 && (await zold.say('g', 'Still here')).status === 200, J([r.status, zs.status]));
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop();
})();
