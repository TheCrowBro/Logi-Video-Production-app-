// Vdex for Organisations: sealing and opening records, chat messages and file chunks (docs/organisations-design.md
// §8.3, §9.2, §9.6, §25.2). Pure: Web Crypto only, no storage, no clock; what a device holds comes in through `ctx`.
//
// A sealed record (VXR1) or message (VXM1), all sizes in bytes:
//   magic (4) | flags (1) | scope id (1) | epoch (u32 BE, 4) | nonce (12) | AES-256-GCM ciphertext … | tag (16)
//   key  = HKDF-SHA-256(K[scope][epoch], no salt, 'vdex-org rec key v1' | 'vdex-org msg key v1')
//   aad  = utf8(canon({ t, k, v, f }))  for a record;  utf8(canon({ t, room, id, v, f }))  for a message
//   text = utf8(canon(inner)) | 0x80 | 0x00 … up to the padded size (one of padSizes(), counted sealed)
// Opening returns the inner only after every step of §8.3 has passed, and nothing before: each failure is an
// EnvelopeError with a code of REFUSED. Which step each line below is, is written beside it.
//
// What an item says about history (the log's hash at the head it names, the version it replaces, the message it
// follows) is its writer's word, not the server's. So the writer's signature is checked before any of it is looked at,
// and where it does not fit what this device holds the error carries `by`: the id of the device that signed it.
import { MAGIC, INFO, FLAGS, SCOPES, SCOPE_ID, LIMITS, ENVELOPE_V, LIST_KIND, SINGLE_KIND, REFUSED, padSizes, padTo, scopeOfKind, scopeOfRoom, mayWriteKind, mayPost } from './proto.js';
import { b64u, utf8, canon, sha256, blindOf, verify } from './keys.js';
import { memberOf, roleOf, scopesOf } from './log.js';
import { check } from './shape.js';

export class EnvelopeError extends Error {
  constructor(code, detail) { super(detail ? code + ': ' + detail : code); this.name = 'EnvelopeError'; this.code = REFUSED.includes(code) ? code : 'format'; this.detail = detail || ''; }
}
const no = (code, detail) => { throw new EnvelopeError(code, detail); };
// A signed item that names another history than this device holds: refused like any other, and it says who signed it.
const differs = (code, detail, by) => { const e = new EnvelopeError(code, detail); e.by = by; throw e; };
const subtle = () => globalThis.crypto.subtle;
const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));

/* ---------------------------------------------------- shapes ---------------------------------------------------- */
const HEADER = 22, TAG = 16;
const DID = /^d_[A-Za-z0-9_-]{22}$/, TID = /^t_[A-Za-z0-9_-]{22}$/, MID = /^m_[A-Za-z0-9_-]{16}$/, ID22 = /^[A-Za-z0-9_-]{22}$/, PV = /^[A-Za-z0-9_-]{16}$/, SIG = /^[A-Za-z0-9_-]{86}$/, FID = /^[A-Za-z0-9_-]{1,64}$/;
const isBytes = v => Object.prototype.toString.call(v) === '[object Uint8Array]';
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const str = (v, re) => typeof v === 'string' && re.test(v);
const whole = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const keysAre = (o, need, may = []) => isObj(o) && need.every(k => has(o, k)) && Object.keys(o).every(k => need.includes(k) || may.includes(k));
const bytesOf = v => { if (isBytes(v)) return v; try { return b64u.dec(v); } catch { return no('format', 'not bytes'); } };
const ascii = text => Uint8Array.from(text, c => c.charCodeAt(0));
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const decoder = new TextDecoder('utf-8', { fatal: true });
// A record's id: `<kind>:<id>`. The kind is everything before the first colon; a kind with one record has a fixed id.
const ridParts = rid => { const at = typeof rid === 'string' ? rid.indexOf(':') : -1; return at < 1 || rid.length - at - 1 < 1 || rid.length > 200 ? null : { kind: rid.slice(0, at), id: rid.slice(at + 1) }; };
const SINGLE = Object.values(SINGLE_KIND), LISTED = Object.values(LIST_KIND);
const ridOk = ({ kind, id }, rid) => (SINGLE.some(r => r.startsWith(kind + ':')) ? SINGLE.includes(rid) || (kind === 'team' && id === 'main') : true);

/* ----------------------------------------------- sealing and opening ----------------------------------------------- */
const sealKey = async (root, info, usage) => {
  const bits = await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(info) }, await subtle().importKey('raw', root, 'HKDF', false, ['deriveBits']), 256);
  return subtle().importKey('raw', bits, 'AES-GCM', false, [usage]);
};
const ringKey = (ring, scope, epoch) => { const r = isObj(ring) && has(ring, scope) ? ring[scope] : null, k = r && isObj(r.keys) && has(r.keys, epoch) ? r.keys[epoch] : null; return isBytes(k) && k.length === 32 && isBytes(r.blind) && r.blind.length === 32 ? { key: k, blind: r.blind } : null; };
// The newest key this device holds for a scope: what it seals with.
const newest = (ring, scope) => { const r = isObj(ring) && has(ring, scope) && isObj(ring[scope].keys) ? ring[scope] : null, e = r ? Math.max(0, ...Object.keys(r.keys).map(Number).filter(n => whole(n, 1))) : 0; return e && ringKey(ring, scope, e) ? e : no('epoch', 'no key for ' + scope); };
const newestOr0 = (ring, scope) => { try { return newest(ring, scope); } catch { return 0; } };
// The canonical text of what is about to be signed or sealed; what has no canonical text is refused as a shape.
const plainText = inner => { try { return utf8(canon(inner)); } catch { return no('shape', 'not plain, well-formed data'); } };
// Text as it can be written: half a character pair (a cut emoji) becomes U+FFFD, as an encoder would write it.
const wellFormed = v => (typeof v === 'string' && /\p{Cs}/u.test(v) ? v.replace(/\p{Cs}/gu, '\uFFFD') : v);
const headOk = head => (isObj(head) && whole(head.n) && str(head.h, /^[A-Za-z0-9_-]{43}$/) ? head : no('format', 'not a head'));

async function seal(magic, info, max, root, scope, epoch, flags, aad, inner) {
  const plain = plainText(inner), size = padTo(plain.length, max);
  if (!size) no('size', 'too large to seal');
  const padded = new Uint8Array(size - HEADER - TAG); padded.set(plain); padded[plain.length] = 0x80;
  const out = new Uint8Array(size), nonce = random(12);
  out.set(ascii(magic)); out[4] = flags; out[5] = SCOPE_ID[scope]; new DataView(out.buffer).setUint32(6, epoch); out.set(nonce, 10);
  out.set(new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce, additionalData: utf8(canon(aad)) }, await sealKey(root, info, 'encrypt'), padded)), HEADER);
  return b64u.enc(out);
}
// Step 1: the header parses, the size is one a sealed thing may have, the server's row says what the header says. Only
// a message may carry the room flag (B2), and only a booking's (step 3).
function header(magic, max, item) {
  const ct = bytesOf(item.ct);
  if (ct.length < HEADER + TAG + 1 || !sameBytes(ct.subarray(0, 4), ascii(magic))) no('format', 'magic');
  if (!padSizes(max).includes(ct.length)) no('size', 'not a size a sealed thing may have');
  const flags = ct[4], scope = SCOPES[ct[5]], epoch = new DataView(ct.buffer, ct.byteOffset).getUint32(6);
  if (scope === undefined || (flags & ~(FLAGS.gone | (magic === MAGIC.msg ? FLAGS.room : 0))) || epoch < 1) no('format', 'header');
  if (item.e !== epoch || item.f !== flags) no('format', 'the row and the header disagree');
  return { ct, flags, scope, epoch, gone: !!(flags & FLAGS.gone), keyed: !!(flags & FLAGS.room) };
}
// A booking room's own key (B2, December; §9.1): HKDF of the Bookings key of an epoch, named by the room. A freelancer or
// guest the booking is shared with is given it (shares.js) for every epoch, and so reads that room and no other: the
// key of one room opens nothing else, and the Bookings key cannot be worked back from it.
export async function roomKeyOf(bookingsKey, room) {
  if (!isBytes(bookingsKey) || bookingsKey.length !== 32 || scopeOfRoom(room) !== 'bookings') no('format', 'roomKeyOf: bad arguments');
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(INFO.room + '\n' + room) }, await subtle().importKey('raw', bookingsKey, 'HKDF', false, ['deriveBits']), 256));
}
// The key a message is sealed with: the scope's, or (the room flag) the room's own, worked out from the Bookings key
// where this device holds it, else one it was given (`roomKey(room, epoch)` → 32 bytes, from its shares).
async function keyFor(ring, scope, epoch, keyed, room, roomKey) {
  const k = ringKey(ring, scope, epoch);
  if (!keyed) return k ? k.key : null;
  if (k) return roomKeyOf(k.key, room);
  const given = typeof roomKey === 'function' ? await roomKey(room, epoch) : null;
  return isBytes(given) && given.length === 32 ? given : null;
}
// Step 1, the rest: the scope's key for that epoch is in the ring, the tag checks, the text is one canonical inner.
async function open(h, info, ring, aad, roomKey = null) {
  const key = await keyFor(ring, h.scope, h.epoch, h.keyed, aad.room, roomKey), k = h.keyed ? null : ringKey(ring, h.scope, h.epoch);
  if (!key) no('epoch', 'no key for that scope and epoch');
  let padded; try { padded = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: h.ct.subarray(10, HEADER), additionalData: utf8(canon(aad)) }, await sealKey(key, info, 'decrypt'), h.ct.subarray(HEADER))); } catch { no('format', 'the tag does not check'); }
  let end = padded.length - 1; while (end >= 0 && padded[end] === 0) end--;
  if (end < 0 || padded[end] !== 0x80) no('format', 'padding');
  let inner, text; try { text = decoder.decode(padded.subarray(0, end)); inner = JSON.parse(text); if (!isObj(inner) || canon(inner) !== text) throw 0; } catch { no('format', 'not one canonical inner'); }
  return { inner, blind: k ? k.blind : null };
}
// Steps 4 and 5, shared: the writer was a device at the number it names, by this device's own log, and signed the item
// (`purpose`: 'rec' or 'msg'); it held the scope there and sealed with that head's epoch. `fits`: the hash it names for
// that number is this device's. The caller refuses one that does not fit after its own checks of step 4, with differs().
async function writer(inner, h, ctx, purpose) {
  const state = await ctx.stateAt(inner.hn);
  if (!state) no('ahead', 'it names a head this device does not have');
  const mid = memberOf(state, inner.by);
  if (!mid) no('writer', 'not a device at that head');
  const sign = state.members[mid].devices[inner.by].sign;
  if (!(await verify(sign, purpose, inner, inner.sig))) no('sig');                                      // 5: before anything it says about history
  // (a booking's message sealed with its room's key may come from a freelancer it is shared with: they hold the room's
  // key, never the scope's; the server lets them post only in a room shared with them, B2)
  if (!scopesOf(state, inner.by).includes(h.scope) && !(h.keyed && roleOf(state, inner.by) === 'freelancer')) no('writer', 'the writer did not hold the scope');
  if (state.scopes[h.scope].e !== h.epoch) no('writer', 'not the epoch of the head it names');
  const head = ctx.headAt ? await ctx.headAt(inner.hn) : state.head;
  return { state, mid, role: roleOf(state, inner.by), sign, fits: state.n === inner.hn && typeof head === 'string' && head === state.head && head.slice(0, 22) === inner.hh };
}

/* ---------------------------------------------------- records ---------------------------------------------------- */
const REC_KEYS = ['v', 't', 'rid', 'ver', 'pv', 'by', 'at', 'hn', 'hh', 'sig'];
// A body as it may be sealed and as it may be shown: the kind's shape, and for a thing of a list its own id.
function bodyOf(parts, body) {
  const res = check(parts.kind, body);
  if (!res.ok) no('shape', res.why);
  if (LISTED.includes(parts.kind) && res.body.id !== parts.id) no('shape', 'the body is not the record its id names');
  return res.body;
}
// sealRecord(…) → { s, k, ver, e, f, ct }. body null: a tombstone. `ct` is b64u. EnvelopeError: 'size', 'epoch';
// and for what no reader would take ('kind', 'shape', 'format'), so that it is never sent.
export async function sealRecord({ tid, me, head, ring, rid, ver, pv, body, at }) {
  const parts = ridParts(rid), scope = parts && scopeOfKind(parts.kind);
  if (!parts) no('format', 'rid');
  if (!scope) no('kind', 'no such kind');
  if (!str(tid, TID) || !me || !str(me.did, DID) || typeof me.sign !== 'function' || !whole(ver, 1) || !whole(at) || !(ver === 1 ? pv === '' : str(pv, PV)) || !ridOk(parts, rid)) no('format', 'sealRecord: bad arguments');
  headOk(head);
  const gone = body === null || body === undefined, e = newest(ring, scope), k = ringKey(ring, scope, e), flags = gone ? FLAGS.gone : 0;
  const inner = { v: ENVELOPE_V, t: tid, rid, ver, pv, by: me.did, at, hn: head.n, hh: head.h.slice(0, 22), ...(gone ? {} : { body: bodyOf(parts, body) }) };
  plainText(inner);
  inner.sig = await me.sign('rec', inner);
  const blind = await blindOf(k.blind, rid);
  return { s: scope, k: blind, ver, e, f: flags, ct: await seal(MAGIC.rec, INFO.rec, LIMITS.recordSealed, k.key, scope, e, flags, { t: tid, k: blind, v: ver, f: flags }, inner) };
}
// A team template (B4a, idea 13) is changed or deleted only by its maker or an admin, on every reader, not only in the
// page: its first version is written by the member it names as its maker (`by`); a later one names the same maker as
// the version this device holds, and is written by that member or an admin; a deletion likewise. (`held.maker`: the
// maker of the version this device holds, when it holds one.)
async function makerOk(inner, w, gone, held) {
  const maker = held && typeof held.maker === 'string' ? held.maker : '', admin = w.role === 'admin';
  if (gone) { if (maker && !admin && w.mid !== maker) no('writer', 'only its maker or an admin deletes a template'); return; }
  const by = isObj(inner.body) ? inner.body.by : undefined;
  if (typeof by !== 'string' || (inner.ver === 1 && by !== w.mid) || (maker && by !== maker) || (!admin && by !== w.mid)) no('writer', 'only its maker or an admin changes a template');
}
// openRecord(row, ctx) → inner, with its body cleaned. ctx = { tid, ring, stateAt(n), headAt(n), floor(k), held(k) }
// (each may answer at once or with a Promise).
export async function openRecord(item, ctx) {
  if (!isObj(item) || !isObj(ctx) || !str(ctx.tid, TID) || !str(item.k, ID22) || !whole(item.ver, 1)) no('format', 'openRecord: bad arguments');
  const h = header(MAGIC.rec, LIMITS.recordSealed, item);                                             // 1
  if (item.s !== h.scope) no('format', 'the row and the header disagree');                            // 1
  const { inner, blind } = await open(h, INFO.rec, ctx.ring, { t: ctx.tid, k: item.k, v: item.ver, f: h.flags }); // 1
  if (!keysAre(inner, REC_KEYS, ['body']) || inner.v !== ENVELOPE_V || !whole(inner.ver, 1) || !whole(inner.at) || !whole(inner.hn) || !str(inner.hh, ID22) || !str(inner.by, DID) || !str(inner.sig, SIG)
    || !(inner.ver === 1 ? inner.pv === '' : str(inner.pv, PV))) no('format', 'inner');                 // 2
  const parts = ridParts(inner.rid);
  if (!parts || !ridOk(parts, inner.rid)) no('format', 'rid');                                        // 2
  if (inner.t !== ctx.tid) no('format', 'another team');                                              // 2
  if ((await blindOf(blind, inner.rid)) !== item.k) no('format', 'not the record it is filed as');   // 2
  if (inner.ver !== item.ver) no('format', 'not the version it is filed as');                         // 2
  if (h.gone !== !has(inner, 'body')) no('format', 'the tombstone flag and the body are out of step'); // 2
  if (scopeOfKind(parts.kind) !== h.scope) no('kind', 'the kind does not live in that scope');        // 3
  const w = await writer(inner, h, ctx, 'rec');                                                       // 4, 5
  if (!mayWriteKind(w.role, parts.kind)) no('writer', 'the writer may not write that kind');          // 4
  if (parts.kind === 'dev' && parts.id !== inner.by) no('writer', 'a device record is written by its device'); // 4
  if (parts.kind === 'ttpl') await makerOk(inner, w, h.gone, await ctx.held(item.k));                // 4 (B4a: a template's maker)
  if (parts.kind === 'avail' && parts.id !== w.mid && w.role !== 'admin') no('writer', 'a person\'s days are written by them, or by an admin'); // 4 (B4b)
  if (parts.kind === 'appr' && w.role === 'freelancer' && (h.gone || !isObj(inner.body) || inner.body.mid !== w.mid)) no('writer', 'a freelancer writes only their own requests'); // 4 (B4b)
  // (Team Budget) A claim's id begins with its claimant's member id: only they, or an admin (to mark it paid), write or delete it.
  if (parts.kind === 'claim' && ((!h.gone && (!isObj(inner.body) || !parts.id.startsWith(inner.body.mid + '.'))) || (w.role !== 'admin' && !parts.id.startsWith(w.mid + '.')))) no('writer', 'a claim is written by its claimant, or by an admin'); // 4
  if (!w.fits) differs('writer', 'head', inner.by);                                                   // 4
  if (!(inner.ver > (Number(await ctx.floor(item.k)) || 0))) no('replay', 'not newer than what this device has seen'); // 6
  const held = await ctx.held(item.k);
  if (held && inner.hn < held.hn) no('stale-head', 'it names an older head than the version held');   // 7
  if (held && held.ver === inner.ver - 1 && inner.pv !== (await pvOf(held.ct))) differs('chain', 'it does not replace the version this device holds', inner.by); // 8
  if (!h.gone) inner.body = bodyOf(parts, inner.body);                                                // 9
  return inner;
}

/* ---------------------------------------------------- messages ---------------------------------------------------- */
const MSG_KEYS = ['v', 't', 'room', 'id', 'ver', 'after', 'by', 'mid', 'at', 'hn', 'hh', 'sig'], MSG_MAY = ['text', 'mentions', 'files', 'reply', 'edited', 'sys'];
const FILE_KEYS = ['fid', 'name', 'type', 'size', 'n', 'key', 'nonce'], FILE_MAY = ['thumb', 'w', 'h', 'secs', 'z', 'raw', 'hash'];
const afterOk = a => Array.isArray(a) && a.length === 3 && whole(a[0]) && (a[0] === 0 ? a[1] === '' && a[2] === '' : str(a[1], ID22) && str(a[2], MID));
const chars = text => (text.length <= LIMITS.messageText ? text.length : [...text].length); // characters, not UTF-16 units
// A message's own shape: text, mentions, files and the rest within the limits of §9.2 (the tombstone has none of them).
function messageShape(inner, gone) {
  const bad = what => no('shape', what);
  if (gone) { if (MSG_MAY.some(k => has(inner, k))) bad('a deleted message carries nothing'); return; }
  if (typeof inner.text !== 'string' || chars(inner.text) > LIMITS.messageText) bad('text');
  if (!Array.isArray(inner.mentions) || inner.mentions.length > LIMITS.mentions || !inner.mentions.every(m => str(m, MID)) || new Set(inner.mentions).size !== inner.mentions.length) bad('mentions');
  if (!Array.isArray(inner.files) || inner.files.length > LIMITS.messageFiles) bad('files');
  let thumbs = 0;
  for (const f of inner.files) {
    if (!keysAre(f, FILE_KEYS, FILE_MAY) || !str(f.fid, FID) || typeof f.name !== 'string' || f.name.length > LIMITS.fileName || typeof f.type !== 'string' || f.type.length > 100
      || !whole(f.size) || f.size > LIMITS.fileBytes || !whole(f.n, 1) || f.n > LIMITS.fileChunks || !str(f.key, /^[A-Za-z0-9_-]{43}$/) || !str(f.nonce, /^[A-Za-z0-9_-]{11}$/)) bad('file');
    if (has(f, 'thumb')) { if (typeof f.thumb !== 'string') bad('thumb'); thumbs += f.thumb.length; }
    for (const k of ['w', 'h']) if (has(f, k) && !(whole(f[k], 1) && f[k] <= 100000)) bad('file');
    if (has(f, 'secs') && !(typeof f.secs === 'number' && Number.isFinite(f.secs) && f.secs >= 0)) bad('file');
    // Make smaller (§9.6.1): packed without loss, with the size unpacked (never above a file's most); the hash of what the person gets back
    if (has(f, 'z') !== has(f, 'raw') || (has(f, 'z') && !(f.z === 'deflate' && whole(f.raw) && f.raw <= LIMITS.fileBytes)) || (has(f, 'hash') && !str(f.hash, /^[A-Za-z0-9_-]{43}$/))) bad('file');
  }
  if (thumbs > Math.ceil(LIMITS.thumbsBytes * 4 / 3) + 100 * LIMITS.messageFiles) bad('thumbs'); // 30,000 bytes as text, with room for each one's prefix
  if (has(inner, 'reply') && !str(inner.reply, ID22)) bad('reply');
  if (has(inner, 'sys') && !str(inner.sys, /^[a-z][a-z0-9-]{0,39}$/)) bad('sys');
  if (inner.ver === 1 ? has(inner, 'edited') : !(keysAre(inner.edited, ['by', 'at']) && str(inner.edited.by, MID) && whole(inner.edited.at))) bad('edited');
}
// sealMessage(…) → { room, id, ver, e, f, ct }. gone: a deletion. `mid` is the message's author (in an edit or a
// deletion, the author of the version before; never the editor). EnvelopeError: 'size', 'epoch', 'kind', 'shape', 'format'.
// `keyed` (B2): a booking's message sealed with its room's own key (FLAGS.room), once every device of the team reads it
// (ROOM_READS). One who holds no Bookings key (a freelancer) names the epoch (`epoch`: the scope's at `head`) and gives
// the room's key for it (`roomKey(room, epoch)`).
export async function sealMessage({ tid, me, head, ring, room, id, ver, after, mid, text: msgText, mentions, files, reply, edited, gone, sys, at, keyed = false, epoch = 0, roomKey = null }) {
  const scope = scopeOfRoom(room);
  if (!scope) no('kind', 'no such room');
  if (keyed && scope !== 'bookings') no('kind', 'only a booking\'s room has a key of its own');
  if (!str(tid, TID) || !me || !str(me.did, DID) || typeof me.sign !== 'function' || !str(id, ID22) || !whole(ver, 1) || !whole(at) || !str(mid, MID) || !afterOk(after)) no('format', 'sealMessage: bad arguments');
  headOk(head);
  const e = keyed && !ringKey(ring, scope, newestOr0(ring, scope)) ? (whole(epoch, 1) ? epoch : no('epoch', 'no key for ' + scope)) : newest(ring, scope), flags = (gone ? FLAGS.gone : 0) | (keyed ? FLAGS.room : 0);
  const key = await keyFor(ring, scope, e, keyed, room, roomKey); if (!key) no('epoch', 'no key for ' + scope);
  const inner = { v: ENVELOPE_V, t: tid, room, id, ver, after: [...after], by: me.did, mid, at, hn: head.n, hh: head.h.slice(0, 22),
    ...(gone ? {} : { text: msgText === undefined ? '' : wellFormed(msgText), mentions: mentions === undefined ? [] : mentions,
      files: files === undefined ? [] : Array.isArray(files) ? files.map(f => (isObj(f) ? { ...f, name: wellFormed(f.name), type: wellFormed(f.type) } : f)) : files,
      ...(reply === undefined || reply === null ? {} : { reply }), ...(edited === undefined || edited === null ? {} : { edited }), ...(sys === undefined || sys === null ? {} : { sys }) }) };
  messageShape(inner, !!gone);
  plainText(inner);
  inner.sig = await me.sign('msg', inner);
  return { room, id, ver, e, f: flags, ct: await seal(MAGIC.msg, INFO.msg, LIMITS.messageSealed, key, scope, e, flags, { t: tid, room, id, v: ver, f: flags }, inner) };
}
// openMessage(row, ctx) → inner. The row is the server's { room, seq, id, ver, mid, e, f, ct }; ctx adds to a
// record's: heldAt(room, seq) → { id, mid } | null (that part is fetched and nothing is there) | undefined (not
// fetched), heldMsg(id) → { ver, mid, after } | null, floorMsg(id) → ver. 'hole': fetch that part again, then open again.
export async function openMessage(item, ctx) {
  if (!isObj(item) || !isObj(ctx) || !str(ctx.tid, TID) || typeof item.room !== 'string' || !str(item.id, ID22) || !whole(item.ver, 1)) no('format', 'openMessage: bad arguments');
  const h = header(MAGIC.msg, LIMITS.messageSealed, item);                                            // 1
  const { inner } = await open(h, INFO.msg, ctx.ring, { t: ctx.tid, room: item.room, id: item.id, v: item.ver, f: h.flags }, ctx.roomKey); // 1
  if (!keysAre(inner, MSG_KEYS, MSG_MAY) || inner.v !== ENVELOPE_V || !str(inner.id, ID22) || !whole(inner.ver, 1) || !whole(inner.at) || !whole(inner.hn) || !str(inner.hh, ID22) || !str(inner.by, DID)
    || !str(inner.mid, MID) || !str(inner.sig, SIG) || !afterOk(inner.after) || typeof inner.room !== 'string' || !whole(item.seq, 1)) no('format', 'inner'); // 2
  if (inner.t !== ctx.tid) no('format', 'another team');                                              // 2
  if (inner.room !== item.room) no('format', 'not the room it is filed in');                          // 2
  if (inner.id !== item.id) no('format', 'not the message it is filed as');                           // 2
  if (inner.ver !== item.ver) no('format', 'not the version it is filed as');                         // 2
  if (h.gone !== !(has(inner, 'text') || has(inner, 'files'))) no('format', 'the tombstone flag and the text are out of step'); // 2
  if (scopeOfRoom(inner.room) !== h.scope) no('kind', 'the room is not sealed with that scope');      // 3
  if (h.keyed && h.scope !== 'bookings') no('kind', 'only a booking\'s room has a key of its own');   // 3 (B2)
  const w = await writer(inner, h, ctx, 'msg');                                                       // 4, 5
  // …the author is the signer's member, or, in an edit or a deletion, the signer's member is the author or the admin;
  if (!mayPost(w.role)) no('writer', 'a guest sends no message');                                    // 4 (B2)
  if (inner.ver === 1 ? inner.mid !== w.mid : inner.mid !== w.mid && w.role !== 'admin') no('writer', 'not the author, and not the admin'); // 4 (§9.5)
  if (inner.mid !== item.mid) no('writer', 'not the author it is filed under');                       // 4
  if (has(inner, 'edited') && isObj(inner.edited) && inner.edited.by !== w.mid) no('writer', 'edited by another than its signer'); // 4
  if (!w.fits) differs('writer', 'head', inner.by);                                                   // 4
  if (!(inner.ver > (Number(await ctx.floorMsg(inner.id)) || 0))) no('replay', 'not newer than what this device has seen'); // 6
  // …the author and the place never change between versions;
  const held = await ctx.heldMsg(inner.id);
  if (held && inner.mid !== held.mid) no('writer', 'the author changed between versions');            // §9.2
  if (held && canon(inner.after) !== canon(held.after)) differs('chain', 'the place changed between versions', inner.by); // §9.2
  // …and it names the message before it that its writer held.
  if (!(inner.after[0] < item.seq)) differs('chain', 'it names a message at or after its own place', inner.by); // §9.2
  if (inner.after[0] > 0) {
    const before = await ctx.heldAt(inner.room, inner.after[0]);
    if (before === null) no('hole', 'this device holds nothing where it names a message');             // §9.2 (the server numbers the messages: a place left out is never its writer's word)
    if (before !== undefined && (before.id !== inner.after[1] || before.mid !== inner.after[2])) differs('chain', 'not the message this device holds there', inner.by); // §9.2
  }
  messageShape(inner, h.gone);                                                                        // 9
  return inner;
}

// resealMessage(row, ctx) → { room, id, ver, e, f, ct }: a booking's message sealed with the Bookings key, opened and
// verified as any (openMessage), and sealed again unchanged (the same inner, its writer's own signature) under its
// room's key, at the same epoch and size (B2): so a freelancer or guest it is shared with reads what was written before
// the switch. Only a device that holds the Bookings key can; nobody can change a word of it (the signature is the
// writer's, and every device checks it).
export async function resealMessage(item, ctx) {
  const inner = await openMessage(item, ctx), h = header(MAGIC.msg, LIMITS.messageSealed, item);
  if (h.keyed || h.scope !== 'bookings') no('format', 'not a booking\'s message sealed with the Bookings key');
  const f = h.flags | FLAGS.room, key = await keyFor(ctx.ring, 'bookings', h.epoch, true, item.room, null); if (!key) no('epoch', 'no key for bookings');
  return { room: item.room, id: item.id, ver: item.ver, e: h.epoch, f, ct: await seal(MAGIC.msg, INFO.msg, LIMITS.messageSealed, key, 'bookings', h.epoch, f, { t: ctx.tid, room: item.room, id: item.id, v: item.ver, f }, inner) };
}

/* ------------------------------------------------- versions and files ------------------------------------------------- */
// What a version says of the one it replaces: the first 16 characters of the hash of its sealed bytes.
export async function pvOf(ct) { return b64u.enc(await sha256(bytesOf(ct))).slice(0, 16); }
// A file (§9.6): a key and a nonce prefix of its own, as they ride in the message. Chunk i of n, counted from 0, is
// AES-256-GCM(key, nonce = prefix ‖ u32(i), aad = utf8('vdex-org file v1\n' + fid + '\n' + i + '/' + n)): naming n in
// every chunk means a file cannot be cut short or its chunks swapped unseen. One key seals one file's bytes only.
export function newFile() { return { key: b64u.enc(random(32)), nonce: b64u.enc(random(8)) }; }
async function chunk(file, fid, i, n, usage) {
  const key = isObj(file) ? bytesOf(file.key) : no('format', 'not a file'), prefix = bytesOf(file.nonce);
  if (key.length !== 32 || prefix.length !== 8 || !str(fid, FID) || !whole(n, 1) || n > LIMITS.fileChunks || !whole(i) || i >= n) no('format', 'not a chunk of that file');
  const iv = new Uint8Array(12); iv.set(prefix); new DataView(iv.buffer).setUint32(8, i);
  return { key: await subtle().importKey('raw', key, 'AES-GCM', false, [usage]), params: { name: 'AES-GCM', iv, additionalData: utf8(INFO.file + '\n' + fid + '\n' + i + '/' + n) } };
}
export async function sealChunk(file, fid, i, n, bytes) {
  if (!isBytes(bytes) || bytes.length > LIMITS.chunk) no('size', 'a chunk is at most 4 MiB');
  const c = await chunk(file, fid, i, n, 'encrypt');
  return new Uint8Array(await subtle().encrypt(c.params, c.key, bytes));
}
export async function openChunk(file, fid, i, n, bytes) {
  if (!isBytes(bytes) || bytes.length < TAG || bytes.length > LIMITS.chunkSealed) no('size', 'not a sealed chunk');
  const c = await chunk(file, fid, i, n, 'decrypt');
  try { return new Uint8Array(await subtle().decrypt(c.params, c.key, bytes)); } catch { return no('format', 'the chunk does not open'); }
}
