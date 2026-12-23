// Vdex for Organisations, what follows from there being up to three admins, on real devices (B6, A2): expense claims and
// how devices' locks stand reach a promoted admin and stop at a demoted one; what an admin approved stands after they
// stop being one; what each admin is told on Settings, Account, in Members and past the seats; notices that are over go;
// a step-down that must be signed again says so; the team's notices have the new primary admin's address at once; and
// only the device that came back in by the recovery key is asked to make the new one. Against the organisation Worker.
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
const closeAll = async d => { await d.page.evaluate(() => { for (const b of document.querySelectorAll('.sheet button')) if (/^(Close|Done|Cancel|Not now)$/.test(b.innerText.trim())) b.click(); }); await until(() => d.page.evaluate(() => !document.querySelector('.sheet')), 3000); };
const mods = d => d.page.evaluate(async () => { for (const [k, m] of [['C', 'claims'], ['L', 'devlock-admin'], ['P', 'approvals'], ['M', 'members'], ['Bi', 'billing'], ['Ac', 'account'], ['Ad', 'admins-ui']]) O[k] = await import('./js/org/' + m + '.js'); });
const team = async d => { await d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); }); await until(() => d.page.evaluate(() => !!document.querySelector('[data-fk^="member-"]')), 10000); };
const account = d => d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); const el = document.createElement('div'); document.body.append(el); await O.Ac.draw(el); await O.wait(() => el.innerText.trim(), 4000); const t = el.textContent; el.remove(); return t; });
const notices = (d, kind) => d.page.evaluate(k => { const el = O.M.noticesCard(O.team, () => {}); return { rows: [...el.querySelectorAll('.org-notice[data-kind="' + k + '"]')].map(li => [li.querySelector('p').textContent, ...[...li.querySelectorAll('button')].map(b => b.textContent)]), fresh: O.team.notices().filter(n => n.kind === k && !n.seen).length }; }, kind);

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser), c = await B.device(browser);
    await B.startTeam(org, a, 'ada.after@example.com');
    const bmid = await B.joinTeam(org, a, b, 'bea.after@example.com', ['bookings', 'crew']);
    const cmid = await B.joinTeam(org, a, c, 'cal.after@example.com', ['bookings']);
    for (const d of [a, b, c]) { await mods(d); await pull(d); }
    const [amid, tid] = await a.page.evaluate(() => [O.team.me.mid, O.team.tid]), did = {}; for (const [k, d] of [['a', a], ['b', b], ['c', c]]) did[k] = await d.page.evaluate(() => O.team._.me.did);

    for (const d of [a, b, c]) await d.page.evaluate(async () => { const l = await import('./js/lock.js'); await l.setPin('24681357'); l.setOption({ autoLock: 5 }); });   // (each keeps to the rule below: nothing asks for a PIN)

    /* ---- made before Cal is an admin: a claim, how Bea's device's lock stands, two requests ---- */
    await until(() => b.page.evaluate(async () => { await O.sync.pull(O.team); return O.team.budgetReady && O.team.apprReady && O.team.plansReady; }));
    const claim = await b.page.evaluate(async () => { const r = await O.C.make(O.team, { what: 'TEAM-SECRET taxi', cat: 'Travel & mileage', date: '2030-05-02', amount: '42.50', currency: '£', photos: [] }); await O.settle(); return r.id; });
    await a.page.evaluate(async () => { await O.team.admin.settings({ admit: 'strict' }); await O.team.admin.deviceLock({ on: true, max: 5, pin: 6, bio: 'off' }); O.store.update(d => { for (const id of ['k1', 'k2']) d.bookings.push({ id, title: 'TEAM-SECRET ' + id, date: '2030-04-11', status: 'Quoted', crew: [], gear: [], kits: [], updatedAt: Date.now() }); }); await O.settle(); await O.team.admin.approve({ who: 'admin', what: ['confirm'] }); await O.settle(); });
    await pull(b); await b.page.evaluate(async () => { await O.L.report(O.team); await O.settle(); });
    const ask = id => b.page.evaluate(async id => { await O.P.refresh(O.team); const r = await O.P.ask(O.team, { what: 'confirm', ref: id, want: 'Confirmed', from: 'Quoted' }); await O.settle(); return r.id; }, id);
    const k1 = await ask('k1'), k2 = await ask('k2');
    const reads = d => d.page.evaluate(async ([id, dev]) => { const rec = O.C.list().find(r => r.id === id), g = rec && await O.C.openClaim(O.team, rec); return [g ? g.c.what : null, !!(await O.L.statusIn(O.team, dev))]; }, [claim, did.b]).catch(e => String(e).slice(0, 200));
    await pull(a); await pull(c); let r = [await reads(a), await reads(c)];
    ok('(before, the one admin opens the claim and how the device\'s lock stands, and Cal, a member, neither)', JSON.stringify(r) === JSON.stringify([['TEAM-SECRET taxi', true], [null, false]]), r);

    /* ---- Make admin, by keyboard ---- */
    await org.hooks({ ent: true }); await pull(a); await team(a);
    await a.page.locator(`[data-fk="member-${cmid}"]`).focus(); await a.page.keyboard.press('Enter');
    for (const _ of [1, 2]) { const btn = a.page.locator('.sheet').last().locator('button', { hasText: 'Make admin' }).first(); await btn.waitFor(); await btn.focus(); await a.page.keyboard.press('Enter'); await sleep(300); }
    await until(() => a.page.evaluate(m => O.team.state.members[m].role === 'admin' && !document.querySelector('.sheet [aria-busy="true"]'), cmid)); await a.page.evaluate(() => O.settle()); await sleep(500);
    for (let i = 0; i < 3 && await a.page.locator('.sheet').count(); i++) { await a.page.keyboard.press('Escape'); await sleep(300); }
    r = await until(() => a.page.evaluate(m => { const e = document.activeElement; return !!e && e.dataset.fk === 'member-' + m; }, cmid), 3000);
    ok('after Make admin, by keyboard, the focus is back on that person in Members', r === true, await a.page.evaluate(() => document.activeElement.outerHTML.slice(0, 160)));
    const subs = d => d.page.evaluate(ms => ms.map(m => (document.querySelector(`[data-fk="member-${m}"] .org-person-sub`) || {}).textContent || ''), [amid, cmid, bmid]);
    r = await subs(a);
    ok('with two admins, Members says which one is the primary', /^Primary admin/.test(r[0]) && /^Admin/.test(r[1]) && /^Member/.test(r[2]), r);
    const own = async (d, mid) => { await d.page.evaluate(m => { O.M.memberSheet(O.team, m); }, mid); await sleep(250); const t = await sheetText(d), btns = await d.page.locator('.sheet').last().locator('button').allInnerTexts(); await closeAll(d); return { t, btns }; };
    r = [(await own(a, cmid)).t, (await own(a, amid)).t];
    ok('…and a person\'s own sheet says their part once', (r[0].match(/\bAdmin\b/g) || []).length === 1 && /Primary admin/.test(r[1]) && !/\bAdmin ·/.test(r[1]), r);

    /* ---- what was sealed for admins reaches the new one ---- */
    await pull(b); await b.page.evaluate(async () => { await O.C.reseal(O.team); await O.L.report(O.team); await O.settle(); });
    await pull(c); r = await until(async () => { await pull(c); const v = await reads(c); return v[0] && v[1] ? v : null; }, 8000) || await reads(c);
    ok('sealed again for the admins there are now, Cal opens the claim and how the device\'s lock stands', JSON.stringify(r) === JSON.stringify(['TEAM-SECRET taxi', true]), r);

    /* ---- what an admin besides the primary one is told ---- */
    r = [await account(a), await account(c)];
    ok('Settings, Account: the second admin is told to stop being an admin first, and nothing of deleting the team', /one of its admins/.test(r[1]) && /first stop being an admin: Team → Members → your name/.test(r[1]) && !/Delete this team/.test(r[1]), r[1]);
    ok('…and the primary admin to step down first, or to delete the team', /its primary admin/.test(r[0]) && /first step down/.test(r[0]) && /Delete this team/.test(r[0]), r[0]);
    const over = d => d.page.evaluate(() => { const x = O.team._, was = x.billing; x.billing = { ...was, over: { readonlyOn: Date.now() - 1000, by: 1 }, members: 11, seats: 10 }; const el = O.Bi.banner ? O.Bi.banner(O.team, () => {}) : null, out = { edit: O.team.can('edit'), kind: O.Bi.bannerKind(O.team), text: el ? el.textContent : '' }; x.billing = was; return out; });
    r = [await over(a), await over(c), await over(b)];
    ok('past the days for too many members, the primary admin still edits, and another admin does not, as the server has it', r[0].edit === true && r[1].edit === false && r[2].edit === false && r[0].kind === 'seats' && r[1].kind === 'over-seats', r);
    ok('…and each is told so in their own words', /every admin but you/.test(r[0].text) && /only the primary admin can change anything/.test(r[1].text) && !/you can still edit/.test(r[1].text), r);
    r = await a.page.evaluate(async ([am, cm]) => { const Bk = await import('./js/org/bulk.js'), src = await (await fetch('./js/org/bulk.js')).text(); const rm = (Bk.PEOPLE || Bk.ACTIONS || {}).remove; return rm ? [(await rm.step(O.team, {})(O.team.member(am))).skip, (await rm.step(O.team, {})(O.team.member(cm))).skip] : [src.includes('The primary admin cannot be removed.') && src, src.includes('from their own sheet in Members')]; }, [amid, cmid]);
    ok('Select several says where another admin is removed, and that the primary one cannot be', /primary admin cannot be removed/.test(String(r[0])) && (r[1] === true || /own sheet in Members/.test(r[1])), r.map(x => String(x).slice(0, 200)));

    /* ---- locked out by the staff list ---- */
    // (the list as the server would answer it: Bea removed at the provider)
    await a.page.evaluate(m => {
      const x = O.team._, real = O.realReq = x.req; const row = { id: '00000000-0000-4000-8000-000000000001', name: '', address: 'bea.after@example.com', at: Date.now(), upd: Date.now(), proven: true, plain: true, state: 'held', mid: m, hold: { id: 'A'.repeat(12), at: Date.now() } };
      window.HELD = [row]; x.req = async (name, o = {}) => (name !== 'people' ? real.call(x, name, o) : { provider: 'okta', base: 'https://vdex.crowmade.app/org/scim/v2/' + 'a'.repeat(32), off: null, missed: null, ent: true, entUntil: null, strict: true, domains: ['example.com'], counts: { waiting: 0, held: window.HELD.length, told: 0, left: 0, all: 1 }, mailLeft: 9, openLeft: 9, floor: 0, rows: window.HELD, next: null, token: { by: m, at: Date.now(), last: null, used: true, made: {} } });
    }, bmid); await a.page.evaluate(() => window.logiGo('bookings')); await sleep(300); await team(a); await sleep(200);
    await until(async () => /Locked out/.test((await subs(a))[2]), 6000); r = [await own(a, bmid), await subs(a)];
    ok('someone the staff list has locked out is said to be in Members and on their own sheet, with no Make admin', /Locked out: see Staff list/.test(r[0].t) && !r[0].btns.includes('Make admin') && /Locked out/.test(r[1][2]) && !/Locked out/.test(r[1][1]), r);
    await a.page.evaluate(() => { window.HELD = []; return window.logiGo('bookings'); }); await sleep(300); await team(a); await until(async () => !/Locked out/.test((await subs(a))[2]), 6000); await a.page.evaluate(() => { O.team._.req = O.realReq; });
    r = await own(a, bmid); ok('…and nobody else is', !/Locked out/.test(r.t) && r.btns.includes('Make admin'), r);

    /* ---- Cal decides, and then stops being an admin ---- */
    await b.ctx.setOffline(true);
    await c.page.evaluate(async id => { await O.P.refresh(O.team); await O.P.decide(O.team, O.P.byId(id), 'yes'); await O.settle(); }, k1);
    const state = (d, id) => d.page.evaluate(async id => { await O.P.refresh(O.team); await O.settle(); return O.P.stateNow(id); }, id);
    await pull(a); ok('(Ada\'s device sees what Cal approved)', (await until(async () => { await pull(a); return (await state(a, k1)) === 'approved'; }, 8000)) === true);
    const { proto } = org.K, bea2 = await org.person('bea.after@example.com'); bea2.reads = proto.ADMINS_READS; await bea2.signIn('join'); await bea2.join(tid, bmid);
    r = await until(async () => { await pull(c); return (await notices(c, 'join')).fresh === 1; });
    ok('(Cal has the notice of a device that asks to be let in)', r === true, await notices(c, 'join'));
    // (Ada's own Vdex comes on show while her device signs Cal's decision as its own: nothing of the team is written into it)
    r = await a.page.evaluate(async m => { const T = O.team, sign = T.apprSign; let n = 0; T.apprSign = async (...x) => { const v = await sign.call(T, ...x); n++; O.space.show(false); return v; }; try { await O.P.carry(T, m); } finally { T.apprSign = sign; } const mine = [O.store.db !== T.db, (O.store.db.approvals || []).length]; O.space.show(true); return [n, ...mine, O.P.list().length]; }, cmid);
    ok('a decision on its way to being kept is not written into the person\'s own Vdex when that comes on show meanwhile', JSON.stringify(r) === '[1,true,0,2]', r);
    await a.page.evaluate(m => O.team.admin.unmakeAdmin(m, ['bookings']), cmid); await a.page.evaluate(() => O.settle());
    await pull(c); await until(async () => { await pull(c); return c.page.evaluate(() => O.team.me.role === 'member'); });
    r = await notices(c, 'join'); await sleep(200); r = [r, (await notices(c, 'join')).fresh];
    ok('no longer an admin, Cal has no such notice left, nor is it counted as new', r[0].rows.length === 0 && r[1] === 0, r);
    await b.ctx.setOffline(false); await pull(b);
    r = await until(async () => { await pull(b); return (await state(b, k1)) === 'approved'; }, 10000);
    ok('what Cal approved while an admin still stands on a device that looks only afterwards', r === true, await state(b, k1));
    ok('…and what nobody had decided is still open', (await state(b, k2)) === 'waiting', await state(b, k2));
    r = await a.page.evaluate(async () => { await O.settle(); return O.team.pending().n; }); ok('…with nothing left unsent', r === 0, r);
    await pull(b); await b.page.evaluate(async () => { await O.C.reseal(O.team); await O.L.report(O.team); await O.settle(); });
    r = await b.page.evaluate(([id, dev]) => [Object.keys(O.C.list().find(x => x.id === id).box), Object.keys(O.team._.devs.get(dev).lock.box)], [claim, did.b]);
    ok('…and sealed again, neither the claim nor how the lock stands has a box for the demoted admin\'s device', r.every(l => l.includes(did.a) && !l.includes(did.c)), r);

    /* ---- the primary admin asks Bea, and changes her mind ---- */
    await a.page.evaluate(async () => { await O.team.admin.deviceLock({ on: false }); await O.settle(); }); await pull(b); for (const d of [a, b, c]) await d.page.evaluate(async () => { await (await import('./js/lock.js')).removePin(); });
    await a.page.evaluate(m => O.team.admin.makeAdmin(m), bmid); await a.page.evaluate(() => O.settle()); await pull(b); await pull(a);
    await a.page.evaluate(m => O.team.admin.stepDown(m, ['bookings']), bmid);
    r = await until(async () => { await b.page.evaluate(() => { O.team._.hoAt = 0; }); await pull(b); const n = await notices(b, 'handover'); return n.rows.length ? n : null; });
    ok('the notice to take over has Accept, and no Done that would put away the one way to accept', !!r && r.rows.length === 1 && r.rows[0].slice(1).join() === 'Accept', r);
    await a.page.evaluate(() => O.team.admin.cancelStepDown());
    r = await until(async () => { await b.page.evaluate(() => { O.team._.hoAt = 0; }); await pull(b); return (await notices(b, 'handover')).fresh === 0; }, 8000);
    ok('taken back, the notice goes', r === true, await notices(b, 'handover'));

    /* ---- asked again; the log moves on while Ada's Vdex is closed ---- */
    await a.page.evaluate(m => O.team.admin.stepDown(m, ['bookings']), bmid); await a.ctx.setOffline(true);
    await b.page.evaluate(async () => { await O.sync.pull(O.team); await O.team.admin.settings({ admit: 'auto' }); await O.team.admin.settings({ admit: 'strict' }); await O.settle(); });
    const accept = () => b.page.evaluate(() => { O.Ad.acceptSheet(O.team, () => {}); });
    await accept(); r = await until(async () => { const t = await sheetText(b); return /Not ready yet/.test(t) ? t : null; }, 6000) || await sheetText(b);
    ok('a step-down the team has moved past says who must open Vdex first, before any new key is made', /must open Vdex once before you can accept/.test(r) && !(await b.page.locator('.sheet button', { hasText: 'Accept and make' }).count()), r);
    await closeAll(b); await a.ctx.setOffline(false);
    r = await until(async () => { await a.page.evaluate(async () => { await O.sync.pull(O.team); await O.team.admin.handover(); }); return b.page.evaluate(async () => { const w = await O.team.admin.handover(); return !!w && !w.stale; }); });
    ok('(once Ada\'s Vdex is open again it is signed again)', r === true);
    await accept(); await until(async () => /Take over as the primary admin/.test(await sheetText(b)), 6000); await click(b, 'Accept and make a new recovery key'); await sleep(300);
    let text = await sheetText(b); const secret = await b.page.evaluate(() => [...document.querySelectorAll('.sheet .org-key-group')].map(g => g.textContent).join(' '));
    await click(b, 'I have written it down'); text += await sheetText(b);
    ok('the new key\'s steps tell the heir that nothing changes if they close now, and nothing of an old key', /if you close this now, nothing changes, and you are not the primary admin/.test(text) && !/your old key still works/.test(text), text);
    await b.page.fill('#org-new-key-back', secret); await click(b, 'Check it');
    await until(async () => /You are the primary admin/.test(await sheetText(b)), 20000);
    const held = (await org.peek({ team: tid })).admin; ok('accepted: the team has the new primary admin\'s address for its notices at once', !!held, held);
    await closeAll(b); await pull(b); r = await until(async () => (await notices(b, 'handover')).fresh === 0, 4000); r = await notices(b, 'handover');
    ok('…and the notice to take over is gone', r.fresh === 0 && r.rows.length === 0, r);

    /* ---- back in by the recovery key ---- */
    await pull(b); await b.page.evaluate(m => O.team.admin.makeAdmin(m), cmid); await b.page.evaluate(() => O.settle()); await pull(c);
    // Another admin's new device: the recovery key is not theirs to use, and the request to be let in goes on waiting.
    const f = await B.device(browser), sf = await B.signIn(org, f, 'cal.after@example.com', 'join'); void sf;
    r = await f.page.evaluate(async ([t, m, key]) => { const j = await O.space.join({ tid: t, mid: m }); let e = null; try { await O.space.recover({ tid: t }, key); } catch (x) { e = x.code || x.name; } return { j: typeof j === 'string' ? j : 'in', e }; }, [tid, cmid, secret]);
    const req = await until(async () => { await pull(b); return b.page.evaluate(m => (O.team.notices().find(n => n.kind === 'join' && n.mid === m && !n.seen) || {}).req || null, cmid); });
    if (req) await b.page.evaluate(q => O.team.admin.admit(q), req);
    const inNow = await f.page.evaluate(() => Promise.race([O.space.join.wait().then(t => !!t && t.me.role === 'admin', e => String(e.code || e)), new Promise(res => setTimeout(() => res('still waiting'), 12000))]));
    ok('another admin\'s new device cannot use the recovery key, and its request to be let in goes on: the primary admin lets it in', r.j === 'strict' && ['forbidden', 'primary-only'].includes(r.e) && inNow === true, [r, !!req, inNow]);
    // …and on the screens: said where it waits, refused in words, and the request goes on.
    const g = await B.device(browser), after = Date.now(), tapG = async t => { await g.page.locator('.sheet button', { hasText: t }).first().click(); }, onG = async re => until(async () => re.test(await sheetText(g)), 15000);
    await g.page.evaluate(() => { import('./js/org/first-use.js').then(m => m.open('join')); }); await g.page.locator('#org-email').waitFor(); await g.page.fill('#org-email', 'cal.after@example.com'); if (await g.page.locator('#org-agree').count()) await g.page.check('#org-agree');
    await tapG(/^(Email me a code|Continue)$/); await g.page.locator('#org-code').waitFor(); await g.page.fill('#org-code', await org.codeFor('cal.after@example.com', { after }) || ''); await tapG(/^Continue$/); await onG(/safety code/);
    text = await sheetText(g); await tapG('I have the recovery key'); await g.page.locator('#org-recover').waitFor(); await g.page.fill('#org-recover', secret); await tapG('Use the recovery key'); await onG(/Only the primary admin|could not/);
    r = [await sheetText(g), await g.page.evaluate(() => O.space.join.pending()), await g.page.evaluate(() => Promise.race([O.space.join.wait().then(() => 'over', () => 'over'), new Promise(res => setTimeout(() => res('waiting'), 500))]))];
    ok('…the screen that waits says another admin can approve the device; the recovery key is refused there in words, and the request goes on', /If your team has another admin, they can approve it/.test(text) && /Only the primary admin can use the recovery key\. Ask another admin to approve this device\./.test(r[0]) && !!r[1] && r[2] === 'waiting', [text, r]);
    await g.page.evaluate(() => O.space.join.cancel()); await g.page.close();
    const e = await B.device(browser); await B.signIn(org, e, 'bea.after@example.com', 'join');
    await e.page.evaluate(async ([t, key]) => { O.team = await O.space.recover({ tid: t }, key); O.space.show(true); }, [tid, secret]);
    await pull(c); const again = async d => { await d.page.reload(); await d.page.waitForSelector('#rolodex .drum-btn'); return until(async () => /old key is used up/i.test(await d.page.evaluate(() => [...document.querySelectorAll('.sheet')].map(s => s.getAttribute('aria-label') + s.innerText).join())), 6000); };
    r = [await again(e), await again(c)];
    ok('the device that came back in is asked to make the new key when Vdex opens, and another admin\'s is not', r[0] === true && r[1] === false, r);
    for (const [k, d] of [['Ada', a], ['Bea', b], ['Cal', c], ['Cal (new)', f], ['Cal (a third)', g], ['Bea (new)', e]]) ok('no script error on ' + k + '\'s page', d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close();
  if (org) await org.stop();
})();
