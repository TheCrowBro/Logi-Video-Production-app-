// Vdex for Organisations, the server's own costs (docs/organisations-design.md §10.8, §16): what a team's devices can
// make the server do, and pay for, beyond the requests counted against the team's day. Each case is a way the final
// security and cost review found to run up the bill, made through the real routes of the real Worker in workerd
// (tests/org-harness.cjs), and shown bounded: socket frames have a budget and marks count against the day; an admin's
// reads past the day have an allowance of their own, and a sync reads no table whole; Buy tickets are one at a time;
// no chunk is left in the bucket that no file row counts; a push counts its items; a sync loads no more than its page.
// Needs `npm ci --prefix cloudflare`. The attacks of SEC-01 to SEC-06 are spec 139-org-abuse.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 400);

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  const adminOf = async (org, email, opts) => { const a = await org.person(email, opts); await a.signIn('start'); const r = await a.startTeam(); if (r.status !== 201) throw new Error('no team: ' + J(r.body)); return a; };
  const memberOf = async (org, admin, email, pages, opts) => { const inv = await admin.invite(email, pages, { mail: false }), p = await org.person(email, opts); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync(); await admin.admit(p.req); await p.joined(); p.cursor = ''; return Object.assign(p, { inv }); };
  try {
    const org = await open({ vars: { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '50' }, limits: { authStartMs: 0, codesPerTrialTeamDay: 1000, startCodesPerRequesterDay: 50, codesPerRequesterDay: 50, codesPerAddressDay: 100, codesPerAddressHour: 100 } });
    const ada = await adminOf(org, 'ada@cost1.example'), tid = ada.tid, peek = () => org.peek({ team: tid });
    const bob = await memberOf(org, ada, 'bob@cost2.example');

    /* ------------------------------ socket frames: a budget, and marks count (review 1) ------------------------------ */
    {
      await ada.say('g', 'hello'); await ada.say('g', 'again'); await bob.sync();
      const s1 = await bob.live(); await s1.wait('hello');
      const c0 = (await peek()).counted;
      for (let i = 0; i < 3; i++) s1.send({ t: 'mark', room: 'g', seq: 1 + (i % 2) }); await sleep(300);
      const c1 = (await peek()).counted;
      ok('each `mark` frame counts against the team\'s day and the member\'s quarter, as POST read does', c1 === c0 + 3 && !s1.closed, J([c0, c1, s1.closed]));
      // A socket's frames have a budget (here 10 at once): past it the socket is closed with 1008, whatever the frames are.
      await org.set({ limits: { socketFramesBurst: 10 } });
      const s2 = await bob.live(); await s2.wait('hello'); await sleep(100);
      for (let i = 0; i < 9; i++) s2.send('x'); await sleep(300);
      const within = !s2.closed;
      for (let i = 0; i < 30; i++) s2.send('x'); await sleep(400);
      ok('a socket\'s frames have a budget: within it nothing happens; a flood of frames (anything, not only marks) closes the socket with 1008', within && !!s2.closed && s2.closed.code === 1008, J([within, s2.closed]));
      await org.set({ limits: { socketFramesBurst: null } });
      // With the team's day used up, a mark is refused like any request: the socket is closed, and nothing is counted.
      const s3 = await bob.live(); await s3.wait('hello'); const c2 = (await peek()).counted;
      await org.set({ limits: { requestsDay: c2 } });
      s3.send({ t: 'mark', room: 'g', seq: 2 }); await sleep(300);
      const c3 = (await peek()).counted; await org.set({ limits: { requestsDay: null } });
      ok('…and once the team\'s day is used up a mark frame is refused: the socket is closed (1008) and nothing more is counted', !!s3.closed && s3.closed.code === 1008 && c3 === c2, J([s3.closed, c2, c3]));
      for (const s of [s1, s2, s3]) s.close();
    }
  } catch (e) {
    console.log('FAIL spec crashed — ' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    for (const h of stops) await h.stop().catch(() => {});
  }
})();
