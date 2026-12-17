// Test videos made at run time with the browser's own encoders (WebCodecs) and Vdex's own writers (js/org/mp4.js,
// js/org/webm.js), so no video file is kept in the repository (B5c: specs 373, 374, 376). clipTools is evaluated in a
// page of the app: it sets window.CLIP.
// CLIP.make({ codec: 'avc' | 'vp9' | 'vp8', w, h, secs, fps, audio: true, rotation, bitrate }) → a Blob (MP4 for
// avc, WebM otherwise). Frame i is filled with CLIP.colour(i) and carries a moving square and its number, so a
// frame can be recognised after it has been decoded, scaled and encoded again.
// CLIP.look(blob, type) → what the browser's own player makes of it: { w, h, secs, at: [r, g, b] at 60% of its
// length, grid: 16 colours on a 4 × 4 grid there } (or { error }).
const clipTools = async () => {
  const mp4 = await import('./js/org/mp4.js'), webm = await import('./js/org/webm.js');
  const colour = i => [(i * 37) % 200 + 30, (i * 91) % 200 + 30, (i * 53) % 200 + 30];
  const opusHead = (ch, pre = 312) => { const h = new Uint8Array(19); h.set([79, 112, 117, 115, 72, 101, 97, 100, 1, ch]); const v = new DataView(h.buffer); v.setUint16(10, pre, true); v.setUint32(12, 48000, true); return h; };
  async function make({ codec = 'avc', w = 640, h = 360, secs = 2, fps = 30, audio = true, rotation = 0, bitrate = 2e6, key = 30 } = {}) {
    const chunks = [], achunks = []; let desc = null, adesc = null;
    const enc = new VideoEncoder({ output: (c, m) => { const d = new Uint8Array(c.byteLength); c.copyTo(d); chunks.push({ d, ts: c.timestamp, dur: c.duration || Math.round(1e6 / fps), key: c.type === 'key' }); if (m && m.decoderConfig && m.decoderConfig.description) desc = new Uint8Array(m.decoderConfig.description); }, error: e => { throw e; } });
    const cs = { avc: 'avc1.640033', vp9: 'vp09.00.10.08', vp8: 'vp8' }[codec];
    enc.configure({ codec: cs, width: w, height: h, bitrate, framerate: fps, ...(codec === 'avc' ? { avc: { format: 'avc' } } : {}) });
    const cv = new OffscreenCanvas(w, h), g = cv.getContext('2d');
    for (let i = 0; i < secs * fps; i++) {
      const [r, gg, b] = colour(i); g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(0, 0, w, h);
      g.fillStyle = '#111'; g.fillRect(0, 0, w / 2, h / 2); g.fillStyle = '#fff'; g.fillRect((i * 7) % (w - 40), h / 4, 40, 40); g.font = Math.round(h / 8) + 'px sans-serif'; g.fillText(String(i), 10, h - 10);
      const f = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      enc.encode(f, { keyFrame: i % key === 0 }); f.close();
      if (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 0));
    }
    await enc.flush(); enc.close();
    if (audio) {
      const ae = new AudioEncoder({ output: (c, m) => { const d = new Uint8Array(c.byteLength); c.copyTo(d); achunks.push({ d, ts: c.timestamp, dur: c.duration || 20000 }); if (m && m.decoderConfig && m.decoderConfig.description) adesc = new Uint8Array(m.decoderConfig.description); }, error: e => { throw e; } });
      ae.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 64000 });
      const per = 4800;
      for (let s = 0; s < secs * 48000; s += per) { const pl = new Float32Array(per * 2); for (let k = 0; k < per; k++) { const v = Math.sin(2 * Math.PI * 440 * (s + k) / 48000) * 0.3; pl[k] = v; pl[per + k] = v; } const a = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: per, numberOfChannels: 2, timestamp: Math.round(s / 48 * 1000), data: pl }); ae.encode(a); a.close(); }
      await ae.flush(); ae.close();
      if (!adesc || adesc.length < 19) adesc = opusHead(2);
    }
    const W = codec === 'avc' ? new mp4.Mp4Writer({ video: { width: w, height: h, description: desc }, audio: audio ? { kind: 'opus', sampleRate: 48000, channels: 2, description: adesc } : null, rotation })
      : new webm.WebmWriter({ video: { codecId: codec === 'vp9' ? 'V_VP9' : 'V_VP8', width: w, height: h }, audio: audio ? { sampleRate: 48000, channels: 2, description: adesc } : null });
    // interleaved by time, as a camera writes them
    const all = chunks.map(c => ['v', c]).concat(achunks.map(c => ['a', c])).sort((x, y) => x[1].ts - y[1].ts || (x[0] === 'v' ? -1 : 1));
    for (const [k, c] of all) if (k === 'v') W.video(c.d, c.ts, c.dur, c.key); else W.audio(c.d, c.ts, c.dur);
    const blob = W.finish();
    window.CLIP.last = { frames: chunks.length, audio: achunks.length, bytes: chunks.map(c => c.d.length), keys: chunks.filter(c => c.key).length };
    return blob;
  }
  function look(blob, { at = 0.6 } = {}) {
    return new Promise(res => {
      const v = document.createElement('video'), url = URL.createObjectURL(blob); let done = false;
      const end = o => { if (done) return; done = true; clearTimeout(t); URL.revokeObjectURL(url); v.removeAttribute('src'); v.load(); res(o); };
      const t = setTimeout(() => end({ error: 'timeout' }), 15000);
      v.muted = true; v.preload = 'auto';
      v.onerror = () => end({ error: (v.error && v.error.message) || 'error ' + (v.error && v.error.code) });
      v.onloadedmetadata = () => { const secs = v.duration; v.onseeked = () => { const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const g = c.getContext('2d'); g.drawImage(v, 0, 0); const p = g.getImageData(Math.round(c.width * 0.8), Math.round(c.height * 0.85), 1, 1).data, grid = []; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const q = g.getImageData(Math.round(c.width * (x + 0.5) / 4), Math.round(c.height * (y + 0.5) / 4), 1, 1).data; grid.push([q[0], q[1], q[2]]); } end({ w: v.videoWidth, h: v.videoHeight, secs, time: v.currentTime, at: [p[0], p[1], p[2]], grid }); }; v.currentTime = secs * at; };
      v.src = url;
    });
  }
  const near = (a, b, d = 24) => a && b && a.every((x, i) => Math.abs(x - b[i]) <= d);
  window.CLIP = { make, look, colour, near, mp4, webm };
  return true;
};
module.exports = { clipTools };
