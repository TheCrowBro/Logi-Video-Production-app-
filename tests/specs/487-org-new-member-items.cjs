// What a new member adds in their first moments in a team, and whether the team gets it: closed right after, on a slow
// line, behind a request that hangs, offline; let in while they are in their own Vdex; a page they do not have; and a
// member removed right after. Everything through the real screens, with the owner's window open and never reloaded.
const { chromium } = require('playwright');
const path = require('path');
const REPO = path.resolve(__dirname, '../..');
const { startOrg, sleep } = require(path.join(REPO, 'tests/org-harness.cjs'));
const { device, startTeam, LIMITS, VARS } = require('../org-browser.cjs');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL;
let ips = 0;
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond ? ' — ' + JSON.stringify(extra) : ''));
const fresh = async (browser, at = '') => {
  const ctx = await browser.newContext({ deviceScaleFactor: process.env.SHOTS ? 2 : 1, viewport: { width: 1100, height: 860 }, extraHTTPHeaders: { 'X-Test-IP': '10.87.0.' + ++ips } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} }); await ctx.addInitScript(acceptTerms());
  const d = { ctx, errors: [] }; await open(d, at); return d;
};
const open = async (d, at = '') => { d.page = await d.ctx.newPage(); d.page.on('dialog', x => { d.asked = x.type(); x.accept(); }); d.page.on('pageerror', e => d.errors.push(e.message)); d.page.on('console', m => { if (m.type() === 'error') d.errors.push(m.text()); }); await d.page.goto(URL0 + at); await d.page.waitForSelector('#rolodex .drum-btn'); };
const sheetIs = (p, n, ms = 20000) => p.waitForFunction(n => { const a = document.querySelectorAll('.sheet'), t = a[a.length - 1]; return !!t && t.getAttribute('aria-label') === n; }, n, { timeout: ms });
const tap = (p, l) => p.locator('.sheet').last().locator('.sheet-body button', { hasText: l }).first().click();
const signIn = async (org, d, email) => { const after = Date.now(); await d.page.fill('#org-email', email); await d.page.check('#org-agree'); await tap(d.page, /^(Email me a code|Continue)$/); await sheetIs(d.page, 'Check your email'); await d.page.fill('#org-code', await org.codeFor(email, { after })); await tap(d.page, 'Continue'); };

const TEAM = 'TEAM-SECRET films';
(async () => {
  const org = await startOrg({ publish: true, vars: VARS, limits: LIMITS }), browser = await chromium.launch(), shots = process.env.SHOTS;
  // One part at a time, each with a team of its own (a trial has ten seats) and the owner's window on Equipment.
  const part = async (name, fn) => {
    if (process.env.PART && !name.includes(process.env.PART)) return;
    let a; const ds = [];
    try {
      a = await device(browser, '7'); await startTeam(org, a, 'owner.' + ++ips + '@example.com');
      await a.page.evaluate(async () => { await (await import('./js/org/shell.js')).open(O.team, { front: true }); window.__same = 1; await window.logiGo('gear'); });
      const T = {
        a, invite: (email, pages = ['bookings', 'crew', 'gear', 'venues']) => a.page.evaluate(([e, p]) => O.team.admin.invite({ email: e, name: '', pages: p }), [email, pages]),
        // up to the invitation, by the email's link
        async asked(email, pages) { await T.invite(email, pages); const d = await fresh(browser, 'index.html#team=join'); ds.push(d); d.email = email; await sheetIs(d.page, 'Join a team'); await signIn(org, d, email); await sheetIs(d.page, 'You are invited'); return d; },
        async member(email, pages) { const d = await T.asked(email, pages); await tap(d.page, 'Join'); await d.page.waitForSelector('#orgSwitch', { timeout: 40000 }); return d; },
        // what the owner's open window shows, never reloaded and never asked to pull
        sees: (n, ms = 10000) => a.page.waitForFunction(n => window.__same === 1 && document.getElementById('app').innerText.includes(n), n, { timeout: ms }).then(() => true, () => false),
      };
      await fn(T);
      for (const d of ds) ok(name + ': no script error', !d.errors.filter(e => !/Failed to load|ERR_|ApiError|401|403/.test(e)).length, d.errors);
    } catch (e) { ok(name + ': the part ran to its end', false, String((e && e.stack) || e).slice(0, 700)); }
    for (const d of ds) await d.ctx.close().catch(() => {}); if (a) await a.ctx.close();
  };
  const put = (d, name, list = 'gear') => d.page.evaluate(async ([n, l]) => { const s = await import('./js/store.js'); s.upsert(l, { id: 'x-' + n.replace(/\W/g, ''), name: n, qty: 1 }); return { team: !!s.spaceShown(), own: s.personalDb()[l].map(g => g.name), shown: s.db[l].map(g => g.name) }; }, [name, list]);
  const slow = async (d, ms) => { const c = await d.ctx.newCDPSession(d.page); await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: false, latency: ms, downloadThroughput: -1, uploadThroughput: -1 }); };
  const leftWaiting = d => d.page.evaluate(async () => { const t = window.vdexTeam.team; await t._.run(() => {}); const db = await (await import('./js/org/idb.js')).open(); return (await db.all('out')).length; });
  try {
    await part('by hand', async T => {
      const d = await T.member('hand@example.com');
      await d.page.waitForFunction(() => !document.querySelector('.sheet'));
      const sp = await d.page.evaluate(() => JSON.parse(localStorage.getItem('logi-space')).show);
      await d.page.evaluate(() => window.logiGo('gear')); await d.page.getByRole('button', { name: '+ Add' }).first().click();
      await sheetIs(d.page, 'Add equipment'); await d.page.locator('.sheet input[data-key=name]').fill('Typed Camera'); await d.page.locator('.sheet button', { hasText: /^Save$/ }).last().click();
      ok('a member let in with the screen open lands in the team, and an item they add by hand shows in the owner’s open window without a reload', sp === 'team' && (await T.sees('Typed Camera')), sp);
    });
    await part('closed right after', async T => {
      const all = (process.env.ALL ? [0, 50, 200, 500, 1000, 3000] : [0, 200, 1000]), seen = {};
      for (const ms of all) {
        const n = `Slow${ms}ms`, d = await T.asked(`slow${ms}@example.com`); await slow(d, 300);
        await tap(d.page, 'Join'); await d.page.waitForSelector('#orgSwitch', { timeout: 40000 });
        await put(d, n); await sleep(ms); await d.page.close();
        seen[ms] = [await T.sees(n, 2500)];
        if (!seen[ms][0]) { await open(d); seen[ms].push(await T.sees(n)); }
      }
      console.log('(closed after ms: [before Vdex was opened again, after]) ' + JSON.stringify(seen));
      // 0 ms: no page can write in no time, and a browser asks before it closes one that is still writing.
      ok('on a slow line, an item added the moment a member is let in reaches the owner though the page is closed 200 ms later (at the latest when Vdex is opened again)', all.filter(m => m >= 200).every(m => seen[m].includes(true)), seen);
      ok('…and by itself, a second after', seen[1000][0], seen);
    });
    await part('a request that hangs', async T => {
      const d = await T.member('hang@example.com'); await sleep(1500);
      let held = 0; const hold = r => { held++; return undefined; };
      await d.ctx.route(/\/org\/t\/[^/]+\/sync/, hold);
      await d.page.evaluate(() => { import('./js/org/sync.js').then(m => m.pull(window.vdexTeam.team, { why: 'test' })).catch(() => {}); }); await sleep(300);
      await put(d, 'Hung One'); await put(d, 'Hung Two');
      await d.page.evaluate(async () => { const s = await import('./js/store.js'); s.upsert('gear', { ...s.byId('gear', 'x-HungOne'), name: 'Hung One edited' }); });
      await sleep(500);
      ok('(the request hangs, and nothing has gone to the owner)', held > 0 && !(await T.sees('Hung', 500)), held);
      await d.page.close(); await d.ctx.unroute(/\/org\/t\/[^/]+\/sync/, hold);
      await open(d);
      ok('items added while a request hangs, and the page closed before it ends: they are still there when Vdex is opened again, and go to the owner', (await T.sees('Hung One edited')) && (await T.sees('Hung Two')), await d.page.evaluate(() => window.vdexTeam.team.db.gear.map(g => g.name)));
      ok('…and nothing of them is left waiting on the device', (await leftWaiting(d)) === 0);
      // the same without a close: the safe copies go with the turn that writes the edits, and a reload brings nothing old back
      await d.ctx.route(/\/org\/t\/[^/]+\/sync/, async r => { await sleep(900); await r.continue().catch(() => {}); });
      await d.page.evaluate(() => { import('./js/org/sync.js').then(m => m.pull(window.vdexTeam.team, { why: 'test' })).catch(() => {}); }); await sleep(100);
      await put(d, 'Late One'); await sleep(50); const kept = await d.page.evaluate(async () => (await (await (await import('./js/org/idb.js')).open()).all('out')).filter(r => r.value.own).length);
      await T.sees('Late One'); await d.ctx.unroute(/\/org\/t\/[^/]+\/sync/);
      ok('an edit that waits its turn is in the cache meanwhile, once, and the copy goes with it', kept === 1 && (await leftWaiting(d)) === 0, kept);
      await T.a.page.evaluate(async () => { O.store.upsert('gear', { ...O.store.byId('gear', 'x-LateOne'), name: 'Owner’s name' }); await O.settle(); });
      await open(d); await d.page.waitForFunction(() => window.vdexTeam && window.vdexTeam.team.db.gear.some(g => g.name === 'Owner’s name'));
      await sleep(800); ok('…so the owner’s later change of it stands after a start', await T.sees('Owner’s name', 300));
    });
    // Two people change one item on a bad line: what the member's device had merged is not undone by the safe copy of the edit.
    await part('merged, then closed', async T => {
      const d = await T.member('merge@example.com'); await sleep(1000); await put(d, 'Zoom'); await T.sees('Zoom'); await leftWaiting(d);
      const edit = o => d.page.evaluate(async o => { const s = await import('./js/store.js'); s.upsert('gear', { ...s.byId('gear', 'x-Zoom'), ...o }); }, o), stop = () => undefined; let n = 0, first = null;
      await d.ctx.route(/\/org\/t\/[^/]+\/sync/, stop); await d.page.evaluate(() => import('./js/org/live.js').then(m => m.close()));
      await d.ctx.route(/\/org\/t\/[^/]+\/push/, async r => { if (++n > 1) return undefined; await new Promise(res => { first = res; }); return r.continue(); });
      await T.a.page.evaluate(async () => { O.store.upsert('gear', { ...O.store.byId('gear', 'x-Zoom'), qty: 5 }); await O.settle(); });
      await edit({ name: 'Zoom one' }); for (let i = 0; i < 100 && !first; i++) await sleep(50); await edit({ name: 'Zoom two' }); await sleep(300); if (first) first();
      for (let i = 0; i < 100 && n < 2; i++) await sleep(50);
      await d.page.close(); await d.ctx.unroute(/\/org\/t\/[^/]+\/sync/); await d.ctx.unroute(/\/org\/t\/[^/]+\/push/); await open(d);
      const got = await T.sees('Zoom two'); await sleep(500); const q = await T.a.page.evaluate(() => O.store.byId('gear', 'x-Zoom').qty);
      ok('an edit merged with the owner’s while a request hung, and the page closed: both changes stand after the next start', n >= 2 && got && q === 5, { n, got, q });
    });
    await part('a second tab while a request hangs', async T => {
      const d = await T.member('tabs@example.com'); await sleep(1500); let go = null; const gate = new Promise(res => { go = res; });
      await d.ctx.route(/\/org\/t\/[^/]+\/sync/, async r => { await gate; await r.continue().catch(() => {}); });
      await d.page.evaluate(() => { import('./js/org/sync.js').then(m => m.pull(window.vdexTeam.team, { why: 'test' })).catch(() => {}); }); await sleep(200);
      await put(d, 'Tabbed'); await sleep(300); const one = d.page; await open(d);
      await d.page.waitForFunction(() => window.vdexTeam && window.vdexTeam.team && window.vdexTeam.team.db.gear.some(g => g.name === 'Tabbed'), null, { timeout: 8000 }).catch(() => {});
      const two = await d.page.evaluate(() => ({ leads: window.vdexTeam.team._.leader, has: window.vdexTeam.team.db.gear.filter(g => g.name === 'Tabbed').length })); go();
      const got = await T.sees('Tabbed'); await sleep(1000);
      const left = await d.page.evaluate(async () => [(await (await (await import('./js/org/idb.js')).open()).all('out')).length, window.vdexTeam.team.pending().n]), mine = await one.evaluate(() => window.vdexTeam.team.pending().n);
      ok('a second tab opened while an edit waits its turn in the first shows it and leaves it to the first: sent once, and nothing is left waiting', !two.leads && two.has === 1 && got && left.join() === '0,0' && mine === 0, { two, got, left, mine });
      await one.close();
    });
    await part('offline', async T => {
      const d = await T.member('off@example.com'); await sleep(1000); const cut = r => r.abort(); await d.ctx.route(/\/org\//, cut); await d.ctx.setOffline(true);
      await put(d, 'Offline Tripod'); await sleep(400);
      ok('added offline: it waits on the device, and the owner does not have it', (await d.page.evaluate(() => window.vdexTeam.team.pending().n)) === 1 && !(await T.sees('Offline Tripod', 500))); await d.page.close();
      await d.ctx.unroute(/\/org\//, cut); await d.ctx.setOffline(false); await open(d);
      ok('…and has it once Vdex is opened again with a connection', await T.sees('Offline Tripod'));
    });
    await part('let in while in their own Vdex', async T => {
      await T.a.page.evaluate(() => O.team.admin.settings({ admit: 'strict' })); await T.a.page.evaluate(() => O.settle());
      const letIn = async d => { const did = await d.page.evaluate(async () => (await (await (await import('./js/org/idb.js')).open()).get('meta', 'device')).did); await T.a.page.evaluate(async did => { await O.wait(async () => { await O.sync.pull(O.team); return O.team.notices().some(y => y.kind === 'join' && y.did === did); }); await O.team.admin.admit(O.team.notices().find(y => y.kind === 'join' && y.did === did).req); }, did); };
      const wait = async email => { const d = await T.asked(email); await tap(d.page, 'Join'); await sheetIs(d.page, 'Waiting for your admin'); d.words = await d.page.locator('.sheet').last().innerText(); await tap(d.page, 'Close'); await d.page.waitForFunction(() => !document.querySelector('.sheet')); return d; };
      const d = await wait('own@example.com');
      ok('the screen that waits says that what they add until then is not in the team', /Until then, what you add in Vdex is in your own Vdex, not in the team\./.test(d.words), d.words);
      await letIn(d); await sheetIs(d.page, `You are in ${TEAM} now`, 30000).catch(() => {});
      let s = await d.page.evaluate(() => ({ text: (document.querySelector('.sheet') || {}).innerText || '', sw: document.querySelector('.org-switch-name').textContent, focus: !!document.querySelector('.sheet') && document.querySelector('.sheet').contains(document.activeElement), wide: document.documentElement.scrollWidth > innerWidth, name: ((document.querySelector('.sheet') || document.body).getAttribute('aria-label')) }));
      ok('let in after the screen was closed: a dialog says that this is their own Vdex and offers the team', /looking at your own Vdex/.test(s.text) && /does not get it/.test(s.text) && s.name === `You are in ${TEAM} now` && s.focus && s.sw === 'My Vdex' && !s.wide, s);
      if (shots) { for (const [scheme, w] of [['dark', 1100], ['light', 375]]) { await d.page.emulateMedia({ colorScheme: scheme }); await d.page.setViewportSize({ width: w, height: 800 }); await sleep(400); await d.page.screenshot({ path: `${shots}/join-let-in-${scheme}-${w}.png` }); } }
      await tap(d.page, /^Open /); await d.page.waitForFunction(() => document.querySelector('.org-switch-name').textContent !== 'My Vdex');
      await put(d, 'After Opening');
      ok('…Open shows the team, and what is added then reaches the owner', await T.sees('After Opening'));
      await open(d); await sleep(1500); ok('…and it is not asked again', !(await d.page.$('.sheet')));
      const e = await wait('own2@example.com'); await e.page.evaluate(() => window.logiGo('gear')); await e.page.getByRole('button', { name: '+ Add' }).first().click(); await sheetIs(e.page, 'Add equipment'); await e.page.locator('.sheet input[data-key=name]').fill('MINE Lens');
      await letIn(e); await e.page.waitForSelector('#orgSwitch', { timeout: 30000 }); await sleep(900);
      s = await e.page.evaluate(() => ({ sheets: [...document.querySelectorAll('.sheet')].map(x => x.getAttribute('aria-label')).join(), typed: document.querySelector('.sheet input[data-key=name]').value, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join() }));
      ok('…with a form of their own open, nothing covers it: a line says where the team is', s.sheets === 'Add equipment' && s.typed === 'MINE Lens' && /Use the switch at the top to open it/.test(s.toast), s);
      await e.page.close(); await open(e); await sheetIs(e.page, `You are in ${TEAM} now`).catch(() => {});
      ok('…and Vdex closed before they were asked: they are asked at the next start', !!(await e.page.$(`.sheet[aria-label="You are in ${TEAM} now"]`)));
      if (await e.page.$('.sheet')) await tap(e.page, 'Stay in my own Vdex');
      const r = await put(e, 'MINE Tripod');
      ok('…Stay keeps their own Vdex: what they add is theirs and never goes to the team', r.own.includes('MINE Tripod') && !r.team && !(await T.sees('MINE', 2000)), r);
      await open(e); await sleep(1500); ok('…and they are not asked again', !(await e.page.$('.sheet')));
    });
    await part('a page they do not have', async T => {
      const d = await T.member('few@example.com', ['bookings']), tabs = await d.page.evaluate(() => [...document.querySelectorAll('#rolodex .tab .tab-name')].map(t => t.textContent));
      ok('a member without the Equipment page has no Equipment in the team to add to', !tabs.includes('Equipment') && tabs.includes('Bookings'), tabs);
      await put(d, 'Not Allowed'); await sleep(300);
      const left = await d.page.evaluate(() => window.vdexTeam.team.db.gear.length + window.vdexTeam.team.pending().n);
      ok('…and one put there anyway is put back, not kept as if it were sent', left === 0 && !(await T.sees('Not Allowed', 1000)), left);
    });
    await part('before the keys come', async () => {
      // a team whose device lets the new one in and gives it no key yet (it is closed that moment), then does
      const p = await org.person('slowkeys@example.com'); await org.trialClear(p.email); await p.signIn('start'); await p.startTeam();
      const inv = await p.invite('early@example.com', ['bookings', 'gear']), d = await fresh(browser, 'index.html#team=join'); await sheetIs(d.page, 'Join a team'); await signIn(org, d, 'early@example.com'); await sheetIs(d.page, 'You are invited'); await tap(d.page, 'Join'); await sheetIs(d.page, 'Waiting to be let in');
      const j = (await p.sync()).body.joins || [], q = j.map(x => x.req || x).find(x => x.mid === inv.mid);
      const r = await p.post('admit', { mid: q.mid, device: { did: q.did, sign: q.sign, dh: q.dh }, via: 'auto', req: q });
      await sleep(8000);
      const tabs = () => d.page.evaluate(() => [...document.querySelectorAll('#rolodex .tab .tab-name')].map(t => t.textContent).join()), early = [r.status, !!(await d.page.$('#orgSwitch')), await tabs()];
      await p.supply(); await d.page.waitForSelector('#orgSwitch', { timeout: 40000 }); await d.page.waitForFunction(() => /Equipment/.test(document.getElementById('rolodex').innerText), null, { timeout: 40000 });
      ok('let in before any key has come: no team page offers itself to add to', r.status === 200 && early[1] && early[2] === 'Field,Settings,Team', early);
      await put(d, 'Key Light'); let got = false; for (let i = 0; i < 40 && !got; i++) { await sleep(250); await p.sync(); for (const rec of Object.values(p.recs)) { const o = await p.openRec(rec).catch(() => null); if (o && JSON.stringify(o).includes('Key Light')) got = true; } }
      ok('…and once they come, what is added is the team’s', got); await d.ctx.close();
    });
    await part('removed, and left', async T => {
      const d = await T.member('gone@example.com'); await put(d, 'Goner’s Light');
      const got = await T.sees('Goner’s Light'); await T.a.page.evaluate(async () => { const m = O.team.members().find(x => x.email === 'gone@example.com'); await O.team.admin.remove(m.mid); await O.settle(); }); await sleep(800);
      ok('a member who is removed after adding an item: the item stays with the team', got && (await T.sees('Goner’s Light', 300)));
      const e = await T.member('left@example.com'); await put(e, 'Leaver’s Stand'); const g2 = await T.sees('Leaver’s Stand');
      await e.page.evaluate(() => import('./js/org/space.js').then(m => m.leave().done)); await sleep(1500);
      ok('…and the same for one who leaves', g2 && (await T.sees('Leaver’s Stand', 300)));
    });
  } finally { await browser.close(); await org.stop(); }
})();
