// The prompter's Edit: the whole script as text, a line for each paragraph, and a line starting with § for a chapter.
// When it is put away the text goes back into the log's script by comparing it with what was there: a line not
// changed keeps its id, so the notes and ⚑ marks pinned to it stay; a line changed in place keeps its id and its marks
// (the words a mark was on, if they are still there, else the whole line, with the new words as its quote); a line
// taken out lets its marks go, keeping their quote; a new line is a paragraph of its own. Loaded with the prompter.
import { h, uid, toast } from './util.js';
import { icon } from './icons.js';
import { saveOrShare } from './backup.js';
import { byId, update } from './store.js';
import { wordCount, clock, P } from './prompter-stage.js';

const CH = /^\s*§\s?/;
// The script as the editor shows it.
export const scriptText = script => ((script && script.paras) || []).map(p => (p.chapter ? `§ ${p.text}` : p.text.replace(/\n/g, ' '))).join('\n');
const linesOf = text => String(text).replace(/\r/g, '').split('\n').map(t => t.replace(/\s+$/, '')).filter(t => t.trim());
// Paragraphs, words, characters and time at this speed, for the editor's foot and the prompter's top bar.
export function stats(text, wpm = P.wpm) {
  const ls = linesOf(text), said = ls.filter(t => !CH.test(t));
  const words = said.reduce((n, t) => n + wordCount(t), 0);
  return { paras: said.length, words, chars: said.join('').length, secs: (words / Math.max(1, wpm)) * 60 };
}
export const statLine = s => `${s.paras} paragraph${s.paras === 1 ? '' : 's'} · ${s.words} words · ${s.chars} characters · ${clock(s.secs)} at ${P.wpm} wpm`;

// How the edited text maps onto the lines it started from. For each new line: the old line it is (its index), or none
// (a new line). An old line no new line is, was taken out. same[j]: the new line j is its old line word for word (kept,
// or moved). The lines both texts start and end with are kept as they are; between them, the longest run they share in
// order is kept, a line found word for word elsewhere is that line moved, and what is left is paired only with an old
// line like it (most of the same words), best pairs first, else it is new. Past MAX_CELLS (a feature-length script),
// only the start and end and lines word for word are paired.
const MAX_CELLS = 6e6;
const wordsOf = t => String(t).toLowerCase().replace(/^§\s?/, '').match(/[\p{L}\p{N}']+/gu) || [];
function likeness(a, b) { // Dice on words: 1 the same words, 0 none in common
  const A = wordsOf(a), B = wordsOf(b); if (!A.length || !B.length) return 0;
  const bag = new Map(); A.forEach(w => bag.set(w, (bag.get(w) || 0) + 1));
  let common = 0; for (const w of B) { const n = bag.get(w); if (n) { common++; bag.set(w, n - 1); } }
  return (2 * common) / (A.length + B.length);
}
export function diff(a, b) {
  const n = a.length, m = b.length, of = new Array(m).fill(-1), same = new Array(m).fill(false), used = new Array(n).fill(false);
  const pair = (i, j, eq) => { of[j] = i; same[j] = eq; used[i] = true; };
  let lo = 0; while (lo < n && lo < m && a[lo] === b[lo]) { pair(lo, lo, true); lo++; }
  let ea = n - 1, eb = m - 1; while (ea >= lo && eb >= lo && a[ea] === b[eb]) { pair(ea, eb, true); ea--; eb--; }
  const A = [], B = []; for (let i = lo; i <= ea; i++) A.push(i); for (let j = lo; j <= eb; j++) B.push(j);
  const big = (A.length + 1) * (B.length + 1) > MAX_CELLS;
  if (!big && A.length && B.length) { // the longest common run, in order
    const W = B.length + 1, L = new Uint32Array((A.length + 1) * W);
    for (let x = A.length - 1; x >= 0; x--) for (let y = B.length - 1; y >= 0; y--) L[x * W + y] = a[A[x]] === b[B[y]] ? L[(x + 1) * W + y + 1] + 1 : Math.max(L[(x + 1) * W + y], L[x * W + y + 1]);
    let x = 0, y = 0;
    while (x < A.length && y < B.length) { if (a[A[x]] === b[B[y]]) { pair(A[x], B[y], true); x++; y++; } else if (L[(x + 1) * W + y] >= L[x * W + y + 1]) x++; else y++; }
  }
  // Moves: a line left over that is word for word an old line left over.
  const spare = new Map(); for (const i of A) if (!used[i]) { const k = a[i]; if (!spare.has(k)) spare.set(k, []); spare.get(k).push(i); }
  for (const j of B) if (of[j] < 0) { const q = spare.get(b[j]); if (q && q.length) pair(q.shift(), j, true); }
  if (!big) { // changed lines: the most alike pairs first, never less than half the same words
    const cands = [];
    const freeA = A.filter(i => !used[i]), freeB = B.filter(j => of[j] < 0);
    if (freeA.length * freeB.length <= 250000) for (const i of freeA) for (const j of freeB) { const l = likeness(a[i], b[j]); if (l >= 0.5) cands.push([l, i, j]); }
    cands.sort((x, y) => y[0] - x[0] || Math.abs(x[1] - x[2]) - Math.abs(y[1] - y[2]));
    for (const [, i, j] of cands) if (!used[i] && of[j] < 0) pair(i, j, false);
  }
  return { of, same, used };
}
const lineOf = p => (p.chapter ? `§ ${p.text}` : p.text.replace(/\n/g, ' '));
// The text, back into the log's script. base: the lines (ids and words) the editor opened with, so that a line changed
// meanwhile elsewhere (Edit line on a linked device) keeps that change unless it was changed here too, and a line added
// elsewhere stays. Returns how many lines changed here (0 when none did).
export function applyText(logId, text, base = null) {
  const l0 = byId('logs', logId); if (!l0 || !l0.script) return 0;
  const was = base || l0.script.paras.map(p => ({ id: p.id, line: lineOf(p) }));
  const now = linesOf(text);
  const { of, same, used } = diff(was.map(x => x.line), now);
  if (now.length === was.length && same.every((x, j) => x && of[j] === j)) return 0;
  let changed = 0;
  update(d => {
    const l = d.logs.find(x => x.id === logId); if (!l || !l.script) return;
    const cur = new Map(l.script.paras.map(p => [p.id, p])), inBase = new Set(was.map(x => x.id)), stamp = Date.now();
    const shape = (p, line) => { if (CH.test(line)) { p.chapter = true; p.text = line.replace(CH, '').trim() || 'Chapter'; } else { delete p.chapter; p.text = line.trim(); } return p; };
    const unpin = n => { n.para = null; delete n.start; delete n.end; n.upd = stamp; }; // its quote stays: what it was about
    const out = [], fresh = new Map(); // new line j → a paragraph made for it
    let lastKind = 'para';
    now.forEach((line, j) => {
      const i = of[j], id = i >= 0 ? was[i].id : null, p = id && cur.get(id);
      if (p && same[j]) { out.push(p); lastKind = p.kind || 'para'; return; } // kept or moved: as it is now (a change from elsewhere stays)
      if (i >= 0 && same[j]) return; // kept here, but taken out elsewhere meanwhile
      if (p) { // changed in place: the same paragraph, with its new words
        const before = p.text; shape(p, line); delete p.marks; changed++; // its emphasis was placed on the old words
        p._was = before; out.push(p); lastKind = p.kind || 'para'; return;
      }
      // A new line: of the kind of the line it came from (the old line next to it), so dialogue stays dialogue.
      const at = k => (k >= 0 && k < now.length && of[k] >= 0 ? cur.get(was[of[k]].id) : null);
      const near = [j - 1, j + 1].filter(k => k >= 0 && k < now.length && of[k] >= 0 && !same[k]).map(at).find(Boolean) || at(j + 1) || at(j - 1); // a changed line beside it (the other half of a split) first
      const np = shape({ id: uid(), kind: (near && near.kind) || lastKind }, line);
      if (near && near.speaker) np.speaker = near.speaker;
      out.push(np); fresh.set(j, np); changed++; lastKind = np.kind;
    });
    // Notes on a changed line: on the same words where they still are, on the new line beside it that has them (a line
    // split in two), else no longer pinned (their quote kept). A note on a whole line stays on it, quote and all.
    now.forEach((_, j) => {
      const i = of[j]; if (i < 0 || same[j]) return;
      const p = cur.get(was[i].id); if (!p || p._was == null) return;
      const near = [j - 1, j + 1, j - 2, j + 2].map(k => fresh.get(k)).filter(Boolean);
      l.notes.forEach(n => {
        if (n.para !== p.id || n.start == null) return;
        const words = p._was.slice(n.start, n.end); n.upd = stamp;
        let k = words ? p.text.indexOf(words) : -1;
        if (k >= 0) { n.start = k; n.end = k + words.length; return; }
        const other = words && near.find(x => x.text.includes(words));
        if (other) { k = other.text.indexOf(words); n.para = other.id; n.start = k; n.end = k + words.length; return; }
        unpin(n);
      });
      delete p._was;
    });
    // Lines taken out here let their notes go. Lines added elsewhere since the editor opened stay, after the line they followed.
    was.forEach((x, i) => { if (!used[i] && cur.has(x.id)) { changed++; l.notes.forEach(n => { if (n.para === x.id) unpin(n); }); } });
    const placed = new Set(out.map(p => p.id));
    l.script.paras.forEach((p, k) => {
      if (inBase.has(p.id) || placed.has(p.id)) return;
      const prev = l.script.paras.slice(0, k).reverse().find(q => placed.has(q.id));
      out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, p); placed.add(p.id);
    });
    l.script.paras = out; l.script.rev = new Date(stamp).toISOString(); l.updatedAt = l.scriptAt = stamp;
  });
  return changed;
}

// Import options (Script › Import options): Markdown's symbols taken off, and lines a PDF broke mid-sentence joined.
const MD = t => t.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^\s*>\s?/, '').replace(/^\s*[-*+]\s+(?=\S)/, '').replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
  .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1$2').replace(/(^|\W)_(?!\s)([^_]+?)_(?!\w)/g, '$1$2').replace(/`([^`]+)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
export function cleanLines(lines, { stripMd = false, joinWrap = false } = {}) {
  let out = lines.map(x => ({ ...x }));
  const head = new Set(); // a Markdown heading stays a line of its own
  if (stripMd) out = out.filter(x => !/^\s*([-*_])(\s*\1){2,}\s*$/.test(x.text)).map(x => { if (/^\s{0,3}#{1,6}\s/.test(x.text)) head.add(x); const t = MD(x.text); if (t !== x.text) { x.text = t; delete x.marks; } return x; }).filter(x => x.text.trim());
  if (joinWrap) {
    const plain = x => !x.dir && (!x.kind || x.kind === 'para') && !x.heading && !head.has(x);
    out = out.reduce((acc, x) => {
      const prev = acc[acc.length - 1];
      if (prev && plain(prev) && plain(x) && !/[.!?:;"”’)\]…]$/.test(prev.text.trim())) { prev.text = /\w-$/.test(prev.text) ? prev.text.slice(0, -1) + x.text.trim() : `${prev.text.trim()} ${x.text.trim()}`; delete prev.marks; return acc; }
      acc.push(x); return acc;
    }, []);
  }
  return out;
}

const baseOf = l => ((l && l.script && l.script.paras) || []).map(p => ({ id: p.id, line: lineOf(p) }));
// The editor: the text, its tools and its foot. onPrompt: back to the prompter. Returns the element with flush()
// (save what was typed), chapterAt(paraId) (a new chapter above that line, its label ready to type), paste() and clear().
export function editView(logId, { onPrompt = () => {}, onImport = () => {} } = {}) {
  const log = byId('logs', logId);
  let saved = scriptText(log && log.script), base = baseOf(log);
  const ta = h('textarea', { class: 'pr-edit-text', spellcheck: true, 'aria-label': 'The script: a line for each paragraph, § at the start of a line for a chapter', value: saved });
  const foot = h('div', { class: 'pr-edit-foot small' }); // not a live region: it would be read out at every key
  // Typed and not saved yet: the update bar's Reload asks first (the body's data-draft-held), and hiding the page saves it.
  const held = () => { if (ta.isConnected && ta.value !== saved) document.body.setAttribute('data-draft-held', ''); else document.body.removeAttribute('data-draft-held'); };
  const drawFoot = () => { foot.textContent = statLine(stats(ta.value)); held(); };
  // Typing that the browser's own undo (Ctrl Z / ⌘ Z) can take back.
  const put = (t, a, b) => { ta.focus(); ta.setSelectionRange(a, b); if (!(document.execCommand && document.execCommand('insertText', false, t))) ta.setRangeText(t, a, b, 'end'); drawFoot(); };
  ta.addEventListener('input', drawFoot);
  const lineRange = () => { const v = ta.value, at = ta.selectionStart; const a = v.lastIndexOf('\n', at - 1) + 1, b = v.indexOf('\n', at); return [a, b < 0 ? v.length : b]; };
  // § Make chapter: the line the cursor is in becomes a chapter (or, if it is one, a paragraph again).
  const makeChapter = () => {
    const [a, b] = lineRange(), line = ta.value.slice(a, b), next = CH.test(line) ? line.replace(CH, '') : `§ ${line.trim() || 'Chapter'}`;
    put(next, a, b);
  };
  // Saved against the text it opened with, so a line changed meanwhile on a linked device keeps that change.
  const flush = (quiet = false) => { if (ta.value === saved) { held(); return 0; } const n = applyText(logId, ta.value, base); const l = byId('logs', logId); saved = ta.value; base = baseOf(l); held(); if (n && !quiet) toast(`Script saved: ${n} line${n === 1 ? '' : 's'} changed`); return n; };
  const paste = async () => { try { const t = await navigator.clipboard.readText(); if (!t) throw new Error('empty'); put(t, ta.selectionStart, ta.selectionEnd); } catch { toast('Nothing to paste, or the browser would not let Vdex read the clipboard. Paste into the text with the keyboard instead.'); } };
  const clear = () => { if (ta.value && !confirm('Clear the whole script? Its notes keep their quotes, no longer pinned to lines. Undo (Ctrl Z / ⌘ Z) brings it back before you leave Edit.')) return; put('', 0, ta.value.length); };
  const save = () => saveOrShare(ta.value + '\n', `${((byId('logs', logId) || {}).script || {}).name || 'Script'}.txt`, 'text/plain'); // the Files app in the iPhone app, the share sheet, or a download
  const tools = h('div', { class: 'pr-edit-tools' },
    h('button', { type: 'button', class: 'btn ghost pr-make-chapter', onclick: makeChapter }, '§ Make chapter'),
    h('button', { type: 'button', class: 'btn ghost', onclick: paste }, 'Paste'),
    h('button', { type: 'button', class: 'btn ghost', onclick: () => { flush(); onImport(); } }, 'Import file…'),
    h('button', { type: 'button', class: 'btn ghost', onclick: clear }, 'Clear'),
    h('button', { type: 'button', class: 'btn ghost', onclick: save }, 'Save .txt'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'btn primary pr-to-prompt', onclick: () => onPrompt() }, icon('play'), ' Prompt'));
  ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); flush(); } });
  const el = h('div', { class: 'pr-edit' }, tools, ta, foot,
    h('p', { class: 'small muted pr-edit-help' }, 'A line for each paragraph. A line starting with § is a chapter. Lines you don’t change keep their notes and marks.'));
  drawFoot();
  // Put the cursor on a line of the script (where the prompter is), and make a new chapter above it if asked.
  const toLine = (paraId, chapter = false) => {
    const l = byId('logs', logId); const i = l && l.script ? l.script.paras.findIndex(p => p.id === paraId) : -1;
    const ls = ta.value.split('\n'); let at = 0; for (let k = 0; k < Math.max(0, i) && k < ls.length; k++) at += ls[k].length + 1;
    ta.focus(); ta.setSelectionRange(at, at);
    if (chapter) { put(`§ Chapter\n`, at, at); ta.setSelectionRange(at + 2, at + 9); }
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 24; ta.scrollTop = Math.max(0, ta.value.slice(0, at).split('\n').length - 3) * lh;
  };
  return Object.assign(el, { flush, paste, clear, save, makeChapter, toLine, reload: () => { const l = byId('logs', logId); saved = scriptText(l && l.script); base = baseOf(l); ta.value = saved; drawFoot(); }, text: () => ta.value, dirty: () => ta.value !== saved, done: () => document.body.removeAttribute('data-draft-held') });
}
