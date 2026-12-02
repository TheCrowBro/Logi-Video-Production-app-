// Vdex for Organisations, the shell (docs/organisations-design.md §5.6, §5.8, §11, §15, §19, §20.2: track U1).
// Real pages (browser contexts, each a device with its own storage and internet address) against the real
// organisation Worker in workerd (tests/org-harness.cjs) and the real device modules. What a person does, they do
// here: the first-use question, starting a team with its recovery key, joining by the invitation email's own steps,
// by a link and as a second device, the switch between "My Vdex" and the team, Settings → Account, and leaving.
// The Team page, the chat and the archive are other tracks': the spec proves the places kept for them (they say so
// while their module is missing, and are filled by a stand-in module written into the test's copy of the app).
// ORG134=<letters> runs some groups only (a: the question, b: starting, c: joining and recovery, d: the switch,
// e: Account and leaving, f: what other parts fill, and a device out of its team, g: small screens and the store apps).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const want = g => !process.env.ORG134 || process.env.ORG134.includes(g);
const PIN = '246813';
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

/* ------------------------------------------------ devices ------------------------------------------------ */
let ips = 0;
// A device: a browser context of its own. tour: false leaves the set-up walkthrough unseen (a brand-new device).
async function newDevice(browser, { width = 420, height = 860, tour = true, init = null, at = '', setup = null, wait = '#rolodex .drum-btn', touch = false } = {}) {
  const ip = '10.78.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: { 'X-Test-IP': ip }, hasTouch: touch });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  if (tour) await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  await ctx.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  if (init) await ctx.addInitScript(init);
  if (setup) await setup(ctx);
  const d = { ctx, ip, errors: [], requests: [], said: [] };
  ctx.on('request', q => { const u = new URL(q.url()); d.requests.push(q.method() + ' ' + u.pathname + u.search); });
  await openPage(d, { at, wait });
  return d;
}
async function openPage(d, { at = '', wait = '#rolodex .drum-btn' } = {}) {
  if (d.page) await d.page.close();
  const page = d.page = await d.ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { const t = m.text(); d.said.push(t); if (m.type() === 'error' || /Content Security Policy|Refused to/.test(t)) d.errors.push(t); });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0 + at); if (wait) await page.waitForSelector(wait);
  return page;
}
const unlock = async page => { await page.waitForSelector('.lock'); await page.keyboard.type(PIN); await page.waitForFunction(() => !document.querySelector('.lock')); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); };
// Errors a test makes on purpose (a request it blocked, a file that is not there yet) are not script errors.
const real = d => d.errors.filter(e => !/Failed to load resource|net::ERR_|org: ApiError|404|503/.test(e));
// What the page shows, in the terms the cases ask about.
const look = page => page.evaluate(() => {
  const sheets = [...document.querySelectorAll('.sheet')], top = sheets[sheets.length - 1], sw = document.getElementById('orgSwitch');
  return {
    sheet: top ? top.getAttribute('aria-label') : '', text: top ? top.querySelector('.sheet-body').innerText : '',
    buttons: top ? [...top.querySelectorAll('.sheet-body button')].filter(b => b.offsetParent).map(b => b.innerText.trim().split('\n')[0]) : [],
    said: top && top.querySelector('.org-say') ? top.querySelector('.org-say').textContent : '',
    tour: !!document.querySelector('.tour'), sw: sw ? { label: sw.getAttribute('aria-label'), name: sw.querySelector('.org-switch-name').textContent, chip: sw.querySelector('.org-switch-chip').textContent, dot: !sw.querySelector('.org-switch-dot').hidden } : null,
    tabs: [...document.querySelectorAll('#rolodex .tab .tab-name')].map(t => t.textContent), page: window.logiPage ? window.logiPage() : null,
    space: localStorage.getItem('logi-space'), asked: localStorage.getItem('vdex-org-asked'), status: localStorage.getItem('vdex-org-status'), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '),
    wide: document.documentElement.scrollWidth > innerWidth + 1,
  };
});
const sheetIs = (page, name, ms = 15000) => page.waitForFunction(n => { const all = document.querySelectorAll('.sheet'), top = all[all.length - 1]; return !!top && top.getAttribute('aria-label') === n; }, name, { timeout: ms });
const noSheet = (page, ms = 15000) => page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: ms });
const tap = (page, label) => page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
const tryFor = async (fn, ms = 10000) => { const until = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > until) return v; await sleep(60); } };
// Signs in on the sign-in step that is open: the address, the terms, and the code the harness "emailed".
async function signIn(org, d, email, { tick = true } = {}) {
  const page = d.page, after = Date.now();
  await page.fill('#org-email', email);
  if (tick) await page.check('#org-agree');
  await tap(page, 'Email me a code');
  await sheetIs(page, 'Check your email');
  const code = await org.codeFor(email, { after });
  await page.fill('#org-code', code || '');
  await tap(page, 'Continue');
  return code;
}
// Starts a team through the screens, from the Start a team sign-in step. → the recovery key it was shown.
async function startTeam(org, d, email, name) {
  const page = d.page;
  await signIn(org, d, email);
  await sheetIs(page, 'Name your team');
  await page.fill('#org-name', name);
  await tap(page, 'Continue');
  await sheetIs(page, 'Your recovery key');
  const secret = await page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(page, 'I have written it down');
  await sheetIs(page, 'Type the recovery key back');
  await page.fill('#org-key-back', secret.toLowerCase().replace(/ /g, '  '));
  await tap(page, 'Check it');
  await page.waitForSelector('#orgSwitch', { timeout: 30000 });
  await noSheet(page);
  return secret;
}
// A device with a team of its own, started through the screens from a team link.
async function adminDevice(browser, org, email, name, opts = {}) {
  const d = await newDevice(browser, { at: 'index.html#team=start', ...opts });
  await sheetIs(d.page, 'Start a team');
  d.secret = await startTeam(org, d, email, name);
  d.email = email; d.team = name;
  d.tid = await d.page.evaluate(() => window.vdexTeam.id);
  return d;
}
// The admin invites an address (the Invite screen is track U2's: the engine is asked directly). → { mid, link? }
const invite = (admin, email, { name = '', pages = ['bookings', 'crew', 'gear', 'venues'], link = false, mail = true } = {}) => admin.page.evaluate(a => window.vdexTeam.team.admin.invite(a), { email, name, pages, link, mail });
// A member's device: joins from the invitation's own link, and is let in by the admin's open Vdex.
async function memberDevice(browser, org, admin, email, opts = {}) {
  await invite(admin, email, { name: opts.name || '', pages: opts.pages });
  const d = await newDevice(browser, { at: 'index.html#team=join', ...opts });
  await sheetIs(d.page, 'Join a team');
  await signIn(org, d, email);
  await sheetIs(d.page, 'You are invited');
  await tap(d.page, 'Join');
  await d.page.waitForSelector('#orgSwitch', { timeout: 40000 });
  await noSheet(d.page);
  d.email = email;
  return d;
}
const settle = page => page.evaluate(async () => { const t = window.vdexTeam.team, until = Date.now() + 10000; for (;;) { await t._.run(() => {}); if ((!t.pending().n && !t._.out.busy()) || Date.now() > until) return t.pending().n; await new Promise(r => setTimeout(r, 40)); } });

/* ============================== a: the first-use question ============================== */
async function questionGroup(browser, org) {
  // --- a brand-new device where teams are on: the question comes before the set-up walkthrough ---
  let d = await newDevice(browser, { tour: false });
  await sheetIs(d.page, 'How will you use Vdex?');
  let s = await look(d.page);
  ok('on a brand-new device where teams are on, the first-use question is asked, before the set-up walkthrough', s.sheet === 'How will you use Vdex?' && !s.tour && s.buttons.join() === 'Personal,Organisation', s);
  ok('…it says what each answer is, in plain words', /Your own bookings, crew and equipment, on this device\. Vdex as it is\./.test(s.text) && /A team that shares bookings, with a chat for each one\./.test(s.text), s.text);
  ok('…the device remembers that it asked, and what the server said', s.asked !== null && /"mode":"on"/.test(s.status || ''), s);
  await sleep(1500);
  s = await look(d.page);
  ok('…and the walkthrough waits for the answer for as long as the question is open', s.sheet === 'How will you use Vdex?' && !s.tour, s);
  await tap(d.page, 'Personal');
  await d.page.waitForSelector('.tour', { timeout: 8000 });
  s = await look(d.page);
  ok('Personal closes the question and the set-up walkthrough starts: Vdex carries on as it always did', !s.sheet && s.tour && s.space === null && !s.sw, s);
  ok('…with the personal sections, and nothing of a team on the page but Account being on offer', s.tabs.join() === 'Bookings,Crew,Equipment,Venues,Insurance,Me,Field,TC Notes,Settings' && await d.page.evaluate(() => !!window.vdexOrg && !window.vdexTeam && !document.querySelector('#orgSwitch, .org-row')), s.tabs);
  await openPage(d, { wait: '.tour' });
  await sleep(1200);
  s = await look(d.page);
  ok('at the next start the question is not asked again (the walkthrough, not finished, starts as before)', !s.sheet && s.tour, s);
  ok('no script error', real(d).length === 0, real(d));
  await d.ctx.close();

  // --- Escape counts as Personal; the keyboard reaches both answers ---
  d = await newDevice(browser, { tour: false });
  await sheetIs(d.page, 'How will you use Vdex?');
  const seen = [];
  for (let i = 0; i < 8; i++) { await d.page.keyboard.press('Tab'); seen.push(await d.page.evaluate(() => { const a = document.activeElement; return (a.closest('.sheet') ? '' : 'OUTSIDE ') + (a.innerText || a.getAttribute('aria-label') || '').split('\n')[0]; })); }
  ok('Tab reaches both answers and never leaves the question', seen.includes('Personal') && seen.includes('Organisation') && !seen.some(x => x.startsWith('OUTSIDE')), seen);
  await d.page.locator('.sheet .org-choice', { hasText: 'Organisation' }).focus(); await d.page.keyboard.press('Enter');
  await sheetIs(d.page, 'Organisation');
  s = await look(d.page);
  ok('Organisation, chosen with Enter, asks: Start a team (you become its admin; 14 days free) or Join a team (with an email invitation)', s.buttons.join() === 'Start a team,Join a team,Back' && /You become its admin\. 14 days free\./.test(s.text) && /With an email invitation\./.test(s.text), s);
  await d.page.keyboard.press('Escape');
  await d.page.waitForSelector('.tour', { timeout: 8000 });
  s = await look(d.page);
  ok('Escape closes it, which counts as Personal: asked once, and the walkthrough starts', !s.sheet && s.asked !== null && s.tour, s);
  await d.ctx.close();

  // --- the status answer comes late: the walkthrough starts, and the question comes when it ends ---
  d = await newDevice(browser, { tour: false, wait: null, setup: ctx => ctx.route('**/licence/web/status', async r => { await sleep(3500); r.continue().catch(() => {}); }) });
  await d.page.waitForSelector('.tour', { timeout: 15000 });
  s = await look(d.page);
  ok('when the licence’s answer takes longer than 2 seconds the walkthrough does not wait for it', s.tour && !s.sheet, s);
  await tryFor(() => d.page.evaluate(() => !!localStorage.getItem('vdex-org-status')), 8000);
  await sleep(700);
  s = await look(d.page);
  ok('…and the question is not put over a walkthrough that is running', s.tour && !s.sheet && s.asked === null && !!s.status, s);
  await d.page.locator('.tour-actions button', { hasText: 'Skip' }).click();
  await sheetIs(d.page, 'How will you use Vdex?', 8000);
  s = await look(d.page);
  ok('…it is asked when the walkthrough has ended', s.sheet === 'How will you use Vdex?' && !s.tour, s);
  await tap(d.page, 'Personal'); await noSheet(d.page);
  await d.ctx.close();

  // --- someone already using Vdex is never asked ---
  d = await newDevice(browser);
  await tryFor(() => d.page.evaluate(() => !!window.vdexOrg), 8000);
  await sleep(800);
  s = await look(d.page);
  ok('someone who was using Vdex before teams were switched on is not asked: they find it in Settings (Account is on offer)', !s.sheet && s.asked === null && !!s.status && await d.page.evaluate(() => !!window.vdexOrg && typeof window.vdexOrg.account === 'function'), s);
  ok('…the first time the server says teams are on, the team’s part is loaded at once, not at the next start', d.requests.some(q => /js\/org\/boot\.js/.test(q)), d.requests.filter(q => /org/.test(q)));
  ok('…and nothing of it but the two small files: no engine, no request to the organisation’s server', !d.requests.some(q => /js\/org\/(?!boot\.js)|^\w+ \/org\//.test(q)), d.requests.filter(q => /org/.test(q)));
  // the member taken away again (teams switched off): the kept answer goes, and Account with it at the next start
  await org.set({ vars: { ORG: '' } });
  await d.page.evaluate(() => { const s = JSON.parse(localStorage.getItem('vdex-licence') || '{}'); delete s.statusAt; localStorage.setItem('vdex-licence', JSON.stringify(s)); });
  await openPage(d);
  await tryFor(() => d.page.evaluate(() => localStorage.getItem('vdex-org-status') === null), 8000);
  s = await look(d.page);
  ok('when the status answer no longer carries the member, the kept `on` is taken away', s.status === null, s);
  let mark = d.requests.length;
  await openPage(d); await sleep(900);
  ok('…and the next start loads nothing of a team and offers no Account', !d.requests.slice(mark).some(q => /js\/org\/|^\w+ \/org\//.test(q)) && await d.page.evaluate(() => !window.vdexOrg), d.requests.slice(mark).filter(q => /org/.test(q)));
  // a kept `beta` stays (the status answer never carries the member during the beta)
  await d.page.evaluate(() => { localStorage.setItem('vdex-org-status', JSON.stringify({ mode: 'beta', apps: 'join', at: Date.now() })); const s = JSON.parse(localStorage.getItem('vdex-licence') || '{}'); delete s.statusAt; localStorage.setItem('vdex-licence', JSON.stringify(s)); });
  await openPage(d); await sleep(1500);
  s = await look(d.page);
  ok('a kept `beta` (a device that signed in to a beta team) is left alone by an answer without the member', /"mode":"beta"/.test(s.status || '') && await d.page.evaluate(() => !!window.vdexOrg), s);
  await org.set({ vars: { ORG: 'on' } });
  ok('no script error', real(d).length === 0, real(d));
  await d.ctx.close();
}

/* ============================== b: starting a team ============================== */
async function startGroup(browser, org) {
  // --- from the question, all the way: the code by email, the terms, the name, the recovery key typed back ---
  const d = await newDevice(browser, { tour: false });
  const page = d.page;
  await sheetIs(page, 'How will you use Vdex?');
  await tap(page, 'Organisation'); await sheetIs(page, 'Organisation');
  await tap(page, 'Start a team'); await sheetIs(page, 'Start a team');
  let s = await look(page);
  ok('Start a team asks for the email address first, and says a code will be emailed and who becomes the admin', /First, your email address\. Vdex emails you a 6-digit code to check it is yours\. You will be the team’s admin\./.test(s.text) && /I agree to the Vdex for Organisations terms/.test(s.text), s.text);
  let r = await page.evaluate(() => [...document.querySelectorAll('.sheet .org-agree a')].map(a => a.getAttribute('href') + ' ' + a.target + ' ' + a.rel));
  ok('…the terms and the privacy notice are links that open beside Vdex, not in its place', r.join() === 'org-terms.html _blank noopener,org-privacy.html _blank noopener', r);
  await page.fill('#org-email', 'not an address'); await tap(page, 'Email me a code'); await sleep(200);
  s = await look(page);
  ok('…something that is not an address is refused in words, and nothing is asked of the server', s.said === 'Type your email address first.' && !d.requests.some(q => /\/org\/auth/.test(q)), s.said);
  await page.fill('#org-email', 'Ada.B@Example.com'); await tap(page, 'Email me a code'); await sleep(200);
  s = await look(page);
  ok('…without the tick box no code is asked for: the terms come first', s.said === 'Tick the box to agree to the terms first.' && !d.requests.some(q => /\/org\/auth/.test(q)), s.said);
  let after = Date.now();
  await page.check('#org-agree'); await tap(page, 'Email me a code');
  await sheetIs(page, 'Check your email');
  s = await look(page);
  ok('the code screen names the address (as the server takes it: small letters) and says where to look', /Vdex sent a 6-digit code to ada\.b@example\.com\. It can take a few minutes: check your spam folder too\./.test(s.text), s.text);
  r = await page.evaluate(async () => (await import('./js/org/api.js')).signIn.kind);
  ok('…the server was told which app this is (the website)', r === 'web', r);
  await page.fill('#org-code', '000000'); await tap(page, 'Continue');
  await tryFor(async () => (await look(page)).said, 5000);
  s = await look(page);
  ok('a wrong code is refused in words, on the same screen', s.sheet === 'Check your email' && s.said === 'That code is not right. Check the email and type it again.', s.said);
  const code = await org.codeFor('ada.b@example.com', { after });
  await page.fill('#org-code', code.slice(0, 3) + ' ' + code.slice(3)); await tap(page, 'Continue');
  await sheetIs(page, 'Name your team');
  s = await look(page);
  ok('the right code (typed with a space in it) goes on to the team’s name, and says the trial is free for 14 days', /Your team is free for 14 days\./.test(s.text), s.text);
  await tap(page, 'Continue'); await sleep(200);
  ok('…a team needs a name', (await look(page)).said === 'Give your team a name first.');
  await page.fill('#org-name', 'Harbour Films'); await tap(page, 'Continue');
  await sheetIs(page, 'Your recovery key');
  s = await look(page);
  const key1 = await page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent));
  ok('the recovery key is shown as eight groups of four, with Copy and Print, and the warning', key1.length === 8 && key1.every(g => /^[0-9A-HJKMNP-TV-Z]{4}$/.test(g)) && s.buttons.join() === 'Copy,Print,I have written it down' && /Write it down\. Vdex cannot show it again\. Without it, losing your devices loses the team’s admin rights for good\./.test(s.text), [key1, s.buttons]);
  r = await page.evaluate(() => { const k = document.querySelector('.org-key'); return { select: getComputedStyle(k).userSelect, names: [...k.querySelectorAll('.org-key-group')].map(g => g.getAttribute('aria-label'))[0], group: k.getAttribute('role') + ' ' + k.getAttribute('aria-label') }; });
  ok('…it is text that can be selected, and each group is read out letter by letter', r.select !== 'none' && /^Group 1: . . . .$/.test(r.names) && r.group === 'group Recovery key, eight groups of four', r);
  await tap(page, 'Print');
  r = await page.evaluate(() => ({ printed: window.__printed, cls: document.body.classList.contains('org-print') }));
  ok('…Print prints (the page is marked so that only the key is on the paper)', r.printed === 1 && r.cls === true, r);
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  await d.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await tap(page, 'Copy'); await sleep(200);
  r = await page.evaluate(() => navigator.clipboard.readText().catch(e => 'ERR ' + e.message));
  ok('…Copy copies it', r === key1.join(' '), r);
  r = await page.evaluate(async () => { const m = await import('./js/org/space.js'); return { pending: await m.start.pending(), space: localStorage.getItem('logi-space') }; });
  ok('nothing has been sent or kept while the key is on screen', r.pending === false && r.space === null && !d.requests.some(q => /POST \/org\/teams$/.test(q)), r);
  // a reload here throws all of it away (PPL-02)
  await openPage(d, { wait: '.tour' });
  await sleep(1200);
  r = await page.evaluate(() => 0).catch(() => 0);
  r = await d.page.evaluate(async () => { const m = await import('./js/org/space.js'); return { pending: await m.start.pending(), space: localStorage.getItem('logi-space'), sw: !!document.getElementById('orgSwitch') }; });
  ok('a reload while the key is on screen throws the start away: no team, nothing waiting, nothing sent', r.pending === false && r.space === null && !r.sw && !d.requests.some(q => /POST \/org\/teams$/.test(q)), r);
  await d.page.locator('.tour-actions button', { hasText: 'Skip' }).click();
  // …and starting again gives a new key
  await d.page.evaluate(() => import('./js/org/first-use.js').then(m => { m.open('start'); }));
  await sheetIs(d.page, 'Start a team');
  await signIn(org, d, 'ada.b@example.com');
  await sheetIs(d.page, 'Name your team');
  await d.page.fill('#org-name', 'Harbour Films'); await tap(d.page, 'Continue');
  await sheetIs(d.page, 'Your recovery key');
  const key2 = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent));
  ok('starting again makes a new recovery key', key2.length === 8 && key2.join() !== key1.join(), [key1, key2]);
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back');
  const wrong = [...key2]; wrong[2] = wrong[2] === 'AAAA' ? 'BBBB' : 'AAAA';
  await d.page.fill('#org-key-back', wrong.join(' ')); await tap(d.page, 'Check it');
  await tryFor(async () => (await look(d.page)).said, 5000);
  s = await look(d.page);
  ok('typed back with one group wrong, it says which group, and nothing is sent', s.said === 'Group 3 of 8 is not right. Check it against what you wrote down.' && !d.requests.some(q => /POST \/org\/teams$/.test(q)), s.said);
  await tap(d.page, 'Show the key again'); await sheetIs(d.page, 'Your recovery key');
  r = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent));
  ok('…the key can be looked at again, and it is the same one', r.join() === key2.join(), r);
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back');
  // the answer is lost: the start is saved here and sent again by itself (PPL-01)
  let lost = 0; const lose = r0 => { lost++; r0.abort(); };
  await d.ctx.route('**/org/teams', lose);
  await d.page.fill('#org-key-back', key2.join('').toLowerCase().replace(/0/g, 'o')); await tap(d.page, 'Check it');
  await sheetIs(d.page, 'Starting your team');
  await tryFor(async () => /Could not reach Vdex/.test((await look(d.page)).text), 12000);
  s = await look(d.page);
  ok('the key typed in small letters, without spaces and with o for 0, is taken; and when no answer comes the screen says the team is saved and will be finished', /Could not reach Vdex\. Your team is saved on this device and Vdex will finish starting it when the connection is back\./.test(s.text) && lost >= 1, [s.text, lost]);
  r = await d.page.evaluate(async () => { const m = await import('./js/org/space.js'); return { pending: await m.start.pending(), space: localStorage.getItem('logi-space') }; });
  ok('…that is true: the start is sealed on the device, and the device is in no team yet', r.pending === true && r.space === null, r);
  await d.ctx.unroute('**/org/teams', lose);
  await d.page.evaluate(() => dispatchEvent(new Event('online')));
  await d.page.waitForSelector('#orgSwitch', { timeout: 30000 }); await noSheet(d.page);
  s = await look(d.page);
  ok('when the connection is back the start is sent again by itself and the team opens: the switch is in the top bar with the team’s name', !!s.sw && s.sw.name === 'Harbour Films' && /"show":"team"/.test(s.space || '') && /Harbour Films is ready\./.test(s.toast), s);
  ok('…the drum holds the team’s sections, with Team where Me stood', s.tabs.join() === 'Bookings,Crew,Equipment,Venues,Insurance,Team,Field,TC Notes,Settings', s.tabs);
  r = await d.page.evaluate(() => ({ id: window.vdexTeam.id, name: window.vdexTeam.name, me: window.vdexTeam.me, members: window.vdexTeam.members().map(m => m.email + ' ' + m.role) }));
  ok('…the person is its admin, with every page, under the address they signed in with', r.me.role === 'admin' && r.me.pages.length === 7 && r.members.join() === 'ada.b@example.com admin' && /^t_/.test(r.id), r);
  const teams = d.requests.filter(q => /POST \/org\/teams$/.test(q)).length;
  r = await org.fetch('/org/me', { token: await d.page.evaluate(async () => (await (await import('./js/org/api.js')).session()).token) });
  ok('…and the server holds one team for the address, however often the start was sent', teams >= 2 && r.body.in && r.body.in.tid === await d.page.evaluate(() => window.vdexTeam.id), [teams, r.body]);
  await sleep(800);
  s = await look(d.page);
  ok('no walkthrough starts in a team: the set-up walkthrough is for a personal Vdex', !s.tour, s);
  ok('no script error', real(d).length === 0, real(d));

  // --- closed while the start waited: the next start finishes it ---
  const e = await newDevice(browser, { at: 'index.html#team=start' });
  await sheetIs(e.page, 'Start a team');
  await signIn(org, e, 'eve.c@example.com');
  await sheetIs(e.page, 'Name your team');
  await e.page.fill('#org-name', 'Night Shift'); await tap(e.page, 'Continue');
  await sheetIs(e.page, 'Your recovery key');
  const key3 = await e.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(e.page, 'I have written it down'); await sheetIs(e.page, 'Type the recovery key back');
  await e.ctx.route('**/org/teams', lose);
  await e.page.fill('#org-key-back', key3); await tap(e.page, 'Check it');
  await sheetIs(e.page, 'Starting your team');
  await tryFor(async () => /Could not reach Vdex/.test((await look(e.page)).text), 12000);
  await openPage(e);
  await sleep(1500);
  s = await look(e.page);
  ok('Vdex closed while the start waited: at the next start it is tried again, and while the server cannot be reached the person’s own Vdex is what shows', !s.sw && s.space === null && s.tabs.includes('Me'), s);
  await e.ctx.unroute('**/org/teams', lose);
  await openPage(e);
  await e.page.waitForSelector('#orgSwitch', { timeout: 30000 });
  s = await look(e.page);
  ok('…and once it can be, the start is finished without being asked for: the team opens', !!s.sw && s.sw.name === 'Night Shift' && s.tabs.includes('Team'), s);
  ok('no script error', real(e).length === 0, real(e));
  await e.ctx.close();
  return d;
}

/* ============================== c: joining, and the recovery key ============================== */
const today = (off = 0) => { const d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const addBooking = (d, id, title, off = 3) => d.page.evaluate(async ([i, t, date]) => { (await import('./js/store.js')).upsert('bookings', { id: i, title: t, date, status: 'Enquiry', crew: [], gear: [], kits: [] }); }, [id, title, today(off)]);
const hasBooking = (d, id, ms = 15000) => tryFor(() => d.page.evaluate(async i => (await import('./js/store.js')).db.bookings.some(b => b.id === i), id), ms);
async function joinGroup(browser, org) {
  const admin = await adminDevice(browser, org, 'cora@example.com', 'Tide Pictures');
  await addBooking(admin, 'b1', 'TEAM-ONLY harbour shoot'); await settle(admin.page);

  // --- by invitation, following the email's own steps on a fresh profile (PPL-04) ---
  const sent = org.mail.length;
  await invite(admin, 'dan@example.com', { name: 'Dan', pages: ['bookings', 'crew'] });
  await org.settle();
  const mail = org.mail.slice(sent).find(m => m.to === 'dan@example.com' && /invited/i.test(m.subject));
  const step1 = mail && /1\. Open this link on the phone or computer where you want to use Vdex: (https:\/\/vdex\.crowmade\.app\/index\.html(#team=join))/.exec(mail.text);
  ok('the invitation email gives its steps, and the first is a link that opens Vdex at Join', !!step1 && /3\. Type this address and the 6-digit code Vdex emails you\./.test(mail.text), mail && mail.text);
  const dan = await newDevice(browser, { tour: false, at: 'index.html' + (step1 ? step1[2] : '#team=join') });
  await sheetIs(dan.page, 'Join a team');
  let s = await look(dan.page), r = await dan.page.evaluate(() => ({ href: location.href, link: window.__vdexLink }));
  ok('step 1, on a brand-new device: the link opens the Join screen, before any walkthrough, and the link has left the address bar', s.sheet === 'Join a team' && !s.tour && !/#/.test(r.href) && !r.link, [s, r]);
  ok('…which asks for the address the admin invited', /Type the email address your admin invited\. Vdex emails you a 6-digit code to check it is yours\./.test(s.text), s.text);
  let after = Date.now();
  await dan.page.fill('#org-email', 'dan@example.com'); await dan.page.check('#org-agree'); await tap(dan.page, 'Email me a code');
  await sheetIs(dan.page, 'Check your email');
  s = await look(dan.page);
  ok('step 3: the code screen also says what it means when no email comes', /If no email comes, there may be no invitation for this address: ask your admin to check the address they typed\./.test(s.text), s.text);
  await dan.page.fill('#org-code', await org.codeFor('dan@example.com', { after })); await tap(dan.page, 'Continue');
  await sheetIs(dan.page, 'You are invited');
  s = await look(dan.page);
  ok('with one invitation the screen says so and offers Join', /You are invited to a team on Vdex\. It runs until /.test(s.text) && s.buttons.join() === 'Join,Not now', s);
  await tap(dan.page, 'Join');
  await dan.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(dan.page);
  s = await look(dan.page);
  ok('Join: the admin’s open Vdex lets the device in, and the team opens on it', !!s.sw && /"show":"team"/.test(s.space || '') && /You are in .* now\./.test(s.toast), s);
  ok('…its drum holds the pages this member was given, with Team, Field and Settings: no Equipment, Venues, Insurance or TC Notes', s.tabs.join() === 'Bookings,Crew,Team,Field,Settings', s.tabs);
  ok('…the team’s booking is there', await hasBooking(dan, 'b1') === true);
  await tryFor(async () => (await look(dan.page)).sw.name === 'Tide Pictures', 15000);
  s = await look(dan.page);
  ok('…and the switch carries the team’s name once the device has it', s.sw.name === 'Tide Pictures', s.sw);
  await sleep(900);
  ok('…no set-up walkthrough starts over a team', !(await look(dan.page)).tour);
  r = await dan.page.evaluate(() => ({ me: window.vdexTeam.me, can: ['bookings', 'crew', 'gear', 'money', 'edit', 'admin'].map(w => w + ':' + window.vdexTeam.can(w)).join() }));
  ok('…window.vdexTeam says who they are and what they may see', r.me.role === 'member' && r.me.pages.join() === 'bookings,crew' && r.can === 'bookings:true,crew:true,gear:false,money:false,edit:true,admin:false', r);
  await tryFor(async () => /notice/.test((await look(admin.page)).sw.label), 10000);
  s = await look(admin.page);
  ok('the admin’s switch carries a dot and says there is a notice to read (the new device)', s.sw.dot && /1 notice to read on the Team page|notices to read on the Team page/.test(s.sw.label), s.sw);

  // --- the same member's second device ---
  const dan2 = await newDevice(browser, { at: 'index.html#team=join' });
  await sheetIs(dan2.page, 'Join a team');
  await signIn(org, dan2, 'dan@example.com');
  await dan2.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(dan2.page);
  s = await look(dan2.page);
  ok('a second device of the same member signs in with the same address, needs no new invitation, and is let in by a device of the team that is open', !!s.sw && s.tabs.join() === 'Bookings,Crew,Team,Field,Settings' && await hasBooking(dan2, 'b1') === true, s);
  r = await admin.page.evaluate(() => window.vdexTeam.member(window.vdexTeam.members().find(m => m.email === 'dan@example.com').mid).devices.length);
  ok('…the team’s directory shows the member with two devices', r === 2, r);
  await dan2.ctx.close();

  // --- an address already in a team can only add a device to it ---
  const dan3 = await newDevice(browser, { at: 'index.html#team=start' });
  await sheetIs(dan3.page, 'Start a team');
  await signIn(org, dan3, 'dan@example.com');
  await sheetIs(dan3.page, 'This address is already in a team');
  s = await look(dan3.page);
  ok('an address that is in a team cannot start another: the screen says so and offers to add this device to the team it is in', /An address can be in one team\. You can add this device to the team it is in\./.test(s.text) && s.buttons.join() === 'Add this device,Close', s);
  await dan3.ctx.close();

  // --- by a join link: its secret leaves the address bar at once, even behind the lock ---
  const made = await invite(admin, 'fay@example.com', { name: 'Fay', link: true, mail: false });
  const frag = made.link.slice(made.link.indexOf('#'));
  ok('a join link is the published address with the secret in its fragment only', /^https:\/\/vdex\.crowmade\.app\/index\.html#team=[A-Za-z0-9_-]{70,}$/.test(made.link), made.link);
  const fay = await newDevice(browser);
  await fay.page.evaluate(async p => { await (await import('./js/lock.js')).setPin(p); }, PIN);
  const mark = fay.requests.length;
  await openPage(fay, { at: 'index.html' + frag, wait: '.lock' });
  r = await fay.page.evaluate(() => ({ href: location.href, n: history.length, org: !!window.vdexTeam, state: JSON.stringify(history.state) }));
  ok('opened on a locked Vdex, the link’s secret is out of the address bar and the history while the lock screen is still up', !/#|team=/.test(r.href) && !fay.requests.slice(mark).some(q => /\/org\//.test(q)), [r, fay.requests.slice(mark).filter(q => /\/org\//.test(q))]);
  ok('…and nothing kept it: not localStorage, not sessionStorage', await fay.page.evaluate(f => !JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes(f.slice(7, 40)), frag));
  await unlock(fay.page);
  await sheetIs(fay.page, 'Join a team');
  s = await look(fay.page);
  ok('after the unlock the link’s Join screen opens, and asks for the address the link was sent to', /Type the email address this link was sent to\./.test(s.text), s.text);
  await signIn(org, fay, 'fay@example.com');
  await fay.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(fay.page);
  s = await look(fay.page);
  ok('with the link the device is in at once, with the pages the invitation gave', !!s.sw && s.tabs.join() === 'Bookings,Crew,Equipment,Venues,Team,Field,Settings' && await hasBooking(fay, 'b1') === true, s);
  // the link works once
  const again = await newDevice(browser, { at: 'index.html' + frag });
  await sheetIs(again.page, 'Join a team');
  await signIn(org, again, 'fay@example.com');
  await tryFor(async () => (await look(again.page)).said, 15000);
  s = await look(again.page);
  ok('a link that has been used says so, and what to do', s.said === 'This link has been used or cancelled. A link works once. Ask your admin for a new one.', s);
  await again.ctx.close();
  // a link that is no link
  const junk = await newDevice(browser, { at: 'index.html#team=not-a-link' });
  await tryFor(async () => /not a Vdex team link/.test((await look(junk.page)).toast), 8000);
  s = await look(junk.page);
  ok('a team link that is none says so and opens nothing', /That is not a Vdex team link\. Ask whoever sent it for a new one\./.test(s.toast) && !s.sheet && await junk.page.evaluate(() => !/#/.test(location.href)), s);
  // a link put in the address of a page that is already open
  await junk.page.evaluate(() => { location.hash = '#team=join'; });
  await sheetIs(junk.page, 'Join a team');
  ok('a team link put in the address of an open page opens its screen too, and leaves the address bar', await junk.page.evaluate(() => !/#/.test(location.href)));

  // --- no invitation, more than one, and the day's codes running out ---
  const none = async r0 => { const res = await r0.fetch(), b = await res.json(); b.invitations = []; delete b.in; await r0.fulfill({ response: res, json: b }); };
  await invite(admin, 'gus@example.com', { name: 'Gus' });
  await junk.ctx.route('**/org/auth/verify', none);
  await signIn(org, junk, 'gus@example.com');
  await sheetIs(junk.page, 'No invitation found');
  s = await look(junk.page);
  ok('a right code for an address with nothing waiting: "No invitation was found for this address…", with a way to try another address', /No invitation was found for this address\. Ask your admin to check the address they typed\./.test(s.text) && s.buttons.join() === 'Use another address,Close', s);
  await junk.ctx.unroute('**/org/auth/verify', none);
  await tap(junk.page, 'Use another address'); await sheetIs(junk.page, 'Join a team');
  await junk.page.fill('#org-email', 'gus@example.com'); await junk.page.check('#org-agree'); await tap(junk.page, 'Email me a code');
  await sheetIs(junk.page, 'Check your email');
  for (let i = 0; i < 4 && (await look(junk.page)).buttons.includes('Send a new code'); i++) { await tap(junk.page, 'Send a new code'); await sleep(500); }
  s = await look(junk.page);
  ok('when the day’s codes for an address run out the screen says what happened and when to try again, and stops offering a new code', /That was the last code for today\. A code can take a few minutes: check your spam folder\. You can ask again tomorrow\./.test(s.text) && !s.buttons.includes('Send a new code'), s);
  await junk.ctx.close();
  const other = await adminDevice(browser, org, 'hal@example.com', 'Second Unit');
  await invite(admin, 'ivy@example.com'); await invite(other, 'ivy@example.com');
  const ivy = await newDevice(browser, { at: 'index.html#team=join' });
  await sheetIs(ivy.page, 'Join a team');
  await signIn(org, ivy, 'ivy@example.com');
  await sheetIs(ivy.page, 'You are invited to more than one team');
  s = await look(ivy.page); r = await ivy.page.evaluate(() => [...document.querySelectorAll('.sheet [role=radiogroup] input[type=radio]')].map(i => i.checked));
  ok('an address with two invitations is given the choice, one ticked, and told to ask which is theirs', r.join() === 'true,false' && /This address has more than one invitation, and an address can be in one team\./.test(s.text), [s, r]);
  await tap(ivy.page, 'Join');
  await ivy.page.waitForSelector('#orgSwitch', { timeout: 40000 });
  ok('…and joins the one chosen', !!(await look(ivy.page)).sw);
  await ivy.ctx.close(); await other.ctx.close();

  // --- the admin's own second device, and the recovery key ---
  const cora2 = await newDevice(browser, { at: 'index.html#team=join' });
  await sheetIs(cora2.page, 'Join a team');
  await signIn(org, cora2, 'cora@example.com');
  await sheetIs(cora2.page, 'Approve this device');
  s = await look(cora2.page); r = await cora2.page.evaluate(() => { const c = document.querySelector('.sheet .org-code'); return c ? { text: c.innerText.replace(/\s+/g, ' ').trim(), label: c.getAttribute('aria-label') } : null; });
  ok('the admin’s own second device is never let in by itself: it says where to approve it, and shows its safety code', /Open Vdex on a device where you are already in the team, and approve this one there \(Team → Devices\)\./.test(s.text) && !!r && /^(\d{5} ){4}\d{5}$/.test(r.text) && s.buttons.join() === 'I have the recovery key,Cancel my request,Close', [s, r]);
  ok('…the code is read out digit by digit', !!r && /^Safety code: (\d ){5}, /.test(r.label), r);
  await sleep(4000);
  ok('…and it stays out, though the team’s devices are open', !(await look(cora2.page)).sw);
  await tap(cora2.page, 'I have the recovery key'); await sheetIs(cora2.page, 'Your recovery key');
  const bad = admin.secret.replace(/.$/, admin.secret.endsWith('A') ? 'B' : 'A');
  await cora2.page.fill('#org-recover', bad); await tap(cora2.page, 'Use the recovery key');
  await tryFor(async () => (await look(cora2.page)).said, 15000);
  s = await look(cora2.page);
  ok('a wrong recovery key opens nothing, and says so', s.said === 'That is not this team’s recovery key. Check what you wrote down and type it again.' && !s.sw && s.space === null, s);
  await cora2.page.fill('#org-recover', admin.secret.toLowerCase()); await tap(cora2.page, 'Use the recovery key');
  await sheetIs(cora2.page, 'The old key is used up', 40000);
  s = await look(cora2.page);
  ok('the right one lets the device in as the admin, and a new key must be made at once: the screen says why', !!s.sw && /The recovery key you typed works once, so Vdex has made a new one\. Until you have written it down and typed it back, your team cannot save anything\./.test(s.text), s);
  await tap(cora2.page, 'Show the new key'); await sheetIs(cora2.page, 'Your recovery key');
  const fresh = await cora2.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(cora2.page, 'I have written it down'); await sheetIs(cora2.page, 'Type the recovery key back');
  await cora2.page.fill('#org-key-back', fresh); await tap(cora2.page, 'Check it');
  await noSheet(cora2.page, 30000);
  r = await cora2.page.evaluate(() => ({ role: window.vdexTeam.me.role, used: window.vdexTeam.team.state.recovery.used, devs: window.vdexTeam.members()[0].devices.length }));
  ok('the new key, typed back, is set: this is the admin’s one device now, and the team has all its data', fresh !== admin.secret && r.role === 'admin' && !r.used && r.devs === 1 && await hasBooking(cora2, 'b1') === true, [r, fresh === admin.secret]);
  await addBooking(cora2, 'b2', 'TEAM-ONLY after the recovery'); await settle(cora2.page);
  ok('…the team saves again, and a member’s device gets what the recovered admin writes', await hasBooking(dan, 'b2') === true);
  // the admin's old device is out, and is told; its copy stays until the tap
  await admin.page.evaluate(() => window.vdexTeam.team._.sync.pull('test').catch(() => {}));
  await sheetIs(admin.page, 'You are no longer in Tide Pictures', 30000);
  s = await look(admin.page);
  ok('the admin’s old device is told it is out, that nothing was deleted, and how to remove the copy', /Nothing was deleted here: the team’s copy stays on this device, as it was, until you remove it\./.test(s.text) && s.buttons.includes('Remove Tide Pictures from this device'), s);
  r = await admin.page.evaluate(async () => ({ space: localStorage.getItem('logi-space'), there: await (await import('./js/org/idb.js')).exists(), b1: (await import('./js/store.js')).db.bookings.some(b => b.id === 'b1') }));
  ok('…its copy is still there, readable, until the person’s own tap', !!r.space && r.there === true && r.b1 === true, r);
  await tap(admin.page, 'Remove Tide Pictures from this device'); await sheetIs(admin.page, 'Remove Tide Pictures from this device?');
  s = await look(admin.page);
  ok('Remove asks once more, and says what goes and what is not touched', /The team’s bookings and chats leave this device\. Your own Vdex is not touched\./.test(s.text) && s.buttons.join() === 'Remove it,Keep it', s);
  await tap(admin.page, 'Remove it');
  await admin.page.waitForFunction(() => !document.getElementById('orgSwitch'), null, { timeout: 15000 });
  await sleep(300);
  r = await admin.page.evaluate(async () => ({ space: localStorage.getItem('logi-space'), tab: localStorage.getItem('logi-team-tab'), there: await (await import('./js/org/idb.js')).exists(), mark: await caches.has('logi-org'), team: window.vdexTeam, rows: document.querySelectorAll('.org-row').length, hook: window.logiHook }));
  s = await look(admin.page);
  ok('…then the copy is gone: the cache, the marks, the switch, the menu’s rows; the person’s own Vdex shows', r.space === null && r.tab === null && r.there === false && r.mark === false && r.team === null && r.rows === 0 && r.hook === null && s.tabs.includes('Me') && !s.tabs.includes('Team'), [r, s.tabs]);
  for (const d of [admin, dan, fay, cora2]) ok('no script error (' + (d.email || 'a device') + ')', real(d).length === 0, real(d));
  await admin.ctx.close(); await fay.ctx.close();
  return { admin: cora2, member: dan };
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: LIMITS });
  try {
    if (want('a')) await questionGroup(browser, org);
    if (want('b')) { const d = await startGroup(browser, org); await d.ctx.close(); }
    if (want('c')) { const c = await joinGroup(browser, org); await c.admin.ctx.close(); await c.member.ctx.close(); }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
