// What's new: every version has its notes; after a big update they open by themselves once, the first time Vdex starts,
// unless the setting says not to; a small update and a first start open nothing; Settings shows every version.
const { chromium } = require('playwright');
const { TERMS_RECORD, VERSION } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  // A device as it is before the start: terms agreed and no PIN set-up, the walkthrough seen or not, a version last run.
  const start = async ({ seen = null, tour = true, auto = true, width = 420, prefs = null } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(({ record, seen, tour, auto, prefs }) => {
      if (sessionStorage.getItem('spec-set')) return; // only before the first load: a reload keeps what Vdex wrote
      sessionStorage.setItem('spec-set', '1');
      localStorage.setItem('logi-terms', record); localStorage.setItem('logi-lock-setup', 'skip');
      if (tour) localStorage.setItem('logi-tour', 'done');
      if (seen) localStorage.setItem('vdex-seen-version', seen);
      if (!auto) localStorage.setItem('vdex-whats-new', 'off');
      if (prefs) localStorage.setItem('logi-prefs', JSON.stringify(prefs));
    }, { record: TERMS_RECORD, seen, tour, auto, prefs });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    return { ctx, page };
  };
  const notesOpen = page => page.locator('.sheet .wn-body').count().then(n => n > 0);
  const waitNotes = page => page.waitForSelector('.sheet .wn-body', { timeout: 8000 }).then(() => true, () => false);
  const seenNow = page => page.evaluate(() => localStorage.getItem('vdex-seen-version'));

  // ---- the notes themselves ----
  let { ctx, page } = await start({ seen: VERSION });
  const notes = await page.evaluate(() => import('./js/whats-new.js').then(m => m.NOTES.map(n => ({ v: n.version, d: n.date, big: n.big, items: [...(n.new || []), ...(n.changed || []), ...(n.fixed || []).flatMap(f => (typeof f === 'string' ? [f] : f.items))].length }))));
  const cmp = await page.evaluate(() => import('./js/whats-new.js').then(m => [m.compare('1.10.0', '1.9.2'), m.compare('1.5.0', '1.5.0'), m.compare('1.5', '1.5.1')]));
  const ordered = await page.evaluate(() => import('./js/whats-new.js').then(m => m.NOTES.every((n, i) => i === 0 || m.compare(m.NOTES[i - 1].version, n.version) > 0)));
  ok('this version has its notes, at the top', notes[0] && notes[0].v === VERSION, JSON.stringify(notes[0]));
  ok('every version has a date, says whether it is big, has at least one line, and the newest comes first', ordered && notes.every((n, i) => /^\d{4}-\d{2}-\d{2}$/.test(n.d) && typeof n.big === 'boolean' && n.items > 0) && notes.every((n, i) => i === 0 || n.d <= notes[i - 1].d), JSON.stringify(notes));
  ok('versions compare by their numbers (1.10.0 after 1.9.2)', JSON.stringify(cmp) === '[1,0,-1]', JSON.stringify(cmp));
  await sleep(3500);
  ok('a device that has seen this version gets nothing by itself', !(await notesOpen(page)));
  await ctx.close();

  // ---- a big update since the version this device last ran: the notes open once, by themselves ----
  ({ ctx, page } = await start({ seen: '1.4.0' }));
  const opened = await waitNotes(page);
  const shown = await page.evaluate(() => ({ title: document.querySelector('.sheet h2')?.textContent || '', versions: [...document.querySelectorAll('.sheet .wn-release h3')].map(e => e.firstChild.textContent), heads: [...document.querySelectorAll('.sheet .wn-release h4')].map(e => e.textContent) }));
  ok('after a big update the notes open by themselves, titled with this version, with every version since the one this device ran', opened && shown.title === `What’s new in Vdex ${VERSION}` && shown.versions.includes('Vdex 1.5.0') && shown.versions[0] === `Vdex ${VERSION}` && !shown.versions.includes('Vdex 1.4.0') && shown.heads.includes('New') && shown.heads.includes('Fixed'), JSON.stringify(shown));
  ok('…and this version counts as seen', (await seenNow(page)) === VERSION);
  await page.keyboard.press('Escape'); await sleep(300);
  await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await sleep(3500);
  ok('…once: the next start opens nothing', !(await notesOpen(page)));
  await ctx.close();

  // ---- the setting turned off: nothing opens, and the notes are still in Settings ----
  ({ ctx, page } = await start({ seen: '1.4.0', auto: false }));
  await sleep(3500);
  ok('with "Show what’s new by itself" off, a big update opens nothing', !(await notesOpen(page)) && (await seenNow(page)) === VERSION);
  await page.evaluate(() => window.logiGo('settings')); await sleep(400);
  await page.evaluate(() => { const d = [...document.querySelectorAll('details.settings-section, details.settings-group')].find(x => x.querySelector(':scope > summary .ss-title')?.textContent === 'About & Licence'); for (let p = d; p; p = p.parentElement && p.parentElement.closest('details')) p.open = true; });
  const box = page.locator('#page label.check', { hasText: 'Show what’s new by itself after a big update' }).locator('input');
  ok('Settings → About & Licence has the setting, showing it off', (await box.count()) === 1 && !(await box.isChecked()));
  await page.locator('#page button', { hasText: 'What’s new' }).click(); await page.waitForSelector('.sheet .wn-body');
  const all = await page.evaluate(() => ({ title: document.querySelector('.sheet h2')?.textContent || '', versions: [...document.querySelectorAll('.sheet .wn-release h3')].length }));
  ok('…and its What’s new button shows every version', all.title === 'What’s new in Vdex' && all.versions === notes.length, JSON.stringify(all));
  await page.evaluate(() => import('./js/store.js').then(s => s.touch())); await sleep(300); // Settings is drawn again under the sheet (a sync)
  await page.locator('.sheet .wn-auto input').check(); await page.keyboard.press('Escape'); await sleep(300);
  ok('turning it on in the notes turns it on in Settings too, also when Settings was drawn again meanwhile, and it is kept', (await box.isChecked()) && (await page.evaluate(() => localStorage.getItem('vdex-whats-new'))) === null);
  await box.uncheck(); await sleep(100);
  ok('…and off again from Settings', (await page.evaluate(() => localStorage.getItem('vdex-whats-new'))) === 'off');
  await ctx.close();

  // ---- a small update, a first start, a device from before the notes ----
  const small = notes.filter(n => !n.big).map(n => n.v), lastBig = notes.find(n => n.big).v;
  ({ ctx, page } = await start({ seen: lastBig }));
  await sleep(3500);
  ok(`only small updates since ${lastBig}: nothing opens, and this version counts as seen`, notes[0].big || (!(await notesOpen(page)) && (await seenNow(page)) === VERSION), JSON.stringify(small));
  await ctx.close();
  ({ ctx, page } = await start({ tour: false, seen: '1.4.0' }));
  await sleep(3500);
  ok('a first start opens the set-up walkthrough, not the notes, and counts this version as seen (even with a big update pending)', !(await notesOpen(page)) && (await page.locator('.tour').count()) > 0 && (await seenNow(page)) === VERSION);
  await ctx.close();
  ({ ctx, page } = await start({ tour: true }));
  const before = await waitNotes(page);
  const fromOld = await page.evaluate(() => [...document.querySelectorAll('.sheet .wn-release h3')].map(e => e.firstChild.textContent));
  ok('a device that used Vdex before the notes existed has seen none: they open once, from 1.5.0 on', before && fromOld.includes('Vdex 1.5.0') && (await seenNow(page)) === VERSION, JSON.stringify(fromOld));
  await ctx.close();

  // ---- Earlier versions: the focus goes to the first version it adds ----
  ({ ctx, page } = await start({ seen: VERSION }));
  await page.evaluate(() => import('./js/whats-new.js').then(m => m.openWhatsNew({ since: '1.5.0' }))); await page.waitForSelector('.sheet .wn-all');
  const firstShown = await page.evaluate(() => [...document.querySelectorAll('.sheet .wn-release h3')].map(e => e.firstChild.textContent));
  await page.locator('.sheet .wn-all').click(); await sleep(200);
  const focus = await page.evaluate(() => document.activeElement && document.activeElement.tagName === 'H3' ? document.activeElement.firstChild.textContent : (document.activeElement && document.activeElement.tagName) || 'none');
  ok('Earlier versions shows the rest and gives the focus to the first of them', !firstShown.includes('Vdex 1.5.0') && focus === 'Vdex 1.5.0', JSON.stringify({ firstShown, focus }));
  await ctx.close();

  // ---- on a narrow phone the notes fit ----
  ({ ctx, page } = await start({ seen: '1.4.0', width: 320, prefs: { text: 'xlarge' } }));
  await waitNotes(page);
  const over = await page.evaluate(() => { const body = document.querySelector('.sheet .wn-body'), r = body.getBoundingClientRect(); return [document.documentElement.scrollWidth - innerWidth, Math.round(Math.max(...[...body.querySelectorAll('*')].map(e => e.getBoundingClientRect().right)) - r.right), body.scrollWidth - body.clientWidth]; });
  ok('at 320 px with Extra large text the notes fit inside the sheet', over[0] <= 0 && over[1] <= 1 && over[2] <= 0, JSON.stringify(over));
  await ctx.close();

  ok('no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL the what’s new spec crashed — ' + (e && e.stack || e)); process.exit(1); });
