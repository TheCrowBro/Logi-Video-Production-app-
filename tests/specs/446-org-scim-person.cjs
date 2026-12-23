// Vdex for Organisations, the staff list from a provider (B6, Part C; docs/organisations-design.md §12.11): what somebody
// whom it has locked out sees and can do, on real devices against the Worker in workerd, with the provider's own requests
// (tests/org-mock-scim.cjs). Signed out at once, with nothing raised and nothing lost; the same words in the line, the
// sheet, Account, another tab and after a restart; a sign-in refused by an emailed code and by the company, with no other
// way offered than their admin; a device that waited to be let in; let back in, and what was not sent goes; away through
// all of it; removed meanwhile; and a Vdex from before any of this.
const path = require('path'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs')), M = require(path.join(REPO, 'tests/org-mock-scim.cjs'));
const { mockIdp } = require(path.join(REPO, 'tests/org-mock-idp.cjs')), { resolver, companySignIn } = require(path.join(REPO, 'tests/org-sso.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1400) : ''));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(100); } };
const BEFORE = 'daead5f';   // (as spec 438: every module of js/org is served as it was there)
const files = new Set(execFileSync('git', ['-C', REPO, 'ls-tree', '-r', '--name-only', BEFORE, 'js/org'], { encoding: 'utf8' }).trim().split('\n')), kept = new Map();
const was = f => { if (!kept.has(f)) kept.set(f, execFileSync('git', ['-C', REPO, 'show', BEFORE + ':' + f], { encoding: 'utf8', maxBuffer: 1 << 26 })); return kept.get(f); };
const look = (d, page = d.page) => page.evaluate(() => { const all = document.querySelectorAll('.sheet'), s = all[all.length - 1]; return { title: s ? s.getAttribute('aria-label') : '', text: s ? s.querySelector('.sheet-body').innerText : '', said: s && s.querySelector('.org-say') ? s.querySelector('.org-say').textContent : '', buttons: s ? [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) : [], toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|') }; });
const is = (d, title, ms, page) => until(async () => { const s = await look(d, page); return s.title === title && s; }, ms).then(async s => s || look(d, page));
const tap = (d, label) => d.page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
const session = d => d.page.evaluate(async () => (await (await import('./js/org/api.js')).session()) || null);
const why = d => d.page.evaluate(async () => (await import('./js/org/api.js')).signedOutWhy());
const line = page => page.evaluate(() => { const l = document.getElementById('orgLine'); return l && !l.hidden ? l.innerText.replace(/\s+/g, ' ') : ''; });
const shut = async d => { for (let i = 0; i < 4 && (await look(d)).title; i++) { await d.page.keyboard.press('Escape'); await sleep(150); } };
const account = page => page.evaluate(async () => { let el = document.getElementById('test-account'); if (!el) { el = document.createElement('div'); el.id = 'test-account'; document.body.append(el); } await (await import('./js/org/account.js')).draw(el); const t = { text: el.innerText.replace(/\s+/g, ' '), buttons: [...el.querySelectorAll('button')].map(b => b.innerText.trim()) }; return t; });
const inAccount = (d, label) => d.page.evaluate(l => { const b = [...document.querySelectorAll('#test-account button')].find(x => x.innerText.trim() === l); if (b) b.click(); return !!b; }, label);
const pending = d => d.page.evaluate(() => window.vdexTeam.team.pending().n);
const STOP = n => `Your company has stopped your access to ${n}. Nothing goes to the team or comes from it. Ask your admin: only they can let you back in.`, TEAM = 'TEAM-SECRET films';
const WRONG = /code may not come|ran out|you are no longer in|sign in with your company/i, STOPPED = 'Your access has been stopped', BAD = 'Your sign-in did not finish';

(async () => {
  let org = null; const browser = await chromium.launch();
  try {
    const dns = resolver(), idp = mockIdp({ provider: 'okta', domain: 'acme.example' });
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0, ssoStartMs: 0, domainCheckMs: 0, ssoPerMinute: 5000, codesPerAddressDay: 100, codesPerAddressHour: 100, scimSayMs: 60 }, outbound: async r => (await dns.handle(r.clone())) || idp.handle(r) });
    const aged = { newContext: async o => { const ctx = await browser.newContext({ ...o, serviceWorkers: 'block' }); await ctx.route(u => u.pathname.includes('/js/org/'), r => { const f = 'js/org/' + new URL(r.request().url()).pathname.split('/js/org/')[1]; return files.has(f) ? r.fulfill({ status: 200, contentType: 'text/javascript', body: was(f) }) : r.fulfill({ status: 404, body: '' }); }); return ctx; } };
    const all = [], dev = async (b = browser) => { const d = await B.device(b, '5'); all.push(d); return d; };
    const ada = await dev(); await B.startTeam(org, ada, 'ada@acme.example');
    const join = async (name, b) => { const d = await dev(b); d.name = name; d.email = name + '@acme.example'; d.mid = await B.joinTeam(org, ada, d, d.email, ['bookings']); await d.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); }); return d; };
    const bo = await join('bo'), fay = await join('fay'), eve = await join('eve'), ivy = await join('ivy'), cy = await join('cy', aged);

    /* ---- the provider ---- */
    const srv = await companySignIn({ org, admin: ada, idp, dns, domain: 'acme.example' }); await org.hooks({ ent: true, seats: 20 });
    const key = await ada.page.evaluate(async () => { const m = await import('./js/org/scim.js'); O.scim = m; await m.setup(O.team, 'okta'); const got = await m.read(O.team), k = await m.newToken(got.base); const r = await O.team._.req('people', { body: await m.askFor(O.team, got, k.hash, false) }); return { ...k, base: got.base, made: !!r.token }; });
    const rid = key.base.split('/').pop(), okta = M.okta(async (method, p, { type, body } = {}) => { const x = await org.fetch('/org/scim/v2/' + rid + p, { method, body, ip: '10.77.0.9', headers: { Authorization: 'Bearer ' + key.token, ...(type ? { 'Content-Type': type } : {}) } }); return { status: x.status, headers: Object.fromEntries(x.headers), body: x.body === '' ? null : x.body }; });
    const rows = {}, assign = async n => { rows[n] = (await okta.assign({ userName: n + '@acme.example', givenName: n, familyName: 'Poe', externalId: 'x-' + n })).id; };
    for (const n of ['bo', 'fay', 'eve', 'ivy', 'cy']) await assign(n);
    const off = n => okta.unassign(rows[n]), lift = async n => { await okta.reassign(rows[n]); return ada.page.evaluate(async e => { const row = (await O.scim.read(O.team)).rows.find(r => r.address === e); await O.scim.lift(O.team, row.mid, row.hold.id); return row.state; }, n + '@acme.example'); };
    const pull = d => d.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* as it is */ } }), at = async d => { await pull(d); return d.page.evaluate(() => O.store.db.bookings.map(b => b.id)); };
    const push = (d, id) => d.page.evaluate(async i => { O.store.update(x => { x.bookings.push({ id: i, title: i, date: '2030-02-01', status: 'Confirmed', crew: [], gear: [], updatedAt: Date.now() }); }); await new Promise(r => setTimeout(r, 400)); }, id);
    const mailed = (to, after) => until(() => org.mail.find(m => m.to === to && m.at >= after), 6000);
    // From the address step to the code by hand (this team's people are offered their company's sign-in first; an older Vdex
    // is not). → when it was asked for
    const askCode = async d => {
      const at = async () => ((await d.page.locator('#org-code').count()) ? 'code' : (await look(d)).title === 'Sign in with your company' ? 'company' : (await d.page.locator('#org-email').count()) ? 'address' : '');
      await until(at); if ((await at()) === 'address' && d !== cy) await until(async () => (await at()) !== 'address', 1500);   // (somebody of the team's own is asked about as it opens)
      let after = Date.now(); if ((await at()) === 'address') { await d.page.fill('#org-email', d.email); if (await d.page.locator('#org-agree').count()) await d.page.check('#org-agree'); await tap(d, /^(Continue|Email me a code)$/); await until(async () => ['code', 'company'].includes(await at())); }
      if ((await at()) === 'company') { after = Date.now(); await tap(d, 'Email me a code instead'); } await d.page.waitForSelector('#org-code'); return after;
    };
    ok('(a team whose provider keeps its staff list, with five members on it)', key.made && Object.keys(rows).length === 5, key);

    /* ---- locked out ---- */
    let s, r, from; await bo.ctx.setOffline(true); await push(bo, 'late'); const n0 = await pending(bo);
    const tab2 = await bo.ctx.newPage(); tab2.on('pageerror', e => bo.errors.push('tab 2: ' + e.message)); await off('bo'); await bo.ctx.setOffline(false); await pull(bo); s = await is(bo, STOPPED);
    r = await bo.page.evaluate(() => ({ gone: window.vdexTeam.team._.gone || '', n: window.vdexTeam.team.pending().n, ids: O.store.db.bookings.map(b => b.id), alert: !!document.querySelector('[role=alert]:not(:empty)') }));
    ok('switched off by the provider: signed out, with the team\'s copy and the change that waits kept, and no alarm about the team\'s history', (await session(bo)) === null && (await why(bo)) === 'held' && !r.gone && n0 >= 1 && r.n >= 1 && r.ids.includes('late'), [r, n0, await why(bo)]);
    ok('…one sheet says it: why, that nothing was deleted, what has not been sent, and that only the admin can let them back in', s.title === STOPPED && s.text.includes(`Your company’s staff list says you no longer have Vdex, so ${TEAM} is closed to this device. Nothing was deleted.`) && /has not been sent\. It stays on this device and goes up if you are let back in\.|have not been sent\. They stay/.test(s.text) && /Only they can let you back in/.test(s.text) && !WRONG.test(s.text), s);
    ok('…with the way back in, the way to take the copy off, and that they cannot leave or delete their sign-in meanwhile', s.buttons.join() === `Sign in again,Not now,Remove ${TEAM} from this device` && s.text.includes(`you cannot leave ${TEAM}, or delete your sign-in, yourself: ask your admin to remove you.`), s);
    await tap(bo, 'Not now'); r = await until(() => line(bo.page));
    ok('…and the line under the top bar, with one button', r === STOP(TEAM) + ' What now?' || (r.startsWith(STOP(TEAM)) && r.endsWith('What now?')), r);
    await bo.page.locator('#orgLine button').click(); s = await is(bo, STOPPED, 5000); ok('…which shows the sheet again', s.title === STOPPED, s); await shut(bo);
    r = await account(bo.page); ok('Account says the same, offers no Leave team, and says who can take them out', r.text.includes('Your access has been stopped.') && r.text.includes('Once your admin has let you back in, sign in again.') && !r.buttons.includes('Leave team') && r.buttons.includes('Sign in again') && !WRONG.test(r.text), r);
    r = await bo.page.evaluate(async () => { const M = await import('./js/org/members.js'); try { await O.team._.req('policy', {}); return 'answered'; } catch (e) { return M.say(e, { team: window.vdexTeam.team }); } }); ok('…and so does whatever is asked of the server from then on, not that they should sign in again', r === STOP(TEAM), r);
    await inAccount(bo, 'Delete my organisation sign-in'); s = await is(bo, 'Delete my organisation sign-in', 5000);
    ok('…Delete my organisation sign-in sends them to their admin, not to Leave the team', s.text.includes(STOP(TEAM)) && /ask your admin to remove you from the team first/.test(s.text) && !/Leave the team first/.test(s.text), s); await shut(bo);
    await tab2.goto(URL0); await until(() => tab2.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team))); r = await until(() => line(tab2)); ok('a tab opened after it says the same', !!r && r.includes('Your company has stopped your access') && !WRONG.test(r), r); await tab2.close();
    await bo.page.goto('about:blank'); await bo.page.goto(URL0); await until(() => bo.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team))); r = await until(() => line(bo.page));
    ok('…and so does Vdex started again: not that the sign-in ran out', !!r && r.includes('Your company has stopped your access') && !WRONG.test(r) && (await why(bo)) === 'held', [r, await why(bo)]);
    ok('…with what was not sent still there', (await until(() => pending(bo))) >= 1, await pending(bo));

    /* ---- signing in again, not let back in ---- */
    const again = async d => { await shut(d); await d.page.evaluate(async () => { (await import('./js/org/shell.js')).signInAgain(); }); };
    await is(bo, STOPPED); await again(bo); let after = await askCode(bo); r = await mailed(bo.email, after); s = await look(bo);
    ok('asked for a code, the email says that the company has stopped it, and has none; the step says what that email means', r && /stopped your access/.test(r.text) && !/\b\d{6}\b/.test(r.subject + r.text) && /If the email says that your company has stopped your access, your admin has not let you back in yet/.test(s.text) && /If no email comes, your admin may have removed you from the team\./.test(s.text) && !/may no longer be in/.test(s.text), [r && r.text, s]);
    // …a second open tab, and a sign-in that ended for another reason: a code mailed before the lock-out, typed after it.
    const fay2 = await fay.ctx.newPage(); fay2.on('pageerror', e => fay.errors.push('tab 2: ' + e.message)); await fay2.goto(URL0); await until(() => fay2.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team)));
    await fay.page.evaluate(async () => { await (await import('./js/org/api.js')).signOut(); const m = await import('./js/org/shell.js'); while (!m.signedOut()) await new Promise(r => setTimeout(r, 20)); await new Promise(r => setTimeout(r, 150)); m.signInAgain(); }); await until(async () => /signed out of/.test(await line(fay2))); await sleep(1500);
    ok('signing in again opened just as the device says it is signed out: nothing is put over it', !!(await until(async () => (await fay.page.locator('.sheet').count()) === 1 && ((await fay.page.locator('#org-email').count()) || (await look(fay)).title === 'Sign in with your company'), 5000)), await look(fay)); after = await askCode(fay); const early = await org.codeFor(fay.email, { after }); await off('fay');
    await fay.page.fill('#org-code', early || ''); await tap(fay, 'Continue'); s = await is(fay, BAD);
    ok('a code from before it, typed after: refused in the same words, with Close and nothing else to try', s.title === BAD && s.text.includes(STOP(TEAM)) && s.buttons.join() === 'Close', s);
    r = [await why(fay), await session(fay), !!(await fay.page.evaluate(() => window.vdexTeam && window.vdexTeam.team)), await until(async () => { const l = await line(fay2); return /stopped your access/.test(l) && l; })];
    ok('…no sign-in is kept and the team\'s copy stays; the device says so from then on, in its other tab too', r[0] === 'held' && r[1] === null && r[2] && !!r[3] && !WRONG.test(r[3]), r); await fay2.close(); await shut(fay);
    await srv.browser(bo); const as = (sub, email) => { Object.assign(idp.person, { sub, email, authTime: Date.now() - 60e3, claims: {} }); }; as('bo', bo.email);
    await shut(bo); await bo.page.goto('about:blank'); await bo.page.goto(URL0); await until(() => bo.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team))); await is(bo, STOPPED); await again(bo); s = await is(bo, 'Sign in with your company', 10000);
    if (s.title === 'Sign in with your company') await tap(bo, 'Sign in with your company'); from = org.mail.length; s = await is(bo, BAD, 25000);
    ok('signing in with the company: refused in the same words, with only Close, and no code is mailed to them', s.title === BAD && s.text.includes('Your company has stopped your access to') && /only they can let you back in/.test(s.text) && s.buttons.join() === 'Close' && org.mail.length === from && (await session(bo)) === null, [s, org.mail.slice(from)]);
    ok('…and what was not sent is still there', (await until(() => pending(bo))) >= 1);
    // The company's page signed in somebody else, who is locked out: another account may do.
    await shut(fay); await srv.browser(eve); as('fay', fay.email); await eve.page.evaluate(async () => { await (await import('./js/org/api.js')).signOut(); }); await is(eve, 'Sign in again'); await again(eve); await is(eve, 'Sign in with your company', 10000); await tap(eve, 'Sign in with your company'); s = await is(eve, BAD, 25000);
    ok('the company signed in another of its people, who is locked out: said of them, with another account to try, and nothing said of this device\'s own', s.text.includes(`signed you in as ${fay.email}, not ${eve.email}`) && s.buttons[0] === 'Use another account' && (await why(eve)) !== 'held', [s, await why(eve)]); await shut(eve);

    /* ---- a device that waits, and an invitation ---- */
    const invite = async n => { await assign(n); return ada.page.evaluate(e => O.team.admin.invite({ email: e, name: e.split('@')[0], pages: ['bookings'], mail: false }), n + '@acme.example'); };
    const letIn = () => until(() => ada.page.evaluate(async () => { try { await O.sync.pull(O.team, { why: 'test' }); } catch { /* again */ } const w = [...O.team._.waiting.values()]; for (const q of w) await O.team.admin.admit(q); await O.settle(); return w.length; }));
    const hal = await dev(); hal.email = 'hal@acme.example'; await invite('hal'); const typeCode = async (d, c) => { await d.page.fill('#org-code', c || ''); await tap(d, 'Continue'); };
    const start = async d => { await d.page.goto('about:blank'); await d.page.goto(URL0 + 'index.html#team=join'); await is(d, 'Join a team'); return askCode(d); };
    after = await start(hal); await typeCode(hal, await org.codeFor(hal.email, { after })); await until(async () => /join/i.test((await look(hal)).buttons.join()) && !/#org-code/.test('')); s = await look(hal); if (s.title !== 'Waiting for your admin' && s.buttons.some(b => /^Join/.test(b))) await tap(hal, 'Join'); s = await is(hal, 'Waiting for your admin'); ok('(a device waits for the admin)', s.title === 'Waiting for your admin', s);
    await off('hal'); s = await is(hal, STOPPED, 45000);
    ok('a device that waited to be let in is told, on its own screen, and that it will have to ask anew', s.title === STOPPED && s.text.includes('Your company has stopped your access to the team you asked to join.') && s.text.includes('Once they have, sign in again to ask to join anew.') && !/request to join is kept/.test(s.text) && s.buttons.join() === 'Sign in again,Not now', s);
    // …and the admin's Team page asks for them no more.
    await ada.page.evaluate(() => { const x = O.team._; window.HAL = [[...x.waiting.keys()].length, x.notices.filter(n => n.kind === 'join' && !n.seen).length]; }); r = await ada.page.evaluate(async () => { await O.stub('scim'); const x = O.team._; await O.wait(() => !x.waiting.size); const M = await import('./js/org/members.js'); const v = [x.waiting.size, x.notices.filter(n => n.kind === 'join' && !n.seen).length, /asks to add a device/.test(M.devicesCard(O.team, () => {}).textContent)]; if (O.off) O.off(); O.off = null; document.getElementById('org-stub').remove(); return [window.HAL, v]; });
    ok('…and the admin\'s Team page, once it has read the staff list, no longer asks to let that device in', r[0][0] >= 1 && r[0][1] >= 1 && JSON.stringify(r[1]) === '[0,0,false]', r);
    r = await account(hal.page); ok('…and in Account', r.text.includes('Your company has stopped your access to the team you asked to join') && !WRONG.test(r.text), r);
    await lift('hal'); await tap(hal, 'Sign in again'); after = await askCode(hal); await typeCode(hal, await org.codeFor(hal.email, { after }));
    s = await until(async () => { const v = await look(hal); if (v.buttons.some(b => /^Join/.test(b))) await tap(hal, 'Join'); return v.title === 'Waiting for your admin' && v; }); r = await letIn(); const here = await until(() => hal.page.evaluate(() => !!localStorage.getItem('logi-space')), 30000);
    ok('…let back in, signing in again asks to join anew, and the admin lets the device in', !!s && r >= 1 && here, [s || (await look(hal)), r, here]);
    // somebody invited who had a code before, and is locked out before they typed it
    const gus = await dev(); gus.email = 'gus@acme.example'; await invite('gus'); after = await start(gus); const gcode = await org.codeFor(gus.email, { after }); await off('gus'); await typeCode(gus, gcode); s = await is(gus, BAD);
    ok('somebody only invited who is locked out before their first sign-in: told so, with only Close, and nothing is left on the device', s.title === BAD && /Your company has stopped your access to this team\./.test(s.text) && s.buttons.join() === 'Close' && !(await session(gus)) && !(await gus.page.evaluate(() => localStorage.getItem('logi-space'))), s);

    // a device in no team, on which a locked-out person asks to delete their sign-in: a code for that is sent all the same
    const nel = await dev(); await account(nel.page); await inAccount(nel, 'Delete my organisation sign-in'); await nel.page.waitForSelector('#org-forget-email'); await nel.page.fill('#org-forget-email', bo.email); after = Date.now(); await tap(nel, 'Email me a code'); await nel.page.waitForSelector('#org-forget-code'); await nel.page.fill('#org-forget-code', (await org.codeFor(bo.email, { after })) || ''); await tap(nel, 'Delete my sign-in');
    s = await until(async () => { const v = await look(nel); return v.said && v; }) || (await look(nel)); ok('Delete my organisation sign-in on another device: their team has to be left first, and their admin is who can take them out of it', /^This address is in a team\./.test(s.said) && /If your company has stopped your access to it, ask your admin to remove you instead\./.test(s.said) && !(await session(nel)), s);

    /* ---- the admins' card of a domain ---- */
    const card = await ada.page.evaluate(async () => { const D = await import('./js/org/domains.js'), el = document.createElement('div'); document.body.append(el); D.card(el, O.team); const has = q => el.querySelector(q), end = Date.now() + 8000; while (!has('[data-dom=remove]') && Date.now() < end) await new Promise(r => setTimeout(r, 50)); has('[data-dom=remove]').click(); await new Promise(r => setTimeout(r, 100)); const t = el.innerText; has('[data-dom=remove-no]').click(); el.remove(); return [t, D.stateWords({ lapsed: { why: 'dns' } }, 'a.example'), D.stateWords({ stands: true, how: 'dns' }, 'a.example')]; });
    ok('removing a proven domain says first what that does to a staff list, and so does one that is no longer proven', /people at acme\.example who leave your company are no longer locked out by it\. Anyone locked out already stays locked out/.test(card[0]) && /people at a\.example who leave/.test(card[1]) && !/staff list/.test(card[2]), card);

    /* ---- let back in the same day ---- */
    await lift('bo'); await again(bo); after = await askCode(bo); await typeCode(bo, await org.codeFor(bo.email, { after })); s = await until(async () => { const v = await look(bo); return /signed in to .* again/i.test(v.toast) && v; });
    r = await until(async () => (await at(ada)).includes('late'), 25000);
    ok('let back in: they sign in with a code on the same device, and what they had not sent reaches the team', !!s && r && (await pending(bo)) === 0 && (await why(bo)) === '' && (await line(bo.page)) === '', [await look(bo), r, await why(bo), await line(bo.page)]);
    await off('bo'); r = await until(async () => (await why(bo)) === 'held' && !(await session(bo)), 8000); ok('locked out with Vdex open: signed out at once, without anything pressed', r === true, [r, await why(bo)]); await lift('bo');

    /* ---- away through all of it ---- */
    await ivy.ctx.setOffline(true); await push(ivy, 'away'); await off('ivy'); await lift('ivy'); await ivy.ctx.setOffline(false); r = await until(async () => { await pull(ivy); return (await at(ada)).includes('away'); }, 45000);
    ok('offline as they were locked out and let back in: the device goes on by itself, signed in, and nothing is said', r && !!(await session(ivy)) && (await why(ivy)) === '' && !(await look(ivy)).title, [r, await look(ivy), await why(ivy)]);
    await eve.page.evaluate(() => 0); await again(eve); after = await askCode(eve); await typeCode(eve, await org.codeFor(eve.email, { after })); await until(() => session(eve)); await shut(eve);
    await eve.ctx.setOffline(true); await off('eve'); await ada.page.evaluate(async m => { await O.team.admin.remove(m); await O.settle(); }, eve.mid); await eve.ctx.setOffline(false); r = await until(async () => { await eve.page.evaluate(async () => { try { await O.sync.pull(window.vdexTeam.team, { why: 'test' }); } catch { /* as it is */ } }); return eve.page.evaluate(() => window.vdexTeam.team._.gone); }, 45000);
    ok('offline as they were locked out and then removed: told that they were removed, which the team\'s history bears out, and never the alarm', r === 'removed', [r, await look(eve)]);

    /* ---- a Vdex from before it ---- */
    await cy.page.evaluate(async () => { await (await import('./js/org/api.js')).signOut(); }); s = await is(cy, 'Sign in again', 6000); if (s.title === 'Sign in again') await tap(cy, 'Sign in again'); else await again(cy); after = await askCode(cy); const old = await org.codeFor(cy.email, { after }); await off('cy'); await typeCode(cy, old); s = await until(async () => { const v = await look(cy); return v.said && v; }) || (await look(cy));
    ok('an older Vdex: a sign-in is refused in words it has, and its copy stays', /You are no longer in this team/.test(s.said) && !(await session(cy)) && (await cy.page.evaluate(() => !!window.vdexTeam.team && !window.vdexTeam.team._.gone)), s);
    await lift('cy'); await shut(cy); await again(cy); after = await askCode(cy); await typeCode(cy, await org.codeFor(cy.email, { after })); await until(() => session(cy)); await push(cy, 'old1'); r = [await until(async () => (await at(ada)).includes('old1'))]; await off('cy'); await until(async () => !(await session(cy))); r.push(await until(() => line(cy.page)), await cy.page.evaluate(() => window.vdexTeam.team._.gone || ''));
    ok('…let back in it goes on; locked out while it is open it is signed out, with no alarm and its copy kept', r[0] === true && /signed out/i.test(r[1] || '') && r[2] === '', r);
    ok('nobody was emailed about being locked out or let back in', !org.mail.some(m => /stopped your access/.test(m.text) && !/not sent a code/.test(m.text)));
    for (const d of all) ok('no page error on ' + d.ip, d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await browser.close().catch(() => {}); if (org) await org.stop();
})();
