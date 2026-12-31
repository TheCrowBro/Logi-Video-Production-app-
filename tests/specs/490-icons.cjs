// Vdex's own icons (js/icons.js, "Brass key") in the shell: every mark is whole and stays on its grid; the copies in
// index.html are the same drawings; the Rolodex, the top bar, the menu, More, the search, Favourites, the lock screen
// and the feedback sheet show them and no emoji, from the first frame and without the big file being fetched first; a
// key only for a page, a group or a row, never inside a button; unseen by screen readers; and with a name that is not a
// drawing, or a page older than the drawings, what was there before.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { acceptTerms, openMenu, menuClick } = require('../helpers.cjs');
const URL = process.env.VDEX_URL || 'http://localhost:8123/', S = process.env.S || '/tmp', ROOT = process.env.VDEX_ROOT || path.join(__dirname, '../..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
const EMOJI = '\\p{Extended_Pictographic}|[\\u2190-\\u21ff\\u2300-\\u23ff\\u25a0-\\u27bf\\u2900-\\u297f\\u2b00-\\u2bff\\u22ef]';

(async () => {
  const browser = await chromium.launch(), errors = [];
  const open = async ({ w = 420, h = 860, scheme = 'dark', forced = 'none', favs = null, touch = false, block = false, slow = false, old = false, init = null } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: scheme, forcedColors: forced, hasTouch: touch, isMobile: touch, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    if (old) await ctx.route('**/js/favs.js', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(path.join(ROOT, 'js/favs.js'), 'utf8').replace('U.icon ||', 'U.noIcon ||') }));
    if (block) await ctx.route('**/js/icons.js', r => r.abort());
    if (slow) await ctx.route('**/js/icons.js', async r => { await sleep(2500); await r.continue(); }); // (the calendar's chips ask for it as the page opens)
    await ctx.addInitScript(acceptTerms()); await ctx.addInitScript(f => { localStorage.setItem('logi-tour', 'done'); if (f) localStorage.setItem('logi-favs', JSON.stringify(f)); }, favs);
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if ((m.type() === 'error' && !block) || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
    await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
    return { ctx, page };
  };
  // what a control shows: a drawing by its name and no symbol of the device's
  const shown = (page, sel) => page.evaluate(([s, re]) => [...document.querySelectorAll(s)].map(e => { const v = e.querySelector('svg.vi'), r = v && getComputedStyle(v); return { i: v && v.dataset.i, key: !!v && v.classList.contains('vi-key'), hidden: !!v && !!v.closest('[aria-hidden=true]'), full: !!v && v.childNodes.length > 0, w: r ? Math.round(parseFloat(r.width)) : 0, h: r ? Math.round(parseFloat(r.height)) : 0, emoji: (e.textContent.match(new RegExp(re, 'u')) || [''])[0] }; }), [sel, EMOJI]);
  const good = (l, key) => l.length > 0 && l.every(x => x.i && x.full && x.hidden && !x.emoji && x.w >= 14 && Math.abs(x.w - x.h) <= 1 && x.key === key);

  let { ctx, page } = await open();
  ok('nothing the first page needs waits for js/icons.js: the Rolodex, the top bar and the menu have their drawings in index.html', good(await shown(page, '#rolodex .tab-ico'), true) && good(await shown(page, '#rolodex .drum-btn'), false) && good(await shown(page, '.top .cloud:not([hidden])'), false), [await shown(page, '#rolodex .tab-ico'), await shown(page, '.top .cloud:not([hidden])')]);

  /* ------------------------------ the drawings themselves ------------------------------ */
  const set = await page.evaluate(async re => {
    const { icon, NAMES } = await import('./js/icons.js'), out = { n: NAMES.length, off: [], empty: [], twice: [], names: [] }, host = document.createElement('div'), seen = new Map(); document.body.append(host);
    for (const n of NAMES) {
      const s = icon(n), k = icon(n, 'key'); host.replaceChildren(s, k);
      if (!/^[a-z]+(-[a-z]+)*$/.test(n) || s.dataset.i !== n) out.names.push(n);
      const kids = [...s.childNodes]; if (!kids.length || kids.some(p => !p.getTotalLength())) { out.empty.push(n); continue; }
      let x0 = 99, y0 = 99, x1 = 0, y1 = 0;
      for (const p of kids) { const b = p.getBBox(), o = p.getAttribute('fill') === 'currentColor' ? 0 : Number(p.getAttribute('stroke-width') || 2) / 2; x0 = Math.min(x0, b.x - o); y0 = Math.min(y0, b.y - o); x1 = Math.max(x1, b.x + b.width + o); y1 = Math.max(y1, b.y + b.height + o); }
      if (x0 < 1.75 || y0 < 1.75 || x1 > 22.25 || y1 > 22.25 || Math.max(x1 - x0, y1 - y0) < 9) out.off.push([n, x0, y0, x1, y1].join(' '));
      const d = s.innerHTML; if (seen.has(d)) out.twice.push(n + '=' + seen.get(d)); seen.set(d, n);
      if (k.innerHTML !== d) out.names.push(n + ' key');
    }
    host.remove();
    const node = document.createElement('b');
    out.back = [icon('📅'), icon('Wedding'), icon('toString'), icon(''), icon(undefined), icon(node) === node];
    // the copies in the page
    out.copies = [...new DOMParser().parseFromString(await (await fetch('index.html')).text(), 'text/html').querySelectorAll('svg')].map(s => { const t = icon(s.dataset.i, s.classList.contains('vi-key') ? 'key' : ''); return [s.dataset.i, !!t.nodeType && s.innerHTML === t.innerHTML && s.getAttribute('viewBox') === t.getAttribute('viewBox') && s.getAttribute('class') === t.getAttribute('class')]; });
    return out;
  }, EMOJI);
  ok(`all ${set.n} drawings are whole, on their grid, big enough to read, and no two are the same`, set.n > 150 && !set.empty.length && !set.off.length && !set.twice.length && !set.names.length, set);
  ok('what is no name comes back as it was: an emoji, a word, nothing, a drawing', JSON.stringify(set.back) === JSON.stringify(['📅', 'Wedding', 'toString', '', '', true]), set.back);
  ok(`the ${set.copies.length} copies in index.html are the drawings of js/icons.js`, set.copies.length >= 20 && set.copies.every(c => c[1]), set.copies.filter(c => !c[1]));
  ok('no emoji is left in index.html', !(new RegExp('\\p{Extended_Pictographic}', 'u')).test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));

  /* ------------------------------ the shell ------------------------------ */
  await page.evaluate(() => import('./js/store.js').then(s => s.loadSample())); await sleep(300);
  await openMenu(page); await page.waitForSelector('#favBtn');
  ok('every row of the menu has its mark on a key, and its ✕ a plain one', good(await shown(page, '#menu .menu-row'), true) && (await shown(page, '#menuClose'))[0].i === 'close', await shown(page, '#menu .menu-row'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('/'); await page.waitForSelector('#searchInput'); await page.fill('#searchInput', 'a'); await page.waitForSelector('.sr');
  ok('every search result has the key of what it is', good(await shown(page, '.sr-ico'), true), await shown(page, '.sr-ico'));
  await page.keyboard.press('Escape');
  const aloud = await page.evaluate(() => [...document.querySelectorAll('#rolodex .tab, .top button')].map(b => b.getAttribute('aria-label')));
  ok('the controls are named as before', aloud.includes('Equipment, section 4 of 10') && aloud.includes('Search everything') && aloud.includes('Lock Vdex') && aloud.includes('Menu'), aloud);
  await page.evaluate(() => window.logiGo('settings')); await page.waitForSelector('.feedback-btn');
  ok('the feedback button has a plain mark', good((await shown(page, '.feedback-btn')).map(x => ({ ...x, hidden: true })), false), await shown(page, '.feedback-btn'));
  await page.click('.feedback-btn'); await page.waitForSelector('.feedback-copy');
  const fb = await shown(page, '.feedback .btn'); ok('…and so have those of its sheet, whose words are as they were', fb.map(x => x.i).join() === 'bug,idea,clipboard' && !fb.some(x => x.key || x.emoji) && (await page.locator('.feedback-problem').innerText()).trim() === 'Report a problem', fb);
  await page.keyboard.press('Escape'); await ctx.close();

  /* ------------------------------ a start-up module's icon() ------------------------------ */
  ({ ctx, page } = await open({ slow: true }));
  const late = await page.evaluate(async () => {
    const u = await import('./js/util.js'), here = u.icon('gear'), later = u.icon('trophy', 'key'), word = u.icon('nosuchmark'), box = document.createElement('p'); box.append(later, word);
    const was = { here: here.childNodes.length > 0 && here.getAttribute('viewBox') === '2 2 20 20' && here.getAttribute('class') === 'vi', empty: later.childNodes.length === 0 && later.getAttribute('class') === 'vi vi-key', emoji: u.icon('📅'), none: u.icon(undefined) === '' && u.icon(null) === '' && u.icon('') === '' };
    for (let i = 0; i < 100 && !later.childNodes.length; i++) await new Promise(r => setTimeout(r, 50));
    return { ...was, filled: later.childNodes.length > 0 && later.parentNode === box, text: box.textContent, now: u.icon('trophy').childNodes.length > 0, none: was.none };
  });
  ok('for the start-up modules icon() takes a drawing that is in the page, keeps the place of one that is not and fills it, and leaves other text alone', late.here && late.empty && late.emoji === '📅' && late.filled && late.text === 'nosuchmark' && late.now && late.none, late);
  await ctx.close();

  // A page open since before util.js had icon() may fetch the newer favs.js: it shows the signs of then.
  ({ ctx, page } = await open({ favs: ['p:gear', 'n:booking'], old: true })); await page.waitForSelector('#favs .fav');
  const then = await page.evaluate(() => [...document.querySelectorAll('#favs .fav-ico, #favs .fav-btn')].map(e => e.textContent)); await ctx.close();
  ok('in a page from before the drawings the favourites bar has its signs', then.length === 4 && then[1] === '＋' && then[2] === '☆' && then[3] === '✎', then);

  /* ------------------------------ favourites: a key where there is no button round it ------------------------------ */
  const favs = ['p:gear', 'n:booking', 's:Security'];
  for (const [w, touch, key] of [[1200, false, false], [375, true, true]]) {
    ({ ctx, page } = await open({ w, touch, favs })); await page.waitForSelector('#favs .fav');
    if (key) { const one = await open({ w, touch, favs, block: true }); await one.page.waitForSelector('.bk-filters .chip'); ok('…with a favourites bar too, the start waits for no file of drawings: the calendar is there without it', (await one.page.locator('#favs .fav').count()) === 3 && !(await one.page.evaluate(() => /icons\.js/.test([...document.querySelectorAll('link[rel=modulepreload]')].map(l => l.href).join())))); await one.ctx.close(); }
    const bar = await shown(page, '#favs .fav'), back = await page.evaluate(() => getComputedStyle(document.querySelector('#favs .vi')).backgroundColor);
    ok(`at ${w}px the favourites bar shows them ${key ? 'on their keys' : 'plain, as each is in a button'}`, bar.map(x => x.i).join() === 'gear,plus,settings' && !bar.some(x => x.emoji) && (back !== 'rgba(0, 0, 0, 0)') === key, [bar, back]);
    ok('…with the star and the pencil drawn too, and no sideways scroll', (await shown(page, '#favs .fav-btn')).map(x => x.i).join() === 'star-off,edit' && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('.fav-edit').click(); await page.waitForSelector('.fav-sheet');
    ok('…and in its sheet: keys in the list, plain marks in the chips', good(await shown(page, '.fav-row .fav-ico'), true) || (await shown(page, '.fav-row')).every(x => x.i && x.key && !x.emoji), await shown(page, '.fav-row'));
    ok('…each chip plain', (await shown(page, '.fav-sheet .fav-add')).every(x => x.i && !x.key && !x.emoji), await shown(page, '.fav-sheet .fav-add'));
    await ctx.close();
  }

  /* ------------------------------ colours ------------------------------ */
  const paint = page => page.evaluate(() => { const lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(x => x / 255).map(x => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }; const s = getComputedStyle(document.querySelector('#rolodex .tab .vi')), a = lum(s.color), b = lum(s.backgroundColor); return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), back: s.backgroundColor, ink: s.color, outline: s.outlineStyle }; });
  for (const scheme of ['dark', 'light']) {
    ({ ctx, page } = await open({ scheme })); const low = [];
    for (const p of await page.evaluate(async () => (await import('./js/a11y.js')).PALETTES?.map(x => x.id || x[0]) || ['brass', 'noir', 'forest', 'ocean', 'plum', 'mono', 'sony', 'canon', 'nikon', 'fujifilm', 'lumix', 'blackmagic', 'red', 'arri', 'leica', 'gopro', 'dji'])) { await page.evaluate(x => { document.documentElement.dataset.palette = x; }, p); const r = await paint(page); if (r.ratio < 3) low.push([p, r.ratio.toFixed(2)]); }
    ok(`in every colour theme, ${scheme}, a mark stands out from its key (3:1 or more)`, low.length === 0, low); await ctx.close();
  }
  ({ ctx, page } = await open({ forced: 'active' }));
  const f = await page.evaluate(() => { const t = document.querySelector('#rolodex .tab .vi'), s = getComputedStyle(t); return { back: s.backgroundColor, ink: s.color, words: getComputedStyle(t.closest('.tab')).color, outline: s.outlineStyle }; });
  ok('with the device’s own high-contrast colours the mark is in the colour of the words, with an edge for its key', f.ink === f.words && f.outline === 'solid', f); await page.screenshot({ path: S + '/icons-forced.png' }); await ctx.close();

  /* ------------------------------ the lock screen, and a start where js/icons.js does not come ------------------------------ */
  ({ ctx, page } = await open({ block: true, touch: true, w: 375 }));
  ok('with js/icons.js out of reach the Rolodex and the top bar are drawn all the same', good(await shown(page, '#rolodex .tab-ico'), true) && good(await shown(page, '.top .cloud:not([hidden])'), false));
  await page.evaluate(async () => { const l = await import('./js/lock.js'); await l.setPin('246810'); }).catch(() => {});
  await page.evaluate(() => import('./js/lock.js').then(l => l.lockNow())).catch(() => {});
  const lk = await page.waitForSelector('.lock .keypad', { timeout: 5000 }).then(() => shown(page, '.lock .key.soft'), () => null);
  ok('the lock screen’s delete key is drawn, and is still called Delete', !!lk && lk[lk.length - 1].i === 'erase' && lk[lk.length - 1].full && !lk[lk.length - 1].emoji && (await page.locator('.lock .key').last().getAttribute('aria-label')) === 'Delete', lk);
  await ctx.close();

  ok('nothing went wrong on the way', errors.length === 0, errors.slice(0, 4));
  await browser.close();
})().catch(e => { console.error('TEST CRASHED', e); process.exit(1); });
