const { chromium } = require('playwright');
const { acceptTerms, openSetting } = require('../helpers.cjs');
const fs = require('fs');
const { spawnSync } = require('child_process');
const ROOT = process.env.VDEX_ROOT;
const swPath = ROOT + '/sw.js', verPath = ROOT + '/js/version.js', laterPath = ROOT + '/later-page.html', laterJs = ROOT + '/js/later-page.js', utilPath = ROOT + '/js/util.js';
const origSw = fs.readFileSync(swPath, 'utf8'), origVer = fs.readFileSync(verPath, 'utf8'), origUtil = fs.readFileSync(utilPath, 'utf8');
const tcPath = ROOT + '/js/pages/tcnotes.js', tcHeld = tcPath + '.held';
const restore = () => { fs.writeFileSync(swPath, origSw); fs.writeFileSync(verPath, origVer); fs.writeFileSync(utilPath, origUtil); fs.rmSync(laterPath, { force: true }); fs.rmSync(laterJs, { force: true }); if (fs.existsSync(tcHeld)) fs.renameSync(tcHeld, tcPath); };
process.on('exit', restore);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' })); // no live weather calls in tests
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
  const asks = []; let refuse = false; // the browser's own questions (confirm): what each said; refused while a case sets refuse
  page.on('dialog', d => { asks.push(d.message()); (refuse ? d.dismiss() : d.accept()).catch(() => {}); });
  // A deploy stamps its build into js/version.js as well as into sw.js (tools/stamp-build.mjs): the page knows its own build.
  const stampVer = (build, text = origVer) => text.replace("export const BUILD = 'dev';", `export const BUILD = '${build}';`);
  await page.goto(process.env.VDEX_URL || 'http://localhost:8123/'); await page.waitForSelector('#rolodex .drum-btn');
  await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 20000 });
  const keys1 = await page.evaluate(() => caches.keys());
  ok('service worker installed with the dev cache', keys1.includes('logi-dev'), keys1.join(','));
  const cached = await page.evaluate(async () => (await (await caches.open('logi-dev')).keys()).length);
  ok('all app files precached', cached >= 48, cached + ' entries');
  ok('no "updated" bar on a fresh install', (await page.locator('.update-bar').count()) === 0);
  // A page this installed build does not hold: a newer build added it, and a link to it is opened before this copy has
  // updated. The worker asks the server for it; only an address the server has nothing for, or no connection, gets the app.
  const base = process.env.VDEX_URL || 'http://localhost:8123/';
  // The later page has a script of its own, which needs something the later build added to a module this build
  // also holds (js/util.js, here with one more export on the server than in the installed copy).
  fs.writeFileSync(laterPath, '<!doctype html><meta charset="utf-8"><title>A later page</title><p id="later">Added by a later build.</p><script type="module" src="js/later-page.js"></script>');
  fs.writeFileSync(laterJs, "import { h, brandNew } from './util.js';\ndocument.getElementById('later').dataset.ran = brandNew;\ndocument.body.append(h('p', null, 'The later page ran.'));\n");
  fs.writeFileSync(utilPath, origUtil + "\nexport const brandNew = 'with the later build';\n");
  const other = await ctx.newPage();
  const seen = () => other.evaluate(async () => ({ title: document.title, own: !!document.getElementById('later'), ran: (document.getElementById('later') || { dataset: {} }).dataset.ran || '', app: !!document.getElementById('rolodex'), controlled: !!navigator.serviceWorker.controller, hash: location.hash, kept: (await (await caches.open('logi-dev')).keys()).filter(r => /later-page|no-such-page/.test(r.url)).length }));
  await other.goto(base + 'later-page.html#1.abc'); await sleep(300);
  const later = await seen();
  ok('a page the installed build does not hold is fetched from the server and shown as itself, not replaced by the app, with the link’s fragment still in the address', later.controlled && later.title === 'A later page' && later.own && !later.app && later.hash === '#1.abc', JSON.stringify(later));
  ok('…what that page loads comes from the server too, so its script runs with the later build’s modules, not with the installed ones', later.ran === 'with the later build', JSON.stringify(later));
  ok('…and neither the page nor anything it loaded is added to the offline copy, which stays one build’s files', later.kept === 0 && (await page.evaluate(async () => (await (await caches.open('logi-dev')).keys()).length)) === cached, JSON.stringify(later));
  await other.goto(base + 'no-such-page.html'); await other.waitForSelector('#rolodex .drum-btn', { timeout: 20000 }).catch(() => {});
  const none = await seen();
  ok('an address the server has no page for still opens the app', none.controlled && none.title === 'Vdex' && none.app && none.kept === 0, JSON.stringify(none));
  // …but only at the app's own address can the app's page find its files: an address in a folder the site has no page
  // for goes to the app's address, instead of showing a bare page whose buttons do nothing.
  const nested = [];
  for (const a of ['help/', 'docs/getting-started.html']) { await other.goto(base + a).catch(() => {}); const drawn = await other.waitForSelector('#rolodex .drum-btn', { timeout: 8000 }).then(() => true, () => false); nested.push(`${a} → ${drawn ? 'the app' : 'a bare page'} at ${other.url().replace(base, '/')}`); }
  ok('an address in a folder the site has no page for ends at Vdex itself, drawn and usable', nested.every(n => / → the app at \/$/.test(n)), nested.join(' | '));
  await ctx.setOffline(true);
  await other.goto(base + 'help/').catch(() => {}); const nestedOff = (await other.waitForSelector('#rolodex .drum-btn', { timeout: 8000 }).then(() => true, () => false)) && other.url() === base;
  await ctx.setOffline(false);
  ok('…also with no connection', nestedOff, other.url());
  await ctx.setOffline(true);
  await other.goto(base + 'later-page.html').catch(() => {}); await other.waitForSelector('#rolodex .drum-btn', { timeout: 20000 }).catch(() => {});
  const cut = await seen().catch(e => ({ error: e.message }));
  await ctx.setOffline(false);
  ok('…and so does that later page while there is no connection', cut.title === 'Vdex' && cut.app && !cut.own, JSON.stringify(cut));
  await other.close(); fs.rmSync(laterPath, { force: true }); fs.rmSync(laterJs, { force: true }); fs.writeFileSync(utilPath, origUtil);
  ok('…while this build’s own pages keep its own copy of that module', !/brandNew/.test(await page.evaluate(() => fetch('js/util.js').then(r => r.text()))));
  // The offline copy gone (the next cases show one way it goes): the next start with a connection puts back what it
  // fetches, the app's own page among it, so that Vdex opens again without one. (On a page of its own: a start with
  // no connection logs the requests that fail, which are not errors of the app.)
  const lost = await ctx.newPage();
  const held = () => lost.evaluate(async () => { const keys = (await (await caches.open('logi-dev')).keys()).map(r => new URL(r.url).pathname); return { files: keys.length, page: keys.filter(k => /\/(index\.html)?$/.test(k)).length }; });
  await lost.goto(base); await lost.waitForSelector('#rolodex .drum-btn');
  await lost.evaluate(() => caches.delete('logi-dev'));
  await lost.reload(); await lost.waitForSelector('#rolodex .drum-btn'); await sleep(800);
  const refilled = await held();
  await ctx.setOffline(true);
  const offline = await lost.reload().then(async () => { await lost.waitForSelector('#rolodex .drum-btn', { timeout: 15000 }); return 'opened'; }).catch(e => String(e.message).split('\n')[0]);
  await ctx.setOffline(false);
  ok('after the offline copy was lost, a start with a connection keeps the app’s own page again with the files it fetched', refilled.page >= 1 && refilled.files > 20, JSON.stringify(refilled));
  ok('…so the next start without a connection opens Vdex', offline === 'opened', offline);
  await lost.close();

  // An older worker that wakes while a new build installs. This runs on an address of its own (the same files on
  // another port, which the browser takes for another site, with its own worker and offline copy), where the server
  // can be told to answer slowly: the new build's install then lasts long enough to be met half-way.
  const { serve } = await import('../lib.mjs');
  const files = await serve(ROOT), answer = files.listeners('request')[0]; files.close();
  // Its worker script is answered from here, so a build deployed on this site is never seen by the other one.
  let slow = 0, swNow = origSw, buildNow = 'dev', down = false; // down: the server cannot be reached (it drops every connection)
  // asked: every file it was asked for. stuck: one file whose nth request from then on gets no answer (stuck.at: when it came).
  const asked = []; let stuck = null;
  const slowSite = require('http').createServer((req, res) => {
    if (down) return req.socket.destroy();
    if (/^\/sw\.js(\?|$)/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); return res.end(swNow); }
    const file = req.url.split('?')[0]; asked.push(file);
    if (stuck && file === stuck.file && !--stuck.nth) { stuck.at = Date.now(); return; }
    if (file === '/js/version.js') return setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(stampVer(buildNow)); }, slow); // stamped with the build, as a deploy does
    setTimeout(() => answer(req, res), slow);
  });
  await new Promise(r => slowSite.listen(0, '127.0.0.1', r));
  const site = `http://localhost:${slowSite.address().port}/`;
  const ctx2 = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx2.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); }); await ctx2.addInitScript(acceptTerms());
  const p2 = await ctx2.newPage(); p2.on('dialog', d => d.accept());
  await p2.goto(site); await p2.waitForSelector('#rolodex .drum-btn'); await p2.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 20000 });
  const SHELL = [...origSw.match(/const SHELL = \[([\s\S]*?)\n\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  // How many of the build's files its cache lacks (-1: there is no such cache).
  const missing = name => p2.evaluate(async ([n, shell]) => { if (!(await caches.has(n))) return -1; const have = new Set((await (await caches.open(n)).keys()).map(r => r.url)); return shell.filter(f => !have.has(new URL(f, location.origin + '/').href)).length; }, [name, SHELL]);
  const cdp = await ctx2.newCDPSession(p2); await cdp.send('ServiceWorker.enable');
  // deploy: a new build number on the server, found by the page; the install has begun once the new cache exists
  const until = async (ms, test) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await test()) return true; await sleep(100); } return false; };
  const deploy = async (build, list = null, pg = p2, orgList = null) => {
    swNow = origSw.replace("const BUILD = 'dev';", `const BUILD = '${build}';`); buildNow = build;
    if (list) swNow = swNow.replace(/const SHELL = \[[\s\S]*?\n\];/, () => `const SHELL = [\n  ${list.map(f => `'${f}'`).join(', ')},\n];`);
    if (orgList) swNow = swNow.replace(/const ORG_SHELL = \[[\s\S]*?\n\];/, () => `const ORG_SHELL = [\n  ${orgList.map(f => `'${f}'`).join(', ')},\n];`);
    slow = 1500;
    await pg.evaluate(() => { navigator.serviceWorker.getRegistration().then(r => r.update()); });
    return until(15000, () => pg.evaluate(async n => (await caches.has(n)) && !!(await navigator.serviceWorker.getRegistration()).installing, 'logi-' + build));
  };
  // …and it has taken over once the cache of the build before it is gone (a worker drops the old caches as it takes
  // over). The page's own "cleanup" goes out 3 s after that; what is missing is then waited for, for a while.
  const settled = async build => {
    slow = 0;
    await until(30000, () => p2.evaluate(async n => (await caches.keys()).every(k => k === n || k === 'logi-share'), 'logi-' + build));
    await until(12000, async () => (await missing('logi-' + build)) === 0);
  };
  const startMissing = await missing('logi-dev');
  await sleep(3500); // (the page's "cleanup" after its own first take-over has gone out by now)
  await cdp.send('ServiceWorker.stopAllWorkers'); // the browser puts an idle worker to sleep after half a minute
  const begun = await deploy('test0');
  const fetching = await p2.evaluate(() => Promise.all([import('./js/update.js'), import('./js/pages/settings.js')]).then(([m, sp]) => ({ coming: m.updateState().coming, line: sp.updatePanel().el.textContent })));
  ok('while a new build is still being fetched, About & Licence says a new version is downloading, not “Up to date”', begun && fetching.coming === true && /A new version is downloading/.test(fetching.line) && !/Up to date/.test(fetching.line), JSON.stringify(fetching));
  await p2.evaluate(() => fetch('js/pages/crew.js').then(r => r.text())); await sleep(400); // a first tap on Crew: the sleeping worker wakes to answer it, and tidies up
  const during = (await p2.evaluate(() => caches.keys())).sort().join();
  ok('a worker that wakes while a newer build is installing leaves that build’s half-filled cache alone', startMissing === 0 && begun && during === 'logi-dev,logi-test0', `${startMissing} missing at the start; install begun: ${begun}; caches then: ${during}`);
  // the same for the page's "cleanup", which goes to whichever worker answers for it
  await p2.evaluate(() => navigator.serviceWorker.controller.postMessage('cleanup')); await sleep(400);
  const during2 = (await p2.evaluate(() => caches.keys())).sort().join();
  ok('…also when the page asks it to tidy up at that moment', during2 === 'logi-dev,logi-test0', during2);
  await settled('test0');
  const took = { missing: await missing('logi-test0'), old: await missing('logi-dev') };
  ok('…and the new build takes over with its whole offline copy', took.missing === 0 && took.old === -1, JSON.stringify(took));
  // A worker from before that rule (the one published until now) deletes the new build's cache at that moment. This
  // build cannot stop it, so it puts back afterwards what is missing: here the cache is deleted for it mid-install.
  const begun2 = await deploy('test00');
  const deleted = await p2.evaluate(() => caches.delete('logi-test00')); await sleep(200);
  await settled('test00');
  const healed = { missing: await missing('logi-test00'), page: await p2.evaluate(async () => ((await caches.has('logi-test00')) ? (await (await caches.open('logi-test00')).keys()).filter(r => /\/(index\.html)?$/.test(new URL(r.url).pathname)).length : 0)) };
  ok('a new build whose cache was deleted while it installed puts back what is missing once it has taken over: every file, the app’s own page among them', begun2 && deleted && healed.missing === 0 && healed.page >= 1, JSON.stringify([begun2, deleted, healed]));
  await p2.reload(); await p2.waitForSelector('#rolodex .drum-btn');
  await ctx2.setOffline(true);
  const cut2 = await p2.reload().then(async () => { await p2.waitForSelector('#rolodex .drum-btn', { timeout: 15000 }); await p2.evaluate(() => window.logiGo('venues')); await p2.waitForSelector('.page-card[aria-label="Venues"]', { timeout: 8000 }); return 'opened, and a section not opened before came up'; }).catch(e => String(e.message).split('\n')[0]);
  await ctx2.setOffline(false);
  ok('…so after that update Vdex opens without a connection, with the sections that were never opened', /^opened/.test(cut2), cut2);
  // The same with Vdex closed while the new build installs (the tap that woke the old worker was the last thing done
  // in it). No page is left to ask for a tidy, and none makes a request, so the new build has to make itself whole as
  // it takes over. Watched from a page of the site that is not the app and asks the worker for nothing (an address
  // the site's own Worker answers).
  // The worker in the repository lists fewer files than a deploy's does (tools/stamp-build.mjs writes the whole list
  // at each deploy). This build lists every script, as a deployed one does, so that what it puts back is enough to
  // start from with nothing else in the cache. Every script is on one of the worker's two lists, as a deploy sorts
  // them: the files of Vdex for Organisations on ORG_SHELL, which a device in no team (this one) never keeps, and
  // everything else on SHELL.
  const scripts = dir => fs.readdirSync(`${ROOT}/${dir}`).flatMap(n => (fs.statSync(`${ROOT}/${dir}/${n}`).isDirectory() ? scripts(`${dir}/${n}`) : n.endsWith('.js') ? [`${dir}/${n}`] : []));
  const isOrg = f => /^(js\/org\/|(js\/pages\/team\.js|js\/zip-write\.js)$)/.test(f);
  const WHOLE = [...new Set([...SHELL, ...scripts('js')])].filter(f => !isOrg(f)), ORG_WHOLE = scripts('js').filter(isOrg);
  const watcher = await ctx2.newPage(); await watcher.goto(site + 'licence/web/status');
  const lacks = name => watcher.evaluate(async ([n, shell]) => { if (!(await caches.has(n))) return -1; const have = new Set((await (await caches.open(n)).keys()).map(r => r.url)); return shell.filter(f => !have.has(new URL(f, location.origin + '/').href)).length; }, [name, WHOLE]);
  const kept = (name, list) => watcher.evaluate(async ([n, files]) => { if (!(await caches.has(n))) return -1; const have = new Set((await (await caches.open(n)).keys()).map(r => r.url)); return files.filter(f => have.has(new URL(f, location.origin + '/').href)).length; }, [name, list]);
  const begun3 = await deploy('test000', WHOLE, p2, ORG_WHOLE);
  const deleted3 = await p2.evaluate(() => caches.delete('logi-test000'));
  await p2.close(); slow = 0;
  const took3 = await until(30000, async () => !(await watcher.evaluate(() => caches.keys())).includes('logi-test00')); // it has taken over: the cache of the build before is gone
  await sleep(1500);
  const closed = await lacks('logi-test000'), orgKept = await kept('logi-test000', ORG_WHOLE);
  const cdp2 = await ctx2.newCDPSession(watcher); await cdp2.send('ServiceWorker.enable');
  await cdp2.send('ServiceWorker.stopAllWorkers'); await sleep(400); // the idle worker is put to sleep; the next start wakes it
  down = true;
  const opens = (pg, how, section, label) => how().then(async () => { await pg.waitForSelector('#rolodex .drum-btn', { timeout: 15000 }); await pg.evaluate(id => window.logiGo(id), section); await pg.waitForSelector(`.page-card[aria-label="${label}"]`, { timeout: 8000 }); return 'opened, and a section not opened before came up'; }).catch(e => String(e.message).split('\n')[0]);
  const p3 = await ctx2.newPage(); p3.on('dialog', d => d.accept());
  const cut3 = await opens(p3, () => p3.goto(site), 'insurance', 'Insurance');
  await p3.close();
  ok('a new build whose cache was deleted while it installed, with Vdex closed before it took over, has put every file back by itself as it took over', begun3 && deleted3 && took3 && closed === 0, JSON.stringify([begun3, deleted3, took3, closed]));
  ok('…so the next start, which has no connection, opens Vdex with the sections that were never opened', /^opened/.test(cut3), cut3);
  ok('…and that update fetched none of the files of Vdex for Organisations: this device is in no team', ORG_WHOLE.length > 0 && orgKept === 0, `${orgKept} of ${ORG_WHOLE.length} kept`);
  // A put-back that cannot be done for want of a connection is made good at the next start that has one: a tidy runs
  // each time a page is opened, not only when the worker starts. The offline copy is lost again and the worker put to
  // sleep; the next start has no connection (its tidy can fetch nothing); the start after that has one, with the same
  // worker still awake.
  await cdp2.send('ServiceWorker.stopAllWorkers'); await sleep(400);
  await watcher.evaluate(() => caches.delete('logi-test000'));
  const p4 = await ctx2.newPage();
  const lostStart = await p4.goto(site).then(() => 'opened', e => String(e.message).split('\n')[0]);
  await p4.close(); // (the browser's own error page would try again by itself once there is a connection)
  down = false;
  const p5 = await ctx2.newPage(); p5.on('dialog', d => d.accept());
  await p5.goto(site); await p5.waitForSelector('#rolodex .drum-btn', { timeout: 20000 });
  const again = await until(20000, async () => (await lacks('logi-test000')) === 0), left = await lacks('logi-test000');
  down = true;
  const cut4 = await opens(p5, () => p5.reload(), 'field', 'Field');
  // A start with no connection (the page came from the offline copy) checked nothing: it does not say "checked" with the time of that start.
  const offStart = await p5.evaluate(() => Promise.all([import('./js/update.js'), import('./js/pages/settings.js')]).then(async ([m, sp]) => { for (let i = 0; i < 40 && !m.updateState().failed; i++) await new Promise(r => setTimeout(r, 100)); return { line: sp.updatePanel().el.textContent, last: m.updateState().lastCheck }; }));
  ok('a start with no connection says it could not check for updates, not “Up to date · checked” at the time of that start', /Could not check for updates \(no connection\)/.test(offStart.line) && !/Up to date/.test(offStart.line) && offStart.last === 0, JSON.stringify(offStart));
  // found by the last check: …and once the connection is back it asks again by itself (the browser says "online"),
  // not ten minutes later: until then it went on saying it could not check, with the connection long back.
  down = false; await sleep(5200); // (a check that failed is not repeated within five seconds)
  const backBy = await p5.evaluate(() => Promise.all([import('./js/update.js'), import('./js/pages/settings.js')]).then(async ([m, sp]) => { window.dispatchEvent(new Event('online')); for (let i = 0; i < 80 && m.updateState().failed; i++) await new Promise(r => setTimeout(r, 100)); return { line: sp.updatePanel().el.textContent, failed: m.updateState().failed, last: m.updateState().lastCheck > 0 }; }));
  down = true;
  ok('…and when the connection comes back it checks again by itself and says up to date', !backBy.failed && backBy.last && /Up to date/.test(backBy.line) && !/Could not check/.test(backBy.line), JSON.stringify(backBy));
  // A check that cannot be made (the server cannot be reached) is not a check that found nothing.
  const cutOff = await p5.evaluate(() => Promise.all([import('./js/update.js'), import('./js/pages/settings.js')]).then(async ([m, sp]) => { const before = m.updateState().lastCheck; await new Promise(r => setTimeout(r, 1100)); const r = await m.checkForUpdates(); return { status: r.status, kept: m.updateState().lastCheck === before, line: sp.updatePanel().el.textContent }; }));
  down = false;
  ok('a check that cannot reach the server says it could not check, and keeps the time of the last check that got through', cutOff.status === 'offline' && /Could not check for updates \(no connection\)/.test(cutOff.line) && !/Up to date/.test(cutOff.line) && cutOff.kept, JSON.stringify(cutOff));
  const backOn = await p5.evaluate(() => Promise.all([import('./js/update.js'), import('./js/pages/settings.js')]).then(async ([m, sp]) => { const r = await m.checkForUpdates(); return { status: r.status, line: sp.updatePanel().el.textContent }; }));
  ok('…and the next check that gets through says up to date again', backOn.status === 'current' && /Up to date/.test(backOn.line), JSON.stringify(backOn));
  ok('a put-back that failed for want of a connection is tried again once there is one, by the same worker: the start with a connection ends with every file in the offline copy, not only the ones it asked for', lostStart !== 'opened' && again && left === 0, JSON.stringify([lostStart, again, left]));
  ok('…so Vdex then opens without a connection, with a section never opened', /^opened/.test(cut4), cut4);
  // A build found while the one before it is still taking over. That build's cache is deleted while it installs (as
  // above), so it asks for every file a second time as it takes over, and one of them gets no answer: the take-over
  // drags on. Meanwhile the next build is deployed, found, and installed whole. When the build before stops waiting
  // (it gives a put-back 20 seconds), it must not drop the next build's cache with the old ones: that build would
  // fetch every file again, or take over with no offline copy if the connection had gone by then.
  stuck = { file: '/js/pages/insurance.js', nth: 2 };
  const begun4 = await deploy('test4', WHOLE, p5);
  const deleted4 = await p5.evaluate(() => caches.delete('logi-test4')); slow = 0;
  const dragging = await until(30000, async () => !!stuck.at && [0, 1].includes(await lacks('logi-test4'))); // its put-back has every file but the one that does not come (which the page's own tidy may have fetched meanwhile)
  const from = asked.length;
  const begun5 = await deploy('test5', WHOLE, p5); slow = 0;
  const took5 = await until(40000, async () => (await watcher.evaluate(() => caches.keys())).every(k => k === 'logi-test5' || k === 'logi-share')); // the next build has taken over: every other cache is gone
  const waited = Date.now() - stuck.at, lacks5 = await lacks('logi-test5');
  // How often each file of the build was asked for since it was deployed (not the stuck one: a tidy may ask for it again).
  const whole5 = WHOLE.map(f => new URL(f, site).pathname).filter(f => f !== stuck.file), since = asked.slice(from), times = whole5.map(f => since.filter(a => a === f).length);
  ok('a take-over whose put-back gets no answer for a file stops waiting for it after 20 seconds, so the page’s requests, and the next build, are not held up for as long as that file takes', begun4 && deleted4 && dragging && took5 && waited > 15000 && waited < 35000, JSON.stringify([begun4, deleted4, dragging, took5, waited]));
  ok('…and a build that was found and installed during that wait keeps its offline copy: the build before does not drop it with the old ones, so no file is fetched a second time', begun5 && took5 && lacks5 === 0 && times.every(n => n === 1), JSON.stringify([begun5, took5, lacks5, times.filter(n => n !== 1).length + ' of ' + whole5.length + ' files not asked for exactly once']));
  await ctx2.close(); slowSite.close();
  fs.writeFileSync(verPath, stampVer('test1', origVer.replace(/VERSION = '[^']+'/, "VERSION = '9.9.9'")));
  const served = await page.evaluate(() => fetch('js/version.js', { cache: 'no-store' }).then(r => r.text()));
  ok('cache-first: a changed file on the server is not mixed into the running version', !/9\.9\.9/.test(served) && /VERSION = /.test(served));
  const plain = await page.evaluate(() => import('./js/update.js').then(m => m.checkForUpdates()));
  ok('a check with no new build says current', plain.status === 'current', JSON.stringify(plain));
  fs.writeFileSync(swPath, origSw.replace("const BUILD = 'dev';", "const BUILD = 'test1';"));
  const result = await page.evaluate(() => import('./js/update.js').then(m => m.checkForUpdates()));
  ok('a new build on the server is found and installed in the background', result.status === 'ready', JSON.stringify(result));
  await page.waitForSelector('.update-bar', { timeout: 15000 });
  ok('the "Vdex has been updated" bar appears', /updated/.test(await page.locator('.update-bar').innerText()));
  // On a phone the bar has the screen's width to lay out in, and it is never over a sheet's buttons or a walkthrough's.
  await page.setViewportSize({ width: 360, height: 640 }); await sleep(200);
  const barBox = await page.locator('.update-bar').boundingBox();
  const shown = () => page.evaluate(() => getComputedStyle(document.querySelector('.update-bar')).display !== 'none');
  await page.evaluate(() => import('./js/util.js').then(u => { window.__sheet = u.sheet('A sheet', document.createElement('p')); })); await sleep(150);
  const underSheet = await shown();
  await page.evaluate(() => window.__sheet.close());
  await page.evaluate(() => import('./js/tour.js').then(t => { window.__stopTour = t.runTour([{ title: 'A card', text: 'With Next under it.' }]); })); await sleep(300);
  const underTour = await shown();
  await page.evaluate(() => window.__stopTour()); await sleep(150);
  ok('at phone width the update bar is two rows, not three, and inside the screen', !!barBox && barBox.height <= 110 && barBox.x >= 0 && barBox.x + barBox.width <= 360, JSON.stringify(barBox));
  ok('…and it is out of the way while a sheet or a walkthrough is open, and back afterwards', underSheet === false && underTour === false && (await shown()) === true, JSON.stringify([underSheet, underTour]));
  await page.setViewportSize({ width: 420, height: 860 });
  await sleep(3600);
  const keys2 = await page.evaluate(() => caches.keys());
  ok('new cache in place, old one removed', keys2.includes('logi-test1') && !keys2.includes('logi-dev'), keys2.join(','));
  await page.evaluate(() => window.logiGo('settings')); await sleep(400);
  await openSetting(page, 'About & Licence');
  const about = await page.locator('details.settings-section:has(> summary:has-text("About"))').innerText();
  ok('Settings → General → About & Licence offers the reload', /new version has been downloaded/i.test(about) && /Reload now/.test(about));
  // Updates are a block of their own in About & Licence (1.7.11): headed, right under the version line and above the
  // licence, with its main button first and prominent.
  const updBlock = () => page.evaluate(() => { const sec = [...document.querySelectorAll('details.settings-section')].find(d => /About/.test(d.querySelector('summary').textContent)); const box = sec && sec.querySelector('.updates-box'); if (!box) return null; const stack = box.parentElement, kids = [...stack.children], slot = stack.querySelector('.licence-slot'); return { head: box.querySelector('h3') && box.querySelector('h3').textContent, named: box.getAttribute('aria-labelledby') === box.querySelector('h3').id, afterVersion: /^Vdex /.test(kids[kids.indexOf(box) - 1].textContent), aboveLicence: !!slot && kids.indexOf(box) < kids.indexOf(slot), buttons: [...box.querySelectorAll('button')].map(b => ({ text: b.textContent, primary: b.classList.contains('primary') })) }; });
  const ub1 = await updBlock();
  ok('…in its own Updates block, under the version line and above the licence, with Reload now as its main button', !!ub1 && ub1.head === 'Updates' && ub1.named && ub1.afterVersion && ub1.aboveLicence && ub1.buttons.length === 1 && ub1.buttons[0].primary && /Reload now/.test(ub1.buttons[0].text), JSON.stringify(ub1));
  // A section that cannot be loaded while a new version is waiting (the new files may not fit the ones running): the
  // cure is to reload, not the connection.
  fs.renameSync(tcPath, tcHeld);
  await page.evaluate(async () => {
    for (const k of await caches.keys()) { const c = await caches.open(k); for (const r of await c.keys()) if (/\/js\/pages\/tcnotes\.js$/.test(r.url)) await c.delete(r); }
    window.__toasts = []; new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent); }))).observe(document.body, { childList: true, subtree: true });
  });
  const errs = errors.length;
  await page.evaluate(() => window.logiGo('tcnotes')); await sleep(1000);
  const saidTc = await page.evaluate(() => window.__toasts.join(' | '));
  fs.renameSync(tcHeld, tcPath); errors.splice(errs); // the failed load's own console line
  ok('a section that cannot be loaded once a new version is waiting says to reload, not to check the connection', /Vdex has been updated: reload to open that section/.test(saidTc) && !/Check the connection/.test(saidTc), saidTc);
  await page.screenshot({ path: process.env.S + '/update-bar.png' });
  await page.locator('.update-bar button', { hasText: 'Reload' }).click();
  await page.waitForLoadState('domcontentloaded'); await page.waitForSelector('#rolodex .drum-btn');
  const served2 = await page.evaluate(() => fetch('js/version.js').then(r => r.text()));
  ok('after the reload the new files are served', /9\.9\.9/.test(served2));
  ok('no bar after reloading into the new version', (await page.locator('.update-bar').count()) === 0);
  await page.evaluate(() => window.logiGo('settings')); await sleep(400);
  await openSetting(page, 'About & Licence');
  const about2 = await page.locator('details.settings-section:has(> summary:has-text("About"))').innerText();
  ok('About shows the running version is up to date', /Up to date/.test(about2) && /9\.9\.9/.test(about2));
  const ub2 = await updBlock();
  ok('…and “🔄 Check for updates” is the Updates block’s main button, prominent', !!ub2 && ub2.head === 'Updates' && ub2.afterVersion && ub2.aboveLicence && ub2.buttons.length === 1 && ub2.buttons[0].primary && ub2.buttons[0].text === '🔄 Check for updates', JSON.stringify(ub2));
  for (const w of [360, 1280]) { await page.setViewportSize({ width: w, height: 900 }); await sleep(200); await page.locator('.updates-box').scrollIntoViewIfNeeded(); const bx = await page.locator('.updates-box').boundingBox(), bt = await page.locator('.updates-box button').boundingBox(); ok(`…which fits the screen ${w} px wide`, !!bx && !!bt && bx.x >= 0 && bx.x + bx.width <= w && bt.x + bt.width <= bx.x + bx.width && (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), JSON.stringify([bx, bt])); if (process.env.S) await page.screenshot({ path: `${process.env.S}/updates-${w}.png` }); }
  await page.setViewportSize({ width: 420, height: 860 });
  // A build that takes over while the lock screen is up at a start. Every device has a PIN, and the app (with its
  // listener for a take-over) starts only once the PIN is in: the old page must still learn of the new build.
  await page.evaluate(() => import('./js/lock.js').then(l => l.setPin('246810'))); await page.waitForFunction(() => !!localStorage.getItem('logi-vault'), null, { timeout: 60000 });
  fs.writeFileSync(swPath, origSw.replace("const BUILD = 'dev';", "const BUILD = 'test2';"));
  fs.writeFileSync(verPath, stampVer('test2', origVer.replace(/VERSION = '[^']+'/, "VERSION = '9.9.10'")));
  await page.reload(); await page.waitForSelector('.lock');
  await page.evaluate(() => { navigator.serviceWorker.getRegistration().then(r => r.update()); });
  const until2 = async (ms, test) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await test()) return true; await sleep(100); } return false; };
  const tookOver = await until2(30000, () => page.evaluate(async () => { const ks = await caches.keys(); return ks.includes('logi-test2') && !ks.includes('logi-test1') && !!navigator.serviceWorker.controller && navigator.serviceWorker.controller.state === 'activated'; }));
  await sleep(600);
  const lockedStill = (await page.locator('.lock').count()) === 1 && (await page.locator('.update-bar').count()) === 0;
  await page.keyboard.type('246810'); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 });
  const told = await page.waitForSelector('.update-bar', { timeout: 8000 }).then(() => true, () => false);
  const state = await page.evaluate(() => import('./js/update.js').then(m => ({ ready: m.updateState().ready, version: m.updateState().version })));
  ok('a new build that took over while the lock screen was up is announced once the PIN is in: the update bar shows and the old page says a reload is waiting', tookOver && lockedStill && told && state.ready === true && state.version === '9.9.9', JSON.stringify([tookOver, lockedStill, told, state]));
  // Reload asks first when a note is being written on the page: its text is in no form, and a reload would lose it.
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(500);
  await page.locator('.tc-compose').fill('Take 3 is the keeper'); await sleep(100);
  refuse = true; asks.length = 0;
  await page.evaluate(() => import('./js/update.js').then(m => { setTimeout(() => m.reloadNow(), 0); })); await sleep(900);
  refuse = false;
  const keptNote = await page.locator('.tc-compose').inputValue().catch(() => '(the page reloaded)');
  ok('Reload asks before it loses a note that is being written, and leaves it alone when the answer is no', asks.some(a => /typed and not saved/.test(a)) && keptNote === 'Take 3 is the keeper', JSON.stringify([asks, keptNote]));
  if (await page.locator('.lock').count()) { await page.keyboard.type('246810'); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); } // (a page that reloaded without asking)
  else { await page.locator('.tc-compose').fill(''); await sleep(100); if (await page.locator('.update-bar button', { hasText: 'Reload' }).count()) await page.locator('.update-bar button', { hasText: 'Reload' }).click(); else await page.reload(); await page.waitForSelector('.lock'); await page.keyboard.type('246810'); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 }); }
  await sleep(1500);
  const after = await page.evaluate(() => import('./js/update.js').then(m => ({ ready: m.updateState().ready, version: m.updateState().version, build: m.updateState().build })));
  ok('…and after the reload the page is the new build, with no bar', after.version === '9.9.10' && after.build === 'test2' && after.ready === false && (await page.locator('.update-bar').count()) === 0, JSON.stringify(after));
  ok('no page errors or CSP violations', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  // The stamp a deploy puts on these two files (tools/stamp-build.mjs), run here on the scratch copy.
  restore();
  const stamp = () => spawnSync(process.execPath, [ROOT + '/tools/stamp-build.mjs'], { env: { ...process.env, BUILD_SHA: 'abc1234def', GITHUB_SHA: '' }, encoding: 'utf8' });
  const good = stamp(), sw1 = fs.readFileSync(swPath, 'utf8'), ver1 = fs.readFileSync(verPath, 'utf8');
  ok('stamping a deploy writes the build into both files and lists the published files for offline use, the newest pages and modules among them', good.status === 0 && sw1.includes("const BUILD = 'abc1234';") && ver1.includes("export const BUILD = 'abc1234';") && ["'shared.html'", "'js/menu.js'", "'js/search.js'", "'js/roles.js'", "'js/role-picker.js'"].every(f => sw1.includes(f)), (good.stdout + good.stderr).trim());
  // The two lists: the files of Vdex for Organisations are on ORG_SHELL and nowhere on SHELL, and no file is on both.
  const listIn = (text, name) => [...text.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const shell1 = listIn(sw1, 'SHELL'), org1 = listIn(sw1, 'ORG_SHELL'), orgFile = f => /^(js\/org\/|(js\/pages\/team\.js|js\/zip-write\.js|org-terms\.html|org-privacy\.html)$)/.test(f);
  ok('…with the files of Vdex for Organisations on a list of their own, and none of them on the list everyone downloads', org1.includes('js/org/proto.js') && org1.every(orgFile) && !shell1.some(orgFile) && !org1.some(f => shell1.includes(f)) && scripts('js').every(f => (orgFile(f) ? org1 : shell1).includes(f)), `ORG_SHELL: ${org1.join(', ')}`);
  fs.writeFileSync(swPath, origSw.replace('const ORG_SHELL = [', 'const ORG_FILES = [')); fs.writeFileSync(verPath, origVer);
  const bad2 = stamp();
  ok('…and a worker with no second list to stamp stops the deploy too', bad2.status === 1 && /ORG_SHELL list in sw\.js/.test(bad2.stderr) && !fs.readFileSync(swPath, 'utf8').includes('abc1234'), `exit ${bad2.status}: ${(bad2.stdout + bad2.stderr).trim()}`);
  fs.writeFileSync(swPath, origSw.replace('const SHELL = [', 'const FILES = [')); fs.writeFileSync(verPath, origVer);
  const bad = stamp();
  ok('…and when a line it stamps is no longer there, it stops with an error and writes nothing, instead of publishing a half-stamped build', bad.status === 1 && /SHELL list in sw\.js/.test(bad.stderr) && fs.readFileSync(verPath, 'utf8') === origVer && !fs.readFileSync(swPath, 'utf8').includes('abc1234'), `exit ${bad.status}: ${(bad.stdout + bad.stderr).trim()}`);
  restore();
  sameBuild();
  await updatesFromTheCopy();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });

// An update takes the files that have not changed from the copy already on the device (SUMS in sw.js, written by
// tools/stage-site.mjs). Run on the site as a deploy makes it, stamped, staged and without its comments, at an address
// of its own.
async function updatesFromTheCopy() {
  const path = require('path'), http = require('http'), crypto = require('crypto');
  const lab = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vdex-update-')), live = lab + '/live';
  for (const n of fs.readdirSync(ROOT)) if (/^(js|vendor|icons|tools|\.well-known)$|\.(html|css|webmanifest)$|^sw\.js$/.test(n)) fs.cpSync(`${ROOT}/${n}`, `${lab}/${n}`, { recursive: true });
  fs.mkdirSync(lab + '/cloudflare'); fs.symlinkSync(path.resolve(__dirname, '../../cloudflare/node_modules'), lab + '/cloudflare/node_modules', 'junction'); // (esbuild, for the comments)
  const edit = (f, fn) => fs.writeFileSync(`${lab}/${f}`, fn(fs.readFileSync(`${lab}/${f}`, 'utf8')));
  // publish: the site as it stands in lab, under a build number
  const publish = build => {
    for (const [tool, ...args] of [['stamp-build.mjs'], ['stage-site.mjs', 'live', '--no-comments']]) { const r = spawnSync(process.execPath, [`${lab}/tools/${tool}`, ...args], { env: { ...process.env, BUILD_SHA: build + 'def', GITHUB_SHA: '' }, encoding: 'utf8' }); if (r.status) throw new Error(r.stdout + r.stderr); }
  };
  const swNow = () => fs.readFileSync(live + '/sw.js', 'utf8'), listIn = name => [...swNow().match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const { serve } = await import('../lib.mjs'), files = await serve(live), answer = files.listeners('request')[0]; files.close();
  let asked = [], held = null, down = false; // held: a file whose answer waits, its connection open, until held is null again
  const server = http.createServer((req, res) => {
    if (down) return req.socket.destroy();
    const f = req.url.split('?')[0]; asked.push(f);
    if (f !== held) return answer(req, res);
    const wait = setInterval(() => { if (f !== held) { clearInterval(wait); answer(req, res); } }, 50);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const site = `http://localhost:${server.address().port}/`, browser = await chromium.launch();
  const until = async (ms, test) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await test().catch(() => false)) return true; await sleep(100); } return false; };
  const device = async team => {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } }); await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); }); await ctx.addInitScript(acceptTerms());
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    const page = await ctx.newPage(), d = { ctx, page };
    d.has = build => page.evaluate(async b => ((await caches.has('logi-' + b)) ? (await (await caches.open('logi-' + b)).keys()).length : -1), build);
    // the files of a build's cache that are missing, or not byte for byte the published ones
    d.wrong = async build => {
      const have = new Map(await page.evaluate(async b => { const c = await caches.open('logi-' + b), out = []; for (const q of await c.keys()) out.push([new URL(q.url).pathname, [...new Uint8Array(await crypto.subtle.digest('SHA-256', await (await c.match(q)).arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('')]); return out; }, build));
      return [...listIn('SHELL'), ...(team ? listIn('ORG_SHELL') : [])].filter(f => have.get('/' + f.replace(/^\.\/$/, '')) !== crypto.createHash('sha256').update(fs.readFileSync(`${live}/${f === './' ? 'index.html' : f}`)).digest('hex')).concat([...have.keys()].filter(k => !team && k.startsWith('/js/org/')));
    };
    d.look = () => page.evaluate(() => { navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => {}); });
    d.taken = build => until(40000, async () => (await page.evaluate(async b => { const r = await navigator.serviceWorker.getRegistration(), w = navigator.serviceWorker.controller; return !r.installing && !r.waiting && !!w && w.state === 'activated' && (await caches.keys()).filter(k => /^logi-/.test(k) && !/^logi-(org|share)$/.test(k)).join() === 'logi-' + b; }, build)));
    d.opens = async section => { down = true; const r = await page.goto(site).then(async () => { await page.waitForSelector('#rolodex .drum-btn', { timeout: 15000 }); await page.evaluate(s => window.logiGo(s), section); await page.waitForSelector('.page-card', { timeout: 8000 }); return true; }).catch(() => false); down = false; return r; };
    await page.goto(site); await page.waitForSelector('#rolodex .drum-btn'); await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 30000 });
    if (team) { await page.evaluate(() => caches.open('logi-org').then(() => navigator.serviceWorker.controller.postMessage('org'))); const n = listIn('SHELL').length + listIn('ORG_SHELL').length, b = /const BUILD = '(\w+)'/.exec(swNow())[1]; await until(30000, async () => (await d.has(b)) === n); }
    await sleep(3500); asked = []; // (the page's own "cleanup" has gone out)
    return d;
  };
  const nl = "\nvoid 'a fix';\n", pages = () => ['/', ...listIn('SHELL').filter(f => f.endsWith('.html')).map(f => '/' + f)];
  const got = () => asked.filter(f => f !== '/sw.js' && !/^\/(licence|org|google|ical)/.test(f)).sort(), same = (a, b) => JSON.stringify(a) === JSON.stringify([...b].sort());
  try {
    // The first build here has the worker as it was before the sums: what an app installed until now meets.
    publish('1111111');
    const before = "self.addEventListener('install', e => {\n  e.waitUntil(caches.open(CACHE).then(async c => c.addAll((await wanted()).map(u => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));\n});\n";
    fs.writeFileSync(live + '/sw.js', swNow().replace(/const SUMS = \{[^\n]*\n/, '').replace(/const sumOf = [\s\S]*?\n\}\);\n/, () => before));
    ok('(the first build has the worker of before: no sums)', !/SUMS\[|sumOf/.test(swNow()) && swNow().includes('addAll'));
    const a = await device(false), t = await device(true);
    edit('js/clock.js', s => s + nl); edit('js/pages/gear.js', s => s + nl); publish('2222222');
    const changed = ['/js/clock.js', '/js/pages/gear.js', '/js/version.js'];
    asked = []; await a.look(); let took = await a.taken('2222222'), list = got(), wrong = await a.wrong('2222222');
    ok('an update that changes two files asks the server for those, the stamp and the pages, and for nothing else', took && same(list, [...pages(), ...changed]), JSON.stringify(list));
    ok('…and every file of the new offline copy is the published one, byte for byte', took && wrong.length === 0, wrong.join(', '));
    ok('…so Vdex opens without a connection, with a section never opened', await a.opens('insurance'));
    asked = []; await t.look(); took = await t.taken('2222222'); list = got(); wrong = await t.wrong('2222222');
    ok('on a device in a team the same: only what changed, and the whole of both lists in the copy', took && wrong.length === 0 && same(list.filter(f => !f.endsWith('.html') && f !== '/'), changed) && (await t.has('2222222')) === listIn('SHELL').length + listIn('ORG_SHELL').length, JSON.stringify([took, wrong, list]));
    await t.ctx.close();

    // a wrong byte in the copy already here
    await a.page.evaluate(async () => { const c = await caches.open('logi-2222222'), u = new URL('js/money.js', location.href).href, was = await (await c.match(u)).text(); await c.put(u, new Response(was.replace('a', 'b'), { headers: { 'Content-Type': 'text/javascript' } })); });
    edit('js/clock.js', s => s + nl); publish('3333333'); asked = []; await a.look(); took = await a.taken('3333333'); wrong = await a.wrong('3333333');
    ok('a file of the old copy with a wrong byte is fetched afresh, not carried over', took && wrong.length === 0 && same(got(), [...pages(), '/js/clock.js', '/js/money.js', '/js/version.js']), JSON.stringify([took, wrong, got()]));

    // a file the server does not have: no update, and nothing lost
    edit('js/clock.js', s => s + nl); publish('4444444'); fs.renameSync(live + '/js/clock.js', live + '/js/clock.held');
    // (looked for with has() alone: opening a cache that is deleted at that moment makes it again)
    const whole = await a.has('3333333'); asked = []; await a.look();
    const gone = await until(15000, async () => asked.includes('/js/clock.js') && !(await a.page.evaluate(() => caches.has('logi-4444444'))) && !(await a.page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => !!r.installing))));
    ok('an update with a file missing on the server is given up whole: its cache goes, the old one stays', gone && (await a.has('3333333')) === whole, JSON.stringify([gone, await a.has('3333333'), whole]));
    ok('…and Vdex still opens without a connection', await a.opens('venues'));
    fs.renameSync(live + '/js/clock.held', live + '/js/clock.js'); await a.look(); took = await a.taken('4444444'); wrong = await a.wrong('4444444');
    ok('…and once the server has the file, the next check brings the update', took && wrong.length === 0, JSON.stringify([took, wrong]));

    // an update cut short: the browser stops the worker while it installs, twice
    const cdp = await a.ctx.newCDPSession(a.page); await cdp.send('ServiceWorker.enable');
    edit('js/clock.js', s => s + nl); publish('5555555');
    for (let i = 0; i < 2; i++) {
      held = '/js/clock.js'; asked = []; await a.look();
      const half = await until(15000, async () => asked.includes(held) && (await a.has('5555555')) > 100);
      await cdp.send('ServiceWorker.stopAllWorkers'); await sleep(500); held = null;
      ok(i ? '…and cut short a second time, the same' : 'an update cut short half way leaves the old copy whole, and Vdex opens without a connection', half && await a.opens('field') && (await a.has('4444444')) >= whole, JSON.stringify([half, await a.has('4444444')]));
    }
    await a.look(); took = await a.taken('5555555'); wrong = await a.wrong('5555555');
    ok('…and the next check finishes it, whole', took && wrong.length === 0, JSON.stringify([took, wrong]));

    // two updates in a row: the second is published while the first is being installed
    edit('js/clock.js', s => s + nl); publish('6666666'); held = '/js/clock.js'; asked = []; await a.look(); await until(15000, async () => asked.includes(held));
    edit('js/money.js', s => s + nl); publish('7777777'); await a.look(); await sleep(500); held = null; await sleep(300); await a.look();
    took = await a.taken('7777777'); wrong = await a.wrong('7777777');
    ok('two updates in a row, the second while the first installs: Vdex ends with the second, whole', took && wrong.length === 0, JSON.stringify([took, wrong, await a.page.evaluate(() => caches.keys())]));
    ok('…and opens without a connection', await a.opens('insurance'));

    // a worker without sums after one with them, as the repository's own is
    publish('8888888'); fs.writeFileSync(live + '/sw.js', swNow().replace(/const SUMS = \{[^\n]*\n/, 'const SUMS = {};\n')); asked = []; await a.look(); took = await a.taken('8888888'); wrong = await a.wrong('8888888');
    ok('a build without sums fetches every file, as before', took && wrong.length === 0 && got().length === listIn('SHELL').length, JSON.stringify([took, wrong, got().length]));

    // the same number published again with another worker, and a file the server does not have: the cache of that number is the one Vdex runs from
    fs.appendFileSync(live + '/sw.js', "\nvoid 'again';\n"); fs.renameSync(live + '/js/clock.js', live + '/js/clock.held'); asked = [];
    const failed = await a.page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()).then(r => new Promise(res => { const w = r.installing; if (!w) return res('none'); w.onstatechange = () => res(w.state); }))); fs.renameSync(live + '/js/clock.held', live + '/js/clock.js');
    wrong = await a.wrong('8888888');
    ok('an install that fails under the number already here leaves that copy, the one Vdex runs from, whole', failed === 'redundant' && asked.includes('/js/clock.js') && wrong.length === 0 && await a.opens('venues'), JSON.stringify([failed, wrong]));
    await a.ctx.close();
  } finally { await browser.close(); server.closeAllConnections(); server.close(); fs.rmSync(lab, { recursive: true, force: true }); }
}

// The number a deploy gets: the last commit that changed the site, so that one which changed nothing on it is the same
// build to the byte (tools/stamp-build.mjs). Tried in a small repository of its own.
function sameBuild() {
  const lab = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'vdex-number-')), env = { ...process.env, GITHUB_SHA: '', BUILD_SHA: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }; for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE)$/.test(k)) delete env[k];
  const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: lab, env, encoding: 'utf8' }); if (r.status) throw new Error('git ' + a[0] + ': ' + r.stderr); return r.stdout.trim(); };
  const put = (f, text) => { fs.mkdirSync(lab + '/' + f.replace(/[^/]*$/, ''), { recursive: true }); fs.writeFileSync(lab + '/' + f, text); };
  const commit = (day, f, text) => { if (f) put(f, text); git('add', '-A'); env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = day + 'T12:00:00Z'; git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  // what a deploy of this commit (or of another number) would publish; the two files are then as they were
  const stamp = (sha, dir = lab) => {
    const files = [dir + '/sw.js', dir + '/js/version.js'], was = files.map(f => fs.readFileSync(f)), r = spawnSync(process.execPath, [dir + '/tools/stamp-build.mjs'], { env: { ...env, BUILD_SHA: sha }, encoding: 'utf8' });
    const texts = files.map(f => fs.readFileSync(f, 'utf8')); files.forEach((f, i) => fs.writeFileSync(f, was[i]));
    return { build: (/const BUILD = '(\w+)'/.exec(texts[0]) || [])[1], day: (/BUILT = '([^']*)'/.exec(texts[1]) || [])[1], all: texts.join('\n'), said: r.stderr };
  };
  const today = () => new Date().toISOString().slice(0, 10), n = sha => sha.slice(0, 7);
  try {
    for (const f of ['sw.js', 'js/version.js', 'tools/stamp-build.mjs', 'tools/stage-site.mjs', 'tools/site-files.mjs', 'tools/strip-comments.mjs']) put(f, fs.readFileSync(ROOT + '/' + f, 'utf8'));
    for (const f of ['js/a.js', 'vendor/b.js', 'icons/c.svg', '.well-known/d.json', 'index.html', 'styles.css', 'tests/t.js']) put(f, 'one\n');
    git('init', '-q'); const first = commit('2025-01-02'), s1 = stamp(first);
    const test = commit('2025-02-03', 'tests/t.js', 'two\n'), s2 = stamp(test);
    ok('a deploy that changed only a test is the build before, to the byte: its number and its date', s1.build === n(first) && s1.day === '2025-01-02' && test !== first && s2.all === s1.all, JSON.stringify([s1.build, s2.build, s2.day, s2.said]));
    let day = 10; const moved = [];
    for (const f of ['js/a.js', 'js/new.js', 'vendor/b.js', 'icons/c.svg', '.well-known/d.json', 'index.html', 'styles.css', 'sw.js', 'tools/stage-site.mjs', 'tools/site-files.mjs', 'tools/strip-comments.mjs']) { const c = commit('2025-03-' + day++, f, (fs.existsSync(lab + '/' + f) ? fs.readFileSync(lab + '/' + f, 'utf8') : '') + '// more\n'), s = stamp(c); if (s.build !== n(c) || s.day !== '2025-03-' + (day - 1)) moved.push(f); }
    fs.rmSync(lab + '/js/new.js'); const less = commit('2025-04-01'); if (stamp(less).build !== n(less)) moved.push('a file removed');
    ok('…one that changed anything the site is made of is a new build', moved.length === 0, moved.join(', '));
    const last = commit('2025-05-06', 'tests/t.js', 'three\n'); ok('…and one after it that did not is that same build', stamp(last).build === n(less), stamp(last).build);
    put('js/a.js', 'not committed\n'); const s3 = stamp(last); git('checkout', '-q', '--', 'js/a.js'); put('js/stray.js', 'x\n'); const s4 = stamp(last); fs.rmSync(lab + '/js/stray.js');
    ok('a file changed and not committed, or one git does not know, never goes out under the older number', [s3, s4].every(s => s.build === n(last) && s.day === today()), JSON.stringify([s3.build, s4.build, n(last)]));
    const other = lab + '/shallow'; git('clone', '-q', '--depth', '1', 'file://' + lab, other); const s5 = stamp(last, other); fs.rmSync(other, { recursive: true, force: true });
    fs.renameSync(lab + '/.git', lab + '/.held'); const s6 = stamp(last); fs.renameSync(lab + '/.held', lab + '/.git'); const s7 = stamp('ccc3333ddd');
    ok('with no history, no repository, or a number that is no commit, it is the number it was given', s5.build === n(last) && s6.build === n(last) && s6.day === today() && s7.build === 'ccc3333' && s7.day === today(), JSON.stringify([s5.build, s6.build, s7.build]));
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
}
