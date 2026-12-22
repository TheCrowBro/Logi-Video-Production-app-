// Vdex for Organisations, the people of a team (docs/organisations-design.md §6.6, §7.6, §11, §13, §15.4, §22.5: track
// U2): the Team page and its sheets, in real pages (each browser context a device with its own storage and internet
// address) against the real organisation Worker in workerd (tests/org-harness.cjs). What the admin does through the
// screens (inviting by email and by link, sending again, cancelling, pages, removing a device or a member and waiting
// for the keys to change, Approve each device myself, letting a device in or refusing it, a new recovery key), what a
// member sees (DOC-8), the PIN before the five acts, the words for every notice, alert and refusal, and the page at
// 320 px with Extra large text and at desktop width.
// ORG134P=<letters> runs some groups only (a: the page, admin and member; b: inviting; c: pages, devices, strict mode,
// removing, the recovery key; d: notices, alerts, conflicts and words; e: read-only; f: small screens and desktop width;
// g: two tabs of one browser).
const { chromium } = require('playwright');
const path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const want = g => !process.env.ORG134P || process.env.ORG134P.includes(g);
const PIN = '246813';
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };

/* ------------------------------------------------ devices (as spec 134-org-shell makes them) ------------------------------------------------ */
let ips = 0;
async function newDevice(browser, { width = 420, height = 860, tour = true, init = null, at = '', wait = '#rolodex .drum-btn', touch = false } = {}) {
  const ip = '10.79.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: { 'X-Test-IP': ip }, hasTouch: touch });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  if (tour) await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  await ctx.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  if (init) await ctx.addInitScript(init);
  const d = { ctx, ip, errors: [], requests: [] };
  ctx.on('request', q => { const u = new URL(q.url()); d.requests.push(q.method() + ' ' + u.pathname + u.search + (q.method() === 'POST' ? ' ' + (q.postData() || '').slice(0, 300) : '')); });
  const page = d.page = await ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { if (m.type() === 'error') d.errors.push(m.text()); });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0 + at); if (wait) await page.waitForSelector(wait);
  return d;
}
const real = d => d.errors.filter(e => !/Failed to load resource|net::ERR_|org: ApiError|404|503|402|409|403/.test(e));
const sheetIs = (page, name, ms = 15000) => page.waitForFunction(n => { const all = document.querySelectorAll('.sheet'), top = all[all.length - 1]; return !!top && top.getAttribute('aria-label') === n; }, name, { timeout: ms });
const noSheet = (page, ms = 15000) => page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: ms });
const tap = (page, label) => page.locator('.sheet').last().locator('.sheet-body button, .sheet-body a.btn', { hasText: label }).first().click();
const tryFor = async (fn, ms = 10000) => { const until = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > until) return v; await sleep(80); } };
const top = page => page.evaluate(() => { const all = document.querySelectorAll('.sheet'), t = all[all.length - 1]; return t ? { name: t.getAttribute('aria-label'), text: t.querySelector('.sheet-body').innerText, said: (t.querySelector('.org-say') || {}).textContent || '', buttons: [...t.querySelectorAll('.sheet-body button, .sheet-body a.btn')].filter(b => b.offsetParent).map(b => b.innerText.trim()) } : null; });
async function signIn(org, d, email) {
  const page = d.page, after = Date.now();
  await page.fill('#org-email', email); await page.check('#org-agree');
  await tap(page, /^(Email me a code|Continue)$/); await sheetIs(page, 'Check your email');
  await page.fill('#org-code', (await org.codeFor(email, { after })) || '');
  await tap(page, 'Continue');
}
async function adminDevice(browser, org, email, name, opts = {}) {
  await org.trialClear(email);
  const d = await newDevice(browser, { at: 'index.html#team=start', ...opts });
  await sheetIs(d.page, 'Start a team');
  await signIn(org, d, email);
  await sheetIs(d.page, 'Name your team'); await d.page.fill('#org-name', name); await tap(d.page, 'Continue');
  await sheetIs(d.page, 'Your recovery key');
  d.secret = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back');
  await d.page.fill('#org-key-back', d.secret); await tap(d.page, 'Check it');
  await d.page.waitForSelector('#orgSwitch', { timeout: 30000 }); await noSheet(d.page);
  d.email = email; d.team = name;
  return d;
}
const invite = (admin, email, { name = '', pages = ['bookings', 'crew', 'gear', 'venues'], link = false } = {}) => admin.page.evaluate(a => window.vdexTeam.team.admin.invite(a), { email, name, pages, link, mail: true });
// A device that asks to join under an invitation already made; `until`: the sheet it waits for ('' when it gets in).
async function joiner(browser, org, email, opts = {}) {
  const d = await newDevice(browser, { at: 'index.html#team=join', ...opts });
  await sheetIs(d.page, 'Join a team');
  await signIn(org, d, email);
  d.email = email;
  return d;
}
async function memberDevice(browser, org, admin, email, opts = {}) {
  await invite(admin, email, { name: opts.name || '', pages: opts.pages });
  const d = await joiner(browser, org, email, opts);
  await sheetIs(d.page, 'You are invited'); await tap(d.page, 'Join');
  await d.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(d.page);
  return d;
}
const settle = page => page.evaluate(async () => { const t = window.vdexTeam.team, until = Date.now() + 10000; for (;;) { await t._.run(() => {}); if ((!t.pending().n && !t._.out.busy()) || Date.now() > until) return t.pending().n; await new Promise(r => setTimeout(r, 40)); } });
const pull = page => page.evaluate(() => window.vdexTeam.team._.run(() => window.vdexTeam.team._.sync.pull('test')).catch(() => null));

// A billing view held on the device for a test (a getter over the team's own, so a sync does not put it back), and let go.
const holdBilling = (page, b, extra = {}) => page.evaluate(([b, extra]) => { const x = window.vdexTeam.team._; const v = b ? { ...b, ...extra } : null; Object.defineProperty(x, 'billing', { configurable: true, get: () => v, set: () => {} }); if (v) x.closed = ''; x.emit('billing', v); }, [b, extra]);
const letBilling = page => page.evaluate(() => { const x = window.vdexTeam.team._; delete x.billing; x.billing = null; });
/* ------------------------------------------------ the Team page ------------------------------------------------ */
const openTeam = async page => { await page.evaluate(() => window.logiGo('team')); await page.waitForSelector('[data-part="members"] .org-card', { timeout: 15000 }); await sleep(200); };
const text = (page, sel = '#page') => page.evaluate(q => { const el = document.querySelector(q); return el ? el.innerText.replace(/\s+/g, ' ').trim() : ''; }, sel);
const partText = (page, key) => text(page, `[data-part="${key}"]`);
const pageButtons = (page, sel = '#page') => page.evaluate(q => [...document.querySelectorAll(q + ' button, ' + q + ' a.btn')].filter(b => b.offsetParent).map(b => (b.getAttribute('aria-label') || b.innerText).trim()), sel);
const press = (page, sel, label) => page.locator(sel + ' button', { hasText: label }).first().click();
// Every control that shows has a name a screen reader can say: its text, its label, or aria-label.
const unnamed = (page, sel) => page.evaluate(q => {
  const out = [];
  for (const el of document.querySelectorAll(`${q} button, ${q} a, ${q} input, ${q} select, ${q} textarea, ${q} summary, ${q} meter`)) {
    if (!el.offsetParent && el.tagName !== 'METER') continue;
    const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null, wrap = el.closest('label');
    const by = el.getAttribute('aria-labelledby'), named = (el.getAttribute('aria-label') || '').trim() || (by && document.getElementById(by) && document.getElementById(by).textContent.trim()) || (lab && lab.textContent.trim()) || (wrap && wrap.textContent.trim()) || (!/^(INPUT|SELECT|TEXTAREA|METER)$/.test(el.tagName) && el.textContent.trim()) || (el.title || '').trim();
    if (!named) out.push(el.tagName + '#' + el.id + '.' + el.className);
  }
  return out;
}, sel);
const fits = (page, sel = '') => page.evaluate(q => {
  const out = [], W = innerWidth, sheets = [...document.querySelectorAll('.sheet')], top = sheets[sheets.length - 1], scope = q ? document.querySelector(q) : top;
  if (document.documentElement.scrollWidth > W + 1) out.push('the page scrolls sideways (' + document.documentElement.scrollWidth + ')');
  if (!scope) return out.concat('nothing to look at');
  const body = scope.querySelector('.sheet-body'); if (body && body.scrollWidth > body.clientWidth + 1) out.push('the sheet scrolls sideways');
  // (B4b: the availability grid scrolls sideways inside its own box, .org-av-wrap, which itself must fit)
  for (const w of scope.querySelectorAll('.org-av-wrap')) { const r = w.getBoundingClientRect(); if (w.offsetParent && (r.right > W + 1 || r.left < -1)) out.push('org-av-wrap runs ' + Math.round(r.left) + ' to ' + Math.round(r.right)); }
  for (const el of scope.querySelectorAll('button, input, a, p, label, h1, h2, h3, strong, li, .org-key, .org-key-group, .org-code, meter')) { if (!el.offsetParent || el.closest('.org-av-wrap')) continue; const r = el.getBoundingClientRect(); if (r.width && (r.right > W + 1 || r.left < -1)) out.push((el.id || el.className || el.tagName) + ' runs ' + Math.round(r.left) + ' to ' + Math.round(r.right)); }
  for (const el of scope.querySelectorAll('button, input:not([type=checkbox]), a.btn')) { if (!el.offsetParent) continue; const r = el.getBoundingClientRect(); if (r.height < 40) out.push('a small target: ' + (el.textContent || el.id).trim().slice(0, 24) + ' (' + Math.round(r.height) + ' px)'); }
  return out;
}, sel);
const xl = () => { try { localStorage.setItem('logi-prefs', JSON.stringify({ text: 'xlarge' })); } catch (e) {} };
const setPin = page => page.evaluate(async p => { const l = await import('./js/lock.js'); await l.setPin(p); return l.enabled(); }, PIN);
async function typePin(page, pin) { await sheetIs(page, 'Your PIN'); await page.locator('.sheet').last().locator('input').first().fill(pin); await page.locator('.sheet').last().locator('button', { hasText: 'Continue' }).click(); }
const scopes = page => page.evaluate(() => JSON.parse(JSON.stringify(window.vdexTeam.team.state.scopes)));
const member = (page, email) => page.evaluate(e => { const m = window.vdexTeam.team.members().find(x => x.email === e); return m ? JSON.parse(JSON.stringify(m)) : null; }, email);
const openMember = async (page, label) => { await page.locator('[data-part="members"] .org-person', { hasText: label }).first().click(); await page.waitForSelector('.sheet'); await sleep(100); };

/* ============================== a: the page, for the admin and for a member ============================== */
async function pageGroup(browser, org) {
  const ad = await adminDevice(browser, org, 'ada@example.com', 'Blue Hour Films');
  const ben = await memberDevice(browser, org, ad, 'ben@example.com', { name: 'Ben' });
  await settle(ad.page); await pull(ad.page);
  await openTeam(ad.page);
  let order = await ad.page.evaluate(() => [...document.querySelectorAll('#page .page-card > *')].map(el => el.dataset.part || el.className.split(' ')[0] + (el.querySelector('h2') ? ':' + el.querySelector('h2').textContent : '')));
  ok('the admin’s Team page is drawn in the design’s order: the name, (out of team, banner), the General chat, notices, members, departments (B2), reports (B3), projects and templates (B4a), availability and approvals (B4b), expense claims and the gear wish list (Team Budget), rate cards and numbers (B4c), client links (B5a), my calendar feed (B4c), the device lock (B5d), devices, the archive, Download everything, Team settings, company sign-in and the staff list (B6), usage, then B1\'s cards', JSON.stringify(order) === JSON.stringify(['head', 'out', 'banner', 'org-chat-slot:General', 'notices', 'members', 'depts', 'reports', 'projects', 'templates', 'availability', 'approvals', 'claims', 'wishes', 'rates', 'numbers', 'clinks', 'feed', 'device-lock', 'devices', 'org-arch-slot:Archive', 'card:Download everything', 'settings', 'sso', 'scim', 'leave', 'usage', 'more']), order); // (more: B1's storage, keeping and email summary cards)
  let t = await text(ad.page);
  ok('…its heading is the team’s name, and says who the admin is', /Blue Hour Films/.test(await partText(ad.page, 'head')) && /You are its admin\./.test(t), t.slice(0, 200));
  ok('…Members lists Ben, a member with his pages and one device; Invite is there for the admin', /Ben/.test(await partText(ad.page, 'members')) && /Member · 1 device · Bookings, Contacts, Equipment, Venues/.test(await partText(ad.page, 'members')) && (await pageButtons(ad.page, '[data-part="members"]')).includes('Invite'), await partText(ad.page, 'members'));
  ok('…Team settings has the team’s name, documents, Approve each device myself, the recovery key, the subscription and Delete this team', ['The team’s name', 'Business details', 'Approve each device myself', 'Make a new recovery key', 'Subscription', 'Delete this team'].every(w => (t.includes(w) || t.toUpperCase().includes(w.toUpperCase()))), t);
  ok('…Usage has two meters with numbers', await ad.page.evaluate(() => document.querySelectorAll('[data-part="usage"] meter').length === 2) && /Text: .* of .* used/.test(await partText(ad.page, 'usage')) && /Files: .* of .* used/.test(await partText(ad.page, 'usage')));
  ok('every control on the admin’s Team page has a name', (await unnamed(ad.page, '#page')).length === 0, await unnamed(ad.page, '#page'));
  // DOC-8: what a member sees
  await openTeam(ben.page);
  t = await text(ben.page);
  const bens = await pageButtons(ben.page);
  ok('a member’s Team page: who is in the team, with no Invite, no Team settings and no Delete', /Members/.test(t) && /Ben/.test(t) && /ada@example\.com|Admin/.test(await partText(ben.page, 'members')) && !bens.includes('Invite') && !/Team settings|Delete this team|Approve each device myself|recovery key/i.test(t), [bens, t.slice(0, 400)]);
  ok('…it says every member can see who is in the team, their pages and devices', /Every member of the team can see who is in it, their pages and their devices\./.test(t));
  await openMember(ben.page, 'Admin');
  let s = await top(ben.page);
  const adSafety = await ad.page.evaluate(() => window.vdexTeam.team.me.safety);
  ok('…the admin’s sheet shows every page and the admin’s device with its safety code, and offers nothing but Close', /Every page/.test(s.text) && s.text.replace(/\s+/g, ' ').includes(adSafety) && JSON.stringify(s.buttons) === '["Close"]', [s, adSafety]);
  await tap(ben.page, 'Close'); await noSheet(ben.page);
  await openMember(ben.page, 'Ben');
  s = await top(ben.page);
  const benSafety = await ben.page.evaluate(() => window.vdexTeam.team.me.safety);
  ok('…his own sheet: his pages and this device (with its code), no Remove for the device he is using, and no Change pages', /Bookings, Contacts, Equipment, Venues/.test(s.text) && /\(this device\)/.test(s.text) && s.text.replace(/\s+/g, ' ').includes(benSafety) && JSON.stringify(s.buttons) === '["Close"]', s);
  await tap(ben.page, 'Close'); await noSheet(ben.page);
  ok('…his Devices card shows this device’s safety code, Rename, and the team’s history number to compare', (await partText(ben.page, 'devices')).replace(/\s+/g, ' ').includes(benSafety) && (await pageButtons(ben.page, '[data-part="devices"]')).includes('Rename') && /The team’s history on this device: entry \d+, [0-9a-zA-Z_-]{8}\./.test(await partText(ben.page, 'devices')), await partText(ben.page, 'devices'));
  const heads = [await ad.page.evaluate(() => window.vdexTeam.team.head()), await ben.page.evaluate(() => window.vdexTeam.team.head())];
  ok('…and the admin’s page shows the same number when the two hold the same history', heads[0].n === heads[1].n && (await partText(ad.page, 'devices')).includes(`entry ${heads[0].n}, ${heads[0].h.slice(0, 8)}`), heads);
  ok('every control on the member’s Team page has a name', (await unnamed(ben.page, '#page')).length === 0, await unnamed(ben.page, '#page'));
  await openMember(ad.page, 'Ben');
  s = await top(ad.page);
  ok('the admin opens Ben: the same safety code as Ben’s own device shows, with Change pages, Remove (his device) and Remove from the team', s.text.replace(/\s+/g, ' ').includes(benSafety) && ['Change pages', 'Remove from the team'].every(b => s.buttons.includes(b)) && s.buttons.includes('Remove'), s);
  await tap(ad.page, 'Close'); await noSheet(ad.page);
  ok('no script error (admin, member)', real(ad).length === 0 && real(ben).length === 0, real(ad).concat(real(ben)));
  return { ad, ben };
}

/* ============================== b: inviting ============================== */
async function inviteGroup(browser, org, { ad }) {
  const page = ad.page;
  await openTeam(page);
  await press(page, '[data-part="members"]', 'Invite'); await sheetIs(page, 'Invite someone');
  let f = await page.evaluate(() => ({ focus: document.activeElement.id, ticks: Object.fromEntries([...document.querySelectorAll('.org-pages input')].map(b => [b.id.replace('org-invite-', ''), b.checked])) }));
  ok('Invite: the address box has the focus; Bookings, Contacts, Equipment and Venues are ticked; Money, Insurance and TC Notes are not', f.focus === 'org-invite-email' && JSON.stringify(f.ticks) === JSON.stringify({ bookings: true, crew: true, gear: true, venues: true, money: false, insurance: false, tcnotes: false }), f);
  let s = await top(page);
  ok('…it shows the two ways in, each with its line, and that an invitation runs 14 days and a link is for one person, once', s.buttons.includes('Email an invitation') && s.buttons.includes('Make a join link') && /They are added the next time someone in the team has Vdex open\./.test(s.text) && /They are added at once\. Send the link yourself, by a way you trust\./.test(s.text) && /runs 14 days/.test(s.text) && /for one person and works once/.test(s.text), s);
  await page.uncheck('#org-invite-bookings'); await page.check('#org-invite-money');
  let t1 = await page.evaluate(() => [document.getElementById('org-invite-bookings').checked, document.getElementById('org-invite-money').checked]);
  await page.uncheck('#org-invite-bookings');
  let t2 = await page.evaluate(() => [document.getElementById('org-invite-bookings').checked, document.getElementById('org-invite-money').checked]);
  ok('…Money needs Bookings: ticking Money ticks Bookings, and unticking Bookings unticks Money', t1.join() === 'true,true' && t2.join() === 'false,false', [t1, t2]);
  await page.check('#org-invite-bookings');
  for (const [email, words] of [['ada@example.com', /That is your own address\./], ['ben@example.com', /Ben is already in the team\./], ['nobody', /Type their email address\./]]) {
    await page.fill('#org-invite-email', email); await tap(page, 'Email an invitation');
    await tryFor(async () => words.test((await top(page)).said), 8000);
    ok(`…${email}: "${String(words).slice(1, -1).replace(/\\/g, '')}"`, words.test((await top(page)).said), await top(page));
  }
  // by email
  let after = Date.now();
  await page.fill('#org-invite-email', 'cy@example.com'); await page.fill('#org-invite-name', 'Cy'); await tap(page, 'Email an invitation');
  await sheetIs(page, 'Invitation made');
  s = await top(page);
  await org.settle();
  const mail = await tryFor(() => org.mail.find(m => m.to === 'cy@example.com' && m.at >= after), 5000);
  ok('Email an invitation: the sheet says it was emailed and when they are added; the email went', /An invitation was emailed to cy@example\.com\. Cy will be added the next time someone in the team has Vdex open/.test(s.text) && !!mail, s);
  await tap(page, 'Done'); await noSheet(page);
  ok('…Members lists the invitation, with the day it runs out', /INVITATIONS|Invitations/.test(await partText(page, 'members')) && /Cy Invited · waits until \d+ \w+ \d{4}/.test(await partText(page, 'members')), await partText(page, 'members'));
  // already invited: Send again, at once (too soon)
  await press(page, '[data-part="members"]', 'Invite'); await sheetIs(page, 'Invite someone');
  await page.fill('#org-invite-email', 'cy@example.com'); await tap(page, 'Email an invitation');
  await sheetIs(page, 'Already invited');
  s = await top(page);
  ok('an address already invited: "<address> is already invited. Send the invitation again?", with Send again', /cy@example\.com is already invited\. Send the invitation again\?/.test(s.text) && s.buttons.includes('Send again'), s);
  await tap(page, 'Send again');
  await tryFor(async () => /short time ago/.test((await top(page)).said), 8000);
  s = await top(page);
  ok('…sent again a moment after the first: it says when it can be sent, and what to tell them meanwhile', /This invitation was emailed a short time ago\. It can be sent again in \d+ minutes\. Or tell cy@example\.com to open vdex\.crowmade\.app\/index\.html#team=join and sign in with that address\./.test(s.said), s);
  await tap(page, 'Close'); await noSheet(page);
  // ten minutes on, Send again from the invitation's sheet works
  await org.skew(11 * 60e3);
  after = Date.now();
  await openMember(page, 'Cy');
  await tap(page, 'Send again');
  await tryFor(async () => /emailed to cy@example\.com again/.test((await top(page)).said), 8000);
  s = await top(page); await org.settle();
  ok('Send again (ten minutes later): "The invitation was emailed to … again", with how many more times it can be sent', /The invitation was emailed to cy@example\.com again\. It can be sent \d+ more times?\./.test(s.said) && !!org.mail.find(m => m.to === 'cy@example.com' && m.at >= after), s);
  await tap(page, 'Close'); await noSheet(page);
  await org.skew(0);
  // no email today: said before anything is made
  const sent = await org.peek({ team: await page.evaluate(() => window.vdexTeam.id) }).then(p => (p.kv && p.kv.daily && p.kv.daily.inv) || null).catch(() => null);
  await org.set({ limits: { invitePerTeamDay: 1 } });
  try {
    after = Date.now();
    await press(page, '[data-part="members"]', 'Invite'); await sheetIs(page, 'Invite someone');
    await page.fill('#org-invite-email', 'dee@example.com'); await tap(page, 'Email an invitation');
    await sheetIs(page, 'The email can’t be sent today');
    s = await top(page);
    ok('when no email can go today the sheet says so before the invitation is made, and offers both ways', /no email will go to dee@example\.com/.test(s.text) && /tell dee@example\.com yourself to open vdex\.crowmade\.app\/index\.html#team=join and sign in/.test(s.text) && s.buttons.includes('Make the invitation without an email') && s.buttons.includes('Make a join link instead') && !(await member(page, 'dee@example.com')), [s, sent]);
    await tap(page, 'Make the invitation without an email'); await sheetIs(page, 'Invitation made');
    s = await top(page); await org.settle();
    ok('…made without its email: the sheet says what to tell them, and no email went', /the email could not be sent today\. Tell dee@example\.com to open vdex\.crowmade\.app\/index\.html#team=join and sign in with that address\./.test(s.text) && !org.mail.some(m => m.to === 'dee@example.com' && m.at >= after) && (await member(page, 'dee@example.com') || {}).state === 'invited', s);
    await tap(page, 'Done'); await noSheet(page);
  } finally { await org.set({ limits: { invitePerTeamDay: null } }); }
  // the address holds too many invitations: `full` (the server's answer, made so here)
  await page.route('**/org/t/*/log', async r => { const res = await r.fetch(), b = await res.json().catch(() => null); await r.fulfill({ response: res, json: b && b.head ? { ...b, mail: 'full' } : b }); });
  await press(page, '[data-part="members"]', 'Invite'); await sheetIs(page, 'Invite someone');
  await page.fill('#org-invite-email', 'eve@example.com'); await tap(page, 'Email an invitation');
  await sheetIs(page, 'Invitation made');
  s = await top(page);
  await page.unroute('**/org/t/*/log');
  ok('`full`: "This person has too many invitations waiting. Send them the link instead.", with the link on offer', /This person has too many invitations waiting\. Send them the link instead\./.test(s.text) && s.buttons.includes('Make a join link instead'), s);
  await tap(page, 'Make a join link instead'); await sheetIs(page, 'The join link');
  s = await top(page);
  let link = await page.inputValue('#org-link'), eve = await member(page, 'eve@example.com');
  ok('…which cancels that invitation and makes one with a join link, shown once, for one person and one use', /#team=/.test(link) && eve && eve.state === 'invited' && eve.link === true && /for one person and works once/.test(s.text) && /Vdex cannot show it again/.test(s.text) && s.buttons.includes('Copy the link'), [s, link, eve]);
  await tap(page, 'Done'); await noSheet(page);
  // Make a join link directly
  await press(page, '[data-part="members"]', 'Invite'); await sheetIs(page, 'Invite someone');
  await page.fill('#org-invite-email', 'fay@example.com'); await page.fill('#org-invite-name', 'Fay'); await tap(page, 'Make a join link');
  await sheetIs(page, 'The join link');
  link = await page.inputValue('#org-link');
  ok('Make a join link: the link to send, with how to send it', /#team=/.test(link) && /Send this link to Fay yourself, by a way you trust/.test((await top(page)).text), link);
  await tap(page, 'Done'); await noSheet(page);
  await tryFor(async () => /Fay Join link, not used yet/.test(await partText(page, 'members')), 8000);
  ok('…the invitation shows as a join link not used yet', /Fay Join link, not used yet/.test(await partText(page, 'members')), [await partText(page, 'members'), await member(page, 'fay@example.com'), await page.evaluate(() => window.vdexTeam.team.members().map(m => [m.mid, m.name, m.email, m.state]))]);
  // Cancel
  await openMember(page, 'Fay'); await tap(page, 'Cancel the invitation');
  await noSheet(page);
  await tryFor(async () => !(await member(page, 'fay@example.com')), 8000);
  ok('Cancel the invitation: it is gone from the team', !(await member(page, 'fay@example.com')) && !/Fay/.test(await partText(page, 'members')), await partText(page, 'members'));
  // Asked before each thing the sheet sends (`before`: B6, the staff list): it is given what is about to go, and stops it.
  await page.evaluate(async () => {
    const m = await import('./js/org/members.js'), x = window.vdexTeam.team._, real = x.req.bind(x), T = window.HOOK = { sent: [], got: [], stop: 1 }; T.back = () => { x.req = real; };
    x.req = (name, o = {}) => { if (name === 'invitePrepare' || name === 'inviteResend') T.sent.push(name); if (name === 'log' && o.body) T.sent.push(...o.body.entries.map(e => e.op).filter(op => op === 'invite' || op === 'uninvite')); return real(name, o); };
    T.open = (email, stop) => { T.sent = []; T.got = []; T.stop = stop; m.inviteSheet(window.vdexTeam.team, () => {}, { before: async (p, mid) => { T.got.push({ ...p, mid }); if (T.got.length >= T.stop) throw m.said('LOOK AGAIN ' + T.got.length); } }); document.getElementById('org-invite-email').value = email; };
  });
  const hook = () => page.evaluate(() => ({ sent: window.HOOK.sent, got: window.HOOK.got })), stopped = async n => { await tryFor(async () => (await top(page)).said.includes('LOOK AGAIN ' + n), 8000); return (await top(page)).said.includes('LOOK AGAIN ' + n) ? hook() : null; };
  const hooked = async (email, stop, button) => { await page.evaluate(([e, n]) => window.HOOK.open(e, n), [email, stop]); await sheetIs(page, 'Invite someone'); await tap(page, button); };
  const shut = async () => { await page.keyboard.press('Escape'); await noSheet(page); };
  let hk;
  await hooked('hal@example.com', 1, 'Email an invitation'); hk = await stopped(1); await shut();
  ok('the sheet asks before it sends: with what is about to go, and nothing goes when the answer is no', !!hk && !hk.sent.length && hk.got[0].email === 'hal@example.com' && hk.got[0].pages.includes('bookings'), hk);
  await hooked('hal@example.com', 2, 'Email an invitation'); hk = await stopped(2); await shut();
  ok('…again once the address has been looked at, just before the invitation', !!hk && hk.sent.join() === 'invitePrepare', hk);
  await hooked('hal@example.com', 1, 'Make a join link'); hk = await stopped(1); await shut();
  ok('…before a join link', !!hk && !hk.sent.length, hk);
  await org.set({ limits: { invitePerTeamDay: 1 } });
  try {
    for (const b of ['Make the invitation without an email', 'Make a join link instead']) {
      await hooked('hal@example.com', 2, 'Email an invitation'); await sheetIs(page, 'The email can’t be sent today'); await tap(page, b); hk = await stopped(2); await shut();
      ok(`…before “${b}”`, !!hk && hk.sent.join() === 'invitePrepare', hk);
    }
  } finally { await org.set({ limits: { invitePerTeamDay: null } }); }
  await hooked('cy@example.com', 2, 'Email an invitation'); await sheetIs(page, 'Already invited'); await tap(page, 'Send again'); hk = await stopped(2); await shut();
  ok('…before Send again, to someone invited already', !!hk && hk.sent.join() === 'invitePrepare', hk);
  await page.route('**/org/t/*/log', async r => { const res = await r.fetch(), b = await res.json().catch(() => null); await r.fulfill({ response: res, json: b && b.head ? { ...b, mail: 'full' } : b }); });
  await hooked('hal@example.com', 3, 'Email an invitation'); await sheetIs(page, 'Invitation made'); await page.unroute('**/org/t/*/log');
  await tap(page, 'Make a join link instead'); hk = await stopped(3); await shut();
  ok('…and before an invitation is cancelled for a link instead: it stands', !!hk && hk.sent.join() === 'invitePrepare,invitePrepare,invite' && hk.got[1].mid === '' && hk.got[2].mid === ((await member(page, 'hal@example.com')) || {}).mid && (await member(page, 'hal@example.com')).state === 'invited', hk);
  await page.route('**/org/t/*/invite/resend', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mail: 'full', left: 1 }) }));
  await hooked('hal@example.com', 3, 'Email an invitation'); await sheetIs(page, 'Already invited'); await tap(page, 'Send again'); await sheetIs(page, 'Send them the link instead'); await page.unroute('**/org/t/*/invite/resend');
  await tap(page, 'Make a join link instead'); hk = await stopped(3); await shut();
  ok('…also where Send again leads to a link', !!hk && hk.sent.join() === 'invitePrepare,inviteResend' && !hk.got[0].mid && !!hk.got[1].mid && hk.got[2].mid === hk.got[1].mid && ((await member(page, 'hal@example.com')) || {}).link !== true, hk);
  await page.evaluate(async () => { window.HOOK.back(); const t = window.vdexTeam.team; await t.admin.uninvite(t.members().find(m => m.email === 'hal@example.com').mid); });
  ok('no script error (inviting)', real(ad).length === 0, real(ad));
}

/* ============================== c: pages, devices, strict mode, removing, the recovery key ============================== */
async function peopleGroup(browser, org, { ad, ben }) {
  const page = ad.page;
  ok('(a PIN is set on the admin’s device)', await setPin(page) === true);
  await openTeam(page);
  // pages: give Money, then take it away (the keys change)
  await openMember(page, 'Ben'); await tap(page, 'Change pages'); await sheetIs(page, 'Pages for Ben');
  await page.check('#org-pages-money'); await tap(page, 'Save');
  await sheetIs(page, 'Ben'); ok('…Save goes back to Ben’s sheet, which shows the page given', /Bookings, Contacts, Equipment, Venues, Money|Money/.test((await top(page)).text), await top(page));
  await tap(page, 'Close'); await noSheet(page);
  await tryFor(() => ben.page.evaluate(() => window.vdexTeam.me.pages.includes('money')), 15000);
  ok('Change pages: Ben is given Money, and his device has it', await ben.page.evaluate(() => window.vdexTeam.me.pages.includes('money')));
  const before = await scopes(page);
  await openMember(page, 'Ben'); await tap(page, 'Change pages'); await sheetIs(page, 'Pages for Ben');
  let s = await top(page);
  ok('…the sheet says what taking a page away does to its key', /Taking a page away changes its key, so Ben’s devices cannot read what is written there from then on/.test(s.text), s);
  await page.uncheck('#org-pages-money'); await tap(page, 'Save');
  await sheetIs(page, 'Pages changed', 30000);
  s = await top(page); const after = await scopes(page);
  ok('…taking Money away: the screen waits for the new key, then says it is changed', /Ben no longer has Money\. The keys are changed: what is written from now on is closed to Ben\./.test(s.text) && after.money.e === before.money.e + 1 && !after.money.due, [s, before.money, after.money]);
  await tap(page, 'Done'); await sheetIs(page, 'Ben'); await tap(page, 'Close'); await noSheet(page);
  // strict mode on (no PIN), a device waits and is let in after the codes are compared
  await page.check('#org-strict');
  await tryFor(() => page.evaluate(() => window.vdexTeam.team.state.admit === 'strict'), 10000);
  ok('Approve each device myself, turned on: no PIN asked, and the team is in strict mode', await page.evaluate(() => window.vdexTeam.team.state.admit === 'strict' && !document.querySelector('.sheet')));
  await invite(ad, 'gus@example.com', { name: 'Gus' });
  const gus = await joiner(browser, org, 'gus@example.com');
  await sheetIs(gus.page, 'You are invited'); await tap(gus.page, 'Join');
  await sheetIs(gus.page, 'Waiting for your admin', 30000);
  const gusCode = await gus.page.evaluate(() => [...document.querySelectorAll('.sheet .org-code span')].map(x => x.textContent).join(' '));
  await tryFor(async () => /Waiting to be let in/i.test(await partText(page, 'devices')), 30000);
  ok('the admin’s Devices card shows Gus’s device waiting, with its code', /Gus asks to add a device\. Compare the code \d{5} \d{5} \d{5} \d{5} \d{5} with them, then Let in or Refuse\./.test(await partText(page, 'devices')), await partText(page, 'devices'));
  await press(page, '[data-part="devices"]', 'Let in or refuse'); await sheetIs(page, 'Let Gus’s device in?');
  s = await top(page);
  const shown = await page.evaluate(() => [...document.querySelectorAll('.sheet .org-code span')].map(x => x.textContent).join(' '));
  ok('Let in: "Ask Gus to read you the code on their screen. Let them in only if it is the same as this one." — the same code Gus’s screen shows', /Ask Gus to read you the code on their screen\. Let them in only if it is the same as this one\./.test(s.text) && shown === gusCode && gusCode.length === 29 && s.buttons.join() === 'Let in,Refuse,Not now', [s, shown, gusCode]);
  await tap(page, 'Let in'); await noSheet(page);
  await gus.page.waitForSelector('#orgSwitch', { timeout: 40000 });
  ok('…a member’s device is let in without the PIN, and opens the team', !(await page.evaluate(() => !!document.querySelector('.lock, .sheet'))) && await gus.page.evaluate(() => !!window.vdexTeam));
  // refuse
  await invite(ad, 'hal@example.com', { name: 'Hal' });
  const hal = await joiner(browser, org, 'hal@example.com');
  await sheetIs(hal.page, 'You are invited'); await tap(hal.page, 'Join'); await sheetIs(hal.page, 'Waiting for your admin', 30000);
  await tryFor(async () => /Hal asks to add a device/.test(await partText(page, 'devices')), 30000);
  await press(page, '[data-part="devices"]', 'Let in or refuse'); await sheetIs(page, 'Let Hal’s device in?');
  await tap(page, 'Refuse'); await noSheet(page);
  await tryFor(async () => !/Hal asks/.test(await partText(page, 'devices')), 8000);
  const refused = await tryFor(async () => (await top(hal.page) || {}).name === 'Not let in', 40000);
  ok('Refuse: the request leaves the admin’s page, and Hal’s device is told it was not let in', refused && !/Hal asks/.test(await partText(page, 'devices')) && /This device was not let in to the team\. Ask your admin\./.test((await top(hal.page)).text), await top(hal.page));
  await hal.ctx.close();
  // a request whose invitation is cancelled while it waits (from the admin's other device, or as it runs out): the
  // server forgets it, so it must leave the page by itself; and Let in, pressed on a sheet opened before, says so
  await invite(ad, 'jay@example.com', { name: 'Jay' });
  const jay = await joiner(browser, org, 'jay@example.com');
  await sheetIs(jay.page, 'You are invited'); await tap(jay.page, 'Join'); await sheetIs(jay.page, 'Waiting for your admin', 30000);
  await tryFor(async () => /Jay asks to add a device/.test(await partText(page, 'devices')), 30000);
  await page.evaluate(m => window.vdexTeam.team.admin.uninvite(m), (await member(page, 'jay@example.com')).mid);
  await tryFor(async () => !/Jay asks/.test(await partText(page, 'devices')) && !/Jay asks/.test(await partText(page, 'notices')), 10000);
  ok('a request whose invitation is cancelled while it waits leaves Devices and Notices by itself, and is not counted', !/Jay asks/.test(await partText(page, 'devices')) && !/Jay asks/.test(await partText(page, 'notices')) && await page.evaluate(() => window.vdexTeam.team.notices().filter(n => n.kind === 'join' && !n.seen).length === 0), [await partText(page, 'devices'), await partText(page, 'notices')]);
  await jay.ctx.close();
  await invite(ad, 'ivy@example.com', { name: 'Ivy' });
  const ivy = await joiner(browser, org, 'ivy@example.com');
  await sheetIs(ivy.page, 'You are invited'); await tap(ivy.page, 'Join'); await sheetIs(ivy.page, 'Waiting for your admin', 30000);
  await tryFor(async () => /Ivy asks to add a device/.test(await partText(page, 'devices')), 30000);
  await press(page, '[data-part="devices"]', 'Let in or refuse'); await sheetIs(page, 'Let Ivy’s device in?');
  await page.evaluate(m => window.vdexTeam.team.admin.uninvite(m), (await member(page, 'ivy@example.com')).mid);
  await tap(page, 'Let in');
  await tryFor(async () => /no longer there/.test(((await top(page)) || {}).text || ''), 10000);
  s = await top(page);
  ok('…and Let in, pressed on a sheet opened before: "That request is no longer there", the notice read, nothing let in', !!s && /That request is no longer there/.test(s.text) && await page.evaluate(() => window.vdexTeam.team.notices().filter(n => n.kind === 'join' && !n.seen).length === 0) && !(await member(page, 'ivy@example.com')), s);
  if (s) await page.keyboard.press('Escape');
  await noSheet(page).catch(() => {});
  ok('…and it is listed no more', !/Ivy asks/.test(await partText(page, 'devices')) && !/Ivy asks/.test(await partText(page, 'notices')), [await partText(page, 'devices'), await partText(page, 'notices')]);
  await ivy.ctx.close();
  // strict mode off: the PIN, a wrong one first
  await page.uncheck('#org-strict');
  await typePin(page, '000000');
  await tryFor(() => page.evaluate(() => /That PIN is not right/.test([...document.querySelectorAll('.toast')].map(t => t.textContent).join())), 5000);
  ok('turning Approve each device myself off asks for the PIN; a wrong one changes nothing and says so', await page.evaluate(() => window.vdexTeam.team.state.admit === 'strict' && document.getElementById('org-strict').checked && /That PIN is not right\. Nothing was changed\./.test([...document.querySelectorAll('.toast')].map(t => t.textContent).join())));
  await page.uncheck('#org-strict'); await typePin(page, PIN);
  await tryFor(() => page.evaluate(() => window.vdexTeam.team.state.admit === 'auto'), 10000);
  ok('…with the right PIN it is off', await page.evaluate(() => window.vdexTeam.team.state.admit === 'auto'));
  // remove a member: the PIN, then the keys change and the screen waits
  const sc0 = await scopes(page);
  await openTeam(page);
  await openMember(page, 'Gus'); await tap(page, 'Remove from the team'); await sheetIs(page, 'Remove Gus?');
  s = await top(page);
  ok('Remove from the team: the sheet says what happens to Gus, his devices and the keys', /Gus leaves the team, with every device/.test(s.text) && /the keys of Gus’s pages are changed/.test(s.text) && /this screen waits for it/.test(s.text), s);
  await tap(page, 'Remove'); await typePin(page, '111111');
  await sleep(500);
  ok('…a wrong PIN removes no one', (await member(page, 'gus@example.com') || {}).state === 'member');
  await tap(page, 'Remove'); await typePin(page, PIN);
  await sheetIs(page, 'Gus is removed', 30000);
  s = await top(page); const sc1 = await scopes(page);
  ok('…with the PIN: removed, and the screen waited until the keys were changed', /Gus is no longer in the team\. The keys are changed/.test(s.text) && !(await member(page, 'gus@example.com')) && ['bookings', 'crew', 'gear', 'venues'].every(p => sc1[p].e === sc0[p].e + 1 && !sc1[p].due), [s.text, sc0, sc1]);
  await tap(page, 'Done'); await noSheet(page);
  await tryFor(() => gus.page.evaluate(() => window.vdexTeam && window.vdexTeam.team._.gone === 'removed'), 30000);
  ok('…Gus’s device believes it from the log: it is out of the team', await gus.page.evaluate(() => window.vdexTeam && window.vdexTeam.team._.gone === 'removed'));
  await gus.ctx.close();
  // a new recovery key: the PIN, shown once, typed back
  const rec0 = await page.evaluate(() => JSON.stringify(window.vdexTeam.team.state.recovery));
  await press(page, '[data-part="settings"]', 'Make a new recovery key');
  await typePin(page, PIN);
  await sheetIs(page, 'A new recovery key'); await tap(page, 'Make a new key');
  await sheetIs(page, 'Your new recovery key');
  const secret = await page.evaluate(() => [...document.querySelectorAll('.sheet .org-key-group')].map(g => g.textContent).join(' '));
  s = await top(page);
  ok('Make a new recovery key: after the PIN, eight groups, Copy, Print, and that nothing is sent until it is typed back', secret.split(' ').length === 8 && ['Copy', 'Print', 'I have written it down'].every(b => s.buttons.includes(b)) && /Nothing has been sent yet: if you close this now, your old key still works\./.test(s.text), s);
  await tap(page, 'Print');
  ok('…Print prints', await page.evaluate(() => window.__printed) === 1);
  await tap(page, 'I have written it down'); await sheetIs(page, 'Type the new key back');
  const wrong = secret.split(' '); wrong[2] = wrong[2] === 'AAAA' ? 'BBBB' : 'AAAA';
  await page.fill('#org-new-key-back', wrong.join(' ')); await tap(page, 'Check it');
  await tryFor(async () => /Group 3 of 8 is not right/.test((await top(page)).said), 5000);
  ok('…a wrong group is named', /Group 3 of 8 is not right\. Check it against what you wrote down\./.test((await top(page)).said) && await page.evaluate(() => JSON.stringify(window.vdexTeam.team.state.recovery)) === rec0);
  await page.fill('#org-new-key-back', secret.toLowerCase()); await tap(page, 'Check it');
  await sheetIs(page, 'Your new recovery key is set', 30000);
  ok('…typed back right: the new key is in the team’s history', await page.evaluate(() => JSON.stringify(window.vdexTeam.team.state.recovery)) !== rec0);
  await tap(page, 'Done'); await noSheet(page);
  // the admin's own second device: let in with the PIN
  const two = await joiner(browser, org, 'ada@example.com');
  await sheetIs(two.page, 'Approve this device', 30000);
  await tryFor(async () => /asks to add a device/.test(await partText(page, 'devices')), 30000);
  await press(page, '[data-part="devices"]', 'Let in or refuse'); await sheetIs(page, 'Let your new device in?');
  s = await top(page);
  ok('the admin’s own new device: "Look at the code on your new device’s screen", in strict mode or not', /Look at the code on your new device’s screen\. Let it in only if it is the same as this one\./.test(s.text), s);
  await tap(page, 'Let in'); await typePin(page, '999999'); await sleep(600);
  ok('…a wrong PIN lets nothing in', (await member(page, 'ada@example.com')).devices.length === 1);
  await tap(page, 'Let in'); await typePin(page, PIN);
  await two.page.waitForSelector('#orgSwitch', { timeout: 40000 });
  ok('…with the PIN the admin’s second device is in', (await member(page, 'ada@example.com')).devices.length === 2);
  // removing a device of a member: Ben's
  const sc2 = await scopes(page);
  await openTeam(page);
  await openMember(page, 'Ben');
  await page.locator('.sheet').last().locator('.org-device button', { hasText: 'Remove' }).first().click();
  await sheetIs(page, 'Remove Desktop app?').catch(() => {});
  s = await top(page);
  ok('Remove a device: the sheet names it, shows its code, and says the keys change', /stops syncing with the team/.test(s.text) && /the keys of its pages are changed/.test(s.text), s);
  await tap(page, 'Remove it');
  await sheetIs(page, 'Device removed', 30000);
  const sc3 = await scopes(page);
  ok('…removed, and the screen waited for the new keys', /The keys are changed/.test((await top(page)).text) && ['bookings', 'crew', 'gear', 'venues'].every(p => sc3[p].e === sc2[p].e + 1 && !sc3[p].due), [sc2, sc3]);
  await tap(page, 'Done'); await sheetIs(page, 'Ben'); await tap(page, 'Close'); await noSheet(page);
  ok('no script error (people)', real(ad).length === 0 && real(two).length === 0, real(ad).concat(real(two)));
  await two.ctx.close();
}

/* ============================== d: notices, alerts, conflicts, and the words for every refusal ============================== */
async function wordsGroup(browser, org) {
  const ad = await adminDevice(browser, org, 'ida@example.com', 'Lantern');
  const jo = await memberDevice(browser, org, ad, 'jo@example.com', { name: 'Jo' });
  const page = ad.page; await settle(page); await pull(page);
  const jmid = await jo.page.evaluate(() => window.vdexTeam.me.mid), jdid = await jo.page.evaluate(() => window.vdexTeam.team.me.did), jsafe = await jo.page.evaluate(() => window.vdexTeam.team.me.safety);
  const amid = await page.evaluate(() => window.vdexTeam.me.mid);
  await openTeam(page);
  const N = [
    [{ kind: 'history', mid: jmid, did: jdid }, 'Jo’s device and this device do not agree about the team’s history. If Jo did not do this on purpose, tell your admin.'],
    [{ kind: 'ahead', mid: jmid, did: jdid }, 'Jo’s device sent something that names team history the server has not shown this device. Tell your admin.'],
    // (the admin reads these: they are the one who can shut a device out, so they are never told to tell their admin)
    [{ kind: 'device', mid: jmid, did: jdid, via: 'auto', safety: jsafe }, `A new device joined as Jo. Its safety code is ${jsafe}. If you did not expect it, compare its safety code with Jo, and remove it if it is not theirs.`],
    [{ kind: 'gave-keys', mid: jmid, did: jdid, safety: jsafe }, `This device let Jo’s new device in and gave it the keys to their pages. Its safety code is ${jsafe}. If you did not expect a new device for Jo, compare its safety code with them, and remove it if it is not theirs: that changes the keys and shuts it out.`],
    [{ kind: 'deleted-over', rid: 'booking:x' }, 'Something you deleted had been changed by someone else. It stays deleted.'],
    [{ kind: 'lost-key', s: 'crew', e: 2, did: jdid, mid: jmid }, 'A new key for Contacts never reached this device. Vdex is making another.'],
    [{ kind: 'wrap-refusals', by: amid, to: jmid, n: 3 }, 'Jo’s Vdex refused keys sent by ida@example.com’s 3 times.'],
    [{ kind: 'mail-failed', what: 'invite', mid: jmid, at: 1 }, 'The invitation email to Jo could not be sent.'],
    [{ kind: 'mail-failed', what: 'device', mid: '', at: 2 }, 'The new-device email could not be sent. Vdex tried three times.'],
    // the weekly licence check (§10.13): a warning and a ban, each with how to contest it
    [{ kind: 'check', kinds: ['shared'], week: 2, mids: [jmid], banned: [] }, 'Vdex’s weekly licence check found one member’s sign-in used from two countries in the same hours (Jo). This is week 2 in a row for the member it is about: if it keeps happening, Vdex will review it and may suspend their sign-in to every team. If this is your team’s normal use, or you think it is wrong, reply to support@crowmade.app.'],
    [{ kind: 'check', kinds: ['paid'], week: 0, mids: [], banned: [] }, 'Vdex’s weekly licence check found more used than is paid for. A finding about what the team pays for never stops anyone’s sign-in. If'],
    [{ kind: 'check', kinds: ['shared', 'devices'], week: 4, mids: [jmid], banned: [jmid] }, 'Vdex’s weekly licence check found one member’s sign-in used from two countries in the same hours; many new devices on one member’s sign-in (Jo). Jo can no longer sign in to any team. If this is your team’s normal use, or you think it is wrong, reply to support@crowmade.app.'],
    [{ kind: 'check-closed', text: 'Vdex’s weekly licence check has closed what it found in your team over the last weeks: there is nothing to act on, and the count of weeks starts again.' }, 'Vdex’s weekly licence check has closed what it found in your team over the last weeks: there is nothing to act on, and the count of weeks starts again.'],
    [{ kind: 'something-new', text: 'A notice of a kind this build does not know, with words of its own.' }, 'A notice of a kind this build does not know, with words of its own.'],
    [{ kind: 'something-newer' }, 'Your team has a notice for you (something-newer).'],
  ];
  await page.evaluate(list => { const x = window.vdexTeam.team._; list.forEach(([n], i) => x.sync.notice({ id: 'test-' + i, ...n })); }, N);
  await sleep(400);
  const t = await partText(page, 'notices');
  const missing = N.filter(([, w]) => !t.includes(w)).map(([n]) => n.kind);
  ok('every notice kind is in words on the Team page, an unknown one with its own text or its name', missing.length === 0, [missing, t]);
  const unseen = await page.evaluate(() => window.vdexTeam.team.notices().filter(n => !n.seen).length);
  ok('…and the Notices heading counts those not read yet', unseen >= 11 && new RegExp('Notices\\s*' + unseen + '\\b').test(t), [unseen, t.slice(0, 40)]);
  // the wrap refusals: "I have looked" clears them at the server
  const mark = ad.requests.length;
  await page.locator('[data-part="notices"] .org-notice[data-kind="wrap-refusals"] button', { hasText: 'I have looked' }).click();
  await tryFor(() => page.evaluate(() => window.vdexTeam.team.notices().find(n => n.kind === 'wrap-refusals').seen), 8000);
  ok('…"I have looked" on refused keys clears the count at the server (wraps/refuse with clear) and the notice is read', ad.requests.slice(mark).some(q => /^POST \/org\/t\/[^/]+\/wraps\/refuse .*"clear":\{"by":"[^"]+","to":"[^"]+"\}/.test(q)) && await page.evaluate(() => window.vdexTeam.team.notices().find(n => n.kind === 'wrap-refusals').seen), ad.requests.slice(mark));
  await page.locator('[data-part="notices"] .org-notice[data-kind="deleted-over"] button', { hasText: 'Done' }).click();
  await sleep(300);
  ok('…Done marks a notice read: it moves to Earlier notices, never dropped', await page.evaluate(() => window.vdexTeam.team.notices().find(n => n.kind === 'deleted-over').seen) && /Earlier notices/.test(await partText(page, 'notices')));
  // the device notice offers Remove for the admin
  ok('…a new-device notice offers the admin Remove it', (await pageButtons(page, '[data-part="notices"] .org-notice[data-kind="device"]')).includes('Remove it'));
  const devRows = await page.evaluate(() => [...document.querySelectorAll('[data-part="notices"] .org-notice[data-kind="device"], [data-part="notices"] .org-notice[data-kind="gave-keys"]')].map(li => li.innerText).join(' | '));
  ok('…and no device notice tells the admin to "tell your admin"', /joined as Jo/.test(devRows) && /let Jo’s new device in/.test(devRows) && !/tell your admin|only your admin/i.test(devRows), devRows);
  // a member reads the same notices with "tell your admin": only the admin can shut a device out
  await jo.page.evaluate(([m, d, c]) => { const x = window.vdexTeam.team._; x.sync.notice({ id: 'test-jo-device', kind: 'device', mid: m, did: d, safety: c }); x.sync.notice({ id: 'test-jo-gave', kind: 'gave-keys', mid: m, did: d, safety: c }); }, [jmid, jdid, jsafe]);
  await openTeam(jo.page);
  const jt = await partText(jo.page, 'notices');
  ok('…a member is told to tell their admin, who can shut it out', jt.includes(`A new device joined as Jo. Its safety code is ${jsafe}. If you did not expect this, tell your admin.`) && jt.includes('tell your admin: only your admin can shut it out.'), jt);
  // conflicts on one record add up; Use theirs, Keep mine
  await page.evaluate(() => window.vdexTeam.show('team'));
  const bid = await page.evaluate(async () => { const s = await import('./js/store.js'); const id = 'bk' + Date.now(); s.update(d => { d.bookings.push({ id, title: 'Harbour shoot', date: '2027-03-01', client: 'Port' }); }); return id; });
  await settle(page);
  await page.evaluate(async id => { const x = window.vdexTeam.team._; await x.sync.keepConflict('booking:' + id, [{ path: ['title'], mine: 'Harbour shoot', theirs: 'Harbour day' }]); await x.sync.keepConflict('booking:' + id, [{ path: ['client'], mine: 'Port', theirs: 'Port Authority' }]); }, bid);
  await sleep(400);
  let c = await partText(page, 'notices');
  ok('two conflicts on one booking add up in one notice: yours stand, in 2 places, each with theirs', /Your change to “Harbour shoot” \(booking\) and someone else’s met\. Yours stand, in 2 places\./.test(c) && /title: yours: Harbour shoot; theirs: Harbour day\./.test(c) && /client: yours: Port; theirs: Port Authority\./.test(c), c);
  await page.locator('[data-part="notices"] .org-fields li', { hasText: 'title' }).locator('button', { hasText: 'Use theirs' }).click();
  await tryFor(() => page.evaluate(id => { const s = window.vdexTeam.team.db.bookings.find(b => b.id === id); return s && s.title === 'Harbour day'; }, bid), 8000);
  c = await partText(page, 'notices');
  ok('…Use theirs puts their title back, and the other conflict stays', await page.evaluate(id => window.vdexTeam.team.db.bookings.find(b => b.id === id).title === 'Harbour day', bid) && /Yours stands\./.test(c) && /client: yours: Port/.test(c), c);
  await page.locator('[data-part="notices"] .org-fields li', { hasText: 'client' }).locator('button', { hasText: 'Keep mine' }).click();
  await sleep(300);
  ok('…Keep mine settles it on this device: the notice goes, the booking keeps its client', !/met\./.test(await partText(page, 'notices')) && await page.evaluate(id => window.vdexTeam.team.db.bookings.find(b => b.id === id).client === 'Port', bid));
  // Keep mine lasts beyond the visit: the engine settles it in the cache (X3a, 4); theirs meeting mine again is new
  const keptFor = await page.evaluate(async id => { const T = window.vdexTeam.team, x = T._, k = x.ridKey.get('booking:' + id); return { listed: T.conflicts().filter(c => c.rid === 'booking:' + id).length, cached: !!(await x.db.get('meta', 'conflict:' + k)) }; }, bid);
  ok('…for good, not for this visit only: the engine no longer lists it, nor does the cache hold it, so a restart does not bring it back (X3a, 4)', keptFor.listed === 0 && keptFor.cached === false, keptFor);
  await page.evaluate(async id => { await window.vdexTeam.team._.sync.keepConflict('booking:' + id, [{ path: ['client'], mine: 'Port', theirs: 'Port Office' }]); }, bid);
  await sleep(400);
  c = await partText(page, 'notices');
  ok('…and when the record changes again and meets mine again, it is a new conflict, shown again', /client: yours: Port; theirs: Port Office\./.test(c), c);
  await page.locator('[data-part="notices"] .org-fields li', { hasText: 'client' }).locator('button', { hasText: 'Keep mine' }).click();
  await sleep(300);
  const stored = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
  ok('…and nothing of the record is kept in plain in the browser’s storage (no value, no record id)', !Object.values(stored).some(v => /Port Authority/.test(v) || String(v).includes(bid)), Object.entries(stored).filter(([, v]) => /Port Authority/.test(v) || String(v).includes(bid)));
  // A tap settles only what its row showed: a newer note on the same field, come after the row was drawn, stays (X3a
  // review, 3). In the engine, and through the Team page's own buttons on a row drawn before the newer note came.
  const newer = await page.evaluate(async id => {
    const T = window.vdexTeam.team, x = T._, rid = 'booking:' + id, theirs = () => (T.conflicts().find(c => c.rid === rid) || { fields: [] }).fields.filter(f => f.path[0] === 'client').map(f => f.theirs);
    await x.sync.keepConflict(rid, [{ path: ['client'], mine: 'Port', theirs: 'Port A' }]); await x.sync.keepConflict(rid, [{ path: ['client'], mine: 'Port', theirs: 'Port B' }]);
    const keep = await T.keepMine(rid, ['client'], { theirs: 'Port A' }), use = await T.useTheirs(rid, ['client'], { theirs: 'Port A' }), left = theirs(), client = T.db.bookings.find(b => b.id === id).client;
    const keepB = await T.keepMine(rid, ['client'], { theirs: 'Port B' });
    return { keep, use, left, client, keepB, after: theirs() };
  }, bid);
  ok('…Keep mine and Use theirs settle only the value that was shown: with a newer note on the field since, they answer false and change nothing, and the newer one is still offered', newer.keep === false && newer.use === false && JSON.stringify(newer.left) === JSON.stringify(["Port B"]) && newer.client === 'Port' && newer.keepB === true && JSON.stringify(newer.after) === "[]", newer);
  await page.evaluate(async id => { await window.vdexTeam.team._.sync.keepConflict('booking:' + id, [{ path: ['client'], mine: 'Port', theirs: 'Port C' }]); }, bid);
  await sleep(400);
  // the newer note comes while the row still shows Port C (here: put in the engine's memory without a redraw)
  await page.evaluate(id => { const x = window.vdexTeam.team._; x.conflicts.get(x.ridKey.get('booking:' + id)).fields.find(f => f.path[0] === 'client').theirs = 'Port D'; }, bid);
  const drawnC = /theirs: Port C\./.test(await partText(page, 'notices'));
  await page.locator('[data-part="notices"] .org-fields li', { hasText: 'client' }).locator('button', { hasText: 'Keep mine' }).click();
  await sleep(400);
  c = await partText(page, 'notices');
  ok('…on the Team page, Keep mine tapped on a row drawn before a newer note came leaves the newer note, now shown', drawnC && /client: yours: Port; theirs: Port D\./.test(c) && await page.evaluate(id => window.vdexTeam.team.conflicts().some(c => c.rid === 'booking:' + id), bid), [drawnC, c]);
  { const again = page.locator('[data-part="notices"] .org-fields li', { hasText: 'client' }).locator('button', { hasText: 'Keep mine' }); if (await again.count()) await again.click(); }
  await sleep(300);
  // a change of this device that the server refused is said under Not saved, and is not one of the admin's Problems
  await page.evaluate(id => { const x = window.vdexTeam.team._; return x.run(() => x.out.fail('booking:' + id, 'too-large')); }, bid);
  await page.evaluate(d => window.vdexTeam.team._.emit('refused', { k: 'k-test', rid: 'booking:from-jo', why: 'sig', by: d }), jdid);
  await sleep(400);
  c = await partText(page, 'notices');
  ok('a change of this device refused by the server shows under Not saved only, never as a Problem "that did not check out"', /“Harbour day” \(booking\) was not saved: That is too large to send\./.test(c) && !/A change was not taken/.test(c), c.slice(Math.max(0, c.search(/not saved|problems/i))));
  ok('…while a change another device wrote, refused here, is still one of the admin’s Problems, naming its device', /A change from Jo’s device was not taken: it was not signed by a device of the team\./.test(c), c);
  await page.evaluate(async () => { const T = window.vdexTeam.team; for (const i of T.notSaved()) await T.discard(i.id); });
  // what was not saved
  await page.evaluate(() => { const T = window.vdexTeam.team; T.notSaved = () => [{ id: 'q1', kind: 'rec', what: '“Harbour shoot” (booking)', title: 'Harbour shoot', of: 'booking', error: 'bad-entry', rid: 'booking:x', text: '{"title":"Harbour shoot"}' }, { id: 'q2', kind: 'rec', what: 'a crew member', title: '', of: 'crew member', error: 'too-large', rid: 'crew:y' }, { id: 'q3', kind: 'msg', what: 'a message', title: '', of: 'message', error: 'file-gone', room: 'g', files: ['call sheet.pdf'], text: 'the call sheet' }]; T._.emit('conflict', {}); });
  await sleep(300);
  c = await partText(page, 'notices');
  ok('Not saved: a record by its title and kind, or its kind alone; a message whose file the server no longer had names the file (X3a, 7, 11)', /A crew member was not saved: That is too large to send\./.test(c) && /A message was not saved: The file “call sheet\.pdf” was not kept on the server: send it again\./.test(c), c);
  ok('Not saved: what it was, why in words, with Try again, Copy and Discard', /“Harbour shoot” \(booking\) was not saved: Vdex’s server did not accept that change from this device\./.test(c) && ['Try again', 'Copy', 'Discard'].every(b => c.includes(b)), c);
  const goneRow = await page.locator('[data-part="notices"] li.org-notice', { hasText: 'call sheet.pdf' }).locator('button').allTextContents();
  ok('…but a message whose file the server no longer has offers no Try again, which could never work: Copy and Discard only (X3a review, 4)', JSON.stringify(goneRow.map(t => t.trim())) === JSON.stringify(['Copy', 'Discard']), goneRow);
  // the history alert, each why in words, with Check again
  const whys = { log: 'An entry of the team’s history from the server did not check out on this device.', fork: 'Devices of two members sent things', rollback: 'The server showed this device an older history', chain: 'does not follow on from what this device holds', 'removed-unproven': 'without the entries that prove it', 'ended-unproven': 'the team was deleted, without the entries that prove it' };
  const shownWhy = {};
  for (const why of Object.keys(whys)) {
    await page.evaluate(w => { const x = window.vdexTeam.team._; x.gone = 'alert'; x.alert = { why: w, detail: '', at: Date.now() }; x.emit('alert', { ...x.alert }); }, why);
    await sleep(500);
    await page.evaluate(() => { const all = document.querySelectorAll('.sheet'); for (const s of all) s.querySelector('.sheet-tools button:last-child').click(); });
    shownWhy[why] = await partText(page, 'out');
  }
  ok('the history alert: each why in words, above the shell’s note, with Check again and Remove from this device', Object.entries(whys).every(([w, words]) => shownWhy[w].includes(words) && /Check again/.test(shownWhy[w]) && /Remove Lantern from this device/.test(shownWhy[w])), shownWhy);
  // under the alert the device cannot sign for the team: nothing that would is offered, and nothing is sent
  const markAlert = ad.requests.length;
  await page.evaluate(() => window.vdexTeam.team._.sync.notice({ id: 'test-alert-device', kind: 'device', mid: window.vdexTeam.team.members().find(m => m.role !== 'admin').mid, did: window.vdexTeam.team.members().find(m => m.role !== 'admin').devices[0].did }));
  await sleep(300);
  const underAlert = await pageButtons(page), alertText = await text(page);
  const offered = ['Invite', 'Make a new recovery key', 'Delete this team', 'Save the name', 'Business details', 'Remove it', 'Rename', 'I have looked', 'Use theirs', 'Let in or refuse'].filter(b => underAlert.includes(b));
  ok('under the history alert the Team page offers none of the acts that sign for the team, and says why', offered.length === 0 && !(await page.evaluate(() => !!document.getElementById('org-strict'))) && /Vdex has stopped syncing with Lantern on this device, so nothing about the team can be changed here/.test(alertText), [offered, alertText.slice(0, 600)]);
  await openMember(page, 'Jo'); s = await top(page);
  ok('…Jo’s sheet shows his pages and devices with nothing to press but Close', !!s && JSON.stringify(s.buttons) === '["Close"]' && /Devices/i.test(s.text), s);
  await page.keyboard.press('Escape'); await noSheet(page);
  await page.evaluate(async m => { const M = await import('./js/org/members.js'), T = window.vdexTeam.team; await M.removeMember(T, m); M.pagesSheet(T, m); M.removeDevice(T, m, T.member(m).devices[0].did); await M.recoverySheet(T); M.inviteSheet(T); (await import('./js/org/billing.js')).deleteSheet(T); }, jmid);
  await sleep(600);
  const said = await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
  ok('…called anyway, each act is refused before any PIN, sheet or request, in words', !(await page.evaluate(() => !!document.querySelector('.sheet'))) && /nothing about the team can be changed here/.test(said) && !ad.requests.slice(markAlert).some(q => /^POST \/org\/(t\/[^/]+\/(log|end|invite\/prepare|wraps\/refuse)|auth\/start)\b/.test(q)) && (await member(page, 'jo@example.com') || {}).state === 'member', [said, ad.requests.slice(markAlert)]);
  for (let i = 0; i < 8 && await page.evaluate(() => !!document.querySelector('.sheet')); i++) { await page.keyboard.press('Escape'); await sleep(150); }
  await page.locator('[data-part="out"] button', { hasText: 'Check again' }).click();
  await tryFor(async () => /The history checks out now/.test(await partText(page, 'out')) || !(await partText(page, 'out')), 20000);
  ok('…Check again (recheck): the history checks out, the alert goes and syncing goes on', await page.evaluate(() => !window.vdexTeam.team._.gone), await partText(page, 'out'));
  await tryFor(async () => (await pageButtons(page)).includes('Invite'), 8000);
  ok('…and the admin’s acts are offered again', (await pageButtons(page)).includes('Invite') && (await pageButtons(page)).includes('Delete this team'), await pageButtons(page));
  // keysChange waits only for what this device can change: a member without Money is not held up by Money's key
  const waited = await jo.page.evaluate(async () => {
    const M = await import('./js/org/members.js'), T = window.vdexTeam.team, sc = T.state.scopes;
    const fake = { state: { ...T.state, scopes: { ...sc, money: { ...sc.money, due: true } } }, me: T.me, _: T._, head: () => T.head(), can: w => T.can(w) };
    const t0 = Date.now(), r = await Promise.race([M.keysChange(fake, null), new Promise(res => setTimeout(() => res('still waiting'), 4000))]);
    return { r, ms: Date.now() - t0, holds: T.me.pages.includes('money') };
  });
  ok('a member without Money who removes a device does not wait for Money’s key, which only the admin can change', !waited.holds && waited.r !== 'still waiting' && waited.ms < 3000, waited);
  const stopped = await jo.page.evaluate(async () => {
    const M = await import('./js/org/members.js'), T = window.vdexTeam.team, sc = T.state.scopes;
    const fake = { state: { ...T.state, scopes: { ...sc, bookings: { ...sc.bookings, due: true } } }, me: T.me, _: { ...T._, gone: 'alert' }, head: () => T.head(), can: w => T.can(w) };
    return Promise.race([M.keysChange(fake, null), new Promise(res => setTimeout(() => res('still waiting'), 4000))]);
  });
  ok('…and when the device stops syncing with the team meanwhile, the screen stops waiting and says so ("stopped")', stopped === 'stopped', stopped);
  const dates = await page.evaluate(async () => { const M = await import('./js/org/members.js'); return [M.dateOf(null), M.dateOf(0), M.lastDay(null), M.dateOf(Date.UTC(2027, 0, 1, 3)), M.lastDay(Date.UTC(2027, 0, 1, 3))]; });
  ok('a missing time names no date (never 1 January 1970); a time names its UTC date, and its last day the day before', JSON.stringify(dates) === JSON.stringify(['', '', '', '1 January 2027', '31 December 2026']), dates);
  // every refusal in words
  const words = await page.evaluate(async () => {
    const M = await import('./js/org/members.js'), P = await import('./js/org/proto.js'), { ApiError } = await import('./js/org/api.js'), T = window.vdexTeam.team;
    const FALL = M.say(new Error('x'));
    const out = [];
    for (const c of [...Object.keys(P.ERR), 'offline', 'timeout', 'cancelled']) out.push(['api ' + c, M.say(new ApiError(c), { team: T })]);
    for (const c of P.LOG_ERRORS) { const e = new Error(c); e.name = 'OrgLogError'; e.code = c; out.push(['log ' + c, M.say(e)]); }
    for (const c of P.KEY_ERRORS) { const e = new Error(c); e.name = 'KeyError'; e.code = c; out.push(['key ' + c, M.say(e)]); }
    for (const c of P.REFUSED) out.push(['refused ' + c, M.say(c)]);
    for (const w of ['paid', 'link', 'base-first']) out.push(['buy ' + w, M.say(new ApiError('bad-request', { body: { why: w } }))]);
    return { FALL, out };
  });
  const bad = words.out.filter(([c, w]) => !w || w === words.FALL || w.split(' ').length < 4 || w.trim() === c.split(' ')[1] || /\b(not-ready|bad-request|too-large|not-found|busy-day|mail-cap|bad-entry|bad-wrap|wrap-refused|over-seats|quota-text|quota-files|quota-free|file-size|too-new|other-team|not-invited|in-team|known-device|not-due|stale-head)\b/.test(w));
  ok(`every refusal the server, the log, the keys or a device can give has words of its own, never a code name (${words.out.length} codes)`, bad.length === 0, bad);
  ok('…Link’s words for a payment that can still be completed', words.out.find(([c]) => c === 'buy link')[1] === 'Your payment can still be completed at Link, where you paid. Do that instead of paying again.');
  ok('no script error (words)', real(ad).length === 0, real(ad));
  await jo.ctx.close();
  return ad;
}

/* ============================== e: read-only ============================== */
async function readOnlyGroup(browser, org) {
  const ad = await adminDevice(browser, org, 'kim@example.com', 'Northlight');
  const lu = await memberDevice(browser, org, ad, 'lu@example.com', { name: 'Lu' });
  await settle(ad.page); await settle(lu.page);   // (her device's own record too, or it waits with the change below)
  await org.hooks({ mayWrite: 'read-only' });
  try {
    await lu.page.evaluate(() => window.vdexTeam.show('team'));
    await lu.page.evaluate(async () => { const s = await import('./js/store.js'); s.update(d => { d.bookings.push({ id: 'ro' + Date.now(), title: 'Typed while read-only', date: '2027-04-01' }); }); });
    await tryFor(() => lu.page.evaluate(() => !window.vdexTeam.can('edit')), 15000);
    await openTeam(lu.page);
    const b = await partText(lu.page, 'banner');
    ok('the server refuses a member’s change (read-only): the Team page says the team is read-only, to ask the admin, and that the change waits unsent', /Northlight is read-only\. Ask your admin\./.test(b) && /1 change made on this device waits, and cannot be sent while the team is read-only\./.test(b), [b, await lu.page.evaluate(() => ({ b: window.vdexTeam.team.billing, k: window.vdexTeam.team._.closed, n: window.vdexTeam.team.pending(), e: window.vdexTeam.can('edit') }))]);
    const line = await lu.page.evaluate(async () => (await import('./js/pages/team.js')).team.line());
    ok('…the page’s line() says the same for the shell and the other pages', /^Northlight is read-only\. Ask your admin\. 1 change made on this device waits, and cannot be sent while it is read-only\.$/.test(line), line);
    ok('…and no banner says "its subscription has ended" (a read-only team may have other causes)', !/subscription has ended/.test(b));
  } finally { await org.hooks({ reset: true }); }
  // a billing state given to the device: read-only for the admin, with the date of deletion
  const deleteOn = Date.UTC(2027, 5, 10, 12);
  await holdBilling(ad.page, { state: 'readonly', readonlySince: Date.now() - 864e5, deleteOn, seats: 10, members: 2, invitations: 0 });
  await openTeam(ad.page);
  let b = await partText(ad.page, 'banner');
  ok('the admin’s read-only banner: no "Ask your admin", the day after which it is deleted, and Download everything', /Northlight is read-only\./.test(b) && !/Ask your admin/.test(b) && /deleted from Vdex’s server after 9 June 2027/.test(b) && /Download everything/.test(b), [b, await ad.page.evaluate(() => ({ b: window.vdexTeam.team.billing, k: window.vdexTeam.team._.closed }))]);
  // the deletion day has passed (the last view this device held stays): the team is deleted, never "will be", and no Pay
  const sheetName = page => page.evaluate(() => { const all = document.querySelectorAll('.sheet'); return all.length ? all[all.length - 1].getAttribute('aria-label') : ''; });
  // (the admin's own look at the server's billing answers with the view held here, as the server would)
  await ad.page.evaluate(() => { const x = window.vdexTeam.team._; if (!x.realReq) { x.realReq = x.req; x.req = (what, ...more) => (what === 'billing' ? Promise.resolve(x.billing) : x.realReq(what, ...more)); } });
  await holdBilling(ad.page, { state: 'readonly', readonlySince: Date.now() - 90 * 864e5, deleteOn: Date.now() - 2 * 864e5, seats: 10, members: 2, invitations: 0 }, { sell: true });
  await openTeam(ad.page); await sleep(300);
  b = await partText(ad.page, 'banner');
  let st = await ad.page.evaluate(async () => (await import('./js/org/billing.js')).stateLine(window.vdexTeam.team));
  let subText = await partText(ad.page, 'settings');
  ok('past the deletion day: "<team> has been deleted from Vdex’s server.", with Remove from this device, and no Pay, no "will be deleted", no last-week sheet', /Northlight has been deleted from Vdex’s server\./.test(b) && /Remove from this device/.test(b) && !/will be deleted|unless it is paid|\bPay\b/.test(b) && !/will be deleted/.test(await sheetName(ad.page)) && /has been deleted from Vdex’s server\./.test(st) && !/Pay to carry on|\bBuy\b/.test(subText), [b, st, await sheetName(ad.page), subText.slice(-400)]);
  for (let i = 0; i < 4 && await ad.page.evaluate(() => !!document.querySelector('.sheet')); i++) { await ad.page.keyboard.press('Escape'); await sleep(120); }
  // …and the server then says the team has ended, with no entries to prove it (a team deleted for want of payment)
  await ad.page.evaluate(() => { const x = window.vdexTeam.team._; x.gone = 'alert'; x.alert = { why: 'ended-unproven', detail: '', at: Date.now() }; x.emit('alert', { ...x.alert }); });
  await sleep(500);
  for (let i = 0; i < 4 && await ad.page.evaluate(() => !!document.querySelector('.sheet')); i++) { await ad.page.keyboard.press('Escape'); await sleep(120); }
  b = await partText(ad.page, 'banner');
  const removes = await ad.page.evaluate(() => [...document.querySelectorAll('#page button')].filter(x => /Remove .*from this device/.test(x.innerText)).length);
  ok('…and once the server says it has ended: the same words, no Pay, and Remove from this device once on the page', /Northlight has been deleted from Vdex’s server\./.test(b) && !/will be deleted|\bPay\b/.test(b) && removes === 1, [b, removes]);
  await holdBilling(ad.page, { state: 'readonly', readonlySince: Date.now() - 90 * 864e5, deleteOn: Date.now() + 3 * 864e5, seats: 10, members: 2, invitations: 0 }, { sell: true });
  await openTeam(ad.page); await sleep(400);
  ok('…while this device is out of its team, no last-week sheet opens, even in what would be its last week', !/will be deleted/.test(await sheetName(ad.page)), await sheetName(ad.page));
  for (let i = 0; i < 4 && await ad.page.evaluate(() => !!document.querySelector('.sheet')); i++) { await ad.page.keyboard.press('Escape'); await sleep(120); }
  await holdBilling(ad.page, { state: 'readonly', readonlySince: Date.now() - 864e5, deleteOn, seats: 10, members: 2, invitations: 0 });
  await ad.page.evaluate(() => { const x = window.vdexTeam.team._; x.gone = ''; x.alert = null; if (x.realReq) { x.req = x.realReq; delete x.realReq; } x.emit('change', { log: true, rids: [] }); });
  await holdBilling(lu.page, { state: 'paid', paidUntil: Date.now() + 9e10, seats: 1, members: 2, invitations: 0, over: { since: Date.now() - 20 * 864e5, readonlyOn: Date.now() - 864e5 } });
  await openTeam(lu.page);
  b = await partText(lu.page, 'banner');
  ok('more members than seats, past the 14 days: a member is told "<team> has more members than seats, so it is read-only for members until your admin sorts it out."', /Northlight has more members than seats, so it is read-only for members until your admin sorts it out\./.test(b), b);
  // the room used: at 80% the admin is told, at 100% what is refused; a member is not
  for (const d of [ad, lu]) await d.page.evaluate(() => { const T = window.vdexTeam.team, real = T.usage.bind(T); T.usage = () => ({ ...real(), text: 85, files: 100, quota: { text: 100, files: 100 } }); T._.emit('sync', {}); });
  await sleep(300);
  const u = await partText(ad.page, 'usage'), um = await partText(lu.page, 'usage');
  ok('Usage: at 85% of the text the admin is told, and what to do; at 100% of the files, that they are refused', /The team has used 85% of its room for text\. Archive old bookings, or delete what is no longer needed\./.test(u) && /The team’s room for files is full: new files are refused until there is room\. Archive old bookings, or delete files in chats\./.test(u), u);
  ok('…a member sees the meters and no such line', !/room for/.test(um) && /Text:/.test(um), um);
  ok('no script error (read-only)', real(ad).length === 0 && real(lu).length === 0, real(ad).concat(real(lu)));
  await lu.ctx.close(); await ad.ctx.close();
}

/* ============================== f: 320 px with Extra large text, and desktop width ============================== */
async function smallGroup(browser, org) {
  const ad = await adminDevice(browser, org, 'mo@example.com', 'Wide Angle Weddings & Corporate Films', { width: 320, height: 640, touch: true, init: xl });
  const nia = await memberDevice(browser, org, ad, 'nia.with.a.rather.long.address@example.com', { name: 'Nia Featherstonehaugh-Montgomery', width: 320, height: 640, touch: true, init: xl });
  await settle(ad.page); await invite(ad, 'olu@example.com', { name: 'Olu' });
  const page = ad.page;
  ok('(the text really is Extra large)', await page.evaluate(() => document.documentElement.dataset.text === 'xlarge'));
  const step = async (d, name, sel) => { const bad = await fits(d.page, sel); ok(`${d.page.viewportSize().width} px${d.page.viewportSize().width === 320 ? ', Extra large text' : ''}: "${name}" fits`, bad.length === 0, bad); const un = await unnamed(d.page, sel || '.sheet:last-of-type'); ok(`…every control of "${name}" has a name`, un.length === 0, un); };
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 800 }); await nia.page.setViewportSize({ width, height: width === 320 ? 640 : 800 });
    await openTeam(page); await step(ad, 'the admin’s Team page', '#page');
    await openTeam(nia.page); await step(nia, 'a member’s Team page', '#page');
    await press(page, '[data-part="members"]', 'Invite'); await sheetIs(page, 'Invite someone'); await step(ad, 'Invite someone');
    await page.keyboard.press('Escape'); await noSheet(page);
    await openMember(page, 'Nia'); await step(ad, 'a member’s sheet');
    await tap(page, 'Change pages'); await sheetIs(page, 'Pages for Nia Featherstonehaugh-Montgomery'); await step(ad, 'Change pages');
    await page.keyboard.press('Escape'); await sheetIs(page, 'Nia Featherstonehaugh-Montgomery'); await page.keyboard.press('Escape'); await noSheet(page);
    await openMember(page, 'Nia'); await tap(page, 'Remove from the team'); await sheetIs(page, 'Remove Nia Featherstonehaugh-Montgomery?'); await step(ad, 'Remove a member');
    await page.keyboard.press('Escape'); await noSheet(page);
    await openMember(page, 'Olu'); await step(ad, 'an invitation’s sheet');
    await page.keyboard.press('Escape'); await noSheet(page);
    await press(page, '[data-part="settings"]', 'Delete this team'); await sheetIs(page, 'Delete Wide Angle Weddings & Corporate Films?'); await step(ad, 'Delete this team');
    await page.keyboard.press('Escape'); await noSheet(page);
    await press(page, '[data-part="settings"]', 'Make a new recovery key'); await sheetIs(page, 'A new recovery key'); await tap(page, 'Make a new key'); await sheetIs(page, 'Your new recovery key'); await step(ad, 'the new recovery key');
    await page.keyboard.press('Escape'); await noSheet(page);
    await press(page, '[data-part="settings"]', 'Business details'); await sheetIs(page, 'Business details'); await step(ad, 'Business details');
    await page.keyboard.press('Escape'); await noSheet(page);
    await press(nia.page, '[data-part="devices"]', 'Rename'); await sheetIs(nia.page, 'Rename this device'); await step(nia, 'Rename this device');
    await nia.page.keyboard.press('Escape'); await noSheet(nia.page);
  }
  // focus in a sheet: it starts in the first box, Tab stays inside, Escape gives it back to the button that opened it
  await press(page, '[data-part="members"]', 'Invite'); await sheetIs(page, 'Invite someone');
  const seen = [];
  for (let i = 0; i < 16; i++) { await page.keyboard.press('Tab'); seen.push(await page.evaluate(() => (document.activeElement.closest('.sheet') ? '' : 'OUTSIDE ') + (document.activeElement.id || document.activeElement.textContent.trim().slice(0, 20)))); }
  ok('focus in the Invite sheet: Tab goes round its controls and never leaves it', !seen.some(x => x.startsWith('OUTSIDE')) && seen.includes('Email an invitation') && seen.includes('org-invite-money'), seen);
  await page.keyboard.press('Escape'); await noSheet(page);
  ok('…Escape closes it and the focus is back on Invite', await page.evaluate(() => document.activeElement.textContent.trim() === 'Invite'));
  // the business details are the team's (team:profile)
  await press(page, '[data-part="settings"]', 'Business details'); await sheetIs(page, 'Business details');
  await page.fill('#org-profile-business', 'Wide Angle Ltd'); await tap(page, 'Save'); await noSheet(page); await settle(page);
  ok('Business details are saved as the team’s (team:profile), for its documents', await page.evaluate(() => window.vdexTeam.team.db.profile.business === 'Wide Angle Ltd'));
  // the team's name. Team settings is drawn again whenever the admin's look at the billing comes back (a sync after the
  // Business details brings one): a name selected to be typed over, as that happens, is still typed over, not added to.
  await page.focus('#org-team-name'); await page.evaluate(() => document.querySelector('#org-team-name').select());
  const drawn = await page.evaluate(() => { const was = document.querySelector('#org-team-name'), x = window.vdexTeam.team._; x.emit('billing', x.billing); const box = document.querySelector('#org-team-name'); return { anew: box !== was, focus: document.activeElement === box, sel: [box.selectionStart, box.selectionEnd, box.value.length] }; });
  await page.keyboard.insertText('Wide Angle');
  const typedOver = await page.evaluate(() => document.querySelector('#org-team-name').value);
  ok('a name selected to be typed over while a sync draws Team settings again is typed over: the new name replaces it', drawn.anew && drawn.focus && typedOver === 'Wide Angle', { drawn, typedOver });
  // A part of the page is not drawn again under a press (js/util.js unpressed): the pressed button would be taken away, so
  // the click would never come, and the box left by the press would show the stored name again. It is drawn once the press
  // has ended. Each event below is a real one that draws that part again (team.js: B.follow; T.on('sync')).
  const centre = (part, label) => page.evaluate(([p, l]) => { const b = [...document.querySelectorAll(`[data-part="${p}"] button`)].find(x => x.textContent.trim() === l); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, [part, label]);
  await page.fill('#org-team-name', 'Wide Angle Films'); await page.waitForTimeout(800);   // (the billing look that a sync can bring has come back)
  let at = await centre('settings', 'Save the name'); await page.mouse.move(at.x, at.y); await page.mouse.down();
  const kept = await page.evaluate(at => { window.__pressed = document.elementFromPoint(at.x, at.y).closest('button'); const x = window.vdexTeam.team._; x.emit('billing', x.billing); return window.__pressed.isConnected; }, at);
  await page.mouse.up();
  await tryFor(() => page.evaluate(() => window.vdexTeam.name === 'Wide Angle Films'), 6000);
  const raced = await page.evaluate(() => ({ name: window.vdexTeam.name, box: document.querySelector('#org-team-name').value, said: [...document.querySelectorAll('.toast')].some(t => /The team’s name is changed\./.test(t.textContent)) }));
  ok('Team settings drawn again (the billing answer) between the press on Save the name and its release: the typed name is saved and said', kept && raced.name === 'Wide Angle Films' && raced.box === 'Wide Angle Films' && raced.said, { kept, raced });
  // the same for this device's Rename in Devices, pressed as a sync draws Devices again: its sheet opens, and Devices is
  // drawn after the release
  await page.waitForTimeout(800);   // (what the rename drew again is drawn)
  at = await centre('devices', 'Rename'); await page.mouse.move(at.x, at.y); await page.mouse.down();
  const kept2 = await page.evaluate(at => { window.__pressed = document.elementFromPoint(at.x, at.y).closest('button'); const x = window.vdexTeam.team._; window.__draws = 0; new MutationObserver(r => { window.__draws += r.filter(m => m.addedNodes.length).length; }).observe(document.querySelector('[data-part="devices"]'), { childList: true }); x.emit('sync', {}); x.emit('sync', {}); return window.__pressed.isConnected && window.__draws === 0; }, at);
  await page.mouse.up();
  const opened = await sheetIs(page, 'Rename this device', 4000).then(() => true, () => false);
  const after = await tryFor(() => page.evaluate(() => !window.__pressed.isConnected && window.__draws), 3000);
  ok('…and Devices drawn again (a sync) between the press on Rename and its release: its sheet opens, and Devices is drawn after the release, not lost', kept2 && opened && after >= 1, { kept2, opened, after });
  await page.keyboard.press('Escape'); await noSheet(page);
  // the rule itself: drawn at once when nothing is pressed, once after the release however often it was asked for, and
  // never held for longer than 0.7 s by a press that goes on (a drag, a long press, a press somewhere else)
  const rule = await page.evaluate(async () => {
    const { unpressed } = await import(new URL('js/util.js', document.baseURI).href); if (!unpressed) return 'js/util.js has no unpressed';
    let n = 0; const f = () => { n++; }, down = () => document.dispatchEvent(new PointerEvent('pointerdown')), up = () => document.dispatchEvent(new PointerEvent('pointerup')), wait = ms => new Promise(r => setTimeout(r, ms));
    const out = {};
    unpressed(f); out.now = n;                                         // 1
    down(); unpressed(f); unpressed(f); out.held = n; up(); out.atUp = n; await wait(30); out.afterUp = n;   // 1, 1, 2
    down(); unpressed(f); up(); unpressed(f); out.oneAfterUp = n; await wait(30); out.noDouble = n;   // 3: drawn at once after the release, and not again
    down(); unpressed(f); await wait(400); out.at400 = n; await wait(400); out.at800 = n; unpressed(f); out.pastHold = n; up(); await wait(30); out.end = n;   // 3, 4, 5, 5
    return out;
  });
  ok('the rule: drawn at once when nothing is pressed; once after the release however often asked; at most 0.7 s held by a press that goes on', JSON.stringify(rule) === JSON.stringify({ now: 1, held: 1, atUp: 1, afterUp: 2, oneAfterUp: 3, noDouble: 3, at400: 3, at800: 4, pastHold: 5, end: 5 }), rule);
  // Two fingers: a press that begins while another is held keeps the draw back for its own 0.7 s (the hold is timed from
  // the latest press); a finger lifted while another is still down brings no click (Chromium sends none then), so even a
  // still one draws at once.
  const two = await page.evaluate(async () => {
    const { unpressed } = await import(new URL('js/util.js', document.baseURI).href);
    let n = 0; const f = () => { n++; }, wait = ms => new Promise(r => setTimeout(r, ms)), ev = (t, id, primary) => document.dispatchEvent(new PointerEvent(t, { pointerId: id, isPrimary: primary, pointerType: 'touch' }));
    const out = {};
    ev('pointerdown', 1, true); unpressed(f); await wait(500); ev('pointerdown', 2, false); await wait(300); out.secondHeld = n;   // 0: the first press's 0.7 s are over, the second's are not
    ev('pointercancel', 2, false); ev('pointercancel', 1, true); await wait(30); out.firstDone = n;                                 // 1
    // a still lift of the second finger while the first is down: no click comes for it, so it is drawn at once
    ev('pointerdown', 1, true); unpressed(f); await wait(100); ev('pointerdown', 2, false); await wait(100);
    ev('pointerup', 2, false); await wait(30); out.oneLeft = n;                                                                     // 2
    ev('pointercancel', 1, true); await wait(30); out.lifted = n;                                                                   // 2
    return out;
  });
  ok('two fingers: a second press keeps the draw back for its own 0.7 s, and a still finger lifted while another is down draws at once', JSON.stringify(two) === JSON.stringify({ secondHeld: 0, firstDone: 1, oneLeft: 2, lifted: 2 }), two);
  // A finger whose moves the page took for a drag (it called preventDefault on them, as the stripboard does once a strip
  // is picked up) is not a tap however little it went: a strip dragged into the screen edge moves while the finger hardly
  // does, and a long press brings no click on a phone. What was held is drawn as it is lifted.
  const taken = await page.evaluate(async () => {
    const { unpressed } = await import(new URL('js/util.js', document.baseURI).href);
    let n = 0; const f = () => { n++; }, wait = ms => new Promise(r => setTimeout(r, ms)), ev = (t, y, o = {}) => { take = !!o.taken; document.body.dispatchEvent(new PointerEvent(t, { pointerId: 5, isPrimary: true, pointerType: 'touch', clientX: 50, clientY: y, cancelable: true, bubbles: true })); take = false; };
    let take = false; const drag = e => { if (take) e.preventDefault(); }; addEventListener('pointermove', drag, { capture: true, passive: false });   // the stripboard's own listener: on the window, in capture
    const out = {};
    ev('pointerdown', 100); unpressed(f); ev('pointermove', 103); ev('pointerup', 103); await wait(30); out.still = n;            // 0: it can be a tap
    await wait(400); out.stillLater = n;                                                                                            // 1
    ev('pointerdown', 100); unpressed(f); ev('pointermove', 103, { taken: true }); ev('pointerup', 103); await wait(30); out.dragged = n;   // 2
    removeEventListener('pointermove', drag, { capture: true }); return out;
  });
  ok('a finger whose few pixels of move the page took for a drag: what was held is drawn as it is lifted, not held for a click', JSON.stringify(taken) === JSON.stringify({ still: 0, stillLater: 1, dragged: 2 }), taken);
  // …but a finger that drags while a thumb rests on the screen brings no click (nor does any touch while another is
  // down): what was held is drawn as it is lifted, not when the thumb is (a drop on the stripboard would snap back).
  const rested = await page.evaluate(async () => {
    const { unpressed } = await import(new URL('js/util.js', document.baseURI).href);
    let n = 0; const f = () => { n++; }, wait = ms => new Promise(r => setTimeout(r, ms)), ev = (t, id, primary, y) => document.dispatchEvent(new PointerEvent(t, { pointerId: id, isPrimary: primary, pointerType: 'touch', clientX: 50, clientY: y }));
    ev('pointerdown', 1, true, 600); await wait(100); ev('pointerdown', 2, false, 50); unpressed(f); await wait(50); ev('pointerup', 2, false, 200); await wait(30);
    const out = { dragLifted: n }; ev('pointercancel', 1, true); await wait(30); out.end = n; return out;
  });
  ok('a finger that drags and is lifted while a thumb rests: what was held is drawn at once', JSON.stringify(rested) === JSON.stringify({ dragLifted: 1, end: 1 }), rested);
  // …and once the 0.7 s from the press are over, a draw asked while still waiting for a tap's click comes at once (the
  // page was busy, so the wait's own timer is late).
  const capped = await page.evaluate(async () => {
    const { unpressed } = await import(new URL('js/util.js', document.baseURI).href);
    let n = 0; const f = () => { n++; }, ev = t => document.dispatchEvent(new PointerEvent(t, { pointerId: 7, isPrimary: true, pointerType: 'touch', clientX: 50, clientY: 50 })), busy = ms => { const e = Date.now() + ms; while (Date.now() < e); };
    ev('pointerdown'); busy(400); ev('pointerup'); busy(350); unpressed(f); const atOnce = n; await new Promise(r => setTimeout(r, 400)); return { atOnce, after: n };
  });
  ok('a draw asked 0.75 s after a tap\'s press, its click not come yet: drawn at once, and once', JSON.stringify(capped) === JSON.stringify({ atOnce: 1, after: 1 }), capped);
  // A tap (touch): the click of a tap is sent after the finger is lifted, where the finger was. What was held is drawn
  // after that click, so a draw that moves the page cannot put another control under the finger first.
  const cdp = await ad.ctx.newCDPSession(page), taps = [];
  await page.evaluate(async () => {
    const U = await import(new URL('js/util.js', document.baseURI).href);
    const box = document.createElement('div'); box.id = 'tap-test'; box.style.cssText = 'position:fixed;left:0;top:0;width:220px;z-index:99999;background:#fff';
    document.body.append(box);
    const mk = (label, log) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.style.cssText = 'display:block;width:200px;height:60px;margin:0'; b.onclick = () => window.__taps.push(log); return b; };
    window.__tapReset = () => { window.__taps = []; box.replaceChildren(mk('Press', 'click:pressed')); };
    // the held draw puts a new row above the pressed button, as a banner or a new message would
    window.__tapDraw = () => { window.__taps.push('draw'); box.replaceChildren(mk('Something else', 'click:other'), mk('Press', 'click:pressed')); };
    window.__tapAsk = () => U.unpressed(window.__tapDraw);
  });
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => window.__tapReset());
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: 30 }] });
    await page.evaluate(() => window.__tapAsk());
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(400);
    taps.push((await page.evaluate(() => window.__taps)).join('>'));
  }
  // A still finger held 0.5 to 0.7 s still brings a click: the draw waits for it too.
  for (const hold of [550, 550, 620, 620]) {
    await page.evaluate(() => window.__tapReset());
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: 30 }] });
    await page.evaluate(() => window.__tapAsk()); await sleep(hold);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(400);
    taps.push(hold + ': ' + (await page.evaluate(() => window.__taps)).join('>'));
  }
  // A lift that cannot be a tap (moved more than 15 px) brings no click: what was held is drawn at once, not 0.3 s later.
  // A still press whose click never comes (here the page cancels it) is held 0.7 s from its press at most.
  await page.evaluate(async () => {
    const U = await import(new URL('js/util.js', document.baseURI).href), box = document.getElementById('tap-test'), t = window.__t = { noClick: false };
    box.style.touchAction = 'none';   // a move is a drag (as on the stripboard's handles), not a scroll that cancels the press
    box.addEventListener('touchend', e => { if (t.noClick) e.preventDefault(); }, { passive: false });
    t.dn = () => { t.down = performance.now(); }; t.up_ = () => { t.up = performance.now(); };
    document.addEventListener('pointerdown', t.dn, true); document.addEventListener('pointerup', t.up_, true);
    window.__tAsk = () => { t.drawn = 0; U.unpressed(() => { t.drawn = performance.now(); }); };
  });
  const touchPress = async ({ hold, moveTo = null, noClick = false, back = null }) => {
    await page.evaluate(n => { window.__tapReset(); window.__t.noClick = n; }, noClick);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: 30 }] });
    await page.evaluate(() => window.__tAsk());
    if (moveTo) for (let i = 1; i <= 4; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 100 + (moveTo - 100) * i / 4, y: 30 }] }); await sleep(hold / 4); }
    else await sleep(hold);
    if (back != null) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: back, y: 30 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(900);
    return page.evaluate(() => { const t = window.__t; return { held: Math.round(t.up - t.down), drawnAfterLift: t.drawn ? Math.round(t.drawn - t.up) : null, drawnAfterPress: t.drawn ? Math.round(t.drawn - t.down) : null, taps: window.__taps.join('>') }; });
  };
  const swipe = await touchPress({ hold: 240, moveTo: 180 });
  ok('a finger that moves (a swipe) and is lifted within 0.5 s: no click comes, and what was held is drawn at once, not 0.3 s later', swipe.drawnAfterLift != null && swipe.drawnAfterLift <= 100 && swipe.held < 500 && !/click/.test(swipe.taps), swipe);
  // Whether it can be a tap is the finger's whole way: one that went 40 px out and came back to 4 px from its press left its
  // tap circle (no click comes), and one that went 12 px is past Android's (8 px; there no click comes, as here noClick):
  // both are drawn at once.
  const outBack = await touchPress({ hold: 240, moveTo: 140, back: 104 });
  ok('a finger that goes 40 px out and comes back to 4 px from its press, lifted within 0.5 s: no click comes, and what was held is drawn at once', outBack.drawnAfterLift != null && outBack.drawnAfterLift <= 100 && outBack.held < 500 && !/click/.test(outBack.taps), outBack);
  const wander = await touchPress({ hold: 240, moveTo: 112, noClick: true });
  ok('a finger that moves 12 px (past a phone\'s tap circle) and is lifted: what was held is drawn at once, not held for a click', wander.drawnAfterLift != null && wander.drawnAfterLift <= 100, wander);
  const long = await touchPress({ hold: 560, noClick: true });
  ok('a finger held still for over 0.5 s (a long press) and lifted with no click: what was held waits for a click only until 0.7 s from the press', long.drawnAfterLift != null && long.drawnAfterLift >= 50 && long.drawnAfterPress <= 740 && long.held >= 500 && !/click/.test(long.taps), long);
  let late;
  for (let i = 0; i < 4; i++) { late = await touchPress({ hold: 465, noClick: true }); if (late.held >= 455 && late.held < 498) break; }
  ok('a tap whose click never comes: what was held is drawn 0.7 s after the press, not later', late.held >= 455 && late.held < 498 && late.drawnAfterPress != null && late.drawnAfterPress <= 740 && late.drawnAfterLift >= 150 && !/click/.test(late.taps), late);
  await page.evaluate(() => { const t = window.__t; document.removeEventListener('pointerdown', t.dn, true); document.removeEventListener('pointerup', t.up_, true); });
  await page.evaluate(() => document.getElementById('tap-test').remove()); await cdp.detach();
  ok('a tap, also one held still 0.55 or 0.62 s: what was held under the finger is drawn after the tap\'s click, so the click goes to the control that was tapped', taps.length === 16 && taps.every(x => x.replace(/^\d+: /, '') === 'click:pressed>draw'), taps);
  // Space on a button clicks it when the key comes up: a part drawn again between the key going down and up would take
  // the button away and the click with it. Here Team settings is drawn again (the billing answer) under the key.
  await page.fill('#org-team-name', 'Wide Angle Crew');
  await page.evaluate(() => { const b = [...document.querySelectorAll('[data-part="settings"] button')].find(x => x.textContent.trim() === 'Save the name'); b.focus(); window.__pressed = b; });
  await page.keyboard.down(' ');
  const keptKey = await page.evaluate(() => { const x = window.vdexTeam.team._; x.emit('billing', x.billing); return window.__pressed.isConnected; });
  await page.keyboard.up(' ');
  const spaced = await tryFor(() => page.evaluate(() => window.vdexTeam.name === 'Wide Angle Crew'), 6000);
  ok('Save the name pressed with Space while Team settings is drawn again (the billing answer): the button stays and the name is saved', keptKey && spaced, { keptKey, spaced, name: await page.evaluate(() => window.vdexTeam.name) });
  // The same for a file box (Settings' Import backup…) and a colour box: Space opens them when the key comes up.
  const spacedBoxes = [];
  for (const kind of ['file', 'color']) {
    await page.evaluate(async kind => {
      const U = await import(new URL('js/util.js', document.baseURI).href), box = document.createElement('div');
      box.id = 'space-test'; box.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#fff'; document.body.append(box);
      window.__acts = [];
      const mk = () => { const i = document.createElement('input'); i.type = kind; i.setAttribute('aria-label', 'Choose'); i.addEventListener('click', e => { window.__acts.push('opened'); e.preventDefault(); }); return i; };
      box.replaceChildren(mk()); box.firstChild.focus();
      window.__spaceAsk = () => U.unpressed(() => { window.__acts.push('drawn'); U.redrawKeeping(box, () => box.replaceChildren(mk())); });
    }, kind);
    await page.keyboard.down(' '); await page.evaluate(() => window.__spaceAsk()); await page.keyboard.up(' '); await sleep(150);
    spacedBoxes.push(kind + ': ' + await page.evaluate(() => { document.getElementById('space-test').remove(); return window.__acts.join('>'); }));
  }
  ok('Space on a file box or a colour box while it is drawn again: it still opens, and is drawn after', spacedBoxes.join() === 'file: opened>drawn,color: opened>drawn', spacedBoxes);
  await page.waitForTimeout(800);
  await page.fill('#org-team-name', 'Wide Angle'); await press(page, '[data-part="settings"]', 'Save the name');
  await tryFor(() => nia.page.evaluate(() => window.vdexTeam.name === 'Wide Angle'), 20000);
  ok('the admin renames the team from Team settings, and a member’s Vdex follows', await nia.page.evaluate(() => window.vdexTeam.name === 'Wide Angle'));
  ok('no script error (small screens)', real(ad).length === 0 && real(nia).length === 0, real(ad).concat(real(nia)));
  await nia.ctx.close(); await ad.ctx.close();
}

/* ============================== g: two tabs of one browser ============================== */
// The tab that follows hands the admin's acts to the tab that leads, which signs them, sends them and changes the keys.
// The screen in the following tab must wait for the keys as the leader's would, and say they are changed only once they are.
async function tabsGroup(browser, org) {
  const ad = await adminDevice(browser, org, 'pia@example.com', 'Two Tabs');
  const quin = await memberDevice(browser, org, ad, 'quin@example.com', { name: 'Quin' });
  await settle(ad.page); await pull(ad.page);
  const p2 = await ad.ctx.newPage(), errs = [];
  p2.on('dialog', x => x.accept()); p2.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p2.goto(URL0); await p2.waitForSelector('#orgSwitch', { timeout: 30000 });
  await tryFor(() => p2.evaluate(() => !!(window.vdexTeam && window.vdexTeam.team)), 20000);
  const lead = [await ad.page.evaluate(() => window.vdexTeam.team._.leader), await p2.evaluate(() => window.vdexTeam.team._.leader)];
  ok('(two tabs of the admin’s browser: the first leads, the second follows)', lead[0] === true && lead[1] === false, lead);
  // every entry after the removal (the new keys) reaches the server 4 seconds late
  let logs = 0;
  await ad.ctx.route('**/org/t/*/log', async r => { if (r.request().method() === 'POST' && ++logs > 1) await sleep(4000); return r.continue(); });
  const sc0 = await scopes(ad.page);
  await openTeam(p2);
  await openMember(p2, 'Quin'); await tap(p2, 'Remove from the team'); await sheetIs(p2, 'Remove Quin?');
  await tap(p2, 'Remove');
  await sleep(2000);
  let s = await top(p2);
  ok('removing a member from the tab that follows: while the new keys have not reached the server, its screen still waits for them', !!s && s.name === 'Changing the keys' && !/The keys are changed/.test(s.text), [s, await scopes(ad.page)]);
  await sheetIs(p2, 'Quin is removed', 80000).catch(() => {});
  s = await top(p2);
  const sc1 = await scopes(ad.page), f1 = await scopes(p2);
  ok('…then it says the keys are changed, once they are: up one epoch and none due, in both tabs', !!s && /Quin is no longer in the team\. The keys are changed/.test(s.text) && ['bookings', 'crew', 'gear', 'venues'].every(p => sc1[p].e === sc0[p].e + 1 && !sc1[p].due && f1[p].e === sc1[p].e && !f1[p].due), [s, sc0, sc1, f1]);
  if (s) { await tap(p2, 'Done'); await noSheet(p2).catch(() => {}); }
  await tryFor(async () => !/Quin/.test(await partText(p2, 'members')), 8000);
  ok('…and the following tab’s Members card no longer lists Quin', !/Quin/.test(await partText(p2, 'members')), await partText(p2, 'members'));
  await ad.ctx.unroute('**/org/t/*/log');
  ok('no script error (two tabs)', real(ad).length === 0 && errs.length === 0, real(ad).concat(errs));
  await quin.ctx.close(); await ad.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: LIMITS });
  try {
    if (want('a') || want('b') || want('c')) {
      const c = await pageGroup(browser, org);
      if (want('b')) await inviteGroup(browser, org, c);
      if (want('c')) await peopleGroup(browser, org, c);
      await c.ad.ctx.close(); await c.ben.ctx.close();
    }
    if (want('d')) { const d = await wordsGroup(browser, org); await d.ctx.close(); }
    if (want('e')) await readOnlyGroup(browser, org);
    if (want('f')) await smallGroup(browser, org);
    if (want('g')) await tabsGroup(browser, org);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
