// Vdex for Organisations, the staff list from a provider (B6, Part C; docs/organisations-design.md §12.11), from start to
// finish and through the screens alone: the admin's own Team page, the people's own devices, the Worker in workerd, and a
// provider that does what Entra does (tests/org-mock-scim.cjs, and tests/org-mock-idp.cjs for signing in). Set up on the
// card; somebody new waits, is invited with one tap, signs in with the company and is let in; removed there, they are out
// at once and told why, and the admin is told; let back in, what they had not sent arrives; removed for good. A freelancer
// and an admin who have been let go are not locked out until they are made members. Then the activity log and the email.
const path = require('path');
const { chromium } = require('playwright');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs')), M = require(path.join(REPO, 'tests/org-mock-scim.cjs'));
const { mockIdp } = require(path.join(REPO, 'tests/org-mock-idp.cjs')), { resolver, companySignIn } = require(path.join(REPO, 'tests/org-sso.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1400) : ''));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = false; } if (v || Date.now() > end) return v; await sleep(100); } };
const TEAM = 'TEAM-SECRET films', STOPPED = 'Your access has been stopped';
// the sheet on top
const look = d => d.page.evaluate(() => { const all = document.querySelectorAll('.sheet'), s = all[all.length - 1]; return { title: s ? s.getAttribute('aria-label') : '', text: s ? s.querySelector('.sheet-body').innerText : '', buttons: s ? [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) : [] }; });
const is = (d, title, ms) => until(async () => { const s = await look(d); return s.title === title && s; }, ms).then(async s => s || look(d));
const tap = (d, label) => d.page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
const shut = async d => { for (let i = 0; i < 5 && (await look(d)).title; i++) { await d.page.keyboard.press('Escape'); await sleep(200); } };
// the Team page: a part of it, the staff list's card, the notices
const part = (d, key) => d.page.evaluate(k => { const p = document.querySelector(`[data-part="${k}"]`); return p ? p.innerText : ''; }, key);
const card = d => d.page.evaluate(() => { const c = document.querySelector('.org-scim-slot'); return c ? c.innerText : ''; });
const inCard = (d, name, what) => d.page.locator('.org-scim-slot [data-scim-row]', { hasText: name }).locator(`[data-scim=${what}]`).click();
const notices = d => d.page.evaluate(() => [...document.querySelectorAll('[data-kind=scim]')].map(x => x.innerText.replace(/\s+/g, ' ')));
const person = (d, name) => d.page.locator('[data-part="members"] .org-person', { hasText: name }).first().click();
const seats = d => d.page.evaluate(() => window.vdexTeam.team.members().filter(m => m.state !== 'gone' && m.mid !== window.vdexTeam.team.primary()).length);
const why = d => d.page.evaluate(async () => (await import('./js/org/api.js')).signedOutWhy());
const session = d => d.page.evaluate(async () => !!(await (await import('./js/org/api.js')).session()));

(async () => {
  let org = null; const browser = await chromium.launch(), all = [];
  try {
    const dns = resolver(), idp = mockIdp({ provider: 'entra', domain: 'acme.example' });
    org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: { ...B.LIMITS, policyCacheMs: 0, ssoStartMs: 0, domainCheckMs: 0, ssoPerMinute: 5000, codesPerAddressDay: 100, codesPerAddressHour: 100, scimSayMs: 60 }, outbound: async r => (await dns.handle(r.clone())) || idp.handle(r) });
    const dev = async name => { const d = await B.device(browser, '6'); d.email = name + '@acme.example'; d.sub = name; all.push(d); return d; };
    const ada = await dev('ada'); await B.startTeam(org, ada, ada.email); const srv = await companySignIn({ org, admin: ada, idp, dns, domain: 'acme.example' }); await org.hooks({ ent: true, seats: 20 });
    const tid = srv.tid, held = async () => (await org.fetch('/_test/peek?team=' + tid)).body.held || null;
    await ada.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); await window.logiGo('team'); });

    /* ---- set up, on the card ---- */
    let r, s; await ada.page.locator('.org-scim-slot [data-scim=setup]').click(); await ada.page.locator('.sheet input[value=entra]').check(); await tap(ada, 'Carry on'); await until(async () => /What will happen/.test((await look(ada)).text)); await tap(ada, 'Make the token'); await ada.page.waitForSelector('.sheet [data-scim-value=token]');
    const base = await ada.page.locator('.sheet [data-scim-value=address]').innerText(), token = await ada.page.locator('.sheet [data-scim-value=token]').innerText(), at = new URL(base).pathname;
    const entra = M.entra(async (method, p, { type, body } = {}) => { const x = await org.fetch(at + p, { method, body, ip: '10.77.0.9', headers: { Authorization: 'Bearer ' + token, ...(type ? { 'Content-Type': type } : {}) } }); return { status: x.status, headers: Object.fromEntries(x.headers), body: x.body === '' ? null : x.body }; });
    await ada.page.locator('[data-scim=pasted]').click(); await entra.test(); r = await until(async () => /Microsoft Entra reached Vdex today at/.test((await look(ada)).text)); await tap(ada, 'Done');
    ok('set up from the Team page: Entra reaches Vdex with the address and the token shown there', !!r && /Staff list from Microsoft Entra/.test(await card(ada)), [await look(ada), await card(ada)]);

    /* ---- somebody new ---- */
    const row = {}, NAMES = { jo: ['Jo', 'Reed'], kim: ['Kim', 'Lo'], lee: ['Lee', 'Fox'] };
    const assign = async n => { row[n] = (await entra.sync({ userName: n + '@acme.example', givenName: NAMES[n][0], familyName: NAMES[n][1], externalId: 'x-' + n })).id; };
    await assign('jo'); r = [await until(async () => /Waiting to be invited \(1\)/i.test(await card(ada))), await until(async () => (await notices(ada)).some(t => /New people are waiting to be invited/.test(t))), await seats(ada)];
    ok('somebody Entra adds waits on the card, with a notice, in no seat and with nothing sent to them', !!r[0] && !!r[1] && r[2] === 0 && !org.mail.some(m => m.to === 'jo@acme.example'), [r, await card(ada), await notices(ada)]);
    await inCard(ada, 'Jo Reed', 'invite'); r = [await until(async () => /Nobody is waiting/.test(await card(ada))), await until(() => org.mail.some(m => m.to === 'jo@acme.example')), await until(async () => !(await notices(ada)).length)];
    ok('one tap: invited and emailed, and the notice goes with it', r.every(Boolean), [r, await card(ada), await notices(ada)]);

    // Their own device: Join a team, their address, the company's page, the code of a first time, and the admin compares the codes.
    const signIn = async d => { // from the address step to the company's page and back
      Object.assign(idp.person, { sub: d.sub, email: d.email, authTime: Date.now() - 60e3, claims: {} });
      await until(async () => (await d.page.locator('#org-email').count()) || (await look(d)).title === 'Sign in with your company');
      if ((await look(d)).title !== 'Sign in with your company') { await until(async () => (await look(d)).title === 'Sign in with your company', 1500); if (await d.page.locator('#org-email').count()) { await d.page.fill('#org-email', d.email); if (await d.page.locator('#org-agree').count()) await d.page.check('#org-agree'); await tap(d, /^(Continue|Email me a code)$/); } }
      await is(d, 'Sign in with your company'); await tap(d, 'Sign in with your company');
    };
    const join = async (d, name) => {
      await srv.browser(d); await d.page.goto('about:blank'); await d.page.goto(URL0 + 'index.html#team=join'); await is(d, 'Join a team'); await signIn(d);
      await is(d, 'Check your email, just this once'); const after = Date.now(); await tap(d, 'Send the code'); await d.page.waitForSelector('#org-code'); await d.page.fill('#org-code', await until(() => srv.codeFor(d.email, { after }))); await tap(d, 'Continue');
      await until(async () => { const v = await look(d); if (v.buttons.includes('Join')) await tap(d, 'Join'); return v.title === 'Waiting for your admin'; }, 30000);
      const button = ada.page.locator('[data-part="devices"] li', { hasText: name }).locator('button', { hasText: 'Let in or refuse' }); await button.first().click({ timeout: 30000 }); await until(async () => /device in\?/.test((await look(ada)).title)); await tap(ada, 'Let in'); await until(async () => !(await look(ada)).title);
      return !!(await until(() => d.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team)), 40000));
    };
    const jo = await dev('jo'); r = await join(jo, 'Jo'); jo.mid = r && await jo.page.evaluate(() => window.vdexTeam.team.me.mid);
    ok('they sign in with the company, the admin lets the device in, and the team is open on it', r && !!jo.mid, await look(jo));
    const book = (d, id) => d.page.evaluate(async i => { (await import('./js/store.js')).update(x => { x.bookings.push({ id: i, title: i, date: '2030-02-01', status: 'Confirmed', crew: [], gear: [], updatedAt: Date.now() }); }); await new Promise(z => setTimeout(z, 400)); }, id), has = (d, id) => until(() => d.page.evaluate(async i => (await import('./js/store.js')).db.bookings.some(b => b.id === i), id), 30000);
    await book(jo, 'first'); ok('…and their work reaches the admin', !!(await has(ada, 'first')));

    /* ---- removed there ---- */
    await jo.ctx.setOffline(true); await book(jo, 'unsent'); await entra.disable(row.jo); await jo.ctx.setOffline(false);
    r = await until(async () => { const n = await notices(ada); return n.length === 1 && /was removed in your staff list and is locked out\. Finish in Staff list\./.test(n[0]) && n; }); ok('Entra removes them: the admin has a notice, by name', !!r && /Jo Reed/.test(r[0]), await notices(ada));
    r = await until(async () => /To finish \(1\)/i.test(await card(ada))); ok('…and the card has them to finish', !!r && /Microsoft Entra removed Jo Reed\. Jo is locked out since today/.test(await card(ada)), await card(ada));
    s = await is(jo, STOPPED, 45000); ok('…their device is signed out and says why, with what was not sent kept', s.title === STOPPED && s.text.includes(TEAM) && (await why(jo)) === 'held' && !(await session(jo)) && (await jo.page.evaluate(() => window.vdexTeam.team.pending().n)) >= 1, [s, await why(jo)]);
    await tap(jo, 'Sign in again'); await signIn(jo); s = await is(jo, 'Your sign-in did not finish', 30000); ok('…the company still signs them in, and Vdex does not let them in by it', /Your company has stopped your access to/.test(s.text) && s.buttons.join() === 'Close' && !(await session(jo)), s);
    ok('…and nothing they had not sent arrived', !(await ada.page.evaluate(async () => (await import('./js/store.js')).db.bookings.some(b => b.id === 'unsent'))));

    /* ---- a mistake: put back there, and let back in here ---- */
    await entra.enable(row.jo); r = await until(async () => /Microsoft Entra has put Jo Reed back/.test(await card(ada))); ok('put back there: still locked out, until an admin says so', !!r && Object.keys(await held() || {}).join() === jo.mid && /Jo stays locked out until you let Jo in/.test(await card(ada)), [await card(ada), await held()]);
    await inCard(ada, 'Jo Reed', 'let-in'); await until(async () => (await look(ada)).title); await tap(ada, 'back in'); await until(async () => /can come back/.test((await look(ada)).text)); await tap(ada, 'Done'); r = [await until(async () => !/To finish/i.test(await card(ada))), await until(async () => !(await notices(ada)).length), await held()];
    ok('let back in from the card: the row and the notices go', !!r[0] && !!r[1] && r[2] === null, [r, await card(ada), await notices(ada)]);
    await shut(jo); await jo.page.goto('about:blank'); await jo.page.goto(URL0); await until(() => jo.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team))); if ((await is(jo, STOPPED, 6000)).title === STOPPED) await tap(jo, 'Sign in again'); else await jo.page.evaluate(async () => { (await import('./js/org/shell.js')).signInAgain(); });
    await signIn(jo); r = await has(ada, 'unsent'); ok('…they sign in with the company on the same device, and what they had not sent reaches the admin', !!r && await session(jo), [r, await look(jo), await why(jo)]); await shut(jo);

    /* ---- gone for good ---- */
    await entra.disable(row.jo); await until(async () => /To finish \(1\)/i.test(await card(ada))); await is(jo, STOPPED, 30000); const e0 = await ada.page.evaluate(() => window.vdexTeam.team.state.scopes.bookings.e);
    await inCard(ada, 'Jo Reed', 'remove'); await is(ada, 'Remove Jo Reed?'); await tap(ada, 'Remove'); r = await until(async () => /is no longer in the team\. .*keys/i.test((await look(ada)).text), 40000); await tap(ada, 'Done');
    r = [!!r, await ada.page.evaluate(() => window.vdexTeam.team.state.scopes.bookings.e) > e0, await held(), await until(async () => !/To finish/i.test(await card(ada))), await until(async () => !(await notices(ada)).length), await seats(ada)];
    ok('removed from the card: the admin\'s device signs it, the keys change, the lock-out ends with it, and the seat is free', r[0] && r[1] && r[2] === null && !!r[3] && !!r[4] && r[5] === 0, [r, await card(ada), await notices(ada)]);
    await jo.page.goto('about:blank'); await jo.page.goto(URL0); await until(() => jo.page.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team))); if ((await is(jo, STOPPED, 6000)).title === STOPPED) await tap(jo, 'Sign in again'); else await jo.page.evaluate(async () => { (await import('./js/org/shell.js')).signInAgain(); });
    await signIn(jo); s = await is(jo, 'You are no longer in ' + TEAM, 30000); ok('…they cannot come back by the company\'s sign-in, and are told that they are not in the team any more', s.title === 'You are no longer in ' + TEAM && !(await session(jo)), s);
    await tap(jo, 'Not now'); r = [await until(() => jo.page.evaluate(() => { const l = document.getElementById('orgLine'); return !!l && !l.hidden && /signed out of/.test(l.innerText) && !/stopped your access/.test(l.innerText); })), await why(jo), (await look(jo)).title]; ok('…and from then on not that an admin could let them back in', r[0] === true && r[1] === '' && r[2] !== STOPPED, [r, await look(jo)]); await shut(jo);

    /* ---- not a member: told, and locked out as they become one ---- */
    await assign('kim'); await until(async () => /Waiting to be invited \(1\)/i.test(await card(ada))); await ada.page.locator('.org-scim-slot [data-scim-row] .more-btn').click(); await ada.page.locator('.more-item', { hasText: 'Invite with other pages' }).click(); await ada.page.waitForSelector('#org-invite-email'); await ada.page.selectOption('#org-invite-role', 'freelancer'); await tap(ada, 'Email an invitation'); await until(async () => /Nobody is waiting/.test(await card(ada))); await shut(ada);
    const kim = await dev('kim'); r = await join(kim, 'Kim'); await entra.drop(row.kim); s = await until(async () => { const n = await notices(ada); return n.length === 1 && n[0]; });   // (the second removal within the hour: its notice names nobody)
    ok('a freelancer whom Entra deletes is not locked out: the admin is told that first', r && /^More people were removed in your staff list: see Staff list\./.test(s || '') && /Vdex has not locked Kim Lo out\./.test(await card(ada)) && (await held()) === null && await session(kim), [r, await notices(ada), await card(ada)]);
    await person(ada, 'Kim'); await tap(ada, 'Role and sharing'); r = await until(async () => /Microsoft Entra has removed Kim\. Once Kim is a member, Vdex may lock them out at once: see Staff list then\./.test((await look(ada)).text), 8000); ok('…their role\'s sheet says what making them a member does', !!r, await look(ada));
    await ada.page.selectOption('#org-rs-role', 'member'); await tap(ada, 'Save'); await until(async () => /is now member/.test((await look(ada)).text) && /Done/.test((await look(ada)).buttons.join()), 40000); r = await until(async () => /Microsoft Entra had removed Kim, so Kim is locked out now\. Finish in Staff list\./.test((await look(ada)).text), 8000);
    ok('…and, once they are one, that they are locked out', !!r && Object.keys(await held() || {}).length === 1, [await look(ada), await held()]); s = await is(kim, STOPPED, 30000); ok('…which their device is told at once', s.title === STOPPED && !(await session(kim)), s); await shut(ada);
    await inCard(ada, 'Kim Lo', 'remove'); await is(ada, 'Remove Kim Lo?'); await tap(ada, 'Remove'); await until(async () => /is no longer in the team/.test((await look(ada)).text), 40000); await shut(ada);

    /* ---- an admin ---- */
    await assign('lee'); await until(async () => /Waiting to be invited \(1\)/i.test(await card(ada))); await inCard(ada, 'Lee Fox', 'invite'); await until(async () => /Nobody is waiting/.test(await card(ada))); const lee = await dev('lee'); r = await join(lee, 'Lee');
    await person(ada, 'Lee'); await tap(ada, 'Make admin'); await is(ada, 'Make admin'); await tap(ada, 'Make admin'); await until(() => lee.page.evaluate(() => window.vdexTeam.team.can('admin')), 30000); await shut(ada); await lee.page.evaluate(() => window.logiGo('team')); await until(async () => /Staff list from Microsoft Entra/.test(await card(lee)));
    await entra.disable(row.lee); r = await until(async () => /Vdex has not locked Lee Fox out\..*Lee is an admin/s.test(await card(ada))); await sleep(1500); ok('an admin whom Entra removes is not locked out, the other admin is told, and they themselves see nothing of it', !!r && (await notices(ada)).length === 1 && !(await notices(lee)).length && !/To finish/i.test(await card(lee)) && await session(lee), [await card(ada), await notices(lee), await card(lee)]);
    await inCard(ada, 'Lee Fox', 'unadmin'); r = await until(async () => /Microsoft Entra has removed Lee\. Once Lee is a member, Vdex locks them out at once/.test((await look(ada)).text), 8000); await tap(ada, 'Stop being admin'); r = [!!r, !!(await until(async () => /Lee is locked out now\. Finish in Staff list\./.test((await look(ada)).text), 40000)), (await is(lee, STOPPED, 30000)).title, Object.keys(await held() || {}).length];
    ok('…made a member again, they are locked out in the same moment, as the sheet said', r[0] && r[1] && r[2] === STOPPED && r[3] === 1, [r, await look(ada)]); await shut(ada);
    r = await until(async () => { const c = [await card(lee), await lee.page.evaluate(() => { const c = document.querySelector('.org-sso-slot'); return c ? c.innerText : ''; })]; return c.every(t => t.includes('Your company has stopped your access to ' + TEAM)) && c; }, 8000) || [await card(lee)]; ok('…and on their own Team page the cards they had as an admin say that, not that they should sign in again', r.length === 2 && !r.some(t => /Sign in again/.test(t)), r);

    /* ---- what is left of it ---- */
    r = await ada.page.evaluate(async () => { const A = await import('./js/org/activity.js'), p = await A.page(window.vdexTeam.team); return p.rows.map(q => A.line(q) + (q.detail ? ' · ' + q.detail : '')); });
    const lines = [/made a token for the staff list$/, /^Your provider added \d (person|people) to the staff list$/, /^Your provider removed .*Jo Reed.* · locked out$/, /^Your provider put back .*Jo Reed.* · still locked out$/, /let back in .*Jo Reed/, /^Your provider removed .*Kim Lo.* · not locked out$/, /^Your provider removed .*Kim Lo.* · locked out$/, /^Your provider removed .*Lee Fox.* · not locked out$/];
    ok('the activity log has all of it, in words', lines.every(x => r.some(l => x.test(l))), [lines.filter(x => !r.some(l => x.test(l))).map(String), r]);
    await org.flush(); await org.skew(61 * 60e3); await org.fetch('/_test/alarm?team=' + tid, { method: 'POST' }); r = await until(() => org.mail.find(m => m.to === ada.email && /staff list|provider|removed/i.test(m.subject + m.text) && m.at > Date.now() - 60e3 && !/code/i.test(m.subject)), 10000);
    ok('an hour later the primary admin has one email about whoever is left, with no names in it', !!r && !/Jo|Kim|Lee|@acme/.test((r.subject + r.text).replace(ada.email, '')) && /\b1\b|one/i.test(r.text), r || org.mail.filter(m => m.to === ada.email).map(m => m.subject));
    ok('nobody the provider removed was ever emailed about it', !org.mail.some(m => m.to !== ada.email && /stopped your access|locked out/i.test(m.text)));
    for (const d of all) ok('no page error on ' + d.email, d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; for (const d of all) console.log('  ' + d.email + ': ' + JSON.stringify(await look(d).catch(() => ''))); }
  await browser.close().catch(() => {}); if (org) await org.stop();
})();
