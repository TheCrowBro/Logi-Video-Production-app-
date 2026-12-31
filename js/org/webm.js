// Vdex for Organisations: a small WebM / Matroska reader and writer for review copies of videos (Make smaller,
// docs/organisations-design.md §15.20; idea 26b, track B5c). Loaded only when a review copy is made.
//
// read(file) finds the tracks (VP8, VP9, AV1 or H.264 video; Opus, Vorbis or AAC sound) and gives their frames in
// the file's order, reading a window of a few MiB at a time (never the whole file). A track whose frames are
// compressed or encrypted (ContentEncodings) is not read. WebmWriter writes one video track (VP9, VP8 or AV1) and at
// most one Opus track, in clusters it keeps as Blobs, and at the end the index (Cues, with a SeekHead that points to
// it) so a player can seek.
const MiB = 1048576;
class Bad extends Error { constructor(m) { super(m); this.name = 'VideoError'; this.code = 'container'; } }
const no = m => { throw new Bad(m); };
const ID = { EBML: 0x1A45DFA3, DocType: 0x4282, Segment: 0x18538067, SeekHead: 0x114D9B74, Seek: 0x4DBB, SeekID: 0x53AB, SeekPosition: 0x53AC, Info: 0x1549A966, TimecodeScale: 0x2AD7B1, Duration: 0x4489, MuxingApp: 0x4D80, WritingApp: 0x5741,
  Tracks: 0x1654AE6B, TrackEntry: 0xAE, TrackNumber: 0xD7, TrackUID: 0x73C5, TrackType: 0x83, CodecID: 0x86, CodecPrivate: 0x63A2, CodecDelay: 0x56AA, SeekPreRoll: 0x56BB, DefaultDuration: 0x23E383, Video: 0xE0, PixelWidth: 0xB0, PixelHeight: 0xBA, Audio: 0xE1, SamplingFrequency: 0xB5, Channels: 0x9F, ContentEncodings: 0x6D80,
  Cluster: 0x1F43B675, Timecode: 0xE7, SimpleBlock: 0xA3, BlockGroup: 0xA0, Block: 0xA1, BlockDuration: 0x9B, ReferenceBlock: 0xFB, Cues: 0x1C53BB6B, CuePoint: 0xBB, CueTime: 0xB3, CueTrackPositions: 0xB7, CueTrack: 0xF7, CueClusterPosition: 0xF1 };
const TOP = new Set([ID.Cluster, ID.Cues, ID.SeekHead, ID.Info, ID.Tracks, 0x1254C367, 0x1941A469, 0x1043A770]); // (and Tags, Attachments, Chapters)

/* -------------------------------------------------- reading -------------------------------------------------- */
// Bytes of a file through a window of 4 MiB that moves forward as it is read.
class Src {
  constructor(file) { this.file = file; this.at = 0; this.buf = new Uint8Array(0); }
  async get(at, n) {
    if (at < this.at || at + n > this.at + this.buf.length) { this.at = at; this.buf = new Uint8Array(await this.file.slice(at, Math.min(this.file.size, at + Math.max(n, 4 * MiB))).arrayBuffer()); }
    if (at + n > this.at + this.buf.length) no('the file ends early');
    return this.buf.subarray(at - this.at, at - this.at + n);
  }
}
// The element at `at`: { id, size (-1: unknown), body (where its body starts) }.
async function head(src, at) {
  const b = await src.get(at, Math.min(12, src.file.size - at));
  const len = x => { for (let i = 0; i < 8; i++) if (x & (0x80 >> i)) return i + 1; return 0; };
  const il = len(b[0]); if (!il || il > 4) no('bad element id');
  let id = 0; for (let i = 0; i < il; i++) id = id * 256 + b[i];
  const sl = len(b[il]); if (!sl) no('bad element size');
  let size = b[il] & (0xFF >> sl), all = size === (0xFF >> sl); for (let i = 1; i < sl; i++) { size = size * 256 + b[il + i]; all = all && b[il + i] === 255; }
  return { id, size: all ? -1 : size, body: at + il + sl };
}
const uint = b => { let v = 0; for (const x of b) v = v * 256 + x; return v; };
const float = b => (b.length === 4 ? new DataView(b.buffer, b.byteOffset, 4).getFloat32(0) : b.length === 8 ? new DataView(b.buffer, b.byteOffset, 8).getFloat64(0) : 0);
const text = b => String.fromCharCode(...b).replace(/\0+$/, '');
// The children of a master element held whole in memory.
function kids(b) {
  const out = []; let p = 0;
  while (p < b.length) {
    const il = (b[p] & 0x80) ? 1 : (b[p] & 0x40) ? 2 : (b[p] & 0x20) ? 3 : (b[p] & 0x10) ? 4 : 0; if (!il) no('bad id');
    let id = 0; for (let i = 0; i < il; i++) id = id * 256 + b[p + i];
    const s0 = b[p + il]; let sl = 0; for (let i = 0; i < 8; i++) if (s0 & (0x80 >> i)) { sl = i + 1; break; } if (!sl) no('bad size');
    let size = s0 & (0xFF >> sl); for (let i = 1; i < sl; i++) size = size * 256 + b[p + il + i];
    const at = p + il + sl; if (at + size > b.length) no('an element runs past its parent');
    out.push({ id, data: b.subarray(at, at + size) }); p = at + size;
  }
  return out;
}
const one = (list, id) => (list.find(x => x.id === id) || {}).data;
function trackOf(entry) {
  const k = kids(entry), codecId = text(one(k, ID.CodecID) || new Uint8Array(0)), priv = one(k, ID.CodecPrivate), type = uint(one(k, ID.TrackType) || [0]);
  const t = { number: uint(one(k, ID.TrackNumber) || [0]), type, codecId, encoded: !!one(k, ID.ContentEncodings), defaultDuration: uint(one(k, ID.DefaultDuration) || []) };
  if (type === 1) {
    const v = kids(one(k, ID.Video) || new Uint8Array(0)); t.width = uint(one(v, ID.PixelWidth) || []); t.height = uint(one(v, ID.PixelHeight) || []);
    if (codecId === 'V_VP8') t.codec = 'vp8';
    else if (codecId === 'V_VP9') t.codec = 'vp09.00.10.08';
    else if (codecId === 'V_AV1' && priv && priv.length >= 4) { const prof = priv[1] >> 5, lvl = priv[1] & 31, tier = priv[2] >> 7, hi = (priv[2] >> 6) & 1, tw = (priv[2] >> 5) & 1; t.codec = 'av01.' + prof + '.' + String(lvl).padStart(2, '0') + (tier ? 'H' : 'M') + '.' + (hi ? (tw ? '12' : '10') : '08'); t.description = priv.slice(); }
    else if (codecId === 'V_MPEG4/ISO/AVC' && priv && priv.length > 4) { t.codec = 'avc1.' + [1, 2, 3].map(i => priv[i].toString(16).padStart(2, '0')).join(''); t.description = priv.slice(); }
  } else if (type === 2) {
    const a = kids(one(k, ID.Audio) || new Uint8Array(0)); t.sampleRate = Math.round(float(one(a, ID.SamplingFrequency) || new Uint8Array(0))) || 48000; t.channels = uint(one(a, ID.Channels) || [1]);
    if (codecId === 'A_OPUS') { t.codec = 'opus'; t.description = priv && priv.slice(); t.copy = 'opus'; }
    else if (codecId === 'A_VORBIS' && priv) { t.codec = 'vorbis'; t.description = priv.slice(); }
    else if (codecId === 'A_AAC' && priv) { t.codec = 'mp4a.40.' + (priv[0] >> 3); t.description = priv.slice(); t.copy = 'aac'; }
  }
  return t;
}
// read(file) → { video, audio, duration (seconds), samples() } or a VideoError; as js/org/mp4.js read() gives them.
export async function read(file) {
  const src = new Src(file);
  const e = await head(src, 0); if (e.id !== ID.EBML || e.size < 0) no('not EBML');
  const doc = text((kids(await src.get(e.body, e.size)).find(x => x.id === ID.DocType) || { data: new Uint8Array(0) }).data);
  if (doc !== 'webm' && doc !== 'matroska') no('not WebM');
  const seg = await head(src, e.body + e.size); if (seg.id !== ID.Segment) no('no segment');
  const segEnd = seg.size < 0 ? file.size : Math.min(file.size, seg.body + seg.size);
  let at = seg.body, scale = 1e6, dur = 0, tracks = [], first = -1;
  while (at < segEnd) {
    const x = await head(src, at);
    if (x.id === ID.Cluster) { if (first < 0) first = at; if (tracks.length) break; }
    if (x.size < 0) no('an element of unknown size that is not a cluster');
    if (x.id === ID.Info) { const k = kids(await src.get(x.body, x.size)); scale = uint(one(k, ID.TimecodeScale) || []) || 1e6; dur = float(one(k, ID.Duration) || new Uint8Array(0)); }
    if (x.id === ID.Tracks) { if (x.size > 16 * MiB) no('tracks too large'); tracks = kids(await src.get(x.body, x.size)).filter(y => y.id === ID.TrackEntry).map(y => trackOf(y.data)); }
    at = x.body + x.size;
  }
  if (first < 0) no('no frames');
  const vt = tracks.find(t => t.type === 1), att = tracks.find(t => t.type === 2);
  if (!vt) no('no video'); if (!vt.codec) no('video in ' + vt.codecId); if (vt.encoded) no('the video track is compressed or encrypted');
  const video = { codec: vt.codec, description: vt.description, width: vt.width, height: vt.height, rotation: 0 };
  const audio = !att ? null : !att.codec || att.encoded ? { none: att.codecId } : { codec: att.codec, description: att.description, sampleRate: att.sampleRate, channels: att.channels, copy: att.copy };
  return { video, audio, duration: dur * scale / 1e9, samples: () => frames(file, first, segEnd, scale, vt, audio && !audio.none ? att : null) };
}
// A block's frames: [data, …] (with Xiph, EBML or fixed lacing).
function laced(b, p, flags) {
  const lace = (flags >> 1) & 3; if (!lace) return [b.subarray(p)];
  const n = b[p++] + 1, sizes = [];
  if (lace === 1) for (let i = 0; i < n - 1; i++) { let s = 0, x; do { x = b[p++]; s += x; } while (x === 255); sizes.push(s); }
  else if (lace === 3) {
    const vint = signed => { const s0 = b[p]; let l = 0; for (let i = 0; i < 8; i++) if (s0 & (0x80 >> i)) { l = i + 1; break; } let v = s0 & (0xFF >> l); for (let i = 1; i < l; i++) v = v * 256 + b[p + i]; p += l; return signed ? v - (2 ** (7 * l - 1) - 1) : v; };
    let s = vint(false); sizes.push(s); for (let i = 1; i < n - 1; i++) { s += vint(true); sizes.push(s); }
  }
  if (lace === 2) { const each = (b.length - p) / n; if (!Number.isInteger(each)) no('lacing'); for (let i = 0; i < n - 1; i++) sizes.push(each); }
  const used = sizes.reduce((a, c) => a + c, 0); if (used > b.length - p) no('lacing'); sizes.push(b.length - p - used);
  const out = []; for (const s of sizes) { out.push(b.subarray(p, p + s)); p += s; }
  return out;
}
async function* frames(file, at, end, scale, vt, att) {
  const src = new Src(file), us = t => Math.round(t * scale / 1000);
  let zero = null;
  while (at < end) {
    const c = await head(src, at);
    if (c.id !== ID.Cluster) { if (c.size < 0) break; at = c.body + c.size; continue; }
    const cEnd = c.size < 0 ? end : Math.min(end, c.body + c.size);
    let p = c.body, tc = 0;
    while (p < cEnd) {
      const x = await head(src, p);
      if (c.size < 0 && TOP.has(x.id)) break;                            // a cluster of unknown size ends where the next begins
      if (x.size < 0) no('unknown size inside a cluster');
      if (x.id === ID.Timecode) tc = uint(await src.get(x.body, x.size));
      else if (x.id === ID.SimpleBlock || x.id === ID.BlockGroup) {
        let blk, key, dur = 0;
        if (x.id === ID.SimpleBlock) { blk = (await src.get(x.body, x.size)).slice(); key = !!(blk[3 + vlen(blk[0]) - 1] & 0x80); }
        else { const k = kids((await src.get(x.body, x.size)).slice()); blk = one(k, ID.Block); if (!blk) { p = x.body + x.size; continue; } key = !one(k, ID.ReferenceBlock); dur = uint(one(k, ID.BlockDuration) || []); }
        const tl = vlen(blk[0]); let tn = blk[0] & (0xFF >> tl); for (let i = 1; i < tl; i++) tn = tn * 256 + blk[i];
        const rel = (blk[tl] << 24 >> 16) | blk[tl + 1], flags = blk[tl + 2], t = tc + rel;
        const track = tn === vt.number ? vt : att && tn === att.number ? att : null;
        if (track) {
          if (zero === null) zero = us(t);
          const parts = laced(blk, tl + 3, flags), d = dur ? us(dur) : track.defaultDuration ? Math.round(track.defaultDuration / 1000) : 0;
          for (let i = 0; i < parts.length; i++) yield { track: track === vt ? 'video' : 'audio', data: parts[i], ts: us(t) - zero + i * d, dur: d, key: track === vt ? key : true };
        }
      }
      p = x.body + x.size;
    }
    at = c.size < 0 ? p : cEnd;                                          // (an unknown size: on from where the next began)
  }
}
const vlen = b => { for (let i = 0; i < 8; i++) if (b & (0x80 >> i)) return i + 1; no('bad number'); };

/* -------------------------------------------------- writing -------------------------------------------------- */
const idBytes = id => { const out = []; while (id) { out.unshift(id & 255); id = Math.floor(id / 256); } return out; };
const size8 = n => [0x01, ...[48, 40, 32, 24, 16, 8, 0].map(s => Math.floor(n / 2 ** s) & 255)];
const el = (id, body) => { const b = body instanceof Uint8Array ? Array.from(body) : body.flat(Infinity); return [...idBytes(id), ...size8(b.length), ...b]; };
const uintEl = (id, v) => { const b = []; do { b.unshift(v & 255); v = Math.floor(v / 256); } while (v); return el(id, b); };
const floatEl = (id, v) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return el(id, b); };
const strEl = (id, s) => el(id, [...s].map(c => c.charCodeAt(0)));
export class WebmWriter {
  // video: { codecId: 'V_VP9' | 'V_VP8' | 'V_AV1', width, height, description? }; audio: { sampleRate, channels,
  // description (an OpusHead) } or null.
  constructor({ video, audio = null }) {
    this.v = video; this.a = audio; this.clusters = []; this.cur = null; this.end = 0; this.bytes = 0; this.lastV = -1;
  }
  close() {
    const c = this.cur; if (!c) return;
    const body = new Blob([Uint8Array.from(uintEl(ID.Timecode, c.tc)), ...c.parts]), headb = Uint8Array.from([...idBytes(ID.Cluster), ...size8(body.size)]);
    this.clusters.push({ tc: c.tc, key: c.key, blob: new Blob([headb, body]) }); this.cur = null;
  }
  block(track, data, ts, key) {
    const ms = Math.round(ts / 1000);
    if (track === 1 && (!this.cur || (key && ms - this.cur.tc >= 1000) || ms - this.cur.tc > 30000 || this.cur.n > 4 * MiB)) { this.close(); this.cur = { tc: ms, key: !!key, parts: [], n: 0 }; }
    if (!this.cur) this.cur = { tc: ms, key: false, parts: [], n: 0 };
    const rel = ms - this.cur.tc; if (rel < -32768 || rel > 32767) { this.close(); this.cur = { tc: ms, key: false, parts: [], n: 0 }; }
    const r = ms - this.cur.tc, b = new Uint8Array(4 + data.length); b[0] = 0x80 | track; b[1] = (r >> 8) & 255; b[2] = r & 255; b[3] = key ? 0x80 : 0; b.set(data, 4);
    const out = Uint8Array.from([...idBytes(ID.SimpleBlock), ...size8(b.length)]);
    this.cur.parts.push(out, b); this.cur.n += out.length + b.length; this.bytes += out.length + b.length;
  }
  video(data, ts, dur, key) { if (ts < this.lastV) no('frames out of order'); this.lastV = ts; this.end = Math.max(this.end, ts + dur); this.block(1, data, ts, key); }
  audio(data, ts, dur) { if (this.a) { this.end = Math.max(this.end, ts + dur); this.block(2, data, ts, false); } }
  get size() { return this.bytes; }
  finish() {
    this.close();
    const V = this.v, A = this.a;
    const tracks = el(ID.Tracks, [
      el(ID.TrackEntry, [uintEl(ID.TrackNumber, 1), uintEl(ID.TrackUID, 1), uintEl(ID.TrackType, 1), strEl(ID.CodecID, V.codecId), V.description ? el(ID.CodecPrivate, V.description) : [], el(ID.Video, [uintEl(ID.PixelWidth, V.width), uintEl(ID.PixelHeight, V.height)])]),
      A ? el(ID.TrackEntry, [uintEl(ID.TrackNumber, 2), uintEl(ID.TrackUID, 2), uintEl(ID.TrackType, 2), strEl(ID.CodecID, 'A_OPUS'), el(ID.CodecPrivate, A.description), uintEl(ID.CodecDelay, Math.round(new DataView(A.description.buffer, A.description.byteOffset).getUint16(10, true) / 48000 * 1e9)), uintEl(ID.SeekPreRoll, 80000000), el(ID.Audio, [floatEl(ID.SamplingFrequency, A.sampleRate), uintEl(ID.Channels, A.channels)])]) : []]);
    const info = el(ID.Info, [uintEl(ID.TimecodeScale, 1e6), floatEl(ID.Duration, this.end / 1000), strEl(ID.MuxingApp, 'Vdex'), strEl(ID.WritingApp, 'Vdex')]);
    const seekLen = el(ID.SeekHead, [0, 1, 2].map(() => el(ID.Seek, [el(ID.SeekID, [0, 0, 0, 0]), el(ID.SeekPosition, [0, 0, 0, 0, 0, 0, 0, 0])]))).length;
    const at8 = n => [56, 48, 40, 32, 24, 16, 8, 0].map(s => Math.floor(n / 2 ** s) & 255);
    let pos = seekLen + info.length + tracks.length; const cues = [];
    for (const c of this.clusters) { if (c.key) cues.push(el(ID.CuePoint, [uintEl(ID.CueTime, c.tc), el(ID.CueTrackPositions, [uintEl(ID.CueTrack, 1), el(ID.CueClusterPosition, at8(pos))])])); pos += c.blob.size; }
    const cuesEl = el(ID.Cues, cues);
    const seek = el(ID.SeekHead, [[ID.Info, seekLen], [ID.Tracks, seekLen + info.length], [ID.Cues, pos]].map(([id, p]) => el(ID.Seek, [el(ID.SeekID, idBytes(id)), el(ID.SeekPosition, at8(p))])));
    if (seek.length !== seekLen) no('seek head');
    const body = [Uint8Array.from(seek), Uint8Array.from(info), Uint8Array.from(tracks), ...this.clusters.map(c => c.blob), Uint8Array.from(cuesEl)];
    const segSize = body.reduce((n, b) => n + (b.size !== undefined ? b.size : b.length), 0);
    const ebml = el(ID.EBML, [uintEl(0x4286, 1), uintEl(0x42F7, 1), uintEl(0x42F2, 4), uintEl(0x42F3, 8), strEl(ID.DocType, 'webm'), uintEl(0x4287, 4), uintEl(0x4285, 2)]);
    return new Blob([Uint8Array.from(ebml), Uint8Array.from([...idBytes(ID.Segment), ...size8(segSize)]), ...body], { type: 'video/webm' });
  }
}
