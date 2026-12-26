// Vdex for Organisations, bulk actions and import after review (B2, ideas 20 and 21; docs/organisations-design.md
// §15.7, §15.8): roles written as the roles track writes them (a grant, and only once every device reads roles), who was
// invited without an email, bookings that are there already, long department names, the departments' chat in the
// unread totals and the email summary, and the keys after a bulk removal. Real devices against the Worker in workerd.
const path = require('path');
const { chromium } = require('playwright');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));

const sheetText = d => d.page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? s.textContent : ''; });
// The words of the results, once they are there: the head line and the sheet are read in one look, so that the words are
// never those of the step before it.
const results = (d, head) => d.page.evaluate(h => { const s = [...document.querySelectorAll('.sheet')].pop(), p = s && s.querySelector('.org-bulk-summary'); return !!p && new RegExp(h).test(p.textContent) && s.textContent; }, head);
// Waits for fn() to answer something, asking every tenth of a second, `ms` worth of asking at most. The budget is the
// asking done, not the clock: a machine paused meanwhile (the page, the server and this spec with it) moves the clock
// on, and a deadline on the clock then ran out at the first look after the pause, before the page had run again.
const until = async (fn, ms = 20000) => { for (let left = ms; ; left -= 100) { const v = await fn().catch(() => false); if (v || left <= 0) return v; await new Promise(r => setTimeout(r, 100)); } };

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.rev@example.com');
    await B.joinTeam(org, a, b, 'bea.rev@example.com', ['bookings', 'crew']);
    for (const d of [a, b]) await d.page.evaluate(async () => { O.I = await import('./js/org/import.js'); O.K = await import('./js/org/bulk.js'); O.M = await import('./js/org/members.js'); O.D = await import('./js/org/depts.js'); });

    /* ---- roles: the roles track's API (role(mid, grant), invite({ role, days }), t.rolesReady) ---- */
    const roles = await a.page.evaluate(async () => {
      const calls = [], fake = ready => ({ me: { mid: 'me' }, rolesReady: ready, admin: { role: async (mid, g) => { calls.push([mid, g]); return true; }, invite: async p => { calls.push(['invite', p]); return { mid: 'n' + calls.length, mail: 'sent' }; }, inDepts: async () => true }, members: () => [], depts: () => [], roles: undefined });
      const hidden = [O.K.PEOPLE.role.when(fake(false)), O.K.PEOPLE.role.when({ admin: {}, rolesReady: true }), O.K.PEOPLE.role.when(fake(true))];
      const f = fake(true), step = role => O.K.PEOPLE.role.step(f, { role });
      const guest = { mid: 'g1', role: 'guest', pages: ['bookings', 'crew'], until: Date.now() + 86400e3 }, free = { mid: 'f1', role: 'freelancer', pages: [], chat: true }, mem = { mid: 'm1', pages: ['bookings', 'money'] };
      const r = [await step('member')(guest), await step('member')(free), await step('freelancer')(mem), await step('guest')(mem), await step('member')(mem)];
      const people = O.I.plan(fake(true), 'people', [{ n: 2, cells: ['F', 'f.rev@example.com', 'Freelancer'] }, { n: 3, cells: ['G', 'g.rev@example.com', 'guest'] }, { n: 4, cells: ['E', 'e.rev@example.com', 'editor'] }], { name: 0, email: 1, role: 2 });
      const off = O.I.plan(fake(false), 'people', [{ n: 2, cells: ['F', 'f.rev@example.com', 'freelancer'] }], { name: 0, email: 1, role: 2 });
      const roleCalls = JSON.parse(JSON.stringify(calls)); calls.length = 0;
      // Change pages, as admin.pages would really give them: never for a freelancer, never Money for a guest.
      const pc = [], pf = { ...fake(true), admin: { pages: async (mid, pages) => { pc.push([mid, pages]); return true; } } }, ps = pages => O.K.PEOPLE.pages.step(pf, { pages });
      const pg = [await ps(['bookings', 'crew'])(free), await ps(['bookings', 'money'])(guest), await ps(['bookings', 'crew', 'money'])(guest), await ps(['crew', 'bookings'])(guest), await ps(['bookings', 'crew'])({ mid: 'm2', pages: ['crew', 'bookings'] }), await ps(['bookings'])(mem)];
      const pagesRun = { pg, pc };
      const st = O.I.stepFor(fake(true), 'people');
      for (const row of people) await st(row);
      return { pagesRun, hidden, r, roleCalls, calls: JSON.parse(JSON.stringify(calls)), opts: O.K.ROLE_CHOICES, people: people.map(x => [x.v.role, x.problem, x.note]), off: [off[0].problem, off[0].note] };
    });
    const pr = roles.pagesRun, pg = pr.pg;
    ok('Change pages leaves a freelancer alone, saying why (no entry sent)', /freelancer has no pages: change their role first/.test(pg[0].skip || '') && !pr.pc.some(c => c[0] === 'f1'), pr);
    ok('…gives a guest the pages without Money, saying Money is never given to a guest', pr.pc.some(c => c[0] === 'g1' && c[1].join() === 'bookings') && /never given to a guest/.test(pg[1].note || '') && /never given to a guest/.test(pg[2].skip || '') && /already/.test(pg[2].skip || ''), pr);
    ok('…and sends nothing where what they would have is what they have (in any order)', /already/.test(pg[3].skip || '') && /already/.test(pg[4].skip || '') && pr.pc.length === 2 && pr.pc[1][0] === 'm1' && pg[5].length === 0, pr);
    ok('Change role is offered only where the team has roles and every device reads them (t.rolesReady)', roles.hidden.join() === 'false,false,true', roles.hidden);
    ok('…its choices are the roles track\'s: member, freelancer, guest', String(roles.opts) === 'member,freelancer,guest', roles.opts);
    const g = Object.fromEntries((roles.roleCalls || []).map(([mid, x], i) => [mid + i, x])), rc = roles.roleCalls || [];
    const isG = (i, mid, role, fn) => rc[i] && rc[i][0] === mid && typeof rc[i][1] === 'object' && rc[i][1].role === role && fn(rc[i][1]);
    void g;
    ok('…and each change is a grant, as role(mid, { role, pages… }) takes it: a guest made a member keeps their pages; a freelancer made a member gets the pages new members get; a member made a freelancer has none (chat kept), a guest has no Money and 7 days',
      rc.length === 4 && isG(0, 'g1', 'member', x => x.pages.join() === 'bookings,crew') && isG(1, 'f1', 'member', x => x.pages.join() === 'bookings,crew,gear,venues') && isG(2, 'm1', 'freelancer', x => x.pages.length === 0 && x.chat === false) && isG(3, 'm1', 'guest', x => x.pages.join() === 'bookings' && x.days === 7), rc);
    ok('…a member already a member is left as they were', roles.r[4] && /already/.test(roles.r[4].skip || ''), roles.r);
    ok('the import reads freelancer and guest as roles (any case); a word that is no role is a member, said so', roles.people[0][0] === 'freelancer' && !roles.people[0][1] && roles.people[1][0] === 'guest' && !roles.people[1][1] && /not a role here/.test(roles.people[2][2]), roles.people);
    ok('…before every device reads roles, a freelancer row is left out, saying why (never invited as a member with pages)', /newest Vdex/.test(roles.off[0] || ''), roles.off);
    const inv = roles.calls.filter(c => c[0] === 'invite').map(c => c[1]);
    ok('…and the role goes in the invitation itself: invite({ role: freelancer, pages: [] }), invite({ role: guest, days: 7 }), a member with no role', inv.length === 3 && inv[0].role === 'freelancer' && inv[0].pages.length === 0 && inv[1].role === 'guest' && inv[1].days === 7 && !inv[1].pages.includes('money') && inv[1].pages.length > 0 && !('role' in inv[2]) && !roles.calls.some(c => c[0] !== 'invite'), roles.calls);

    /* ---- a department's chat counts in the member's unread totals (the Team tab's number) ---- */
    const du = await a.page.evaluate(async () => {
      const cam = await O.D.save(O.team, { name: 'Unread Camera' }); await O.settle();
      const bea = O.team.members().find(m => /bea\.rev/.test(m.email)); await O.D.move(O.team, bea.mid, { add: [cam.id] }); await O.settle();
      const other = await O.D.save(O.team, { name: 'Unread Sound' }); await O.settle();
      for (const [room, text] of [['d.' + cam.id, 'TEAM-SECRET to camera'], ['d.' + cam.id, 'TEAM-SECRET again'], ['d.' + other.id, 'TEAM-SECRET to sound']]) { await O.outbox.message(O.team, { room, text }); await O.settle(); }
      await O.settle(); return { cam: cam.id, other: other.id };
    });
    const bu = await b.page.evaluate(async ([cam, other]) => {
      const C = await import('./js/org/chat.js'); await C.start();
      const got = await O.wait(async () => { await O.sync.pull(O.team); const u = C.unread(); return u.departments === 2 && u; }, 15000);
      const u = got || C.unread();
      return { u, cam: C.unread('d.' + cam).n, other: C.unread('d.' + other).n };
    }, [du.cam, du.other]);
    ok('a member\'s unread totals count their own departments\' chats (2 in Camera), not the chats of departments they are not in', bu.u.departments === 2 && bu.u.n === bu.u.general + bu.u.bookings + 2 && bu.cam === 2 && bu.other === 1, bu);

    /* ---- bookings already there (an import done again, or a row twice in the file) are left out ---- */
    const dup = await a.page.evaluate(async () => {
      O.store.update(d => { d.bookings.push({ id: 'rv1', title: 'Alpha Shoot', date: '2030-05-01', status: 'Confirmed', crew: [], updatedAt: Date.now() }); });
      const rows = O.I.plan(O.team, 'bookings', [['alpha shoot ', '01/05/2030'], ['Alpha shoot', '2030-05-02'], ['Bravo', '2030-05-03'], ['BRAVO', '3.5.30'], ['Charlie', '2030-05-04']].map((cells, i) => ({ n: i + 2, cells })), { title: 0, date: 1 });
      return rows.map(r => r.problem);
    });
    ok('a booking import leaves out a row whose title and day are a booking\'s already (any case), and a row that repeats an earlier one', /already/i.test(dup[0]) && !dup[1] && !dup[2] && /earlier row/.test(dup[3]) && !dup[4], dup);

    /* ---- the import says who was invited without an email (past the team's 5 a day on a trial) ---- */
    await a.page.evaluate(async () => { const box = document.createElement('div'); box.id = 'mc'; document.body.append(box); const draw = () => box.replaceChildren(O.M.membersCard(O.team, draw)); draw(); });
    await a.page.click('#mc [data-import-people]');
    await until(() => a.page.evaluate(() => !!document.querySelector('#org-imp-paste')));
    await a.page.fill('#org-imp-paste', 'Name,Email\n' + Array.from({ length: 6 }, (_, i) => `Pat ${i},pat${i}.rev@example.com`).join('\n'));
    await a.page.evaluate(() => [...document.querySelectorAll('.sheet button')].find(x => x.textContent.trim() === 'Use the pasted rows').click());
    await until(() => a.page.evaluate(() => !!document.querySelector('.org-imp-rows')));
    await a.page.evaluate(() => [...document.querySelectorAll('.sheet button')].find(x => x.textContent.trim() === 'Next').click());
    await until(async () => /Do it/.test(await sheetText(a)));
    await a.page.evaluate(() => [...document.querySelectorAll('.sheet button')].find(x => x.textContent.trim().startsWith('Do it')).click());
    const imp = await until(() => results(a, '^6 done'), 60000);
    const listed = await a.page.evaluate(() => [...document.querySelectorAll('.sheet .org-bulk-noted li')].map(li => li.textContent));
    ok('an import past the day\'s invitation emails lists who was invited without an email, and what to do', !!imp && /Invited, with something left to do/.test(imp) && listed.length === 2 && listed.every(t => /Pat [45]/.test(t) && /^Row \d+: Pat [45].*Not emailed.*(Send again|join link)/.test(t)), [imp || await sheetText(a), listed]);
    await a.page.evaluate(() => [...document.querySelectorAll('.sheet button')].find(x => x.textContent.trim() === 'Close').click());
    await a.page.evaluate(() => document.getElementById('mc').remove());

    /* ---- a long department name (past 40 characters, with doubled spaces) on several rows is one department ---- */
    const long = 'Post-production   and Colour Grading Department';
    const dl = await a.page.evaluate(async long => {
      const rows = O.I.fit(O.team, 'people', O.I.plan(O.team, 'people', [{ n: 2, cells: ['Quin', 'quin.rev@example.com', long] }, { n: 3, cells: ['Rae', 'rae.rev@example.com', long + ', ' + long.toUpperCase()] }], { name: 0, email: 1, depts: 2 }));
      const notes = rows.map(r => r.problem + '|' + r.note);
      const res = await O.K.run(O.team, rows, O.I.stepFor(O.team, 'people'));
      await O.settle();
      const ds = O.team.depts().filter(d => /^Post-production/.test(d.name));
      const ms = O.team.members().filter(m => /^(quin|rae)\.rev/.test(m.email));
      // an invitation refused (no seat, say): no department is left behind
      const made = [], fake = { depts: () => [], members: () => [], admin: { depts: async l => { made.push(l); }, invite: async () => { throw Object.assign(new Error('No seat left.'), { said: true }); }, inDepts: async () => true } };
      const bad = await O.K.run(fake, [{ n: 9, v: { email: 'x.rev@example.com', name: 'X', role: 'member', depts: ['Lighting'] }, problem: '', note: '' }], O.I.stepFor(fake, 'people'));
      return { notes, states: res.map(r => r.state + ':' + (r.why || '')), ds: ds.map(d => d.name), inIt: ms.map(m => (m.depts || []).length), made: made.length, bad: bad[0].state };
    }, long);
    ok('rows naming the same long department (cut to 40 characters, spaces collapsed, any case) make it once and put each person in it', dl.states.join() === 'done:,done:' && dl.ds.length === 1 && dl.inIt.join() === '1,1' && /New department: /.test(dl.notes[0]) && /New department: /.test(dl.notes[1]) && !/,/.test(dl.notes[1].split('New department: ')[1] || ''), dl);
    ok('…and a row whose invitation is refused leaves no new department behind', dl.bad === 'failed' && dl.made === 0, dl);

    /* ---- (last: it takes Bea out) a bulk removal says whether the keys were changed ---- */
    await a.page.evaluate(async () => { const box = document.createElement('div'); box.id = 'mc'; document.body.append(box); const draw = () => box.replaceChildren(O.M.membersCard(O.team, draw)); draw(); });
    await a.page.click('#mc [data-bulk-people]');
    await until(() => a.page.evaluate(() => document.querySelectorAll('.sheet .org-bulk-pick input').length >= 2));
    await a.page.click('.sheet [data-bulk-all]');
    await a.page.selectOption('#org-bulk-what', 'remove');
    await a.page.evaluate(() => [...document.querySelectorAll('.sheet button')].find(x => x.textContent.trim() === 'Next').click());
    await until(async () => /Do it/.test(await sheetText(a)));
    await a.page.evaluate(() => [...document.querySelectorAll('.sheet button')].find(x => x.textContent.trim().startsWith('Do it')).click());
    const rmText = await until(() => results(a, '^\\d+ done'), 120000);
    ok('a bulk removal of a member and an invitation ends saying whether the keys were changed, as removing one does', !!rmText && /The keys are changed: what is written from now on is closed to them\./.test(rmText), rmText || await sheetText(a));


    for (const d of [a, b]) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);

    /* ---- the server: a department's chat in the email summary and on the admin's Storage card (the clock moves: last) ---- */
    const DAY = 86400e3, HOUR = 3600e3;
    await org.set({ limits: { codesPerAddressDay: 100, codesPerAddressHour: 100 } });
    await org.trialClear('ada.revd@example.com');
    const ada = await org.person('ada.revd@example.com'); await ada.signIn('start');
    if ((await ada.startTeam()).status !== 201) throw new Error('no team');
    const T = '/t/' + ada.tid;
    const inv2 = await ada.invite('bea.revd@example.com', ['bookings'], { mail: false }), bea = await org.person('bea.revd@example.com');
    await bea.signIn('join'); await bea.join(ada.tid, inv2.mid); await ada.sync(); await ada.admit(bea.req, 'admin'); await bea.joined(); await bea.sync();
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: '10' } });
    const on = await bea.api('POST', T + '/digest', { how: 'daily', email: bea.email });
    const droom = 'd.' + 'Q'.repeat(22);
    await ada.say(droom, 'TEAM-SECRET to the department'); await ada.say(droom, 'TEAM-SECRET again', { after: ada.rooms[droom] });
    await ada.say('g', 'TEAM-SECRET to everyone');
    const space = await ada.api('GET', T + '/space');
    await org.flush(); await org.skew(DAY + HOUR); for (const p of [ada, bea]) await p.signIn('join');
    await org.alarm({ team: ada.tid }); await org.alarm({ team: ada.tid }); await org.settle();
    const mail = org.mail.filter(m => m.to === bea.email && /What is new in your team/.test(m.subject));
    ok('the email summary counts a department\'s chat with General (3 new messages by others)', on.status === 200 && mail.length === 1 && /: 3 new messages\./.test(mail[0].text), JSON.stringify([on.status, mail.map(m => m.text)]));
    const sc = space.body && space.body.space && space.body.space.chat;
    ok('the admin\'s Storage card has departments\' chats on a row of their own, not under bookings', space.status === 200 && sc && sc.departments && sc.departments.count === 2 && sc.general.count === 1 && !sc.bookings, JSON.stringify(space.body));
    await org.set({ vars: { ORG_DIGESTS_PER_DAY: null }, skew: 0, reset: true });
  } catch (err) { console.log('FAIL the spec crashed — ' + ((err && err.stack) || err)); process.exitCode = 1; }
  await browser.close();
  if (org) await org.stop();
})();
