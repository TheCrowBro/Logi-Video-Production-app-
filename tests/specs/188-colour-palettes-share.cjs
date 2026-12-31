// Colour palettes (Vdex 1.7.12), where they leave the device, and on the call sheet (spec 187 has them inside one):
//  1. the crew link: a tick for the palettes, there only when a scene on a shooting day has one, on to begin with, and
//     only beside a ticked Scenes; the link carries each palette's name, where it sits on the colour wheel and a key
//     that says which palette it is (made from its id, never the id), never its note, its id or a time; with the tick
//     off, or for a booking without palettes, the link is the one Vdex 1.7.10 made;
//  2. what a link may carry (cleanCrew in js/share-data.js): a link made by hand comes out capped and typed, and a
//     link without palettes is cleaned to what it was before there were any;
//  3. the crew page: a strip and the palette's name under a scene that has one, a Colour palettes section with each
//     colour's name and code, colours worked out by js/palette-core.js, nothing wider than a 320 px phone, the colours
//     kept on paper, and nothing a hostile link holds drawn as anything but text;
//  4. Add to my Vdex: the palettes come in on the receiver's own strips; a newer link changes the palettes it made,
//     keeps the notes written on them, removes the ones it dropped and leaves the receiver's own alone; a palette is
//     found again by its key, whatever was done to its name, its colours and its scenes, and stays the palette it was
//     (its id, its note, the receiver's own scenes that have it), and a new palette never takes the place of another;
//     one stored before there were keys is found by its name, else by its colours, else by the scenes it was on, and
//     then keeps the key; a link without palettes leaves them all alone, and reads on Vdex 1.7.10 as it always did;
//  5. the call sheet: a Colours box, there only when a scene of the sheet has a palette, off to begin with; a sheet
//     sent without it stays Sent when a palette changes, or a scene is given one (also in the scene's own form); with
//     it, each scene has its strip on screen, on paper, in the saved web page and by name in the text and the PDF,
//     and a palette changed afterwards marks the sheet as changed, by a mark of the palettes' own: the mark of the
//     booking stays the one a Vdex from before the palettes works out; without js/palette-core.js the sheet names
//     the palettes instead;
//  6. the privacy policy says what a crew link carries of a palette, under the date it had;
//  7. in a team: the shape of a booking's palettes that a team takes, and what it refuses (js/org/shape.js).
// Screenshots when SHOTS is set.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { chromium } = require('playwright');
const { acceptTerms, moreTool, openCallSheet, openTwirl, openBoard } = require('../helpers.cjs');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const J = JSON.stringify;
const sorted = o => J(Object.keys(o || {}).sort().map(k => [k, o[k]])); // an object, whatever order its keys are stored in
const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

// The sender's board: scenes 1 and 2 with a banner between them on day one, 3 and 5 on day two, and scene 4 not on a day yet.
const LIST = [{ id: 'sc1', type: 'scene', scene: '1', ie: 'EXT', set: 'QUAY', tod: 'DAWN', dn: 'D', desc: 'The boats come in', cast: ['ANA', 'TOM'], eighths: 12, notes: 'SECRET STRIP NOTE' }, { id: 'bn1', type: 'banner', text: 'Company move' },
  { id: 'sc2', type: 'scene', scene: '2', ie: 'INT', set: 'TAPROOM', tod: '', dn: 'N', desc: 'Last orders', cast: ['ANA'], eighths: 5, notes: '' }, { id: 'day-1', type: 'break' },
  { id: 'sc3', type: 'scene', scene: '3', ie: 'EXT', set: 'BREAKWATER', tod: 'NIGHT', dn: 'N', desc: 'The storm', cast: [], eighths: 8, notes: '' }, { id: 'sc5', type: 'scene', scene: '5', ie: 'INT', set: 'OFFICE', tod: 'DAY', dn: 'D', desc: 'Invoices', cast: [], eighths: 2, notes: '' }, { id: 'day-2', type: 'break' },
  { id: 'sc4', type: 'scene', scene: '4', ie: 'INT', set: 'LOFT', tod: 'DAY', dn: 'D', desc: 'Not on a day yet', cast: [], eighths: 3, notes: '' }];
// Its palettes, in the booking's order: three are on scenes that have a day (2, 1 and 3), one only on the scene that has
// none, one on no scene at all. Each has a note, and one came from somebody else's link (linked).
const GOLDEN = { id: 'pal-golden-id', name: 'Golden hour', scheme: 'analogous', hue: 11, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 2, r: 2 }, { k: 1, r: 3, v: true }, { k: 2, r: 0 }], note: 'SECRET PALETTE NOTE: the exteriors', updatedAt: 5 };
const LOFT = { id: 'pal-loft-id', name: 'Only in the loft', scheme: 'mono', hue: 4, sat: 'faded', cols: [{ k: 0, r: 3 }, { k: 0, r: 1 }], note: 'SECRET PALETTE NOTE: the loft', updatedAt: 5 };
const HARBOUR = { id: 'pal-harbour-id', name: 'Harbour at night', scheme: 'complementary', hue: 3, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }], note: 'SECRET PALETTE NOTE: wardrobe and the grade', linked: true, updatedAt: 5 };
const NOWHERE = { id: 'pal-nowhere-id', name: 'On no scene', scheme: 'triadic', hue: 8, sat: 'vivid', cols: [{ k: 0, r: 2 }, { k: 2, r: 2 }, { k: 1, r: 2 }], note: '', updatedAt: 5 };
const NEON = { id: 'pal-neon-id', name: 'Neon night', wheel: 'screen', scheme: 'triadic', hue: 8, sat: 'vivid', cols: [{ k: 0, r: 2 }, { k: 2, r: 2 }, { k: 1, r: 3 }], note: 'SECRET PALETTE NOTE: the storm', updatedAt: 5 };
const LOOK = { palettes: [GOLDEN, LOFT, HARBOUR, NOWHERE, NEON], scenes: { sc1: HARBOUR.id, sc2: GOLDEN.id, sc3: NEON.id, sc4: LOFT.id, sc5: 'no such palette', gone: NOWHERE.id, constructor: NOWHERE.id }, updatedAt: 9 };
// What the link holds of them: the three that scenes with a day have, in the booking's order, each with its key last.
// A key is worked out from the palette's id (linkKey in js/palette-core.js) and kept by whoever adds the link, so
// these three never change: the key of 'pal-golden-id' is this one for good.
const SENT = '[{"name":"Golden hour","scheme":"analogous","hue":11,"sat":"natural","cols":[{"k":0,"r":2},{"k":2,"r":2},{"k":1,"r":3,"v":true},{"k":2,"r":0}],"key":"1fll5yu1ysj3st"},{"name":"Harbour at night","scheme":"complementary","hue":3,"sat":"natural","cols":[{"k":0,"r":2},{"k":1,"r":2}],"key":"1w3pw060f9sr8o"},{"name":"Neon night","wheel":"screen","scheme":"triadic","hue":8,"sat":"vivid","cols":[{"k":0,"r":2},{"k":2,"r":2},{"k":1,"r":3}],"key":"1214a5o1wso0aw"}]';
// A link as Vdex 1.7.10 made it and read it: the parts of a shoot, and what a scene is made of.
const SNAP_KEYS = 'v,kind,made,ref,title,type,date,endDate,start,end,producer,by,call,location,schedule,client,crew,contacts,onSet,scenes,shots,kit,deliverables,notes';
const CLEAN_KEYS = 'kind,v,newer,made,ref,title,type,date,endDate,start,end,producer,client,by,call,location,schedule,crew,contacts,onSet,scenes,cut,shots,kit,deliverables,notes';
const SCENE_KEYS = 'scene,ie,set,tod,desc,cast,pages,kind';
const EVERYTHING = { client: true, crew: true, contacts: true, scenes: true, shots: true, kit: true, deliverables: true, rules: true, notes: true }; // every part ticked, as a caller of 1.7.10 named them: nothing about colours
const MARKUP = '<img src=x onerror="window.__x=1"><script>window.__x=1</script>';
// Every style a palette puts on the crew page: one background, of colour codes and shares and nothing else.
const WORKED_OUT = /^background:(linear-gradient\(90deg(, #[0-9a-f]{6} \d+%? \d+%)+\)|#[0-9a-f]{6})$/;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); }); p.on('dialog', d => d.accept()); return p; };
  // A browser of its own, which has agreed to the terms and seen the tour.
  const open = async ({ width = 420, height = 900 } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true });
    await ctx.route('https://api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"daily":{"time":[]}}' }));
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    return { ctx, page: watch(await ctx.newPage()) };
  };
  const shot = async (page, name, full = false) => { if (SHOTS) { await sleep(300); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); } };
  const db = page => page.evaluate(() => import('./js/store.js').then(s => JSON.parse(s.serialize())));
  const sheetText = page => page.locator('.sheet').last().innerText();

  /* ============================== the sender ============================== */
  const A = await open();
  await A.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  // js/palette-core.js works the colours out, and only what shows colours may ask for it: every request for it is counted
  const coreAsked = []; A.page.on('request', r => { if (/\/js\/palette-core\.js(\?|$)/.test(r.url())) coreAsked.push(r.url()); });
  let hold = null, unreachable = false; // while set, that file is kept waiting; or cannot be fetched at all
  await A.page.route(/\/js\/palette-core\.js(\?|$)/, async r => { if (unreachable) return r.abort(); if (hold) await hold; r.continue().catch(() => {}); });
  await A.page.goto(BASE); await A.page.waitForSelector('#rolodex .drum-btn');
  const seed = await A.page.evaluate(([list, d1, d2]) => import('./js/store.js').then(s => {
    s.loadSample();
    const b = s.db.bookings.find(x => /Harbour/.test(x.title)) || s.db.bookings[0];
    s.update(d => {
      d.profile = { ...d.profile, name: 'Pat Producer', business: 'Quay Films', phone: '+44 20 7946 0100', email: 'pat@quayfilms.example', updatedAt: Date.now() };
      Object.assign(d.bookings.find(y => y.id === b.id), { title: 'Harbour Brewing brand film', date: d1, endDate: d2, start: '07:30', end: '17:00', notes: 'SECRET BOOKING NOTE', shots: [{ id: 's1', text: 'Wide of the harbour at dawn', done: false }], board: { list, cast: ['ANA', 'TOM'], updatedAt: Date.now() }, updatedAt: Date.now() });
      delete d.bookings.find(y => y.id === b.id).look;
    });
    return { id: b.id };
  }), [LIST, iso(3), iso(4)]);
  const toBooking = async page => { await page.evaluate(() => window.logiGo('bookings')); await page.waitForFunction(x => import('./js/pages/bookings.js').then(m => m.openBooking(x)), seed.id); await page.waitForSelector('.bk-detail'); await sleep(300); };
  // The look written as a sync or a backup file would have left it (null: none at all).
  const setLook = l => A.page.evaluate(([x, l]) => import('./js/store.js').then(s => s.update(D => { const b = D.bookings.find(z => z.id === x); if (l) b.look = l; else delete b.look; b.updatedAt = Date.now(); })), [seed.id, l || null]);
  const lookA = () => A.page.evaluate(x => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.byId('bookings', x).look || null))), seed.id);
  const crewLink = inc => A.page.evaluate(([id, inc]) => Promise.all([import('./js/store.js'), import('./js/crew-link.js')]).then(([s, m]) => m.crewLink(s.byId('bookings', id), inc)), [seed.id, inc]);
  const unpack = link => A.page.evaluate(u => import('./js/link-pack.js').then(m => m.unpack(new URL(u).hash)), link);
  const pack = o => A.page.evaluate(x => import('./js/link-pack.js').then(m => m.pack(x)), o);

  // ---- 1. the crew link ----
  await toBooking(A.page);
  const shareSheet = async () => { await moreTool(A.page, 'Share with crew', '.bk-detail'); await A.page.waitForFunction(() => (document.querySelector('.sheet textarea.share-link') || {}).value?.includes('crew.html#'), null, { timeout: 8000 }); };
  const ticks = () => A.page.evaluate(() => [...document.querySelectorAll('.sheet .crew-parts label.check')].map(l => ({ text: l.textContent, on: l.querySelector('input').checked, shown: l.getBoundingClientRect().height > 0 })));
  const linkNow = () => A.page.locator('.sheet textarea.share-link').inputValue();
  // a tick, then the link made anew (every link carries the moment it was made, so a new one is never the old one)
  const tick = async (label, on) => { const was = await linkNow(), box = A.page.locator('.sheet .crew-parts label.check', { hasText: label }).locator('input'); await (on ? box.check() : box.uncheck()); await A.page.waitForFunction(prev => { const v = document.querySelector('.sheet textarea.share-link').value; return v.includes('crew.html#') && v !== prev; }, was, { timeout: 8000 }); };
  const shut = async page => { await page.keyboard.press('Escape'); await sleep(200); };
  const TICK = 'Colour palettes of the scenes: names and colours (no notes)';

  await shareSheet();
  let t = await ticks();
  ok('with no palettes on the booking, Share with crew has no tick for them', t.length === 9 && !t.some(x => /palette/i.test(x.text)) && t.some(x => /^Scenes from the stripboard/.test(x.text)), t.map(x => x.text).join(' | '));
  await shut(A.page);
  await setLook({ palettes: [LOFT, NOWHERE], scenes: { sc4: LOFT.id }, updatedAt: 9 }); await sleep(200);
  await shareSheet(); t = await ticks();
  ok('…nor when its only palettes are on a scene that has no shooting day yet, or on no scene', t.length === 9 && !t.some(x => /palette/i.test(x.text)), t.map(x => x.text).join(' | '));
  await shut(A.page);
  await setLook(LOOK); await sleep(200);
  await shareSheet(); t = await ticks();
  const at = t.findIndex(x => x.text === TICK);
  ok('once a scene on a shooting day has a palette, the tick is there, straight after Scenes', t.length === 10 && at > 0 && /^Scenes from the stripboard/.test(t[at - 1].text), t.map(x => x.text).join(' | '));
  ok('…ticked to begin with, and shown', at > 0 && t[at].on && t[at].shown && t[at - 1].on, J(t[at]));
  const sheetFits = await A.page.evaluate(() => { const s = document.querySelector('.sheet').getBoundingClientRect(); return { page: document.documentElement.scrollWidth <= innerWidth, sheet: s.left >= 0 && s.right <= innerWidth, rows: [...document.querySelectorAll('.sheet .crew-parts label.check')].filter(l => l.getBoundingClientRect().height > 0).every(l => l.getBoundingClientRect().height >= 44) }; });
  ok('…a row as tall as the others, in a sheet no wider than the screen', sheetFits.page && sheetFits.sheet && sheetFits.rows, J(sheetFits));
  await shot(A.page, 'share-crew-sheet-420');
  const link1 = await linkNow(), snap1 = await unpack(link1);
  ok('the link then carries the palettes of the scenes that have a day, in the booking’s order: each one’s name, its wheel when it is the screen’s, its scheme, where it sits, its strength, its colours and its key', J(snap1.palettes) === SENT, J(snap1.palettes));
  const items1 = snap1.scenes.flatMap(d => d.items);
  ok('…and each scene names its palette by its place in that list, as its last field; a scene without one, and a banner, name none', items1.map(x => (x.banner != null ? 'banner' : x.scene) + ':' + ('pal' in x ? x.pal : '-')).join() === '1:1,banner:-,2:0,3:2,5:-' && Object.keys(items1[0]).join() === SCENE_KEYS + ',pal' && Object.keys(items1[4]).join() === SCENE_KEYS && J(items1[1]) === '{"banner":"Company move"}', J(items1.map(x => Object.keys(x).join())));
  const palKeys = new Set(); (function walk(o) { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (!Array.isArray(o)) palKeys.add(k); walk(v); } })(snap1.palettes);
  ok('a palette in a link has a name, a wheel, a scheme, a hue, a strength, colours and a key, and nothing else: no note, no id, no “linked”, no time', [...palKeys].sort().join() === 'cols,hue,k,key,name,r,sat,scheme,v,wheel' && !/SECRET|pal-\w+-id|updatedAt|linked|"note"/.test(J(snap1)), [...palKeys].join());
  const keys1 = (snap1.palettes || []).map(p => p.key), SENDER_IDS = [GOLDEN, LOFT, HARBOUR, NOWHERE, NEON].map(p => p.id);
  ok('…the key is 14 characters of 0-9 and a-z, made from the palette’s id and never the id itself: no id of the sender’s is anywhere in the link', keys1.length === 3 && keys1.every(k => /^[0-9a-z]{14}$/.test(k) && !SENDER_IDS.includes(k)) && SENDER_IDS.every(id => !J(snap1).includes(id)), J(keys1));
  ok('…and each palette has a key of its own', keys1.length === 3 && keys1.every(k => typeof k === 'string' && k) && new Set(keys1).size === 3, J(keys1));
  ok('the palettes of a scene with no day, and of no scene, stay at home', !/loft|On no scene/i.test(J(snap1)) && snap1.scenes.length === 2);
  ok('the rest of the link is what it was: the same parts in the same order, with the palettes after the scenes', Object.keys(snap1).join() === SNAP_KEYS.replace(',contacts,onSet', '').replace(',scenes,', ',scenes,palettes,'), Object.keys(snap1).join());
  // the palettes go with the scenes
  await tick('Scenes from the stripboard', false);
  t = await ticks(); const noScenes = await unpack(await linkNow());
  ok('unticking Scenes takes the palettes’ tick away, and the link then carries neither', t.length === 10 && !t[at].shown && !('scenes' in noScenes) && !('palettes' in noScenes) && !/Harbour at night|Golden hour/.test(J(noScenes)), J({ shown: t[at].shown, keys: Object.keys(noScenes).join() }));
  await tick('Scenes from the stripboard', true);
  t = await ticks();
  ok('…and ticking Scenes brings it back, still ticked', t[at].shown && t[at].on && J((await unpack(await linkNow())).palettes) === SENT, J(t[at]));
  await tick(TICK, false);
  const unticked = await unpack(await linkNow()), remembered = await A.page.evaluate(() => JSON.parse(localStorage.getItem('logi-crew-share')));
  // The same booking with its look taken away is the booking 1.7.10 knew: the links below are compared with its link.
  const plain = await A.page.evaluate(([id, every, saved, loft, damaged]) => Promise.all([import('./js/store.js'), import('./js/crew-link.js')]).then(([s, m]) => {
    const J = JSON.stringify, snap = inc => J({ ...m.crewSnapshot(s.byId('bookings', id), inc), made: 0 });
    const look = s.byId('bookings', id).look, put = l => s.update(D => { const b = D.bookings.find(z => z.id === id); if (l === null) delete b.look; else b.look = l; });
    const on = snap({ ...every, colours: true }), off = snap({ ...every, colours: false }), unnamed = snap(every), ui = snap(saved);
    put(null);
    const bare = snap({ ...every, colours: true }), out = { on: on !== bare && /"palettes":\[/.test(on), off: off === bare, unnamed: unnamed === bare, bareUnnamed: snap(every) === bare, bareUi: snap({ ...saved, colours: true }), ui, keys: Object.keys(JSON.parse(bare)).join(), item: Object.keys(JSON.parse(bare).scenes[0].items[0]).join(), secret: /palette|"pal"/i.test(bare) };
    put(loft); out.loft = snap({ ...every, colours: true }) === bare;
    out.damaged = damaged.map(l => { put(l); try { return snap({ ...every, colours: true }) === bare; } catch (e) { return String(e && e.message); } });
    put(look);
    return out;
  }), [seed.id, EVERYTHING, remembered, { palettes: [LOFT, NOWHERE], scenes: { sc4: LOFT.id }, updatedAt: 9 }, [5, 'junk', [], { palettes: [null], scenes: null }, { palettes: 'x', scenes: [] }, { palettes: [{ id: 'p', name: 'Kept' }], scenes: { sc1: 'nothing', nowhere: 'p' } }, { palettes: [{ name: 'No id' }, { id: 7 }], scenes: { sc1: 7 } }]]);
  ok('with the tick off, the link is exactly the one the same booking made before it had palettes', J({ ...unticked, made: 0 }) === plain.bareUi && plain.ui === plain.bareUi && !('palettes' in unticked) && unticked.scenes.flatMap(d => d.items).every(x => !('pal' in x)), Object.keys(unticked).join());
  ok('…and the choice is remembered for the next link', remembered.colours === false && remembered.scenes === true, J(remembered));
  ok('with every part ticked: the tick on puts the palettes in, the tick off gives exactly the link without them', plain.on && plain.off, J([plain.on, plain.off]));
  ok('a caller that names its parts as 1.7.10 did, with no word about colours, gets no palettes', plain.unnamed && plain.bareUnnamed, J([plain.unnamed, plain.bareUnnamed]));
  ok('a booking without palettes makes the link it made in 1.7.10: the same parts in the same order, a scene made of the same fields, no word of a palette', plain.keys === SNAP_KEYS && plain.item === SCENE_KEYS && !plain.secret, plain.keys + ' / ' + plain.item);
  ok('…and so does one whose only palettes are on a scene without a day, with the tick on', plain.loft === true);
  ok(`…and one whose look is damaged (a look of 5, palettes: [null], a link to nothing…): each of ${plain.damaged.length} still makes that link`, plain.damaged.every(x => x === true), J(plain.damaged));
  await tick(TICK, true); await shut(A.page);
  // The key goes with the palette, not with what it looks like. In a later link Harbour at night, renamed, recoloured
  // and moved to another scene, has the key it had; a duplicate of Golden hour (its name and its colours under an id of
  // its own, as Save as a copy makes one) has another. And the key is always made from the id here: Golden hour is
  // now stored as a palette that came from someone else's link, with the key that link had for it, and goes on with it.
  const DUPLICATE = { ...GOLDEN, id: 'pal-twin-id' }, CAME = 'cameinkey00001';
  await setLook({ palettes: [{ ...GOLDEN, linked: true, key: CAME }, LOFT, { ...HARBOUR, name: 'Renamed', scheme: 'mono', hue: 7, sat: 'faded', cols: [{ k: 0, r: 1 }, { k: 0, r: 4 }] }, NOWHERE, NEON, DUPLICATE], scenes: { sc2: GOLDEN.id, sc3: HARBOUR.id, sc5: DUPLICATE.id }, updatedAt: 9 });
  const snapLater = await unpack(await crewLink({ ...EVERYTHING, colours: true })), keyIn = (snap, name, n = 0) => ((snap.palettes || []).filter(p => p.name === name)[n] || {}).key;
  await setLook(LOOK); await sleep(200);
  ok('a palette has the same key in a later link, though it was renamed, recoloured and moved to another scene meanwhile', !!keyIn(snap1, 'Harbour at night') && keyIn(snapLater, 'Renamed') === keyIn(snap1, 'Harbour at night'), J((snapLater.palettes || []).map(p => [p.name, p.key])));
  ok('…and a duplicate of a palette, with its very name and colours, has another key; still no id is in the link', (snapLater.palettes || []).length === 3 && /^[0-9a-z]{14}$/.test(keyIn(snapLater, 'Golden hour', 1) || '') && keyIn(snapLater, 'Golden hour', 1) !== keyIn(snapLater, 'Golden hour') && !/pal-\w+-id/.test(J(snapLater)), J((snapLater.palettes || []).map(p => [p.name, p.key])));
  ok('…and a palette that came here from someone else’s link goes on with the key it came with, so a third person who added this booking still finds it after this booking’s record of it was remade; not its mark, and never its id', keyIn(snapLater, 'Golden hour') === CAME && !/pal-\w+-id/.test(J(snapLater)) && !/linked/.test(J(snapLater.palettes || null)), J((snapLater.palettes || []).map(p => [p.name, p.key])));
  // linkKey itself (js/palette-core.js). What it gives for an id is stored format: the palettes a link made keep
  // their keys.
  const made = await A.page.evaluate(() => import('./js/palette-core.js').then(m => {
    if (typeof m.linkKey !== 'function') return null;
    const key = id => m.linkKey(id), base = 'k3j9x0ab1z2q', long = 'x'.repeat(128), other = (s, i) => s.slice(0, i) + 'y' + s.slice(i + 1), ids = Array.from({ length: 2000 }, (_, i) => 'p' + i);
    return { pins: ['pal-golden-id', 'a', long].map(key), none: ['', null, undefined, 7, 0, true, {}, [], ['a']].map(key), again: key(base) === key(base) && key(long) === key('x'.repeat(128)),
      near: [base, other(base, 0), other(base, 6), other(base, 11), base + '0', base.slice(1), base.slice(0, -1), [...base].reverse().join(''), long, other(long, 0), other(long, 64), other(long, 127)].map(key),
      cased: key('ab12cd34ef56') !== key('AB12CD34EF56'), wide: key('a') !== key('š') && key('pal-a') !== key('pal-š') && key('ŝ') !== key('š'),
      many: new Set(ids.map(key)).size, shaped: ids.every(id => /^[0-9a-z]{14}$/.test(key(id))) };
  }));
  ok('linkKey gives the same key for the same id every time, these keys for these ids, and none for what is no id (an empty text, a number, a list)', !!made && J(made.pins) === J(['1fll5yu1ysj3st', '10ae7sx0m87353', '0xvqwqs1ixqqlo']) && made.again && made.none.every(k => k === ''), J(made && [made.pins, made.none]));
  ok('…every character of an id counts: one that differs in its first, a middle or its last character, in its length or in the order of its characters has another key, in an id of 12 characters and in one of 128; and 2,000 ids have 2,000 keys, each 14 characters of 0-9 and a-z', !!made && made.near.length === 12 && new Set(made.near).size === 12 && made.near.every(k => /^[0-9a-z]{14}$/.test(k)) && made.many === 2000 && made.shaped, J(made && [made.near, made.many]));
  ok('…and so does its case, and the whole of a character past the first 256 (“a” and “š” have other keys)', !!made && made.cased && made.wide, J(made && [made.cased, made.wide]));

  // ---- 2. what a link may carry ----
  const cleaned = await A.page.evaluate(([MARKUP]) => import('./js/share-data.js').then(sd => {
    const J = JSON.stringify, r = {};
    const base = (over = {}) => ({ v: 1, kind: 'crew', ref: 'REF-H', made: 5, title: 'By hand', date: '2027-01-05', call: {}, location: {}, ...over });
    const good = (name, more = {}) => ({ name, scheme: 'split', hue: 11, sat: 'natural', cols: [{ k: 2, r: 1 }, { k: 1, r: 1 }, { k: 0, r: 2 }], ...more });
    const sc = (scene, pal) => ({ scene, ie: 'INT', set: 'SET ' + scene, tod: 'DAY', desc: '', cast: [], pages: '1', kind: 'sb-int-day', ...(pal === undefined ? {} : { pal }) });
    const clean = o => sd.cleanShared(JSON.parse(J(o))), pals = c => c.palettes || [], places = c => c.scenes.flatMap(d => d.items).map(x => ('pal' in x ? x.pal : '-')).join();
    // 500 palettes, and scenes that name the first, the sixtieth, the sixty-first, the last and one that was never there
    let c = clean(base({ palettes: Array.from({ length: 500 }, (_, i) => good('P' + i)), scenes: [{ n: 1, items: [sc('1', 0), sc('2', 59), sc('3', 60), sc('4', 499), sc('5', 999)] }] }));
    r.many = [pals(c).length, pals(c)[59].name, places(c)];
    // fifty colours in one palette
    c = clean(base({ palettes: [good('Fifty', { scheme: 'mono', cols: Array.from({ length: 50 }, (_, i) => ({ k: 0, r: i % 5 })) })] }));
    r.fifty = J(pals(c)[0].cols);
    // a place that is no place
    const bad = [999, 'x', '0', 1.5, -1, null, true, false, {}, [0], '__proto__', 'constructor', 1e99, 2];
    c = clean(base({ palettes: [good('A'), good('B')], scenes: [{ n: 1, items: [...bad.map((p, i) => sc('b' + i, p)), sc('ok0', 0), sc('ok1', 1), { banner: 'Move', pal: 0 }] }] }));
    r.places = places(c); r.banner = J(c.scenes[0].items.find(x => x.banner != null));
    // a palette whose every field is hostile, and fields no palette in a link has
    c = clean(base({ palettes: [{ name: 'N'.repeat(10000), wheel: '<img src=x onerror=alert(1)>', scheme: { toString: 5 }, hue: 'x', sat: ['vivid'], cols: [{ k: '1', r: 1 }, { k: 0, r: -1 }, { k: 0.5, r: 1 }, { k: 0, r: 2, v: 'true' }, { k: 0, r: 3, v: 1 }, { k: 0, r: 4, v: true }, null, 7, 'x', [0, 1], { k: 100, r: 0 }, { k: 0, r: 100 }], note: 'SECRET', id: 'x', linked: true, updatedAt: 5, style: 'color:red', hex: '#ff0000' },
      { name: MARKUP + '\nsecond line\u0000', wheel: 'screen', scheme: '<script>alert(1)</script>'.repeat(40), hue: 11, sat: 'red;background:url(//evil.example/x)'.repeat(9), cols: 'not a list' }, { name: 7, wheel: ['screen'], hue: 12.5 }, { hue: -3 }, { hue: 99 }, { hue: 100 }] }));
    r.hostile = J(pals(c)[0]).replace('N'.repeat(80), 'N×80'); r.second = J(pals(c)[1]); r.hues = pals(c).map(p => p.hue).join();
    r.typed = pals(c).every(p => Object.keys(p).join() === 'name,wheel,scheme,hue,sat,cols' && typeof p.name === 'string' && p.name.length <= 80 && (p.wheel === '' || p.wheel === 'screen') && typeof p.scheme === 'string' && p.scheme.length <= 20 && typeof p.sat === 'string' && p.sat.length <= 20 && Number.isInteger(p.hue) && p.hue >= 0 && p.hue < 100 && Array.isArray(p.cols) && p.cols.length <= 6
      && p.cols.every(x => Number.isInteger(x.k) && Number.isInteger(x.r) && x.k >= 0 && x.r >= 0 && x.k < 100 && x.r < 100 && Object.keys(x).every(k => k === 'k' || k === 'r' || (k === 'v' && x.v === true))));
    // things in the list that are no palette, and palettes that are no list
    c = clean(base({ palettes: [null, 'x', good('A'), [], good('B'), 5], scenes: [{ n: 1, items: [sc('1', 0), sc('2', 1), sc('3', 2), sc('4', 3), sc('5', 4), sc('6', 5)] }] }));
    r.junk = [pals(c).map(p => p.name).join(), places(c)];
    r.noList = [{}, 'x', 7, null, true, { 0: good('A') }, []].map(v => { const k = clean(base({ palettes: v, scenes: [{ n: 1, items: [sc('1', 0)] }] })); return 'palettes' in k || 'pal' in k.scenes[0].items[0]; }).join();
    // a palette's key: 6 to 24 characters of 0-9 and a-z, or none at all
    const KEYS = ['abc123', '0123456789abcdefghijklmn', '1fll5yu1ysj3st', 'abc12', '0123456789abcdefghijklmno', 'ABCDEF1234', 'abc 123', 'abc-123', 'ábc1234', 'abcdef\n', ' abcdef', '', 7, 1234567, null, true, ['abcdef'], { toString: 5 }, '<img src=x>'];
    c = clean(base({ palettes: KEYS.map((key, i) => good('K' + i, { key })) }));
    r.keyed = pals(c).map(p => ('key' in p ? p.key : '-')).join('|'); r.keyLast = [0, 3].map(i => Object.keys(pals(c)[i]).join()).join(' / ');
    // a link without palettes, as 1.7.10 read it
    c = clean(base({ scenes: [{ n: 1, items: [sc('1'), { banner: 'Move' }] }], shots: [{ text: 'Wide', done: true }] }));
    r.keys = Object.keys(c).join(); r.item = Object.keys(c.scenes[0].items[0]).join();
    r.with = Object.keys(clean(base({ palettes: [good('A')], scenes: [{ n: 1, items: [sc('1', 0)] }] }))).join();
    return r;
  }), [MARKUP]);
  ok('a link with 500 palettes keeps the first 60, and a scene keeps its palette only when it names one of those', cleaned.many[0] === 60 && cleaned.many[1] === 'P59' && cleaned.many[2] === '0,59,-,-,-', J(cleaned.many));
  ok('a palette of fifty colours keeps the first six', cleaned.fifty === '[{"k":0,"r":0},{"k":0,"r":1},{"k":0,"r":2},{"k":0,"r":3},{"k":0,"r":4},{"k":0,"r":0}]', cleaned.fifty);
  ok('a scene’s palette that is no place in the list (999, “x”, “0”, 1.5, -1, null, true, an object, “constructor”…) is dropped, and a banner never has one', cleaned.places === '-,-,-,-,-,-,-,-,-,-,-,-,-,-,0,1,-' && cleaned.banner === '{"banner":"Move"}', cleaned.places + ' ' + cleaned.banner);
  ok('a hostile palette comes out as six typed fields: a name cut to 80 characters, a wheel that is “screen” or nothing, a scheme and a strength that are short text or nothing, a hue that is a whole number, colours that are whole numbers with “vivid” only when true; no note, id, style or colour code', cleaned.hostile === '{"name":"N×80","wheel":"","scheme":"","hue":0,"sat":"","cols":[{"k":0,"r":2},{"k":0,"r":3},{"k":0,"r":4,"v":true}]}', cleaned.hostile);
  ok('…markup in a name stays the text it is, on one line; long words are cut to 20 characters; colours that are no list are none', cleaned.second === J({ name: (MARKUP + ' second line').slice(0, 80), wheel: 'screen', scheme: '<script>alert(1)</sc', hue: 11, sat: 'red;background:url(/', cols: [] }), cleaned.second);
  ok('…a hue is a whole number from 0 to 99, and 0 when it is anything else', cleaned.hues === '0,11,0,0,99,0' && cleaned.typed, cleaned.hues);
  ok('a palette’s key comes through only when it is 6 to 24 characters of 0-9 and a-z, as the palette’s last field', cleaned.keyed.split('|').slice(0, 3).join('|') === 'abc123|0123456789abcdefghijklmn|1fll5yu1ysj3st' && cleaned.keyLast === 'name,wheel,scheme,hue,sat,cols,key / name,wheel,scheme,hue,sat,cols', cleaned.keyed + ' ' + cleaned.keyLast);
  ok('…anything else is dropped, and the palette is then one without a key: five characters, 25, capitals, a space, a hyphen, an accent, a line end, an empty text, a number, a list, an object, markup', cleaned.keyed.split('|').length === 19 && cleaned.keyed.split('|').slice(3).every(k => k === '-'), cleaned.keyed);
  ok('what is no palette is left out of the list, and the scenes’ places follow', cleaned.junk[0] === 'A,B' && cleaned.junk[1] === '-,-,0,-,1,-', J(cleaned.junk));
  ok('palettes that are no list, or an empty one, give a link without palettes', cleaned.noList === 'false,false,false,false,false,false,false', cleaned.noList);
  ok('a link without palettes is cleaned to what it was in 1.7.10: the same fields in the same order, no list of palettes, a scene made of the same fields', cleaned.keys === CLEAN_KEYS && cleaned.item === SCENE_KEYS, cleaned.keys + ' / ' + cleaned.item);
  ok('…and one with palettes has them after the scenes, and nothing else new', cleaned.with === CLEAN_KEYS.replace(',cut,', ',cut,palettes,'), cleaned.with);

  // ---- 3. the crew page ----
  const C = await open({ width: 320, height: 720 }); // a small phone that never used Vdex
  const outside = []; C.ctx.on('request', q => { if (!q.url().startsWith(BASE) && !/^(data|blob):/.test(q.url())) outside.push(q.url()); });
  await C.page.goto(link1); await C.page.waitForSelector('.paper h1');
  // What the page shows of the palettes, beside what js/palette-core.js makes of the link's palettes there.
  const crewPage = () => C.page.evaluate(() => Promise.all([import('./js/palette-core.js'), import('./js/share-data.js')]).then(async ([core, sd]) => {
    const snap = await sd.readShared(location.hash), want = (snap.palettes || []).map(x => { const p = core.fromLink(x); return p && { name: p.name, about: core.summary(p), bar: 'background:' + core.gradient(p), cols: core.coloursOf(p).map(c => [c.name, c.hex.toUpperCase(), 'background:' + c.hex]) }; });
    const rgb = e => getComputedStyle(e).backgroundColor, box = e => e.getBoundingClientRect();
    return { want,
      heads: [...document.querySelectorAll('.paper h2')].map(x => x.textContent),
      rows: [...document.querySelectorAll('.paper table.scenes tr')].map(tr => { const l = tr.querySelector('.pal-line'), s = l && l.querySelector('.pal-strip'); return { sc: tr.classList.contains('banner') ? 'banner' : tr.cells[0].textContent, line: l ? l.textContent : '', seen: l ? [...l.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('') : '', said: l && l.querySelector('.sr') ? Math.round(box(l.querySelector('.sr')).width * box(l.querySelector('.sr')).height) : -1, strip: s ? s.getAttribute('style') : '', hidden: s ? s.getAttribute('aria-hidden') : '', size: s ? [Math.round(box(s).width), Math.round(box(s).height)] : [], image: s ? getComputedStyle(s).backgroundImage : '', last: !l || l === l.parentElement.lastElementChild }; }),
      pals: [...document.querySelectorAll('.paper .pal')].map(p => ({ name: p.querySelector('.pal-head b').textContent, about: p.querySelector('.pal-about').textContent, bar: p.querySelector('.pal-head .pal-strip').getAttribute('style'), cols: [...p.querySelectorAll('.pal-cols li')].map(li => { const chip = li.querySelector('.pal-chip'), code = li.querySelector('.pal-code'); return [li.textContent.replace(code.textContent, ''), code.textContent, chip.getAttribute('style'), rgb(chip), Math.round(box(chip).width)]; }) })),
      styles: [...document.querySelectorAll('#doc [style]')].map(e => e.getAttribute('style')).filter(s => s !== 'width:5.5em;white-space:nowrap'), // (a schedule line's time has a style of the page's own)
      wide: document.documentElement.scrollWidth - innerWidth, out: [...document.querySelectorAll('#doc *')].filter(e => box(e).width > 0 && (box(e).right > innerWidth + 0.5 || box(e).left < -0.5)).map(e => e.className || e.tagName).slice(0, 5), text: document.querySelector('.paper').innerText };
  }));
  let cp = await crewPage();
  ok('on the crew page a scene that has a palette shows it under its text: one small strip of its colours, then its name', cp.rows.map(r => r.sc + ':' + r.seen).join(' | ') === '1:Harbour at night | banner: | 2:Golden hour | 3:Neon night | 5:' && cp.rows.filter(r => r.strip).every(r => r.size[0] > 30 && r.size[1] > 6 && /^linear-gradient/.test(r.image) && r.last), J(cp.rows.map(r => [r.sc, r.seen, r.size])));
  ok('…the strip is a picture for the eye (hidden from a screen reader), and the name is said as “Colour palette: …”, in words that take no room on the page', cp.rows.filter(r => r.strip).every(r => r.hidden === 'true' && r.said >= 0 && r.said <= 1) && cp.rows[0].line === 'Colour palette: Harbour at night', cp.rows[0].line + ' ' + cp.rows[0].said);
  ok('a Colour palettes section follows Scenes, before the Shot list', cp.heads.indexOf('Colour palettes') === cp.heads.indexOf('Scenes') + 1 && cp.heads.indexOf('Shot list') === cp.heads.indexOf('Colour palettes') + 1, cp.heads.join(' > '));
  ok('…with each palette’s name, its scheme and strength, and its wheel when it is the screen’s', cp.pals.map(p => p.name + ': ' + p.about).join(' | ') === 'Golden hour: Analogous · natural | Harbour at night: Complementary · natural | Neon night: Triadic · vivid · screen wheel', cp.pals.map(p => p.name + ': ' + p.about).join(' | '));
  ok('…and each colour’s name beside its code in capitals', J(cp.pals[1].cols.map(c => c.slice(0, 2))) === '[["Blue-green","#21A097"],["Red-orange","#D26139"]]' && cp.pals[0].cols.length === 4 && J(cp.pals[2].cols.map(c => c.slice(0, 2)).slice(0, 2)) === '[["Magenta","#FF00FF"],["Cyan","#00FFFF"]]' && cp.pals.every(p => p.cols.every(c => /^#[0-9A-F]{6}$/.test(c[1]) && c[0].length > 2)), J(cp.pals.map(p => p.cols.map(c => c.slice(0, 2)))));
  ok('every colour on the page is the one js/palette-core.js works out from the link: each swatch, each palette’s strip, each scene’s strip', cp.want.length === 3 && cp.pals.every((p, i) => p.bar === cp.want[i].bar && J(p.cols.map(c => c.slice(0, 3))) === J(cp.want[i].cols)) && J(cp.rows.filter(r => r.strip).map(r => r.strip)) === J([1, 0, 2].map(i => cp.want[i].bar)), J(cp.pals.map(p => p.bar)));
  ok('…painted as that colour: Harbour at night is blue-green beside red-orange', J(cp.pals[1].cols.map(c => c[3])) === '["rgb(33, 160, 151)","rgb(210, 97, 57)"]' && cp.pals[1].bar === 'background:linear-gradient(90deg, #21a097 0 70%, #d26139 70% 100%)' && cp.pals.every(p => p.cols.every(c => c[4] >= 24)), J(cp.pals[1].cols.map(c => c[3])) + ' ' + cp.pals[1].bar);
  ok('no style on the page holds anything but worked-out colour codes', cp.styles.length === 15 && cp.styles.every(s => WORKED_OUT.test(s)), cp.styles.filter(s => !WORKED_OUT.test(s)).slice(0, 3).join(' | ') || String(cp.styles.length));
  ok('nothing is wider than a 320-pixel phone, and nothing scrolls sideways', cp.wide <= 0 && cp.out.length === 0, J({ wide: cp.wide, out: cp.out }));
  ok('no note, no id and nothing private is on the page', !/SECRET|pal-\w+-id|loft|On no scene/i.test(cp.text) && !/SECRET/.test(await C.page.content()));
  await shot(C.page, 'crew-page-320', true);
  // on paper: a browser prints no backgrounds unless a page asks for them, and here the colours are the content
  await C.page.emulateMedia({ media: 'print' });
  const paper = await C.page.evaluate(() => { const adj = e => getComputedStyle(e).getPropertyValue('print-color-adjust'), seen = e => { const b = e.getBoundingClientRect(), st = getComputedStyle(e); return b.width > 0 && b.height > 0 && st.display !== 'none' && st.visibility !== 'hidden'; };
    const chips = [...document.querySelectorAll('.paper .pal-chip')], strips = [...document.querySelectorAll('.paper .pal-strip')];
    return { chips: chips.length, strips: strips.length, exact: [...chips, ...strips].every(e => adj(e) === 'exact' && seen(e)), colours: chips.slice(4, 6).map(e => getComputedStyle(e).backgroundColor), images: strips.every(e => /^linear-gradient/.test(getComputedStyle(e).backgroundImage)), border: chips.every(e => parseFloat(getComputedStyle(e).borderTopWidth) > 0) && strips.every(e => parseFloat(getComputedStyle(e).borderTopWidth) > 0), plain: adj(document.querySelector('.paper h1')), whole: [...document.querySelectorAll('.paper .pal')].every(e => getComputedStyle(e).breakInside === 'avoid'), bar: getComputedStyle(document.getElementById('bar')).display }; });
  ok('printed, every swatch and strip keeps its colour (the page asks the printer for exactly that) and its hairline', paper.chips === 9 && paper.strips === 6 && paper.exact && paper.images && paper.border && J(paper.colours) === '["rgb(33, 160, 151)","rgb(210, 97, 57)"]' && paper.plain === 'economy', J(paper));
  ok('…and a palette is not split over two sheets', paper.whole && paper.bar === 'none', J([paper.whole, paper.bar]));
  // …and in the file a browser makes of it with background graphics off: the two colours of Harbour at night are painted
  const inks = await C.page.pdf({ printBackground: false }).then(pdf => { const s = pdf.toString('latin1'), out = []; for (const m of s.matchAll(/stream\r?\n/g)) { const from = m.index + m[0].length, to = s.indexOf('endstream', from); try { out.push(zlib.inflateSync(pdf.subarray(from, to)).toString('latin1')); } catch (e) { /* not a packed stream */ } } return out.join('\n'); }, e => 'no file: ' + e.message);
  const fills = [...inks.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) rg\b/g)].map(x => x.slice(1, 4).map(Number)), painted = (...c) => fills.some(f => c.every((v, i) => Math.abs(f[i] - v / 255) < 0.002));
  ok('…also in the PDF a browser makes with “background graphics” off', painted(33, 160, 151) && painted(210, 97, 57) && !painted(1, 2, 3), `${fills.length} fills` + (fills.length ? '' : ': ' + inks.slice(0, 80)));
  await C.page.emulateMedia({ media: 'screen' });
  // a link without palettes: the page as it was
  await C.page.goto(await crewLink({ ...EVERYTHING, colours: false })); await C.page.waitForSelector('.paper h1'); await sleep(200);
  cp = await crewPage();
  ok('a link without palettes draws the page as before: the scenes, no strip, no Colour palettes section', cp.rows.length === 5 && cp.rows.every(r => !r.line) && cp.pals.length === 0 && !cp.heads.includes('Colour palettes') && cp.heads.includes('Scenes') && cp.styles.length === 0, cp.heads.join(' > '));
  // a link made by hand
  const good = (name, more = {}) => ({ name, scheme: 'split', hue: 11, sat: 'natural', cols: [{ k: 2, r: 1 }, { k: 1, r: 1 }, { k: 0, r: 2 }], ...more });
  const sc = (scene, pal) => ({ scene, ie: 'INT', set: 'SET ' + scene, tod: 'DAY', desc: '', cast: [], pages: '1', kind: 'sb-int-day', ...(pal === undefined ? {} : { pal }) });
  const hostile = { v: 1, kind: 'crew', ref: 'REF-HOSTILE', made: Date.now(), title: 'A link made by hand', date: '2027-01-05', call: {}, location: {},
    palettes: [{ name: MARKUP, wheel: '<img src=x onerror="window.__x=1">', scheme: 'complementary', hue: 3, sat: '"><script>window.__x=1</script>', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }], note: 'SECRET NOTE IN A LINK', id: 'evil-id', style: 'background:url(https://evil.example/a.png)', hex: 'red;background:url(https://evil.example/b.png)', colours: ['url(https://evil.example/c.png)'] },
      good('A scheme of a later Vdex', { scheme: 'hexadic' }), good('W'.repeat(10000), { scheme: 'complementary', cols: Array.from({ length: 50 }, (_, i) => ({ k: i % 2, r: i % 5 })) }), good('No colours', { cols: [] }), ...Array.from({ length: 200 }, (_, i) => good('Extra ' + i))],
    scenes: [{ n: 1, items: [sc('1', 0), sc('2', 1), sc('3', 2), sc('4', 999), sc('5', 'x'), sc('6', 4), sc('7', 150)] }] };
  outside.length = 0;
  await C.page.goto(BASE + 'crew.html#' + await pack(hostile)); await C.page.waitForSelector('.paper h1'); await sleep(400);
  cp = await crewPage();
  const drawn = await C.page.evaluate(() => ({ ran: window.__x, made: document.querySelectorAll('#doc img, #doc script, #doc iframe, #doc object, #doc link, #doc a[href*="evil"]').length, secret: /SECRET|evil\.example|evil-id/.test(document.documentElement.innerHTML) }));
  ok('a palette whose name is markup shows it as the text it is: no script runs, no picture or other element is made of it, nothing is fetched from elsewhere', drawn.ran === undefined && drawn.made === 0 && outside.length === 0 && cp.pals[0].name === MARKUP.slice(0, 80) && cp.rows[0].seen === MARKUP.slice(0, 80), J(drawn) + ' ' + outside.join());
  ok('…its wheel and strength, which were markup too, are read as the painter’s wheel and natural, and its colours are worked out', cp.pals[0].about === 'Complementary · natural' && J(cp.pals[0].cols.map(c => c.slice(0, 2))) === '[["Blue-green","#21A097"],["Red-orange","#D26139"]]', cp.pals[0].about);
  ok('…no style holds anything from the link: every one is a background of worked-out colour codes', cp.styles.length > 100 && cp.styles.every(s => WORKED_OUT.test(s)), cp.styles.filter(s => !WORKED_OUT.test(s)).slice(0, 3).join(' | '));
  ok('…a note, an id and addresses written into the link are nowhere on the page', !drawn.secret);
  ok('a palette of a scheme this version does not know, or with no colours, is left out, and the scenes that name it show none; the others keep their places', cp.pals.length === 58 && !cp.pals.some(p => /later Vdex|No colours/.test(p.name)) && cp.rows.map(r => r.sc + ':' + r.seen.slice(0, 7)).join(' | ') === `1:${MARKUP.slice(0, 7)} | 2: | 3:WWWWWWW | 4: | 5: | 6:Extra 0 | 7:`, cp.rows.map(r => r.sc + ':' + r.seen.slice(0, 7)).join(' | '));
  ok('…at most 60 palettes are read, a name is at most 80 characters, a palette at most six colours', Math.max(...cp.pals.map(p => p.name.length)) === 80 && Math.max(...cp.pals.map(p => p.cols.length)) === 6 && cp.pals[cp.pals.length - 1].name === 'Extra 55', cp.pals[cp.pals.length - 1].name);
  ok('…and the page still fits a 320-pixel phone, a name of 80 letters without a space wrapped inside it', cp.wide <= 0 && cp.out.length === 0, J({ wide: cp.wide, out: cp.out }));
  await shot(C.page, 'crew-page-hostile-320');
  await C.ctx.close();

  /* ============================== the receiver ============================== */
  // ---- 4. Add to my Vdex ----
  const B = await open({ width: 360, height: 740 }); // a workmate's phone, which has never held any of this
  // The crew page, then its "Add to my Vdex" button, then the app's preview sheet.
  const viaPage = async link => { await B.page.goto(link); await B.page.waitForSelector('a.btn.primary'); await Promise.all([B.page.waitForURL(/index\.html/), B.page.locator('a.btn.primary', { hasText: 'Add to my Vdex' }).click()]); await B.page.waitForSelector('.sheet .add-preview', { timeout: 15000 }); };
  const row = name => B.page.evaluate(n => { const li = [...document.querySelectorAll('.sheet .add-list li')].find(x => x.querySelector('b').textContent === n); return li ? li.querySelector('span').textContent : ''; }, name);
  const mine = async () => { const d = await db(B.page), b = d.bookings[0], L = b.look || null, strip = Object.fromEntries(b.board.list.filter(x => x.type === 'scene').map(x => [x.scene, x.id])), pal = id => ((L ? L.palettes : []).find(p => p.id === id) || {}).name;
    return { d, b, L, strip, by: n => (L ? L.palettes : []).find(p => p.name === n && p.linked === true), given: Object.fromEntries(Object.entries(strip).filter(([, id]) => L && id in L.scenes).map(([n, id]) => [n, pal(L.scenes[id])])) }; };
  await viaPage(link1);
  let pv = await sheetText(B.page);
  ok('the preview of a link with palettes counts them where it counts the scenes, and names them', (await row('Colour palettes')) === '3 colour palettes for its scenes (Golden hour, Harbour at night, Neon night)' && /4 scenes and 1 banner on its stripboard, over 2 shooting days/.test(await row('Scenes')) && /Add this booking\?/.test(pv), await row('Colour palettes'));
  ok('…and says nothing about replacing palettes: there is nothing here to replace', (await B.page.locator('.sheet .add-pals').count()) === 0 && (await db(B.page)).bookings.length === 0);
  const pvFits = await B.page.evaluate(() => { const s = document.querySelector('.sheet').getBoundingClientRect(); return { page: document.documentElement.scrollWidth <= innerWidth, sheet: s.left >= 0 && s.right <= innerWidth, rows: [...document.querySelectorAll('.sheet .add-list li')].every(li => li.getBoundingClientRect().right <= innerWidth) }; });
  ok('…in a sheet that still fits a 360-pixel phone', pvFits.page && pvFits.sheet && pvFits.rows, J(pvFits));
  await shot(B.page, 'add-preview-palettes-360');
  await B.page.locator('.sheet button:has-text("Add to my Bookings")').click();
  await B.page.waitForSelector('.bk-detail', { timeout: 8000 }); await sleep(400);
  let m = await mine();
  const first = m, recipe = p => J([p.wheel, p.scheme, p.hue, p.sat, p.cols]);
  ok('Add gives the new booking the link’s palettes, each with its recipe', !!m.L && m.L.palettes.map(p => p.name).join('|') === 'Golden hour|Harbour at night|Neon night' && recipe(m.L.palettes[0]) === recipe({ ...GOLDEN, wheel: 'paint' }) && recipe(m.L.palettes[1]) === recipe({ ...HARBOUR, wheel: 'paint' }) && recipe(m.L.palettes[2]) === recipe(NEON), J(m.L && m.L.palettes.map(recipe)));
  ok('…each marked as the link’s, with an id of its own, the key the link has for it, no note, a time, and no field besides', !!m.L && m.L.palettes.every(p => p.linked === true && p.note === '' && typeof p.id === 'string' && p.id.length > 3 && !/^pal-/.test(p.id) && p.updatedAt > 1e12 && Object.keys(p).sort().join() === 'cols,hue,id,key,linked,name,note,sat,scheme,updatedAt,wheel') && new Set(m.L.palettes.map(p => p.id)).size === 3, J(m.L && m.L.palettes.map(p => Object.keys(p).sort().join())));
  ok('…the key is the link’s, never the receiver’s id for the palette nor made from it', !!m.L && J(m.L.palettes.map(p => p.key)) === J(keys1) && keys1.length === 3 && m.L.palettes.every(p => typeof p.key === 'string' && p.key !== p.id && !p.key.includes(p.id)), J(m.L && m.L.palettes.map(p => p.key)));
  ok('…and each scene its palette, under the id of the receiver’s OWN strip: scene 1 Harbour at night, 2 Golden hour, 3 Neon night, 5 none', !!m.L && J(m.given) === '{"1":"Harbour at night","2":"Golden hour","3":"Neon night"}' && Object.keys(m.L.scenes).length === 3 && Object.keys(m.L.scenes).every(k => Object.values(m.strip).includes(k) && !/^sc\d$/.test(k)) && Object.values(m.L.scenes).every(v => m.L.palettes.some(p => p.id === v)), J(m.L && m.L.scenes));
  ok('…the look stamped with the booking’s time, so a sync between the receiver’s devices carries it', !!m.L && m.L.updatedAt === m.b.updatedAt && m.L.updatedAt > 1e12, J(m.L && [m.L.updatedAt, m.b.updatedAt]));
  ok('…and nothing private with it: no note of the sender’s, none of the sender’s ids, no palette of a scene without a day', !/SECRET|pal-\w+-id|loft|On no scene/i.test(J(m.d)) && m.b.board.list.filter(x => x.type === 'scene').length === 4);
  ok('the booking’s page counts them in its Colour palettes fold', (await B.page.locator('#bk-palettes > summary .twirl-sub').innerText()) === '3 palettes · 3 scenes', await B.page.locator('#bk-palettes > summary .twirl-sub').innerText());
  // The receiver's own work: a note on a palette the link made (in the editor, as anyone would), a palette of their own
  // under the very name of one of the link's, and a scene of their own that has it.
  await openTwirl(B.page, 'bk-palettes'); await B.page.waitForSelector('#bk-palettes .pal-card', { timeout: 8000 });
  const cardB = await B.page.evaluate(() => ({ items: document.querySelectorAll('#bk-palettes .pal-item').length, wide: document.documentElement.scrollWidth - innerWidth, script: document.querySelectorAll('#bk-palettes .pal-script > *').length }));
  ok('…and shows them there, with the colour script of the four scenes', cardB.items === 3 && cardB.script === 4 && cardB.wide <= 0, J(cardB));
  await B.page.evaluate(() => document.getElementById('bk-palettes').scrollIntoView({ block: 'start' })); await shot(B.page, 'receiver-palettes-360');
  await B.page.locator(`#bk-palettes [data-fk="pal-${m.by('Harbour at night').id}"]`).click(); await B.page.waitForSelector('.sheet .pal-editor');
  await B.page.locator('#pal-note').fill('MY NOTE: grade towards teal'); await B.page.locator('.pal-editor .actions .btn.primary').click(); await B.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(200);
  m = await mine();
  ok('a note the receiver writes on a palette from the link is kept on it, and it stays the link’s palette', m.by('Harbour at night') && m.by('Harbour at night').note === 'MY NOTE: grade towards teal' && m.by('Harbour at night').id === first.by('Harbour at night').id && m.L.palettes.length === 3, J(m.L.palettes.map(p => [p.name, p.linked, p.note])));
  ok('…with its key: the editor writes the note and leaves the key as it was', /^[0-9a-z]{14}$/.test((m.by('Harbour at night') || {}).key || '') && m.by('Harbour at night').key === first.by('Harbour at night').key, J(m.L.palettes.map(p => [p.name, p.key])));
  const OWN = { id: 'mine-pal', name: 'Harbour at night', scheme: 'mono', hue: 4, sat: 'faded', cols: [{ k: 0, r: 3 }, { k: 0, r: 1 }], note: 'my own note', updatedAt: 7 };
  await B.page.evaluate(own => import('./js/store.js').then(s => s.update(d => { const x = d.bookings[0]; x.look.palettes.push(own); x.board.list.splice(1, 0, { id: 'mine-strip', type: 'scene', scene: '9', ie: 'INT', set: 'MY OWN SET', tod: 'DAY', dn: 'D', desc: 'A pick-up of my own', cast: [], eighths: 1, notes: '' }); x.look.scenes['mine-strip'] = own.id; x.look.updatedAt = x.board.updatedAt = x.updatedAt = Date.now(); })), OWN);
  const before = await mine();
  // The sender changes the look: another strength and other rings for Harbour at night, Golden hour off its scene, and a new palette on scene 5.
  const STORM = { id: 'pal-storm-id', name: 'Storm', scheme: 'mono', hue: 5, sat: 'muted', cols: [{ k: 0, r: 1 }, { k: 0, r: 3 }, { k: 0, r: 0 }], note: 'SECRET PALETTE NOTE: the storm', updatedAt: 5 };
  const HARBOUR2 = { ...HARBOUR, sat: 'muted', cols: [{ k: 0, r: 1 }, { k: 1, r: 3, v: true }, { k: 0, r: 4 }] };
  await setLook({ palettes: [GOLDEN, LOFT, HARBOUR2, NOWHERE, NEON, STORM], scenes: { sc1: HARBOUR.id, sc3: NEON.id, sc4: LOFT.id, sc5: STORM.id }, updatedAt: 10 });
  const link2 = await crewLink({ ...EVERYTHING, colours: true }), link3 = await crewLink({ ...EVERYTHING, colours: false });
  await sleep(5); // (a later moment than the receiver's last change, whatever the speed of the machine)
  await viaPage(link2);
  pv = await sheetText(B.page);
  const said = (await B.page.locator('.sheet .add-pals').count()) ? await B.page.locator('.sheet .add-pals').innerText() : '';
  ok('the same shoot again offers an update, counts the palettes the link now has', /Update this booking\?/.test(pv) && (await row('Colour palettes')) === '3 colour palettes for its scenes (Harbour at night, Neon night, Storm)', await row('Colour palettes'));
  ok('…and says what happens to palettes: the link’s come in, one from before keeps the note written on it, one the link dropped is removed, the receiver’s own stay', /^Colour palettes: the link’s palettes come in/.test(said) && /keeps the note you wrote on it/.test(said) && /one the link no longer has is removed/.test(said) && /Palettes you made yourself stay/.test(said), said);
  ok('…and that one from before takes the link’s name as well as its colours', /A palette that came from the link before takes the link’s name and colours and keeps the note you wrote on it;/.test(said), said);
  ok('…and that one the link dropped stays when a scene of the receiver’s own has it', /one the link no longer has is removed, unless one of your own scenes has it\. Palettes you made yourself stay, and so do the ones you gave to your own scenes\.$/.test(said), said);
  const pv2Fits = await B.page.evaluate(() => ({ page: document.documentElement.scrollWidth <= innerWidth, para: document.querySelector('.sheet .add-pals').getBoundingClientRect().right <= innerWidth }));
  ok('…still inside a 360-pixel phone', pv2Fits.page && pv2Fits.para, J(pv2Fits));
  await shot(B.page, 'add-preview-update-360');
  await B.page.locator('.sheet button:has-text("Update the booking")').click();
  await B.page.waitForSelector('.bk-detail'); await sleep(400);
  m = await mine();
  const h1 = before.by('Harbour at night'), h2 = m.by('Harbour at night');
  ok('the update replaces the recipe of a palette the link made before, and keeps its id and the note the receiver wrote on it', (await db(B.page)).bookings.length === 1 && !!h2 && h2.id === h1.id && h2.note === 'MY NOTE: grade towards teal' && recipe(h2) === recipe({ ...HARBOUR2, wheel: 'paint' }) && recipe(h2) !== recipe(h1) && h2.updatedAt > h1.updatedAt, J(h2));
  ok('…leaves a palette the link did not change exactly as it was, with its time', J(m.by('Neon night')) === J(before.by('Neon night')), J(m.by('Neon night')));
  ok('…removes a palette of the link’s that the link dropped, and takes it off its scene', !m.L.palettes.some(p => p.name === 'Golden hour') && !(m.strip['2'] in m.L.scenes) && before.strip['2'] === m.strip['2'], m.L.palettes.map(p => p.name).join('|'));
  ok('…brings a new palette in as the link’s, on the scene the link gives it', !!m.by('Storm') && m.by('Storm').note === '' && recipe(m.by('Storm')) === recipe({ ...STORM, wheel: 'paint' }) && m.given['5'] === 'Storm' && m.L.scenes[m.strip['5']] === m.by('Storm').id, J(m.by('Storm')));
  ok('…and leaves the receiver’s own palette alone, though it has the name of one of the link’s, and its scene with it', J(m.L.palettes.find(p => p.id === 'mine-pal')) === J(OWN) && m.L.scenes['mine-strip'] === 'mine-pal' && m.strip['9'] === 'mine-strip' && m.L.palettes.filter(p => p.name === 'Harbour at night').length === 2, J(m.L.palettes.map(p => [p.id === 'mine-pal' ? 'own' : 'link', p.name])));
  ok('the scenes then have: 1 the link’s Harbour at night, 3 Neon night, 5 Storm, the receiver’s own scene its own palette, 2 none', sorted(m.L.scenes) === sorted({ [m.strip['1']]: h2.id, [m.strip['3']]: m.by('Neon night').id, [m.strip['5']]: m.by('Storm').id, 'mine-strip': 'mine-pal' }) && ['1', '3', '5'].every(n => m.strip[n] === first.strip[n]), J(m.given));
  ok('…the link’s palettes first, the receiver’s own after them, and the look stamped anew', m.L.palettes.map(p => (p.linked ? 'link:' : 'own:') + p.name).join('|') === 'link:Harbour at night|link:Neon night|link:Storm|own:Harbour at night' && m.L.updatedAt > before.L.updatedAt && m.L.updatedAt === m.b.updatedAt, m.L.palettes.map(p => (p.linked ? 'link:' : 'own:') + p.name).join('|'));
  ok('…and still no note of the sender’s', !/SECRET|pal-\w+-id/.test(J(m.d)));
  // a link without palettes: the sender unticked them, or has a Vdex from before there were any
  const kept = J(m.L);
  await viaPage(link3);
  pv = await sheetText(B.page);
  ok('a link without palettes says nothing about them in its preview', /Update this booking\?/.test(pv) && (await row('Colour palettes')) === '' && (await B.page.locator('.sheet .add-pals').count()) === 0 && /4 scenes and 1 banner/.test(await row('Scenes')), await row('Colour palettes'));
  await B.page.locator('.sheet button:has-text("Update the booking")').click();
  await B.page.waitForSelector('.bk-detail'); await sleep(400);
  m = await mine();
  ok('…and its update leaves the receiver’s look completely alone: every palette, every scene’s palette and its time', J(m.L) === kept && m.b.shared.updated > 0, J(m.L).slice(0, 120));
  // A copy the receiver saves of a palette that came from the link is the receiver's own: the next link, which no
  // longer has that palette, removes the link's and leaves the copy, with the note written on it.
  const storm = m.by('Storm');
  await openTwirl(B.page, 'bk-palettes'); await B.page.waitForSelector('#bk-palettes .pal-card', { timeout: 8000 });
  await B.page.locator(`#bk-palettes [data-fk="pal-${storm.id}"]`).click(); await B.page.waitForSelector('.sheet .pal-editor');
  await B.page.locator('#pal-note').fill('MY COPY: for the pick-ups'); await B.page.locator('.pal-editor .actions .btn', { hasText: 'Save as a copy' }).click(); await B.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(200);
  m = await mine();
  const copies = m.L.palettes.filter(p => p.note === 'MY COPY: for the pick-ups'), copy = copies[0] || {};
  ok('Save as a copy of a palette that came from a link makes a palette of the receiver’s own: not marked as the link’s, with the note typed and the same colours, and the link’s is left as it was', copies.length === 1 && !('linked' in copy) && copy.id !== storm.id && recipe(copy) === recipe(storm) && J(m.by('Storm')) === J(storm) && m.L.palettes.length === 5, J(m.L.palettes.map(p => [p.name, p.linked, p.note])));
  ok('…the copy has no key either: the key stays with the link’s palette, which a newer link finds by it', copies.length === 1 && !('key' in copy) && /^[0-9a-z]{14}$/.test(storm.key || '') && (m.by('Storm') || {}).key === storm.key, J([copy.key, storm.key]));
  await setLook({ palettes: [GOLDEN, LOFT, HARBOUR2, NOWHERE, NEON, STORM], scenes: { sc1: HARBOUR.id, sc3: NEON.id, sc4: LOFT.id }, updatedAt: 11 }); // the sender takes Storm off its scene
  const link4 = await crewLink({ ...EVERYTHING, colours: true });
  await sleep(5);
  await viaPage(link4);
  await B.page.locator('.sheet button:has-text("Update the booking")').click();
  await B.page.waitForSelector('.bk-detail'); await sleep(400);
  m = await mine();
  ok('…and a newer link that no longer has that palette removes the link’s and leaves the copy, with its note', !m.by('Storm') && !m.L.palettes.some(p => p.id === storm.id) && J(m.L.palettes.find(p => p.id === copy.id)) === J(copy) && m.L.palettes.map(p => (p.linked ? 'link' : 'own')).join() === 'link,link,own,own' && !(m.strip['5'] in m.L.scenes), J(m.L.palettes.map(p => [p.name, p.linked, p.note])));
  // A link carries a key for each palette in place of its id, and the palette it makes here keeps that key. So one
  // whose name or colours changed between two links (the sender renamed it, or the receiver renamed the copy) is found
  // again by its key and stays one palette: its id, the note written on it here, and the receiver's own scenes that
  // have it. (How a palette stored before there were keys is found, by name, colours and scenes: the rule table below.)
  const NOTE = 'MY NOTE: grade towards teal', OWN_SCENES = ['10', '11'];
  // The receiver's own work, wherever it is not there yet: that note on the link's palette that scene 1 has, and the
  // same palette on two scenes of the receiver's own. → that palette's id
  const settle = () => B.page.evaluate(([note, own]) => import('./js/store.js').then(s => { let id = ''; s.update(d => { const x = d.bookings[0], sc1 = x.board.list.find(y => y.type === 'scene' && y.scene === '1'), p = x.look.palettes.find(q => q.linked === true && q.id === x.look.scenes[sc1.id]);
    for (const n of own) { const sid = 'mine-strip-' + n; if (!x.board.list.some(y => y.id === sid)) x.board.list.splice(1, 0, { id: sid, type: 'scene', scene: n, ie: 'INT', set: 'MY OWN SET ' + n, tod: 'DAY', dn: 'D', desc: 'Another pick-up of my own', cast: [], eighths: 1, notes: '' }); x.look.scenes[sid] = p.id; }
    p.note = note; id = p.id; x.look.updatedAt = x.board.updatedAt = x.updatedAt = Date.now(); }); return id; }), [NOTE, OWN_SCENES]);
  // The sender's look goes out in a new link (the look as it stands, when none is given), and the receiver updates from it.
  const sendAgain = async look => { if (look) await setLook(look); const link = await crewLink({ ...EVERYTHING, colours: true }); await sleep(5); await viaPage(link); await B.page.locator('.sheet button:has-text("Update the booking")').click(); await B.page.waitForSelector('.bk-detail'); await sleep(400); return mine(); };
  const sentLook = (pal, scenes, updatedAt) => ({ palettes: [GOLDEN, LOFT, pal, NOWHERE, NEON, STORM], scenes: { sc4: LOFT.id, ...scenes }, updatedAt }); // the sender's look, with `pal` where Harbour at night was
  const palOf = (x, id) => x.L.palettes.find(q => q.id === id) || {}, onScene = (x, n) => palOf(x, x.L.scenes[x.strip[n]]).id; // a palette by its id; the id of the palette scene n has, when that palette is there
  const mineHave = (x, id) => ['1', ...OWN_SCENES].every(n => onScene(x, n) === id); // scene 1 and the receiver's own two scenes have it
  const tell = (x, id) => J(x.L.palettes.map(q => [q.id === id ? 'the same' : q.linked ? 'link' : 'own', q.name, q.note])) + ' ' + J(x.given);
  const foldSaysB = () => B.page.locator('#bk-palettes > summary .twirl-sub').innerText();
  // the sender renames it and leaves its colours
  let pid = await settle(), was = await mine();
  m = await sendAgain(sentLook({ ...HARBOUR2, name: 'Blue dusk' }, { sc1: HARBOUR.id, sc3: NEON.id }, 12));
  let p = palOf(m, pid);
  ok('a palette the sender renamed, its colours left as they were, is found again by its key: it has the new name under the id it had, with the note the receiver wrote on it, and no palette of the old name is left beside it', p.name === 'Blue dusk' && p.linked === true && p.note === NOTE && recipe(p) === recipe(palOf(was, pid)) && p.updatedAt > palOf(was, pid).updatedAt && !m.by('Harbour at night') && m.L.palettes.length === was.L.palettes.length, tell(m, pid));
  ok('…the receiver’s own scenes that had it still have it, and so does scene 1', mineHave(was, pid) && mineHave(m, pid), tell(m, pid));
  ok('…as the booking’s page shows: its Colour palettes fold counts the palettes and the scenes it counted before', (await foldSaysB()) === '4 palettes · 5 scenes', await foldSaysB());
  // the sender renames it and changes its colours
  const TEAL = { ...HARBOUR, name: 'Teal quay', scheme: 'triadic', hue: 5, sat: 'vivid', cols: [{ k: 0, r: 2 }, { k: 1, r: 1 }, { k: 2, r: 3 }] };
  pid = await settle(); was = await mine();
  m = await sendAgain(sentLook(TEAL, { sc1: HARBOUR.id, sc3: NEON.id }, 13)); p = palOf(m, pid);
  ok('a palette the sender renamed and recoloured is found again by its key: the new name and the new colours under the id it had, with the receiver’s note, and still one palette', p.name === 'Teal quay' && p.linked === true && p.note === NOTE && recipe(p) === recipe({ ...TEAL, wheel: 'paint' }) && recipe(p) !== recipe(palOf(was, pid)) && !m.by(palOf(was, pid).name) && m.L.palettes.length === was.L.palettes.length, tell(m, pid));
  ok('…and the receiver’s own scenes still have it', mineHave(was, pid) && mineHave(m, pid), tell(m, pid));
  // the receiver renames the copy, in its editor, and the sender's look comes again as it is
  pid = await settle();
  await B.page.evaluate(() => window.logiGo('bookings')); await B.page.waitForFunction(x => import('./js/pages/bookings.js').then(k => k.openBooking(x)), m.b.id); await B.page.waitForSelector('.bk-detail'); await sleep(300);
  await openTwirl(B.page, 'bk-palettes'); await B.page.waitForSelector('#bk-palettes .pal-card', { timeout: 8000 });
  await B.page.locator(`#bk-palettes [data-fk="pal-${pid}"]`).click(); await B.page.waitForSelector('.sheet .pal-editor');
  await B.page.locator('#pal-name').fill('My name for the quay'); await B.page.locator('.pal-editor .actions .btn.primary').click(); await B.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(200);
  was = await mine();
  ok('(the receiver renames it in its editor: it is still the link’s palette, with its id, its note and its scenes)', palOf(was, pid).name === 'My name for the quay' && palOf(was, pid).linked === true && palOf(was, pid).note === NOTE && mineHave(was, pid), tell(was, pid));
  m = await sendAgain(); p = palOf(m, pid);
  ok('a palette the receiver renamed is found again by its key when the link comes again: it has the link’s name once more, under the id it had, with the receiver’s note, and still one palette', p.name === 'Teal quay' && p.linked === true && p.note === NOTE && recipe(p) === recipe(palOf(was, pid)) && !m.by('My name for the quay') && m.L.palettes.length === was.L.palettes.length, tell(m, pid));
  ok('…and the receiver’s own scenes still have it', mineHave(m, pid), tell(m, pid));
  // The key says which palette is which, so a renamed palette never takes the place of another: the sender renames the
  // first and gives it the very colours of Neon night, which the link still has. (The receiver has written a note on
  // Neon night too. Without keys the names are tried for all the link's palettes first: “like” in the rule table.)
  const NEON_NOTE = 'MY NOTE: the storm, by night', nid = m.by('Neon night').id;
  pid = await settle();
  await B.page.evaluate(([id, note]) => import('./js/store.js').then(s => s.update(d => { d.bookings[0].look.palettes.find(q => q.id === id).note = note; })), [nid, NEON_NOTE]);
  was = await mine();
  const LIGHT = { ...NEON, id: HARBOUR.id, name: 'Storm light' };
  m = await sendAgain(sentLook(LIGHT, { sc1: HARBOUR.id, sc3: NEON.id }, 14)); p = palOf(m, pid);
  ok('a palette renamed and given the very colours of another palette of the link does not take that one’s place: it is found by its key, and has its id, the receiver’s note and the receiver’s scenes', p.name === 'Storm light' && p.linked === true && p.note === NOTE && recipe(p) === recipe(NEON) && mineHave(m, pid) && m.L.palettes.length === was.L.palettes.length, tell(m, pid));
  ok('…and the other is found by its own key: Neon night exactly as it was, with its id, its own note and its scene', palOf(m, nid).name === 'Neon night' && palOf(m, nid).note === NEON_NOTE && J(palOf(m, nid)) === J(palOf(was, nid)) && onScene(m, '3') === nid && nid !== pid, J(palOf(m, nid)));
  // …and a palette the link no longer has is not taken for a new one it has nothing in common with: the sender takes
  // Neon night off scene 3 and puts Storm on scene 5, which had none.
  was = m;
  m = await sendAgain(sentLook(LIGHT, { sc1: HARBOUR.id, sc5: STORM.id }, 15));
  const st = m.by('Storm') || {};
  ok('a palette the link no longer has is still removed, with the note on it, when the link’s new palette has neither its name, nor its colours, nor a scene it was on; and the new one comes in new, with an id of its own and no note', !m.L.palettes.some(q => q.id === nid) && !m.by('Neon night') && !(m.strip['3'] in m.L.scenes) && !J(m.L).includes(NEON_NOTE) && !!st.id && st.id !== nid && st.id !== pid && st.note === '' && recipe(st) === recipe({ ...STORM, wheel: 'paint' }) && onScene(m, '5') === st.id, tell(m, pid));
  ok('…a palette of the receiver’s own with those very colours (the copy saved before) is never taken for the link’s', J(palOf(m, copy.id)) === J(copy) && !('linked' in palOf(m, copy.id)) && recipe(copy) === recipe(st) && m.L.palettes.length === was.L.palettes.length, J(palOf(m, copy.id)));
  ok('…and through all these links the first palette stayed the one the first link made: one id, the receiver’s note on it, the receiver’s scenes, and the receiver’s own palette of its first name beside it', pid === first.by('Harbour at night').id && palOf(m, pid).name === 'Storm light' && palOf(m, pid).note === NOTE && mineHave(m, pid) && J(palOf(m, 'mine-pal')) === J(OWN) && m.L.scenes['mine-strip'] === 'mine-pal' && !/SECRET|pal-\w+-id/.test(J(m.d)), tell(m, pid));
  // A booking from before Vdex kept what a link supplied: this once every scene on its stripboard is the link's, so
  // the preview does not speak of scenes of one's own. (The record is put back afterwards; nothing is updated.)
  const sharedWas = await B.page.evaluate(() => import('./js/store.js').then(s => { const keep = JSON.stringify(s.db.bookings[0].shared); s.update(d => { const x = d.bookings[0], sh = x.shared; x.shared = { ref: sh.ref, by: sh.by, at: sh.at, updated: sh.updated, made: sh.made, note: sh.note, contacts: sh.contacts }; }); s.flush(); return keep; }));
  await viaPage(await crewLink({ ...EVERYTHING, colours: true }));
  const pvOld = await sheetText(B.page), saidOld = (await B.page.locator('.sheet .add-pals').count()) ? await B.page.locator('.sheet .add-pals').innerText() : '';
  ok('on a booking from before Vdex kept what a link supplied, where this once every scene is the link’s, the preview does not speak of scenes of one’s own: the receiver’s palettes stay, and no scene has them afterwards', /this booking was added before Vdex kept track of what a link supplied/.test(pvOld) && saidOld === 'Colour palettes: the link’s palettes come in, and each scene takes the one the link gives it. Palettes you made yourself stay, but no scene has them afterwards: this once every scene on the stripboard is the link’s.', saidOld);
  await B.page.keyboard.press('Escape'); await sleep(250);
  await B.page.evaluate(j => import('./js/store.js').then(s => { s.update(d => { d.bookings[0].shared = JSON.parse(j); }); s.flush(); }), sharedWas);
  // What the key is for, each case as it really happens: every palette of the sender's has an id of its own, one made
  // anew has a new id whatever its colours, and one renamed keeps its id. Day has the look every new palette starts
  // from, so a palette made later has its very colours more often than not.
  const DAY = { id: 'pal-day-id', name: 'Day', scheme: 'complementary', hue: 3, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }], note: 'SECRET PALETTE NOTE: the day scenes', updatedAt: 5 }, INTERIOR = { ...DAY, id: 'pal-interior-id', name: 'Interior', note: '' };
  const NIGHT = { id: 'pal-night-id', name: 'Night', scheme: 'split', hue: 4, sat: 'muted', cols: [{ k: 0, r: 0 }, { k: 0, r: 1 }, { k: 2, r: 3 }, { k: 1, r: 1 }], note: '', updatedAt: 5 };
  const DUSK = { id: 'pal-dusk-id', name: 'Dusk', scheme: 'analogous', hue: 10, sat: 'faded', cols: [{ k: 0, r: 3 }, { k: 1, r: 4 }, { k: 2, r: 3 }, { k: 0, r: 1 }], note: '', updatedAt: 5 }, EXTERIOR = { ...DUSK, id: 'pal-exterior-id', name: 'Exterior' };
  // The receiver, as anyone would: a note written on a palette in its editor, and a scene of their own ticked in its
  // Scenes sheet.
  const toPalettes = async () => { await B.page.evaluate(() => window.logiGo('bookings')); await B.page.waitForFunction(x => import('./js/pages/bookings.js').then(k => k.openBooking(x)), m.b.id); await B.page.waitForSelector('.bk-detail'); await sleep(300); await openTwirl(B.page, 'bk-palettes'); await B.page.waitForSelector('#bk-palettes .pal-card', { timeout: 8000 }); };
  const noteOn = async (id, note) => { await toPalettes(); await B.page.locator(`#bk-palettes [data-fk="pal-${id}"]`).click(); await B.page.waitForSelector('.sheet .pal-editor'); await B.page.locator('#pal-note').fill(note); await B.page.locator('.pal-editor .actions .btn.primary').click(); await B.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(200); };
  const giveScene9 = async id => { await toPalettes(); await B.page.locator(`#bk-palettes [data-fk="pal-sc-${id}"]`).click(); await B.page.waitForSelector('.sheet .pal-checks'); await B.page.locator('.sheet .pal-checks label.check', { hasText: /^9 · / }).locator('input').check(); await B.page.locator('.sheet .pal-scenes .actions .btn.primary').click(); await B.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(250); };
  // (a) The link has Day on one scene and Night on another. The receiver writes a note on Day and gives Day to a scene
  // of their own. The sender deletes Day, and later makes a new palette for another scene, which starts from the same
  // look.
  const DAY_NOTE = 'MY NOTE: keep the windows warm';
  m = await sendAgain({ palettes: [DAY, NIGHT], scenes: { sc2: DAY.id, sc3: NIGHT.id }, updatedAt: 16 });
  const dayId = (m.by('Day') || {}).id;
  await noteOn(dayId, DAY_NOTE); await giveScene9(dayId);
  was = await mine();
  const day = palOf(was, dayId);
  ok('(the link brings Day and Night; the receiver writes a note on Day, and gives Day to a scene of their own)', day.name === 'Day' && day.linked === true && day.note === DAY_NOTE && onScene(was, '2') === dayId && was.L.scenes['mine-strip'] === dayId && !!was.by('Night'), tell(was, dayId));
  m = await sendAgain({ palettes: [NIGHT], scenes: { sc3: NIGHT.id }, updatedAt: 17 });
  ok('the sender deletes a palette that a scene of the receiver’s own has: it stays here exactly as it was, on that scene, and the link’s scene has it no more', J(palOf(m, dayId)) === J(day) && m.L.scenes['mine-strip'] === dayId && !(m.strip['2'] in m.L.scenes), tell(m, dayId));
  m = await sendAgain({ palettes: [NIGHT, INTERIOR], scenes: { sc3: NIGHT.id, sc5: INTERIOR.id }, updatedAt: 18 });
  const interior = m.by('Interior') || {};
  ok('a new palette of the sender’s with the very colours of that kept one comes in new: an id of its own and no note, on the scene the link gives it', !!interior.id && interior.id !== dayId && interior.note === '' && recipe(interior) === recipe(day) && onScene(m, '5') === interior.id && m.L.palettes.filter(q => q.linked === true && recipe(q) === recipe(day)).length === 2, tell(m, dayId));
  ok('…and the kept one is exactly as it was, with its id, its name and the receiver’s note, and the receiver’s own scene still has it', J(palOf(m, dayId)) === J(day) && m.L.scenes['mine-strip'] === dayId, tell(m, dayId));
  // (b) The link has a palette the receiver wrote a note on. In one update the sender deletes it and makes a new one
  // with the same look, for a scene that had no palette.
  const DUSK_NOTE = 'MY NOTE: the quay as the lamps come on';
  m = await sendAgain({ palettes: [NIGHT, INTERIOR, DUSK], scenes: { sc3: NIGHT.id, sc5: INTERIOR.id, sc1: DUSK.id }, updatedAt: 19 });
  const duskId = (m.by('Dusk') || {}).id;
  await noteOn(duskId, DUSK_NOTE);
  was = await mine();
  ok('(the link brings Dusk, and the receiver writes a note on it; no scene of the receiver’s own has it)', palOf(was, duskId).note === DUSK_NOTE && onScene(was, '1') === duskId && Object.values(was.L.scenes).filter(v => v === duskId).length === 1, tell(was, duskId));
  m = await sendAgain({ palettes: [NIGHT, INTERIOR, EXTERIOR], scenes: { sc3: NIGHT.id, sc5: INTERIOR.id, sc2: EXTERIOR.id }, updatedAt: 20 });
  const exterior = m.by('Exterior') || {};
  ok('a palette dropped, and a new one with its very colours brought for an unrelated scene, in one update: the new one comes in new, with an id of its own and no note', !!exterior.id && exterior.id !== duskId && exterior.note === '' && recipe(exterior) === recipe(palOf(was, duskId)) && onScene(m, '2') === exterior.id, tell(m, duskId));
  ok('…and the dropped one is gone with the note on it: no palette here has its id, none has that note, and its scene has no palette', !m.L.palettes.some(q => q.id === duskId) && !m.by('Dusk') && !J(m.L).includes(DUSK_NOTE) && !(m.strip['1'] in m.L.scenes), tell(m, duskId));
  // One palette renamed, recoloured and moved to a scene that had no palette, all in one update: only its key says
  // which it is.
  const NIGHT_NOTE = 'MY NOTE: sodium light', nightId = (m.by('Night') || {}).id, HOURS = { ...NIGHT, name: 'Small hours', scheme: 'triadic', hue: 2, sat: 'faded', cols: [{ k: 0, r: 3 }, { k: 1, r: 1 }, { k: 2, r: 4 }] };
  await noteOn(nightId, NIGHT_NOTE);
  was = await mine();
  m = await sendAgain({ palettes: [HOURS, INTERIOR, EXTERIOR], scenes: { sc1: NIGHT.id, sc5: INTERIOR.id, sc2: EXTERIOR.id }, updatedAt: 21 }); p = palOf(m, nightId);
  ok('a palette the sender renamed, recoloured and moved to a scene that had none, all in one update, is the same palette here: the new name and colours under the id it had, with the receiver’s note, on its new scene and off the old one', palOf(was, nightId).note === NIGHT_NOTE && !(was.strip['1'] in was.L.scenes) && p.name === 'Small hours' && p.linked === true && p.note === NIGHT_NOTE && recipe(p) === recipe({ ...HOURS, wheel: 'paint' }) && recipe(p) !== recipe(palOf(was, nightId)) && onScene(m, '1') === nightId && !(m.strip['3'] in m.L.scenes) && !m.by('Night') && m.L.palettes.length === was.L.palettes.length, tell(m, nightId));
  ok('…and of all these palettes of the sender’s, still no note and no id came with them', !/SECRET|pal-\w+-id/.test(J(m.d)) && [dayId, duskId, nightId, interior.id, exterior.id].every(id => typeof id === 'string' && !/^pal-/.test(id)), J([dayId, duskId, nightId]));
  // The rule itself, case by case, worked out against a booking made for each (planBooking changes nothing): six scenes
  // that came from a link, and the palettes that link made, each with a note, on some of them; then what a newer link
  // makes of them. Read as "id:name:note:colours" for each of the link's palettes afterwards (new: an id made now; #
  // and its key, when it has one; an = at the end: left exactly as it was), then the palette each scene has.
  const rule = await B.page.evaluate(() => Promise.all([import('./js/store.js'), import('./js/share-import.js'), import('./js/share-data.js')]).then(([s, si, sd]) => {
    const J = JSON.stringify, N = [1, 2, 3, 4, 5, 6], KNOWN = ['a', 'b', '__proto__', 'constructor', 'toString'];
    const R = [{ scheme: 'complementary', hue: 3, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }] }, { scheme: 'mono', hue: 5, sat: 'muted', cols: [{ k: 0, r: 1 }, { k: 0, r: 3 }] }, { scheme: 'triadic', hue: 8, sat: 'vivid', cols: [{ k: 0, r: 2 }, { k: 1, r: 2 }, { k: 2, r: 2 }] }, { scheme: 'analogous', hue: 1, sat: 'faded', cols: [{ k: 0, r: 2 }, { k: 1, r: 3 }, { k: 2, r: 1 }] }];
    const colours = q => R.findIndex(r => J([r.scheme, r.hue, r.sat, r.cols]) === J([q.scheme, q.hue, q.sat, q.cols]));
    // a palette a link made before, one a link brings now, and one of a Vdex to come, which this one cannot read; each
    // with a key when one is given (k(n): a key as a link has them), and without one as before there were keys
    const keyed = key => (key === undefined ? {} : { key }), k = n => 'key00' + n;
    const had = (id, name, r, key) => ({ id, name, ...R[r], note: 'note ' + id, linked: true, ...keyed(key), updatedAt: 5 }), g = (name, r, key) => ({ name, ...R[r], ...keyed(key) }), later = (name, key) => ({ name, scheme: 'hexadic', hue: 1, sat: 'natural', cols: [{ k: 0, r: 2 }], ...keyed(key) });
    // look: the receiver's; given: the link's palettes; on: which of them each scene of the link has (scene → place in given);
    // own: the ids of scenes the receiver added to the board (what each has afterwards is then told last); sent: the
    // scenes the link has (all six, unless told); legacy: the booking is from before a link’s rows were kept; more: other
    // items on the receiver’s board (a banner); rows: further ids the booking’s rows name as the link’s; again: the same
    // link is then applied a second time, and what that leaves is told too when it is not the same
    const run = (look, given, on, own = [], sent = N, legacy = false, { more = [], rows = [], again = false } = {}) => {
      const strips = N.map(n => ({ id: 's' + n, type: 'scene', scene: String(n), ie: 'INT', set: 'SET ' + n, tod: 'DAY', dn: 'D', desc: '', cast: [], eighths: 8, notes: '' }));
      const cur = { id: 'bk-rule', title: 'T', date: '2027-01-05', updatedAt: 5, shared: legacy ? { ref: 'REF-RULE', by: '', at: 5 } : { ref: 'REF-RULE', by: '', at: 5, sent: {}, rows: { strips: [...strips.map(x => x.id), ...rows] } }, board: { list: [...strips, ...own.map((id, i) => ({ ...strips[0], id, scene: 'O' + (i + 1), set: 'OWN ' + (i + 1) })), ...more, { id: 'day-1', type: 'break' }], cast: [], updatedAt: 5 }, look };
      const snap = sd.cleanShared(JSON.parse(J({ v: 1, kind: 'crew', ref: 'REF-RULE', made: 6, title: 'T', date: '2027-01-05', call: {}, location: {}, palettes: given, scenes: [{ n: 1, items: sent.map(n => ({ scene: String(n), ie: 'INT', set: 'SET ' + n, tod: 'DAY', desc: '', cast: [], pages: '1', kind: 'sb-int-day', ...(n in on ? { pal: on[n] } : {}) })) }] })));
      const keep = s.db.bookings; let L, L2 = null;
      try { s.db.bookings = [cur]; const made = si.planBooking(snap).booking; L = made.look; if (again) { s.db.bookings = [JSON.parse(J(made))]; L2 = si.planBooking(snap).booking.look; } } catch (e) { return 'threw: ' + (e && e.message); } finally { s.db.bookings = keep; }
      const tell = L => { const id = v => (KNOWN.includes(v) ? v : typeof v === 'string' && L.palettes.some(q => q && q.id === v) ? 'new' : '?');
      return L.palettes.filter(q => q && q.linked === true).map(q => `${id(q.id)}:${q.name}:${q.note}:${colours(q)}${'key' in q ? '#' + (typeof q.key === 'string' ? q.key : J(q.key)) : ''}${q.updatedAt === 5 ? '=' : ''}`).join('|') + ' ; ' + N.filter(n => Object.prototype.hasOwnProperty.call(L.scenes, 's' + n)).map(n => `${n}:${id(L.scenes['s' + n])}`).join(' ')
        + (own.length ? ' ; ' + own.map(o => `${o}:${Object.prototype.hasOwnProperty.call(L.scenes, o) ? id(L.scenes[o]) : '-'}`).join(' ') : ''); };
      // (the second time, not only the same words: every palette is the very record the first time left, ids and all)
      return tell(L) + (L2 && tell(L2) !== tell(L) ? ' THEN ' + tell(L2) : L2 && J(L2.palettes) !== J(L.palettes) ? ' THEN other palettes under the same words' : '');
    };
    const AB = { palettes: [had('a', 'Dusk', 0), had('b', 'Night', 1)], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, A1 = { palettes: [had('a', 'A', 0)], scenes: { s1: 'a' }, updatedAt: 5 };
    // (a look whose scenes have keys every object answers to, as a file or a sync can hold them)
    const ODD = { palettes: [had('__proto__', 'constructor', 0), had('constructor', '__proto__', 1), had('toString', 'valueOf', 2)], scenes: JSON.parse('{"s1":"__proto__","s2":"constructor","s3":"toString","__proto__":"constructor","constructor":"__proto__"}'), updatedAt: 5 };
    // …and with keys: two palettes a keyed link made, one alone, one stored before there were keys, and twins in
    // either order
    const KAB = { palettes: [had('a', 'Dusk', 0, k(1)), had('b', 'Night', 1, k(2))], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, K1 = { palettes: [had('a', 'Dusk', 0, k(1))], scenes: { s1: 'a' }, updatedAt: 5 }, OLD1 = { palettes: [had('a', 'Dusk', 0)], scenes: { s1: 'a' }, updatedAt: 5 };
    const TWINS = order => ({ palettes: order.map(id => had(id, id.toUpperCase(), 0, k(id === 'a' ? 1 : 2))), scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }), KEPT = { palettes: [had('a', 'A', 0, k(1))], scenes: { o1: 'a' }, updatedAt: 5 };
    const NO_KEY = [7, 'x', 'ABCDEF1234', 'a'.repeat(30), { a: 1 }];
    return {
      keys: {
        found: run(KAB, [g('Ember', 2, k(1))], { 4: 0 }),
        first: run({ palettes: [had('b', 'B', 1), had('a', 'A', 0, k(1))], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, [g('B', 1, k(1))], { 2: 0 }),
        swapped: run(KAB, [g('Night', 0, k(1)), g('Dusk', 1, k(2))], { 1: 0, 2: 1 }),
        stranger: [run(K1, [g('Dusk', 0, k(9))], { 1: 0 }), run(K1, [g('Interior', 0, k(9))], { 4: 0 }), run(K1, [g('Interior', 2, k(9))], { 1: 0 })],
        kept: run({ palettes: [had('b', 'Night', 1, k(2)), had('a', 'Day', 0, k(1))], scenes: { s2: 'b', o1: 'a' }, updatedAt: 5 }, [g('Night', 1, k(2)), g('Interior', 0, k(3))], { 2: 0, 3: 1 }, ['o1']),
        dropped: run({ palettes: [had('a', 'Day', 0, k(1)), had('b', 'Night', 1, k(2))], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, [g('Night', 1, k(2)), g('Interior', 0, k(3))], { 2: 0, 4: 1 }),
        adopts: [[g('Dusk', 0, k(1)), 1], [g('Dusk', 2, k(1)), 4], [g('Other', 0, k(1)), 4], [g('Other', 2, k(1)), 1]].map(([pal, scene]) => run(OLD1, [pal], { [scene]: 0 }, [], N, false, { again: true })),
        keyless: run(K1, [g('Dusk', 0)], { 1: 0 }),
        notTheirs: run({ palettes: [{ ...had('a', 'Dusk', 0, k(1)), linked: false }], scenes: { s1: 'a' }, updatedAt: 5 }, [g('Dusk', 0, k(1))], { 1: 0 }),
        twins: [['a', 'b'], ['b', 'a']].flatMap(order => [run(TWINS(order), [g('C', 0, k(1)), g('D', 0, k(2))], { 4: 0, 5: 1 }), run(TWINS(order), [g('D', 0, k(2)), g('C', 0, k(1))], { 4: 0, 5: 1 })]),
        unread: [run(KAB, [later('Elsewhere', k(1)), g('Night', 1, k(2))], { 5: 0, 2: 1 }), run(OLD1, [later('Dusk', k(1)), g('Ok', 1, k(2))], { 1: 0, 2: 1 })],
        back: [run(KEPT, [g('Z', 1, k(1))], { 1: 0 }, ['o1']), run(KEPT, [g('A', 0, k(9))], { 1: 0 }, ['o1'])],
        same: run(K1, [g('X', 2, k(1)), g('Y', 3, k(1))], { 1: 0, 2: 1 }, [], N, false, { again: true }),
        none: NO_KEY.map(key => run(OLD1, [g('Dusk', 0, key)], { 1: 0 })),
        stored: NO_KEY.map(key => run({ palettes: [{ ...had('a', 'Dusk', 0), key }], scenes: { s1: 'a' }, updatedAt: 5 }, [g('Dusk', 0)], { 1: 0 })),
        takes: run({ palettes: [{ ...had('a', 'Dusk', 0), key: 'x' }], scenes: { s1: 'a' }, updatedAt: 5 }, [g('Dusk', 0, k(1))], { 1: 0 }),
        twice: run({ ...KAB, scenes: { s1: 'a', s2: 'b', o1: 'b' } }, [g('Ember', 2, k(1)), g('New', 3, k(5))], { 4: 0, 5: 1 }, ['o1'], N, false, { again: true }),
      },
      like: run({ palettes: [had('a', 'Teal quay', 3), had('b', 'Neon night', 2)], scenes: { s1: 'a', s3: 'b', o1: 'a' }, updatedAt: 5 }, [g('Storm light', 2), g('Neon night', 2)], { 1: 0, 3: 1 }, ['o1']),
      swap: run(AB, [g('Dusk', 1), g('Night', 0)], { 1: 0, 2: 1 }),
      order: run(AB, [g('Ember', 2), g('Blue night', 1)], { 2: 0, 3: 1 }),
      most: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { s1: 'a', s2: 'b', s3: 'b' }, updatedAt: 5 }, [g('X', 2)], { 1: 0, 2: 0, 3: 0 }),
      tie: run({ palettes: [had('b', 'B', 1), had('a', 'A', 0)], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, [g('X', 2)], { 1: 0, 2: 0 }),
      once: run({ palettes: [had('a', 'A', 0)], scenes: { s1: 'a', s2: 'a' }, updatedAt: 5 }, [g('X', 2), g('Y', 3)], { 1: 0, 2: 1 }),
      none: run(A1, [g('X', 2)], { 2: 0 }),
      twins: [[g('C', 0), g('D', 0)], [g('C', 0), g('A', 0)]].map(given => run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, given, { 4: 0, 5: 1 })),
      twin: run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, [g('C', 0)], { 2: 0 }),
      voted: [run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, [g('C', 0), g('D', 0)], { 4: 0, 1: 1 }), run(A1, [g('C', 0), g('D', 0)], { 4: 0, 1: 1 })],
      taken: run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, [g('A', 0), g('D', 0)], { 4: 0, 1: 1 }),
      level: run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'b' }, updatedAt: 5 }, [g('C', 0)], { 1: 0, 2: 0 }),
      mostly: run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'b', s3: 'b' }, updatedAt: 5 }, [g('C', 0)], { 1: 0, 2: 0, 3: 0 }),
      inOrder: [run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'a' }, updatedAt: 5 }, [g('C', 0), g('D', 0)], { 1: 0, 2: 1 }), run({ palettes: [had('a', 'A', 0)], scenes: { s1: 'a', s2: 'a', s3: 'a' }, updatedAt: 5 }, [g('C', 0), g('D', 0)], { 1: 0, 2: 1, 3: 1 })],
      split: run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'a', s3: 'b' }, updatedAt: 5 }, [g('C', 0), g('D', 0)], { 4: 0, 1: 1, 2: 1, 3: 1 }),
      next: run({ palettes: [had('a', 'A', 0), had('c', 'C', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'a', s3: 'b' }, updatedAt: 5 }, [g('A', 0), g('D', 0)], { 4: 0, 1: 1, 2: 1, 3: 1 }),
      unreadFirst: run({ palettes: [{ id: 'a', name: 'A', note: 'note a', linked: true, updatedAt: 5 }], scenes: { s1: 'a', s2: 'a' }, updatedAt: 5 }, [later('Later'), { name: 'P', scheme: 'mono', hue: 0, sat: 'natural', cols: [{ k: 0, r: 2 }, { k: 0, r: 4 }, { k: 0, r: 0 }, { k: 0, r: 3 }, { k: 0, r: 1 }] }], { 1: 0, 2: 1 }),
      banner: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { m1: 'a', o1: 'b' }, updatedAt: 5 }, [g('X', 2)], { 3: 0 }, ['o1'], N, false, { more: [{ id: 'm1', type: 'banner', text: 'Company move' }] }),
      number: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { 201: 'a', s1: 'b' }, updatedAt: 5 }, [g('X', 2)], { 3: 0 }, [201]),
      rowsKnow: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { s1: 'b', o1: 'a' }, updatedAt: 5 }, [g('X', 2)], {}, ['o1'], []),
      mixed: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { s1: 'a', 102: 'b' }, updatedAt: 5 }, [g('X', 2)], { 1: 0 }, [102], [1, 2], false, { rows: ['102'], again: true }),
      twice: [run({ palettes: [had('a', 'A', 0), had('b', 'B', 0)], scenes: { s1: 'a', s2: 'b', o1: 'a' }, updatedAt: 5 }, [g('C', 0), g('D', 0)], { 4: 0, 1: 1 }, ['o1'], [1, 2, 4], false, { again: true }), run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { s1: 'a', s2: 'b', o1: 'a' }, updatedAt: 5 }, [g('X', 2)], { 3: 0 }, ['o1'], [2, 3], false, { again: true })],
      kept: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { s1: 'a', s2: 'b', o1: 'a' }, updatedAt: 5 }, [g('X', 2)], { 3: 0 }, ['o1']),
      anyOwn: [{ s1: 'a', o2: 'b' }, { s1: 'a', o1: 'b' }].map(scenes => run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes, updatedAt: 5 }, [g('X', 2)], { 3: 0 }, ['o1', 'o2'])),
      back: run({ palettes: [had('a', 'A', 0)], scenes: { o1: 'a' }, updatedAt: 5 }, [g('A', 1)], { 1: 0 }, ['o1']),
      stale: run({ palettes: [had('a', 'A', 0)], scenes: { s1: 'a', zz: 'a' }, updatedAt: 5 }, [g('X', 2)], { 3: 0 }),
      left: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { s1: 'a', s2: 'b', o1: 'b' }, updatedAt: 5 }, [g('X', 2)], { 3: 0 }, ['o1'], [2, 3, 4, 5, 6]),
      bare: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { o1: 'a' }, updatedAt: 5 }, [g('X', 2)], {}, ['o1'], []),
      before: run({ palettes: [had('a', 'A', 0)], scenes: { o1: 'a' }, updatedAt: 5 }, [g('X', 2)], {}, ['o1'], [], true),
      marks: run({ palettes: [had('a', 'A', 0), had('b', 'B', 1)], scenes: { 'day-1': 'a', o1: 'b' }, updatedAt: 5 }, [g('X', 2)], { 3: 0 }, ['o1']),
      unread: run(A1, [later('Later'), g('Ok', 1)], { 1: 0, 2: 1 }),
      plainest: run({ palettes: [{ id: 'a', name: 'A', note: 'note a', linked: true, updatedAt: 5 }], scenes: { s1: 'a' }, updatedAt: 5 }, [later('Later'), g('Ok', 1)], { 2: 0, 3: 1 }),
      odd: run(ODD, [g('__proto__', 3), g('hasOwnProperty', 0), g('isPrototypeOf', 3)], { 4: 0, 5: 1, 3: 2 }),
      damaged: [null, 7, 'x', [], { palettes: 'x', scenes: [] }, { palettes: [null, 7, 'x', [], { linked: true }, { id: 7, name: 7, linked: true }, { id: '', name: 'Q', linked: true }], scenes: ['a', 7] }, { palettes: [had('a', 'A', 0)], scenes: 'x' }, { palettes: [had('a', 'A', 0)], scenes: { s1: 7, s2: null, s3: ['a'], s4: { id: 'a' }, s5: 'a' } }]
        .map(l => run(l, [g('X', 2), g('Y', 3)], { 1: 0, 2: 0, 3: 1, 4: 1 })),
    };
  }));
  ok('the rule, case by case, for palettes without a key (stored before there were keys, or from a link made by hand). Names come first: two palettes whose names the sender swapped follow their names, each with its own note and the other’s colours', rule.swap === 'a:Dusk:note a:1|b:Night:note b:0 ; 1:a 2:b', rule.swap);
  ok('…colours come before scenes, for all the link’s palettes: a new palette put on scene 2 does not take the palette scene 2 had, which the link still has, renamed and on another scene', rule.order === 'new:Ember::2|b:Blue night:note b:1 ; 2:new 3:b', rule.order);
  ok('…a palette renamed and given the very colours of another that the link still has does not take that one’s place: the other is taken by its name first, and the renamed one is found by its scene', rule.like === 'a:Storm light:note a:2|b:Neon night:note b:2= ; 1:a 3:b ; o1:a', rule.like);
  ok('…by its scenes, a palette is the one most of its scenes had; of two that as many had, the first in the receiver’s list; and a palette is found for one of the link’s only', rule.most === 'b:X:note b:2 ; 1:b 2:b 3:b' && rule.tie === 'b:X:note b:2 ; 1:b 2:b' && rule.once === 'a:X:note a:2|new:Y::3 ; 1:a 2:new', J([rule.most, rule.tie, rule.once]));
  ok('…by its colours, of two palettes here with the same colours a renamed one is the first not yet taken: both renamed, each stays the one it was, in the list’s order; one renamed, the other is still found by its name first', J(rule.twins) === J(['a:C:note a:0|b:D:note b:0 ; 4:a 5:b', 'b:C:note b:0|a:A:note a:0= ; 4:b 5:a']), J(rule.twins));
  ok('…unless its scenes say which: of two with the same colours, a renamed palette is the one its scene had, not the first', rule.twin === 'b:C:note b:0 ; 2:b', rule.twin);
  ok('…and the palettes whose scenes say which choose before the others: of two renamed twins, the one still on its scene stays that scene’s palette though the link lists the other first; and of two of the link’s with the colours of one here, the one on its scene is that one', J(rule.voted) === J(['b:C:note b:0|a:D:note a:0 ; 1:a 4:b', 'new:C::0|a:D:note a:0 ; 1:a 4:new']), J(rule.voted));
  ok('…a palette already taken by its name is not taken again by the one whose scene had it: that one takes its twin', rule.taken === 'a:A:note a:0=|b:D:note b:0 ; 1:b 4:a', rule.taken);
  ok('…of two twins that as many of its scenes had, a renamed palette is the first in the receiver’s list; otherwise the one most of its scenes had, not the first', rule.level === 'a:C:note a:0 ; 1:a 2:a' && rule.mostly === 'b:C:note b:0 ; 1:b 2:b 3:b', J([rule.level, rule.mostly]));
  ok('…of two of the link’s whose scenes had the same palette, the first in the link takes it; the other takes the twin that is left, or comes in new when there is none', J(rule.inOrder) === J(['a:C:note a:0|b:D:note b:0 ; 1:a 2:b', 'a:C:note a:0|new:D::0 ; 1:a 2:new 3:new']), J(rule.inOrder));
  ok('…a palette whose scenes had both twins still chooses before one whose scenes had none, and takes the one most of its scenes had', rule.split === 'b:C:note b:0|a:D:note a:0 ; 1:a 2:a 3:a 4:b', rule.split);
  ok('…when the one most of its scenes had is taken by its name, it takes the next its scenes had, not the first that is left', rule.next === 'a:A:note a:0=|b:D:note b:0 ; 1:b 2:b 3:b 4:a', rule.next);
  ok('…a palette this version cannot read does not choose by colours in the first round either: the readable one whose scene had the palette takes it', rule.unreadFirst === 'a:P:note a:-1 ; 2:a', rule.unreadFirst);
  ok('…and when none of its scenes had one, it comes in new and the one the link no longer has goes', rule.none === 'new:X::2 ; 2:new', rule.none);
  ok('…but one the link no longer has stays, exactly as it was, when a scene of the receiver’s own has it, and that scene keeps its colours; the other, on no scene of the receiver’s own, goes', rule.kept === 'new:X::2|a:A:note a:0= ; 3:new ; o1:a', rule.kept);
  ok('…whichever of the receiver’s own scenes has it: the last of two, or the first', J(rule.anyOwn) === J(['new:X::2|b:B:note b:1= ; 3:new ; o1:- o2:b', 'new:X::2|b:B:note b:1= ; 3:new ; o1:b o2:-']), J(rule.anyOwn));
  ok('…it is still the link’s palette: found again by its name when the link has it once more; and a scene that is no longer on the board keeps no palette here', rule.back === 'a:A:note a:1 ; 1:a ; o1:a' && rule.stale === 'new:X::2 ; 3:new', J([rule.back, rule.stale]));
  ok('…a scene the link no longer has is not one of the receiver’s own: the palette only it had goes with it, and the one a scene of the receiver’s own has as well stays', rule.left === 'new:X::2|b:B:note b:1= ; 3:new ; o1:b', rule.left);
  ok('…a link with palettes and no scene at all (one made by hand) leaves the board alone, and keeps the palette a scene of the receiver’s own has', rule.bare === 'new:X::2|a:A:note a:0= ;  ; o1:a', rule.bare);
  ok('…on a booking from before a link’s rows were kept, every strip counts as the link’s, so none is the receiver’s own: there the palette goes', rule.before === 'new:X::2 ;  ; o1:a', rule.before);
  ok('…and only a scene keeps a palette here: one that a stored look gives to a day’s break goes, the one the receiver’s own scene has stays', rule.marks === 'new:X::2|b:B:note b:1= ; 3:new ; o1:b', rule.marks);
  ok('…a banner of the receiver’s own keeps no palette here either: the one a stored look gives it goes', rule.banner === 'new:X::2|b:B:note b:1= ; 3:new ; o1:b', rule.banner);
  ok('…a scene of the receiver’s own whose id is a number keeps its palette as any other does', rule.number === 'new:X::2|a:A:note a:0= ; 3:new ; 201:a', rule.number);
  ok('…a link with no scene at all still knows the link’s scenes from the rows: the palette only one of those has goes', rule.rowsKnow === 'new:X::2|a:A:note a:0= ; 1:b ; o1:a', rule.rowsKnow);
  ok('…the same link a second time changes nothing more: where a kept palette and a renamed twin are both in play, and where scenes left the link', J(rule.twice) === J(['b:C:note b:0|a:D:note a:0 ; 1:a 4:b ; o1:a', 'new:X::2|a:A:note a:0= ; 3:new ; o1:a']), J(rule.twice));
  ok('…nor where a damaged record names a strip both ways (a number on the board, text in the rows): its palette goes at once, not one update later', rule.mixed === 'a:X:note a:2 ; 1:a ; 102:-', rule.mixed);
  ok('…a palette this version cannot read leaves the one its scene had exactly as it was, on that scene', rule.unread === 'a:A:note a:0=|new:Ok::1 ; 1:a 2:new', rule.unread);
  ok('…and is never found by colours: it has none here (a palette stored without colours reads as the plainest one, and is not taken for it)', rule.plainest === 'new:Ok::1 ; 3:new', rule.plainest);
  ok('…a name or an id that every object answers to (“__proto__”, “constructor”, “toString”) is one like any other: found by name, by colours and by scene', rule.odd === 'constructor:__proto__:note constructor:3|__proto__:hasOwnProperty:note __proto__:0|toString:isPrototypeOf:note toString:3 ; 3:toString 4:constructor 5:__proto__', rule.odd);
  ok(`…and a damaged look (null, 7, “x”, lists where objects belong, scenes that name no palette) stops nothing: each of ${rule.damaged.length} takes the link’s palettes in new`, rule.damaged.length === 8 && rule.damaged.every(x => x === 'new:X::2|new:Y::3 ; 1:new 2:new 3:new 4:new'), J(rule.damaged));
  // …and with keys, as every link Vdex makes has them: the key decides, and name, colours and scenes are not asked.
  const RK = rule.keys || {};
  ok('the rule with keys. A palette is found by its key though its name, its colours and its scenes all changed; and the key is asked first: it is not the palette here that has its name', RK.found === 'a:Ember:note a:2#key001 ; 4:a' && RK.first === 'a:B:note a:1#key001 ; 2:a', J([RK.found, RK.first]));
  ok('…two palettes whose names the sender swapped each stay themselves: the keys decide, not the names', RK.swapped === 'a:Night:note a:0#key001|b:Dusk:note b:1#key002 ; 1:a 2:b', RK.swapped);
  ok('…a palette with a key never takes a palette here that has another key: not with its very name, colours and scene, not with its colours on another scene, not on its scene with other colours. It comes in new, with its key', J(RK.stranger) === J(['new:Dusk::0#key009 ; 1:new', 'new:Interior::0#key009 ; 4:new', 'new:Interior::2#key009 ; 1:new']), J(RK.stranger));
  ok('…so a new palette with the colours of one that was dropped and kept for a scene of the receiver’s own comes in new, and the kept one stays exactly as it was', RK.kept === 'b:Night:note b:1#key002=|new:Interior::0#key003|a:Day:note a:0#key001= ; 2:b 3:new ; o1:a', RK.kept);
  ok('…and a new palette with the colours of one dropped in the same update comes in new: the dropped one goes, with its id and its note', RK.dropped === 'b:Night:note b:1#key002=|new:Interior::0#key003 ; 2:b 4:new', RK.dropped);
  ok('…a palette stored before there were keys is still found the old ways (here: as it is in every way, by its name alone, by its colours alone, by its scene alone), and is then stored with the link’s key; the same link a second time finds it by that key and changes nothing', J(RK.adopts) === J(['a:Dusk:note a:0#key001 ; 1:a', 'a:Dusk:note a:2#key001 ; 4:a', 'a:Other:note a:0#key001 ; 4:a', 'a:Other:note a:2#key001 ; 1:a']), J(RK.adopts));
  ok('…a palette of a link without keys never takes a palette here that has one, though its name, its colours and its scene are the same', RK.keyless === 'new:Dusk::0 ; 1:new', RK.keyless);
  ok('…and a palette no link made is never found by a key, whatever is written on it: the link’s palette comes in new beside it', RK.notTheirs === 'new:Dusk::0#key001 ; 1:new', RK.notTheirs);
  ok('…two palettes with the same colours each stay themselves, whichever the link lists first and whichever is first here', J(RK.twins) === J([0, 1].flatMap(() => ['a:C:note a:0#key001|b:D:note b:0#key002 ; 4:a 5:b', 'b:D:note b:0#key002|a:C:note a:0#key001 ; 4:b 5:a'])), J(RK.twins));
  ok('…a palette this version cannot read is found by its key too: the one found stays exactly as it was, on the scene the link gives it; and one it finds by its name, stored before there were keys, stays exactly as it was as well, so without the key', J(RK.unread) === J(['a:Dusk:note a:0#key001=|b:Night:note b:1#key002= ; 2:b 5:a', 'a:Dusk:note a:0=|new:Ok::1#key002 ; 1:a 2:new']), J(RK.unread));
  ok('…a palette kept for a scene of the receiver’s own is found again by its key when the link has it once more, under another name; one that has only its name, under another key, is not it and comes in new beside it', J(RK.back) === J(['a:Z:note a:1#key001 ; 1:a ; o1:a', 'new:A::0#key009|a:A:note a:0#key001= ; 1:new ; o1:a']), J(RK.back));
  ok('…two palettes of a link with one key (only a link made by hand has them): the first is the palette here, the second comes in new, and the same link a second time changes nothing more', RK.same === 'a:X:note a:2#key001|new:Y::3#key001 ; 1:a 2:new', RK.same);
  ok('…a key that is no key (7, “x”, capitals, 30 characters, an object) reads as none. In a link: its palette is found by its name, and nothing of the key is kept', J(RK.none) === J(Array(5).fill('a:Dusk:note a:0= ; 1:a')), J(RK.none));
  ok('…and on a palette here: one of a link without keys still finds it by its name and leaves it as it was, and one with a key finds it the same way and gives it that key', J(RK.stored) === J(['7', 'x', 'ABCDEF1234', 'a'.repeat(30), '{"a":1}'].map(key => `a:Dusk:note a:0#${key}= ; 1:a`)) && RK.takes === 'a:Dusk:note a:0#key001 ; 1:a', J([RK.stored, RK.takes]));
  ok('…the same link with keys a second time changes nothing: one found by its key, one new, one kept for a scene of the receiver’s own', RK.twice === 'a:Ember:note a:2#key001|new:New::3#key005|b:Night:note b:1#key002= ; 4:a 5:new ; o1:b', RK.twice);
  // A device still on 1.7.10 reads only the fields it knows (the allow-list of point 2), so what matters to it is that
  // nothing else in a link changed: the link with palettes, less its palettes, is the link without them.
  const older = await A.page.evaluate(([l2, l3]) => Promise.all([import('./js/share-data.js'), import('./js/link-pack.js'), import('./js/share-import.js'), import('./js/store.js')]).then(async ([sd, lp, si, s]) => {
    const J = JSON.stringify, [a, b] = await Promise.all([l2, l3].map(u => sd.readShared(u))), had = (a.palettes || []).length, pals = a.scenes.flatMap(d => d.items).filter(x => 'pal' in x).length;
    const less = { ...a, made: 0, scenes: a.scenes.map(d => ({ ...d, items: d.items.map(({ pal, ...x }) => x) })) }; delete less.palettes;
    // …and what the import makes of that link is a booking without a look, as it always was (worked out against an empty Vdex, changing nothing)
    const keep = s.db.bookings; let plan; try { s.db.bookings = []; plan = si.planBooking(b); } finally { s.db.bookings = keep; }
    return { had, pals, same: J(less) === J({ ...b, made: 0 }), keys: Object.keys(b).join(), look: 'look' in plan.booking, names: plan.palettes.length, strips: plan.booking.board.list.filter(x => x.type === 'scene').length };
  }), [link2, link3]);
  ok('a link with palettes, less the two fields a Vdex from before does not know, is field for field the link without them: such a device reads the shoot as it always did', older.had === 3 && older.pals === 3 && older.same && older.keys === CLEAN_KEYS, J(older));
  ok('…and a link without palettes still makes a booking with its scenes and no look at all', older.look === false && older.names === 0 && older.strips === 4, J(older));
  await B.ctx.close();

  /* ============================== the call sheet ============================== */
  // ---- 5. the call sheet ----
  // A new start with every fold closed: until a sheet shows colours, nothing here has asked for the colour maths.
  const restart = async () => { await A.page.evaluate(() => localStorage.removeItem('logi-bk-open')); coreAsked.length = 0; await A.page.reload(); await A.page.waitForSelector('#rolodex .drum-btn'); await toBooking(A.page); };
  const toSheet = async () => { await openCallSheet(A.page); await A.page.waitForSelector('.cs-page .cs-doc'); };
  const backToBooking = async () => { await A.page.getByRole('button', { name: /^(‹ )?Booking$/ }).click(); await A.page.waitForSelector('.bk-detail'); await sleep(200); };
  const toggles = () => A.page.evaluate(() => [...document.querySelectorAll('.cs-doc .cs-include .cs-toggle')].map(l => l.textContent + (l.querySelector('input').checked ? ' ✓' : '')).join('|'));
  const status = () => A.page.locator('.cs-page .status-line').innerText();
  const foldSays = () => A.page.locator('#bk-callsheet > summary .twirl-sub').innerText();
  const sheetOf = () => A.page.evaluate(x => import('./js/store.js').then(s => JSON.parse(JSON.stringify(s.byId('bookings', x).callSheet || {}))), seed.id);
  // The spec's own sums are done on a page apart, so that the page under test fetches only what it asks for itself.
  const K = await open(); await K.page.goto(BASE + 'crew.html'); await K.page.waitForSelector('.msg');
  const chipOf = p => K.page.evaluate(p => import('./js/palette-core.js').then(core => core.chipStyle(core.tidyPal(p))), p);
  // The Scenes table of the sheet on the page: each scene's number and its strip; `right` when the strip is the one
  // js/palette-core.js makes of the palette that scene has in the store, and sits at the end of the Set cell.
  const strips = async () => {
    const list = await A.page.evaluate(x => import('./js/store.js').then(s => {
      const b = s.byId('bookings', x), look = b.look || {}, sec = [...document.querySelectorAll('.cs-page .cs-doc .cs-sec')].find(e => e.querySelector('h4').textContent === 'Scenes');
      return [...(sec ? sec.querySelectorAll('tbody tr') : [])].map(tr => { const n = tr.cells[0].textContent, strip = tr.querySelector('.cs-pal'), id = (b.board.list.find(y => y.scene === n) || {}).id, p = (look.palettes || []).find(q => q.id === (look.scenes || {})[id]);
        return { n, title: strip ? strip.title : '', said: strip ? strip.getAttribute('role') + ' ' + strip.getAttribute('aria-label') : '', set: tr.cells[2].textContent, pal: p ? JSON.parse(JSON.stringify(p)) : null, placed: !strip || (strip.parentElement === tr.cells[2] && strip === tr.cells[2].lastElementChild && tr.cells[2].textContent.trim().length > 3), size: strip ? [Math.round(strip.getBoundingClientRect().width), Math.round(strip.getBoundingClientRect().height)] : [], style: strip ? strip.getAttribute('style') : '' }; });
    }), seed.id);
    for (const r of list) r.right = r.placed && (!r.style || (!!r.pal && r.style === await chipOf(r.pal)));
    return list;
  };
  const titles = list => list.map(r => r.n + ':' + r.title).join(' | ');
  // Printing, as spec 20 catches it: what is about to be printed is read in place of the print dialog.
  const stubPrint = () => A.page.evaluate(() => { window.__printed = null; window.print = () => { const root = document.getElementById('print-root'); window.__printed = { docs: root.querySelectorAll('.cs-doc').length, strips: [...root.querySelectorAll('.cs-pal')].map(e => e.title + '=' + e.getAttribute('style')), said: [...root.querySelectorAll('.cs-pal')].map(e => e.getAttribute('role') + ' ' + e.getAttribute('aria-label')), sets: [...root.querySelectorAll('.cs-sec')].filter(e => e.querySelector('h4').textContent === 'Scenes').flatMap(e => [...e.querySelectorAll('tbody tr')]).map(tr => tr.cells[2].textContent) }; window.dispatchEvent(new Event('afterprint')); }; });
  // The Set cells of the Scenes table on the page, as they read at this moment.
  const setCells = () => A.page.evaluate(() => [...document.querySelectorAll('.cs-page .cs-doc .cs-sec')].filter(e => e.querySelector('h4').textContent === 'Scenes').flatMap(e => [...e.querySelectorAll('tbody tr')]).map(tr => tr.cells[2].textContent));
  const printed = async () => { await A.page.waitForFunction(() => window.__printed, null, { timeout: 8000 }).catch(() => {}); return A.page.evaluate(() => { const p = window.__printed; window.__printed = null; return p; }); };

  await setLook(null); await restart(); await toSheet();
  await A.page.getByRole('button', { name: 'Edit sheet' }).click(); await A.page.waitForSelector('.cs-paper.editing');
  const NO_COLOURS = 'Scenes ✓|Sun ✓|Venue rules ✓|Contacts ✓|Kit ✓|Booking notes ✓';
  ok('a call sheet whose scenes have no palette offers no Colours box', (await toggles()) === NO_COLOURS, await toggles());
  await setLook({ palettes: [LOFT, NOWHERE], scenes: { sc4: LOFT.id }, updatedAt: 9 }); await sleep(250);
  ok('…nor one whose only palette is on a scene that is not on the sheet', (await toggles()) === NO_COLOURS && (await A.page.locator('.cs-paper.editing').count()) === 1, await toggles());
  await setLook(LOOK); await sleep(250);
  ok('once a scene of the sheet has a palette, Include has a Colours box straight after Scenes, and it starts off', (await toggles()) === NO_COLOURS.replace('Scenes ✓|', 'Scenes ✓|Colours|'), await toggles());
  ok('…the sheet shows no strip, and has not asked for the colour maths', (await A.page.locator('.cs-doc .cs-pal').count()) === 0 && titles(await strips()) === '1: | 2: | 3: | 5:' && coreAsked.length === 0, titles(await strips()) + ' / ' + coreAsked.length);
  await A.page.locator('.cs-doc .cs-toggle', { hasText: 'Scenes' }).locator('input').uncheck(); await sleep(200);
  const without = await toggles();
  await A.page.locator('.cs-doc .cs-toggle', { hasText: 'Scenes' }).locator('input').check(); await sleep(200);
  ok('the box goes when Scenes is unticked and comes back with it, still off', without === NO_COLOURS.replace('Scenes ✓', 'Scenes') && (await toggles()) === NO_COLOURS.replace('Scenes ✓|', 'Scenes ✓|Colours|'), without + ' / ' + await toggles());
  await A.page.getByRole('button', { name: 'Cancel' }).click(); await A.page.waitForFunction(() => !document.querySelector('.cs-paper.editing'));
  // sent without colours, as every sheet was before there were any
  await stubPrint();
  await A.page.getByRole('button', { name: 'Print' }).click();
  let pr = await printed(); await sleep(300);
  ok('printed with Colours off, the sheet has no strip, and is marked as sent', !!pr && pr.docs === 1 && pr.strips.length === 0 && /Sent/.test(await status()) && !/Changed/.test(await status()) && coreAsked.length === 0, J(pr) + ' ' + await status());
  await backToBooking();
  ok('the booking’s Call sheet fold says Sent', /^Sent \s*\d/.test(await foldSays()), await foldSays());
  // a palette is changed in the editor, and another scene is given it
  await openTwirl(A.page, 'bk-palettes'); await A.page.waitForSelector('#bk-palettes .pal-card', { timeout: 8000 });
  const edit = async (pid, strength) => { await A.page.locator(`#bk-palettes [data-fk="pal-${pid}"]`).click(); await A.page.waitForSelector('.sheet .pal-editor'); await A.page.locator('.pal-chips[aria-label="Colour strength"] [role=radio]', { hasText: new RegExp('^' + strength + '$') }).click(); await A.page.locator('.pal-editor .actions .btn.primary').click(); await A.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(250); };
  await edit(HARBOUR.id, 'Muted');
  await A.page.locator(`#bk-palettes [data-fk="pal-sc-${HARBOUR.id}"]`).click(); await A.page.waitForSelector('.sheet .pal-checks');
  await A.page.locator('.sheet .pal-checks label.check', { hasText: 'OFFICE' }).locator('input').check(); await A.page.locator('.sheet .pal-scenes .actions .btn.primary').click(); await A.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(250);
  let L = await lookA();
  ok('(the palette was changed in its editor, and scene 5 given it)', L.palettes.find(p => p.id === HARBOUR.id).sat === 'muted' && L.scenes.sc5 === HARBOUR.id && L.updatedAt > 1e12, J(L.scenes));
  ok('a sheet sent without colours stays Sent when a palette is changed and when a scene is given one', /^Sent \s*\d/.test(await foldSays()), await foldSays());
  // …also in the scene's own form on the stripboard, with nothing else of the scene touched: which palette a scene has
  // is kept beside the board, so the board is not written and keeps its time (scene 2 is given another, then its own again)
  const boardAt = () => A.page.evaluate(x => import('./js/store.js').then(s => s.byId('bookings', x).board.updatedAt), seed.id);
  const inForm = async (strip, pid) => { await A.page.locator(`.sb-page [data-fk="b${strip}"]`).click(); await A.page.waitForSelector('.sheet form'); await A.page.locator('.sheet form .field:has(label:text-is("Colour palette")) select').selectOption(pid); await A.page.locator('.sheet').last().locator('button[type=submit]').click(); await A.page.waitForSelector('.sheet', { state: 'detached' }).catch(() => {}); await sleep(250); };
  const boardWas = await boardAt();
  await openBoard(A.page); await A.page.waitForSelector('.sb-page .sb-board');
  await inForm('sc2', NEON.id);
  const viaForm = { pal: (await lookA()).scenes.sc2, board: await boardAt() };
  await inForm('sc2', GOLDEN.id);
  L = await lookA();
  await toBooking(A.page);
  ok('…and when a scene is given a palette in its own form on the stripboard: the stripboard is not written, so it keeps its time, and the sheet stays Sent', viaForm.pal === NEON.id && viaForm.board === boardWas && L.scenes.sc2 === GOLDEN.id && (await boardAt()) === boardWas && /^Sent \s*\d/.test(await foldSays()), J([viaForm, boardWas]) + ' ' + await foldSays());
  await toSheet();
  ok('…on its own page too', /Sent/.test(await status()) && !/Changed/.test(await status()) && (await A.page.locator('.cs-doc .cs-pal').count()) === 0, await status());
  // Colours on
  await A.page.getByRole('button', { name: 'Edit sheet' }).click(); await A.page.waitForSelector('.cs-paper.editing');
  await A.page.locator('.cs-doc input[aria-label^="e.g. All black"]').fill('Warm layers');
  await A.page.locator('.cs-doc .cs-toggle', { hasText: 'Colours' }).locator('input').check();
  await A.page.waitForSelector('.cs-doc .cs-pal', { timeout: 8000 }).catch(() => {}); await sleep(200);
  let rows = await strips();
  const cellSays = await A.page.locator('.cs-page .cs-doc .cs-sec', { hasText: 'Scenes' }).first().locator('tbody tr').first().locator('td').nth(2).ariaSnapshot().catch(e => 'no snapshot: ' + e.message);
  ok('ticking Colours puts each scene’s palette in its row: one small strip after the set, with the palette’s name as its title', titles(rows) === '1:Harbour at night | 2:Golden hour | 3:Neon night | 5:Harbour at night' && rows.every(r => r.right && r.size[0] > 30 && r.size[1] > 6), J(rows.map(r => [r.n, r.title, r.right, r.size])));
  ok('…to a screen reader the strip is a picture called “Colours:”, so the cell reads “QUAY — The boats come in Colours: Harbour at night” and the name does not run on from the set', rows.every(r => r.said === 'img Colours:') && cellSays.includes('cell "QUAY — The boats come in Colours: Harbour at night"') && cellSays.includes('- img "Colours:"'), J(rows.map(r => r.said)) + ' ' + cellSays.replace(/\n\s*/g, ' '));
  ok('…the strip is the one js/palette-core.js makes of that palette, colours and print settings and all', rows[1].style === 'display:inline-block;width:3.6em;height:.8em;vertical-align:middle;border:1px solid #0003;border-radius:2px;background:linear-gradient(90deg, #edba3d 0 55%, #e1973e 55% 80%, #fff761 80% 92%, #714c1f 92% 100%);-webkit-print-color-adjust:exact;print-color-adjust:exact;forced-color-adjust:none', rows[1].style);
  ok('…the box is ticked, the sheet is still being edited, and what was typed is still there', (await toggles()) === NO_COLOURS.replace('Scenes ✓|', 'Scenes ✓|Colours ✓|') && (await A.page.locator('.cs-paper.editing').count()) === 1 && (await A.page.locator('.cs-doc input[aria-label^="e.g. All black"]').inputValue()) === 'Warm layers', await toggles());
  const editFits = await A.page.evaluate(() => ({ page: document.documentElement.scrollWidth <= innerWidth, row: [...document.querySelectorAll('.cs-doc .cs-include .cs-toggle')].every(l => l.getBoundingClientRect().right <= innerWidth) }));
  ok('…and the Include row, one box longer, still fits the screen', editFits.page && editFits.row, J(editFits));
  await shot(A.page, 'call-sheet-colours-edit-420');
  await A.page.getByRole('button', { name: 'Done' }).click(); await A.page.waitForFunction(() => !document.querySelector('.cs-paper.editing')); await sleep(250);
  rows = await strips();
  ok('Done keeps the choice on the sheet, which shows the strips', (await sheetOf()).include.colours === true && titles(rows) === '1:Harbour at night | 2:Golden hour | 3:Neon night | 5:Harbour at night' && rows.every(r => r.right), titles(rows));
  await A.page.locator('.cs-doc .cs-sec', { hasText: 'Scenes' }).first().scrollIntoViewIfNeeded(); await shot(A.page, 'call-sheet-colours-420');
  // A new start: the sheet is drawn before the colour maths has arrived, and so is the tap on Print.
  await restart();
  ok('a booking’s page asks for no colour maths for a sheet that is not on the screen', coreAsked.length === 0, coreAsked.join());
  let release; hold = new Promise(r => { release = r; });
  await toSheet(); await stubPrint();
  const early = titles(await A.page.evaluate(() => [...document.querySelectorAll('.cs-page .cs-doc .cs-sec')].filter(e => e.querySelector('h4').textContent === 'Scenes').flatMap(e => [...e.querySelectorAll('tbody tr')]).map(tr => ({ n: tr.cells[0].textContent, title: (tr.querySelector('.cs-pal') || {}).title || '' }))));
  const earlySets = await setCells();
  await A.page.getByRole('button', { name: 'Print' }).click(); await sleep(500);
  const waited = await A.page.evaluate(() => window.__printed === null && !document.getElementById('print-root'));
  hold = null; release();
  pr = await printed(); await A.page.waitForSelector('.cs-page .cs-doc .cs-pal', { timeout: 8000 }).catch(() => {}); await sleep(300);
  rows = await strips();
  ok('until js/palette-core.js has arrived the sheet is drawn without strips, and drawn again with them when it has; the file is asked for once', early === '1: | 2: | 3: | 5:' && titles(rows) === '1:Harbour at night | 2:Golden hour | 3:Neon night | 5:Harbour at night' && rows.every(r => r.right) && coreAsked.length === 1, early + ' / ' + titles(rows) + ' / ' + coreAsked.length);
  ok('Print waits for it, so the printed sheet has every scene’s strip', waited && !!pr && pr.docs === 1 && J(pr.strips) === J(rows.map(r => r.title + '=' + r.style)) && pr.strips.length === 4 && pr.strips.every(s => /print-color-adjust:exact/.test(s)), J({ waited, strips: pr && pr.strips.map(s => s.split('=')[0]) }));
  ok('…and is marked as sent', /Sent/.test(await status()) && !/Changed/.test(await status()), await status());
  ok('a sheet that is only waiting for js/palette-core.js never writes the palettes’ names out meanwhile: not before the strips arrive, not beside them, not on the printed sheet', earlySets.length === 4 && earlySets[0] === 'QUAY — The boats come in' && ![...earlySets, ...rows.map(r => r.set), ...(pr ? pr.sets : ['Colours: no print'])].some(t => /Colours:/.test(t)) && !!pr && pr.said.every(x => x === 'img Colours:'), J([earlySets, rows.map(r => r.set), pr && pr.sets]));
  // the sheet as text, and as a web page
  await moreTool(A.page, 'Copy text'); await sleep(400);
  const text = await A.page.evaluate(() => navigator.clipboard.readText()), scLines = text.split('\n').filter(l => /^Sc /.test(l));
  ok('the sheet as text names each scene’s palette at the end of its line, and nothing after a scene without one', J(scLines) === J(['Sc 1  EXT  QUAY — The boats come in — DAWN  1 4/8 pg  Cast 1, 2  Colours: Harbour at night', 'Sc 2  INT  TAPROOM — Last orders — NIGHT  5/8 pg  Cast 1  Colours: Golden hour', 'Sc 3  EXT  BREAKWATER — The storm — NIGHT  1 pg  Colours: Neon night', 'Sc 5  INT  OFFICE — Invoices — DAY  2/8 pg  Colours: Harbour at night']) && !/SECRET PALETTE/.test(text), J(scLines));
  const [dl] = await Promise.all([A.page.waitForEvent('download', { timeout: 10000 }).catch(() => null), moreTool(A.page, 'Web page')]);
  const html = dl ? fs.readFileSync(await dl.path(), 'utf8') : '';
  ok('the saved web page has the four strips, each with its own style inside it', (html.match(/class="cs-pal"/g) || []).length === 4 && (html.match(/print-color-adjust:exact/g) || []).length >= 4 && /title="Neon night"/.test(html) && !/SECRET PALETTE/.test(html), dl ? dl.suggestedFilename() : 'no file');
  const spans = html.match(/<span[^>]*class="cs-pal"[^>]*>/g) || [];
  ok('…each a picture called “Colours:” there too, with no name written out beside it', spans.length === 4 && spans.every(x => /\srole="img"/.test(x) && /\saria-label="Colours:"/.test(x)) && !/ · Colours: /.test(html), spans.slice(0, 1).join().slice(0, 120));
  // …and as a PDF, which names each scene's palette as the text does and draws no strip (every word the file shows, in order)
  const pdfWords = on => A.page.evaluate(([x, on]) => Promise.all([import('./js/store.js'), import('./js/callsheet.js')]).then(async ([s, m]) => { const b = s.byId('bookings', x), bytes = await m.callSheetPdf({ ...b, callSheet: { ...b.callSheet, include: { ...b.callSheet.include, colours: on } } }); return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(await new Response(bytes).arrayBuffer())); }), [seed.id, on]).then(list => { const pdf = Buffer.from(list), t = pdf.toString('latin1'), parts = []; for (const k of t.matchAll(/stream\r?\n/g)) { const from = k.index + k[0].length, to = t.indexOf('endstream', from); try { parts.push(zlib.inflateSync(pdf.subarray(from, to)).toString('latin1')); } catch (e) { parts.push(t.slice(from, to)); } } return [...parts.join('\n').matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)].map(k => k[1]).join(' ').replace(/\s+/g, ' '); }, e => 'no file: ' + e.message);
  const pdfOn = await pdfWords(true), pdfOff = await pdfWords(false), named = t => [...t.matchAll(/Colours: (Harbour at night|Golden hour|Neon night)/g)].map(k => k[1]).join('|');
  ok('the sheet as a PDF names each scene’s palette after its set, in the order of the scenes', (await sheetOf()).include.colours === true && named(pdfOn) === 'Harbour at night|Golden hour|Neon night|Harbour at night' && (pdfOn.match(/Colours:/g) || []).length === 4 && /The boats come in . Colours: Harbour at night/.test(pdfOn) && !/SECRET PALETTE/.test(pdfOn), named(pdfOn) || pdfOn.slice(0, 200));
  ok('…and with Colours off it is the same sheet without a word of them', (pdfOff.match(/Colours:/g) || []).length === 0 && /The boats come in/.test(pdfOff) && /Invoices/.test(pdfOff) && !/Harbour at night|Neon night/.test(pdfOff), (pdfOff.match(/.{0,30}(Colours:|Harbour at night|Neon night).{0,20}/) || ['no palette named'])[0]);
  await sleep(300);
  ok('(the sheet is Sent)', /Sent/.test(await status()) && !/Changed/.test(await status()), await status());
  // What a sent sheet keeps to be set against later: the mark of the booking (sentHash) is the one a Vdex from before
  // the palettes works out, whatever Colours says, and the palettes have a mark of their own (sentLook). `plain` is
  // the stored sheet as such a Vdex reads it (it knows no Colours, so only sentHash counts), `off` with Colours off:
  // either reads Sent only while sentHash is the mark the booking gets without its palettes.
  const marks = () => A.page.evaluate(x => Promise.all([import('./js/store.js'), import('./js/callsheet.js')]).then(([s, m]) => { const b = s.byId('bookings', x), cs = b.callSheet || {}, { colours, ...inc } = cs.include || {}, as = include => m.sheetState({ ...b, callSheet: { ...cs, include } }); return { on: colours === true, hash: cs.sentHash, look: cs.sentLook, state: m.sheetState(b), plain: as(inc), off: as({ ...inc, colours: false }) }; }), seed.id);
  let mk = await marks();
  ok('a sheet sent with Colours on keeps the mark of the booking that it gets with Colours off, so a Vdex from before the palettes reads it as Sent too; the palettes have a mark of their own beside it', mk.on && mk.state === 'sent' && mk.plain === 'sent' && mk.off === 'sent' && typeof mk.hash === 'string' && mk.hash.length > 3 && typeof mk.look === 'string' && mk.look.length > 3 && mk.look !== mk.hash, J(mk));
  // a palette changed after the sheet went out with its colours on it: first its note, which no sheet shows
  await backToBooking();
  await openTwirl(A.page, 'bk-palettes'); await A.page.waitForSelector('#bk-palettes .pal-card', { timeout: 8000 });
  await A.page.locator(`#bk-palettes [data-fk="pal-${HARBOUR.id}"]`).click(); await A.page.waitForSelector('.sheet .pal-editor');
  await A.page.locator('#pal-note').fill('SECRET PALETTE NOTE: written after the sheet went out'); await A.page.locator('.pal-editor .actions .btn.primary').click(); await A.page.waitForSelector('.sheet', { state: 'detached' }); await sleep(250);
  mk = await marks();
  ok('with Colours on, a note written on a palette after the sheet was sent leaves it Sent: a note is on no sheet', (await lookA()).palettes.find(p => p.id === HARBOUR.id).note === 'SECRET PALETTE NOTE: written after the sheet went out' && mk.state === 'sent' && /^Sent \s*\d/.test(await foldSays()), J(mk) + ' ' + await foldSays());
  await edit(HARBOUR.id, 'Faded');
  ok('with Colours on, a palette changed after the sheet was sent turns it to Changed', /^Changed/.test(await foldSays()), await foldSays());
  mk = await marks();
  ok('…by the palettes’ own mark: the mark of the booking is still the one that went out, which is all a Vdex from before the palettes sets the sheet against', mk.state === 'changed' && mk.plain === 'sent' && mk.off === 'sent', J(mk));
  await toSheet();
  rows = await strips();
  ok('…on its own page too, where the strip now shows the new colours', /Changed since it was sent/.test(await status()) && rows.every(r => r.right) && titles(rows) === '1:Harbour at night | 2:Golden hour | 3:Neon night | 5:Harbour at night' && rows[0].style !== pr.strips[0].split('=')[1], await status());
  // …while one that no scene of the sheet has changes nothing on it
  await stubPrint(); await A.page.getByRole('button', { name: 'Print' }).click(); await printed(); await sleep(300);
  await backToBooking(); await openTwirl(A.page, 'bk-palettes'); await A.page.waitForSelector('#bk-palettes .pal-card', { timeout: 8000 });
  await edit(LOFT.id, 'Vivid');
  ok('a change to a palette that no scene of the sheet has leaves a sent sheet Sent', /^Sent \s*\d/.test(await foldSays()) && (await lookA()).palettes.find(p => p.id === LOFT.id).sat === 'vivid', await foldSays());
  // a damaged look, with Colours on
  const odd = [];
  for (const l of [5, { palettes: [null, 5, { id: 7 }], scenes: null }, { palettes: 'x', scenes: [] }, { palettes: [{ id: 'p', name: { toString: 5 }, cols: 'no', scheme: {} }], scenes: { sc1: 'p', sc2: 'nothing', constructor: 'p' } }]) {
    await setLook(l); await sleep(150);
    odd.push(await A.page.evaluate(x => Promise.all([import('./js/store.js'), import('./js/callsheet.js')]).then(([s, m]) => { try { const b = s.byId('bookings', x), doc = m.renderDoc(b); return `${m.sheetState(b)} ${doc.querySelectorAll('.cs-pal').length} ${/Colours: \S/.test(m.callSheetText(b))}`; } catch (e) { return 'threw: ' + e.message; } }), seed.id));
  }
  ok('a damaged look never stops a sheet with Colours on from being drawn, written as text or compared with what was sent', J(odd) === J(['changed 0 false', 'changed 0 false', 'changed 0 false', 'changed 1 false']) && (await A.page.locator('.bk-detail').count()) === 1, J(odd));
  // The colour maths out of reach (no signal, on a Vdex that has not shown a colour yet): the sheet is still a sheet.
  await setLook(LOOK); unreachable = true;
  const quiet = errors.length;
  await restart(); await toSheet(); await sleep(500);
  const askedLost = coreAsked.length; await sleep(600); const askedLater = coreAsked.length; // (how often the page has asked for the file by now, and a while later)
  await stubPrint();
  await A.page.getByRole('button', { name: 'Print' }).click(); pr = await printed(); await sleep(300);
  // (what the sheet then shows in place of the strips, on the page and in the saved web page; and a look whose names are no text)
  const lostSets = await setCells(), [dl2] = await Promise.all([A.page.waitForEvent('download', { timeout: 10000 }).catch(() => null), moreTool(A.page, 'Web page')]), html2 = dl2 ? fs.readFileSync(await dl2.path(), 'utf8') : ''; await sleep(300);
  const lostOdd = await A.page.evaluate(x => Promise.all([import('./js/store.js'), import('./js/callsheet.js')]).then(([s, m]) => { try { const doc = m.renderDoc({ ...s.byId('bookings', x), look: { palettes: [{ id: 'p', name: { toString: 5 }, cols: 'no', scheme: {} }, { id: 'q', name: 7 }, { id: 'r', name: '' }, { id: 't', name: 'A name that is text' }], scenes: { sc1: 'p', sc2: 'q', sc3: 'r', sc5: 't' } } }); return [...doc.querySelectorAll('.cs-sec')].filter(e => e.querySelector('h4').textContent === 'Scenes').flatMap(e => [...e.querySelectorAll('tbody tr')]).map(tr => tr.cells[2].textContent).join(' | '); } catch (e) { return 'threw: ' + e.message; } }), seed.id);
  const noted = errors.splice(quiet); // the browser's own word that a file did not come is no fault of the page
  ok('when js/palette-core.js cannot be fetched, the sheet with Colours on is drawn and printed all the same, without strips, and no script fails', (await sheetOf()).include.colours === true && coreAsked.length > 0 && (await A.page.locator('.cs-page .cs-doc .cs-sec').count()) > 3 && titles(await strips()) === '1: | 2: | 3: | 5:' && !!pr && pr.docs === 1 && pr.strips.length === 0 && noted.every(e => /Failed to load resource|ERR_FAILED/.test(e)), J({ asked: coreAsked.length, printed: pr, noted }));
  const NAMED = ['QUAY — The boats come in · Colours: Harbour at night', 'TAPROOM — Last orders · Colours: Golden hour', 'BREAKWATER — The storm · Colours: Neon night', 'OFFICE — Invoices'];
  ok('…each scene then names its palette after its set, as the sheet’s text and its PDF do, and a scene without one names none: on the page, on the printed sheet', J(lostSets) === J(NAMED) && !!pr && J(pr.sets) === J(NAMED), J([lostSets, pr && pr.sets]));
  ok('…the page is drawn once more for that, and then leaves the file alone until it is drawn again: it does not go on asking', askedLost >= 2 && askedLost <= 4 && askedLater === askedLost, `${askedLost} then ${askedLater}`);
  ok('…and in the saved web page', NAMED.every(t => html2.includes('>' + t + '<')) && (html2.match(/ · Colours: /g) || []).length === 3 && !/class="cs-pal"/.test(html2), dl2 ? dl2.suggestedFilename() : 'no file');
  ok('…a name that is no text (a damaged look) is not written out, and stops nothing', lostOdd === 'QUAY — The boats come in | TAPROOM — Last orders | BREAKWATER — The storm | OFFICE — Invoices · Colours: A name that is text', lostOdd);
  unreachable = false;
  await setLook(LOOK); await A.page.waitForSelector('.cs-page .cs-doc .cs-pal', { timeout: 8000 }).catch(() => {}); await sleep(300);
  rows = await strips();
  ok('once the file can be fetched again, the sheet drawn next has its strips, and the names are no longer written out', titles(rows) === '1:Harbour at night | 2:Golden hour | 3:Neon night | 5:' && rows.every(r => r.right && !/Colours:/.test(r.set)), J(rows.map(r => r.set)));

  // ---- 6. the privacy policy ----
  const P = watch(await A.ctx.newPage());
  await P.goto(BASE + 'privacy.html');
  const policy = await P.evaluate(() => { const p = [...document.querySelectorAll('p')].find(x => /A crew link always carries/.test(x.textContent)), li = [...document.querySelectorAll('li')].find(x => /^Colour palettes on your bookings/.test(x.textContent));
    // the parts the sender chooses, which are set apart by semicolons (one inside brackets belongs to its part)
    const list = p ? (/You choose whether it also carries (.*?)\. It never carries/.exec(p.textContent) || [])[1] || '' : '', parts = ['']; let depth = 0;
    for (const ch of list) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ';' && !depth) parts.push(''); else parts[parts.length - 1] += ch; }
    return { parts: parts.map(x => x.trim()), stored: li ? li.textContent : '', before: li && li.previousElementSibling ? li.previousElementSibling.textContent.slice(0, 11) : '', updated: (/Last updated (\d{1,2} \w+ \d{4})/.exec(document.body.innerText) || [])[1], changes: [...document.querySelectorAll('#changes li')].map(x => x.textContent) }; });
  const clause = policy.parts.findIndex(x => /colour palette/.test(x));
  ok('the privacy policy says a crew link may carry the colour palette of each scene: its name and its colours, never its note', policy.parts[clause] === 'the colour palette of each of those scenes (its name and its colours; never its note)', policy.parts[clause]);
  ok('…straight after the scenes, among the parts the sender chooses', clause > 0 && /^the scenes from the stripboard, by day/.test(policy.parts[clause - 1]) && /never a strip's notes\)$/.test(policy.parts[clause - 1]) && policy.parts[clause + 1] === 'the shot list' && policy.parts.length === 10, policy.parts.map(x => x.slice(0, 24)).join(' | '));
  ok('…and lists colour palettes among what Vdex stores on a booking, with the note on each', policy.stored === 'Colour palettes on your bookings: their names, their colours, your note on each, and the scenes they belong to.' && policy.before === 'Stripboards', policy.stored);
  await P.goto(BASE + 'terms.html');
  const termsDate = (/Last updated (\d{1,2} \w+ \d{4})/.exec(await P.locator('body').innerText()) || [])[1], asked = /TERMS_VERSION = '(\d{4})-(\d{2})-(\d{2})/.exec(read('js/terms.js'));
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const isoOf = d => { const m = /(\d{1,2}) (\w+) (\d{4})/.exec(d || ''); return m ? `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
  // The palettes did not move the policy's date: it is still the terms' own date, or that of a later change of the
  // policy alone that is listed under What changed (17 December 2026: the record of licence buyers).
  ok('the policy keeps the date it had: the terms’ own date, the one everyone agreed to, or a later listed change\'s', !!policy.updated && !!asked && termsDate === `${Number(asked[3])} ${MONTHS[asked[2] - 1]} ${asked[1]}` && (policy.updated === termsDate || (isoOf(policy.updated) > isoOf(termsDate) && !/palette/i.test(policy.changes[0] || ''))), `${policy.updated} / ${termsDate} / ${asked && asked[0]}`);
  ok('…and its list of changes begins with that date still, with no entry for the palettes', policy.changes.length > 0 && policy.changes[0].startsWith(policy.updated) && !policy.changes.some(x => /palette/i.test(x)), policy.changes[0] && policy.changes[0].slice(0, 60));
  await P.close();

  // ---- 7. in a team ----
  // What a team takes of a booking is checked against a shape (js/org/shape.js): one line of it decides whether a team
  // mate's booking with palettes is taken, or refused whole.
  const shape = await A.page.evaluate(([look, pal]) => import('./js/org/shape.js').then(sh => {
    const says = (...l) => { const r = sh.check('booking', { id: 'b1', title: 'T', date: '2027-01-05', updatedAt: 5, ...(l.length ? { look: l[0] } : {}) }); return r.ok ? 'ok' : String(r.why); };
    const one = over => ({ palettes: [{ ...pal, ...over }], scenes: { s1: pal.id }, updatedAt: 5 }), many = (n, x) => Array.from({ length: n }, (_, i) => x(i));
    return { plain: says(), nil: says(null), good: says(look), mine: says(one({})), key: [says(one({ key: '1w3pw060f9sr8o' })), says(one({ key: 7 })), says(one({ key: ['1w3pw060f9sr8o'] }))], later: [says(one({ hue: 13 })), says(one({ scheme: 'hexadic' })), says(one({ cols: many(7, i => ({ k: 0, r: i % 5 })) }))],
      edge: [says({ ...one({}), palettes: many(500, i => ({ ...pal, id: 'p' + i })) }), says(one({ cols: many(60, () => ({ k: 0, r: 0 })) }))],
      bad: [says({ ...one({}), palettes: 'x' }), says(one({ id: '' })), says({ ...one({}), palettes: many(501, i => ({ ...pal, id: 'p' + i })) }), says(one({ cols: many(61, () => ({ k: 0, r: 0 })) })), says({ ...one({}), scenes: [] })] };
  }), [LOOK, HARBOUR]);
  ok('a team takes a booking with palettes (this spec’s sender’s, with its notes and its link’s mark), and one with none', shape.good === 'ok' && shape.mine === 'ok' && shape.plain === 'ok' && shape.nil === 'ok', J([shape.good, shape.mine, shape.plain, shape.nil]));
  ok('…a palette with the key of the link that made it is taken as it is; a key that is no text is no look, and that booking is refused', J(shape.key) === J(['ok', 'booking.look', 'booking.look']), J(shape.key));
  ok('…also what a later Vdex may write, which the reader tidies: a hue past the wheel, a scheme this version does not know, a seventh colour', J(shape.later) === '["ok","ok","ok"]' && J(shape.edge) === '["ok","ok"]', J([shape.later, shape.edge]));
  ok('…and refuses a booking whose look is no look: palettes that are no list, a palette without an id, 501 palettes, 61 colours in one palette, scenes that are a list', J(shape.bad) === J(Array(5).fill('booking.look')), J(shape.bad));

  ok('no script errors, and nothing refused by the pages’ content security policies', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
})().catch(e => { console.log('FAIL spec crashed — ' + (e.stack || e.message)); process.exit(1); });
