// Vdex for Organisations, the session length on real devices (B6, A3): the admin's choice on the Team page (1, 7 or 30
// days, signed by their device, with an activity entry), a member's device checking who set it (and saying when a value
// does not check), the client's renewal window (its last quarter, at most a week), the "sign in again tomorrow" notice
// (two hours before, for a day's session) with Sign in now, and the sign-in-again path when the session runs out: the
// team's copy and what waits to be sent are kept, and go once the person signs in again. Real devices (js/org/space.js)
// against the organisation Worker in workerd.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1200) : ''));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(150); } };
const sheetText = d => d.page.evaluate(() => { const s = document.querySelectorAll('.sheet'); return s.length ? s[s.length - 1].innerText : ''; });
const DAY = 86400e3, HOUR = 3600e3;

(async () => {
  let org = null, browser = null;
  try {
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0 } });
    browser = await chromium.launch();
    const a = await B.device(browser), b = await B.device(browser);
    await B.startTeam(org, a, 'ada.sessionui@example.com');
    const bmid = await B.joinTeam(org, a, b, 'bea.sessionui@example.com', ['bookings', 'crew']);
    const amid = await a.page.evaluate(() => O.team.me.mid);

    // The session a sign-in keeps.
    let r = await b.page.evaluate(async () => { const s = await O.api.session(); return { aat: s.aat, days: s.days, exp: s.exp }; });
    ok('a sign-in keeps when it was made (aat) and the team\'s session (30 days by default)', Number.isSafeInteger(r.aat) && r.days === 30 && r.exp === r.aat + 30 * 86400e3, r);

    // The admin's picker.
    await a.page.evaluate(async () => { const Act = await import('./js/org/activity.js'); await Act.upkeep(O.team); await O.settle(); await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });
    const picker = await until(() => a.page.evaluate(() => { const i = document.querySelector('.org-settings [data-session="7"]'); return !!i && !i.disabled; }));
    r = await a.page.evaluate(() => ({ checked: [...document.querySelectorAll('.org-settings [data-session]')].filter(i => i.checked).map(i => i.dataset.session), said: (document.querySelector('.org-settings [data-session-said]') || {}).textContent || '', text: (document.querySelector('.org-settings .org-session') || {}).textContent || '' }));
    ok('the admin\'s Team settings show the three choices, 30 days chosen (the default)', picker && r.checked.join() === '30' && /Every day/.test(r.text) && /Every 7 days/.test(r.text) && /Every 30 days/.test(r.text) && /default: every 30 days/.test(r.said), r);
    // By keyboard: the arrows only choose; nothing is saved until Save, and the focus stays in the card.
    const sess = async () => (await org.fetch('/org/t/' + (await a.page.evaluate(() => O.team.tid)) + '/policy', { token: await a.page.evaluate(async () => (await O.api.session()).token), headers: { 'X-Org-Reads': '10' } })).body;
    const at = () => a.page.evaluate(() => { const e = document.activeElement, s = document.querySelector('.org-settings [data-session-save]'); return { on: e && e.dataset.session || (e && e.tagName), save: !!s && !s.hidden && s.getClientRects().length > 0 }; });
    r = [await at()]; await a.page.locator('.org-settings [data-session="30"]').focus(); await a.page.keyboard.press('ArrowUp'); r.push(await at()); await a.page.keyboard.press('ArrowUp'); r.push(await at());
    await a.page.waitForTimeout(400); r.push((await sess()).session);
    ok('the arrow keys only choose a length: nothing is saved in passing, the focus stays on the choices, and Save shows', r[0].save === false && r[1].on === '7' && r[1].save && r[2].on === '1' && r[2].save && r[3] === 30, r);
    await a.page.keyboard.press('ArrowDown'); await a.page.keyboard.press('ArrowDown'); r = await at();
    ok('…back at the one in use there is nothing to save', r.on === '30' && r.save === false, r);
    await a.page.keyboard.press('ArrowUp'); await a.page.locator('.org-settings [data-session-save]').focus(); await a.page.keyboard.press('Enter');
    await until(() => a.page.evaluate(() => /Set by you/.test((document.querySelector('.org-settings [data-session-said]') || {}).textContent || '')));
    r = await a.page.evaluate(() => ({ checked: [...document.querySelectorAll('.org-settings [data-session]')].filter(i => i.checked).map(i => i.dataset.session), said: document.querySelector('.org-settings [data-session-said]').textContent }));
    ok('7 days and Save saves it, signed by this device: "Set by you"', r.checked.join() === '7' && /Set by you/.test(r.said), r);
    r = await until(async () => { const v = await at(); return v.on === '7' && !v.save ? v : null; }, 4000) || await at();
    ok('…and the focus is back on the choice, with Save gone', r.on === '7' && !r.save, r);
    const got = (await org.fetch('/org/t/' + (await a.page.evaluate(() => O.team.tid)) + '/policy', { token: await a.page.evaluate(async () => (await O.api.session()).token), headers: { 'X-Org-Reads': '10' } })).body;
    ok('…the server holds 7 days with the admin device\'s signature', got.session === 7 && got.policy && got.policy.session === 7 && got.policy.by === (await a.page.evaluate(() => O.team._.me.did)), got);
    r = await a.page.evaluate(async () => { const Act = await import('./js/org/activity.js'); const g = await Act.read(O.team); return g.rows.filter(x => /signs in again/.test(x.what)).map(x => x.what + ' | ' + x.detail + ' | ' + x.group); });
    ok('…and the activity log says who changed it, and to what', r.some(x => /changed how often everyone signs in again \| every 7 days \| settings/.test(x)), r);

    // A member's device checks who set it.
    r = await b.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'); const g = await S.read(O.team); return g; });
    ok('a member\'s device checks the signature against the log: 7 days, set by the admin', r.session === 7 && r.by === amid && r.checked === true, r);
    r = await b.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'); const raw = await O.team._.req('policy'); const bad = await S.checked(O.team._, { ...raw, policy: { ...raw.policy, session: 1 }, session: 1 }); const other = await S.checked(O.team._, { ...raw, policy: { ...raw.policy, by: O.team._.me.did } }); return { bad, other }; });
    ok('a value the admin did not sign (changed by the server) is shown as nobody\'s (checked false), and so is one claimed by a member\'s device', r.bad.by === '' && r.bad.checked === false && r.other.by === '' && r.other.checked === false, r);
    r = await b.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'); const el = document.createElement('div'); document.body.append(el); const fake = { ...O.team, _: { ...O.team._, req: async () => ({ policy: { session: 7, at: 1, by: 'd_' + 'A'.repeat(22), sig: 'A'.repeat(86) }, session: 7 }) } }; S.card(el, fake); await O.wait(() => /could not check/.test(el.textContent)); const t = el.textContent; el.remove(); return t; });
    ok('…and the card says so: "Vdex could not check who set this"', /could not check who set this/.test(r), r);

    // The renewal window and the notice.
    r = await b.page.evaluate(async () => { const S = await import('./js/org/session-ui.js'), n = Date.now(), H = 3600e3, D = 24 * H; return { w1: O.api.renewWindow({ days: 1 }) / H, w7: O.api.renewWindow({ days: 7 }) / H, w30: O.api.renewWindow({ days: 30 }) / H, wOld: O.api.renewWindow({}) / H, n1early: S.noticeText({ aat: n - 21 * H, days: 1 }, n), n1: S.noticeText({ aat: n - 23 * H, days: 1 }, n), n7early: S.noticeText({ aat: n - 5 * D, days: 7 }, n), n7: S.noticeText({ aat: n - 6.5 * D, days: 7 }, n), n30: S.noticeText({ aat: n - 29.2 * D, days: 30 }, n), past: S.noticeText({ aat: n - 8 * D, days: 7 }, n), old: S.noticeText({ exp: n + H }, n) }; });
    ok('the client renews in a token\'s last quarter, at most its last week: 6 hours for a day, 42 hours for 7 days, 7 days for 30 (and a session from before, as before)', r.w1 === 6 && r.w7 === 42 && r.w30 === 168 && r.wOld === 168, r);
    ok('the notice: 24 hours before ("sign in again tomorrow"), 2 hours before for a day\'s session, nothing earlier, after, or for a session from before', r.n1early === '' && /within two hours/.test(r.n1) && r.n7early === '' && r.n7 === 'Vdex will ask you to sign in again tomorrow.' && /tomorrow/.test(r.n30) && r.past === '' && r.old === '', r);

    // The sign-in-again path keeps the team's copy: Ada sets a day; two days on (the server's clock) Bea's sign-in is refused.
    await a.page.locator('.org-settings [data-session="1"]').check(); await a.page.locator('.org-settings [data-session-save]').click();
    await until(() => a.page.evaluate(() => [...document.querySelectorAll('.org-settings [data-session]')].find(i => i.checked).dataset.session === '1' && !document.querySelector('.org-settings [data-session="1"]').disabled && !document.querySelector('.org-settings [data-session-save]')?.getClientRects().length));
    await b.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); });
    await org.skew(2 * DAY);
    await b.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* refused */ } });
    const out = await until(() => b.page.evaluate(async () => !(await O.api.session()) && O.api.signedOutWhy() === 'session'));
    ok('two days on, the server refuses Bea\'s sign-in (why session): this device is signed out and knows why', out);
    const asked = await until(async () => /asks everyone to sign in again from time to time/.test(await sheetText(b)), 8000);
    ok('the shell asks her to sign in again, saying her team asks everyone to from time to time', asked, await sheetText(b));
    r = await b.page.evaluate(async () => { O.store.update(d => { d.crew.push({ id: 'c-wait', name: 'TEAM-SECRET waits', updatedAt: Date.now() }); }); await new Promise(res => setTimeout(res, 400)); return { pending: O.team.pending().n, there: !!O.team, crew: O.store.db.crew.length }; });
    ok('signed out, the team\'s copy stays on the device and a change waits to be sent', r.there && r.pending >= 1 && r.crew >= 1, r);
    const after = Date.now();
    await b.page.locator('.sheet').last().locator('button', { hasText: 'Sign in again' }).first().click();
    await b.page.waitForSelector('#org-email');
    await b.page.fill('#org-email', 'bea.sessionui@example.com');
    await b.page.locator('.sheet').last().locator('button', { hasText: 'Continue' }).click();
    await b.page.waitForSelector('#org-code');
    await b.page.fill('#org-code', await org.codeFor('bea.sessionui@example.com', { after }));
    await b.page.locator('.sheet').last().locator('button', { hasText: 'Continue' }).click();
    const back = await until(() => b.page.evaluate(async () => { const s = await O.api.session(); return !!s && s.days === 1 && O.team.pending().n === 0 && O.api.signedOutWhy() === ''; }), 20000);
    r = await b.page.evaluate(async () => { const s = await O.api.session(); return { s: s && { days: s.days, end: s.exp - s.aat }, pending: O.team.pending().n, mid: s && s.mid }; });
    ok('she signs in again in the same flow: the new sign-in lasts a day, the change that waited is sent, and the copy is the same team and member', back && r.s.days === 1 && r.s.end === DAY && r.mid === bmid, r);
    await a.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* past */ } });

    // The notice on screen, and the renewal itself (a page opened again reads its session from the cache).
    await b.page.evaluate(async () => { const idb = await import('./js/org/idb.js'), db = await idb.open(), s = await db.get('meta', 'session'), n = Date.now(); await db.put('meta', 'session', { ...s, aat: n - 23 * 3600e3, days: 1, exp: n - 23 * 3600e3 + 86400e3 }); });
    // (renewals held back while the page opens again, so the notice it opens with is the one for the session above)
    const refreshed = [], isRenew = u => u.pathname === '/org/auth/refresh';
    b.ctx.on('request', q => { if (isRenew(new URL(q.url()))) refreshed.push(1); });
    await b.ctx.route(isRenew, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not-ready"}' }));
    await b.page.reload(); await b.page.waitForSelector('#rolodex .drum-btn');
    const notice = await until(async () => /within two hours/.test(await sheetText(b)), 15000);
    const said = await sheetText(b);
    ok('as the team opens, the shell shows the notice once, two hours before a day\'s session ends, with Sign in now', notice && /Sign in now/.test(said) && /every day/.test(said), said);
    await b.page.locator('.sheet').last().locator('button', { hasText: 'Sign in now' }).click();
    ok('…Sign in now opens the sign-in again, with the member\'s address', !!(await b.page.waitForSelector('#org-email', { timeout: 8000 }).catch(() => null)) && (await b.page.inputValue('#org-email')) === 'bea.sessionui@example.com');
    await b.page.locator('.sheet').last().locator('button', { hasText: 'Not now' }).click().catch(() => {});
    await b.ctx.unroute(isRenew); refreshed.length = 0;
    r = await b.page.evaluate(async () => { window.O = { api: await import('./js/org/api.js') }; const before = await O.api.session(); await O.api.request('me'); const s = await O.api.session(); return { before: before.token, after: s.token, end: s.exp - s.aat, days: s.days }; });
    ok('a token in the last quarter of a day\'s session is renewed before the request goes, and the renewal keeps the session\'s end', refreshed.length === 1 && r.before !== r.after && r.end === DAY && r.days === 1, [refreshed.length, r]);
    // In the window, a renewal that cannot move the end (the server's answer ends where the token does): one, not one a request.
    const fake = await b.page.evaluate(async () => { const idb = await import('./js/org/idb.js'), db = await idb.open(), s = await db.get('meta', 'session'), n = Date.now(), aat = n - 20 * 3600e3, v = { ...s, aat, days: 1, exp: aat + 86400e3 }; await db.put('meta', 'session', v); return v; });
    await b.ctx.route(isRenew, route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: fake.token, exp: fake.exp, aat: fake.aat, days: 1 }) }));
    await b.page.reload(); await b.page.waitForSelector('#rolodex .drum-btn'); await sleep(500);
    refreshed.length = 0;
    r = await b.page.evaluate(async () => { const api = await import('./js/org/api.js'); for (let i = 0; i < 3; i++) await api.request('me'); const s = await api.session(); return { end: api.sessionEnd(s) - s.exp, left: (s.exp - Date.now()) / 3600e3 }; });
    ok('…and once it ends at the session\'s end, the requests after it in the window send no renewal each (at most one an hour)', refreshed.length <= 1 && r.end === 0 && r.left < 6, [refreshed.length, r]);
    await b.ctx.unroute(isRenew);
    // The team's session length followed at once: the kept session says 30 days, the team now says a day.
    await b.page.evaluate(async () => { const idb = await import('./js/org/idb.js'), db = await idb.open(), s = await db.get('meta', 'session'), n = Date.now(); await db.put('meta', 'session', { ...s, aat: n - 23 * 3600e3, days: 30, exp: n - 23 * 3600e3 + 30 * 86400e3 }); });
    await b.ctx.route(isRenew, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"not-ready"}' }));
    await b.page.reload(); await b.page.waitForSelector('#rolodex .drum-btn');
    const followed = await until(async () => /within two hours/.test(await sheetText(b)), 15000);
    r = await b.page.evaluate(async () => { const api = await import('./js/org/api.js'), s = await api.session(); return { days: s.days, end: api.sessionEnd(s) - s.aat }; });
    ok('a device kept 30 days from its sign-in; the team says a day: as the team opens it follows the team (a day) and gives the notice before it is cut off', followed && r.days === 1 && r.end === DAY, [await sheetText(b), r]);
    await b.ctx.unroute(isRenew);
    ok('no page errors', a.errors.length === 0 && b.errors.length === 0, [...a.errors, ...b.errors]);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (browser) await browser.close().catch(() => {});
  if (org) await org.stop();
})();
