// Vdex for Organisations: Make smaller (docs/organisations-design.md §9.6.1). Before a file is sealed, on the device,
// it is made as small as it can be at the level the team (or the person, for one message) chose, so the server only
// ever holds sealed bytes and fewer of them. Loaded with image.js, when a photo or a file is first sent or opened.
//
// - A photo (image.js prepare() uses what is here): drawn again within the level's edge, then each format the browser
//   can write is tried at qualities found by halving, and the lowest quality whose picture still scores at least the
//   level's floor against the original wins (score(): SSIM of brightness, on tiles spread over the picture). The file
//   itself, with only what is not the picture taken out of it (strip()), is a candidate too: so a photo is never
//   bigger than it was, and never carries where it was taken.
// - Any other file: packed without loss (deflate) where that saves room, unless its kind is packed already (a zip, a
//   video, a PDF …). It comes back byte for byte: unpacked as it is fetched, and checked against the hash of the
//   original (treeHash()) that its message carries.
// - Original: the file goes untouched.
import { LIMITS } from './proto.js';

// The levels: a photo's longest edge, and the score its picture must keep (1 is the same picture).
export const LEVEL = Object.freeze({ standard: { edge: LIMITS.photoEdge, floor: 0.97 }, high: { edge: 4096, floor: 0.985 } });
const WEBP_GAIN = 0.9;           // WebP is chosen over JPEG only when it is a tenth smaller (JPEG opens everywhere)

/* ------------------------------------------------ the score ------------------------------------------------ */
// SSIM of two brightness planes of w × h, in windows of 8 × 8 stepped by 4 (so a window straddles JPEG's blocks).
export function ssim(a, b, w, h) {
  const C1 = 6.5025, C2 = 58.5225; let sum = 0, n = 0;
  for (let y = 0; y + 8 <= h; y += 4) {
    for (let x = 0; x + 8 <= w; x += 4) {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      for (let yy = y; yy < y + 8; yy++) for (let k = yy * w + x, e = k + 8; k < e; k++) { const p = a[k], q = b[k]; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q; }
      const ma = sa / 64, mb = sb / 64, va = saa / 64 - ma * ma, vb = sbb / 64 - mb * mb, cv = sab / 64 - ma * mb;
      sum += ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2)); n++;
    }
  }
  return n ? sum / n : 1;
}
// Brightness of a tile of w × h, averaged over 2 × 2 pixels: a photo is seen smaller than its pixels (a phone's screen,
// a page), and grain the eye does not see must not count as loss. → a plane of (w >> 1) × (h >> 1).
const luma = (d, w, h) => {
  const hw = w >> 1, hh = h >> 1, y = new Float32Array(hw * hh), L = i => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  for (let r = 0; r < hh; r++) for (let c = 0; c < hw; c++) { const i = ((2 * r) * w + 2 * c) * 4, j = i + w * 4; y[r * hw + c] = (L(i) + L(i + 4) + L(j) + L(j + 4)) / 4; }
  return y;
};
// Up to 6 × 6 tiles of 128 pixels, spread evenly over the picture: what is compared (never the whole of a large photo).
function tiles(w, h) {
  const tw = Math.min(128, w), th = Math.min(128, h), nx = Math.min(6, Math.ceil(w / tw)), ny = Math.min(6, Math.ceil(h / th)), out = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push([nx > 1 ? Math.round(i * (w - tw) / (nx - 1)) : 0, ny > 1 ? Math.round(j * (h - th) / (ny - 1)) : 0, tw, th]);
  return out;
}
const planes = (g, ts) => ts.map(([x, y, w, h]) => luma(g.getImageData(x, y, w, h).data, w, h));
// reference(canvas) → what score() compares a candidate with: the tiles of the picture as it should look.
export function reference(c) { const ts = tiles(c.width, c.height); return { w: c.width, h: c.height, ts, ys: planes(c.getContext('2d', { willReadFrequently: true }), ts) }; }
// score(blob, ref) → { mean, min } over the tiles, or null where the browser cannot read the candidate back.
export async function score(blob, ref) {
  let bmp; try { bmp = await createImageBitmap(blob); } catch { return null; }
  try {
    const c = document.createElement('canvas'); c.width = ref.w; c.height = ref.h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, ref.w, ref.h);
    const s = planes(g, ref.ts).map((y, i) => ssim(ref.ys[i], y, ref.ts[i][2] >> 1, ref.ts[i][3] >> 1));
    return { mean: s.reduce((a, b) => a + b, 0) / s.length, min: Math.min(...s) };
  } finally { if (bmp.close) bmp.close(); }
}
export const passes = (s, floor) => !!s && s.mean >= floor && s.min >= floor - 0.04;
const encode = (c, type, q) => new Promise(res => c.toBlob(b => res(b && b.type === type ? b : null), type, q)); // (a browser that cannot write a type writes PNG instead: not taken)
// search(canvas, ref, type, floor) → the smallest blob of `type` that passes, with its quality and score; null when
// even 0.95 does not pass, or the browser cannot write the type.
export async function search(c, ref, type, floor) {
  const at = async q => { const b = await encode(c, type, q); if (!b) return null; const s = await score(b, ref); return { blob: b, q, s }; };
  let best = await at(0.95), lo = 0.3;
  if (!best || !passes(best.s, floor)) return null;
  for (let i = 0; i < 4; i++) { const mid = Math.round((lo + best.q) * 50) / 100, m = await at(mid); if (!m) break; if (passes(m.s, floor)) best = m; else lo = mid; }
  return best;
}
// within(canvas, ref, types, bytes) → of `types`, the blob no bigger than `bytes` that keeps the most of the picture: for
// each type the highest quality that fits (found by halving between 0.3 and 0.95), with its score; null where none fits.
// For a photo whose file could not be stripped and whose passing picture is bigger than it (§9.6.1: never bigger).
export async function within(c, ref, types, bytes) {
  let best = null;
  for (const type of types) {
    const at = async q => { const b = await encode(c, type, q); return !b ? null : b.size <= bytes ? b : false; };
    const first = await at(0.3); if (!first) continue;
    let fit = { blob: first, q: 0.3 }, lo = 0.3, hi = 0.95;
    for (let i = 0; i < 5; i++) { const mid = Math.round((lo + hi) * 50) / 100; if (mid <= lo) break; const b = await at(mid); if (b === null) break; if (b) { fit = { blob: b, q: mid }; lo = mid; } else hi = mid; }
    fit.s = await score(fit.blob, ref);
    if (!best || (fit.s ? fit.s.mean : 0) > (best.s ? best.s.mean : 0)) best = fit;
  }
  return best;
}
// The better of a JPEG and a WebP (WebP only when clearly smaller).
export const better = (jpg, webp) => (!webp ? jpg : !jpg ? webp : webp.blob.size <= jpg.blob.size * WEBP_GAIN ? webp : jpg);

/* ------------------------------------------- what is not the picture ------------------------------------------- */
const cat = parts => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const ascii = (u, at, n) => String.fromCharCode(...u.subarray(at, at + n));
// kindOf(bytes) → 'jpeg' | 'png' | 'webp' | 'gif' | '' by the file's first bytes (its name and type are the sender's word).
export function kindOf(u) {
  if (u[0] === 0xFF && u[1] === 0xD8 && u[2] === 0xFF) return 'jpeg';
  if (u[0] === 0x89 && ascii(u, 1, 3) === 'PNG') return 'png';
  if (ascii(u, 0, 4) === 'RIFF' && ascii(u, 8, 4) === 'WEBP') return 'webp';
  if (ascii(u, 0, 4) === 'GIF8') return 'gif';
  return '';
}
// The orientation an Exif block (from its TIFF header on) gives, 1 where it gives none.
function orientationOf(t) {
  if (t.length < 8) return 1;
  const le = t[0] === 0x49, u16 = o => (le ? t[o] | t[o + 1] << 8 : t[o] << 8 | t[o + 1]), u32 = o => (le ? (t[o] | t[o + 1] << 8 | t[o + 2] << 16 | t[o + 3] << 24) >>> 0 : (t[o] << 24 | t[o + 1] << 16 | t[o + 2] << 8 | t[o + 3]) >>> 0);
  const ifd = u32(4); if (ifd + 2 > t.length) return 1;
  for (let k = 0, n = u16(ifd); k < n; k++) { const e = ifd + 2 + k * 12; if (e + 12 > t.length) break; if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 1; } }
  return 1;
}
// An Exif block that says the orientation and nothing else (the one fact a stripped photo needs to be shown upright).
const exifOnly = v => { const body = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, v, 0, 0, 0, 0, 0, 0]; return Uint8Array.from([0xFF, 0xE1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]); };
function stripJpeg(u) {
  const out = [u.subarray(0, 2)]; let i = 2, turn = 1, scan = false;
  while (i + 4 <= u.length) {
    if (u[i] !== 0xFF) return null;
    const m = u[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m === 0xDA) { out.push(u.subarray(i)); scan = true; break; }                 // the picture itself, to the end, as it is
    const end = i + 2 + (u[i + 2] << 8 | u[i + 3]); if (end > u.length || end < i + 4) return null;
    const seg = u.subarray(i, end);
    if (m === 0xE1 && ascii(seg, 4, 6) === 'Exif\0\0') turn = orientationOf(seg.subarray(10));
    // kept: JFIF (APP0), Adobe's colour note (APP14), a colour profile (APP2 ICC_PROFILE) and everything that is not an
    // APPn block or a comment; gone: Exif and XMP (APP1: where, when, which camera), the rest of APPn, comments
    if (!((m >= 0xE0 && m <= 0xEF) || m === 0xFE) || m === 0xE0 || m === 0xEE || (m === 0xE2 && ascii(seg, 4, 12) === 'ICC_PROFILE\0')) out.push(seg);
    i = end;
  }
  if (!scan) return null;
  if (turn !== 1) out.splice(out.length > 1 && out[1][1] === 0xE0 ? 2 : 1, 0, exifOnly(turn));
  return cat(out);
}
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'acTL', 'fcTL', 'fdAT']);
function stripPng(u) {
  const out = [u.subarray(0, 8)]; let i = 8, end = false;
  while (i + 12 <= u.length) {
    const len = (u[i] << 24 | u[i + 1] << 16 | u[i + 2] << 8 | u[i + 3]) >>> 0, type = ascii(u, i + 4, 4), next = i + 12 + len;
    if (next > u.length) return null;
    if (type === 'eXIf') { const d = u.subarray(i + 8, i + 8 + len), t = ascii(d, 0, 6) === 'Exif\0\0' ? d.subarray(6) : d; if (orientationOf(t) !== 1) return null; i = next; continue; }   // turned: drawn again instead
    if (PNG_KEEP.has(type)) out.push(u.subarray(i, next));
    i = next; if (type === 'IEND') { end = true; break; }
  }
  return end ? cat(out) : null;
}
function stripWebp(u) {
  const out = [u.subarray(0, 12)]; let i = 12, vp8x = -1, n = 12;
  while (i + 8 <= u.length) {
    const type = ascii(u, i, 4), len = (u[i + 4] | u[i + 5] << 8 | u[i + 6] << 16 | u[i + 7] << 24) >>> 0, next = i + 8 + len + (len & 1);
    if (i + 8 + len > u.length) return null;
    if (type === 'EXIF') { const d = u.subarray(i + 8, i + 8 + len), t = ascii(d, 0, 6) === 'Exif\0\0' ? d.subarray(6) : d; if (orientationOf(t) !== 1) return null; }
    else if (type !== 'XMP ') { if (type === 'VP8X') vp8x = n; const c = u.slice(i, Math.min(next, u.length)); out.push(c); n += c.length; }
    i = next;
  }
  const all = cat(out);
  if (vp8x >= 0) all[vp8x + 8] &= ~0x0C;                                              // the flags no longer say Exif or XMP
  new DataView(all.buffer).setUint32(4, all.length - 8, true);
  return all;
}
// strip(bytes) → the same picture without what came with it and is not the picture (where it was taken, the camera,
// the time, comments); null where that cannot be done safely (then the picture is drawn again).
export function strip(u) { try { const k = kindOf(u); return k === 'jpeg' ? stripJpeg(u) : k === 'png' ? stripPng(u) : k === 'webp' ? stripWebp(u) : null; } catch { return null; } }
// A picture that moves (an animated PNG or WebP, any GIF): drawing it again would keep one frame.
export function moves(u) {
  const k = kindOf(u);
  if (k === 'gif') return true;
  if (k === 'png') { for (let i = 8; i + 8 <= u.length;) { const len = (u[i] << 24 | u[i + 1] << 16 | u[i + 2] << 8 | u[i + 3]) >>> 0, t = ascii(u, i + 4, 4); if (t === 'acTL') return true; if (t === 'IDAT') return false; i += 12 + len; } return false; }
  if (k === 'webp') return ascii(u, 12, 4) === 'VP8X' && !!(u[20] & 0x02);
  return false;
}

/* ------------------------------------------- packing without loss ------------------------------------------- */
// Kinds already packed (packing them again saves nothing): by their first bytes, then by name and type.
const PACKED_NAME = /\.(zip|gz|tgz|bz2|xz|7z|rar|zst|br|lz4|jpe?g|png|gif|webp|heic|heif|avif|mp4|mov|m4v|mkv|webm|avi|mts|braw|r3d|mp3|m4a|aac|ogg|opus|flac|pdf|docx|xlsx|pptx|odt|ods|odp|key|pages|numbers|epub|apk|ipa|jar|dmg|woff2?)$/i;
const PACKED_TYPE = /^(image\/(?!(bmp|x-ms-bmp|tiff|svg\+xml)$)|video\/|audio\/(?!(wav|x-wav|wave|aiff|x-aiff)$))|zip|compressed|gzip|x-7z|x-rar|x-bzip|x-xz|zstd|\/pdf$|openxmlformats|opendocument|epub/i;
function packedBytes(u) {
  const a = (at, s) => ascii(u, at, s.length) === s;
  return a(0, 'PK\x03\x04') || (u[0] === 0x1F && u[1] === 0x8B) || a(0, '%PDF') || a(4, 'ftyp') || a(0, '7z\xBC\xAF') || a(0, 'Rar!') || a(0, 'BZh') || (u[0] === 0xFD && a(1, '7zXZ')) || (u[0] === 0x28 && u[1] === 0xB5 && u[2] === 0x2F && u[3] === 0xFD)
    || a(0, 'OggS') || a(0, 'fLaC') || a(0, 'ID3') || (u[0] === 0x1A && u[1] === 0x45 && u[2] === 0xDF && u[3] === 0xA3) || !!kindOf(u);
}
const ZIP = 'deflate';
const through = (blob, s) => new Response(blob.stream().pipeThrough(s)).blob();
// pack(file) → { blob, z: 'deflate' } where packing without loss saves room, else null: a kind that is packed already,
// a browser that cannot pack, or a file it does not make smaller (a large one is tried on its first MiB first).
export async function pack(file) {
  if (typeof CompressionStream !== 'function' || !file || !(file.size > 0)) return null;
  if (PACKED_NAME.test(file.name || '') || PACKED_TYPE.test(file.type || '') || packedBytes(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) return null;
  try {
    if (file.size > 1048576 && (await through(file.slice(0, 1048576), new CompressionStream(ZIP))).size > 1048576 * 0.95) return null;
    const blob = await through(file, new CompressionStream(ZIP));
    return blob.size < file.size ? { blob, z: ZIP } : null;
  } catch { return null; }
}
const b64u = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const PIECE = LIMITS.chunk;
// treeHash(blob) → the hash a message carries of the bytes the person gets back: SHA-256 over the SHA-256 of each
// 4 MiB piece in order (so a large file is hashed a piece at a time, as it streams), as 43 b64u characters.
export async function treeHash(blob) {
  const parts = [];
  for (let i = 0, n = Math.max(1, Math.ceil(blob.size / PIECE)); i < n; i++) parts.push(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.slice(i * PIECE, (i + 1) * PIECE).arrayBuffer())));
  return b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', cat(parts))));
}
// opened(stream, file, fail) → the bytes the person gets back from the stored bytes of `file`: unpacked if it was
// packed, never more than it says it holds, and checked against its hash where its message carries one. `fail(why)`
// makes the error a stream ends with when they are not what its message says.
export function opened(stream, file, fail) {
  let s = stream;
  if (file.z) { if (typeof DecompressionStream !== 'function') throw fail('unpack'); s = s.pipeThrough(new DecompressionStream(file.z)); }
  if (!file.hash && !file.z) return s;
  const want = file.z ? file.raw : file.size, parts = []; let held = [], heldN = 0, n = 0;
  const piece = async last => { const all = cat(held); held = []; heldN = 0; let o = 0; while (all.length - o >= PIECE || (last && o < all.length)) { parts.push(new Uint8Array(await crypto.subtle.digest('SHA-256', all.subarray(o, o + PIECE)))); o += PIECE; } if (o < all.length) { held = [all.subarray(o)]; heldN = all.length - o; } };
  const checked = s.pipeThrough(new TransformStream({
    async transform(bytes, ctl) {
      n += bytes.length; if (n > want) throw fail('size');
      held.push(bytes); heldN += bytes.length; if (heldN >= PIECE) await piece(false);
      ctl.enqueue(bytes);
    },
    async flush() {
      if (n !== want) throw fail('size');
      if (!file.hash) return;
      await piece(true); if (!parts.length) parts.push(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(0))));
      if (b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', cat(parts)))) !== file.hash) throw fail('hash');
    },
  })), r = checked.getReader();
  // (bytes that do not unpack end it as bytes that are not what their message says, not as the browser's own error)
  return new ReadableStream({
    async pull(ctl) { try { const { done, value } = await r.read(); if (done) ctl.close(); else ctl.enqueue(value); } catch (e) { ctl.error(e && /^(EnvelopeError|ApiError|AbortError)$/.test(e.name) ? e : fail('unpack')); } },
    cancel(why) { return r.cancel(why); },
  });
}
