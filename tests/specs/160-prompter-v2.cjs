// Prompter v2 (js/prompter.js, js/prompter-edit.js, js/prompter-controls.js): Edit, the whole script as text with its
// chapters, put back into the log so that unchanged lines keep their notes and marks; chapters on the stage and { };
// the Controls' search, ☆ favourites and looks; a pedal key taught with Learn; speed presets and a target time; the
// keyboard switched off; M, E and Shift F; the voice commands' words; the import options; and every look readable.
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const S = process.env.S;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const URL = process.env.VDEX_URL || 'http://localhost:8123/';
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('logi-prompter', JSON.stringify({ count: 0 })); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL); await page.waitForSelector('#rolodex .drum-btn');
  const logOf = () => page.evaluate(() => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.db.logs.find(l => l.practice)))));
  const prefs = () => page.evaluate(() => JSON.parse(localStorage.getItem('logi-prompter') || '{}'));
  const now = () => page.evaluate(() => document.querySelector('.pr-line.now')?.textContent || '');
  const panel = async open => { if (!!(await page.locator('.prompter .pr-panel.open').count()) !== open) { await page.locator('.pr-settings').click(); await sleep(350); } };
  const tab = async (t, twirl) => { await panel(true); await page.locator(`.pr-panel .pr-tab[data-tab="${t}"]`).click(); await sleep(120); if (twirl && !(await page.locator(`.pr-panel [data-twirl="${twirl}"]`).evaluate(d => d.open))) { await page.locator(`.pr-panel [data-twirl="${twirl}"] > summary`).click(); await sleep(150); } };

  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.openPracticeLog())); await sleep(600);
  // Two notes pinned to lines: one on a line that will be changed, one on a line that will be taken out.
  const L0 = await logOf();
  const every = L0.script.paras.find(p => /^Every batch/.test(p.text)), pulls = L0.script.paras.find(p => /^She pulls a sample/.test(p.text)), colour = L0.script.paras.find(p => /^That colour/.test(p.text));
  await page.evaluate(({ a, b, c }) => import('./js/store.js').then(s => s.update(d => { const l = d.logs.find(x => x.practice); const t = l.script.paras.find(p => p.id === a).text, at = t.indexOf('before sunrise'); l.notes.push({ id: 'n-every', frames: 1000, text: 'soft focus', at: new Date().toISOString(), para: a, start: at, end: at + 14, quote: 'before sunrise' }, { id: 'n-pulls', frames: 1001, text: 'cut this?', at: new Date().toISOString(), para: b, quote: 'She pulls a sample' }, { id: 'n-colour', frames: 1002, text: 'lovely', at: new Date().toISOString(), para: c, quote: 'That colour' }); })), { a: every.id, b: pulls.id, c: colour.id });
  await page.evaluate(() => import('./js/pages/tcnotes.js').then(m => m.showView('prompter'))); await sleep(400);
  await page.locator('.pr-open').click(); await page.waitForSelector('.prompter'); await sleep(300);
  await panel(false);

  /* ---------------- Edit ---------------- */
  await page.keyboard.press('e'); await sleep(300);
  ok('E opens Edit: the whole script as text, a line for each paragraph', (await page.evaluate(() => document.querySelector('.prompter').dataset.mode)) === 'edit' && (await page.locator('.pr-mode-edit').getAttribute('aria-pressed')) === 'true' && (await page.locator('.pr-edit-text').inputValue()).split('\n').length === L0.script.paras.length);
  ok('…with its counts at the foot', /13 paragraphs · \d+ words · \d+ characters · 0:\d\d at 140 wpm/.test(await page.locator('.pr-edit-foot').innerText()), await page.locator('.pr-edit-foot').innerText());
  ok('…and the floating bar out of the way', !(await page.locator('.pr-bottom').isVisible()));
  const text0 = await page.locator('.pr-edit-text').inputValue();
  const lines = text0.split('\n');
  const iEvery = lines.findIndex(t => /^Every batch/.test(t)), iPulls = lines.findIndex(t => /^She pulls/.test(t)), iLoad = lines.findIndex(t => /^EXT\. LOADING BAY/.test(t));
  lines[iEvery] = lines[iEvery].replace('Every batch', 'Every single batch'); // changed in place: keeps its note, on the same words
  lines.splice(iLoad, 0, 'Out on the loading bay'); // a new line above the scene: to become a chapter
  lines.splice(iPulls, 1); // taken out: its note keeps its quote
  await page.locator('.pr-edit-text').fill(lines.join('\n'));
  // § Make chapter: the cursor in the new line.
  await page.locator('.pr-edit-text').evaluate((ta, n) => { const ls = ta.value.split('\n'); let at = 0; for (let k = 0; k < n; k++) at += ls[k].length + 1; ta.focus(); ta.setSelectionRange(at + 3, at + 3); }, iLoad - 1);
  await page.locator('.pr-make-chapter').click(); await sleep(100);
  ok('§ Make chapter turns the line the cursor is in into a chapter', (await page.locator('.pr-edit-text').inputValue()).split('\n')[iLoad - 1] === '§ Out on the loading bay');
  await page.locator('.pr-to-prompt').click(); await sleep(500);
  const L1 = await logOf();
  const e1 = L1.script.paras.find(p => p.id === every.id), ch = L1.script.paras.find(p => p.chapter), nE = L1.notes.find(n => n.id === 'n-every'), nP = L1.notes.find(n => n.id === 'n-pulls'), nC = L1.notes.find(n => n.id === 'n-colour');
  ok('▶ Prompt puts it back: the changed line keeps its id, and its note stays on the same words', e1 && /^Every single batch/.test(e1.text) && nE.para === every.id && e1.text.slice(nE.start, nE.end) === 'before sunrise', JSON.stringify(nE));
  ok('…an unchanged line keeps its note', nC.para === colour.id && L1.script.paras.some(p => p.id === colour.id));
  ok('…a line taken out lets its note go, keeping its quote', !L1.script.paras.some(p => p.id === pulls.id) && nP.para === null && nP.quote === 'She pulls a sample');
  ok('…and the § line is a chapter', ch && ch.text === 'Out on the loading bay' && L1.script.paras.length === L0.script.paras.length, JSON.stringify(ch));
  ok('the chapter shows on the stage', (await page.locator('.pr-line[data-chapter]').count()) === 1 && (await page.evaluate(() => document.querySelector('.prompter').dataset.mode)) === 'prompt');
  await page.keyboard.press('Home'); await sleep(100); await page.keyboard.press('}'); await sleep(250);
  ok('} goes to the next chapter', /^Out on the loading bay/.test(await now()), await now());
  await tab('script', 'chapters');
  ok('Controls › Script › Chapters lists it', JSON.stringify(await page.locator('.pr-panel [data-twirl="chapters"] .pr-jump-item').allInnerTexts()) === '["§ Out on the loading bay"]');
  await panel(false);

  /* ---------------- the Controls: search, favourites, looks ---------------- */
  await tab('essentials');
  await page.locator('.pr-panel .pr-search').fill('gamepad'); await sleep(200);
  ok('Search finds a setting under any tab', JSON.stringify(await page.locator('.pr-panel .pr-twirl .twirl-name').allInnerTexts()).includes('Pedal / remote keys') && (await page.locator('.pr-panel .pr-tab.on').count()) === 0, JSON.stringify(await page.locator('.pr-panel .pr-twirl .twirl-name').allInnerTexts()));
  await page.locator('.pr-panel .pr-search').fill(''); await sleep(150);
  await tab('look');
  await page.locator('.pr-panel [data-twirl="colors"] .pr-star').click(); await sleep(150);
  await tab('essentials');
  ok('☆ pins a section to the top of Essentials, under Favourites', (await page.locator('.pr-panel .pr-favs-title').count()) === 1 && (await page.locator('.pr-panel [data-twirl="colors"]').count()) === 1 && JSON.parse(await page.evaluate(() => localStorage.getItem('logi-prompter-ui'))).fav.includes('colors'));
  await page.locator('.pr-panel .pr-all[aria-label="Expand all"]').click(); await sleep(150);
  ok('⊞ opens every section shown', (await page.locator('.pr-panel .pr-twirl').evaluateAll(ds => ds.every(d => d.open))));
  await page.locator('.pr-panel .pr-all[aria-label="Collapse all"]').click(); await sleep(150);
  await page.locator('.pr-panel [data-section="essentials"] .pr-look', { hasText: 'Paper' }).click(); await sleep(200);
  const paper = await page.evaluate(() => { const st = document.querySelector('.pr-stage'); return { bg: getComputedStyle(st).backgroundColor, light: st.dataset.light, font: getComputedStyle(document.querySelector('.pr-col')).fontFamily }; });
  ok('a look (Paper) changes the colours and the font at once', paper.bg === 'rgb(246, 241, 228)' && paper.light === 'on' && /Georgia/.test(paper.font), JSON.stringify(paper));
  await page.locator('.pr-panel [data-section="essentials"] .pr-look', { hasText: 'High contrast' }).click(); await sleep(150);
  // Every look is readable: its text on its background, and the lines read (dimmed) too, at WCAG AA for large text.
  const looks = await page.evaluate(() => import('./js/prompter-stage.js').then(m => m.LOOK_PRESETS.map(([id, , v]) => { const L = hx => { const c = [1, 3, 5].map(i => parseInt(hx.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }; /* WCAG's relative luminance */ const mix = (a, b, f) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * f + parseInt(b.slice(i, i + 2), 16) * (1 - f)).toString(16).padStart(2, '0')).join(''); const ratio = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }; return { id, text: ratio(v.fg, v.bg), dimmed: ratio(mix(v.fg, v.bg, (100 - v.dim) / 100), v.bg) }; })));
  ok('every look has AA contrast: its text 4.5:1 or more, its dimmed lines 3:1 or more', looks.every(x => x.text >= 4.5 && x.dimmed >= 3), JSON.stringify(looks.map(x => `${x.id} ${x.text.toFixed(1)}/${x.dimmed.toFixed(1)}`)));

  /* ---------------- a pedal key, presets, a target time, the keyboard off ---------------- */
  await tab('controls', 'keys');
  await page.locator('.pr-panel button[data-fk="learn:faster"]').click(); await sleep(100);
  ok('Learn asks for the key', /Press the key, pedal or gamepad button for faster/i.test(await page.locator('.pr-hint').innerText()), await page.locator('.pr-hint').innerText());
  await page.keyboard.press('q'); await sleep(200);
  const k1 = await prefs();
  ok('…and the key pressed is taught (no permission asked), with pedals switched on', k1.keys && k1.keys.faster === 'KeyQ' && k1.usePedal === true && (await page.locator('.pr-panel .pr-bind', { hasText: 'Faster' }).locator('.pr-bind-key').innerText()) === 'Q', JSON.stringify(k1.keys));
  await panel(false);
  const w0 = (await prefs()).wpm;
  await page.keyboard.press('q'); await sleep(150);
  ok('…and then does it', (await prefs()).wpm === w0 + 5, `${w0} → ${(await prefs()).wpm}`);
  await tab('controls', 'scrolling');
  await page.locator('.pr-panel input[data-fk="presets:"]').check(); await sleep(150);
  await panel(false);
  await page.keyboard.press('5'); await sleep(150);
  ok('speed presets: 5 is 180 wpm', (await prefs()).wpm === 180 && (await page.locator('.pr-wpm').innerText()) === '180 wpm');
  await tab('controls', 'scrolling');
  await page.locator('.pr-panel .pr-target').fill('1:00'); await page.locator('.pr-panel .pr-target-set').click(); await sleep(200);
  const tw = (await prefs()).wpm;
  ok('a target time sets the speed to read the rest in it', tw >= 60 && tw <= 120 && tw !== 180, String(tw));
  await tab('controls', 'methods');
  await page.locator('.pr-panel input[data-fk="useKeys:"]').uncheck(); await sleep(100);
  await panel(false);
  await page.keyboard.press('Space'); await sleep(300);
  ok('keyboard shortcuts off: Space does nothing', (await page.evaluate(() => document.querySelector('.prompter').dataset.state)) === 'paused');
  await page.keyboard.press('Escape'); await sleep(200);
  ok('…but Escape still works', (await page.locator('.prompter').count()) === 0);
  await page.locator('.pr-open').click(); await page.waitForSelector('.prompter'); await sleep(300);
  await tab('controls', 'methods');
  await page.locator('.pr-panel input[data-fk="useKeys:"]').check(); await page.locator('.pr-panel input[data-fk="useBar:"]').uncheck(); await sleep(100);
  await panel(false);
  ok('on-screen controls off: no floating bar', !(await page.locator('.pr-bottom').isVisible()));
  await tab('controls', 'methods'); await page.locator('.pr-panel input[data-fk="useBar:"]').check(); await panel(false);
  await page.keyboard.press('m'); await sleep(150);
  ok('M mirrors the script', (await page.evaluate(() => document.querySelector('.pr-stage').classList.contains('mirror'))) && (await prefs()).mirror === true);
  await page.keyboard.press('m'); await sleep(100);
  await page.keyboard.press('f'); await sleep(200);
  const marked = (await logOf()).notes.filter(n => /^⚑/.test(n.text)).length;
  ok('F marks the line (Shift F is full screen)', marked === 1, String(marked));
  await page.keyboard.press('Shift+F'); await sleep(400);
  ok('Shift F does not mark another', (await logOf()).notes.filter(n => /^⚑/.test(n.text)).length === 1);
  await page.keyboard.press('?'); await sleep(100);

  /* ---------------- voice commands and the import options: their words ---------------- */
  const cmds = await page.evaluate(() => import('./js/prompter-voice.js').then(v => [v.commandIn('prompter faster please', 'prompter'), v.commandIn('faster', 'prompter'), v.commandIn('ok prompter next paragraph', 'prompter'), v.commandIn('go to the next chapter', ''), v.commandIn('and so it goes', 'prompter')]));
  ok('voice commands are heard only after the wake word', JSON.stringify(cmds) === '["faster",null,"next","chapterNext",null]', JSON.stringify(cmds));
  const cleaned = await page.evaluate(() => import('./js/prompter-edit.js').then(m => m.cleanLines([{ text: '## The **brewery**' }, { text: 'It starts before' }, { text: 'sunrise, every day.' }, { text: '---' }, { text: '- a [link](http://x)' }], { stripMd: true, joinWrap: true }).map(x => x.text)));
  ok('the import options take Markdown off and join broken lines', JSON.stringify(cleaned) === '["The brewery","It starts before sunrise, every day.","a link"]', JSON.stringify(cleaned));
  await page.screenshot({ path: S + '/prompter-v2.png' });
  ok('no errors', errors.length === 0, errors.join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL the prompter v2 spec crashed — ' + (e && e.stack || e)); process.exit(1); });
