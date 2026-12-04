// A zip file written as a stream: each file goes out as it is read, never whole in memory, so an archive of many
// large files needs no more room than one piece of one file (docs/organisations-design.md §14.2). Files are stored as
// they are (no compression: photos and video do not shrink, and a stored zip opens in every unzip tool). Where a
// size, a place in the file or the count of files does not fit the old format's four bytes, the Zip64 fields carry
// it. Pure: no DOM, no storage; it runs as it is in a browser and in Node.
//
//   const zip = zipWriter(bytes => sink.write(bytes));   // bytes arrive in order; a Promise from write() is waited for
//   await zip.add('booking.json', '{…}');                 // text or bytes: written with its size and check in front
//   await zip.add('files/1-clip.mov', stream, { size });  // a Blob, a ReadableStream or an async iterable of bytes: its
//                                                         // size and check follow it (a "data descriptor")
//   const { size, entries } = await zip.close();          // the list of contents, and how many bytes went out in all
//
// What a reader finds: the contents list at the end names every file with its true size and check (CRC-32), so a
// zip that was cut short does not open, and a file whose bytes changed fails its check.

const LOCAL = 0x04034b50, DESC = 0x08074b50, CENTRAL = 0x02014b50, END = 0x06054b50, END64 = 0x06064b50, LOC64 = 0x07064b50;
const FOUR = 0xFFFFFFFF, TWO = 0xFFFF;
const enc = new TextEncoder();

// CRC-32 (the zip's check of a file's bytes), carried on from `crc` so a file can be checked piece by piece.
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return ~c >>> 0;
}

// A name as it may stand inside a zip: forward slashes between folders, nothing that climbs out of the folder it is
// unzipped into, no character a file system refuses, at most 180 bytes a part.
export function safeName(name) {
  const part = p => { let s = String(p).normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"|?*\\]/g, '_').replace(/^\.+/, '_').replace(/[. ]+$/, '').trim(); while (enc.encode(s).length > 180) s = s.slice(0, -1); return s; };
  const parts = String(name).split('/').filter(p => !/^\.*$/.test(p.trim())).map(part).filter(Boolean);
  return parts.join('/') || 'file';
}

// A date as the old format writes it: two seconds apart, in the clock of the device that made the zip.
function dosTime(d) {
  const y = Math.min(2107, Math.max(1980, d.getFullYear()));
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
// Little-endian fields, written one after another.
function fields(size) {
  const out = new Uint8Array(size), v = new DataView(out.buffer); let at = 0;
  const w = { u16: n => { v.setUint16(at, n, true); at += 2; return w; }, u32: n => { v.setUint32(at, n >>> 0, true); at += 4; return w; }, u64: n => { v.setUint32(at, n % 0x100000000, true); v.setUint32(at + 4, Math.floor(n / 0x100000000), true); at += 8; return w; }, bytes: b => { out.set(b, at); at += b.length; return w; }, done: () => out };
  return w;
}
// The pieces of whatever a file's bytes come as.
async function* pieces(data) {
  if (data instanceof Uint8Array) { yield data; return; }
  if (typeof Blob !== 'undefined' && data instanceof Blob) data = data.stream();
  if (data && typeof data.getReader === 'function') {
    const r = data.getReader();
    try { for (;;) { const { done, value } = await r.read(); if (done) return; yield value instanceof Uint8Array ? value : new Uint8Array(value); } } finally { try { r.releaseLock(); } catch { /* already let go */ } }
  }
  if (data && typeof data[Symbol.asyncIterator] === 'function') { for await (const p of data) yield p instanceof Uint8Array ? p : new Uint8Array(p); return; }
  throw new TypeError('zip: a file is text, bytes, a Blob or a stream of bytes');
}

// What a file costs in a zip beyond its own bytes, and what the end of a zip costs: so a zip's size can be worked
// out before a byte is written (the parts of a large download are planned with it).
const nameBytes = name => enc.encode(safeName(name)).length;
const entryCost = (name, streamed, big) => { const n = nameBytes(name); return 30 + n + (big ? 20 : 0) + (streamed ? (big ? 24 : 16) : 0) + 46 + n + (big ? 28 : 0); };
// zipSize([{ name, size, streamed }], { zip64 }) → the exact size of the zip that zipWriter() makes of these files,
// while nothing in it needs Zip64 by itself (a zip of under 4 GiB with fewer than 65,535 files).
export function zipSize(entries, { zip64 = false } = {}) {
  let n = 22 + (zip64 ? 76 : 0);
  for (const e of entries) n += entryCost(e.name, !!e.streamed, zip64) + e.size;
  return n;
}
// planParts(entries, partBytes) → [[entry…]…]: the files in order, cut into zips of at most partBytes each (where no
// stream to disk exists, a download is made in parts: §22.5). A file too large for a part gets one of its own.
// `fixed` is what every part carries besides (its own README), in bytes of zip.
export function planParts(entries, partBytes, fixed = 0) {
  const parts = []; let cur = [], size = 22 + fixed;
  for (const e of entries) {
    const cost = entryCost(e.name, !!e.streamed, false) + e.size;
    if (cur.length && size + cost > partBytes) { parts.push(cur); cur = []; size = 22 + fixed; }
    cur.push(e); size += cost;
  }
  if (cur.length || !parts.length) parts.push(cur);
  return parts;
}

// zipWriter(write, { zip64 }) → { add(name, data, { date, size }), close(), size }. `zip64: true` writes the Zip64
// fields throughout, whatever the sizes (otherwise only where they are needed). A file given as a stream must say its
// `size` beforehand if it may reach 4 GiB.
export function zipWriter(write, { zip64 = false } = {}) {
  const entries = [], names = new Set(); let offset = 0, busy = false, closed = false;
  const out = async bytes => { offset += bytes.length; await write(bytes); };
  // Two files of one name: the second is "name (2).ext", so nothing is lost when the zip is opened.
  const unique = name => {
    const base = safeName(name), dot = base.lastIndexOf('.'), cut = dot > base.lastIndexOf('/') + 1 ? dot : base.length;
    let n = base; for (let i = 2; names.has(n.toLowerCase()); i++) n = base.slice(0, cut) + ' (' + i + ')' + base.slice(cut);
    names.add(n.toLowerCase()); return n;
  };
  return {
    get size() { return offset; },
    async add(name, data, { date = new Date(), size: hint } = {}) {
      if (closed) throw new Error('zip: already closed');
      if (busy) throw new Error('zip: one file at a time');
      busy = true;
      try {
        const final = unique(name), nb = enc.encode(final), when = dosTime(date), at = offset;
        const whole = typeof data === 'string' ? enc.encode(data) : data instanceof Uint8Array ? data : null;
        const big = zip64 || (whole ? whole.length : Number(hint) || 0) >= FOUR;
        const e = { name: final, nb, when, at, size: 0, crc: 0, streamed: !whole, big };
        const head = fields(30 + nb.length + (big ? 20 : 0)).u32(LOCAL).u16(big ? 45 : 20).u16(0x0800 | (whole ? 0 : 8)).u16(0).u16(when.time).u16(when.date);
        if (whole) {
          e.size = whole.length; e.crc = crc32(whole);
          head.u32(e.crc).u32(big ? FOUR : e.size).u32(big ? FOUR : e.size).u16(nb.length).u16(big ? 20 : 0).bytes(nb);
          if (big) head.u16(1).u16(16).u64(e.size).u64(e.size);
          await out(head.done()); if (whole.length) await out(whole);
        } else {
          head.u32(0).u32(big ? FOUR : 0).u32(big ? FOUR : 0).u16(nb.length).u16(big ? 20 : 0).bytes(nb);
          if (big) head.u16(1).u16(16).u64(0).u64(0);
          await out(head.done());
          for await (const p of pieces(data)) { if (!p.length) continue; e.crc = crc32(p, e.crc); e.size += p.length; await out(p); }
          if (!big && e.size >= FOUR) throw new Error('zip: a file of 4 GiB or more must say its size beforehand');
          const d = fields(big ? 24 : 16).u32(DESC).u32(e.crc);
          if (big) d.u64(e.size).u64(e.size); else d.u32(e.size).u32(e.size);
          await out(d.done());
        }
        entries.push(e);
        return { name: final, size: e.size, crc: e.crc };
      } finally { busy = false; }
    },
    async close() {
      if (closed) throw new Error('zip: already closed');
      if (busy) throw new Error('zip: a file is still being written');
      closed = true;
      const start = offset;
      for (const e of entries) {
        const far = zip64 || e.at >= FOUR, big = e.big, extra = (big ? 16 : 0) + (far ? 8 : 0);
        const c = fields(46 + e.nb.length + (extra ? 4 + extra : 0)).u32(CENTRAL).u16(big || far ? 45 : 20).u16(big || far ? 45 : 20).u16(0x0800 | (e.streamed ? 8 : 0)).u16(0).u16(e.when.time).u16(e.when.date)
          .u32(e.crc).u32(big ? FOUR : e.size).u32(big ? FOUR : e.size).u16(e.nb.length).u16(extra ? 4 + extra : 0).u16(0).u16(0).u16(0).u32(0).u32(far ? FOUR : e.at).bytes(e.nb);
        if (extra) { c.u16(1).u16(extra); if (big) c.u64(e.size).u64(e.size); if (far) c.u64(e.at); }
        await out(c.done());
      }
      const size = offset - start, count = entries.length, wide = zip64 || count >= TWO || size >= FOUR || start >= FOUR;
      if (wide) {
        const at = offset;
        await out(fields(56).u32(END64).u64(44).u16(45).u16(45).u32(0).u32(0).u64(count).u64(count).u64(size).u64(start).done());
        await out(fields(20).u32(LOC64).u32(0).u64(at).u32(1).done());
      }
      await out(fields(22).u32(END).u16(0).u16(0).u16(wide ? TWO : count).u16(wide ? TWO : count).u32(wide ? FOUR : size).u32(wide ? FOUR : start).u16(0).done());
      return { size: offset, entries: entries.map(e => ({ name: e.name, size: e.size, crc: e.crc })) };
    },
  };
}
