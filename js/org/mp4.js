// Vdex for Organisations: a small MP4 / QuickTime reader and writer for review copies of videos (Make smaller,
// docs/organisations-design.md §15.20; idea 26b, track B5c). Loaded only when a review copy is made.
//
// read(file) finds the movie's tracks (H.264, HEVC, VP9, AV1 video; AAC or Opus sound) and gives their samples in
// the file's order, a few MiB at a time: the file is never read whole (a camera's clip can be many GB). A fragmented
// file (moof) is not read. Mp4Writer writes one video track (H.264) and at most one sound track (AAC copied, or
// Opus), the samples first and the index (moov) at the end; it keeps what it has written as Blobs of a few MiB, so a
// browser can keep them off the page's memory.
const MiB = 1048576;
const ascii = (u, at, n) => String.fromCharCode(...u.subarray(at, at + n));
const hex2 = v => v.toString(16).padStart(2, '0');
class Bad extends Error { constructor(m) { super(m); this.name = 'VideoError'; this.code = 'container'; } }
const no = m => { throw new Bad(m); };

/* -------------------------------------------------- reading -------------------------------------------------- */
const dv = u => new DataView(u.buffer, u.byteOffset, u.byteLength);
// The boxes in u from `at` to `end`: [{ type, at (where its body starts), end }].
function boxes(u, at = 0, end = u.length) {
  const out = [], v = dv(u);
  while (at + 8 <= end) {
    let size = v.getUint32(at), head = 8; const type = ascii(u, at + 4, 4);
    if (size === 1) { if (at + 16 > end) break; size = Number(v.getBigUint64(at + 8)); head = 16; } else if (size === 0) size = end - at;
    if (size < head || at + size > end) no('a box runs past its parent: ' + type);
    out.push({ type, at: at + head, end: at + size }); at += size;
  }
  return out;
}
const child = (u, b, type) => (b ? boxes(u, b.at, b.end).find(x => x.type === type) : null);
const path = (u, b, ...types) => { for (const t of types) { b = child(u, b, t); if (!b) return null; } return b; };
// The top-level boxes of the file, read by their headers only.
async function topBoxes(file) {
  const out = []; let at = 0;
  while (at + 8 <= file.size && out.length < 10000) {
    const h = new Uint8Array(await file.slice(at, at + 16).arrayBuffer()), v = dv(h);
    let size = v.getUint32(0), head = 8; const type = ascii(h, 4, 4);
    if (size === 1) { size = Number(v.getBigUint64(8)); head = 16; } else if (size === 0) size = file.size - at;
    if (size < head) no('bad box');
    out.push({ type, at: at + head, end: Math.min(file.size, at + size) }); at += size;
  }
  return out;
}
// The codec string WebCodecs knows a sample entry by, and its description.
function codecOf(u, e) {
  const t = e.type, vis = e.at + 78, kids = () => boxes(u, vis, e.end);
  if (t === 'avc1' || t === 'avc3') { const c = kids().find(x => x.type === 'avcC'); if (!c) no('no avcC'); return { codec: 'avc1.' + hex2(u[c.at + 1]) + hex2(u[c.at + 2]) + hex2(u[c.at + 3]), description: u.slice(c.at, c.end) }; }
  if (t === 'hvc1' || t === 'hev1') {
    const c = kids().find(x => x.type === 'hvcC'); if (!c) no('no hvcC'); const p = c.at, b1 = u[p + 1];
    let flags = dv(u).getUint32(p + 2), rev = 0; for (let i = 0; i < 32; i++) { rev = (rev << 1) | (flags & 1); flags >>>= 1; }
    const cons = Array.from(u.subarray(p + 6, p + 12)); while (cons.length && !cons[cons.length - 1]) cons.pop();
    return { codec: t + '.' + ['', 'A', 'B', 'C'][b1 >> 6] + (b1 & 31) + '.' + (rev >>> 0).toString(16) + '.' + ((b1 & 32) ? 'H' : 'L') + u[p + 12] + (cons.length ? '.' + cons.map(x => x.toString(16)).join('.') : ''), description: u.slice(c.at, c.end) };
  }
  if (t === 'vp09') { const c = kids().find(x => x.type === 'vpcC'); if (!c) no('no vpcC'); const p = c.at + 4; return { codec: 'vp09.' + String(u[p]).padStart(2, '0') + '.' + String(u[p + 1]).padStart(2, '0') + '.' + String(u[p + 2] >> 4).padStart(2, '0') }; }
  if (t === 'av01') { const c = kids().find(x => x.type === 'av1C'); if (!c) no('no av1C'); const p = c.at, prof = u[p + 1] >> 5, lvl = u[p + 1] & 31, tier = u[p + 2] >> 7, hi = (u[p + 2] >> 6) & 1, twelve = (u[p + 2] >> 5) & 1; return { codec: 'av01.' + prof + '.' + String(lvl).padStart(2, '0') + (tier ? 'H' : 'M') + '.' + (hi ? (twelve ? '12' : '10') : '08'), description: u.slice(c.at, c.end) }; }
  return null;
}
// An audio sample entry: its codec, description, rate and channels (QuickTime's versions 1 and 2 too).
function audioOf(u, e) {
  const v = dv(u), ver = v.getUint16(e.at + 8), channels = v.getUint16(e.at + 16), rate = v.getUint32(e.at + 24) >>> 16;
  const kidsAt = e.at + 28 + (ver === 1 ? 16 : ver === 2 ? 36 : 0), kids = boxes(u, kidsAt, e.end);
  if (e.type === 'mp4a') {
    let es = kids.find(x => x.type === 'esds'); if (!es) { const w = kids.find(x => x.type === 'wave'); es = w ? child(u, w, 'esds') : null; }
    if (!es) return null;
    const asc = ascOf(u.subarray(es.at + 4, es.end)); if (!asc) return null;
    const ot = asc[0] >> 3;
    return { codec: 'mp4a.40.' + ot, description: asc, sampleRate: rate || 48000, channels: channels || 2, copy: 'aac' };
  }
  if (e.type === 'Opus') {
    const d = kids.find(x => x.type === 'dOps'); if (!d) return null; const p = d.at;
    const head = new Uint8Array(19); head.set([79, 112, 117, 115, 72, 101, 97, 100, 1, u[p + 1]]); const hv = dv(head);
    hv.setUint16(10, v.getUint16(p + 2), true); hv.setUint32(12, v.getUint32(p + 4), true); hv.setInt16(16, v.getInt16(p + 8), true); head[18] = 0;
    return { codec: 'opus', description: head, sampleRate: 48000, channels: u[p + 1], copy: 'opus' };
  }
  return null;
}
// The AudioSpecificConfig inside an esds descriptor.
function ascOf(d) {
  let p = 0;
  const tag = want => { if (d[p++] !== want) return -1; let n = 0; for (let k = 0; k < 4; k++) { const b = d[p++]; n = (n << 7) | (b & 127); if (!(b & 128)) break; } return n; };
  if (tag(3) < 0) return null; const flags = d[p + 2]; p += 3; if (flags & 128) p += 2; if (flags & 64) p += 1 + d[p]; if (flags & 32) p += 2;
  if (tag(4) < 0) return null; p += 13;
  const n = tag(5); if (n <= 0 || p + n > d.length) return null;
  return d.slice(p, p + n);
}
// The rotation a track's matrix gives: 0, 90, 180 or 270 degrees clockwise.
function rotationOf(u, tkhd) {
  const v = dv(u), ver = u[tkhd.at], m = tkhd.at + (ver === 1 ? 52 : 40), a = v.getInt32(m), b = v.getInt32(m + 4);
  if (a === 0 && b > 0) return 90; if (a < 0 && b === 0) return 180; if (a === 0 && b < 0) return 270; return 0;
}
// The sample table of a track: where each sample is, its size, its time, whether it is a key frame.
function table(u, stbl, timescale) {
  const v = dv(u), get = t => child(u, stbl, t);
  const stsz = get('stsz'), stz2 = get('stz2'), stco = get('stco'), co64 = get('co64'), stsc = get('stsc'), stts = get('stts');
  if ((!stsz && !stz2) || (!stco && !co64) || !stsc || !stts) no('a sample table is missing');
  let n, sizes;
  if (stsz) { const one = v.getUint32(stsz.at + 4); n = v.getUint32(stsz.at + 8); sizes = new Uint32Array(n); for (let i = 0; i < n; i++) sizes[i] = one || v.getUint32(stsz.at + 12 + i * 4); }
  else { const bits = u[stz2.at + 7]; n = v.getUint32(stz2.at + 8); sizes = new Uint32Array(n); for (let i = 0; i < n; i++) sizes[i] = bits === 16 ? v.getUint16(stz2.at + 12 + i * 2) : bits === 8 ? u[stz2.at + 12 + i] : (u[stz2.at + 12 + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15; }
  if (n > 5e6) no('too many samples');
  const chunks = co64 ? v.getUint32(co64.at + 4) : v.getUint32(stco.at + 4), cOff = new Float64Array(chunks);
  for (let i = 0; i < chunks; i++) cOff[i] = co64 ? Number(v.getBigUint64(co64.at + 8 + i * 8)) : v.getUint32(stco.at + 8 + i * 4);
  const offs = new Float64Array(n), sc = v.getUint32(stsc.at + 4); let s = 0;
  for (let e = 0; e < sc; e++) {
    const first = v.getUint32(stsc.at + 8 + e * 12) - 1, per = v.getUint32(stsc.at + 12 + e * 12), next = e + 1 < sc ? v.getUint32(stsc.at + 8 + (e + 1) * 12) - 1 : chunks;
    for (let c = first; c < next && s < n; c++) { let o = cOff[c]; for (let k = 0; k < per && s < n; k++) { offs[s] = o; o += sizes[s++]; } }
  }
  if (s !== n) no('the chunks do not hold every sample');
  const dts = new Float64Array(n + 1); let t = 0; s = 0;
  for (let e = 0, m = v.getUint32(stts.at + 4); e < m; e++) { const cnt = v.getUint32(stts.at + 8 + e * 8), d = v.getUint32(stts.at + 12 + e * 8); for (let k = 0; k < cnt && s < n; k++) { dts[s++] = t; t += d; } }
  while (s <= n) dts[s++] = t;
  const cts = new Float64Array(n), ctts = get('ctts');
  if (ctts) { const ver = u[ctts.at]; s = 0; for (let e = 0, m = v.getUint32(ctts.at + 4); e < m; e++) { const cnt = v.getUint32(ctts.at + 8 + e * 8), off = ver ? v.getInt32(ctts.at + 12 + e * 8) : v.getUint32(ctts.at + 12 + e * 8); for (let k = 0; k < cnt && s < n; k++) cts[s++] = off; } }
  const key = new Uint8Array(n), stss = get('stss');
  if (stss) for (let e = 0, m = v.getUint32(stss.at + 4); e < m; e++) { const i = v.getUint32(stss.at + 8 + e * 4) - 1; if (i >= 0 && i < n) key[i] = 1; } else key.fill(1);
  let first = Infinity; for (let i = 0; i < n; i++) first = Math.min(first, dts[i] + cts[i]);
  return { n, offs, sizes, dts, cts, key, timescale, first: n ? first : 0 };
}
// read(file) → { video, audio, duration (seconds), samples() } or a VideoError. video: { codec, description, width,
// height, rotation, n }; audio: { codec, description, sampleRate, channels, copy } or null (or { none: why }).
export async function read(file) {
  const top = await topBoxes(file);
  if (top.some(b => b.type === 'moof')) no('a fragmented movie');
  const mb = top.find(b => b.type === 'moov'); if (!mb) no('no moov');
  if (mb.end - mb.at > 64 * MiB) no('the index is too large');
  const u = new Uint8Array(await file.slice(mb.at, mb.end).arrayBuffer()), moov = { at: 0, end: u.length };
  let video = null, audio = null, vt = null, at = null;
  for (const trak of boxes(u).filter(b => b.type === 'trak')) {
    const mdia = child(u, trak, 'mdia'), hdlr = child(u, mdia, 'hdlr'), mdhd = child(u, mdia, 'mdhd'), stbl = path(u, mdia, 'minf', 'stbl'), tkhd = child(u, trak, 'tkhd');
    if (!hdlr || !mdhd || !stbl || !tkhd) continue;
    const kind = ascii(u, hdlr.at + 8, 4), stsd = child(u, stbl, 'stsd'); if (!stsd) continue;
    const entry = boxes(u, stsd.at + 8, stsd.end)[0]; if (!entry) continue;
    const ts = u[mdhd.at] === 1 ? dv(u).getUint32(mdhd.at + 20) : dv(u).getUint32(mdhd.at + 12);
    if (kind === 'vide' && !video) {
      const c = codecOf(u, entry); if (!c) { video = { none: entry.type }; continue; }
      vt = table(u, stbl, ts);
      video = { ...c, width: dv(u).getUint16(entry.at + 24), height: dv(u).getUint16(entry.at + 26), rotation: rotationOf(u, tkhd), n: vt.n };
    } else if (kind === 'soun' && !audio) {
      const a = audioOf(u, entry); if (!a) { audio = { none: entry.type }; continue; }
      at = table(u, stbl, ts); audio = { ...a, n: at.n };
    }
  }
  if (!video || video.none || !vt || !vt.n) no(video && video.none ? 'video in ' + video.none : 'no video');
  if (audio && audio.none) { audio = { none: audio.none }; at = null; }
  const duration = (vt.dts[vt.n] - vt.first) / vt.timescale;
  return { video, audio, duration, samples: () => samples(file, vt, at) };
}
// The samples of both tracks in the order they lie in the file, read a window of at most 8 MiB at a time:
// { track: 'video' | 'audio', data, ts, dur (µs, from the first frame shown), key }.
async function* samples(file, vt, at) {
  const list = [];
  const add = (t, name) => { if (t) for (let i = 0; i < t.n; i++) list.push([t.offs[i], name, i]); };
  add(vt, 'video'); add(at, 'audio');
  list.sort((a, b) => a[0] - b[0] || (a[1] === 'video' ? -1 : 1));
  const zero = vt.first / vt.timescale;
  let win = null, wAt = 0;
  for (const [off, name, i] of list) {
    const t = name === 'video' ? vt : at, size = t.sizes[i];
    if (off + size > file.size) no('a sample runs past the end of the file');
    if (!win || off < wAt || off + size > wAt + win.length) { wAt = off; win = new Uint8Array(await file.slice(off, Math.min(file.size, off + Math.max(size, 8 * MiB))).arrayBuffer()); }
    const ts = Math.round(((t.dts[i] + t.cts[i]) / t.timescale - (name === 'video' ? zero : t.first / t.timescale)) * 1e6);
    yield { track: name, data: win.subarray(off - wAt, off - wAt + size), ts, dur: Math.round((t.dts[i + 1] - t.dts[i]) / t.timescale * 1e6), key: !!t.key[i] };
  }
}

/* -------------------------------------------------- writing -------------------------------------------------- */
const u32 = n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255], u16 = n => [n >> 8 & 255, n & 255];
const str = s => [...s].map(c => c.charCodeAt(0));
const box = (type, ...parts) => { const body = parts.flat(Infinity); return [...u32(body.length + 8), ...str(type), ...body]; };
const full = (type, ver, flags, ...parts) => box(type, ver, flags >> 16 & 255, flags >> 8 & 255, flags & 255, ...parts);
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].flatMap(u32);
// A track turned as a phone writes it (rotation: degrees clockwise; review copies are written upright, so only tests use it).
const TURN = { 90: [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000].flatMap(u32), 180: [-0x10000, 0, 0, 0, -0x10000, 0, 0, 0, 0x40000000].flatMap(u32), 270: [0, -0x10000, 0, 0x10000, 0, 0, 0, 0, 0x40000000].flatMap(u32) };
const desc = (tag, body) => { const n = body.length; return [tag, 0x80 | (n >> 21 & 127), 0x80 | (n >> 14 & 127), 0x80 | (n >> 7 & 127), n & 127, ...body]; };
// One track's samples, in the order they were written: sizes, where each lies, times, key frames.
class Track {
  constructor(kind, timescale) { this.kind = kind; this.timescale = timescale; this.sizes = []; this.offs = []; this.ts = []; this.keys = []; this.last = 0; }
}
export class Mp4Writer {
  // video: { width, height, description (avcC), codec }; audio: { kind: 'aac' | 'opus', sampleRate, channels,
  // description (an AudioSpecificConfig for AAC, an OpusHead for Opus) } or null.
  constructor({ video, audio = null, rotation = 0 }) {
    this.turn = rotation; this.v = video; this.a = audio; this.vt = new Track('vide', 90000); this.at = audio ? new Track('soun', audio.sampleRate) : null;
    this.ftyp = Uint8Array.from(box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41')));
    this.pos = this.ftyp.length + 16;                                   // the samples begin after the ftyp and a 64-bit mdat header
    this.parts = []; this.held = []; this.heldN = 0;
  }
  put(t, data, ts, dur, key) {
    if (t.sizes.length && ts < t.ts[t.ts.length - 1]) no('samples out of order');
    t.sizes.push(data.length); t.offs.push(this.pos); t.ts.push(ts); t.keys.push(!!key); t.last = dur > 1 || t.ts.length < 2 ? dur : t.ts[t.ts.length - 1] - t.ts[t.ts.length - 2];   // (a last frame of no known length lasts as long as the one before)
    this.pos += data.length; this.held.push(data.slice()); this.heldN += data.length;
    if (this.heldN >= 4 * MiB) this.flush();
  }
  flush() { if (this.held.length) { this.parts.push(new Blob(this.held)); this.held = []; this.heldN = 0; } }
  // data: the bytes of an encoded chunk; ts, dur: microseconds.
  video(data, ts, dur, key) { this.put(this.vt, data, Math.round(ts * 9 / 100), Math.max(1, Math.round(dur * 9 / 100)), key); }
  audio(data, ts, dur) { if (this.at) this.put(this.at, data, Math.round(ts * this.at.timescale / 1e6), Math.max(1, Math.round(dur * this.at.timescale / 1e6)), true); }
  get size() { return this.pos; }
  // finish() → the movie as a Blob (video/mp4).
  finish() {
    this.flush();
    const tracks = [this.vt, this.at].filter(Boolean), dur = t => (t.ts.length ? t.ts[t.ts.length - 1] - t.ts[0] + t.last : 0);
    const mvDur = Math.max(...tracks.map(t => Math.round(dur(t) * 1000 / t.timescale)));
    const trak = (t, id) => {
      const n = t.sizes.length, deltas = [];
      for (let i = 0; i < n; i++) { const d = i + 1 < n ? t.ts[i + 1] - t.ts[i] : t.last; if (deltas.length && deltas[deltas.length - 1][1] === d) deltas[deltas.length - 1][0]++; else deltas.push([1, d]); }
      const vid = t.kind === 'vide', V = this.v, A = this.a;
      const entry = vid
        ? box('avc1', [0, 0, 0, 0, 0, 0], u16(1), Array(16).fill(0), u16(V.width), u16(V.height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), Array(32).fill(0), u16(24), u16(0xFFFF), box('avcC', Array.from(V.description)))
        : A.kind === 'opus'
          ? box('Opus', [0, 0, 0, 0, 0, 0], u16(1), u32(0), u32(0), u16(A.channels), u16(16), u16(0), u16(0), u32(48000 << 16 >>> 0), box('dOps', 0, A.channels, u16(new DataView(A.description.buffer, A.description.byteOffset).getUint16(10, true)), u32(A.sampleRate), u16(0), 0))
          : box('mp4a', [0, 0, 0, 0, 0, 0], u16(1), u32(0), u32(0), u16(A.channels), u16(16), u16(0), u16(0), u32((A.sampleRate << 16) >>> 0), full('esds', 0, 0, desc(3, [...u16(0), 0, ...desc(4, [0x40, 0x15, 0, 0, 0, ...u32(0), ...u32(0), ...desc(5, Array.from(A.description))]), ...desc(6, [2])])));
      const stbl = box('stbl', full('stsd', 0, 0, u32(1), entry), full('stts', 0, 0, u32(deltas.length), deltas.map(([c, d]) => [u32(c), u32(d)])),
        vid ? full('stss', 0, 0, u32(t.keys.filter(Boolean).length), t.keys.map((k, i) => (k ? u32(i + 1) : [])) ) : [],
        full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)), full('stsz', 0, 0, u32(0), u32(n), t.sizes.map(u32)), full('co64', 0, 0, u32(n), t.offs.map(o => [...u32(Math.floor(o / 4294967296)), ...u32(o >>> 0)])));
      return box('trak',
        full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(Math.round(dur(t) * 1000 / t.timescale)), u32(0), u32(0), u16(0), u16(0), u16(vid ? 0 : 0x0100), u16(0), vid && this.turn ? TURN[this.turn] : MATRIX, u32(vid ? V.width << 16 >>> 0 : 0), u32(vid ? V.height << 16 >>> 0 : 0)),
        box('mdia', full('mdhd', 0, 0, u32(0), u32(0), u32(t.timescale), u32(dur(t)), u16(0x55C4), u16(0)),
          full('hdlr', 0, 0, u32(0), str(t.kind), u32(0), u32(0), u32(0), str(vid ? 'Video' : 'Sound'), 0),
          box('minf', vid ? full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)) : full('smhd', 0, 0, u16(0), u16(0)),
            box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl)));
    };
    const moov = Uint8Array.from(box('moov', full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(mvDur), u32(0x00010000), u16(0x0100), u16(0), u32(0), u32(0), MATRIX, Array(24).fill(0), u32(tracks.length + 1)),
      tracks.map((t, i) => trak(t, i + 1))));
    const mdatN = this.pos - this.ftyp.length, head = Uint8Array.from([...u32(1), ...str('mdat'), ...u32(Math.floor(mdatN / 4294967296)), ...u32(mdatN >>> 0)]);
    return new Blob([this.ftyp, head, ...this.parts, moov], { type: 'video/mp4' });
  }
}
