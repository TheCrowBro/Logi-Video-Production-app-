// The prompter's Edit: the whole script as text, a line for each paragraph, and a line starting with § for a chapter.
// When it is put away the text goes back into the log's script by comparing it with what was there: a line not
// changed keeps its id, so the notes and ⚑ marks pinned to it stay; a line changed in place keeps its id and its marks
// (the words a mark was on, if they are still there, else the whole line, with the new words as its quote); a line
// taken out lets its marks go, keeping their quote; a new line is a paragraph of its own. Loaded with the prompter.
import { h, uid, toast } from './util.js';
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

// The longest run of lines the old and the new text share (keeps), with what was taken out and put in around them.
function diff(a, b) {
  const n = a.length, m = b.length, ops = [];
  if ((n + 1) * (m + 1) > 6e6) { // too long to compare line by line: pair them where they stand
    for (let i = 0; i < Math.max(n, m); i++) { if (i < n && i < m) ops.push(a[i] === b[i] ? ['=', i, i] : ['~', i, i]); else if (i < n) ops.push(['-', i]); else ops.push(['+', null, i]); }
    return ops;
  }
  const L = new Uint32Array((n + 1) * (m + 1)), at = (i, j) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[at(i, j)] = a[i] === b[j] ? L[at(i + 1, j + 1)] + 1 : Math.max(L[at(i + 1, j)], L[at(i, j + 1)]);
  let i = 0, j = 0, dels = [], ins = [];
  const flush = () => { const k = Math.min(dels.length, ins.length); for (let x = 0; x < k; x++) ops.push(['~', dels[x], ins[x]]); dels.slice(k).forEach(d => ops.push(['-', d])); ins.slice(k).forEach(s => ops.push(['+', null, s])); dels = []; ins = []; };
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { flush(); ops.push(['=', i, j]); i++; j++; }
    else if (j < m && (i >= n || L[at(i, j + 1)] >= L[at(i + 1, j)])) { ins.push(j); j++; }
    else { dels.push(i); i++; }
  }
  flush();
  return ops;
}
// The text, back into the log's script. Returns how many lines changed (0 when none did).
export function applyText(logId, text) {
  const l0 = byId('logs', logId); if (!l0 || !l0.script) return 0;
  const old = l0.script.paras, now = linesOf(text);
  const before = old.map(p => (p.chapter ? `§ ${p.text}` : p.text.replace(/\n/g, ' ')));
  const ops = diff(before, now);
  if (ops.every(o => o[0] === '=') && old.length === now.length) return 0;
  let changed = 0;
  update(d => {
    const l = d.logs.find(x => x.id === logId); if (!l || !l.script) return;
    const byId2 = new Map(l.script.paras.map(p => [p.id, p])), stamp = Date.now(), paras = [];
    const shape = (p, line) => { if (CH.test(line)) { p.chapter = true; p.text = line.replace(CH, '').trim() || 'Chapter'; } else { delete p.chapter; p.text = line.trim(); } return p; };
    for (const [op, i, j] of ops) {
      if (op === '=') { paras.push(byId2.get(old[i].id)); continue; }
      if (op === '+') { paras.push(shape({ id: uid(), kind: 'para' }, now[j])); changed++; continue; }
      const p = byId2.get(old[i].id); if (!p) continue;
      if (op === '-') { l.notes.forEach(n => { if (n.para === p.id) { n.para = null; delete n.start; delete n.end; n.upd = stamp; } }); changed++; continue; }
      const was = p.text; shape(p, now[j]); delete p.marks; changed++; // its emphasis was placed on the old words
      l.notes.forEach(n => {
        if (n.para !== p.id) return;
        const words = n.start != null ? was.slice(n.start, n.end) : '', k = words ? p.text.indexOf(words) : -1;
        if (k >= 0) { n.start = k; n.end = k + words.length; } else { delete n.start; delete n.end; n.quote = p.text.length > 120 ? p.text.slice(0, 119) + '…' : p.text; }
        n.upd = stamp;
      });
      paras.push(p);
    }
    l.script.paras = paras; l.script.rev = new Date(stamp).toISOString(); l.updatedAt = l.scriptAt = stamp;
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

// The editor: the text, its tools and its foot. onPrompt: back to the prompter. Returns the element with flush()
// (save what was typed), chapterAt(paraId) (a new chapter above that line, its label ready to type), paste() and clear().
export function editView(logId, { onPrompt = () => {}, onImport = () => {} } = {}) {
  const log = byId('logs', logId);
  let saved = scriptText(log && log.script);
  const ta = h('textarea', { class: 'pr-edit-text', spellcheck: true, 'aria-label': 'The script: a line for each paragraph, § at the start of a line for a chapter', value: saved });
  const foot = h('div', { class: 'pr-edit-foot small', role: 'status' });
  const drawFoot = () => { foot.textContent = statLine(stats(ta.value)); };
  ta.addEventListener('input', drawFoot);
  const lineRange = () => { const v = ta.value, at = ta.selectionStart; const a = v.lastIndexOf('\n', at - 1) + 1, b = v.indexOf('\n', at); return [a, b < 0 ? v.length : b]; };
  // § Make chapter: the line the cursor is in becomes a chapter (or, if it is one, a paragraph again).
  const makeChapter = () => {
    const [a, b] = lineRange(), line = ta.value.slice(a, b), next = CH.test(line) ? line.replace(CH, '') : `§ ${line.trim() || 'Chapter'}`;
    ta.setRangeText(next, a, b, 'end'); ta.focus(); drawFoot();
  };
  const flush = () => { if (ta.value === saved) return 0; const n = applyText(logId, ta.value); saved = ta.value; if (n) toast(`Script saved: ${n} line${n === 1 ? '' : 's'} changed`); return n; };
  const paste = async () => { try { const t = await navigator.clipboard.readText(); if (!t) throw new Error('empty'); ta.focus(); ta.setRangeText(t, ta.selectionStart, ta.selectionEnd, 'end'); drawFoot(); } catch { toast('Nothing to paste, or the browser would not let Vdex read the clipboard. Paste into the text with the keyboard instead.'); } };
  const clear = () => { if (ta.value && !confirm('Clear the whole script? Its notes keep their quotes, no longer pinned to lines. Put it away without saving by undoing (Ctrl Z / ⌘ Z) first.')) return; ta.value = ''; ta.focus(); drawFoot(); };
  const save = () => { const blob = new Blob([ta.value + '\n'], { type: 'text/plain' }), a = h('a', { href: URL.createObjectURL(blob), download: `${((byId('logs', logId) || {}).script || {}).name || 'Script'}.txt` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const tools = h('div', { class: 'pr-edit-tools' },
    h('button', { type: 'button', class: 'btn ghost pr-make-chapter', onclick: makeChapter }, '§ Make chapter'),
    h('button', { type: 'button', class: 'btn ghost', onclick: paste }, 'Paste'),
    h('button', { type: 'button', class: 'btn ghost', onclick: () => { flush(); onImport(); } }, 'Import file…'),
    h('button', { type: 'button', class: 'btn ghost', onclick: clear }, 'Clear'),
    h('button', { type: 'button', class: 'btn ghost', onclick: save }, 'Save .txt'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'btn primary pr-to-prompt', onclick: () => onPrompt() }, '▶ Prompt'));
  ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); flush(); } });
  const el = h('div', { class: 'pr-edit' }, tools, ta, foot,
    h('p', { class: 'small muted pr-edit-help' }, 'A line for each paragraph. A line starting with § is a chapter. Lines you don’t change keep their notes and marks.'));
  drawFoot();
  // Put the cursor on a line of the script (where the prompter is), and make a new chapter above it if asked.
  const toLine = (paraId, chapter = false) => {
    const l = byId('logs', logId); const i = l && l.script ? l.script.paras.findIndex(p => p.id === paraId) : -1;
    const ls = ta.value.split('\n'); let at = 0; for (let k = 0; k < Math.max(0, i) && k < ls.length; k++) at += ls[k].length + 1;
    ta.focus(); ta.setSelectionRange(at, at);
    if (chapter) { ta.setRangeText(`§ Chapter\n`, at, at, 'start'); ta.setSelectionRange(at + 2, at + 9); drawFoot(); }
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 24; ta.scrollTop = Math.max(0, ta.value.slice(0, at).split('\n').length - 3) * lh;
  };
  return Object.assign(el, { flush, paste, clear, save, makeChapter, toLine, reload: () => { saved = scriptText((byId('logs', logId) || {}).script); ta.value = saved; drawFoot(); }, text: () => ta.value });
}
