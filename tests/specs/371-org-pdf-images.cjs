// Vdex for Organisations, Make smaller: the pictures in a PDF (docs/organisations-design.md §15.20; idea 26c, track
// B5c). js/org/pdf.js draws a large JPEG, or a picture stored deflated or bare, in RGB, grey or a three-colour ICC
// profile, within the level's edge and writes it as a JPEG at the lowest quality that keeps the level's floor, as a
// photo is made smaller. CMYK and other colour spaces, masks (and pictures used as masks), stencils, /Decode arrays,
// JBIG2 and JPEG 2000 are left byte for byte. The PDFs are built here with pictures the browser draws; the output is
// read by this spec's own reader (Node), its pictures decoded by the browser, and rendered by poppler where present.
const { chromium } = require('playwright');
const zlib = require('zlib'), { execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const B = s => Buffer.from(s, 'latin1');

function build(objs, trailer) {
  const parts = [B('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')]; let pos = parts[0].length; const offs = {};
  const put = b => { parts.push(b); pos += b.length; };
  const nums = Object.keys(objs).map(Number).sort((a, b) => a - b);
  for (const n of nums) { const o = objs[n]; offs[n] = pos; put(typeof o === 'string' ? B(n + ' 0 obj\n' + o + '\nendobj\n') : Buffer.concat([B(n + ' 0 obj\n' + o.dict.replace('LEN', o.data.length) + '\nstream\n'), o.data, B('\nendstream\nendobj\n')])); }
  const size = nums[nums.length - 1] + 1; let t = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  for (let n = 1; n < size; n++) t += offs[n] !== undefined ? String(offs[n]).padStart(10, '0') + ' 00000 n \n' : '0000000000 00000 f \n';
  const at = pos; put(B(t + 'trailer\n<</Size ' + size + ' ' + trailer + '>>\nstartxref\n' + at + '\n%%EOF\n'));
  return Buffer.concat(parts);
}
// The objects of the last cross-reference table, each with its dictionary text and stream bytes.
function objects(buf) {
  const s = buf.toString('latin1'), at = Number(/startxref\s+(\d+)/.exec(s.slice(s.lastIndexOf('startxref')))[1]), out = {};
  const lines = s.slice(at, s.indexOf('trailer', at)).split(/\r?\n/).filter(Boolean), count = Number(lines[1].split(' ')[1]);
  for (let n = 1; n < count; n++) {
    const m = /^(\d{10}) \d{5} n/.exec(lines[2 + n] || ''); if (!m) continue; const off = Number(m[1]);
    if (!s.startsWith(n + ' 0 obj', off)) throw new Error('entry ' + n);
    const end = s.indexOf('endobj', off), body = s.slice(off, end), si = body.indexOf('stream\n');
    const o = { dict: si >= 0 ? body.slice(0, si) : body };
    if (si >= 0) { const len = Number(/\/Length (\d+)/.exec(o.dict)[1]); o.data = buf.subarray(off + si + 7, off + si + 7 + len); }
    out[n] = o;
  }
  return out;
}
const sof = u => { for (let i = 2; i + 9 < u.length;) { const m = u[i + 1]; if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: u.readUInt16BE(i + 5), w: u.readUInt16BE(i + 7), comps: u[i + 9] }; i += 2 + u.readUInt16BE(i + 2); } return null; };
let poppler = false; try { execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' }); poppler = true; } catch { /* not here */ }
const render = buf => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vdex-371-')), f = path.join(d, 'a.pdf'); fs.writeFileSync(f, buf); try { execFileSync('pdftoppm', ['-r', '20', '-png', f, path.join(d, 'p')], { stdio: ['ignore', 'ignore', 'pipe'] }); return fs.readdirSync(d).filter(x => x.endsWith('.png')).length; } catch (e) { return 'ERROR ' + (e.stderr || e.message); } finally { fs.rmSync(d, { recursive: true, force: true }); } };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  const pg = await ctx.newPage(), errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(URL0); await pg.waitForSelector('#rolodex .drum-btn');
  await pg.evaluate(async () => {
    window.P = await import('./js/org/pdf.js'); window.S = await import('./js/org/smaller.js');
    window.paint = (w, h, seed = 1) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, 'hsl(' + seed * 40 + ',60%,35%)'); gr.addColorStop(1, 'hsl(' + (seed * 40 + 120) + ',50%,70%)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
      let v = seed * 7919; const r = () => { v = (v * 1103515245 + 12345) & 0x7fffffff; return v / 0x7fffffff; };
      for (let i = 0; i < 200; i++) { g.fillStyle = `hsla(${r() * 360},70%,${20 + r() * 60}%,0.6)`; g.beginPath(); g.arc(r() * w, r() * h, 5 + r() * w / 12, 0, 7); g.fill(); }
      const d = g.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { const n = (r() - 0.5) * 18; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } g.putImageData(d, 0, 0);
      return c;
    };
    const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
    window.jpeg = async (w, h, seed, q = 0.95) => b64(new Uint8Array(await (await new Promise(res => paint(w, h, seed).toBlob(res, 'image/jpeg', q))).arrayBuffer()));
    window.pixels = (w, h, seed, gray) => { const d = paint(w, h, seed).getContext('2d').getImageData(0, 0, w, h).data, k = gray ? 1 : 3, out = new Uint8Array(w * h * k); for (let i = 0, j = 0; i < w * h; i++) { if (gray) out[i] = Math.round((d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3); else { out[j++] = d[i * 4]; out[j++] = d[i * 4 + 1]; out[j++] = d[i * 4 + 2]; } } return b64(out); };
    window.shrink = async (b, level = 'standard') => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)), f = new File([u], 'deck.pdf', { type: 'application/pdf' }), r = await P.shrink(f, { level }); return { why: r.why, out: b64(new Uint8Array(await r.blob.arrayBuffer())) }; };
    // How close a picture is to another (SSIM of brightness, as Make smaller scores a photo), both drawn at a's size.
    window.like = async (a, b) => { const bm = async x => createImageBitmap(new Blob([Uint8Array.from(atob(x), c => c.charCodeAt(0))], { type: 'image/jpeg' })); const A = await bm(a), c = document.createElement('canvas'); c.width = A.width; c.height = A.height; c.getContext('2d').drawImage(A, 0, 0); const s = await S.score(new Blob([Uint8Array.from(atob(b), c => c.charCodeAt(0))], { type: 'image/jpeg' }), S.reference(c)); return s && s.mean; };
    window.dims = async x => { const b = await createImageBitmap(new Blob([Uint8Array.from(atob(x), c => c.charCodeAt(0))], { type: 'image/jpeg' })); return [b.width, b.height]; };
  });
  const J = async (w, h, seed, q) => Buffer.from(await pg.evaluate(a => jpeg(...a), [w, h, seed, q]), 'base64');
  const PX = async (w, h, seed, gray) => Buffer.from(await pg.evaluate(a => pixels(...a), [w, h, seed, gray]), 'base64');
  // a PNG predictor 15 stream ("Up" on every row)
  const predicted = (px, w, k) => { const row = w * k, out = []; for (let r = 0; r * row < px.length; r++) { out.push(2); for (let i = 0; i < row; i++) out.push((px[r * row + i] - (r ? px[(r - 1) * row + i] : 0)) & 255); } return Buffer.from(out); };

  const big = await J(3000, 2000, 1, 0.95), icc = await J(1600, 1200, 2, 0.95), small = await J(200, 150, 3, 0.9), cmyk = await J(1400, 1000, 4, 0.95);
  const rgb = await PX(1200, 800, 5, false), gray = await PX(1000, 1000, 6, true), pred = await PX(900, 600, 7, false), mask = await PX(1200, 800, 8, true), masked = await J(1200, 800, 9, 0.95);
  const content = 'q 500 0 0 333 50 400 cm /Im1 Do Q BT /F1 12 Tf 72 60 Td (Moodboard: TEAM call 07:00) Tj ET';
  const objs = {
    1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>/XObject<</Im1 10 0 R/Im2 11 0 R/Im3 12 0 R/Im4 13 0 R/Im5 14 0 R/Im6 15 0 R/Im7 16 0 R/Im8 17 0 R/Im9 19 0 R/Im10 20 0 R/Im11 21 0 R/Im12 22 0 R>>>>/Contents 5 0 R>>',
    4: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', 5: { dict: '<</Length LEN>>', data: B(content) },
    6: { dict: '<</N 3/Length LEN>>', data: B('ICC-PROFILE-BYTES') }, 7: { dict: '<</N 4/Length LEN>>', data: B('ICC-CMYK') },
    10: { dict: '<</Type/XObject/Subtype/Image/Width 3000/Height 2000/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Interpolate true/Length LEN>>', data: big },
    11: { dict: '<</Type/XObject/Subtype/Image/Width 1200/Height 800/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Length LEN>>', data: zlib.deflateSync(rgb, { level: 1 }) },
    12: { dict: '<</Type/XObject/Subtype/Image/Width 1000/Height 1000/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode/Length LEN>>', data: zlib.deflateSync(gray, { level: 1 }) },
    13: { dict: '<</Type/XObject/Subtype/Image/Width 900/Height 600/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 3/Columns 900/BitsPerComponent 8>>/Length LEN>>', data: zlib.deflateSync(predicted(pred, 900, 3), { level: 1 }) },
    14: { dict: '<</Type/XObject/Subtype/Image/Width 1600/Height 1200/ColorSpace[/ICCBased 6 0 R]/BitsPerComponent 8/Filter/DCTDecode/Length LEN>>', data: icc },
    15: { dict: '<</Type/XObject/Subtype/Image/Width 200/Height 150/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length LEN>>', data: small },
    16: { dict: '<</Type/XObject/Subtype/Image/Width 1400/Height 1000/ColorSpace/DeviceCMYK/BitsPerComponent 8/Filter/DCTDecode/Length LEN>>', data: cmyk },
    17: { dict: '<</Type/XObject/Subtype/Image/Width 1200/Height 800/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/SMask 18 0 R/Length LEN>>', data: masked },
    18: { dict: '<</Type/XObject/Subtype/Image/Width 1200/Height 800/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode/Length LEN>>', data: zlib.deflateSync(mask, { level: 1 }) },
    19: { dict: '<</Type/XObject/Subtype/Image/Width 1400/Height 1000/ColorSpace[/ICCBased 7 0 R]/BitsPerComponent 8/Filter/DCTDecode/Length LEN>>', data: cmyk },
    20: { dict: '<</Type/XObject/Subtype/Image/Width 3000/Height 2000/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Decode[1 0 1 0 1 0]/Length LEN>>', data: big },
    21: { dict: '<</Type/XObject/Subtype/Image/Width 1000/Height 1000/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/JPXDecode/Length LEN>>', data: Buffer.concat([B('\0\0\0\x0CjP  \r\n\x87\n'), gray.subarray(0, 60000)]) },
    22: { dict: '<</Type/XObject/Subtype/Image/Width 1000/Height 1000/ImageMask true/BitsPerComponent 1/Filter/FlateDecode/Length LEN>>', data: zlib.deflateSync(gray.subarray(0, 125000), { level: 1 }) },
  };
  const IN = build(objs, '/Root 1 0 R');
  const r = await pg.evaluate(b => shrink(b), IN.toString('base64')), OUT = Buffer.from(r.out, 'base64');
  ok('a PDF with large pictures comes out much smaller', !r.why && OUT.length < IN.length * 0.6, { why: r.why, in: IN.length, out: OUT.length });
  const A = objects(IN), O = objects(OUT), b64 = x => x.toString('base64');
  const same = n => Buffer.compare(A[n].data, O[n].data) === 0 && A[n].dict === O[n].dict;
  const img = n => ({ dict: O[n].dict, sof: sof(O[n].data) });
  let x = img(10);
  ok('a large JPEG is drawn within Standard\'s edge (2,000 px) as a smaller JPEG, its dictionary saying its new size', /DCTDecode/.test(x.dict) && /\/Width 2000\b/.test(x.dict) && /\/Height 1333\b/.test(x.dict) && x.sof && x.sof.w === 2000 && x.sof.h === 1333 && x.sof.comps === 3 && O[10].data.length < big.length / 2 && /\/Interpolate true/.test(x.dict), x);
  ok('…and still looks the same (scored as Make smaller scores a photo)', (await pg.evaluate(a => like(...a), [b64(O[10].data), b64(big)])) >= 0.9);
  x = img(11);
  ok('a deflated RGB picture becomes a JPEG at its own size (within the edge already)', /DCTDecode/.test(x.dict) && !/FlateDecode/.test(x.dict) && /\/Width 1200\b/.test(x.dict) && x.sof && x.sof.w === 1200 && x.sof.h === 800 && /DeviceRGB/.test(x.dict), x);
  x = img(12);
  ok('a deflated grey picture becomes a JPEG in RGB (a browser writes three colours), its colour space said so', /DCTDecode/.test(x.dict) && /\/ColorSpace\s*\/DeviceRGB/.test(x.dict) && !/DeviceGray/.test(x.dict) && x.sof && x.sof.comps === 3, x);
  x = img(13);
  ok('a picture stored with a PNG predictor is read through it, and its /DecodeParms go with the old filter', /DCTDecode/.test(x.dict) && !/DecodeParms|Predictor/.test(x.dict) && x.sof && x.sof.w === 900, x);
  ok('…and it is the same picture (not a predictor\'s noise)', (await pg.evaluate(async ([a, b]) => { const px = Uint8Array.from(atob(a), c => c.charCodeAt(0)), c = document.createElement('canvas'); c.width = 900; c.height = 600; const g = c.getContext('2d'), d = g.createImageData(900, 600); for (let i = 0; i < 540000; i++) { d.data[i * 4] = px[i * 3]; d.data[i * 4 + 1] = px[i * 3 + 1]; d.data[i * 4 + 2] = px[i * 3 + 2]; d.data[i * 4 + 3] = 255; } g.putImageData(d, 0, 0); const s = await S.score(new Blob([Uint8Array.from(atob(b), c => c.charCodeAt(0))], { type: 'image/jpeg' }), S.reference(c)); return s && s.mean; }, [b64(pred), b64(O[13].data)])) >= 0.9);
  x = img(14);
  ok('a JPEG with a three-colour ICC profile is made smaller and keeps its profile', /DCTDecode/.test(x.dict) && /ICCBased 6 0 R/.test(x.dict) && O[14].data.length < icc.length && same(6), x);
  ok('left byte for byte: a small picture, CMYK, a four-colour ICC profile, a /Decode array, JPEG 2000 and a stencil', [15, 16, 19, 20, 21].every(same) && Buffer.compare(zlib.inflateSync(O[22].data), zlib.inflateSync(A[22].data)) === 0 && /ImageMask true/.test(O[22].dict), [15, 16, 19, 20, 21, 22].map(n => n + ':' + same(n)));
  ok('…and a picture with a soft mask, and the mask itself (it must stay grey, at its size)', same(17) && same(18), [same(17), same(18)]);
  ok('the page\'s drawing (where each picture goes) and its text are not changed', Buffer.compare(O[5].data.length === content.length ? O[5].data : zlib.inflateSync(O[5].data), B(content)) === 0);
  const back = await pg.evaluate(async b => { const d = await P.read(Uint8Array.from(atob(b), c => c.charCodeAt(0))); return P.facts(d); }, r.out);
  ok('it reads back with pdf.js\'s own reader: one page and the same twelve pictures and a mask', back.pages === 1 && back.images.length === 13 && !back.why, back);
  ok('every picture made a JPEG opens in the browser at the size its dictionary says', (await pg.evaluate(async list => { for (const [d, w, h] of list) { const [a, b] = await dims(d); if (a !== w || b !== h) return false; } return true; }, [10, 11, 12, 13, 14].map(n => [b64(O[n].data), img(n).sof.w, img(n).sof.h]))));
  if (poppler) { const pages = render(OUT); ok('poppler draws its page', pages === 1, pages); }
  else console.log('PASS (poppler is not on this machine: drawing the output was not tried)');

  const H = await pg.evaluate(b => shrink(b, 'high'), IN.toString('base64')), HO = objects(Buffer.from(H.out, 'base64'));
  ok('at High a large picture keeps up to 3,000 px and more of its detail', !H.why && sof(HO[10].data).w === 3000 && HO[10].data.length > O[10].data.length, sof(HO[10].data));
  // a bare (unfiltered) picture, and a PDF whose only picture cannot be made smaller
  const bare = build({ 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R]/Count 1>>', 3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</XObject<</Im1 4 0 R>>>>/Contents 5 0 R>>', 4: { dict: '<</Type/XObject/Subtype/Image/Width 1200/Height 800/ColorSpace/DeviceRGB/BitsPerComponent 8/Length LEN>>', data: rgb }, 5: { dict: '<</Length LEN>>', data: B('q 400 0 0 266 50 400 cm /Im1 Do Q') } }, '/Root 1 0 R');
  const R2 = await pg.evaluate(b => shrink(b), bare.toString('base64')), O2 = objects(Buffer.from(R2.out, 'base64'));
  ok('a picture stored bare (no filter) is made a JPEG too', !R2.why && /DCTDecode/.test(O2[4].dict) && sof(O2[4].data).w === 1200, O2[4] && O2[4].dict);
  const only = build({ 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R]/Count 1>>', 3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</XObject<</Im1 4 0 R>>>>>>', 4: { dict: '<</Type/XObject/Subtype/Image/Width 1400/Height 1000/ColorSpace/DeviceCMYK/BitsPerComponent 8/Filter/DCTDecode/Length LEN>>', data: cmyk } }, '/Root 1 0 R');
  const R3 = await pg.evaluate(b => shrink(b), only.toString('base64'));
  ok('a PDF whose only picture is CMYK goes untouched ("could not be made smaller")', R3.why === 'not-smaller' && Buffer.compare(Buffer.from(R3.out, 'base64'), only) === 0, R3.why);

  ok('no page errors', errors.length === 0, errors);
  await browser.close();
})().catch(e => { console.log('FAIL the spec crashed: ' + (e && e.stack || e)); process.exit(1); });
