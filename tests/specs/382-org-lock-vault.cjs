// Vdex for Organisations, what the lock's vault covers of a team (B5d, idea 11; docs/organisations-design.md §15.21):
// a team's copy on the device (IndexedDB logi-team) is sealed value by value under a key made from the lock's data key
// at all times (js/org/idb.js); what a team keeps outside it in the browser's storage is either not secret (the space
// mark, the server's status, the section, the ids of drafts waiting for a number, the device lock rule) or is sealed
// with the vault while Vdex is locked, in the background or closed, as the person's own sign-ins are: the secret of the
// person's calendar feed address (vdex-org-feed:<team>). Here: with a PIN, the feed's secret is off the disk while
// locked and after Vdex is closed, and back after the PIN.
const { chromium } = require('playwright');
const { TERMS_RECORD } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 800) : ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PIN = '24681357';
const FEED = 'vdex-org-feed:t_AAAAAAAAAAAAAAAAAAAAAA', SECRET = JSON.stringify({ k: 'FEED-SECRET-abcdefghijklmnop', fields: {}, hash: '', at: 1 });

(async () => {
  const browser = await chromium.launch(), errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 800 } });
    await ctx.addInitScript(t => { if (!localStorage.getItem('spec-seeded')) { localStorage.setItem('spec-seeded', '1'); localStorage.setItem('logi-tour', 'done'); localStorage.setItem('vdex-seen-version', '9999'); localStorage.setItem('logi-terms', t); localStorage.setItem('logi-lock-setup', 'skip'); } }, TERMS_RECORD);
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn', { timeout: 60000 });
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [FEED, SECRET]);
    await page.evaluate(p => import('./js/lock.js').then(l => l.setPin(p)), PIN);
    await page.waitForFunction(() => !!localStorage.getItem('logi-vault'), null, { timeout: 60000 });
    await page.evaluate(() => { localStorage.removeItem('logi-lock-setup'); window.dispatchEvent(new Event('vdex-secrets')); });
    await sleep(600);
    await page.evaluate(() => import('./js/lock.js').then(l => l.lockNow()));
    await page.waitForSelector('.lock:not(.lock-setup)');
    const locked = await page.waitForFunction(k => localStorage.getItem(k) === null, FEED, { timeout: 5000 }).then(() => true, () => false);
    const disk = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))));
    ok('while Vdex is locked, the team calendar feed\'s secret is off the disk, and nowhere in plain', locked && !disk.includes('FEED-SECRET'), disk.slice(0, 400));
    await page.keyboard.type(PIN); await page.waitForFunction(() => !document.querySelector('.lock')); await sleep(500);
    ok('…and back after the PIN, as it was', (await page.evaluate(k => localStorage.getItem(k), FEED)) === SECRET);
    // Closed: the page goes away and comes back.
    await page.reload(); await page.waitForSelector('.lock:not(.lock-setup)');
    const closed = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))));
    ok('after Vdex is closed and opened again, until the PIN it is not on the disk in plain', !closed.includes('FEED-SECRET'), closed.slice(0, 400));
    await page.keyboard.type(PIN); await page.waitForFunction(() => !document.querySelector('.lock')); await sleep(500);
    ok('…and back after the PIN', (await page.evaluate(k => localStorage.getItem(k), FEED)) === SECRET);
    ok('no page errors', errors.length === 0, errors);
  } catch (e) { console.error('TEST CRASHED', e); process.exitCode = 1; } finally { await browser.close(); }
})();
