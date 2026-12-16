// Vdex for Organisations, review copies of videos (docs/organisations-design.md §15.20; idea 26b, track B5c).
// js/org/review.js makes a review copy on the device with WebCodecs: drawn upright within the level's size (Standard:
// the longest edge at most 1,920; High: up to 1080p), H.264 in an MP4 where the browser writes it, the sound copied
// (or encoded again, or left out and said so). The original is only read. What it makes is checked in the browser's
// own player against the browser's own playing of the original (size, length, the picture on a 4 × 4 grid). It stops
// when asked, stops early when the copy would not be smaller, keeps the page responsive, and says plainly when this
// device cannot. Test videos are made here with the browser's own encoders. Runs in one page of the app (no server).
const { chromium } = require('playwright');
const path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const { clipTools } = require(path.join(__dirname, '../org-video-clip.cjs'));
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));
const near = (a, b, d = 40) => !!a && !!b && a.every((x, i) => Math.abs(x - b[i]) <= d);
const gridLike = (a, b, d = 40) => !!a && !!b && a.length === 16 && a.filter((c, i) => near(c, b[i], d)).length >= 14;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  const pg = await ctx.newPage(), errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(URL0); await pg.waitForSelector('#rolodex .drum-btn');
  await pg.evaluate(clipTools);
  const loaded = await pg.evaluate(async () => { try { window.R = await import('./js/org/review.js'); return true; } catch (e) { return String(e); } });
  ok('the review copy maker loads (js/org/review.js)', loaded === true, loaded);
  if (loaded !== true) { await browser.close(); return; }
  await pg.evaluate(() => {
    window.hash = async b => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))).map(x => x.toString(16).padStart(2, '0')).join('');
    // make(opts) → a source File; copy(file, opts) → what came of it, with both played by the browser.
    window.make = async (o, name) => new File([await CLIP.make(o)], name || (o.codec === 'avc' ? 'A001_C002.mp4' : 'clip.webm'));
    window.copy = async (file, o = {}) => {
      const before = await hash(file), prog = [];
      let gap = 0, last = performance.now(); const t = setInterval(() => { const n = performance.now(); gap = Math.max(gap, n - last); last = n; }, 10);
      try {
        const r = await R.reviewCopy(file, { ...o, onProgress: p => prog.push(p) });
        const src = await CLIP.look(file), out = await CLIP.look(r.blob), back = await (r.type === 'video/mp4' ? CLIP.mp4 : CLIP.webm).read(r.blob);
        return { ok: { w: r.w, h: r.h, secs: r.secs, sound: r.sound, type: r.type, name: r.name, size: r.blob.size, in: file.size, src, out, audio: back.audio && back.audio.codec, vcodec: back.video.codec, rot: back.video.rotation, prog: prog.length && prog.every((p, i) => !i || p >= prog[i - 1]) && prog[prog.length - 1] === 1, gap, same: (await hash(file)) === before } };
      } catch (e) { return { err: e.name + ':' + (e.code || e.message), same: (await hash(file)) === before }; } finally { clearInterval(t); }
    };
  });

  // --- Standard: a 1440p clip from a camera ---
  let r = await pg.evaluate(async () => copy(await make({ codec: 'avc', w: 2560, h: 1440, secs: 2, fps: 30, bitrate: 20e6 })));
  const s = r.ok || {};
  ok('a 1440p H.264 clip becomes a 1080p review copy at Standard: H.264 in an MP4 under the same name', s.w === 1920 && s.h === 1080 && s.type === 'video/mp4' && /^avc1\./.test(s.vcodec) && s.name === 'A001_C002.mp4', r);
  ok('…smaller than the original', s.size < s.in * 0.8, { size: s.size, in: s.in });
  ok('…which the browser plays at 1920 × 1080, the same length, upright', s.out && s.out.w === 1920 && s.out.h === 1080 && Math.abs(s.out.secs - s.src.secs) < 0.15 && s.rot === 0, s.out);
  ok('…showing the same picture as the original at the same moment (a 4 × 4 grid)', gridLike(s.out && s.out.grid, s.src && s.src.grid), [s.out && s.out.grid, s.src && s.src.grid]);
  ok('…with its sound copied as it was (Opus)', s.sound === 'copied' && s.audio === 'opus', s.sound);
  ok('…its progress told, rising to the end; the page answered throughout (no gap over 400 ms)', s.prog === true && s.gap < 400, { prog: s.prog, gap: s.gap });
  ok('…and the original file is exactly as it was', s.same === true);

  // --- the levels' sizes ---
  r = await pg.evaluate(() => [[3840, 2160, 'standard'], [3840, 2160, 'high'], [3840, 1600, 'standard'], [3840, 1600, 'high'], [1080, 1920, 'standard'], [2160, 3840, 'high'], [1280, 720, 'high'], [721, 405, 'standard']].map(([w, h, l]) => R.sizeFor(w, h, l).join('x')));
  ok('sizes: Standard keeps the longest edge within 1,920; High keeps up to 1080p (the shortest edge within 1,080); never larger than the clip; always even', r.join() === '1920x1080,1920x1080,1920x800,2592x1080,1080x1920,1080x1920,1280x720,722x406', r);
  r = await pg.evaluate(() => [[4000, 3000], [3000, 3000], [3000, 4000], [1440, 1080], [5000, 2000]].map(([w, h]) => { const s = R.sizeFor(w, h, 'standard'), g = R.sizeFor(w, h, 'high'); return { s: s.join('x'), g: g.join('x'), tag: R.reviewName('x.mov', { w: s[0], h: s[1], type: 'video/mp4' }), poorer: g[0] * g[1] < s[0] * s[1] }; }));
  ok('…4:3, square and other shapes: Standard is at most 1080p too (1440 × 1080, 1080 × 1080), so the copy is what "Review copy, 1080p" says', r.map(x => x.s).join() === '1440x1080,1080x1080,1080x1440,1440x1080,1920x768' && r.slice(0, 4).every(x => / \(review copy, 1080p\)\.mp4$/.test(x.tag)), r);
  ok('…and High never gives a smaller copy than Standard', r.every(x => !x.poorer), r);

  // --- High on an ultra-wide clip ---
  r = await pg.evaluate(async () => copy(await make({ codec: 'avc', w: 3840, h: 1600, secs: 1, fps: 10, bitrate: 30e6, audio: false }), { level: 'high' }));
  ok('at High an ultra-wide clip keeps 1080 lines (2592 × 1080), with no sound to copy', r.ok && r.ok.w === 2592 && r.ok.h === 1080 && r.ok.out.w === 2592 && r.ok.sound === 'none' && !r.ok.audio, r.ok || r);

  // --- a phone's turned clip ---
  r = await pg.evaluate(async () => copy(await make({ codec: 'avc', w: 1920, h: 1080, secs: 1, fps: 15, bitrate: 12e6, rotation: 90 })));
  ok('a clip a phone filmed upright (stored turned) becomes an upright copy: 1080 × 1920, as the browser shows the original', r.ok && r.ok.w === 1080 && r.ok.h === 1920 && r.ok.out.w === 1080 && r.ok.out.h === 1920 && r.ok.rot === 0 && r.ok.src.w === 1080, r.ok || r);
  ok('…the picture the right way up (a 4 × 4 grid against the original as played)', r.ok && gridLike(r.ok.out.grid, r.ok.src.grid), r.ok && [r.ok.out.grid, r.ok.src.grid]);

  // --- a WebM (VP9 and Opus) ---
  r = await pg.evaluate(async () => copy(await make({ codec: 'vp9', w: 2560, h: 1440, secs: 2, fps: 25, key: 25, bitrate: 20e6 }, 'drone.webm')));
  ok('a VP9 WebM becomes an H.264 MP4 review copy (it plays everywhere), its Opus sound copied into it', r.ok && r.ok.type === 'video/mp4' && r.ok.name === 'drone.mp4' && r.ok.w === 1920 && r.ok.sound === 'copied' && r.ok.audio === 'opus' && gridLike(r.ok.out.grid, r.ok.src.grid), r.ok || r);

  // --- the sound encoded again, and sound this device cannot read ---
  r = await pg.evaluate(async () => copy(await make({ codec: 'avc', w: 2560, h: 1440, secs: 2, fps: 30, bitrate: 20e6 }), { encodeSound: true }));
  ok('sound that is not copied is encoded again (here as Opus) and plays', r.ok && r.ok.sound === 'encoded' && r.ok.audio === 'opus' && Math.abs(r.ok.out.secs - 2) < 0.15, r.ok || r);
  r = await pg.evaluate(async () => {
    const u = new Uint8Array(await (await CLIP.make({ codec: 'avc', w: 2560, h: 1440, secs: 1, fps: 15, bitrate: 20e6 })).arrayBuffer());
    for (let i = 0; i + 4 < u.length; i++) if (u[i] === 0x4F && u[i + 1] === 0x70 && u[i + 2] === 0x75 && u[i + 3] === 0x73 && u[i - 4] === 0) { u.set([0x74, 0x77, 0x6F, 0x73], i); break; }   // 'Opus' → 'twos' (sound in a kind this reader does not know)
    return copy(new File([u], 'odd sound.mov'));
  });
  ok('sound of a kind this device cannot read is left out, and the copy says so (sound: dropped)', r.ok && r.ok.sound === 'dropped' && !r.ok.audio && r.ok.out.w === 1920, r.ok || r);

  // --- never bigger, and what cannot be done ---
  r = await pg.evaluate(async () => copy(await make({ codec: 'avc', w: 320, h: 180, secs: 2, fps: 30, bitrate: 150e3 }, 'small.mp4')));
  ok('a clip already smaller than a review copy would be is refused as not-smaller (then the original is sent)', r.err === 'VideoError:not-smaller' && r.same, r);
  r = await pg.evaluate(async () => { const f = await make({ codec: 'avc', w: 320, h: 180, secs: 8, fps: 30, bitrate: 100e3, audio: false }), prog = []; try { await R.reviewCopy(f, { onProgress: p => prog.push(p) }); return 'made'; } catch (e) { return { err: e.code, at: Math.max(0, ...prog) }; } });
  ok('…and it stops early, as soon as the copy outgrows the original (not after the whole clip)', r.err === 'not-smaller' && r.at < 0.6, r);
  r = await pg.evaluate(async () => {
    // a clip whose copy is just bigger than it: padded (a 'free' box at its end) to 10 bytes under the copy's size, so
    // the copy's frames alone fit and only the whole file, with its index, does not
    const f = await make({ codec: 'avc', w: 640, h: 360, secs: 1, fps: 15, bitrate: 300e3, audio: false });
    const padTo = n => { const pad = new Uint8Array(n); new DataView(pad.buffer).setUint32(0, n); pad.set([102, 114, 101, 101], 4); return pad; };
    const B = (await R.reviewCopy(new File([f, padTo(4000000)], 'roomy.mp4'))).blob.size, n = B - 10 - f.size;   // (the padding changes nothing in the copy)
    if (n < 8) return { short: n, B, f: f.size };
    const pad = padTo(n);
    try { await R.reviewCopy(new File([f, pad], 'padded.mp4')); return 'made'; } catch (e) { return e.code; }
  });
  ok('…and a copy that ends up even a few bytes bigger than the original is not used', r === 'not-smaller', r);
  r = await pg.evaluate(async () => {
    const u = new Uint8Array(await (await CLIP.make({ codec: 'vp9', w: 640, h: 360, secs: 1, fps: 10, audio: false })).arrayBuffer());
    for (let i = 0; i + 11 < u.length; i++) if (u[i] === 0x44 && u[i + 1] === 0x89 && u[i + 2] === 0x01) { new DataView(u.buffer).setFloat64(i + 10, 4 * 3600 * 1000); break; }   // its Info says 4 hours
    try { await R.reviewCopy(new File([u], 'four hours.webm')); return 'made'; } catch (e) { return e.code; }
  });
  ok('a clip so long that a copy within a team file (200 MB) would be too poor is refused (too-long)', r === 'too-long', r);
  r = await pg.evaluate(async () => { const f = await make({ codec: 'avc', w: 2560, h: 1440, secs: 2, fps: 30, bitrate: 20e6 }), c = new AbortController(); const p = R.reviewCopy(f, { signal: c.signal, onProgress: x => { if (x > 0.2) c.abort(); } }); try { await p; return 'finished'; } catch (e) { return e.name; } });
  ok('it stops when the person stops it', r === 'AbortError', r);
  r = await pg.evaluate(async () => {
    // an encoder that loses some of its frames: the copy is read back before it is used, and this one is not whole
    const f = await make({ codec: 'avc', w: 1280, h: 720, secs: 2, fps: 15, bitrate: 8e6, audio: false }), VE = window.VideoEncoder;
    window.VideoEncoder = class extends VE { constructor(o) { let i = 0; super({ ...o, output: (c, m) => { if (c.type !== 'key' && ++i % 4 === 0) return; o.output(c, m); } }); } };
    try { await R.reviewCopy(f); return 'made'; } catch (e) { return e.code; } finally { window.VideoEncoder = VE; }
  });
  ok('the finished copy is read back before it is used: one missing frames is refused (codec), so the original goes', r === 'codec', r);
  r = await pg.evaluate(async () => {
    const f = await make({ codec: 'avc', w: 640, h: 360, secs: 1, audio: false }), u = new Uint8Array(await f.arrayBuffer());
    for (let i = 0; i + 4 < u.length; i++) if (u[i] === 0x61 && u[i + 1] === 0x76 && u[i + 2] === 0x63 && u[i + 3] === 0x43) { u[i + 1] = 0x77; u[i - 4] = u[i - 4]; break; }   // avcC → awcC: a codec description this device has never seen
    const codec = await copy(new File([u], 'x.mp4')), junk = await copy(new File([crypto.getRandomValues(new Uint8Array(5000))], 'junk.mp4'));
    const VE = window.VideoEncoder; window.VideoEncoder = undefined; const none = await copy(f); window.VideoEncoder = VE;
    return { codec: codec.err, junk: junk.err, none: none.err, can: R.can() };
  });
  ok('a clip whose codec it cannot read, and a file that is not a video, are refused with a reason (container)', r.codec === 'VideoError:container' && r.junk === 'VideoError:container', r);
  ok('a browser without WebCodecs is told it cannot (unsupported), and can() says so up front', r.none === 'VideoError:unsupported' && r.can === true, r);

  ok('no page errors', errors.length === 0, errors);
  await browser.close();
})().catch(e => { console.log('FAIL the spec crashed: ' + (e && e.stack || e)); process.exit(1); });
