// Colour palettes (Vdex 1.7.12): a palette is built on a colour wheel, kept on the booking (booking.look) and given to
// scenes of its stripboard. Inside one device:
//  1. the colour maths (js/palette-core.js): exact colour codes for a dozen places on the two wheels, so a later change
//     to the tables cannot recolour saved palettes unnoticed; the thirty starting looks; what a stored palette is read
//     as when it is damaged; each move the editor makes on a draft, none of which changes the draft it was given;
//  2. the booking page: the Colour palettes fold after Shot list and before Notes, its line, js/palette.js fetched only
//     when the fold (or a shot list that shows a scene's colours) is first open, and a damaged look never stopping the
//     booking page or the stripboard page;
//  3. the editor: the looks, the scheme, the two wheels, the strength, the wheel by mouse and by keyboard, the tools,
//     Save, Save as a copy, Delete, the question on Escape, where the focus lands, and no "saved" after a refused save;
//  4. the Scenes sheet: All scenes and the sets, "now: <the other palette>", and a Save that changes only the boxes that
//     were changed;
//  5. the stripboard page: the section under the shot list, the band on a strip, the scene form, a new draft of the
//     script keeping the palettes by scene number, the printed board, the shot list's headings, and a board of 300
//     scenes still drawn again within a tenth of a second;
//  6. the colour script, Copy colours, Save picture and Copy from another booking;
//  7. nothing wider than a 320 or 360 px screen in Large and Extra large text, every button at least 44 px high, and the
//     chosen chip readable in the light and the dark theme;
//  8. two devices: a palette made on one survives a later change to the booking on the other.
// Screenshots when SHOTS is set.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { acceptTerms, moreTool, openBoard, holdPress } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const J = JSON.stringify;
const sorted = o => J(Object.keys(o || {}).sort().map(k => [k, o[k]])); // a set of links, whatever order its keys are stored in
const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// The board, in shooting order, which is not story order: [scene, INT or EXT, set, time of day, what happens, eighths
// of a page]; 0 ends a shooting day, and scene 9 waits under Not scheduled yet.
const BOARD = [['4', 'EXT', 'HARBOUR WALL', 'NIGHT', 'The lighthouse sweeps the water.', 11], ['1', 'INT', 'HARBOUR BREWING TAPROOM', 'MORNING', 'Early light through the dock windows.', 8], ['10', 'EXT', 'FISH MARKET', 'DAWN', 'Crates of ice.', 2], ['2', 'EXT', 'LOADING BAY', 'DAY', 'Tom rolls a keg to the van.', 4], 0,
  ['5A', 'INT', 'TAPROOM OFFICE', 'NIGHT', 'Ana alone with invoices.', 3], ['3', 'INT', "TOM'S VAN", 'DAY', 'Tom drives along the coast road.', 6], ['7', 'INT', 'HARBOUR BREWING TAPROOM', 'NIGHT', 'The taproom is full.', 16], ['8', 'EXT', 'HARBOUR WALL', 'DAY', 'Morning after. Gulls.', 1], 0,
  ['9', 'EXT', 'HARBOUR WALL', 'NIGHT', 'The lamp goes out.', 5]];
const SHOT_LIST = [{ id: 'sh1', text: 'Wide: the lighthouse', done: false, scene: '4' }, { id: 'sh2', text: 'Close: crates of ice', done: false, scene: '10' }, { id: 'sh3', text: 'Wide: the empty wall', done: false, scene: '8' }, { id: 'sh4', text: 'Cutaways', done: false }];
// The next draft of the script: scenes 1 to 7 keep their numbers, 8 to 10 are cut and 12 is new.
const DRAFT = `1 INT. HARBOUR BREWING TAPROOM - MORNING 1

Early light through the dock windows.

2 EXT. LOADING BAY - DAY 2

Tom rolls a keg to the van.

3 INT. TOM'S VAN - DAY 3

Tom drives along the coast road.

4 EXT. HARBOUR WALL - NIGHT 4

The lighthouse sweeps the water.

INT. TAPROOM OFFICE - NIGHT #5A#

Ana alone with invoices.

7 INT. HARBOUR BREWING TAPROOM - NIGHT 7

The taproom is full.

12 EXT. QUAY - DAY 12

The boats come in.
`;
// The five sets of starting looks and their six looks, as the editor offers them.
const SETS = [['Classic', 'Orange and teal|Golden hour|Moonlight|Neon night|Faded memory|Forest'], ['Genre', 'Thriller|Romance|Science fiction|Horror|Western|Comedy'], ['Time of day', 'Dawn|Midday|Overcast|Dusk|Blue hour|Night interior'],
  ['Mood', 'Calm|Tense|Joyful|Melancholy|Dreamlike|Menacing'], ['Era', '1970s|1980s neon|Sepia period|Bold three-colour|Bleach bypass|Pastel']];
// A scheme, a wheel, where the scheme sits, which of its hues, which ring and how strong → the colour, as 1.7.12 gives it.
const PINS = [['complementary', 'paint', 3, 0, 2, 'natural', '#21a097'], ['complementary', 'paint', 3, 1, 2, 'natural', '#d26139'], ['mono', 'paint', 4, 0, 0, 'faded', '#1d3342'], ['mono', 'paint', 4, 0, 4, 'vivid', '#a6cee8'],
  ['analogous', 'paint', 11, 2, 1, 'muted', '#9c7342'], ['analogous', 'paint', 0, 1, 3, 'vivid', '#b8dc88'], ['split', 'paint', 8, 1, 1, 'muted', '#758d55'], ['triadic', 'screen', 8, 2, 2, 'vivid', '#00ffff'],
  ['triadic', 'screen', 8, 1, 3, 'natural', '#fcfc86'], ['tetradic', 'paint', 6, 3, 0, 'natural', '#104e2e'], ['square', 'screen', 7, 3, 4, 'faded', '#d0f4f4'], ['square', 'paint', 0, 2, 2, 'vivid', '#662d91'], ['complementary', 'screen', 5, 1, 1, 'muted', '#9a6631']];

(async () => {
  const file = path.join(os.tmpdir(), `harbour-draft-${process.pid}.fountain`); fs.writeFileSync(file, DRAFT);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true, colorScheme: 'dark' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
  // every toast the page shows, kept for the spec to read (a toast is gone again after three seconds)
  await ctx.addInitScript(() => { window.__toasts = []; addEventListener('DOMContentLoaded', () => new MutationObserver(l => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList.contains('toast')) window.__toasts.push(n.textContent); }).observe(document.body, { childList: true })); });
  // every card of palettes that was ever put on the page, by the element it was put in: a fold's body is to be given its card once
  await ctx.addInitScript(() => { window.__cards = new Map(); addEventListener('DOMContentLoaded', () => new MutationObserver(l => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1) for (const c of n.matches('.pal-card') ? [n] : n.querySelectorAll('.pal-card')) { const into = c === n ? m.target : c.parentNode; window.__cards.set(into, (window.__cards.get(into) || new Set()).add(c)); } }).observe(document.body, { childList: true, subtree: true })); });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage();
  const errors = []; let quiet = false; // (quiet: while the spec itself makes a request fail)
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (!quiet && (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text()))) errors.push(m.text()); });
  const dialogs = []; let answer = true; page.on('dialog', d => { dialogs.push(d.message()); (answer ? d.accept() : d.dismiss()).catch(() => {}); });
  // js/palette.js is the half of the palettes that is fetched on first use: every request for it is counted
  const fetched = []; page.on('request', r => { if (/\/js\/palette\.js(\?|$)/.test(r.url())) fetched.push(r.url()); });
  let net = ''; // how that file answers: 'fail', 'slow', or as it is
  await page.route(/\/js\/palette\.js(\?|$)/, r => (net === 'fail' ? r.abort() : net === 'slow' ? sleep(700).then(() => r.continue()) : r.continue()));
  await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
  const shot = async name => { if (SHOTS) { await sleep(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };

  // ---- 1. the colour maths ----
  const core = await page.evaluate(([PINS]) => import('./js/palette-core.js').then(m => {
    const J = JSON.stringify, out = { threw: [] };
    // Everything handed to the module is frozen first: a move that changed what it was given would throw, and is noted.
    const ice = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(ice); } return o; };
    const run = (what, fn) => { try { return fn(); } catch (e) { out.threw.push(`${what}: ${e && e.message}`); return undefined; } };
    const cols = d => d.cols.map(c => `${c.k}${c.r}${c.v ? '!' : ''}`).join(' ');
    // the tables, whose order is stored format
    out.paint = m.WHEELS.paint.map(x => x.join(' ')).join(', '); out.screen = m.WHEELS.screen.map(x => x.join(' ')).join(', ');
    out.rings = J(m.RINGS); out.strengths = J(m.STRENGTHS); out.shares = J(m.SHARES);
    out.schemes = m.SCHEMES.map(s => `${s[0]} ${s[1]} ${s[2].join('.')}`).join(', '); out.described = m.SCHEMES.every(s => typeof s[3] === 'string' && s[3].length > 40 && /\.$/.test(s[3]));
    // exact colours
    out.pins = PINS.map(([scheme, wheel, hue, k, r, sat]) => { const c = m.coloursOf({ scheme, wheel, hue, sat, cols: [{ k, r }] }).find(x => x.k === k && x.r === r); return c && c.hex; });
    out.fallback = run('colourAt', () => [m.colourAt('nope', 15, 9, 'loud') === m.colourAt('paint', 3, 4, 'vivid'), m.colourAt(null, null, null, null), m.colourAt({}, {}, {}, {}), m.colourAt('screen', -1, -3, 'faded') === m.colourAt('screen', 11, 0, 'faded'), m.colourAt('paint', '4', '1', 'muted') === m.colourAt('paint', 4, 1, 'muted')]);
    out.lower = ['paint', 'screen'].every(w => m.STRENGTHS.every(([s]) => Array.from({ length: 60 }, (_, i) => m.colourAt(w, i / 5 | 0, i % 5, s)).every(x => /^#[0-9a-f]{6}$/.test(x))));
    out.names = [[3, 2], [3, 3], [3, 4], [3, 1], [3, 0]].map(([hh, r]) => m.colourName('paint', hh, r)).join('|');
    out.everyday = [...[[0, 0], [0, 1], [11, 1], [11, 0], [10, 1], [10, 0], [9, 1], [9, 0], [8, 0], [4, 0]].map(([hh, r]) => m.colourName('paint', hh, r)), ...[[0, 0], [11, 0], [10, 0], [6, 0]].map(([hh, r]) => m.colourName('screen', hh, r))].join('|');
    // the ink on a colour: whichever of black and white the WCAG formula gives the higher contrast, worked out here on its own
    const lum = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    out.ink = []; for (const w of ['paint', 'screen']) for (const [s] of m.STRENGTHS) for (let i = 0; i < 60; i++) { const hex = m.colourAt(w, i / 5 | 0, i % 5, s), L = lum(hex), want = 1.05 / (L + 0.05) > (L + 0.05) / 0.05 ? '#ffffff' : '#000000'; if (m.inkOn(hex) !== want) out.ink.push(hex); }
    out.inkOf = [m.inkOn('#fff200'), m.inkOn('#2e3192'), run('inkOn', () => m.inkOn('not a colour'))].join();
    // the starting looks
    out.sets = m.LOOKS.map(([set, list]) => [set, list.map(l => l[0]).join('|')]);
    out.badLooks = m.LOOKS.flatMap(([, list]) => list).filter(([, rc]) => {
      const sch = m.SCHEMES.find(s => s[0] === rc.scheme), whole = (n, max) => Number.isInteger(n) && n >= 0 && n <= max, pairs = (rc.cols || []).map(c => c[0] * 5 + c[1]);
      const valid = !!sch && whole(rc.hue, 11) && m.STRENGTHS.some(s => s[0] === rc.sat) && (rc.wheel === undefined || rc.wheel === 'screen') && pairs.length >= 1 && pairs.length <= 6 && new Set(pairs).size === pairs.length
        && rc.cols.every(c => whole(c[0], sch[2].length - 1) && whole(c[1], 4) && (c[2] === undefined || c[2] === 1)) && sch[2].every((_, k) => rc.cols.some(c => c[0] === k));
      // …and reading it changes nothing in it: the colours a look names are the colours the palette gets
      const t = valid && m.tidyPal(m.applyLook({}, rc)), hexes = t ? m.hexesOf(t) : [];
      return !(t && t.scheme === rc.scheme && t.hue === rc.hue && t.sat === rc.sat && t.wheel === (rc.wheel || 'paint') && J(t.cols) === J(rc.cols.map(c => (c[2] ? { k: c[0], r: c[1], v: true } : { k: c[0], r: c[1] }))) && hexes.length === rc.cols.length && new Set(hexes).size === hexes.length);
    }).map(l => l[0]);
    out.first = J(m.LOOKS[0][1][0]);
    // a stored palette, read with care
    const bomb = () => JSON.parse('{"toString":5,"valueOf":5}'); // what a file can carry that String() and Number() throw on
    out.notObjects = [null, undefined, 5, 'x', true, [], [{ id: 'a' }]].map(v => run('tidyPal', () => m.tidyPal(ice(v))));
    out.empty = J(run('tidyPal', () => m.tidyPal(ice({}))));
    out.hostile = J(run('tidyPal of a hostile record', () => m.tidyPal(ice({ id: 'x'.repeat(129), name: bomb(), wheel: '<img src=x onerror=alert(1)>', scheme: bomb(), hue: bomb(), sat: bomb(), cols: bomb(), note: bomb(), linked: 'yes', updatedAt: '5', hex: ['#000'], style: 'background:url(//x)' }))));
    out.tidied = J(run('tidyPal', () => m.tidyPal(ice({ id: 'p'.repeat(128), name: '  Harbour \n\t at   night ', wheel: 'screen', scheme: 'triadic', hue: 13, sat: 'faded', cols: [{ k: 0, r: 2 }, { k: '1', r: '3' }, { k: 0, r: 2 }, { k: 3, r: 1 }, { k: 1, r: 5 }, { k: 1.5, r: 2 }, { k: -1, r: 0 }, null, 'x', [0, 1], { k: 2, r: 0, v: true }, { k: 2, r: 1, v: 1 }], note: ' line one\nline two ', linked: true, updatedAt: 123, later: 'x' }))));
    // the key of the crew link that made a palette: kept on the link's palette alone, and only when it is one
    out.keys = run('tidyPal', () => { const of = (linked, key) => { const t = m.tidyPal(ice({ id: 'x', linked, key })); return 'key' in t ? t.key : '-'; };
      return [of(true, 'abc123'), of(true, '0123456789abcdefghijklmn'), Object.keys(m.tidyPal(ice({ id: 'x', linked: true, key: 'abc123' }))).slice(-3).join('>'), of(false, 'abc123'), of(undefined, 'abc123'), of('yes', 'abc123'), of(1, 'abc123'),
        of(true, 'abc12'), of(true, '0123456789abcdefghijklmno'), of(true, 'ABC123'), of(true, 'abc 123'), of(true, 'abc123\n'), of(true, 7), of(true, null), of(true, bomb()), of(true, ['abc123'])].join(); });
    out.hues = [13, -1, '4', 2.5, 'NaN', null, Infinity, -13, 11.4, '', ' 7 '].map(hue => run('hue', () => m.tidyPal(ice({ hue })).hue)).join();
    out.fallbacks = run('tidyPal', () => { const t = m.tidyPal(ice({ scheme: 'constructor', sat: 'loud', wheel: 'SCREEN', updatedAt: NaN, linked: 1 })); return [t.scheme, t.sat, t.wheel, t.updatedAt, 'linked' in t].join(); });
    const film = '\u{1F3AC}';
    out.long = run('long texts', () => { const a = m.tidyPal(ice({ name: 'x'.repeat(5000), note: 'n'.repeat(700) })), b = m.tidyPal(ice({ name: film.repeat(100), note: film.repeat(700) })), c = m.tidyPal(ice({ name: 'a' + film.repeat(100) }));
      return [a.name.length, a.note.length, b.name === film.repeat(80), [...b.note].length, c.name === 'a' + film.repeat(79)].join(); });
    out.six = run('six', () => cols(m.tidyPal(ice({ scheme: 'complementary', cols: [0, 1, 2, 3, 4].flatMap(r => [{ k: 0, r }, { k: 1, r }]) }))));
    out.missing = run('missing hues', () => [cols(m.tidyPal(ice({ scheme: 'triadic', cols: [{ k: 1, r: 4 }] }))), cols(m.tidyPal(ice({ scheme: 'square', cols: [{ k: 0, r: 3 }, { k: 0, r: 0 }, { k: 0, r: 1 }, { k: 0, r: 2 }, { k: 0, r: 4 }, { k: 1, r: 1 }] }))), cols(m.tidyPal(ice({ scheme: 'analogous', cols: 'no' })))]).join(' | ');
    // a booking's palettes and links
    const damaged = ice({ look: { palettes: [null, 5, 'a', { id: '' }, { name: 'no id' }, { id: 7 }, { id: 'a', name: 'First' }, { id: 'a', name: 'Again' }, { id: 'b' }], scenes: JSON.parse('{"s1":"a","s2":"gone","s3":5,"s4":null,"s5":{"id":"a"},"constructor":"a","toString":"b","__proto__":"a","s6":"b"}') } });
    out.pals = run('palsOf', () => m.palsOf(damaged).map(p => `${p.id}:${p.name}`).join());
    out.links = run('linksOf', () => { const l = m.linksOf(damaged); return [J(l), Object.getPrototypeOf(l) === Object.prototype, l !== damaged.look.scenes].join(' '); });
    out.none = [null, undefined, 5, 'x', [], {}, { look: 5 }, { look: 'x' }, { look: [] }, { look: {} }, { look: { palettes: null } }, { look: { palettes: [null], scenes: null } }, { look: { palettes: 'x' } }, { look: { palettes: { 0: { id: 'a' } } } }].map(b => run('a booking without palettes', () => J([m.palsOf(ice(b)), m.linksOf(b)])));
    out.badScenes = [null, undefined, [], ['a'], 'text', 5].map(scenes => run('damaged links', () => J(m.linksOf(ice({ look: { palettes: [{ id: 'a' }], scenes } })))));
    // a palette's colours
    const d0 = ice(m.newDraft());
    out.newDraft = J(d0); out.fresh = m.newDraft() !== m.newDraft() && m.newDraft().cols !== m.newDraft().cols;
    out.colours = J(m.coloursOf(d0)); out.hexes = m.hexesOf(d0).join();
    out.parts = [3, 6].map(n => m.coloursOf(ice({ scheme: 'mono', cols: [{ k: 0, r: 0 }, { k: 0, r: 1 }, { k: 0, r: 2 }, { k: 0, r: 3 }, { k: 0, r: 4 }].slice(0, n === 6 ? 5 : n).concat(n === 6 ? [{ k: 1, r: 2 }] : []), ...(n === 6 && { scheme: 'complementary' }) })).map(c => `${c.part} ${c.share}`).join(', '));
    out.vivid = run('coloursOf', () => { const c = m.coloursOf(ice({ scheme: 'complementary', hue: 3, sat: 'faded', cols: [{ k: 0, r: 2 }, { k: 1, r: 3, v: true }] })); return [c[0].hex === m.colourAt('paint', 3, 2, 'faded'), c[1].hex === m.colourAt('paint', 9, 3, 'vivid'), c[1].hex !== m.colourAt('paint', 9, 3, 'faded'), c[0].v, c[1].v].join(); });
    out.gradient = [m.gradient(d0), m.gradient(d0, '180deg'), run('gradient', () => m.gradient(d0, '90deg);background:url(//x'))];
    out.chip = m.chipStyle(d0);
    out.summary = [m.summary(d0), m.summary(ice({ wheel: 'screen', scheme: 'triadic', sat: 'vivid' }))].join(' | ');
    out.startCols = [m.startCols('triadic', 3), m.startCols('mono', 2), m.startCols('mono', 1)].map(c => cols({ cols: c })).join(' | ');
    out.naming = [m.defaultName(d0), m.defaultName(ice({ scheme: 'mono', hue: 0, cols: [{ k: 0, r: 0 }] })), m.defaultName(d0, ['Complementary: blue-green']), m.uniqueName('Dusk', []), m.uniqueName('Dusk', ['Dusk', 'Dusk 2']), (n => `${n.length} ${n.slice(-2)}`)(m.uniqueName('y'.repeat(80), ['y'.repeat(80)]))].join(' | ');
    // the editor's moves
    const shown = (o, d) => (o === undefined ? 'threw' : o.d === d ? `same ${o.sel}` : `${o.d.hue}: ${cols(o.d)} sel ${o.sel}`);
    const mv = (fn, d, sel, ...a) => shown(run(fn.name, () => fn(d, sel, ...a)), d);
    const mine = ice({ id: 'p1', ...d0, name: 'Mine', note: 'Keep me', wheel: 'screen' });
    out.applyLook = J(run('applyLook', () => m.applyLook(mine, ice({ scheme: 'triadic', hue: 8, sat: 'vivid', cols: [[0, 2], [2, 2], [0, 0], [1, 3, 1]] }))));
    out.applyScreen = run('applyLook', () => m.applyLook(d0, ice({ wheel: 'screen', scheme: 'mono', hue: 2, sat: 'muted', cols: [[0, 1]] })).wheel);
    // (the main colour is the scheme's second hue here: red-orange, on the light ring, kept vivid)
    const turned = ice({ ...d0, cols: [{ k: 1, r: 3, v: true }, { k: 0, r: 2 }] }), memo = {};
    const tri = ice(run('setScheme', () => m.setScheme(turned, 'triadic', memo)));
    out.setScheme = J(tri); out.sameMain = !!tri && m.coloursOf(tri)[0].hex === m.coloursOf(turned)[0].hex && m.coloursOf(tri)[0].name === 'Light red-orange';
    const back = ice(run('setScheme', () => m.setScheme(tri, 'complementary', memo)));
    out.memo = [J(back) === J(turned), J(run('setScheme', () => m.setScheme(back, 'triadic', memo))) === J(tri), J(run('setScheme', () => m.setScheme(tri, 'complementary')))].join(' ');
    out.sameScheme = m.setScheme(turned, 'complementary', {}) === turned && m.setScheme(turned, 'nope', {}) === turned;
    // the other wheel: the main colour lands on the hue nearest to it in real colour, worked out here on its own
    const angle = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); return !d ? 0 : 60 * (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4); };
    const gap = (a, b) => Math.abs(((angle(a) - angle(b) + 540) % 360) - 180), nearest = (hex, wheel) => m.WHEELS[wheel].map(([, x], i) => [gap(hex, x), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][1];
    out.setWheel = [];
    for (const [from, to] of [['paint', 'screen'], ['screen', 'paint']]) for (let hh = 0; hh < 12; hh++) for (const k of [0, 1]) {
      const d = ice({ ...d0, wheel: from, hue: hh, cols: k ? [{ k: 1, r: 1 }, { k: 0, r: 4 }] : d0.cols }), was = (hh + k * 6) % 12, n = run('setWheel', () => m.setWheel(d, to));
      if (!n || n.wheel !== to || (n.hue + k * 6) % 12 !== nearest(m.WHEELS[from][was][1], to) || J(n.cols) !== J(d.cols) || n.scheme !== d.scheme || n.sat !== d.sat) out.setWheel.push(`${from} ${hh} ${k}`);
    }
    out.wheelPins = [m.setWheel(d0, 'screen').hue, m.setWheel(ice({ ...d0, cols: [{ k: 1, r: 2 }, { k: 0, r: 2 }] }), 'screen').hue, m.setWheel(d0, 'paint') === d0, m.setWheel(d0, 'nope') === d0].join();
    out.setStrength = [J(m.setStrength(d0, 'faded')) === J({ ...d0, sat: 'faded' }), m.setStrength(d0, 'loud') === d0, m.setStrength(d0, 'natural') === d0].join();
    const three = ice({ ...d0, cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }, { k: 0, r: 3 }] }), tint = ice({ ...d0, cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }, { k: 0, r: 4, v: true }] }), pale = ice({ ...d0, cols: [{ k: 0, r: 4 }, { k: 1, r: 2 }] }), dark = ice({ ...d0, cols: [{ k: 0, r: 0 }, { k: 1, r: 2 }] });
    const full = ice({ ...d0, cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }, { k: 0, r: 3 }, { k: 0, r: 4 }, { k: 0, r: 1 }, { k: 0, r: 0 }] }), vividAll = ice({ ...d0, sat: 'vivid' });
    out.place = { dot: mv(m.place, d0, 0, 9, 2), hue: mv(m.place, d0, 1, 10, 2), ring: mv(m.place, d0, 1, 10, 4), own: mv(m.place, d0, 0, 3, 0), swap: mv(m.place, tint, 0, 5, 4), wraps: mv(m.place, d0, 0, 15, 9), sel: mv(m.place, d0, 7, 3, 4) };
    out.rings2 = { lighter: mv(m.lighter, d0, 0), darker: mv(m.darker, d0, 0), skipUp: mv(m.lighter, three, 0), skipDown: mv(m.darker, three, 2), top: mv(m.lighter, pale, 0), rim: mv(m.darker, dark, 0), blocked: mv(m.lighter, ice({ ...d0, cols: [{ k: 0, r: 3 }, { k: 1, r: 2 }, { k: 0, r: 4 }] }), 0) };
    out.order = { up: mv(m.moveUp, three, 2), first: mv(m.moveUp, three, 0), down: mv(m.moveDown, three, 0), last: mv(m.moveDown, three, 2) };
    out.add = { lighter: mv(m.addTint, d0, 0), darker: mv(m.addTint, three, 0), pale: mv(m.addTint, pale, 0), full: mv(m.addTint, full, 0) };
    out.remove = { first: mv(m.removeCol, three, 0), last: mv(m.removeCol, three, 2), only: mv(m.removeCol, three, 1) };
    const kept = run('toggleVivid', () => m.toggleVivid(d0, 0));
    out.keep = { on: shown(kept, d0), off: kept && J(m.toggleVivid(ice(kept.d), 0).d.cols[0]), vivid: mv(m.toggleVivid, vividAll, 0) };
    out.canDo = [J(run('canDo', () => m.canDo(d0, 0))), J(m.canDo(three, 2)), m.canDo(vividAll, 0).vivid, m.canDo(full, 0).add].join(' ');
    out.unchanged = J(d0) === out.newDraft && J(three.cols) === '[{"k":0,"r":2},{"k":1,"r":2},{"k":0,"r":3}]';
    // what a crew link carries of a palette
    const stored = ice({ id: 'x', name: ' Harbour  at night ', wheel: 'screen', scheme: 'triadic', hue: 8, sat: 'vivid', cols: [{ k: 0, r: 2, v: true }, { k: 1, r: 3 }, { k: 2, r: 0 }], note: 'secret', linked: true, key: 'abc123', updatedAt: 5 });
    out.toLink = [J(run('toLink', () => m.toLink(stored))), J(m.toLink(d0))];
    out.fromLink = [J(run('fromLink', () => m.fromLink(ice(m.toLink(stored))))), m.fromLink(null), m.fromLink(ice({ scheme: 'nope', cols: [{ k: 0, r: 2 }] })), m.fromLink(ice({ scheme: 'mono', cols: [] }))];
    return out;
  }), [PINS]);
  ok('the painter’s wheel is twelve hues from yellow clockwise, in this order', core.paint === 'Yellow #fff200, Yellow-green #8cc63f, Green #00a651, Blue-green #00a99d, Blue #0072bc, Blue-purple #2e3192, Purple #662d91, Red-purple #b5127d, Red #ed1c24, Red-orange #f15a24, Orange #f7941d, Yellow-orange #fdb913', core.paint);
  ok('the screen wheel is twelve hues from yellow clockwise, in this order', core.screen === 'Yellow #ffff00, Lime #80ff00, Green #00ff00, Spring green #00ff80, Cyan #00ffff, Azure #0080ff, Blue #0000ff, Violet #8000ff, Magenta #ff00ff, Rose #ff0080, Red #ff0000, Orange #ff8000', core.screen);
  ok('the rings run from very dark at the rim to pale by the middle, and the strengths from vivid to faded', core.rings === '[["Very dark",0,0.5],["Dark",0,0.25],["",0,0],["Light",255,0.38],["Pale",255,0.65]]' && core.strengths === '[["vivid","Vivid",1],["natural","Natural",0.75],["muted","Muted",0.55],["faded","Faded",0.4]]', core.rings + ' ' + core.strengths);
  ok('the seven schemes keep their keys, names and steps round the wheel, each with a line on what it is good for', core.schemes === 'mono Monochromatic 0, analogous Analogous 0.1.11, complementary Complementary 0.6, split Split-complementary 0.5.7, triadic Triadic 0.4.8, tetradic Tetradic 0.2.6.8, square Square 0.3.6.9' && core.described, core.schemes);
  ok('the shares of the frame for one to six colours are as they were', core.shares === '{"1":[100],"2":[70,30],"3":[60,30,10],"4":[55,25,12,8],"5":[50,22,12,9,7],"6":[46,22,12,8,7,5]}', core.shares);
  for (const [i, [scheme, wheel, hue, k, r, sat, hex]] of PINS.entries()) ok(`${scheme} on the ${wheel === 'paint' ? 'painter’s' : 'screen'} wheel at hue ${hue}: its hue ${k + 1} on ring ${r}, ${sat}, is ${hex}`, core.pins[i] === hex, String(core.pins[i]));
  ok('a colour asked for with a wrong wheel, hue, ring or strength falls back to one that exists, and never throws', J(core.fallback) === '[true,"#fff200","#fff200",true,true]', J(core.fallback));
  ok('every colour of both wheels at every strength is a lower-case #rrggbb code', core.lower);
  ok('a colour is named by its ring and its hue', core.names === 'Blue-green|Light blue-green|Pale blue-green|Dark blue-green|Very dark blue-green', core.names);
  ok('where "dark yellow" would mislead, the everyday word follows in brackets', core.everyday === 'Very dark yellow (olive)|Dark yellow (olive yellow)|Dark yellow-orange (ochre)|Very dark yellow-orange (bronze)|Dark orange (caramel)|Very dark orange (brown)|Dark red-orange (rust)|Very dark red-orange (chestnut)|Very dark red (maroon)|Very dark blue (navy)|Very dark yellow (olive)|Very dark orange (brown)|Very dark red (maroon)|Very dark blue (navy)', core.everyday);
  ok('the ink on a colour is black or white, whichever has the higher contrast, for all 480 colours', core.ink.length === 0 && core.inkOf === '#000000,#ffffff,#ffffff', core.ink.slice(0, 5).join() + ' ' + core.inkOf);
  ok('the starting looks are five sets of six, under these names', J(core.sets) === J(SETS), J(core.sets));
  ok('every look is a palette as it stands: a known scheme and strength, each colour on a hue of its scheme and a ring of the wheel, none twice, none missing, six at most', core.badLooks.length === 0, core.badLooks.join());
  ok('the first look is Orange and teal: opposites from blue-green, natural, one colour each', core.first === '["Orange and teal",{"scheme":"complementary","hue":3,"sat":"natural","cols":[[0,2],[1,2]]}]', core.first);
  ok('what is not an object is no palette', core.notObjects.every(x => x === null), J(core.notObjects));
  const EMPTY = '{"id":"","name":"","wheel":"paint","scheme":"mono","hue":0,"sat":"natural","cols":[{"k":0,"r":2},{"k":0,"r":4},{"k":0,"r":0},{"k":0,"r":3},{"k":0,"r":1}],"note":"","updatedAt":0}';
  ok('an empty record is read as a palette of one hue, natural, with no name', core.empty === EMPTY, core.empty);
  ok('a record whose every field is hostile is read as that same empty palette, with nothing of it kept', core.hostile === EMPTY, core.hostile);
  ok('a stored palette is tidied field by field: white space in the name, the hue wrapped, colours that are no place on its scheme or are there twice left out, "vivid" only when true, and no field it does not know', core.tidied === `{"id":"${'p'.repeat(128)}","name":"Harbour at night","wheel":"screen","scheme":"triadic","hue":1,"sat":"faded","cols":[{"k":0,"r":2},{"k":1,"r":3},{"k":2,"r":0,"v":true},{"k":2,"r":1}],"note":" line one\\nline two ","linked":true,"updatedAt":123}`, core.tidied);
  ok('a palette a crew link made keeps the key the link had for it, 6 to 24 characters of 0-9 and a-z, after its mark', String(core.keys).split(',').slice(0, 3).join() === 'abc123,0123456789abcdefghijklmn,linked>key>updatedAt', String(core.keys));
  ok('…a palette that is not marked as a link’s keeps no key (so a copy of one has none), and a key that is no such text is dropped: five characters, 25, capitals, a space, a line end, a number, an object, a list', String(core.keys).split(',').length === 16 && String(core.keys).split(',').slice(3).every(x => x === '-'), String(core.keys));
  ok('a hue is wrapped into 0 to 11, read from text, and 0 when it is no number', core.hues === '1,11,4,3,0,0,0,11,11,0,7', core.hues);
  ok('an unknown scheme is the first one, an unknown strength natural, an unknown wheel the painter’s', core.fallbacks === 'mono,natural,paint,0,false', core.fallbacks);
  ok('a name is cut to 80 characters and a note to 600, never through the middle of an emoji', core.long === '80,600,true,600,true', core.long);
  ok('a palette holds six colours at most, the first six', core.six === '00 10 01 11 02 12', core.six);
  ok('a hue of the scheme without a colour gets one on the main colour’s ring, and a palette with none starts afresh', core.missing === '14 04 24 | 03 00 01 11 23 33 | 02 12 22', core.missing);
  ok('a booking’s palettes are those with an id, each id once', core.pals === 'a:First,b:', core.pals);
  ok('its links are a new plain object of the scenes that name one of them: no dangling link, no key every object answers to', core.links === '{"s1":"a","s6":"b"} true true', core.links);
  ok('a booking with no look, or a look that is not one, has no palettes and no links', core.none.every(x => x === '[[],{}]'), J(core.none));
  ok('links that are not an object are no links', core.badScenes.every(x => x === '{}'), J(core.badScenes));
  ok('a new draft is Orange and teal with no name, no note and no id, and each is its own', core.newDraft === '{"name":"","wheel":"paint","scheme":"complementary","hue":3,"sat":"natural","cols":[{"k":0,"r":2},{"k":1,"r":2}],"note":""}' && core.fresh, core.newDraft);
  ok('a palette’s colours come with their code, name, part and share of the frame', core.colours === '[{"hex":"#21a097","name":"Blue-green","part":"Main","share":70,"k":0,"r":2,"v":false},{"hex":"#d26139","name":"Red-orange","part":"Second","share":30,"k":1,"r":2,"v":false}]' && core.hexes === '#21a097,#d26139', core.colours);
  ok('the first colour is Main, the next Second, the rest Accent, and their shares add up', J(core.parts) === J(['Main 60, Second 30, Accent 10', 'Main 46, Second 22, Accent 12, Accent 8, Accent 7, Accent 5']), J(core.parts));
  ok('a colour kept vivid is worked out at full strength while the others follow the palette’s', core.vivid === 'true,true,true,false,true', core.vivid);
  ok('a palette is one background of bands as wide as the shares, and its direction cannot carry anything else', J(core.gradient) === J(['linear-gradient(90deg, #21a097 0 70%, #d26139 70% 100%)', 'linear-gradient(180deg, #21a097 0 70%, #d26139 70% 100%)', 'linear-gradient(90deg, #21a097 0 70%, #d26139 70% 100%)']), J(core.gradient));
  ok('the printable strip carries its whole style', core.chip === 'display:inline-block;width:3.6em;height:.8em;vertical-align:middle;border:1px solid #0003;border-radius:2px;background:linear-gradient(90deg, #21a097 0 70%, #d26139 70% 100%);-webkit-print-color-adjust:exact;print-color-adjust:exact;forced-color-adjust:none', core.chip);
  ok('a palette is summed up by its scheme and strength, and its wheel when it is the screen’s', core.summary === 'Complementary · natural | Triadic · vivid · screen wheel', core.summary);
  ok('a scheme starts with one colour of each hue on one ring; one hue alone gets its whole spoke, that ring first and then the one furthest from it', core.startCols === '03 13 23 | 02 04 00 03 01 | 01 04 03 02 00', core.startCols);
  ok('a palette left without a name is named from its scheme and main colour, and a name already taken gets a number inside its 80 characters', core.naming === 'Complementary: blue-green | Monochromatic: very dark yellow | Complementary: blue-green 2 | Dusk | Dusk 3 | 80  2', core.naming);
  ok('a look gives the draft its wheel, scheme, place, strength and colours, and leaves its id, name and note', core.applyLook === '{"id":"p1","name":"Mine","wheel":"paint","scheme":"triadic","hue":8,"sat":"vivid","cols":[{"k":0,"r":2},{"k":2,"r":2},{"k":0,"r":0},{"k":1,"r":3,"v":true}],"note":"Keep me"}' && core.applyScreen === 'screen', core.applyLook + ' ' + core.applyScreen);
  ok('another scheme keeps the main colour where it is, as its first hue, and starts the others afresh on its ring', core.setScheme === '{"name":"","wheel":"paint","scheme":"triadic","hue":9,"sat":"natural","cols":[{"k":0,"r":3,"v":true},{"k":1,"r":3},{"k":2,"r":3}],"note":""}' && core.sameMain, core.setScheme);
  ok('a scheme that was left comes back as it was while the editor remembers it, and starts afresh when it does not', core.memo === 'true true {"name":"","wheel":"paint","scheme":"complementary","hue":9,"sat":"natural","cols":[{"k":0,"r":3,"v":true},{"k":1,"r":3}],"note":""}' && core.sameScheme, core.memo);
  ok('the other wheel keeps every colour’s place and turns so the main colour lands on the hue nearest to it in real colour, from each of the 24 hues', core.setWheel.length === 0 && core.wheelPins === '4,5,true,true', core.setWheel.join(' | ') + ' ' + core.wheelPins);
  ok('a strength changes the strength alone', core.setStrength === 'true,true,true', core.setStrength);
  ok('a tap on a cell that holds a colour selects it and moves nothing', core.place.dot === 'same 1', core.place.dot);
  ok('a tap on another hue turns the whole scheme so the selected colour lands there, on that cell’s ring', core.place.hue === '4: 02 12 sel 1' && core.place.ring === '4: 02 14 sel 1', J(core.place));
  ok('a tap on another ring of its own hue moves only that colour', core.place.own === '3: 00 12 sel 0', core.place.own);
  ok('a colour of the same hue already on that ring changes rings with it', core.place.swap === '5: 04 12 02! sel 0', core.place.swap);
  ok('a hue past the wheel wraps, a ring past it stops at the edge, and a colour that is not there counts as the main one', core.place.wraps === '3: 04 12 sel 0' && core.place.sel === '3: 04 12 sel 0', J(core.place));
  ok('Lighter and Darker move a colour one ring, past a ring another colour of its hue is on, and no further than the wheel', J(core.rings2) === J({ lighter: '3: 03 12 sel 0', darker: '3: 01 12 sel 0', skipUp: '3: 04 12 03 sel 0', skipDown: '3: 02 12 01 sel 2', top: 'same 0', rim: 'same 0', blocked: 'same 0' }), J(core.rings2));
  ok('More and Less of the frame move a colour one place in the list, still selected', J(core.order) === J({ up: '3: 02 03 12 sel 1', first: 'same 0', down: '3: 12 02 03 sel 1', last: 'same 2' }), J(core.order));
  ok('Tint or shade adds a colour of the same hue on the nearest free ring, the lighter side first, and selects it; six is the most', J(core.add) === J({ lighter: '3: 02 12 03 sel 2', darker: '3: 02 12 03 01 sel 3', pale: '3: 04 12 03 sel 2', full: 'same 0' }), J(core.add));
  ok('Remove takes a colour away only while its hue keeps another, and selects the one that took its place, or the last', J(core.remove) === J({ first: '3: 12 03 sel 0', last: '3: 02 12 sel 1', only: 'same 1' }), J(core.remove));
  ok('Keep vivid marks one colour, a second time unmarks it, and does nothing when every colour is vivid', J(core.keep) === J({ on: '3: 02! 12 sel 0', off: '{"k":0,"r":2}', vivid: 'same 0' }), J(core.keep));
  ok('what a tool can do is asked of the moves themselves', core.canDo === '{"lighter":true,"darker":true,"up":false,"down":true,"add":true,"remove":false,"vivid":true} {"lighter":true,"darker":true,"up":true,"down":false,"add":true,"remove":true,"vivid":true} false false', core.canDo);
  ok('no move changed the draft it was given (each was frozen)', core.threw.length === 0 && core.unchanged, core.threw.join(' | '));
  ok('a crew link carries a palette’s name and recipe: no id, no note, no times, and not the key another link gave it', J(core.toLink) === J(['{"name":"Harbour at night","wheel":"screen","scheme":"triadic","hue":8,"sat":"vivid","cols":[{"k":0,"r":2,"v":true},{"k":1,"r":3},{"k":2,"r":0}]}', '{"name":"","scheme":"complementary","hue":3,"sat":"natural","cols":[{"k":0,"r":2},{"k":1,"r":2}]}']), J(core.toLink));
  ok('…and is read back as that palette, or as none when its scheme is unknown or it has no colours', J(core.fromLink) === J(['{"name":"Harbour at night","wheel":"screen","scheme":"triadic","hue":8,"sat":"vivid","cols":[{"k":0,"r":2,"v":true},{"k":1,"r":3},{"k":2,"r":0}]}', null, null, null]), J(core.fromLink));

  // ---- the booking ----
  const seed = (pg, d0, d1) => pg.evaluate(([rows, shots, d0, d1]) => import('./js/store.js').then(s => {
    s.loadSample();
    const b = s.db.bookings.find(x => /Harbour/.test(x.title)) || s.db.bookings[0]; let day = 0;
    const list = rows.map(r => (r ? { id: 's' + r[0], type: 'scene', scene: r[0], ie: r[1], set: r[2], tod: r[3], dn: '', desc: r[4], cast: [], eighths: r[5], notes: '' } : { id: 'day-' + ++day, type: 'break' }));
    s.update(D => { const x = D.bookings.find(z => z.id === b.id); x.date = d0; x.endDate = d1; x.board = { list, cast: [], updatedAt: Date.now() }; delete x.look; x.notes = 'Park on Quay Street'; x.shots = shots; x.updatedAt = Date.now(); });
    return b.id;
  }), [BOARD, SHOT_LIST, d0, d1]);
  const id = await seed(page, iso(3), iso(4));
  const toBooking = async (pg = page) => { await pg.evaluate(() => window.logiGo('bookings')); await pg.waitForFunction(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), id); await pg.waitForSelector('.bk-detail'); await sleep(300); };
  const booking = () => page.evaluate(x => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.byId('bookings', x)))), id);
  const look = async () => (await booking()).look || null;
  // The look written as another device, or a file, would have left it; `json` for what only a file can hold.
  const setLook = (l, json) => page.evaluate(([x, l, json]) => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); if (json) b.look = JSON.parse(json); else if (l === null) delete b.look; else b.look = l; b.updatedAt = Date.now(); })), [id, l === undefined ? null : l, json || '']);
  // a change to the booking that is not about its palettes (its notes), or a field a later Vdex might put on its first palette
  const touch = later => page.evaluate(([x, later]) => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); if (later) b.look.palettes[0].later = later; else b.notes += '.'; b.updatedAt = Date.now(); })), [id, later || '']);
  // Vdex read-only: 'write' refuses the write itself (a form may still open), 'all' refuses everything, '' is as it was
  const readOnly = how => page.evaluate(how => import('./js/store.js').then(s => s.setGate(how === 'write' ? o => !!(o && o.form) : how ? () => false : null)), how);
  const toasts = () => page.evaluate(() => window.__toasts.splice(0));
  const A = { id: 'pA', name: 'Harbour at night', scheme: 'complementary', hue: 3, sat: 'natural', cols: [{ k: 0, r: 1 }, { k: 1, r: 3 }], note: '', updatedAt: 1 };
  const B = { id: 'pB', name: 'Golden hour', scheme: 'analogous', hue: 11, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 2, r: 2 }, { k: 1, r: 3 }, { k: 2, r: 0 }], note: '', updatedAt: 1 };

  // ---- 2. the booking page ----
  await toBooking();
  const production = await page.evaluate(() => [...document.querySelectorAll('.bk-group-production > details')].map(d => d.id).join());
  ok('the booking page has a Colour palettes fold straight after Shot list and before Notes', production === 'bk-callsheet,bk-strip,bk-shots,bk-palettes,bk-notes', production);
  const fold = () => page.evaluate(() => { const d = document.getElementById('bk-palettes'); return d && { open: d.open, name: d.querySelector(':scope > summary .twirl-name').textContent, line: d.querySelector(':scope > summary .twirl-sub').textContent, cards: d.querySelectorAll('.pal-card').length, body: d.querySelector('.twirl-body').innerText.trim() }; });
  let f = await fold();
  ok('the fold is closed, and with no palettes its line says so', !!f && !f.open && f.name === 'Colour palettes' && f.line === 'No palettes yet', J(f));
  await setLook({ palettes: [A, B], scenes: { s4: 'pA', s9: 'pA', s1: 'pB', s7: 'pB', s10: 'pB', gone: 'pA', s2: 'nothing' }, updatedAt: 1 }); await sleep(200);
  const lines = [(await fold()).line];
  await setLook({ palettes: [A], scenes: { s4: 'pA' }, updatedAt: 1 }); await sleep(200); lines.push((await fold()).line);
  await setLook({ palettes: [A, B], scenes: {}, updatedAt: 1 }); await sleep(200); lines.push((await fold()).line);
  ok('its line counts the palettes and the scenes of the board that have one', J(lines) === J(['2 palettes · 5 scenes', '1 palette · 1 scene', '2 palettes']), J(lines));
  ok('js/palette.js is not fetched while the fold is closed', fetched.length === 0 && !(await fold()).open, fetched.join());
  // the file cannot be fetched, then comes slowly
  net = 'fail'; quiet = true;
  await page.locator('#bk-palettes > summary').click(); await page.waitForSelector('#bk-palettes .warn', { timeout: 5000 }).catch(() => {});
  f = await fold();
  ok('opening the fold asks for js/palette.js', fetched.length === 1 && f.open, String(fetched.length));
  ok('if it cannot be fetched the fold says so, and the page stays as it is', /^The palettes could not be loaded\. Check the connection and try again\./.test(f.body) && f.cards === 0 && (await page.locator('.bk-detail').count()) === 1, f.body);
  net = 'slow';
  await page.locator('#bk-palettes > summary').click(); await sleep(200); await page.locator('#bk-palettes > summary').click();
  const opening = await page.waitForFunction(() => /^Opening the palettes…$/.test(document.querySelector('#bk-palettes .twirl-body').innerText.trim()), null, { timeout: 3000 }).then(() => true, () => false);
  const came = await page.waitForSelector('#bk-palettes .twirl-body .pal-card', { timeout: 6000 }).then(() => true, () => false);
  net = ''; await sleep(200); quiet = false;
  f = await fold();
  ok('opening the fold again asks again: “Opening the palettes…” while the file is on its way, then the card', fetched.length === 2 && opening && came && f.cards === 1 && /^Colour palettes · 2/.test(f.body), J({ fetched: fetched.length, opening, came, body: f.body.slice(0, 60) }));
  for (let i = 0; i < 3; i++) { await touch(); await sleep(0); }
  const again = await page.evaluate(() => new Promise(r => setTimeout(() => r(document.querySelectorAll('#bk-palettes .twirl-body .pal-card').length + ' ' + /Opening the palettes/.test(document.getElementById('bk-palettes').textContent)), 0)));
  ok('once it is there the card is drawn at once each time the page is drawn again, and the file is not asked for again', again === '1 false' && fetched.length === 2, again + ' ' + fetched.length);
  await page.locator('#bk-palettes > summary').click(); await sleep(150); await touch(); await sleep(200);
  f = await fold();
  ok('a closed fold is not drawn into', !f.open && f.cards === 0, J(f));
  // The shot list shows a scene's palette beside its heading: an open Shot list asks for the file too, the palettes fold still closed.
  await setLook({ palettes: [A, B], scenes: { s4: 'pA', s10: 'pB' }, updatedAt: 1 }); await sleep(200);
  const reopen = async open => { await page.evaluate(o => localStorage.setItem('logi-bk-open', JSON.stringify(o)), open); fetched.length = 0; await page.reload(); await page.waitForSelector('#rolodex .drum-btn'); await toBooking(); };
  await reopen(['shots']);
  const dotted = await page.waitForSelector('#bk-shots h4 .pal-of', { timeout: 5000 }).then(() => true, () => false);
  const heads = () => page.evaluate(() => [...document.querySelectorAll('#bk-shots .shot-group h4')].map(x => x.textContent.trim().replace(/\s+/g, ' ') + (x.querySelector('.pal-of > .pal-dots[aria-hidden=true]') && x.querySelector('.pal-of > .pal-name.muted.small') ? ' [dots]' : '')));
  f = await fold();
  ok('with the Shot list open and a scene that has a palette, the file is fetched once and the list is drawn again with the colours', dotted && fetched.length === 1 && !f.open && f.cards === 0, J({ dotted, fetched: fetched.length, f }));
  ok('…a scene’s heading shows its palette’s colours and name; a scene without one and Unsorted show none', J(await heads()) === J(['Scene 4 · HARBOUR WALL palette Harbour at night [dots]', 'Scene 10 · FISH MARKET palette Golden hour [dots]', 'Scene 8 · HARBOUR WALL', 'Unsorted']), J(await heads()));
  const word = await page.evaluate(() => { const w = document.querySelector('#bk-shots h4 .pal-of > .sr-only'), r = w && w.getBoundingClientRect(); return w ? `${w.textContent}|${w.nextElementSibling.className}|${r.width <= 1 && r.height <= 1}` : 'no word'; });
  ok('…the word “palette” before the name is there for a screen reader, which would otherwise run the name into the heading, and takes no room on the page', word === 'palette |pal-name muted small|true', word);
  await reopen(['palettes']);
  await page.waitForSelector('#bk-palettes .twirl-body .pal-card', { timeout: 5000 }).catch(() => {}); await sleep(300);
  f = await fold();
  // (A browser fetches a module once however often it is asked for, so the request alone would not show a second asking: the cards the fold's body was given do.)
  const given = await page.evaluate(() => { const c = document.querySelector('#bk-palettes .twirl-body .pal-card'), all = c && window.__cards.get(c.parentNode); return all ? all.size : 0; });
  ok('a fold that is drawn open asks for the palettes once, not twice: the file is fetched once, and the fold’s body is given its card once', fetched.length === 1 && given === 1 && f.open && f.cards === 1, J({ fetched: fetched.length, given, f: f && f.cards }));
  // damaged looks: the booking page, with both folds open, and the stripboard page
  await page.locator('#bk-shots > summary').click(); await sleep(200);
  const DAMAGED = [[5, 'No palettes yet'], ['junk', 'No palettes yet'], [[], 'No palettes yet'], [{ palettes: [null], scenes: null }, 'No palettes yet'], [{ palettes: 'x', scenes: [] }, 'No palettes yet'],
    [{ palettes: [{ id: 'p1', name: 'Kept' }], scenes: { s4: 'nothing', nowhere: 'p1' } }, '1 palette'], [{ palettes: [null, 5, 'a', { id: 7 }, { id: 'ok' }], scenes: { s4: null, s1: {}, s2: ['ok'] } }, '1 palette'],
    [{ palettes: [{ id: 'p', name: 'x'.repeat(5000), cols: 'no', hue: 'NaN', scheme: {}, sat: [] }], scenes: 'text' }, '1 palette'], [null, '1 palette · 1 scene', '{"palettes":[{"id":"ok","name":{"toString":5}}],"scenes":{"__proto__":"ok","constructor":"ok","toString":"ok","s4":"ok"}}']];
  const drew = [];
  for (const [l, line, json] of DAMAGED) { await setLook(l, json); await sleep(150); f = await fold(); drew.push(!!f && f.line === line && f.cards === 1 && (await page.locator('.bk-detail #bk-shots .shot-list').count()) === 1 ? 'ok' : J(f)); }
  ok(`the booking page still draws, its fold and its shot list with it, with each of ${DAMAGED.length} damaged looks (a look of 5, palettes: [null], scenes: null, a link to nothing…)`, drew.every(x => x === 'ok'), drew.join(' | '));
  // a name and a note that are markup: a backup file, or a team-mate, can hold anything
  const MARKUP = '<img src=x onerror="window.__ran=1"><script>window.__ran=1</script>';
  const markup = { palettes: [{ id: 'x1', name: MARKUP, note: MARKUP, scheme: 'complementary' }], scenes: { s4: 'x1' }, updatedAt: 1 };
  await setLook(markup); await sleep(250);
  let asText = await page.evaluate(() => { const text = sel => (document.querySelector(sel) || { textContent: 'nothing at ' + sel }).textContent; return { name: text('#bk-palettes .pal-open strong'), note: text('#bk-palettes .pal-note'), head: text('#bk-shots h4 .pal-name'), label: (document.querySelector('#bk-palettes .pal-open') || document.body).getAttribute('aria-label') || '', made: document.querySelectorAll('.bk-detail img[src="x"], .bk-detail script').length, ran: window.__ran || 0 }; });
  ok('a palette whose name and note are markup shows them as the text they are, on the card and beside a scene’s heading', asText.name === MARKUP && asText.note === MARKUP && asText.head === MARKUP && asText.label.startsWith(MARKUP + ': ') && asText.made === 0 && asText.ran === 0, J(asText));
  await openBoard(page); await page.waitForSelector('.sb-page .sb-board');
  await page.evaluate(() => { window.print = () => {}; });
  await moreTool(page, 'Print the board'); await sleep(300);
  asText = await page.evaluate(() => { const root = document.getElementById('print-root'), band = document.querySelector('.sb-page .pal-band'), out = { band: band ? band.title : 'no band', strip: document.querySelector('.sb-page .sb-strip .sb-body').getAttribute('aria-label'), printed: root ? root.innerText.split('<img src=x').length - 1 : -1, made: document.querySelectorAll('.sb-page img[src="x"], .sb-page script, #print-root img, #print-root script').length, ran: window.__ran || 0 }; window.dispatchEvent(new Event('afterprint')); return out; });
  ok('…and on the stripboard page and its printed board: on the strip’s band and in its name, in the scene’s row and in the list of palettes', asText.band === MARKUP && asText.strip.includes(`, palette ${MARKUP}. Edit`) && asText.printed === 2 && asText.made === 0 && asText.ran === 0, J(asText));
  drew.length = 0;
  for (const [l, , json] of DAMAGED) { await setLook(l, json); await sleep(150); drew.push(await page.evaluate(() => `${document.querySelectorAll('.sb-page .sb-strip').length} ${document.querySelectorAll('.sb-page #sb-shots .shot-list').length} ${document.querySelectorAll('.sb-page #sb-palettes .pal-card').length}`)); }
  ok('…and so does the stripboard page: every strip, the shot list and the palettes', drew.every(x => x === '9 1 1'), drew.join(' | '));
  await page.locator('.sb-page .sb-strip .sb-body').first().click(); const formOpens = await page.waitForSelector('.sheet form', { timeout: 3000 }).then(() => true, () => false);
  ok('…and a scene’s form opens on the last of them', formOpens);
  await page.keyboard.press('Escape'); await sleep(200);
  await page.locator('.sb-page .page-head .back-btn').click(); await page.waitForSelector('.bk-detail');
  await setLook(null); await sleep(300);

  // ---- 3. the editor ----
  const card = '#bk-palettes .pal-card';
  const rows = () => page.locator('.pal-row').evaluateAll(l => l.map(r => r.innerText.replace(/\s+/g, ' ').trim() + (r.getAttribute('aria-pressed') === 'true' ? ' *' : '')));
  const checked = label => page.locator(`.pal-chips[aria-label="${label}"] [aria-checked=true]`).innerText();
  const chip = (label, text) => page.locator(`.pal-chips[aria-label="${label}"] [role=radio]`, { hasText: new RegExp('^' + text + '$') });
  const tool = text => page.locator('.pal-tools button', { hasText: text });
  const off = text => tool(text).getAttribute('aria-disabled'); // 'true' on a tool that cannot act now
  const cell = (hh, r) => page.locator(`.pal-cell[data-h="${hh}"][data-r="${r}"]`);
  const held = () => page.locator('.pal-cell[aria-pressed=true]').evaluateAll(l => l.map(c => c.dataset.h + ':' + c.dataset.r).join(' ')); // the cells that hold a colour, hue:ring
  const active = () => page.evaluate(() => { const a = document.activeElement; return { label: (a.getAttribute('aria-label') || a.innerText || a.id || a.tagName).replace(/\s+/g, ' ').trim(), cell: a.classList.contains('pal-cell'), at: `${a.dataset.h}:${a.dataset.r}`, inSheet: !!a.closest('.sheet'), fk: a.dataset.fk || '', tab: a.getAttribute('tabindex'), pressed: a.getAttribute('aria-pressed') }; });
  const stays = async what => { const a = await active(); return a.label.includes(what) && a.inSheet; };
  const said = async () => { await sleep(130); return page.evaluate(() => (document.getElementById('sr-live') || {}).textContent || ''); };
  const nameBox = () => page.locator('#pal-name').inputValue();
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await sleep(30); } };
  const shut = async () => { await page.keyboard.press('Escape'); await sleep(200); }; // closes the sheet on top (the question about a changed palette is answered yes)
  const newPalette = async () => { await page.locator(`${card} [data-fk="pal-new"]`).click(); await page.waitForSelector('.sheet .pal-editor'); await sleep(150); };
  const saveBtn = () => page.locator('.pal-editor .actions .btn.primary');
  // every cell of the wheel is the colour js/palette-core.js gives that place on that wheel at that strength
  const wheelIs = (wheel, sat) => page.evaluate(([wheel, sat]) => import('./js/palette-core.js').then(m => { const c = [...document.querySelectorAll('.pal-cell')]; return c.length === 60 && c.every(x => x.getAttribute('fill') === m.colourAt(wheel, +x.dataset.h, +x.dataset.r, sat) && x.getAttribute('aria-label') === m.colourName(wheel, +x.dataset.h, +x.dataset.r)); }), [wheel, sat]);

  const emptyCard = await page.evaluate(sel => { const c = document.querySelector(sel); return c && { title: c.querySelector('strong').textContent, buttons: [...c.querySelectorAll('button')].map(b => b.textContent).join('|'), text: c.querySelector('p').textContent }; }, card);
  ok('with no palettes the card is its title, ＋ New palette… and a line on what palettes are for', !!emptyCard && emptyCard.title === 'Colour palettes' && emptyCard.buttons === '＋ New palette…' && /^Settle the look before the shoot: build a palette on the colour wheel/.test(emptyCard.text), J(emptyCard));
  await newPalette();
  ok('＋ New palette… opens the editor, a sheet that a tap beside it does not close', (await page.locator('.sheet').getAttribute('aria-label')) === 'New colour palette' && (await page.locator('.sheet-back[data-keeps]').count()) === 1);
  let r = await rows();
  ok('a new palette starts as Orange and teal: opposites on the painter’s wheel, natural, blue-green and red-orange', (await page.locator('.pal-look[aria-pressed=true]').innerText()) === 'Orange and teal' && (await checked('Sets of looks')) === 'Classic' && (await checked('Colour scheme')) === 'Complementary' && (await checked('Colour wheel')) === 'Painter’s wheel' && (await checked('Colour strength')) === 'Natural' && J(r) === J(['1 Blue-green Main · #21A097 *', '2 Red-orange Second · #D26139']) && (await held()) === '3:2 9:2' && (await nameBox()) === '', J(r) + ' ' + await held());
  ok('the wheel is 60 cells, each the colour and the name of its place', await wheelIs('paint', 'natural'));
  const sets = [];
  for (const [set] of SETS) { await chip('Sets of looks', set).click(); sets.push([set, (await page.locator('.pal-look').allInnerTexts()).map(t => t.trim()).join('|')]); }
  ok('the five sets each show their six looks', J(sets) === J(SETS) && (await page.locator('.pal-chips[aria-label="Sets of looks"] [role=radio]').allInnerTexts()).join('|') === 'Classic|Genre|Time of day|Mood|Era', J(sets));
  ok('looking through the sets changes nothing: no look of another set is marked, and the palette is as it was', (await page.locator('.pal-look[aria-pressed=true]').count()) === 0 && J(await rows()) === J(r));
  await chip('Sets of looks', 'Classic').click();
  await page.locator('.pal-look', { hasText: 'Moonlight' }).click();
  r = await rows();
  ok('choosing a look sets the scheme, the strength and the colours, marks the look and fills the name', (await checked('Colour scheme')) === 'Analogous' && (await checked('Colour strength')) === 'Muted' && r.length === 4 && (await held()) === '3:3 4:1 4:4 5:0' && (await nameBox()) === 'Moonlight' && (await page.locator('.pal-look[aria-pressed=true]').innerText()) === 'Moonlight' && await stays('Moonlight'), J(r) + ' ' + await held());
  await chip('Sets of looks', 'Genre').click(); await page.locator('.pal-look', { hasText: 'Science fiction' }).click();
  ok('the next look replaces the name the last one gave, and brings its wheel', (await nameBox()) === 'Science fiction' && (await checked('Colour wheel')) === 'Screen wheel' && await wheelIs('screen', 'natural'), await nameBox());
  await page.locator('#pal-name').fill('Harbour at night'); await page.locator('.pal-look', { hasText: 'Thriller' }).click();
  ok('a name typed by hand stays when another look is chosen', (await nameBox()) === 'Harbour at night' && (await checked('Colour scheme')) === 'Split-complementary' && (await checked('Colour wheel')) === 'Painter’s wheel' && (await held()) === '4:0 4:1 9:1 11:3', await nameBox() + ' ' + await held());
  // the scheme
  const about = () => page.locator('.pal-chips[aria-label="Colour scheme"] + p').innerText();
  const thriller = { rows: await rows(), held: await held(), about: await about() };
  ok('the seven schemes are offered, with a line on the chosen one', (await page.locator('.pal-chips[aria-label="Colour scheme"] [role=radio]').allInnerTexts()).join('|') === 'Monochromatic|Analogous|Complementary|Split-complementary|Triadic|Tetradic|Square' && thriller.about === 'One colour and the two beside its opposite. Nearly the contrast of opposites, with less strain.', thriller.about);
  await chip('Colour scheme', 'Triadic').click(); r = await rows();
  ok('another scheme keeps the main colour and starts the others afresh, and its line changes', (await checked('Colour scheme')) === 'Triadic' && r.length === 3 && r[0] === thriller.rows[0] && (await held()) === '0:0 4:0 8:0' && /^Three colours evenly spaced\./.test(await about()) && await stays('Triadic'), J(r) + ' ' + await held());
  const counts = [];
  for (const s of ['Monochromatic', 'Analogous', 'Complementary', 'Tetradic', 'Square']) { await chip('Colour scheme', s).click(); counts.push((await rows()).length); }
  await chip('Colour scheme', 'Split-complementary').click();
  ok('each scheme has a colour for each of its hues (one hue alone, its five rings), and going back to a scheme that was left puts its colours back', counts.join() === '5,3,2,4,4' && J(await rows()) === J(thriller.rows) && (await held()) === thriller.held, counts.join() + ' ' + await held());
  // the strength
  await chip('Colour strength', 'Vivid').click();
  ok('Vivid shows the wheel’s pure colours, and the palette’s codes follow', await wheelIs('paint', 'vivid') && (await cell(0, 2).getAttribute('fill')) === '#fff200' && (await rows())[0] === '1 Very dark blue (navy) Main · #00395E *' && await stays('Vivid'), (await rows())[0]);
  ok('the four strengths are offered, with a line on what they do', (await page.locator('.pal-chips[aria-label="Colour strength"] [role=radio]').allInnerTexts()).join('|') === 'Vivid|Natural|Muted|Faded' && (await page.locator('.pal-chips[aria-label="Colour strength"] + p').innerText()) === 'How saturated the colours are. Vivid is the pure colour; each step down sits closer to grey.');
  // the two wheels
  const onPaint = { rows: await rows(), held: await held() };
  await chip('Colour wheel', 'Screen wheel').click();
  r = await rows();
  ok('the screen wheel: the cells are its colours and names, and the scheme and its line stay', await wheelIs('screen', 'vivid') && (await cell(0, 2).getAttribute('fill')) === '#ffff00' && (await page.locator('.pal-rim').nth(1).textContent()) === 'Lime' && (await checked('Colour scheme')) === 'Split-complementary' && (await about()) === thriller.about && await stays('Screen wheel'), await about());
  ok('…the colours keep their places, turned so the main colour is the nearest hue of that wheel (blue becomes azure)', r.length === 4 && /^1 Very dark azure Main/.test(r[0]) && (await held()) === '0:3 5:0 5:1 10:1' && (await page.locator('.pal-chips[aria-label="Colour wheel"] + p').innerText()) === 'Red, green and blue, as light mixes: what a grading wheel and a vectorscope show.', J(r) + ' ' + await held());
  await shot('palette-editor-screen-wheel-360');
  await chip('Colour wheel', 'Painter’s wheel').click();
  ok('the painter’s wheel again: the same colours in the same places', J(await rows()) === J(onPaint.rows) && (await held()) === onPaint.held && await wheelIs('paint', 'vivid') && (await page.locator('.pal-rim').nth(1).textContent()) === 'Yellow-green' && (await page.locator('.pal-chips[aria-label="Colour wheel"] + p').innerText()) === 'Red, yellow and blue, as paint mixes: for sets, wardrobe and props.', await held());
  // Escape asks before a changed palette is thrown away
  let asked = dialogs.length; answer = false;
  await page.keyboard.press('Escape'); await sleep(200);
  ok('Escape on a changed palette asks first, and “no” keeps the sheet', dialogs.length === asked + 1 && dialogs[asked] === 'Close without saving this palette?' && (await page.locator('.sheet .pal-editor').count()) === 1, dialogs.slice(asked).join(' | '));
  answer = true; await page.keyboard.press('Escape'); await sleep(250);
  ok('…and “yes” closes it with nothing stored', (await page.locator('.sheet').count()) === 0 && (await look()) === null && dialogs.length === asked + 2);
  await newPalette(); asked = dialogs.length; await page.keyboard.press('Escape'); await sleep(250);
  ok('Escape on a palette that was not changed closes it without a question', (await page.locator('.sheet').count()) === 0 && dialogs.length === asked);
  // the wheel by mouse
  await newPalette();
  await cell(9, 2).click({ force: true }); // the middle of that cell is under its colour's dot, and the dot takes the tap: nothing to wait for on the cell itself
  ok('a tap on a dot selects that colour and moves nothing', J(await rows()) === J(['1 Blue-green Main · #21A097', '2 Red-orange Second · #D26139 *']) && (await held()) === '3:2 9:2' && (await said()) === 'Colour 2 selected: red-orange', J(await rows()) + ' ' + await said());
  const onCell = await active(); await page.keyboard.press('ArrowRight'); const nextCell = await active(); await page.keyboard.press('ArrowLeft');
  ok('…and it leaves the keyboard on that colour’s cell, as a tap on the cell itself did: the arrow keys go on from there', onCell.cell && onCell.at === '9:2' && nextCell.cell && nextCell.at === '10:2' && (await held()) === '3:2 9:2', J([onCell.at, nextCell.at, onCell.label]));
  await cell(10, 2).click();
  ok('a tap on another hue puts the selected colour there and turns the whole scheme with it', (await held()) === '4:2 10:2' && J((await rows()).map(x => x.replace(/ · #.*?(?= \*|$)/, ''))) === J(['1 Blue Main', '2 Orange Second *']) && (await said()) === 'Second colour: orange', await held() + ' ' + J(await rows()));
  await cell(10, 4).click();
  ok('a tap on a lighter ring of its hue moves only that colour', (await held()) === '4:2 10:4' && /^2 Pale orange Second/.test((await rows())[1]) && /^1 Blue Main/.test((await rows())[0]) && (await said()) === 'Second colour: pale orange', await held());
  const ring = () => page.evaluate(() => { const fr = document.querySelector('.pal-focus'), a = document.activeElement; return { d: fr.getAttribute('d'), same: !!fr.getAttribute('d') && fr.getAttribute('d') === a.getAttribute('d'), last: fr === fr.parentNode.lastElementChild }; });
  ok('a tap leaves no keyboard focus ring on the wheel', !(await ring()).d);
  // the wheel by keyboard
  await page.locator('.pal-chips[aria-label="Colour wheel"] [aria-checked=true]').focus(); await key('Tab');
  let a = await active(), fr = await ring();
  const stops = await page.evaluate(() => `${document.querySelectorAll('.pal-cell[tabindex="0"]').length} ${document.querySelectorAll('.pal-cell[tabindex="-1"]').length} ${document.querySelector('.pal-wheel').hasAttribute('tabindex')}`);
  ok('Tab reaches the wheel on the selected colour’s cell, which is its one tab stop', a.cell && a.label === 'Pale orange' && a.at === '10:4' && a.tab === '0' && stops === '1 59 false' && (await page.locator('.pal-wheel').getAttribute('aria-label')) === 'Colour wheel. Arrow keys move, Enter chooses', J(a) + ' ' + stops);
  ok('…with a focus ring in the shape of that cell, drawn over everything else', fr.same && fr.last, J(fr));
  await key('Tab'); const next = await active(); await key('Shift+Tab');
  ok('…and the next Tab leaves the wheel for the strength', next.label === 'Natural' && !next.cell && (await active()).at === '10:4', J(next));
  await key('ArrowRight'); a = await active(); fr = await ring();
  ok('→ moves one hue clockwise, the ring with it, and the wheel is still one stop', a.label === 'Pale yellow-orange' && a.at === '11:4' && fr.same && (await page.locator('.pal-cell[tabindex="0"]').count()) === 1, J(a));
  await key('ArrowLeft', 2); a = await active(); ok('← moves the other way', a.label === 'Pale red-orange' && a.at === '9:4', J(a));
  await key('ArrowUp'); a = await active(); ok('↑ moves towards the rim', a.label === 'Light red-orange' && a.at === '9:3', J(a));
  await key('ArrowUp', 5); a = await active(); ok('…and stops there', a.label === 'Very dark red-orange (chestnut)' && a.at === '9:0', J(a));
  await key('ArrowDown'); a = await active(); ok('↓ moves towards the middle', a.label === 'Dark red-orange (rust)' && a.at === '9:1', J(a));
  await key('ArrowRight', 3); a = await active();
  ok('→ goes on round past yellow, and so far nothing has moved', a.label === 'Dark yellow (olive yellow)' && a.at === '0:1' && (await held()) === '4:2 10:4', J(a) + ' ' + await held());
  await key('Enter'); a = await active(); fr = await ring();
  ok('Enter puts the selected colour on that cell: the scheme turns, and the focus and its ring stay on the cell', (await held()) === '0:1 6:2' && a.label === 'Dark yellow (olive yellow)' && a.inSheet && a.pressed === 'true' && a.tab === '0' && fr.same && (await said()) === 'Second colour: dark yellow (olive yellow)', await held() + ' ' + J(a));
  const room = () => page.evaluate(() => { const b = document.querySelector('.sheet-body'); return [b.scrollTop, b.scrollHeight - b.clientHeight - b.scrollTop > 40]; });
  const before = await room();
  await key('ArrowDown'); await key(' '); await sleep(150); a = await active();
  ok('Space chooses too, and does not scroll the sheet', (await held()) === '0:2 6:2' && a.label === 'Yellow' && before[1] && (await room())[0] === before[0], await held() + ' ' + J([before, await room()]));
  await key('ArrowRight', 6); await key('Enter'); a = await active();
  ok('Enter on the other colour’s cell selects it', J((await rows()).map(x => x.endsWith('*'))) === '[true,false]' && (await held()) === '0:2 6:2' && a.label === 'Purple' && a.inSheet, J(await rows()));
  ok('the arrow keys on the wheel turned nothing under the sheet', (await page.locator('.bk-detail').count()) === 1 && await page.evaluate(() => window.logiPage()) === 'bookings');
  // a row of chips is one stop too: the arrows move along it, Enter or Space choose
  await page.locator('.pal-chips[aria-label="Colour scheme"] [aria-checked=true]').focus(); await key('ArrowRight'); a = await active();
  const moved = a.label === 'Split-complementary' && (await checked('Colour scheme')) === 'Complementary';
  await key('Enter'); const chose = (await checked('Colour scheme')) === 'Split-complementary' && (await active()).label === 'Split-complementary';
  await key('ArrowLeft'); await key(' '); a = await active();
  ok('on the scheme chips → moves the focus without choosing, and Enter or Space choose', moved && chose && (await checked('Colour scheme')) === 'Complementary' && a.label === 'Complementary' && a.tab === '0' && (await held()) === '0:2 6:2', J([moved, chose, a]));
  await page.keyboard.press('Escape'); await sleep(250);
  // the tools
  await newPalette();
  ok('the tools act on the selected colour', (await page.locator('.pal-tools button').allInnerTexts()).join('|') === '☀ Lighter|☾ Darker|↑ More of the frame|↓ Less of the frame|＋ Tint or shade|★ Keep vivid|✕ Remove' && (await page.locator('.pal-tools').getAttribute('aria-label')) === 'Colour 1');
  const offNow = async () => (await page.locator('.pal-tools button').evaluateAll(l => l.filter(b => b.getAttribute('aria-disabled') === 'true').map(b => b.textContent.slice(2) + (b.disabled ? ' (disabled)' : '')))).join('|');
  ok('a tool with nothing to do says so and stays in reach of the keyboard: the main colour cannot take more of the frame, and a hue’s only colour cannot be removed', (await offNow()) === 'More of the frame|Remove', await offNow());
  await tool('More of the frame').click({ force: true });
  const idle = J(await rows()) === J(['1 Blue-green Main · #21A097 *', '2 Red-orange Second · #D26139']) && await stays('More of the frame');
  await key('Enter');
  ok('…pressed, by mouse or by Enter, it does nothing and keeps the focus in the sheet', idle && J(await rows()) === J(['1 Blue-green Main · #21A097 *', '2 Red-orange Second · #D26139']) && await stays('More of the frame'), J(await rows()));
  await tool('Lighter').click(); const light = (await rows())[0]; await tool('Lighter').click();
  ok('☀ Lighter moves the colour a ring towards the middle, and at the pale ring it can do no more, the focus still on it', /^1 Light blue-green Main/.test(light) && /^1 Pale blue-green Main/.test((await rows())[0]) && (await off('Lighter')) === 'true' && await stays('Lighter') && (await said()) === 'Main colour: pale blue-green', light + ' → ' + (await rows())[0]);
  await tool('Darker').click();
  ok('☾ Darker moves it a ring towards the rim', /^1 Light blue-green Main/.test((await rows())[0]) && (await off('Lighter')) === null && await stays('Darker'), (await rows())[0]);
  await tool('Tint or shade').click(); r = await rows();
  ok('＋ Tint or shade adds a colour of the same hue on the next ring and selects it', r.length === 3 && r[2] === '3 Pale blue-green Accent · #B1DEDB *' && (await said()) === 'Colour 3 added: pale blue-green' && await stays('Tint or shade') && (await page.locator('.pal-tools').getAttribute('aria-label')) === 'Colour 3', J(r));
  await tool('Darker').click(); const skipped = (await rows())[2]; await tool('Lighter').click();
  ok('Darker and Lighter step over the ring the other colour of that hue is on', /^3 Blue-green Accent/.test(skipped) && /^3 Pale blue-green Accent/.test((await rows())[2]), skipped + ' → ' + (await rows())[2]);
  await tool('More of the frame').click(); const second = await rows(); await tool('More of the frame').click(); r = await rows();
  ok('↑ More of the frame moves the colour up the list, still selected, until it is the main colour', /^2 Pale blue-green Second .* \*$/.test(second[1]) && /^1 Pale blue-green Main .* \*$/.test(r[0]) && (await off('More of the frame')) === 'true' && await stays('More of the frame') && (await said()) === 'pale blue-green: now main colour', J(r));
  await tool('Less of the frame').click(); await tool('Less of the frame').click(); r = await rows();
  ok('↓ Less of the frame moves it down again, to the last place', /^3 Pale blue-green Accent .* \*$/.test(r[2]) && /^1 Light blue-green Main/.test(r[0]) && (await off('Less of the frame')) === 'true' && await stays('Less of the frame'), J(r));
  await tool('Keep vivid').click(); r = await rows();
  ok('★ Keep vivid keeps that one colour at full strength, and its row says so', r[2] === '3 Pale blue-green Accent · kept vivid · #A6E1DD *' && (await tool('Keep vivid').getAttribute('aria-pressed')) === 'true' && r[0] === '1 Light blue-green Main · #75C4BE' && (await said()) === 'pale blue-green: kept vivid' && await stays('Keep vivid'), J(r));
  await chip('Colour strength', 'Vivid').click();
  const atVivid = [await off('Keep vivid'), await tool('Keep vivid').getAttribute('aria-pressed')].join(); await tool('Keep vivid').click({ force: true });
  ok('at Vivid every colour is at full strength, so Keep vivid has nothing to do', atVivid === 'true,true' && /kept vivid/.test((await rows())[2]), atVivid);
  await chip('Colour strength', 'Natural').click(); await tool('Keep vivid').click(); const let1 = (await rows())[2]; await tool('Keep vivid').click();
  ok('a second press lets the colour follow the strength again', let1 === '3 Pale blue-green Accent · #B1DEDB *' && (await rows())[2] === '3 Pale blue-green Accent · kept vivid · #A6E1DD *', let1);
  for (let i = 0; i < 3; i++) await tool('Tint or shade').click();
  r = await rows();
  ok('six colours are the most: then Tint or shade can add no more, the focus still on it', r.length === 6 && /^6 Very dark blue-green Accent .* \*$/.test(r[5]) && (await off('Tint or shade')) === 'true' && await stays('Tint or shade'), J(r));
  await shot('palette-editor-six-colours-360');
  for (let i = 0; i < 3; i++) await tool('Remove').click();
  r = await rows();
  ok('✕ Remove takes the selected colour out and selects the one before it', r.length === 3 && /^3 Pale blue-green Accent · kept vivid .* \*$/.test(r[2]) && await stays('Remove'), J(r));
  await page.locator('.pal-row').first().click(); await tool('Remove').click(); r = await rows();
  ok('…removing the main colour makes the next one the main colour, and a hue’s last colour cannot be removed: the focus stays on Remove, in the sheet', J(r) === J(['1 Red-orange Main · #D26139 *', '2 Pale blue-green Second · kept vivid · #A6E1DD']) && (await off('Remove')) === 'true' && await stays('Remove'), J(r));
  ok('the bar under the wheel shows the colours by their share of the frame', (await page.locator('.pal-editor .pal-bar-big').getAttribute('style')) === 'background:linear-gradient(90deg, #d26139 0 70%, #a6e1dd 70% 100%)', await page.locator('.pal-editor .pal-bar-big').getAttribute('style'));
  // a refused save
  await page.locator('#pal-name').fill('Harbour at night'); await page.locator('#pal-note').fill('Wardrobe and the night exteriors.');
  await toasts();
  const refused = [];
  for (const how of ['write', 'all']) { // read-only as the write is made, and read-only before it is tried
    await readOnly(how);
    if (await saveBtn().count()) { await saveBtn().click(); await sleep(300); }
    refused.push(`${await page.locator('.sheet .pal-editor').count()} ${J(await toasts())} ${J(await page.evaluate(x => import('./js/store.js').then(s => s.byId('bookings', x).look || null), id))}`);
  }
  await readOnly('');
  const keptOpen = (await page.locator('.sheet .pal-editor').count()) === 1;
  ok('while Vdex is read-only, Save stores nothing, says no “Palette saved” and keeps the sheet with the palette in it', J(refused) === J(['1 [] null', '1 [] null']) && keptOpen && (await nameBox()) === 'Harbour at night', J(refused));
  if (!keptOpen) throw new Error('the editor closed on a refused save, so the palette the rest of this spec works with was never made');
  // Save
  await saveBtn().click(); await sleep(300);
  let L = await look(), bk = await booking();
  const P1 = L && L.palettes[0] && L.palettes[0].id;
  ok('Save stores the palette on the booking: its name, its note and its recipe, with a time of its own for the look', !!L && L.palettes.length === 1 && J({ ...L.palettes[0], id: 0, updatedAt: 0 }) === '{"id":0,"name":"Harbour at night","wheel":"paint","scheme":"complementary","hue":3,"sat":"natural","cols":[{"k":1,"r":2},{"k":0,"r":4,"v":true}],"note":"Wardrobe and the night exteriors.","updatedAt":0}' && typeof P1 === 'string' && P1.length > 0 && L.palettes[0].updatedAt > 1e12 && L.updatedAt > 1e12 && bk.updatedAt === L.updatedAt && J(L.scenes) === '{}', J(L));
  ok('…no worked-out colour is stored, and nothing is written into the stripboard', !/#[0-9a-f]{6}/i.test(J(L)) && !/pal/i.test(J(bk.board)), J(L));
  ok('the sheet closes and says “Palette saved”', (await page.locator('.sheet').count()) === 0 && J(await toasts()) === '["Palette saved"]');
  a = await active();
  ok('the focus lands on the new palette’s button on the page', a.fk === 'pal-' + P1 && !a.inSheet, J(a));
  const item = pid => page.evaluate(([sel, pid]) => { const b = document.querySelector(`${sel} [data-fk="pal-${pid}"]`), it = b && b.closest('.pal-item'); return b && { label: b.getAttribute('aria-label'), name: b.querySelector('strong').textContent, line: b.querySelector('.muted.small').textContent, note: (b.querySelector('.pal-note') || {}).textContent || '', bar: b.querySelector('.pal-bar[aria-hidden=true]').getAttribute('style'), actions: [...it.querySelectorAll('.actions button')].map(x => x.textContent).join('|') }; }, [card, pid]);
  let it = await item(P1);
  ok('the card counts the palette and shows it: its bar, name, scheme and strength, its note, and Scenes…, Copy colours and Save picture', (await page.locator(`${card} strong`).first().innerText()) === 'Colour palettes · 1' && !!it && it.name === 'Harbour at night' && it.line === 'Complementary · natural · No scenes yet' && it.note === 'Wardrobe and the night exteriors.' && it.bar === 'background:linear-gradient(90deg, #d26139 0 70%, #a6e1dd 70% 100%)' && it.actions === '🎬 Scenes…|⧉ Copy colours|🖼 Save picture', J(it));
  ok('…and its button says what it is', it.label === 'Harbour at night: complementary, natural, 2 colours, no scenes yet. Edit', it.label);
  // three more: named by a look, left without a name, and given a name that is taken
  await newPalette(); await page.locator('.pal-look', { hasText: 'Golden hour' }).click(); await saveBtn().click(); await sleep(300);
  await newPalette(); await saveBtn().click(); await sleep(300);
  await newPalette(); await page.locator('#pal-name').fill('  Harbour   at night '); await saveBtn().click(); await sleep(300);
  L = await look();
  const [, P2, P3, P4] = L.palettes.map(p => p.id);
  ok('a palette takes its look’s name, one left without a name is named from its scheme and main colour, and a name another palette has gets a number', L.palettes.map(p => p.name).join('|') === 'Harbour at night|Golden hour|Complementary: blue-green|Harbour at night 2' && new Set(L.palettes.map(p => p.id)).size === 4 && (await active()).fk === 'pal-' + P4, L.palettes.map(p => p.name).join('|'));
  // a stored palette
  await touch('kept'); await sleep(200);
  const openPalette = async pid => { await page.locator(`${card} [data-fk="pal-${pid}"]`).click(); await page.waitForSelector('.sheet .pal-editor'); await sleep(150); };
  await openPalette(P1);
  ok('a stored palette opens under its name with what it holds, without the looks, and with Save as a copy and Delete', (await page.locator('.sheet').getAttribute('aria-label')) === 'Harbour at night' && (await page.locator('.pal-looks').count()) === 0 && (await page.locator('.pal-editor .actions button').allInnerTexts()).join('|') === 'Save|⧉ Save as a copy|Delete' && (await nameBox()) === 'Harbour at night' && (await page.locator('#pal-note').inputValue()) === 'Wardrobe and the night exteriors.' && J(await rows()) === J(['1 Red-orange Main · #D26139 *', '2 Pale blue-green Second · kept vivid · #A6E1DD']), J(await rows()));
  ok('the line under the note says where the note goes: never in a crew link, and with Copy colours and Save picture', (await page.locator('#pal-note + small').innerText()) === 'A crew link never carries this note. Copy colours and Save picture include it.', await page.locator('#pal-note + small').innerText());
  asked = dialogs.length; await page.keyboard.press('Escape'); await sleep(250);
  ok('…and Escape closes it unasked while nothing was changed', (await page.locator('.sheet').count()) === 0 && dialogs.length === asked);
  await openPalette(P1); await page.locator('#pal-note').fill('Wardrobe and the night exteriors. Not the interiors.'); await saveBtn().click(); await sleep(300);
  L = await look();
  ok('Save on a stored palette changes that palette, and keeps a field a later version of Vdex put on it', L.palettes.length === 4 && L.palettes[0].id === P1 && L.palettes[0].note === 'Wardrobe and the night exteriors. Not the interiors.' && L.palettes[0].later === 'kept' && L.palettes[0].name === 'Harbour at night' && (await active()).fk === 'pal-' + P1, J(L.palettes[0]));
  await openPalette(P1); await chip('Colour strength', 'Faded').click(); await page.locator('.pal-editor .actions button', { hasText: 'Save as a copy' }).click(); await sleep(300);
  L = await look();
  const P5 = L.palettes[4] && L.palettes[4].id;
  ok('⧉ Save as a copy stores what was changed as a new palette with a numbered name, and leaves the stored one as it was', L.palettes.length === 5 && L.palettes[0].sat === 'natural' && L.palettes[4].name === 'Harbour at night 3' && L.palettes[4].sat === 'faded' && P5 !== P1 && J(L.palettes[4].cols) === J(L.palettes[0].cols) && J(await toasts()).includes('Palette saved'), J(L.palettes.map(p => [p.name, p.sat])));
  ok('…and the focus lands on the copy', (await active()).fk === 'pal-' + P5, J(await active()));
  await openPalette(P5); asked = dialogs.length; answer = false;
  await page.locator('.pal-editor .actions .btn.danger').click(); await sleep(250);
  const keptIt = (await look()).palettes.length === 5 && (await page.locator('.sheet .pal-editor').count()) === 1;
  answer = true; await toasts(); await page.locator('.pal-editor .actions .btn.danger').click(); await sleep(300);
  L = await look();
  ok('Delete asks first, and “no” deletes nothing', keptIt && dialogs[asked] === 'Delete the palette “Harbour at night 3”? The scenes that have it will have none.', dialogs[asked]);
  ok('…“yes” removes the palette and says so', L.palettes.length === 4 && !L.palettes.some(p => p.id === P5) && (await page.locator('.sheet').count()) === 0 && J(await toasts()) === '["Palette deleted"]', L.palettes.map(p => p.name).join('|'));
  ok('…and the focus lands on ＋ New palette…', (await active()).fk === 'pal-new', J(await active()));
  // Save writes what was changed in the editor and no more. Two palettes that only another Vdex can have made: one from a
  // crew link, with the name one of this booking's own has (spec 188 brings one in that way), and one whose scheme is a
  // later version's, which this one can only show as the first scheme it knows.
  const asItWas = await look();
  const TWIN = { id: 'twin', name: 'Golden hour', scheme: 'complementary', hue: 3, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }], note: '', linked: true, key: 'twinkey0000001', updatedAt: 1 };
  const LATER = { id: 'later', name: 'Five corners', scheme: 'pentadic', hue: 3, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }, { k: 2, r: 2 }, { k: 3, r: 2 }, { k: 4, r: 2 }], note: '', updatedAt: 1 };
  await setLook({ ...asItWas, palettes: [...asItWas.palettes, TWIN, LATER] }); await sleep(250);
  const stored = async pid => (await look()).palettes.find(p => p.id === pid) || {};
  const noteOnly = async (pid, text) => { await openPalette(pid); await page.locator('#pal-note').fill(text); await saveBtn().click(); await sleep(300); return stored(pid); };
  let twin = await noteOnly('twin', 'From the producer.');
  L = await look();
  ok('a palette that has the name of another keeps its name, and its id, when only its note is changed', L.palettes.length === 6 && L.palettes.map(p => p.name).join('|') === 'Harbour at night|Golden hour|Complementary: blue-green|Harbour at night 2|Golden hour|Five corners' && L.palettes[4].id === 'twin' && twin.note === 'From the producer.' && twin.linked === true && twin.updatedAt > 1e12 && J(await toasts()).includes('Palette saved'), J(L.palettes.map(p => [p.id, p.name])));
  ok('…and the key of the link that made it', twin.key === TWIN.key && twin.linked === true, J(twin));
  await openPalette('later'); const shownAs = `${await checked('Colour scheme')} ${(await rows()).length}`; await shut();
  const later = await noteOnly('later', 'Not for this Vdex to change.');
  ok('a palette whose scheme this version does not know keeps its scheme and its colours when only its note is changed, though the editor can show it only as one hue', shownAs === 'Monochromatic 1' && later.scheme === 'pentadic' && J(later.cols) === J(LATER.cols) && later.hue === 3 && later.sat === 'natural' && later.note === 'Not for this Vdex to change.' && later.name === 'Five corners', shownAs + ' ' + J(later));
  await openPalette('twin'); await tool('Lighter').click(); await page.locator('#pal-name').fill('Harbour at night'); await saveBtn().click(); await sleep(300);
  twin = await stored('twin');
  ok('…and a palette whose colours and name were changed is stored as the editor has it, as before: its colours, its wheel, and a number after a name another palette has', twin.name === 'Harbour at night 3' && J(twin.cols) === '[{"k":0,"r":3},{"k":1,"r":2}]' && twin.wheel === 'paint' && twin.scheme === 'complementary' && twin.hue === 3 && twin.sat === 'natural' && twin.note === 'From the producer.' && twin.linked === true, J(twin));
  ok('…still the link’s palette, with the link’s key', twin.key === TWIN.key && twin.linked === true && Object.keys(twin).sort().join() === 'cols,hue,id,key,linked,name,note,sat,scheme,updatedAt,wheel', J(twin));
  // …and Save as a copy of it makes a palette of this booking's own: without the link's mark, and without its key
  await openPalette('twin'); await page.locator('#pal-note').fill('My copy of the producer’s.'); await page.locator('.pal-editor .actions button', { hasText: 'Save as a copy' }).click(); await sleep(300);
  L = await look();
  const twinCopy = L.palettes.find(p => p.note === 'My copy of the producer’s.') || {};
  ok('⧉ Save as a copy of a palette a crew link made is this booking’s own: it has neither the link’s mark nor its key, and the link’s palette keeps both', !!twinCopy.id && twinCopy.id !== 'twin' && !('linked' in twinCopy) && !('key' in twinCopy) && J(twinCopy.cols) === J(twin.cols) && J(await stored('twin')) === J(twin), J(twinCopy));
  await setLook(asItWas); await sleep(250);

  // ---- 4. the Scenes sheet ----
  const openScenes = async pid => { await page.locator(`${card} [data-fk="pal-sc-${pid}"]`).click(); await page.waitForSelector('.sheet .pal-scenes'); await sleep(150); };
  const several = () => page.locator('.pal-several button').evaluateAll(l => l.map(x => x.innerText + (x.getAttribute('aria-pressed') === 'true' ? ' *' : '')));
  const ticked = () => page.locator('.pal-checks .check').evaluateAll(l => l.filter(x => x.querySelector('input').checked).map(x => x.querySelector('span').firstChild.textContent.split(' · ')[0]).join());
  const box = n => page.locator('.pal-checks .check', { hasText: new RegExp(`^${n} · `) }).locator('input');
  const group = text => page.locator('.pal-several button', { hasText: text });
  await openScenes(P1);
  const list = await page.locator('.pal-checks .check').evaluateAll(l => l.map(x => x.innerText.replace(/\s*\n\s*/g, ' / ')));
  ok('🎬 Scenes… lists every scene of the board, in the board’s order, with what happens in it', (await page.locator('.sheet').getAttribute('aria-label')) === 'Scenes in “Harbour at night”' && list.length === 9 && list[0] === '4 · EXT · NIGHT · HARBOUR WALL / The lighthouse sweeps the water.' && list[1] === '1 · INT · MORNING · HARBOUR BREWING TAPROOM / Early light through the dock windows.' && list.map(x => x.split(' · ')[0]).join() === '4,1,10,2,5A,3,7,8,9' && (await ticked()) === '', J(list.slice(0, 2)));
  const GROUPS = ['All scenes · 9', 'HARBOUR WALL · day · 1', 'HARBOUR WALL · night · 2', 'HARBOUR BREWING TAPROOM · day · 1', 'HARBOUR BREWING TAPROOM · night · 1', 'FISH MARKET · 1', 'LOADING BAY · 1', 'TAPROOM OFFICE · 1', 'TOM\'S VAN · 1'];
  ok('“Several at once:” offers All scenes, then each set, split into day and night where it has both', (await page.locator('.pal-scenes .pal-label').innerText()) === 'Several at once:' && J(await several()) === J(GROUPS), J(await several()));
  await group('HARBOUR WALL · night').click(); const nightOn = [await ticked(), (await several())[2]]; await group('HARBOUR WALL · night').click(); const nightOff = [await ticked(), (await several())[2]];
  ok('a set’s button ticks its scenes and shows pressed, and a second tap unticks them', J(nightOn) === J(['4,9', 'HARBOUR WALL · night · 2 *']) && J(nightOff) === J(['', 'HARBOUR WALL · night · 2']) && await stays('HARBOUR WALL · night'), J([nightOn, nightOff]));
  await group('All scenes').click(); const allOn = [await ticked(), (await several()).every(x => x.endsWith(' *'))]; await group('All scenes').click();
  ok('All scenes ticks the lot, every button then pressed, and a second tap unticks them', J(allOn) === J(['4,1,10,2,5A,3,7,8,9', true]) && (await ticked()) === '' && !(await several()).some(x => x.endsWith(' *')), J(allOn));
  await group('HARBOUR WALL · night').click(); await box('5A').check();
  ok('a box ticked by hand counts for its set’s button too', (await ticked()) === '4,5A,9' && (await several()).filter(x => x.endsWith(' *')).join('|') === 'HARBOUR WALL · night · 2 *|TAPROOM OFFICE · 1 *', J(await several()));
  await shot('palette-scenes-360');
  await toasts(); await page.locator('.pal-scenes .btn.primary').click(); await sleep(300);
  L = await look();
  ok('Save gives the palette to the ticked scenes, each link under its strip’s id, and says how many have it', sorted(L.scenes) === sorted({ s4: P1, s9: P1, s5A: P1 }) && J(await toasts()) === '["3 scenes have this palette"]' && (await page.locator('.sheet').count()) === 0 && L.updatedAt === (await booking()).updatedAt, J(L.scenes));
  it = await item(P1);
  ok('the card then names its scenes in natural order, and the focus is back on Scenes…', it.line === 'Complementary · natural · Scenes 4, 5A, 9' && it.label === 'Harbour at night: complementary, natural, 2 colours, scenes 4, 5A and 9. Edit' && (await active()).fk === 'pal-sc-' + P1, J(it));
  await openScenes(P2);
  const other = await page.locator('.pal-checks .check').evaluateAll(l => l.filter(x => /now: /.test(x.textContent)).map(x => x.innerText.replace(/\s*\n\s*/g, ' / ')));
  ok('a scene that has another palette says which (“now: Harbour at night”), unticked', other.length === 3 && other[0] === '4 · EXT · NIGHT · HARBOUR WALL / The lighthouse sweeps the water. / now: Harbour at night' && (await ticked()) === '', J(other));
  for (const n of ['4', '1', '7']) await box(n).check();
  await toasts(); await page.locator('.pal-scenes .btn.primary').click(); await sleep(300);
  L = await look();
  ok('ticking it moves it to this palette: a scene has one palette at a time', sorted(L.scenes) === sorted({ s4: P2, s9: P1, s5A: P1, s1: P2, s7: P2 }) && J(await toasts()) === '["3 scenes have this palette"]', J(L.scenes));
  // Save changes only the boxes that were changed: what another device did to the links meanwhile is kept.
  await openScenes(P1);
  const shown = await ticked();
  await box('5A').uncheck(); await box('9').uncheck(); await box('3').check();
  await page.evaluate(([x, p1, p2]) => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); Object.assign(b.look.scenes, { s2: p2, s10: p1, s5A: p2 }); b.look.updatedAt = b.updatedAt = Date.now(); })), [id, P1, P2]); await sleep(200);
  await toasts(); await page.locator('.pal-scenes .btn.primary').click(); await sleep(300);
  L = await look();
  ok('Save writes only the boxes that were changed: a newly ticked scene gets the palette, a newly unticked one loses it', shown === '5A,9' && L.scenes.s3 === P1 && !('s9' in L.scenes), J(L.scenes));
  ok('…a link another device made meanwhile survives: on a scene this sheet did not touch, and on one it unticked that has another palette by now', L.scenes.s2 === P2 && L.scenes.s10 === P1 && L.scenes.s5A === P2 && L.scenes.s4 === P2 && L.scenes.s1 === P2 && L.scenes.s7 === P2 && Object.keys(L.scenes).length === 7 && J(await toasts()) === '["2 scenes have this palette"]', J(L.scenes));
  await openScenes(P1); const stamp = (await look()).updatedAt; await toasts();
  await page.locator('.pal-scenes .btn.primary').click(); await sleep(250);
  ok('a Save with no box changed closes the sheet and writes nothing', (await page.locator('.sheet').count()) === 0 && (await look()).updatedAt === stamp && J(await toasts()) === '[]');
  if (await page.locator('.sheet').count()) await shut();
  await openScenes(P1); await box('8').check();
  await readOnly('write'); await toasts();
  await page.locator('.pal-scenes .btn.primary').click(); await sleep(250);
  const stillOpen = (await page.locator('.sheet .pal-scenes').count()) === 1 && J(await toasts()) === '[]' && !('s8' in (await look()).scenes);
  await readOnly(''); await page.keyboard.press('Escape'); await sleep(250);
  ok('while Vdex is read-only its Save changes nothing and says nothing', stillOpen);
  const noScenes = await page.evaluate(x => Promise.all([import('./js/store.js'), import('./js/palette.js')]).then(([s, P]) => { const b = s.byId('bookings', x); P.openScenes({ ...b, id: 'no-such-booking', board: { list: [{ id: 'day-1', type: 'break' }], cast: [] } }, b.look.palettes[0]); const sh = [...document.querySelectorAll('.sheet')].pop(); return [sh.getAttribute('aria-label'), sh.querySelector('.sheet-body').innerText.trim(), sh.querySelectorAll('button.btn').length].join(' | '); }), id);
  ok('a board with no scenes says where scenes come from, and offers nothing to save', noScenes === 'Scenes in “Harbour at night” | There are no scenes yet. Add them on the stripboard, from a script, a shot list or by hand, and give them this palette here. | 0', noScenes);
  const above = await page.evaluate(() => document.querySelector('.sheet').getBoundingClientRect().top);
  await page.mouse.click(180, above / 2); await sleep(250);
  ok('…and with nothing in it to lose, a tap beside that sheet closes it', above > 40 && (await page.locator('.sheet').count()) === 0, `${Math.round(above)} px above the sheet`);
  if (await page.locator('.sheet').count()) { await page.keyboard.press('Escape'); await sleep(250); }

  // ---- 6. the card’s extras ----
  const script = await page.evaluate(sel => { const c = document.querySelector(sel), s = c.querySelector('.pal-script'), k = [...c.children], h4 = c.querySelector('h4'); return s && { head: h4.textContent, line: h4.nextElementSibling.textContent, role: s.getAttribute('role'), label: s.getAttribute('aria-label'), before: k.indexOf(s) < k.indexOf(c.querySelector('.pal-list')),
    cols: [...s.children].map(x => `${x.title} ${x.style.flexGrow}${x.classList.contains('pal-none') ? ' none' : ''}${/^flex-grow:\d+;background:linear-gradient\(180deg, #[0-9a-f]{6} 0 /.test(x.getAttribute('style')) ? ' colours' : ''}`), widths: [...s.children].map(x => x.getBoundingClientRect().width), high: Math.round(s.getBoundingClientRect().height), inside: s.getBoundingClientRect().right <= c.getBoundingClientRect().right }; }, card);
  ok('the colour script appears once a scene has a palette, above the palettes, and says how many scenes have one', !!script && script.head === 'Colour script' && script.line === 'Every scene in story order, as wide as its pages.' && script.role === 'img' && script.label === 'Colour script: 7 of 9 scenes have a palette' && script.before, J(script && [script.head, script.label]));
  ok('…one column for each scene in story order, in its palette’s colours from top to bottom, and hatched where a scene has none', !!script && J(script.cols) === J(['Scene 1 · Golden hour 8 colours', 'Scene 2 · Golden hour 4 colours', 'Scene 3 · Harbour at night 6 colours', 'Scene 4 · Golden hour 11 colours', 'Scene 5A · Golden hour 3 colours', 'Scene 7 · Golden hour 16 colours', 'Scene 8 · no palette 1 none', 'Scene 9 · no palette 5 none', 'Scene 10 · Harbour at night 2 colours']), J(script && script.cols));
  ok('…each as wide as its pages, in a bar about 56 px high that stays inside the card', !!script && Math.abs(script.widths[5] / script.widths[0] - 2) < 0.1 && Math.abs(script.widths[3] / script.widths[6] - 11) < 0.6 && script.high >= 50 && script.high <= 62 && script.inside, J(script && [script.widths.map(Math.round), script.high]));
  ok('the shot list’s headings follow the links', J(await (async () => { await page.locator('#bk-shots > summary').click(); await sleep(200); return heads(); })()) === J(['Scene 4 · HARBOUR WALL palette Golden hour [dots]', 'Scene 10 · FISH MARKET palette Harbour at night [dots]', 'Scene 8 · HARBOUR WALL', 'Unsorted']), J(await heads()));
  await page.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'start' }), '#bk-palettes'); await page.evaluate(() => scrollBy(0, -70)); await shot('palette-card-360-dark');
  // Copy colours
  const act = (pid, text) => page.locator(`${card} .pal-item`, { has: page.locator(`[data-fk="pal-${pid}"]`) }).locator('.actions button', { hasText: text });
  await toasts(); await act(P1, 'Copy colours').click(); await sleep(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(e => 'no clipboard: ' + e.message));
  ok('⧉ Copy colours copies the palette as text: its name, scheme and strength, each colour’s part, name and code, the note and the scenes', clip === 'Harbour at night (complementary, natural)\nMain: Red-orange #D26139\nSecond: Pale blue-green #A6E1DD\nFor: Wardrobe and the night exteriors. Not the interiors.\nScenes: 3, 10' && J(await toasts()) === '["Copied"]', J(clip));
  await act(P3, 'Copy colours').click(); await sleep(300);
  const clip3 = await page.evaluate(() => navigator.clipboard.readText().catch(e => 'no clipboard: ' + e.message));
  ok('…with no line for a note or for scenes when the palette has none', clip3 === 'Complementary: blue-green (complementary, natural)\nMain: Blue-green #21A097\nSecond: Red-orange #D26139', J(clip3));
  await page.evaluate(() => { window.__write = navigator.clipboard.writeText; navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); }); await toasts();
  await act(P1, 'Copy colours').click(); await sleep(300);
  ok('…and when the browser will not copy, it says where the codes can be read', J(await toasts()) === '["Could not copy: open the palette and copy the codes from there"]');
  await page.evaluate(() => { navigator.clipboard.writeText = window.__write; });
  // Save picture: a download here (where a phone would offer its share sheet)
  await page.evaluate(() => { try { navigator.canShare = () => false; } catch (e) { /* a download anyway */ } }); await toasts();
  // What is drawn on the picture is noted as it is drawn: every text written, and every rectangle filled with the colour it was filled in.
  await page.evaluate(() => { const C = CanvasRenderingContext2D.prototype, text = C.fillText, rect = C.fillRect, shape = C.fill; window.__drawn = { texts: [], rects: [], shapes: [] };
    C.fill = function (...a) { window.__drawn.shapes.push(String(this.fillStyle)); return shape.apply(this, a); };
    C.fillText = function (t, ...a) { window.__drawn.texts.push(String(t)); return text.call(this, t, ...a); };
    C.fillRect = function (x, y, w, hh) { window.__drawn.rects.push({ fill: String(this.fillStyle), x, y, w, h: hh }); return rect.call(this, x, y, w, hh); }; });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), act(P1, 'Save picture').click()]);
  const png = dl ? fs.readFileSync(await dl.path()) : Buffer.alloc(0);
  if (dl && SHOTS) fs.writeFileSync(`${SHOTS}/palette-picture.png`, png);
  await sleep(200);
  ok('🖼 Save picture saves a PNG named after the palette', !!dl && dl.suggestedFilename() === 'harbour-at-night.png' && png.slice(1, 4).toString() === 'PNG' && J(await toasts()) === '["Picture saved"]', dl ? dl.suggestedFilename() : 'no file');
  ok('…1200 by 630, with something drawn on it', png.length > 5000 && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, png.length > 24 ? `${png.readUInt32BE(16)} × ${png.readUInt32BE(20)}, ${png.length} bytes` : 'no file');
  const drawn = await page.evaluate(() => window.__drawn);
  // the first rectangle is the picture's ground; the others are the bar, one for each colour
  const ground = drawn.rects[0] || {}, bar = drawn.rects.slice(1), barWide = bar.reduce((t, x) => t + x.w, 0);
  ok('…on it are written the palette’s name, each colour’s name and code, and the note', ['Harbour at night', 'Red-orange', '#D26139', '#A6E1DD'].every(t => drawn.texts.includes(t)) && drawn.texts.filter(t => /^#[0-9A-F]{6}$/.test(t)).join() === '#D26139,#A6E1DD' && /(^| )Pale blue-green( |$)/.test(drawn.texts.join(' ')) && drawn.texts.join(' ').includes('Wardrobe and the night exteriors. Not the interiors.'), J(drawn.texts));
  ok('…and its bar is the palette’s colours in their order, side by side, each as wide as its share of the frame', ground.w === 1200 && ground.h === 630 && J(bar.map(x => x.fill)) === J(['#d26139', '#a6e1dd']) && barWide > 900 && [70, 30].every((share, i) => Math.abs(bar[i].w / barWide * 100 - share) < 1) && Math.abs(bar[1].x - bar[0].x - bar[0].w) <= 2 && bar[0].y === bar[1].y && bar[0].h === bar[1].h && bar[0].h > 20, J(drawn.rects));
  ok('…and under the bar each colour has a block of its own, filled with that colour, in the same order', J(drawn.shapes) === J(['#d26139', '#a6e1dd']), J(drawn.shapes));
  // Copy from another booking
  ok('Copy from another booking is not offered while no other booking has a palette', (await page.locator(`${card} [data-fk="pal-copy"]`).count()) === 0);
  const elsewhere = { id: 'other1', name: 'Golden hour', scheme: 'triadic', hue: 8, sat: 'vivid', cols: [{ k: 0, r: 2 }, { k: 2, r: 2 }, { k: 1, r: 2 }], note: 'From the other job', linked: true, key: 'otherkey000001', updatedAt: 5 };
  const otherId = await page.evaluate(([x, p]) => import('./js/store.js').then(s => { const o = s.db.bookings.find(z => z.id !== x); s.update(D => { const b = D.bookings.find(z => z.id === o.id); b.look = { palettes: [p], scenes: {}, updatedAt: 5 }; }); return o.id; }), [id, elsewhere]); await sleep(300);
  const theirs = () => page.evaluate(x => import('./js/store.js').then(s => JSON.stringify(s.byId('bookings', x).look)), otherId);
  const theirs0 = await theirs();
  await page.locator(`${card} [data-fk="pal-copy"]`).click(); await page.waitForSelector('.sheet .pal-from'); await sleep(150);
  const from = await page.evaluate(x => import('./js/store.js').then(s => { const sh = document.querySelector('.sheet'), o = s.byId('bookings', x); return { label: sh.getAttribute('aria-label'), head: sh.querySelector('.pal-from h4').textContent.startsWith(o.title + ' · '), picks: [...sh.querySelectorAll('.pal-pick')].map(b => `${b.querySelector('strong').textContent} / ${b.querySelector('.muted.small').textContent} / ${/^background:linear-gradient/.test(b.querySelector('.pal-bar').getAttribute('style'))}`) }; }), otherId);
  ok('⧉ Copy from another booking… lists the other bookings that have palettes, each under its title and date', (await page.locator('.sheet').count()) === 1 && from.label === 'Copy a palette from another booking' && from.head && J(from.picks) === J(['Golden hour / Triadic · vivid / true']), J(from));
  await page.locator('.pal-pick').click(); await page.waitForSelector('.sheet .pal-editor'); await sleep(150);
  ok('choosing one opens the editor on a new palette that starts from it, its name numbered because this booking has that name', (await page.locator('.sheet').count()) === 1 && (await page.locator('.sheet').getAttribute('aria-label')) === 'New colour palette' && (await nameBox()) === 'Golden hour 2' && (await checked('Colour scheme')) === 'Triadic' && (await checked('Colour strength')) === 'Vivid' && (await page.locator('.pal-look[aria-pressed=true]').count()) === 0 && (await held()) === '0:2 4:2 8:2', await nameBox() + ' ' + await held());
  await chip('Colour strength', 'Muted').click(); await saveBtn().click(); await sleep(300);
  L = await look();
  const P6 = L.palettes[4];
  ok('saved, the copy is a palette of this booking with an id of its own, and the original is as it was', L.palettes.length === 5 && P6.name === 'Golden hour 2' && P6.id !== 'other1' && !('linked' in P6) && P6.sat === 'muted' && P6.note === 'From the other job' && (await theirs()) === theirs0, J(P6));
  ok('…the copy of a palette a crew link made is not the link’s: it has neither the link’s mark nor its key, which the original keeps', !('linked' in P6) && !('key' in P6) && Object.keys(P6).sort().join() === 'cols,hue,id,name,note,sat,scheme,updatedAt,wheel' && JSON.parse(theirs0).palettes[0].key === elsewhere.key && JSON.parse(theirs0).palettes[0].linked === true, J(P6));
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.look.palettes[0].sat = 'faded'; b.look.palettes[0].name = 'Changed over there'; b.look.updatedAt = Date.now(); })), otherId); await sleep(200);
  L = await look();
  ok('…and a later change to the original does not reach the copy', L.palettes[4].name === 'Golden hour 2' && L.palettes[4].sat === 'muted' && J(L.palettes[4].cols) === J(elsewhere.cols));

  // ---- 5. the stripboard page ----
  await openBoard(page); await page.waitForSelector('.sb-page .sb-board'); await sleep(300);
  const pageShape = await page.evaluate(() => { const p = document.querySelector('.sb-page'), shots = document.getElementById('sb-shots'), pals = document.getElementById('sb-palettes'); return pals && { h1: p.querySelector('h1').textContent, after: pals.previousElementSibling === shots, last: p.lastElementChild === pals, tag: pals.tagName + '.' + pals.className, h3: pals.firstElementChild.tagName + ':' + pals.firstElementChild.textContent, card: pals.querySelectorAll(':scope > .pal-card').length, items: pals.querySelectorAll('.pal-item').length, script: pals.querySelectorAll('.pal-script').length }; });
  ok('the stripboard page has a Colour palettes section straight under the shot list, with the same card: the palettes and the colour script', !!pageShape && pageShape.h1 === 'Stripboard & shot list' && pageShape.after && pageShape.last && pageShape.tag === 'SECTION.block' && pageShape.h3 === 'H3:Colour palettes' && pageShape.card === 1 && pageShape.items === 5 && pageShape.script === 1, J(pageShape));
  const strip = n => page.locator('.sb-strip', { has: page.locator('.sb-num', { hasText: new RegExp(`^${n}$`) }) });
  const strips = () => page.evaluate(() => [...document.querySelectorAll('.sb-page .sb-strip')].map(li => { const band = li.querySelector('.pal-band'), q = band && band.getBoundingClientRect(), r = li.getBoundingClientRect(), body = li.querySelector('.sb-body').getBoundingClientRect(); return { n: li.querySelector('.sb-num').textContent, kids: [...li.children].map(x => x.className.split(' ')[0]).join(), band: band && band.title, hidden: band && band.getAttribute('aria-hidden'), style: band && band.getAttribute('style'),
    edge: band && r.bottom - q.bottom <= 2 && q.left - r.left <= 2 && r.width - q.width <= 4 && q.height >= 6 && q.height <= 10 && body.bottom <= q.top + 0.5, label: li.querySelector('.sb-body').getAttribute('aria-label') }; }));
  let st = await strips();
  const of = n => st.find(x => x.n === n) || {};
  ok('a strip whose scene has a palette carries it as a band, its third part after the handle and the body', st.filter(x => x.band).map(x => `${x.n}:${x.band}`).join(' | ') === '4:Golden hour | 1:Golden hour | 10:Harbour at night | 2:Golden hour | 5A:Golden hour | 3:Harbour at night | 7:Golden hour' && st.filter(x => x.band).every(x => x.kids === 'sb-handle,sb-body,pal-band'), st.map(x => `${x.n}:${x.band}`).join(' | '));
  ok('…the palette’s colours along the strip’s lower edge, a picture only', st.filter(x => x.band).every(x => x.edge && x.hidden === 'true' && /^background:linear-gradient\(90deg, #[0-9a-f]{6} 0 /.test(x.style)) && of('10').style === 'background:linear-gradient(90deg, #d26139 0 70%, #a6e1dd 70% 100%)', J(of('10')));
  ok('a strip whose scene has none is its handle and its body, as before', of('8').kids === 'sb-handle,sb-body' && of('9').kids === 'sb-handle,sb-body' && !/palette/.test(of('8').label), of('8').label);
  ok('the strip’s name says its palette, just before “. Edit”', of('4').label === 'Scene 4, EXT NIGHT, HARBOUR WALL, The lighthouse sweeps the water., 1 3/8 pages, palette Golden hour. Edit' && /, 1\/8 pages\. Edit$/.test(of('8').label), of('4').label);
  const squeezed = await page.locator('.sb-set').evaluateAll(els => els.filter(e => e.getBoundingClientRect().width < 60).length);
  ok('strips with bands are as readable on a 360 px phone as before, with nothing wider than the screen', squeezed === 0 && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const sbHeads = await page.evaluate(() => [...document.querySelectorAll('#sb-shots .shot-group h4')].map(x => x.textContent.trim().replace(/\s+/g, ' ') + (x.querySelector('.pal-of > .pal-dots[aria-hidden=true]') && /^background:linear-gradient/.test(x.querySelector('.pal-dots').getAttribute('style')) && x.querySelector('.pal-of > .pal-name.muted.small') ? ' [dots]' : '')));
  ok('the shot list under the board shows a scene’s palette beside its heading: its colours and its name', J(sbHeads) === J(['Scene 4 · HARBOUR WALL palette Golden hour [dots]', 'Scene 10 · FISH MARKET palette Harbour at night [dots]', 'Scene 8 · HARBOUR WALL', 'Unsorted']), J(sbHeads));
  await page.evaluate(() => window.scrollTo(0, 0)); await shot('palette-board-360');
  // the scene form
  const palField = () => page.locator('.sheet').last().locator('.field:has(label:text-is("Colour palette"))');
  const openScene = async n => { await strip(n).locator('.sb-body').click(); await page.waitForSelector('.sheet form'); await sleep(100); };
  const submit = async () => { await page.locator('.sheet').last().locator('button[type=submit]').click(); await sleep(400); };
  await openScene(8);
  const labels = await page.locator('.sheet form .field > label').allInnerTexts(), opts = await palField().locator('select option').evaluateAll(l => l.map(o => [o.value, o.textContent]));
  ok('a scene’s form offers the palettes straight after “What happens”', labels.join('|') === 'Scene number|Interior or exterior|Set or location|Time of day|Strip colour|What happens|Colour palette|Cast in the scene|Pages|Shooting day|Notes', labels.join('|'));
  ok('…None, then each palette by name, with None chosen for a scene that has none, and a line on where palettes are made', J(opts) === J([['', 'None'], [P1, 'Harbour at night'], [P2, 'Golden hour'], [P3, 'Complementary: blue-green'], [P4, 'Harbour at night 2'], [P6.id, 'Golden hour 2']]) && (await palField().locator('select').inputValue()) === '' && (await palField().locator('small').innerText()) === 'The scene’s look, from Colour palettes under the board.', J(opts));
  const form = page.locator('.sheet').last();
  ok('the Pages, Shooting day and Notes fields are still found by their labels, one each', (await form.locator('.field:has(label:has-text("Pages"))').count()) === 1 && (await form.locator('.field:has(label:has-text("Shooting day"))').count()) === 1 && (await form.locator('.field:has(label:has-text("Notes"))').count()) === 1);
  await palField().locator('select').selectOption(P1); await toasts(); await submit();
  bk = await booking(); st = await strips();
  ok('saving the form with a palette gives it to the scene: the link is kept beside the board, nothing of it on the strip, and the band is there', bk.look.scenes.s8 === P1 && Object.keys(bk.look.scenes).length === 8 && J(Object.keys(bk.board.list.find(x => x.id === 's8')).sort()) === J(['cast', 'desc', 'dn', 'eighths', 'id', 'ie', 'notes', 'scene', 'set', 'tod', 'type']) && of('8').band === 'Harbour at night' && /, palette Harbour at night\. Edit$/.test(of('8').label) && J(await toasts()) === '["Scene saved"]', J(bk.look.scenes));
  const lookAt = bk.look.updatedAt, boardAt = bk.board.updatedAt;
  await openScene(8); const opensOn = await palField().locator('select').inputValue(); await sleep(20); await submit();
  bk = await booking();
  ok('the form opens on the scene’s palette, and saved with the palette untouched it does not write the palettes again', opensOn === P1 && bk.look.updatedAt === lookAt && bk.board.updatedAt > boardAt && bk.look.scenes.s8 === P1, `${lookAt} → ${bk.look.updatedAt}`);
  await openScene(8); await palField().locator('select').selectOption(''); await submit();
  bk = await booking(); st = await strips();
  ok('None takes the palette away: the link is deleted, not stored empty, and the band goes', !('s8' in bk.look.scenes) && Object.keys(bk.look.scenes).length === 7 && of('8').kids === 'sb-handle,sb-body' && !/palette/.test(of('8').label), J(bk.look.scenes));
  await page.locator('.sb-tools [data-fk="add"]').click(); await page.waitForSelector('.sheet form'); await sleep(100);
  await page.locator('.sheet').last().locator('.field:has(label:text-is("Set or location")) input').fill('lighthouse'); await palField().locator('select').selectOption(P2); await submit();
  bk = await booking(); st = await strips();
  const fresh = bk.board.list.find(x => x.set === 'LIGHTHOUSE');
  ok('a new scene gets its palette under its new id', !!fresh && fresh.scene === '11' && bk.look.scenes[fresh.id] === P2 && of('11').band === 'Golden hour' && Object.keys(bk.look.scenes).length === 8, J([fresh && fresh.scene, bk.look.scenes]));
  // the printed board, with one of the cast in a scene, so that it has its Cast section for the palettes to come after
  await page.evaluate(x => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.board.cast = ['Ana']; b.board.list.find(z => z.id === 's5A').cast = ['Ana']; b.board.updatedAt = b.updatedAt = Date.now(); })), id); await sleep(300);
  await page.evaluate(() => { window.print = () => {}; });
  await moreTool(page, 'Print the board'); await sleep(300);
  const printed = await page.evaluate(() => { const root = document.getElementById('print-root'); if (!root) return null; const trs = [...root.querySelectorAll('tr.sb-row')], cellOf = n => { const tr = trs.find(t => t.children[0].textContent === n); return tr && tr.children[2]; }, sec = [...root.querySelectorAll('section.cs-sec')].find(s => s.querySelector('h4').textContent === 'Colour palettes');
    const out = { rows: trs.length, three: cellOf('3') && [...cellOf('3').children].map(x => x.tagName + ':' + x.textContent).join(' / '), chip: cellOf('3') && (cellOf('3').querySelector('span[style]') || document.body).getAttribute('style'), eight: cellOf('8') && cellOf('8').innerHTML, last: !!sec && sec.nextElementSibling === root.querySelector('footer.cs-foot'), after: sec && sec.previousElementSibling.querySelector('h4').textContent,
      pals: sec && [...sec.querySelectorAll('b')].map(x => x.parentNode.textContent), colours: sec && [...sec.querySelectorAll('b')][0].parentNode.nextElementSibling.textContent.trim(), squares: sec ? [...sec.querySelectorAll('span[style*="background:#"]')].filter(x => /print-color-adjust:exact/.test(x.getAttribute('style')) && /width:1em/.test(x.getAttribute('style'))).length : 0, text: root.innerText };
    window.dispatchEvent(new Event('afterprint')); return out; });
  ok('the printed board shows a scene’s palette in its row, under its set and what happens: a small strip of its colours and its name', !!printed && printed.rows === 10 && printed.three === 'B:TOM\'S VAN / DIV:Tom drives along the coast road. / DIV: Harbour at night' && /^display:inline-block;width:3\.6em;height:\.8em;.*background:linear-gradient\(90deg, #d26139 0 70%, #a6e1dd 70% 100%\);.*print-color-adjust:exact/.test(printed.chip), printed && `${printed.three} [${printed.chip}]`);
  ok('…and nothing in the row of a scene without one', !!printed && printed.eight === '<b>HARBOUR WALL</b><div>Morning after. Gulls.</div>', printed && printed.eight);
  ok('…with a Colour palettes section after the cast and before the footer: each palette’s name, scheme and strength', !!printed && printed.after === 'Cast' && printed.last && J(printed.pals) === J(['Harbour at night · Complementary · natural', 'Golden hour · Analogous · natural', 'Complementary: blue-green · Complementary · natural', 'Harbour at night 2 · Complementary · natural', 'Golden hour 2 · Triadic · muted']), printed && J([printed.last, printed.after, printed.pals]));
  ok('…each colour a square with its name and its code in capitals, and no note on paper', !!printed && printed.colours === 'Red-orange #D26139 Pale blue-green #A6E1DD' && printed.squares === 13 && !/Wardrobe|From the other job/.test(printed.text), printed && `${printed.colours} (${printed.squares} squares)`);
  // a new draft of the script
  await page.locator('.sb-tools button', { hasText: 'Scenes from a script' }).click(); await page.waitForSelector('.sheet input[type=file]', { state: 'attached' });
  asked = dialogs.length; const oldIds = (await booking()).board.list.map(x => x.id);
  await page.locator('.sheet input[type=file]').setInputFiles(file); await page.locator('.sheet button', { hasText: 'Replace them' }).waitFor(); await page.locator('.sheet button', { hasText: 'Replace them' }).click(); await sleep(500);
  bk = await booking(); st = await strips();
  const now = bk.board.list.filter(x => x.type === 'scene'), num = n => (now.find(x => x.scene === n) || {}).id;
  ok('“Replace them” from a new draft of the script asks as before and gives every scene a new strip', dialogs[asked] === 'Replace every scene on the board with the ones from this script? Banners and scheduling of the old scenes are lost.' && now.map(x => x.scene).join() === '1,2,3,4,5A,7,12' && oldIds.length === 12 && now.every(x => !oldIds.includes(x.id)), now.map(x => x.scene).join());
  ok('…and each scene keeps its palette by its number', J(['1', '2', '3', '4', '5A', '7'].map(n => bk.look.scenes[num(n)])) === J([P2, P2, P1, P2, P2, P2]) && st.filter(x => x.band).map(x => `${x.n}:${x.band}`).join(' | ') === '1:Golden hour | 2:Golden hour | 3:Harbour at night | 4:Golden hour | 5A:Golden hour | 7:Golden hour', J(bk.look.scenes));
  ok('…a scene that is new in the draft has none, and no link is left for a scene that was cut', !(num('12') in bk.look.scenes) && Object.keys(bk.look.scenes).length === 6 && of('12').kids === 'sb-handle,sb-body', J(Object.keys(bk.look.scenes)));
  await shot('palette-board-after-script-360');
  // a long film
  const big = await page.evaluate(x => import('./js/store.js').then(async s => {
    const scenes = Array.from({ length: 300 }, (_, i) => ({ id: 'big' + i, type: 'scene', scene: String(i + 1), ie: i % 2 ? 'EXT' : 'INT', set: 'SET ' + (i % 17), tod: i % 3 ? 'DAY' : 'NIGHT', dn: '', desc: 'Something happens here, at some length, as it does.', cast: [], eighths: 1 + i % 9, notes: '' }));
    const pals = Array.from({ length: 12 }, (_, i) => ({ id: 'bp' + i, name: 'Palette ' + (i + 1), scheme: ['mono', 'analogous', 'complementary', 'split', 'triadic', 'tetradic', 'square'][i % 7], hue: i, sat: ['vivid', 'natural', 'muted', 'faded'][i % 4], cols: [{ k: 0, r: 2 }, { k: 0, r: 3 }], note: '', updatedAt: 1 }));
    window.__big = { list: [...scenes, { id: 'brk', type: 'break' }], look: { palettes: pals, scenes: Object.fromEntries(scenes.map((sc, i) => [sc.id, 'bp' + (i % 12)])), updatedAt: 1 } };
    s.update(D => { const b = D.bookings.find(z => z.id === x); b.board = { list: window.__big.list, cast: [], updatedAt: Date.now() }; b.look = window.__big.look; b.shots = []; b.updatedAt = Date.now(); });
    await new Promise(r => setTimeout(r, 500));
    return { strips: document.querySelectorAll('.sb-page .sb-strip').length, bands: document.querySelectorAll('.sb-page .pal-band').length, cols: document.querySelectorAll('#sb-palettes .pal-script > *').length, items: document.querySelectorAll('#sb-palettes .pal-item').length, wide: document.documentElement.scrollWidth - innerWidth, script: Math.round(document.querySelector('#sb-palettes .pal-script').getBoundingClientRect().width), first: document.querySelector('#sb-palettes .pal-open .muted.small').textContent };
  }), id);
  ok('a board of 300 scenes and 12 palettes is all there: a band on every strip and a colour script of 300 columns, no wider than the screen', big.strips === 300 && big.bands === 300 && big.cols === 300 && big.items === 12 && big.wide <= 0 && big.script <= 360, J(big));
  ok('a palette with many scenes names the first eight and counts the rest', big.first === 'Monochromatic · vivid · Scenes 1, 13, 25, 37, 49, 61, 73, 85 and 17 more', big.first);
  // A strip is moved with the keyboard, as spec 100 moves one, and the time from the key to the board showing it in its new
  // place is taken, seven times with the palettes and seven without. The fastest move is the one that counts: a pause
  // of the machine's own (the first move after a large change, a collection of garbage) is not the board's.
  const redraws = async () => { const out = [];
    for (let i = 0; i < 7; i++) {
      await page.evaluate(() => { const m = window.__mv = { down: 0, drawn: 0, first: document.querySelector('.sb-page .sb-strip .sb-num').textContent }; addEventListener('keydown', () => { m.down = performance.now(); }, { capture: true, once: true }); const o = new MutationObserver(() => { const n = document.querySelector('.sb-page .sb-strip .sb-num'); if (m.down && !m.drawn && n && n.textContent !== m.first) { m.drawn = performance.now(); o.disconnect(); } }); o.observe(document.body, { childList: true, subtree: true }); });
      await page.locator('.sb-strip .sb-handle').nth(1).focus(); await page.keyboard.press('ArrowUp'); await sleep(350);
      out.push(await page.evaluate(() => (window.__mv.drawn ? Math.round(window.__mv.drawn - window.__mv.down) : null)));
    }
    return out; };
  await page.evaluate(() => window.scrollTo(0, 0));
  const withPalettes = await redraws();
  await setLook(null); await sleep(500);
  const without = await redraws();
  const times = `with 12 palettes on 300 scenes ${withPalettes.join(', ')} ms; the same board without palettes ${without.join(', ')} ms`;
  ok('that board is still drawn again within 0.1 s of a strip being moved, the time spec 100 allows a board of seven', withPalettes.every(x => x != null) && Math.min(...withPalettes) <= 100, times);
  ok('…and its palettes take less time than the board itself does', without.every(x => x != null) && Math.min(...withPalettes) < 2 * Math.min(...without), times);
  await page.locator('.sb-page .page-head .back-btn').click(); await page.waitForSelector('.bk-detail');

  // ---- 7. layout ----
  // The booking as at the end of part 6: nine scenes, five palettes (one with a long name and a long note), seven links.
  await page.evaluate(([x, rows, pals, shots]) => import('./js/store.js').then(s => s.update(D => {
    const b = D.bookings.find(z => z.id === x); let day = 0;
    b.board = { list: rows.map(r => (r ? { id: 's' + r[0], type: 'scene', scene: r[0], ie: r[1], set: r[2], tod: r[3], dn: '', desc: r[4], cast: [], eighths: r[5], notes: '' } : { id: 'day-' + ++day, type: 'break' })), cast: [], updatedAt: Date.now() };
    b.look = { palettes: pals, scenes: { s1: 'pB', s2: 'pB', s3: 'pA', s4: 'pB', s5A: 'pC', s7: 'pC', s10: 'pA' }, updatedAt: Date.now() }; b.shots = shots; b.updatedAt = Date.now();
  })), [id, BOARD, [{ ...A, note: 'Wardrobe in rust and ochre against the cold water. Keep the red for the lighthouse lamp only.' }, B, { id: 'pC', name: 'The long night of the harbour wall, after the storm has passed', wheel: 'screen', scheme: 'square', hue: 7, sat: 'faded', cols: [{ k: 0, r: 4 }, { k: 3, r: 4 }, { k: 1, r: 4 }, { k: 2, r: 4 }, { k: 0, r: 0, v: true }, { k: 2, r: 1 }], note: '', updatedAt: 1 }], SHOT_LIST]);
  await sleep(300);
  // Whatever is on top (the open sheet, or else the page): how far it reaches past the screen, and what is under 44 px high.
  const fit = scope => page.evaluate(scope => {
    const sheet = [...document.querySelectorAll('.sheet-back .sheet')].pop(), root = sheet || document.querySelector(scope), body = sheet && sheet.querySelector('.sheet-body'), seen = e => e.getClientRects().length > 0, what = e => (e.innerText || e.getAttribute('aria-label') || e.id || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 28);
    const low = [...root.querySelectorAll('button, input:not([type=checkbox]), select, textarea, label.check')].filter(e => seen(e) && e.getBoundingClientRect().height < 43.5).map(e => `${what(e)} ${Math.round(e.getBoundingClientRect().height)}`);
    const out = [...root.querySelectorAll('*')].filter(e => seen(e) && !e.closest('svg') && (e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5)).map(e => `${e.tagName}.${e.className}`).slice(0, 4);
    const bad = []; if (document.documentElement.scrollWidth > innerWidth) bad.push(`page ${document.documentElement.scrollWidth}`); if (body && body.scrollWidth > body.clientWidth) bad.push(`sheet ${body.scrollWidth}/${body.clientWidth}`); if (out.length) bad.push('outside: ' + out.join(' ')); if (low.length) bad.push('low: ' + low.join(', '));
    return { bad: bad.join('; '), buttons: root.querySelectorAll('button').length };
  }, scope);
  const VIEWS = ['the card on the booking page', 'the editor on a new palette', 'the editor on a stored palette', 'the Scenes sheet', 'Copy from another booking', 'the stripboard page'], bad = VIEWS.map(() => []), seenButtons = VIEWS.map(() => 0);
  let rowBtn = null;
  const note = async (i, at, scope) => { const m = await fit(scope); if (m.bad) bad[i].push(`${at}: ${m.bad}`); seenButtons[i] = Math.max(seenButtons[i], m.buttons); };
  for (const text of ['large', 'xlarge']) for (const width of [320, 360]) {
    const at = `${text} ${width}`, last = text === 'xlarge' && width === 320;
    await page.setViewportSize({ width, height: 640 }); await page.evaluate(t => { document.documentElement.dataset.text = t; }, text); await sleep(250);
    await note(0, at, '#bk-palettes');
    if (last) { await page.evaluate(() => document.getElementById('bk-palettes').scrollIntoView({ block: 'start' })); await page.evaluate(() => scrollBy(0, -70)); await shot('palette-card-320-xlarge'); }
    // a look of five colours of one hue, one of them kept vivid: the longest rows
    await newPalette(); await chip('Sets of looks', 'Time of day').click(); await page.locator('.pal-look', { hasText: 'Overcast' }).click(); await tool('Keep vivid').click(); await sleep(100);
    await note(1, at);
    if (last) { await shot('palette-editor-new-top-320-xlarge'); await page.evaluate(() => { const b = document.querySelector('.sheet-body'), e = b.querySelector('.pal-rows'); b.scrollTop += e.getBoundingClientRect().top - b.getBoundingClientRect().top - 6; }); await shot('palette-editor-rows-320-xlarge'); }
    await shut();
    await openPalette('pC'); await note(2, at);
    if (last) { await page.evaluate(() => { document.querySelector('.sheet-body').scrollTop = 1e6; }); await shot('palette-editor-stored-bottom-320-xlarge'); }
    await shut();
    await openScenes('pC'); await note(3, at); if (last) await shot('palette-scenes-320-xlarge'); await shut();
    await page.locator(`${card} [data-fk="pal-copy"]`).click(); await page.waitForSelector('.sheet .pal-from'); await sleep(150); await note(4, at); if (last) await shot('palette-copy-from-320-xlarge'); await shut();
    await openBoard(page); await page.waitForSelector('.sb-page .sb-board'); await sleep(250); await note(5, at, '.sb-page');
    // whatever the font, a button with more words than its row holds wraps them: measured with a label no font fits on one line
    if (last) rowBtn = await page.evaluate(() => { const b = document.querySelector('.sb-page .sb-tools .btn'), was = b.textContent; b.textContent = '📄 Scenes from a script, with a label that is longer than the row'; const r = b.getBoundingClientRect(), m = { right: Math.round(r.right), page: document.documentElement.scrollWidth, inner: innerWidth, high: Math.round(r.height) }; b.textContent = was; return m; });
    if (last) { await page.evaluate(() => window.scrollTo(0, 0)); await shot('palette-board-320-xlarge'); await page.evaluate(() => document.getElementById('sb-shots').scrollIntoView({ block: 'start' })); await page.evaluate(() => scrollBy(0, -70)); await shot('palette-board-section-320-xlarge'); }
    await page.locator('.sb-page .page-head .back-btn').click(); await page.waitForSelector('.bk-detail'); await sleep(200);
  }
  ok('the stripboard page at 320 px in Extra large text: a button whose words are wider than its row wraps them, and the page is no wider than the screen', !!rowBtn && rowBtn.right <= rowBtn.inner && rowBtn.page <= rowBtn.inner && rowBtn.high > 60, JSON.stringify(rowBtn));
  for (const [i, view] of VIEWS.entries()) ok(`${view}: at 320 and 360 px in Large and Extra large text, nothing is wider than the screen and every button and field is at least 44 px high`, bad[i].length === 0 && seenButtons[i] > 2, bad[i].join(' | ') || `${seenButtons[i]} buttons`);
  await page.evaluate(() => { document.documentElement.dataset.text = 'normal'; }); await page.setViewportSize({ width: 360, height: 800 }); await sleep(200);
  // The chosen chip, in the dark theme and the light. It wears the theme's own button colours (--accent and --accent-ink,
  // as .btn.primary and .chip.on do), so it can read no better than the app's main button does in that theme.
  const contrast = () => page.evaluate(() => {
    const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number), lum = c => { const [r, g, b] = rgb(c).map(v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const behind = e => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x).backgroundColor, a = c.match(/[\d.]+/g); if (a.length < 4 || +a[3] > 0) return c; } return 'rgb(255, 255, 255)'; }; // (a ghost button has no background of its own: what is behind it counts)
    const ratio = e => { const x = lum(getComputedStyle(e).color), y = lum(behind(e)); return Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 10) / 10; }, pair = e => getComputedStyle(e).color + ' on ' + behind(e);
    const sheet = document.querySelector('.sheet'), chosen = sheet.querySelector('.pal-chip[aria-checked=true], .pal-several [aria-pressed=true]'), plain = sheet.querySelector('.pal-chip[aria-checked=false], .pal-several [aria-pressed=false]'), main = sheet.querySelector('.btn.primary');
    return { scheme: document.documentElement.dataset.scheme, chosen: ratio(chosen), plain: ratio(plain), main: ratio(main), apart: behind(chosen) !== behind(plain), house: pair(chosen) === pair(main), bold: +getComputedStyle(chosen).fontWeight >= 700 };
  });
  const themes = [];
  for (const scheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: scheme }); await sleep(200);
    await newPalette(); themes.push(await contrast()); if (scheme === 'light') await shot('palette-editor-360-light'); await shut();
    await openScenes('pA'); await group('LOADING BAY').click(); themes.push(await contrast()); if (scheme === 'light') await shot('palette-scenes-360-light'); await shut();
  }
  ok('in the dark theme and the light, a chosen chip and a pressed set button stand apart from the others, in bold and in the theme’s own button colours', themes.map(t => t.scheme).join() === 'dark,dark,light,light' && themes.every(t => t.apart && t.house && t.bold), J(themes));
  ok('…the others read at 4.5 to 1 or better in both, and the chosen one at 4.5 to 1 or better in the dark theme', themes.every(t => t.plain >= 4.5) && themes.slice(0, 2).every(t => t.chosen >= 4.5), J(themes.map(t => [t.scheme, t.plain, t.chosen])));
  ok('…and in the light theme the chosen one reads as well as the app’s main button there, 3 to 1 or better', themes.slice(2).every(t => t.chosen >= 3 && t.chosen === t.main), J(themes.slice(2).map(t => [t.chosen, t.main])));
  await page.emulateMedia({ colorScheme: 'dark' }); await sleep(200);
  // On a wide screen there is room beside the sheet to press. The editor stays, and so must its question: the press took
  // the focus out of the sheet, and the Escape after it would otherwise never reach the sheet to be asked about.
  await page.setViewportSize({ width: 1280, height: 800 }); await sleep(250);
  await openPalette('pA'); await tool('Lighter').click(); const lit = await rows();
  await page.mouse.click(20, 400); await sleep(150);
  const pressed = `${await page.locator('.sheet .pal-editor').count()} ${(await active()).inSheet}`;
  asked = dialogs.length; answer = false; await page.keyboard.press('Escape'); await sleep(250);
  ok('after a press beside the editor, Escape still asks before a changed palette is thrown away, and “no” keeps the sheet with the change in it', pressed === '1 true' && dialogs.length === asked + 1 && dialogs[asked] === 'Close without saving this palette?' && (await page.locator('.sheet .pal-editor').count()) === 1 && /^1 Blue-green Main/.test(lit[0]) && J(await rows()) === J(lit), `${pressed} / ${dialogs.slice(asked).join(' | ')} / ${J(lit)}`);
  // The right and the middle button of a mouse are no click, and take the focus out of the sheet just the same.
  const others = [];
  for (const button of ['right', 'middle']) { await page.mouse.click(20, 400, { button }); await sleep(150); asked = dialogs.length; await page.keyboard.press('Escape'); await sleep(250); others.push(`${button}: ${dialogs.length - asked} asked, ${await page.locator('.sheet .pal-editor').count()} open`); }
  ok('…and the same after a press beside it with the right or the middle button', J(others) === J(['right: 1 asked, 1 open', 'middle: 1 asked, 1 open']), J(others));
  // A drag that selects the name and is let go beside the sheet ends as a click on the dimmed page too: the box keeps the focus.
  let dragged = 'no editor';
  if (await page.locator('.sheet .pal-editor').count()) {
    await page.locator('#pal-name').scrollIntoViewIfNeeded(); const nb = await page.locator('#pal-name').boundingBox(), mid = nb.y + nb.height / 2;
    await page.mouse.move(nb.x + nb.width - 6, mid); await page.mouse.down(); await page.mouse.move(nb.x + 40, mid, { steps: 5 }); await page.mouse.move(20, mid, { steps: 8 }); await page.mouse.up(); await sleep(150);
    dragged = await page.evaluate(() => { const a = document.activeElement; return `${a.id || a.className} “${a.id === 'pal-name' ? a.value.slice(a.selectionStart, a.selectionEnd) : ''}”`; });
  }
  ok('…while a drag that selects the name and ends beside the sheet leaves the focus in the name box, with the name selected', dragged === 'pal-name “Harbour at night”', dragged);
  answer = true; if (await page.locator('.sheet').count()) await shut();
  await page.setViewportSize({ width: 360, height: 800 }); await sleep(200);

  // ---- on a phone: press and hold ----
  const tctx = await browser.newContext({ viewport: { width: 360, height: 800 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
  await tctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
  await tctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); localStorage.setItem('logi-bk-open', '["palettes"]'); });
  await tctx.addInitScript(acceptTerms());
  const tp = await tctx.newPage();
  tp.on('pageerror', e => errors.push(e.message)); tp.on('dialog', d => d.accept());
  await tp.goto(BASE); await tp.waitForSelector('#rolodex .drum-btn');
  const tid = await seed(tp, iso(3), iso(4));
  await tp.evaluate(([x, pals]) => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); b.look = { palettes: pals, scenes: { s4: 'pA' }, updatedAt: 1 }; b.updatedAt = Date.now(); })), [tid, [A, B]]);
  await tp.evaluate(() => window.logiGo('bookings')); await tp.waitForFunction(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), tid); await tp.waitForSelector('#bk-palettes .pal-card'); await sleep(300);
  await tp.locator('#bk-palettes [data-fk="pal-pA"]').tap(); const tapped = await tp.waitForSelector('.sheet .pal-editor', { timeout: 3000 }).then(() => true, () => false);
  await tp.locator('.sheet .icon-btn[aria-label=Close]').tap(); await sleep(300);
  await holdPress(tp, tp.locator('#bk-palettes [data-fk="pal-pA"]')); await tp.waitForSelector('.sheet[aria-label="Delete this palette?"]', { timeout: 3000 }).catch(() => {}); await sleep(200);
  const holdSheet = await tp.evaluate(() => { const sh = document.querySelector('.sheet'); return sh ? `${sh.getAttribute('aria-label')} / ${sh.querySelector('strong').textContent} / ${document.querySelectorAll('.pal-editor').length}` : 'no sheet'; });
  ok('on a phone a tap opens a palette, and pressing and holding it for three seconds asks whether to delete it', tapped && holdSheet === 'Delete this palette? / Harbour at night / 0', holdSheet);
  await tp.locator('.sheet .btn.danger').tap(); await sleep(400);
  const afterHold = await tp.evaluate(x => import('./js/store.js').then(s => { const l = s.byId('bookings', x).look; return `${l.palettes.map(p => p.name).join()} ${JSON.stringify(l.scenes)} ${document.querySelectorAll('.sheet').length} ${document.querySelectorAll('#bk-palettes .pal-item').length}`; }), tid);
  ok('…and Delete there removes it, leaving its scenes’ links to be ignored (in a team the palette can come back, its scenes with it)', afterHold === 'Golden hour {"s4":"pA"} 0 1' && (await tp.locator('#bk-palettes > summary .twirl-sub').innerText()) === '1 palette', afterHold);

  // ---- on a phone: the sheets under a finger ----
  const LONG = 'Sonnenuntergangsstimmungsfarbtonpaletten'; // one word of 40 letters, as a compound or the name of a LUT can be
  const TRI = { id: 'pT', name: 'Three corners', scheme: 'triadic', hue: 3, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 1, r: 0 }, { k: 2, r: 4 }], note: '', updatedAt: 1 }; // its second colour is on the very dark ring
  await tp.evaluate(([x, pals, long]) => import('./js/store.js').then(s => { const o = s.db.bookings.find(z => z.id !== x); s.update(D => { const b = D.bookings.find(z => z.id === x); b.look = { palettes: pals, scenes: { s4: 'pA' }, updatedAt: 1 }; b.updatedAt = Date.now(); const other = D.bookings.find(z => z.id === o.id); other.title = long; other.look = { palettes: [pals[0]], scenes: {}, updatedAt: 1 }; }); }), [tid, [A, { ...A, id: 'pL', name: LONG }, TRI], LONG]); await sleep(300);
  const tOpen = async (fk, what) => { await tp.locator(`#bk-palettes [data-fk="${fk}"]`).tap(); await tp.waitForSelector('.sheet ' + what); await sleep(200); };
  const tClose = async () => { if (await tp.locator('.sheet').count()) { await tp.evaluate(() => document.querySelector('.sheet .icon-btn[aria-label=Close]').click()); await sleep(300); } }; // whatever is open, closed without a tap that could miss
  const tRows = () => tp.locator('.pal-row').evaluateAll(l => l.map(r => r.querySelector('strong').textContent + (r.getAttribute('aria-pressed') === 'true' ? ' *' : '')).join(', '));
  // a long word in a name
  await tOpen('pal-pL', '.pal-editor');
  const cross = await tp.evaluate(() => { const c = document.querySelector('.sheet .icon-btn[aria-label=Close]').getBoundingClientRect(); return { left: Math.round(c.left), right: Math.round(c.right), screen: innerWidth, letters: document.querySelector('.sheet-head h2').textContent.length }; });
  const crossTaps = await tp.locator('.sheet .icon-btn[aria-label=Close]').tap({ timeout: 3000 }).then(() => sleep(300)).then(async () => (await tp.locator('.sheet').count()) === 0, () => false);
  ok('on a phone a palette named by one word of 40 letters leaves the editor’s ✕ on the screen, where a tap closes the sheet', cross.letters === 40 && cross.left >= 0 && cross.right <= cross.screen && crossTaps, J(cross));
  await tClose();
  await tp.evaluate(() => { document.documentElement.dataset.text = 'xlarge'; }); await sleep(250); // (at the usual size 40 letters of a title just fit a 360 px screen)
  await tOpen('pal-copy', '.pal-from');
  const fromWide = await tp.evaluate(() => { const b = document.querySelector('.sheet .sheet-body'); return { title: b.querySelector('.pal-from h4').textContent.split(' · ')[0].length, sideways: b.scrollWidth - b.clientWidth, page: document.documentElement.scrollWidth - innerWidth }; });
  ok('…and in Extra large text a booking whose title is such a word does not make Copy from another booking scroll sideways', fromWide.title === 40 && fromWide.sideways <= 0 && fromWide.page <= 0, J(fromWide));
  await tClose();
  await tp.evaluate(() => { document.documentElement.dataset.text = 'normal'; }); await sleep(250);
  // a tap on a dot: colour 2's, from its centre towards the middle of the wheel, where the next ring's cell lies under the dot
  await tOpen('pal-pT', '.pal-editor');
  const onDot = [];
  for (const inward of [0, 5, 8]) {
    await tp.locator('.pal-row').first().tap(); await sleep(150); // the main colour selected, so the dot of colour 2 is its smaller size each time
    await tp.locator('.pal-wheel').scrollIntoViewIfNeeded(); await sleep(150);
    const at = await tp.evaluate(inward => { const w = document.querySelector('.pal-wheel'), r = w.getBoundingClientRect(), k = r.width / 424, n = [...w.querySelectorAll('.pal-n')].find(t => t.textContent === '2'), x = r.left + (212 + +n.getAttribute('x')) * k, y = r.top + (212 + +n.getAttribute('y')) * k, mx = r.left + r.width / 2, my = r.top + r.height / 2, far = Math.hypot(mx - x, my - y); return [x + (mx - x) / far * inward, y + (my - y) / far * inward]; }, inward);
    await tp.touchscreen.tap(at[0], at[1]); await sleep(200);
    onDot.push(`${inward} px: ${await tp.evaluate(() => (document.getElementById('sr-live') || {}).textContent || '')} / ${await tRows()} / ${await tp.locator('.pal-cell[aria-pressed=true]').evaluateAll(l => l.map(c => c.dataset.h + ':' + c.dataset.r).join(' '))}`);
  }
  ok('on a phone a tap on a dot picks that dot’s colour wherever on the dot it lands, and moves nothing: a dot on the very dark ring, tapped at its centre and 5 and 8 px from it towards the middle of the wheel', J(onDot) === J([0, 5, 8].map(n => `${n} px: Colour 2 selected: very dark red-purple / Blue-green, Very dark red-purple *, Pale yellow-orange / 3:2 7:0 11:4`)), J(onDot));
  await tClose();
  // a tool tapped again in the same place: the rows above the tools grow and shrink, and the tool must stay under the finger
  await tp.setViewportSize({ width: 360, height: 740 }); await sleep(200);
  await tOpen('pal-new', '.pal-editor');
  const tapsOn = async (text, times) => { const b = tp.locator('.pal-tools button', { hasText: text }); await b.scrollIntoViewIfNeeded(); await sleep(200); const q = await b.boundingBox(), out = [];
    for (let i = 0; i < times; i++) { await tp.touchscreen.tap(q.x + q.width / 2, q.y + q.height / 2); await sleep(450); out.push(await tRows()); }
    return out; };
  const tints = await tapsOn('Tint or shade', 3), fewer = await tapsOn('Remove', 2);
  ok('on a phone three taps in one place on ＋ Tint or shade add three colours and reorder nothing', J(tints) === J(['Blue-green, Red-orange, Light blue-green *', 'Blue-green, Red-orange, Light blue-green, Pale blue-green *', 'Blue-green, Red-orange, Light blue-green, Pale blue-green, Dark blue-green *']), J(tints));
  ok('…and two taps in one place on ✕ Remove take two colours away', J(fewer) === J(['Blue-green, Red-orange, Light blue-green, Pale blue-green *', 'Blue-green, Red-orange, Light blue-green *']), J(fewer));
  await tClose();
  // the Scenes sheet: its ticks are written only by Save, so a tap beside it must not throw them away
  await tOpen('pal-sc-pA', '.pal-scenes');
  for (const n of ['1', '10']) await tp.locator('.pal-checks .check', { hasText: new RegExp(`^${n} · `) }).locator('input').tap();
  const headroom = await tp.evaluate(() => document.querySelector('.sheet').getBoundingClientRect().top);
  await tp.touchscreen.tap(180, headroom / 2); await sleep(300);
  const tTicked = await tp.evaluate(() => (document.querySelector('.sheet .pal-scenes') ? [...document.querySelectorAll('.pal-checks .check')].filter(x => x.querySelector('input').checked).map(x => x.querySelector('span').firstChild.textContent.split(' · ')[0]).join() : 'no sheet'));
  if (tTicked !== 'no sheet') { await tp.locator('.pal-scenes .btn.primary').tap(); await sleep(300); }
  const tLinks = await tp.evaluate(x => import('./js/store.js').then(s => JSON.stringify(Object.entries(s.byId('bookings', x).look.scenes).sort())), tid);
  ok('on a phone a tap beside the Scenes sheet leaves it open with its ticks, which Save then writes', headroom > 20 && tTicked === '4,1,10' && tLinks === J([['s1', 'pA'], ['s10', 'pA'], ['s4', 'pA']]) && (await tp.locator('.sheet').count()) === 0, `${Math.round(headroom)} px above the sheet / ${tTicked} / ${tLinks}`);
  await tClose();
  await tctx.close();

  // ---- 8. two devices ----
  const sync = await page.evaluate(x => import('./js/store.js').then(s => {
    const J = JSON.stringify, t = Date.now(), bk = d => d.bookings.find(b => b.id === x), plain = () => { const d = JSON.parse(s.serialize()); delete bk(d).look; return d; };
    const pal = (name, at) => ({ palettes: [{ id: 'sync1', name, scheme: 'triadic', hue: 8, sat: 'vivid', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }, { k: 2, r: 2 }], note: '', updatedAt: at }], scenes: { s4: 'sync1' }, updatedAt: at });
    const both = (a, b) => [bk(s.mergeDb(a, b)), bk(s.mergeDb(b, a))], tell = l => l.map(b => `${b.notes} / ${b.look ? b.look.palettes.map(p => p.name).join() + ' ' + J(b.look.scenes) : 'no look'}`), out = {};
    // the phone makes a palette; the laptop, not yet in step, changes the booking's notes later
    let phone = plain(), laptop = plain();
    bk(phone).look = pal('Made on the phone', t + 200); bk(phone).updatedAt = t + 200; bk(laptop).notes = 'Changed on the laptop'; bk(laptop).updatedAt = t + 300;
    let m = both(phone, laptop); out.later = tell(m); out.laterSame = J(m[0]) === J(m[1]);
    // …and what comes of it is neither copy: its time is past both (a device on 1.7.10 takes a booking by its newer
    // copy, whole, and must take this one), and merged again with either copy, either way round, it stays as it is
    out.past = m.map(b => b.updatedAt - (t + 300)); const whole = s.mergeDb(phone, laptop);
    out.settled = [s.mergeDb(whole, phone), s.mergeDb(phone, whole), s.mergeDb(whole, laptop), s.mergeDb(laptop, whole)].map(d => J(bk(d)) === J(m[0]));
    // the other order: the laptop changes the notes first, the phone makes the palette later
    phone = plain(); laptop = plain(); const notes = bk(phone).notes;
    bk(laptop).notes = 'Changed on the laptop'; bk(laptop).updatedAt = t + 200; bk(phone).look = pal('Made on the phone', t + 300); bk(phone).updatedAt = t + 300;
    m = both(phone, laptop); out.earlier = tell(m); out.earlierSame = J(m[0]) === J(m[1]); out.notes = notes; out.kept = m.map(b => b.updatedAt - (t + 300));
    // both have the palettes; the phone changes one, the laptop changes the notes later
    phone = plain(); laptop = plain();
    bk(phone).look = pal('Renamed on the phone', t + 200); bk(phone).updatedAt = t + 200; bk(laptop).look = pal('As it was', t - 5000); bk(laptop).notes = 'Changed on the laptop'; bk(laptop).updatedAt = t + 300;
    m = both(phone, laptop); out.newer = tell(m);
    // a booking without palettes on either device: the newer copy, whole, as before
    phone = plain(); laptop = plain(); bk(laptop).notes = 'Changed on the laptop'; bk(laptop).updatedAt = t + 300;
    m = both(phone, laptop); out.plain = m.map(b => J(b) === J(bk(laptop)) && !('look' in b));
    return out;
  }), id);
  ok('a palette made on the phone survives a later change to the booking on a laptop that did not have it, whichever side merges', J(sync.later) === J(Array(2).fill('Changed on the laptop / Made on the phone {"s4":"sync1"}')) && sync.laterSame, J(sync.later));
  ok('…the booking that comes of it is neither copy, so its time is past both: a device still on 1.7.10, which takes a booking by its newer copy whole, takes this one, palettes and all, instead of uploading its own at every sync', J(sync.past) === '[1,1]', J(sync.past));
  ok('…and merged again with either copy, whichever side merges, it stays as it is', J(sync.settled) === '[true,true,true,true]' && sync.laterSame, J(sync.settled));
  ok('…and in the other order too: the laptop’s change first, the palette later', J(sync.earlier) === J(Array(2).fill(`${sync.notes} / Made on the phone {"s4":"sync1"}`)) && sync.earlierSame, J(sync.earlier));
  ok('…where the newer copy is the one with the palettes, it is taken as it is, its time with it', J(sync.kept) === '[0,0]', J(sync.kept));
  ok('where both devices have palettes, the newer palettes go with the newer booking', J(sync.newer) === J(Array(2).fill('Changed on the laptop / Renamed on the phone {"s4":"sync1"}')), J(sync.newer));
  ok('a booking without palettes merges as before: its newer copy, whole, with no look added', J(sync.plain) === '[true,true]', J(sync.plain));
  const restored = await page.evaluate(x => import('./js/store.js').then(s => { const data = JSON.parse(s.serialize()), b = data.bookings.find(z => z.id === x), t = Date.now(); b.look.updatedAt = 5; s.replaceAll(data); const l = s.byId('bookings', x).look; return [l.updatedAt >= t, l.palettes.length, Object.keys(l.scenes).length].join(); }), id);
  ok('a restored backup brings the palettes back and counts them as changed now, as it does the stripboard', restored === 'true,3,7', restored);
  // A backup made before the booking had palettes (every backup of a Vdex from before them): the cloud, and the other
  // devices, still hold the palettes, and the next sync merges this device's copy with theirs.
  const old = await page.evaluate(x => import('./js/store.js').then(s => {
    const J = JSON.stringify, bk = d => d.bookings.find(b => b.id === x), cloud = JSON.parse(s.serialize()), backup = JSON.parse(s.serialize()), plain = cloud.bookings.find(b => b.id !== x && !('look' in b));
    delete bk(backup).look;
    s.replaceAll(backup);
    const here = JSON.parse(s.serialize()), l = bk(here).look, pals = d => { const k = bk(d).look; return k ? k.palettes.length + ' ' + J(k.scenes) : 'no look'; };
    return { had: bk(cloud).look.palettes.length, left: pals(here), past: !!l && l.updatedAt > bk(cloud).look.updatedAt, synced: [pals(s.mergeDb(here, cloud)), pals(s.mergeDb(cloud, here))], never: plain ? ['look' in here.bookings.find(b => b.id === plain.id), 'look' in s.mergeDb(here, cloud).bookings.find(b => b.id === plain.id)] : 'no such booking' };
  }), id);
  ok('a backup made before the booking had palettes takes them away when it is restored, and the next sync does not hand them back, whichever side merges', old.had === 3 && old.left === '0 {}' && old.past && J(old.synced) === J(['0 {}', '0 {}']), J(old));
  ok('…while a booking that never had palettes gets nothing put on it by the restore, nor by the sync after it', J(old.never) === '[false,false]', J(old.never));

  ok('no errors', !errors.length, errors.slice(0, 3).join(' | '));
  fs.rmSync(file, { force: true });
  await browser.close();
})().catch(e => { console.log('FAIL spec crashed — ' + e.message); process.exit(1); });
