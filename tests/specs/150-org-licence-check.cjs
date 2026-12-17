// Vdex for Organisations, the weekly licence check (docs/organisations-design.md §10.13): once a week, at each team's
// own random day and hour, the team's object looks at what the server already holds (when and from which country its
// devices are used, its member list and log, what it pays for) and finds:
//   a  its own random moment of the week, then every 7 days at that day and hour; nothing found in normal use (one
//      person with a phone, a laptop and the desktop app, a replaced computer, travel); what it noted of the week goes
//   b  shared sign-ins: one member's devices used in the same hour from two countries on 3 days of a week
//   c  devices swapped often: 4 new devices for one member in a week, past the member's first week
//   d  seats rotated: members taken out and new ones let in (3, or 30% of the seats), or 2 people let in again
//   e  paid-status mismatch: more members than seats with no over-seats notice running
// What is found goes to the owner's list (the Meter) and the admin is warned: an email that says how to contest it
// (reply to support@crowmade.app), and a note on the Team page. ORG150=<letters> runs some groups only.
const path = require('path');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + extra : ''));
const REPO = path.resolve(__dirname, '../..');
const ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const J = v => String(JSON.stringify(v)).slice(0, 600);
const want = g => !process.env.ORG150 || process.env.ORG150.includes(g);
const DAY = 86400e3, WEEK = 7 * DAY, HOUR = 3600e3;
const ROOMY = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, codesPerAddressDay: 500, codesPerAddressHour: 500, openPerMinute: 5000, openPerDay: 50000, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, invitePerTeamDay: 500 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

(async () => {
  const stops = [];
  const open = async o => { const h = await startOrg({ root: ROOT, ...o }); stops.push(h); return h; };
  try {
    // Each team's first check a week less an hour after its first alarm, so a spec's days of use come before it.
    const org = await open({ vars: VARS, limits: { ...ROOMY, checkFirstMs: WEEK - HOUR } });
    let n = 0;
    const adminOf = async () => { const a = await org.person('admin@check' + (++n) + '.example'); await a.signIn('start'); const r = await a.startTeam(); if (r.status !== 201) throw new Error('no team: ' + J(r.body)); return a; };
    const memberOf = async (admin, email) => { const inv = await admin.invite(email, undefined, { mail: false }); if (!inv.res || inv.res.status !== 200) throw new Error('invite: ' + J(inv.res && inv.res.body)); const p = await org.person(email); await p.signIn('join'); await p.join(admin.tid, inv.mid); await admin.sync(); const r = await admin.admit(p.req); if (r.status !== 200) throw new Error('not admitted: ' + J(r.body)); await p.joined(); p.cursor = ''; return p; };
    const deviceOf = async (admin, member) => { const p = await org.person(member.email); await p.signIn('join'); await p.join(admin.tid, member.mid); await admin.sync(); const r = await admin.admit(p.req, member === admin ? 'admin' : 'auto'); if (r.status !== 200) throw new Error('not admitted: ' + J(r.body)); await p.joined(); p.cursor = ''; return p; };
    // A request from a device, from a country and region (Cloudflare's request.cf, X-Test-Place in the harness).
    const from = (p, place) => p.api('GET', '/t/' + p.tid + '/sync?since=', undefined, { headers: { 'X-Test-Place': place } });
    const peek = tid => org.peek({ team: tid });
    let skew = 0;
    const at = async ms => { skew = ms; await org.flush(); await org.skew(ms); };
    // The team's check, now: the clock moved to its next moment, and its alarm run.
    const check = async t => { const c = (await peek(t.tid)).chk; if (!c || !c.next) { await org.alarm({ team: t.tid }); } const next = (await peek(t.tid)).chk.next; await at(Math.max(skew, next - Date.now() + 1000)); await org.alarm({ team: t.tid }); await org.flush(); await org.settle(); return (await peek(t.tid)).chk; };
    const last = c => (c && c.weeks.length ? c.weeks[c.weeks.length - 1] : { flags: [] });
    const kinds = c => last(c).flags.map(f => f.kind).sort().join();
    const listed = async tid => ((await org.peek({ meter: 1 })).chk.teams || []).find(r => r.tid === tid);
    const warned = admin => org.mail.filter(m => m.to === admin.email && /weekly licence check found something/.test(m.subject));

    /* ========================== a: the team's own moment; normal use; what is kept ========================== */
    if (want('a')) {
      await org.set({ limits: { checkFirstMs: null } });
      const r1 = await adminOf(), r2 = await adminOf(), t0 = org.now();
      await org.alarm({ team: r1.tid }); await org.alarm({ team: r2.tid });
      const m1 = (await peek(r1.tid)).chk.next, m2 = (await peek(r2.tid)).chk.next;
      ok('a team is first checked at a random moment of the coming week, each team at its own', m1 > t0 && m1 <= t0 + WEEK + 60e3 && m2 > t0 && m2 <= t0 + WEEK + 60e3 && m1 !== m2, J([m1 - t0, m2 - t0]));
      await org.set({ limits: { checkFirstMs: WEEK - HOUR } });
      const t1 = await adminOf(); await org.alarm({ team: t1.tid });
      const n1 = (await peek(t1.tid)).chk.next;
      // One person, normal use: a phone, a laptop and the desktop app at once, at home; a week of travel, every device moving together.
      const laptop = await deviceOf(t1, t1), phone = await deviceOf(t1, t1);
      for (let d = 0; d < 6; d++) {
        await at(skew + DAY);
        const place = d < 3 ? 'GB-ENG' : ['ES-MD', 'FR-IDF', 'DE-BE'][d - 3];
        for (const p of [t1, laptop, phone]) await from(p, place);
      }
      const seenRows = (await peek(t1.tid)).count.chk_seen;
      const c = await check(t1);
      ok('…every 7 days at that same day and hour', c.next - n1 === WEEK || (c.next - n1) % WEEK === 0, J(c.next - n1));
      ok('normal use is not found: one person using three devices at once at home, then travelling with all of them through three countries', seenRows >= 6 && c.weeks.length === 1 && last(c).flags.length === 0 && c.streak === 0 && !(await listed(t1.tid)) && !warned(t1).length, J([seenRows, c]));
      ok('the hours and places of the week looked at are not kept once it is checked', (await peek(t1.tid)).count.chk_seen === 0, J((await peek(t1.tid)).count));
    }

    /* ===================================== b: shared sign-ins ===================================== */
    if (want('b')) {
      const a = await adminOf(), m = await memberOf(a, 'shared@check.example'), m2 = await deviceOf(a, m);
      await org.alarm({ team: a.tid });
      // Two days of one member's devices in the same hour in two countries: not yet.
      for (let d = 0; d < 2; d++) { await at(skew + DAY); await from(m, 'GB-ENG'); await from(m2, 'ES-CT'); }
      let c = await check(a);
      ok('one member\'s devices used in the same hour from two countries on 2 days of a week is not found (a VPN on one day, a trip)', last(c).flags.length === 0, J(last(c)));
      for (let d = 0; d < 3; d++) { await at(skew + DAY); await from(m, 'GB-ENG'); await from(m2, 'ES-CT'); }
      c = await check(a);
      const f = last(c).flags.find(x => x.kind === 'shared');
      ok('…on 3 days of a week it is found: shared sign-ins, for that member, with the days and the countries and nothing finer', kinds(c) === 'shared' && f.mid === m.mid && f.days === 3 && J(f.countries) === J(['ES', 'GB']) && !/CT|ENG/.test(J(c)), J(c));
      const row = await listed(a.tid);
      ok('…it goes on the owner\'s list (the Meter), week 1 of 4', !!row && row.streak === 1 && /shared/.test(row.flags), J(row));
      const mail = warned(a);
      ok('…and the admin is warned by email: what was found, week 1 of 4, what a ban would do, and how to contest it (reply to support@crowmade.app); no member\'s id', mail.length === 1 && /week 1 of 4/.test(mail[0].text) && /two countries \(ES, GB\) on 3 days/.test(mail[0].text) && /reply to support@crowmade\.app/.test(mail[0].text) && /cannot read what your team writes/.test(mail[0].text) && !mail[0].text.includes(m.mid), J(mail.map(x => x.text)));
      await a.sync();
      const note = (a.last.notes || []).find(x => x.kind === 'check');
      ok('…and on the Team page: a note for the admin naming the member', !!note && J(note.kinds) === J(['shared']) && note.week === 1 && note.mids.includes(m.mid), J(a.last.notes));
      await m.sync(); ok('…which members are not shown', !(m.last.notes || []).length, J(m.last.notes));
      c = await check(a);
      ok('a week with nothing found ends the count: the team is off the list', last(c).flags.length === 0 && c.streak === 0 && !(await listed(a.tid)), J([c, await listed(a.tid)]));
    }

    /* ================================== c: devices swapped often ================================== */
    if (want('c')) {
      const a = await adminOf(), m = await memberOf(a, 'swapper@check.example');
      await org.alarm({ team: a.tid });
      await at(skew + 8 * DAY); // past the member's first week, when a phone, a laptop and the desktop app come in
      for (let i = 0; i < 3; i++) await deviceOf(a, m);
      let c = await check(a);
      ok('3 new devices for one member in a week is not found (a new computer, a new phone, a browser set up again)', last(c).flags.length === 0, J(last(c)));
      await org.set({ limits: { checkNewDevices: 3 } }); await at(skew + 8 * DAY);
      // three devices dropped to make room, three new ones in
      await a.sync(); for (const did of Object.keys(a.state.members[m.mid].devices).slice(1)) { const r = await a.post('drop', { did }); if (r.status !== 200) throw new Error('drop: ' + J(r.body)); }
      for (let i = 0; i < 3; i++) await deviceOf(a, m);
      c = await check(a);
      await org.set({ limits: { checkNewDevices: null } });
      const f = last(c).flags.find(x => x.kind === 'devices');
      ok('…at the limit (checkNewDevices, set to 3 here) it is found: devices swapped often, for that member', kinds(c) === 'devices' && f.mid === m.mid && f.n === 3, J(c));
    }

    /* ======================================== d: seats rotated ======================================== */
    if (want('d')) {
      const a = await adminOf(), team = [];
      for (let i = 0; i < 3; i++) team.push(await memberOf(a, 'crew' + i + '@check.example'));
      await org.alarm({ team: a.tid });
      await at(skew + 8 * DAY);
      // Two out and two new in: a team's normal comings and goings.
      await a.sync(); for (const p of team.slice(0, 2)) { const r = await a.post('remove', { mid: p.mid }); if (r.status !== 200) throw new Error('remove: ' + J(r.body)); }
      for (let i = 0; i < 2; i++) await memberOf(a, 'new' + i + '@check.example');
      let c = await check(a);
      ok('2 members taken out and 2 new ones let in in a week is not found', last(c).flags.length === 0, J(last(c)));
      // Then three out (one leaves) and three in, two of them people who were taken out before.
      await a.sync(); { const r = await a.post('remove', { mid: team[2].mid }); if (r.status !== 200) throw new Error('remove: ' + J(r.body)); }
      await memberOf(a, 'new2@check.example');
      const back = [await memberOf(a, 'crew0@check.example'), await memberOf(a, 'crew1@check.example')];
      await a.sync(); for (const mid of Object.keys(a.state.members).filter(x => a.state.members[x].state === 'member' && x !== a.state.admin && !back.some(b => b.mid === x)).slice(0, 2)) { const r = await a.post('remove', { mid }); if (r.status !== 200) throw new Error('remove: ' + J(r.body)); }
      c = await check(a);
      const f = last(c).flags.find(x => x.kind === 'seats');
      ok('3 out and 3 new in a week (30% of 10 seats), 2 of them let in again after being taken out: seats rotated, put on the admin', kinds(c) === 'seats' && f.mid === a.mid && f.out === 3 && f.in === 3 && f.back === 2 && f.seats === 10, J(c));
      const mail = warned(a);
      ok('…the warning says so in numbers', mail.length === 1 && /3 members were taken out of the team and 3 new members let in this week, 2 people of them let in again/.test(mail[0].text), J(mail.map(x => x.text)));
    }

    /* =================================== e: paid-status mismatch =================================== */
    if (want('e')) {
      const a = await adminOf();
      for (let i = 0; i < 2; i++) await memberOf(a, 'over' + i + '@check.example');
      await org.alarm({ team: a.tid });
      await org.hooks({ seats: 1 }); // the billing stand-in: 1 seat, and no over-seats notice running
      const c = await check(a);
      await org.hooks({ reset: true });
      const f = last(c).flags.find(x => x.kind === 'paid');
      ok('more members than seats with no over-seats notice running: a paid-status mismatch, for the team (no member)', kinds(c) === 'paid' && f.why === 'seats' && f.members === 2 && f.seats === 1 && !f.mid, J(c));
      ok('…the admin is told it in words', warned(a).some(m => /The team has 2 members for 1 seat\./.test(m.text)), J(warned(a).map(x => x.text)));
    }

    const lines = stops.flatMap(h => h.logs.map(l => l.message)).join('\n');
    ok('no error was logged', !/org [a-z]+ .*server/.test(lines), lines.slice(-1500));
  } catch (e) { console.log('FAIL the spec crashed — ' + (e && e.stack || e)); }
  finally { for (const h of stops) await h.stop(); }
})();
