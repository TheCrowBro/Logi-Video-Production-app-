// Contacts and the builds before it (Vdex 1.8.0):
//  1. tools/compat-any.mjs passes: the Contacts page and js/contacts.js, fetched after the start, take from the start-up
//     modules only what 1.6.0 exported, or a newer name behind a test of its own;
//  2. …and read through the baseline's list itself: every name js/pages/crew.js, js/contacts.js and js/search.js import
//     by name from a start-up module is in it;
//  3. a page whose store.js is older (its copy has no group lists) shows no groups, and draws without an error;
//  4. a copy uploaded by an older build (its mergeDb drops the lists it does not know) and read back by a 1.8.0 device:
//     the groups stay, no deletion mark is made, and the device has more than the cloud copy, so it uploads again;
//  5. an older Crew form (its own fields only, the values spread) saving a client keeps their kind, company and billing.
const { chromium } = require('playwright');
const { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  // ---------------------------------- 1, 2 ----------------------------------
  const compat = spawnSync(process.execPath, [path.join(REPO, 'tools/compat-any.mjs')], { encoding: 'utf8', cwd: REPO });
  ok('1. tools/compat-any.mjs passes', compat.status === 0 && /no name beyond the 1\.6\.0 baseline/.test(compat.stdout), (compat.stdout + compat.stderr).slice(-300));
  const base = JSON.parse(fs.readFileSync(path.join(REPO, 'tests/fixtures/baseline-exports.json'), 'utf8')).modules;
  const beyond = [];
  for (const f of ['js/pages/crew.js', 'js/contacts.js', 'js/search.js']) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of text.matchAll(/^import\s*\{([^}]+)\}\s*from\s*'([^']+)'/gm)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[2]));
      if (!base[target]) continue;
      for (const n of m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) if (!base[target].includes(n)) beyond.push(`${f}: ${n} from ${target}`);
    }
  }
  ok('2. what they import by name from a start-up module, 1.6.0 exported', beyond.length === 0, beyond.join('; '));

  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', d => d.accept());
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const S = (fn, arg) => page.evaluate(fn, arg);
  await S(() => import('./js/store.js').then(s => s.loadSample()));

  // ---------------------------------- 3 ----------------------------------
  // An older store.js holds what it does not know in memory (normalise spreads it) but neither merges nor cleans it up:
  // here, the same as a copy without the lists for groupsKept().
  const kept = await S(() => import('./js/contacts.js').then(ct => [ct.groupsKept({ crew: [], crewTeams: [{ id: 'x' }] }), ct.groupsKept({ crew: [], crewTeams: [], companies: [] })]));
  ok('3. groupsKept() needs both lists', kept[0] === false && kept[1] === true);
  await S(() => import('./js/store.js').then(s => { const d = s.personalDb(); d.__t = d.crewTeams; d.__c = d.companies; delete d.crewTeams; delete d.companies; }));
  await S(() => window.logiGo('crew')); await sleep(400);
  ok('3. a copy without the group lists: Contacts draws, with no groups', (await page.locator('#page h1').innerText()) === 'Contacts' && await page.locator('#page .ct-groups[data-fold], #page .team-card, #page .company-card').count() === 0 && await page.locator('#page .crew-card').count() === 6);
  await S(() => import('./js/store.js').then(s => { const d = s.personalDb(); d.crewTeams = d.__t; d.companies = d.__c; delete d.__t; delete d.__c; s.touch(); }));

  // ---------------------------------- 4 ----------------------------------
  const r4 = await S(() => import('./js/store.js').then(s => {
    const mine = JSON.parse(JSON.stringify(s.db));
    const LISTS_17 = ['bookings', 'crew', 'gear', 'insurance', 'kits', 'venues', 'shifts', 'projectTemplates', 'myRoles', 'costs', 'gearPlans', 'regulars'];
    // What a 1.7.15 device uploads after its own merge: only the lists it knows (out = { ...local } of its copy, which never had the new ones).
    const uploaded = Object.fromEntries(Object.entries(mine).filter(([k]) => !['crewTeams', 'companies'].includes(k)));
    for (const k of LISTS_17) uploaded[k] = mine[k];
    const back = s.mergeDb(mine, uploaded);
    return { teams: back.crewTeams.length, cos: back.companies.length, marks: Object.keys(back.deleted).filter(id => mine.companies.concat(mine.crewTeams).some(x => x.id === id)).length, more: JSON.stringify(back) !== JSON.stringify(uploaded) };
  }));
  ok('4. a copy uploaded by an older build: the groups stay, unmarked', r4.teams === 1 && r4.cos === 2 && r4.marks === 0, JSON.stringify(r4));
  ok('4. …and the device holds more than the cloud copy, so it uploads them again', r4.more);

  // ---------------------------------- 5 ----------------------------------
  await S(() => Promise.all([import('./js/store.js'), import('./js/form.js')]).then(([s, f]) => {
    const ana = s.db.crew.find(p => p.name === 'Ana Ruiz');
    s.upsert('crew', { ...ana, billingAddress: '12 Dock Road', taxNumber: 'GB1' });
    const cur = s.db.crew.find(p => p.name === 'Ana Ruiz');
    // 1.7.15's Crew form: name, role, phone, email, emergency, rate, link, notes; onSave: upsert('crew', v)
    f.openForm({ title: 'Edit crew member', values: cur, fields: [{ key: 'name', label: 'Name', required: true }, { key: 'role', label: 'Role', type: 'role' }, { key: 'phone', label: 'Phone', type: 'tel' }, { key: 'email', label: 'Email', type: 'email' }, { key: 'notes', label: 'Notes', type: 'textarea' }], onSave: v => s.upsert('crew', v) });
  }));
  await page.waitForSelector('.sheet form');
  await page.locator('.sheet form [data-key="notes"]').fill('Edited on an older build');
  await page.locator('.sheet form button[type=submit]').click(); await sleep(300);
  const r5 = await S(() => import('./js/store.js').then(s => s.db.crew.find(p => p.name === 'Ana Ruiz')));
  ok('5. an older form\'s save keeps the kind, company and billing details', r5.notes === 'Edited on an older build' && r5.kind === 'client' && r5.companies.length === 1 && r5.billingAddress === '12 Dock Road' && r5.taxNumber === 'GB1' && r5.jobTitle === 'Marketing lead', JSON.stringify(r5));

  ok('no errors on the page', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL crashed — ' + (e.stack || e)); process.exit(1); });
