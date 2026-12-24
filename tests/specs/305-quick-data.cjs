// The same answers, worked out with less: what the app reads and writes again and again.
//  1. A day in words and an amount of money read exactly as the browser's own one-off formatting gives them, in
//     several languages and time zones, also for dates and amounts that are not real ones.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));

(async () => {
  const browser = await chromium.launch(), errors = [];
  const open = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, ...opts });
    await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch { /* none */ } });
    await ctx.addInitScript(acceptTerms()); await ctx.route(/open-meteo/, r => r.abort());
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    return page;
  };

  // --- 1. dates and amounts ---
  for (const [locale, timezoneId] of [['en-GB', 'Europe/London'], ['en-US', 'Pacific/Honolulu'], ['de-DE', 'Pacific/Kiritimati'], ['ar-EG', 'Africa/Cairo'], ['ja-JP', 'Asia/Tokyo']]) {
    const page = await open({ locale, timezoneId });
    const r = await page.evaluate(async () => {
      const U = await import('/js/util.js'), M = await import('/js/money.js'), bad = []; let n = 0;
      const eq = (a, b, what) => { n++; if (a !== b && bad.length < 5) bad.push([what, a, b]); }, or = f => { try { return f(); } catch (e) { return e.name; } };
      const day = o => s => U.parseISO(s).toLocaleDateString(undefined, o), long = day({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), short = day({ weekday: 'short', day: 'numeric', month: 'short' });
      const days = ['', 'x', '2026', '2026-02-31', '2026-13-01', '99-1-1', '2026-1-', '0001-01-01', '1999-12-31'];
      for (let t = Date.UTC(2025, 0, 1); t < Date.UTC(2028, 0, 1); t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
      for (const s of [...days, null, undefined]) { eq(or(() => U.fmtLong(s)), or(() => long(s)), 'long ' + s); eq(or(() => U.fmtShort(s)), or(() => short(s)), 'short ' + s); }
      for (const v of [0, -0, 1, -1.5, 2.5, 1234.567, 1e6, 1e21, .004, NaN, '12', 'x', null, undefined, Infinity, -Infinity]) {
        const w = Number(v), c = Number(v) || 0;
        eq(U.money(v, '£'), isFinite(w) ? '£' + w.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '—', 'money ' + v);
        eq(M.fmtMoney(v, '£'), (c < 0 ? '-' : '') + '£' + Math.abs(c).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'fmtMoney ' + v);
      }
      return { n, bad, say: U.fmtShort('2026-03-04') };
    });
    ok(`${locale}, ${timezoneId}: dates and amounts read as the browser writes them (${r.n} compared, e.g. ${r.say})`, r.bad.length === 0 && r.n > 2000, r.bad.length ? r.bad : '');
    await page.context().close();
  }

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec 305 crashed — ' + e.stack); process.exit(1); });
