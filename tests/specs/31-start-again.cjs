// A start whose files do not all come (the browser can stop the offline copy's worker while it hands them over): the page is
// loaded once more, at the same address, instead of staying empty; and not over and over when they never come.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + JSON.stringify(extra) : ''));
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/', sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch();
  try {
    const open = async (sw, at = '') => {
      const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: sw }), page = await ctx.newPage(); let loads = 0;
      await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
      await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); }); await ctx.addInitScript(acceptTerms());
      page.on('request', q => { if (q.isNavigationRequest()) loads++; });
      return { ctx, page, loads: () => loads, start: () => page.goto(URL0 + at), up: ms => page.waitForSelector('#rolodex .drum-btn', { timeout: ms }).then(() => true, () => false) };
    };
    let a = await open('block', 'index.html?x=1#keep');   // (asked for once or twice in a start, early and by what needs it: every ask of the first load is refused)
    const terms = u => u.pathname.endsWith('/js/terms.js');
    await a.page.route(terms, r => (a.loads() < 2 ? r.abort() : r.fallback())); await a.page.addInitScript(() => { window.__at = location.href; }); await a.start();
    ok('a file of the start that does not come: Vdex loads once more and starts', await a.up(15000) && a.loads() === 2, a.loads());
    ok('…at the same address', /\?x=1#keep$/.test(await a.page.evaluate(() => window.__at)), await a.page.evaluate(() => window.__at)); await a.ctx.close();
    a = await open('block'); await a.page.route(terms, r => r.abort()); await a.start(); await sleep(4000);
    ok('one that never comes: it is loaded once more, and no more than that', a.loads() === 2, a.loads()); await a.ctx.close();

    // the worker itself stopped by the browser, again and again, while the files are asked for
    a = await open('allow'); await a.start(); await a.up(15000); await a.page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 }); await sleep(3500);
    const cdp = await a.ctx.newCDPSession(a.page); await cdp.send('ServiceWorker.enable'); let bad = 0;
    for (let i = 0; i < 8; i++) {
      await a.page.goto('about:blank'); await a.page.evaluate(() => 0); let on = false;
      const stop = async q => { if (on || !/\/js\/app\.js$/.test(new URL(q.url()).pathname)) return; on = true; for (let k = 0; k < 4 + i; k++) await cdp.send('ServiceWorker.stopAllWorkers').catch(() => {}); };
      a.page.on('request', stop); await a.start().catch(() => {}); if (!await a.up(15000)) bad++; a.page.off('request', stop);
      await a.page.evaluate(() => sessionStorage.removeItem('vdex-again'));   // (each start is one of its own)
    }
    ok('the worker stopped while it hands the files over: Vdex starts every time', bad === 0, bad); await a.ctx.close();
  } finally { await browser.close(); }
})().catch(e => { console.log('FAIL the spec crashed — ' + (e.stack || e)); process.exit(1); });
