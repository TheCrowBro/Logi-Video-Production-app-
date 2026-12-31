// The search and Contacts (Vdex 1.8.0):
//  1. the group is called Contacts; a client is found by their company's name and by their job title; a company and a
//     crew team are found by name, and opening one shows its card in its fold on Contacts (the fold opened, the card
//     outlined and given the focus);
//  2. a client's billing address and tax number are searched only with Money;
//  3. in a team that does not show clients: no client, no company; someone who is crew and client is found as crew.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);
  await S(() => import('./js/store.js').then(s => { s.loadSample(); const ana = s.db.crew.find(p => p.name === 'Ana Ruiz'); s.upsert('crew', { ...ana, billingAddress: '12 Quayside Walk', taxNumber: 'GB777' }); s.upsert('crew', { name: 'Rae Both', kind: 'both', role: 'Director', jobTitle: 'Creative director' }); }));
  const find = (q, g = 'crew') => S(([q, g]) => import('./js/search.js').then(m => m.search(q, g).map(r => `${r.kind}:${r.title}`)), [q, g]);

  // ---------------------------------- 1 ----------------------------------
  const groups = await S(() => import('./js/search.js').then(m => m.GROUPS.find(g => g[0] === 'crew')[1]));
  ok('1. the search group is Contacts', groups === 'Contacts');
  let hits = await find('harbour');
  ok('1. a company is found by name, and a client by their company', hits.includes('company:Harbour Brewing Co.') && hits.includes('crew:Ana Ruiz'), hits.join());
  hits = await find('marketing lead');
  ok('1. a client is found by job title', hits.includes('crew:Ana Ruiz'), hits.join());
  hits = await find('brand film team');
  ok('1. a crew team is found by name', hits[0] === 'team:Brand film team', hits.join());
  hits = await find('creative director');
  ok('1. someone who is crew and client by their job title too', hits.includes('crew:Rae Both'), hits.join());
  const co = await S(() => import('./js/store.js').then(s => s.db.companies.find(c => /Northline/.test(c.name)).id));
  const opened = await S(id => import('./js/search.js').then(m => m.openRecord('company', id)), co);
  await sleep(500);
  const st = await S(id => { const el = document.querySelector(`.company-card[data-id="${id}"]`); return { el: !!el, open: !!el && !!el.closest('details').open, found: !!el && el.classList.contains('found'), focus: document.activeElement === el }; }, co);
  ok('1. opening a company shows its card on Contacts, its fold opened, outlined and focused', opened && st.el && st.open && st.found && st.focus, JSON.stringify(st));
  const tm = await S(() => import('./js/store.js').then(s => s.db.crewTeams[0].id));
  const op2 = await S(id => import('./js/search.js').then(m => m.openRecord('team', id)), tm); await sleep(500);
  const st2 = await S(id => { const el = document.querySelector(`.team-card[data-id="${id}"]`); return !!el && !!el.closest('details').open && document.activeElement === el; }, tm);
  ok('1. …and a crew team likewise', op2 && st2);

  // ---------------------------------- 2. money ----------------------------------
  hits = await find('quayside');
  ok('2. a billing address is found on one\'s own Vdex', hits.includes('crew:Ana Ruiz'), hits.join());
  const stub = can => S(c => import('./js/store.js').then(s => { const mine = s.personalDb(); s.showSpace({ id: 'stub', db: mine, can: w => !!c[w], gate: () => true, allows: () => true, changed() {} }); }), can);
  await stub({ crew: true, clients: true });
  hits = await find('quayside');
  const hits2 = await find('GB777');
  ok('2. …not without Money', hits.length === 0 && hits2.length === 0, hits.concat(hits2).join());

  // ---------------------------------- 3. clients hidden ----------------------------------
  await stub({ crew: true, money: true });
  hits = (await find('harbour')).concat(await find('ana'));
  ok('3. in a team that does not show clients: no client, no company', !hits.some(h => /Ana Ruiz|company:/.test(h)), hits.join());
  hits = await find('rae');
  const crewHit = await S(() => import('./js/search.js').then(m => m.search('creative director', 'crew').length));
  ok('3. someone who is crew and client is found as crew, not by job title', hits.includes('crew:Rae Both') && crewHit === 0, hits.join());
  await S(() => import('./js/store.js').then(s => s.showSpace(null)));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
