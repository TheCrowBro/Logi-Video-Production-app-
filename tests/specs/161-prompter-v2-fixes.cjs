// Prompter v2, what a review found: Edit putting the text back onto the right lines (a typo fixed beside a line taken
// out, a line added above a changed one, a line split in two, a line moved, a feature-length script, the kind of a new
// line, a change made meanwhile on a linked device), Edit saved when the page is hidden, voice-follow only where voice
// is allowed, a remote driving an older screen, a page whose styles are older than the prompter, Save .txt, gamepads
// polled only while one is connected, Learn (its state, its end, one action per key), a remote's ⚙ without the Phone
// remote switch, and { } typed with AltGr.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const URL = process.env.VDEX_URL || 'http://localhost:8123/';
(async () => {
  const browser = await chromium.launch();
  const boot = async (prefs = { count: 0 }, init = null) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(p => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('logi-prompter', JSON.stringify(p)); }, prefs);
    await ctx.addInitScript(acceptTerms());
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
    await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
    return { ctx, page };
  };

  /* ---------------- Edit: the text back onto the right lines ---------------- */
  let { ctx, page } = await boot();
  // A log of its own for each case: its lines, and a note on words of a line (or on a whole line), then the text put back.
  const edit = (lines, notes, text, opts = {}) => page.evaluate(async ({ lines, notes, text, opts }) => {
    const s = await import('./js/store.js'), e = await import('./js/prompter-edit.js');
    const id = 'log-' + Math.random().toString(36).slice(2);
    const paras = lines.map((t, i) => ({ id: 'p' + i, text: t, kind: (opts.kinds && opts.kinds[i]) || 'para' }));
    s.upsert('logs', { id, title: 'Edit case', created: '2026-11-30', rate: '25', mode: 'free', notes: notes.map((n, k) => { const t = lines[n.line], at = n.words ? t.indexOf(n.words) : -1; return { id: 'n' + k, frames: 1000 + k, text: 'note ' + k, at: new Date().toISOString(), para: 'p' + n.line, quote: n.words || t, ...(at >= 0 ? { start: at, end: at + n.words.length } : {}) }; }), take: 0, script: { name: 'Case', paras, imported: new Date().toISOString() } });
    const base = s.db.logs.find(l => l.id === id).script.paras.map(p => ({ id: p.id, line: p.text }));
    if (opts.meanwhile) s.update(d => { const l = d.logs.find(x => x.id === id); const p = l.script.paras.find(x => x.id === opts.meanwhile.id); if (opts.meanwhile.text) p.text = opts.meanwhile.text; if (opts.meanwhile.add) l.script.paras.splice(opts.meanwhile.at, 0, { id: 'remote', text: opts.meanwhile.add, kind: 'para' }); });
    e.applyText(id, text, base);
    const l = s.db.logs.find(x => x.id === id);
    return { paras: l.script.paras.map(p => ({ id: p.id, text: p.text, kind: p.kind })), notes: l.notes.map(n => ({ id: n.id, para: n.para, quote: n.quote, words: n.start != null ? (l.script.paras.find(p => p.id === n.para) || { text: '' }).text.slice(n.start, n.end) : null })) };
  }, { lines, notes, text, opts });

  let r = await edit(['Alpha starts the day here', 'Bravo has a line to cut', 'Charlie brews the beer by hand'], [{ line: 1, words: 'a line to cut' }, { line: 2, words: 'by hand' }], 'Alpha starts the day here\nCharlie brews the beer by hamd');
  ok('a line taken out beside a typo fixed: the fixed line keeps its id, the note on its words is let go only where the words are gone, and the cut line’s note keeps its quote', r.paras.length === 2 && r.paras[1].id === 'p2' && r.notes[0].para === null && r.notes[0].quote === 'a line to cut' && r.notes[1].para === null && r.notes[1].quote === 'by hand', JSON.stringify(r));
  r = await edit(['Alpha starts the day here', 'Bravo has a line to keep', 'Charlie'], [{ line: 1, words: 'a line to keep' }], 'Alpha starts the day here\nA brand new line goes here\nBravo has a line to keep, now longer\nCharlie');
  ok('a line added above a changed one: the changed line keeps its id and its note, the new line has none', r.paras[2].id === 'p1' && r.notes[0].para === 'p1' && r.notes[0].words === 'a line to keep' && !/^p\d$/.test(r.paras[1].id), JSON.stringify(r));
  r = await edit(['Alpha', 'Bravo says the first half. Then the second half follows', 'Charlie'], [{ line: 1, words: 'the second half follows' }], 'Alpha\nBravo says the first half.\nThen the second half follows\nCharlie');
  ok('a line split in two: a note on words in the second half goes with them to the new line', r.notes[0].para === r.paras[2].id && r.notes[0].words === 'the second half follows', JSON.stringify(r));
  r = await edit(['Alpha one', 'Bravo two', 'Charlie three', 'Delta four'], [{ line: 1, words: 'two' }], 'Alpha one\nCharlie three\nBravo two\nDelta four');
  ok('a line moved, unchanged: it keeps its id and its note', r.paras[2].id === 'p1' && r.notes[0].para === 'p1' && r.notes[0].words === 'two', JSON.stringify(r.paras.map(p => p.id)));
  const long = Array.from({ length: 2600 }, (_, i) => `Paragraph ${i} of a feature-length script`);
  r = await edit(long, [{ line: 2000, words: 'of a feature' }], ['A new first line', ...long].join('\n'));
  ok('a feature-length script (2,600 paragraphs) with a line added at the top: a note far down stays on its line', r.notes[0].para === 'p2000' && r.notes[0].words === 'of a feature' && r.paras.length === 2601);
  r = await edit(['ANA', 'Every batch starts before sunrise. If you are not here at five you missed it'], [], 'ANA\nEvery batch starts before sunrise.\nIf you are not here at five you missed it', { kinds: ['character', 'dialogue'] });
  ok('a dialogue line split in two stays dialogue, both halves', r.paras[1].kind === 'dialogue' && r.paras[2].kind === 'dialogue', JSON.stringify(r.paras));
  r = await edit(['Alpha', 'Bravo', 'Charlie'], [], 'Alpha changed here\nBravo\nCharlie', { meanwhile: { id: 'p2', text: 'Charlie, fixed on the linked device', add: 'Added on the other device', at: 2 } });
  ok('a line changed meanwhile on a linked device keeps that change, and a line added there stays', JSON.stringify(r.paras.map(p => p.text)) === '["Alpha changed here","Bravo","Added on the other device","Charlie, fixed on the linked device"]', JSON.stringify(r.paras.map(p => p.text)));

  /* ---------------- Edit saved when the page is hidden; Save .txt ---------------- */
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(500);
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.showView('prompter'))); await sleep(300);
  await page.locator('.pr-open').click(); await page.waitForSelector('.prompter'); await sleep(300);
  await page.keyboard.press('Escape'); await sleep(300); await page.keyboard.press('e'); await sleep(300);
  await page.locator('.pr-edit-text').evaluate(ta => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
  await page.keyboard.type('\nA line typed and never saved');
  ok('typed and not saved: the update bar’s Reload knows (it asks first)', await page.evaluate(() => document.body.hasAttribute('data-draft-held')));
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); });
  await sleep(200);
  const saved = await page.evaluate(() => import('./js/store.js').then(s => s.db.logs.find(l => l.practice).script.paras.some(p => p.text === 'A line typed and never saved')));
  ok('…and the page hidden (the phone locked, another app) saves it into the script', saved && !(await page.evaluate(() => document.body.hasAttribute('data-draft-held'))));
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.locator('.pr-edit-tools button', { hasText: 'Save .txt' }).click()]);
  ok('Save .txt saves through the same route as the other exports (a download here)', !!dl && /\.txt$/.test(dl.suggestedFilename()), dl && dl.suggestedFilename());
  await page.locator('.pr-to-prompt').click(); await sleep(300);

  /* ---------------- Learn: its state, its end, one action per key; AltGr ---------------- */
  await page.locator('.pr-settings').click(); await sleep(350);
  await page.locator('.pr-panel .pr-tab[data-tab="controls"]').click(); await sleep(120);
  if (!(await page.locator('.pr-panel [data-twirl="keys"]').evaluate(d => d.open))) { await page.locator('.pr-panel [data-twirl="keys"] > summary').click(); await sleep(150); }
  ok('each Learn button is named for its action', (await page.locator('.pr-panel button[aria-label="Learn a key for Faster"]').count()) === 1);
  await page.locator('.pr-panel button[data-fk="learn:faster"]').click(); await sleep(150);
  ok('learning shows: the action’s button says Press…, and the hint stays', (await page.locator('.pr-panel button[data-fk="learn:faster"]').innerText()) === 'Press…' && (await page.evaluate(() => document.querySelector('.prompter').dataset.learning)) === 'faster');
  await page.keyboard.press('Escape'); await sleep(150);
  ok('…and Escape ends it, nothing learnt', !(await page.evaluate(() => document.querySelector('.prompter').dataset.learning)) && !(JSON.parse(await page.evaluate(() => localStorage.getItem('logi-prompter'))).keys || {}).faster && (await page.locator('.prompter').count()) === 1);
  await page.locator('.pr-panel button[data-fk="learn:faster"]').click(); await sleep(100); await page.keyboard.press('q'); await sleep(150);
  await page.locator('.pr-panel button[data-fk="learn:slower"]').click(); await sleep(100); await page.keyboard.press('q'); await sleep(150);
  const keys = JSON.parse(await page.evaluate(() => localStorage.getItem('logi-prompter'))).keys;
  ok('a key taught to a second action is taken from the first', keys.slower === 'KeyQ' && !keys.faster, JSON.stringify(keys));
  await page.keyboard.press('Escape'); await sleep(300);
  await page.keyboard.press('Home'); await sleep(100);
  const took = await page.evaluate(() => !window.dispatchEvent(new KeyboardEvent('keydown', { key: '}', code: 'Digit0', ctrlKey: true, altKey: true, bubbles: true, cancelable: true })));
  await sleep(250);
  ok('} typed with AltGr (Ctrl+Alt, as on many European keyboards) is still the prompter’s key', took && page.errors.length === 0);
  const before = await page.evaluate(() => document.querySelector('.pr-line.now')?.textContent || '');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', ctrlKey: true, bubbles: true, cancelable: true }))); await sleep(200);
  ok('…while Ctrl with a key that is not a symbol is still left alone', (await page.evaluate(() => document.querySelector('.pr-line.now')?.textContent || '')) === before);

  /* ---------------- a remote's commands for an older screen ---------------- */
  const peer = await page.evaluate(() => import('./js/prompter.js').then(m => [m.peerCommand('faster', undefined, { wpm: 140 }), m.peerCommand('slower', undefined, { wpm: 140 }), m.peerCommand('preset', 2, { wpm: 140 }), m.peerCommand('mirror', undefined, { mirror: true }), m.peerCommand('chapter', 1, { wpm: 140 }), m.peerCommand('faster', undefined, { wpm: 140, wpmStep: 5 })]));
  ok('a remote driving a screen on an older Vdex sends what it knows: wpm ± 5, set, or nothing', JSON.stringify(peer) === '[["wpm",5],["wpm",-5],["set",{"key":"wpm","value":120}],["set",{"key":"mirror","value":false}],null,["faster",null]]', JSON.stringify(peer));
  ok('no errors in Edit, Learn and the keys', page.errors.length === 0, page.errors.join(' | '));
  await ctx.close();

  /* ---------------- voice-follow only where voice is allowed ---------------- */
  ({ ctx, page } = await boot({ count: 0, voice: true, follow: true }, () => {
    localStorage.setItem('logi-voice-ok', '1');
    window.SpeechRecognition = window.webkitSpeechRecognition = class { start() {} stop() {} abort() {} };
  }));
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(500);
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.showView('prompter'))); await sleep(300);
  await page.locator('.pr-open').click(); await page.waitForSelector('.prompter'); await sleep(400);
  const following = () => page.evaluate(() => document.querySelector('.prompter').classList.contains('following'));
  const on = await following();
  await page.locator('.pr-panel .pr-tab[data-tab="controls"]').click(); await sleep(120);
  if (!(await page.locator('.pr-panel [data-twirl="methods"]').evaluate(d => d.open))) { await page.locator('.pr-panel [data-twirl="methods"] > summary').click(); await sleep(150); }
  await page.locator('.pr-panel input[data-fk="useVoice:"]').uncheck(); await sleep(250);
  ok('Voice switched off under Control methods while voice-follow is on: the script runs at its speed again', on && !(await following()), String(on));
  const logId = await page.evaluate(() => import('./js/store.js').then(s => s.db.logs.find(l => l.practice).id));
  await page.evaluate(id => import('./js/prompter.js').then(m => m.fromLink({ t: 'pr-cmd', log: id, cmd: 'follow', arg: true })), logId); await sleep(250);
  ok('…and a remote asking for voice-follow is not obeyed here', !(await following()));
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await sleep(300);

  /* ---------------- gamepads: polled only while one is connected; learnt with pedals off ---------------- */
  await page.evaluate(() => { window.__raf = 0; const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = f => { window.__raf++; return raf(f); }; });
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('logi-prompter')); p.usePedal = true; localStorage.setItem('logi-prompter', JSON.stringify(p)); });
  await page.evaluate(() => import('./js/prompter-stage.js').then(m => m.reload()));
  await page.locator('.pr-open').click(); await page.waitForSelector('.prompter'); await sleep(300); await page.keyboard.press('Escape'); await sleep(300);
  const r0 = await page.evaluate(() => window.__raf); await sleep(1000); const r1 = await page.evaluate(() => window.__raf);
  ok('pedals on, no gamepad: nothing is polled, frame after frame', r1 - r0 < 5, `${r1 - r0} frames asked for in a second`);
  await page.keyboard.press('Escape'); await sleep(300);
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('logi-prompter')); p.usePedal = false; localStorage.setItem('logi-prompter', JSON.stringify(p)); });
  await page.evaluate(() => import('./js/prompter-stage.js').then(m => m.reload()));
  await page.locator('.pr-open').click(); await page.waitForSelector('.prompter'); await sleep(300);
  await page.locator('.pr-panel .pr-tab[data-tab="controls"]').click(); await sleep(120);
  if (!(await page.locator('.pr-panel [data-twirl="keys"]').evaluate(d => d.open))) { await page.locator('.pr-panel [data-twirl="keys"] > summary').click(); await sleep(150); }
  await page.locator('.pr-panel button[data-fk="learn:toggle"]').click(); await sleep(100);
  await page.evaluate(() => {
    const pad = { id: 'Test pad (STANDARD GAMEPAD)', index: 0, buttons: Array.from({ length: 8 }, () => ({ pressed: false, value: 0 })) };
    navigator.getGamepads = () => [pad];
    window.dispatchEvent(new Event('gamepadconnected'));
    setTimeout(() => { pad.buttons[3] = { pressed: true, value: 1 }; }, 100);
  });
  await sleep(500);
  const learnt = JSON.parse(await page.evaluate(() => localStorage.getItem('logi-prompter')));
  ok('Learn hears a gamepad button even with pedals off, and switches them on', learnt.keys && learnt.keys.toggle === 'Pad3' && learnt.usePedal === true, JSON.stringify(learnt.keys));
  ok('no errors with voice and gamepads', page.errors.length === 0, page.errors.join(' | '));
  await ctx.close();

  /* ---------------- a page whose styles are older than the prompter ---------------- */
  ({ ctx, page } = await boot());
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(500);
  const id2 = await page.evaluate(() => import('./js/store.js').then(s => s.db.logs.find(l => l.practice).id));
  await page.evaluate(() => { for (const sh of document.styleSheets) if (/styles\.css/.test(sh.href || '')) { const r = [...sh.cssRules].findIndex(x => x.selectorText === '.pr-modes'); if (r >= 0) sh.deleteRule(r); } });
  await page.evaluate(id => import('./js/prompter.js').then(m => m.openPrompter(id)), id2); await sleep(300);
  ok('a page still on older styles does not open the prompter unstyled: it offers to reload', (await page.locator('.prompter').count()) === 0 && (await page.locator('.sheet[aria-label="Vdex was updated"] button', { hasText: 'Reload now' }).count()) === 1);
  await ctx.close();
  await browser.close();
})().catch(e => { console.log('FAIL the prompter v2 fixes spec crashed — ' + (e && e.stack || e)); process.exit(1); });
