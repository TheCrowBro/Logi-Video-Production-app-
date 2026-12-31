// Vdex for Organisations, Make smaller: a PDF sent in a team's chat (docs/organisations-design.md §15.20; idea 26c,
// track B5c). Below Original a PDF is made smaller on the sender's device (js/org/pdf.js, loaded only then) before it
// is sealed; one that cannot be (signed, encrypted, scripted, not smaller) goes byte for byte, and the sender is told
// why. At Original every PDF goes as it was. The other member gets back exactly what was sent, and it reads as a PDF
// with its pages. Real devices against the organisation Worker in workerd.
const { chromium } = require('playwright');
const zlib = require('zlib'), crypto = require('crypto'), path = require('path');
const { pair, S, attach, sentFiles, fetchBack, until } = require(path.join(__dirname, '../org-smaller-team.cjs'));
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const B = s => Buffer.from(s, 'latin1'), sha = b => crypto.createHash('sha256').update(b).digest('hex');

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
const TEXT = n => { let s = 'BT /F1 11 Tf 72 720 Td 14 TL\n'; for (let i = 0; i < n; i++) s += '(TEAM-SECRET call sheet line ' + i + ': crew call 07:00 at the harbour.) Tj T*\n'; return s + 'ET\n'; };
const doc = (extra = {}) => ({ 1: '<</Type/Catalog/Pages 2 0 R>>', 2: '<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>', 3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 6 0 R>>', 4: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 7 0 R>>', 5: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', 6: { dict: '<</Length LEN>>', data: B(TEXT(400)) }, 7: { dict: '<</Length LEN>>', data: B(TEXT(300)) }, ...extra });
const sheet = build(doc(), '/Root 1 0 R');
const signed = build(doc({ 1: '<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[8 0 R]/SigFlags 3>>>>', 8: '<</FT/Sig/T(Sig1)/V 9 0 R>>', 9: '<</Type/Sig/ByteRange[0 1 2 3]/Contents<00>>>' }), '/Root 1 0 R');

(async () => {
  const browser = await chromium.launch(); let org;
  try {
    const t = await pair(browser, 'pdf372'); org = t.org; const { a, b } = t;
    await attach(b, [{ name: 'TEAM-SECRET call sheet.pdf', mimeType: 'application/pdf', buffer: sheet }, { name: 'TEAM-SECRET signed contract.pdf', mimeType: 'application/pdf', buffer: signed }]);
    await b.page.evaluate(() => { O.toasts.length = 0; });
    await b.page.fill(S + ' .org-input', 'TEAM-SECRET the papers'); await b.page.click(S + ' .org-send');
    const m = await sentFiles(b, 2);
    ok('a message with two PDFs is sent at the team\'s level (Standard)', !!m, m);
    if (m) {
      const [f1, f2] = m.files;
      ok('the PDF whose pages were stored without packing is stored much smaller, under its own name and type', f1.size < sheet.length / 3 && f1.name === 'TEAM-SECRET call sheet.pdf' && f1.type === 'application/pdf' && !f1.z, { size: f1.size, was: sheet.length, z: f1.z });
      ok('the signed PDF is stored as it was (a rewrite would break its signature)', f2.size === signed.length, { size: f2.size, was: signed.length });
      const toast = await until(() => b.page.evaluate(() => O.toasts.find(x => /signed contract/.test(x))), 10000);
      ok('the sender is told how much was saved and why the signed one went as it was', !!toast && /^Saved .+\. TEAM-SECRET signed contract\.pdf: It is signed, and making it smaller would break the signature, so it was sent as it was\.$/.test(toast), await b.page.evaluate(() => O.toasts));
      const got1 = await fetchBack(a, 0), got2 = await fetchBack(a, 1);
      ok('the other member gets the signed PDF back byte for byte', sha(got2) === sha(signed));
      const pages = await a.page.evaluate(async b64 => { const P = await import('./js/org/pdf.js'); const d = await P.read(Uint8Array.from(atob(b64), c => c.charCodeAt(0))); return (await P.facts(d)).pages; }, got1.toString('base64'));
      ok('…and the smaller one as it was stored, a PDF of the same two pages', got1.length === m.files[0].size && got1.toString('latin1', 0, 5) === '%PDF-' && pages === 2, { len: got1.length, pages });
      const s = got1.toString('latin1'), z = /6 0 obj\n<<\/Length (\d+) \/Filter \/FlateDecode>>\nstream\n/.exec(s);
      ok('…whose first page draws the very same text', z && zlib.inflateSync(got1.subarray(z.index + z[0].length, z.index + z[0].length + Number(z[1]))).toString('latin1') === TEXT(400));
    }
    // --- at Original, for one message ---
    await attach(b, [{ name: 'TEAM-SECRET call sheet v2.pdf', mimeType: 'application/pdf', buffer: sheet }]);
    await b.page.selectOption(S + ' .org-level select', 'original');
    await b.page.evaluate(() => { O.toasts.length = 0; });
    await b.page.fill(S + ' .org-input', 'TEAM-SECRET as it is'); await b.page.click(S + ' .org-send');
    const m2 = await until(async () => { const x = await sentFiles(b, 1, 1000); return x && x.text === 'TEAM-SECRET as it is' && x; }, 60000);
    ok('at Original (chosen for one message) the PDF goes byte for byte, and nothing is said about it', m2 && m2.files[0].size === sheet.length && sha(await until(async () => { const g = await fetchBack(a, 0); return g.length === sheet.length && g; }, 20000) || Buffer.alloc(0)) === sha(sheet) && !(await b.page.evaluate(() => O.toasts.some(x => /pdf:/.test(x)))), m2 && m2.files);
    ok('nothing of the PDFs was sent in plain', a.plainSent.length === 0 && b.plainSent.length === 0, [a.plainSent, b.plainSent]);
    for (const d of [a, b]) ok('no script error on a device', d.errors.length === 0, d.errors);
  } catch (e) { console.log('FAIL the spec crashed — ' + ((e && e.stack) || e)); process.exitCode = 1; }
  if (org) await org.stop(); await browser.close();
})();
