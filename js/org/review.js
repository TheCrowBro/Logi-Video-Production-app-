// Vdex for Organisations: a review copy of a video, made on the device (Make smaller, docs/organisations-design.md
// §15.20; idea 26b, track B5c). Loaded only when someone chooses to send a review copy.
//
// The camera's original is never changed: it is only read, a window at a time (js/org/mp4.js, js/org/webm.js), and
// its frames decoded (VideoDecoder), drawn upright within the level's size and encoded again (VideoEncoder): H.264 in
// an MP4 where the browser can write it (it plays everywhere), else VP9 or VP8 in a WebM. Standard: the longest edge
// at most 1,920 px and the shortest at most 1,080 (never more than 1080p, as the choice says); High: up to 1080p (the
// shortest edge at most 1,080, a wide clip wider than 1,920), never smaller than Standard, at a higher rate. The sound is copied as it is where the copy's
// container holds it (AAC or Opus), else encoded again as AAC or Opus, else left out (and the person is told). The
// codecs' queues are kept short, so the page stays responsive and memory stays bounded however long the clip; what
// is made is kept as Blobs a few MiB at a time. It can be stopped (`signal`), reports how far it is (`onProgress`),
// and stops as soon as the copy would not be smaller than the original. Errors are VideoErrors with a code:
// unsupported (this browser cannot), container (a file it cannot read), codec (a codec it cannot decode or encode),
// too-long (a copy within the team's file limit would be too poor), not-smaller.
import { LIMITS } from './proto.js';

export const REVIEW = Object.freeze({
  standard: { long: 1920, short: 1080, rate: 5e6 },    // longest edge 1,920, shortest 1,080 (1080p, whatever the shape)
  high: { long: 4096, short: 1080, rate: 8e6 },        // up to 1080p: the shortest edge at most 1,080
});
const MIN_RATE = 6e5, KEY_EVERY = 2e6;                 // the least bits a second worth sending; a key frame every 2 s
class VideoError extends Error { constructor(code, m) { super(m || code); this.name = 'VideoError'; this.code = code; } }
const fail = (code, m) => { throw new VideoError(code, m); };
// can() → whether this browser can make review copies at all (WebCodecs and a canvas off the page).
export const can = () => typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' && typeof VideoFrame === 'function' && typeof OffscreenCanvas === 'function' && typeof EncodedVideoChunk === 'function';
const even = n => Math.max(2, Math.round(n / 2) * 2);
// The size of the copy: the picture as it is shown (turned), within the level; High never smaller than Standard.
const scaleOf = (w, h, L) => Math.min(1, L.long / Math.max(w, h), L.short / Math.min(w, h));
export function sizeFor(w, h, level) {
  const S = REVIEW.standard, L = REVIEW[level] || S, k = Math.max(scaleOf(w, h, S), scaleOf(w, h, L));
  return [even(w * k), even(h * k)];
}
// The bits a second: the level's rate for 1080p at 30 frames, scaled by pixels and (up to 1.5 times) frames; within
// what a file the team can keep allows.
function rateFor(w, h, fps, secs, level) {
  const L = REVIEW[level] || REVIEW.standard, px = (w * h) / (1920 * 1080);
  let r = L.rate * Math.max(0.25, px) * Math.min(1.5, Math.max(0.5, (fps || 30) / 30));
  const room = (LIMITS.fileBytes * 8 * 0.9) / Math.max(1, secs) - 160000;
  r = Math.min(r, room);
  if (r < MIN_RATE) fail('too-long', 'A review copy of this clip would not fit in a team file of 200 MB.');
  return Math.round(r);
}
const tick = () => new Promise(r => setTimeout(r, 0));
async function first(list, test) { for (const x of list) { try { if (await test(x)) return x; } catch { /* next */ } } return null; }

// reviewCopy(file, { level, signal, onProgress, encodeSound }) → { blob, name, type, w, h, secs, sound } where
// sound is 'copied', 'encoded', 'dropped' or 'none'.
export async function reviewCopy(file, { level = 'standard', signal = null, onProgress = null, encodeSound = false } = {}) {
  if (!can()) fail('unsupported', 'This device cannot make review copies.');
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer()), at4 = String.fromCharCode(...head.subarray(4, 8));
  const M = at4 === 'ftyp' || at4 === 'moov' || at4 === 'mdat' || at4 === 'wide' || at4 === 'free' ? await import('./mp4.js') : head[0] === 0x1A && head[1] === 0x45 && head[2] === 0xDF && head[3] === 0xA3 ? await import('./webm.js') : null;
  if (!M) fail('container', 'Not a video this device can read.');
  let src; try { src = await M.read(file); } catch (e) { fail('container', e && e.message); }
  const V = src.video, turned = V.rotation === 90 || V.rotation === 270, sw = turned ? V.height : V.width, sh = turned ? V.width : V.height;
  if (!(sw > 0 && sh > 0)) fail('container', 'No picture size.');
  const dcfg = { codec: V.codec, codedWidth: V.width, codedHeight: V.height, ...(V.description ? { description: V.description } : {}) };
  if (!(await VideoDecoder.isConfigSupported(dcfg).then(s => s.supported, () => false))) fail('codec', 'This device cannot play ' + V.codec + '.');
  const [w, h] = sizeFor(sw, sh, level), secs = src.duration > 0 ? src.duration : 1, fps = V.n && src.duration > 0 ? V.n / src.duration : 30, bitrate = rateFor(w, h, fps, secs, level);
  // H.264 in an MP4 first (it plays everywhere), at a level that fits the size; else VP9 or VP8 in a WebM.
  const base = { width: w, height: h, bitrate, framerate: Math.min(120, Math.round(fps)) || 30, bitrateMode: 'variable', latencyMode: 'quality' };
  const choices = ['avc1.640033', 'avc1.4d0033', 'avc1.42e033', 'avc1.640028', 'avc1.42e028'].map(c => ({ ...base, codec: c, avc: { format: 'avc' }, box: 'mp4' }))
    .concat([{ ...base, codec: 'vp09.00.40.08', box: 'webm', id: 'V_VP9' }, { ...base, codec: 'vp8', box: 'webm', id: 'V_VP8' }]);
  const ecfg = await first(choices, async c => { const { box, id, ...cfg } = c; return (await VideoEncoder.isConfigSupported(cfg)).supported; });
  if (!ecfg) fail('codec', 'This device cannot write video.');
  const { box, id: codecId, ...encCfg } = ecfg, mp4 = box === 'mp4';
  const W = mp4 ? await import('./mp4.js') : await import('./webm.js');

  // The sound: copied, encoded again, or left out.
  const A = src.audio && !src.audio.none ? src.audio : null;
  let sound = src.audio ? 'dropped' : 'none', acfg = null, adec = null, aenc = null, aOut = null;
  if (A && !encodeSound && (A.copy === 'opus' || (A.copy === 'aac' && mp4))) { sound = 'copied'; aOut = A.copy === 'aac' ? { kind: 'aac', sampleRate: A.sampleRate, channels: A.channels, description: A.description } : { kind: 'opus', sampleRate: 48000, channels: A.channels, description: A.description }; }
  else if (A && typeof AudioDecoder === 'function' && typeof AudioEncoder === 'function') {
    const dc = { codec: A.codec, sampleRate: A.sampleRate, numberOfChannels: A.channels, ...(A.description ? { description: A.description } : {}) };
    const ch = Math.min(2, A.channels);
    acfg = (await AudioDecoder.isConfigSupported(dc).then(s => s.supported, () => false)) ? await first((mp4 ? ['mp4a.40.2', 'opus'] : ['opus']).map(codec => ({ codec, sampleRate: codec === 'opus' ? 48000 : A.sampleRate, numberOfChannels: ch, bitrate: 128000 })), async c => (await AudioEncoder.isConfigSupported(c)).supported && (c.codec !== 'opus' || A.sampleRate === 48000)) : null;
    if (acfg) { sound = 'encoded'; acfg.dc = dc; }
  }

  let err = null, vDesc = null, aDesc = null, keyAt = -Infinity, pending = 0, lastTs = 0, made = 0;
  const stopIf = () => { if (err) throw err; if (signal && signal.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError'); };
  const canvas = new OffscreenCanvas(w, h), g = canvas.getContext('2d', { alpha: false });
  g.imageSmoothingQuality = 'high';
  const writer = mp4 ? new W.Mp4Writer({ video: { width: w, height: h, description: null }, audio: aOut || (acfg ? { kind: acfg.codec === 'opus' ? 'opus' : 'aac', sampleRate: acfg.sampleRate, channels: acfg.numberOfChannels, description: null } : null) })
    : new W.WebmWriter({ video: { codecId, width: w, height: h }, audio: aOut || (acfg ? { sampleRate: 48000, channels: acfg.numberOfChannels, description: null } : null) });
  const most = Math.min(file.size, LIMITS.fileBytes);
  const enc = new VideoEncoder({
    output: (c, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description) vDesc = new Uint8Array(meta.decoderConfig.description);
      const d = new Uint8Array(c.byteLength); c.copyTo(d);
      try { writer.video(d, c.timestamp, c.duration || Math.round(1e6 / fps), c.type === 'key'); } catch (e) { err = err || e; }
      if (writer.size > most) err = err || new VideoError('not-smaller', 'The review copy would not be smaller than the original.');
    },
    error: e => { err = err || new VideoError('codec', e && e.message); },
  });
  enc.configure(encCfg);
  const dec = new VideoDecoder({
    output: frame => {
      pending--;
      try {
        if (err) return;
        g.setTransform(1, 0, 0, 1, 0, 0);
        if (V.rotation === 90) g.setTransform(0, 1, -1, 0, w, 0); else if (V.rotation === 180) g.setTransform(-1, 0, 0, -1, w, h); else if (V.rotation === 270) g.setTransform(0, -1, 1, 0, 0, h);
        g.drawImage(frame, 0, 0, turned ? h : w, turned ? w : h);
        const ts = frame.timestamp, vf = new VideoFrame(canvas, { timestamp: ts, duration: frame.duration || undefined });
        const key = ts - keyAt >= KEY_EVERY; if (key) keyAt = ts;
        enc.encode(vf, { keyFrame: key }); vf.close(); made++;
        lastTs = ts;
      } catch (e) { err = err || new VideoError('codec', e && e.message); } finally { frame.close(); }
    },
    error: e => { err = err || new VideoError('codec', e && e.message); },
  });
  dec.configure(dcfg);
  if (acfg) {
    aenc = new AudioEncoder({ output: (c, meta) => { if (meta && meta.decoderConfig && meta.decoderConfig.description) aDesc = new Uint8Array(meta.decoderConfig.description); const d = new Uint8Array(c.byteLength); c.copyTo(d); try { writer.audio(d, c.timestamp, c.duration || 20000); } catch (e) { err = err || e; } }, error: e => { err = err || new VideoError('codec', e && e.message); } });
    const { dc, ...ac } = acfg; aenc.configure(ac);
    adec = new AudioDecoder({ output: a => { try { if (!err) aenc.encode(a); } catch (e) { err = err || new VideoError('codec', e && e.message); } finally { a.close(); } }, error: e => { err = err || new VideoError('codec', e && e.message); } });
    adec.configure(dc);
  }
  const shut = () => { for (const c of [dec, enc, adec, aenc]) { try { if (c && c.state !== 'closed') c.close(); } catch { /* closed */ } } };
  try {
    let started = false, n = 0;
    for await (const s of src.samples()) {
      stopIf();
      if (s.track === 'video') {
        if (!started && !s.key) continue;                                    // a decoder starts at a key frame
        started = true; pending++;
        dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: s.ts, duration: s.dur || undefined, data: s.data }));
        // short queues: the page stays responsive, and only a few frames are ever held
        while ((dec.decodeQueueSize > 4 || enc.encodeQueueSize > 4 || pending > 6) && !err) await new Promise(r => setTimeout(r, 2));
        if (++n % 15 === 0) { await tick(); if (onProgress) onProgress(Math.min(0.99, lastTs / 1e6 / secs)); }
      } else if (aOut) { if (s.ts >= 0) writer.audio(s.data, s.ts, s.dur || 20000); }
      else if (adec) { adec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.max(0, s.ts), duration: s.dur || undefined, data: s.data })); while (adec.decodeQueueSize > 8 && !err) await tick(); }
    }
    if (!started) fail('container', 'No key frame to start from.');
    await dec.flush(); stopIf(); await enc.flush(); stopIf();
    if (adec) { await adec.flush(); await aenc.flush(); stopIf(); }
  } finally { shut(); }
  if (mp4) { if (!vDesc) fail('codec', 'The encoder gave no description.'); writer.v.description = vDesc; }
  if (writer.a && !writer.a.description) writer.a.description = aDesc && aDesc.length >= 19 && aDesc[0] === 79 ? aDesc : opusHead(writer.a.channels);
  if (writer.a && writer.a.kind === 'aac' && !aDesc && !aOut) fail('codec', 'The sound encoder gave no description.');
  if (writer.a && writer.a.kind === 'aac' && aDesc && !aOut) writer.a.description = aDesc;
  const blob = writer.finish();
  if (blob.size >= file.size) fail('not-smaller', 'The review copy would not be smaller than the original.');
  await checkCopy(W, blob, { w, h, made, secs: src.duration });
  if (onProgress) onProgress(1);
  const name = String(file.name || 'video').replace(/\.[A-Za-z0-9]{2,5}$/, '') + (mp4 ? '.mp4' : '.webm');
  return { blob: new File([blob], name, { type: mp4 ? 'video/mp4' : 'video/webm' }), name, type: mp4 ? 'video/mp4' : 'video/webm', w, h, secs: Math.round(secs * 10) / 10, sound };
}
// The finished copy, read back as any player would: its picture at the size made, every frame encoded in it, and as
// long as the clip (within half a second, or 5 %). A copy that is not is never sent ('codec': the original goes).
async function checkCopy(W, blob, { w, h, made, secs }) {
  let back = null, n = 0; try { back = await W.read(blob); } catch { /* checked below */ }
  const v = back && back.video;
  if (v) { if (v.n >= 0) n = v.n; else { try { for await (const s of back.samples()) if (s.track === 'video') n++; } catch { n = -1; } } }
  if (!v || v.width !== w || v.height !== h || !made || n !== made || (secs > 0 && !(Math.abs(back.duration - secs) <= Math.max(0.5, secs * 0.05))))
    fail('codec', 'The review copy did not read back as it should.');
}
function opusHead(ch, pre = 312) { const h = new Uint8Array(19); h.set([79, 112, 117, 115, 72, 101, 97, 100, 1, ch]); const v = new DataView(h.buffer); v.setUint16(10, pre, true); v.setUint32(12, 48000, true); return h; }
// The person is told in these words why a video went as filmed, or without its sound (§15.20).
export const WHY = Object.freeze({
  unsupported: 'This device cannot make review copies.',
  container: 'Vdex cannot read this kind of video on this device, so no review copy could be made.',
  codec: 'This device cannot decode or encode this video, so no review copy could be made.',
  'too-long': 'It is too long for a review copy within a team file of 200 MB.',
  'not-smaller': 'A review copy would not have been smaller.',
  dropped: 'its sound could not be read on this device, so the review copy has none.',
});
// reviewName(name, copy) → the copy's name, which says what it is: 'A001_C002 (review copy, 1080p).mp4'.
export function reviewName(name, c) {
  const base = String(name || 'video').replace(/\.[A-Za-z0-9]{2,5}$/, ''), ext = c.type === 'video/webm' ? '.webm' : '.mp4', tag = ' (review copy, ' + Math.min(c.w, c.h) + 'p)';
  return base.slice(0, Math.max(1, LIMITS.fileName - tag.length - ext.length)) + tag + ext;
}
