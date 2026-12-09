// Vdex for Organisations, Make smaller: photos (docs/organisations-design.md §9.6.1, idea 26, track B1). On the device,
// before sealing: each photo is made as small as it can be while its picture keeps the level's score against the
// original (SSIM of brightness), in the format that does it best; never bigger than the file was; never with where it
// was taken, the camera or the time in it; upright as it was; see-through where it was; a picture that moves is kept
// as it is. Original sends the file untouched. Runs in one page of the app (no server: image.js and smaller.js only).
const { chromium } = require('playwright');
const { acceptTerms } = require('../helpers.cjs');
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));

// In the page: the modules, and pictures made there.
const tools = async () => {
  const O = window.O = { image: await import('./js/org/image.js'), smaller: await import('./js/org/smaller.js') };
  // A photo-like picture: soft gradients, fine noise, and edges (so a coarse encoding shows).
  O.paint = (w, h, seed = 1, alpha = false) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, 'hsl(' + seed * 40 + ',60%,35%)'); gr.addColorStop(1, 'hsl(' + (seed * 40 + 120) + ',50%,70%)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    let v = seed * 7919; const r = () => { v = (v * 1103515245 + 12345) & 0x7fffffff; return v / 0x7fffffff; };
    for (let i = 0; i < 300; i++) { g.fillStyle = `hsla(${r() * 360},70%,${20 + r() * 60}%,0.6)`; g.beginPath(); g.arc(r() * w, r() * h, 5 + r() * w / 12, 0, 7); g.fill(); }
    const d = g.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { const n = (r() - 0.5) * 24; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } g.putImageData(d, 0, 0);
    g.fillStyle = '#fff'; g.font = Math.round(h / 12) + 'px sans-serif'; g.fillText('Call 07:00 at the harbour', w / 20, h / 2);
    if (alpha) g.clearRect(0, 0, w / 3, h / 3);
    return c;
  };
  O.blob = (c, type, q) => new Promise(res => c.toBlob(res, type, q));
  O.bytes = async b => new Uint8Array(await b.arrayBuffer());
  O.has = async (b, s = 'TEAM-SECRET-GPS') => new TextDecoder('latin1').decode(await b.arrayBuffer()).includes(s);
  // An Exif block (APP1) that says `turn` and carries a place, put right after the start of a JPEG.
  O.withExif = (jpg, turn = 1) => {
    const tiff = [0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0];
    const body = [...new TextEncoder().encode('Exif\0\0'), ...tiff, ...new TextEncoder().encode('TEAM-SECRET-GPS 51.5074N 0.1278W')];
    const seg = Uint8Array.from([0xFF, 0xE1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]);
    const out = new Uint8Array(jpg.length + seg.length); out.set(jpg.subarray(0, 2)); out.set(seg, 2); out.set(jpg.subarray(2), 2 + seg.length); return out;
  };
  // A PNG with a text chunk (tEXt) before its picture.
  O.withText = png => {
    const data = new TextEncoder().encode('Comment\0TEAM-SECRET-GPS 51.5074N'), chunk = new Uint8Array(12 + data.length);
    new DataView(chunk.buffer).setUint32(0, data.length); chunk.set(new TextEncoder().encode('tEXt'), 4); chunk.set(data, 8); // (its CRC is left 0: readers skip ancillary chunks they do not check)
    const out = new Uint8Array(png.length + chunk.length); out.set(png.subarray(0, 33)); out.set(chunk, 33); out.set(png.subarray(33), 33 + chunk.length); return out;
  };
  // How well a made picture keeps the original, drawn at the made picture's size.
  O.kept = async (orig, made) => {
    const bmp = await createImageBitmap(made), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const src = await createImageBitmap(orig, { imageOrientation: 'from-image' }); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return O.smaller.score(made, O.smaller.reference(c));
  };
  O.dims = async b => { const i = await createImageBitmap(b, { imageOrientation: 'from-image' }); return [i.width, i.height]; };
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

  // --- the score ---
  let r = await page.evaluate(async () => {
    const c = O.paint(256, 256), g = c.getContext('2d'), a = g.getImageData(0, 0, 256, 256).data, y = d => { const o = new Float32Array(d.length / 4); for (let i = 0; i < o.length; i++) o[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; return o; };
    const same = O.smaller.ssim(y(a), y(a), 256, 256), coarse = await O.blob(c, 'image/jpeg', 0.1), fine = await O.blob(c, 'image/jpeg', 0.95);
    const ref = O.smaller.reference(c);
    return { same, coarse: (await O.smaller.score(coarse, ref)).mean, fine: (await O.smaller.score(fine, ref)).mean };
  });
  ok('the score is 1 for the same picture, near 1 for a fine JPEG, and clearly lower for a coarse one', r.same === 1 && r.fine > 0.97 && r.coarse < 0.9 && r.coarse < r.fine, r);

  // --- a photo at each level ---
  r = await page.evaluate(async () => {
    const jpg = O.withExif(await O.bytes(await O.blob(O.paint(3000, 2000, 1), 'image/jpeg', 0.95)));
    const file = new File([jpg], 'photo.jpg', { type: 'image/jpeg' });
    const std = await O.image.prepare(file), high = await O.image.prepare(file, { level: 'high' }), orig = await O.image.prepare(file, { level: 'original' }), tick = await O.image.prepare(file, { original: true });
    const one = async p => ({ type: p.blob.type, size: p.blob.size, w: p.w, h: p.h, gps: await O.has(p.blob), dims: await O.dims(p.blob), kept: await O.kept(file, p.blob), thumb: !!p.thumb });
    return { in: file.size, std: await one(std), high: await one(high), orig: { same: orig.blob === file, w: orig.w }, tick: tick.blob === file };
  });
  ok('Standard: a 3,000 × 2,000 photo is drawn again within 2,560 pixels, as a JPEG or WebP, much smaller than it came, with its thumbnail', /^image\/(jpeg|webp)$/.test(r.std.type) && r.std.w === 2560 && r.std.h === 1707 && r.std.dims.join() === '2560,1707' && r.std.size < r.in / 2 && r.std.thumb, r);
  ok('…and its picture keeps Standard’s score against the original (0.97 on average, no tile under 0.93)', r.std.kept.mean >= 0.97 && r.std.kept.min >= 0.93, r.std.kept);
  ok('…and where it was taken is not in it', r.std.gps === false, r.std);
  ok('High: the photo keeps its full size (within 4,096 pixels) and a higher score (0.985), so it is larger than Standard and still smaller than it came, and without where it was taken', r.high.w === 3000 && r.high.h === 2000 && r.high.kept.mean >= 0.985 && r.high.size > r.std.size && r.high.size < r.in && r.high.gps === false, r.high);
  ok('Original (the level, or the old “full size” tick): the file as it is', r.orig.same && r.orig.w === 3000 && r.tick, r);

  // --- never bigger, and upright ---
  r = await page.evaluate(async () => {
    const coarse = await O.bytes(await O.blob(O.paint(640, 400, 2), 'image/jpeg', 0.15)), small = O.withExif(coarse, 6);
    const file = new File([small], 'turned.jpg', { type: 'image/jpeg' }), p = await O.image.prepare(file);
    return { in: file.size, out: p.blob.size, exif: small.length - coarse.length, type: p.blob.type, gps: await O.has(p.blob), dims: await O.dims(p.blob), want: await O.dims(file), w: p.w, h: p.h };
  });
  ok('a photo that is already coarse is never made bigger: it goes as it was, with only what is not the picture taken out (its Exif block becomes one of 36 bytes that says how it is turned)', r.out <= r.in && r.in - r.out === r.exif - 36 && r.gps === false, r);
  ok('…and a photo the camera marked as turned is still shown upright (its turn is kept, nothing else of the Exif block)', r.dims.join() === r.want.join() && r.want.join() === '400,640' && r.w === 400 && r.h === 640, r);

  // --- see-through, a drawing, a picture that moves, a PNG's text ---
  r = await page.evaluate(async () => {
    const png = O.withText(await O.bytes(await O.blob(O.paint(800, 600, 3, true), 'image/png'))), file = new File([png], 'logo.png', { type: 'image/png' });
    const p = await O.image.prepare(file), bmp = await createImageBitmap(p.blob), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    // a drawing of flat colours and lines (a plan of a set): lossless or as good as
    const d = document.createElement('canvas'); d.width = 900; d.height = 600; const dg = d.getContext('2d'); dg.fillStyle = '#fff'; dg.fillRect(0, 0, 900, 600); dg.strokeStyle = '#222'; dg.lineWidth = 2; for (let i = 0; i < 30; i++) { dg.strokeRect(20 + i * 25, 20 + i * 15, 200, 100); } dg.fillStyle = '#c00'; dg.font = '28px sans-serif'; dg.fillText('Camera A — 35mm — mark 3', 60, 560);
    const plan = new File([O.withText(await O.bytes(await O.blob(d, 'image/png')))], 'plan.png', { type: 'image/png' }), q = await O.image.prepare(plan);
    const gifBytes = Uint8Array.from(atob('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='), ch => ch.charCodeAt(0)), gif = new File([gifBytes], 'moving.gif', { type: 'image/gif' }), m = await O.image.prepare(gif);
    return { in: file.size, type: p.blob.type, size: p.blob.size, see: g.getImageData(10, 10, 1, 1).data[3], solid: g.getImageData(c.width - 10, c.height - 10, 1, 1).data[3], gps: await O.has(p.blob),
      plan: { in: plan.size, size: q.blob.size, type: q.blob.type, gps: await O.has(q.blob), kept: (await O.kept(plan, q.blob)).mean }, gif: m.blob === gif };
  });
  ok('a see-through PNG stays see-through (never a JPEG on white), no bigger than it came, its text chunk gone', r.type !== 'image/jpeg' && r.see === 0 && r.solid === 255 && r.size <= r.in && r.gps === false, r);
  ok('a drawing (flat colours, lines, words) keeps its score and is never bigger; its text chunk is gone', r.plan.size <= r.plan.in && r.plan.kept >= 0.97 && r.plan.gps === false, r.plan);
  ok('a GIF (it may move) goes as it is', r.gif === true, r);

  ok('no page errors', errors.length === 0, errors);
  await browser.close();
})().catch(e => { console.log('FAIL the spec crashed: ' + (e && e.stack || e)); process.exit(1); });
