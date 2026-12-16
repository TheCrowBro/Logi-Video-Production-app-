// Vdex for Organisations, review copies of videos: the containers (docs/organisations-design.md §15.20; idea 26b,
// track B5c). js/org/mp4.js and js/org/webm.js, small readers and writers of Vdex's own (no library). What they write
// is checked by the browser's own player (size, length, seeking, the frame it shows); what they read is checked
// against what was written, sample for sample. They read a file a window at a time, never whole, and refuse what
// they do not understand (a fragmented MP4, a broken or truncated file) with a VideoError. Test videos are made here
// with the browser's own encoders (tests/org-video-clip.cjs). Runs in one page of the app (no server).
const { chromium } = require('playwright');
const path = require('path');
const { acceptTerms } = require('../helpers.cjs');
const { clipTools } = require(path.join(__dirname, '../org-video-clip.cjs'));
const URL0 = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra && !cond ? ' — ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 1500) : ''));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('logi-tour', 'done'); } catch (e) {} });
  await ctx.addInitScript(acceptTerms());
  const pg = await ctx.newPage(), errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(URL0); await pg.waitForSelector('#rolodex .drum-btn');
  const loaded = await pg.evaluate(clipTools).catch(e => String(e));
  ok('the MP4 and WebM readers and writers load (js/org/mp4.js, js/org/webm.js)', loaded === true, loaded);
  if (loaded !== true) { await browser.close(); return; }
  // read(blob) through the module for its kind → its tracks and every sample, summarised.
  await pg.evaluate(() => {
    window.readAll = async (blob, kind) => {
      const M = kind === 'mp4' ? CLIP.mp4 : CLIP.webm, f = new File([blob], 'clip.' + kind), r = await M.read(f), out = { video: { ...r.video, description: r.video.description ? r.video.description.length : 0 }, audio: r.audio && { ...r.audio, description: r.audio.description ? r.audio.description.length : 0 }, duration: r.duration, v: [], a: 0, aBytes: 0, firstKey: null, order: true };
      let last = -1;
      for await (const s of r.samples()) { if (s.track === 'video') { if (out.firstKey === null) out.firstKey = s.key; if (s.ts < last) out.order = false; last = s.ts; out.v.push(s.data.length); } else { out.a++; out.aBytes += s.data.length; } }
      return out;
    };
  });

  // --- MP4: H.264 and Opus ---
  let r = await pg.evaluate(async () => {
    const b = await CLIP.make({ codec: 'avc', w: 640, h: 360, secs: 2, fps: 30 }), made = CLIP.last;
    return { made, look: await CLIP.look(b), size: b.size, type: b.type, back: await readAll(b, 'mp4'), want: CLIP.colour(36), want2: CLIP.colour(35) };
  });
  ok('an MP4 written by mp4.js (H.264 and Opus) plays in the browser: its size and length', r.look.w === 640 && r.look.h === 360 && Math.abs(r.look.secs - 2) < 0.1 && r.type === 'video/mp4', r.look);
  ok('…and seeks: at 60% it shows the frame that was there', CLIP_near(r.look.at, r.want) || CLIP_near(r.look.at, r.want2), [r.look.at, r.want]);
  ok('mp4.js reads it back: H.264 with its avcC, the size, every frame (the first a key frame) in order and of the same bytes', /^avc1\.64[0-9a-f]{4}$/.test(r.back.video.codec) && r.back.video.description > 8 && r.back.video.width === 640 && r.back.video.height === 360 && r.back.v.length === r.made.frames && r.back.v.join() === r.made.bytes.join() && r.back.firstKey === true && r.back.order, { back: { ...r.back, v: r.back.v.length }, made: r.made.frames });
  ok('…its Opus sound, every packet, and its length', r.back.audio && r.back.audio.codec === 'opus' && r.back.audio.description === 19 && r.back.audio.channels === 2 && r.back.a === r.made.audio && Math.abs(r.back.duration - 2) < 0.1, r.back.audio);

  // --- WebM: VP9 and VP8 ---
  for (const codec of ['vp9', 'vp8']) {
    r = await pg.evaluate(async codec => {
      const b = await CLIP.make({ codec, w: 480, h: 270, secs: 3, fps: 25, key: 25 }), made = CLIP.last;
      return { made, look: await CLIP.look(b), type: b.type, back: await readAll(b, 'webm'), want: CLIP.colour(45), want2: CLIP.colour(44) };
    }, codec);
    ok(`a WebM written by webm.js (${codec.toUpperCase()} and Opus) plays: its size and length, and it seeks to the frame that was there`, r.type === 'video/webm' && r.look.w === 480 && r.look.h === 270 && Math.abs(r.look.secs - 3) < 0.15 && (CLIP_near(r.look.at, r.want) || CLIP_near(r.look.at, r.want2)), r.look);
    ok(`webm.js reads it back: ${codec.toUpperCase()}, every frame in order with the same bytes, every Opus packet`, r.back.video.codec === (codec === 'vp9' ? 'vp09.00.10.08' : 'vp8') && r.back.v.join() === r.made.bytes.join() && r.back.firstKey === true && r.back.order && r.back.a === r.made.audio && r.back.audio.codec === 'opus' && Math.abs(r.back.duration - 3) < 0.15, { ...r.back, v: r.back.v.length });
  }

  // --- a phone's turned clip ---
  r = await pg.evaluate(async () => { const b = await CLIP.make({ codec: 'avc', w: 640, h: 360, secs: 1, audio: false, rotation: 90 }); return { look: await CLIP.look(b), back: await readAll(b, 'mp4') }; });
  ok('a clip turned as a phone writes it (90°): the browser shows it upright, and mp4.js reads its turn', r.look.w === 360 && r.look.h === 640 && r.back.video.rotation === 90 && r.back.audio === null, { look: r.look, rot: r.back.video.rotation });

  // --- never the whole file at once ---
  r = await pg.evaluate(async () => {
    const b = await CLIP.make({ codec: 'avc', w: 640, h: 360, secs: 2, audio: true, bitrate: 6e6 }), real = Blob.prototype.slice; let most = 0, n = 0;
    Blob.prototype.slice = function (s = 0, e = this.size) { most = Math.max(most, Math.min(e, this.size) - s); n++; return real.call(this, s, e); };
    try {
      // a file of 40 MB: the clip after a 'free' box of 38 MB of padding is not a valid MP4 offset-wise, so the clip goes
      // first and the padding after it (a box the reader skips by its header)
      const pad = new Blob([new Uint8Array([0x02, 0x60, 0x00, 0x08]), new TextEncoder().encode('free'), new Uint8Array(0x02600000 - 8)]);
      const big = new File([b, pad], 'big.mp4'), rd = await CLIP.mp4.read(big); let frames = 0; for await (const s of rd.samples()) if (s.track === 'video') frames++;
      return { most, n, size: big.size, frames };
    } finally { Blob.prototype.slice = real; }
  });
  ok('reading a 40 MB file never asks for more than a window of 8 MiB (nor the whole file)', r.most <= 8 * 1048576 && r.most < r.size && r.frames === 60, r);

  // --- what is refused ---
  r = await pg.evaluate(async () => {
    const t = async (M, f) => { try { await (await M.read(f)).samples().next(); const it = (await M.read(f)).samples(); for await (const s of it) void s; return 'read'; } catch (e) { return e.name + ':' + e.code; } };
    const noise = new File([crypto.getRandomValues(new Uint8Array(60000))], 'x.mp4');
    const good = await CLIP.make({ codec: 'avc', w: 320, h: 180, secs: 1, audio: false }), frag = new File([good, new Uint8Array([0, 0, 0, 8, 109, 111, 111, 102])], 'frag.mp4'), cut = new File([good.slice(0, Math.floor(good.size / 2))], 'cut.mp4');
    const w = await CLIP.make({ codec: 'vp9', w: 320, h: 180, secs: 1, audio: false }), wcut = new File([w.slice(0, Math.floor(w.size * 0.6))], 'cut.webm');
    return { noise: await t(CLIP.mp4, noise), wnoise: await t(CLIP.webm, noise), frag: await t(CLIP.mp4, frag), cut: await t(CLIP.mp4, cut), wcut: await t(CLIP.webm, wcut) };
  });
  ok('noise, a fragmented MP4 and an MP4 cut short are refused with a VideoError (never a crash)', r.noise === 'VideoError:container' && r.wnoise === 'VideoError:container' && r.frag === 'VideoError:container' && r.cut === 'VideoError:container', r);
  ok('…and a WebM cut short ends with a VideoError where its frames stop', r.wcut === 'VideoError:container', r);
  // --- a WebM as a browser's MediaRecorder writes it: a segment and clusters of unknown size ---
  r = await pg.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'), st = c.captureStream(25);
    const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8' }), parts = []; rec.ondataavailable = e => parts.push(e.data);
    let i = 0; const tick = setInterval(() => { g.fillStyle = 'hsl(' + (i++ * 20) + ',60%,50%)'; g.fillRect(0, 0, 320, 240); }, 40);
    rec.start(500); await new Promise(res => setTimeout(res, 2600)); rec.stop(); await new Promise(res => { rec.onstop = res; }); clearInterval(tick);
    const blob = new Blob(parts, { type: 'video/webm' }), rd = await CLIP.webm.read(new File([blob], 'rec.webm')); let n = 0, last = 0;
    for await (const s of rd.samples()) if (s.track === 'video') { n++; last = s.ts; }
    return { n, last };
  });
  ok('a WebM recorded by the browser (a segment and clusters of unknown size) is read to its end', r.n >= 30 && r.last >= 1.8e6, r);
  // --- clusters of unknown size (as live-streaming muxers write them): each ends where the next begins ---
  r = await pg.evaluate(async () => {
    const b = new Uint8Array(await (await CLIP.make({ codec: 'vp9', w: 320, h: 180, secs: 3, fps: 25, key: 25, audio: true })).arrayBuffer()), made = CLIP.last; let k = 0;
    for (let i = 0; i + 12 < b.length; i++) if (b[i] === 0x1F && b[i + 1] === 0x43 && b[i + 2] === 0xB6 && b[i + 3] === 0x75 && b[i + 4] === 0x01) { b.fill(0xFF, i + 5, i + 12); k++; }
    const rd = await CLIP.webm.read(new File([b], 'live.webm')); let n = 0, a = 0; for await (const s of rd.samples()) { if (s.track === 'video') n++; else a++; }
    return { k, n, a, frames: made.frames, audio: made.audio };
  });
  ok('clusters of unknown size are read, each to where the next begins: every frame and packet', r.k >= 3 && r.n === r.frames && r.a === r.audio, r);
  // --- a block far from its cluster's start (sound with no picture for 40 seconds) keeps its time ---
  r = await pg.evaluate(async () => {
    const W = new CLIP.webm.WebmWriter({ video: { codecId: 'V_VP8', width: 16, height: 16 }, audio: { sampleRate: 48000, channels: 1, description: new Uint8Array([79, 112, 117, 115, 72, 101, 97, 100, 1, 1, 56, 1, 128, 187, 0, 0, 0, 0, 0]) } });
    W.video(new Uint8Array([1, 2, 3]), 0, 40000, true); W.audio(new Uint8Array([9]), 20000, 20000); W.audio(new Uint8Array([8]), 40000000, 20000); W.video(new Uint8Array([4]), 40020000, 40000, false);
    const rd = await CLIP.webm.read(new File([W.finish()], 'far.webm')), got = []; for await (const s of rd.samples()) got.push(s.track[0] + Math.round(s.ts / 1000));
    return got.join();
  });
  ok('a frame more than 32 seconds after its cluster began starts a cluster of its own, and keeps its time', r === 'v0,a20,a40000,v40020', r);
  ok('no page errors', errors.length === 0, errors);
  await browser.close();
})().catch(e => { console.log('FAIL the spec crashed: ' + (e && e.stack || e)); process.exit(1); });
function CLIP_near(a, b, d = 24) { return !!a && !!b && a.every((x, i) => Math.abs(x - b[i]) <= d); }
