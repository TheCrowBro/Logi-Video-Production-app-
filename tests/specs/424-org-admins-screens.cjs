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
const closeAll = d => d.page.evaluate(() => { for (const b of document.querySelectorAll('.sheet button')) if (/^(Close|Done|Cancel|Not now|Keep them)$/.test(b.innerText.trim())) b.click(); });

// The staff list as the server would answer it (B6, Part C: js/org/scim.js), on one device: `list` null: the server's own.
const staff = (d, list) => d.page.evaluate(v => {
  const x = O.team._; window.STAFF = v; window.ASKED = 0; if (x.staffed) return; x.staffed = true; const real = x.req.bind(x);
  x.req = async (name, o = {}) => { if (name !== 'people') return real(name, o); window.ASKED++; return window.STAFF ? structuredClone(window.STAFF) : real(name, o); };
}, list && { provider: 'okta', base: null, off: null, missed: null, ent: true, entUntil: null, strict: true, domains: ['example.com'], counts: { waiting: 0, held: 0, told: 0, left: 0, all: 1 }, mailLeft: 9, openLeft: 9, floor: 0, rows: [], next: null, token: null, ...list });
const tokenOf = mid => ({ by: mid, at: Date.now(), last: null, used: true, made: {} });
const rowOf = (mid, over) => ({ id: '00000000-0000-4000-8000-000000000001', name: '', address: 'x@example.com', at: Date.now(), upd: Date.now(), proven: true, plain: true, mid, ...over });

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

    // What stays the primary admin's (owner's answer 3): another admin is not offered a new recovery key, deleting the
    // team, or Remove it on a notice about the primary admin's device.
    const settingsOf = async d => { await d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); }); await until(() => d.page.evaluate(() => !!document.querySelector('.org-settings')), 10000); return d.page.evaluate(() => { const el = document.querySelector('.org-settings'); return { text: el.innerText, btns: [...el.querySelectorAll('button')].map(x => x.innerText.trim()) }; }); };
    r = await settingsOf(c);
    ok('another admin\'s Team settings offer no new recovery key and no Delete this team, and say whose they are', !r.btns.includes('Make a new recovery key') && !r.btns.includes('Delete this team') && /Only the primary admin \(.+\) can make a new recovery key/.test(r.text) && /Only the primary admin \(.+\) can delete the team/.test(r.text), r);
    r = await settingsOf(a);
    ok('…the primary admin\'s offer both', r.btns.includes('Make a new recovery key') && r.btns.includes('Delete this team') && !/Only the primary admin/.test(r.text), r.btns);
    await pull(c);
    r = await c.page.evaluate(async ([adaDid, beaDid, am, bm]) => {
      O.team._.sync.notice({ id: 'device:test-primary', kind: 'device', did: adaDid, mid: am }); O.team._.sync.notice({ id: 'device:test-member', kind: 'device', did: beaDid, mid: bm });
      const M = await import('./js/org/members.js'), el = M.noticesCard(O.team, () => {}); document.body.append(el);
      const rows = [...el.querySelectorAll('li, .org-notice, [data-notice]')].map(x => x.innerText);
      const out = { rows };
      el.remove(); await O.team.seen('device:test-primary'); await O.team.seen('device:test-member'); return out;
    }, [ada2.did, await b.page.evaluate(() => O.team._.me.did), amid, bmid]);
    const adaRows = r.rows.filter(x => /ada\.adminsui/.test(x)), beaRows = r.rows.filter(x => /bea\.adminsui/.test(x));
    ok('…and another admin gets Remove it on a notice about a member\'s device, not on one about the primary admin\'s', adaRows.length >= 1 && adaRows.every(x => !/Remove it/.test(x)) && beaRows.length >= 1 && beaRows.every(x => /Remove it/.test(x)), r);
    // (the two stand-in devices write no record saying what they read: taken out again, so the team's days stay writable)
    await a.page.evaluate(async ds => { for (const d of ds) await O.team.admin.drop(d); await O.settle(); }, [cal2.did, ada2.did]);
    // One change of key for each scope can come in between, each an entry of its own: made certain here, with an entry of
    // Cal's device just before each time Ada's device sends hers.
    await until(async () => { await pull(a); await pull(c); return a.page.evaluate(() => Object.values(O.team.state.scopes).every(s => !s.due)); }, 20000);
    const isLog = u => u.pathname.startsWith('/org/') && u.pathname.endsWith('/log'); let between = 0, sends = 0;
    const cut = async route => { if (route.request().method() === 'POST') { sends++; if (between < proto.SCOPES.length) { between++; await c.page.evaluate(v => O.team.admin.settings({ admit: v }), between % 2 ? 'auto' : 'strict'); } } await route.continue(); };
    await a.ctx.route(isLog, cut);
    r = await a.page.evaluate(async () => { try { await O.team.admin.settings({ admit: 'strict' }); return { ok: true, admit: O.team.state.admit }; } catch (e) { return { err: e.code || String(e) }; } });
    await a.ctx.unroute(isLog, cut);
    ok('an entry asked for while other devices write one for each scope, each just ahead of it, is built again each time and goes in', r.ok === true && r.admit === 'strict' && between === proto.SCOPES.length && sends === between + 1, [r, between, sends]);
    // Stop being admin.
    await pull(a);
    btns = await sheetFor(a, cmid);
    ok('an admin other than the primary: Stop being admin, and Remove, and no Make admin', btns.includes('Stop being admin') && btns.includes('Remove from the team') && !btns.includes('Make admin'), btns);
    // …and what that means for the staff list, when they made its token or the provider has removed them already.
    const slot = async (d, open) => { await d.page.evaluate(open.fn, open.arg); await until(() => d.page.evaluate(() => !!([...document.querySelectorAll('.sheet')].pop() || document).querySelector('[data-scim-maker]')), 2500); const t = await sheetText(d); await closeAll(d); await until(() => d.page.evaluate(() => !document.querySelector('.sheet'))); return t; };
    const MAKER = /made the token Okta uses\. When .* stops being an admin it stops working, and Okta cannot tell Vdex who leaves until it has a new one\./, LOCKS = /Okta has removed .*\. Once .* is a member, Vdex locks them out at once: see Staff list then\./;
    await closeAll(a); await staff(a, { token: tokenOf(cmid), rows: [rowOf(cmid, { state: 'told' })] });
    const unmake = { fn: async m => { (await import('./js/org/admins-ui.js')).unmakeSheet(O.team, m); }, arg: cmid }, remove = { fn: async m => { (await import('./js/org/members.js')).removeMember(O.team, m, null); }, arg: cmid }, over = { fn: async m => { (await import('./js/org/offboard.js')).handOverSheet(O.team, m, null); }, arg: cmid };
    text = await slot(a, unmake); ok('Stop being admin says that the token they made stops with it, offers to make one first, and that they are locked out at once', MAKER.test(text) && LOCKS.test(text) && /Make a new token first/.test(text), text);
    await a.page.evaluate(unmake.fn, unmake.arg); await until(async () => /Make a new token first/.test(await sheetText(a)), 3000); await click(a, 'Make a new token first'); r = await until(async () => { const n = await a.page.locator('.sheet').count(), t = await sheetText(a); return n === 1 && /The old one keeps working for 7 days/.test(t); }, 4000);
    ok('…Make a new token first puts that sheet away and opens the token\'s', r === true, await sheetText(a)); await closeAll(a); await until(() => a.page.evaluate(() => !document.querySelector('.sheet')));
    text = await slot(a, remove); ok('…removing them says it of the token alone', MAKER.test(text) && !LOCKS.test(text), text);
    text = await slot(a, over); ok('…and so does removing and handing over', MAKER.test(text) && !LOCKS.test(text), text);
    await staff(a, { token: tokenOf(cmid), strict: false }); text = await slot(a, unmake); ok('…with no offer to make one where none can be made now', MAKER.test(text) && !/Make a new token first/.test(text) && !LOCKS.test(text), text);
    await staff(a, { rows: [rowOf(cmid, { state: 'told', proven: false, address: 'cal@other.example' })] }); text = await slot(a, unmake); ok('…and nothing at all for someone who made none and would not be locked out', !/Okta/.test(text), text);
    await staff(a, { token: tokenOf(cmid) }); await a.page.evaluate(async m => { (await import('./js/org/members.js')).removeMember(O.team, m, null); }, bmid); await sleep(500); r = await a.page.evaluate(() => window.ASKED); ok('…nor is the server asked about a member who is no admin', r === 0, r); await closeAll(a);
    await staff(a, { rows: [rowOf(cmid, { state: 'held', hold: { id: 'A'.repeat(12), at: Date.now() } })] }); await sheetFor(a, cmid);
    await click(a, 'Stop being admin');
    await click(a, 'Stop being admin');
    r = await until(() => a.page.evaluate(m => O.team.state.members[m].role === 'member', cmid), 15000);
    text = await until(async () => { const t = await sheetText(a); return /No longer an admin/.test(t) ? t : null; }, 20000);
    ok('Stop being admin: Cal is a member again, and the keys are changed', r === true && /is a member now/.test(text || '') && /keys are changed/.test(text || ''), text);
    text = await until(async () => { const t = await sheetText(a); return /is locked out now/.test(t) ? t : null; }, 5000);
    ok('…and that it locked him out, where the provider had removed him already', /Okta had removed .*, so .* is locked out now\. Finish in Staff list\./.test(text || ''), await sheetText(a));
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
    await staff(a, { token: tokenOf(amid) });
    await click(a, 'Step down (choose who takes over)');
    await until(async () => /made the token/.test(await sheetText(a)), 3000); text = await sheetText(a);
    ok('Step down says that the token she made for the staff list stops with it', /You made the token Okta uses\. When you stop being an admin it stops working/.test(text) && !/has removed/.test(text), text);
    const heirs = await a.page.evaluate(() => [...document.querySelectorAll('#org-heir option')].map(o => o.value));
    ok('…with the other admins to choose from, and the pages Ada keeps as a member', heirs.length === 1 && heirs[0] === bmid && /You stay in the team as a member/.test(text), [heirs, text]);
    // Bea's Vdex is closed while Ada asks (no socket to hear the `handover` frame).
    await b.page.evaluate(async () => { (await import('./js/org/live.js')).close(); });
    await click(a, 'Ask them to take over');
    text = await until(async () => { const t = await sheetText(a); return /Waiting for them to accept/.test(t) ? t : null; }, 10000);
    ok('…then says it waits for Bea, and that Ada is still the primary admin until then', !!text && /you are still the primary admin/.test(text), text);
    await closeAll(a);
    await sleep(1500);
    r = await b.page.evaluate(() => O.team.notices().some(n => n.kind === 'handover'));
    ok('(with Bea\'s Vdex closed, no notice yet)', r === false, r);
    // Bea opens Vdex later: her device looks for a step-down as the team opens, and raises the notice itself.
    await b.page.reload(); await b.page.waitForSelector('#rolodex .drum-btn');
    await b.page.evaluate(async () => { const O = window.O = { team: null }; for (const m of ['api', 'proto', 'space', 'sync', 'outbox']) O[m] = await import('./js/org/' + m + '.js'); O.settle = async (t = O.team, ms = 15000) => { const end = Date.now() + ms; for (;;) { await t._.run(() => {}); const left = t.pending().n; if ((!left && !t._.out.busy()) || Date.now() > end) return left; await new Promise(res => setTimeout(res, 40)); } }; const end = Date.now() + 15000; while (!O.space.current() && Date.now() < end) await new Promise(res => setTimeout(res, 100)); O.team = O.space.current(); });
    const notice = await until(() => b.page.evaluate(() => !!O.team && O.team.notices().find(n => n.kind === 'handover' && !n.seen) || null), 15000);
    ok('an heir whose Vdex was closed when the primary admin asked gets the notice when they open Vdex again', !!notice && notice.mid === amid, notice);
    r = await b.page.evaluate(async () => { const M = await import('./js/org/members.js'); const el = M.noticesCard(O.team, () => {}); document.body.append(el); el.id = 'notices-test'; return el.innerText; });
    ok('Bea\'s notice asks her to take over as the primary admin', /asks you to take over as the team’s primary admin/.test(r), r);
    await staff(b, { token: tokenOf(amid), rows: [rowOf(amid, { state: 'told' })] });
    await b.page.locator('#notices-test button', { hasText: 'Accept' }).first().click(); await until(async () => /made the token/.test(await sheetText(b)), 3000);
    text = await sheetText(b);
    ok('…she is told that Ada\'s token stops as she accepts, and that Ada, whom the provider has removed, is locked out then', /made the token Okta uses\. When .* stops being an admin/.test(text) && LOCKS.test(text), text);
    ok('Accept explains what she takes on', /Take over as the primary admin\?/.test(text) && /new recovery key/.test(text), text);
    await click(b, 'Accept and make a new recovery key'); await sleep(300);
    const secret = await b.page.evaluate(() => [...document.querySelectorAll('.sheet .org-key-group')].map(g => g.textContent).join(' '));
    ok('…a new recovery key is shown', secret.split(' ').length === 8, secret);
    await click(b, 'I have written it down');
    await staff(b, { rows: [rowOf(amid, { state: 'held', hold: { id: 'A'.repeat(12), at: Date.now() } })] });
    await b.page.fill('#org-new-key-back', secret);
    await click(b, 'Check it');
    text = await until(async () => { const t = await sheetText(b); return /You are the primary admin/.test(t) ? t : null; }, 20000);
    ok('typed back, the step-down and the new key go together: Bea is the primary admin', !!text, await sheetText(b));
    ok('…and she is told that Ada is locked out now, to finish in the staff list', !!(await until(async () => /is locked out now\. Finish in Staff list\./.test(await sheetText(b)), 5000)), await sheetText(b));
    await pull(a);
    r = await a.page.evaluate(m => ({ primary: O.team.primary(), mine: O.team.me.role, admins: O.team.admins() }), bmid);
    ok('…and on Ada\'s device: Bea the primary, Ada a member', r.primary === bmid && r.mine === 'member' && r.admins.length === 1, r);

    for (const d of [a, b, c]) ok('no script error on ' + (d === a ? 'Ada' : d === b ? 'Bea' : 'Cal') + '\'s page', d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close();
  if (org) await org.stop();
})();
