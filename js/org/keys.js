// Vdex for Organisations: encodings, device identities, wraps, key checks, safety codes, the recovery key and its
// bundle, the join link and its package (docs/organisations-design.md §6, §25.1). Pure: Web Crypto only
// (globalThis.crypto.subtle), no DOM, no storage, no clock. The same file runs in a browser, in workerd and in Node 20+.
// It imports proto.js and nothing else.
//
// Three things hold everywhere here:
//  - every signature is made and checked through signText(), which puts the purpose line from SIGN first, so a
//    signature made for one purpose never counts for another;
//  - what is signed or hashed is canon(): one text for one value, or a refusal;
//  - private keys in use are CryptoKeys that cannot be exported. A device's are kept in a WeakMap of this module, so the
//    Device object other modules hold can sign, and unwrap() can agree a key, and nothing can read either number out.
import { SIGN, INFO, MAGIC, SCOPE_ID, HASH, CHARS } from './proto.js';

export class KeyError extends Error {
  constructor(code, message) { super(message || code); this.name = 'KeyError'; this.code = code; }
}
const no = (code, message) => { throw new KeyError(code, message); };
const subtle = () => globalThis.crypto.subtle;
const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));

/* ------------------------------------------------ bytes and text ------------------------------------------------ */
const isBytes = v => Object.prototype.toString.call(v) === '[object Uint8Array]';
const B64U = /^[A-Za-z0-9_-]*$/, ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
// base64url without padding. dec() takes one spelling of each byte string only: no padding, no other alphabet, no
// stray bits after the last byte. So two different strings never name the same bytes.
export const b64u = {
  enc(bytes) {
    if (!isBytes(bytes)) no('format', 'b64u.enc: not bytes');
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(text) {
    if (typeof text !== 'string' || !B64U.test(text) || text.length % 4 === 1) no('format', 'b64u.dec: not base64url');
    const rest = text.length % 4;
    if (rest && (ALPHABET.indexOf(text[text.length - 1]) & (rest === 2 ? 15 : 3))) no('format', 'b64u.dec: stray bits');
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - rest) % 4));
    const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },
};
const LONE = /\p{Cs}/u; // a surrogate that is not half of a pair
const encoder = new TextEncoder();
// Strict: a lone surrogate has no UTF-8 form (an encoder would quietly write U+FFFD, and two texts would become one).
export function utf8(text) {
  if (typeof text !== 'string' || LONE.test(text)) no('format', 'utf8: not well-formed text');
  return encoder.encode(text);
}
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };
// Bytes given as bytes or as b64u (what crossed JSON); anything else is refused with `code`.
const bytesOf = (v, code = 'format') => { if (isBytes(v)) return v; try { return b64u.dec(v); } catch { return no(code, 'not bytes'); } };

/* ------------------------------------------------ canonical JSON ------------------------------------------------ */
// Keys sorted (by UTF-16 code unit, as RFC 8785 does), no spaces, strings and numbers as JSON.stringify writes them.
// Refused, because it has no one form or is not data: undefined, a function, a symbol, a bigint, a number that is not
// finite, a lone surrogate (in a string or a key), a hole in a list, and any object that is not a plain one (a Date, a
// Map, a typed array, an instance of a class), has symbol or hidden keys, or is nested more than 64 deep.
const DEPTH = 64;
const plain = v => { const p = Object.getPrototypeOf(v); return p === null || p === Object.prototype || Object.getPrototypeOf(p) === null; };
export function canon(value) { return write(value, 0); }
function write(v, depth) {
  if (v === null) return 'null';
  if (v === true) return 'true';
  if (v === false) return 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? JSON.stringify(v) : no('format', 'canon: a number that is not finite');
  if (typeof v === 'string') return LONE.test(v) ? no('format', 'canon: a lone surrogate') : JSON.stringify(v);
  if (typeof v !== 'object') return no('format', 'canon: ' + typeof v);
  if (depth >= DEPTH) no('format', 'canon: nested too deep');
  if (Array.isArray(v)) {
    if (Object.keys(v).length !== v.length || Object.getOwnPropertySymbols(v).length) no('format', 'canon: a list with holes or extras');
    const out = []; for (let i = 0; i < v.length; i++) out.push(write(v[i], depth + 1));
    return '[' + out.join(',') + ']';
  }
  if (Object.prototype.toString.call(v) !== '[object Object]' || !plain(v)) no('format', 'canon: not plain data');
  const keys = Object.keys(v);
  if (Object.getOwnPropertyNames(v).length !== keys.length || Object.getOwnPropertySymbols(v).length) no('format', 'canon: hidden or symbol keys');
  return '{' + keys.sort().map(k => (LONE.test(k) ? no('format', 'canon: a lone surrogate in a key') : JSON.stringify(k)) + ':' + write(v[k], depth + 1)).join(',') + '}';
}
// A signed thing without its signature: what is hashed and what is signed. An ECDSA signature has two valid forms, so
// neither a hash nor an id may cover it.
function unsigned(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) no('format', 'not an object');
  if (!Object.prototype.hasOwnProperty.call(obj, 'sig')) return obj;
  const out = {}; for (const k of Object.keys(obj)) if (k !== 'sig') out[k] = obj[k];
  return out;
}

/* ---------------------------------------------------- hashes ---------------------------------------------------- */
export async function sha256(bytes) { if (!isBytes(bytes)) no('format', 'sha256: not bytes'); return new Uint8Array(await subtle().digest('SHA-256', bytes)); }
export async function hashOf(obj) { return b64u.enc(await sha256(utf8(canon(unsigned(obj))))); }
const hkdf = async (ikm, salt, info, length) => new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) }, await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']), length * 8));
const NONE = new Uint8Array(0);
const check = async ikm => b64u.enc(await hkdf(ikm, NONE, INFO.kc, 16)); // 16 bytes: 22 characters
const key32 = (v, what) => (isBytes(v) && v.length === 32 ? v : no('format', what + ': not 32 bytes'));

/* -------------------------------------------------- signatures -------------------------------------------------- */
// The one place a text to sign is made: the purpose's line, then the canonical text of the thing without `sig`.
function signText(purpose, obj) {
  if (typeof purpose !== 'string' || !Object.prototype.hasOwnProperty.call(SIGN, purpose)) no('format', 'no such purpose: ' + String(purpose));
  return utf8(SIGN[purpose] + canon(unsigned(obj)));
}
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' }, ECDH = { name: 'ECDH', namedCurve: 'P-256' }, SIGNING = { name: 'ECDSA', hash: 'SHA-256' };
// A public key: the 65 bytes of the uncompressed point, as b64u (87 characters). Importing it proves it is on the curve.
const pointBytes = pub => { let b; try { b = b64u.dec(pub); } catch { b = null; } return b && b.length === 65 && b[0] === 4 ? b : no('format', 'not a P-256 public key'); };
const imported = new Map(); // public keys only, by algorithm and text; bounded
async function publicKey(pub, alg) {
  const id = alg.name + pub, had = imported.get(id); if (had) return had;
  let key; try { key = await subtle().importKey('raw', pointBytes(pub), alg, true, alg === ECDSA ? ['verify'] : []); } catch { return no('format', 'not a P-256 public key'); }
  if (imported.size >= 512) imported.clear();
  imported.set(id, key); return key;
}
// true only for a 64-byte r‖s signature by that key over that purpose and thing. Anything malformed is false, never a throw.
export async function verify(signPub, purpose, obj, sig) {
  if (typeof purpose !== 'string' || !Object.prototype.hasOwnProperty.call(SIGN, purpose)) no('format', 'no such purpose: ' + String(purpose));
  try {
    const raw = b64u.dec(sig); if (raw.length !== 64) return false;
    return await subtle().verify(SIGNING, await publicKey(signPub, ECDSA), raw, signText(purpose, obj));
  } catch { return false; }
}

/* ---------------------------------------------------- devices ---------------------------------------------------- */
const TID = /^t_[A-Za-z0-9_-]{22}$/, MID = /^m_[A-Za-z0-9_-]{16}$/;
const privates = new WeakMap(); // Device → { sign, dh }: CryptoKeys that cannot be exported
function device(did, pub, keys) {
  const me = Object.freeze({
    did, pub: Object.freeze({ sign: pub.sign, dh: pub.dh }),
    sign: async (purpose, obj) => b64u.enc(new Uint8Array(await subtle().sign(SIGNING, keys.sign, signText(purpose, obj)))),
  });
  privates.set(me, keys);
  return me;
}
const pubOf = pub => (pub && typeof pub === 'object' && typeof pub.sign === 'string' && typeof pub.dh === 'string' ? pub : no('format', 'not a pair of public keys'));
// 'd_' and the first 22 characters of the hash of both public keys. Both must be points on the curve.
export async function didOf(pub) {
  const { sign, dh } = pubOf(pub);
  await publicKey(sign, ECDSA); await publicKey(dh, ECDH);
  return 'd_' + b64u.enc(await sha256(concat(pointBytes(sign), pointBytes(dh)))).slice(0, CHARS.id);
}
// A private key as JWK, carried with nothing but the curve and its numbers: the fields engines add (key_ops, ext, alg)
// differ between them and can make an import fail.
const exportD = async key => { const j = await subtle().exportKey('jwk', key); return { kty: 'EC', crv: 'P-256', d: j.d, x: j.x, y: j.y }; };
const rawPub = async key => b64u.enc(new Uint8Array(await subtle().exportKey('raw', key)));
// Imports the private number `d` (b64u, 32 bytes) for the public key `pub`, never to be exported again.
async function privateKey(d, pub, alg) {
  const p = pointBytes(pub);
  if (typeof d !== 'string' || bytesOf(d).length !== 32) no('format', 'not a private key');
  const jwk = { kty: 'EC', crv: 'P-256', d, x: b64u.enc(p.subarray(1, 33)), y: b64u.enc(p.subarray(33, 65)) };
  return subtle().importKey('jwk', jwk, alg, false, alg === ECDSA ? ['sign'] : ['deriveBits']);
}
async function pair(alg) {
  const k = await subtle().generateKey(alg, true, alg === ECDSA ? ['sign', 'verify'] : ['deriveBits']);
  return { pub: await rawPub(k.publicKey), jwk: await exportD(k.privateKey) };
}
// A new device: its id, its public keys, and its private keys as JWK, once, for the sealed cache (meta.device). The
// caller seals `jwk` and opens it again with openDevice(); nothing else may keep it.
export async function newDevice() {
  const sign = await pair(ECDSA), dh = await pair(ECDH), pub = { sign: sign.pub, dh: dh.pub };
  return { did: await didOf(pub), pub, jwk: { sign: sign.jwk, dh: dh.jwk } };
}
export async function openDevice(jwk, pub) {
  const p = pubOf(pub);
  if (!jwk || typeof jwk !== 'object' || !jwk.sign || !jwk.dh) no('format', 'not a device\'s keys');
  for (const k of ['sign', 'dh']) { // the public half inside the JWK, where it has one, must be the one named
    const b = pointBytes(p[k]), j = jwk[k];
    if ((j.x !== undefined && j.x !== b64u.enc(b.subarray(1, 33))) || (j.y !== undefined && j.y !== b64u.enc(b.subarray(33, 65)))) no('format', 'the keys do not match');
  }
  let me; try { me = device(await didOf(p), p, { sign: await privateKey(jwk.sign.d, p.sign, ECDSA), dh: await privateKey(jwk.dh.d, p.dh, ECDH) }); } catch (e) { no('format', 'the keys do not open'); }
  if (!(await paired(me))) no('format', 'the keys do not match');
  return me;
}
// The private numbers a Device holds are the private halves of the public keys it names: a signature made with the
// first checks with pub.sign, and a key agreed with the second equals the one agreed from the other side. Not every
// engine checks this when it imports a private key beside public numbers, so an import alone is not trusted for it.
async function paired(me) {
  try {
    const keys = privates.get(me), probe = { check: b64u.enc(random(16)) };
    if (!(await verify(me.pub.sign, 'auth', probe, await me.sign('auth', probe)))) return false;
    const eph = await subtle().generateKey(ECDH, false, ['deriveBits']);
    return same(await agree(keys.dh, eph.publicKey), await agree(eph.privateKey, await publicKey(me.pub.dh, ECDH)));
  } catch { return false; }
}

/* --------------------------------------------------- scope keys --------------------------------------------------- */
export function newScope() { return { key: random(32), blind: random(32) }; }
// The check value of a scope's key at an epoch, as the log carries it (`kc`): it covers the key AND the blind key that
// came with it, so a holder can hand on neither a wrong key nor a wrong blind key without the receiver seeing it.
export async function kcOf(key, blind) { return check(concat(key32(key, 'kcOf'), key32(blind, 'kcOf blind'))); }
// A device's keys of one scope: { blind, keys: { epoch: key } }. The scope's blind key is the one that came with the
// lowest epoch held (the first is the one the team was started with). An epoch whose key was made with another blind
// key keeps that one beside it (`blinds`), only so that the key can be handed on as the log's check names it.
export function blindAt(entry, e) { return (entry.blinds && entry.blinds[e]) || entry.blind; }
export function ringWith(held, e, key, blind) {
  const keys = { ...(held ? held.keys : {}), [e]: key }, all = {};
  for (const n of Object.keys(keys)) all[n] = Number(n) === Number(e) ? blind : blindAt(held, n);
  const out = { blind: all[Math.min(...Object.keys(keys).map(Number))], keys }, odd = Object.keys(all).filter(n => !same(all[n], out.blind));
  if (odd.length) out.blinds = Object.fromEntries(odd.map(n => [n, all[n]]));
  return out;
}
// What the server files a record under: the first 22 characters of HMAC-SHA-256(B[scope], utf8(rid)).
export async function blindOf(blind, rid) {
  const key = await subtle().importKey('raw', key32(blind, 'blindOf'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u.enc(new Uint8Array(await subtle().sign('HMAC', key, utf8(rid)))).slice(0, CHARS.blind);
}

/* ----------------------------------------------------- wraps ----------------------------------------------------- */
// VXW1, 166 bytes: magic (4) | scope id (1) | epoch (u32 BE, 4) | ephemeral ECDH public key (65) | nonce (12) |
// AES-256-GCM(K ‖ B) (64 + tag 16). §6.4.
const WRAP_BYTES = 166, ascii = text => Uint8Array.from(text, c => c.charCodeAt(0));
const aes = (raw, usage) => subtle().importKey('raw', raw, 'AES-GCM', false, [usage]);
const agree = async (mine, theirs) => new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: theirs }, mine, 256));
const wrapKey = async (shared, ephPub, toPub, usage) => aes(await hkdf(shared, await sha256(concat(ephPub, toPub)), INFO.wrap, 32), usage);
const wrapAad = (tid, s, e, to, by) => utf8(canon({ t: tid, s, e, to, by }));
const epochOk = e => Number.isInteger(e) && e >= 1 && e <= 0xffffffff;
export async function wrap({ tid, s, e, key, blind, to, toDh, by }) {
  if (typeof tid !== 'string' || !(s in SCOPE_ID) || !epochOk(e) || typeof to !== 'string' || !to || !privates.has(by)) no('format', 'wrap: bad arguments');
  const toPub = pointBytes(toDh), theirs = await publicKey(toDh, ECDH);
  const eph = await subtle().generateKey(ECDH, false, ['deriveBits']), ephPub = new Uint8Array(await subtle().exportKey('raw', eph.publicKey));
  const nonce = random(12), k = await wrapKey(await agree(eph.privateKey, theirs), ephPub, toPub, 'encrypt');
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce, additionalData: wrapAad(tid, s, e, to, by.did) }, k, concat(key32(key, 'wrap key'), key32(blind, 'wrap blind'))));
  const head = new Uint8Array(9); head.set(ascii(MAGIC.wrap)); head[4] = SCOPE_ID[s]; new DataView(head.buffer).setUint32(5, e);
  const ct = concat(head, ephPub, nonce, sealed);
  return { s, e, to, by: by.did, ct: b64u.enc(ct), sig: await by.sign('wrap', { t: tid, s, e, to, by: by.did, h: b64u.enc(await sha256(ct)) }) };
}
// Opens a wrap made for `me`. In this order: the wrapper's signature (`byPub` is its sign key, from the caller's own
// verified log), the layout and the opening, then the check of the key and the blind key together against the log's
// `kc` for that scope and epoch. It returns no key that fails any of them. KeyError: 'sig', 'open', 'kc'.
export async function unwrap(w, { tid, me, byPub, kc }) {
  const keys = privates.get(me); if (!keys) no('format', 'unwrap: not a device');
  if (!w || typeof w !== 'object') no('open', 'not a wrap');
  let ct; try { ct = b64u.dec(w.ct); } catch { no('open', 'not a wrap'); }
  if (!(await verify(byPub, 'wrap', { t: tid, s: w.s, e: w.e, to: w.to, by: w.by, h: b64u.enc(await sha256(ct)) }, w.sig))) no('sig', 'the wrap is not signed by its sender');
  if (w.to !== me.did) no('open', 'the wrap is for another device');
  if (ct.length !== WRAP_BYTES || !same(ct.subarray(0, 4), ascii(MAGIC.wrap)) || !(w.s in SCOPE_ID) || ct[4] !== SCOPE_ID[w.s] || !epochOk(w.e) || new DataView(ct.buffer, ct.byteOffset).getUint32(5) !== w.e) no('open', 'the wrap is not laid out as one');
  let opened;
  try {
    const ephPub = ct.subarray(9, 74), eph = await subtle().importKey('raw', ephPub, ECDH, false, []);
    const k = await wrapKey(await agree(keys.dh, eph), ephPub, pointBytes(me.pub.dh), 'decrypt');
    opened = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: ct.subarray(74, 86), additionalData: wrapAad(tid, w.s, w.e, w.to, w.by) }, k, ct.subarray(86)));
  } catch { no('open', 'the wrap does not open'); }
  if (opened.length !== 64) no('open', 'the wrap does not hold a key');
  const key = opened.slice(0, 32), blind = opened.slice(32);
  if (typeof kc !== 'string' || kc.length !== CHARS.kc || (await check(concat(key, blind))) !== kc) no('kc', 'the key and its blind key are not the ones the log names');
  return { key, blind };
}

/* ----------------------------------------- a box for one device (B2) ----------------------------------------- */
// What an admin's device shares with one freelancer's or guest's device (js/org/shares.js): a key of 32 bytes, sealed to
// that device's ECDH key as a wrap is (§6.4), with `aad` bound in. ephemeral public key (65) | nonce (12) | AES-GCM.
export async function sealFor({ toDh, bytes, aad }) {
  if (!isBytes(bytes) || typeof aad !== 'string') no('format', 'sealFor: bad arguments');
  const toPub = pointBytes(toDh), theirs = await publicKey(toDh, ECDH);
  const eph = await subtle().generateKey(ECDH, false, ['deriveBits']), ephPub = new Uint8Array(await subtle().exportKey('raw', eph.publicKey)), nonce = random(12);
  const k = await aes(await hkdf(await agree(eph.privateKey, theirs), await sha256(concat(ephPub, toPub)), INFO.share, 32), 'encrypt');
  return b64u.enc(concat(ephPub, nonce, new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce, additionalData: utf8(aad) }, k, bytes))));
}
// Opens a box sealed for `me`. KeyError 'open' for anything else.
export async function openFor(me, box, aad) {
  const keys = privates.get(me); if (!keys || typeof aad !== 'string') no('format', 'openFor: not a device');
  try {
    const ct = b64u.dec(box), ephPub = ct.subarray(0, 65), eph = await subtle().importKey('raw', ephPub, ECDH, false, []);
    const k = await aes(await hkdf(await agree(keys.dh, eph), await sha256(concat(ephPub, pointBytes(me.pub.dh))), INFO.share, 32), 'decrypt');
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: ct.subarray(65, 77), additionalData: utf8(aad) }, k, ct.subarray(77)));
  } catch { return no('open', 'the box does not open'); }
}

/* -------------------------------------------------- safety codes -------------------------------------------------- */
// 25 digits in five groups: group i is the 16-bit number at bytes 2i and 2i+1 of SHA-256('vdex-org safety v1\n' + tid
// + '\n' + did), high byte first, written as 5 digits. §6.5.
export async function safetyCode(tid, did) {
  if (typeof tid !== 'string' || typeof did !== 'string') no('format', 'safetyCode: bad arguments');
  const h = await sha256(utf8(INFO.safety + '\n' + tid + '\n' + did)), out = [];
  for (let i = 0; i < 5; i++) out.push(String((h[2 * i] << 8) | h[2 * i + 1]).padStart(5, '0'));
  return out.join(' ');
}

/* ------------------------------------- keys that travel: recovery and the link ------------------------------------- */
// A bundle (VXB1) and a package (VXP1) are laid out alike, 112 bytes: magic (4) | salt (16) | nonce (12) |
// AES-256-GCM(key = HKDF(secret, salt, info), d of sign (32) ‖ d of dh (32)) (64 + tag 16). No additional data.
const SEALED_BYTES = 112;
async function sealPair(magic, info, secret, dSign, dDh) {
  const salt = random(16), nonce = random(12), k = await aes(await hkdf(secret, salt, info, 32), 'encrypt');
  return concat(ascii(magic), salt, nonce, new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, k, concat(dSign, dDh))));
}
// Opens one and proves the numbers inside are the private halves of `pub`, the keys the log names (paired(), above).
// Everything that fails is KeyError('open').
async function openPair(magic, info, secret, sealed, pub, did) {
  try {
    const p = pubOf(pub), b = bytesOf(sealed);
    if (b.length !== SEALED_BYTES || !same(b.subarray(0, 4), ascii(magic))) no('open');
    const k = await aes(await hkdf(secret, b.subarray(4, 20), info, 32), 'decrypt');
    const d = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b.subarray(20, 32) }, k, b.subarray(32)));
    if (d.length !== 64) no('open');
    const keys = { sign: await privateKey(b64u.enc(d.subarray(0, 32)), p.sign, ECDSA), dh: await privateKey(b64u.enc(d.subarray(32)), p.dh, ECDH) };
    const me = device(did, p, keys);
    if (!(await paired(me))) no('open');
    return me;
  } catch (e) { return no('open', 'it does not open, or its keys are not the ones the log names'); }
}
// The recovery secret: 20 random bytes, shown as 32 characters of Crockford base32 in 8 groups of 4.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const toCrockford = bytes => { let bits = 0n; for (const b of bytes) bits = (bits << 8n) | BigInt(b); let s = ''; for (let i = 0; i < 32; i++) { s = CROCKFORD[Number(bits & 31n)] + s; bits >>= 5n; } return s; };
const fromCrockford = text => { let bits = 0n; for (const c of text) bits = (bits << 5n) | BigInt(CROCKFORD.indexOf(c)); const out = new Uint8Array(20); for (let i = 19; i >= 0; i--) { out[i] = Number(bits & 255n); bits >>= 8n; } return out; };
const grouped = s => s.match(/.{4}/g).join(' ');
// What a person typed, as the secret is written: any spacing, hyphens and case; O read as 0, I and L as 1. null for
// anything that is not 32 characters of the alphabet.
export function readSecret(text) {
  if (typeof text !== 'string') return null;
  const s = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === 32 && [...s].every(c => CROCKFORD.includes(c)) ? grouped(s) : null;
}
// `kc` is the key check of the secret, for the log (genesis and `recovery` entries).
export async function newRecovery() {
  const secret = random(20), sign = await pair(ECDSA), dh = await pair(ECDH);
  const bundle = await sealPair(MAGIC.bundle, INFO.recovery, secret, b64u.dec(sign.jwk.d), b64u.dec(dh.jwk.d));
  return { secret: grouped(toCrockford(secret)), pub: { sign: sign.pub, dh: dh.pub }, kc: await check(secret), bundle: b64u.enc(bundle) };
}
// pub: the log's `recovery` ({ sign, dh }, and `kc` where given: then the secret must match it too).
export async function openRecovery(secret, bundle, pub) {
  const typed = readSecret(secret); if (!typed) no('open', 'not a recovery key');
  const raw = fromCrockford(typed.replace(/ /g, ''));
  if (pub && pub.kc !== undefined && (await check(raw)) !== pub.kc) no('open', 'not this team\'s recovery key');
  return openPair(MAGIC.bundle, INFO.recovery, raw, bundle, pub, 'recovery');
}
// A join link (§6.7): the keys of one invitation, their package for the server, and the address the admin sends.
// The link's secret is in the fragment only: utf8(tid) (24) ‖ utf8(mid) (18) ‖ secret (16), as b64u.
const LINK_ORIGIN = 'https://vdex.crowmade.app/index.html';
export async function newLink({ tid, mid }) {
  if (!TID.test(tid) || !MID.test(mid)) no('format', 'newLink: bad arguments');
  const secret = random(16), sign = await pair(ECDSA), dh = await pair(ECDH), pub = { sign: sign.pub, dh: dh.pub };
  const pack = await sealPair(MAGIC.pack, INFO.link, secret, b64u.dec(sign.jwk.d), b64u.dec(dh.jwk.d));
  const keys = { sign: await privateKey(sign.jwk.d, pub.sign, ECDSA), dh: await privateKey(dh.jwk.d, pub.dh, ECDH) };
  return { url: LINK_ORIGIN + HASH.link + b64u.enc(concat(utf8(tid), utf8(mid), secret)), pub, pack: b64u.enc(pack), device: device('link:' + mid, pub, keys) };
}
// The fragment of a join link (with or without its '#'): null for anything else, '#team=start' and '#team=join' too.
export function readLink(fragment) {
  if (typeof fragment !== 'string') return null;
  const f = fragment.startsWith('#') ? fragment : '#' + fragment;
  if (!f.startsWith(HASH.link)) return null;
  let b; try { b = b64u.dec(f.slice(HASH.link.length)); } catch { return null; }
  if (b.length !== 58) return null;
  const text = String.fromCharCode(...b.subarray(0, 42)), tid = text.slice(0, 24), mid = text.slice(24);
  return TID.test(tid) && MID.test(mid) ? { tid, mid, secret: b.slice(42) } : null;
}
export async function openLink(secret, pack, pub, mid) {
  if (!MID.test(mid)) no('open', 'not a member id');
  let raw; try { raw = bytesOf(secret); } catch { raw = null; }
  if (!raw || raw.length !== 16) no('open', 'not a link\'s secret');
  return openPair(MAGIC.pack, INFO.link, raw, pack, pub, 'link:' + mid);
}

/* ---------------------------------------- the activity log's boxes (B2, idea 9) ---------------------------------------- */
// A box is sealed to a P-256 ECDH public key and opens only with its private half: magic (4) | n (u32 BE, 4) | ephemeral
// public key (65) | nonce (12) | AES-256-GCM(plain). key = HKDF-SHA-256(ECDH(ephemeral, recipient), salt = SHA-256(
// ephemeral pub ‖ recipient pub), info). `aad` (text) names the team and what the box is for, so a box is never taken for
// another. An activity entry is a box to the team's activity key (n: that key's number); the key ring is a box to one
// admin device's `dh` key. The activity key's check `kc` is the first 22 characters of the hash of its public key.
const BOX_HEAD = 4 + 4 + 65 + 12;
export async function actKc(pub) { return b64u.enc(await sha256(pointBytes(pub))).slice(0, CHARS.kc); }
export async function newActKey() { const p = await pair(ECDH); return { pub: p.pub, d: p.jwk.d, kc: await actKc(p.pub) }; }
export async function boxSeal({ magic, n, to, info, aad, plain }) {
  if (typeof magic !== 'string' || magic.length !== 4 || !epochOk(n) || typeof info !== 'string' || typeof aad !== 'string' || !isBytes(plain)) no('format', 'boxSeal: bad arguments');
  const toPub = pointBytes(to), theirs = await publicKey(to, ECDH);
  const eph = await subtle().generateKey(ECDH, false, ['deriveBits']), ephPub = new Uint8Array(await subtle().exportKey('raw', eph.publicKey)), nonce = random(12);
  const k = await aes(await hkdf(await agree(eph.privateKey, theirs), await sha256(concat(ephPub, toPub)), info, 32), 'encrypt');
  const head = new Uint8Array(8); head.set(ascii(magic)); new DataView(head.buffer).setUint32(4, n);
  return concat(head, ephPub, nonce, new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce, additionalData: utf8(aad) }, k, plain)));
}
// The number a box names (its key's), or 0 for what is not a box with that magic.
export const boxN = (sealed, magic) => (isBytes(sealed) && sealed.length > BOX_HEAD + 16 && same(sealed.subarray(0, 4), ascii(magic)) ? new DataView(sealed.buffer, sealed.byteOffset).getUint32(4) : 0);
// Opens a box with a device's own `dh` key (`me`, a Device) or with an activity key (`key`: { d, pub }). KeyError 'open'.
export async function boxOpen(sealed, { magic, info, aad, me, key }) {
  if (!boxN(sealed, magic)) no('open', 'not a box');
  try {
    const mine = me ? (privates.get(me) || no('format', 'boxOpen: not a device')).dh : await privateKey(key.d, key.pub, ECDH), toPub = pointBytes(me ? me.pub.dh : key.pub);
    const ephPub = sealed.subarray(8, 73), eph = await subtle().importKey('raw', ephPub, ECDH, false, []);
    const k = await aes(await hkdf(await agree(mine, eph), await sha256(concat(ephPub, toPub)), info, 32), 'decrypt');
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: sealed.subarray(73, 85), additionalData: utf8(aad) }, k, sealed.subarray(BOX_HEAD)));
  } catch (e) { return no('open', 'the box does not open'); }
}
