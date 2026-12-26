// Vdex for Organisations: photos made smaller before they are sealed, their thumbnails, and a video's poster frame
// (docs/organisations-design.md §9.6, §9.6.1, §25.13). A photo is made as small as it can be at its level (Make
// smaller, smaller.js): drawn again within the level's edge, in the format and at the lowest quality whose picture
// keeps the level's score, or the file itself with only what is not the picture taken out, whichever is smaller. Either
// way it leaves out where it was taken, the camera, the time. At Original the file goes as it is, with all of that in it.
// A thumbnail is a small JPEG as a data: address (text a message can carry): 320 pixels on the long side, made
// smaller, and then coarser, until it fits the bytes it is given.
import { LIMITS } from './proto.js';
import { LEVEL, reference, search, better, strip, moves, kindOf, within } from './smaller.js';

const fit = (w, h, edge) => { const k = Math.min(1, edge / Math.max(w, h, 1)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; };
function canvas(src, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(src, 0, 0, w, h); // (white under a see-through picture: JPEG has no see-through)
  return c;
}
// A picture, turned as its file says it should be shown. null: not a picture this browser can read.
async function decode(file) {
  if (typeof createImageBitmap === 'function') { try { const b = await createImageBitmap(file, { imageOrientation: 'from-image' }); return { src: b, w: b.width, h: b.height, done: () => b.close && b.close() }; } catch { /* another way, below */ } }
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return { src: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) }; } catch { URL.revokeObjectURL(url); return null; }
}
// The bytes a data: address stands for.
const bytesOf = data => Math.floor((data.length - data.indexOf(',') - 1) * 3 / 4);
// A thumbnail of `src` within `budget` bytes: first coarser, then smaller.
function thumbOf(src, w, h, budget) {
  const max = Math.max(LIMITS.thumbMinBytes, Math.min(Number(budget) || LIMITS.thumbsBytes, LIMITS.thumbsBytes));
  let edge = LIMITS.thumbEdge, data = '';
  for (let i = 0; i < 12; i++) {
    const [tw, th] = fit(w, h, edge), c = canvas(src, tw, th);
    for (const q of [0.72, 0.55, 0.4]) { data = c.toDataURL('image/jpeg', q); if (bytesOf(data) <= max) return data; }
    edge = Math.round(edge * 0.75);
  }
  return bytesOf(data) <= max ? data : '';
}
// prepare(file, { level, original, budget }) → { blob, thumb, w, h }. level: 'standard' (the default), 'high' or
// 'original'; `original: true` is 'original'. blob: what is sealed and sent, never bigger than the file. Below
// Original, a photo this browser cannot read, nor strip, is refused (an error named SmallerError, code needs-original). thumb: a data: address within `budget` bytes (a
// message's thumbnails share 30,000: divide by how many it carries, never under 2,000), or null for what is not a
// picture. w, h: the size of the picture as sent, as it is shown (upright).
export async function prepare(file, { original = false, level = 'standard', budget = LIMITS.thumbsBytes } = {}) {
  const pic = await decode(file), keep = original || level === 'original';
  if (!pic) {
    if (keep) return { blob: file, thumb: null, w: 0, h: 0 };
    // Not a picture this browser reads (a HEIC or AVIF it has no decoder for, a damaged file): the file without what
    // is not the picture, where that can be done; else it goes only at Original (it may say where it was taken).
    const bytes = new Uint8Array(await file.arrayBuffer()), bare = strip(bytes);
    // Not a picture at all (no picture's start, and neither its type nor its name says photo): it goes as it is.
    if (!kindOf(bytes) && !/^image\//i.test(file.type || '') && !/\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.name || '')) return { blob: file, thumb: null, w: 0, h: 0 };
    if (bare) return { blob: new Blob([bare], { type: 'image/' + kindOf(bytes) }), thumb: null, w: 0, h: 0 };
    throw needsOriginal(file);
  }
  try {
    const thumb = thumbOf(pic.src, pic.w, pic.h, budget) || null, L = keep ? null : LEVEL[level] || LEVEL.standard;
    if (!L) return { blob: file, thumb, w: pic.w, h: pic.h };
    const bytes = new Uint8Array(await file.arrayBuffer()), kind = kindOf(bytes), bare0 = strip(bytes);
    const bare = bare0 ? { blob: new Blob([bare0], { type: 'image/' + kind }), w: pic.w, h: pic.h } : null;
    if (moves(bytes)) { if (!bare && kind !== 'gif') throw needsOriginal(file); return { blob: bare ? bare.blob : file, thumb, w: pic.w, h: pic.h }; }   // drawn again, it would keep one frame
    const [w, h] = fit(pic.w, pic.h, L.edge), see = (kind === 'png' || kind === 'webp') && seeThrough(pic.src, pic.w, pic.h);
    const c = see ? drawn(pic.src, w, h) : canvas(pic.src, w, h), ref = reference(c);
    const best = better(see ? null : await search(c, ref, 'image/jpeg', L.floor), await search(c, ref, 'image/webp', L.floor));
    const made = best ? { blob: best.blob, w, h } : null;
    // Nothing lossy keeps the score (a drawing, words): the file without what is not the picture, or else lossless.
    const lossless = !made && !bare ? { blob: await new Promise(res => c.toBlob(res, 'image/png')), w, h } : null;
    let pick = [made, bare, lossless].filter(x => x && x.blob).sort((a, b) => a.blob.size - b.blob.size)[0];
    // Never bigger than the file (only where it could not be stripped, a HEIC or AVIF): the most of the picture that fits.
    if (pick && pick.blob.size > file.size) pick = await fitIn(pic, c, see, file.size) || pick;
    return pick ? { blob: pick.blob, thumb, w: pick.w, h: pick.h } : { blob: file, thumb, w: pic.w, h: pic.h };
  } finally { pic.done(); }
}
// The photo cannot be made smaller here, nor can what is not the picture be taken out of it: it goes only at Original.
function needsOriginal(file) {
  return Object.assign(new Error((file.name || 'This photo') + ' can only be sent at Original: it cannot be made smaller on this device, nor can where it was taken be left out. Send it again at Original if it may go as it is.'), { name: 'SmallerError', code: 'needs-original' });
}
// The finest picture within `bytes`: at the size drawn, then smaller by a quarter at a time (up to three times).
async function fitIn(pic, c, see, bytes) {
  for (let i = 0; i < 4; i++) {
    const got = await within(c, reference(c), see ? ['image/webp'] : ['image/jpeg', 'image/webp'], bytes);
    if (got) return { blob: got.blob, w: c.width, h: c.height };
    const [w, h] = fit(c.width, c.height, Math.round(Math.max(c.width, c.height) * 0.75)); c = see ? drawn(pic.src, w, h) : canvas(pic.src, w, h);
  }
  return null;
}
// A canvas with the picture and nothing under it (where it is see-through, it stays so).
function drawn(src, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(src, 0, 0, w, h); return c; }
// Is any of the picture see-through? Looked at within 256 pixels.
function seeThrough(src, w, h) {
  const [sw, sh] = fit(w, h, 256), d = drawn(src, sw, sh).getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}
// poster(file) → { thumb, w, h, secs } for a video: a frame from near its start, where the browser can make one.
// null where it cannot (a kind it does not play, or a file that is not a video).
export function poster(file, { budget = LIMITS.thumbsBytes } = {}) {
  return new Promise(res => {
    let url = '', over = false; const v = document.createElement('video');
    const end = out => { if (over) return; over = true; clearTimeout(timer); try { v.removeAttribute('src'); v.load(); } catch { /* gone */ } if (url) URL.revokeObjectURL(url); res(out); };
    const timer = setTimeout(() => end(null), 8000);
    try {
      url = URL.createObjectURL(file);
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.onerror = () => end(null);
      v.onloadeddata = () => { const at = Number.isFinite(v.duration) ? Math.min(1, v.duration / 3) : 0; if (at > 0.05) { v.onseeked = shot; try { v.currentTime = at; } catch { shot(); } } else shot(); };
      const shot = () => { try { const w = v.videoWidth, h = v.videoHeight; if (!w || !h) return end(null); const thumb = thumbOf(v, w, h, budget); end(thumb ? { thumb, w, h, secs: Number.isFinite(v.duration) ? Math.round(v.duration * 10) / 10 : 0 } : null); } catch { end(null); } };
      v.src = url;
    } catch { end(null); }
  });
}
