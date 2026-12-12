// The colour maths of the colour palettes: the two wheels, the schemes drawn on them, the starting looks, and what
// turns a stored palette (a scheme, where it sits on the wheel, how strong it is, which rings its colours are on)
// into colours and names. Pure: it imports nothing and touches no page, so the palette editor, the stripboard, the
// call sheet, the crew link, the crew page and the link import each load it on its own.
// A palette stores POSITIONS in these tables, never colours: the ORDER of WHEELS, RINGS and each scheme's steps is
// stored format. Tune a value, never reorder.

// Twelve hues each, yellow at the top, then clockwise: the painter's wheel (red, yellow, blue) and the screen's.
export const WHEELS = {
  paint: [['Yellow', '#fff200'], ['Yellow-green', '#8cc63f'], ['Green', '#00a651'], ['Blue-green', '#00a99d'], ['Blue', '#0072bc'], ['Blue-purple', '#2e3192'],
    ['Purple', '#662d91'], ['Red-purple', '#b5127d'], ['Red', '#ed1c24'], ['Red-orange', '#f15a24'], ['Orange', '#f7941d'], ['Yellow-orange', '#fdb913']],
  screen: [['Yellow', '#ffff00'], ['Lime', '#80ff00'], ['Green', '#00ff00'], ['Spring green', '#00ff80'], ['Cyan', '#00ffff'], ['Azure', '#0080ff'],
    ['Blue', '#0000ff'], ['Violet', '#8000ff'], ['Magenta', '#ff00ff'], ['Rose', '#ff0080'], ['Red', '#ff0000'], ['Orange', '#ff8000']],
};
// From the rim to the middle, two shades, the hue, two tints: [name, mixed with (0 black, 255 white), how much].
export const RINGS = [['Very dark', 0, 0.5], ['Dark', 0, 0.25], ['', 0, 0], ['Light', 255, 0.38], ['Pale', 255, 0.65]];
// [key, label, how much of the colour is left over the grey of its own brightness].
export const STRENGTHS = [['vivid', 'Vivid', 1], ['natural', 'Natural', 0.75], ['muted', 'Muted', 0.55], ['faded', 'Faded', 0.4]];
// [key, label, where its hues sit in twelfths of the wheel clockwise from the first, what it is good for].
export const SCHEMES = [
  ['mono', 'Monochromatic', [0], 'One hue, from pale to very dark. A single mood held all the way through: the contrast comes from light and dark, not from colour.'],
  ['analogous', 'Analogous', [0, 1, 11], 'Three neighbours on the wheel. Calm and natural, the way a place looks at one time of day.'],
  ['complementary', 'Complementary', [0, 6], 'Two opposites: the strongest contrast of colour. What is in one stands out from the other, as skin does in the orange and teal look.'],
  ['split', 'Split-complementary', [0, 5, 7], 'One colour and the two beside its opposite. Nearly the contrast of opposites, with less strain.'],
  ['triadic', 'Triadic', [0, 4, 8], 'Three colours evenly spaced. Lively even when muted: let one lead and keep the other two for accents.'],
  ['tetradic', 'Tetradic', [0, 2, 6, 8], 'Two pairs of opposites, a rectangle on the wheel. Rich, and easily too much: give one colour most of the frame.'],
  ['square', 'Square', [0, 3, 6, 9], 'Four colours evenly spaced: two pairs of opposites. The hardest to hold together, so put one colour in charge and keep the rest small.'],
];
// The share of the frame each colour takes, by how many there are. Six at most.
export const SHARES = { 1: [100], 2: [70, 30], 3: [60, 30, 10], 4: [55, 25, 12, 8], 5: [50, 22, 12, 9, 7], 6: [46, 22, 12, 8, 7, 5] };
const MAX = 6;
// The starting looks, five sets of six, each written "Name: scheme hue strength colours" ("screen" first for the
// screen wheel). A colour is two digits, which hue of the scheme and which ring; ! keeps it vivid. Each becomes
// [name, recipe].
const looks = (...list) => list.map(text => {
  const [name, rest] = text.split(': '), words = rest.split(' '), wheel = words[0] === 'screen' && words.shift(), [scheme, hue, sat, ...cols] = words;
  return [name, { ...(wheel && { wheel }), scheme, hue: +hue, sat, cols: cols.map(c => (c[2] ? [+c[0], +c[1], 1] : [+c[0], +c[1]])) }];
});
export const LOOKS = [
  ['Classic', looks('Orange and teal: complementary 3 natural 02 12', 'Golden hour: analogous 11 natural 02 22 13 20', 'Moonlight: analogous 4 muted 01 10 23 04',
    'Neon night: screen triadic 8 vivid 02 22 00 13', 'Faded memory: analogous 10 faded 03 14 23 01', 'Forest: analogous 2 muted 01 22 10 24')],
  ['Genre', looks('Thriller: split 4 muted 00 01 23 11', 'Romance: analogous 8 natural 03 24 13 01', 'Science fiction: screen complementary 5 natural 01 00 12 04',
    'Horror: complementary 2 faded 00 01 03 12!', 'Western: split 3 muted 23 21 11 03', 'Comedy: triadic 0 vivid 03 13 23 02')],
  ['Time of day', looks('Dawn: complementary 5 natural 04 14 03 13', 'Midday: analogous 3 natural 13 22 03 14', 'Overcast: mono 4 faded 03 04 01 02 00',
    'Dusk: split 11 natural 21 11 02 03', 'Blue hour: complementary 4 muted 02 01 03 13!', 'Night interior: complementary 10 natural 00 01 03 11')],
  ['Mood', looks('Calm: analogous 3 faded 03 14 23 04', 'Tense: split 8 muted 20 11 02! 21', 'Joyful: square 0 vivid 02 33 13 23',
    'Melancholy: mono 5 muted 01 03 00 04 02', 'Dreamlike: analogous 6 natural 04 13 23 03', 'Menacing: mono 8 natural 00 01 02')],
  ['Era', looks('1970s: analogous 11 muted 01 21 11 03', '1980s neon: screen analogous 7 vivid 01 12 22 13', 'Sepia period: mono 10 faded 01 03 00 04 02',
    'Bold three-colour: triadic 8 vivid 02 22 12', 'Bleach bypass: mono 1 faded 00 04 01 03', 'Pastel: square 7 natural 04 34 14 24')],
];

// What is stored comes back from a file, a sync or a link, so it is read by type first: Number() and String() throw
// on an object whose toString is not a function, and JSON can carry one.
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const num = v => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN);
const wrap = h => { h = Math.round(num(h)); return Number.isFinite(h) ? ((h % 12) + 12) % 12 : 0; };
const ringOf = r => { r = Math.round(num(r)); return r >= 0 ? Math.min(4, r) : r < 0 ? 0 : 2; };
const wheelOf = w => (w === 'screen' ? 'screen' : 'paint');
const schemeOf = key => SCHEMES.find(s => s[0] === key) || SCHEMES[0];
const strengthOf = (key, or) => STRENGTHS.find(s => s[0] === key) || STRENGTHS[or];
const rgb = hex => (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) : [0, 0, 0]);
const toHex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// A hue at a ring and a strength: shaded or tinted first, then drawn towards the grey of the same brightness.
export function colourAt(wheel, hue, ring, strength) {
  const [, to, by] = RINGS[ringOf(ring)], c = mix(rgb(WHEELS[wheelOf(wheel)][wrap(hue)][1]), [to, to, to], by);
  const g = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return toHex(mix([g, g, g], c, strengthOf(strength, 0)[2]));
}
// The everyday word where "dark yellow" would mislead, by wheel and by hue × 5 + ring.
const EVERYDAY = {
  paint: { 0: 'olive', 1: 'olive yellow', 56: 'ochre', 55: 'bronze', 51: 'caramel', 50: 'brown', 46: 'rust', 45: 'chestnut', 40: 'maroon', 20: 'navy' },
  screen: { 0: 'olive', 55: 'brown', 50: 'maroon', 30: 'navy' },
};
// "Blue-green", "Pale blue-green", "Very dark orange (brown)".
export function colourName(wheel, hue, ring) {
  const w = wheelOf(wheel), h = wrap(hue), r = ringOf(ring), n = WHEELS[w][h][0], word = EVERYDAY[w][h * 5 + r];
  return (RINGS[r][0] ? `${RINGS[r][0]} ${n.toLowerCase()}` : n) + (word ? ` (${word})` : '');
}
// Black or white, whichever has the higher WCAG contrast on the colour.
const lin = v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export function inkOn(hex) { const [r, g, b] = rgb(hex).map(lin); return (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) ** 2 >= 0.0525 ? '#000000' : '#ffffff'; }
// A scheme's first colours: one of each hue at the given ring. One hue alone gets its whole spoke: that ring, then
// the others, the one that differs most in brightness first (of two as far, the lighter).
export function startCols(scheme, ring = 2) {
  const steps = schemeOf(scheme)[2]; ring = ringOf(ring);
  if (steps.length > 1) return steps.map((_, k) => ({ k, r: ring }));
  return [0, 1, 2, 3, 4].sort((a, b) => (b === ring) - (a === ring) || Math.abs(b - ring) - Math.abs(a - ring) || b - a).map(r => ({ k: 0, r }));
}

/* ------------------------------ a stored palette ------------------------------ */
const cut = (s, n) => (typeof s === 'string' ? [...s.slice(0, n * 2)].slice(0, n).join('') : ''); // by code points: an emoji is never halved
const line = s => cut(typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '', 80).trim();
// A palette's recipe (wheel, scheme, first hue, strength, colours), each of the right type and in range. `strict`,
// for a link, gives null rather than make up a scheme or colours the sender never chose.
function recipe(p, strict) {
  const known = SCHEMES.find(s => s[0] === p.scheme), [scheme, , steps] = known || SCHEMES[0], seen = new Set();
  let cols = [];
  for (const c of Array.isArray(p.cols) ? p.cols : []) {
    const k = isObj(c) ? num(c.k) : NaN, r = isObj(c) ? num(c.r) : NaN;
    if (steps[k] === undefined || !RINGS[r] || seen.has(k * 5 + r)) continue; // not a hue of the scheme, not a ring, or there twice
    seen.add(k * 5 + r); cols.push(c.v === true ? { k, r, v: true } : { k, r });
    if (cols.length === MAX) break;
  }
  if (strict && !(known && cols.length)) return null;
  if (!cols.length) cols = startCols(scheme);
  // Every hue of the scheme has a colour. With six already, the last that is not the only one of its hue makes room.
  steps.forEach((_, k) => {
    if (cols.some(c => c.k === k)) return;
    if (cols.length === MAX) { let i = MAX - 1; while (cols.filter(c => c.k === cols[i].k).length < 2) i--; cols.splice(i, 1); }
    cols.push({ k, r: cols[0].r });
  });
  return { wheel: wheelOf(p.wheel), scheme, hue: wrap(p.hue), sat: strengthOf(p.sat, 1)[0], cols };
}
// A stored palette made safe: only these fields, of the right types. The writer spreads the stored record under it.
// One a crew link made (linked) also has the key that link had for it. Only that one: a copy of it, which is saved
// without the mark, has no key either, so the next link never takes the copy for its own palette.
export function tidyPal(p) {
  if (!isObj(p)) return null;
  const out = { id: typeof p.id === 'string' && p.id.length <= 128 ? p.id : '', name: line(p.name), ...recipe(p), note: cut(p.note, 600) }, key = keyOf(p);
  if (p.linked === true) { out.linked = true; if (key) out.key = key; }
  out.updatedAt = Number.isFinite(p.updatedAt) ? p.updatedAt : 0;
  return out;
}
// A booking's palettes, and which one each scene has (strip id → palette id). Damaged data gives less, never an error.
export function palsOf(b) {
  const l = isObj(b) && isObj(b.look) && Array.isArray(b.look.palettes) ? b.look.palettes : [], seen = new Set();
  return l.map(p => tidyPal(p)).filter(p => p && p.id && !seen.has(p.id) && seen.add(p.id));
}
export function linksOf(b) {
  const ids = new Set(palsOf(b).map(p => p.id)), sc = ids.size && isObj(b.look.scenes) ? b.look.scenes : {}, out = {};
  // A key every object already answers to ("constructor", "__proto__") is never a scene.
  for (const k of Object.keys(sc)) if (!(k in out) && typeof sc[k] === 'string' && ids.has(sc[k])) out[k] = sc[k];
  return out;
}
// Its colours, the one that takes most of the frame first. One kept vivid is worked out at full strength.
export function coloursOf(p) {
  if (!isObj(p)) return [];
  const { wheel, scheme, hue, sat, cols } = recipe(p), steps = schemeOf(scheme)[2];
  return cols.map(({ k, r, v }, i) => ({ hex: colourAt(wheel, hue + steps[k], r, v ? 'vivid' : sat), name: colourName(wheel, hue + steps[k], r),
    part: ['Main', 'Second'][i] || 'Accent', share: SHARES[cols.length][i], k, r, v: !!v }));
}
export const hexesOf = p => coloursOf(p).map(c => c.hex);
// The whole palette as ONE background: bands with hard edges, each as wide as its share.
export function gradient(p, dir = '90deg') {
  let at = 0;
  const bands = coloursOf(p).map(c => `${c.hex} ${at ? at + '%' : 0} ${(at += c.share)}%`);
  return bands.length ? `linear-gradient(${typeof dir === 'string' && /^[\w .-]+$/.test(dir) ? dir : '90deg'}, ${bands.join(', ')})` : 'none';
}
// A small strip of the palette that carries its whole style, for a printed sheet.
export const chipStyle = p => `display:inline-block;width:3.6em;height:.8em;vertical-align:middle;border:1px solid #0003;border-radius:2px;background:${gradient(p)};-webkit-print-color-adjust:exact;print-color-adjust:exact;forced-color-adjust:none`;
// "Complementary · muted", "Triadic · vivid · screen wheel".
export function summary(p) {
  if (!isObj(p)) return '';
  const { wheel, scheme, sat } = recipe(p);
  return `${schemeOf(scheme)[1]} · ${sat}${wheel === 'screen' ? ' · screen wheel' : ''}`;
}
// A name for a palette left without one ("Complementary: blue-green"), and a name no other palette has ("Dusk 2").
export function defaultName(p, taken) { const c = coloursOf(p)[0]; return uniqueName(c ? `${schemeOf(p.scheme)[1]}: ${c.name.replace(/ \(.*/, '').toLowerCase()}` : 'Palette', taken); }
export function uniqueName(name, taken) {
  const has = new Set(taken && typeof taken === 'object' && taken[Symbol.iterator] ? taken : []), base = line(name);
  // The number is part of the 80 characters, or tidying would cut it off again.
  for (let n = 1, s = base; ; s = `${cut(base, 79 - String(++n).length).trim()} ${n}`.trim()) if (!has.has(s)) return s;
}

/* ------------------------------ the editor's moves ------------------------------ */
// Each takes a draft (a tidied palette) and gives a new one: nothing is changed in place. The moves on one colour
// (place, lighter, darker, moveUp, moveDown, addTint, removeCol, toggleVivid) take its place in the list, `sel`, and
// give { d, sel }; the others give the draft. A move with nothing to do gives back the very same draft.
const stepsOf = d => schemeOf(d.scheme)[2];
const hueAt = (d, c) => (d.hue + stepsOf(d)[c.k]) % 12;
const asCols = cols => (Array.isArray(cols) ? cols.map(c => (Array.isArray(c) ? { k: c[0], r: c[1], v: !!c[2] } : c)) : []);
export const applyLook = (d, to) => (isObj(to) ? { ...d, ...recipe({ ...to, cols: asCols(to.cols) }) } : d);
export const newDraft = () => ({ name: '', ...applyLook({}, LOOKS[0][1][0][1]), note: '' });
// Another scheme keeps the main colour where it is and starts the rest afresh. `memo` is the editor's, for as long as
// its sheet is open, and IS written to: what a scheme had when it was left comes back when it is chosen again.
export function setScheme(d, key, memo) {
  if (key === d.scheme || !SCHEMES.some(s => s[0] === key)) return d;
  const main = d.cols[0], w = wheelOf(d.wheel), was = isObj(memo) && memo[w + key], cols = startCols(key, main.r);
  if (isObj(memo)) memo[w + d.scheme] = { hue: d.hue, cols: d.cols }; // by wheel: the same places are other colours on the other one
  if (main.v) cols[0].v = true;
  return was ? { ...d, scheme: key, hue: was.hue, cols: was.cols } : { ...d, scheme: key, hue: hueAt(d, main), cols };
}
// The other wheel: the same positions, turned so the main colour lands on the hue nearest to it in real colour.
const angle = hex => { const [r, g, b] = rgb(hex), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); return !d ? 0 : 60 * (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4); };
export function setWheel(d, wheel) {
  wheel = wheelOf(wheel); if (wheel === wheelOf(d.wheel)) return d;
  const main = d.cols[0], a = angle(WHEELS[wheelOf(d.wheel)][hueAt(d, main)][1]), gap = ([, hex]) => Math.abs(((angle(hex) - a + 540) % 360) - 180);
  const to = WHEELS[wheel].reduce((best, x, i, all) => (gap(x) < gap(all[best]) ? i : best), 0);
  return { ...d, wheel, hue: (to - stepsOf(d)[main.k] + 12) % 12 };
}
export const setStrength = (d, key) => (STRENGTHS.some(s => s[0] === key) && key !== d.sat ? { ...d, sat: key } : d);
// A tap on a cell of the wheel. A cell that holds a colour only selects it. Any other takes the selected colour: on
// another hue the whole scheme turns with it, and a colour of its hue already on that ring changes rings with it.
export function place(d, sel, hue, ring) {
  hue = wrap(hue); ring = ringOf(ring); if (!d.cols[sel]) sel = 0;
  const on = d.cols.findIndex(c => hueAt(d, c) === hue && c.r === ring), me = d.cols[sel];
  if (on >= 0) return { d, sel: on };
  return { d: { ...d, hue: (hue - stepsOf(d)[me.k] + 12) % 12, cols: d.cols.map(c => (c === me ? { ...c, r: ring } : c.k === me.k && c.r === ring ? { ...c, r: me.r } : c)) }, sel };
}
const free = (d, c, r) => !!RINGS[r] && !d.cols.some(x => x.k === c.k && x.r === r);
// Lighter (+1, towards the middle) or darker (-1, towards the rim): the next ring no colour of the same hue is on.
function shift(d, sel, by) {
  const c = d.cols[sel]; let r = c ? c.r + by : -1;
  while (c && RINGS[r] && !free(d, c, r)) r += by;
  return { d: c && free(d, c, r) ? { ...d, cols: d.cols.map(x => (x === c ? { ...x, r } : x)) } : d, sel };
}
export const lighter = (d, sel) => shift(d, sel, 1);
export const darker = (d, sel) => shift(d, sel, -1);
// More or less of the frame: a colour's share comes from its place in the list.
function swap(d, sel, to) {
  const cols = [...d.cols]; if (!cols[sel] || !cols[to]) return { d, sel };
  [cols[sel], cols[to]] = [cols[to], cols[sel]];
  return { d: { ...d, cols }, sel: to };
}
export const moveUp = (d, sel) => swap(d, sel, sel - 1);
export const moveDown = (d, sel) => swap(d, sel, sel + 1);
// A tint or shade: the nearest free ring of the colour's hue, the lighter side first. It joins the end of the list.
export function addTint(d, sel) {
  const c = d.cols[sel], r = c && d.cols.length < MAX ? [1, -1, 2, -2, 3, -3, 4, -4].map(i => c.r + i).find(x => free(d, c, x)) : undefined;
  return r === undefined ? { d, sel } : { d: { ...d, cols: [...d.cols, { k: c.k, r }] }, sel: d.cols.length };
}
// A hue of the scheme never loses its last colour.
export function removeCol(d, sel) {
  const c = d.cols[sel], cols = d.cols.filter(x => x !== c);
  return c && cols.some(x => x.k === c.k) ? { d: { ...d, cols }, sel: Math.min(sel, cols.length - 1) } : { d, sel };
}
// Keeping one colour vivid means nothing when they all are.
export function toggleVivid(d, sel) {
  const c = d.cols[sel];
  return c && d.sat !== 'vivid' ? { d: { ...d, cols: d.cols.map(x => (x !== c ? x : c.v ? { k: c.k, r: c.r } : { ...c, v: true })) }, sel } : { d, sel };
}
// Which moves would do something to the selected colour: asked of the moves themselves, so the two cannot disagree.
export function canDo(d, sel) {
  const does = move => move(d, sel).d !== d;
  return { lighter: does(lighter), darker: does(darker), up: does(moveUp), down: does(moveDown), add: does(addTint), remove: does(removeCol), vivid: does(toggleVivid) };
}

/* ------------------------------ the crew link ------------------------------ */
// What a link carries of a palette: its name and its recipe, never its id, its note or its times. (The link adds a
// key to each, below; two palettes are compared by what this gives, so the key is not in it.)
export function toLink(p) {
  if (!isObj(p)) return null;
  const { wheel, ...rest } = recipe(p);
  return { name: line(p.name), ...(wheel === 'screen' && { wheel }), ...rest };
}
// Which palette is which, from one link to the next: the sender's link gives each palette a key made from its id (one
// that came from someone else's link keeps the key it came with: js/crew-link.js), and whoever adds the link keeps the
// key on the palette it makes (js/share-import.js). The id itself never leaves: the key
// is two sums over the id's characters, each seven characters in base 36, so 14 characters of 0-9 and a-z. The same
// id gives the same key every time, also after the palette was renamed, recoloured and given to other scenes, and a
// palette made anew has another. '' for what is no id. Stored format: a sum changed here would make every palette
// that a link made before a stranger to the next link, so this is never changed.
export function linkKey(id) {
  if (typeof id !== 'string' || !id) return '';
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < id.length; i++) { const c = id.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [a, b].map(n => (n >>> 0).toString(36).padStart(7, '0')).join('');
}
// The key a palette has, in a link or stored: 6 to 24 characters of 0-9 and a-z (room for another way of making
// one), or '' for anything else. js/share-data.js lets the same through, by a test of its own.
export const keyOf = p => (isObj(p) && typeof p.key === 'string' && /^[0-9a-z]{6,24}$/.test(p.key) ? p.key : '');
// A palette read from a link, or null when it is not one this version can draw.
export function fromLink(x) {
  const r = isObj(x) ? recipe(x, true) : null;
  return r && { name: line(x.name), ...r };
}
