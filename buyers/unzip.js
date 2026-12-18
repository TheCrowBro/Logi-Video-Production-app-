// Vdex Buyers: turning a downloaded file into text for the parsers (main process). Google Play Console's reports come
// as a ZIP holding one CSV, written in UTF-16; Stripe's are UTF-8 CSV, with or without a byte-order mark. Only what
// these need: a ZIP's first .csv entry, stored or deflated (no encryption, no ZIP64), and UTF-8 / UTF-16 by its mark.
'use strict';
const zlib = require('zlib');

const MAX = 20 * 1024 * 1024;

function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.subarray(2)); b.swap16(); return b.toString('utf16le'); }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  // UTF-16 without a mark: every other byte of plain text is zero.
  if (buf.length >= 4 && buf[1] === 0 && buf[3] === 0 && buf[0] !== 0) return buf.toString('utf16le');
  return buf.toString('utf8');
}
// The first .csv file inside a ZIP, as bytes.
function firstCsv(zip) {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This ZIP file is damaged or not a ZIP file');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('This ZIP file is damaged');
    const flags = zip.readUInt16LE(p + 8), method = zip.readUInt16LE(p + 10), size = zip.readUInt32LE(p + 20), full = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28), extraLen = zip.readUInt16LE(p + 30), commentLen = zip.readUInt16LE(p + 32), local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (!/\.csv$/i.test(name) || /(^|\/)__MACOSX\//.test(name)) continue;
    if (flags & 1) throw new Error('This ZIP file is password-protected');
    if (full > MAX) throw new Error('The file inside this ZIP is too large (over 20 MB)');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), data = zip.subarray(start, start + size);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: MAX });
    throw new Error('This ZIP file is packed in a way Vdex Buyers cannot read');
  }
  throw new Error('There is no CSV file inside this ZIP');
}
// A downloaded file's bytes → { text } for the parsers.
function readImport(buf) {
  if (buf.length > MAX) throw new Error('This file is too large (over 20 MB)');
  const zip = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  return { text: decodeText(zip ? firstCsv(buf) : buf), zip };
}

module.exports = { decodeText, firstCsv, readImport, MAX };
