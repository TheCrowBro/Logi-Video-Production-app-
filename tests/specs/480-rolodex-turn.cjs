// The Rolodex while it turns, from the owner's trial of a team in Chrome on Windows ("a minor flicker and black line that
// appears through the rolodex"), and the note at the top of a team's Settings (it was wider than the cards around it).
// The turn is stopped at set moments and photographed: between two cards there must be card, never a line of the page
// behind; a jump over several sections must show cards all the way; and no section may move the drum sideways where the
// scroll bar takes room, as it does on a PC (Playwright hides scroll bars unless told not to).
const path = require('path');
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const REPO = path.resolve(__dirname, '../..'), ROOT = process.env.VDEX_ROOT || REPO, URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const { startOrg } = require(path.join(REPO, 'tests/org-harness.cjs')), B = require(path.join(REPO, 'tests/org-browser.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + JSON.stringify(extra) : ''));

async function open(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', serviceWorkers: 'block', ...opts });
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  await ctx.route('https://**', r => r.abort());
  const page = await ctx.newPage(); await page.goto(URL0); await page.waitForSelector('#rolodex .drum-btn'); await page.waitForTimeout(400);
  return page;
}
// The brightness (0 to 255) of a strip of the drum clear of the words, top to bottom, at each moment of a turn.
async function turn(page, go, times) {
  await page.evaluate(go);
  await page.evaluate(() => { document.body.offsetWidth; window.__a = document.getAnimations(); __a.forEach(a => a.pause()); });
  const box = await page.evaluate(() => { const r = document.querySelector('.drum').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: 128 }; }), out = [];
  for (const t of times) {
    await page.evaluate(t => { __a.forEach(a => { a.currentTime = Math.min(t, a.effect.getComputedTiming().endTime - .01); }); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }, t);
    const png = (await page.screenshot({ clip: box, animations: 'allow' })).toString('base64');
    out.push(await page.evaluate(async b => {
      const im = new Image(); im.src = 'data:image/png;base64,' + b; await im.decode();
      const c = Object.assign(document.createElement('canvas'), { width: im.width, height: im.height }), g = c.getContext('2d'); g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, im.width, im.height).data, x = im.width >> 1;
      return Array.from({ length: im.height }, (_, y) => { const i = (y * im.width + x) * 4; return .3 * d[i] + .59 * d[i + 1] + .11 * d[i + 2]; });
    }, png));
  }
  await page.evaluate(() => __a.forEach(a => a.finish()));
  return out;
}
// The deepest dark line: darker than something within 3 px above it and something within 3 px below it (further, a card is itself darker at its foot).
const line = (rows, dpr) => { let worst = 0; const w = Math.round(3 * dpr), from = Math.round(20 * dpr); for (const c of rows) for (let y = from; y < c.length - from; y++) worst = Math.max(worst, Math.min(Math.max(...c.slice(y - w, y)), Math.max(...c.slice(y + 1, y + w + 1))) - c[y]); return Math.round(worst); };
const TIMES = [0, 15, 45, 90, 200, 549];
// (the coloured bar at the foot of each card is meant to be there: left out, so that only a line between cards counts)
const plain = async page => { await page.addStyleTag({ content: '.tab::after { display: none } .tab { box-shadow: none }' }); await page.waitForTimeout(300); };

// (S480_GPU='--use-gl=angle --use-angle=swiftshader …' under xvfb-run draws it as a graphics card does)
async function drum() {
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'], headless: !process.env.S480_GPU, args: process.env.S480_GPU ? process.env.S480_GPU.split(' ') : [] });
  try {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      const page = await open(browser, { deviceScaleFactor: dpr }); await plain(page);
      const worst = {}; // all the way round, one way and (every third card) the other
      for (let i = 0; i < 10; i++) { const back = i % 3 === 2, d = line(await turn(page, back ? () => document.querySelector('.drum-btn.up').click() : () => document.querySelector('.drum-btn.down').click(), TIMES), dpr); if (d >= 8) worst[i + (back ? ' up' : ' down')] = d; }
      ok(`at ${dpr * 100}% scale no dark line shows between the cards as the drum turns`, !Object.keys(worst).length, worst);
      if (dpr === 1.5) {
        const bad = [], looks = await page.evaluate(async () => (await import('./js/a11y.js')).PALETTES.map(p => p.id));
        for (const id of looks) for (const scheme of ['dark', 'light']) {
          await page.evaluate(([p, s]) => { document.documentElement.dataset.palette = p; document.documentElement.dataset.scheme = s; }, [id, scheme]); await page.waitForTimeout(250);
          const d = line(await turn(page, () => document.querySelector('.drum-btn.down').click(), [0, 30, 60, 120, 300]), dpr); if (d >= 8) bad.push(`${id} ${scheme} ${d}`);
        }
        ok(`…nor in any of the ${looks.length} colour themes, dark and light`, looks.length > 1 && !bad.length, bad);
      }
      await page.context().close();
    }
    const page = await open(browser); await plain(page);
    await page.evaluate(() => logiGo(1)); await page.waitForTimeout(700);
    const mid = c => Math.min(...c.slice(40, 88)), rows = await turn(page, () => logiGo(5), [30, 60, 90, 120, 180, 549]), dim = rows[5][64] * .36; // (a card not in front is a little under half as bright as the one in front)
    ok('a jump over several sections shows cards all the way: none in the middle turns see-through', rows.every(c => mid(c) > dim), { dim, mid: rows.map(mid) });
    const xs = await page.evaluate(async () => { const s = {}; for (let i = 0; i < logiShell.tabs().length; i++) { await logiGo(i); for (let k = 0; k < 8; k++) { await new Promise(requestAnimationFrame); (s[document.querySelector('.drum').getBoundingClientRect().x] ||= new Set()).add(logiShell.current()); } } return Object.entries(s).map(([x, ids]) => x + ': ' + [...ids]); });
    ok('with a scroll bar that takes room, the drum stays where it is on every section, long or short', xs.length === 1, xs);
    await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { className: 'prompter' })));
    ok('…and the prompter keeps the whole width of a short page', await page.evaluate(() => getComputedStyle(document.documentElement).overflowY) === 'visible');
    const phone = await open(browser, { viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true });
    ok('…and a phone, whose scroll bar takes no room, keeps its page as it was', await phone.evaluate(() => getComputedStyle(document.documentElement).overflowY) === 'visible');
  } finally { await browser.close(); }
}

async function note() {
  const org = await startOrg({ root: ROOT, publish: true, vars: B.VARS, limits: B.LIMITS }), browser = await chromium.launch();
  try {
    const a = await B.device(browser), p = a.page;
    await B.startTeam(org, a, 'ada.note@example.com');
    await p.evaluate(() => logiGo('settings'));
    for (const width of [1280, 375]) {
      await p.setViewportSize({ width, height: 800 }); await p.waitForTimeout(500);
      const r = await p.evaluate(() => { const at = s => { const e = document.querySelector('#page ' + s), b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.width)].join(); }, kids = [...document.querySelector('#page .page-head').parentElement.children]; return { note: at('.org-settings-note'), card: at('.feedback-card'), group: at('details.settings-group'), order: kids.slice(0, 3).map(e => e.className) }; });
      ok(`at ${width} px the note at the top of a team's Settings is as wide as the cards under it`, r.note === r.card && r.note === r.group, r);
      ok('…and stands right under the heading, before the first card', /page-head/.test(r.order[0]) && /org-settings-note/.test(r.order[1]) && /feedback-card/.test(r.order[2]), r.order);
      if (process.env.S480) await p.screenshot({ path: `${process.env.S480}-${width}.png` });
    }
    ok('no script error', !a.errors.length, a.errors);
  } finally { await browser.close(); await org.stop(); }
}
(async () => { await drum(); await note(); })().catch(e => { console.error(e); process.exit(1); });
