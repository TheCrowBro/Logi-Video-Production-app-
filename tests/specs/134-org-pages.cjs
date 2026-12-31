// Vdex for Organisations, the existing pages in a team (docs/organisations-design.md §5.3, §5.6, §8.7, §8.8, §12.9,
// §13, §15.2: track U3). Real pages (browser contexts, each a device with its own storage and internet address)
// against the real organisation Worker in workerd (tests/org-harness.cjs). An admin's device holds the team's records;
// a member's device is given one set of pages after another (every page, then each page taken away in turn) and, each
// time, every page it shows holds the team's records and none of the member's own, offers only what the member may
// do, and what the member saves reaches the admin's device through the server with the parts of the pages the member
// lacks untouched. Then Settings in both Vdexes, the admin's controls, quote and invoice numbers, the walkthroughs,
// the licence's bar, the state of the pages across a switch, the timecode link, Add from a link, and the start-up
// budget of this track's start-up files.
// ORG134P=<letters> runs some groups only (a: the pages for each set, b: settings, admin and numbers, c: walkthroughs,
// state across a switch and the link, d: Add from a link, e: the licence's bar, f: the start-up budget, w: with a, the
// widths sweep), and ORG134S=<indexes> some of a's sets (see pagesGroup).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { acceptTerms, moreTool, moreHas } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const want = g => !process.env.ORG134P || process.env.ORG134P.includes(g);
const LIMITS = { authStartMs: 0, codesPerRequesterDay: 500, startCodesPerRequesterDay: 500, codesPerTrialTeamDay: 500, joinsPerRequesterHour: 500, joinsPerRequesterDay: 500, openPerMinute: 5000, openPerDay: 50000, deviceBurst: 5000 };
const VARS = { ORG: 'on', ORG_EMAILS_PER_DAY: '30000', ORG_TRIALS_MAX: '1000', ORG_TRIALS_PER_30_DAYS: '1000', ORG_TRIALS_PER_REQUESTER: '1000' };
const ALL = ['bookings', 'crew', 'gear', 'venues', 'money', 'insurance', 'tcnotes'];

/* ------------------------------------------------ devices ------------------------------------------------ */
let ips = 0;
async function newDevice(browser, { width = 420, height = 860, tour = true, init = null, at = '', wait = '#rolodex .drum-btn' } = {}) {
  const ip = '10.79.' + Math.floor(++ips / 200) + '.' + (ips % 200 + 1);
  const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: { 'X-Test-IP': ip } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  if (tour) await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(require('../helpers.cjs').teamGroupsOpen());
  if (init) await ctx.addInitScript(init);
  const d = { ctx, ip, errors: [], requests: [] };
  ctx.on('request', q => { const u = new URL(q.url()); d.requests.push(q.method() + ' ' + u.pathname); });
  const page = d.page = await ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' || /Content Security Policy|Refused to/.test(t)) d.errors.push(t); });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0 + at); if (wait) await page.waitForSelector(wait);
  return d;
}
const real = d => d.errors.filter(e => !/Failed to load resource|net::ERR_|org: ApiError|404|503/.test(e));
const sheetIs = (page, name, ms = 15000) => page.waitForFunction(n => { const all = document.querySelectorAll('.sheet'), top = all[all.length - 1]; return !!top && top.getAttribute('aria-label') === n; }, name, { timeout: ms });
const came = (page, name, ms = 15000) => sheetIs(page, name, ms).then(() => true, () => false);
const noSheet = (page, ms = 15000) => page.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: ms });
const tap = (page, label) => page.locator('.sheet').last().locator('.sheet-body button', { hasText: label }).first().click();
const tryFor = async (fn, ms = 10000) => { const until = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = false; } if (v || Date.now() > until) return v; await sleep(80); } };
const top = page => page.evaluate(() => { const all = document.querySelectorAll('.sheet'), t = all[all.length - 1]; return t ? { name: t.getAttribute('aria-label'), text: t.querySelector('.sheet-body').innerText, buttons: [...t.querySelectorAll('.sheet-body button')].filter(b => b.offsetParent).map(b => b.innerText.trim()), labels: [...t.querySelectorAll('.sheet-body label')].map(l => l.innerText.trim().split('\n')[0]) } : null; });
const closeAll = page => page.evaluate(async () => { for (let i = 0; i < 6 && document.querySelector('.sheet'); i++) { const all = document.querySelectorAll('.sheet'); all[all.length - 1].querySelector('.sheet-tools button:last-child')?.click(); await new Promise(r => setTimeout(r, 150)); } });
async function signIn(org, d, email) {
  const page = d.page, after = Date.now();
  await page.fill('#org-email', email); await page.check('#org-agree');
  await tap(page, /^(Email me a code|Continue)$/); await sheetIs(page, 'Check your email');
  await page.fill('#org-code', (await org.codeFor(email, { after })) || ''); await tap(page, 'Continue');
}
async function adminDevice(browser, org, email, name) {
  const d = await newDevice(browser, { at: 'index.html#team=start' });
  await sheetIs(d.page, 'Start a team');
  await org.trialClear(email);
  await signIn(org, d, email);
  await sheetIs(d.page, 'Name your team'); await d.page.fill('#org-name', name); await tap(d.page, 'Continue');
  await sheetIs(d.page, 'Your recovery key');
  const secret = await d.page.evaluate(() => [...document.querySelectorAll('.org-key-group')].map(g => g.textContent).join(' '));
  await tap(d.page, 'I have written it down'); await sheetIs(d.page, 'Type the recovery key back');
  await d.page.fill('#org-key-back', secret); await tap(d.page, 'Check it');
  await d.page.waitForSelector('#orgSwitch', { timeout: 30000 }); await noSheet(d.page);
  d.email = email;
  return d;
}
const invite = (admin, email, { pages = ['bookings'], link = false, mail = true } = {}) => admin.page.evaluate(a => window.vdexTeam.team.admin.invite(a), { email, name: '', pages, link, mail });
async function memberDevice(browser, org, admin, email, { pages = ['bookings'], init = null } = {}) {
  await invite(admin, email, { pages });
  const d = await newDevice(browser, { at: 'index.html#team=join', init });
  await sheetIs(d.page, 'Join a team');
  await signIn(org, d, email);
  await sheetIs(d.page, 'You are invited'); await tap(d.page, 'Join');
  await d.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(d.page);
  d.email = email;
  return d;
}
const settle = page => page.evaluate(async () => { const t = window.vdexTeam.team, until = Date.now() + 10000; for (;;) { await t._.run(() => {}); if ((!t.pending().n && !t._.out.busy()) || Date.now() > until) return t.pending().n; await new Promise(r => setTimeout(r, 40)); } });
const pull = d => d.page.evaluate(() => window.vdexTeam.team._.sync.pull('test').catch(() => {}));
const showSpace = (d, to) => d.page.evaluate(t => window.vdexTeam.show(t), to);
const shown = d => d.page.evaluate(async () => (await import('./js/store.js')).spaceShown());
const go = (d, tab) => d.page.evaluate(async t => { await window.logiGo(t); await new Promise(r => setTimeout(r, 250)); return document.getElementById('page').innerText; }, tab);
const tabs = d => d.page.evaluate(() => [...document.querySelectorAll('#rolodex .tab .tab-name')].map(t => t.textContent).join());
const teamDb = d => d.page.evaluate(() => JSON.parse(JSON.stringify(window.vdexTeam.team.db)));
async function openBooking(d, id = 'b1') {
  await d.page.evaluate(async i => { await window.logiGo('bookings'); await new Promise(r => setTimeout(r, 200)); (await import('./js/pages/bookings.js')).openBooking(i); }, id);
  await d.page.waitForSelector('.bk-detail');
  await sleep(250);
  // every section is a fold (spec 178): open them all to read the page, and add the tools under its More
  return d.page.evaluate(async () => { document.querySelectorAll('.bk-detail details:not(#bk-work)').forEach(x => { x.open = true; }); const more = document.querySelector('.bk-detail .more-btn'); more?.click(); await new Promise(r => setTimeout(r, 100)); const tools = [...document.querySelectorAll('.more-menu .more-name')].map(x => x.textContent).join('\n'); if (tools) more.click(); return document.querySelector('.bk-detail').innerText + '\n' + tools; });
}
// Gives the member a set of pages, and waits until their device holds it (the keys and the records of each page).
async function givePages(admin, m, pages) {
  const mid = await admin.page.evaluate(e => window.vdexTeam.members().find(x => x.email === e).mid, m.email);
  await admin.page.evaluate(([x, p]) => window.vdexTeam.team.admin.pages(x, p), [mid, pages]); await settle(admin.page); await pull(admin);
  const lists = { crew: 'crew', gear: 'gear', venues: 'venues', insurance: 'insurance', tcnotes: 'logs' };
  return tryFor(async () => {
    await pull(m);
    return m.page.evaluate(([p, L]) => { const T = window.vdexTeam, db = T.team.db, mine = [...T.me.pages].sort().join(); if (mine !== [...p].sort().join()) return false; for (const [pg, list] of Object.entries(L)) if (p.includes(pg) !== (db[list] || []).length > 0) return false; const b = db.bookings.find(x => x.id === 'b1'); return !!b && (p.includes('money') === (b.hires[0].rate != null)); }, [pages, lists]);
  }, 30000).then(async got => {
    if (!got && process.env.DBG) {
      const peek = d => d.page.evaluate(() => { const x = window.vdexTeam.team._; return { pages: window.vdexTeam.me.pages, ring: Object.fromEntries(Object.entries(x.ring || {}).map(([k, v]) => [k, Object.keys(v || {})])), full: Object.keys(x.full || {}), floors: Object.keys(x.floors || {}).length, rows: [...x.rows.values()].filter(r => r.s === 'tcnotes').map(r => ({ rid: r.rid, ver: r.ver, ok: r.ok, bad: r.bad, e: r.e })), logs: x.db && window.vdexTeam.team.db.logs.length, head: x.head && x.head.n, gone: x.gone }; });
      console.log('DBG member ' + JSON.stringify(await peek(m)).slice(0, 3000));
      console.log('DBG admin ' + JSON.stringify(await peek(admin)).slice(0, 3000));
    }
    return got;
  });
}

/* ------------------------------------------- what the team holds ------------------------------------------- */
const today = (off = 0) => { const d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const B1 = date => ({ id: 'b1', title: 'TEAM-ONLY shoot', client: 'TEAM-ONLY client', type: 'brand', date, status: 'Confirmed', start: '09:00', end: '18:00', address: '1 Hall Road', stakeholders: [],
  crew: ['c1'], crewStatus: { c1: 'confirmed' }, crewCall: { c1: '07:30' }, gear: ['g1'], gearQty: { g1: 2 }, kits: ['k1'], venueId: 'v1',
  hires: [{ id: 'h1', name: 'TEAM-ONLY Hal', role: 'Gaffer', rate: 300, rateUnit: 'day', days: 2 }], rentals: [{ id: 'r1', item: 'TEAM-ONLY Dolly', from: 'Rent Co', cost: 150, booked: 'no' }],
  licences: [{ id: 'l1', kind: 'Music', title: 'TEAM-ONLY Track', licence: '', source: '', cost: 40 }], notes: '',
  quote: { number: 'Q-0007', date, until: date, lines: [{ id: 'q1', desc: 'TEAM-ONLY filming day', qty: 1, unit: 'day', price: 900 }], taxRate: 0, taxLabel: '', notes: '', status: 'Sent' } });
async function seedTeam(admin) {
  await admin.page.evaluate(async b1 => {
    const st = await import('./js/store.js');
    st.upsert('crew', { id: 'c1', name: 'TEAM-ONLY Cam', role: 'Camera operator', rate: 400, rateUnit: 'day', phone: '', email: '' });
    st.upsert('gear', { id: 'g1', name: 'TEAM-ONLY Arri', category: 'Camera', qty: 2, value: 5000 });
    st.upsert('kits', { id: 'k1', name: 'TEAM-ONLY kit', gear: ['g1'], gearQty: { g1: 2 } });
    st.upsert('venues', { id: 'v1', name: 'TEAM-ONLY Hall', address: '1 Hall Road', rules: 'No haze' });
    st.upsert('insurance', { id: 'i1', type: 'Equipment', provider: 'TEAM-ONLY Insurer', policy: 'P-1', cover: 10000, premium: 500 });
    st.upsert('bookings', b1);
    st.upsert('logs', { id: 't1', title: 'TEAM-ONLY log', created: b1.date, rate: '25', mode: 'free', camera: 'A', bookingId: 'b1', notes: [] });
    st.upsert('projectTemplates', { id: 'tpl-1', name: 'TEAM-ONLY template', icon: '📐', base: 'other' });
  }, B1(today(5)));
  await settle(admin.page);
}
// The member's own records, which must never show while the team does.
const seedOwn = m => m.page.evaluate(async d => {
  const st = await import('./js/store.js');
  await window.vdexTeam.show('personal');
  st.upsert('bookings', { id: 'pb1', title: 'PERSONAL-ONLY shoot', date: d, status: 'Enquiry', crew: ['pc1'], gear: ['pg1'], kits: [] });
  st.upsert('crew', { id: 'pc1', name: 'PERSONAL-ONLY Pat', role: 'Sound' });
  st.upsert('gear', { id: 'pg1', name: 'PERSONAL-ONLY Lens', category: 'Lens', qty: 1, value: 10 });
  st.upsert('venues', { id: 'pv1', name: 'PERSONAL-ONLY Barn', address: '2 Farm Lane' });
  st.upsert('insurance', { id: 'pi1', type: 'Liability', provider: 'PERSONAL-ONLY Cover' });
  st.upsert('logs', { id: 'pl1', title: 'PERSONAL-ONLY log', created: d, rate: '25', mode: 'free', notes: [] });
  await window.vdexTeam.show('team');
}, today(6));
// What the admin's device holds of b1, c1 after the member saved: each part of a page the member lacks, as seeded.
const intact = (b, c) => b && b.address === '1 Hall Road' && JSON.stringify(b.crew) === '["c1"]' && b.crewCall && b.crewCall.c1 === '07:30' && b.crewStatus && b.crewStatus.c1 === 'confirmed' && JSON.stringify(b.gear) === '["g1"]' && b.gearQty && b.gearQty.g1 === 2 && JSON.stringify(b.kits) === '["k1"]' && b.venueId === 'v1'
  && b.hires.find(x => x.id === 'h1').rate === 300 && b.hires.find(x => x.id === 'h1').days === 2 && b.rentals[0].cost === 150 && b.licences[0].cost === 40 && b.quote && b.quote.number === 'Q-0007' && b.quote.lines[0].price === 900 && (!c || (c.rate === 400 && c.rateUnit === 'day'));

/* ======================================= a: the pages, for each set ======================================= */
const TAB = { bookings: 'Bookings', crew: 'Contacts', gear: 'Equipment', venues: 'Venues', insurance: 'Insurance', tcnotes: 'TC Notes' };
const TEAMNAME = { bookings: 'TEAM-ONLY shoot', crew: 'TEAM-ONLY Cam', gear: 'TEAM-ONLY Arri', venues: 'TEAM-ONLY Hall', insurance: 'TEAM-ONLY Insurer', tcnotes: 'TEAM-ONLY log' };
async function pageSet(admin, m, pages, round) {
  const has = p => pages.includes(p), label = pages.length === ALL.length ? 'every page' : pages.length === 1 ? 'Bookings alone' : 'every page but ' + ALL.filter(p => !has(p)).join(', ');
  const held = await givePages(admin, m, pages);
  ok(`[${label}] the member's device holds the pages given, and only their records`, !!held);
  // (the team's Budget section, §15.17, comes with the Money page)
  const want = ['bookings', 'budget', 'crew', 'gear', 'field', 'insurance', 'settings', 'tcnotes', 'team', 'venues'].filter(t => t === 'budget' ? has('money') : !TAB[t] || has(t)).map(t => TAB[t] || { budget: 'Budget', team: 'Team', field: 'Field', settings: 'Settings' }[t]).join();
  ok(`[${label}] the drum shows those pages and no other`, await tryFor(async () => (await tabs(m)) === want, 8000), [await tabs(m), want]);
  // every page shown: the team's records, none of the person's own
  const seen = {};
  for (const p of Object.keys(TAB).filter(has)) seen[p] = await go(m, p);
  ok(`[${label}] every page shows the team's records and none of the member's own`, Object.entries(seen).every(([p, t]) => t.includes(TEAMNAME[p]) && !/PERSONAL-ONLY/.test(t)), Object.fromEntries(Object.entries(seen).map(([p, t]) => [p, t.slice(0, 300)])));
  // the bookings page: the tiles, the card's counts, the booking's own page
  await go(m, 'bookings'); const month = await m.page.evaluate(async () => { (await import('./js/pages/bookings.js')).showMonth(); await new Promise(r => setTimeout(r, 250)); return document.getElementById('page').innerText; });
  // the tools are under the page's More button: open it, read its items, close it
  const tools = await m.page.evaluate(async () => { document.querySelector('#page .more-btn').click(); await new Promise(r => setTimeout(r, 150)); const t = [...document.querySelectorAll('.more-menu .more-name')].map(x => x.textContent).join('|'); document.querySelector('#page .more-btn').click(); await new Promise(r => setTimeout(r, 100)); return t; });
  ok(`[${label}] Bookings offers Money only with Money, and neither Hours nor Calendar & email in a team`, /Pipeline/.test(tools) && /Call sheets/.test(tools) && /Money/.test(tools) === has('money') && !/Hours & statistics/.test(tools + month) && !/Calendar & email/.test(tools + month), [tools, month.slice(0, 400)]);
  const hires = await m.page.evaluate(() => window.vdexTeam.team.db.bookings.find(b => b.id === 'b1').hires.length);
  ok(`[${label}] the booking's card counts its equipment and crew, with or without their pages`, / 1 items · +(\d+) crew/.exec(month)?.[1] === String(1 + hires), [hires, month.slice(0, 600)]);
  const detail = await openBooking(m);
  ok(`[${label}] the booking's page: crew by name only with Crew, else a count`, has('crew') ? /TEAM-ONLY Cam/.test(detail) : !/TEAM-ONLY Cam|No crew assigned/.test(detail) && /Crew \(1\)/.test(detail), detail.slice(0, 2000));
  ok(`[${label}] …equipment by name only with Equipment, else "1 items"`, has('gear') ? /TEAM-ONLY Arri/.test(detail) && /Equipment\s+2 units/i.test(detail) : !/TEAM-ONLY Arri/.test(detail) && /Equipment\s+1 items/i.test(detail) && !/Save as kit|Open equipment list/.test(detail), detail.slice(0, 2000));
  ok(`[${label}] …the venue card only with Venues, else the booking's own address line`, has('venues') ? /TEAM-ONLY Hall/.test(detail) && /Rules & details/.test(detail) : !/TEAM-ONLY Hall/.test(detail) && /1 Hall Road/.test(detail), detail.slice(0, 2000));
  ok(`[${label}] …money (budget, the hire's rate, the rental's and the licence's costs) only with Money`, has('money') ? /\$300\/day/.test(detail) && /Budget/.test(detail) && /\$150/.test(detail) && /\$40/.test(detail) : !/\$300|\$150|\$40|Budget/.test(detail) && /TEAM-ONLY Hal/.test(detail) && /TEAM-ONLY Dolly/.test(detail), detail.slice(0, 2500));
  // the workflow's arrows to a page are there only with that page
  const arrows = await m.page.evaluate(() => ['Venue confirmed, permits requested', 'Insurance certificate sent', 'Script loaded for notes', 'Quote / estimate sent', 'Final invoice sent', 'Hours logged'].map(t => !!document.querySelector(`.bk-detail button[aria-label="Open: ${t}"]`)));
  ok(`[${label}] …the workflow's arrows to Venues, Insurance, TC Notes and the quote and invoice only with those pages, and none to Hours in a team`, arrows.join() === [has('venues'), has('insurance'), has('tcnotes'), has('money'), has('money'), false].join(), arrows);
  // money by every other route: the search, and a link straight to the booking's quote
  const found = await m.page.evaluate(async () => { const s = await import('./js/search.js'); return { all: s.search('TEAM-ONLY'), q: s.search('Q-0007'), nine: s.search('900') }; });
  ok(`[${label}] the search finds money (the quote, its lines) only with Money`, has('money') ? found.q.some(r => r.group === 'money') : !found.all.some(r => r.group === 'money') && !found.q.length && !JSON.stringify(found.nine).includes('900'), found);
  const linked = await m.page.evaluate(async () => { (await import('./js/pages/bookings.js')).openBooking('b1', { view: 'money', kind: 'quote' }); await new Promise(r => setTimeout(r, 300)); return document.getElementById('page').innerText; });
  ok(`[${label}] a link straight to the booking's quote shows it only with Money`, has('money') ? /Q-0007/.test(linked) && /900/.test(linked) : !/Q-0007|900/.test(linked), linked.slice(0, 400));
  await openBooking(m);
  ok(`[${label}] …no Hours box in a team, nor Hours & statistics under its More, and the shell's Chat button (logiHook 'booking')`, !/Nothing clocked yet|\+ Add hours|Hours & statistics/.test(detail) && await m.page.evaluate(() => !!document.querySelector('.bk-detail .org-booking .org-chat-btn')), detail.slice(-400));
  // the form: the boxes of the pages held, and nothing else
  await m.page.locator('.bk-detail .page-head button', { hasText: 'Edit' }).click(); await sheetIs(m.page, 'Edit booking');
  const form = await top(m.page);
  ok(`[${label}] the booking's form has Crew, Kits, Equipment and Venue only for the pages held`, form.labels.includes('Crew') === has('crew') && form.labels.includes('Equipment') === has('gear') && form.labels.includes('Kits') === has('gear') && form.labels.includes('Venue') === has('venues'), form.labels);
  const title = `TEAM-ONLY shoot r${round}`;
  await m.page.locator('.sheet .field', { hasText: 'Project' }).locator('input').first().fill(title);
  await m.page.locator('.sheet button[type=submit]').click(); await noSheet(m.page); await settle(m.page);
  const got = await tryFor(async () => { await pull(admin); const db = await teamDb(admin), b = db.bookings.find(x => x.id === 'b1'); return b && b.title === title && { b, c: db.crew.find(x => x.id === 'c1') }; }, 20000);
  ok(`[${label}] what the member saved reaches the admin's device through the server, with every part of the pages the member lacks untouched`, !!got && intact(got.b, got.c), got ? { address: got.b.address, crew: got.b.crew, call: got.b.crewCall, gear: got.b.gear, q: got.b.gearQty, kits: got.b.kits, v: got.b.venueId, h: got.b.hires, r: got.b.rentals, l: got.b.licences, c: got.c } : 'not arrived');
  // the hires: the form leaves the rate out without Money, and a hire added then has no money at all
  const hired = `TEAM-ONLY Neu ${round}`;
  await m.page.locator('#bk-hires button', { hasText: 'Hire someone' }).click(); await sheetIs(m.page, 'Hire someone for this job');
  const hf = await top(m.page);
  ok(`[${label}] the hire's form has Rate, Per and Days only with Money`, ['Rate', 'Per', 'Days'].every(l => hf.labels.includes(l) === has('money')) && hf.labels.some(l => /^Name/.test(l)), hf.labels);
  await m.page.locator('.sheet .field', { hasText: 'Name' }).locator('input').first().fill(hired);
  await m.page.locator('.sheet button[type=submit]').click(); await noSheet(m.page); await settle(m.page);
  const hire = await tryFor(async () => { await pull(admin); const b = (await teamDb(admin)).bookings.find(x => x.id === 'b1'); return b && b.hires.find(x => x.name === hired) && b; }, 20000);
  ok(`[${label}] …the hire reaches the admin, the first hire's rate as it was`, !!hire && hire.hires.find(x => x.id === 'h1').rate === 300 && (has('money') || hire.hires.find(x => x.name === hired).rate == null), hire && hire.hires);
  // the rented items and the licences: their forms ask the cost only with Money
  for (const [btn, title] of [['+ Add rented item', 'Add rented item'], ['+ Add licence', 'Add licence']]) {
    await m.page.locator('.bk-detail button', { hasText: btn }).first().click(); await sheetIs(m.page, title);
    const f = await top(m.page);
    ok(`[${label}] the “${title}” form has Cost only with Money`, f.labels.includes('Cost') === has('money'), f.labels);
    await closeAll(m.page);
  }
  // the crew page: rates only with Money, and a member's edit leaves the rate alone
  if (has('crew')) {
    const crew = await go(m, 'crew');
    ok(`[${label}] the Crew page shows the rate only with Money`, /TEAM-ONLY Cam/.test(crew) && /\$400\/day/.test(crew) === has('money'), crew.slice(0, 500));
    await m.page.locator('.crew-card[data-id="c1"] button[aria-label^="Edit"]').click(); await sheetIs(m.page, 'Edit contact');
    const cf = await top(m.page);
    ok(`[${label}] …and the crew form has Rate and Per only with Money`, cf.labels.includes('Rate') === has('money') && cf.labels.includes('Per') === has('money'), cf.labels);
    await m.page.locator('.sheet .field', { hasText: 'Phone' }).locator('input').first().fill('0100 ' + round);
    await m.page.locator('.sheet button[type=submit]').click(); await noSheet(m.page); await settle(m.page);
    const c = await tryFor(async () => { await pull(admin); const x = (await teamDb(admin)).crew.find(y => y.id === 'c1'); return x && x.phone === '0100 ' + round && x; }, 20000);
    ok(`[${label}] …the edit reaches the admin with the rate untouched`, !!c && c.rate === 400 && c.rateUnit === 'day', c);
  }
  if (has('insurance')) {
    const ins = await go(m, 'insurance');
    ok(`[${label}] Insurance compares the cover with the kit's value only with Equipment`, /kit value logged/.test(ins) === has('gear'), ins.slice(0, 400));
  }
  // the delete sheet says what a deletion is in a team
  await openBooking(m);
  const hero = await m.page.locator('.bk-detail .card.hero').boundingBox();
  await m.page.mouse.move(hero.x + 20, hero.y + 20); await m.page.mouse.down(); await sleep(3300); await m.page.mouse.up();
  const del = await tryFor(() => top(m.page), 3000);
  ok(`[${label}] deleting a booking says it goes for everyone in the team`, !!del && del.name === 'Delete this booking?' && /deleted for everyone in the team/.test(del.text) && !/your cloud copy/.test(del.text), del);
  if (del) await tap(m.page, 'Keep it');
  await closeAll(m.page);
  await calGear(m, has, label);
}
// Vdex 1.7.0's calendar views and gear lists in a team (js/bookings-cal.js takes can and spaceShown through its ctx;
// js/gear-list.js asks can('gear')): each shows the team's records as the member's pages allow, none of the member's
// own, and a gear list never a value or a cost, Money or not.
const pageText = d => d.page.evaluate(() => document.getElementById('page').innerText);
async function calendarViews(d) {
  await go(d, 'bookings'); await d.page.evaluate(async () => (await import('./js/pages/bookings.js')).showMonth()); await sleep(250);
  const views = {};
  // each view's page, and the tools under its More (bk-more, Vdex 1.7.4): opened, read, closed
  const moreNames = () => d.page.evaluate(async () => { const b = document.querySelector('#page .more-btn'); if (!b) return ''; b.click(); await new Promise(r => setTimeout(r, 150)); const t = [...document.querySelectorAll('.more-menu .more-name')].map(x => x.textContent).join('\n'); if (document.querySelector('.more-menu')) b.click(); await new Promise(r => setTimeout(r, 100)); return t; });
  for (const v of ['two', 'week', 'three', 'day', 'month']) { await d.page.locator('#bk-view-' + v).click(); await sleep(300); views[v] = await pageText(d) + '\n' + await moreNames(); }
  return views;
}
const sheetNow = page => page.evaluate(() => { const s = [...document.querySelectorAll('.sheet')].pop(); return s ? { name: s.getAttribute('aria-label'), text: s.querySelector('.sheet-body').innerText, doc: (s.querySelector('.gl-doc') || {}).textContent || '', buttons: [...s.querySelectorAll('.sheet-body button')].map(b => b.innerText.trim()) } : null; });
async function bookingGearList(d, id) {
  await openBooking(d, id);
  // the booking's Gear list is an item of its More (bk-detail-more, Vdex 1.7.4): how many it holds, then open it
  await d.page.locator('.bk-detail .more-btn').first().click(); await d.page.locator('.more-menu').waitFor({ state: 'visible' });
  const n = await d.page.getByRole('menuitem', { name: /gear list/i }).count();   // any item naming a gear list
  if (!n) { await d.page.keyboard.press('Escape'); return { n, g: null }; }
  await moreTool(d.page, 'Gear list', '.bk-detail'); await d.page.waitForSelector('.sheet .gl-doc', { timeout: 10000 }).catch(() => {});
  const g = await sheetNow(d.page); await closeAll(d.page);
  return { n, g };
}
async function builderList(d) {
  await go(d, 'gear');
  // the builder is the Equipment page's More item Gear list… (fk gear-list, Vdex 1.7.4)
  if (!(await moreHas(d.page, 'Gear list…'))) return null;
  await moreTool(d.page, 'Gear list…'); await sheetIs(d.page, 'Gear list', 10000).catch(() => {});
  await d.page.evaluate(() => { const w = document.querySelector('.sheet .gl-kits input[type=checkbox]'); if (w && !w.checked) w.click(); });   // Whole inventory
  await sleep(500);
  const g = await sheetNow(d.page); await closeAll(d.page);
  return g;
}
const NO_MONEY = /\$|5,?000|\b150\b|\b900\b|\b400\b/;
async function calGear(m, has, label) {
  const views = await calendarViews(m);
  const bad = Object.entries(views).filter(([, t]) => /PERSONAL-ONLY/.test(t) || !/Pipeline/.test(t) || /Money/.test(t) !== has('money') || /Hours & statistics|Calendar & email/.test(t)).map(([v]) => v);
  ok(`[${label}] every calendar view (2 weeks, Week, 3 days, Day, Month) shows the team's bookings and none of the member's own, with Money only with Money and neither Hours nor Calendar & email (1.7.0)`, !bad.length && /TEAM-ONLY shoot/.test(views.two), { bad, two: views.two.slice(0, 600) });
  const { n, g } = await bookingGearList(m, 'b1');
  if (has('gear')) {
    ok(`[${label}] a booking's Gear list in a team: the team's item and how many, the rented item, the venue's name only with Venues, none of the member's own, never a value or a cost (Money or not), and nothing on it that removes (1.7.0)`,
      n === 1 && !!g && /TEAM-ONLY Arri\s*×2/.test(g.text) && /TEAM-ONLY Dolly/.test(g.text) && /TEAM-ONLY Hall/.test(g.text) === has('venues') && /1 Hall Road/.test(g.text) && !/PERSONAL-ONLY/.test(g.text) && !NO_MONEY.test(g.text) && /Values never appear on the list/.test(g.text) && !g.buttons.some(b => /Remove|Delete/i.test(b)), { n, g: g && { ...g, text: g.text.slice(0, 1500), doc: '' } });
    const b = await builderList(m);
    ok(`[${label}] the Equipment page's gear list in a team: the team's items and kits, none of the member's own, no value (1.7.0)`, !!b && /TEAM-ONLY Arri/.test(b.text) && /TEAM-ONLY kit/.test(b.text) && /TEAM-ONLY Arri\s*×2/.test(b.doc) && !/PERSONAL-ONLY/.test(b.text + b.doc) && !NO_MONEY.test(b.doc), b && { ...b, text: b.text.slice(0, 800) });
  } else {
    const r = await m.page.evaluate(async () => { document.querySelectorAll('.toast').forEach(t => t.remove()); const g = await import('./js/gear-list.js'); g.openBookingList('b1'); g.openKitList('k1'); g.openGearListBuilder(); await new Promise(x => setTimeout(x, 300)); return { sheets: document.querySelectorAll('.sheet').length, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent) }; });
    ok(`[${label}] without Equipment: no Gear list on the booking, and one asked for any other way (a booking's, a kit's, the builder) opens nothing and says why (1.7.0)`, n === 0 && r.sheets === 0 && r.toast.length >= 1 && r.toast.every(t => t === 'Gear lists come with the Equipment page, which this team has not given you.'), [n, r]);
    await closeAll(m.page);
  }
}

async function pagesGroup(browser, org) {
  const admin = await adminDevice(browser, org, 'pia@example.com', 'Frame Works');
  await seedTeam(admin);
  // A member for each set of pages, invited with it (a page given back to a device that once lost it is not filled
  // again by the engine yet: see the report), and removed from the team after its round so the seats stay free.
  // ORG134S=<indexes> keeps some of the sets only (0 Bookings alone, 1-6 every page but one, 7 every page, always run).
  const sets = [['bookings'], ...['crew', 'gear', 'venues', 'money', 'insurance', 'tcnotes'].map(lack => ALL.filter(p => p !== lack)), ALL]
    .filter((s, i) => s === ALL || !process.env.ORG134S || process.env.ORG134S.split(',').includes(String(i)));
  let m = null, round = 0;
  for (const set of sets) {
    // The admin saves the log again first: a log last written before the TC Notes key changed (each member removed
    // with the page changes it) is refused by a member who joins after, as 'epoch-old' (js/org/sync.js; reported).
    await admin.page.evaluate(async r => { const st = await import('./js/store.js'); st.upsert('logs', { ...st.byId('logs', 't1'), camera: 'A' + r }); }, round + 1); await settle(admin.page);
    const d = await memberDevice(browser, org, admin, `max${++round}@example.com`, { pages: set });
    await seedOwn(d);
    await pageSet(admin, d, set, round);
    ok(`(no script error, round ${round})`, real(d).length === 0, real(d));
    if (set === ALL) { m = d; break; }
    const mid = await admin.page.evaluate(e => window.vdexTeam.members().find(x => x.email === e).mid, d.email);
    await admin.page.evaluate(x => window.vdexTeam.team.admin.remove(x), mid); await settle(admin.page);
    await d.ctx.close();
  }
  // a booking naming a crew member, an item and a kit this device does not hold yet (still on their way): a member's
  // save keeps them, and never drops them from the booking's lists
  await admin.page.evaluate(async d => { (await import('./js/store.js')).upsert('bookings', { id: 'b3', title: 'TEAM-ONLY third', date: d, status: 'Enquiry', crew: ['c1', 'c-late'], gear: ['g1', 'g-late'], gearQty: { 'g-late': 3 }, kits: ['k-late'] }); }, today(9));
  await settle(admin.page);
  await tryFor(async () => { await pull(m); return m.page.evaluate(() => !!window.vdexTeam.team.db.bookings.find(b => b.id === 'b3')); }, 15000);
  await openBooking(m, 'b3');
  await m.page.locator('.bk-detail .page-head button', { hasText: 'Edit' }).click(); await sheetIs(m.page, 'Edit booking');
  await m.page.locator('.sheet .field', { hasText: 'Project' }).locator('input').first().fill('TEAM-ONLY third, edited');
  await m.page.locator('.sheet button[type=submit]').click(); await noSheet(m.page); await settle(m.page);
  const b3 = await tryFor(async () => { await pull(admin); const b = (await teamDb(admin)).bookings.find(x => x.id === 'b3'); return b && b.title === 'TEAM-ONLY third, edited' && b; }, 20000);
  ok('a member’s save keeps the crew, items and kits a booking names that their device does not hold yet', !!b3 && b3.crew.join() === 'c1,c-late' && b3.gear.join() === 'g1,g-late' && b3.gearQty['g-late'] === 3 && b3.kits.join() === 'k-late', b3);
  // Vdex 1.7.0 in the person's own Vdex on the same device: the calendar views and gear lists hold their own records
  // only, and Hours and Calendar & email are back
  await showSpace(m, 'personal'); await tryFor(async () => !(await tabs(m)).includes('Team'), 8000);
  const pv = await calendarViews(m), pb = await bookingGearList(m, 'pb1'), pg = await builderList(m);
  ok('in the person’s own Vdex every calendar view shows their own bookings and none of the team’s, with Hours & statistics and Calendar & email (1.7.0)', Object.values(pv).every(t => !/TEAM-ONLY/.test(t) && /Hours & statistics/.test(t) && /Calendar & email/.test(t)) && /PERSONAL-ONLY shoot/.test(pv.two), Object.fromEntries(Object.entries(pv).map(([k, t]) => [k, t.slice(0, 300)])));
  ok('…and its gear lists (the booking’s and the Equipment page’s) hold their own items only (1.7.0)', pb.n === 1 && !!pb.g && /PERSONAL-ONLY Lens/.test(pb.g.text) && !/TEAM-ONLY/.test(pb.g.text) && !!pg && /PERSONAL-ONLY Lens/.test(pg.text + pg.doc) && !/TEAM-ONLY/.test(pg.text + pg.doc), [pb.g && pb.g.text.slice(0, 600), pg && pg.text.slice(0, 600)]);
  await showSpace(m, 'team'); await tryFor(async () => (await tabs(m)).includes('Team'), 8000);
  // every page of the team, the Team page and Settings with Account among them, keeps inside a narrow screen at the
  // larger text sizes
  const wide = {};
  if (want('w')) for (const text of ['large', 'xlarge']) for (const width of [320, 360]) {
    await m.page.setViewportSize({ width, height: 700 }); await m.page.evaluate(t => { document.documentElement.dataset.text = t; }, text);
    for (const p of ['bookings', 'crew', 'gear', 'venues', 'insurance', 'budget', 'team', 'field', 'tcnotes', 'settings']) {
      await m.page.evaluate(p => window.logiGo(p), p); await sleep(400);
      if (p === 'settings' || p === 'budget') { await m.page.evaluate(() => document.querySelectorAll('#page details').forEach(d => { d.open = true; })); await sleep(500); }
      const o = await m.page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 0) wide[`${text} ${width} ${p}`] = o;
    }
    await openBooking(m); const o = await m.page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 0) wide[`${text} ${width} booking`] = o;
  }
  await m.page.setViewportSize({ width: 420, height: 860 }); await m.page.evaluate(() => { document.documentElement.dataset.text = 'normal'; });
  if (want('w')) ok('at 320 and 360 px, in Large and Extra large text, no page of the team scrolls sideways: the Team page and Settings with Account among them', Object.keys(wide).length === 0 && await m.page.evaluate(() => !!document.querySelector('#rolodex .tab')), wide);
  // a log keeps its booking, made by someone without TC Notes or with
  const log = await teamDb(admin).then(db => db.logs.find(x => x.id === 't1'));
  ok('the timecode log still names its booking after every round', !!log && log.bookingId === 'b1', log);
  for (const d of [admin, m]) ok('no script error (' + d.email + ')', real(d).length === 0, real(d));
  return { admin, m };
}

/* ======================================= b: settings, the admin, numbers ======================================= */
const settingsOf = async d => { await go(d, 'settings'); return d.page.evaluate(() => ({ titles: [...document.querySelectorAll('#page details > summary .ss-title')].map(t => t.textContent), text: document.getElementById('page').innerText, account: !!document.querySelector('#page details[data-s="Account"]'), note: (document.querySelector('#page .org-settings-note') || {}).innerText || '' })); };
// Opens a section and waits for what is in it (some sections fill in from a file fetched when they open).
const openSection = (d, title) => d.page.evaluate(async t => {
  (await import('./js/pages/settings.js')).reveal(t);
  let text = '';
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 100)); const s = document.querySelector(`#page details[data-s="${t}"]`); text = s ? s.innerText : ''; if (i >= 2 && text.trim().length > t.length + 40) break; }
  return text;
}, title);
async function settingsGroup(browser, org, admin, m) {
  await givePages(admin, m, ALL);
  let s = await settingsOf(m);
  ok('Settings in a team: Account first under Report a problem', s.account && s.titles[0] === 'Account', s.titles);
  ok('…a plain paragraph tells apart what is the team’s and what stays the person’s own', /templates, price list, quote and invoice settings and numbers are the team’s/.test(s.note) && /lock, display, field tools and installing are your own/.test(s.note) && /profile, hours, calendars, storage and backups are under My Vdex/.test(s.note), s.note);
  ok('…no Profile, no Hours & breaks, no Calendar & email', !s.titles.includes('Profile') && !s.titles.includes('Hours & breaks') && !s.titles.includes('Calendar & email'), s.titles);
  ok('…Display, Field tool defaults, Security as on the person’s own', ['Display & accessibility', 'Field tool defaults', 'Security'].every(t => s.titles.includes(t)), s.titles);
  let t = await openSection(m, 'Storage, sync & backups');
  ok('…Storage says the team’s copy is on the team’s server, with Download everything, and none of the person’s storage', /Your team’s copy is kept on the team’s server\./.test(t) && !/BACKUPS|Export backup/.test(t) && await m.page.evaluate(() => !!document.querySelector('#page .org-storage .org-slot')), t);
  t = await openSection(m, 'About & Licence');
  ok('…About says the team’s licence is separate', /Your team’s licence is separate from this one\./.test(t), t.slice(0, 600));
  t = await openSection(m, 'Quotes & invoices');
  const ro = await m.page.evaluate(() => { const s = document.querySelector('#page details[data-s="Quotes & invoices"]'); return { off: [...s.querySelectorAll('input')].every(i => i.disabled), boxes: /Next quote number|Next invoice number/.test(s.innerText) }; });
  ok('…a member with Money sees the team’s quote and invoice settings, read-only, and no number boxes', ro.off && !ro.boxes, ro);
  t = await openSection(m, 'Project templates');
  ok('…the team’s project templates: used, not changed (no Edit, no New)', /TEAM-ONLY template/.test(t) && !/\bEdit\b|New template|Duplicate/.test(t) && /Only your admin can change them/.test(t), t.slice(0, 600));
  t = await openSection(m, 'Workflow templates');
  const wf = await m.page.evaluate(() => { const s = document.querySelector('#page details[data-s="Workflow templates"]'); return { ro: [...s.querySelectorAll('textarea')].every(x => x.readOnly), reset: /Reset this type/.test(s.innerText) }; });
  ok('…the workflow templates are read-only for a member', wf.ro && !wf.reset && /Only your admin can change them/.test(t), wf);
  // the price list: lines picked, not edited
  await m.page.evaluate(() => import('./js/price-list.js').then(x => x.openPriceList())); await sheetIs(m.page, 'Price list');
  let p = await top(m.page);
  ok('the team’s price list is read-only for a member: no Add, no region, no restart, said in a sentence', /Only your admin can change it/.test(p.text) && !p.buttons.some(b => /Add a line|Start again|Use these rates/.test(b)) && await m.page.evaluate(() => !document.querySelector('.sheet .price-item.tap, #pl-region')), p);
  await closeAll(m.page);
  // the admin's controls are not offered to a member…
  const detail = await openBooking(m);
  ok('a member is not offered Save as template on a booking', !/Save as template/.test(detail), detail.slice(0, 1500));
  await m.page.evaluate(async () => (await import('./js/workflow.js')).pickTemplate(() => {})); await sheetIs(m.page, 'New booking from a template');
  p = await top(m.page);
  ok('…nor New template when picking one, though the team’s templates are there to use', /TEAM-ONLY template/.test(p.text) && !p.buttons.some(b => /New template/.test(b)), p);
  await closeAll(m.page);
  // …and the net under them puts a write back
  const net = await m.page.evaluate(async () => { const st = await import('./js/store.js'); st.update(d => { d.projectTemplates.push({ id: 'tpl-x', name: 'MEMBER template', base: 'other' }); }); await new Promise(r => setTimeout(r, 600)); return { kept: st.db.projectTemplates.some(x => x.id === 'tpl-x'), toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join('|') }; });
  ok('…a member’s write to the team’s templates is put back, with a sentence', !net.kept && /Only your admin can change that/.test(net.toast), net);

  // the person's own Settings: as before, with Account
  await showSpace(m, 'personal');
  s = await settingsOf(m);
  ok('in the person’s own Vdex Settings is as it was: Profile, Hours & breaks, Calendar & email, storage and backups, and Account', s.account && ['Profile', 'Hours & breaks', 'Calendar & email', 'Storage, sync & backups', 'Quotes & invoices'].every(x => s.titles.includes(x)) && !s.note, s.titles);
  t = await openSection(m, 'Storage, sync & backups');
  ok('…with the person’s own storage and backups', /BACKUPS/.test(t) && /Export backup/.test(t) && !/team’s server/.test(t), t.slice(0, 300));
  t = await openSection(m, 'About & Licence');
  ok('…and no word of a team’s licence', !/team’s licence/.test(t), t.slice(0, 300));
  await showSpace(m, 'team');

  // quote and invoice numbers: the admin sets where they go on from; the member's quote takes its number from the server
  s = await settingsOf(admin);
  t = await openSection(admin, 'Quotes & invoices');
  ok('the admin’s Quotes & invoices has the two next-number boxes', /Next quote number/.test(t) && /Next invoice number/.test(t), t.slice(0, 1500));
  const status = () => admin.page.evaluate(() => document.querySelector('#page .org-numbers [role=status]').textContent);
  // the answer is waited for: the status line changes once the server has answered
  const setBox = async (label, n) => { const f = admin.page.locator('#page .org-numbers .field', { hasText: label }), was = await status(); await f.locator('input').fill(String(n)); await f.locator('button', { hasText: 'Set' }).click(); await tryFor(async () => (await status()) !== was, 15000); return status(); };
  let said = await setBox('Next quote number', 120);
  ok('…setting the next quote number tells the server, and says so', /The next quote takes number 120\./.test(said), said);
  await go(admin, 'crew'); await settingsOf(admin); await openSection(admin, 'Quotes & invoices');
  said = await status();
  ok('…and still says so when the page is drawn again soon after (a sync redraws it while the server answers)', /The next quote takes number 120\./.test(said), said);
  const quote = async (d, id, kind) => { await d.page.evaluate(async ([i, k]) => { const mo = await import('./js/money.js'), st = await import('./js/store.js'); mo.editMoney(st.byId('bookings', i), k); }, [id, kind]); await d.page.locator('.sheet button[type=submit]').click(); await noSheet(d.page); };
  await m.page.evaluate(async () => (await import('./js/store.js')).upsert('bookings', { id: 'b2', title: 'TEAM-ONLY second', date: '2027-03-01', status: 'Enquiry', crew: [], gear: [], kits: [] }));
  await settle(m.page);
  await quote(m, 'b2', 'quote');
  const qn = await tryFor(() => m.page.evaluate(async () => { const b = (await import('./js/store.js')).byId('bookings', 'b2'); return b && b.quote && b.quote.number; }), 10000);
  ok('…a member’s new quote takes its number from the server: the one the admin set', /0120$/.test(qn || ''), qn);
  said = await setBox('Next quote number', 50);
  ok('…a number before one already taken is refused, in a plain sentence', /has been taken already/.test(said), said);
  // a refusal because the team is read-only is said as that, never as a server that could not be reached
  const blank = () => admin.page.evaluate(() => document.querySelectorAll('#page .org-numbers [role=status]').forEach(x => { x.textContent = '…'; }));
  await blank();
  await org.fetch('/_test/hooks', { method: 'POST', body: { mayWrite: 'read-only' } });
  try { said = await setBox('Next invoice number', 300); } finally { await org.fetch('/_test/hooks', { method: 'POST', body: { reset: true } }); }
  ok('…a number the server refuses because the team is read-only says the team is read-only, not that the server could not be reached', /Frame Works is read-only/.test(said) && !/could not reach/.test(said), said);
  await blank();
  const asked = admin.requests.filter(x => /\/number$/.test(x)).length;
  const bill = await admin.page.evaluate(() => { const x = window.vdexTeam.team._, b = x.billing; x.billing = { ...(b || {}), state: 'unpaid' }; return b; });
  try { said = await setBox('Next invoice number', 301); } finally { await admin.page.evaluate(b => { window.vdexTeam.team._.billing = b; }, bill); }
  ok('…and while the device knows the team is read-only, Set says so and asks the server nothing', /Frame Works is read-only/.test(said) && !/could not reach/.test(said) && admin.requests.filter(x => /\/number$/.test(x)).length === asked, { said, asked: admin.requests.filter(x => /\/number$/.test(x)).length - asked });
  // offline: the document is saved with no number, and says when it gets one
  await m.ctx.route('**/org/t/*/number', r => r.abort());
  await quote(m, 'b2', 'invoice');
  await m.page.evaluate(async () => { await window.logiGo('bookings'); (await import('./js/pages/bookings.js')).openBooking('b2', { view: 'money', kind: 'invoice' }); });
  await m.page.waitForSelector('.money-page');
  t = await m.page.evaluate(async () => ({ text: document.querySelector('.money-page').innerText, n: ((await import('./js/store.js')).byId('bookings', 'b2').invoice || {}).number || '' }));
  ok('offline, a new invoice is saved with no number and says “Gets its number when you are online”', !t.n && /Gets its number when you are online\./.test(t.text), t);
  await m.ctx.unroute('**/org/t/*/number');
  for (const d of [admin, m]) ok('no script error, settings and numbers (' + d.email + ')', real(d).length === 0, real(d));
}

/* =============================== c: walkthroughs, page state, the timecode link =============================== */
async function stateGroup(browser, org, admin, m) {
  await givePages(admin, m, ALL);
  // the set-up walkthrough runs in the person's own Vdex, after asking
  await m.page.evaluate(() => import('./js/tour.js').then(x => { x.startTour(); }));
  if (!(await came(m.page, 'Switch to My Vdex?'))) return ok('Take the tour in a team asks first: it runs in the person’s own Vdex', false, await top(m.page));
  let s = await top(m.page);
  ok('Take the tour in a team asks first: it runs in the person’s own Vdex', /runs in your own Vdex, not in your team’s/.test(s.text) && s.buttons.join() === 'Switch to My Vdex,Not now', s);
  await tap(m.page, 'Not now'); await sleep(400);
  ok('…Not now leaves the team showing and starts nothing', (await shown(m)) !== null && await m.page.evaluate(() => !document.querySelector('.tour')));
  await m.page.evaluate(() => import('./js/tour.js').then(x => { x.startTour(); }));
  await sheetIs(m.page, 'Switch to My Vdex?'); await tap(m.page, 'Switch to My Vdex');
  await m.page.waitForSelector('.tour', { timeout: 10000 });
  ok('…Switch shows the person’s own Vdex, then the walkthrough', (await shown(m)) === null);
  await m.page.locator('.tour-actions button', { hasText: 'Skip' }).click(); await sleep(300);
  await showSpace(m, 'team');
  // the money course and the practice log, too: never a practice record in the team
  await m.page.evaluate(() => import('./js/tutorials.js').then(x => x.openChooser())); await sheetIs(m.page, 'Tutorials');
  await m.page.locator('.sheet .card.tap', { hasText: 'Quotes & invoices, start to finish' }).click();
  if (!(await came(m.page, 'Switch to My Vdex?'))) return ok('the money course in a team asks first', false, await top(m.page));
  await tap(m.page, 'Not now'); await sleep(400);
  await m.page.evaluate(() => import('./js/pages/tcnotes.js').then(x => { x.openPracticeLog(); }));
  if (!(await came(m.page, 'Switch to My Vdex?'))) return ok('the practice log in a team asks first', false, await top(m.page));
  await tap(m.page, 'Switch to My Vdex');
  const practice = await tryFor(() => m.page.evaluate(async () => { const st = await import('./js/store.js'); return st.spaceShown() === null && st.personalDb().logs.some(l => l.practice) && { team: window.vdexTeam.team.db.logs.some(l => l.practice) || window.vdexTeam.team.db.bookings.some(b => b.practice) }; }), 10000);
  ok('the courses ask first, and the practice log is made in the person’s own Vdex, none in the team', !!practice && practice.team === false, practice);
  await m.page.evaluate(async () => { const st = await import('./js/store.js'); const l = st.personalDb().logs.find(x => x.practice); if (l) st.remove('logs', l.id); });
  await showSpace(m, 'team');

  // the pages start again on a switch: no booking, venue or log of the other Vdex is left open
  await openBooking(m);
  await m.page.evaluate(async () => { (await import('./js/pages/venues.js')).openVenue('v1'); await new Promise(r => setTimeout(r, 200)); (await import('./js/pages/tcnotes.js')).openLog('t1'); await new Promise(r => setTimeout(r, 300)); await window.logiGo('bookings'); });
  await showSpace(m, 'personal'); await sleep(300);
  let r = await m.page.evaluate(async () => { await window.logiGo('bookings'); await new Promise(x => setTimeout(x, 300)); const bk = !!document.querySelector('.bk-month'); await window.logiGo('venues'); await new Promise(x => setTimeout(x, 300)); const ve = document.getElementById('page').innerText; await window.logiGo('tcnotes'); await new Promise(x => setTimeout(x, 300)); return { bk, ve: /PERSONAL-ONLY Barn/.test(ve) && !/TEAM-ONLY/.test(ve), tc: document.getElementById('page').innerText }; });
  ok('switching to the person’s own Vdex opens Bookings, Venues and TC Notes at their start, nothing of the team left open', r.bk && r.ve && /PERSONAL-ONLY log/.test(r.tc) && !/TEAM-ONLY/.test(r.tc), r);
  await showSpace(m, 'team');
  // …and back: what was open in the team before is not opened again, even with no page visited in between
  await m.page.evaluate(async () => { (await import('./js/pages/venues.js')).openVenue('v1'); await new Promise(r => setTimeout(r, 200)); (await import('./js/pages/tcnotes.js')).openLog('t1'); await new Promise(r => setTimeout(r, 300)); await window.logiGo('settings'); });
  await showSpace(m, 'personal'); await sleep(300); await showSpace(m, 'team'); await sleep(300);
  r = await m.page.evaluate(async () => { await window.logiGo('venues'); await new Promise(x => setTimeout(x, 300)); const ve = document.getElementById('page').innerText; await window.logiGo('tcnotes'); await new Promise(x => setTimeout(x, 300)); return { ve, tc: document.getElementById('page').innerText }; });
  ok('…and back in the team Venues and TC Notes start at their lists, not at what was open before the switch', !/No haze/.test(r.ve) && /TEAM-ONLY Hall/.test(r.ve) && /\+ New log/.test(r.tc), { ve: r.ve.slice(0, 300), tc: r.tc.slice(0, 300) });

  // the lists of bookings hand each row to the shell (logiHook 'booking-row'), for its unread count
  r = await m.page.evaluate(async () => { const was = window.logiHook, seen = []; window.logiHook = (w, el, b) => { seen.push(w + ':' + (b && b.id) + ':' + !!(el && el.classList.contains('card'))); return was(w, el, b); }; await window.logiGo('bookings'); const bk = await import('./js/pages/bookings.js'); bk.showMonth(); await new Promise(x => setTimeout(x, 300)); window.logiHook = was; return seen; });
  ok('each booking’s row in the lists is handed to the shell (logiHook “booking-row”), its card with it', r.includes('booking-row:b1:true'), r);
  // the reminder about equipment due a service is about the person's own equipment, whichever Vdex shows
  await admin.page.evaluate(async () => (await import('./js/store.js')).upsert('gear', { id: 'g9', name: 'TEAM-ONLY old lamp', category: 'Lighting', qty: 1, purchased: '2020-01-01', serviceEvery: 6 })); await settle(admin.page);
  await tryFor(async () => { await pull(m); return m.page.evaluate(() => window.vdexTeam.team.db.gear.some(g => g.id === 'g9')); }, 15000);
  const nudge = () => m.page.evaluate(async () => { localStorage.removeItem('logi-service-nudge'); document.querySelectorAll('.toast').forEach(t => t.remove()); (await import('./js/pages/gear.js')).serviceNudge(); await new Promise(x => setTimeout(x, 3200)); return [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'); });
  r = await nudge();
  ok('the service reminder says nothing of the team’s equipment', !/overdue for service/.test(r), r);
  await m.page.evaluate(async () => { const st = await import('./js/store.js'); st.updatePersonal(d => { d.gear.push({ id: 'pg9', name: 'PERSONAL-ONLY old tripod', category: 'Support', qty: 1, purchased: '2020-01-01', serviceEvery: 6, updatedAt: Date.now() }); }); });
  r = await nudge();
  ok('…and speaks of the person’s own, even while the team shows', /1 item is overdue for service/.test(r) && (await shown(m)) !== null, r);
  await m.page.evaluate(async () => { const st = await import('./js/store.js'); st.updatePersonal(d => { d.gear = d.gear.filter(g => g.id !== 'pg9'); d.deleted = { ...d.deleted, pg9: Date.now() }; }); });

  // the filters of Crew and Equipment start again on a switch too: one the other Vdex also offers would hide its records
  await admin.page.evaluate(async () => (await import('./js/store.js')).upsert('crew', { id: 'c2', name: 'TEAM-ONLY Sol', role: 'Sound recordist' })); await settle(admin.page);
  await tryFor(async () => { await pull(m); return m.page.evaluate(() => window.vdexTeam.team.db.crew.some(c => c.id === 'c2')); }, 15000);
  await m.page.evaluate(async () => { const st = await import('./js/store.js'); st.updatePersonal(d => { d.crew.push({ id: 'pc2', name: 'PERSONAL-ONLY Cara', role: 'Camera operator', updatedAt: Date.now() }); d.gear.push({ id: 'pg2', name: 'PERSONAL-ONLY body', category: 'Camera', qty: 1, updatedAt: Date.now() }); }); });
  const pressed = () => m.page.evaluate(() => [...document.querySelectorAll('#page .chips button[aria-pressed="true"]')].map(b => b.textContent).join());
  await go(m, 'crew'); await m.page.locator('#page .chips button', { hasText: /Camera/ }).first().click(); await sleep(200);
  const crewOn = await pressed();
  await go(m, 'gear'); await m.page.locator('#page .chips button', { hasText: /^Camera$/ }).first().click(); await sleep(200);
  const filtered = /Camera/.test(crewOn) && /Camera/.test(await pressed());
  await showSpace(m, 'personal');
  r = { filtered, crew: await go(m, 'crew'), gear: await go(m, 'gear') };
  ok('switching starts the filters of Crew and Equipment again: the person’s own records are all there', filtered && /PERSONAL-ONLY Pat/.test(r.crew) && /PERSONAL-ONLY Cara/.test(r.crew) && /PERSONAL-ONLY Lens/.test(r.gear) && /PERSONAL-ONLY body/.test(r.gear), { filtered, crew: r.crew.slice(0, 400), gear: r.gear.slice(0, 400) });
  await m.page.evaluate(async () => { const st = await import('./js/store.js'); st.updatePersonal(d => { d.crew = d.crew.filter(c => c.id !== 'pc2'); d.gear = d.gear.filter(g => g.id !== 'pg2'); d.deleted = { ...d.deleted, pc2: Date.now(), pg2: Date.now() }; }); });
  await showSpace(m, 'team');
  // a call sheet being edited and the prompter close on any switch, also one the shell did not make (js/org/space.js):
  // the call sheet saves its draft as its page goes, and the prompter closes once its log is not there
  await m.page.evaluate(async () => { const st = await import('./js/store.js'), dx = await import('./js/docx.js'); st.upsert('logs', { id: 't2', title: 'TEAM-ONLY script', created: '2027-01-01', rate: '25', mode: 'free', notes: [], script: dx.buildScript('Lines', dx.textToLines('First line.\nSecond line.')) }); });
  await openBooking(m); await m.page.evaluate(async () => (await import('./js/pages/bookings.js')).openBooking('b1', { view: 'callsheet' }));
  await m.page.locator('#page button', { hasText: 'Edit sheet' }).click(); await sleep(200);
  await m.page.evaluate(() => import('./js/prompter.js').then(p => p.openPrompter('t2'))); await sleep(500);
  const was = await m.page.evaluate(async () => ({ editing: (await import('./js/callsheet.js')).isEditing('b1'), prompter: (await import('./js/prompter.js')).prompterOpen() }));
  await m.page.evaluate(() => import('./js/org/space.js').then(x => x.show(false))); await sleep(500);
  r = await m.page.evaluate(async () => ({ editing: (await import('./js/callsheet.js')).isEditing(), prompter: (await import('./js/prompter.js')).prompterOpen(), on: !!document.querySelector('.prompter') }));
  ok('a switch the shell did not make still ends the call sheet’s edit and closes the prompter', was.editing && was.prompter && !r.editing && !r.prompter && !r.on, { was, r });
  await showSpace(m, 'team');
  await m.page.evaluate(async () => (await import('./js/store.js')).remove('logs', 't2')); await settle(m.page);

  // the room a team has: an equipment import asks the team's quota, not this browser's storage
  r = await m.page.evaluate(async () => { const gi = await import('./js/gear-import.js'), t = window.vdexTeam.team, was = t.usage; const a = gi.roomFor(() => {}); t.usage = () => ({ text: 10, quota: { text: 5 } }); const b = gi.roomFor(() => {}); t.usage = was; return { a, b }; });
  ok('in a team an import asks the team’s text quota: room while under it, none over it', r.a === true && r.b === false, r);
  // …and Import on the Equipment page says so in the team's words, before a list is chosen (not "this device")
  await go(m, 'gear');
  r = await m.page.evaluate(async () => { const t = window.vdexTeam.team, was = t.usage; t.usage = () => ({ text: 10, quota: { text: 5 } }); document.querySelectorAll('.toast').forEach(x => x.remove()); try { document.querySelector('#page .more-btn').click(); await new Promise(x => setTimeout(x, 150)); document.querySelector('.more-menu [data-fk="gear-import"]').click(); await new Promise(x => setTimeout(x, 800)); return { toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join('|'), sheet: [...document.querySelectorAll('.sheet')].map(s => s.getAttribute('aria-label')).join() }; } finally { t.usage = was; } });
  ok('…Import over the team’s quota says the team’s storage is full, and opens nothing that would speak of this device', /team’s storage is full/.test(r.toast) && !/Import equipment/.test(r.sheet), r);
  await closeAll(m.page);
  // …a kit list another app hands to Vdex (Kit list for Equipment) says the same
  r = await m.page.evaluate(async () => {
    const t = window.vdexTeam.team, was = t.usage; t.usage = () => ({ text: 10, quota: { text: 5 } }); document.querySelectorAll('.toast').forEach(x => x.remove());
    try {
      await (await import('./js/share-in.js')).arrived(new File(['name,serial\nTEAM-ONLY shared cam,SC1\n'], 'kit.csv', { type: 'text/csv' }));
      const b = [...document.querySelectorAll('.sheet button')].find(x => /Kit list for Equipment/.test(x.textContent)); if (b) b.click();
      await new Promise(x => setTimeout(x, 1200));
      return { button: !!b, toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join('|'), sheet: [...document.querySelectorAll('.sheet')].map(x => x.getAttribute('aria-label')).join() };
    } finally { t.usage = was; }
  });
  ok('…a kit list handed over by another app (Kit list for Equipment) says the team’s storage is full, in the same words, and opens no import', r.button && r.toast === 'Your team’s storage is full, so nothing can be imported until room is made: ask your admin.' && !/Import equipment/.test(r.sheet), r);
  await closeAll(m.page);
  // …and a team's storage that fills while the import is open: Add says so in the team's words
  await m.page.evaluate(async () => { await (await import('./js/gear-import-ui.js')).openGearImport(); });
  await m.page.waitForSelector('#gi-paste');
  await m.page.fill('#gi-paste', 'TEAM-ONLY pasted cam\nTEAM-ONLY pasted light');
  await m.page.click('.gi-use'); await m.page.waitForSelector('.gi-go');
  r = await m.page.evaluate(async () => { const t = window.vdexTeam.team, was = t.usage; t.usage = () => ({ text: 10, quota: { text: 5 } }); try { document.querySelector('.gi-go').click(); await new Promise(x => setTimeout(x, 400)); const f = [...document.querySelectorAll('.sheet .warn[role=alert]')].find(x => !x.hidden); return { full: f ? f.textContent : '', added: window.vdexTeam.team.db.gear.some(g => /TEAM-ONLY pasted/.test(g.name)) }; } finally { t.usage = was; } });
  ok('…a team’s storage full when Add is pressed: the import says the team’s storage is full and whom to ask, not the space on this device; nothing is added', r.full === 'Your team’s storage is full, so nothing was added. Ask your admin to make room.' && !r.added, r);
  await closeAll(m.page);

  // the workflow's "Hours logged" line has no arrow on a team's booking: hours are the person's own (§5.3), and nothing
  // of a team booking goes into the person's own copy through them
  await openBooking(m);
  r = await m.page.evaluate(async () => {
    const st = await import('./js/store.js'), arrow = document.querySelector('.bk-detail button[aria-label="Open: Hours logged"]');
    if (arrow) { arrow.click(); await new Promise(x => setTimeout(x, 400)); [...document.querySelectorAll('.sheet button')].find(x => /\+ Add hours/.test(x.textContent))?.click(); await new Promise(x => setTimeout(x, 400)); [...document.querySelectorAll('.sheet')].pop()?.querySelector('button[type=submit]')?.click(); await new Promise(x => setTimeout(x, 400)); }
    const ids = st.db.bookings.map(b => b.id);
    return { arrow: !!arrow, named: st.personalDb().shifts.filter(s => ids.includes(s.bookingId)).length, disk: ids.filter(id => (localStorage.getItem('logi-db-v1') || '').includes('"' + id + '"')) };
  });
  ok('a team booking’s workflow has no arrow to Hours logged, and the person’s own hours name no team booking', !r.arrow && !r.named && !r.disk.length, r);
  await closeAll(m.page);

  // the log open in a team is kept in memory only: its id is never written in plain storage, and the person's own last
  // log stays the one TC Notes remembers
  await showSpace(m, 'personal');
  await m.page.evaluate(async () => { await (await import('./js/pages/tcnotes.js')).openLog('pl1'); });
  const ownLog = await m.page.evaluate(() => localStorage.getItem('logi-tclog'));
  await showSpace(m, 'team');
  r = await m.page.evaluate(async () => {
    const tc = await import('./js/pages/tcnotes.js'), st = await import('./js/store.js'), wait = ms => new Promise(x => setTimeout(x, ms)), btn = t => [...document.querySelectorAll('#page button')].find(b => b.textContent.includes(t));
    await tc.openLog('t1'); await wait(200);
    btn(' Logs')?.click(); await wait(250);
    btn('TEAM-ONLY log')?.click(); await wait(250);
    btn(' Logs')?.click(); await wait(250);
    btn('+ New log')?.click(); await wait(300);
    const f = [...document.querySelectorAll('.sheet')].pop(); f.querySelector('input').value = 'TEAM-ONLY new log'; f.querySelector('input').dispatchEvent(new Event('input', { bubbles: true })); f.querySelector('button[type=submit]').click(); await wait(400);
    const made = st.db.logs.find(l => l.title === 'TEAM-ONLY new log'), ids = st.db.logs.map(l => l.id);
    const r = { made: !!made, opened: document.getElementById('page').innerText.includes('TEAM-ONLY new log'), plain: Object.entries(localStorage).filter(([, v]) => ids.includes(v) || ids.some(id => String(v).includes('"' + id + '"'))).map(([k]) => k), tclog: localStorage.getItem('logi-tclog') };
    if (made) st.remove('logs', made.id);
    return r;
  });
  ok('in a team the open log’s id is kept in no plain storage, and the person’s own last log is still the one remembered', !!ownLog && r.made && r.opened && !r.plain.length && r.tclog === ownLog, { ownLog, ...r });
  await settle(m.page);

  // an import's Undo belongs to the Vdex it went into: in the other one it says so and stays, and back there it works
  r = await m.page.evaluate(async () => { const M = await import('./js/gear-import.js'), UI = await import('./js/gear-import-ui.js'), st = await import('./js/store.js'); const done = M.applyGearImport(M.planGearImport([{ name: 'TEAM-ONLY imported cam', serial: 'TI1' }])); UI.offerUndo(done, 'list.csv'); return { added: done.added, team: st.db.gear.some(g => g.name === 'TEAM-ONLY imported cam') }; });
  const barThere = () => m.page.evaluate(() => !!document.querySelector('.undo-bar'));
  const bar0 = await barThere();
  await showSpace(m, 'personal'); await sleep(300);
  // Import… in each Vdex: its "Undo that import" line, and what pressing it does
  const undoLine = () => m.page.evaluate(async () => {
    document.querySelectorAll('.toast').forEach(x => x.remove());
    await (await import('./js/gear-import-ui.js')).openGearImport();
    const l = document.querySelector('.sheet .gi-last'), b = l && l.querySelector('button'); if (b) b.click();
    await new Promise(x => setTimeout(x, 400));
    const st = await import('./js/store.js'), out = { line: !!l, toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join('|'), team: window.vdexTeam.team.db.gear.some(g => g.name === 'TEAM-ONLY imported cam'), shown: st.spaceShown() };
    document.querySelectorAll('.sheet').forEach(x => { const c = x.querySelector('.sheet-tools button:last-child'); if (c) c.click(); });
    return out;
  });
  const away = { bar: await barThere(), ...(await undoLine()) };
  await showSpace(m, 'team'); await sleep(300);
  const home = { bar: await barThere(), ...(await undoLine()) };
  ok('an import’s Undo belongs to the Vdex it went into: its bar goes at a switch, the other Vdex’s Import… offers no Undo of it, and back there Import… undoes it', r.team && bar0 && !away.bar && !away.line && away.team && !home.bar && home.line && /Import undone/.test(home.toast) && !home.team, { r, bar0, away, home });
  await settle(m.page);

  // the timecode link: every message says which Vdex it is about; one about another is refused with a sentence
  await m.page.evaluate(() => import('./js/pages/tcnotes.js')); await admin.page.evaluate(() => import('./js/pages/tcnotes.js'));
  // (each hello, sent or taken in, with the Vdex showing at that moment: what a failure of the two hello cases below
  // reports, since each failed once under load with the link still up and no sentence, and did not come back in loops)
  const hellos = d => d.page.evaluate(async () => {
    if (window.__hellos) return; window.__hellos = [];
    // (window.__loseHello = n: the next n hellos are lost on the way in, as a browser loses a channel's first message
    // when it comes before this end's own channel has opened, which a busy machine makes happen)
    const st = await import('./js/store.js'), note = (dir, s) => { try { const x = JSON.parse(s); if (x.t !== 'hello') return false; const lose = dir === 'in' && window.__loseHello > 0; if (lose) window.__loseHello--; window.__hellos.push(dir + ' ' + x.sp + ', showing ' + st.spaceShown() + (lose ? ' (lost)' : '')); return lose; } catch (e) { return false; } };
    const s0 = RTCDataChannel.prototype.send, a0 = RTCDataChannel.prototype.addEventListener;
    RTCDataChannel.prototype.send = function (s) { note('out', s); return s0.call(this, s); };
    RTCDataChannel.prototype.addEventListener = function (type, fn, o) { if (type === 'message') { const f = fn; fn = e => (note('in', e.data) ? undefined : f(e)); } return a0.call(this, type, fn, o); };
  });
  const heardSaid = d => d.page.evaluate(() => window.__hellos || []);
  await hellos(m); await hellos(admin);
  await showSpace(admin, 'personal');
  const offer = await admin.page.evaluate(() => import('./js/link.js').then(l => l.createOffer()));
  const answer = await m.page.evaluate(code => import('./js/link.js').then(l => l.acceptOffer(code)), offer);
  await admin.page.evaluate(code => import('./js/link.js').then(l => l.acceptAnswer(code)), answer);
  const linked = await tryFor(() => Promise.all([admin, m].map(d => d.page.evaluate(() => import('./js/link.js').then(l => l.link.status === 'connected')))).then(x => x.every(Boolean)), 15000);
  ok('(two devices linked for the timecode notes)', !!linked);
  if (linked) {
    const send = (d, id) => d.page.evaluate(i => import('./js/link.js').then(l => l.send({ t: 'log', log: { id: i, title: 'LINKED ' + i, created: '2027-01-01', rate: '25', mode: 'free', notes: [], updatedAt: Date.now() } })), id);
    await send(admin, 'lk1'); await sleep(800);
    r = await m.page.evaluate(async () => { const st = await import('./js/store.js'), l = await import('./js/link.js'); return { team: st.db.logs.some(x => x.id === 'lk1'), mine: st.personalDb().logs.some(x => x.id === 'lk1'), error: l.link.error, toast: [...document.querySelectorAll('.toast')].map(x => x.textContent).join('|') }; });
    ok('a log from a device showing another Vdex is refused: kept in neither of the member’s, with a sentence', !r.team && !r.mine && /showing another Vdex than this one/.test(r.error) && /showing another Vdex than this one/.test(r.toast), r);
    const told = await admin.page.evaluate(() => import('./js/link.js').then(l => l.link.error));
    ok('…and the device in the other Vdex is told the same from the member’s hello, though the member sent it nothing', /showing another Vdex than this one/.test(told), { told, admin: await heardSaid(admin), m: await heardSaid(m) });
    // (as when the browser's list of fetched files is full, and the shell cannot tell link.js was ever loaded)
    await admin.page.evaluate(() => performance.clearResourceTimings());
    // (which Vdex showed when the link was closed: the shell closes it before the switch, §5.6)
    await admin.page.evaluate(async () => { const st = await import('./js/store.js'), c0 = RTCPeerConnection.prototype.close; RTCPeerConnection.prototype.close = function () { if (!('__closedIn' in window)) window.__closedIn = st.spaceShown(); return c0.call(this); }; });
    await showSpace(admin, 'team'); await sleep(500);
    r = await admin.page.evaluate(() => import('./js/link.js').then(l => ({ status: l.link.status, closedIn: window.__closedIn })));
    ok('…a switch closes the link, before the switch (also when the browser’s list of fetched files is full)', r.status === 'idle' && r.closedIn === null, r);
  }
  // with both in the same Vdex the link carries a log, and says which
  await m.page.evaluate(() => import('./js/link.js').then(l => l.unlink(true)));
  const o2 = await admin.page.evaluate(() => import('./js/link.js').then(l => l.createOffer()));
  const a2 = await m.page.evaluate(code => import('./js/link.js').then(l => l.acceptOffer(code)), o2);
  await admin.page.evaluate(code => import('./js/link.js').then(l => l.acceptAnswer(code)), a2);
  if (await tryFor(() => m.page.evaluate(() => import('./js/link.js').then(l => l.link.status === 'connected')), 15000)) {
    const tid = await admin.page.evaluate(() => window.vdexTeam.id);
    const [m3] = await Promise.all([
      m.page.evaluate(() => new Promise(res => { import('./js/link.js').then(l => { const off = l.onMessage(x => { if (x.t === 'probe4') { off(); res(x); } }); setTimeout(() => res(null), 10000); }); })),
      (async () => { await sleep(300); await tryFor(() => admin.page.evaluate(() => import('./js/link.js').then(l => l.send({ t: 'probe4' }))), 9000); })(),
    ]);
    ok('in the same Vdex the link hands its messages on, each marked with the team it is about', !!m3 && m3.sp === tid, m3);
    await m.page.evaluate(() => import('./js/link.js').then(l => l.unlink(true))); await admin.page.evaluate(() => import('./js/link.js').then(l => l.unlink(true)));
  } else ok('(the second link)', false);
  // a linked device that does not say which Vdex it shows (an older Vdex, which would take a team's log into its own) is
  // sent nothing of the team: the link ends, with a sentence
  const olderInit = () => {
    window.__raw = [];
    const send0 = RTCDataChannel.prototype.send, add0 = RTCDataChannel.prototype.addEventListener;
    // (window.__noSp: no message names a Vdex, as from a Vdex older than the link's Vdex check; otherwise only the hello)
    RTCDataChannel.prototype.send = function (s) { try { const x = JSON.parse(s); if (x.t === 'hello' || window.__noSp) { delete x.sp; s = JSON.stringify(x); } } catch (e) { /* as it is */ } return send0.call(this, s); };
    RTCDataChannel.prototype.addEventListener = function (type, fn, o) { if (type === 'message') { const f = fn; fn = e => { try { const x = JSON.parse(e.data); window.__raw.push(x.t === 'c' ? 'chunk' : x.t); } catch (er) { /* not ours */ } return f(e); }; } return add0.call(this, type, fn, o); };
  };
  const older = await newDevice(browser, { init: olderInit });
  await m.page.evaluate(async () => { document.querySelectorAll('.toast').forEach(x => x.remove()); await (await import('./js/pages/tcnotes.js')).openLog('t1'); });
  const o3 = await m.page.evaluate(() => import('./js/link.js').then(l => l.createOffer()));
  const a3 = await older.page.evaluate(code => import('./js/link.js').then(l => l.acceptOffer(code)), o3);
  await m.page.evaluate(code => import('./js/link.js').then(l => l.acceptAnswer(code)), a3);
  // (the member may end the link before its own hello has gone out: it heard the older Vdex's first, and the older
  // Vdex then hears nothing at all. That the link was made shows in the sentence, which only a hello brings.)
  const heard = await tryFor(async () => (await older.page.evaluate(() => window.__raw.includes('hello'))) || (await m.page.evaluate(() => import('./js/link.js').then(l => l.link.status === 'idle'))), 15000);
  await sleep(2500);
  r = { heard, got: await older.page.evaluate(() => window.__raw), m: await m.page.evaluate(() => import('./js/link.js').then(l => ({ status: l.link.status, error: l.link.error }))), hellos: await heardSaid(m), toast: await m.page.evaluate(() => [...document.querySelectorAll('.toast')].map(x => x.textContent).join('|')) };
  ok('a linked device that does not say which Vdex it shows (an older Vdex) gets no log, script or prompter message of the team; the link ends, saying why', !r.got.some(t => ['log', 'script', 'script?', 'chunk'].includes(t) || /^pr-/.test(t)) && r.m.status === 'idle' && /older Vdex/.test(r.m.error) && /older Vdex/.test(r.toast), r);
  await m.page.evaluate(() => import('./js/link.js').then(l => l.unlink(true)));
  await older.ctx.close();
  // the same, when the member's browser loses the older Vdex's hello (it came before the member's own channel had opened,
  // as on a busy machine): a hello that asks is answered; and from a Vdex older than the check, whose hellos are all
  // lost, the first message that names no Vdex ends the link as its hello would have
  // (there the browser itself may lose the first hello before the case does: every hello is lost either way)
  for (const [lose, noSp, name] of [[1, false, 'the member’s browser loses the older Vdex’s first hello: the member’s hello asks for another'], [99, true, 'every hello of a Vdex that names no Vdex in any message is lost: its first other message']]) {
    const older2 = await newDevice(browser, { init: olderInit });
    if (noSp) await older2.page.evaluate(() => { window.__noSp = true; });
    await m.page.evaluate(n => { window.__loseHello = n; }, lose);
    const o4 = await m.page.evaluate(() => import('./js/link.js').then(l => l.createOffer()));
    const a4 = await older2.page.evaluate(code => import('./js/link.js').then(l => l.acceptOffer(code)), o4);
    await m.page.evaluate(code => import('./js/link.js').then(l => l.acceptAnswer(code)), a4);
    const heard2 = await tryFor(async () => (await older2.page.evaluate(() => window.__raw.includes('hello'))) || (await m.page.evaluate(() => import('./js/link.js').then(l => l.link.status === 'idle'))), 15000);
    await sleep(2500);
    r = { heard: heard2, got: await older2.page.evaluate(() => window.__raw), m: await m.page.evaluate(() => import('./js/link.js').then(l => ({ status: l.link.status, error: l.link.error }))), lost: await m.page.evaluate(() => window.__loseHello), hellos: (await heardSaid(m)).slice(-4) };
    ok('…also when ' + name + ': no log, script or prompter message of the team, and the link ends, saying why', (noSp || r.lost < lose) && !r.got.some(t => ['log', 'script', 'script?', 'chunk'].includes(t) || /^pr-/.test(t)) && r.m.status === 'idle' && /older Vdex/.test(r.m.error), r);
    await m.page.evaluate(() => { window.__loseHello = 0; return import('./js/link.js').then(l => l.unlink(true)); });
    await older2.ctx.close();
  }
  for (const d of [admin, m]) ok('no script error, walkthroughs and the link (' + d.email + ')', real(d).length === 0, real(d));
}

/* ======================================= d: Add from a link ======================================= */
async function linkGroup(browser, org, admin, m) {
  // a team's join link pasted under Add from a link goes where the same link on the address goes, and is kept nowhere
  const made = await invite(admin, 'gus@example.com', { link: true, mail: false });
  const secret = made.link.slice(made.link.indexOf('#team=') + 6);
  const g = await newDevice(browser, { init: () => { window.__h0 = history.length; } });
  await g.page.evaluate(async () => { await window.logiGo('bookings'); (await import('./js/share-add.js')).openAddFromLink(); });
  await sheetIs(g.page, 'Add from a link');
  await g.page.fill('.sheet textarea.share-link', made.link);
  await tap(g.page, 'Show what it holds');
  if (!(await came(g.page, 'Join a team', 20000))) return ok('a team’s join link pasted under Add from a link opens the team’s Join screen (js/org/boot.js)', false, await top(g.page));
  let s = await top(g.page);
  const r = await g.page.evaluate(sec => ({ href: location.href, n: history.length, h0: window.__h0, state: JSON.stringify(history.state), kept: JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes(sec.slice(0, 40)), box: [...document.querySelectorAll('textarea.share-link')].map(x => x.value).join('') }), secret);
  ok('a team’s join link pasted under Add from a link opens the team’s Join screen (js/org/boot.js)', /Type the email address this link was sent to\./.test(s.text), s);
  ok('…its secret is in neither the address, the history, localStorage nor sessionStorage, and the box is emptied', !/team=/.test(r.href) && r.n === r.h0 && r.state === 'null' && !r.kept && !r.box.includes(secret.slice(0, 20)), r);
  await signIn(org, g, 'gus@example.com');
  await g.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await noSheet(g.page);
  ok('…and with it the device joins the team', !!(await g.page.evaluate(() => window.vdexTeam && window.vdexTeam.id)));
  const gone = await g.page.evaluate(sec => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), location.href]).includes(sec.slice(0, 40)), secret);
  ok('…and after joining the secret is still kept nowhere a page can read', !gone);
  await g.ctx.close();

  // a booking, card or list someone shared goes to the person's own Vdex: a member in the team is told, and switched first
  const link = await m.page.evaluate(() => import('./js/share-out.js').then(x => x.contactLink({ name: 'Linda Link', title: 'Sound recordist', phone: '', email: 'linda@example.com' })));
  await showSpace(m, 'team');
  await m.page.evaluate(() => import('./js/share-add.js').then(x => x.openAddFromLink()));
  await sheetIs(m.page, 'Add from a link');
  await m.page.fill('.sheet textarea.share-link', link); await tap(m.page, 'Show what it holds');
  if (!(await came(m.page, 'This goes to your own Vdex', 15000))) return ok('a shared card added while the team shows: a sheet says it goes to the person’s own Vdex, never the team’s', false, await top(m.page));
  s = await top(m.page);
  ok('a shared card added while the team shows: a sheet says it goes to the person’s own Vdex, never the team’s', /added to your own Vdex, never to your team’s/.test(s.text) && s.buttons.join() === 'Show My Vdex,Cancel', s);
  await tap(m.page, 'Show My Vdex');
  const prev = await tryFor(async () => { const t = await top(m.page); return t && t.name !== 'This goes to your own Vdex' && t; }, 15000);
  ok('…Show My Vdex switches first, then shows what the link holds', (await shown(m)) === null && !!prev && /Linda Link/.test(prev.text), prev);
  await closeAll(m.page);
  await showSpace(m, 'team');
  ok('no script error, Add from a link (' + m.email + ')', real(m).length === 0, real(m));
}

/* ======================================= e: the licence's bar ======================================= */
const bridge = start => `(() => {
  const L = window.__lic = { state: ${JSON.stringify(start)}, listeners: [] };
  window.vdexDesktop = { platform: 'linux', org: true, updateState: async () => ({ status: 'current' }), checkForUpdates: async () => ({ status: 'current' }), onStatus: () => () => {},
    licence: { state: async () => L.state, enter: async () => ({}), recheck: async () => L.state, release: async () => L.state, code: async () => 'VDEX-AAAAA-BBBBB', buy: async () => true, onChange: cb => { L.listeners.push(cb); return () => {}; } } };
  window.__licPush = s => { L.state = s; L.listeners.forEach(f => f(s)); };
})();`;
async function barGroup(browser, org, admin) {
  const lic = await memberDevice(browser, org, admin, 'lou@example.com', { pages: ['bookings'], init: bridge({ enabled: true, mode: 'trial', canEdit: true, trialLeft: 3, trialEnds: '2027-01-01', seats: 3 }) });
  const bar = () => lic.page.evaluate(() => { const b = document.querySelector('.licence-bar'); return b ? { text: b.innerText, buttons: [...b.querySelectorAll('button')].map(x => x.innerText.trim() || x.getAttribute('aria-label')) } : null; });
  await lic.page.evaluate(() => import('./js/licence.js').then(l => l.initLicence && l.initLicence())); await sleep(600);
  ok('while a team shows, the personal licence’s bar is not drawn when the person’s own Vdex is fine (a trial’s last week)', (await shown(lic)) !== null && (await bar()) === null, await bar());
  await showSpace(lic, 'personal'); await sleep(400);
  let b = await bar();
  ok('(in the person’s own Vdex the same trial shows its bar)', !!b && /Free trial/.test(b.text), b);
  await showSpace(lic, 'team');
  await lic.page.evaluate(() => window.__licPush({ enabled: true, mode: 'ended', canEdit: false, trialLeft: 0, seats: 3 })); await sleep(500);
  b = await bar();
  ok('when the person’s own Vdex is read-only, the bar says so and that the team is not affected, with no price and no Buy', !!b && /Your own Vdex is read-only\. Your team is not affected\./.test(b.text) && !b.buttons.some(x => /Buy|USD|\$/.test(x)) && b.buttons.includes('Details'), b);
  await lic.page.locator('.licence-bar button', { hasText: 'Details' }).click(); await sheetIs(lic.page, 'Licence');
  const s = await top(lic.page);
  ok('…its Details say the same, with no Buy and no price', /Your team is not affected/.test(s.text) && !s.buttons.some(x => /Buy|Sign in|Enter code/.test(x)) && !/USD/.test(s.text), s);
  await closeAll(lic.page);
  const w = await lic.page.evaluate(async () => { const st = await import('./js/store.js'); st.upsert('bookings', { id: 'lb1', title: 'TEAM-ONLY while read-only', date: '2027-02-02', status: 'Enquiry', crew: [], gear: [], kits: [] }); await new Promise(r => setTimeout(r, 300)); return st.db.bookings.some(x => x.id === 'lb1'); });
  ok('…and the team’s pages still save', w === true);
  await showSpace(lic, 'personal'); await sleep(400);
  b = await bar();
  ok('in the person’s own Vdex the bar is as it was, with its own next step', !!b && /read-only/.test(b.text) && !/Your team/.test(b.text), b);
  ok('no script error, the licence’s bar (' + lic.email + ')', real(lic).length === 0, real(lic));
  await lic.ctx.close();
}

/* ======================================= f: the start-up budget ======================================= */
// This track's start-up files, as they were before it (b22ad2c's sizes carried on through the merged tracks): its share
// of the growth is 6,000 bytes (BUDGET.growth.U3 in js/org/proto.js). A Vdex release that grows one of them for its own
// sense (not the organisation's) raises that file's number here, as spec 133's WAS: + 498 bookings.js for Vdex 1.7.10
// (outside calendars: the clash note, the form's clash line and the redraw when a calendar is read anew); + 91 gear.js
// for B3a (gear check-out: the one line that calls window.logiHook('gear') after a draw, which a team's shell answers); + 177
// bookings.js for B3b (the editor's Save asks a team's shell first, for double-bookings: not this track's share); + 38 bookings.js and
// + 149 gear.js for B3b's maintenance log (the shell's 'gear-log', 'gear-card', 'gear-page' and 'gear-line'); + 16
// bookings.js for a fix of B3b's (Change it reopens the editor on the booking as saved, with what was typed); + 72 gear.js
// for another (serviceState: a team's retired item is due for no service); + 1747 bookings.js, + 2873 callsheet.js and + 95
// workflow.js for Vdex 1.7.12 (colour palettes); + 216 bookings.js and + 208 callsheet.js for its fix (a palettes file that
// failed is asked for again under another address); + 84 bookings.js for B4a (the booking editor asks a team's shell for its
// In project field: one call, window.logiHook('booking-fields'), which only a team's shell answers); + 100 workflow.js for B4c (a person hired onto a team booking with no
// rate typed asks a team's shell for their role's rate on the team's rate card: one call, window.logiHook('hire-rate')); + 167 gear.js
// for an owner's decision (equipment values are Money's: the Equipment page hides the value field and totals in a team
// for a member without Money, one call, window.logiHook('gear-money'), which only a team's shell answers); + 5 bookings.js and + 7 venues.js for Vdex 1.7.14 (the Equipment page and a venue
// reached by name, now that the drum is in alphabetical order); + 99 callsheet.js for B5b (in a team, the call sheet shows
// each shoot day's chat: one call, window.logiHook('callsheet-days'), which only a team's shell answers).
// + 310 bookings.js and + 189 workflow.js for Vdex 1.8.0 (Contacts: js/contacts.js fetched as the Bookings page draws, which fills in the
// booking's form and page, its client, stakeholders, crew teams and the crew-only Crew list; a template's Usual crew lists crew, not clients).
// + 31 bookings.js for a fix where 1.8.0 met B3b (the editor's Save takes the Contacts step, the company or client the Client box
// offered, only once the booking is saved: after the double-booking question, never when it is changed or given up).
// + 333 bookings.js for B6 (the booking's form saved on top of what changed elsewhere while it was open: one call,
// window.logiHook('booking-form'), which only a team's shell answers).
// + 828 gear.js for Vdex 1.8.2 (a long Equipment list stays where it is when something changes).
// + 518 bookings.js, + 252 gear.js and + 14 venues.js for Vdex's own icons (js/icons.js) in place of emoji; + 52 gear.js for the
// favourites (its addNew, for js/favs.js).
// + 157 callsheet.js and + 471 workflow.js for Vdex's own icons in place of symbols (as in spec 50).
const BASE = { 'js/pages/bookings.js': 40244, 'js/pages/gear.js': 22021, 'js/pages/venues.js': 9765, 'js/callsheet.js': 41317, 'js/workflow.js': 48530 };
async function budgetGroup() {
  const { BUDGET } = await import(path.join(ROOT, 'js/org/proto.js'));
  const grown = Object.entries(BASE).reduce((s, [f, n]) => s + fs.statSync(path.join(ROOT, f)).size - n, 0);
  ok(`this track's start-up files grew by ${grown} bytes, within its share of ${BUDGET.growth.U3}`, grown <= BUDGET.growth.U3, grown);
  const lazy = ['js/pages/crew.js', 'js/pages/insurance.js', 'js/pages/tcnotes.js', 'js/pages/settings.js', 'js/price-list.js', 'js/gear-import.js', 'js/prompter.js', 'js/share-add.js', 'js/link.js', 'js/tutorials.js', 'js/licence.js'];
  const statics = lazy.filter(f => /(?:from|import)\s+['"]\.\.?\/org\//.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  ok('none of this track’s files imports a module under js/org/ by name: only by import(), when it is used', statics.length === 0, statics);
}

(async () => {
  const browser = await chromium.launch();
  const org = await startOrg({ root: ROOT, publish: true, vars: VARS, limits: LIMITS });
  try {
    if (want('f')) await budgetGroup();
    if (want('a') || want('b') || want('c') || want('d') || want('e')) {
      const { admin, m } = want('a') ? await pagesGroup(browser, org) : await (async () => { const a = await adminDevice(browser, org, 'pia@example.com', 'Frame Works'); await seedTeam(a); const x = await memberDevice(browser, org, a, 'max@example.com', { pages: ['bookings'] }); await seedOwn(x); return { admin: a, m: x }; })();
      if (want('b')) await settingsGroup(browser, org, admin, m);
      if (want('c')) await stateGroup(browser, org, admin, m);
      if (want('d')) await linkGroup(browser, org, admin, m);
      if (want('e')) await barGroup(browser, org, admin);
      await admin.ctx.close(); await m.ctx.close();
    }
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  await org.stop(); await browser.close();
})();
