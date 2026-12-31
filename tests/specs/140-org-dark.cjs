// Vdex for Organisations: the proof of darkness (docs/organisations-design.md §17, §5.8: track U1).
// While the server's ORG variable is unset, a person who uses Vdex for themselves must see nothing new, store nothing
// new and ask for nothing new. This spec holds that by constants and by driving a personal profile, with the test
// server answering as the live Worker does with ORG unset (tests/lib.mjs: /org/status says off, every other /org
// address 503, no `org` member in the licence's status answer). It fails if any organisation element, storage key,
// request or module load appears. Its last part turns teams on (tests/org-harness.cjs) and shows that a person who
// answers "Personal" is left with today's Vdex and the Account section, and that no start waits for the network.
// It runs in CI as it is: constants and fixtures, never git.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO;
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PIN = '246813';

// index.html as it was before the organisation build began (step 0), but for one change since: the owner's own icons, drawn
// in the page so that none is waited for (spec 490 holds them to js/icons.js). It must not change: its preload list is the
// start-up graph, and a page of the build before must keep working with the modules of this one.
const INDEX_SHA256 = '6eba2f5d2cb2b37331940ceada91395f5f4e19472c9e996637ba4cbd04cbc285';
// What the two start-up modules this track changes weighed before it began. When a fix to Vdex itself is merged into
// the organisation's branch, whoever merges it raises these by what the fix added, as with START_BYTES in spec 50.
// + 72 app.js: a page opened just after another was drawn again is no longer held in place (a fix to Vdex itself: show()).
const WAS = { 'js/app.js': 22102, 'js/rolodex.js': 5029 };
const ORG_FILE = f => /^(js\/org\/|org-[a-z-]+\.html$|(js\/pages\/team\.js|js\/zip-write\.js)$)/.test(f);
// Anything of an organisation in a path, a storage key, a database's or a cache's name.
const ORG_REQ = q => /\/org(\/|$|\?)|\/js\/org\/|pages\/team\.js|zip-write\.js|org-[a-z-]+\.html/.test(q);

/* ================================= 1, 2, 5, 6: the files ================================= */
async function files() {
  const index = read('index.html');
  ok('index.html is byte for byte what it was before the organisation build, but for the icons drawn in it', crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'index.html'))).digest('hex') === INDEX_SHA256, crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'index.html'))).digest('hex'));
  const { BUDGET, STORAGE } = await import('data:text/javascript,' + encodeURIComponent(read('js/org/proto.js')));
  const startup = ['js/app.js', ...[...index.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(m => m[1])];
  ok('the start-up modules are the 35 of the build before', startup.length === BUDGET.startupModules && startup.length === 35 && !startup.some(ORG_FILE), startup.length);
  // Comments may name js/org/; code may not import it.
  const code = f => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  const statics = f => [...code(f).matchAll(/(?:^|[;\n])\s*(?:import|export)\s[^'"`;]*?['"]([^'"]+)['"]/g)].map(m => m[1]).filter(s => /(^|\/)org\//.test(s));
  const lazies = f => [...code(f).matchAll(/import\(\s*([^)]*)\)/g)].map(m => m[1].trim()).filter(s => /org\//.test(s));
  const found = Object.fromEntries(startup.map(f => [f, { s: statics(f), l: lazies(f) }]).filter(([, v]) => v.s.length || v.l.length));
  ok('no start-up module imports anything under js/org/, but for the one guarded import() of boot.js in js/app.js', JSON.stringify(found) === JSON.stringify({ 'js/app.js': { s: [], l: ["'./org/boot.js'"] } }), found);
  ok('…and that import is behind the guard: a device in a team, a device told teams are on, a team’s link, or the desktop app’s own flag', /let org = inTeam \|\| orgAt\('vdex-org-status'\) \|\| teamLink \|\| \(window\.vdexDesktop && window\.vdexDesktop\.org\) \? orgBoot\(\) : null;/.test(read('js/app.js')), 'the guard in js/app.js has changed: say so here');
  ok('js/licence-web.js loads it only from an answer that carries the server’s `org` member', JSON.stringify(lazies('js/licence-web.js').filter(s => /org\//.test(s))) === JSON.stringify(["'./org/boot.js'"]) && /if \(o && o\.mode === 'on'\) \{[\s\S]{0,260}?import\('\.\/org\/boot\.js'\)/.test(read('js/licence-web.js')) && (read('js/licence-web.js').match(/orgSwitch\(/g) || []).length === 2);
  const boot = read('js/org/boot.js'), where = read('js/org/where.js');
  ok(`js/org/boot.js is small (${Buffer.byteLength(boot)} of ${BUDGET.bootBytes} bytes) and imports nothing until it has decided to`, Buffer.byteLength(boot) <= BUDGET.bootBytes && !/^\s*import\s/m.test(boot) && !/^\s*import\s/m.test(where), Buffer.byteLength(boot));
  // What somebody in no team fetches where teams are on (the question, Account) brings no more of a team with it: neither the
  // words nor the screens of a staff list, a company sign-in or a stopped access come before they are needed (B6).
  const light = ['js/org/boot.js', 'js/org/where.js', 'js/org/first-use.js', 'js/org/account.js'], more = light.flatMap(f => [...code(f).matchAll(/^\s*(?:import|export)\b[^;'"]*?\bfrom\s*'([^']+)'|^\s*import\s*'([^']+)'/gm)].map(m => m[1] || m[2]).filter(x => !x.startsWith('../') && !light.includes('js/org/' + x.slice(2))).map(x => f + ' → ' + x));
  ok('…and the four files somebody in no team may fetch import only each other and the app’s own; nothing of a staff list or a stopped access is among what starts Vdex', more.length === 0 && !startup.some(f => /scim|staff list|stopped your access/i.test(read(f))), more);
  const weigh = f => Buffer.byteLength(read(f).replace(/\r\n/g, '\n')), grown = Object.keys(WAS).reduce((n, f) => n + weigh(f) - WAS[f], 0);
  ok(`the shell’s share of the start-up byte budget holds (${grown} of ${BUDGET.growth.U1} bytes in js/app.js and js/rolodex.js)`, grown <= BUDGET.growth.U1 && Object.keys(WAS).every(f => startup.includes(f)), grown);
  const css = read('styles.css'), block = n => { const m = new RegExp('/\\* ---- org: ' + n + ' ---- \\*/([\\s\\S]*?)/\\* ---- end org: ' + n + ' ---- \\*/').exec(css); return m ? Buffer.byteLength(m[1]) : -1; };
  const blocks = { people: block('people'), chat: block('chat') };
  ok(`the organisation's block of styles.css is small (${blocks.people} of ${BUDGET.markerBlockBytes} bytes); the chat's styles are in js/org/chat.css, which loads itself, so styles.css has no chat block`, blocks.people > 0 && blocks.people <= BUDGET.markerBlockBytes && blocks.chat === -1 && fs.existsSync(path.join(ROOT, 'js/org/chat.css')), blocks);
  const empty = [...css.matchAll(/\/\* ---- org: (\w+) ---- \*\/([\s\S]*?)\/\* ---- end org: \1 ---- \*\//g)].filter(m => !m[2].trim()).map(m => m[1]);
  ok('…and no organisation block of styles.css is left empty', empty.length === 0, empty);
  const outside = css.replace(/\/\* ---- org: (\w+) ---- \*\/[\s\S]*?\/\* ---- end org: \1 ---- \*\//g, '');
  ok('…and nothing of an organisation is styled outside them', !/\.org-|#org-|#orgSwitch/.test(outside));

  // sw.js as a deploy stamps it: the offline copy of someone in no team holds no organisation file.
  const listIn = (text, name) => [...text.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const here = read('sw.js');
  ok('sw.js as it stands: SHELL names no organisation file', !listIn(here, 'SHELL').some(ORG_FILE) && listIn(here, 'ORG_SHELL').every(ORG_FILE), listIn(here, 'SHELL').filter(ORG_FILE));
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-dark-'));
  try {
    for (const n of fs.readdirSync(ROOT)) if (/\.(html|css|webmanifest)$/.test(n) || ['js', 'vendor', 'icons', 'tools', '.well-known', 'sw.js'].includes(n)) fs.cpSync(path.join(ROOT, n), path.join(site, n), { recursive: true });
    const stamped = spawnSync(process.execPath, [path.join(site, 'tools/stamp-build.mjs')], { env: { ...process.env, BUILD_SHA: 'ccc3333ddd', GITHUB_SHA: '' }, encoding: 'utf8' });
    const sw = fs.readFileSync(path.join(site, 'sw.js'), 'utf8'), SHELL = listIn(sw, 'SHELL'), ORG = listIn(sw, 'ORG_SHELL');
    const mine = fs.readdirSync(path.join(site, 'js/org')).map(f => 'js/org/' + f);
    ok('sw.js as stamped: every file under js/org/ (the shell’s among them) is in ORG_SHELL and none in SHELL', stamped.status === 0 && !SHELL.some(ORG_FILE) && mine.every(f => ORG.includes(f)) && ['js/org/boot.js', 'js/org/where.js', 'js/org/shell.js', 'js/org/first-use.js', 'js/org/account.js', 'js/org/shell.css'].every(f => ORG.includes(f)) && SHELL.includes('js/app.js') && SHELL.includes('js/rolodex.js'), { status: stamped.status, missing: mine.filter(f => !ORG.includes(f)), inShell: SHELL.filter(ORG_FILE), said: (stamped.stderr || '').slice(0, 300) });
    ok('…and ORG_SHELL is used only while the cache that marks a device in a team exists', /const wanted = async \(\) => \(\(await inTeam\(\)\) \? \[\.\.\.SHELL, \.\.\.ORG_SHELL\] : SHELL\);/.test(sw) && new RegExp(`const ORG = '${STORAGE.offline}';`).test(sw));
  } finally { fs.rmSync(site, { recursive: true, force: true }); }
  const compat = spawnSync(process.execPath, [path.join(REPO, 'tools/compat-any.mjs')], { encoding: 'utf8', cwd: REPO });   // (its fixture is under tests/, which the runner's copy of the app leaves out)
  ok('tools/compat-any.mjs passes: a module fetched later takes nothing from the start-up modules that 1.6.0 did not have, untested', compat.status === 0 && /no name beyond the 1\.6\.0 baseline/.test(compat.stdout), (compat.stdout + compat.stderr).slice(-400));
  return { STORAGE };
}

/* ================================= 3, 4: a personal profile, driven ================================= */
// Every element that ever carries an organisation class or id is recorded from before the page's first script.
const watch = () => {
  window.__orgSeen = [];
  const bad = el => (el.id && (/^org-/.test(el.id) || el.id === 'orgSwitch')) || [...el.classList].some(c => /^org-/.test(c) || c === 'tab-badge') || (el.tagName === 'LINK' && el.hasAttribute('data-org'));
  const look = el => { if (el.nodeType !== 1) return; for (const x of [el, ...el.querySelectorAll('*')]) if (bad(x)) window.__orgSeen.push(x.tagName + '#' + x.id + '.' + x.className); };
  new MutationObserver(list => { for (const m of list) { if (m.type === 'attributes') look(m.target); else for (const n of m.addedNodes) look(n); } }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'id', 'data-org'] });
};
const STAND_INS = {
  web: null,
  play: null,                                   // (the Google Play app is told by its start address: index.html?src=play)
  ios: () => { const plug = new Proxy({}, { get: (t, k) => (k === 'addListener' ? async () => ({ remove() {} }) : k === 'then' ? undefined : async () => ({})) }); window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: new Proxy({}, { get: () => plug }) }; },
  desktop: flag => { window.vdexDesktop = { platform: 'linux', org: flag, updateState: async () => ({ status: 'current' }), checkForUpdates: async () => ({}), onStatus: () => () => {}, licence: { state: async () => ({ mode: 'paid' }), onChange: () => () => {}, code: async () => '', buy: async () => true, recheck: async () => ({ mode: 'paid' }), enter: async () => ({}), release: async () => ({ mode: 'paid' }) } }; },
};
let ips = 0;
async function device(browser, { kind = 'web', terms = true, tour = false, flag = false, width = 420 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, extraHTTPHeaders: { 'X-Test-IP': '10.77.0.' + (++ips) } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(watch);
  // How long the page's history was before any script of the page ran, and when the drum was first drawn.
  await ctx.addInitScript(() => { window.__h0 = history.length; window.__drumAt = 0; const o = new MutationObserver(() => { if (document.querySelector('#rolodex .drum-btn')) { window.__drumAt = performance.now(); o.disconnect(); } }); o.observe(document, { subtree: true, childList: true }); });
  if (terms) await ctx.addInitScript(acceptTerms());
  if (tour) await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  if (kind === 'ios') await ctx.addInitScript(STAND_INS.ios);
  if (kind === 'desktop') await ctx.addInitScript(STAND_INS.desktop, flag);
  const d = { ctx, kind, requests: [], worker: [], errors: [], home: kind === 'play' ? 'index.html?src=play' : 'index.html' };
  // What the pages ask for, and apart from it what the service worker fetches on their behalf (the same request, seen twice).
  ctx.on('request', q => { const u = new URL(q.url()); (q.serviceWorker() ? d.worker : d.requests).push(q.method() + ' ' + u.pathname + u.search); });
  return d;
}
async function openAt(d, at, wait = '#rolodex .drum-btn') {
  const page = d.page = await d.ctx.newPage(); page.on('dialog', x => x.accept());
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) d.errors.push(m.text()); });
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  await page.goto(URL0 + at); if (wait) await page.waitForSelector(wait, { timeout: 30000 });
  return page;
}
// What the page holds that could be an organisation's: elements (now, and ever), globals, and everything stored.
const state = page => page.evaluate(async () => {
  const named = n => /org|team|logi-space/i.test(n);
  return {
    seen: window.__orgSeen || ['(not watched)'], now: [...document.querySelectorAll('[id^="org-"], #orgSwitch, [class^="org-"], [class*=" org-"], .tab-badge, link[data-org]')].length,
    globals: ['vdexOrg', 'vdexTeam', 'logiHook', '__vdexLink'].filter(k => window[k]),
    keys: [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter(named), dbs: (await indexedDB.databases()).map(x => x.name).filter(named), caches: (await caches.keys()).filter(named),
    all: { ls: Object.keys(localStorage).sort().join(), ss: Object.keys(sessionStorage).sort().join(), dbs: (await indexedDB.databases()).map(x => x.name).sort().join(), caches: (await caches.keys()).sort().join() },
    hash: location.hash, tabs: [...document.querySelectorAll('#rolodex .tab .tab-name')].map(t => t.textContent).join(), shell: !!window.logiShell,
    values: JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]), h: history.length, h0: window.__h0, hstate: JSON.stringify(history.state),
  };
});
// Every name a personal Vdex may store under (localStorage, sessionStorage), as its code names them today: a key of an
// organisation, or any key this list does not have, is something new. Whoever adds a personal key to Vdex adds it here.
const PERSONAL_KEYS = ('logi-allowance logi-backup-cloud logi-backup-export logi-backup-nudge logi-bk-open logi-break logi-break-early logi-breakdefault logi-cal logi-cal-phone logi-clock logi-cloud-who logi-crew-share logi-db-v1 logi-dbx-client logi-dbx-redirect logi-dbx-state logi-dbx-token logi-dbx-verifier logi-decl logi-dev logi-dropbox-key logi-erasing logi-eyeh logi-feed-drive logi-feed-url logi-gdrive-feed logi-gdrive-file logi-gdrive-id logi-gdrive-on logi-google-email logi-google-scopes logi-google-tokens logi-hours-range logi-icloud-pending logi-icloud-session logi-import-room logi-loc logi-lock logi-lock-setup logi-me-code logi-money-nudge logi-ms-id logi-ms-pkce logi-ms-token logi-notify logi-own-dropbox logi-own-google logi-own-microsoft logi-prefs logi-prompter logi-prompter-ui logi-provider logi-service-nudge logi-share logi-stdday logi-sun-marks logi-sync-at logi-tab logi-tclog logi-terms logi-tour logi-tour-at logi-units logi-vault logi-vault-broken logi-voice-ok logi-webdav logi-wiped logi-wx logi-wx-units logi-xcal logi-xcal-ev '
  + 'vdex-add vdex-bio vdex-calendar-sync vdex-erased vdex-google-state vdex-licence vdex-paid vdex-prompter vdex-secrets vdex-seen-version vdex-whats-new').split(' ');
const strayKeys = s => [...s.all.ls.split(','), ...s.all.ss.split(',')].filter(k => k && !PERSONAL_KEYS.includes(k));
const dark = (d, s) => s.seen.length === 0 && s.now === 0 && s.globals.length === 0 && s.keys.length === 0 && strayKeys(s).length === 0 && s.dbs.length === 0 && s.caches.length === 0 && !d.requests.some(ORG_REQ) && !d.worker.some(ORG_REQ) && s.tabs === 'Bookings,Budget,Contacts,Equipment,Field,Insurance,Me,Settings,TC Notes,Venues';
const told = (d, s) => ({ seen: s.seen, now: s.now, globals: s.globals, keys: s.keys, stray: strayKeys(s), dbs: s.dbs, caches: s.caches, requests: d.requests.filter(ORG_REQ), worker: d.worker.filter(ORG_REQ), tabs: s.tabs });
const unlock = async page => { await page.waitForSelector('.lock'); await page.keyboard.type(PIN); await page.waitForFunction(() => !document.querySelector('.lock')); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); };
// Through every section, with Settings' parts opened, a booking's own page and its call sheet, sharing out (the contact
// card and the equipment list), Add from a link (a pasted link, and one that came with the address), a file handed to
// Vdex taken on to the equipment import, the menu and the search (§17: "sharing, import").
async function everywhere(d) {
  const page = d.page;
  await page.evaluate(async () => {
    const st = await import('./js/store.js'), wait = ms => new Promise(r => setTimeout(r, ms)), day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    const top = () => { const all = document.querySelectorAll('.sheet'); return all[all.length - 1]; };
    const closeAll = async () => { for (let i = 0; i < 8 && top(); i++) { const x = top().querySelector('.sheet-tools button:last-child'); if (!x) break; x.click(); await wait(150); } };
    const until = async (fn, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (fn()) return true; return false; };
    st.upsert('bookings', { id: 'own1', title: 'A wedding of my own', date: day, status: 'Enquiry', crew: [], gear: [], kits: [] });
    st.upsert('gear', { id: 'own-g1', name: 'A camera of my own', category: 'Camera', brand: 'Sony' });
    for (let i = 0, n = window.logiShell.tabs().length; i < n; i++) { window.logiGo(i); await wait(250); for (const x of document.querySelectorAll('#app details')) x.open = true; await wait(80); }
    window.logiGo('bookings'); await wait(200); (await import('./js/pages/bookings.js')).openBooking('own1'); await wait(250);
    (await import('./js/pages/bookings.js')).openBooking('own1', { view: 'callsheet' }); await wait(250);
    await closeAll();
    // sharing out
    const out = await import('./js/share-out.js');
    await out.openContactShare(); await wait(300); await closeAll();
    await out.openGearShare(); await wait(300); await closeAll();
    // Add from a link: pasted into its box, and one that came with the address (#add=…)
    const link = await out.gearLink();
    const add = await import('./js/share-add.js');
    add.openAddFromLink(); await until(() => document.querySelector('.sheet textarea.share-link'));
    document.querySelector('.sheet textarea.share-link').value = link;
    [...top().querySelectorAll('button')].find(b => b.textContent === 'Show what it holds').click();
    await until(() => top() && top().getAttribute('aria-label') !== 'Add from a link'); await wait(300); await closeAll();
    add.arrived(link.slice(link.indexOf('#') + 1)); await until(() => !!top()); await wait(300); await closeAll();
    // a file handed to Vdex, taken on to the equipment import
    (await import('./js/share-in.js')).arrived(new File(['Name,Brand\nA7S III,Sony\n'], 'kit.csv', { type: 'text/csv' }));
    await until(() => top() && [...top().querySelectorAll('button')].some(b => /Kit list for Equipment/.test(b.textContent)));
    [...top().querySelectorAll('button')].find(b => /Kit list for Equipment/.test(b.textContent)).click();
    await until(() => top() && top().getAttribute('aria-label') !== 'A file for Vdex'); await wait(400); await closeAll();
    window.__everywhere = [!top(), !!link].join();
    window.logiMenu.open(); await wait(250); window.logiMenu.close(); await wait(100);
    window.logiSearch.open(); await wait(300);
  });
  await page.keyboard.type('wedding'); await sleep(400); await page.keyboard.press('Escape'); await sleep(200);
  await page.evaluate(() => { window.logiSearch.close(true); });
  return page.evaluate(() => window.__everywhere);
}

async function personal(browser) {
  // --- the website: a brand-new device, by the screens a person meets ---
  const d = await device(browser, { terms: false });
  await openAt(d, 'index.html', '.terms-gate');
  await d.page.locator('.terms-gate label.terms-check input').check(); await d.page.locator('.terms-gate button:has-text("Agree and continue")').click();
  await d.page.waitForSelector('.lock-setup', { timeout: 15000 }); await sleep(300);
  await d.page.locator('.lock-setup .pin-input').nth(0).fill(PIN); await d.page.locator('.lock-setup .pin-input').nth(1).fill(PIN); await d.page.locator('.lock-setup button[type=submit]').click();
  await d.page.waitForSelector('#rolodex .drum-btn', { timeout: 30000 });
  const t0 = Date.now();
  await d.page.waitForSelector('.tour', { timeout: 8000 });
  const tourAfter = Date.now() - t0;
  let s = await state(d.page);
  ok('a first start (the terms, the PIN, the app): nothing of an organisation on the page, in storage or asked for', dark(d, s), told(d, s));
  ok(`…and the set-up walkthrough starts as it did, when the licence is known (${tourAfter} ms after the app was drawn)`, tourAfter < 3500 && s.shell, tourAfter);
  for (let i = 0; i < 3; i++) { const next = d.page.locator('.tour-actions button', { hasText: /Next/ }); if (await next.count()) { await next.first().click(); await sleep(350); } }
  await d.page.locator('.tour-actions button', { hasText: 'Skip' }).click();
  await d.page.waitForFunction(() => !document.querySelector('.tour'));
  const went = await everywhere(d);
  s = await state(d.page);
  ok('through the walkthrough, every section, Settings with every part open, a booking’s page and its call sheet, sharing out, Add from a link, a file taken to the equipment import, the menu and the search: still nothing', went === 'true,true' && dark(d, s), [went, told(d, s)]);
  const kept = s.all;
  // a returning start, which is a locked one
  await d.page.close(); await openAt(d, 'index.html', '.lock'); await sleep(800);
  s = await state(d.page);
  ok('a locked start: nothing behind the lock screen either', s.seen.length === 0 && s.now === 0 && s.globals.length === 0 && s.keys.length === 0 && !d.requests.some(ORG_REQ), told(d, s));
  await unlock(d.page); await sleep(1200);
  s = await state(d.page);
  ok('a returning start, unlocked: nothing, no key that is not a personal one, and no database or cache that was not there before', dark(d, s) && s.all.dbs === kept.dbs && s.all.caches === kept.caches, [told(d, s), s.all, kept]);
  await d.page.evaluate(async () => { (await import('./js/lock.js')).lockNow(); }); await unlock(d.page);
  // two tabs of the same Vdex
  const first = d.page; await openAt(d, 'index.html', '.lock'); await unlock(d.page); await sleep(800);
  const s2 = await state(d.page); s = await state(first);
  ok('Lock now and back, and a second tab of the same Vdex: nothing in either', dark(d, s) && dark(d, s2), [told(d, s), told(d, s2)]);
  await first.close();

  // --- a start without a connection (the offline copy) ---
  const sw = await d.page.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise(x => setTimeout(() => x(false), 15000))]));
  await d.page.waitForFunction(async () => { const names = await caches.keys(); for (const n of names) if ((await (await caches.open(n)).keys()).length > 30) return true; return false; }, null, { timeout: 30000 }).catch(() => {});
  const offlineCopy = await d.page.evaluate(async () => { const out = []; for (const n of await caches.keys()) for (const q of await (await caches.open(n)).keys()) out.push(new URL(q.url).pathname); return out; });
  ok('the offline copy holds no organisation file', sw && offlineCopy.length > 30 && !offlineCopy.some(p => /\/js\/org\/|pages\/team\.js|zip-write\.js|org-[a-z-]+\.html/.test(p)), [sw, offlineCopy.length, offlineCopy.filter(p => /org/.test(p))]);
  await d.ctx.setOffline(true); let mark = d.requests.length;
  const opened = await d.page.reload().then(async () => { await d.page.waitForSelector('.lock', { timeout: 15000 }); await unlock(d.page); return true; }).catch(e => String(e.message).split('\n')[0]);
  await sleep(1500);
  s = opened === true ? await state(d.page) : null;
  ok('a start without a connection opens Vdex from that copy, with nothing of an organisation', opened === true && s.seen.length === 0 && s.now === 0 && s.globals.length === 0 && s.keys.length === 0 && s.dbs.length === 0 && !d.requests.slice(mark).some(ORG_REQ), [opened, s && told(d, s)]);
  await d.ctx.setOffline(false);

  // --- a team's link, opened by someone whose server says teams are off ---
  const before = await state(d.page);
  await d.page.close();
  mark = d.requests.length;
  // (a link of the form a join link has: its fragment is the secret, and is looked for in everything stored)
  const SECRET = 'zq7Kx2PrObE5ecReT8linkVw3Jd9Hn4Tc6Mf0aQ1uYs';
  await openAt(d, 'index.html#team=' + SECRET, '.lock');
  let r = await d.page.evaluate(() => ({ href: location.href, n: window.__orgSeen.length, h: history.length, h0: window.__h0, state: JSON.stringify(history.state) }));
  ok('a team’s link on a locked Vdex: the link leaves the address bar and the history at once (the entry is replaced, none added), and nothing is asked for behind the lock', !/#|team=/.test(r.href) && r.h === r.h0 && r.state === 'null' && !d.requests.slice(mark).some(ORG_REQ), [r, d.requests.slice(mark).filter(ORG_REQ)]);
  await unlock(d.page); await sleep(2500);
  s = await state(d.page);
  const extra = d.requests.slice(mark).filter(ORG_REQ);
  ok('…after the unlock exactly two requests are made for it: the small module that decides, and one question to the server', JSON.stringify(extra.slice().sort()) === JSON.stringify(['GET /js/org/boot.js', 'GET /org/status']), extra);
  ok('…the answer is "off": nothing is drawn, nothing is stored (no key, under any name), nothing is kept of the link', s.seen.length === 0 && s.now === 0 && s.globals.length === 0 && s.keys.length === 0 && s.dbs.length === 0 && s.caches.length === 0 && s.all.ls === before.all.ls && s.all.ss === before.all.ss && s.all.dbs === before.all.dbs && s.all.caches === before.all.caches && !s.values.includes(SECRET.slice(0, 16)) && s.hash === '' && !(await d.page.evaluate(() => document.querySelector('.sheet, .toast'))), [told(d, s), s.all, before.all, s.values.includes(SECRET.slice(0, 16))]);
  mark = d.requests.length;
  const h1 = await d.page.evaluate(() => history.length);
  await d.page.evaluate(s0 => { location.hash = '#team=' + s0; }, SECRET); await sleep(2500);
  s = await state(d.page);
  ok('a team’s link put in the address of the open page: one more question to the server, the same nothing, and the link’s own entry in the history replaced (one entry more, without it)', JSON.stringify(d.requests.slice(mark).filter(ORG_REQ)) === JSON.stringify(['GET /org/status']) && s.seen.length === 0 && s.keys.length === 0 && s.all.ls === before.all.ls && s.all.ss === before.all.ss && !s.values.includes(SECRET.slice(0, 16)) && s.hash === '' && s.h === h1 + 1, [d.requests.slice(mark).filter(ORG_REQ), told(d, s), s.h, h1]);
  await d.page.close(); mark = d.requests.length;
  await openAt(d, 'index.html#org=abc', '.lock'); await unlock(d.page); await sleep(1500);
  s = await state(d.page);
  ok('an address that only looks like one (#org=…) asks for nothing at all', !d.requests.slice(mark).some(ORG_REQ) && s.seen.length === 0 && s.keys.length === 0 && s.globals.length === 0, [d.requests.slice(mark).filter(ORG_REQ), told(d, s)]);

  // --- a beta that has ended: the mark a sign-in kept during it goes at the next start, and nothing comes after ---
  await d.page.evaluate(() => localStorage.setItem('vdex-org-status', JSON.stringify({ mode: 'beta', apps: 'join', at: Date.now() - 7 * 3600e3 })));
  await d.page.close(); mark = d.requests.length;
  await openAt(d, 'index.html', '.lock'); await unlock(d.page);
  const gone = await d.page.waitForFunction(() => localStorage.getItem('vdex-org-status') === null, null, { timeout: 8000 }).then(() => true, () => false);
  const asked = d.requests.slice(mark).filter(ORG_REQ);
  await d.page.close(); mark = d.requests.length;
  await openAt(d, 'index.html', '.lock'); await unlock(d.page); await sleep(1500);
  s = await state(d.page);
  ok('a "beta" mark kept from a sign-in, with the server now saying teams are off: the start asks the server once and takes the mark away, and the next start is dark', gone && JSON.stringify(asked.slice().sort()) === JSON.stringify(['GET /js/org/boot.js', 'GET /org/status']) && !d.requests.slice(mark).some(ORG_REQ) && s.globals.length === 0 && s.keys.length === 0 && s.seen.length === 0 && s.now === 0, [gone, asked, d.requests.slice(mark).filter(ORG_REQ), told(d, s)]);

  ok('no script error on the website', d.errors.length === 0, d.errors);
  await d.ctx.close();

  // --- the Google Play, iPhone and desktop apps ---
  for (const kind of ['play', 'ios', 'desktop']) {
    const x = await device(browser, { kind });
    await openAt(x, x.home, '.tour');
    await x.page.locator('.tour-actions button', { hasText: 'Skip' }).click();
    await x.page.waitForFunction(() => !document.querySelector('.tour'));
    await everywhere(x);
    await x.page.close(); await openAt(x, x.home); await sleep(1200);
    s = await state(x.page);
    const app = await x.page.evaluate(() => (window.vdexDesktop ? 'desktop' : window.Capacitor ? 'ios' : /src=play/.test(location.search) ? 'play' : 'web'));
    ok(`the ${{ play: 'Google Play', ios: 'iPhone', desktop: 'desktop' }[kind]} app (a stand-in): a first start, every section, Settings, the search and a returning start show, store and ask for nothing of an organisation`, app === kind && dark(x, s), told(x, s));
    await x.ctx.close();
  }
  // the desktop app that carries the organisation part, before the server says teams are on
  const desk = await device(browser, { kind: 'desktop', flag: true });
  await openAt(desk, 'index.html', '.tour'); await sleep(2500);
  s = await state(desk.page);
  ok('a desktop app whose own flag is on asks the server first (the small module, one question), and with the answer "off" shows and stores nothing', JSON.stringify(desk.requests.filter(ORG_REQ).sort()) === JSON.stringify(['GET /js/org/boot.js', 'GET /org/status']) && s.seen.length === 0 && s.now === 0 && s.globals.length === 0 && s.keys.length === 0 && s.dbs.length === 0, told(desk, s));
  await desk.ctx.close();
}

/* ================================= with teams on: "Personal" is today's Vdex and Account ================================= */
async function turnedOn(browser, STORAGE) {
  const org = await startOrg({ root: ROOT, publish: true, vars: { ORG: 'on' } });
  try {
    const d = await device(browser);
    await openAt(d, 'index.html');
    await d.page.waitForFunction(() => { const all = document.querySelectorAll('.sheet'), top = all[all.length - 1]; return !!top && top.getAttribute('aria-label') === 'How will you use Vdex?'; }, null, { timeout: 15000 });
    await d.page.locator('.sheet .sheet-body button', { hasText: 'Personal' }).first().click();
    await d.page.waitForSelector('.tour', { timeout: 8000 });
    await d.page.locator('.tour-actions button', { hasText: 'Skip' }).click();
    await d.page.waitForFunction(() => !document.querySelector('.tour'));
    await everywhere(d);
    let s = await state(d.page);
    const mine = [STORAGE.status, STORAGE.asked].sort().join();
    ok('where teams are on, a person who answers "Personal" has today’s Vdex: the same ten sections, no switch, no team, nothing of one on the page', s.tabs === 'Bookings,Budget,Contacts,Equipment,Field,Insurance,Me,Settings,TC Notes,Venues' && s.now === 1 && await d.page.evaluate(() => !document.querySelector('[id^="org-"], #orgSwitch, [class^="org-"], [class*=" org-"], .tab-badge') && !!document.querySelector('link[data-org="shell"]')) && !s.globals.includes('vdexTeam') && !s.globals.includes('logiHook') && !s.globals.includes('__vdexLink'), told(d, s));
    ok('…plus the Account section, which Settings is told it may draw', s.globals.join() === 'vdexOrg' && await d.page.evaluate(() => typeof window.vdexOrg.account) === 'function', s.globals);
    ok('…what the device stores for it is two marks (what the server said, that the question was answered), no database and no cache', s.keys.slice().sort().join() === mine && s.dbs.length === 0 && s.caches.length === 0, [s.keys, s.dbs, s.caches]);
    ok('…the server was asked nothing about teams (the licence’s own status answer said they are on), and four files were fetched for the question, once, and Account’s own once Settings → Account was opened', !d.requests.some(q => /^\w+ \/org(\/|$|\?)/.test(q)) && d.requests.filter(q => /\/js\/org\//.test(q)).sort().join() === 'GET /js/org/account.js,GET /js/org/boot.js,GET /js/org/first-use.js,GET /js/org/shell.css,GET /js/org/where.js', d.requests.filter(ORG_REQ));
    // a returning start, with Vdex's servers not answering at all
    await d.page.close();
    const stall = () => new Promise(() => {});
    const servers = u => /^\/(licence|org)\//.test(u.pathname);          // Vdex's servers, not the app's own files under js/org/
    await d.ctx.route(servers, stall);
    // …and the app's own team files held back until the app is drawn: on a device in no team boot.js comes from the
    // network beside the start, and the start must not wait for it (§5.8: only a device in a team waits, 1.5 s at most).
    let letGo = null; const held = new Promise(r0 => { letGo = r0; }), slow = async r0 => { await held; try { await r0.continue(); } catch (e) { /* page gone */ } };
    const own = u => /^\/js\/org\//.test(u.pathname);
    await d.ctx.route(own, slow);
    let mark = d.requests.length; const t0 = Date.now();
    await openAt(d, 'index.html');
    const took = Date.now() - t0, drawn = Math.round(await d.page.evaluate(() => window.__drumAt)), early = await d.page.evaluate(() => !window.vdexOrg);
    letGo(); await d.page.waitForFunction(() => !!window.vdexOrg, null, { timeout: 10000 }).catch(() => {});
    await d.ctx.unroute(own, slow);
    await sleep(1500);
    s = await state(d.page);
    const loaded = d.requests.slice(mark).filter(q => /\/js\/org\//.test(q));
    ok(`a returning start waits for no answer from Vdex’s servers, nor for its own team module (the drum is drawn ${drawn} ms into the page, ${took} ms in all, while they say nothing and boot.js is held back)`, drawn > 0 && drawn < 1400 && early && took < 5000 && s.tabs.startsWith('Bookings,Budget,Contacts') && s.seen.length === 0, [drawn, early, took, told(d, s)]);
    ok('…it loads the one small module and nothing else of a team, and asks the question no second time', JSON.stringify(loaded) === JSON.stringify(['GET /js/org/boot.js']) && s.seen.length === 0 && s.globals.join() === 'vdexOrg', [loaded, s.seen, s.globals]);
    await d.ctx.unroute(servers, stall);
    ok('no script error', d.errors.length === 0, d.errors);
    await d.ctx.close();
    // a first start, with the servers not answering: the walkthrough is held back two seconds at most
    const f = await device(browser);
    await f.ctx.route(servers, stall);
    await openAt(f, 'index.html');
    const t1 = Date.now();
    await f.page.waitForSelector('.tour', { timeout: 8000 }).catch(() => {});
    const waited = Date.now() - t1;
    s = await state(f.page);
    ok(`a first start with the servers silent: the walkthrough starts after at most its two seconds (${waited} ms), and nothing of a team was shown`, waited < 4000 && await f.page.evaluate(() => !!document.querySelector('.tour')) && s.seen.length === 0 && s.keys.length === 0 && !f.requests.some(q => /\/js\/org\//.test(q)), [waited, told(f, s)]);
    await f.ctx.close();
    // …and in the desktop app with its organisation flag, where boot.js asks the server itself (3 s at most): still 2 s
    const g = await device(browser, { kind: 'desktop', flag: true });
    await g.ctx.route(servers, stall);
    await openAt(g, 'index.html');
    const t2 = Date.now();
    await g.page.waitForSelector('.tour', { timeout: 8000 }).catch(() => {});
    const gWaited = Date.now() - t2;
    s = await state(g.page);
    ok(`…in the desktop app that asks the server itself, the walkthrough is held back no longer (${gWaited} ms), and nothing of a team was shown`, gWaited < 2800 && await g.page.evaluate(() => !!document.querySelector('.tour')) && s.seen.length === 0 && s.keys.length === 0 && g.requests.includes('GET /org/status'), [gWaited, told(g, s), g.requests.filter(ORG_REQ)]);
    await g.ctx.close();
  } finally { await org.stop(); }
}

(async () => {
  const { STORAGE } = await files();
  const browser = await chromium.launch();
  try {
    await personal(browser);
    await turnedOn(browser, STORAGE);
  } catch (e) { ok('the spec ran to its end', false, String(e && e.stack || e).slice(0, 1200)); }
  await browser.close();
})();
