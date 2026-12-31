// The teleprompter's stage: the script, white on black, scrolling at a speed in words a minute past a reading line.
// It knows nothing of logs, takes or storage, so the same stage runs in the prompter over the page (js/prompter.js),
// and in a window of its own on a second screen (prompter.html, js/prompter-screen.js), which never opens the vault.
// Whatever drives it (a tap, a key, a remote, a controlling window) sends it commands (cmd) and hears its state.
//
// The speed is in words a minute: the height a word takes up is measured from the lines that are read aloud, so a
// speed means the same at any text size and on any screen. The reading line sits at a fixed height on the screen; the
// line under it is the current line. Its arrow (the pointer) drags it up or down over the script, which stays where it
// is (the line beside it then is the one being read; at the very top of the script the first line goes with it, so
// nothing is skipped); it has a highlight bar that switches on and off, the arrow alone, with a thin line, or hidden,
// in a colour and a strength, and a lock. A mouse wheel or a trackpad
// scrolls the text as on a web page (and while it runs, the scroll holds while it does and carries on from there), unless
// that is switched off. Mirror and upside down turn the stage (the text, the reading line, the countdown and the time
// left, which the talent reads through the glass of a rig) and never the buttons around it. These settings belong to
// the screen, so they are kept on the device; which speaker's lines are read belongs to the script.
import { h, hold, wasHeld } from './util.js';
import { icon } from './icons.js';

/* -------------------------------- settings -------------------------------- */
const KEY = 'logi-prompter';
// Text size: about this many characters on a line of the column (fewer is bigger text).
export const SIZES = [52, 44, 38, 33, 29, 25, 22, 19, 16, 13];
export const COLS = [['narrow', 'Narrow', 0.62], ['medium', 'Medium', 0.8], ['full', 'Full width', 0.95]];
export const MARKS = [[0.2, 'Near the top'], [0.33, 'A third down'], [0.5, 'The middle']];
export const MARK_RANGE = [0.1, 0.75]; // where the reading line can be dragged: from near the top to three quarters down
export const LOOKS = [['arrow', 'Arrow'], ['thin', 'Arrow and thin line'], ['hidden', 'Hidden']]; // the pointer; the highlight bar is lineBar
export const LINE_COLOURS = [['yellow', 'Yellow'], ['white', 'White'], ['red', 'Red'], ['green', 'Green']];
export const STRENGTHS = [['faint', 'Faint'], ['normal', 'Normal'], ['bold', 'Bold']];
export const LINE_DEF = { mark: 0.33, lineBar: true, lineLook: 'arrow', lineColour: 'yellow', lineStrength: 'normal', lineLock: false, pointerSide: 'left', pointerShape: 'arrow', pointerSize: 0, lineThick: 1 }; // what Reset puts back
export const SPACINGS = [[1.15, 'Tight'], [1.32, 'Normal'], [1.6, 'Loose']];
export const COUNT_LENGTHS = [3, 5, 10]; // the quick choices; any length from 1 to 10 seconds can be set
export const DIRS = [['dim', 'Dimmed'], ['hide', 'Hidden'], ['read', 'Like the rest']];
export const SIDES = [['left', 'Left only'], ['right', 'Right only'], ['both', 'Both sides']];
export const SHAPES = [['arrow', 'Arrow'], ['chevron', 'Chevron'], ['dot', 'Dot'], ['bar', 'Bar']];
export const ALIGNS = [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']];
export const FONTS = [['system', 'System'], ['helvetica', 'Helvetica / Arial'], ['georgia', 'Georgia (serif)'], ['verdana', 'Verdana (wide)'], ['mono', 'Monospace']];
export const FONT_STACKS = { system: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif", helvetica: "'Helvetica Neue', Helvetica, Arial, sans-serif", georgia: "Georgia, 'Times New Roman', serif", verdana: 'Verdana, Geneva, sans-serif', mono: "ui-monospace, Menlo, Consolas, 'DejaVu Sans Mono', monospace" };
export const EFFECTS = [['none', 'None'], ['outline', 'Outline'], ['shadow', 'Shadow'], ['glow', 'Glow']];
export const THEMES = [['dark', 'Dark'], ['light', 'Light'], ['system', 'Match system']];
export const PRESETS = [100, 120, 140, 160, 180]; // speed presets, keys 1 to 5
// One-tap looks: colours, font, weight and dimming together.
export const LOOK_PRESETS = [
  ['contrast', 'High contrast', { bg: '#000000', fg: '#ffffff', dim: 55, bold: true, font: 'system', effect: 'none', lineColour: 'yellow' }],
  ['night', 'Soft night', { bg: '#121016', fg: '#e9dcc1', dim: 55, bold: false, font: 'system', effect: 'none', lineColour: '#c9a36b' }],
  ['paper', 'Paper', { bg: '#f6f1e4', fg: '#16140f', dim: 50, bold: false, font: 'georgia', effect: 'none', lineColour: '#c2410c' }],
  ['broadcast', 'Broadcast', { bg: '#0b1d47', fg: '#ffffff', dim: 50, bold: true, font: 'helvetica', effect: 'shadow', lineColour: '#ffcc00' }],
];
// The actions a pedal, a clicker, a gamepad or a key can be taught (Controls › Pedal / remote keys).
export const ACTIONS = [['toggle', 'Play / pause'], ['faster', 'Faster'], ['slower', 'Slower'], ['next', 'Next paragraph'], ['prev', 'Previous paragraph'], ['home', 'Back to top'], ['chapterNext', 'Next chapter'], ['chapterPrev', 'Previous chapter'], ['bigger', 'Text bigger'], ['smaller', 'Text smaller'], ['mirror', 'Mirror'], ['outline', 'Outline'], ['full', 'Full screen'], ['voice', 'Voice on/off'], ['roll', 'Roll / cut'], ['flag', 'Mark the line']];
const WPM_MIN = 60, WPM_MAX = 300;
export const clampSize = n => Math.max(0, Math.min(SIZES.length - 1, Math.round(n)));
export const clampWpm = n => Math.max(WPM_MIN, Math.min(WPM_MAX, Math.round(n)));
export const clampMark = n => Math.max(MARK_RANGE[0], Math.min(MARK_RANGE[1], Math.round(n * 1000) / 1000));
const HEX = /^#[0-9a-f]{6}$/i;
// Every setting: its default and how a value given for it is made safe (from this device, a remote or another window).
const num = (lo, hi, def, step = 0) => ({ def, ok: (v, was) => { const n = typeof v === 'number' ? v : parseFloat(v); if (!Number.isFinite(n)) return was; const c = Math.max(lo, Math.min(hi, n)); return step ? Math.round(c / step) * step : c; } });
const bool = def => ({ def, ok: v => !!v });
const one = (list, def) => ({ def, ok: (v, was) => (list.some(x => x[0] === v) ? v : was) });
const colour = (def, named = []) => ({ def, ok: (v, was) => (HEX.test(String(v)) || named.some(x => x[0] === v) ? String(v) : was) });
const text = (def, max = 40) => ({ def, ok: v => String(v == null ? '' : v).slice(0, max) });
const SPEC = {
  size: { def: 5, ok: (v, was) => (Number.isFinite(Number(v)) ? clampSize(Number(v)) : was) },
  wpm: { def: 140, ok: (v, was) => (Number.isFinite(Number(v)) ? clampWpm(Number(v)) : was) },
  wpmStep: num(1, 50, 5, 1), glide: num(0, 2, 0.4, 0.1), presets: bool(true), pauseParas: bool(false), paraKeys: bool(true),
  mark: { def: 0.33, ok: (v, was) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? clampMark(n) : was; } },
  lineBar: bool(true), lineLook: one(LOOKS, 'arrow'), lineColour: colour('yellow', LINE_COLOURS), lineStrength: one(STRENGTHS, 'normal'), lineLock: bool(false),
  pointerSide: one(SIDES, 'left'), pointerShape: one(SHAPES, 'arrow'), pointerSize: num(0, 96, 0, 1), lineThick: num(1, 8, 1, 1),
  width: num(40, 100, 80, 1), spacing: num(1, 2, 1.32, 0.01), paraGap: num(0, 2, 0.5, 0.05), letter: num(0, 10, 0, 0.5),
  align: one(ALIGNS, 'left'), bold: bool(true), upper: bool(false), font: one(FONTS, 'system'), effect: one(EFFECTS, 'none'),
  bg: colour('#000000'), fg: colour('#ffffff'), dim: num(0, 90, 55, 1), accent: colour('#ffd166'), theme: one(THEMES, 'dark'),
  mirror: bool(false), flip: bool(false),
  count: { def: 3, ok: (v, was) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 10 ? Math.round(n) : was; } }, countLen: num(1, 10, 3, 1), ready: bool(false), timer: bool(true),
  dirs: one(DIRS, 'dim'), names: bool(true), wheel: bool(true),
  useKeys: bool(true), useBar: bool(true), usePedal: bool(false), useRemote: bool(true), useVoice: bool(true),
  keys: { def: {}, ok: (v, was) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, c]) => ACTIONS.some(a => a[0] === k) && typeof c === 'string' && c.length < 40)) : was) },
  voice: bool(false), follow: bool(true), voiceCmds: bool(true), wake: text('prompter', 24), lang: text('', 12),
  joinWrap: bool(false), stripMd: bool(true), // Script › Import options
};
const DEF = Object.fromEntries(Object.entries(SPEC).map(([k, s]) => [k, s.def]));
// (a reading line kept as 'band' is the arrow with its highlight bar on; a column kept as narrow, medium or full is its width)
const read = () => {
  let saved; try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { saved = {}; }
  const p = { ...DEF };
  for (const [k, v] of Object.entries(saved)) if (SPEC[k]) p[k] = SPEC[k].ok(v, DEF[k]);
  if (saved.lineLook === 'band') { p.lineLook = 'arrow'; p.lineBar = true; }
  if (saved.width == null && saved.col) { const c = COLS.find(x => x[0] === saved.col); if (c) p.width = Math.round(c[2] * 100); }
  return p;
};
export const P = read();
export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch { /* kept for this visit */ } };
// Another window of Vdex on this device changed them (the second screen's window and the page share them).
export const reload = () => Object.assign(P, read());
export const setSetting = (k, v) => { if (k === 'col') { const c = COLS.find(x => x[0] === v); if (!c) return false; k = 'width'; v = Math.round(c[2] * 100); } if (!SPEC[k]) return false; P[k] = SPEC[k].ok(v, P[k]); save(); return true; };
export const defaultOf = k => (SPEC[k] ? SPEC[k].def : undefined);
// How light a colour is (0 to 1), so text on a light background (Paper) can be drawn for it.
export const luminance = hex => { const m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 0; const n = parseInt(m[1], 16); return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255; };
export const colourOf = v => ({ yellow: '#ffd166', white: '#ffffff', red: '#ff5a4e', green: '#5fd68a' }[v] || v);

/* --------------------------------- script --------------------------------- */
// Speakers' colours on black, for their names and the bar beside their lines.
const COLOURS = ['#ffd166', '#6fd3ff', '#ff8fb1', '#9be28a', '#c9a7ff', '#ffb37a'];
const SCENE = /^(?:[A-Z]?\d+[A-Z]?[.)]?\s+)?(INT|EXT|INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT|I\/E|EST)[.\s/-]/i;
const ROLE = /^(presenter|host|narrator|interviewer|interviewee|anchor|reporter|voice ?over|v\.?o\.?|speaker \d+)$/i;
const DIR = /\[[^\]]*\]|\([^)]*\)/g; // directions inside a spoken line: [smile], (beat)
const caps = s => s === s.toUpperCase() && /\p{Lu}/u.test(s);
export const wordCount = t => (String(t).replace(DIR, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const cueName = t => t.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
const allDirection = t => /^\s*(\[[^\]]*\]|\([^)]*\))\s*$/.test(t);

// Each line with who reads it and what it is: say (read aloud), dir (a direction), cue (a speaker's name over their
// lines), head (a scene or section heading), other (another speaker's line, when one speaker's lines are chosen). A
// script with scene headings (INT., EXT.) is a screenplay: only its dialogue is read, and the action between is
// direction. Any other script is read line by line, except lines that are all direction ([B-roll of the brewery]) and
// lines marked as direction (dir: the video column of a VIDEO | AUDIO script, a Final Draft shot); in it a name alone
// on a line names who reads what follows when the name comes back later in the script (a heading in capitals does
// not come back), and "ANA: Hello" or "Presenter: Hello" names who reads that line and what follows.
export function analyse(script, focus = '', dirs = P.dirs) {
  const paras = (script && script.paras) || [];
  const play = paras.some(p => p.kind === 'heading' && SCENE.test(p.text));
  const seen = {};
  paras.forEach(p => { if (p.kind === 'character') { const n = cueName(p.text); seen[n] = (seen[n] || 0) + 1; } });
  const isCue = p => p.kind === 'character' && (play || seen[cueName(p.text)] > 1 || ROLE.test(cueName(p.text)));
  const colour = {}; let next = 0;
  const colourOf = name => (name ? colour[name] || (colour[name] = COLOURS[next++ % COLOURS.length]) : '');
  let who = '';
  return paras.map(p => {
    let text = p.text, speaker = '', role = 'say', inline = false;
    if (p.chapter) { who = ''; return { id: p.id, text, speaker: '', role: 'head', chapter: true, colour: '', words: 0, marks: [] }; } // a chapter (Edit › Make chapter)
    if (isCue(p)) { who = cueName(p.text); return { id: p.id, text, speaker: who, role: 'cue', colour: colourOf(who), words: 0, marks: [] }; }
    if (p.dir) role = 'dir';
    else if (p.kind === 'heading' || p.kind === 'character') { who = ''; role = 'head'; }
    else if (p.kind === 'transition') role = 'dir';
    else if (p.kind === 'paren') { role = 'dir'; speaker = who; }
    else if (play) { if (p.kind === 'dialogue') speaker = who; else role = 'dir'; }
    else {
      const m = text.match(/^([^:\n]{1,30}):\s+(\S[\s\S]*)$/);
      if (m && (caps(m[1].trim()) || ROLE.test(m[1].trim()))) { who = cueName(m[1]); text = m[2]; inline = true; }
      speaker = who;
      if (allDirection(text)) role = 'dir';
    }
    if (role === 'dir' && dirs === 'read') role = 'say';
    if (role === 'say' && focus && speaker !== focus) role = 'other';
    // Emphasis from the file (bold, italic, underline), moved along when a "NAME:" was taken off the front.
    const cut = p.text.length - text.length;
    const marks = (p.marks || []).map(([a, b, f]) => [Math.max(0, a - cut), b - cut, f]).filter(([a, b]) => b > a && a < text.length);
    return { id: p.id, text, speaker, role, inline, marks, colour: colourOf(speaker), words: role === 'say' ? wordCount(text) : 0 };
  });
}
export const speakersOf = script => [...new Set(analyse(script, '', 'dim').filter(a => a.role === 'say' && a.speaker).map(a => a.speaker))];
export const wordsIn = (script, focus = '') => analyse(script, focus).reduce((t, a) => t + a.words, 0);
export const clock = secs => { const s = Math.max(0, Math.round(secs)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const quote = t => { const s = String(t).replace(/\s+/g, ' ').trim(); return s.length > 90 ? s.slice(0, 89) + '…' : s; };

/* --------------------------------- the stage --------------------------------- */
// The stage: el is its element; load() gives it a script ({ script, focus, from }); update() a changed one; cmd()
// drives it; state() says where it is: { playing, counting, line, wpm, size, left (seconds), end }. onState hears every
// change of state (and its place, four times a second, while it runs); onTap and onHold hear a tap and a held line (a
// right-click on a line, too); onLine hears the reading line's arrow tapped, held or right-clicked ('menu'), or dragged
// while it is locked ('locked').
export function makeStage({ onState = () => {}, onTap = null, onHold = null, onLine = () => {} } = {}) {
  let A = [], els = [], lines = [], pos = 0, maxPos = 0, markY = 0, pxWord = 10, rowH = 40;
  let playing = false, raf = 0, last = 0, counting = 0, cur = -1, drag = null, key = '', data = null, beat = 0, ro = null;
  let follow = false, aimPos = null; // voice-follow: run to where the talent is (aim), not at a speed
  let glide = 0, glideRaf = 0, glideLast = 0, scrollHold = 0, lineDrag = null, lastTouch = 0; // the wheel's glide, the reading line's drag
  let speed = 0, elapsed = 0, paraAt = -1, readyT = 0; // the speed easing to the one set (glide), the time read, where a pause at paragraph breaks counts from

  const col = h('div', { class: 'pr-col' });
  const padTop = h('div', { class: 'pr-pad' }), padBottom = h('div', { class: 'pr-pad' });
  const track = h('div', { class: 'pr-track' }, padTop, col, padBottom);
  // The reading line; its arrow is a handle (a drag moves the line; a tap, a hold or a right-click asks for its menu).
  // While it is paused, a ⋮ beside the arrow says it has a menu; pointing at it says how (drag, right-click).
  // Pointers on the left, the right, or both sides (Essentials › Pointer side); each one drags the line and opens its menu.
  const pointer = cls => h('button', { class: cls, type: 'button', 'aria-label': 'The reading line: drag it up or down, or open its menu' },
    h('span', { class: 'pr-dots', 'aria-hidden': 'true' }, '⋮'), h('span', { class: 'pr-tip', 'aria-hidden': 'true' }, 'Drag to move · Right-click for options'));
  const handle = pointer('pr-handle'), handle2 = pointer('pr-handle2');
  const marker = h('div', { class: 'pr-marker' }, handle, handle2);
  const count = h('div', { class: 'pr-count', 'aria-hidden': 'true', hidden: true });
  const left = h('div', { class: 'pr-left', 'aria-hidden': 'true' });
  const rec = h('div', { class: 'pr-rec', 'aria-hidden': 'true', hidden: true }, icon('roll'), ' REC');
  const el = h('div', { class: 'pr-stage' }, track, marker, count, left, rec);

  /* the script on the stage: [directions] dimmed, and the stress the file gave (em-b bold, em-i italic, em-u underlined) */
  const parts = (t, marks = []) => {
    const dirs = [...t.matchAll(DIR)].map(m => [m.index, m.index + m[0].length]);
    const at = [...new Set([0, t.length, ...dirs.flat(), ...marks.flatMap(([a, b]) => [Math.min(a, t.length), Math.min(b, t.length)])])].sort((x, y) => x - y), out = [];
    for (let i = 0; i < at.length - 1; i++) {
      const a = at[i], b = at[i + 1], seg = t.slice(a, b); if (!seg) continue;
      const cls = new Set([...(dirs.some(([x, y]) => x <= a && b <= y) ? ['pr-dir'] : []), ...marks.filter(([x, y]) => x <= a && b <= y).flatMap(([, , f]) => [...f].map(c => 'em-' + c))]);
      out.push(cls.size ? h('span', { class: [...cls].join(' ') }, seg) : seg);
    }
    return out;
  };
  const lineEl = a => h('div', { class: `pr-line r-${a.role}`, 'data-id': a.id, 'data-chapter': a.chapter ? '' : null, hidden: (a.role === 'cue' && !P.names) || (a.role === 'dir' && P.dirs === 'hide'), style: a.colour ? `--spk:${a.colour}` : null },
    a.inline && P.names && a.speaker && h('span', { class: 'pr-who' }, a.speaker), ...parts(a.text, a.marks));
  const keyOf = d => `${d.script.rev || d.script.imported}|${d.script.paras.length}|${d.focus || ''}|${P.names}|${P.dirs}`;
  const render = () => { A = analyse(data.script, data.focus || ''); els = A.map(lineEl); col.replaceChildren(...els); key = keyOf(data); cur = -1; };

  /* layout: the font size from the screen's width, where each line sits, how far a word is */
  const anchor = () => (A[cur] && lines[cur] ? { id: A[cur].id, frac: lines[cur].h ? (pos - lines[cur].top) / lines[cur].h : 0 } : null);
  // still: the pointer is being dragged, so the script stays where it is on the screen and the line beside the pointer
  // becomes the current one (otherwise the line at `at` stays at the reading line).
  const measure = (at = anchor(), still = false) => {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !H || !data) return;
    const wasMark = markY;
    const colW = Math.round(W * (Number(P.width) || 80) / 100);
    const fs = Math.max(14, Math.round(colW / (SIZES[P.size] * 0.52)));
    const lh = Number(P.spacing) || 1.32;
    el.style.setProperty('--pr-fs', fs + 'px'); col.style.width = colW + 'px'; col.style.lineHeight = String(lh);
    markY = Math.round(H * P.mark); rowH = fs * lh;
    padTop.style.height = markY + 'px'; padBottom.style.height = Math.max(0, H - markY) + 'px';
    marker.style.top = markY + 'px'; marker.style.height = Math.round(rowH) + 'px';
    let end = 0;
    lines = els.map((x, i) => { if (x.hidden) return { top: end, h: 0, words: 0 }; const t = x.offsetTop; end = t + x.offsetHeight; return { top: t, h: x.offsetHeight, words: A[i].words }; });
    const said = lines.filter(l => l.words), sh = said.reduce((t, l) => t + l.h, 0), sw = said.reduce((t, l) => t + l.words, 0);
    pxWord = sw ? sh / sw : rowH / 5;
    maxPos = Math.max(0, end - rowH * 0.6);
    const i = at ? A.findIndex(a => a.id === at.id) : -1;
    pos = still ? clampPos(pos + (markY - wasMark)) : i >= 0 ? clampPos(lines[i].top + (at.frac || 0) * lines[i].h) : clampPos(pos);
    apply(); drawLeft(); emit();
  };
  const clampPos = p => Math.max(0, Math.min(maxPos, p));
  const indexAt = p => { let lo = 0, hi = lines.length - 1, at = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (lines[m].top <= p + 1) { at = m; lo = m + 1; } else hi = m - 1; } while (at > 0 && !lines[at].h) at--; return at; };
  const apply = () => {
    track.style.transform = `translate3d(0, ${-pos}px, 0)`;
    const i = lines.length ? indexAt(pos) : -1;
    if (i !== cur) {
      els[cur]?.classList.remove('now'); cur = i; els[i]?.classList.add('now');
      // Pause at paragraph breaks: a new paragraph read aloud reaching the line stops it there, until Play again.
      if (playing && P.pauseParas && A[i] && A[i].role === 'say' && i > paraAt) { paraAt = i; pause(); return; }
      emit();
    }
  };
  const pxPerSec = () => (pxWord * P.wpm) / 60;
  const secsLeft = () => (maxPos - pos) / pxPerSec();
  // The timer in the corner: the time read so far and the time left at this speed (Speed options › timer).
  const drawLeft = () => { left.hidden = !P.timer; left.textContent = `${clock(elapsed)} · ${clock(secsLeft())} left`; };
  const state = () => ({ playing, counting: !!counting, line: A[cur] ? A[cur].id : null, wpm: P.wpm, size: P.size, left: Math.round(secsLeft()), elapsed: Math.round(elapsed), end: pos >= maxPos, follow });
  const emit = () => { try { onState(state()); } catch { /* a listener's trouble is not the stage's */ } };

  /* playing */
  const frame = t => {
    if (!playing) return;
    const dt = last ? Math.min(0.1, (t - last) / 1000) : 0; last = t;
    const target = pxPerSec(); speed += (target - speed) * (P.glide > 0 ? Math.min(1, dt / P.glide) : 1); // a change of speed glides in
    if (!(drag && drag.moved) && t >= scrollHold) pos = follow ? (aimPos == null ? pos : clampPos(pos + (aimPos - pos) * Math.min(1, dt * 3))) : clampPos(pos + speed * dt);
    elapsed += dt;
    apply(); if (!playing) return;
    if (pos >= maxPos && !follow) { pause(); return; }
    raf = requestAnimationFrame(frame);
  };
  const play = () => {
    if (playing) return;
    if (pos >= maxPos) pos = 0;
    playing = true; last = 0; speed = pxPerSec(); paraAt = cur; el.dataset.state = 'running'; raf = requestAnimationFrame(frame);
    clearInterval(beat); beat = setInterval(() => { drawLeft(); emit(); }, 250); emit();
  };
  const pause = () => {
    if (counting) stopCount();
    if (!playing) return;
    playing = false; cancelAnimationFrame(raf); clearInterval(beat); el.dataset.state = 'paused'; drawLeft(); emit();
  };
  const firstSaid = () => Math.max(0, A.findIndex(a => a.role === 'say'));
  // From a stop at the top of the script, the countdown runs first; a pause in the middle carries straight on.
  const start = () => { if (cur <= firstSaid() && pos <= (lines[firstSaid()] || { top: 0 }).top + 1) countdown(play); else play(); };
  const toggle = () => (playing || counting ? pause() : start());
  // The countdown (Essentials), with "Get ready" for a second first where that is on (Speed options).
  const countdown = then => {
    let n = Number(P.count) || 0; if (!n) return then();
    if (counting) stopCount();
    const tick = () => { count.classList.remove('ready'); count.textContent = n; counting = setInterval(() => { n -= 1; if (n > 0) { count.textContent = n; return; } stopCount(); then(); }, 1000); };
    el.dataset.state = 'count'; count.hidden = false;
    if (P.ready) { count.classList.add('ready'); count.textContent = 'Get ready'; counting = -1; readyT = setTimeout(() => { if (counting === -1) tick(); }, 1000); } else tick();
    emit();
  };
  const stopCount = () => { clearInterval(counting); clearTimeout(readyT); counting = 0; count.hidden = true; count.classList.remove('ready'); if (el.dataset.state === 'count') el.dataset.state = 'paused'; emit(); };
  // Chapters (or, where the script has none, its scene and section headings), and the next or previous one from here.
  const chapters = () => { const c = A.map((a, i) => (a.chapter ? i : -1)).filter(i => i >= 0); return c.length ? c : A.map((a, i) => (a.role === 'head' ? i : -1)).filter(i => i >= 0); };
  const chapter = d => { const c = chapters(); const i = d > 0 ? c.find(k => k > cur) : [...c].reverse().find(k => k < cur || (k === cur && pos > lines[k].top + 2)); if (i != null) jump(i); };

  /* moving */
  const jump = i => { if (!lines[i]) return; pos = clampPos(lines[i].top); apply(); drawLeft(); emit(); };
  // A clicker's next and back go from one line that is read aloud to the next, past names and directions.
  const spoken = i => !!(A[i] && (A[i].role === 'say' || A[i].role === 'other') && lines[i] && lines[i].h);
  const stepLine = d => {
    if (d < 0 && spoken(cur) && pos > lines[cur].top + 2) return jump(cur); // part-way down a line: back to its start first
    let i = cur + d;
    while (i >= 0 && i < A.length && !spoken(i)) i += d;
    if (i < 0 || i >= A.length) { i = cur + d; while (lines[i] && !lines[i].h) i += d; } // none that way: the next line of any kind
    if (lines[i]) jump(i);
  };
  // The first line read aloud from i on (a take starts there; ⚑ marks it).
  const sayFrom = i => { for (let k = Math.max(0, i); k < A.length; k++) if (A[k].role === 'say' && lines[k] && lines[k].h) return k; return -1; };

  /* under a finger: tap plays and pauses (or onTap), a drag moves the text, holding a line offers it (onHold) */
  // A drag with a mouse is scrolling with a mouse, so it is under the same switch as the wheel; a finger always drags.
  el.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') lastTouch = Date.now(); if (e.button !== 0) return; drag = { y: e.clientY, pos, moved: false, fixed: e.pointerType === 'mouse' && !P.wheel }; });
  el.addEventListener('pointermove', e => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) > 8) { drag.moved = true; try { el.setPointerCapture(e.pointerId); } catch { /* fine */ } }
    if (drag.moved && !drag.fixed) { pos = clampPos(drag.pos - (P.flip ? -dy : dy)); apply(); drawLeft(); }
  });
  el.addEventListener('pointerup', () => { const d = drag; drag = null; if (!d || d.moved || wasHeld(el)) { if (d && d.moved) emit(); return; } if (onTap) onTap(); else toggle(); });
  el.addEventListener('pointercancel', () => { drag = null; });
  // A mouse wheel or a trackpad, as on a web page: a trackpad's small steps follow the fingers as they come (with its
  // own glide after), a wheel's click glides over a moment instead of jumping, and lines or pages are counted in pixels
  // the same in every browser. While it runs, the scroll holds as long as the text is being scrolled.
  const wheelPx = e => (e.deltaMode === 1 ? e.deltaY * rowH : e.deltaMode === 2 ? e.deltaY * el.clientHeight * 0.9 : e.deltaY);
  const glideFrame = t => {
    const dt = glideLast ? Math.min(0.05, (t - glideLast) / 1000) : 1 / 60; glideLast = t;
    const step = Math.abs(glide) < 0.5 ? glide : glide * (1 - Math.exp(-dt / 0.07));
    glide -= step; pos = clampPos(pos + step); apply(); drawLeft();
    if (pos <= 0 || pos >= maxPos) glide = 0;
    glideRaf = glide ? requestAnimationFrame(glideFrame) : 0;
  };
  el.addEventListener('wheel', e => {
    e.preventDefault(); if (!P.wheel || !data) return;
    const d = wheelPx(e) * (P.flip ? -1 : 1);
    scrollHold = performance.now() + 250;
    if (e.deltaMode === 0 && Math.abs(e.deltaY) < 40 && !glide) { pos = clampPos(pos + d); apply(); drawLeft(); return; }
    glide += d; if (!glideRaf) { glideLast = 0; glideRaf = requestAnimationFrame(glideFrame); }
  }, { passive: false });
  if (onHold) hold(el, 550, e => { const x = document.elementFromPoint(e.clientX, e.clientY)?.closest('.pr-line'); if (x && drag && !drag.moved) { drag = null; onHold(x.dataset.id); } });
  // A right-click (a two-finger click, Ctrl-click on a Mac) on the reading line is its menu; on another line, that
  // line's, as holding it is. A finger's long press is the hold's, so the browser's own menu never comes up here.
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (Date.now() - lastTouch < 1500) return;
    const r = marker.getBoundingClientRect();
    if (e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4) { onLine('menu'); return; }
    const x = document.elementFromPoint(e.clientX, e.clientY)?.closest('.pr-line');
    if (x && onHold) onHold(x.dataset.id);
  });

  /* the reading line's arrow: dragged up or down it moves the pointer over the script (snapping to the three heights),
     live while it runs; the script stays still, except at its very top, where the first line goes with the pointer */
  const snapMark = (n, H) => { const m = clampMark(n), near = MARKS.find(([v]) => Math.abs(v - m) * H <= 10); return near ? near[0] : m; };
  for (const hd of [handle, handle2]) {
  hd.addEventListener('pointerdown', e => {
    e.stopPropagation(); if (e.pointerType !== 'mouse') lastTouch = Date.now(); if (e.button !== 0) return;
    const top = !lines.length || pos <= ((lines.find(l => l.h) || { top: 0 }).top + 1);
    lineDrag = { y: e.clientY, mark: P.mark, moved: false, still: !top };
    try { hd.setPointerCapture(e.pointerId); } catch { /* fine */ }
  });
  hd.addEventListener('pointermove', e => {
    if (!lineDrag) return; e.stopPropagation();
    let dy = e.clientY - lineDrag.y; if (P.flip) dy = -dy;
    if (!lineDrag.moved && Math.abs(dy) < 6) return;
    if (P.lineLock) { if (!lineDrag.moved) { lineDrag.moved = true; onLine('locked'); } return; }
    lineDrag.moved = true;
    const next = snapMark(lineDrag.mark + dy / el.clientHeight, el.clientHeight);
    if (next !== P.mark) { P.mark = next; measure(anchor(), lineDrag.still); }
  });
  hd.addEventListener('pointerup', e => { e.stopPropagation(); const d = lineDrag; lineDrag = null; if (!d) return; if (d.moved) { if (!P.lineLock) { save(); emit(); } return; } onLine('menu'); });
  hd.addEventListener('pointercancel', () => { if (lineDrag && lineDrag.moved && !P.lineLock) save(); lineDrag = null; });
  hd.addEventListener('click', e => { e.stopPropagation(); if (e.detail === 0) onLine('menu'); }); // Enter or Space on it
  hd.addEventListener('mousedown', e => e.preventDefault()); // a click or a tap leaves no focus on it (no ring for the talent); Tab still reaches it
  hd.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); lineDrag = null; onLine('menu'); });
  }

  /* driving it */
  const look = () => {
    el.classList.toggle('mirror', !!P.mirror); el.classList.toggle('flip', !!P.flip);
    marker.dataset.look = P.lineLook; marker.dataset.bar = P.lineBar ? 'on' : 'off'; marker.dataset.colour = P.lineColour; marker.dataset.strength = P.lineStrength; marker.classList.toggle('locked', !!P.lineLock);
    marker.dataset.side = P.pointerSide; marker.dataset.shape = P.pointerShape;
    marker.style.setProperty('--pr-line', colourOf(P.lineColour));
    marker.style.setProperty('--pr-ptr', P.pointerSize ? P.pointerSize + 'px' : ''); marker.style.setProperty('--pr-rule', P.lineThick > 1 ? P.lineThick + 'px' : '');
    for (const x of [handle, handle2]) x.lastChild.textContent = P.lineLock ? 'Locked · Right-click for options' : 'Drag to move · Right-click for options';
    // How the script looks: colours, the dimming of the lines read, font, weight, case, alignment, spacing and effect.
    const st = el.style;
    st.setProperty('--pr-bg', P.bg); st.setProperty('--pr-fgc', P.fg); st.setProperty('--pr-dimo', String(Math.round((100 - P.dim)) / 100));
    st.setProperty('--pr-font', FONT_STACKS[P.font] || FONT_STACKS.system); st.setProperty('--pr-weight', P.bold ? '600' : '400');
    st.setProperty('--pr-case', P.upper ? 'uppercase' : 'none'); st.setProperty('--pr-align', P.align); st.setProperty('--pr-letter', P.letter + 'px'); st.setProperty('--pr-gap', P.paraGap + 'em');
    el.dataset.effect = P.effect; el.dataset.light = luminance(P.bg) > 0.5 ? 'on' : 'off';
  };
  const refresh = () => { look(); if (data && keyOf(data) !== key) { const at = anchor(); render(); measure(at); } else measure(); };
  const cmd = (name, arg) => {
    switch (name) {
      case 'toggle': return toggle();
      case 'play': return play();
      case 'pause': return pause();
      case 'start': return start();
      case 'go': if (arg && arg.from) { const i = A.findIndex(a => a.id === arg.from); if (i >= 0) jump(i); } return countdown(play); // a take: from its line, after the countdown
      case 'step': return stepLine(arg < 0 ? -1 : 1);
      case 'goto': { const i = A.findIndex(a => a.id === arg); if (i >= 0) jump(i); return; }
      case 'home': elapsed = 0; return jump(0);
      case 'faster': case 'slower': P.wpm = clampWpm(P.wpm + (name === 'faster' ? 1 : -1) * (Number(P.wpmStep) || 5)); save(); drawLeft(); emit(); return;
      case 'preset': { const w = PRESETS[Number(arg) - 1]; if (w) { P.wpm = w; save(); drawLeft(); emit(); } return; }
      // Finish in: the speed that reads what is left of the script in that many seconds.
      case 'target': { const secs = Number(arg); if (secs > 0) { P.wpm = clampWpm(P.wpm * secsLeft() / secs); save(); drawLeft(); emit(); } return; }
      case 'chapter': return chapter(arg < 0 ? -1 : 1);
      case 'bigger': case 'smaller': return cmd('size', name === 'bigger' ? 1 : -1);
      case 'mirror': P.mirror = !P.mirror; save(); look(); emit(); return;
      case 'end': pos = maxPos; apply(); drawLeft(); emit(); return;
      case 'wpm': P.wpm = clampWpm(P.wpm + Number(arg || 0)); save(); drawLeft(); emit(); return;
      case 'size': { const was = P.size; P.size = clampSize(P.size + Number(arg || 0)); if (P.size !== was) { save(); measure(); } emit(); return; }
      case 'set': if (arg && setSetting(arg.key, arg.value)) refresh(); emit(); return;
      case 'follow': follow = !!arg; aimPos = null; emit(); return; // voice-follow on or off
      // Where the talent's voice is: a line and how far through it (0 to 1). The row with that word goes to the
      // reading line, and the stage runs there smoothly while it plays.
      case 'aim': { const i = arg ? A.findIndex(a => a.id === arg.id) : -1; if (i < 0 || !lines[i]) return; const l = lines[i]; aimPos = clampPos(Math.max(l.top, l.top + Math.max(0, Math.min(1, Number(arg.frac) || 0)) * l.h - rowH)); return; }
      default:
    }
  };
  return {
    el, cmd, state, refresh,
    load: d => { data = { script: d.script, focus: d.focus || '' }; elapsed = 0; look(); render(); measure({ id: d.from || (A[0] && A[0].id), frac: 0 }); },
    update: d => { const next = { script: d.script, focus: d.focus || '' }; const changed = !data || keyOf(next) !== key; data = next; if (changed) { const at = anchor(); render(); measure(at); } },
    attach: () => { ro = new ResizeObserver(() => measure()); ro.observe(el); if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (el.isConnected) measure(); }); },
    setRec: on => { rec.hidden = !on; },
    lines: () => A, current: () => cur, sayFrom, firstSay: () => sayFrom(0), chapters: () => chapters().map(i => A[i]),
    destroy: () => { playing = false; cancelAnimationFrame(raf); cancelAnimationFrame(glideRaf); glide = 0; clearInterval(beat); clearInterval(counting); clearTimeout(readyT); counting = 0; if (ro) ro.disconnect(); },
  };
}
