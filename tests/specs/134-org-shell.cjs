// Vdex for Organisations, the shell (docs/organisations-design.md §5.6, §5.8, §11, §15, §19, §20.2: track U1).
// Real pages (browser contexts, each a device with its own storage and internet address) against the real
// organisation Worker in workerd (tests/org-harness.cjs) and the real device modules. What a person does, they do
// here: the first-use question, starting a team with its recovery key, joining by the invitation email's own steps,
// by a link and as a second device, the switch between "My Vdex" and the team, Settings → Account, and leaving.
// The Team page, the chat and the archive are other tracks': the spec proves the places kept for them (they say so
// while their module is missing, and are filled by a stand-in module written into the test's copy of the app).
// ORG134=<letters> runs some groups only (a: the question, b: starting, c: joining and recovery, d: the switch,
// e: Account and leaving, f: what other parts fill, and a device out of its team, g: small screens and the store apps,
// h: what waits on the server, and what the person does meanwhile, i: the team's closed line, its last week, and
// signing in again).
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
// blockSw: no service worker, so that a test may hold back one of the app's own files at a start.
async function newDevice(browser, { width = 420, height = 860, tour = true, init = null, at = '', setup = null, wait = '#rolodex .drum-btn', touch = false, blockSw = false } = {}) {
  const ip = '10.78.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: { 'X-Test-IP': ip }, hasTouch: touch, serviceWorkers: blockSw ? 'block' : 'allow' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  if (tour) await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('../helpers.cjs').teamGroupsOpen());
  await ctx.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  if (init) await ctx.addInitScript(init);
  if (setup) await setup(ctx);
  const d = { ctx, ip, errors: [], requests: [], said: [], posts: [] };
  ctx.on('request', q => { const u = new URL(q.url()); d.requests.push(q.method() + ' ' + u.pathname + u.search); if (/^\/org\/(auth\/verify|teams\/check)$/.test(u.pathname)) d.posts.push(q.postData() || ''); });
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
  await tap(page, /^(Email me a code|Continue)$/);
  await sheetIs(page, 'Check your email');
  const code = await org.codeFor(email, { after });
  await page.fill('#org-code', code || '');
  await tap(page, 'Continue');
  return code;
}
// Every address here shares one trial name (@example.com), and the server gives a trial name one trial: each team
// started here is a company's first, so the name's trial is let go before each start, as the owner's `allow-start`
// does (a team with no trial starts read-only, and refuses the writes these cases make).
const freshTrial = (org, email) => org.trialClear(email);
// Starts a team through the screens, from the Start a team sign-in step. → the recovery key it was shown.
async function startTeam(org, d, email, name) {
  const page = d.page;
  await freshTrial(org, email);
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
  ok('…with the personal sections, and nothing of a team on the page but Account being on offer', s.tabs.join() === 'Bookings,Budget,Contacts,Equipment,Field,Insurance,Me,Settings,TC Notes,Venues' && await d.page.evaluate(() => !!window.vdexOrg && !window.vdexTeam && !document.querySelector('#orgSwitch, .org-row')), s.tabs);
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
  await freshTrial(org, 'ada.b@example.com');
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
  await freshTrial(org, 'ada.b@example.com');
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
  ok('…the drum holds the team’s sections, with Team in place of Me, in alphabetical order of their names as on the personal drum', s.tabs.join() === 'Bookings,Budget,Contacts,Equipment,Field,Insurance,Settings,TC Notes,Team,Venues' && s.tabs.join() === [...s.tabs].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })).join(), s.tabs);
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
  await freshTrial(org, 'eve.c@example.com');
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
  await tryFor(async () => (await look(e.page)).tabs.includes('Team'), 8000);
  s = await look(e.page);
  ok('…and once it can be, the start is finished without being asked for: with nothing open over the app the team is shown, and a line says it is ready', !!s.sw && s.sw.name === 'Night Shift' && s.tabs.includes('Team') && /Night Shift is ready\./.test(s.toast) && !/Use the switch/.test(s.toast), s);
  await e.page.evaluate(() => window.vdexTeam.show('team'));
  await tryFor(async () => (await look(e.page)).tabs.includes('Team'), 5000);
  s = await look(e.page);
  ok('…the switch shows it', s.sw.name === 'Night Shift' && s.tabs.includes('Team'), s);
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
  await dan.page.fill('#org-email', 'dan@example.com'); await dan.page.check('#org-agree'); await tap(dan.page, 'Continue');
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
  ok('…its drum holds the pages this member was given, with Team, Field and Settings: no Equipment, Venues, Insurance or TC Notes', s.tabs.join() === 'Bookings,Contacts,Field,Settings,Team', s.tabs);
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
  ok('a second device of the same member signs in with the same address, needs no new invitation, and is let in by a device of the team that is open', !!s.sw && s.tabs.join() === 'Bookings,Contacts,Field,Settings,Team' && await hasBooking(dan2, 'b1') === true, s);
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
  const fay = await newDevice(browser, { init: () => { window.__h0 = history.length; } });
  await fay.page.evaluate(async p => { await (await import('./js/lock.js')).setPin(p); }, PIN);
  // (the page the PIN was set on goes first: its own first start may still be fetching the team's part of Vdex, as a
  // first start where teams are on does once the licence has answered, and that is no request of the locked page's)
  await fay.page.close(); fay.page = null;
  const mark = fay.requests.length;
  await openPage(fay, { at: 'index.html' + frag, wait: '.lock' });
  r = await fay.page.evaluate(() => ({ href: location.href, n: history.length, h0: window.__h0, org: !!window.vdexTeam, state: JSON.stringify(history.state) }));
  ok('opened on a locked Vdex, the link’s secret is out of the address bar and the history while the lock screen is still up (its entry replaced, none added)', !/#|team=/.test(r.href) && r.n === r.h0 && r.state === 'null' && !fay.requests.slice(mark).some(q => /\/org\//.test(q)), [r, fay.requests.slice(mark).filter(q => /\/org\//.test(q))]);
  ok('…and nothing kept it: not localStorage, not sessionStorage', await fay.page.evaluate(f => !JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes(f.slice(7, 40)), frag));
  await unlock(fay.page);
  await sheetIs(fay.page, 'Join a team');
  s = await look(fay.page);
  ok('after the unlock the link’s Join screen opens, and asks for the address the link was sent to', /Type the email address this link was sent to\./.test(s.text), s.text);
  await signIn(org, fay, 'fay@example.com');
  await fay.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(fay.page);
  s = await look(fay.page);
  ok('with the link the device is in at once, with the pages the invitation gave', !!s.sw && s.tabs.join() === 'Bookings,Contacts,Equipment,Field,Settings,Team,Venues' && await hasBooking(fay, 'b1') === true, s);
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
  ok('a right code for an address with nothing waiting: "No invitation was found for this address…", with a way to try another address', /No invitation was found for this address\. They may not have invited you yet\. Ask your admin to check the address they typed\./.test(s.text) && s.buttons.join() === 'Use another address,Close', s);
  await junk.ctx.unroute('**/org/auth/verify', none);
  await tap(junk.page, 'Use another address'); await sheetIs(junk.page, 'Join a team');
  await junk.page.fill('#org-email', 'gus@example.com'); await junk.page.check('#org-agree'); await tap(junk.page, 'Continue');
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
  // (The device still asks to be let in. The answer to that comes only once the key has let it in: it is no longer waited for.)
  let asking = 0, letGo; const held = new Promise(res => { letGo = res; }), isAsk = u => u.pathname === '/org/join';
  await cora2.page.route(isAsk, async route => { if (route.request().method() !== 'GET') return route.continue(); asking++; await held; return route.continue().catch(() => {}); });
  await tryFor(async () => asking > 0, 70000);
  await cora2.page.fill('#org-recover', admin.secret.toLowerCase()); await tap(cora2.page, 'Use the recovery key');
  await sheetIs(cora2.page, 'The old key is used up', 40000);
  letGo(); await sleep(2500); s = await look(cora2.page); await cora2.page.unroute(isAsk);
  ok('an answer to the request to be let in that comes after the key let the device in changes nothing: the new key is still asked for', asking > 0 && /The recovery key you typed works once/.test(s.text), [asking, s]);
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
  // --- a team nobody has open: the request waits, and is let in when a device of the team next opens ---
  const pull = x => x.page.evaluate(() => window.vdexTeam.team._.sync.pull('test').catch(() => {}));
  await invite(cora2, 'jon@example.com', { name: 'Jon' }); await settle(cora2.page);
  await cora2.page.close(); await dan.page.close(); await fay.page.close(); await admin.page.close();
  const jon = await newDevice(browser, { at: 'index.html#team=join' });
  await sheetIs(jon.page, 'Join a team'); await signIn(org, jon, 'jon@example.com'); await sheetIs(jon.page, 'You are invited'); await tap(jon.page, 'Join');
  await sheetIs(jon.page, 'Waiting to be let in', 20000);
  s = await look(jon.page);
  ok('with no device of the team open, the request waits and the screen says what for', /Waiting for someone in your team to open Vdex\. You can close this: you will be let in the next time one of them does\./.test(s.text) && s.buttons.join() === 'Cancel my request,Close' && !s.sw, s);
  await openPage(dan); await dan.page.waitForSelector('#orgSwitch', { timeout: 20000 });
  await jon.page.waitForSelector('#orgSwitch', { timeout: 45000 }); await noSheet(jon.page);
  s = await look(jon.page);
  ok('…a member opens Vdex: their device lets the new one in, and with the screen still open the team shows at once', /You are in .* now\./.test(s.toast) && !/Use the switch/.test(s.toast) && /"show":"team"/.test(s.space || ''), s);
  await jon.ctx.close();

  // --- strict mode: the admin lets each device in by their own tap ---
  await openPage(cora2); await cora2.page.waitForSelector('#orgSwitch', { timeout: 20000 });
  await cora2.page.evaluate(() => window.vdexTeam.team.admin.settings({ admit: 'strict' })); await settle(cora2.page); await pull(dan);
  const strict = async email => { await invite(cora2, email); const x = await newDevice(browser, { at: 'index.html#team=join' }); await sheetIs(x.page, 'Join a team'); await signIn(org, x, email); await sheetIs(x.page, 'You are invited'); await tap(x.page, 'Join'); await sheetIs(x.page, 'Waiting for your admin', 20000); return x; };
  const asked = async x => { const code = (await x.page.evaluate(() => document.querySelector('.sheet .org-code').innerText)).replace(/\D/g, ''); const n = await tryFor(async () => { await pull(cora2); return cora2.page.evaluate(() => window.vdexTeam.team.notices().filter(y => y.kind === 'join' && !y.seen).map(y => ({ did: y.did, safety: String(y.safety).replace(/\D/g, '') }))); }, 15000); return { code, n: (n || []).find(y => y.safety === code) }; };
  const kay = await strict('kay@example.com');
  s = await look(kay.page); r = await asked(kay);
  ok('in a team whose admin lets each device in, a new device waits for the admin and shows the safety code to read to them', /Waiting for your admin\. They let each new device in themselves\. You can close this: you will be let in when they do\./.test(s.text) && /Your admin will ask you to read them this safety code:/.test(s.text) && /^\d{25}$/.test(r.code) && s.buttons.join() === 'Cancel my request,Close', [s, r]);
  ok('…the admin’s device is told, with the same safety code', !!r.n, r);
  await sleep(3500);
  ok('…and no device lets it in by itself', !(await look(kay.page)).sw);
  await tap(kay.page, 'Close'); await noSheet(kay.page);
  await cora2.page.evaluate(async did => { const T = window.vdexTeam.team; await T.admin.admit(T.notices().find(y => y.kind === 'join' && y.did === did).req); }, r.n.did);
  await kay.page.waitForFunction(() => /^You are in .* now$/.test((document.querySelector('.sheet') || document.body).getAttribute('aria-label') || ''), null, { timeout: 45000 }).catch(() => {});
  s = await look(kay.page);
  ok('let in by the admin’s tap after the screen was closed: the team opens behind, the person’s own Vdex stays showing, and a dialog says so and offers the team', /^You are in .* now$/.test(s.sheet) && /You are looking at your own Vdex/.test(s.text) && s.sw.name === 'My Vdex' && s.tabs.includes('Me'), s);
  await kay.ctx.close();
  const lee = await strict('lee@example.com');
  r = await asked(lee);
  await cora2.page.evaluate(did => window.vdexTeam.team.admin.refuse(did), r.n.did);
  await sheetIs(lee.page, 'Not let in', 30000);
  s = await look(lee.page);
  ok('a device the admin refuses is told so', /This device was not let in to the team\. Ask your admin\./.test(s.text) && !s.sw, s);
  await lee.ctx.close();
  const max = await strict('max@example.com');
  await tap(max.page, 'Cancel my request'); await noSheet(max.page);
  s = await look(max.page); r = await max.page.evaluate(async () => ({ space: localStorage.getItem('logi-space'), waits: await (await import('./js/org/first-use.js')).pending() }));
  ok('"Cancel my request" takes the request back: nothing waits on the device', /Your request was cancelled\./.test(s.toast) && r.space === null && r.waits === '' && !s.sw, [s.toast, r]);
  await max.ctx.close();
  for (const d of [dan, cora2]) ok('no script error (' + (d.email || 'a device') + ')', real(d).length === 0, real(d));
  await admin.ctx.close(); await fay.ctx.close();
  return { admin: cora2, member: dan };
}

/* ============================== d: the switch between "My Vdex" and the team ============================== */
// (an admin holds Money, so the team's drum has its Budget section, §15.17)
const MINE = 'Bookings,Budget,Contacts,Equipment,Field,Insurance,Me,Settings,TC Notes,Venues', ALL = 'Bookings,Budget,Contacts,Equipment,Field,Insurance,Settings,TC Notes,Team,Venues';
const where = d => d.page.evaluate(async () => { const s = await import('./js/store.js'), T = window.vdexTeam; return { ids: s.db.bookings.map(b => b.id).sort().join(), shown: s.spaceShown(), mine: s.personalDb().bookings.map(b => b.id).sort().join(), team: T ? T.team.db.bookings.map(b => b.id).sort().join() : null, focus: document.activeElement && document.activeElement.id, live: document.getElementById('sr-live') ? document.getElementById('sr-live').textContent : '', tab: localStorage.getItem('logi-tab'), teamTab: localStorage.getItem('logi-team-tab'), app: document.getElementById('app').innerText }; });
const showSpace = (d, to) => d.page.evaluate(t => window.vdexTeam.show(t), to);
const say = (d, room, text) => d.page.evaluate(async ([r, t]) => { const o = await import('./js/org/outbox.js'), T = window.vdexTeam; await o.message(T.team, { room: r === 'b1' ? T.roomOf({ id: 'b1' }) : r, text: t }); }, [room, text]);
const badges = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#rolodex .tab')].filter(t => t.querySelector('.tab-badge')).map(t => [t.querySelector('.tab-name').textContent, t.querySelector('.tab-badge').textContent + '|' + t.getAttribute('aria-label')])));
async function switchGroup(browser, org) {
  const d = await adminDevice(browser, org, 'ed@example.com', 'Reel North'), page = d.page;
  await addBooking(d, 'b1', 'TEAM-ONLY reel'); await settle(page);
  let s = await look(page);
  let r = await page.evaluate(() => { const sw = document.getElementById('orgSwitch'); return { next: sw.nextElementSibling && sw.nextElementSibling.id, pop: sw.getAttribute('aria-haspopup'), open: sw.getAttribute('aria-expanded'), tag: sw.tagName, top: !!sw.closest('header.top'), rows: [...document.querySelectorAll('#menu .menu-list > *')].slice(0, 2).map(x => x.id).join() }; });
  ok('in a team the top bar has the switch: a button before the search, named for what is showing and what it does', r.next === 'topSearch' && r.pop === 'menu' && r.open === 'false' && r.tag === 'BUTTON' && r.top && s.sw.label === 'Showing Reel North. Switch between My Vdex and Reel North' && s.sw.name === 'Reel North' && s.sw.chip === 'R' && !s.sw.dot, [r, s.sw]);
  ok('…the team’s drum has the team’s sections: Team is there, Me is not', s.tabs.join() === ALL, s.tabs);

  // --- the menu under the switch, by tap and by keyboard ---
  await page.click('#orgSwitch'); await page.waitForSelector('.org-menu');
  const menu = () => page.evaluate(() => { const m = document.querySelector('.org-menu'), clean = el => el.textContent.replace(/[●○]/g, '').trim(); if (!m) return { none: true, focus: document.activeElement && document.activeElement.id, open: document.getElementById('orgSwitch').getAttribute('aria-expanded') }; const box = m.getBoundingClientRect(); return { role: m.getAttribute('role'), items: [...m.querySelectorAll('[role=menuitemradio]')].map(i => clean(i) + ':' + i.getAttribute('aria-checked')).join(), focus: clean(document.activeElement), open: document.getElementById('orgSwitch').getAttribute('aria-expanded'), inside: box.left >= 0 && box.right <= innerWidth && box.top > document.getElementById('orgSwitch').getBoundingClientRect().bottom - 1 }; });
  r = await menu();
  ok('a tap opens a menu of the two under it, the one showing ticked and focused', r.role === 'menu' && r.items === 'My Vdex:false,Reel North:true' && r.focus === 'Reel North' && r.open === 'true' && r.inside, r);
  await page.keyboard.press('ArrowRight');
  r = await menu(); s = await look(page);
  ok('the arrow keys move within the menu and do not turn the drum behind it', r.focus === 'My Vdex' && s.page === 'bookings', [r, s.page]);
  await page.keyboard.press('End'); r = await menu();
  await page.keyboard.press('Escape');
  const shut = await menu();
  ok('End goes to the last item; Escape closes the menu and gives the focus back to the switch', r.focus === 'Reel North' && shut.none && shut.focus === 'orgSwitch' && shut.open === 'false', [r, shut]);
  await page.click('#orgSwitch'); await page.waitForSelector('.org-menu');
  await page.mouse.click(200, 600);
  ok('a tap anywhere else closes it, and nothing was switched', (await menu()).none && (await where(d)).shown !== null);
  await page.focus('#orgSwitch'); await page.keyboard.press('Enter'); await page.waitForSelector('.org-menu');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#orgSwitch .org-switch-name').textContent === 'My Vdex');
  s = await look(page); r = await where(d);
  ok('by keyboard alone: Enter on "My Vdex" shows the person’s own Vdex, its ten sections, and none of the team’s bookings', s.tabs.join() === MINE && r.shown === null && r.ids === '' && r.team === 'b1' && /"show":"personal"/.test(s.space), [s.tabs, r, s.space]);
  ok('…it is said aloud ("Now showing My Vdex"), and the focus is on the switch', await tryFor(async () => (await where(d)).live === 'Now showing My Vdex', 3000) === true && r.focus === 'orgSwitch' && s.sw.label === 'Showing My Vdex. Switch between My Vdex and Reel North' && s.sw.chip === 'M', [r.focus, s.sw, (await where(d)).live]);

  // --- each space draws its own data ---
  await addBooking(d, 'p1', 'MINE-ONLY wedding');
  r = await page.evaluate(async () => { window.logiGo('bookings'); const b = await import('./js/pages/bookings.js'); const no = b.openBooking('b1'), yes = b.openBooking('p1'); await new Promise(x => setTimeout(x, 300)); return { no, yes, app: document.getElementById('app').innerText }; });
  ok('in My Vdex the page is the person’s own: their booking opens, the team’s does not exist there', r.yes === true && r.no === false && /MINE-ONLY wedding/.test(r.app) && !/TEAM-ONLY/.test(r.app), r);
  // …and back through the menu behind the hamburger
  await page.evaluate(() => window.logiMenu.open());
  await page.waitForFunction(() => { const x = document.getElementById('org-row-team'); return x && x.offsetParent; });
  r = await page.evaluate(() => ['personal', 'team'].map(w => { const x = document.getElementById('org-row-' + w); return x.querySelector('.menu-name').textContent + '/' + x.querySelector('.menu-sub').textContent + '/' + x.getAttribute('aria-current'); }).join(' · '));
  ok('the menu behind the hamburger has the same two as its first rows, and says which is showing', r === 'My Vdex/Showing now/true · Reel North/Your team/false', r);
  await page.click('#org-row-team');
  await page.waitForFunction(() => document.querySelector('#orgSwitch .org-switch-name').textContent === 'Reel North');
  r = await page.evaluate(async () => { const b = await import('./js/pages/bookings.js'); window.logiGo('bookings'); const no = b.openBooking('p1'), yes = b.openBooking('b1'); await new Promise(x => setTimeout(x, 300)); return { no, yes, app: document.getElementById('app').innerText, menu: window.logiMenu.isOpen() }; });
  s = await look(page);
  ok('its Reel North row closes the menu and shows the team: the team’s booking opens, the person’s own is not there', r.yes === true && r.no === false && /TEAM-ONLY reel/.test(r.app) && !/MINE-ONLY/.test(r.app) && !r.menu && s.tabs.join() === ALL && /"show":"team"/.test(s.space), [r, s.tabs]);
  r = await where(d);
  ok('…and neither space’s booking went into the other', r.ids === 'b1' && r.mine === 'p1' && r.team === 'b1', r);

  // --- the order of a switch: what was typed a moment ago is saved where it was typed ---
  r = await page.evaluate(async date => {
    const st = await import('./js/store.js'), box = document.createElement('input'); box.id = 'late-box';
    box.onblur = () => setTimeout(() => st.upsert('bookings', { id: 'late', title: 'TEAM-ONLY typed a moment before the switch', date, status: 'Enquiry', crew: [], gear: [], kits: [] }), 0);
    document.getElementById('app').append(box); box.focus();
    const went = await window.vdexTeam.show('personal');
    return { went, shown: st.spaceShown(), mine: st.personalDb().bookings.some(b => b.id === 'late'), team: window.vdexTeam.team.db.bookings.some(b => b.id === 'late') };
  }, today(4));
  ok('a box that saves a moment after it is left (as a call time does) saves into the team it was typed in, not into the space switched to', r.went === true && r.shown === null && r.team === true && r.mine === false, r);
  await showSpace(d, 'team');
  await page.evaluate(async () => { window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('b1', { view: 'callsheet' }); });
  await page.locator('#app button', { hasText: 'Edit sheet' }).click();
  await page.locator('#app textarea').first().fill('TEAM-ONLY meet at the harbour gate');
  r = await page.evaluate(async () => { const went = await window.vdexTeam.show('personal'), st = await import('./js/store.js'), b = window.vdexTeam.team.db.bookings.find(x => x.id === 'b1'); return { went, sheet: JSON.stringify(b.callSheet || null), mine: JSON.stringify(st.personalDb()).includes('harbour gate') }; });
  ok('a call sheet that was being edited is saved to its booking in the team before the switch', r.went === true && /harbour gate/.test(r.sheet) && /"version":1/.test(r.sheet) && !r.mine, r);

  // --- a form that is still open ---
  await showSpace(d, 'team');
  await page.evaluate(async () => { const u = await import('./js/util.js'); u.sheet('New kit list', u.h('div', null, u.h('label', { for: 'typed-box' }, 'Name'), u.h('input', { id: 'typed-box', type: 'text' }))); document.getElementById('typed-box').value = 'half typed'; });
  let going = showSpace(d, 'personal');
  await sheetIs(page, 'A form is still open');
  s = await look(page);
  ok('with a form open, the switch asks first and says what would be lost', /Switching to My Vdex closes “New kit list”, and anything typed in it that is not saved would be lost\./.test(s.text) && s.buttons.join() === 'Back to the form,Discard', s);
  await tap(page, 'Back to the form');
  r = [await going, await where(d), await page.evaluate(() => document.getElementById('typed-box') && document.getElementById('typed-box').value)]; s = await look(page);
  ok('"Back to the form" switches nothing: the team still shows, the form is as it was, and the focus is in it', r[0] === false && r[1].shown !== null && r[2] === 'half typed' && r[1].focus === 'typed-box' && s.sheet === 'New kit list', [r[0], r[1].shown, r[2], r[1].focus, s.sheet]);
  going = showSpace(d, 'personal');
  await sheetIs(page, 'A form is still open'); await tap(page, 'Discard');
  r = [await going, await where(d)]; s = await look(page);
  ok('"Discard" closes the form and switches', r[0] === true && r[1].shown === null && !s.sheet && s.tabs.join() === MINE, [r[0], r[1].shown, s.sheet]);
  await page.evaluate(async () => { const u = await import('./js/util.js'); u.sheet('Only words', u.h('p', null, 'Nothing to type here.')); });
  r = await showSpace(d, 'team'); s = await look(page);
  ok('a sheet with nothing typed in it is closed without a question', r === true && !s.sheet && s.tabs.join() === ALL, [r, s.sheet]);

  // --- the walkthrough ---
  await showSpace(d, 'personal');
  r = await page.evaluate(async () => { (await import('./js/tour.js')).startTour(); await new Promise(x => setTimeout(x, 400)); const went = await window.vdexTeam.show('team'); return { went, tour: !!document.querySelector('.tour'), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'), shown: (await import('./js/store.js')).spaceShown() }; });
  ok('during the set-up walkthrough the switch is refused, and says how to get on', r.went === false && r.tour && r.shown === null && /Finish or close the walkthrough first, then switch\./.test(r.toast), r);
  await page.locator('.tour-actions button', { hasText: 'Skip' }).click();
  await page.waitForFunction(() => !document.querySelector('.tour'));

  // --- each space remembers its own section, across a reload, and a start in a team waits for no network ---
  await showSpace(d, 'team'); await page.evaluate(() => window.logiGo('crew'));
  r = await where(d);
  ok('the team’s section is remembered by its name, and the person’s own section is left alone', r.teamTab === 'crew' && (r.tab === 'bookings' || r.tab === '0' || r.tab === null), r);
  await showSpace(d, 'personal'); await page.evaluate(() => window.logiGo('venues'));
  r = await where(d);
  ok('…the person’s own by its name too (by its number before Budget came; its place on the drum changed again in 1.7.14)', r.tab === 'venues' && r.teamTab === 'crew', r);
  await openPage(d);
  await d.page.waitForSelector('#orgSwitch', { timeout: 20000 });
  s = await look(d.page);
  ok('after a reload Vdex opens on what was showing (My Vdex, on Venues), and the team is a tap away', s.sw.name === 'My Vdex' && s.page === 'venues' && s.tabs.join() === MINE, s);
  await showSpace(d, 'team');
  s = await look(d.page);
  ok('…and the team opens on the section it was left on', s.page === 'crew' && s.tabs.join() === ALL, s);
  const block = r0 => r0.abort(), server = u => u.pathname.startsWith('/org/');          // Vdex's server, not the app's own files under js/org/
  await d.ctx.route(server, block);
  await d.ctx.addInitScript(() => { window.__tabsSeen = new Set(); new MutationObserver(() => { for (const t of document.querySelectorAll('#rolodex .tab .tab-name')) window.__tabsSeen.add(t.textContent); }).observe(document, { subtree: true, childList: true }); });
  const t0 = Date.now();
  await openPage(d);
  await d.page.waitForSelector('#orgSwitch', { timeout: 20000 });
  const took = Date.now() - t0;
  s = await look(d.page); r = await where(d);
  ok('a start in a team, with Vdex’s server unreachable: the team opens from this device’s copy, on its section, and waits for no answer', s.sw.name === 'Reel North' && s.page === 'crew' && s.tabs.join() === ALL && r.ids === 'b1,late' && took < 6000, [s.sw, s.page, r.ids, took]);
  ok('…the drum is drawn once, as the team’s: the person’s own sections are never flashed first', await d.page.evaluate(() => window.__tabsSeen.has('Team') && !window.__tabsSeen.has('Me')), await d.page.evaluate(() => [...window.__tabsSeen]));
  await d.ctx.unroute(server, block);

  // --- a member: sections by their pages, a section that is not theirs, unread counts ---
  const flo = await memberDevice(browser, org, d, 'flo@example.com', { name: 'Flo', pages: ['bookings'] });
  await tryFor(async () => (await look(flo.page)).sw.name === 'Reel North', 15000);
  await hasBooking(flo, 'b1');
  r = await flo.page.evaluate(async () => { const at = window.logiPage(); window.logiGo('gear'); await new Promise(x => setTimeout(x, 300)); return { at, now: window.logiPage(), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|') }; });
  s = await look(flo.page);
  ok('a member with Bookings only has Bookings, Team, Field and Settings; asking for a section that is not theirs stays put and says why', s.tabs.join() === 'Bookings,Field,Settings,Team' && r.now === r.at && /Equipment isn't part of Reel North for you\./.test(r.toast), [s.tabs, r]);
  await flo.page.evaluate(async () => { window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('b1'); });
  await d.page.evaluate(async () => { const st = await import('./js/store.js'); st.upsert('bookings', { ...st.byId('bookings', 'b1'), title: 'TEAM-ONLY reel, retitled by the admin' }); }); await settle(d.page);
  r = await tryFor(() => flo.page.evaluate(() => /retitled by the admin/.test(document.getElementById('app').innerText)), 15000);
  ok('what a teammate changes is redrawn on the page a member has open, without a tap', r === true, await flo.page.evaluate(() => document.getElementById('app').innerText.slice(0, 300)));
  await tryFor(() => flo.page.evaluate(() => !!window.vdexTeam.roomOf({ id: 'b1' })), 10000);
  await say(flo, 'g', 'TEAM-ONLY hello all'); await say(flo, 'b1', 'TEAM-ONLY about the reel'); await say(flo, 'b1', 'TEAM-ONLY and one more');
  await tryFor(async () => (await d.page.evaluate(() => window.vdexTeam.unread().n)) === 3, 15000);
  r = await badges(d.page);
  ok('unread messages are counted on the team’s drum: all of them on Team, the bookings’ on Bookings, said in each tab’s name too', /^3\|Team, 3 unread, section 9 of 10$/.test(r.Team || '') && /^2\|Bookings, 2 unread, section 1 of 10$/.test(r.Bookings || '') && Object.keys(r).length === 2, r);
  r = await d.page.evaluate(async () => { const st = await import('./js/store.js'), b = st.byId('bookings', 'b1'), root = document.createElement('div'), row = document.createElement('div'), T = window.vdexTeam; window.logiHook('booking', root, b, () => {}); window.logiHook('booking-row', row, b); const btn = root.querySelector('.org-chat-btn'), n = row.querySelector('.org-row-n'); return { btn: btn && btn.getAttribute('aria-label') + '/' + btn.textContent, n: n && n.textContent + '/' + n.getAttribute('aria-label'), room: T.roomOf(b), one: T.unread(T.roomOf(b)), all: T.unread(), g: T.unread('g') }; });
  ok('a booking’s page gets its Chat button with the count, and its row in a list the count', r.btn === 'Chat, 2 unread/Chat2' && r.n === '2/2 unread' && /^b\.[A-Za-z0-9_-]+$/.test(r.room) && r.one.n === 2 && r.g.n === 1 && r.all.n === 3 && r.all.bookings === 2, r);
  await showSpace(d, 'personal');
  s = await look(d.page); r = await badges(d.page);
  const rowSub = await d.page.evaluate(() => document.querySelector('#org-row-team .menu-sub').textContent);
  const none = await d.page.evaluate(async () => { const root = document.createElement('div'); window.logiHook('booking', root, (await import('./js/store.js')).byId('bookings', 'p1'), () => {}); return root.childNodes.length; });
  ok('while My Vdex shows, the switch carries a dot and says how much is unread in the team; the drum has no counts and the person’s own bookings get no Chat button', s.sw.dot && /^Showing My Vdex\. Switch between My Vdex and Reel North\. Reel North has 3 unread messages\. \d notices? to read on the Team page$/.test(s.sw.label) && rowSub === 'Your team: 3 unread messages' && Object.keys(r).length === 0 && none === 0, [s.sw, rowSub, r, none]);
  await showSpace(d, 'team');
  ok('…and back in the team the counts are on the drum again', Object.keys(await badges(d.page)).length === 2);
  // A booking that leaves the lists (its last day 12 months back: due for archive) takes its chat's count with it, and
  // the admin's Team tab says that a booking waits to be archived (the real chat.js and archive.js, §9.4, §14.1, §14.2).
  await addBooking(d, 'b9', 'TEAM-ONLY the long-ago reel'); await settle(d.page);
  await hasBooking(flo, 'b9'); await tryFor(() => flo.page.evaluate(() => !!window.vdexTeam.roomOf({ id: 'b9' })), 10000);
  await flo.page.evaluate(async () => { const o = await import('./js/org/outbox.js'), T = window.vdexTeam; await o.message(T.team, { room: T.roomOf({ id: 'b9' }), text: 'TEAM-ONLY about the old reel' }); });
  await tryFor(async () => (await d.page.evaluate(() => window.vdexTeam.unread().n)) === 4, 15000);
  r = await badges(d.page);
  ok('(a message in a second booking’s chat is counted: 4 on Team, 3 on Bookings)', /^4\|Team, 4 unread, section 9 of 10$/.test(r.Team || '') && /^3\|Bookings, 3 unread, section 1 of 10$/.test(r.Bookings || ''), r);
  await d.page.evaluate(async x => { const st = await import('./js/store.js'); st.upsert('bookings', { ...st.byId('bookings', 'b9'), date: x, endDate: x }); }, today(-400)); await settle(d.page);
  r = await tryFor(async () => { const b = await badges(d.page); return /^3\|/.test(b.Team || '') && b; }, 8000) || await badges(d.page);
  const due = await d.page.evaluate(() => ({ all: window.vdexTeam.unread(), lists: window.vdexTeam.team.db.bookings.some(b => b.id === 'b9'), due: window.vdexTeam.team.archiveDue().length }));
  ok('a booking that has left the lists counts nothing on the drum, and the admin’s Team tab says that it waits to be archived', r.Team === '3|Team, 3 unread, 1 booking is ready to archive, section 9 of 10' && /^2\|Bookings, 2 unread, section 1 of 10$/.test(r.Bookings || '') && due.all.n === 3 && due.all.bookings === 2 && !due.lists && due.due === 1, [r, due]);
  r = await d.page.evaluate(() => { const T = window.vdexTeam, b = { id: 'b9', title: 'TEAM-ONLY the long-ago reel' }, root = document.createElement('div'), row = document.createElement('div'); window.logiHook('booking', root, b, () => {}); window.logiHook('booking-row', row, b); const btn = root.querySelector('.org-chat-btn'); return { one: T.unread(T.roomOf(b)), btn: btn && btn.getAttribute('aria-label') + '/' + btn.textContent, row: !!row.querySelector('.org-row-n') }; });
  ok('…asked for its own room, that booking’s chat counts nothing either: its Chat button and its row carry no count', r.one.n === 0 && r.btn === 'Chat/Chat' && r.row === false, r);

  // --- the admin gives and takes pages: the member's drum follows ---
  const mid = await d.page.evaluate(() => window.vdexTeam.members().find(m => m.email === 'flo@example.com').mid);
  // (the page's key comes from the admin's device at its next sync, and reaches the member's at theirs: the spec asks for both now)
  const pull = x => x.page.evaluate(() => window.vdexTeam.team._.sync.pull('test').catch(() => {}));
  await d.page.evaluate(m => window.vdexTeam.team.admin.pages(m, ['bookings', 'crew']), mid); await settle(d.page); await pull(d);
  await tryFor(async () => { await pull(flo); return (await look(flo.page)).tabs.includes('Contacts'); }, 15000);
  s = await look(flo.page);
  ok('a page given to a member appears on their drum, and they stay on the section they were on', s.tabs.join() === 'Bookings,Contacts,Field,Settings,Team' && s.page === 'bookings', s);
  await d.page.evaluate(m => window.vdexTeam.team.admin.pages(m, ['crew']), mid);
  await tryFor(async () => { await pull(flo); return !(await look(flo.page)).tabs.includes('Bookings'); }, 15000);
  s = await look(flo.page);
  ok('a page taken away leaves their drum, and a member who was on it is put on Team', s.tabs.join() === 'Contacts,Field,Settings,Team' && s.page === 'team', s);
  // A page given back while the member presses a button: the drum is made again after the press, not under it, so the
  // pressed button stays and its click comes (here, "+ Add" on Contacts opens its sheet).
  await flo.page.evaluate(() => window.logiGo('crew'));
  await flo.page.waitForSelector('#app button.btn.primary:text-is("+ Add")');
  const addAt = () => flo.page.evaluate(() => { const b = [...document.querySelectorAll('#app button')].find(x => x.textContent === '+ Add'); const q = b.getBoundingClientRect(); window.__add = b; return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; });
  const sheetNow = () => flo.page.evaluate(() => [...document.querySelectorAll('.sheet h2')].map(x => x.textContent).join());
  let add = await addAt();
  await flo.page.mouse.move(add.x, add.y); await flo.page.mouse.down(); await sleep(450); await flo.page.mouse.up(); await sleep(300);
  const plain = await sheetNow();
  await flo.page.keyboard.press('Escape'); await sleep(200);
  await d.page.evaluate(m => window.vdexTeam.team.admin.pages(m, ['bookings', 'crew']), mid); await settle(d.page); await pull(d);
  const early = (await look(flo.page)).tabs.includes('Bookings');
  add = await addAt();
  await flo.page.mouse.move(add.x, add.y); await flo.page.mouse.down();
  const tp = Date.now(); await pull(flo); const pullMs = Date.now() - tp;
  const pressed = await flo.page.evaluate(() => ({ kept: window.__add.isConnected, drum: [...document.querySelectorAll('#rolodex .drum-btn')].map(x => x.textContent).join() }));
  await sleep(Math.max(0, 450 - (Date.now() - tp)));
  await flo.page.mouse.up();
  await tryFor(async () => (await look(flo.page)).tabs.includes('Bookings'), 5000);
  await sleep(300);
  r = await sheetNow(); s = await look(flo.page);
  ok('a page given while the member presses a button: the drum is made again once the press ends, not under it, so the click comes (its sheet opens) and the page is given', plain && !early && pullMs < 600 && pressed.kept && r === plain && s.tabs.join() === 'Bookings,Contacts,Field,Settings,Team' && s.page === 'crew', { plain, early, pullMs, pressed, r, s: [s.tabs.join(), s.page] });
  // The page they are on is drawn again together with the drum, not a moment later: a press begun in between would lose its button.
  const pagesNow = async (list, has) => { await d.page.evaluate(([m, l]) => window.vdexTeam.team.admin.pages(m, l), [mid, list]); await settle(d.page); await pull(d); await flo.page.keyboard.press('Escape'); await pull(flo); await tryFor(async () => (await look(flo.page)).tabs.includes('Bookings') === has, 5000); };
  await pagesNow(['crew'], false);
  await flo.page.evaluate(() => { window.__drawn = null; const at = () => document.querySelector('#page').firstElementChild, was = at(); const ob = new MutationObserver(() => { if (!window.logiShell.tabs().some(t => t.id === 'bookings')) return; ob.disconnect(); const c = new MessageChannel(); c.port1.onmessage = () => { window.__drawn = { was, next: at() }; }; c.port2.postMessage(0); }); ob.observe(document.querySelector('#rolodex'), { childList: true, subtree: true }); });
  await pagesNow(['bookings', 'crew'], true); await sleep(400);
  r = await flo.page.evaluate(() => { const w = window.__drawn; return w && { again: w.next !== w.was, last: w.next === document.querySelector('#page').firstElementChild }; });
  ok('…and the page they are on is drawn at once with it, leaving no gap for a press to fall into', r && r.again && r.last, r);
  await flo.page.keyboard.press('Escape'); await sleep(200);

  // --- the store closes the team by itself (the sample data, a restore): the shell follows ---
  r = await d.page.evaluate(async () => { const st = await import('./js/store.js'); st.loadSample(); await new Promise(x => setTimeout(x, 300)); return { shown: st.spaceShown(), sample: st.db.bookings.length, team: window.vdexTeam.team.db.bookings.map(b => b.id).sort().join() }; });
  s = await look(d.page);
  ok('loading the sample data shows the person’s own Vdex: the drum, the switch and the device’s mark all follow the store', r.shown === null && s.tabs.join() === MINE && s.sw.name === 'My Vdex' && /"show":"personal"/.test(s.space), [r, s]);
  ok('…the sample data went into the person’s own Vdex and none of it into the team', r.sample > 1 && r.team === 'b1,late', r);
  await showSpace(d, 'team');
  r = await d.page.evaluate(async () => { const st = await import('./js/store.js'); st.showSpace(null); await new Promise(x => setTimeout(x, 200)); return st.spaceShown(); });
  s = await look(d.page);
  ok('whatever makes the store show the person’s own Vdex is followed, and the mark is put right for the next start', r === null && s.tabs.join() === MINE && /"show":"personal"/.test(s.space), s);

  // --- the lock covers both ---
  await showSpace(d, 'team');
  await d.page.evaluate(async p => { await (await import('./js/lock.js')).setPin(p); }, PIN);
  await sleep(500);
  const mark = d.requests.length;
  await openPage(d, { wait: '.lock' });
  await sleep(1200);
  r = await d.page.evaluate(() => ({ sw: !!document.getElementById('orgSwitch'), team: !!window.vdexTeam, text: document.body.innerText }));
  ok('a locked start on a device in a team shows the lock and nothing of the team: no switch, no team data, and none of its code is loaded', !r.sw && !r.team && !/TEAM-ONLY|Reel North/.test(r.text) && !d.requests.slice(mark).some(q => /\/org\//.test(q)), [r.sw, r.team, d.requests.slice(mark).filter(q => /\/org\//.test(q))]);
  await unlock(d.page);
  await d.page.waitForSelector('#orgSwitch', { timeout: 20000 });
  s = await look(d.page); r = await where(d);
  ok('after the PIN the team opens, showing, with its data', s.sw.name === 'Reel North' && s.tabs.join() === ALL && r.ids === 'b1,late', [s.sw, r.ids]);
  await d.page.evaluate(async () => { (await import('./js/lock.js')).lockNow(); });
  await d.page.waitForSelector('.lock');
  r = await d.page.evaluate(() => ({ inert: document.getElementById('app').inert, sw: document.getElementById('orgSwitch') ? document.getElementById('orgSwitch').closest('[inert]') !== null || getComputedStyle(document.querySelector('.lock')).position === 'fixed' : false }));
  ok('Lock now covers the team as it covers the person’s own Vdex', r.inert === true && r.sw === true, r);
  await d.page.keyboard.type(PIN); await d.page.waitForFunction(() => !document.querySelector('.lock'));
  await addBooking(d, 'b3', 'TEAM-ONLY after the lock'); await settle(d.page);
  s = await look(d.page);
  ok('…and after the PIN the team is still showing and still saves', s.sw.name === 'Reel North' && (await where(d)).team === 'b1,b3,late' && await d.page.evaluate(() => window.vdexTeam.team.pending().n) === 0, s.sw);
  for (const x of [d, flo]) ok('no script error (' + x.email + ')', real(x).length === 0, real(x));
  return { admin: d, member: flo };
}

/* ============================== e: Settings → Account, and leaving ============================== */
// Settings (track U3's page) draws what window.vdexOrg.account() hands it; here the spec puts it on the page itself.
const mount = page => page.evaluate(async () => { for (let i = 0; i < 100 && !window.vdexOrg; i++) await new Promise(r => setTimeout(r, 100)); if (!window.vdexOrg) return false; const old = document.getElementById('test-account'); if (old) old.remove(); const box = document.createElement('div'); box.id = 'test-account'; box.append(window.vdexOrg.account()); document.body.append(box); for (let i = 0; i < 100 && !box.querySelector('button'); i++) await new Promise(r => setTimeout(r, 50)); return true; });
const account = page => page.evaluate(() => { const a = document.querySelector('#test-account .org-account'); return a ? { text: a.innerText.replace(/\s+/g, ' ').trim(), buttons: [...a.querySelectorAll('button')].map(b => b.textContent.trim()) } : null; });
const press = (page, label) => page.evaluate(l => { const b = [...document.querySelectorAll('#test-account .org-account button')].find(x => x.textContent.trim() === l); if (b) b.click(); return !!b; }, label);
const closeSheet = page => page.evaluate(() => { const all = document.querySelectorAll('.sheet'), x = all.length && all[all.length - 1].querySelector('.sheet-tools button:last-child'); if (x) x.click(); });
async function accountGroup(browser, org) {
  // --- a personal Vdex where teams are on ---
  const p = await newDevice(browser);
  ok('where teams are on, a personal Vdex is told there is an Account section to draw', await mount(p.page) === true);
  let a = await account(p.page);
  ok('Account on a personal Vdex: "This Vdex is personal", with Start a team, Join a team, and the way to delete the sign-in', /^This Vdex is personal\./.test(a.text) && a.buttons.join() === 'Start a team,Join a team,Delete my organisation sign-in', a);
  await press(p.page, 'Start a team'); await sheetIs(p.page, 'Start a team'); await closeSheet(p.page); await noSheet(p.page);
  await press(p.page, 'Join a team'); await sheetIs(p.page, 'Join a team');
  ok('…each opens its screens', true);
  await closeSheet(p.page); await noSheet(p.page);
  await press(p.page, 'Delete my organisation sign-in'); await sheetIs(p.page, 'Delete my organisation sign-in');
  let s = await look(p.page);
  ok('Delete my organisation sign-in says what is deleted, what stays, and that the person’s own Vdex is not touched', /This deletes what Vdex’s server keeps for your address: that it signed in to Vdex for Organisations, and its invitations\. Your own Vdex is not touched\./.test(s.text) && /One thing stays: a mark that the address has had its free trial, which names no one\./.test(s.text) && s.buttons.join() === 'Email me a code,Not now', s);
  await tap(p.page, 'Email me a code');
  ok('…and wants an address first', (await look(p.page)).said === 'Type the email address you signed in with.');
  await tap(p.page, 'Not now'); await noSheet(p.page);
  ok('…a personal Vdex that only looked has stored nothing of a team', await p.page.evaluate(async () => !localStorage.getItem('logi-space') && !(await indexedDB.databases()).some(x => x.name === 'logi-team')));
  await p.ctx.close();
  // the Google Play app, while the server lets the store apps join only
  const play = await newDevice(browser, { at: 'index.html?src=play' });
  await mount(play.page); a = await account(play.page);
  ok('in the Google Play app, while teams can only be joined there, Account offers Join a team and not Start a team', a.buttons.join() === 'Join a team,Delete my organisation sign-in', a);
  await play.ctx.close();

  // --- in a team, as its admin ---
  const d = await adminDevice(browser, org, 'gil@example.com', 'Low Tide');
  await addBooking(d, 'b1', 'TEAM-ONLY tide'); await settle(d.page);
  await mount(d.page);
  await tryFor(async () => ((await account(d.page)) || { buttons: [] }).buttons.includes('Download everything'), 10000); // (the archive's module is fetched first)
  a = await account(d.page);
  ok('Account in a team, for its admin: the team’s name, the role, what is showing with Switch, My devices, and why an admin cannot leave', /^Low Tide You are its admin\./.test(a.text) && /Showing: Low Tide/.test(a.text) && /An admin cannot leave\. To delete the team: Team → Team settings → Delete this team\./.test(a.text) && a.buttons.includes('Switch') && a.buttons.includes('My devices') && !a.buttons.includes('Leave team') && !a.buttons.includes('Start a team'), a);
  // (Track C's archive is in the tree since the merge: group f sets it aside to see the place say it could not be loaded.)
  ok('…the place for "Download everything" holds the archive’s own button', a.buttons.filter(b => b === 'Download everything').length === 1 && !/could not be loaded/.test(a.text) && !a.buttons.includes('Try again') && await d.page.evaluate(() => !!document.querySelector('#test-account .org-account .org-everything-btn')), a);
  await press(d.page, 'Switch');
  await tryFor(async () => /Showing: My Vdex/.test((await account(d.page)).text), 5000);
  a = await account(d.page); s = await look(d.page);
  ok('Switch shows the person’s own Vdex, and Account says so', /Showing: My Vdex/.test(a.text) && s.sw.name === 'My Vdex' && s.tabs.join() === MINE, [a.text, s.sw]);
  await press(d.page, 'My devices');
  await tryFor(async () => (await look(d.page)).page === 'team', 5000);
  s = await look(d.page);
  ok('My devices shows the team and opens its Team page', s.page === 'team' && s.sw.name === 'Low Tide', s);
  await press(d.page, 'Delete my organisation sign-in'); await sheetIs(d.page, 'Delete my organisation sign-in');
  s = await look(d.page);
  ok('a member of a team is refused the deleting of their sign-in, and told why and what to do first', /You are in Low Tide, and a team’s member needs their sign-in\. Leave the team first; then you can delete it\./.test(s.text) && !s.buttons.length, s);
  await closeSheet(d.page); await noSheet(d.page);
  // While teams are stopped for maintenance leaving is a change that waits, so "Leave the team first" is not what to do
  // (org-terms, maintenance): the admin can delete the team; a member asks the admin, or waits until teams are back.
  await org.set({ vars: { ORG: 'closed' } });
  await press(d.page, 'Delete my organisation sign-in'); await sheetIs(d.page, 'Delete my organisation sign-in');
  s = await look(d.page); await closeSheet(d.page); await noSheet(d.page);
  await org.set({ vars: { ORG: 'on' } });
  ok('…and while teams are stopped for maintenance it says what can be done then: not leaving (a change that waits) but deleting the team, which an admin still can', /Teams are stopped for maintenance/.test(s.text) && /Delete this team/.test(s.text) && !/Leave the team first/.test(s.text) && !s.buttons.length, s);

  // --- as a member: leaving, held while offline ---
  const m = await memberDevice(browser, org, d, 'hana@example.com', { name: 'Hana' });
  await tryFor(async () => (await look(m.page)).sw.name === 'Low Tide', 15000); await hasBooking(m, 'b1');
  await mount(m.page); a = await account(m.page);
  ok('Account for a member: "You are a member", and Leave team', /^Low Tide You are a member\./.test(a.text) && a.buttons.includes('Leave team') && !/An admin cannot leave/.test(a.text), a);
  await press(m.page, 'Leave team'); await sheetIs(m.page, 'Leave Low Tide?');
  s = await look(m.page);
  ok('Leave team says what goes and what is not touched, offers a copy first, and has a way back', /The team’s bookings and chats leave this device\. Your own Vdex is not touched\./.test(s.text) && /To keep a copy of what you can see in the team, download it first\./.test(s.text) && s.buttons.includes('Leave team') && s.buttons.includes('Stay in the team'), s);
  await tap(m.page, 'Stay in the team'); await noSheet(m.page);
  ok('"Stay in the team" leaves everything as it was', !!(await look(m.page)).sw && await hasBooking(m, 'b1', 500) === true);
  // the Team page's "Leave team…" opens the same leaving (account.js leave(T)), not Settings
  await m.page.evaluate(() => window.logiGo('team'));
  await m.page.waitForSelector('#page .org-part[data-part=leave] button', { timeout: 10000 });
  await m.page.evaluate(() => document.querySelector('#page .org-part[data-part=leave] button').click());
  await sheetIs(m.page, 'Leave Low Tide?', 8000).catch(() => {});
  s = await look(m.page);
  const lv = await m.page.evaluate(async () => ({ sheets: [...document.querySelectorAll('.sheet')].map(x => x.getAttribute('aria-label')), leave: typeof (await import('./js/org/account.js')).leave }));
  ok('the Team page’s "Leave team…" opens the leaving itself (account.js leave), with its way back, and no Settings under it', lv.leave === 'function' && lv.sheets.join() === 'Leave Low Tide?' && s.buttons.includes('Stay in the team'), [lv, s.buttons]);
  if (lv.sheets.join() === 'Leave Low Tide?') await tap(m.page, 'Stay in the team'); else for (const x of lv.sheets) await closeSheet(m.page);
  await noSheet(m.page);
  await m.ctx.setOffline(true);
  await press(m.page, 'Leave team'); await sheetIs(m.page, 'Leave Low Tide?');
  await m.page.locator('.sheet').last().locator('.sheet-body button.btn.danger', { hasText: 'Leave team' }).click();
  await tryFor(async () => (await look(m.page)).said, 12000);
  s = await look(m.page);
  let r = await m.page.evaluate(() => ({ space: !!localStorage.getItem('logi-space'), sw: !!document.getElementById('orgSwitch') }));
  ok('offline, leaving waits and says so, and how to take it back: nothing is removed yet', s.said === 'Could not reach Vdex. You will leave the team when the connection is back. Until then, Stay in the team takes it back.' && r.space && r.sw, [s.said, r]);
  await m.ctx.setOffline(false);
  await m.page.waitForFunction(() => !document.getElementById('orgSwitch'), null, { timeout: 45000 });
  await noSheet(m.page);
  s = await look(m.page); await tryFor(async () => /personal/.test((await account(m.page)).text), 5000); a = await account(m.page); // (Account looks again a second after it was drawn while the team was closing)
  r = await m.page.evaluate(async () => ({ space: localStorage.getItem('logi-space'), there: (await indexedDB.databases()).some(x => x.name === 'logi-team'), team: window.vdexTeam, own: (await import('./js/store.js')).db.bookings.length }));
  ok('when the connection is back the leaving is sent by itself: the team’s copy leaves the device and the person’s own Vdex shows', /You have left Low Tide\./.test(s.toast) && r.space === null && r.there === false && r.team === null && s.tabs.join() === MINE, [s.toast, r]);
  ok('…Account draws itself again: this Vdex is personal', /^This Vdex is personal\./.test(a.text) && a.buttons.includes('Join a team'), a);
  await d.page.evaluate(() => window.vdexTeam.team._.sync.pull('test').catch(() => {}));
  r = await tryFor(() => d.page.evaluate(() => { const x = window.vdexTeam.members().find(y => y.email === 'hana@example.com'); return !x || !x.devices || !x.devices.length || x.left || x.state === 'left'; }), 10000);
  ok('…and the team’s directory no longer has them as a member with a device', r === true, await d.page.evaluate(() => JSON.stringify(window.vdexTeam.members())));

  // --- outside a team, the sign-in is deleted with a fresh code ---
  await press(m.page, 'Delete my organisation sign-in'); await sheetIs(m.page, 'Delete my organisation sign-in');
  let after = Date.now();
  await m.page.fill('#org-forget-email', 'hana@example.com'); await tap(m.page, 'Email me a code');
  await m.page.waitForSelector('#org-forget-code');
  s = await look(m.page);
  ok('a code is emailed to the address, and the screen says what it means if none comes', /If Vdex holds an organisation sign-in for hana@example\.com, it has emailed a 6-digit code there\./.test(s.text) && /If no email comes, Vdex holds no organisation sign-in for that address, and there is nothing to delete\./.test(s.text), s.text);
  const code = await org.codeFor('hana@example.com', { after });
  await m.page.fill('#org-forget-code', '12'); await tap(m.page, 'Delete my sign-in');
  ok('…it wants all 6 digits', (await look(m.page)).said === 'Type the 6 digits from the email.');
  await m.page.fill('#org-forget-code', code === '000000' ? '000001' : '000000'); await tap(m.page, 'Delete my sign-in');
  await tryFor(async () => (await look(m.page)).said, 8000);
  s = await look(m.page);
  ok('a wrong code deletes nothing and says so', /code/i.test(s.said) && s.sheet === 'Delete my organisation sign-in', s.said);
  await m.page.fill('#org-forget-code', code || ''); await tap(m.page, 'Delete my sign-in');
  await noSheet(m.page);
  s = await look(m.page);
  ok('the right code deletes it, and Vdex says so', /Your organisation sign-in was deleted\./.test(s.toast), s.toast);
  after = Date.now();
  await press(m.page, 'Delete my organisation sign-in'); await sheetIs(m.page, 'Delete my organisation sign-in');
  await m.page.fill('#org-forget-email', 'hana@example.com'); await tap(m.page, 'Email me a code');
  await m.page.waitForSelector('#org-forget-code');
  ok('…the server holds no sign-in for the address any more: asking again brings no code', await org.codeFor('hana@example.com', { after, wait: 1500 }) === null);
  for (const x of [d, m]) ok('no script error (' + x.email + ')', real(x).length === 0, real(x));
  await d.ctx.close(); await m.ctx.close();
}

/* ============================== f: what other parts fill, and a device out of its team ============================== */
// Stand-ins for the modules of tracks C and U2, written into the test's own copy of the app (never the repository).
// Track C's chat.js and archive.js are in the tree since the merge (U2's Team page is not yet): the group sets them
// aside in that copy while it runs, so the shell is seen without them and then with the stand-ins, and puts them back
// at its end whatever happens (the specs after it, 135 and 137, run on the same copy).
const STUBS = {
  'js/org/chat.js': `const c = (window.__chat = window.__chat || { start: 0, slot: [], open: [], card: 0, gone: 0, total: { n: 5, mention: false, general: 2, bookings: 3 } });
export function start() { c.start++; return Promise.reject(new Error('STUB chat start refused')); }
export function slot(el, opts) { c.slot.push(opts); el.textContent = 'STUB thread ' + opts.room; return () => { c.gone++; }; }
export function open(opts) { c.open.push(opts); }
export function card(el) { c.card++; el.textContent = 'STUB general chat'; }
export function unread(room) { return room === undefined ? { ...c.total } : { n: 7, mention: true }; }
`,
  'js/org/archive.js': `const c = (window.__arch = window.__arch || { start: 0, card: 0, offers: 0, waiting: 0 });
export async function start() { c.start++; throw new Error('STUB archive start refused'); }
export function card(el) { c.card++; el.textContent = 'STUB archive'; }
export function everythingButton() { const b = document.createElement('button'); b.className = 'btn ghost'; b.type = 'button'; b.textContent = 'Download everything'; return b; }
export function offers(el) { c.offers++; el.textContent = 'STUB offers'; }
export function waiting() { return c.waiting; }
export function bannerText(b) { return b.id === 'b1' ? 'STUB this booking is archived on 1 March' : ''; }
`,
  'js/pages/team.js': `export const team = { id: 'team', label: 'Team', icon: '🤝', render(root) { const p = document.createElement('p'); p.id = 'stub-team'; p.textContent = 'STUB team page'; root.append(p); } };
`,
};
async function partsGroup(browser, org) {
  if (ROOT === REPO) { ok('this group writes stand-in modules, so it runs only from the test runner’s copy of the app', false, 'run it with node tests/run.mjs'); return; }
  const held = {};
  for (const f of Object.keys(STUBS)) { const at = path.join(ROOT, f); if (fs.existsSync(at)) { held[f] = fs.readFileSync(at); fs.rmSync(at); } }
  try { await parts(browser, org); } finally { for (const [f, bytes] of Object.entries(held)) fs.writeFileSync(path.join(ROOT, f), bytes); }
  ok('…the modules set aside are back in the test’s copy, as they were', Object.entries(held).every(([f, bytes]) => fs.existsSync(path.join(ROOT, f)) && fs.readFileSync(path.join(ROOT, f)).equals(bytes)), Object.keys(held));
}
async function parts(browser, org) {
  for (const f of Object.keys(STUBS)) ok(f + ' cannot be fetched from the test’s copy while this group runs (another track’s module, set aside if the tree has it): the shell stands in for it', !fs.existsSync(path.join(ROOT, f)));
  const d = await adminDevice(browser, org, 'kit@example.com', 'North Quay'), page = d.page;
  await addBooking(d, 'b1', 'TEAM-ONLY quay'); await settle(page);
  let r = await page.evaluate(() => { const T = window.vdexTeam; let threw = ''; try { T.on('sync', () => {}); } catch (e) { threw = e.message; } const off = T.on('change', () => {}); return { keys: Object.keys(Object.getOwnPropertyDescriptors(T)).sort().join(), id: /^t_/.test(T.id), name: T.name, me: Object.keys(T.me).join() + ':' + T.me.role, threw, off: typeof off, team: T.team.tid === T.id, members: T.members().map(m => m.role).join(), member: T.member(T.me.mid).email, can: T.can('admin') && T.can('money') && T.can('bookings'), un: JSON.stringify(T.unread('g')) + JSON.stringify(T.unread()) }; });
  ok('window.vdexTeam has the members the design gives it (with roomOf, paused, sell and enterprise beside them)', r.keys === 'archiveCard,billing,can,chatCard,chatSlot,enterprise,everythingButton,id,me,member,members,name,offers,on,openChat,paused,roomOf,sell,show,team,unread' && r.id && r.name === 'North Quay' && r.me === 'mid,role,pages:admin' && r.team && r.members === 'admin' && r.member === 'kit@example.com' && r.can === true, r);
  ok('…on() takes the six events of the design, gives back a way to stop, and refuses any other name (the engine’s own `sync` among them)', r.threw === 'no such event: sync' && r.off === 'function' && r.un === '{"n":0,"mention":false}{"n":0,"mention":false,"bookings":0}', r);

  // --- billing's one answer for Buy and prices: the server's `sell`, and never in a store app ---
  r = await page.evaluate(() => {
    const T = window.vdexTeam, x = T.team._, had = x.billing, mark = localStorage.getItem('vdex-licence'), out = [T.billing() === x.billing];
    for (const b of [null, { state: 'trial' }, { state: 'trial', sell: false }, { state: 'trial', sell: 'yes' }, { state: 'trial', sell: true }]) { x.billing = b; out.push(T.sell()); }
    let kept = {}; try { kept = JSON.parse(mark) || {}; } catch (e) { /* none */ }
    localStorage.setItem('vdex-licence', JSON.stringify({ ...kept, play: true })); out.push(T.sell());
    if (mark === null) localStorage.removeItem('vdex-licence'); else localStorage.setItem('vdex-licence', mark);
    x.billing = had; return out.join();
  });
  ok('sell() is true only while the server’s last billing answer says sell: true, and never in a store app', r === 'true,false,false,false,false,true,false', r);

  // --- the modules are not there: each place says so ---
  await page.evaluate(() => window.logiGo('team')); await sleep(600);
  r = await page.evaluate(() => document.getElementById('app').innerText);
  ok('the Team section, while its page cannot be loaded, says so under the team’s name and offers to try again', /North Quay/.test(r) && /The Team page could not be loaded\. Check the connection and try again\./.test(r) && /Try again/.test(r), r);
  r = await page.evaluate(async () => { const T = window.vdexTeam, mk = id => { const el = document.createElement('div'); el.id = id; document.body.append(el); return el; }; window.__off = T.chatSlot(mk('t-thread'), { room: 'g', compact: true }); T.chatCard(mk('t-card')); T.archiveCard(mk('t-arch')); T.offers(mk('t-offers')); mk('t-all').append(T.everythingButton()); await T.openChat({ room: 'g', title: 'General' }); await new Promise(x => setTimeout(x, 800)); return { thread: document.getElementById('t-thread').innerText, card: document.getElementById('t-card').innerText, arch: document.getElementById('t-arch').innerText, offers: document.getElementById('t-offers').innerText, all: document.getElementById('t-all').innerText, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'), off: typeof window.__off }; });
  const CHAT = /^The chat could not be loaded\. Check the connection and try again\.\s*Try again$/, ARCH = /^The archive could not be loaded\. Check the connection and try again\.\s*Try again$/;
  ok('every place the chat or the archive would fill says that it could not be loaded, with a way to try again', CHAT.test(r.thread) && CHAT.test(r.card) && ARCH.test(r.arch) && ARCH.test(r.offers) && ARCH.test(r.all) && /The chat could not be loaded\. Check the connection and try again\./.test(r.toast) && r.off === 'function', r);
  // Without the chat, the shell counts by the chat's own rules: General, and the chat of a booking in the lists for a
  // member with Bookings; never the chat of a booking that has left them (one due for archive).
  await tryFor(() => page.evaluate(() => !!window.vdexTeam.roomOf({ id: 'b1' })), 10000);
  const fake = (can) => page.evaluate(async c => { const T = window.vdexTeam, x = T.team, b1 = T.roomOf({ id: 'b1' }), gone = 'b.' + 'Z'.repeat(22); window.__had = window.__had || { rooms: x.rooms, can: x.can }; x.rooms = () => [{ room: 'g', n: 1 }, { room: b1, n: 2 }, { room: gone, n: 4, mention: true }]; x.can = w => (w === 'bookings' ? c : window.__had.can(w)); x._.emit('unread', {}); await new Promise(z => setTimeout(z, 200)); return { all: T.unread(), one: T.unread(b1), gone: T.unread(gone), g: T.unread('g') }; }, can);
  r = await fake(true); let b0 = await badges(page);
  ok('before the chat arrives, the counts leave out the chat of a booking that has left the lists, on the drum and asked for its own room', r.all.n === 3 && r.all.bookings === 2 && r.all.mention === false && r.one.n === 2 && r.gone.n === 0 && r.g.n === 1 && b0.Team === '3|Team, 3 unread, section 9 of 10' && b0.Bookings === '2|Bookings, 2 unread, section 1 of 10', [r, b0]);
  r = await fake(false);
  ok('…and for a member without Bookings, only General counts', r.all.n === 1 && r.all.bookings === 0 && r.one.n === 0 && r.g.n === 1, r);
  await page.evaluate(() => { const x = window.vdexTeam.team; x.rooms = window.__had.rooms; x.can = window.__had.can; delete window.__had; x._.emit('unread', {}); });

  // --- notices: whatever their kind, shown ---
  await d.page.evaluate(async () => { const x = window.vdexTeam.team._; x.notices.push({ id: 'n-odd', kind: 'signer-odd', text: 'Dan’s device and this device do not agree about the team’s history. Compare safety codes with Dan.', at: Date.now(), seen: false }, { id: 'n-new', kind: 'something-new', at: Date.now(), seen: false }); x.emit('notice', {}); window.logiGo('bookings'); await new Promise(r0 => setTimeout(r0, 200)); window.logiGo('team'); await new Promise(r0 => setTimeout(r0, 600)); });
  r = await d.page.evaluate(() => [...document.querySelectorAll('#app .org-notices li')].map(li => li.textContent));
  let s = await look(d.page);
  await d.page.evaluate(async () => { const x = window.vdexTeam.team._; x.notices.push({ id: 'n-hist', kind: 'history', mid: window.vdexTeam.me.mid, did: 'd-x', at: Date.now(), seen: false }, { id: 'n-hist2', kind: 'history', mid: 'm-nobody', at: Date.now(), seen: false }); x.emit('notice', {}); window.logiGo('bookings'); await new Promise(r0 => setTimeout(r0, 200)); window.logiGo('team'); await new Promise(r0 => setTimeout(r0, 600)); });
  const hist = await d.page.evaluate(() => [...document.querySelectorAll('#app .org-notices li')].map(li => li.textContent));
  ok('a device that disagrees about the team’s history is a notice that names its member, never the alert', hist.includes('kit@example.com’s device and this device do not agree about the team’s history. If kit@example.com did not do this on purpose, tell your admin.') && hist.includes('A member’s device and this device do not agree about the team’s history. If they did not do this on purpose, tell your admin.') && !(await look(d.page)).sheet, hist);
  ok('a notice of a kind this build has no words for is shown with its own text, never dropped; one without text still says there is something to read', r.includes('Dan’s device and this device do not agree about the team’s history. Compare safety codes with Dan.') && r.includes('Your team has a notice for you (something-new). Open the Team page to read it.') && /2 notices to read on the Team page/.test(s.sw.label) && s.sw.dot, [r, s.sw]);

  await d.page.evaluate(() => { for (const n of window.vdexTeam.team._.notices) n.seen = true; });
  // --- they arrive (stand-ins): Try again fills each place ---
  for (const [f, text] of Object.entries(STUBS)) fs.writeFileSync(path.join(ROOT, f), text);
  try {
    // Nobody opens a chat: the shell asks for them again on its own (here, at the team's next sync: within moments of
    // it, well before the back-off's next try).
    await page.evaluate(() => window.vdexTeam.team._.sync.pull('test').catch(() => {}));
    r = await tryFor(() => page.evaluate(() => !!(window.__chat && window.__chat.start === 1 && window.__arch && window.__arch.start === 1)), 1500);
    b0 = await badges(page);
    ok('a chat and an archive that could not be fetched when the team opened are fetched again on their own: each is started, and the drum counts with the chat', r === true && /^5\|Team, 5 unread, section 9 of 10$/.test(b0.Team || '') && /^3\|Bookings, 3 unread/.test(b0.Bookings || ''), [r, b0]);
    r = await page.evaluate(async () => { for (const id of ['t-thread', 't-arch', 't-all']) document.querySelector('#' + id + ' button').click(); await new Promise(x => setTimeout(x, 1200)); const T = window.vdexTeam; T.chatCard(document.getElementById('t-card')); T.offers(document.getElementById('t-offers')); await T.openChat({ room: 'g', title: 'General' }); await new Promise(x => setTimeout(x, 300)); return { thread: document.getElementById('t-thread').innerText, card: document.getElementById('t-card').innerText, arch: document.getElementById('t-arch').innerText, offers: document.getElementById('t-offers').innerText, all: document.getElementById('t-all').innerText, chat: window.__chat, archive: window.__arch, un: T.unread('g'), tot: T.unread() }; });
    ok('"Try again" fetches the module and fills the place: the thread with its options, the cards, the offers, the Download everything button', r.thread === 'STUB thread g' && r.card === 'STUB general chat' && r.arch === 'STUB archive' && r.offers === 'STUB offers' && r.all === 'Download everything' && JSON.stringify(r.chat.slot) === '[{"room":"g","compact":true}]' && JSON.stringify(r.chat.open) === '[{"room":"g","title":"General"}]', r);
    ok('…a module that arrives after the team opened is started, once', r.chat.start === 1 && r.archive.start === 1, [r.chat.start, r.archive.start]);
    ok('…a module whose start() fails (a Promise that is refused) is caught: said as a warning, never an error of the page', !d.errors.some(e => /STUB (chat|archive) start refused/.test(e)) && d.said.some(t => /^org: .*STUB chat start refused/.test(t)) && d.said.some(t => /^org: .*STUB archive start refused/.test(t)), [d.errors, d.said.filter(t => /STUB/.test(t))]);
    ok('…a room’s unread count is then the chat’s own, and so are the totals', r.un.n === 7 && r.un.mention === true && r.tot.n === 5 && r.tot.general === 2 && r.tot.bookings === 3, [r.un, r.tot]);
    r = await badges(page);
    ok('…and the drum’s counts are the chat’s totals the moment it arrives: all of them on Team, the bookings’ on Bookings', /^5\|Team, 5 unread, section 9 of 10$/.test(r.Team || '') && /^3\|Bookings, 3 unread, section 1 of 10$/.test(r.Bookings || '') && Object.keys(r).length === 2, r);
    r = await page.evaluate(async () => { const st = await import('./js/store.js'), b = st.byId('bookings', 'b1'), root = document.createElement('div'), row = document.createElement('div'); window.logiHook('booking', root, b, () => {}); window.logiHook('booking-row', row, b); const btn = root.querySelector('.org-chat-btn'), n = row.querySelector('.org-row-n'); return { btn: btn && btn.getAttribute('aria-label'), n: n && n.textContent }; });
    ok('…a booking’s Chat button and its row in a list count with the chat’s own unread(room)', r.btn === 'Chat, 7 unread' && r.n === '7', r);
    // The archive's dot on the Team tab (§14.2): while waiting() > 0, worked out again at each change of the team.
    const tabs = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#rolodex .tab')].map(t => [t.querySelector('.tab-name').textContent, (t.querySelector('.tab-badge') || {}).textContent + '|' + t.getAttribute('aria-label')])));
    const change = (n, tot) => page.evaluate(async ([w, t]) => { window.__arch.waiting = w; window.__chat.total = t; window.vdexTeam.team._.emit('change', {}); await new Promise(x => setTimeout(x, 100)); }, [n, tot]);
    await change(2, { n: 0, mention: false, general: 0, bookings: 0 });
    r = await tabs();
    ok('the Team tab carries a dot while bookings wait to be archived, and its name says how many', r.Team === '•|Team, 2 bookings are ready to archive, section 9 of 10' && r.Bookings === 'undefined|Bookings, section 1 of 10', r);
    await change(1, { n: 4, mention: false, general: 4, bookings: 0 });
    r = await tabs();
    ok('…with unread messages too, the tab shows their count and its name says both', r.Team === '4|Team, 4 unread, 1 booking is ready to archive, section 9 of 10', r);
    await change(0, { n: 0, mention: false, general: 0, bookings: 0 });
    r = await tabs();
    ok('…and once none waits (as for a member, always) the dot goes at the next change', r.Team === 'undefined|Team, section 9 of 10', r);
    await change(0, { n: 5, mention: false, general: 2, bookings: 3 });
    r = await page.evaluate(() => { window.__off(); return window.__chat.gone; });
    ok('what chatSlot() gives back takes the thread away again', r === 1, r);
    r = await page.evaluate(async () => { const st = await import('./js/store.js'), root = document.createElement('div'); document.body.append(root); window.logiHook('booking', root, st.byId('bookings', 'b1'), () => {}); await new Promise(x => setTimeout(x, 300)); root.querySelector('.org-chat-btn').click(); await new Promise(x => setTimeout(x, 300)); const line = root.querySelector('.org-archive-line'); return { line: line.hidden ? '' : line.textContent, open: window.__chat.open[window.__chat.open.length - 1], room: window.vdexTeam.roomOf({ id: 'b1' }) }; });
    ok('a booking’s page gets the line that says when it is archived, and its Chat button opens the booking’s own thread', r.line === 'STUB this booking is archived on 1 March' && !!r.room && r.open.room === r.room && r.open.title === 'TEAM-ONLY quay', r);
    await page.evaluate(() => [...document.querySelectorAll('#app button')].find(b => b.textContent === 'Try again').click());
    await page.waitForSelector('#stub-team', { timeout: 8000 });
    ok('the Team section’s "Try again" draws the Team page once it can be loaded', (await look(page)).page === 'team');
    await openPage(d); await d.page.waitForSelector('#orgSwitch', { timeout: 20000 });
    await sleep(600);
    r = await d.page.evaluate(() => ({ chat: window.__chat && window.__chat.start, archive: window.__arch && window.__arch.start }));
    ok('at a start in a team both modules are started, once each', r.chat === 1 && r.archive === 1, r);
  } finally { for (const f of Object.keys(STUBS)) fs.rmSync(path.join(ROOT, f), { force: true }); }

  // --- a member is removed while a change of theirs waits: told, nothing deleted, what was not sent is listed ---
  const m = await memberDevice(browser, org, d, 'lou@example.com', { name: 'Lou' });
  await tryFor(async () => (await look(m.page)).sw.name === 'North Quay', 15000); await hasBooking(m, 'b1');
  await m.ctx.setOffline(true);
  await addBooking(m, 'w1', 'TEAM-ONLY typed on the train');
  await tryFor(async () => /waiting to be sent/.test((await look(m.page)).sw.label), 4000);
  s = await look(m.page);
  ok('a change made offline waits, and the switch says so', /1 change waiting to be sent/.test(s.sw.label) && s.sw.dot, s.sw);
  await m.page.evaluate(async () => (await import('./js/store.js')).upsert('crew', { id: 'w2', name: '', role: '', phone: '', email: '' }));   // (one with no name: named by its kind)
  const mid = await d.page.evaluate(() => window.vdexTeam.members().find(x => x.email === 'lou@example.com').mid);
  await d.page.evaluate(x => window.vdexTeam.team.admin.remove(x), mid);
  await m.ctx.setOffline(false);
  await m.page.evaluate(() => window.vdexTeam.team._.sync.pull('test').catch(() => {}));
  await sheetIs(m.page, 'You are no longer in North Quay', 30000);
  s = await look(m.page);
  ok('removed by the admin: the device says so, and that nothing was deleted', /Your admin removed you from North Quay, or removed this device\. Nothing was deleted here: the team’s copy stays on this device, as it was, until you remove it\./.test(s.text), s.text);
  const named = await m.page.evaluate(() => [...document.querySelectorAll('.sheet .org-waiting li > strong')].map(x => x.textContent));
  ok('…what had not been sent is listed to copy, by what it was, each starting with a capital', /These changes had not been sent, so the team does not have them\. Copy what you need:/.test(s.text) && named.includes('“TEAM-ONLY typed on the train” (booking)') && named.includes('A crew member'), [s.text, named]);
  await closeSheet(m.page); await noSheet(m.page);
  await mount(m.page); let a = await account(m.page);
  ok('…Account says the same, with the way to remove the copy', /You are no longer in North Quay\./.test(a.text) && a.buttons.includes('Remove North Quay from this device'), a);
  await openPage(m); await m.page.waitForSelector('#orgSwitch', { timeout: 20000 });
  await sheetIs(m.page, 'You are no longer in North Quay', 20000);
  ok('…at the next start it is said again, and the copy is still readable', await hasBooking(m, 'b1', 3000) === true && await hasBooking(m, 'w1', 500) === true);
  await tap(m.page, 'Remove North Quay from this device'); await sheetIs(m.page, 'Remove North Quay from this device?');
  await tap(m.page, 'Keep it');
  await sleep(300);
  ok('"Keep it" keeps it', await m.page.evaluate(() => !!localStorage.getItem('logi-space') && !!window.vdexTeam));
  await m.ctx.close();

  // --- the history alert: not for ever ---
  const raise = () => d.page.evaluate(() => { const x = window.vdexTeam.team._; x.gone = 'alert'; x.alert = { why: 'test', detail: '', at: Date.now() }; x.emit('alert', { ...x.alert }); });
  await raise();
  await sheetIs(d.page, 'North Quay is paused on this device', 15000);
  s = await look(d.page);
  ok('the history alert says what happened, that nothing was deleted, and whom to tell', /This team’s history on the server does not match what this device saw\. Vdex has stopped syncing with it and has deleted nothing\. Tell your admin/.test(s.text) && s.buttons.includes('Remove North Quay from this device'), s);
  ok('…and it has "Check again", the engine’s own recheck()', s.buttons.join() === 'Check again,Remove North Quay from this device' && await d.page.evaluate(() => typeof window.vdexTeam.team.recheck === 'function'), s.buttons);
  // A watch on the engine's own recheck(). It answers by itself only when the case puts an answer in __force: a history
  // that still does not match needs a server that lies, which this spec has not got (spec 133 proves recheck() itself).
  await d.page.evaluate(() => { const t = window.vdexTeam.team, own = t.recheck; window.__checks = []; window.__force = [false]; t.recheck = async () => { if (window.__force.length) { const v = window.__force.shift(); window.__checks.push('forced ' + v); return v; } try { const v = await own(); window.__checks.push(v); return v; } catch (e) { window.__checks.push(e.name + ' ' + e.code); throw e; } }; });
  const said = () => d.page.evaluate(() => { const e = document.querySelector('.sheet .org-out-said'); return e ? e.textContent : null; });
  await tap(d.page, 'Check again'); await tryFor(async () => /still does not match/.test(await said() || ''), 5000);
  ok('…a history that still does not match is said plainly, and nothing changes', await said() === 'It still does not match. Nothing was deleted. Tell your admin.' && (await look(d.page)).buttons.includes('Check again') && await d.page.evaluate(() => window.vdexTeam.team._.gone) === 'alert', await said());
  await d.ctx.setOffline(true);
  await tap(d.page, 'Check again'); await tryFor(async () => /could not check/.test(await said() || ''), 8000);
  ok('…a check that could not be made (no connection: the engine throws) says so, and the alert stays', await said() === 'Vdex could not check just now. Check the connection and try again.' && await d.page.evaluate(() => window.__checks[1] === 'ApiError offline' && window.vdexTeam.team._.gone === 'alert'), [await said(), await d.page.evaluate(() => window.__checks)]);
  await d.ctx.setOffline(false);
  await tap(d.page, 'Check again'); await tryFor(async () => /checks out/.test(await said() || ''), 15000);
  s = await look(d.page);
  ok('…and one that verifies (the engine asks for the whole history and finds this device’s own in it) says the team is syncing again, the button goes, and the alert is cleared', await said() === 'The history checks out now. North Quay is syncing again on this device.' && !s.buttons.includes('Check again') && await d.page.evaluate(() => window.__checks.join() === 'forced false,ApiError offline,true' && window.vdexTeam.team._.gone === ''), [await said(), s.buttons, await d.page.evaluate(() => window.__checks)]);
  ok('no script error (kit@example.com)', real(d).length === 0, real(d));
  await d.ctx.close();

  // --- two tabs of Vdex in a team, a browser that cannot share it, and a copy that has gone ---
  const two = await adminDevice(browser, org, 'tess@example.com', 'Two Tabs');
  await addBooking(two, 'b1', 'TEAM-ONLY first tab'); await settle(two.page);
  const first = two.page, tab2 = await two.ctx.newPage();
  await tab2.goto(URL0 + 'index.html'); await tab2.waitForSelector('#orgSwitch', { timeout: 20000 });
  s = await look(tab2);
  ok('a second tab of the same browser opens the team too', s.sw.name === 'Two Tabs' && s.tabs.includes('Team') && await tab2.evaluate(async () => (await import('./js/store.js')).db.bookings.some(b => b.id === 'b1')), s);
  await addBooking(two, 'b2', 'TEAM-ONLY typed in the first tab');
  r = await tryFor(() => tab2.evaluate(async () => (await import('./js/store.js')).db.bookings.some(b => b.id === 'b2')), 10000);
  ok('…and what one tab writes the other shows', r === true);
  // the history alert in both tabs, and "Check again" in the second: the engine's own recheck() goes through the tab
  // that leads, and the first tab, told only by a change of the log, puts its sheet away and says why
  const alarm = p => p.evaluate(() => { const x = window.vdexTeam.team._; x.gone = 'alert'; x.alert = { why: 'test', detail: '', at: Date.now() }; x.emit('alert', { ...x.alert }); });
  await alarm(first); await alarm(tab2);
  await sheetIs(first, 'Two Tabs is paused on this device', 15000); await sheetIs(tab2, 'Two Tabs is paused on this device', 15000);
  await tap(tab2, 'Check again');
  r = await tryFor(async () => { const t = await tab2.evaluate(() => { const e = document.querySelector('.sheet .org-out-said'); return e ? e.textContent : ''; }); return /checks out/.test(t) && t; }, 15000);
  ok('the alert in two tabs: "Check again" in one says the history checks out', r === 'The history checks out now. Two Tabs is syncing again on this device.', r);
  await noSheet(first, 15000).catch(() => {});
  s = await look(first);
  ok('…and the other tab’s sheet goes by itself, with a line that says so, and both are in the team again', !s.sheet && /The history checks out now\. Two Tabs is syncing again on this device\./.test(s.toast) && await first.evaluate(() => window.vdexTeam.team._.gone === '') && await tab2.evaluate(() => window.vdexTeam.team._.gone === ''), s);
  await tab2.close(); await first.close();
  // the copy gone (the browser cleared it): said at the next start, and the person's own Vdex opens
  const blank = await two.ctx.newPage(); await blank.goto(URL0 + 'privacy.html');
  await blank.evaluate(() => new Promise((res, rej) => { const q = indexedDB.deleteDatabase('logi-team'); q.onsuccess = () => res(); q.onerror = () => rej(q.error); q.onblocked = () => rej(new Error('blocked')); }));
  await blank.close();
  await openPage(two);
  await sheetIs(two.page, 'Your team’s copy is gone', 20000);
  s = await look(two.page);
  ok('a team’s copy that has gone from the device is said in words, with the two ways on', /This device’s copy of your team is gone\. Join again to get it back\./.test(s.text) && s.buttons.join() === 'Join again,Use my own Vdex' && !s.sw && s.tabs.includes('Me'), s);
  await tap(two.page, 'Use my own Vdex'); await noSheet(two.page);
  r = await tryFor(() => two.page.evaluate(() => localStorage.getItem('logi-space') === null), 5000);
  ok('"Use my own Vdex" takes the device out of the team: the next start is a personal one', r === true);
  ok('no script error (two tabs)', real(two).length === 0, real(two));
  await two.ctx.close();
  // a browser without Web Locks: one tab at a time
  const old = await adminDevice(browser, org, 'una@example.com', 'Old Browser', { init: () => { try { Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined, configurable: true }); } catch (e) { /* as it is */ } } });
  const other = await old.ctx.newPage();
  await other.goto(URL0 + 'index.html'); await other.waitForSelector('#rolodex .drum-btn');
  await sheetIs(other, 'Your team is open in another tab', 20000);
  s = await look(other);
  ok('where the browser cannot share a team between tabs, the second tab says so and shows the person’s own Vdex', /Your team is open in another tab of this browser\. This tab shows your own Vdex\./.test(s.text) && !s.sw && s.tabs.includes('Me') && !!(await look(old.page)).sw, s);
  await old.ctx.close();
  // an orphan (§5.4): a team's copy with no mark that the device is in a team (an erase in a tab of an older build
  // leaves one behind) is deleted at the next start; a copy that only holds a sign-in is not one, and stays
  const caches = page => page.evaluate(async () => (await indexedDB.databases()).map(x => x.name).filter(n => n === 'logi-team').length);
  const orphan = await adminDevice(browser, org, 'vic@example.com', 'Left Behind');
  await orphan.page.close(); orphan.page = null;
  const side = await orphan.ctx.newPage(); await side.goto(URL0 + 'privacy.html');
  await side.evaluate(() => localStorage.removeItem('logi-space'));
  ok('(an orphan is made: the mark is gone, and the copy and its offline files are there)', await caches(side) === 1 && await side.evaluate(() => caches.has('logi-org')));
  await side.close();
  await openPage(orphan);
  r = await tryFor(async () => (await caches(orphan.page)) === 0 && !(await orphan.page.evaluate(() => caches.has('logi-org'))), 15000);
  s = await look(orphan.page);
  ok('a team’s copy left behind on a device that is in no team is deleted at the next start, with its offline files, and nothing is shown', r === true && !s.sw && !s.sheet && s.tabs.includes('Me'), [r, s]);
  await orphan.ctx.close();
  const only = await newDevice(browser, { at: 'index.html#team=start' });
  await sheetIs(only.page, 'Start a team');
  await signIn(org, only, 'wyn@example.com');
  await sheetIs(only.page, 'Name your team'); await tap(only.page, 'Not now'); await noSheet(only.page);
  await openPage(only);
  await sleep(3000);
  r = await only.page.evaluate(async () => !!(await (await import('./js/org/api.js')).session()));
  ok('…while a copy that only holds a sign-in is kept at the next start, with the sign-in', await caches(only.page) === 1 && r === true, [await caches(only.page), r]);
  ok('no script error (an orphan)', real(only).length === 0, real(only));
  await only.ctx.close();
}

/* ============================== h: what waits on the server, and what the person does meanwhile ============================== */
// A start, a join or a leave can wait for the server while the person goes on using Vdex; when it ends, nothing they
// are doing in their own Vdex may end up in the team, a screen never says something waits that does not, and "Stay in
// the team" means it.
const crewForm = async (page, name) => { await page.evaluate(() => window.logiGo('crew')); await sleep(600); await page.locator('#app button', { hasText: 'Add a contact' }).first().click(); await page.waitForSelector('.sheet input[data-key=name]'); await page.fill('.sheet input[data-key=name]', name); };
const saveForm = async page => { await page.locator('.sheet').last().locator('button', { hasText: /^Save$/ }).first().click(); await sleep(800); };
const crewIn = page => page.evaluate(async () => { const st = await import('./js/store.js'), T = window.vdexTeam; return { shown: st.spaceShown(), mine: st.personalDb().crew.map(c => c.name), team: T && T.team && T.team.db ? (T.team.db.crew || []).map(c => c.name) : [], sheets: [...document.querySelectorAll('.sheet')].map(x => x.getAttribute('aria-label')), typed: (document.querySelector('.sheet input[data-key=name]') || {}).value }; });
const startsSent = d => d.requests.filter(q => q === 'POST /org/teams').length;
const startPending = page => page.evaluate(async () => (await import('./js/org/space.js')).start.pending());
const heldNames = page => page.evaluate(async () => (await import('./js/org/api.js')).held.names());
// Through the screens to "Starting your team", with POST /org/teams answered by `answer`; `close`: then Close.
async function toStarting(org, d, email, name, answer, { close = true } = {}) {
  await sheetIs(d.page, 'Start a team'); await freshTrial(org, email); await signIn(org, d, email);
  await sheetIs(d.page, 'Name your team'); await d.page.fill('#org-name', name); await tap(d.page, 'Continue');
  await sheetIs(d.page, 'Your recovery key');
  const key = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back');
  await d.ctx.route('**/org/teams', answer);
  await d.page.fill('#org-key-back', key); await tap(d.page, 'Check it');
  if (!close) return;
  await sheetIs(d.page, 'Starting your team');
  await tryFor(async () => /Could not reach Vdex/.test((await look(d.page)).text), 12000);
  await tap(d.page, 'Close'); await noSheet(d.page);
}
const lose = r0 => r0.abort();
const refuseWith = code => r0 => r0.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: code }) });
// Each part runs to its end or says where it stopped, and the next part runs either way.
const part = async (name, fn) => { try { await fn(); } catch (e) { ok(name + ': the part ran to its end', false, String((e && e.stack) || e).slice(0, 600)); } };
async function heldGroup(browser, org) {
  let r, s, a, sent;
  await part('a start behind a form', async () => {
  // --- a start that waits, its screen closed, and the person typing in their own Vdex when it goes through ---
  const p = await newDevice(browser, { at: 'index.html#team=start' });
  await toStarting(org, p, 'pia@example.com', 'Held Start', lose);
  await crewForm(p.page, 'PERSONAL-ONLY Sam');
  await p.ctx.unroute('**/org/teams', lose);
  await p.page.evaluate(() => dispatchEvent(new Event('online')));
  await p.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await sleep(800);
  r = await crewIn(p.page); s = await look(p.page);
  ok('a start that goes through after its screen was closed does not put the team on show: the person’s own Vdex stays, the form they are typing in is as it was, and a line says where the team is', r.shown === null && r.sheets.includes('Add a contact') && r.typed === 'PERSONAL-ONLY Sam' && s.sw.name === 'My Vdex' && /Held Start is ready\. Use the switch at the top to open it\./.test(s.toast), [r, s.sw, s.toast]);
  await saveForm(p.page); r = await crewIn(p.page);
  ok('…what they save there is saved in their own Vdex, never in the team', r.mine.includes('PERSONAL-ONLY Sam') && !r.team.includes('PERSONAL-ONLY Sam'), r);
  ok('no script error (a start behind a form)', real(p).length === 0, real(p));
  await p.ctx.close();
  });

  await part('a slow team behind a form', async () => {
  // --- a team that takes longer to open than a start waits for, with the person in a form of their own meanwhile ---
  const q = await adminDevice(browser, org, 'quill@example.com', 'Slow Open', { blockSw: true });
  const slowEngine = async r0 => { await sleep(3500); try { await r0.continue(); } catch (e) { /* page gone */ } };
  await q.ctx.route('**/js/org/space.js', slowEngine);
  await openPage(q);
  await crewForm(q.page, 'PERSONAL-ONLY Kim');
  await q.page.waitForSelector('#orgSwitch', { timeout: 30000 }); await sleep(800);
  r = await crewIn(q.page); s = await look(q.page);
  ok('a team that finishes opening after the app was drawn, while a form of the person’s own is open: it waits behind the switch, the form is as it was, and a line says so (by the team’s name once the device has read it)', r.shown === null && r.typed === 'PERSONAL-ONLY Kim' && s.sw.name === 'My Vdex' && /(Slow Open|Your team) is open\. Use the switch at the top to show it\./.test(s.toast), [r, s.sw, s.toast]);
  await saveForm(q.page); r = await crewIn(q.page);
  ok('…what is saved goes into their own Vdex', r.mine.includes('PERSONAL-ONLY Kim') && !r.team.includes('PERSONAL-ONLY Kim'), r);
  await q.ctx.unroute('**/js/org/space.js', slowEngine);
  await q.ctx.close();
  });

  await part('a start finished at the next start', async () => {
  // --- a start still waiting when Vdex was closed, finished at the next start: shown when nothing is open over the
  // app (as the switch would show it), behind the switch while the person is in a form of their own ---
  const g = await newDevice(browser, { at: 'index.html#team=start' });
  await toStarting(org, g, 'gwen@example.com', 'Next Start', lose);
  await openPage(g); await sleep(2500);
  await g.ctx.unroute('**/org/teams', lose);
  await g.page.evaluate(() => dispatchEvent(new Event('online')));
  await g.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await sleep(800);
  r = await crewIn(g.page); s = await look(g.page);
  ok('a start finished at the next start, with nothing open over the app: the team is shown, and a line says it is ready', r.shown !== null && s.sw.name === 'Next Start' && /Next Start is ready\./.test(s.toast) && !/Use the switch/.test(s.toast) && !s.sheet, [r, s.sw, s.toast, s.sheet]);
  ok('no script error (a start finished at the next start)', real(g).length === 0, real(g));
  await g.ctx.close();
  const k = await newDevice(browser, { at: 'index.html#team=start' });
  await toStarting(org, k, 'kai@example.com', 'Next Behind', lose);
  await openPage(k); await sleep(2500);
  await crewForm(k.page, 'PERSONAL-ONLY Lou');
  await k.ctx.unroute('**/org/teams', lose);
  await k.page.evaluate(() => dispatchEvent(new Event('online')));
  await k.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await sleep(800);
  r = await crewIn(k.page); s = await look(k.page);
  ok('…and with a form of the person’s own open: the team waits behind the switch, the form is as it was, and a line says where the team is', r.shown === null && r.typed === 'PERSONAL-ONLY Lou' && s.sw.name === 'My Vdex' && /Next Behind is ready\. Use the switch at the top to open it\./.test(s.toast), [r, s.sw, s.toast]);
  await saveForm(k.page); r = await crewIn(k.page);
  ok('…what is saved goes into their own Vdex', r.mine.includes('PERSONAL-ONLY Lou') && !r.team.includes('PERSONAL-ONLY Lou'), r);
  await k.ctx.close();
  });

  await part('starts refused', async () => {
  // --- a start the server refuses for good: said, thrown away, and the ways on are offered again ---
  const n = await newDevice(browser, { at: 'index.html#team=start' });
  await toStarting(org, n, 'nia@example.com', 'Never Team', refuseWith('beta'), { close: false });
  await sheetIs(n.page, 'Your team could not be started', 15000);
  s = await look(n.page);
  ok('a start the server refuses for good says why, and that nothing of it was kept', /Teams are not open to everyone yet, and this address is not on the list\. Nothing of it was kept: you can start a team again, or join one\./.test(s.text) && await startPending(n.page) === false, s.text);
  await tap(n.page, 'Close'); await noSheet(n.page);
  await mount(n.page); a = await account(n.page);
  ok('…Account offers Start a team and Join a team again', a.buttons.join() === 'Start a team,Join a team,Delete my organisation sign-in', a);
  sent = startsSent(n);
  await openPage(n); await sleep(2500);
  ok('…and the next start sends nothing', startsSent(n) === sent && !(await look(n.page)).sw, [startsSent(n), sent]);
  await n.ctx.unroute('**/org/teams');
  // refused for good at a later start, behind no screen
  const n2 = await newDevice(browser, { at: 'index.html#team=start' });
  await toStarting(org, n2, 'noa@example.com', 'Later Refused', lose);
  await n2.ctx.unroute('**/org/teams', lose);
  const terms = refuseWith('terms'); await n2.ctx.route('**/org/teams', terms);
  await openPage(n2);
  await tryFor(async () => /Your team could not be started/.test((await look(n2.page)).toast), 15000);
  s = await look(n2.page);
  ok('a waiting start refused for good at the next start: said once, and thrown away', /Your team could not be started\. This Vdex is out of date for teams\..*Nothing of it was kept/.test(s.toast) && await tryFor(async () => (await startPending(n2.page)) === false, 5000) === true, s.toast);
  sent = startsSent(n2);
  await openPage(n2); await sleep(2500);
  ok('…the start after it sends nothing', startsSent(n2) === sent, [startsSent(n2), sent]);
  await n2.ctx.close();
  // a waiting start thrown away on the person's word, in Account
  await n.page.evaluate(() => import('./js/org/first-use.js').then(m0 => { m0.open('start'); }));
  await toStarting(org, n, 'nia@example.com', 'Never Team', lose);
  await mount(n.page); a = await account(n.page);
  ok('a start that waits: Account says so, and offers to finish it, to join a team instead, or to throw it away', /A team you started is saved on this device and is not on Vdex’s server yet\./.test(a.text) && a.buttons.join() === 'Finish starting it,Join a team,Discard this team,Delete my organisation sign-in', a);
  await press(n.page, 'Discard this team'); await sheetIs(n.page, 'Throw away this team?');
  s = await look(n.page);
  ok('…throwing it away is asked once more, and says what the recovery key still does', /If it did reach Vdex’s server after all, the recovery key you wrote down still lets you back in to it\./.test(s.text) && s.buttons.join() === 'Throw it away,Keep it', s);
  await tap(n.page, 'Throw it away'); await noSheet(n.page);
  sent = startsSent(n);
  await n.ctx.unroute('**/org/teams', lose);
  await n.page.evaluate(() => dispatchEvent(new Event('online'))); await sleep(2500);
  a = await account(n.page); s = await look(n.page);
  const cache = await n.page.evaluate(async () => { const idb = await import('./js/org/idb.js'); return { exists: await idb.exists(), names: (await indexedDB.databases()).map(d => d.name).filter(x => /^logi-team/.test(x)) }; });
  ok('…then nothing waits, nothing more is sent or said, and Account offers Start a team again', await startPending(n.page) === false && startsSent(n) === sent && !s.sw && !/could not be started/.test(s.toast) && /^This Vdex is personal\./.test(a.text) && a.buttons.includes('Start a team'), [startsSent(n), sent, s.toast, a]);
  ok('…and the team\'s cache on this device, which held nothing but that start, is deleted with it (the engine\'s start.discard()) (rulings-7, 3)', cache.exists === false && cache.names.length === 0, cache);
  ok('no script error (starts refused)', real(n).length === 0, real(n));
  await n.ctx.close();
  });

  // --- leaving, held offline, and "Stay in the team"; then the history alert, and joins that wait (one team) ---
  const ad = await adminDevice(browser, org, 'quin@example.com', 'Stay Team');
  const m = await memberDevice(browser, org, ad, 'rae@example.com', { name: 'Rae' });
  await tryFor(async () => (await look(m.page)).sw.name === 'Stay Team', 15000);
  const token = await m.page.evaluate(async () => (await (await import('./js/org/api.js')).session()).token);
  await mount(m.page); a = await account(m.page);
  ok('Account for a member reads as words, with no stray "null" in it', /^Stay Team You are a member\./.test(a.text) && !/null/.test(a.text), a.text);
  const leaveOffline = async () => { await m.ctx.setOffline(true); await press(m.page, 'Leave team'); await sheetIs(m.page, 'Leave Stay Team?'); await m.page.locator('.sheet').last().locator('.sheet-body button.btn.danger', { hasText: 'Leave team' }).click(); await tryFor(async () => (await look(m.page)).said, 12000); };
  const stillIn = async () => { await m.ctx.setOffline(false); await m.page.evaluate(() => dispatchEvent(new Event('online'))); await sleep(6000); const x = await m.page.evaluate(() => ({ space: !!localStorage.getItem('logi-space'), sw: !!document.getElementById('orgSwitch') })); x.held = await heldNames(m.page); x.me = (await org.fetch('/org/me', { token })).body; return x; };
  await part('leaving, taken back', async () => {
  await leaveOffline();
  await tap(m.page, 'Stay in the team'); await noSheet(m.page);
  await tryFor(async () => /still in/.test((await look(m.page)).toast), 5000);
  s = await look(m.page);
  ok('offline, "Stay in the team" takes back a leave that waits, and says so', /You are still in Stay Team\. The leave was cancelled\./.test(s.toast), s.toast);
  r = await stillIn();
  ok('…once the connection is back the member is still in the team, on this device and on Vdex’s server, and nothing waits to leave', r.space && r.sw && !r.held.includes('leave') && !!(r.me && r.me.in), r);
  await leaveOffline();
  await closeSheet(m.page); await noSheet(m.page);
  await tryFor(async () => /waiting for the connection/.test((await account(m.page)).text), 5000);
  a = await account(m.page);
  ok('closed with its ✕, the leave goes on waiting: Account says so, with "Stay in the team" where Leave team was', /Leaving Stay Team is waiting for the connection\./.test(a.text) && a.buttons.includes('Stay in the team') && !a.buttons.includes('Leave team'), a);
  await press(m.page, 'Stay in the team');
  r = await stillIn();
  await openPage(m); await sleep(3000);
  r.after = await m.page.evaluate(() => !!localStorage.getItem('logi-space') && !!document.getElementById('orgSwitch'));
  ok('…and "Stay in the team" there takes it back too, for this start and the next', r.space && r.sw && r.after && !r.held.includes('leave') && !!(r.me && r.me.in), r);
  });
  // A leave held when Vdex was last closed goes on by itself at the next start; while it still waits there, Account's
  // "Stay in the team" stops it too (the engine's leave.cancel()) (rulings-7, 3).
  await part('a leave held from an earlier start, taken back', async () => {
  // (the leave cannot reach the server meanwhile, as without a connection: the page's own requests to the log fail,
  // whatever answers them; the member writes nothing else meanwhile)
  await m.ctx.addInitScript(() => {
    const f0 = window.fetch;
    window.fetch = function (input, init) {
      const url = String((input && input.url) || input).split('?')[0], method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if (method === 'POST' && /\/org\/.*\/log$/.test(url) && localStorage.getItem('test-no-log')) { localStorage.setItem('test-no-log', String(Number(localStorage.getItem('test-no-log')) + 1)); return Promise.reject(new TypeError('Failed to fetch')); }
      return f0.apply(this, arguments);
    };
  });
  await mount(m.page); await tryFor(async () => (await account(m.page)).buttons.includes('Leave team'), 10000);
  await leaveOffline();
  await closeSheet(m.page); await noSheet(m.page);
  // The page being closed was opened before that block, so it is given one of its own (which counts nothing: the count
  // is the next start's). page.close() returns while Chromium can still run the closed page for a moment, and no longer
  // offline (the emulation goes with the page's DevTools session): it hears `online`, its held leave goes out, and the
  // member is out of the team before the next start opens. A closed tab does not do that in a real browser.
  await m.page.evaluate(() => {
    const f0 = window.fetch;
    window.fetch = function (input, init) {
      const url = String((input && input.url) || input).split('?')[0], method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      return method === 'POST' && /\/org\/.*\/log$/.test(url) ? Promise.reject(new TypeError('Failed to fetch')) : f0.apply(this, arguments);
    };
  });
  await m.page.evaluate(() => localStorage.setItem('test-no-log', '1')); await m.page.close();   // (Vdex is closed while the leave waits)
  await m.ctx.setOffline(false);
  await openPage(m); await m.page.waitForSelector('#orgSwitch', { timeout: 20000 }).catch(() => {});
  await mount(m.page);
  await tryFor(async () => /waiting for the connection/.test((await account(m.page)).text), 10000);
  a = await account(m.page); const stopped = await m.page.evaluate(() => Number(localStorage.getItem('test-no-log')) - 1);
  ok('a leave held when Vdex was last closed, still waiting at this start: Account says so, with "Stay in the team" where Leave team was (rulings-7, 3)', stopped >= 1 && /Leaving Stay Team is waiting for the connection\. You will leave it when the connection is back\./.test(a.text) && a.buttons.includes('Stay in the team') && !a.buttons.includes('Leave team'), [stopped, a]);
  await press(m.page, 'Stay in the team');
  await tryFor(async () => /still in/.test((await look(m.page)).toast), 5000);
  s = await look(m.page);
  await m.page.evaluate(() => localStorage.removeItem('test-no-log'));
  r = await stillIn();
  ok('…and it stops that leave: it says so, and with the connection back the member is still in the team, on this device and on Vdex’s server, and nothing waits to leave', /You are still in Stay Team\. The leave was cancelled\./.test(s.toast) && r.space && r.sw && !r.held.includes('leave') && !!(r.me && r.me.in), [s.toast, r]);
  });
  await m.ctx.setOffline(false);
  if (!(await m.page.evaluate(() => !!window.vdexTeam).catch(() => false))) { await openPage(m); await m.page.waitForSelector('#orgSwitch', { timeout: 20000 }).catch(() => {}); }

  await part('leaving under the history alert', async () => {
  // --- the history alert: no Leave team, and a leave on its way meets it ---
  const raise = page => page.evaluate(() => { const x = window.vdexTeam.team._; x.gone = 'alert'; x.alert = { why: 'test', detail: '', at: Date.now() }; x.emit('alert', { ...x.alert }); });
  await raise(m.page);
  await sheetIs(m.page, 'Stay Team is paused on this device', 15000); await closeSheet(m.page); await noSheet(m.page);
  await mount(m.page); await sleep(500); a = await account(m.page);
  ok('while the history alert is up Account offers no Leave team (this device can send no leaving), and says the address is still in the team on the server', !a.buttons.includes('Leave team') && /You are still in Stay Team on Vdex’s server\. To leave it, Check again first, or ask your admin to remove you\./.test(a.text) && a.buttons.includes('Remove Stay Team from this device'), a);
  await m.page.evaluate(() => { window.vdexTeam.team._.gone = ''; dispatchEvent(new Event('org-change')); }); await sleep(500);
  await press(m.page, 'Leave team'); await sheetIs(m.page, 'Leave Stay Team?');
  await raise(m.page); await sleep(300);
  await m.page.locator('.sheet').last().locator('.sheet-body button.btn.danger', { hasText: 'Leave team' }).click();
  await sheetIs(m.page, 'Remove Stay Team from this device?', 10000);
  s = await look(m.page); r = (await org.fetch('/org/me', { token })).body;
  ok('…an alert that came up while Leave team was open: no "You have left", the copy’s removal is asked instead, and the address is still in the team on the server', !/You have left/.test(s.toast) && !!(r && r.in), [s.toast, r]);
  await tap(m.page, 'Keep it');
  ok('no script error (leaving)', real(m).length === 0, real(m));
  });
  await m.ctx.close();

  await part('a join refused at a start', async () => {
  // --- a join that waits, refused for good at a later start ---
  await ad.page.evaluate(() => window.vdexTeam.team.admin.settings({ admit: 'strict' })); await settle(ad.page);
  const inv = await invite(ad, 'uma@example.com'); await settle(ad.page);
  const x = await newDevice(browser, { at: 'index.html#team=join' });
  await sheetIs(x.page, 'Join a team'); await signIn(org, x, 'uma@example.com');
  await sheetIs(x.page, 'You are invited'); await tap(x.page, 'Join'); await sheetIs(x.page, 'Waiting for your admin', 20000);
  await tap(x.page, 'Close'); await noSheet(x.page);
  await mount(x.page); a = await account(x.page);
  ok('a join that waits: Account says so in words that are true in a team of either kind', /This device is waiting to be let in to a team\. Vdex tells you when it is in\./.test(a.text) && a.buttons.includes('Cancel my request'), a);
  await x.page.close(); x.page = null;
  await ad.page.evaluate(mid => window.vdexTeam.team.admin.uninvite(mid), inv.mid); await settle(ad.page);
  await openPage(x);
  await tryFor(async () => /not let in/.test((await look(x.page)).toast), 15000);
  s = await look(x.page);
  await mount(x.page); a = await account(x.page);
  r = await x.page.evaluate(async () => (await import('./js/org/space.js')).join.pending());
  ok('…the invitation withdrawn meanwhile: the next start says the device was not let in, the request is taken back, and Account no longer says it waits', /This device was not let in to the team\. Ask your admin\./.test(s.toast) && r === null && !/waiting/.test(a.text) && a.buttons.includes('Join a team'), [s.toast, r, a]);
  await x.ctx.close();
  });

  await part('a start and a join both waiting', async () => {
  // --- a start that waits does not hold back a join that waits ---
  await invite(ad, 'val@example.com'); await settle(ad.page);
  await ad.page.close(); ad.page = null;
  const y = await newDevice(browser, { at: 'index.html#team=join' });
  await sheetIs(y.page, 'Join a team'); await signIn(org, y, 'val@example.com');
  await sheetIs(y.page, 'You are invited'); await tap(y.page, 'Join'); await sheetIs(y.page, 'Waiting for your admin', 20000);
  await tap(y.page, 'Close'); await noSheet(y.page);
  await y.page.evaluate(async () => { const sp = await import('./js/org/space.js'), d0 = await sp.start.draft({ name: 'Both At Once', email: 'val@example.com' }); await sp.start.confirm(d0.secret); });
  await y.ctx.route('**/org/teams', lose);
  const mark = y.requests.length;
  await openPage(y);
  r = await tryFor(async () => y.requests.slice(mark).includes('POST /org/join'), 10000);
  ok('at a start with both a team being started (that cannot reach the server) and a join waiting, the join is taken up again too', r === true && y.requests.slice(mark).includes('POST /org/teams'), y.requests.slice(mark).filter(q => /\/org\/(join|teams)/.test(q)));
  await y.ctx.close();
  });
  await ad.ctx.close();
}

/* ============================== g: small screens, large text, and the store and desktop apps ============================== */
// What does not fit: a page or a sheet that scrolls sideways, a control or a line that runs off the screen, a target too small to tap.
const fits = (page, sel = '') => page.evaluate(q => {
  const out = [], W = innerWidth, sheets = [...document.querySelectorAll('.sheet')], top = sheets[sheets.length - 1], scope = q ? document.querySelector(q) : top;
  if (document.documentElement.scrollWidth > W + 1) out.push('the page scrolls sideways (' + document.documentElement.scrollWidth + ')');
  if (!scope) return out.concat('nothing to look at');
  const body = scope.querySelector('.sheet-body'); if (body && body.scrollWidth > body.clientWidth + 1) out.push('the sheet scrolls sideways');
  for (const el of scope.querySelectorAll('button, input, a, p, label, h2, strong, .org-key, .org-key-group, .org-code')) { if (!el.offsetParent) continue; const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) out.push((el.id || el.className || el.tagName) + ' runs ' + Math.round(r.left) + ' to ' + Math.round(r.right)); }
  for (const el of scope.querySelectorAll('.sheet-body button, .sheet-body input:not([type=checkbox]), .org-menu-item')) { if (!el.offsetParent) continue; const r = el.getBoundingClientRect(); if (r.height < 40) out.push('a small target: ' + (el.textContent || el.id).trim().slice(0, 24) + ' (' + Math.round(r.height) + ' px)'); }
  return out;
}, sel);
const xl = () => { try { localStorage.setItem('logi-prefs', JSON.stringify({ text: 'xlarge' })); } catch (e) {} };
async function smallGroup(browser, org) {
  const step = async (d, name, sel) => { const bad = await fits(d.page, sel); ok('320 px, Extra large text: "' + name + '" fits', bad.length === 0, bad); };
  // --- starting a team on a 320 px phone with Extra large text ---
  const d = await newDevice(browser, { width: 320, height: 640, tour: false, touch: true, init: xl });
  await sheetIs(d.page, 'How will you use Vdex?');
  ok('(the text really is Extra large)', await d.page.evaluate(() => document.documentElement.dataset.text === 'xlarge' && parseFloat(getComputedStyle(document.querySelector('.sheet-body p, .sheet-body span')).fontSize) > 16), await d.page.evaluate(() => [document.documentElement.dataset.text, getComputedStyle(document.querySelector('.sheet-body p, .sheet-body span')).fontSize]));
  await step(d, 'How will you use Vdex?');
  await tap(d.page, 'Organisation'); await sheetIs(d.page, 'Organisation'); await step(d, 'Organisation');
  await tap(d.page, 'Start a team'); await sheetIs(d.page, 'Start a team'); await step(d, 'Start a team');
  await freshTrial(org, 'mia@example.com');
  let after = Date.now();
  await d.page.fill('#org-email', 'mia@example.com'); await d.page.check('#org-agree'); await tap(d.page, 'Email me a code');
  await sheetIs(d.page, 'Check your email'); await step(d, 'Check your email');
  await d.page.fill('#org-code', await org.codeFor('mia@example.com', { after })); await tap(d.page, 'Continue');
  await sheetIs(d.page, 'Name your team'); await step(d, 'Name your team');
  await d.page.fill('#org-name', 'Wide Angle Weddings & Corporate Films'); await tap(d.page, 'Continue');
  await sheetIs(d.page, 'Your recovery key'); await step(d, 'Your recovery key');
  const secret = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(d.page, 'Print');
  ok('Print asks the browser to print (the page is the key alone)', await d.page.evaluate(() => window.__printed) === 1);
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back'); await step(d, 'Type the recovery key back');
  await d.page.fill('#org-key-back', secret); await tap(d.page, 'Check it');
  await d.page.waitForSelector('#orgSwitch', { timeout: 30000 }); await noSheet(d.page);
  let r = await d.page.evaluate(() => { const sw = document.getElementById('orgSwitch'), vis = el => getComputedStyle(el).display !== 'none', box = sw.getBoundingClientRect(), top = document.querySelector('header.top').getBoundingClientRect(); return { name: vis(sw.querySelector('.org-switch-name')), chip: vis(sw.querySelector('.org-switch-chip')), chipText: sw.querySelector('.org-switch-chip').textContent, in: box.left >= 0 && box.right <= innerWidth && box.height >= 40, topWide: document.querySelector('header.top').scrollWidth > top.width + 1, label: sw.getAttribute('aria-label'), wide: document.documentElement.scrollWidth > innerWidth + 1 }; });
  ok('at 320 px the switch is the team’s first letter in a chip, with its full name in its label; the top bar still fits', !r.name && r.chip && r.chipText === 'W' && r.in && !r.topWide && !r.wide && /^Showing Wide Angle Weddings & Corporate Films\./.test(r.label), r);
  await d.page.tap('#orgSwitch'); await d.page.waitForSelector('.org-menu');
  await step(d, 'the switch’s menu, with a long team name', '.org-menu');
  r = await d.page.evaluate(() => { const b = document.querySelector('.org-menu').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; });
  ok('…the menu stays on the screen', r === true);
  await d.page.keyboard.press('Escape');
  await mount(d.page); await step(d, 'Account in a team', '#test-account');
  await d.page.setViewportSize({ width: 361, height: 640 });
  r = await d.page.evaluate(() => getComputedStyle(document.querySelector('#orgSwitch .org-switch-name')).display !== 'none' && getComputedStyle(document.querySelector('#orgSwitch .org-switch-chip')).display === 'none' && document.documentElement.scrollWidth <= innerWidth + 1);
  await d.page.setViewportSize({ width: 360, height: 640 });
  const at360 = await d.page.evaluate(() => getComputedStyle(document.querySelector('#orgSwitch .org-switch-name')).display === 'none' && getComputedStyle(document.querySelector('#orgSwitch .org-switch-chip')).display !== 'none' && document.documentElement.scrollWidth <= innerWidth + 1);
  ok('the name gives way to the chip at 360 px and narrower, not before', r === true && at360 === true, [r, at360]);
  await d.page.setViewportSize({ width: 1280, height: 800 });
  r = await d.page.evaluate(() => { const sw = document.getElementById('orgSwitch'), b = sw.getBoundingClientRect(), se = document.getElementById('topSearch').getBoundingClientRect(); return { name: getComputedStyle(sw.querySelector('.org-switch-name')).display !== 'none', before: b.right <= se.left + 1, wide: document.documentElement.scrollWidth > innerWidth + 1 }; });
  ok('at desktop width the switch shows the name, beside the search', r.name && r.before && !r.wide, r);
  await d.page.setViewportSize({ width: 320, height: 640 });

  // --- joining on a 320 px phone with Extra large text ---
  await invite(d, 'noor@example.com', { name: 'Noor' });
  const m = await newDevice(browser, { width: 320, height: 640, touch: true, init: xl, at: 'index.html#team=join' });
  await sheetIs(m.page, 'Join a team'); await step(m, 'Join a team');
  await signIn(org, m, 'noor@example.com');
  await sheetIs(m.page, 'You are invited'); await step(m, 'You are invited');
  await tap(m.page, 'Join');
  await m.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(m.page);
  await mount(m.page); await step(m, 'Account for a member', '#test-account');
  await press(m.page, 'Leave team'); await sheetIs(m.page, 'Leave Wide Angle Weddings & Corporate Films?'); await step(m, 'Leave team');
  await m.ctx.close();
  const d2 = await newDevice(browser, { width: 320, height: 640, touch: true, init: xl, at: 'index.html#team=join' });
  await sheetIs(d2.page, 'Join a team');
  await signIn(org, d2, 'mia@example.com');
  await sheetIs(d2.page, 'Approve this device'); await step(d2, 'Approve this device (the safety code)');
  await tap(d2.page, 'I have the recovery key'); await sheetIs(d2.page, 'Your recovery key'); await step(d2, 'Your recovery key (typing it in)');
  await d2.ctx.close();
  // an out-of-team sheet at 320 px
  await d.page.evaluate(() => { const x = window.vdexTeam.team._; x.gone = 'alert'; x.alert = { why: 'test', detail: '', at: Date.now() }; x.emit('alert', { ...x.alert }); });
  await sheetIs(d.page, 'Wide Angle Weddings & Corporate Films is paused on this device', 15000); await step(d, 'the history alert');
  ok('no script error (320 px)', real(d).length === 0, real(d));

  // --- desktop width: the first screens ---
  const wide = await newDevice(browser, { width: 1280, height: 800, tour: false });
  await sheetIs(wide.page, 'How will you use Vdex?');
  let bad = await fits(wide.page);
  await tap(wide.page, 'Organisation'); await sheetIs(wide.page, 'Organisation'); bad = bad.concat(await fits(wide.page));
  await tap(wide.page, 'Start a team'); await sheetIs(wide.page, 'Start a team'); bad = bad.concat(await fits(wide.page));
  ok('at desktop width the question and the first screens fit', bad.length === 0, bad);
  await wide.ctx.close();

  // --- the Google Play app, while the store apps may only join ---
  const noBuy = t => !/[£$€]\s?\d|\bBuy\b|\bprice|per month|per year|seats?\b/i.test(t);
  const play = await newDevice(browser, { tour: false, at: 'index.html?src=play', touch: true });
  await sheetIs(play.page, 'How will you use Vdex?');
  let s = await look(play.page);
  ok('in the Google Play app the question offers Personal and Join a team, and nothing about starting or buying', s.buttons.join() === 'Personal,Join a team' && !/Start a team/.test(s.text) && noBuy(s.text), s);
  await tap(play.page, 'Join a team'); await sheetIs(play.page, 'Join a team');
  s = await look(play.page);
  ok('…Join a team opens the join screen', /Type the email address your admin invited\./.test(s.text) && noBuy(s.text), s.text);
  await invite(d, 'pia@example.com', { name: 'Pia' }).catch(() => null);
  await play.ctx.close();
  const play2 = await newDevice(browser, { at: 'index.html?src=play#team=start' });
  await sheetIs(play2.page, 'Start a team');
  s = await look(play2.page);
  ok('…a link to start a team says a team can’t be started in this app, and offers to join', /A team can’t be started in this app\. Start it in Vdex on a computer, then join it here\./.test(s.text) && s.buttons.join() === 'Join a team,Close' && !play2.page.url().includes('team='), s);
  r = await play2.page.evaluate(async () => { const w = await import('./js/org/where.js'); return { app: w.app(), store: w.storeApp(), start: w.mayStart(), sell: w.maySell() }; });
  ok('…the app is known as the Play app: no starting, no selling', r.app === 'play' && r.store && !r.start && !r.sell, r);
  await play2.ctx.close();
  // the iPhone app
  const ios = await newDevice(browser, { tour: false, touch: true, init: () => { const plug = new Proxy({}, { get: (t, k) => (k === 'addListener' ? async () => ({ remove() {} }) : k === 'then' ? undefined : async () => ({})) }); window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: new Proxy({}, { get: () => plug }) }; } });
  await sheetIs(ios.page, 'How will you use Vdex?');
  s = await look(ios.page); r = await ios.page.evaluate(async () => { const w = await import('./js/org/where.js'); return { app: w.app(), start: w.mayStart(), sell: w.maySell() }; });
  ok('in the iPhone app the same: Personal and Join a team', s.buttons.join() === 'Personal,Join a team' && noBuy(s.text) && r.app === 'ios' && !r.start && !r.sell, [s, r]);
  await ios.ctx.close();

  // --- the server lets the store apps start teams (ORG_APPS=on): no app release needed ---
  await org.set({ vars: { ...VARS, ORG_APPS: 'on' } });
  try {
    const p3 = await newDevice(browser, { tour: false, at: 'index.html?src=play', touch: true });
    await sheetIs(p3.page, 'How will you use Vdex?');
    s = await look(p3.page);
    ok('with the server’s switch on, the Play app’s question offers Organisation', s.buttons.join() === 'Personal,Organisation' && /"apps":"on"/.test(s.status || ''), s);
    await tap(p3.page, 'Organisation'); await sheetIs(p3.page, 'Organisation');
    s = await look(p3.page);
    ok('…with Start a team (a trial) and Join a team, and still no price', s.buttons.join() === 'Start a team,Join a team,Back' && noBuy(s.text), s);
    await tap(p3.page, 'Start a team'); await sheetIs(p3.page, 'Start a team');
    await p3.ctx.route('**/org/teams/check', async r0 => { const res = await r0.fetch(), b = await res.json(); b.trial = 'used'; await r0.fulfill({ response: res, json: b }); });
    await signIn(org, p3, 'quin@example.com');
    await sheetIs(p3.page, 'Name your team');
    s = await look(p3.page);
    ok('…an address whose trial is used is told so with the one sentence the store apps have about buying', /This address has had its free trial\. This team’s subscription is managed by its admin\. It can’t be bought or changed in this app\./.test(s.text) && !/pay/i.test(s.text) && noBuy(s.text), s.text);
    ok('…the server is told which app signed in', p3.posts.some(b => /"kind":"play"/.test(b)), p3.posts.map(b => b.slice(0, 200)));
    await p3.ctx.close();
  } finally { await org.set({ vars: VARS }); }

  // --- the desktop app: told by its own flag, and asks the server before it shows anything ---
  const desk = flag => st => { window.vdexDesktop = { platform: 'linux', org: st, updateState: async () => ({ status: 'current' }), checkForUpdates: async () => ({}), onStatus: () => () => {}, licence: { state: async () => ({ mode: 'paid' }), onChange: () => () => {}, code: async () => '', buy: async () => true, recheck: async () => ({ mode: 'paid' }), enter: async () => ({}), release: async () => ({ mode: 'paid' }) } }; };
  const off = await newDevice(browser, { tour: false, wait: '.tour', setup: ctx => ctx.addInitScript(desk(), false) });
  await sleep(1500);
  r = await off.page.evaluate(() => ({ org: !!window.vdexOrg, status: localStorage.getItem('vdex-org-status') }));
  ok('a desktop app without the organisation part asks nothing and shows nothing', !r.org && r.status === null && !off.requests.some(q => /\/org\//.test(q)) && !(await look(off.page)).sheet, [r, off.requests.filter(q => /\/org\//.test(q))]);
  await off.ctx.close();
  const on = await newDevice(browser, { tour: false, setup: ctx => ctx.addInitScript(desk(), true) });
  await sheetIs(on.page, 'How will you use Vdex?');
  s = await look(on.page); r = await on.page.evaluate(async () => (await import('./js/org/where.js')).app());
  ok('one with it asks Vdex’s server whether teams are on, and then asks the question, with Organisation', on.requests.some(q => q === 'GET /org/status') && s.buttons.join() === 'Personal,Organisation' && /"mode":"on"/.test(s.status || '') && r === 'desktop' && !s.tour, [s, r]);
  await on.ctx.close(); await d.ctx.close();
}

// Two tabs of one device (review of X2): a leave held in one tab, and "Stay in the team" pressed in the other. The
// mark both tabs read is the one that is stopped: neither tab sends the leave once the connection is back.
async function twoTabGroup(browser, org) {
  const ad = await adminDevice(browser, org, 'zed@example.com', 'Two Tab Team');
  const m = await memberDevice(browser, org, ad, 'yan@example.com', { name: 'Yan' });
  await tryFor(async () => (await look(m.page)).sw.name === 'Two Tab Team', 15000);
  const token = await m.page.evaluate(async () => (await (await import('./js/org/api.js')).session()).token);
  const A = m.page, B = await m.ctx.newPage(), errs = [];
  B.on('console', x => { if (x.type() === 'error') errs.push(x.text()); }); A.on('console', x => { if (x.type() === 'error') errs.push(x.text()); });
  await B.goto(URL0); await B.waitForSelector('#rolodex .drum-btn'); await B.waitForSelector('#orgSwitch', { timeout: 20000 });
  await mount(A); await mount(B); await B.evaluate(async () => { await import('./js/org/space.js'); await import('./js/org/account.js'); });
  // (each leave is taken back only once its first try has failed for want of the connection: one taken back while it
  // is being signed and sent is the server's, as it would be with one tab)
  let logFails = 0; m.ctx.on('requestfailed', q => { if (/\/org\/t\/[^/]+\/log$/.test(q.url()) && q.method() === 'POST') logFails++; });
  await m.ctx.setOffline(true);
  await press(A, 'Leave team'); await sheetIs(A, 'Leave Two Tab Team?');
  await A.locator('.sheet').last().locator('.sheet-body button.btn.danger', { hasText: 'Leave team' }).click();
  await tryFor(async () => (await heldNames(A)).includes('leave') && logFails > 0, 8000);
  await mount(B); const shown = await tryFor(async () => { const a = await account(B); return a && a.buttons.includes('Stay in the team') && a; }, 5000);
  await press(B, 'Stay in the team');
  const toast = await tryFor(async () => { const t = (await look(B)).toast; return /still in/.test(t || '') && t; }, 5000);
  // (the tab that asked for the leave hears of it at once: its own leave no longer waits)
  const aWaits = !(await tryFor(async () => (await A.evaluate(async () => (await import('./js/org/space.js')).leave.pending())) === false, 5000));
  await m.ctx.setOffline(false);
  for (const p of [A, B]) await p.evaluate(() => dispatchEvent(new Event('online'))).catch(() => {});
  await sleep(8000);
  const me = (await org.fetch('/org/me', { token })).body, kept = [];
  for (const p of [A, B]) kept.push(await p.evaluate(async () => ({ space: !!localStorage.getItem('logi-space'), held: await (await import('./js/org/api.js')).held.names(), waits: await (await import('./js/org/space.js')).leave.pending() })).catch(e => String(e)));
  ok('two tabs: a leave held offline in one tab is stopped by "Stay in the team" in the other: neither tab sends it once the connection is back, the member is still in the team on the server and on this device, and nothing waits any more (review of X2)', !!shown && /The leave was cancelled/.test(toast || '') && !aWaits && !!(me && me.in) && kept.every(k => k && k.space === true && k.held.length === 0 && k.waits === false) && !errs.some(e => /CacheError|closed or deleted/.test(e)), [shown, toast, aWaits, me, kept, errs.slice(0, 3)]);
  // A tab that is not told (its message lost, or it was asleep): the mark is what it reads before it signs.
  await m.ctx.setOffline(true);
  const fails0 = logFails;
  await press(A, 'Leave team'); await sheetIs(A, 'Leave Two Tab Team?');
  await A.locator('.sheet').last().locator('.sheet-body button.btn.danger', { hasText: 'Leave team' }).click();
  await tryFor(async () => (await heldNames(A)).includes('leave') && logFails > fails0, 8000);
  await B.evaluate(async () => { const db = await (await import('./js/org/idb.js')).open(), held = (await db.get('meta', 'held')) || {}; delete held.leave; await db.put('meta', 'held', held); });   // (as "Stay in the team" does, with no word to the other tab)
  await m.ctx.setOffline(false);
  await A.evaluate(() => dispatchEvent(new Event('online'))).catch(() => {});
  await sleep(6000);
  const me2 = (await org.fetch('/org/me', { token })).body, kept2 = await A.evaluate(async () => ({ space: !!localStorage.getItem('logi-space'), waits: await (await import('./js/org/space.js')).leave.pending() })).catch(e => String(e));
  ok('…and a tab that was not told reads the mark before it signs: once the mark is gone it sends nothing, and the member is still in the team', !!(me2 && me2.in) && kept2 && kept2.space === true && kept2.waits === false, [me2, kept2]);
  await m.ctx.close(); await ad.ctx.close();
  // The same for a start: held in two tabs (each tab's start sends it again), thrown away in one. The other tab sends
  // nothing once the connection is back, and says nothing either: it was thrown away, not refused.
  const n = await newDevice(browser, { at: 'index.html#team=start' });
  await toStarting(org, n, 'thea@example.com', 'Two Tab Start', lose);
  const B2 = await n.ctx.newPage(), toasts = []; B2.on('console', () => {}); await B2.exposeFunction('__toastSeen', t => toasts.push(t));
  await B2.addInitScript(() => { new MutationObserver(() => { for (const el of document.querySelectorAll('.toast')) if (!el.__seen) { el.__seen = 1; window.__toastSeen(el.textContent); } }).observe(document, { childList: true, subtree: true }); });
  await B2.goto(URL0); await B2.waitForSelector('#rolodex .drum-btn'); await tryFor(async () => (await heldNames(B2)).includes('start'), 8000); await sleep(1000);
  await mount(n.page); await press(n.page, 'Discard this team'); await sheetIs(n.page, 'Throw away this team?');
  await tap(n.page, 'Throw it away'); await noSheet(n.page);
  const sent2 = startsSent(n);
  await n.ctx.unroute('**/org/teams', lose);
  for (const p of [n.page, B2]) await p.evaluate(() => dispatchEvent(new Event('online'))).catch(() => {});
  await sleep(4000);
  const bSays = toasts.filter(t => /could not be started|is ready/.test(t)), bWaits = await startPending(B2).catch(() => 'gone');
  ok('two tabs: a start held in both and thrown away in one is not sent by the other once the connection is back, and that tab says nothing of it (review of X2)', startsSent(n) === sent2 && bSays.length === 0 && bWaits === false && !(await look(B2)).sw, [startsSent(n), sent2, bSays, bWaits]);
  await n.ctx.close();
  // "Throw it away" tapped while the start is on its way and the server takes it: it is not thrown away, and is not
  // said to be. The team is open, and that is all that is said (review of X2).
  const v = await newDevice(browser, { at: 'index.html#team=start' });
  await toStarting(org, v, 'wren@example.com', 'Late Throw', lose);
  // (a second tab, open on My Vdex while the start waits; its own tries at the start never get through)
  const v2 = await v.ctx.newPage(); await v2.route('**/org/teams', r0 => r0.abort()); await v2.goto(URL0); await v2.waitForSelector('#rolodex .drum-btn'); await tryFor(async () => (await heldNames(v2)).includes('start'), 8000);
  await v.page.evaluate(() => { window.__toasts = []; new MutationObserver(() => { for (const el of document.querySelectorAll('.toast')) if (!el.__seen) { el.__seen = 1; window.__toasts.push(el.textContent); } }).observe(document, { childList: true, subtree: true }); });
  let release = null, caught = false; const gate = new Promise(res => { release = res; });
  await v.ctx.unroute('**/org/teams', lose); await v.ctx.route('**/org/teams', async r0 => { caught = true; await gate; await r0.continue(); });
  await mount(v.page);
  await v.page.evaluate(() => dispatchEvent(new Event('online'))); await tryFor(async () => caught, 8000);
  await press(v.page, 'Discard this team'); await sheetIs(v.page, 'Throw away this team?');
  await tap(v.page, 'Throw it away'); await sleep(500); release();
  await noSheet(v.page).catch(() => {}); await tryFor(async () => (await v.page.evaluate(() => window.__toasts)).some(t => /is ready/.test(t)), 10000); await sleep(1500);
  const said = await v.page.evaluate(() => window.__toasts), opened = await v.page.evaluate(async () => !!(await import('./js/org/space.js')).current());
  ok('…"Throw it away" tapped while the start is on its way, which the server then takes: the team is open, it says once that it is ready, and never that it was thrown away', caught && opened && said.filter(t => /^Late Throw is ready/.test(t)).length === 1 && !said.some(t => /thrown away|already reached/.test(t)), [caught, opened, said]);
  // The second tab, still on My Vdex, is asked to throw away the start the first tab has opened: it says the team is
  // open, and keeps it.
  const fu = await v2.evaluate(async () => { const was = !!(await import('./js/org/space.js')).current(), m = await import('./js/org/first-use.js'); return [was, await m.discard()]; }), still = await v2.evaluate(async () => { const db = await (await import('./js/org/idb.js')).open(); return !!(await db.get('meta', 'head')); });
  ok('…and a tab where that team is not open yet, asked to throw the start away, says the team is open and keeps it', fu[0] === false && fu[1] === 'open' && still, [fu, still]);
  await v.ctx.close();
}

/* ======================= i: the team's closed line, its last week, and signing in again ======================= */
// Run last: it changes the server's token secret, so every sign-in made before it is refused from then on.
// The line under the top bar, as the cases ask about it.
const line = page => page.evaluate(() => { const el = document.getElementById('orgLine'); return el ? { text: el.querySelector('.org-line-text') ? el.querySelector('.org-line-text').textContent : '', shown: !el.hidden && el.offsetParent !== null, under: el.previousElementSibling && el.previousElementSibling.matches('header.top') && !!el.previousElementSibling.querySelector('#orgSwitch'), buttons: [...el.querySelectorAll('button')].map(b => b.textContent) } : null; });
async function lineGroup(browser, org, { rest = true } = {}) {
  const d = await adminDevice(browser, org, 'lia@example.com', 'Line Team');
  const m = await memberDevice(browser, org, d, 'mo@example.com', { name: 'Mo' });
  await tryFor(async () => ((await look(m.page)).sw || {}).name === 'Line Team', 15000);
  const DAY = 86400000, now = Date.now(), base = { seats: 10, members: 2, invitations: 0 };
  // the team's billing as the server would say it, held in the page (as spec 141 does)
  const hold = (page, b) => page.evaluate(b => { const x = window.vdexTeam.team._; Object.defineProperty(x, 'billing', { configurable: true, get: () => b, set: () => {} }); x.emit('billing', b); }, b);
  const free = page => page.evaluate(async () => { const x = window.vdexTeam.team._; delete x.billing; x.billing = null; await x.run(() => x.sync.pull('test')).catch(() => null); x.emit('billing', x.billing); });
  const READ_ONLY = 'Line Team is read-only. Ask your admin.';

  // --- the closed line near the switch, while the team shows ---
  ok('(no line under the top bar while the team takes changes)', !((await line(m.page)) || {}).shown, await line(m.page));
  // (under load the member's own first changes can still be on their way: the read-only line would count them)
  await tryFor(() => m.page.evaluate(() => window.vdexTeam.team.pending().n === 0), 15000);
  await hold(m.page, { ...base, state: 'readonly', readonlySince: now - 10 * DAY, deleteOn: now + 80 * DAY });
  let r = await tryFor(async () => { const l = await line(m.page); return l && l.shown && l; }, 5000);
  ok('a read-only team says so in one line under the top bar, by the switch, in the Team page’s words (team.line())', !!r && r.text === READ_ONLY && r.under && await m.page.evaluate(async () => (await import('./js/pages/team.js')).team.line()) === READ_ONLY, r);
  await m.page.evaluate(() => window.vdexTeam.show('personal')); await tryFor(async () => !(await look(m.page)).tabs.includes('Team'), 5000);
  r = await line(m.page);
  ok('…and not while the person’s own Vdex shows (nothing of the team is changed there)', !!r && !r.shown, r);
  await m.page.evaluate(() => window.vdexTeam.show('team')); await tryFor(async () => (await look(m.page)).tabs.includes('Team'), 5000);

  // --- the forms of a read-only team say it at their top ---
  await m.page.evaluate(() => window.logiGo('crew'));
  await m.page.waitForSelector('#page .page-head .btn.primary', { timeout: 10000 });
  await m.page.evaluate(() => document.querySelector('#page .page-head .btn.primary').click());
  await m.page.waitForSelector('.sheet .sheet-body input', { timeout: 10000 });
  r = await m.page.evaluate(() => { const b = [...document.querySelectorAll('.sheet')].pop().querySelector('.sheet-body'), l = b.querySelector('.org-closed-line'); return { line: l ? l.textContent : '', first: l === b.firstElementChild, role: l && l.getAttribute('role') }; });
  ok('a form opened in a read-only team has the line at its top: what is saved there waits on this device', r.line === READ_ONLY && r.first && r.role === 'status', r);
  await closeSheet(m.page); await noSheet(m.page).catch(() => {});
  await m.page.evaluate(() => window.logiGo('bookings'));

  // --- where the admin types: the chat's composer ---
  await hold(d.page, { ...base, state: 'readonly', readonlySince: now - 10 * DAY, deleteOn: now + 80 * DAY });
  await d.page.evaluate(() => window.vdexTeam.openChat({ room: 'g', title: 'General' }));
  r = await tryFor(() => d.page.evaluate(() => { const f = document.querySelector('.sheet .org-chat-shut'); return f && f.textContent; }), 10000);
  ok('…and the chat says it where a message would be typed, in the same words (the admin’s here)', r === 'Line Team is read-only: nothing can be changed, and everything can still be read. You can still read messages and open files.', r);
  await d.page.keyboard.press('Escape'); await noSheet(d.page).catch(() => {});
  await free(d.page);

  // --- the last week: its sheet once, when the team's space opens ---
  await hold(m.page, { ...base, state: 'unpaid', deleteOn: now + 3 * DAY });
  await m.page.evaluate(() => window.vdexTeam.show('personal')); await tryFor(async () => !(await look(m.page)).tabs.includes('Team'), 5000);
  await m.page.evaluate(() => localStorage.setItem('logi-team-tab', 'bookings'));
  await m.page.evaluate(() => window.vdexTeam.show('team'));
  await sheetIs(m.page, 'Line Team will be deleted', 8000).catch(() => {});
  let s = await look(m.page);
  ok('opened in its last week, the team’s space shows the sheet that says when it will be deleted (on Bookings, not only on the Team page)', s.sheet === 'Line Team will be deleted' && s.page === 'bookings' && s.buttons.includes('Download everything'), s);
  if (s.sheet) { await m.page.keyboard.press('Escape'); await noSheet(m.page).catch(() => {}); }
  await m.page.evaluate(() => window.vdexTeam.show('personal')); await tryFor(async () => !(await look(m.page)).tabs.includes('Team'), 5000);
  await m.page.evaluate(() => window.vdexTeam.show('team')); await tryFor(async () => (await look(m.page)).tabs.includes('Team'), 5000); await sleep(1500);
  s = await look(m.page);
  ok('…once a visit: switching away and back does not show it again', s.sheet === '', s);
  await free(m.page);
  r = await tryFor(async () => { const l = await line(m.page); return l && !l.shown; }, 8000);
  ok('…and when the team takes changes again the line goes', !!r, await line(m.page));

  // --- the sign-in refused by the server: told once, signed in again, and what waited goes ---
  await org.set({ vars: { ORG_TOKEN_SECRET: require('crypto').randomBytes(32).toString('base64') } });
  await addBooking(m, 'si1', 'TEAM-ONLY made while signed out');
  await sheetIs(m.page, 'Sign in again', 30000).catch(() => {});
  s = await look(m.page);
  r = await m.page.evaluate(() => ({ n: window.vdexTeam.team.pending().n }));
  ok('a sign-in the server no longer takes: the person is told in plain words, and that what they changed waits here', s.sheet === 'Sign in again' && /This device is signed out of Line Team/.test(s.text) && /1 change made here waits on this device until you sign in again\./.test(s.text) && s.buttons.join() === 'Sign in again,Not now,Remove Line Team from this device' && r.n >= 1, [s, r]);
  ok('…and, as no code comes for an address no longer in the team, that the team’s copy can be removed instead (review of X3b)', /If you are no longer in Line Team, or it was deleted, signing in again cannot work, and a code may not come: you can remove its copy from this device\. Your own Vdex is not touched\./.test(s.text) && !/goes to the team once/.test(s.text), s.text);
  await tap(m.page, 'Not now'); await noSheet(m.page);
  const before = m.requests.length;
  await m.page.evaluate(async () => { const t = window.vdexTeam.team; await t._.run(() => t._.sync.pull('test')).catch(() => null); await t._.run(() => t._.sync.pull('test')).catch(() => null); });
  await sleep(4000);
  s = await look(m.page);
  const asked = m.requests.slice(before).filter(q => /\/org\//.test(q));
  r = await line(m.page);
  ok('…asked once a visit, never again by itself, and nothing asks the server over and over: the line by the switch says it, with Sign in again', s.sheet === '' && asked.length <= 2 && !!r && r.shown && /This device is signed out of Line Team/.test(r.text) && r.buttons.join() === 'Sign in again' && /signed out of Line Team/.test(s.sw.label) && s.sw.dot, [s.sheet, asked, r, s.sw]);
  r = await m.page.evaluate(async () => (await import('./js/org/members.js')).say({ name: 'ApiError', code: 'unauthorised' }));
  ok('…a refusal met on a team screen says the same, and points to the Sign in again that is there (review of X3b)', r === 'This device is signed out of the team. Use Sign in again, under the top bar or in Settings → Account, then try once more.', r);
  await m.page.evaluate(() => window.logiGo('team'));
  r = await tryFor(() => m.page.evaluate(() => { const g = document.querySelector('#page .org-group[data-group=team]'); return g ? { leave: [...g.querySelectorAll('[data-section=leave]:not([hidden]) button')].map(b => b.textContent), empty: !g.hidden } : null; }), 8000);
  ok('…the Team page offers no Leave team while the device is signed out, as Account does not (review of X3b)', !!r && r.leave.length === 0 && !r.empty, r);
  await m.page.evaluate(() => window.logiGo('bookings'));
  // in the person's own Vdex the line says only what is true there: nothing of theirs waits for the team (review of X3b)
  await m.page.evaluate(() => window.vdexTeam.show('personal')); await tryFor(async () => !(await look(m.page)).tabs.includes('Team'), 5000);
  const pl = await tryFor(async () => { const l = await line(m.page); return l && l.shown && /not affected/.test(l.text) && l; }, 5000) || await line(m.page);
  await mount(m.page); const pa = await account(m.page);
  await m.page.evaluate(() => window.vdexTeam.show('team')); await tryFor(async () => (await look(m.page)).tabs.includes('Team'), 5000);
  const tl = await tryFor(async () => { const l = await line(m.page); return l && l.shown && /waits on this device/.test(l.text) && l; }, 5000) || await line(m.page);
  ok('…while My Vdex shows, the line says the device is signed out of the team and that the person’s own Vdex is not affected, with Sign in again, and nothing about changes waiting; back in the team the whole sentence is back (review of X3b)', !!pl && pl.shown && pl.text === 'This device is signed out of Line Team, so nothing goes to the team or comes from it. Your own Vdex is not affected.' && pl.buttons.join() === 'Sign in again' && !!tl && tl.shown && /What you change here waits on this device until you sign in again\./.test(tl.text), [pl, tl]);
  ok('…Account says the same while My Vdex shows: the person’s own Vdex is not affected, and nothing about what is changed there waiting (review of X3b)', !!pa && /Showing: My Vdex/.test(pa.text) && /This device is signed out of Line Team\. Until you sign in again, nothing goes to the team or comes from it\. Your own Vdex is not affected\./.test(pa.text) && !/What you change here/.test(pa.text), pa);
  await mount(m.page); let a = await account(m.page);
  ok('…Account says it too, with Sign in again, and Remove from this device in place of a Leave that could not be sent (review of X3b)', !!a && /This device is signed out of Line Team\./.test(a.text) && a.buttons.includes('Sign in again') && a.buttons.includes('Remove Line Team from this device') && !a.buttons.includes('Leave team'), a);
  ok('…in the team it says what is changed there waits on this device (review of X3b)', !!a && /What you change here waits on this device\./.test(a.text) && !/not affected/.test(a.text), a);
  // Remove from this device while a change waits to be sent: it is named, so it can be copied, and the team never gets it
  await m.page.evaluate(() => [...document.querySelectorAll('#test-account button')].find(b => b.textContent === 'Remove Line Team from this device').click());
  await sheetIs(m.page, 'Remove Line Team from this device?', 8000).catch(() => {});
  s = await look(m.page);
  ok('…Remove from this device, while a change waits to be sent, names it so it can be copied, and says the team does not have it (review of X3b)', s.sheet === 'Remove Line Team from this device?' && /1 change made on this device has not been sent, so the team does not have it, and removing the copy deletes it\. Copy what you need first:/.test(s.text) && /TEAM-ONLY made while signed out/.test(s.text) && s.buttons.join() === 'Remove it,Keep it', s);
  if (s.sheet) { await tap(m.page, 'Keep it'); await noSheet(m.page).catch(() => {}); }
  // a Leave opened before the device knew it was signed out (the Team page's, or Account's): it says why it cannot go
  // yet and what to do, never "start again" (review of X3b)
  await m.page.evaluate(async () => (await import('./js/org/account.js')).leave(window.vdexTeam));
  await sheetIs(m.page, 'Leave Line Team?');
  await m.page.locator('.sheet').last().locator('.sheet-body button.btn.danger', { hasText: 'Leave team' }).click();
  await sheetIs(m.page, 'Sign in again first', 8000).catch(() => {});
  s = await look(m.page);
  ok('a Leave while signed out says the device cannot leave until it has signed in again, offers Sign in again and Remove from this device, and the copy stays (review of X3b)', s.sheet === 'Sign in again first' && /This device is signed out of Line Team, so it cannot leave the team yet\. Sign in again, then leave\./.test(s.text) && s.buttons.join() === 'Sign in again,Remove Line Team from this device,Not now' && !!s.space && !/run out|start again/.test(s.toast), s);
  for (let i = 0; i < 3 && (await look(m.page)).sheet; i++) await closeSheet(m.page);
  await noSheet(m.page).catch(() => {});
  // another member's address is not this device's: not kept, and said
  await m.page.evaluate(() => document.querySelector('#orgLine button').click());
  await sheetIs(m.page, 'Sign in again');
  r = await m.page.evaluate(() => document.getElementById('org-email').value);
  ok('Sign in again asks for the address, filled in with the member’s own', r === 'mo@example.com', r);
  let after = Date.now();
  await m.page.fill('#org-email', 'lia@example.com'); await tap(m.page, 'Continue'); await sheetIs(m.page, 'Check your email');
  await m.page.fill('#org-code', await org.codeFor('lia@example.com', { after }) || ''); await tap(m.page, 'Continue');
  await sheetIs(m.page, 'Sign in again', 8000).catch(() => {}); await tryFor(async () => (await look(m.page)).said, 5000);
  s = await look(m.page);
  r = await m.page.evaluate(async () => ({ session: await (await import('./js/org/api.js')).session(), n: window.vdexTeam.team.pending().n }));
  ok('…another address is refused with why, and its sign-in is not kept; what waits still waits', s.said === 'lia@example.com is not the address this device is in Line Team with. Sign in with mo@example.com.' && r.session === null && r.n >= 1, [s.said, r]);
  if (s.sheet !== 'Sign in again') { await d.ctx.close(); await m.ctx.close(); return; }
  after = Date.now();
  await m.page.fill('#org-email', 'mo@example.com'); await tap(m.page, 'Continue'); await sheetIs(m.page, 'Check your email');
  await m.page.fill('#org-code', await org.codeFor('mo@example.com', { after }) || ''); await tap(m.page, 'Continue');
  await noSheet(m.page).catch(() => {});
  r = await tryFor(() => m.page.evaluate(() => window.vdexTeam.team.pending().n === 0), 20000);
  s = await look(m.page);
  ok('signed in again with the member’s address: what waited is sent, and the line goes', r === true && /You are signed in to Line Team again\./.test(s.toast) && !((await line(m.page)) || {}).shown && !/signed out/.test(s.sw.label), [r, s.toast, s.sw]);
  // a Leave sent while the device does not know yet that its sign-in has lapsed: refused on its way, it says the same as
  // a Leave while signed out, and the copy stays (review of X3b)
  await m.page.evaluate(async () => (await import('./js/org/account.js')).leave(window.vdexTeam));
  await sheetIs(m.page, 'Leave Line Team?');
  await newSecret(org);
  const knew = await m.page.evaluate(async () => { const was = (await import('./js/org/shell.js')).signedOut(); [...document.querySelectorAll('.sheet')].pop().querySelector('.sheet-body button.btn.danger').click(); return was; });
  await sheetIs(m.page, 'Sign in again first', 15000).catch(() => {});
  s = await look(m.page);
  r = await tryFor(() => m.page.evaluate(async () => (await import('./js/org/shell.js')).signedOut()), 5000);
  ok('a Leave refused on its way (the sign-in lapsed, and the device did not know yet): Sign in again first, the copy stays, and the device now says it is signed out (review of X3b)', knew === false && s.sheet === 'Sign in again first' && !!s.space && r === true && !/run out|start again/.test(s.toast), [knew, s, r]);
  for (let i = 0; i < 3 && (await look(m.page)).sheet; i++) await closeSheet(m.page);
  await d.page.keyboard.press('Escape').catch(() => {});
  for (const x of [d, m]) ok('no script error (' + x.email + ')', real(x).length === 0, real(x));
  await d.ctx.close(); await m.ctx.close();
  if (!rest) return;
  await goneAwayCase(browser, org, line);
  await goneAwayCase(browser, org, line, { reinvite: true });
  await twoTabSignIn(browser, org, line);
  await earlyTabCase(browser, org, line);
  await laterLeaderCase(browser, org, line);
}
const newSecret = org => org.set({ vars: { ORG_TOKEN_SECRET: require('crypto').randomBytes(32).toString('base64') } });
// Removed from the team while Vdex was closed, and the sign-in ran out before the device heard (review of X3b): the
// device can only say it is signed out, and no code comes for an address that is in no team. It says so, and the
// team's copy can be removed from the device; what was still waiting to be sent is named first, so it can be copied.
// reinvite: the admin invited the address again meanwhile, so a code does come: after it the person is told that the
// address is no longer in the team and that the invitation waits, and can remove the copy from there.
async function goneAwayCase(browser, org, line, { reinvite = false } = {}) {
  const T = reinvite ? 'Back Team' : 'Gone Team', me = reinvite ? 'bmo@example.com' : 'gmo@example.com';
  const d = await adminDevice(browser, org, reinvite ? 'bia@example.com' : 'gia@example.com', T);
  const m = await memberDevice(browser, org, d, me, { name: 'Gmo' });
  await tryFor(async () => ((await look(m.page)).sw || {}).name === T, 15000);
  await addBooking(m, 'ga0', 'TEAM-ONLY before'); await settle(m.page);
  // (invited again: the person last showed their own Vdex, where the sheet says only what is true there)
  if (reinvite) { await m.page.evaluate(() => window.vdexTeam.show('personal')); await tryFor(async () => !(await look(m.page)).tabs.includes('Team'), 5000); }
  await m.page.close(); m.page = null;                                        // Vdex closed on the member's device
  const mid = await d.page.evaluate(e => window.vdexTeam.members().find(x => x.email === e).mid, me);
  await d.page.evaluate(x => window.vdexTeam.team.admin.remove(x), mid); await settle(d.page);
  if (reinvite) { await invite(d, me, { name: 'Gmo' }); await settle(d.page); }
  await newSecret(org);                                                       // (its token has run out meanwhile)
  await openPage(m);
  await tryFor(async () => !!(await look(m.page)).sw, 20000);
  if (!reinvite) { await tryFor(async () => (await look(m.page)).tabs.includes('Team'), 10000); await addBooking(m, 'ga1', 'TEAM-ONLY typed while away'); }
  await sheetIs(m.page, 'Sign in again', 20000).catch(() => {});
  let s = await look(m.page);
  ok('removed while Vdex was closed, its sign-in run out: the sheet says signing in again cannot work if the person is no longer in the team, and offers Remove from this device (review of X3b)', s.sheet === 'Sign in again' && new RegExp(`If you are no longer in ${T}, or it was deleted, signing in again cannot work, and a code may not come`).test(s.text) && s.buttons.includes(`Remove ${T} from this device`), s);
  if (reinvite) ok('…with the person’s own Vdex showing, the sheet says it is not affected, and nothing about what is changed there waiting (review of X3b)', !s.tabs.includes('Team') && /Your own Vdex is not affected\./.test(s.text) && !/Anything you change here|made here/.test(s.text), s);
  if (s.sheet === 'Sign in again') await tap(m.page, 'Sign in again'); else await m.page.evaluate(() => { const b = document.querySelector('#orgLine button'); if (b) b.click(); });
  await sheetIs(m.page, 'Sign in again', 8000).catch(() => {});
  const after = Date.now();
  await tap(m.page, 'Continue').catch(() => {}); await sheetIs(m.page, 'Check your email', 10000).catch(() => {});
  s = await look(m.page);
  ok('…waiting for a code, the person is told why one may not come, and can remove the copy from there (review of X3b)', s.sheet === 'Check your email' && new RegExp(`If no email comes, you may no longer be in ${T}, or it may have been deleted\\.`).test(s.text) && s.buttons.includes(`Remove ${T} from this device`), s);
  if (reinvite) {
    const code = await org.codeFor(me, { after });
    await m.page.fill('#org-code', code || ''); await tap(m.page, 'Continue');
    await sheetIs(m.page, `You are no longer in ${T}`, 10000).catch(() => {});
    s = await look(m.page);
    const sess = await m.page.evaluate(async () => (await import('./js/org/api.js')).session());
    ok('…invited again, a code does come; after it the person is told the address is no longer in the team, that the invitation waits and how to use it, and can remove the copy there, never asked for the same address again (review of X3b)', !!code && s.sheet === `You are no longer in ${T}` && new RegExp(`${me.replace('.', '\\.')} is no longer in ${T}, so this device cannot sign in to it again\\.`).test(s.text) && /has an invitation waiting\. To use it, remove .* from this device, then join with the invitation/.test(s.text) && s.buttons.join() === `Remove ${T} from this device,Not now` && sess === null, [!!code, s, sess]);
  }
  if (s.buttons.includes(`Remove ${T} from this device`)) {
    await tap(m.page, `Remove ${T} from this device`); await sheetIs(m.page, `Remove ${T} from this device?`, 8000).catch(() => {});
    s = await look(m.page);
    if (!reinvite) ok('…the Remove sheet names the change that was never sent, so it can be copied (review of X3b)', s.sheet === `Remove ${T} from this device?` && /1 change made on this device has not been sent/.test(s.text) && /TEAM-ONLY typed while away/.test(s.text), s);
    await tap(m.page, 'Remove it').catch(() => {}); await noSheet(m.page).catch(() => {});
  }
  const gone = await tryFor(async () => { const x = await look(m.page); return !x.space && !x.sw && x; }, 10000);
  ok('…Remove it takes the team’s copy off the device, and the person’s own Vdex shows (review of X3b)', !!gone && !((await line(m.page)) || {}).shown, [gone, await look(m.page)]);
  await d.ctx.close(); await m.ctx.close();
}
// Signed in again from a second tab (review of X3b). Each tab keeps its own copy of the sign-in: the tab that leads,
// which sends what waits, must hear it. Where that tab cannot take it up, both tabs say so, and nothing claims what
// is not true; once it can (taken up, or that tab reloaded), what waited is sent and no line says signed out.
async function twoTabSignIn(browser, org, line) {
  const d = await adminDevice(browser, org, 'tia@example.com', 'Tab Team');
  const n = await memberDevice(browser, org, d, 'tmo@example.com', { name: 'Tmo' });
  await tryFor(async () => ((await look(n.page)).sw || {}).name === 'Tab Team', 15000);
  await newSecret(org);
  const A = n.page;
  await addBooking(n, 'tb1', 'TEAM-ONLY waits');
  await sheetIs(A, 'Sign in again', 30000).catch(() => {});
  if ((await look(A)).sheet) { await tap(A, 'Not now'); await noSheet(A).catch(() => {}); }
  const B = await n.ctx.newPage(); B.on('pageerror', e => n.errors.push('pageerror: ' + e.message));
  await B.goto(URL0); await B.waitForSelector('#rolodex .drum-btn'); await B.waitForSelector('#orgSwitch', { timeout: 20000 });
  await sheetIs(B, 'Sign in again', 15000).catch(() => {});
  const roles = [await A.evaluate(() => !!window.vdexTeam.team._.leader), await B.evaluate(() => !!window.vdexTeam.team._.leader)];
  if ((await look(B)).sheet === 'Sign in again') await tap(B, 'Sign in again'); else await B.evaluate(() => { const b = document.querySelector('#orgLine button'); if (b) b.click(); });
  await sheetIs(B, 'Sign in again', 8000).catch(() => {});
  const after = Date.now();
  await tap(B, 'Continue'); await sheetIs(B, 'Check your email');
  await B.fill('#org-code', await org.codeFor('tmo@example.com', { after }) || ''); await tap(B, 'Continue');
  await noSheet(B).catch(() => {});
  const toast = await tryFor(async () => (await look(B)).toast, 8000) || '';
  const sent = await tryFor(() => A.evaluate(() => window.vdexTeam.team.pending().n === 0), 10000);
  const aLine = await line(A);
  // what B said is true: plain "signed in" only where the leading tab then sent what waited; otherwise it says that
  // the other tab must be reloaded, and that tab says it too, with a way to do it
  const told = /another tab/.test(toast) && !!aLine && aLine.shown && aLine.buttons.includes('Reload this tab') && /signed in again in another tab/.test(aLine.text);
  ok('signed in again in a second tab, while the first leads: what the second tab says is true, and the first says what to do (review of X3b)', roles[0] && !roles[1] && /^You are signed in to Tab Team again/.test(toast) && (sent === true ? !/another tab/.test(toast) : told), [roles, toast, sent, aLine]);
  if (sent !== true && aLine && aLine.buttons.includes('Reload this tab')) {
    await A.evaluate(() => { const b = [...document.querySelectorAll('#orgLine button')].find(x => x.textContent === 'Reload this tab'); if (b) b.click(); });
    await A.waitForSelector('#orgSwitch', { timeout: 30000 }).catch(() => {});
  }
  const done = await tryFor(() => B.evaluate(() => window.vdexTeam.team.pending().n === 0), 20000);
  // (the new secret signed the admin's device out too: it signs in again, as its own sheet would have it, to look)
  const at = Date.now();
  await d.page.evaluate(async () => (await import('./js/org/api.js')).signIn.start('tia@example.com', 'join')).catch(() => {});
  const ac = await org.codeFor('tia@example.com', { after: at }) || '';
  await d.page.evaluate(async c => { await (await import('./js/org/api.js')).signIn.verify('tia@example.com', c, 'join'); (await import('./js/org/shell.js')).signedIn(window.vdexTeam.team); }, ac).catch(() => {});
  const has = await tryFor(() => d.page.evaluate(async () => { const t = window.vdexTeam.team; await t._.run(() => t._.sync.pull('test')).catch(() => null); return (await import('./js/store.js')).db.bookings.some(b => b.id === 'tb1'); }), 15000);
  const lines = [await line(A), await line(B)];
  ok('…and what waited reaches the team: the admin has it, and neither tab says it is signed out (review of X3b)', done === true && has === true && lines.every(l => !l || !l.shown), [done, has, lines]);
  ok('no script error (two tabs signing in again)', real(n).length === 0 && real(d).length === 0, [real(n), real(d)]);
  await d.ctx.close(); await n.ctx.close();
}

// Two tabs open when the sign-in lapses (review of X3b): the tab that leads is refused and signs out, and the tab
// beside it is told at once (its line, its Account), not only after a reload. A sign-in in either tab as another
// member is not taken for this device's own. Signed in again in the tab that leads, both tabs carry on.
async function earlyTabCase(browser, org, line) {
  const d = await adminDevice(browser, org, 'eia@example.com', 'Early Team');
  const n = await memberDevice(browser, org, d, 'emo@example.com', { name: 'Emo' });
  await tryFor(async () => ((await look(n.page)).sw || {}).name === 'Early Team', 15000);
  const A = n.page, B = await n.ctx.newPage(); B.on('pageerror', e => n.errors.push('pageerror: ' + e.message));
  await B.goto(URL0); await B.waitForSelector('#rolodex .drum-btn'); await B.waitForSelector('#orgSwitch', { timeout: 20000 });
  const roles = [await A.evaluate(() => !!window.vdexTeam.team._.leader), await B.evaluate(() => !!window.vdexTeam.team._.leader)];
  const out = p => p.evaluate(async () => (await import('./js/org/shell.js')).signedOut());
  await B.evaluate(() => window.logiGo('team'));                              // (B shows the Team page, with its Leave)
  const leaveOf = p => p.evaluate(() => { const x = document.querySelector('#page .org-part[data-part=leave]'); return x ? [...x.querySelectorAll('button')].map(b => b.textContent) : null; });
  const hadLeave = await tryFor(async () => { const l = await leaveOf(B); return l && l.length && l; }, 8000);
  await sleep(3000);                                                          // (B has settled: it asks the server nothing)
  const bAsked = []; B.on('request', q => { const u = new URL(q.url()); if (/^\/org\//.test(u.pathname)) bAsked.push(q.method() + ' ' + u.pathname); });
  await newSecret(org);
  await addBooking({ page: A }, 'eb1', 'TEAM-ONLY early');
  const aOut = await tryFor(() => out(A), 20000);
  const bOut = await tryFor(() => out(B), 10000);
  const bl = await tryFor(async () => { const l = await line(B); return l && l.shown && l; }, 5000) || await line(B);
  const bLeave = await tryFor(async () => { const l = await leaveOf(B); return l && !l.length && l; }, 5000) || await leaveOf(B);
  await mount(B); const ba = await account(B);
  ok('two tabs open when the sign-in lapses: the tab beside the one refused is told at once, by its line and its Account, with Sign in again and no Leave (review of X3b)', roles[0] && !roles[1] && aOut === true && bOut === true && !!bl && bl.shown && /This device is signed out of Early Team/.test(bl.text) && bl.buttons.join() === 'Sign in again' && !!ba && /This device is signed out of Early Team\./.test(ba.text) && ba.buttons.includes('Sign in again') && !ba.buttons.includes('Leave team'), [roles, aOut, bOut, bl, ba, bAsked]);
  ok('…and the Team page open in that tab takes its Leave team away as it is told (review of X3b)', !!hadLeave && hadLeave.includes('Leave team…') && Array.isArray(bLeave) && bLeave.length === 0, [hadLeave, bLeave]);
  for (const p of [A, B]) if ((await look(p)).sheet === 'Sign in again') { await tap(p, 'Not now'); await noSheet(p).catch(() => {}); }
  // another member's address signed in from the tab that follows (kept, for this case): neither tab takes it for its own
  let at = Date.now();
  await B.evaluate(async () => (await import('./js/org/api.js')).signIn.start('eia@example.com', 'join'));
  const other = await org.codeFor('eia@example.com', { after: at }) || '';
  await B.evaluate(async c => { await (await import('./js/org/api.js')).signIn.verify('eia@example.com', c, 'join'); }, other);
  for (const p of [A, B]) await p.evaluate(() => window.vdexTeam.team._.emit('change', { rids: [] }));
  await sleep(1500);
  const still = [await out(A), await out(B), ((await line(A)) || {}).shown, ((await line(B)) || {}).shown];
  ok('…a sign-in as another member of the team, heard in either tab, is not taken for this device’s own: both tabs stay signed out (review of X3b)', still.every(x => x === true), still);
  await B.evaluate(async () => (await import('./js/org/api.js')).signOut());
  // signed in again in the tab that leads: it sends what waited, and the tab beside it carries on too
  await A.evaluate(() => { const b = document.querySelector('#orgLine button'); if (b) b.click(); });
  await sheetIs(A, 'Sign in again', 8000).catch(() => {});
  at = Date.now();
  await tap(A, 'Continue'); await sheetIs(A, 'Check your email');
  await A.fill('#org-code', await org.codeFor('emo@example.com', { after: at }) || ''); await tap(A, 'Continue');
  await noSheet(A).catch(() => {});
  const sent = await tryFor(() => A.evaluate(() => window.vdexTeam.team.pending().n === 0), 20000);
  const back = await tryFor(async () => !(await out(B)) && !((await line(B)) || {}).shown && !((await line(A)) || {}).shown, 10000);
  ok('…signed in again in the tab that leads: what waited is sent, and neither tab says it is signed out (review of X3b)', sent === true && back === true, [sent, back, await line(A), await line(B)]);
  // a sign-out while a read of the session is on its way (A was told by B to read the cache again, as another tab's
  // sign-in does): the read that was on its way does not bring the old session back
  await B.evaluate(() => { const c = new BroadcastChannel('vdex-org-session'); c.postMessage({ t: 'signed-in' }); c.close(); });
  await sleep(300);
  const race = await A.evaluate(async () => { const api = await import('./js/org/api.js'); const p = api.signOut(), q = api.session(); await p; await q; return { after: await api.session() }; });
  ok('…a sign-out is not undone by a read of the session that was on its way (review of X3b)', race.after === null, race);
  ok('no script error (two tabs open when the sign-in lapses)', real(n).length === 0, real(n));
  await d.ctx.close(); await n.ctx.close();
}

// The same, where the tabs cannot tell each other about the sign-in (each tab's session channel is its own here): the
// tab that follows learns it once it leads and is refused itself, though the tab that signed out has already emptied
// the cache (review of X3b).
async function laterLeaderCase(browser, org, line) {
  const own = () => { const BC = window.BroadcastChannel; if (BC) window.BroadcastChannel = class extends BC { constructor(n) { super(n === 'vdex-org-session' ? n + '-' + Math.random() : n); } }; };
  const d = await adminDevice(browser, org, 'lia2@example.com', 'Lead Team');
  const n = await memberDevice(browser, org, d, 'lmo@example.com', { name: 'Lmo', init: own });
  await tryFor(async () => ((await look(n.page)).sw || {}).name === 'Lead Team', 15000);
  const A = n.page, B = await n.ctx.newPage(); B.on('pageerror', e => n.errors.push('pageerror: ' + e.message));
  await B.goto(URL0); await B.waitForSelector('#rolodex .drum-btn'); await B.waitForSelector('#orgSwitch', { timeout: 20000 });
  const out = p => p.evaluate(async () => (await import('./js/org/shell.js')).signedOut());
  await sleep(3000);
  await newSecret(org);
  await addBooking({ page: A }, 'lb1', 'TEAM-ONLY lead');
  const aOut = await tryFor(() => out(A), 20000);
  await A.close();                                                            // the tab that led is closed: B leads
  const led = await tryFor(() => B.evaluate(() => !!window.vdexTeam.team._.leader), 15000);
  await B.evaluate(async () => { const t = window.vdexTeam.team; await t._.run(() => t._.sync.pull('test')).catch(() => null); });
  const bOut = await tryFor(() => out(B), 10000);
  const bl = await tryFor(async () => { const l = await line(B); return l && l.shown && l; }, 5000) || await line(B);
  ok('…where the tabs cannot tell each other, the tab that follows says it is signed out once it leads and is refused, though the other tab emptied the cache first (review of X3b)', aOut === true && led === true && bOut === true && !!bl && bl.shown && bl.buttons.join() === 'Sign in again', [aOut, led, bOut, bl]);
  ok('no script error (the tab that follows comes to lead)', real(n).length === 0, real(n));
  await d.ctx.close(); await n.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: LIMITS });
  try {
    if (want('a')) await questionGroup(browser, org);
    if (want('b')) { const d = await startGroup(browser, org); await d.ctx.close(); }
    if (want('d')) { const c = await switchGroup(browser, org); await c.admin.ctx.close(); await c.member.ctx.close(); }
    if (want('e')) await accountGroup(browser, org);
    if (want('f')) await partsGroup(browser, org);
    if (want('g')) await smallGroup(browser, org);
    if (want('h')) { await heldGroup(browser, org); await twoTabGroup(browser, org); }
    if (want('c')) { const c = await joinGroup(browser, org); await c.admin.ctx.close(); await c.member.ctx.close(); }
    if (want('i')) {
      // ORG134I=line,gone,back,tabs,early,lead runs only those parts of group i (when trying a change; the whole group is the test)
      const only = (process.env.ORG134I || '').split(',').filter(Boolean);
      if (!only.length) await lineGroup(browser, org);
      else for (const k of only) await ({ line: () => lineGroup(browser, org, { rest: false }), gone: () => goneAwayCase(browser, org, line), back: () => goneAwayCase(browser, org, line, { reinvite: true }), tabs: () => twoTabSignIn(browser, org, line), early: () => earlyTabCase(browser, org, line), lead: () => laterLeaderCase(browser, org, line) })[k]();
    }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
