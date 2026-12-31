const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' })); // no live weather calls in tests
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const ORIGIN = new URL(process.env.VDEX_URL || 'http://localhost:8123/').origin + '/';
  const reqs = []; page.on('response', async r => { try { const u = r.url(); if (u.startsWith(ORIGIN)) reqs.push({ url: u.slice(ORIGIN.length), bytes: Number(r.headers()['content-length'] || 0), type: r.request().resourceType() }); } catch { /* ignore */ } });
  const t0 = Date.now();
  await page.goto(process.env.VDEX_URL || 'http://localhost:8123/'); await page.waitForSelector('#rolodex .drum-btn');
  const toRolodex = Date.now() - t0;
  await sleep(1500); // let the service worker precache finish
  const js = reqs.filter(r => /\.js$/.test(r.url) && r.type !== 'other');
  const docReqs = reqs.filter(r => r.type === 'script' || r.type === 'document' || r.type === 'stylesheet');
  console.log(`startup: ${toRolodex} ms to the Rolodex (cold, local server) · ${docReqs.length} script/style/document requests by the page · ${Math.round(docReqs.reduce((s, r) => s + r.bytes, 0) / 1024)} KB`);
  ok('PDF writer is not loaded at startup', !reqs.some(r => r.url === 'js/pdf.js' && r.type === 'script'));
  ok('QR libraries are not loaded at startup', !reqs.some(r => /vendor\/(jsQR|qrcode)\.js/.test(r.url) && r.type === 'script'));
  // re-render behaviour: a cloud-status-only emit must not redraw the page; a data change must
  await page.evaluate(() => import('./js/store.js').then(s => s.loadSample()));
  await page.evaluate(() => window.logiGo('bookings')); await sleep(400);
  const probe = await page.evaluate(async () => {
    const page = document.getElementById('page'); const before = page.firstElementChild.firstElementChild;
    const s = await import('./js/store.js');
    // reach the private setStatus through a status-only path: cloud.status change via the subscribe reason
    let statusEmit = 0, dataEmit = 0; const off = s.subscribe(r => { if (r === 'status') statusEmit++; else dataEmit++; });
    // simulate what sync does when only the status changes
    s.cloud.status = 'saving'; (await import('./js/store.js')).touch; // no API to emit status from outside; use the real path below
    off();
    const same1 = page.firstElementChild.firstElementChild === before;
    s.update(d => { d.profile.name = 'Perf ' + Date.now(); });
    await new Promise(r => setTimeout(r, 0)); // redraws are coalesced into a microtask
    const same2 = page.firstElementChild.firstElementChild === before;
    return { same1, same2 };
  });
  ok('a data change redraws the page', probe.same2 === false);
  // status-only path: trigger through the public API by calling setFeed? simplest: emit('status') is internal. Observe redraws while sync status flips using a fake adapter.
  const redraws = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const page = document.getElementById('page'); let count = 0;
    const mo = new MutationObserver(() => count++); mo.observe(page, { childList: true });
    s.cloud.adapter = { id: 'fake', label: 'Fake', ready: async () => true, read: async () => null, write: async () => {} };
    await s.sync(); // read null → push → setStatus('saving') then ('synced'): status-only emits
    await new Promise(r => setTimeout(r, 300)); mo.disconnect(); s.cloud.adapter = null;
    return count;
  });
  ok('sync status changes do not redraw the page', redraws === 0, redraws + ' redraws');
  const t1 = Date.now(); await page.evaluate(() => window.logiGo('gear')); await page.waitForSelector('.page-card'); console.log(`tab switch: ${Date.now() - t1} ms`);
  const big = await page.evaluate(async () => { const s = await import('./js/store.js'); const t = performance.now(); for (let i = 0; i < 200; i++) s.update(d => { d.gear.push({ id: 'g' + i, name: 'Item ' + i, category: 'Lighting', qty: 1, value: 100 }); }); return { ms: Math.round(performance.now() - t), size: Math.round(localStorage.getItem('logi-db-v1').length / 1024) }; });
  console.log(`200 updates with full page redraws: ${big.ms} ms · database now ${big.size} KB`);
  ok('200 record writes in one burst stay well under a second (redraws coalesced)', big.ms < 1000);
  // --- sections load on first use; the start-up graph is small and preloaded ---
  const fs = require('fs'), path = require('path'); const ROOT = process.env.VDEX_ROOT;
  const graph = (() => { const seen = new Map(); const walk = f => { if (seen.has(f)) return; const src = fs.readFileSync(path.join(ROOT, f), 'utf8'); const deps = [...src.matchAll(/^\s*import\s[^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm)].map(m => path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]))); seen.set(f, deps); deps.forEach(walk); }; walk('js/app.js'); return [...seen.keys()]; })();
  const preloads = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]);
  const wanted = graph.filter(f => f !== 'js/app.js').sort(), have = [...preloads].sort();
  ok('index.html preloads exactly the start-up modules', JSON.stringify(wanted) === JSON.stringify(have), `missing: ${wanted.filter(f => !have.includes(f)).join(', ') || 'none'}; extra: ${have.filter(f => !wanted.includes(f)).join(', ') || 'none'}`);
  ok(`the start-up graph stays small (${graph.length} modules)`, graph.length <= 35); // 31 with the money documents, 33 with the terms gate, 34 with the stripboard's data for the call sheet, 35 with the iPhone app's bridge; raise this only for a reason
  // Vdex for Organisations must cost a personal start nothing (docs/organisations-design.md §4.2): through that build
  // the start-up modules may grow by BUDGET.growthAll bytes in all (js/org/proto.js), counted from START_BYTES, what
  // the 35 weighed before it began. When a fix to Vdex itself is merged into the organisation's branch, whoever merges
  // it raises START_BYTES by what the fix added to these modules, so that a fix never spends the organisation's
  // budget. (Each track's own share is held by its own spec: 133 for the store and the lock.)
  const START_BYTES = 732668; // 687738, + 4333 for Vdex 1.7.2 and 1.7.3 (Outlook hidden; press and hold to delete on phones), + 4947 for Vdex 1.7.4 (the booking page tidied), + 789 for Vdex 1.7.5 (the booking page's groups), + 907 for Vdex 1.7.6 (More on the board and call sheet; crew emergency contacts), + 1371 for Vdex 1.7.8 (paste and copy dates; a pasted schedule), + 1359 for Vdex 1.7.9 (Google stays signed in), + 1372 for Vdex 1.7.10 (outside calendars), + 195 for its security review (js/lock.js: the outside calendars' events taken off the disk while locked), + 91 for B3a (js/pages/gear.js: one line that calls window.logiHook('gear'), which only a team's shell answers), + 177 for track B3b (js/pages/bookings.js: the booking editor's Save asks a team's shell first about double-bookings; the rest loads with the team), + 187 for its maintenance log (js/pages/gear.js and bookings.js: four calls a team's shell answers, for the log, the condition and Report damage), + 16 for a fix of B3b's (bookings.js: Change it reopens the editor on the booking as saved, with what was typed), + 72 for another (gear.js: a team's retired item is due for no service), + 5231 for Vdex 1.7.12 (colour palettes: the booking's fold, the shot list's dots, the call sheet's Colours and the look's own sync time), + 424 for its fix (a palettes file that failed is asked for again under another address), + 84 for B4a (js/pages/bookings.js: the booking editor asks a team's shell for its In project field, window.logiHook('booking-fields')), + 211 for B4c (js/money.js and js/workflow.js: a team booking's suggested lines and a person hired onto it ask a team's shell for the team's rate card, window.logiHook('rate-lines') and ('hire-rate'), which only a team's shell answers), + 242 for its numbering (js/money.js: a team's document asks the shell for its number in the team's format, and a numbered invoice's Delete asks it first, window.logiHook('take-number') and ('doc-delete')), + 1758 for the Budget section (its place on the drum and the section remembered by name, its lists and settings in the store, the restore's counts, the Money overview's link to it and the short tour's card; its own code loads when it is opened), + 200 for Vdex 1.7.14 (the drum in alphabetical order: the sections, the short tour's stops, and the booking's Equipment page and a venue reached by name, not by place), + 1022 for Vdex 1.7.15 (crew links: the installed app opens the crew link that Install Vdex kept for it, and leaves its mark), + 210 for its review (js/install.js: a crew link kept more than three days ago is deleted when Vdex opens in a browser tab), + 6232 for Vdex 1.8.0's Contacts (store.js 3525: the groups' lists, merges and clean-ups, and the sample clients; form.js 1451: fields shown by kind; bookings.js 310: js/contacts.js fetched as the page draws, and the booking's form, client line, stakeholder rows and Crew heading handed to it; money.js 278: the client's billing lines, also from js/contacts.js; backup.js 257; tour.js 219: the short tour's Contacts stop; workflow.js 189: only crew in a Usual crew list; app.js 4; version.js 1 smaller)., + 2261 for quicker lists, search and calendar feed (store.js 1024: who uses an item or a person, worked out once for a draw; util.js 566 and money.js 74: one formatter each, and the feed's lines; workflow.js 389: the pipeline's lines; storage-ui.js 132 and backup.js 76: Settings let go when it is left)., + 8428 for Vdex 1.8.2 and a fix after it (lock.js, + 859 for Vdex's own icons (util.js 1056: icon() for the modules that are there from the start; lock.js 66 and rolodex.js 18: the drawings asked for by name; app.js 281 smaller), + 1952 for the same drawings in the other start-up modules, where a symbol was (weather.js 509: its skies by name; workflow.js 471: a template's own symbol told from the drawn one; money.js 337; clock.js 207; callsheet.js 157; calendar.js 67; a11y.js, form.js, hours.js, storage-ui.js, map.js, backup.js, update.js and util.js under 50 each).
  const { BUDGET } = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(ROOT, 'js/org/proto.js'), 'utf8'))); // (it imports nothing)
  const weigh = f => Buffer.byteLength(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n')), startBytes = graph.reduce((n, f) => n + weigh(f), 0);
  ok(`the start-up modules stay within the byte budget of the organisation build (${startBytes - START_BYTES} of ${BUDGET.growthAll} bytes used)`, graph.length <= BUDGET.startupModules && startBytes - START_BYTES <= BUDGET.growthAll, `${startBytes} bytes in ${graph.length} modules; they were ${START_BYTES}`);
  const lazy = ['js/pages/budget.js', 'js/budget-calc.js', 'js/pages/tcnotes.js', 'js/pages/field.js', 'js/pages/settings.js', 'js/pages/crew.js', 'js/tutorials.js'];
  ok('other sections and the tutorials are not loaded at startup', !reqs.some(r => lazy.includes(r.url) && r.type === 'script'), reqs.filter(r => lazy.includes(r.url)).map(r => r.url + ':' + r.type).join(', '));
  await page.evaluate(() => window.logiGo('tcnotes'));
  ok('a section loads and draws when opened', (await page.locator('.page-card[aria-label="TC Notes"]').count()) === 1 && reqs.some(r => r.url === 'js/pages/tcnotes.js'));
  const labels = await page.evaluate(async () => { const out = []; for (const id of ['crew', 'gear', 'venues', 'insurance', 'budget', 'me', 'field', 'tcnotes', 'settings']) { const m = await import(`./js/pages/${id}.js`); const p = m[id]; const tab = [...document.querySelectorAll('#rolodex .tab')].find(t => t.querySelector('.tab-name').textContent === p.label); out.push(!!tab && (tab.querySelector('.tab-ico svg.vi-key') || { dataset: {} }).dataset.i === id); } return out; });
  ok('the drum shows every section with its own label and icon', labels.every(Boolean), labels.join(','));
  const writes = await page.evaluate(async () => { const s = await import('./js/store.js'); let n = 0; const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'logi-db-v1') n++; return orig.call(this, k, v); }; for (let i = 0; i < 50; i++) s.update(d => { d.profile.name = 'Burst ' + i; }); const during = n; await new Promise(r => setTimeout(r, 0)); Storage.prototype.setItem = orig; return { during, after: n, stored: JSON.parse(localStorage.getItem('logi-db-v1')).profile.name }; });
  ok('a burst of 50 writes is stored once, and completely', writes.during === 0 && writes.after === 1 && writes.stored === 'Burst 49', JSON.stringify(writes));
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
