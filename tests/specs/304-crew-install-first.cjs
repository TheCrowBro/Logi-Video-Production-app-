// Crew links: install Vdex first, browser as fallback (Vdex 1.7.15, what the owner asked for on 14 December 2026:
// "When someone sends a Vdex crew link, it should install via the app before opening in the web").
//  1. In a plain browser tab that has never used Vdex, a crew link shows "Open this shoot in Vdex" with Install Vdex
//     first, and the shoot info only behind "Just view it in the browser"; the page's footer stays.
//  2. Install Vdex with the browser's prompt (Chrome, Edge): the link is kept in this browser's storage for the app,
//     and a dismissed prompt keeps nothing. Where no prompt comes, the browser's own menu steps are shown.
//  3. The installed app's first start opens that crew link, once (Android: the app shares Chrome's storage), and
//     leaves a mark; a crew page in the app's own window shows the shoot at once, with Open Vdex.
//  4. On a computer, the tab moved into the app's window (display mode now standalone) shows the shoot there.
//  5. Installed already (the mark, no install prompt): Open in the Vdex app keeps the link; a prompt that comes after
//     all means it was removed, and Install comes back.
//  6. "Just view it in the browser" shows the page as it always was, and is remembered on this device for later crew
//     links, with a way back that asks again.
//  7. Someone who uses Vdex in this browser (agreed to its terms here) gets the page as before.
//  8. iPhone or iPad: the Add to Home Screen steps and Copy link, no Install button that cannot work.
// 10. What is kept is let go: a computer browser that cannot install keeps nothing; a link kept more than three days
//     ago is deleted when a crew page or Vdex next opens in that browser; a crew page in the app's window deletes the
//     link it shows. Where the browser can say whether Vdex is installed (getInstalledRelatedApps), its answer wins
//     over the mark.
//  9. A computer also gets the desktop app download; nothing is fetched from anywhere else, the packed link never
//     leaves the address's fragment, targets are 44px, and there are no page errors or CSP violations.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
// The display mode, as a test sets it: window.__mode is 'browser' or 'standalone', and setMode() fires the change.
const MODE = `(() => { const real = window.matchMedia.bind(window), lists = [];
  window.__mode = sessionStorage.getItem('__mode') || 'browser';
  window.matchMedia = q => { const m = /display-mode:\\s*([\\w-]+)/.exec(q); if (!m) return real(q);
    const o = { media: q, get matches() { return window.__mode === m[1]; }, addEventListener: (t, f) => lists.push(f), removeEventListener: (t, f) => { const i = lists.indexOf(f); if (i >= 0) lists.splice(i, 1); }, addListener: f => lists.push(f), removeListener: () => {} }; return o; };
  window.setMode = v => { window.__mode = v; sessionStorage.setItem('__mode', v); lists.slice().forEach(f => f({ matches: v === 'standalone' })); };
})();`;
// A browser's install prompt, as Chrome sends it: answer is what the person chooses.
const fakePrompt = answer => `(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.__prompted = (window.__prompted || 0) + 1; }; e.userChoice = Promise.resolve({ outcome: ${JSON.stringify(answer)} }); dispatchEvent(e); })()`;

(async () => {
  const browser = await chromium.launch();
  const errors = [], requests = [];
  const open = async ({ width = 412, height = 860, ua = ANDROID, terms = false, init = '', mobile = true, mode = '' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, userAgent: ua || undefined, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
    if (mode) await ctx.addInitScript(`sessionStorage.setItem('__mode', '${mode}');`);
    await ctx.addInitScript(MODE);
    if (terms) { await ctx.addInitScript(acceptTerms().content); await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); }); }
    if (init) await ctx.addInitScript(init);
    ctx.on('request', q => requests.push(q.url()));
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
    return { ctx, page };
  };
  const shoot = { v: 1, kind: 'crew', ref: 'REF-INSTALL', made: Date.now(), title: 'Harbour film', date: '2027-01-12', by: { name: 'Pat Producer' }, producer: 'Pat Producer', call: { general: '07:30' }, location: { venue: 'The quay' } };
  const P = await open({ width: 1200, height: 900, ua: '', mobile: false });
  await P.page.goto(BASE + 'crew.html');
  const packed = await P.page.evaluate(o => import('./js/link-pack.js').then(m => m.pack(o)), shoot);
  const LINK = BASE + 'crew.html#' + packed;
  await P.ctx.close();
  const screen = page => page.locator('.install-first');
  const read = page => page.evaluate(() => ({ wait: localStorage.getItem('logi-crew-pending'), view: localStorage.getItem('vdex-crew-view'), mark: localStorage.getItem('vdex-installed') }));

  /* 1. a plain tab on an Android phone that never used Vdex */
  const A = await open();
  await A.page.goto(LINK); await A.page.waitForSelector('.install-first h1'); await sleep(300);
  const aText = await screen(A.page).innerText();
  ok('a crew link in a plain browser tab that never used Vdex shows “Open this shoot in Vdex” first, not the shoot info', /Open this shoot in Vdex/.test(aText) && (await A.page.locator('.paper').count()) === 0, aText.slice(0, 120).replace(/\s+/g, ' '));
  ok('…naming who sent it and the shoot, and saying reading it needs no account and no licence', /Pat Producer sent you the shoot info for “Harbour film”/.test(aText) && /no account and no licence/.test(aText));
  ok('…with Install Vdex first and “Just view it in the browser” under it', (await A.page.locator('#if-install').isVisible()) && (await A.page.locator('button.just-browser', { hasText: 'Just view it in the browser' }).isVisible()) && aText.indexOf('Install Vdex') < aText.indexOf('Just view it in the browser'));
  ok('…the footer (who made the page, report it, terms and privacy) stays', /cannot confirm who made this link/.test(await A.page.locator('.foot').innerText()));
  ok('…and no desktop-app offer on a phone', (await A.page.locator('.if-desktop').count()) === 0);
  const sizes = await A.page.evaluate(() => [...document.querySelectorAll('.install-first button, .install-first a')].filter(b => b.offsetParent).map(b => [b.textContent.trim().slice(0, 20), Math.round(b.getBoundingClientRect().height)]));
  ok('…its buttons are at least 44 pixels tall', sizes.length >= 2 && sizes.every(([, hgt]) => hgt >= 44), JSON.stringify(sizes));
  await A.page.keyboard.press('Tab'); await A.page.keyboard.press('Tab');
  ok('…and reachable with the keyboard', await A.page.evaluate(() => !!document.activeElement.closest('.install-first')));

  /* 2. no prompt from this browser: the menu steps, and the link kept for the app */
  await A.page.locator('#if-install').click(); await sleep(200);
  let st = await read(A.page);
  ok('with no install prompt from the browser, Install Vdex shows the browser menu’s steps', await A.page.locator('.if-howto').isVisible() && /Install app/.test(await A.page.locator('.if-howto').innerText()));
  ok('…and keeps this link for the installed app, in this browser only', !!st.wait && JSON.parse(st.wait).p === packed);

  /* the prompt: dismissed keeps nothing, accepted keeps the link */
  const B = await open();
  await B.page.goto(LINK); await B.page.waitForSelector('#if-install');
  await B.page.evaluate(fakePrompt('dismissed')); await sleep(100);
  await B.page.locator('#if-install').click(); await sleep(300);
  st = await read(B.page);
  ok('Install Vdex opens the browser’s own install prompt', (await B.page.evaluate(() => window.__prompted)) === 1);
  ok('…and a prompt turned down keeps nothing and says so', !st.wait && /Not installed/.test(await B.page.locator('.install-first .status').innerText()));
  await B.page.evaluate(fakePrompt('accepted')); await sleep(100);
  await B.page.locator('#if-install').click(); await sleep(300);
  await B.page.evaluate(() => dispatchEvent(new Event('appinstalled'))); await sleep(100);
  st = await read(B.page);
  ok('an accepted prompt keeps the link for the app, and the page says to open Vdex from the home screen', !!st.wait && JSON.parse(st.wait).p === packed && /Open Vdex from your home screen/.test(await B.page.locator('.install-first .status').innerText()));

  /* 3. the installed app's first start (Android: the same storage) opens this crew link, once */
  await B.page.evaluate(() => sessionStorage.setItem('__mode', 'standalone'));
  await B.page.goto(BASE + 'index.html'); await B.page.waitForURL(/crew\.html#/, { timeout: 10000 }); await B.page.waitForSelector('.paper h1');
  st = await read(B.page);
  ok('the installed app’s first start opens the crew link the page kept', B.page.url() === LINK && (await B.page.locator('.paper h1').innerText()) === 'Harbour film');
  ok('…in the app’s window the shoot shows at once, with Add to my Vdex and Open Vdex', (await B.page.locator('.install-first').count()) === 0 && (await B.page.locator('a.btn.primary', { hasText: 'Add to my Vdex' }).count()) === 1 && (await B.page.locator('.bar a.btn', { hasText: 'Open Vdex' }).count()) === 1);
  ok('…it is taken once, and the app leaves its mark', !st.wait && st.mark === '1');
  await B.page.goto(BASE + 'index.html'); await sleep(1500);
  ok('…so the next start is Vdex itself', /index\.html$/.test(B.page.url()), B.page.url());
  // A link kept too long ago is not opened.
  await B.page.evaluate(p => localStorage.setItem('logi-crew-pending', JSON.stringify({ p, at: Date.now() - 4 * 864e5 })), packed);
  await B.page.goto(BASE + 'index.html'); await sleep(1500);
  ok('…and a link kept more than three days ago is let go', /index\.html$/.test(B.page.url()) && !(await read(B.page)).wait);
  await B.ctx.close();

  /* 4. a computer: the tab moves into the app's window */
  const C = await open({ width: 1200, height: 900, ua: '', mobile: false });
  await C.page.goto(LINK); await C.page.waitForSelector('#if-install');
  ok('on a computer it also offers the desktop app, and says how the link gets into it', (await C.page.locator('.if-desktop a[href="https://download.crowmade.app/vdex/"]').count()) === 1 && /Add from a link/.test(await C.page.locator('.if-desktop').innerText()));
  await C.page.evaluate(fakePrompt('accepted')); await sleep(100);
  await C.page.locator('#if-install').click(); await sleep(200);
  await C.page.evaluate(() => window.setMode('standalone')); await C.page.waitForSelector('.paper h1', { timeout: 5000 });
  ok('once installed, the tab moved into the app’s own window shows the shoot there', (await C.page.locator('.paper h1').innerText()) === 'Harbour film' && !(await read(C.page)).wait);

  /* a crew page opened in an app window shows the shoot at once */
  const S = await open({ mode: 'standalone' });
  await S.page.goto(LINK); await S.page.waitForSelector('.paper h1');
  ok('a crew link opened in the installed app shows no install screen', (await S.page.locator('.install-first').count()) === 0);
  const D = await open({ ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Vdex/1.7.15 Chrome/130.0.0.0 Electron/33.0.0 Safari/537.36', mobile: false, width: 1100 });
  await D.page.goto(LINK); await D.page.waitForSelector('.paper h1');
  ok('…nor does the desktop app', (await D.page.locator('.install-first').count()) === 0);

  /* 5. installed already: the mark, in a browser that cannot say (no getInstalledRelatedApps) */
  const I = await open({ init: `delete Navigator.prototype.getInstalledRelatedApps; localStorage.setItem('vdex-installed', '1');` });
  await I.page.goto(LINK); await I.page.waitForSelector('#if-open');
  await I.page.locator('#if-open').click(); await sleep(100);
  st = await read(I.page);
  ok('with Vdex installed, Open in the Vdex app keeps the link for it and says where to open it', !!st.wait && /Open Vdex from your home screen/.test(await I.page.locator('.install-first .status').innerText()));
  await I.page.evaluate(fakePrompt('dismissed')); await sleep(200);
  ok('…and an install prompt that comes after all (the app was removed) brings Install back and clears the mark', (await I.page.locator('#if-install').isVisible()) && !(await read(I.page)).mark);

  /* 6. the browser, remembered, with a way back */
  await A.page.locator('button.just-browser').click(); await A.page.waitForSelector('.paper h1');
  st = await read(A.page);
  ok('“Just view it in the browser” shows the crew page as it always was', (await A.page.locator('.paper h1').innerText()) === 'Harbour film' && (await A.page.locator('a.btn.primary', { hasText: 'Add to my Vdex' }).count()) === 1 && (await A.page.locator('.bar .elsewhere').count()) >= 1);
  ok('…and forgets the link kept for the app', !st.wait && st.view === 'browser');
  await A.page.reload(); await A.page.waitForSelector('.paper h1');
  ok('…this device remembers the choice for later crew links', (await A.page.locator('.install-first').count()) === 0);
  await A.page.locator('.crew-way-back button', { hasText: 'Install Vdex instead' }).click(); await A.page.waitForSelector('#if-install');
  ok('…with a way back that asks again', !(await read(A.page)).view);

  /* 7. Vdex used in this browser already */
  const U = await open({ terms: true });
  await U.page.goto(LINK); await U.page.waitForSelector('.paper h1');
  ok('someone who uses Vdex in this browser gets the crew page as before (Add to my Vdex opens it here)', (await U.page.locator('.install-first').count()) === 0);

  /* 8. iPhone */
  const Ph = await open({ ua: IPHONE, width: 390, height: 844 });
  await Ph.page.goto(LINK); await Ph.page.waitForSelector('.install-first h1');
  const iText = await screen(Ph.page).innerText();
  ok('on an iPhone: the Add to Home Screen steps, and no Install button that cannot work', /Add to Home Screen/.test(iText) && (await Ph.page.locator('#if-install').count()) === 0);
  ok('…honest that the Home Screen app keeps its own storage, with Copy link and where to paste it', /keeps its own storage/.test(iText) && /Add from a link/.test(iText) && (await Ph.page.locator('.install-first button', { hasText: 'Copy link' }).count()) === 1);
  await Ph.page.locator('.install-first button', { hasText: 'Copy link' }).click(); await sleep(200);
  ok('…Copy link copies this crew link', (await Ph.page.locator('.install-first .copied').innerText()) === 'Link copied.' && (await Ph.page.evaluate(() => navigator.clipboard.readText())) === LINK);
  ok('…its steps cover iOS 26 Safari’s ⋯ menu as well as the Share button', /tap ⋯ \(or the Share button\), then Share → “Add to Home Screen”/.test(iText), iText.replace(/\s+/g, ' ').slice(0, 400));
  ok('…and nothing is kept for an app that cannot read it', !(await read(Ph.page)).wait);
  ok('…with “Just view it in the browser” there too', await Ph.page.locator('button.just-browser').isVisible());

  /* 10. what is kept is let go */
  const FF = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
  const F = await open({ width: 1200, height: 900, ua: FF, mobile: false });
  await F.page.goto(LINK); await F.page.waitForSelector('#if-install');
  await F.page.locator('#if-install').click(); await sleep(200);
  const fHow = await F.page.locator('.if-howto').innerText();
  ok('on a computer whose browser cannot install (Firefox, Safari), Install Vdex keeps nothing, since no app there can read it', !(await read(F.page)).wait);
  ok('…and its steps are right about Safari’s Add to Dock', /Firefox cannot install apps; Safari’s Add to Dock makes an app that cannot receive this shoot: use the desktop app, Chrome or Edge, or copy the link and use Add from a link\./.test(fHow), fHow.replace(/\s+/g, ' '));
  await F.ctx.close();
  const stale = p => `localStorage.setItem('logi-crew-pending', JSON.stringify({ p: ${JSON.stringify(packed)}, at: Date.now() - 4 * 864e5 }));`;
  const O = await open({ init: `if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); ${stale()} }` });
  await O.page.goto(LINK); await O.page.waitForSelector('#if-install');
  ok('a link kept more than three days ago is deleted when a crew page next opens in that browser', !(await read(O.page)).wait);
  await O.page.evaluate(s => eval(s), stale());
  await O.page.goto(BASE + 'index.html'); await sleep(1500);
  ok('…and when Vdex next opens in a browser tab there', !(await read(O.page)).wait);
  await O.ctx.close();
  const W = await open({ mode: 'standalone', init: `if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); localStorage.setItem('logi-crew-pending', JSON.stringify({ p: ${JSON.stringify(packed)}, at: Date.now() })); }` });
  await W.page.goto(LINK); await W.page.waitForSelector('.paper h1');
  ok('a crew page opened in the app’s window (the browser’s Open in app) deletes the kept link it shows, so the next start does not open it again', !(await read(W.page)).wait);
  await W.ctx.close();
  const apps = list => `Object.defineProperty(navigator, 'getInstalledRelatedApps', { configurable: true, value: async () => ${list} }); localStorage.setItem('vdex-installed', '1');`;
  const G = await open({ init: apps('[]') });
  await G.page.goto(LINK); await G.page.waitForSelector('.install-first h1'); await sleep(400);
  ok('where the browser says Vdex is not installed, an old mark does not make it offer Open in the Vdex app', (await G.page.locator('#if-install').isVisible()) && (await G.page.locator('#if-open').count()) === 0);
  await G.ctx.close();
  const Gy = await open({ init: apps(`[{ platform: 'webapp', url: location.origin + '/manifest.webmanifest' }]`) });
  await Gy.page.goto(LINK); await Gy.page.waitForSelector('#if-open', { timeout: 5000 }).catch(() => {});
  ok('…and where it says Vdex is installed, Open in the Vdex app', (await Gy.page.locator('#if-open').count()) === 1);
  await Gy.ctx.close();
  const notes = await U.page.evaluate(() => import('./js/whats-new.js').then(m => m.NOTES.find(n => n.version === '1.7.15')).then(n => JSON.stringify(n)));
  ok('What’s new says the iPhone page offers a Copy link button, not that it copies the link', /and a Copy link button, to paste under Add from a link/.test(notes) && !/copies the link/.test(notes));

  /* 9. privacy and errors */
  const elsewhereReq = requests.filter(u => !u.startsWith(BASE) && !/^(data|blob):/.test(u));
  ok('nothing is fetched from anywhere but Vdex’s own pages', elsewhereReq.length === 0, elsewhereReq.slice(0, 3).join(' | '));
  ok('the packed link never leaves the address’s fragment', !requests.some(u => u.split('#')[0].includes(packed.slice(2, 40))));
  ok('no page errors or CSP violations', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec crashed — ' + (e.stack || e.message)); process.exit(1); });
