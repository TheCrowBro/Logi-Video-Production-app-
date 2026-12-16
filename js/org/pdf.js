// Vdex for Organisations: PDFs made smaller on the device (Make smaller, docs/organisations-design.md §9.6.1 and
// §15.20; idea 26c, track B5c). Loaded only when a PDF is first sent below Original.
//
// A small, careful PDF rewriter, with no library: it reads the file's objects (classic cross-reference tables,
// cross-reference streams and object streams, following each update's /Prev), deflates streams that were stored
// without packing, makes large pictures smaller (as photos are: within the level's edge, at its floor), and writes a new file with one fresh cross-reference section. Text, drawings and fonts are never
// changed: an object it does not change is copied byte for byte, and the objects packed inside object streams stay in
// them as they were. Safety first: a PDF that is encrypted, signed (a signature covers the file's bytes, so any
// rewrite breaks it), carries JavaScript or a form (XFA, or fields to fill in), or anything this file does not understand is not rewritten at
// all; nor is one whose rewrite is not smaller or does not read back (pages and pictures as before) with this file's
// own reader. Then the person's file goes untouched, and `why` says why.
import { LIMITS } from './proto.js';
import { LEVEL, reference, search } from './smaller.js';

const enc = new TextEncoder();
const latin = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return s; };
const cat = parts => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const bytes = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };

/* ------------------------------------------------- the objects ------------------------------------------------- */
export class Name { constructor(v) { this.v = v; } }
export class Ref { constructor(n, g) { this.n = n; this.g = g; } }
export class Str { constructor(b) { this.b = b; } }          // a string's bytes (written back as hex: exact)
class Kw { constructor(v) { this.v = v; } }                   // a keyword that is not a value (obj, stream, R …)
const isDict = v => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Name) && !(v instanceof Ref) && !(v instanceof Str) && !(v instanceof Kw);
const nm = v => (v instanceof Name ? v.v : null);
class Bad extends Error { constructor(m) { super(m); this.name = 'PdfError'; } }
const no = m => { throw new Bad(m); };

const WS = new Uint8Array(256); for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
const DL = new Uint8Array(256); for (const c of '()<>[]{}/%') DL[c.charCodeAt(0)] = 1;
const NUM = /^[+-]?(\d+\.?\d*|\.\d+)$/;

// A reader of PDF syntax over bytes `u` from `p`.
class Lex {
  constructor(u, p = 0) { this.u = u; this.p = p; }
  ws() { const u = this.u; for (;;) { while (this.p < u.length && WS[u[this.p]]) this.p++; if (u[this.p] !== 0x25) return; while (this.p < u.length && u[this.p] !== 10 && u[this.p] !== 13) this.p++; } }
  word() { const u = this.u, s = this.p; while (this.p < u.length && !WS[u[this.p]] && !DL[u[this.p]]) this.p++; return latin(u.subarray(s, this.p)); }
  // The next value. Two numbers then R are a reference.
  value(depth = 0) {
    if (depth > 64) no('too deep');
    this.ws(); const u = this.u, c = u[this.p];
    if (this.p >= u.length) no('end');
    if (c === 0x2F) { this.p++; const s = this.p; while (this.p < u.length && !WS[u[this.p]] && !DL[u[this.p]]) this.p++; return new Name(latin(u.subarray(s, this.p)).replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))); }
    if (c === 0x3C && u[this.p + 1] === 0x3C) {
      this.p += 2; const d = Object.create(null);
      for (;;) { this.ws(); if (u[this.p] === 0x3E && u[this.p + 1] === 0x3E) { this.p += 2; return d; } const k = this.value(depth + 1); if (!(k instanceof Name)) no('dict key'); d[k.v] = this.value(depth + 1); }
    }
    if (c === 0x3C) { this.p++; const s = this.p; while (this.p < u.length && u[this.p] !== 0x3E) this.p++; if (this.p >= u.length) no('hex'); let h = latin(u.subarray(s, this.p++)).replace(/[\0\t\n\f\r ]/g, ''); if (/[^0-9A-Fa-f]/.test(h)) no('hex'); if (h.length & 1) h += '0'; const b = new Uint8Array(h.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return new Str(b); }
    if (c === 0x28) return this.lit();
    if (c === 0x5B) { this.p++; const a = []; for (;;) { this.ws(); if (u[this.p] === 0x5D) { this.p++; return a; } if (this.p >= u.length) no('array'); a.push(this.value(depth + 1)); } }
    if (DL[c]) no('delimiter ' + String.fromCharCode(c));
    const w = this.word();
    if (NUM.test(w)) {
      if (/^\d+$/.test(w)) { const at = this.p; this.ws(); const g = this.word(); if (/^\d+$/.test(g)) { this.ws(); if (this.word() === 'R') return new Ref(+w, +g); } this.p = at; }
      return Number(w);
    }
    if (w === 'true') return true; if (w === 'false') return false; if (w === 'null') return null;
    if (!w) no('nothing');
    return new Kw(w);
  }
  lit() {
    const u = this.u, out = []; let depth = 1; this.p++;
    while (this.p < u.length) {
      let c = u[this.p++];
      if (c === 0x5C) {
        c = u[this.p++];
        const m = { 0x6E: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12, 0x28: 0x28, 0x29: 0x29, 0x5C: 0x5C }[c];
        if (m !== undefined) out.push(m);
        else if (c >= 0x30 && c <= 0x37) { let v = c - 0x30; for (let k = 0; k < 2 && u[this.p] >= 0x30 && u[this.p] <= 0x37; k++) v = v * 8 + u[this.p++] - 0x30; out.push(v & 255); }
        else if (c === 13) { if (u[this.p] === 10) this.p++; } else if (c !== 10) out.push(c);
        continue;
      }
      if (c === 0x28) depth++; else if (c === 0x29 && !--depth) return new Str(Uint8Array.from(out));
      out.push(c);
    }
    no('string');
  }
}

// Writing a value back. Names and strings are written so they read back as the same bytes.
const NAME_OK = c => c > 0x20 && c < 0x7F && !DL[c] && c !== 0x23;
export function write(v) {
  if (v === null) return 'null'; if (v === true) return 'true'; if (v === false) return 'false';
  if (typeof v === 'number') { if (!Number.isFinite(v)) no('number'); return Number.isInteger(v) ? String(v) : String(+v.toFixed(6)); }
  if (v instanceof Name) { let s = '/'; for (let i = 0; i < v.v.length; i++) { const c = v.v.charCodeAt(i); s += NAME_OK(c) ? v.v[i] : '#' + c.toString(16).padStart(2, '0'); } return s; }
  if (v instanceof Ref) return v.n + ' ' + v.g + ' R';
  if (v instanceof Str) { let s = '<'; for (const c of v.b) s += c.toString(16).padStart(2, '0'); return s + '>'; }
  if (Array.isArray(v)) return '[' + v.map(write).join(' ') + ']';
  if (isDict(v)) return '<<' + Object.keys(v).map(k => write(new Name(k)) + ' ' + write(v[k])).join(' ') + '>>';
  no('value');
}

/* ------------------------------------------------- unpacking ------------------------------------------------- */
// inflate(bytes, most) → what a FlateDecode stream holds (zlib), never more than `most` bytes.
export async function inflate(b, most) {
  const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter();
  w.write(b).catch(() => {}); w.close().catch(() => {});
  const r = ds.readable.getReader(), out = []; let n = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > most) { r.cancel().catch(() => {}); no('too large unpacked'); } out.push(value); }
  return cat(out);
}
export async function deflate(b) { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); }
// PNG predictors (10–15) as /DecodeParms gives them; 1 or none: as it is. TIFF's (2) is not read.
export function unpredict(d, parms) {
  const P = (isDict(parms) && parms.Predictor) || 1;
  if (P === 1) return d;
  if (P < 10 || P > 15) no('predictor');
  const colors = parms.Colors || 1, bpc = parms.BitsPerComponent || 8, cols = parms.Columns || 1;
  const bpp = Math.max(1, Math.ceil(colors * bpc / 8)), row = Math.ceil(colors * bpc * cols / 8), rows = Math.floor(d.length / (row + 1));
  const out = new Uint8Array(rows * row); let prev = new Uint8Array(row);
  for (let r = 0; r < rows; r++) {
    const t = d[r * (row + 1)], src = d.subarray(r * (row + 1) + 1, (r + 1) * (row + 1)), cur = out.subarray(r * row, (r + 1) * row);
    for (let i = 0; i < row; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0, x = src[i];
      if (t === 0) cur[i] = x; else if (t === 1) cur[i] = x + a; else if (t === 2) cur[i] = x + b; else if (t === 3) cur[i] = x + ((a + b) >> 1);
      else if (t === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); cur[i] = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); } else no('png filter');
    }
    prev = cur;
  }
  return out;
}
const filters = d => { const f = d.Filter; return f === undefined ? [] : f instanceof Name ? [f.v] : Array.isArray(f) && f.every(x => x instanceof Name) ? f.map(x => x.v) : no('filter'); };
const parmsOf = d => (Array.isArray(d.DecodeParms) ? d.DecodeParms[0] : d.DecodeParms);

/* ------------------------------------------------- reading ------------------------------------------------- */
const MAX_UNPACK = 64 * 1048576;   // the most an object or cross-reference stream may unpack to
// read(u) → the document: { u, head, trailer, entries (number → { t: 1, off, g } | { t: 2, stm, i }), get(n),
// obj(n) → { n, g, value, stream?, start, end } for a stored object, all() }. Throws a PdfError where it cannot.
export async function read(u) {
  if (latin(u.subarray(0, 5)) !== '%PDF-') no('not a PDF at its first byte');
  const tail = latin(u.subarray(Math.max(0, u.length - 2048))), at = tail.lastIndexOf('startxref');
  if (at < 0) no('no startxref');
  const sx = new Lex(bytes(tail), at + 9); sx.ws(); let off = Number(sx.word());
  const doc = { u, entries: new Map(), trailer: null, stored: new Map(), packed: new Map(), xrefStm: new Set(), sections: 0 };
  const seen = new Set();
  while (Number.isInteger(off) && off >= 0) {
    if (seen.has(off) || seen.size > 500) no('cross-reference loop'); seen.add(off);
    if (off >= u.length) no('cross-reference out of the file');
    const lx = new Lex(u, off); lx.ws(); const start = lx.p, w = lx.word();
    let tr;
    if (w === 'xref') { tr = table(doc, lx); if (Number.isInteger(tr.XRefStm)) await xstream(doc, tr.XRefStm, true); }
    else { lx.p = start; tr = await xstream(doc, off, false); }
    if (!doc.trailer) doc.trailer = tr;
    doc.sections++;
    off = tr.Prev;
  }
  if (!doc.trailer || !(doc.trailer.Root instanceof Ref)) no('no catalogue');
  return doc;
}
function table(doc, lx) {
  for (;;) {
    lx.ws(); const at = lx.p, a = lx.word();
    if (a === 'trailer') { const t = lx.value(); if (!isDict(t)) no('trailer'); return t; }
    if (!/^\d+$/.test(a)) { lx.p = at; no('xref table'); }
    lx.ws(); const n = Number(lx.word()); if (!Number.isInteger(n) || n < 0 || n > 8388608) no('xref count');
    for (let i = 0; i < n; i++) {
      lx.ws(); const o = lx.word(); lx.ws(); const g = lx.word(); lx.ws(); const t = lx.word();
      if (!/^\d+$/.test(o) || !/^\d+$/.test(g) || (t !== 'n' && t !== 'f')) no('xref entry');
      const num = Number(a) + i;
      if (!doc.entries.has(num)) doc.entries.set(num, t === 'n' ? { t: 1, off: Number(o), g: Number(g) } : { t: 0 });
    }
  }
}
// A cross-reference stream at `off`. `under`: read for a classic table's /XRefStm (its entries only fill the gaps).
async function xstream(doc, off, under) {
  const o = parseAt(doc, doc.u, off, null);
  if (!o.stream || nm(o.value.Type) !== 'XRef') no('not a cross-reference');
  doc.xrefStm.add(o.n);
  const d = o.value, W = d.W, size = d.Size;
  if (!Array.isArray(W) || W.length !== 3 || !W.every(x => Number.isInteger(x) && x >= 0 && x <= 8) || !Number.isInteger(size)) no('xref stream');
  const data = await decoded(doc, o, MAX_UNPACK), idx = Array.isArray(d.Index) ? d.Index : [0, size], rowLen = W[0] + W[1] + W[2];
  let p = 0;
  const field = (n, dflt) => { if (!n) return dflt; let v = 0; for (let k = 0; k < n; k++) v = v * 256 + data[p++]; return v; };
  for (let s = 0; s + 1 < idx.length; s += 2) {
    for (let i = 0; i < idx[s + 1]; i++) {
      if (p + rowLen > data.length) no('xref stream short');
      const t = field(W[0], 1), f2 = field(W[1], 0), f3 = field(W[2], 0), num = idx[s] + i;
      if (doc.entries.has(num)) continue;
      if (t === 1) doc.entries.set(num, { t: 1, off: f2, g: f3 }); else if (t === 2) doc.entries.set(num, { t: 2, stm: f2, i: f3 }); else if (t === 0) { if (!under) doc.entries.set(num, { t: 0 }); }
    }
  }
  return d;
}
// The object stored at `off`: "n g obj value [stream … endstream] endobj". `want`: the number it must have.
function parseAt(doc, u, off, want) {
  const lx = new Lex(u, off); lx.ws();
  const n = Number(lx.word()); lx.ws(); const g = Number(lx.word()); lx.ws();
  if (!Number.isInteger(n) || !Number.isInteger(g) || lx.word() !== 'obj') no('not an object at ' + off);
  if (want !== null && want !== n) no('another object at ' + off);
  const value = lx.value(); let stream = null;
  lx.ws(); let at = lx.p, w = lx.word();
  if (w === 'stream') {
    if (!isDict(value)) no('stream without a dictionary');
    let s = lx.p; if (u[s] === 13 && u[s + 1] === 10) s += 2; else if (u[s] === 10 || u[s] === 13) s++;
    let len = value.Length, exact = true;
    if (len instanceof Ref) { try { len = lengthOf(doc, len); } catch { len = -1; } }
    let e = Number.isInteger(len) && len >= 0 ? s + len : -1;
    if (e >= 0 && e <= u.length) { const k = new Lex(u, e); k.ws(); if (k.word() !== 'endstream') e = -1; else lx.p = k.p; } else e = -1;
    if (e < 0) {                                                      // a wrong /Length: found by its end, and never changed
      exact = false; const k = find(u, 'endstream', s); if (k < 0) no('no endstream'); e = k; if (u[e - 1] === 10) e--; if (u[e - 1] === 13) e--; lx.p = k + 9;
    }
    stream = { s, e, exact };
    lx.ws(); at = lx.p; w = lx.word();
  }
  if (w !== 'endobj') { lx.p = at; no('no endobj at ' + off); }
  return { n, g, value, stream, start: off, end: lx.p };
}
function lengthOf(doc, ref) {
  const e = doc.entries.get(ref.n); if (!e || e.t !== 1) no('length');
  const o = parseAt(doc, doc.u, e.off, ref.n); if (!Number.isInteger(o.value)) no('length'); return o.value;
}
function find(u, s, from) { const a = s.charCodeAt(0); outer: for (let i = from; i <= u.length - s.length; i++) { if (u[i] !== a) continue; for (let k = 1; k < s.length; k++) if (u[i + k] !== s.charCodeAt(k)) continue outer; return i; } return -1; }
// A stream's bytes as its filters give them (only FlateDecode, with PNG predictors, is read).
async function decoded(doc, o, most) {
  const fs = filters(o.value), raw = (o.u || doc.u).subarray(o.stream.s, o.stream.e);
  if (!fs.length) return raw;
  if (fs.length !== 1 || fs[0] !== 'FlateDecode') no('a filter this reader does not read');
  return unpredict(await inflate(raw, most), parmsOf(o.value));
}
// get(doc, n) → the object numbered n ({ value, stream?, … }), stored or packed in an object stream; null if free.
export async function get(doc, n) {
  const e = doc.entries.get(n); if (!e || e.t === 0) return null;
  if (e.t === 1) { if (!doc.stored.has(n)) doc.stored.set(n, parseAt(doc, doc.u, e.off, n)); return doc.stored.get(n); }
  if (!doc.packed.has(e.stm)) {
    const s = await get(doc, e.stm); if (!s || !s.stream || nm(s.value.Type) !== 'ObjStm') no('object stream');
    const data = await decoded(doc, s, MAX_UNPACK), N = s.value.N, first = s.value.First;
    if (!Number.isInteger(N) || !Number.isInteger(first)) no('object stream');
    const lx = new Lex(data, 0), heads = [];
    for (let i = 0; i < N; i++) { lx.ws(); const a = Number(lx.word()); lx.ws(); const b = Number(lx.word()); if (!Number.isInteger(a) || !Number.isInteger(b)) no('object stream head'); heads.push([a, b]); }
    doc.packed.set(e.stm, { data, first, heads });
  }
  const p = doc.packed.get(e.stm), h = p.heads[e.i]; if (!h || h[0] !== n) no('packed object');
  return { n, g: 0, value: new Lex(p.data, p.first + h[1]).value(), stream: null, packed: true };
}
export const resolve = async (doc, v) => { for (let k = 0; v instanceof Ref && k < 32; k++) { const o = await get(doc, v.n); v = o ? o.value : null; } return v; };

/* ------------------------------------------------- what the file holds ------------------------------------------------- */
// facts(doc) → { pages, images: [{ n, w, h, filter, bytes }], why } where `why` names what forbids a rewrite:
// 'encrypted', 'signed', 'script' (JavaScript, an XFA form, or a form to fill in: any field, /FT), or '' for none.
export async function facts(doc) {
  let why = doc.trailer.Encrypt !== undefined ? 'encrypted' : '', form = false;
  const images = [], nums = [...doc.entries.keys()].sort((a, b) => a - b);
  const look = (v, depth = 0) => {
    if (depth > 64 || why === 'encrypted') return;
    if (Array.isArray(v)) { for (const x of v) look(x, depth + 1); return; }
    if (!isDict(v)) return;
    if (nm(v.FT) === 'Sig' || nm(v.Type) === 'Sig' || (v.ByteRange !== undefined && v.Contents !== undefined) || (isDict(v.Perms) && (v.Perms.DocMDP !== undefined || v.Perms.UR3 !== undefined))) why = why || 'signed';
    if (v.JS !== undefined || nm(v.S) === 'JavaScript' || v.JavaScript !== undefined || v.XFA !== undefined) why = why || 'script';
    if (v.FT !== undefined) form = true;                             // a form's field: the guide promises a form goes as it was (a signature still says so first)
    if (isDict(v.SigFlags) || (Number.isInteger(v.SigFlags) && v.SigFlags & 1)) why = why || 'signed';
    for (const k in v) look(v[k], depth + 1);
  };
  for (const n of nums) {
    const o = await get(doc, n); if (!o) continue;
    look(o.value);
    if (o.stream && nm(o.value.Subtype) === 'Image') images.push({ n, w: o.value.Width, h: o.value.Height, filter: filters(o.value).join(','), bytes: o.stream.e - o.stream.s });
  }
  return { pages: await pageCount(doc), images, why: why || (form ? 'script' : '') };
}
async function pageCount(doc) {
  const root = await resolve(doc, doc.trailer.Root); if (!isDict(root)) no('catalogue');
  let n = 0; const seen = new Set();
  const walk = async (r, depth) => {
    if (depth > 64) no('page tree too deep');
    if (r instanceof Ref) { if (seen.has(r.n)) no('page tree loop'); seen.add(r.n); }
    const d = await resolve(doc, r); if (!isDict(d)) no('page tree');
    if (nm(d.Type) === 'Page' || (!Array.isArray(d.Kids) && nm(d.Type) !== 'Pages')) { n++; return; }
    const kids = await resolve(doc, d.Kids); if (!Array.isArray(kids)) no('page kids');
    for (const k of kids) await walk(k, depth + 1);
  };
  await walk(root.Pages, 0);
  return n;
}

/* ------------------------------------------------- writing ------------------------------------------------- */
// rebuild(doc, changed) → the bytes of a new PDF: every object in use, in number order, each the one the newest
// cross-reference names; an object in `changed` (number → { dict, data }) written anew, any other copied byte for byte;
// the objects packed in object streams left there; old cross-reference streams left out; one fresh cross-reference
// section (a table, or a stream where objects are packed) and a trailer that keeps /Root, /Info and /ID.
export async function rebuild(doc, changed = new Map()) {
  const u = doc.u, nl = u.indexOf(10), cr = u.indexOf(13), eol = [nl, cr].filter(x => x > 0).sort((a, b) => a - b)[0];
  const head = latin(u.subarray(0, eol > 0 && eol < 32 ? eol : 8)).trim();
  if (!/^%PDF-\d\.\d$/.test(head)) no('header');
  const parts = [bytes(head + '\n%\xE2\xE3\xCF\xD3\n')]; let pos = parts[0].length;
  const put = b => { parts.push(b); pos += b.length; };
  const offs = new Map(), packed = new Map(); let top = 0;
  for (const n of [...doc.entries.keys()].sort((a, b) => a - b)) {
    const e = doc.entries.get(n); if (e.t === 0 || n === 0) continue;
    top = Math.max(top, n);
    if (e.t === 2) { packed.set(n, e); continue; }
    if (doc.xrefStm.has(n)) continue;                                  // an old cross-reference: the new one replaces it
    const o = await get(doc, n), c = changed.get(n);
    offs.set(n, { off: pos, g: o.g });
    if (c) { put(bytes(n + ' ' + o.g + ' obj\n' + write(c.dict) + '\nstream\n')); put(c.data); put(bytes('\nendstream\nendobj\n')); }
    else { put(u.subarray(o.start, o.end)); put(bytes('\n')); }
  }
  const t = doc.trailer, keep = {};
  for (const k of ['Root', 'Info', 'ID']) if (t[k] !== undefined) keep[k] = t[k];
  if (!packed.size) {
    const size = top + 1, rows = ['xref\n0 ' + size + '\n0000000000 65535 f\r\n'];
    for (let n = 1; n < size; n++) { const o = offs.get(n); rows.push(o ? String(o.off).padStart(10, '0') + ' ' + String(o.g).padStart(5, '0') + ' n\r\n' : '0000000000 00000 f\r\n'); }
    const at = pos; put(bytes(rows.join('') + 'trailer\n' + write({ Size: size, ...keep }) + '\nstartxref\n' + at + '\n%%EOF\n'));
  } else {
    const me = top + 1, size = me + 1, W = [1, 4, 2], row = new Uint8Array(size * 7), at = pos;
    const set = (n, a, b, c) => { const p = n * 7; row[p] = a; row[p + 1] = b >>> 24; row[p + 2] = b >>> 16 & 255; row[p + 3] = b >>> 8 & 255; row[p + 4] = b & 255; row[p + 5] = c >> 8 & 255; row[p + 6] = c & 255; };
    set(0, 0, 0, 65535);
    for (let n = 1; n < size; n++) { const o = offs.get(n), q = packed.get(n); if (n === me) set(n, 1, at, 0); else if (o) set(n, 1, o.off, o.g); else if (q) set(n, 2, q.stm, q.i); else set(n, 0, 0, 0); }
    if (pos > 0xFFFFFFFF) no('too large');
    const data = await deflate(row);
    put(bytes(me + ' 0 obj\n' + write({ Type: new Name('XRef'), Size: size, W, ...keep, Filter: new Name('FlateDecode'), Length: data.length }) + '\nstream\n')); put(data);
    put(bytes('\nendstream\nendobj\nstartxref\n' + at + '\n%%EOF\n'));
  }
  return new Blob(parts, { type: 'application/pdf' });
}

/* ------------------------------------------------- making smaller ------------------------------------------------- */
// Streams stored without packing (a page's drawing, a font) deflated, where that saves room. Not XMP metadata (kept
// readable, as PDF/A asks), nor a stream whose /Length was wrong (left exactly as it was).
async function packStreams(doc, changed, signal) {
  for (const n of doc.entries.keys()) {
    if (signal && signal.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
    const e = doc.entries.get(n); if (e.t !== 1 || changed.has(n) || doc.xrefStm.has(n)) continue;
    const o = await get(doc, n); if (!o || !o.stream || !o.stream.exact) continue;
    const d = o.value, raw = doc.u.subarray(o.stream.s, o.stream.e);
    if (d.Filter !== undefined && !(Array.isArray(d.Filter) && !d.Filter.length)) continue;
    if (d.DecodeParms !== undefined || d.F !== undefined || nm(d.Type) === 'Metadata' || nm(d.Type) === 'XRef' || raw.length < 64) continue;
    const z = await deflate(raw);
    if (z.length + 24 >= raw.length) continue;
    const dict = { ...d, Filter: new Name('FlateDecode'), Length: z.length }; delete dict.DL;
    changed.set(n, { dict, data: z });
  }
}
// Pictures in a PDF (§15.20): a JPEG (DCTDecode) or a picture stored deflated or bare, in RGB or grey (or an ICC
// profile of three colours, kept as it is), of 8 bits, larger than MIN_IMAGE bytes, drawn again within the level's
// edge and written as a JPEG at the lowest quality that keeps the level's floor (smaller.js search(), as a photo is),
// and only where that saves a tenth. Left exactly as they were: CMYK and every other colour space, masks (a picture
// with one, a picture used as one, a stencil), /Decode arrays, JBIG2, JPEG 2000, CCITT and other filters, a picture
// this browser does not read at its stated size, and one whose /Length was wrong. A grey picture becomes RGB (a
// browser writes JPEGs of three colours). Where it is placed on the page never changes: a PDF draws a picture into
// the box the page gives it, whatever its pixels.
export const PDF_LEVEL = Object.freeze({ standard: { edge: 2000, floor: LEVEL.standard.floor }, high: { edge: 3000, floor: LEVEL.high.floor } });
const MIN_IMAGE = 32 * 1024, MAX_PIXELS = 40e6;
// The number of colours a JPEG's frame header says, 0 where it has none.
export function jpegComps(u) {
  if (u[0] !== 0xFF || u[1] !== 0xD8) return 0;
  for (let i = 2; i + 9 < u.length;) {
    if (u[i] !== 0xFF) return 0;
    const m = u[i + 1]; if (m === 0xFF) { i++; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return u[i + 9];
    if (m === 0xD9 || m === 0xDA) return 0;
    i += 2 + (u[i + 2] << 8 | u[i + 3]);
  }
  return 0;
}
async function colourOf(doc, cs) {
  const v = await resolve(doc, cs);
  if (nm(v) === 'DeviceRGB') return { comps: 3 };
  if (nm(v) === 'DeviceGray') return { comps: 1, toRgb: true };
  if (Array.isArray(v) && v.length === 2 && nm(v[0]) === 'ICCBased') { const icc = v[1] instanceof Ref ? await get(doc, v[1].n) : null; if (icc && icc.stream && icc.value.N === 3) return { comps: 3 }; }
  return null;
}
const fit = (w, h, edge) => { const k = Math.min(1, edge / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; };
async function shrinkImages(doc, changed, level, signal, onProgress) {
  const L = PDF_LEVEL[level] || PDF_LEVEL.standard, masks = new Set(), pics = [];
  for (const n of doc.entries.keys()) {
    const e = doc.entries.get(n); if (e.t !== 1 || doc.xrefStm.has(n)) continue;
    const o = await get(doc, n); if (!o || !o.stream || nm(o.value.Subtype) !== 'Image') continue;
    for (const k of ['SMask', 'Mask']) if (o.value[k] instanceof Ref) masks.add(o.value[k].n);
    pics.push(o);
  }
  let i = 0;
  for (const o of pics) {
    if (signal && signal.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
    if (onProgress) onProgress(0.85 * i++ / pics.length);
    const d = o.value, w = d.Width, h = d.Height, raw = doc.u.subarray(o.stream.s, o.stream.e);
    if (masks.has(o.n) || !o.stream.exact || raw.length < MIN_IMAGE || !Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || w * h > MAX_PIXELS) continue;
    if (d.ImageMask === true || d.Mask !== undefined || d.SMask !== undefined || (d.SMaskInData !== undefined && d.SMaskInData !== 0) || d.Decode !== undefined || d.BitsPerComponent !== 8 || d.OPI !== undefined || d.Alternates !== undefined || d.F !== undefined) continue;
    const cs = await colourOf(doc, d.ColorSpace); if (!cs) continue;
    let fs; try { fs = filters(d); } catch { continue; }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    try {
      if (fs.length === 1 && fs[0] === 'DCTDecode') {
        if (d.DecodeParms !== undefined || jpegComps(raw) !== cs.comps) continue;
        let bmp; try { bmp = await createImageBitmap(new Blob([raw], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', imageOrientation: 'none' }); } catch { continue; }
        try { if (bmp.width !== w || bmp.height !== h) continue; g.drawImage(bmp, 0, 0); } finally { if (bmp.close) bmp.close(); }
      } else if (!fs.length || (fs.length === 1 && fs[0] === 'FlateDecode')) {
        const p = parmsOf(d), need = w * h * cs.comps;
        if (isDict(p) && (p.Predictor || 1) !== 1 && ((p.Colors || 1) !== cs.comps || (p.Columns || 1) !== w || (p.BitsPerComponent || 8) !== 8)) continue;
        let px; try { px = fs.length ? unpredict(await inflate(raw, need + (h + 1) * (1 + w * cs.comps)), p) : raw; } catch { continue; }
        if (px.length < need) continue;
        const img = g.createImageData(w, h), q = img.data;
        for (let k = 0, j = 0; k < w * h; k++, j += cs.comps) { const a = px[j]; q[k * 4] = a; q[k * 4 + 1] = cs.comps === 3 ? px[j + 1] : a; q[k * 4 + 2] = cs.comps === 3 ? px[j + 2] : a; q[k * 4 + 3] = 255; }
        g.putImageData(img, 0, 0);
      } else continue;
    } catch { continue; }
    const [tw, th] = fit(w, h, L.edge);
    let t = c; if (tw !== w || th !== h) { t = document.createElement('canvas'); t.width = tw; t.height = th; const tg = t.getContext('2d'); tg.imageSmoothingQuality = 'high'; tg.drawImage(c, 0, 0, tw, th); }
    const best = await search(t, reference(t), 'image/jpeg', L.floor);
    if (!best || best.blob.size > raw.length * 0.9) continue;
    const data = new Uint8Array(await best.blob.arrayBuffer());
    const dict = { ...d, Filter: new Name('DCTDecode'), Width: tw, Height: th, BitsPerComponent: 8, Length: data.length };
    delete dict.DecodeParms; delete dict.DL;
    if (cs.toRgb) dict.ColorSpace = new Name('DeviceRGB');
    changed.set(o.n, { dict, data });
  }
}
// The person is told in these words why their PDF went as it was (§15.20).
export const WHY = Object.freeze({
  original: 'Original: sent as it was.',
  encrypted: 'It is protected with a password, so it was sent as it was.',
  signed: 'It is signed, and making it smaller would break the signature, so it was sent as it was.',
  script: 'It has a form or scripts that could stop working, so it was sent as it was.',
  'not-understood': 'Vdex could not read all of it safely, so it was sent as it was.',
  'not-smaller': 'It could not be made smaller, so it was sent as it was.',
  unchecked: 'The smaller copy did not read back exactly, so it was sent as it was.',
  'too-large': 'It is too large to make smaller on this device, so it was sent as it was.',
  unsupported: 'This device cannot make PDFs smaller, so it was sent as it was.',
});
export const isPdf = u => latin(u.subarray(0, 5)) === '%PDF-';
// shrink(file, { level, signal, onProgress }) → { blob, why }. blob: the smaller PDF; or, with `why` (a key of WHY),
// the person's own file, untouched. Never on the server; nothing in the file but its packing and its pictures changes.
export async function shrink(file, { level = 'standard', signal = null, onProgress = null } = {}) {
  const same = why => ({ blob: file, why });
  if (level === 'original') return same('original');
  if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') return same('unsupported');
  if (!(file.size > 0) || file.size > LIMITS.fileBytes) return same('too-large');
  const u = new Uint8Array(await file.arrayBuffer());
  if (!isPdf(u)) return same('not-understood');
  let doc, before;
  try { doc = await read(u); before = await facts(doc); } catch (e) { if (e && e.name === 'AbortError') throw e; return same('not-understood'); }
  if (before.why) return same(before.why);
  const changed = new Map();
  let out;
  try {
    await shrinkImages(doc, changed, level, signal, onProgress);
    await packStreams(doc, changed, signal);
    if (onProgress) onProgress(0.9);
    out = await rebuild(doc, changed);
  } catch (e) { if (e && e.name === 'AbortError') throw e; return same('not-understood'); }
  if (out.size >= file.size) return same('not-smaller');
  if (!(await same2(before, out, changed))) return same('unchecked');
  if (onProgress) onProgress(1);
  return { blob: new File([out], file.name || 'document.pdf', { type: 'application/pdf' }), why: '' };
}
// Does the new file read back with this reader, with the same pages and the same pictures (each picture made
// smaller a JPEG of three colours at its new size)?
async function same2(before, blob, changed) {
  try {
    const d = await read(new Uint8Array(await blob.arrayBuffer())), after = await facts(d);
    for (const n of d.entries.keys()) await get(d, n);
    const pic = new Map(after.images.map(i => [i.n, i]));
    for (const [n, c] of changed) {
      if (nm(c.dict.Subtype) !== 'Image') continue;
      const i = pic.get(n), o = await get(d, n);
      if (!i || i.w !== c.dict.Width || i.h !== c.dict.Height || i.filter !== 'DCTDecode' || jpegComps(d.u.subarray(o.stream.s, o.stream.e)) !== 3) return false;
    }
    return !after.why && after.pages === before.pages && after.images.length === before.images.length;
  } catch { return false; }
}
