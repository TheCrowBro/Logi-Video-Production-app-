// Vdex for Organisations, Make smaller: photos the browser cannot read, or cannot strip (docs/organisations-design.md
// §9.6.1, idea 26, track B1). Below Original a photo never carries where it was taken: one this browser cannot read
// is stripped as a file where its kind allows, and else refused (it can only go at Original). And a photo is never
// bigger than its file, even where the file could not be stripped (a HEIC or AVIF the browser reads): then the most
// of the picture that fits in the file's bytes. Runs in one page of the app (no server: image.js and smaller.js only).
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));

const tools = async () => {
  const O = window.O = { image: await import('./js/org/image.js'), smaller: await import('./js/org/smaller.js') };
  O.paint = (w, h, seed = 1) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, 'hsl(' + seed * 40 + ',60%,35%)'); gr.addColorStop(1, 'hsl(' + (seed * 40 + 120) + ',50%,70%)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    let v = seed * 7919; const r = () => { v = (v * 1103515245 + 12345) & 0x7fffffff; return v / 0x7fffffff; };
    for (let i = 0; i < 300; i++) { g.fillStyle = `hsla(${r() * 360},70%,${20 + r() * 60}%,0.6)`; g.beginPath(); g.arc(r() * w, r() * h, 5 + r() * w / 12, 0, 7); g.fill(); }
    const d = g.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { const n = (r() - 0.5) * 24; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } g.putImageData(d, 0, 0);
    g.fillStyle = '#fff'; g.font = Math.round(h / 12) + 'px sans-serif'; g.fillText('Call 07:00 at the harbour', w / 20, h / 2);
    return c;
  };
  O.blob = (c, type, q) => new Promise(res => c.toBlob(res, type, q));
  O.bytes = async b => new Uint8Array(await b.arrayBuffer());
  O.has = async (b, s = 'TEAM-SECRET-GPS') => new TextDecoder('latin1').decode(await b.arrayBuffer()).includes(s);
  O.withExif = (jpg, turn = 1) => {
    const tiff = [0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0];
    const body = [...new TextEncoder().encode('Exif\0\0'), ...tiff, ...new TextEncoder().encode('TEAM-SECRET-GPS 51.5074N 0.1278W')];
    const seg = Uint8Array.from([0xFF, 0xE1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]);
    const out = new Uint8Array(jpg.length + seg.length); out.set(jpg.subarray(0, 2)); out.set(seg, 2); out.set(jpg.subarray(2), 2 + seg.length); return out;
  };
  // A PNG with an eXIf chunk (upright, with a place in it) after its header.
  O.withPngExif = png => {
    const tiff = [0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0], data = Uint8Array.from([...tiff, ...new TextEncoder().encode('TEAM-SECRET-GPS 51.5074N')]);
    const chunk = new Uint8Array(12 + data.length); new DataView(chunk.buffer).setUint32(0, data.length); chunk.set(new TextEncoder().encode('eXIf'), 4); chunk.set(data, 8);
    const out = new Uint8Array(png.length + chunk.length); out.set(png.subarray(0, 33)); out.set(chunk, 33); out.set(png.subarray(33), 33 + chunk.length); return out;
  };
  // A file of a kind this browser cannot read (a HEIC: Chromium has no decoder for it), with a place in it.
  O.heic = n => { const b = new Uint8Array(n); let v = 99; for (let i = 0; i < n; i++) { v = (v * 1103515245 + 12345) & 0x7fffffff; b[i] = v >> 16; } b.set([0, 0, 0, 24], 0); b.set(new TextEncoder().encode('ftypheic'), 4); b.set(new TextEncoder().encode('TEAM-SECRET-GPS 51.5074N'), 64); return b; };
  // Files this page pretends it cannot read (by name), and files it reads as another picture (a HEIC a browser reads).
  const realBitmap = window.createImageBitmap.bind(window), realUrl = URL.createObjectURL.bind(URL), realDecode = HTMLImageElement.prototype.decode, unread = new Set();
  O.as = new Map();
  window.createImageBitmap = (src, opts) => (src && /^broken/.test(src.name || '') ? Promise.reject(new DOMException('The source image could not be decoded.', 'InvalidStateError')) : realBitmap(src && O.as.has(src.name) ? O.as.get(src.name) : src, opts));
  URL.createObjectURL = b => { const u = realUrl(b); if (b && /^broken/.test(b.name || '')) unread.add(u); return u; };
  HTMLImageElement.prototype.decode = function () { return unread.has(this.src) ? Promise.reject(new DOMException('The source image cannot be decoded.', 'EncodingError')) : realDecode.call(this); };
  O.try = async fn => { try { return { ok: await fn() }; } catch (e) { return { err: { name: e && e.name, code: e && e.code, message: e && e.message } }; } };
  O.dims = async b => { const i = await createImageBitmap(b, { imageOrientation: 'from-image' }); return [i.width, i.height]; };
  O.kept = async (orig, made) => {
    const bmp = await createImageBitmap(made), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(await createImageBitmap(orig), 0, 0, c.width, c.height);
    return O.smaller.score(made, O.smaller.reference(c));
  };
  return true;
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL0); await page.waitForSelector('#rolodex .drum-btn');
  await page.evaluate(tools);

  // --- a photo this browser cannot read ---
  let r = await page.evaluate(async () => {
    const jpg = O.withExif(await O.bytes(await O.blob(O.paint(800, 600, 4), 'image/jpeg', 0.9)), 6), file = new File([jpg], 'broken.jpg', { type: 'image/jpeg' });
    const std = await O.try(() => O.image.prepare(file)), high = await O.try(() => O.image.prepare(file, { level: 'high' })), orig = await O.try(() => O.image.prepare(file, { level: 'original' }));
    const one = async p => p.ok ? { size: p.ok.blob.size, type: p.ok.blob.type, gps: await O.has(p.ok.blob), same: p.ok.blob === file, thumb: p.ok.thumb } : p;
    return { in: file.size, std: await one(std), high: await one(high), orig: await one(orig) };
  });
  ok('a JPEG this browser cannot read still goes without where it was taken (stripped as a file), at Standard and at High', r.std.gps === false && r.high.gps === false && r.std.type === 'image/jpeg' && r.std.size < r.in && r.std.thumb === null, r);
  ok('…and at Original it goes as it is', r.orig.same === true, r.orig);

  r = await page.evaluate(async () => {
    const file = new File([O.heic(200000)], 'IMG_0042.HEIC', { type: 'image/heic' });
    const std = await O.try(() => O.image.prepare(file)), high = await O.try(() => O.image.prepare(file, { level: 'high' })), orig = await O.try(() => O.image.prepare(file, { level: 'original' })), tick = await O.try(() => O.image.prepare(file, { original: true }));
    return { std: std.err || 'sent', high: high.err || 'sent', orig: orig.ok && orig.ok.blob === file, tick: tick.ok && tick.ok.blob === file };
  });
  ok('a HEIC this browser cannot read is not sent at Standard or High (it would carry where it was taken): it can only go at Original, and the person is told so', r.std.name === 'SmallerError' && r.std.code === 'needs-original' && /IMG_0042\.HEIC can only be sent at Original/.test(r.std.message) && r.high.code === 'needs-original', r);
  ok('…and at Original (the level, or the old tick) it goes as it is', r.orig === true && r.tick === true, r);

  // --- never bigger than the file, where it could not be stripped ---
  r = await page.evaluate(async () => {
    const pic = await O.blob(O.paint(3000, 2000, 5), 'image/jpeg', 0.95), high = await O.image.prepare(new File([pic], 'p.jpg', { type: 'image/jpeg' }), { level: 'high' });
    const n = Math.round(high.blob.size * 0.5), file = new File([O.heic(n)], 'IMG_0043.HEIC', { type: 'image/heic' });
    O.as.set(file.name, pic);                                         // read as this picture, as a browser with a HEIC decoder would
    const p = await O.image.prepare(file, { level: 'high' }), s = await O.image.prepare(file);
    return { in: file.size, made: high.blob.size, out: p.blob.size, type: p.blob.type, w: p.w, h: p.h, dims: await O.dims(p.blob), gps: await O.has(p.blob), kept: (await O.kept(pic, p.blob)).mean, std: s.blob.size, stdGps: await O.has(s.blob) };
  });
  ok('a photo whose file cannot be stripped (a HEIC) is never made bigger than it came: at High, the finest picture that fits in its bytes', r.out <= r.in && r.made > r.in && /^image\/(jpeg|webp)$/.test(r.type) && r.gps === false, r);
  ok('…at its full size, still close to the original', r.w === 3000 && r.h === 2000 && r.dims.join() === '3000,2000' && r.kept >= 0.9, r);
  ok('…and at Standard too', r.std <= r.in && r.stdGps === false, r);

  // --- a PNG whose eXIf says only that it is upright ---
  r = await page.evaluate(async () => {
    const png = O.withPngExif(await O.bytes(await O.blob(O.paint(600, 400, 6), 'image/png'))), file = new File([png], 'still.png', { type: 'image/png' }), p = await O.image.prepare(file);
    return { in: file.size, out: p.blob.size, gps: await O.has(p.blob), bare: O.smaller.strip(png) ? O.smaller.strip(png).length : 0 };
  });
  ok('a PNG with an eXIf chunk that does not turn it is stripped as other PNGs are (so its file is a candidate, and it is never bigger)', r.bare > 0 && r.bare < r.in && r.out <= r.in && r.gps === false, r);

  ok('no page errors', errors.length === 0, errors);
  await browser.close();
})().catch(e => { console.log('FAIL the spec crashed: ' + (e && e.stack || e)); process.exit(1); });
