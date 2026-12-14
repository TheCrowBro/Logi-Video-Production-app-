// Vdex for Organisations: photos made smaller before they are sealed, their thumbnails, and a video's poster frame
// (docs/organisations-design.md §9.6, §25.13). A photo is drawn again at most 2,560 pixels on its long side and saved
// as JPEG at 0.85; drawing it again leaves out everything that came with the file and is not the picture: where it
// was taken, the camera, the time. With `original` the file goes as it is, with all of that in it.
// A thumbnail is a small JPEG as a data: address (text a message can carry): 320 pixels on the long side, made
// smaller, and then coarser, until it fits the bytes it is given.
import { LIMITS } from './proto.js';

const fit = (w, h, edge) => { const k = Math.min(1, edge / Math.max(w, h, 1)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; };
function canvas(src, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(src, 0, 0, w, h); // (white under a see-through picture: JPEG has no see-through)
  return c;
}
const jpeg = (c, q) => new Promise(res => c.toBlob(res, 'image/jpeg', q));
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
// prepare(file, { original, budget }) → { blob, thumb, w, h }. blob: what is sealed and sent. thumb: a data: address
// within `budget` bytes (a message's thumbnails share 30,000: divide by how many it carries, never under 2,000), or
// null for what is not a picture. w, h: the size of the picture as sent.
export async function prepare(file, { original = false, budget = LIMITS.thumbsBytes } = {}) {
  const pic = await decode(file);
  if (!pic) return { blob: file, thumb: null, w: 0, h: 0 };
  try {
    const thumb = thumbOf(pic.src, pic.w, pic.h, budget) || null;
    if (original) return { blob: file, thumb, w: pic.w, h: pic.h };
    const [w, h] = fit(pic.w, pic.h, LIMITS.photoEdge), blob = await jpeg(canvas(pic.src, w, h), LIMITS.photoQuality);
    return blob ? { blob, thumb, w, h } : { blob: file, thumb, w: pic.w, h: pic.h };
  } finally { pic.done(); }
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
