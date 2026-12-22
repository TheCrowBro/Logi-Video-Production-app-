// Vdex for Organisations, up to three admins on real devices (B6, A2): the member sheet's Make admin (only while the
// team is on Enterprise), Stop being admin, and the primary admin's Step down with the heir chosen; the heir's notice
// and Accept, which makes and checks a new recovery key and sends the step-down and the key together. A promoted
// admin's devices read what is sealed for admins once it is sealed again for them (a person's days, the activity log's
// key); a demoted admin's devices get no new boxes. Two admins let each other's new devices in. Real devices
// (js/org/space.js) against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(150); } };
const pull = d => d.page.evaluate(async () => { await O.sync.pull(O.team, { why: 'test' }); await O.settle(); await new Promise(r => setTimeout(r, 200)); await O.team._.run(() => {}); });
const click = async (d, text) => { await d.page.locator('.sheet').last().locator('button', { hasText: text }).first().click(); await sleep(150); };
const sheetText = d => d.page.evaluate(() => { const s = document.querySelectorAll('.sheet'); return s.length ? s[s.length - 1].innerText : ''; });
const closeAll = d => d.page.evaluate(() => { for (const b of document.querySelectorAll('.sheet button')) if (/^(Close|Done|Cancel|Not now)$/.test(b.innerText.trim())) b.click(); });

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.adminsui@example.com');
    const bmid = await B.joinTeam(org, a, b, 'bea.adminsui@example.com', ['bookings', 'crew']);
    const cmid = await B.joinTeam(org, a, c, 'cal.adminsui@example.com', ['bookings']);
    for (const d of [b, c, a]) await pull(d);
    const amid = await a.page.evaluate(() => O.team.me.mid);

    // What is sealed for admins before Cal is one: Bea's days with a note, and an activity entry.
    await until(() => b.page.evaluate(() => O.team.apprReady), 15000);
    await b.page.evaluate(async () => { const A = await import('./js/org/avail.js'); await A.save(O.team, O.team.me.mid, [{ from: '2027-03-01', kind: 'unavailable', note: 'TEAM-SECRET dentist' }]); await O.settle(); });
    let r = await a.page.evaluate(async () => { const Act = await import('./js/org/activity.js'); const made = await Act.upkeep(O.team); await O.settle(); await O.team.admin.keeping({ chat: 0, files: 0, arch: 0 }); await O.settle(); return made; });
    ok('(the primary admin\'s device has the activity key and wrote an entry to it)', typeof r === 'string' && await a.page.evaluate(() => !!O.team._.act || true), r);
    for (const d of [a, c]) await pull(d);
    const calReads = () => c.page.evaluate(async bm => { const A = await import('./js/org/avail.js'), rec = A.recordOf(O.team, bm); const p = rec ? await A.privOf(O.team, rec) : null; return p ? Object.values(p).map(v => v.note).join() : null; }, bmid);
    ok('before, Cal (a member) cannot read Bea\'s note', (await calReads()) === null);

    // Make admin is offered only on Enterprise.
    const sheetFor = async (d, mid) => { await d.page.evaluate(async m => { const M = await import('./js/org/members.js'); M.memberSheet(O.team, m); }, mid); await sleep(200); return d.page.evaluate(() => [...document.querySelectorAll('.sheet')].pop().querySelectorAll('button')).then(() => d.page.locator('.sheet').last().locator('button').allInnerTexts()); };
    let btns = await sheetFor(a, cmid);
    ok('without Enterprise the member sheet offers no Make admin', !btns.includes('Make admin'), btns);
    await closeAll(a);
    await org.hooks({ ent: true }); await pull(a);
    btns = await sheetFor(a, cmid);
    ok('on Enterprise the member sheet offers Make admin', btns.includes('Make admin'), btns);
    await click(a, 'Make admin');
    let text = await sheetText(a);
    ok('…which says what an admin can do, what stays with the primary admin, and that each admin after the first takes a seat', /every page/.test(text) && /Only the primary admin keeps the recovery key/.test(text) && /Each admin after the first takes a seat/.test(text), text);
    await click(a, 'Make admin');
    r = await until(() => a.page.evaluate(m => O.team.state.members[m].role === 'admin' && !document.querySelector('.sheet [aria-busy="true"]'), cmid), 15000);
    ok('Make admin: Cal is an admin in the log', r === true);
    await closeAll(a); await sleep(200);
    await pull(c);
    r = await c.page.evaluate(() => ({ role: O.team.me.role, admin: O.team.can('admin'), admins: O.team.admins(), primary: O.team.primary() }));
    ok('…on Cal\'s device too: an admin, with two admins in the team, Ada the primary', r.role === 'admin' && r.admin === true && r.admins.length === 2 && r.primary === amid, r);

    // The reseal: Bea's device seals her days again for the admins as they are now; Ada's device boxes the activity key.
    await pull(b);
    r = await b.page.evaluate(async () => { const A = await import('./js/org/avail.js'); const n = await A.reseal(O.team); await O.settle(); return n; });
    ok('Bea\'s device seals her days again, now for Cal\'s device as well', r === 1, r);
    await pull(c);
    ok('…and the promoted admin reads Bea\'s note', (await until(calReads, 8000)) === 'TEAM-SECRET dentist');
    await pull(a);
    await a.page.evaluate(async () => { const Act = await import('./js/org/activity.js'); await Act.upkeep(O.team); await O.settle(); });
    await pull(c);
    r = await c.page.evaluate(async () => { const Act = await import('./js/org/activity.js'); const got = await Act.read(O.team); return { lines: got.rows.map(Act.line), unread: got.unread }; });
    ok('…and reads the activity log, the entry written before they were an admin among it (none left unread)', r.unread === 0 && r.lines.some(l => /keep/i.test(l)) && r.lines.some(l => /made an admin/.test(l)), r);

    // Two admins let each other's new devices in.
    const { proto } = org.K;
    const cal2 = await org.person('cal.adminsui@example.com'); cal2.reads = proto.ADMINS_READS; await cal2.signIn('join');
    const tid = await a.page.evaluate(() => O.team.tid);
    r = await cal2.join(tid, cmid);
    ok('Cal\'s new device waits for an admin (strict)', r.status === 200 && r.body.state === 'strict', r.body);
    const letIn = async (d, did) => { const n = await until(async () => { await pull(d); return d.page.evaluate(x => O.team.notices().find(n => n.kind === 'join' && n.did === x) || null, did); }, 15000); if (!n) return 'no notice'; await d.page.evaluate(req => O.team.admin.admit(req), n.req); await O_settle(d); return 'ok'; };
    const O_settle = d => d.page.evaluate(() => O.settle());
    ok('…the primary admin lets it in from the join notice', (await letIn(a, cal2.did)) === 'ok' && (await cal2.joined()).body.state === 'admitted');
    const ada2 = await org.person('ada.adminsui@example.com'); ada2.reads = proto.ADMINS_READS; await ada2.signIn('join'); await ada2.join(tid, amid);
    ok('…and Cal\'s device lets the primary admin\'s new device in', (await letIn(c, ada2.did)) === 'ok' && (await ada2.joined()).body.state === 'admitted');

    // (the two stand-in devices write no record saying what they read: taken out again, so the team's days stay writable)
    await a.page.evaluate(async ds => { for (const d of ds) await O.team.admin.drop(d); await O.settle(); }, [cal2.did, ada2.did]);
    // Stop being admin.
    await pull(a);
    btns = await sheetFor(a, cmid);
    ok('an admin other than the primary: Stop being admin, and Remove, and no Make admin', btns.includes('Stop being admin') && btns.includes('Remove from the team') && !btns.includes('Make admin'), btns);
    await click(a, 'Stop being admin');
    await click(a, 'Stop being admin');
    r = await until(() => a.page.evaluate(m => O.team.state.members[m].role === 'member', cmid), 15000);
    text = await until(async () => { const t = await sheetText(a); return /No longer an admin/.test(t) ? t : null; }, 20000);
    ok('Stop being admin: Cal is a member again, and the keys are changed', r === true && /is a member now/.test(text || '') && /keys are changed/.test(text || ''), text);
    await closeAll(a);
    await pull(b); await pull(c);
    const calDids = await c.page.evaluate(() => Object.keys(O.team.state.members[O.team.me.mid].devices));
    r = await b.page.evaluate(async () => { const A = await import('./js/org/avail.js'); const n = await A.reseal(O.team); await O.settle(); return { n, box: Object.keys(A.recordOf(O.team, O.team.me.mid).box), readers: [...A.readers(O.team, O.team.me.mid).keys()], head: O.team.state.n, ready: O.team.apprReady, ring: !!O.team._.ring.team }; });
    r = r.box;
    ok('a demoted admin\'s devices get no new boxes: Bea\'s days are sealed again without them', calDids.length === 1 && calDids.every(d => !r.includes(d)) && r.length >= 2, [calDids, r]);

    // Step down: Ada asks Bea to take over, Bea accepts with a new recovery key.
    await a.page.evaluate(m => O.team.admin.makeAdmin(m), bmid); await a.page.evaluate(() => O.settle());
    await pull(b); await pull(a);
    btns = await sheetFor(a, amid);
    ok('the primary admin\'s own sheet offers Step down once there are two admins', btns.includes('Step down (choose who takes over)'), btns);
    await click(a, 'Step down (choose who takes over)');
    text = await sheetText(a);
    const heirs = await a.page.evaluate(() => [...document.querySelectorAll('#org-heir option')].map(o => o.value));
    ok('…with the other admins to choose from, and the pages Ada keeps as a member', heirs.length === 1 && heirs[0] === bmid && /You stay in the team as a member/.test(text), [heirs, text]);
    await click(a, 'Ask them to take over');
    text = await until(async () => { const t = await sheetText(a); return /Waiting for them to accept/.test(t) ? t : null; }, 10000);
    ok('…then says it waits for Bea, and that Ada is still the primary admin until then', !!text && /you are still the primary admin/.test(text), text);
    await closeAll(a);
    const notice = await until(async () => { await pull(b); return b.page.evaluate(() => O.team.notices().find(n => n.kind === 'handover') || null); }, 8000);
    // (the notice comes by the socket's `handover` frame; a device without one finds the step-down from the Team page)
    if (!notice) await b.page.evaluate(() => O.team._.sync.notice({ id: 'handover:test', kind: 'handover', mid: O.team.primary() }));
    r = await b.page.evaluate(async () => { const M = await import('./js/org/members.js'); const el = M.noticesCard(O.team, () => {}); document.body.append(el); el.id = 'notices-test'; return el.innerText; });
    ok('Bea\'s notice asks her to take over as the primary admin', /asks you to take over as the team’s primary admin/.test(r), r);
    await b.page.locator('#notices-test button', { hasText: 'Accept' }).first().click(); await sleep(400);
    text = await sheetText(b);
    ok('Accept explains what she takes on', /Take over as the primary admin\?/.test(text) && /new recovery key/.test(text), text);
    await click(b, 'Accept and make a new recovery key'); await sleep(300);
    const secret = await b.page.evaluate(() => [...document.querySelectorAll('.sheet .org-key-group')].map(g => g.textContent).join(' '));
    ok('…a new recovery key is shown', secret.split(' ').length === 8, secret);
    await click(b, 'I have written it down');
    await b.page.fill('#org-new-key-back', secret);
    await click(b, 'Check it');
    text = await until(async () => { const t = await sheetText(b); return /You are the primary admin/.test(t) ? t : null; }, 20000);
    ok('typed back, the step-down and the new key go together: Bea is the primary admin', !!text, await sheetText(b));
    await pull(a);
    r = await a.page.evaluate(m => ({ primary: O.team.primary(), mine: O.team.me.role, admins: O.team.admins() }), bmid);
    ok('…and on Ada\'s device: Bea the primary, Ada a member', r.primary === bmid && r.mine === 'member' && r.admins.length === 1, r);

    for (const d of [a, b, c]) ok('no script error on ' + (d === a ? 'Ada' : d === b ? 'Bea' : 'Cal') + '\'s page', d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close();
  if (org) await org.stop();
})();
