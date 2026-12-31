// Colour palettes, the half that touches the page: the card of a booking's palettes with its colour script, the editor
// with its colour wheel, the sheet that gives a palette to scenes, and what the stripboard, the shot list and the
// printed board show of them. Every colour, and every move the editor makes, comes from js/palette-core.js.
// A booking keeps them in booking.look = { palettes, scenes: { strip id: palette id }, updatedAt }. Which palette a
// scene has is kept there and not on its strip: js/board.js drops every strip field it does not know, so a device
// still on an older version would erase it with its next change to the board. Loaded on first use.
import { h, sheet, toast, uid, announce, nodes, redrawKeeping, fmtShort } from './util.js';
import { icon } from './icons.js';
import * as U from './util.js';
import { byId, update, canChange, db } from './store.js';
import { boardOf, ieOf, dnOf } from './board.js';
import { WHEELS, SCHEMES, STRENGTHS, LOOKS, colourAt, colourName, inkOn, tidyPal, palsOf, linksOf, coloursOf, gradient, chipStyle, summary, defaultName, uniqueName,
  newDraft, applyLook, setScheme, setWheel, setStrength, place, lighter, darker, moveUp, moveDown, addTint, removeCol, toggleVivid, canDo } from './palette-core.js';

const current = b => byId('bookings', b.id) || b;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const holdDel = (el, ...a) => (U.holdDelete ? U.holdDelete(el, ...a) : el); // util.js 1.7.1: an older shell has the editor's Delete
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const lower = s => s.toLowerCase();
const fill = css => `background:${css}`; // only ever given what palette-core.js worked out
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const scenesOf = b => boardOf(b).list.filter(x => x.type === 'scene');
const tod = x => x.tod || (dnOf(x) === 'night' ? 'NIGHT' : 'DAY');
// A palette is never shown without a name: one stored without gets the name it would be saved under.
const named = p => (p.name ? p : { ...p, name: defaultName(p) });
const palsFor = b => palsOf(b).map(named);
// "Complementary · muted" inside a sentence: "complementary, muted".
const spoken = p => lower(summary(p)).replace(/ · /g, ', ');

/* ---------------------------------- saving ---------------------------------- */
// The look as it is written to. What is stored may be missing or damaged (a list where the links should be keeps
// nothing through a save), and every other key of it stays: a later version may have put it there.
function lookFor(x) {
  if (!isObj(x.look)) x.look = {};
  if (!Array.isArray(x.look.palettes)) x.look.palettes = [];
  if (!isObj(x.look.scenes)) x.look.scenes = {};
  return x.look;
}
// Every change to a booking's palettes goes through here. fn changes the stored booking, or returns false when there
// is nothing to change. What comes back is whether something was WRITTEN: update() says true whenever Vdex is not
// read-only, and a "Saved" must not follow a change that did not happen. The look gets a time of its own, so a sync
// with another device keeps the palettes made here (mergeBooking in js/store.js).
function write(b, fn) {
  let wrote = false;
  return update(d => {
    const x = d.bookings.find(y => y.id === b.id); if (!x || fn(x) === false) return;
    lookFor(x).updatedAt = x.updatedAt = Date.now(); wrote = true;
  }) !== false && wrote;
}
const linksIn = x => (isObj(x.look) && isObj(x.look.scenes) ? x.look.scenes : {});
const linkOf = (sc, id) => (has(sc, id) ? sc[id] : undefined);
// A strip id that can be a key of the links: not a name every object already answers to ("constructor").
const keyOk = id => typeof id === 'string' && !!id && !(id in {});
// Housekeeping on a write to the links, never needed to read them right: a link whose scene has left the board or
// whose palette is gone is dropped, so the list does not grow with every script that replaces the scenes.
function sweep(x) {
  const sc = x.look.scenes, strips = new Set(scenesOf(x).map(s => s.id)), pals = new Set(palsOf(x).map(p => p.id));
  for (const k of Object.keys(sc)) if (!strips.has(k) || !pals.has(sc[k])) delete sc[k];
}
// The draft becomes a stored palette: over what is stored under that id, so a field a later version added survives.
// Left without a name it gets one from its scheme and main colour; a name another palette has gets a number.
// What the editor did not change is left exactly as it is stored. The name: a palette from a crew link may have the
// name of one of this booking's own; the next link finds it by its key (or, without one, by its name) and writes the
// link's name on it again. The colours: a scheme, a strength
// or a wheel of a later Vdex is read here as one this version knows, and writing that back would be the end of it.
function savePal(b, draft, id) {
  return write(b, x => {
    const look = lookFor(x), at = look.palettes.findIndex(p => isObj(p) && p.id === id), taken = palsOf(x).filter(p => p.id !== id).map(p => p.name), t = tidyPal({ ...draft, id });
    const old = at >= 0 ? look.palettes[at] : null, was = old && tidyPal(old), { wheel, scheme, hue, sat, cols, ...rest } = t;
    if (!(was && t.name && t.name === was.name)) t.name = rest.name = t.name ? uniqueName(t.name, taken) : defaultName(t, taken);
    const same = was && JSON.stringify([wheel, scheme, hue, sat, cols]) === JSON.stringify([was.wheel, was.scheme, was.hue, was.sat, was.cols]);
    const next = { ...old, ...(same ? rest : t), updatedAt: Date.now() };
    if (at >= 0) look.palettes[at] = next; else look.palettes.push(next);
  });
}
// Its scenes keep their links: in a team the palette can come back with a colleague's edit, and its scenes with it.
// A link to a palette that is gone shows nothing.
const dropPal = (b, id) => write(b, x => {
  const l = isObj(x.look) && Array.isArray(x.look.palettes) ? x.look.palettes : [], keep = l.filter(p => !(isObj(p) && p.id === id));
  if (keep.length === l.length) return false;
  lookFor(x).palettes = keep;
});
// One scene's palette ('' for none) → whether it wrote. The palette and the scene must both be the booking's.
export function linkScene(b, stripId, palId) {
  return write(b, x => {
    const now = linkOf(linksIn(x), stripId);
    if (!keyOk(stripId) || (palId ? now === palId || !palsOf(x).some(p => p.id === palId) || !scenesOf(x).some(s => s.id === stripId) : now === undefined)) return false;
    const look = lookFor(x);
    if (palId) look.scenes[stripId] = palId; else delete look.scenes[stripId];
    sweep(x);
  });
}
// The links by scene number (the first strip of each number), for a board whose scenes are about to be replaced: the
// new strips have new ids, and the same scenes of the next draft of the script keep their colours.
export function sceneNumbers(b) {
  b = current(b);
  const links = linksOf(b), out = new Map(), seen = new Set();
  for (const s of scenesOf(b)) { if (!s.scene || seen.has(s.scene)) continue; seen.add(s.scene); if (has(links, s.id)) out.set(s.scene, links[s.id]); }
  return out;
}
export function relinkByNumber(b, map) {
  if (!map || typeof map.get !== 'function') return false;
  return write(b, x => {
    const pals = new Set(palsOf(x).map(p => p.id)), sc = linksIn(x), seen = new Set(), todo = [];
    for (const s of scenesOf(x)) {
      if (!s.scene || seen.has(s.scene)) continue; seen.add(s.scene);
      const id = map.get(s.scene); if (keyOk(s.id) && pals.has(id) && linkOf(sc, s.id) !== id) todo.push([s.id, id]);
    }
    if (!todo.length) return false;
    const look = lookFor(x); for (const [k, id] of todo) look.scenes[k] = id;
    sweep(x);
  });
}

/* --------------------------- what other pages show --------------------------- */
const SQUARE = 'display:inline-block;width:1em;height:1em;vertical-align:-.15em;border:1px solid #0003;border-radius:2px;-webkit-print-color-adjust:exact;print-color-adjust:exact;forced-color-adjust:none;background:';
// Everything a page needs to show palettes, built once per draw: the stripboard is drawn again whole after every
// move of a strip, so what a strip asks for is only looked up, and a palette's colours are worked out once.
export function lookup(b) {
  const pals = palsFor(b), byPal = new Map(pals.map(p => [p.id, p])), of = new Map(Object.entries(linksOf(b)).map(([k, id]) => [k, byPal.get(id)]));
  const once = make => { const m = new Map(); return p => { if (!m.has(p.id)) m.set(p.id, make(p)); return m.get(p.id); }; };
  const bar = once(p => fill(gradient(p))), chip = once(chipStyle), at = s => (s ? of.get(s.id) : undefined);
  let byNum = null; // scene number → the palette of the first strip with that number, made when a shot list asks
  const numbered = n => { if (!byNum) { byNum = new Map(); for (const s of scenesOf(b)) if (s.scene && !byNum.has(s.scene)) byNum.set(s.scene, of.get(s.id)); } return byNum.get(String(n)); };
  return {
    pals,
    of: id => of.get(id),
    idOf: id => (of.get(id) || { id: '' }).id,
    band: s => { const p = at(s); return p ? h('span', { class: 'pal-band', 'aria-hidden': 'true', title: p.name, style: bar(p) }) : null; },
    label: s => { const p = at(s); return p ? `, palette ${p.name}` : ''; },
    // the space and the word are for a screen reader, which would otherwise run the heading's words into the palette's
    // name with nothing to say that it is one ("Scene 10 · FISH MARKET Golden hour")
    dots: n => { const p = numbered(n); return p ? h('span', { class: 'pal-of' }, ' ', h('span', { class: 'pal-dots', 'aria-hidden': 'true', style: bar(p) }), h('span', { class: 'sr-only' }, 'palette '), h('span', { class: 'pal-name muted small' }, p.name)) : null; },
    options: pals.length ? [['', 'None'], ...pals.map(p => [p.id, p.name])] : null,
    // Paper has no style sheet of ours to lean on (js/doc-css.js is loaded at the start and stays as it is): sizes and colours are inline.
    printRow: s => { const p = at(s); return p ? h('div', { style: 'margin-top:3px;font-size:.9em' }, h('span', { style: chip(p) }), ' ' + p.name) : null; },
    printSection: () => (pals.length ? h('section', { class: 'cs-sec' }, h('h4', null, 'Colour palettes'), pals.map(p => h('div', { style: 'margin:0 0 8px;break-inside:avoid' },
      h('div', null, h('b', null, p.name), ` · ${summary(p)}`),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:3px 14px;margin-top:3px' }, coloursOf(p).map(c => h('span', { style: 'white-space:nowrap' }, h('span', { style: SQUARE + c.hex }), ` ${c.name} ${c.hex.toUpperCase()}`)))))) : null),
  };
}

/* ---------------------------------- the card ---------------------------------- */
// "Scenes 1, 2, 5A"; `and` for a sentence ("scenes 1, 2 and 5A"). Eight numbers at most, then how many more; scenes
// without a number are among the more. '' with none.
function scenesText(e, word, and) {
  const shown = e.nums.slice(0, 8), more = e.nums.length - shown.length + e.blank;
  if (!shown.length) return more ? `${count(more, word)} without a number` : '';
  const list = and && !more && shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown.join(', ');
  return `${word}${shown.length > 1 || more ? 's' : ''} ${list}${more ? ` and ${more} more` : ''}`;
}
const codesText = (p, e) => [`${p.name} (${spoken(p)})`, ...coloursOf(p).map(c => `${c.part}: ${c.name} ${c.hex.toUpperCase()}`), p.note && `For: ${p.note}`, e.nums.length > 0 && `Scenes: ${e.nums.join(', ')}`].filter(Boolean).join('\n');
function copyCodes(p, e) {
  const failed = () => toast('Could not copy: open the palette and copy the codes from there');
  try { navigator.clipboard.writeText(codesText(p, e)).then(() => toast('Copied'), failed); } catch { failed(); } // no clipboard at all on a page that is not secure
}
// The palette as a picture to send or to keep with the grade's references: 1200 × 630, in the page's own colours.
async function savePicture(b, p) {
  const W = 1200, H = 630, pad = 60, wide = W - 2 * pad, cv = h('canvas', { width: W, height: H }), g = cv.getContext('2d');
  if (!g) return toast('Could not make the picture');
  const css = getComputedStyle(document.documentElement), v = (name, or) => css.getPropertyValue(name).trim() || or;
  const ink = v('--text', '#f4efe6'), soft = v('--muted', '#a89f8f'), face = getComputedStyle(document.body).fontFamily || 'sans-serif', cols = coloursOf(p);
  const font = (px, weight = 400) => { g.font = `${weight} ${px}px ${face}`; };
  const fits = (t, max) => g.measureText(t).width <= max;
  // A canvas neither wraps nor clips what is written on it. One line: made smaller down to a floor, then ended with an
  // ellipsis (cut by whole characters). Several: wrapped by word, the last one ended the same way.
  const cut = (t, max) => { if (fits(t, max)) return t; const ch = [...t]; while (ch.length && !fits(ch.join('').trimEnd() + '…', max)) ch.pop(); return ch.join('').trimEnd() + '…'; };
  const line = (t, max, px, floor, weight) => { for (font(px, weight); px > floor && !fits(t, max);) font(--px, weight); return cut(t, max); };
  const wrap = (t, max, most) => { const out = ['']; for (const w of t.split(/\s+/).filter(Boolean)) { const to = out[out.length - 1], next = to ? `${to} ${w}` : w; if (!to || fits(next, max)) out[out.length - 1] = next; else out.push(w); } return out.length > most ? [...out.slice(0, most - 1), cut(out.slice(most - 1).join(' '), max)] : out.map(l => cut(l, max)); };
  const box = (x, y, w, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  g.fillStyle = v('--bg', '#16130f'); g.fillRect(0, 0, W, H);
  g.fillStyle = soft; g.fillText(line(String(b.title || ''), wide, 26, 20, 600), pad, 76);
  g.fillStyle = ink; g.fillText(line(p.name, wide, 64, 36, 800), pad, 148);
  g.fillStyle = soft; font(26); g.fillText(cut(summary(p), wide), pad, 190);
  // the bar, each colour as wide as its share
  g.save(); box(pad, 212, wide, 56, 12); g.clip(); let x = pad;
  for (const c of cols) { const w = wide * c.share / 100; g.fillStyle = c.hex; g.fillRect(x, 212, w + 1, 56); x += w; }
  g.restore();
  // each colour as a block with its part, its name and its code on it, in whichever of black and white reads on it
  const gap = 14, w = (wide - gap * (cols.length - 1)) / cols.length, inner = w - 28, words = cols.flatMap(c => c.name.split(' '));
  let px = 26; for (font(px, 600); px > 15 && !words.every(t => fits(t, inner));) font(--px, 600);
  cols.forEach((c, i) => {
    const bx = pad + i * (w + gap), by = 286;
    g.fillStyle = c.hex; box(bx, by, w, 196, 14); g.fill(); g.strokeStyle = '#00000033'; g.lineWidth = 1; g.stroke();
    g.fillStyle = inkOn(c.hex); font(18, 700); g.fillText(c.part.toUpperCase(), bx + 14, by + 32);
    font(px, 600); wrap(c.name, inner, 3).forEach((l, n) => g.fillText(l, bx + 14, by + 36 + (n + 1) * (px + 5)));
    font(Math.min(26, px + 4), 800); g.fillText(cut(c.hex.toUpperCase(), inner), bx + 14, by + 176);
  });
  if (p.note) { g.fillStyle = ink; font(24); wrap(p.note, wide - 220, 3).forEach((l, n) => g.fillText(l, pad, 524 + n * 32)); }
  g.fillStyle = soft; font(20); g.textAlign = 'right'; g.fillText('Made with Vdex', W - pad, H - 34);
  const blob = await new Promise(done => cv.toBlob(done, 'image/png'));
  if (!blob) return toast('Could not make the picture');
  const file = (lower(p.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'palette') + '.png';
  // The Files app or the share sheet where there is one (js/backup.js), reached only now: a download does everywhere.
  const m = await import('./backup.js').catch(() => null);
  if (m && m.saveOrShare) { if (await m.saveOrShare(blob, file, 'image/png')) toast('Picture saved'); return; }
  const a = h('a', { href: URL.createObjectURL(blob), download: file }); document.body.append(a); a.click(); a.remove(); toast('Picture saved');
}
// A palette made for another job, as the start of a new one here. The copy is its own: nothing ties it to the original,
// nor to the crew link that made the original (without `linked` it keeps no key of a link either: tidyPal).
function copyFrom(b) {
  const others = db.bookings.filter(x => isObj(x) && x.id !== b.id && isObj(x.look)).map(x => [x, palsFor(x)]).filter(([, l]) => l.length).sort(([x], [y]) => String(y.date || '').localeCompare(String(x.date || '')));
  const pick = p => { s.close(); const { id, linked, updatedAt, ...d } = p; openEditor(b, null, { ...d, name: uniqueName(p.name, palsFor(current(b)).map(q => q.name)) }); };
  const s = sheet('Copy a palette from another booking', h('div', { class: 'pal-from' }, others.length
    ? others.map(([x, l]) => [h('h4', null, [x.title || 'Booking without a title', /^\d{4}-\d\d-\d\d$/.test(x.date) && fmtShort(x.date)].filter(Boolean).join(' · ')),
      l.map(p => h('button', { class: 'card tap pal-pick', type: 'button', onclick: () => pick(p) }, h('span', { class: 'pal-bar', 'aria-hidden': 'true', style: fill(gradient(p)) }), h('strong', null, p.name), h('div', { class: 'muted small' }, summary(p))))])
    : h('p', { class: 'muted' }, 'No other booking has a palette yet.')));
}
export function palettesBlock(b) {
  const pals = palsFor(b), links = linksOf(b), scenes = scenesOf(b), by = new Map(pals.map(p => [p.id, { p, nums: [], blank: 0 }]));
  const of = s => (has(links, s.id) ? by.get(links[s.id]) : undefined);
  let linked = 0;
  for (const s of scenes) { const e = of(s); if (!e) continue; linked++; if (!s.scene) e.blank++; else if (!e.nums.includes(s.scene)) e.nums.push(s.scene); }
  for (const e of by.values()) e.nums.sort(natural.compare);
  const elsewhere = db.bookings.some(x => isObj(x) && x.id !== b.id && isObj(x.look) && palsOf(x).length > 0);
  // The colour script: the film from its first scene to its last, each scene as wide as its pages, in its palette.
  const script = () => {
    const down = new Map(), story = [...scenes].sort((x, y) => !x.scene - !y.scene || natural.compare(x.scene, y.scene));
    return [h('h4', null, 'Colour script'), h('p', { class: 'muted small' }, 'Every scene in story order, as wide as its pages.'),
      h('div', { class: 'pal-script', role: 'img', 'aria-label': `Colour script: ${linked} of ${count(scenes.length, 'scene')} ${linked === 1 ? 'has' : 'have'} a palette` }, story.map(s => {
        const e = of(s); if (e && !down.has(e.p.id)) down.set(e.p.id, gradient(e.p, '180deg'));
        return h('span', { class: e ? 'pal-col' : 'pal-col pal-none', title: `Scene ${s.scene || 'without a number'} · ${e ? e.p.name : 'no palette'}`, style: `flex-grow:${Math.max(1, s.eighths)}` + (e ? ';' + fill(down.get(e.p.id)) : '') });
      }))];
  };
  const item = e => {
    const { p } = e, n = coloursOf(p).length;
    return h('div', { class: 'pal-item' },
      holdDel(h('button', { class: 'card tap pal-open', type: 'button', 'data-fk': 'pal-' + p.id, 'aria-label': `${p.name}: ${spoken(p)}, ${count(n, 'colour')}, ${scenesText(e, 'scene', true) || 'no scenes yet'}. Edit`, onclick: () => openEditor(b, p) },
        h('span', { class: 'pal-bar', 'aria-hidden': 'true', style: fill(gradient(p)) }), h('strong', null, p.name),
        h('div', { class: 'muted small' }, `${summary(p)} · ${scenesText(e, 'Scene') || 'No scenes yet'}`), p.note && h('div', { class: 'small pal-note' }, p.note)), 'palette', p.name, () => dropPal(b, p.id)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost small', type: 'button', 'data-fk': 'pal-sc-' + p.id, onclick: () => openScenes(b, p) }, icon('strips'), ' Scenes…'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => copyCodes(p, e) }, icon('copy'), ' Copy colours'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => savePicture(b, p).catch(() => toast('Could not make the picture')) }, icon('picture'), ' Save picture')));
  };
  return h('div', { class: 'card pal-card' },
    h('div', { class: 'card-row wraps' }, h('strong', null, pals.length ? `Colour palettes · ${pals.length}` : 'Colour palettes'),
      h('span', { class: 'pal-adds' },
        h('button', { class: 'btn ghost small', type: 'button', 'data-fk': 'pal-new', onclick: () => openEditor(b, null) }, icon('plus'), ' New palette…'),
        elsewhere && h('button', { class: 'btn ghost small', type: 'button', 'data-fk': 'pal-copy', onclick: () => copyFrom(b) }, icon('copy'), ' Copy from another booking…'))),
    !pals.length && h('p', { class: 'muted small' }, 'Settle the look before the shoot: build a palette on the colour wheel, name it for the mood it carries, and give it to the scenes it belongs to. The stripboard then shows each scene’s colours, and so does the shot list where its shots are sorted by scene.'),
    linked > 0 && script(),
    pals.length > 0 && h('div', { class: 'pal-list' }, [...by.values()].map(item)));
}

/* ---------------------------------- the wheel ---------------------------------- */
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs, ...kids) => { const el = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] != null && attrs[k] !== false) el.setAttribute(k, attrs[k]); el.append(...kids.flat(Infinity).filter(k => k != null && k !== false)); return el; };
// The rings' edges from the rim to the white middle, in the wheel's own units (it is drawn 424 across), and the
// middle of each ring, where its dots sit. On the rim ring they sit in the inner third, clear of the hue's name.
const EDGE = [200, 166, 132, 98, 64, 30], DOT = EDGE.slice(0, 5).map((e, i) => (i ? (e + EDGE[i + 1]) / 2 : EDGE[1] + 7));
// Yellow at the top, then clockwise: hue 2 (green) is to its right.
const xy = (hue, r) => { const a = hue * Math.PI / 6; return `${(r * Math.sin(a)).toFixed(1)} ${(-r * Math.cos(a)).toFixed(1)}`; };
const cellPath = (hue, ring) => { const o = EDGE[ring], n = EDGE[ring + 1]; return `M${xy(hue - .5, o)}A${o} ${o} 0 0 1 ${xy(hue + .5, o)}L${xy(hue + .5, n)}A${n} ${n} 0 0 0 ${xy(hue - .5, n)}Z`; };
// Whether the browser would show a focus ring there: after a key, not after a tap.
const ringed = el => { try { return el.matches(':focus-visible'); } catch { return true; } };
// The wheel for a draft: 60 cells, the hue names round the rim, the scheme's shape and a numbered dot on each colour.
// tap(hue, ring) is told which cell was chosen, by a tap or by Enter. → [the svg, a function that puts the focus ring
// round the cell that has the focus, or takes it away]
function wheelOf(d, sel, tap) {
  const cols = coloursOf(d), steps = SCHEMES.find(x => x[0] === d.scheme)[2], hueOf = c => (d.hue + steps[c.k]) % 12, held = new Set(cols.map(c => hueOf(c) * 5 + c.r));
  const home = hueOf(cols[sel]) * 5 + cols[sel].r, defs = svg('defs'), cells = [], names = [];
  for (let hue = 0; hue < 12; hue++) {
    for (let r = 0; r < 5; r++) cells.push(svg('path', { class: 'pal-cell', d: cellPath(hue, r), fill: colourAt(d.wheel, hue, r, d.sat), 'data-h': hue, 'data-r': r, role: 'button', tabindex: hue * 5 + r === home ? 0 : -1, 'aria-label': colourName(d.wheel, hue, r), 'aria-pressed': String(held.has(hue * 5 + r)) }));
    // The lower half's names run the other way round their arc, so none is upside down.
    const under = hue > 3 && hue < 9, R = under ? 196 : 187.5, name = svg('textPath', { href: '#pal-rim-' + hue, startOffset: '50%' }); name.textContent = WHEELS[d.wheel][hue][0];
    defs.append(svg('path', { id: 'pal-rim-' + hue, d: under ? `M${xy(hue + .5, R)}A${R} ${R} 0 0 0 ${xy(hue - .5, R)}` : `M${xy(hue - .5, R)}A${R} ${R} 0 0 1 ${xy(hue + .5, R)}` }));
    names.push(svg('text', { class: 'pal-rim', 'font-size': 11.5, 'text-anchor': 'middle', fill: inkOn(colourAt(d.wheel, hue, 0, d.sat)) }, name));
  }
  // The scheme's shape, drawn through its hues at the main colour's ring: the spoke for one hue, an arc for
  // neighbours, a line through the middle for opposites, a closed shape for three or four.
  const R = DOT[cols[0].r], hues = steps.map(st => (d.hue + st) % 12);
  const shape = hues.length === 1 ? `M${xy(hues[0], DOT[0])}L${xy(hues[0], DOT[4])}` : d.scheme === 'analogous' ? `M${xy(d.hue - 1, R)}A${R} ${R} 0 0 1 ${xy(d.hue + 1, R)}`
    : 'M' + [...hues].sort((a, b) => a - b).map(x => xy(x, R)).join('L') + (hues.length > 2 ? 'Z' : '');
  // A dot takes the taps that land on it, as its colour's cell (its circles, out to the dark line round it): a dot on
  // the rim ring reaches over the next ring, and a tap there would otherwise move the selected colour to that cell
  // instead of picking this one.
  const dot = (c, i) => { const [cx, cy] = xy(hueOf(c), DOT[c.r]).split(' '), r = i === sel ? 14 : 10.5, mine = { 'data-h': hueOf(c), 'data-r': c.r, 'pointer-events': 'all' };
    return [svg('circle', { cx, cy, r: r + 2.2, fill: 'none', stroke: '#000', 'stroke-width': 1.4, opacity: .75, ...mine }), svg('circle', { cx, cy, r, fill: c.hex, stroke: '#fff', 'stroke-width': 3, ...mine }),
      svg('text', { x: cx, y: cy, class: 'pal-n', 'font-size': i === sel ? 16 : 13, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: inkOn(c.hex) }, String(i + 1))]; };
  // The ring round the cell that has the keyboard focus is a path of its own, drawn last. An outline on a path is a
  // rectangle, and bringing the focused cell to the front would take its focus away.
  const ring = svg('path', { class: 'pal-focus', 'aria-hidden': 'true' });
  const show = (on = true) => { const c = on && document.activeElement; if (c && c.parentNode === el && c.classList.contains('pal-cell') && ringed(c)) ring.setAttribute('d', c.getAttribute('d')); else ring.removeAttribute('d'); };
  // (The editor listens for the focus and calls show: a focus listener on the svg itself makes Chromium count the
  // whole wheel as a tab stop of its own, ahead of its cells.)
  const el = svg('svg', { class: 'pal-wheel', viewBox: '-212 -212 424 424', role: 'group', 'aria-label': 'Colour wheel. Arrow keys move, Enter chooses' }, defs, cells,
    svg('circle', { r: EDGE[5] - 1, fill: '#fff' }),
    svg('g', { 'aria-hidden': 'true', 'pointer-events': 'none' }, names,
      svg('path', { d: shape, fill: 'none', stroke: '#000', 'stroke-width': 5.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: .55 }),
      svg('path', { d: shape, fill: 'none', stroke: '#fff', 'stroke-width': 2.6, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': '7 5' }),
      cols.map((c, i) => i !== sel && dot(c, i)), dot(cols[sel], sel)), // the selected one last: on top where two overlap
    ring);
  const cellOf = e => (e.target.closest ? e.target.closest('[data-h]') : null); // a cell, or the dot of the colour on it
  // A dot cannot hold the keyboard focus, and a press on it would leave the focus on the sheet: its colour's cell takes
  // it, as when the cell itself was pressed, so the arrow keys and Tab go on from that colour.
  el.addEventListener('click', e => { const c = cellOf(e); if (!c) return; const cell = cells[+c.dataset.h * 5 + +c.dataset.r]; if (c !== cell) cell.focus({ preventScroll: true }); tap(+c.dataset.h, +c.dataset.r); });
  // One listener for the whole wheel: ← → round the hues, ↑ towards the rim, ↓ towards the middle, Enter or Space
  // chooses. Each key stops here: Space would scroll the sheet, and the arrows belong to nothing else while a cell has them.
  el.addEventListener('keydown', e => {
    const c = cellOf(e), step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], choose = e.key === 'Enter' || e.key === ' ';
    if (!c || (!step && !choose)) return;
    e.preventDefault(); e.stopPropagation();
    if (choose) return tap(+c.dataset.h, +c.dataset.r);
    const to = cells[((+c.dataset.h + step[0] + 12) % 12) * 5 + Math.max(0, Math.min(4, +c.dataset.r + step[1]))];
    if (to !== c) { c.setAttribute('tabindex', -1); to.setAttribute('tabindex', 0); to.focus(); }
  });
  return [el, show];
}

/* ---------------------------------- the editor ---------------------------------- */
const WHEEL_KINDS = [['paint', 'Painter’s wheel', 'Red, yellow and blue, as paint mixes: for sets, wardrobe and props.'], ['screen', 'Screen wheel', 'Red, green and blue, as light mixes: what a grading wheel and a vectorscope show.']];
// A chosen-one-of row: the arrow keys move between its buttons through the handler every such group in the app
// shares (js/rolodex.js), so it has none of its own; Enter or Space choose through the click.
const chips = (label, list, now, pick) => h('div', { class: 'pal-chips', role: 'radiogroup', 'aria-label': label },
  list.map(([key, text]) => h('button', { class: 'pal-chip', type: 'button', role: 'radio', 'aria-checked': String(key === now), tabindex: key === now ? 0 : -1, onclick: () => pick(key) }, text)));
// Where the focus goes once the page has drawn itself again after a save (its redraw is a microtask): the palette's
// own button, or New palette when it is gone.
const focusAfter = id => setTimeout(() => { const el = (id && document.querySelector(`[data-fk="${CSS.escape('pal-' + id)}"]`)) || document.querySelector('[data-fk="pal-new"]'); if (el) el.focus(); }, 0);
const partOf = i => (i > 1 ? `Colour ${i + 1}` : i ? 'Second colour' : 'Main colour');
// pal: the palette to change, or null for a new one, which starts from `start` (a palette copied from elsewhere) or
// from the first look. Everything works on a draft; nothing is stored until Save.
export function openEditor(b, pal, start) {
  b = current(b);
  const stored = isObj(pal) && typeof pal.id === 'string' && pal.id ? named(tidyPal(pal)) : null, from = stored ? null : tidyPal(start);
  let draft = stored || (from ? (({ id, linked, updatedAt, ...d }) => d)(from) : newDraft());
  let sel = 0, set = 0, look = stored || from ? null : '0 0', lookName = '', dirty = false, showRing = () => {};
  // What a scheme had when it was left, and where the other wheel stood, so a tap on the wrong chip loses nothing.
  // Both are forgotten as soon as a colour is moved: after that, going back would undo the move instead.
  const memo = {}; let turned = {};
  const forget = () => { for (const k of Object.keys(memo)) delete memo[k]; turned = {}; };
  const body = h('div', { class: 'pal-editor' });
  const nameNow = () => lower(coloursOf(draft)[sel].name);
  const changed = (next, to, said, keep) => { if (next === draft && to === sel) return; if (next !== draft) { dirty = true; if (!keep) forget(); } draft = next; sel = Math.min(to, next.cols.length - 1); draw(); announce(said()); };
  // a move on the selected colour: every one of them gives { d, sel }
  const move = (fn, said) => { const out = fn(draft, sel); changed(out.d, out.sel, said); };
  const tap = (hue, ring) => { const out = place(draft, sel, hue, ring), moved = out.d !== draft; changed(out.d, out.sel, () => (moved ? `${partOf(sel)}: ${nameNow()}` : `Colour ${sel + 1} selected: ${nameNow()}`)); };
  const pickLook = (si, li) => {
    const [name, recipe] = LOOKS[si][1][li];
    let next = applyLook(draft, recipe);
    if (!draft.name.trim() || draft.name === lookName) next = { ...next, name }; // the look's name, unless the palette already has one of its own
    lookName = name; look = `${si} ${li}`; dirty = true; forget(); draft = next; sel = 0; draw(); announce(`${name}: ${count(next.cols.length, 'colour')}`);
  };
  const pickScheme = key => { const next = setScheme(draft, key, memo); turned = {}; changed(next, 0, () => `${SCHEMES.find(x => x[0] === key)[1]}: ${count(next.cols.length, 'colour')}`, true); };
  const pickWheel = key => {
    if (key === draft.wheel) return;
    const back = turned[key]; turned[draft.wheel] = draft.hue;
    let next = setWheel(draft, key); if (back != null && next !== draft) next = { ...next, hue: back }; // back where it was: the nearest hue is not always the one it came from
    changed(next, sel, () => `${WHEEL_KINDS.find(x => x[0] === key)[1]}. ${partOf(sel)}: ${nameNow()}`, true);
  };
  // A tool that was pressed stays under the finger: the rows above the tools come and go with its own press, so the
  // sheet is scrolled by however far the tool moved. A second tap in the same place then presses the same tool again.
  const tool = (mark, text, ok, fn, pressed) => h('button', { class: 'btn ghost small', type: 'button', 'aria-disabled': ok ? null : 'true', 'aria-pressed': pressed == null ? null : String(pressed), onclick: e => {
    if (!ok) return;
    const top = e.currentTarget.getBoundingClientRect().top; fn();
    const now = [...body.querySelectorAll('.pal-tools .btn')].find(x => x.textContent.trim() === text);
    if (now && body.parentNode) body.parentNode.scrollTop += now.getBoundingClientRect().top - top;
  } }, icon(mark), ' ' + text);
  const build = () => {
    const d = draft, cols = coloursOf(d), can = canDo(d, sel), [wheel, show] = wheelOf(d, sel, tap);
    showRing = show;
    return nodes(
      !stored && h('div', { class: 'pal-looks' }, h('div', { class: 'pal-label' }, 'Start from a look'),
        chips('Sets of looks', LOOKS.map(([name], i) => [i, name]), set, i => { if (i !== set) { set = i; draw(); } }),
        h('div', { class: 'pal-look-grid' }, LOOKS[set][1].map(([name, recipe], i) => h('button', { class: 'pal-look', type: 'button', 'aria-pressed': String(look === `${set} ${i}`), onclick: () => pickLook(set, i) },
          h('span', { class: 'pal-bar', 'aria-hidden': 'true', style: fill(gradient(applyLook({}, recipe))) }), h('span', null, name))))),
      h('div', null, h('div', { class: 'pal-label' }, 'Colour scheme'), chips('Colour scheme', SCHEMES, d.scheme, pickScheme), h('p', { class: 'muted small' }, SCHEMES.find(x => x[0] === d.scheme)[3])),
      h('div', null, h('div', { class: 'pal-label' }, 'Colour wheel'), chips('Colour wheel', WHEEL_KINDS, d.wheel, pickWheel), h('p', { class: 'muted small' }, WHEEL_KINDS.find(x => x[0] === d.wheel)[2])),
      wheel,
      h('p', { class: 'muted small' }, 'Tap a dot to pick a colour, then tap where it should go. A new hue turns the whole scheme; a lighter or darker ring moves only that colour.'),
      h('div', { class: 'pal-bar pal-bar-big', 'aria-hidden': 'true', style: fill(gradient(d)) }),
      h('div', null, h('div', { class: 'pal-label' }, 'Colour strength'), chips('Colour strength', STRENGTHS, d.sat, key => changed(setStrength(draft, key), sel, () => `${STRENGTHS.find(x => x[0] === key)[1]}. ${partOf(sel)}: ${nameNow()}`, true)),
        h('p', { class: 'muted small' }, 'How saturated the colours are. Vivid is the pure colour; each step down sits closer to grey.')),
      h('div', null, h('div', { class: 'pal-label' }, 'Colours'),
        h('div', { class: 'pal-rows' }, cols.map((c, i) => h('button', { class: 'pal-row', type: 'button', 'aria-pressed': String(i === sel), onclick: () => changed(draft, i, () => `Colour ${i + 1} selected: ${lower(c.name)}`) },
          h('span', { class: 'pal-num' }, String(i + 1)), h('span', { class: 'pal-sq', 'aria-hidden': 'true', style: fill(c.hex) }),
          h('span', { class: 'pal-what' }, h('strong', null, c.name), h('span', { class: 'muted small' }, [c.part, c.v && 'kept vivid', c.hex.toUpperCase()].filter(Boolean).join(' · ')))))),
        // A tool that cannot act stays in reach of the keyboard and says so (aria-disabled): a disabled button would
        // drop the focus out of the sheet the moment its own press made it unavailable.
        h('div', { class: 'pal-tools', role: 'group', 'aria-label': `Colour ${sel + 1}` },
          tool('sun', 'Lighter', can.lighter, () => move(lighter, () => `${partOf(sel)}: ${nameNow()}`)),
          tool('moon', 'Darker', can.darker, () => move(darker, () => `${partOf(sel)}: ${nameNow()}`)),
          tool('up', 'More of the frame', can.up, () => move(moveUp, () => `${nameNow()}: now ${lower(partOf(sel))}`)),
          tool('down', 'Less of the frame', can.down, () => move(moveDown, () => `${nameNow()}: now ${lower(partOf(sel))}`)),
          tool('plus', 'Tint or shade', can.add, () => move(addTint, () => `Colour ${sel + 1} added: ${nameNow()}`)),
          tool('star', 'Keep vivid', can.vivid, () => move(toggleVivid, () => `${nameNow()}: ${draft.cols[sel].v ? 'kept vivid' : 'follows the colour strength again'}`), !!d.cols[sel].v),
          tool('close', 'Remove', can.remove, () => move(removeCol, () => `Removed. Colour ${sel + 1} selected: ${nameNow()}`))),
        h('p', { class: 'muted small' }, 'The bar is a balance to aim for: the main colour leads and each one after it takes less. Move a colour up or down to change its share.')),
      h('div', { class: 'field' }, h('label', { for: 'pal-name' }, 'Name'),
        h('input', { id: 'pal-name', type: 'text', maxlength: 80, autocomplete: 'off', placeholder: 'e.g. Harbour at night', value: d.name, oninput: e => { draft = { ...draft, name: e.target.value }; dirty = true; } })),
      h('div', { class: 'field' }, h('label', { for: 'pal-note' }, 'What it is for'),
        h('textarea', { id: 'pal-note', rows: 2, maxlength: 600, placeholder: 'The mood, and where it belongs: wardrobe, the set, the light, the grade', value: d.note, oninput: e => { draft = { ...draft, note: e.target.value }; dirty = true; } }),
        h('small', { class: 'muted' }, 'A crew link never carries this note. Copy colours and Save picture include it.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => save(false) }, 'Save'),
        stored && h('button', { class: 'btn ghost', type: 'button', onclick: () => save(true) }, icon('copy'), ' Save as a copy'),
        stored && h('button', { class: 'btn danger', type: 'button', onclick: remove }, 'Delete')));
  };
  // The body is built whole and put in with one call, so the sheet keeps its scroll place, and the control that had
  // the focus gets it back. One that is gone (it never is, but a later change might make it so) leaves the focus on
  // the selected colour's row rather than outside the sheet.
  const draw = () => {
    const inside = body.contains(document.activeElement);
    redrawKeeping(body, () => body.replaceChildren(...build()));
    if (inside && !body.contains(document.activeElement)) { const row = body.querySelector('.pal-row[aria-pressed=true]'); if (row) row.focus({ preventScroll: true }); }
    showRing();
  };
  // Save as a copy leaves the stored palette as it was and makes a second one of the draft, which is this booking's own:
  // of a palette that came from a crew link, the copy has neither the link's mark nor, without it, the link's key.
  const save = copy => {
    if (!canChange()) return;
    const id = stored && !copy ? stored.id : uid(), { linked, ...own } = draft;
    if (!savePal(b, copy ? own : draft, id)) return;
    sh.close(); toast('Palette saved'); focusAfter(id);
  };
  const remove = () => {
    if (!confirm(`Delete the palette “${stored.name}”? The scenes that have it will have none.`) || !canChange()) return;
    const wrote = dropPal(b, stored.id);
    sh.close(); if (wrote) toast('Palette deleted'); focusAfter('');
  };
  // The ring follows the focus as it moves in the wheel, and goes when the focus leaves it.
  body.addEventListener('focusin', () => showRing()); body.addEventListener('focusout', () => showRing(false));
  body.replaceChildren(...build());
  const sh = sheet(stored ? stored.name : 'New colour palette', body, { dismissOnBackdrop: false });
  // Escape closes a sheet (js/util.js), which here would throw the palette away: it asks first, and a key that was
  // answered "no" is marked as used, which that handler respects.
  sh.el.addEventListener('keydown', e => { if (e.key === 'Escape' && dirty && !confirm('Close without saving this palette?')) e.preventDefault(); });
  // A press beside the sheet does not close it, but it takes the focus out of the sheet, and the listener above hears
  // a key only while the focus is inside: the sheet takes the focus back, so the Escape after such a press still asks.
  // (On the click, not on the press: a box that was being typed in still loses the focus, and a phone puts its keyboard
  // away. And only when the focus has left: a drag that selects the name and ends beside the sheet is a click there too.)
  // The right and the middle button are no click, and take the focus away just the same.
  for (const press of ['click', 'auxclick', 'contextmenu']) sh.el.parentNode.addEventListener(press, e => { if (e.target === e.currentTarget && !sh.el.contains(document.activeElement)) { sh.el.tabIndex = -1; sh.el.focus({ preventScroll: true }); } });
  return sh;
}

/* ---------------------------------- scenes ---------------------------------- */
// Which scenes have this palette: a tick list of the whole board, with buttons that tick a set at once. Only the
// boxes that were changed are written, so what a colleague or another device gave other scenes meanwhile is kept.
export function openScenes(b, pal) {
  b = current(b);
  const p = isObj(pal) && pal.id ? named(tidyPal(pal)) : null; if (!p) return;
  const scenes = scenesOf(b), links = linksOf(b), names = new Map(palsFor(b).map(q => [q.id, q.name])), body = h('div', { class: 'pal-scenes' });
  const was = new Set(scenes.filter(x => has(links, x.id) && links[x.id] === p.id).map(x => x.id)), on = new Set(was);
  // The sets, in the order the board first has them; one that has day and night scenes is offered as two.
  const sets = new Map(); for (const x of scenes) sets.set(x.set, [...(sets.get(x.set) || []), x]);
  const groups = [[`All scenes · ${scenes.length}`, scenes]];
  if (sets.size > 1) for (const [name, list] of sets) {
    const day = list.filter(x => dnOf(x) === 'day'), night = list.filter(x => dnOf(x) === 'night');
    if (day.length && night.length) groups.push([`${name || 'No set'} · day · ${day.length}`, day], [`${name || 'No set'} · night · ${night.length}`, night]);
    else groups.push([`${name || 'No set'} · ${list.length}`, list]);
  }
  const draw = () => redrawKeeping(body, () => body.replaceChildren(...nodes(
    h('div', { class: 'pal-label' }, 'Several at once:'),
    h('div', { class: 'pal-several' }, groups.map(([text, list]) => { const all = list.every(x => on.has(x.id));
      return h('button', { class: 'btn ghost small', type: 'button', 'aria-pressed': String(all), onclick: () => { for (const x of list) if (all) on.delete(x.id); else on.add(x.id); draw(); } }, text); })),
    h('div', { class: 'pal-checks' }, scenes.map(x => { const other = has(links, x.id) && links[x.id] !== p.id && names.get(links[x.id]);
      return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on.has(x.id), onchange: e => { if (e.target.checked) on.add(x.id); else on.delete(x.id); draw(); } }),
        h('span', null, [x.scene || '—', ieOf(x), tod(x), x.set].filter(Boolean).join(' · '), x.desc && h('em', null, x.desc), other && h('em', null, `now: ${other}`))); })),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save')))));
  const save = () => {
    const ids = scenes.map(x => x.id).filter(id => on.has(id) !== was.has(id));
    if (!ids.length) return sh.close(); // nothing was ticked or unticked
    if (!canChange()) return;
    const wrote = write(b, x => {
      if (!palsOf(x).some(q => q.id === p.id)) return false;
      const sc = linksIn(x), live = new Set(scenesOf(x).map(s => s.id)), todo = ids.filter(id => keyOk(id) && live.has(id) && (on.has(id) ? linkOf(sc, id) !== p.id : linkOf(sc, id) === p.id));
      if (!todo.length) return false;
      const look = lookFor(x); for (const id of todo) if (on.has(id)) look.scenes[id] = p.id; else delete look.scenes[id];
      sweep(x);
    });
    if (!wrote) return;
    const now = current(b), have = linksOf(now), n = scenesOf(now).filter(s => has(have, s.id) && have[s.id] === p.id).length;
    sh.close(); toast(n ? `${count(n, 'scene')} ${n === 1 ? 'has' : 'have'} this palette` : 'No scene has this palette now');
  };
  if (scenes.length) draw(); else body.append(h('p', null, 'There are no scenes yet. Add them on the stripboard, from a script, a shot list or by hand, and give them this palette here.'));
  // The ticks are written only by Save, so a tap beside the sheet does not close it and throw them away. With no
  // scenes there is nothing in it to lose.
  const sh = sheet(`Scenes in “${p.name}”`, body, { dismissOnBackdrop: !scenes.length });
  return sh;
}
