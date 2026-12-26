// Vdex for Organisations, Make smaller: PDFs rewritten on the device (docs/organisations-design.md §9.6.1, §15.20;
// idea 26c, track B5c). js/org/pdf.js reads a PDF's objects (classic cross-reference tables, cross-reference streams
// with PNG predictors, object streams, updates chained by /Prev), deflates streams stored without packing and writes a
// new file with one fresh cross-reference section. What it does not change it copies byte for byte. An encrypted,
// signed or scripted PDF, one it cannot read, one that would not be smaller, and anything at Original go untouched,
// with the reason. The PDFs are built here, and the output is checked by a reader of this spec's own (in Node, not
// pdf.js), and by poppler's pdfinfo where the machine has it. Runs in one page of the app (no server).
const { chromium } = require('playwright');
const zlib = require('zlib'), { execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));

/* ------------------------------------------- PDFs made here ------------------------------------------- */
const B = s => Buffer.from(s, 'latin1');
// build(objs, { xstream, packed, trailer, version }) → a PDF. objs: { n: body string | { dict, data } }. With
// `xstream`, a cross-reference stream (PNG predictor 12, as Acrobat writes); objects in `packed` go in an object stream.
function build(objs, { xstream = false, packed = [], trailer = '', version = '1.4', after = null } = {}) {
  const parts = [B('%PDF-' + version + '\n%\xE2\xE3\xCF\xD3\n')]; let pos = parts[0].length;
  const put = b => { parts.push(b); pos += b.length; };
  const offs = {}, nums = Object.keys(objs).map(Number).filter(n => !packed.includes(n)).sort((a, b) => a - b);
  const body = (n, o) => typeof o === 'string' ? B(n + ' 0 obj\n' + o + '\nendobj\n') : Buffer.concat([B(n + ' 0 obj\n' + o.dict.replace('LEN', o.data.length) + '\nstream\n'), o.data, B('\nendstream\nendobj\n')]);
  for (const n of nums) { offs[n] = pos; put(body(n, objs[n])); }
  let top = Math.max(...Object.keys(objs).map(Number));
  let stm = 0; const inStm = {};
  if (packed.length) {
    stm = ++top; let head = '', data = '';
    packed.forEach((n, i) => { head += n + ' ' + data.length + ' '; data += objs[n] + '\n'; inStm[n] = i; });
    const z = zlib.deflateSync(B(head + data)); offs[stm] = pos;
    put(Buffer.concat([B(stm + ' 0 obj\n<</Type/ObjStm/N ' + packed.length + '/First ' + head.length + '/Filter/FlateDecode/Length ' + z.length + '>>\nstream\n'), z, B('\nendstream\nendobj\n')]));
  }
  if (!xstream) {
    const size = top + 1; let t = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
    for (let n = 1; n < size; n++) t += offs[n] !== undefined ? String(offs[n]).padStart(10, '0') + ' 00000 n \n' : '0000000000 00000 f \n';
    const at = pos; put(B(t + 'trailer\n<</Size ' + size + ' ' + trailer + '>>\nstartxref\n' + at + '\n%%EOF\n'));
  } else {
    const me = ++top, size = me + 1, rows = [], at = pos; offs[me] = at;
    for (let n = 0; n < size; n++) rows.push(n === 0 ? [0, 0, 255] : inStm[n] !== undefined ? [2, stm, inStm[n]] : offs[n] !== undefined ? [1, offs[n], 0] : [0, 0, 0]);
    // W [1 3 1], each row PNG-filtered "Up" (type 2), as Acrobat's predictor 12 does
    const raw = rows.map(([t, a, b]) => [t, a >> 16 & 255, a >> 8 & 255, a & 255, b]); const filt = [];
    raw.forEach((r, i) => { filt.push(2); const prev = i ? raw[i - 1] : [0, 0, 0, 0, 0]; r.forEach((v, k) => filt.push((v - prev[k]) & 255)); });
    const z = zlib.deflateSync(Buffer.from(filt));
    put(Buffer.concat([B(me + ' 0 obj\n<</Type/XRef/Size ' + size + '/W[1 3 1]/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 5>> ' + trailer + '/Length ' + z.length + '>>\nstream\n'), z, B('\nendstream\nendobj\nstartxref\n' + at + '\n%%EOF\n')]));
  }
  let out = Buffer.concat(parts);
  if (after) out = after(out, top);
  return out;
}
const TEXT = n => { let s = 'BT /F1 11 Tf 72 720 Td 14 TL\n'; for (let i = 0; i < n; i++) s += '(Call sheet line ' + i + ': crew call 07:00 at the harbour, gear from the store.) Tj T*\n'; return s + 'ET\n0 0 1 RG 72 100 m 500 100 l S\n'; };
const page = (n, content, parent = 2) => '<</Type/Page/Parent ' + parent + ' 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents ' + content + ' 0 R>>';
const FONT = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>';
// an embedded "font" already packed, which must come out byte for byte
const fontData = zlib.deflateSync(Buffer.from('FONT-PROGRAM-' + 'x'.repeat(3000)));
const basic = (content) => ({
  1: '<</Type/Catalog/Pages 2 0 R/Metadata 9 0 R>>', 2: '<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>',
  3: page(3, 6), 4: page(4, 7), 5: FONT,
  6: { dict: '<</Length LEN>>', data: B(content || TEXT(60)) }, 7: { dict: '<</Length LEN>>', data: B(TEXT(40)) },
  8: '<</Title(Harbour shoot \\(day 1\\))/Producer(Spec 370)>>',
  9: { dict: '<</Type/Metadata/Subtype/XML/Length LEN>>', data: B('<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">' + ' '.repeat(400) + '</x:xmpmeta><?xpacket end="w"?>') },
  10: { dict: '<</Length LEN/Length1 3013/Filter/FlateDecode>>', data: fontData },
});
const TR = '/Root 1 0 R/Info 8 0 R/ID[<0123456789ABCDEF0123456789ABCDEF><0123456789ABCDEF0123456789ABCDEF>]';

/* ------------------------------------------- a reader of this spec's own ------------------------------------------- */
// check(buf) → { ok, why, objs: n → { dict, data } , trailer } reading only the LAST cross-reference section (a rewrite
// writes exactly one), every entry pointing at "n g obj", every stream ending in endstream at its /Length.
function check(buf) {
  const s = buf.toString('latin1'), sx = s.lastIndexOf('startxref'); if (sx < 0) return { ok: false, why: 'no startxref' };
  const at = Number(/startxref\s+(\d+)/.exec(s.slice(sx))[1]); const objs = {}; let trailer = '', entries = [];
  const objAt = (n, off) => {
    const m = new RegExp('^' + n + ' (\\d+) obj\\s*').exec(s.slice(off, off + 40)); if (!m) throw new Error('entry ' + n + ' does not point at its object (' + JSON.stringify(s.slice(off, off + 20)) + ')');
    const st = off + m[0].length, dict = s.slice(st, s.indexOf('endobj', st));
    const si = dict.indexOf('stream'), o = { body: dict };
    if (si >= 0 && /^<</.test(dict)) { const len = Number(/\/Length (\d+)/.exec(dict)[1]); let ds = st + si + 6; if (s[ds] === '\r') ds++; if (s[ds] === '\n') ds++; o.data = buf.subarray(ds, ds + len); if (!/^\s*endstream/.test(s.slice(ds + len, ds + len + 12))) throw new Error('object ' + n + ': no endstream at its length'); o.dict = dict.slice(0, si); }
    return o;
  };
  try {
    if (s.startsWith('xref', at)) {
      const tb = s.slice(at, s.indexOf('trailer', at)), lines = tb.split(/\r?\n/).filter(Boolean); const [, start, count] = /^(\d+) (\d+)/.exec(lines[1]) || [];
      if (Number(start) !== 0) throw new Error('one subsection from 0');
      for (let i = 0; i < Number(count); i++) { const m = /^(\d{10}) (\d{5}) ([nf])/.exec(lines[2 + i]); if (!m) throw new Error('bad entry ' + i); if (m[3] === 'n') entries.push([i, Number(m[1])]); }
      trailer = s.slice(s.indexOf('trailer', at), sx);
    } else {
      const m = /^(\d+) 0 obj\s*<<(.*?)>>\s*stream\r?\n/s.exec(s.slice(at)); const d = m[2]; trailer = d;
      const W = /\/W\s*\[(\d+) (\d+) (\d+)\]/.exec(d).slice(1).map(Number), len = Number(/\/Length (\d+)/.exec(d)[1]);
      let raw = zlib.inflateSync(buf.subarray(at + m[0].length, at + m[0].length + len)); const rl = W[0] + W[1] + W[2];
      if (/Predictor 12/.test(d)) { const out = []; let prev = new Array(rl).fill(0); for (let i = 0; i < raw.length; i += rl + 1) { const row = []; for (let k = 0; k < rl; k++) row.push((raw[i + 1 + k] + prev[k]) & 255); out.push(...row); prev = row; } raw = Buffer.from(out); }
      for (let i = 0; i * rl < raw.length; i++) { let p = i * rl; const f = n => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + raw[p++]; return v; }; const t = f(W[0]), a = f(W[1]), b = f(W[2]); if (t === 1) entries.push([i, a]); else if (t === 2) entries.push([i, -1, a, b]); }
    }
    for (const [n, off, stm, idx] of entries) {
      if (off >= 0) objs[n] = objAt(n, off);
      else { const so = entries.find(e => e[0] === stm); const st = objAt(stm, so[1]); const data = zlib.inflateSync(st.data).toString('latin1'); const first = Number(/\/First (\d+)/.exec(st.dict)[1]); const heads = data.slice(0, first).trim().split(/\s+/).map(Number); if (heads[idx * 2] !== n) throw new Error('packed ' + n); objs[n] = { body: data.slice(first + heads[idx * 2 + 1], idx * 2 + 3 < heads.length ? first + heads[idx * 2 + 3] : undefined).trim(), packed: true }; }
    }
    return { ok: true, objs, trailer, sections: (s.match(/startxref/g) || []).length };
  } catch (e) { return { ok: false, why: e.message }; }
}
const body = (o, n) => (o.objs[n] || {}).body || '';
const content = (o, n) => { const x = o.objs[n]; if (!x || !x.data) return null; return /FlateDecode/.test(x.dict) ? zlib.inflateSync(x.data).toString('latin1') : x.data.toString('latin1'); };
let poppler = false; try { execFileSync('pdfinfo', ['-v'], { stdio: 'ignore' }); poppler = true; } catch { /* not on this machine */ }
const pdfinfo = buf => { const f = path.join(os.tmpdir(), 'vdex-370-' + process.pid + '.pdf'); fs.writeFileSync(f, buf); try { return execFileSync('pdfinfo', [f], { encoding: 'latin1', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return 'ERROR ' + (e.stderr || e.message); } finally { fs.unlinkSync(f); } };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  const pg = await ctx.newPage(), errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(URL0); await pg.waitForSelector('#rolodex .drum-btn');
  const loaded = await pg.evaluate(async () => { try { window.P = await import('./js/org/pdf.js'); return true; } catch (e) { return String(e); } });
  ok('the PDF rewriter loads (js/org/pdf.js)', loaded === true, loaded);
  if (loaded !== true) { await browser.close(); return; }
  // shrink(buf, level) in the page → { why, same, out (base64) }
  const shrink = async (buf, level = 'standard', name = 'sheet.pdf') => {
    const r = await pg.evaluate(async ({ b64, level, name }) => {
      const u = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), f = new File([u], name, { type: 'application/pdf' });
      const r = await P.shrink(f, { level }); const o = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < o.length; i += 8192) s += String.fromCharCode(...o.subarray(i, i + 8192));
      return { why: r.why, same: r.blob === f, out: btoa(s), name: r.blob.name, type: r.blob.type, words: r.why ? P.WHY[r.why] : '' };
    }, { b64: buf.toString('base64'), level, name });
    return { ...r, buf: Buffer.from(r.out, 'base64') };
  };

  // --- a classic table, two pages drawn without packing ---
  const A = build(basic(), { trailer: TR });
  ok('(the spec reads its own test file)', check(A).ok, check(A));
  let r = await shrink(A), c = check(r.buf);
  ok('a PDF whose pages were stored without packing comes out smaller, as a PDF named as before', !r.why && !r.same && r.buf.length < A.length * 0.6 && r.type === 'application/pdf' && r.name === 'sheet.pdf' && r.buf.toString('latin1', 0, 8) === '%PDF-1.4', { why: r.why, in: A.length, out: r.buf.length });
  ok('…with one fresh cross-reference section whose every entry points at its object (read by this spec, not by pdf.js)', c.ok && c.sections === 1, c.why || c.sections);
  ok('…its pages draw exactly the same text and lines (deflated, not changed)', content(c, 6) === TEXT(60) && content(c, 7) === TEXT(40) && /FlateDecode/.test(c.objs[6].dict), [content(c, 6) && content(c, 6).slice(0, 80)]);
  ok('…the catalogue, page tree, pages and font are copied byte for byte', body(c, 1).trim() === '<</Type/Catalog/Pages 2 0 R/Metadata 9 0 R>>' && body(c, 3).trim() === page(3, 6) && body(c, 5).trim() === FONT, [body(c, 1), body(c, 5)]);
  ok('…an embedded font that was packed already is not touched (its bytes and /Length1 as they were)', c.objs[10] && Buffer.compare(c.objs[10].data, fontData) === 0 && /\/Length1 3013/.test(c.objs[10].dict), c.objs[10] && c.objs[10].dict);
  ok('…XMP metadata stays readable (not packed, as PDF/A asks)', c.objs[9] && !/Filter/.test(c.objs[9].dict) && /xmpmeta/.test(c.objs[9].data.toString('latin1')), c.objs[9] && c.objs[9].dict);
  ok('…and the trailer keeps /Root, /Info and /ID (no /Prev: one section)', /\/Root 1 0 R/.test(c.trailer) && /\/Info 8 0 R/.test(c.trailer) && /\/ID\s*\[<0123456789abcdef0123456789abcdef>/i.test(c.trailer) && !/Prev/.test(c.trailer), c.trailer);
  if (poppler) { const i = pdfinfo(r.buf); ok('…and poppler reads it: 2 pages, no errors', /Pages:\s+2/.test(i) && !/ERROR|Syntax Error/i.test(i), i); }
  else console.log('PASS (poppler is not on this machine: its reading of the output was not tried)');

  // --- a cross-reference stream with PNG predictors, and an object stream ---
  const X = build(basic(), { xstream: true, packed: [1, 2, 3, 4, 5, 8], trailer: TR, version: '1.5' });
  ok('(the spec reads its own object-stream file)', check(X).ok, check(X));
  r = await shrink(X); c = check(r.buf);
  ok('a PDF with a cross-reference stream (predictor 12) and an object stream is read and rewritten', !r.why && r.buf.length < X.length && c.ok && c.sections === 1, { why: r.why, c: c.why });
  ok('…the objects packed in the object stream stay there, as they were', c.objs[1] && c.objs[1].packed && c.objs[3].packed && body(c, 1) === '<</Type/Catalog/Pages 2 0 R/Metadata 9 0 R>>' && body(c, 4) === page(4, 7), [body(c, 1), body(c, 4)]);
  ok('…its pages read back the same, and the old cross-reference stream is gone (one new one)', content(c, 6) === TEXT(60) && (r.buf.toString('latin1').match(/\/Type\s*\/XRef/g) || []).length === 1, (r.buf.toString('latin1').match(/\/Type\s*\/XRef/g) || []).length);
  if (poppler) { const i = pdfinfo(r.buf); ok('…and poppler reads it: 2 pages', /Pages:\s+2/.test(i) && !/ERROR|Syntax Error/i.test(i), i); }

  // --- an update appended with /Prev: the newer object wins ---
  const U = build(basic(), { trailer: TR, after: (buf) => {
    const s = buf.toString('latin1'), prev = Number(/startxref\s+(\d+)/.exec(s.slice(s.lastIndexOf('startxref')))[1]);
    const nb = B('6 0 obj\n<</Length ' + TEXT(70).length + '>>\nstream\n' + TEXT(70) + '\nendstream\nendobj\n'), off = buf.length;
    const x = 'xref\n0 1\n0000000000 65535 f \n6 1\n' + String(off).padStart(10, '0') + ' 00000 n \ntrailer\n<</Size 11 ' + TR + '/Prev ' + prev + '>>\nstartxref\n' + (off + nb.length) + '\n%%EOF\n';
    return Buffer.concat([buf, nb, B(x)]);
  } });
  r = await shrink(U); c = check(r.buf);
  ok('a PDF updated in place (/Prev): the newest version of each object is the one kept, in one section', !r.why && c.ok && c.sections === 1 && content(c, 6) === TEXT(70) && content(c, 7) === TEXT(40), { why: r.why, c: c.why, six: content(c, 6) && content(c, 6).length });

  // --- a stream whose /Length is wrong is left exactly as it was ---
  const bad = basic(); bad[7] = { dict: '<</Length 99>>', data: B(TEXT(40)) };
  const L = build(bad, { trailer: TR });
  r = await shrink(L); c = check(L);
  const rs = r.buf.toString('latin1'), seven = /7 0 obj\n<<\/Length 99>>\nstream\n[\s\S]*?endobj/.exec(L.toString('latin1'));
  ok('a stream with a wrong /Length is copied byte for byte (never repacked), while the rest is made smaller', !r.why && seven && rs.includes(seven[0]) && r.buf.length < L.length, { why: r.why });

  // --- what is never rewritten ---
  const enc = build(basic(), { trailer: TR + '/Encrypt 11 0 R' });
  r = await shrink(enc);
  ok('an encrypted PDF goes untouched, and the person is told why', r.same && r.why === 'encrypted' && /password/.test(r.words), r.why);
  const sig = basic(); sig[1] = '<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[11 0 R]/SigFlags 3>>>>'; sig[11] = '<</FT/Sig/T(Signature1)/V 12 0 R>>'; sig[12] = '<</Type/Sig/Filter/Adobe.PPKLite/ByteRange[0 10 20 30]/Contents<00>>>';
  r = await shrink(build(sig, { trailer: TR }));
  ok('a signed PDF goes untouched (a rewrite would break its signature)', r.same && r.why === 'signed' && /signature/.test(r.words), r.why);
  const sig2 = basic(); sig2[11] = '<</FT/Sig/T(Signature1)>>'; sig2[1] = '<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[11 0 R]>>>>';
  r = await shrink(build(sig2, { xstream: true, packed: [1, 11], trailer: TR, version: '1.5' }));
  ok('…also where the signature field is packed in an object stream', r.same && r.why === 'signed', r.why);
  const js = basic(); js[1] = '<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(app.alert\\(1\\))>>>>';
  r = await shrink(build(js, { trailer: TR }));
  ok('a PDF with JavaScript goes untouched', r.same && r.why === 'script', r.why);
  const xfa = basic(); xfa[1] = '<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[]/XFA 11 0 R>>>>'; xfa[11] = { dict: '<</Length LEN>>', data: B('<xdp/>') };
  r = await shrink(build(xfa, { trailer: TR }));
  ok('…and one with an XFA form', r.same && r.why === 'script', r.why);
  const acro = basic(); acro[1] = '<</Type/Catalog/Pages 2 0 R/AcroForm 11 0 R>>'; acro[11] = '<</Fields[12 0 R]>>'; acro[12] = '<</FT/Tx/T(Name)/V(Ada)>>';
  r = await shrink(build(acro, { trailer: TR }));
  ok('…and one with a form to fill in, with no script (the guide says a form goes as it was)', r.same && r.why === 'script' && /form/.test(r.words), r.why);
  const broken = Buffer.from(A); broken.write('startxref\n12', broken.lastIndexOf('startxref'), 'latin1');
  r = await shrink(broken);
  ok('a PDF whose cross-reference does not point at its objects goes untouched (not understood)', r.same && r.why === 'not-understood', r.why);
  r = await shrink(Buffer.from('%PDF-1.4\nnot really a pdf at all\n'));
  ok('…and so does what only starts like a PDF', r.same && r.why === 'not-understood', r.why);
  const packedAlready = basic(); packedAlready[6] = { dict: '<</Length LEN/Filter/FlateDecode>>', data: zlib.deflateSync(B(TEXT(60))) }; packedAlready[7] = { dict: '<</Length LEN/Filter/FlateDecode>>', data: zlib.deflateSync(B(TEXT(40))) };
  const P0 = build(packedAlready, { trailer: TR });
  r = await shrink(P0);
  ok('a PDF with nothing to gain goes untouched ("could not be made smaller")', r.same && r.why === 'not-smaller' && Buffer.compare(r.buf, P0) === 0, { why: r.why, in: P0.length, out: r.buf.length });
  r = await shrink(A, 'original');
  ok('at Original a PDF is never read: it goes as it was', r.same && r.why === 'original' && Buffer.compare(r.buf, A) === 0, r.why);
  r = await shrink(A, 'high');
  ok('…and at High it is made smaller as at Standard', !r.why && r.buf.length < A.length * 0.6, r.why);

  // --- the reader, its own checks ---
  r = await pg.evaluate(async () => {
    const lx = s => new Uint8Array([...s].map(c => c.charCodeAt(0)));
    const out = {};
    out.pred = Array.from(P.unpredict(new Uint8Array([2, 1, 2, 2, 1, 1, 1, 1]), { Predictor: 12, Columns: 3 }));
    out.write = P.write({ A: new P.Name('A B#'), S: new P.Str(lx('(x)')), N: [1, 2.5, -3, new P.Ref(4, 0)], T: true });
    try { await P.read(lx('%PDF-1.4\n1 0 obj <<>> endobj\nxref\n0 1\n0000000000 65535 f \ntrailer <</Size 1 /Prev 29>>\nstartxref\n29\n%%EOF')); out.loop = 'read'; } catch (e) { out.loop = e.name + ': ' + e.message; }
    return out;
  });
  ok('the reader undoes PNG predictors, writes names and strings so they read back, and refuses a cross-reference that loops', r.pred.join() === '1,2,2,1,2,3' && r.write === '<</A /A#20B#23 /S <287829> /N [1 2.5 -3 4 0 R] /T true>>' && /PdfError: (cross-reference loop|xref)/.test(r.loop), r);

  ok('no page errors', errors.length === 0, errors);
  await browser.close();
})().catch(e => { console.log('FAIL the spec crashed: ' + (e && e.stack || e)); process.exit(1); });
