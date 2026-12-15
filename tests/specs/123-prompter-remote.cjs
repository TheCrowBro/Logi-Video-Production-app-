// The teleprompter shown elsewhere and driven from here (js/prompter.js): on a linked device (two browser contexts
// joined by the WebRTC link of js/link.js), and in a window of its own on a second screen (prompter.html,
// js/prompter-screen.js, over a BroadcastChannel). Takes are logged on the remote's log and travel with it.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const S = process.env.S;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const APP = process.env.VDEX_URL || 'http://localhost:8123/';
// A setting is under one of four tabs, in one of its twirl-downs: choose the tab, open the twirl-down.
const settings = async (page, scope, tab, twirl) => {
  await page.locator(`${scope} .pr-tab[data-tab="${tab}"]`).click(); await sleep(120);
  if (twirl && !(await page.locator(`${scope} [data-twirl="${twirl}"]`).evaluate(d => d.open))) { await page.locator(`${scope} [data-twirl="${twirl}"] > summary`).click(); await sleep(150); }
};
(async () => {
  // Host candidates as plain addresses, so two contexts of one browser can reach each other without mDNS.
  const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const device = async viewport => {
    const ctx = await browser.newContext({ viewport });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.route('https://stun.l.google.com/**', r => r.abort());
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); if (!localStorage.getItem('logi-prompter')) localStorage.setItem('logi-prompter', JSON.stringify({ count: 0 })); });
    await ctx.addInitScript(acceptTerms());
    const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
    await page.goto(APP); await page.waitForSelector('#rolodex .drum-btn');
    await page.evaluate(() => window.logiGo('tcnotes')); await sleep(400);
    return { ctx, page };
  };
  const state = (page, sel = '.prompter') => page.evaluate(s => document.querySelector(s)?.dataset.state || '', sel);
  const nowLine = (page, sel = '.pr-line.now') => page.evaluate(s => document.querySelector(s)?.textContent || '', sel);
  const takes = page => page.evaluate(() => import('./js/store.js').then(s => s.db.logs.find(l => l.practice).notes.filter(n => n.kind === 'roll').map(n => ({ text: n.text, dur: n.dur || '', rate: n.rate || '' }))));

  /* ---------------- a phone as the remote of a linked device ---------------- */
  const { page: A } = await device({ width: 420, height: 880 }), { page: B } = await device({ width: 844, height: 390 });
  await A.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(500);
  const offer = await A.evaluate(() => import('./js/link.js').then(l => l.createOffer()));
  const answer = await B.evaluate(code => import('./js/link.js').then(l => l.acceptOffer(code)), offer);
  await A.evaluate(code => import('./js/link.js').then(l => l.acceptAnswer(code)), answer);
  for (let i = 0; i < 40 && (await A.evaluate(() => import('./js/link.js').then(l => l.link.status))) !== 'connected'; i++) await sleep(250);
  await sleep(1200);
  ok('two devices linked, and the open log with its script reached the other', (await B.evaluate(() => import('./js/store.js').then(s => !!(s.db.logs.find(l => l.practice) || {}).script))));
  await A.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.showView('prompter'))); await sleep(400);
  ok('the Prompter view offers to prompt on the linked device', /^🔗 Prompt on /.test(await A.locator('.pr-on-peer').innerText()));
  await A.locator('.pr-on-peer').click(); await B.waitForSelector('.prompter', { timeout: 6000 }); await sleep(600);
  ok('Prompt on… opens the prompter there and the remote here', (await A.locator('.pr-remote').count()) === 1 && (await B.locator('.prompter').count()) === 1 && /paused · \d+:\d\d left/.test(await A.locator('.pr-rstatus').innerText()), await A.locator('.pr-rstatus').innerText());
  await A.locator('.pr-remote .pr-next').click(); await sleep(500);
  ok('▼ on the remote moves the prompter a line, and the remote lights it', /^Every batch/.test(await nowLine(B)) && /^Every batch/.test(await A.locator('.pr-ritem.now').innerText()));
  await A.locator('.pr-remote .pr-play').click(); await sleep(900);
  ok('Play on the remote runs it there, and the remote says so', (await state(B)) === 'running' && /^running/.test(await A.locator('.pr-rstatus').innerText()));
  await A.locator('.pr-remote .pr-play').click(); await sleep(400);
  await A.locator('.pr-ritem', { hasText: 'That colour' }).locator('button').click(); await sleep(500);
  ok('a tap on a line in the remote’s script sends the prompter there', /^That colour/.test(await nowLine(B)), await nowLine(B));
  await A.keyboard.press('r'); await sleep(1100);
  ok('R on the remote rolls: a pickup take from that line, running there with REC showing', (await state(B)) === 'running' && (await B.evaluate(() => !document.querySelector('.pr-rec').hidden)) && /^● REC take 1/.test(await A.locator('.pr-rstatus').innerText()));
  await A.keyboard.press('r'); await sleep(500);
  ok('R again cuts: it stops there, and the remote asks how the take went', (await state(B)) === 'paused' && (await A.locator('.pr-remote .pr-ratebox').isVisible()));
  await A.screenshot({ path: S + '/prompter-remote.png' });
  await A.keyboard.press('g'); await sleep(900);
  const tb = await takes(B);
  ok('the take, its length and its rating reach the other device with the log', tb.length === 1 && tb[0].text === '▶ Take 1 (pickup)' && /^0:0\d$/.test(tb[0].dur) && tb[0].rate === 'good', JSON.stringify(tb));
  await A.locator('.pr-remote .pr-settings').click(); await A.waitForSelector('.sheet .pr-tabs');
  ok('the remote’s ⚙ has the other screen’s Controls, under the same four tabs', JSON.stringify(await A.locator('.sheet .pr-tab').allInnerTexts()) === '["Essentials","Look","Script","Controls"]' && (await A.locator('.sheet .pr-ctl-play').count()) === 0);
  await settings(A, '.sheet', 'controls', 'methods');
  ok('…without the Phone remote switch, which would lock this remote out', (await A.locator('.sheet input[data-fk="useRemote:"]').count()) === 0 && (await A.locator('.sheet input[data-fk="useKeys:"]').count()) === 1);
  await settings(A, '.sheet', 'essentials');
  await A.locator('.sheet input[data-fk="mirror:"]').check(); await sleep(500);
  ok('…which change the other screen’s (mirrored for its rig)', await B.evaluate(() => document.querySelector('.pr-stage').classList.contains('mirror')));
  await settings(A, '.sheet', 'script', 'find');
  await A.locator('.sheet .pr-find').fill('loading bay'); await sleep(150);
  await A.locator('.sheet .pr-found .pr-jump-item').first().click(); await sleep(700);
  ok('…and Find a line there sends the other screen to it', /^EXT\. LOADING BAY/.test(await B.evaluate(() => document.querySelector('.pr-line.now')?.textContent || '')), await B.evaluate(() => document.querySelector('.pr-line.now')?.textContent || ''));
  await A.keyboard.press('Escape'); await sleep(200);
  await A.locator('.pr-remote .pr-close').click(); await sleep(700);
  ok('closing the remote closes the prompter there', (await B.locator('.prompter').count()) === 0 && (await A.locator('.pr-remote').count()) === 0 && !(await A.evaluate(() => document.getElementById('app').inert)));
  ok('no errors on either device', A.errors.length === 0 && B.errors.length === 0, [...A.errors, ...B.errors].join(' | '));

  /* ---------------- a computer: the prompter in a window on a second screen ---------------- */
  const { page } = await device({ width: 1280, height: 800 });
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(500);
  await page.locator('.tc-modes button', { hasText: 'Prompter' }).click(); await sleep(400);
  const [win] = await Promise.all([page.waitForEvent('popup'), page.locator('.pr-on-window').click()]);
  const werrors = []; win.on('pageerror', e => werrors.push(e.message));
  await win.waitForSelector('.pr-line', { timeout: 8000 }); await sleep(300);
  ok('🖥 Second screen opens the prompter in a window of its own, with the script, and this window as its remote', (await win.locator('.pr-line').count()) === 13 && (await page.locator('.pr-remote').count()) === 1 && /second screen/.test(await page.locator('.pr-remote .pr-title').innerText()));
  ok('…the window holds no data of its own: it has no app, no lock, only the stage', (await win.locator('#app, .lock').count()) === 0 && (await win.locator('.pr-stage').count()) === 1);
  await page.locator('.pr-remote .pr-play').click(); await sleep(900);
  ok('Play on the remote runs the window', (await state(win)) === 'running');
  ok('…and the window keeps the mouse pointer out of sight while it runs', await win.evaluate(() => document.querySelector('.prompter').classList.contains('cursor-off')));
  await win.mouse.move(300, 300); await sleep(30); await win.mouse.move(304, 302); await sleep(80);
  const nudged = await win.evaluate(() => document.querySelector('.prompter').classList.contains('cursor-off'));
  await win.mouse.move(420, 380, { steps: 6 }); await sleep(80);
  ok('…a nudge leaves it hidden, a real move brings it back', nudged && !(await win.evaluate(() => document.querySelector('.prompter').classList.contains('cursor-off'))));
  await win.keyboard.press('ArrowRight'); await sleep(500);
  ok('→ pressed in the window speeds it up, and the remote follows', (await page.locator('.pr-remote .pr-wpm').innerText()) === '145 wpm', await page.locator('.pr-remote .pr-wpm').innerText());
  await win.keyboard.press('ArrowLeft'); await sleep(300);
  await win.keyboard.press('Space'); await sleep(400);
  ok('Space pressed in the window pauses it, and the remote follows', (await state(win)) === 'paused' && (await page.locator('.pr-remote .pr-play').innerText()) === '▶ Play');
  await win.keyboard.press('r'); await sleep(900);
  ok('R pressed in the window rolls a take on the log in the main window', (await takes(page)).length === 1 && (await state(win)) === 'running');
  await win.keyboard.press('r'); await sleep(500); await win.keyboard.press('n'); await sleep(300);
  ok('…R cuts, and N rates it', (await takes(page))[0].rate === 'ng');
  // A pedal taught on this device (here, X for ⚑) works in the window too: it sends the key to this window, which marks the line.
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('logi-prompter') || '{}'); p.usePedal = true; p.keys = { flag: 'KeyX' }; localStorage.setItem('logi-prompter', JSON.stringify(p)); return import('./js/prompter-stage.js').then(m => m.reload()); }); // as Learn would have set it here
  await sleep(300); await win.keyboard.press('x'); await sleep(500);
  ok('a pedal key taught on this device works in the window: X marks the line', (await page.evaluate(() => import('./js/store.js').then(s => s.db.logs.find(l => l.practice).notes.filter(n => /^⚑/.test(n.text)).length))) === 1);
  await page.locator('.pr-remote .pr-settings').click(); await page.waitForSelector('.sheet .pr-tabs');
  await settings(page, '.sheet', 'essentials', 'text');
  await page.locator('.sheet input[data-fk="spacing:"]').fill('1.6'); await sleep(400);
  ok('the remote’s ⚙ sets the window’s line spacing', (await win.evaluate(() => document.querySelector('.pr-col').style.lineHeight)) === '1.6');
  await page.keyboard.press('Escape'); await sleep(200);
  await win.screenshot({ path: S + '/prompter-window.png' });
  await page.locator('.pr-remote .pr-roll').click(); await sleep(1300); // a take left rolling as the remote closes
  const rolling = (await takes(page)).length;
  await page.locator('.pr-remote .pr-close').click(); await sleep(800);
  ok('closing the remote closes the window and gives the page back', win.isClosed() && (await page.locator('.pr-remote').count()) === 0 && !(await page.evaluate(() => document.getElementById('app').inert)));
  const ended = await page.evaluate(() => import('./js/store.js').then(s => { const l = s.db.logs.find(x => x.practice); const t = l.notes.filter(n => n.kind === 'roll').pop(); return { open: !!l.open, dur: t && t.dur || '', n: l.notes.filter(n => n.kind === 'roll').length }; }));
  ok('…and a take rolled from it in free run ends with it, timed, as with the prompter over the page', rolling === 2 && ended.n === 2 && !ended.open && /^\d+:\d\d$/.test(ended.dur), JSON.stringify(ended));
  ok('no errors with a second screen', page.errors.length === 0 && werrors.length === 0, [...page.errors, ...werrors].join(' | '));

  /* ---------------- a link made again at once is not ended by the old one's late news ---------------- */
  // Ending a link and making another straight away: the old channel's close can arrive after the new one opened (a busy
  // device). It must not end the new link. The old channel's close is sent here by hand, so the order is certain.
  const { page: C } = await device({ width: 420, height: 880 }), { page: D } = await device({ width: 420, height: 880 });
  await C.evaluate(() => { window.__chs = []; const f = RTCPeerConnection.prototype.createDataChannel; RTCPeerConnection.prototype.createDataChannel = function (...a) { const c = f.apply(this, a); window.__chs.push(c); return c; }; });
  const pair = async () => {
    const o = await C.evaluate(() => import('./js/link.js').then(l => l.createOffer()));
    const a = await D.evaluate(code => import('./js/link.js').then(l => l.acceptOffer(code)), o);
    await C.evaluate(code => import('./js/link.js').then(l => l.acceptAnswer(code)), a);
    for (let i = 0; i < 40; i++) { const st = await Promise.all([C, D].map(x => x.evaluate(() => import('./js/link.js').then(l => l.link.status)))); if (st.every(v => v === 'connected')) return true; await sleep(250); }
    return false;
  };
  const first = await pair();
  await C.evaluate(() => import('./js/link.js').then(l => l.unlink(true))); await D.evaluate(() => import('./js/link.js').then(l => l.unlink(true)));
  const second = await pair();
  await C.evaluate(() => { window.__chs[0].dispatchEvent(new Event('close')); }); await sleep(400);
  const still = await C.evaluate(() => import('./js/link.js').then(l => ({ status: l.link.status, error: l.link.error })));
  const got = await Promise.all([
    D.evaluate(() => new Promise(res => import('./js/link.js').then(l => { const off = l.onMessage(x => { if (x.t === 'relink-probe') { off(); res(true); } }); setTimeout(() => res(false), 5000); }))),
    (async () => { await sleep(200); return C.evaluate(() => import('./js/link.js').then(l => l.send({ t: 'relink-probe' }))); })(),
  ]);
  ok('a link made again at once stays up when the old one’s close comes late, and carries messages', first && second && still.status === 'connected' && !still.error && got[0], JSON.stringify({ first, second, still, got }));
  await browser.close();
})().catch(e => { console.log('FAIL the prompter remote spec crashed — ' + (e && e.stack || e)); process.exit(1); });
