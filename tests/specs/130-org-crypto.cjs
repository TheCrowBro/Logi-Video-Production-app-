// Vdex for Organisations: keys, wraps, the recovery bundle, the join link, the sealed envelope, and beside them the
// money split, the three-way merge and the shape checks (js/org/keys.js, envelope.js, split.js, merge3.js, shape.js;
// docs/organisations-design.md §6, §8, §9.2, §9.6). The same cases run in Node, in Chromium (through the test page,
// under its Content-Security-Policy) and bundled into workerd, because these files are one for every device and the
// server. Each engine also opens what another made (keys carried as `d` and imported as JWK, wraps, a sealed record,
// a message, a file chunk), and the fixed vectors at the end of this file.
//
// How a check is proven to carry weight: for each step of opening (§8.3, §9.2) a forged or transplanted envelope is
// built here, by this file's own sealing code (raw Web Crypto, written from the design's layout, not from
// envelope.js), so that only that one step stands between it and being opened. It must be refused with that step's
// code, and its twin, the same envelope without the one fault, must open.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { acceptTerms } = require('../helpers.cjs');
const { nodeCopy, inWorkerd } = require('./131-org-log.cjs');
const ROOT = process.env.VDEX_ROOT || path.resolve(__dirname, '../..');
const BASE = process.env.VDEX_URL || 'http://localhost:8123/';
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const MODULES = ['proto', 'keys', 'log', 'shape', 'split', 'merge3', 'envelope'];

// One function with no outside names (see spec 131). arg: { base } or { mods }; `made`: what other engines made, to
// open here; `store`: the address of js/store.js, where a page can load it. It answers { results, made }.
async function cases(arg) {
  const M = arg.mods || Object.fromEntries(await Promise.all(['proto', 'keys', 'log', 'shape', 'split', 'merge3', 'envelope'].map(async n => [n, await import(arg.base + n + '.js')])));
  const { proto, keys, log, shape, split, merge3: m3, envelope: env } = M, { SCOPES, SCOPE_ID, LIMITS, TIMES } = proto, { b64u } = keys;
  const R = [], t = (name, cond, extra = '') => R.push([name, !!cond, extra === '' ? '' : String(extra)]);
  const S = crypto.subtle, te = new TextEncoder(), td = new TextDecoder();
  const rndBytes = n => crypto.getRandomValues(new Uint8Array(n)), rnd = n => b64u.enc(rndBytes(n));
  const id22 = () => rnd(18).slice(0, 22), newMid = () => 'm_' + rnd(12), newTid = () => 't_' + id22(), newDid = () => 'd_' + id22();
  const dev = async () => { const d = await keys.newDevice(); return keys.openDevice(d.jwk, d.pub); };
  const pub = d => ({ did: d.did, sign: d.pub.sign, dh: d.pub.dh });
  // what happened: 'ok', or the error's code when it is of the class expected, or what was thrown instead
  const code = (cls, fn) => (async () => { try { await fn(); return 'ok'; } catch (e) { return e && e.name === cls ? e.code : 'threw ' + (e && (e.name + ': ' + e.message)); } })();
  const kc = fn => code('KeyError', fn), ec = fn => code('EnvelopeError', fn);
  const DAY = TIMES.day, T0 = 1796212345678, TERMS = proto.ORG_TERMS_VERSION;
  const same = (a, b) => keys.canon(a) === keys.canon(b);
  const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  /* ---- this file's own crypto, from the design's layouts (§6.1, §6.4, §6.6, §8.3): the vectors' second opinion ---- */
  const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0));
  const C = v => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? '[' + v.map(C).join(',') + ']' : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + C(v[k])).join(',') + '}');
  const sha = async bytes => new Uint8Array(await S.digest('SHA-256', bytes));
  const hkdf = async (ikm, salt, info, n) => new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) }, await S.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const gcm = async (usage, key, iv, aad, data) => new Uint8Array(await S[usage]({ name: 'AES-GCM', iv, ...(aad ? { additionalData: aad } : {}) }, await S.importKey('raw', key, 'AES-GCM', false, [usage]), data));
  const NONE = new Uint8Array(0);
  const privJwk = (d, pubKey) => { const p = b64u.dec(pubKey); return { kty: 'EC', crv: 'P-256', d, x: b64u.enc(p.subarray(1, 33)), y: b64u.enc(p.subarray(33)) }; };
  const ecdh = async (dJwk, theirRaw) => new Uint8Array(await S.deriveBits({ name: 'ECDH', public: await S.importKey('raw', theirRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, await S.importKey('jwk', dJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']), 256));
  // a wrap, opened by hand: magic 4 | scope 1 | epoch 4 | ephemeral key 65 | nonce 12 | sealed 80
  async function rawUnwrap(w, tid, dhJwk, myDh) {
    const b = b64u.dec(w.ct), eph = b.subarray(9, 74), mine = b64u.dec(myDh);
    const key = await hkdf(await ecdh(dhJwk, eph), await sha(cat(eph, mine)), 'vdex-org wrap v1', 32);
    const open = await gcm('decrypt', key, b.subarray(74, 86), te.encode(C({ t: tid, s: w.s, e: w.e, to: w.to, by: w.by })), b.subarray(86));
    return { magic: td.decode(b.subarray(0, 4)), scope: b[4], epoch: new DataView(b.buffer).getUint32(5), length: b.length, key: open.slice(0, 32), blind: open.slice(32) };
  }
  // a bundle or a package, opened by hand: magic 4 | salt 16 | nonce 12 | sealed 80 → d of sign, d of dh
  async function rawPair(sealed, secret, info) {
    const b = b64u.dec(sealed), d = await gcm('decrypt', await hkdf(secret, b.subarray(4, 20), info, 32), b.subarray(20, 32), null, b.subarray(32));
    return { magic: td.decode(b.subarray(0, 4)), length: b.length, sign: b64u.enc(d.subarray(0, 32)), dh: b64u.enc(d.subarray(32)) };
  }
  const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const uncrock = text => { let bits = 0n; for (const c of text.replace(/ /g, '')) bits = (bits << 5n) | BigInt(CROCK.indexOf(c)); const out = new Uint8Array(20); for (let i = 19; i >= 0; i--) { out[i] = Number(bits & 255n); bits >>= 8n; } return out; };
  // a record or a message, sealed by hand: magic 4 | flags 1 | scope 1 | epoch 4 | nonce 12 | sealed … | tag 16
  async function rawSeal({ magic, info, key, scopeId, epoch, flags, aad, text, size, pad, max = LIMITS.recordSealed }) {
    const plain = te.encode(text), total = size || proto.padSizes(max).find(n => n >= plain.length + 1 + 38);
    const padded = new Uint8Array(total - 38); padded.set(plain); if (pad !== 'none') padded[plain.length] = 0x80;
    const nonce = rndBytes(12), body = await gcm('encrypt', await hkdf(key, NONE, info, 32), nonce, te.encode(C(aad)), padded);
    const head = new Uint8Array(22); head.set(ascii(magic)); head[4] = flags; head[5] = scopeId; new DataView(head.buffer).setUint32(6, epoch); head.set(nonce, 10);
    return b64u.enc(cat(head, body));
  }
  async function rawOpen(ct, key, info, aad) {
    const b = b64u.dec(ct), padded = await gcm('decrypt', await hkdf(key, NONE, info, 32), b.subarray(10, 22), te.encode(C(aad)), b.subarray(22));
    let end = padded.length - 1; while (padded[end] === 0) end--;
    return { magic: td.decode(b.subarray(0, 4)), flags: b[4], scope: b[5], epoch: new DataView(b.buffer).getUint32(6), length: b.length, terminator: padded[end], text: td.decode(padded.subarray(0, end)), plainBytes: end };
  }

  /* ------------------------------------------------ a team in memory ------------------------------------------------ */
  async function team() {
    const admin = await dev(), rec = await keys.newRecovery(), ring = {}, kcs = {};
    for (const s of SCOPES) { const k = keys.newScope(); ring[s] = { blind: k.blind, keys: { 1: k.key } }; kcs[s] = await keys.kcOf(k.key, k.blind); }
    const adminMid = newMid();
    const g = await log.genesis({ me: admin, admin: { mid: adminMid, ah: id22() }, recovery: { ...rec.pub, kc: rec.kc }, kcs, terms: TERMS, at: T0 });
    const w = { tid: g.tid, admin, adminMid, rec, ring, kcs, entries: [g.entry], state: await log.reduce(null, g.entry) };
    w.states = [w.state];
    w.add = async (me, op, body) => { const e = await log.append(w.state, me, op, body, w.state.at + 1000); w.state = await log.reduce(w.state, e); w.entries.push(e); w.states.push(w.state); return e; };
    w.member = async pages => {
      const mid = newMid(), d = await dev();
      await w.add(admin, 'invite', { mid, ah: id22(), pages, exp: w.state.at + 1000 + DAY });
      await w.add(admin, 'admit', { mid, device: pub(d), via: 'auto', req: await log.joinRequest(d, { tid: w.tid, mid, terms: TERMS, at: w.state.at }) });
      return { mid, d, ring: w.ringFor(['team', ...pages]) };
    };
    w.ringFor = scopes => Object.fromEntries(scopes.map(s => [s, { blind: ring[s].blind, keys: { ...ring[s].keys } }]));
    w.rotate = async (me, s) => { const k = keys.newScope(), e = w.state.scopes[s].e + 1; await w.add(me, 'rotate', { s, e, kc: await keys.kcOf(k.key, ring[s].blind) }); ring[s].keys[e] = k.key; };
    w.head = (n = w.state.n) => ({ n, h: w.states[n].head });
    // what a device holds, for opening: its ring, the log's states by number, and nothing seen or held yet
    w.ctx = (over = {}, r = ring) => ({ tid: w.tid, ring: r, stateAt: n => w.states[n] || null, headAt: async n => (w.states[n] ? w.states[n].head : null), floor: () => 0, held: () => null, heldAt: () => undefined, heldMsg: () => null, floorMsg: () => 0, ...over });
    return w;
  }
  // A record sealed by hand. With no options it is what sealRecord() makes; each option is one fault.
  async function forge(w, o = {}) {
    const by = o.by || w.admin, rid = o.rid || 'booking:b1', kind = rid.slice(0, rid.indexOf(':'));
    const scope = o.scope || proto.scopeOfKind(kind), head = o.head || w.head(), epoch = o.epoch || w.states[Math.min(head.n, w.state.n)].scopes[scope].e;
    const gone = !!o.gone, flags = o.flags !== undefined ? o.flags : (gone ? 1 : 0), ver = o.ver || 1;
    const k = o.k || await keys.blindOf(w.ring[scope].blind, o.filedRid || rid);
    let inner = { v: 1, t: w.tid, rid, ver, pv: o.pv !== undefined ? o.pv : '', by: by.did, at: T0, hn: head.n, hh: head.h.slice(0, 22), ...(gone ? {} : { body: o.body || { id: rid.slice(kind.length + 1), date: '2026-12-02', title: 'Harbour Brewing brand film' } }) };
    if (o.inner) inner = o.inner(inner) || inner;
    inner.sig = await (o.signer || by).sign(o.purpose || 'rec', inner);
    if (o.signed) inner = o.signed(inner) || inner;
    const filedVer = o.filedVer || ver;
    const ct = await rawSeal({ magic: o.magic || 'VXR1', info: o.info || 'vdex-org rec key v1', key: o.key || w.ring[scope].keys[epoch], scopeId: SCOPE_ID[scope], epoch, flags, aad: { t: w.tid, k, v: filedVer, f: flags, ...(o.aad || {}) }, text: o.text ? o.text(inner) : C(inner), size: o.size, pad: o.pad });
    return { s: o.rowS || scope, k, ver: filedVer, e: o.rowE || epoch, f: o.rowF !== undefined ? o.rowF : flags, ct };
  }
  const MSG = id22();
  async function forgeMsg(w, o = {}) {
    const by = o.by || w.admin, room = o.room || 'g', scope = o.scope || proto.scopeOfRoom(room), head = o.head || w.head(), epoch = o.epoch || w.states[Math.min(head.n, w.state.n)].scopes[scope].e;
    const gone = !!o.gone, flags = o.flags !== undefined ? o.flags : (gone ? 1 : 0), ver = o.ver || 1, id = o.id || MSG, mid = o.mid || log.memberOf(w.state, by.did) || w.adminMid;
    let inner = { v: 1, t: w.tid, room, id, ver, after: o.after || [0, '', ''], by: by.did, mid, at: T0, hn: head.n, hh: head.h.slice(0, 22), ...(gone ? {} : { text: 'Call time moved to 07:00', mentions: [], files: [] }), ...(o.edited ? { edited: o.edited } : {}) };
    if (o.inner) inner = o.inner(inner) || inner;
    inner.sig = await (o.signer || by).sign(o.purpose || 'msg', inner);
    if (o.signed) inner = o.signed(inner) || inner;
    const filed = { room: o.filedRoom || room, id: o.filedId || id, ver: o.filedVer || ver };
    const ct = await rawSeal({ magic: o.magic || 'VXM1', info: o.info || 'vdex-org msg key v1', key: o.key || w.ring[scope].keys[epoch], scopeId: SCOPE_ID[scope], epoch, flags, aad: { t: w.tid, room: filed.room, id: filed.id, v: filed.ver, f: flags, ...(o.aad || {}) }, text: C(inner), size: o.size, pad: o.pad, max: LIMITS.messageSealed });
    return { room: filed.room, seq: o.seq || 5, id: filed.id, ver: filed.ver, mid: o.rowMid || mid, e: o.rowE || epoch, f: o.rowF !== undefined ? o.rowF : flags, ct };
  }
  // The forged thing must be refused with `want`; its twin (no fault, or `twinOpts`) must open.
  const proves = (maker, opener) => async (name, want, w, opts, ctx = {}, twinOpts = {}, twinCtx = ctx, ring) => {
    const f = await ec(async () => opener(await maker(w, opts), w.ctx(ctx, ring))), h = await ec(async () => opener(await maker(w, twinOpts), w.ctx(twinCtx, ring)));
    t(name, f === want && h === 'ok', `forged: ${f} (want ${want}); its twin: ${h}`);
  };

  if (arg.only === 'made') { for (const f of arg.made || []) await opens(f, f.from); return { results: R }; }
  let logCase;

  /* ====================================================== keys.js ====================================================== */
  /* ------------------------------------------------ encodings and canon ------------------------------------------------ */
  {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i), big = Uint8Array.from({ length: 100000 }, (_, i) => (i * 7919) & 255);
    t('b64u: bytes to text and back, with no padding and the URL alphabet', eq(b64u.dec(b64u.enc(all)), all) && eq(b64u.dec(b64u.enc(big)), big) && b64u.enc(new Uint8Array([251, 255, 190])) === '-_--' && b64u.enc(new Uint8Array([1])) === 'AQ' && b64u.enc(new Uint8Array(0)) === '' && b64u.dec('').length === 0);
    const refused = ['AQ==', 'AQ=', '+/8', 'A', 'AQ ', 'AR', 'AAB', 'AQ\n', 'ÀQ', null, 5, undefined].map(v => { try { b64u.dec(v); return false; } catch (e) { return e.name === 'KeyError' && e.code === 'format'; } });
    t('b64u.dec takes one spelling of each byte string: no padding, no other alphabet, no stray bits, nothing that is not text', refused.every(Boolean) && eq(b64u.dec('AQ'), [1]) && eq(b64u.dec('AAA'), [0, 0]), refused.join());
    t('utf8: text to bytes; half a character pair has no bytes and is refused', eq(keys.utf8('é€😀'), [195, 169, 226, 130, 172, 240, 159, 152, 128]) && (await kc(() => keys.utf8('a\ud83d'))) === 'format' && (await kc(() => keys.utf8('\ude00b'))) === 'format' && (await kc(() => keys.utf8(5))) === 'format');
    const vectors = [
      [{ b: 1, a: 2 }, '{"a":2,"b":1}'], [[3, 'x', null, true, false], '[3,"x",null,true,false]'], [{ z: { y: [{ b: 0, a: -1.5 }], x: '' }, a: [] }, '{"a":[],"z":{"x":"","y":[{"a":-1.5,"b":0}]}}'],
      [{ 'é': 1, e: 2, E: 3, '😀': 4, '￿': 5, 10: 6, 9: 7 }, '{"10":6,"9":7,"E":3,"e":2,"é":1,"😀":4,"￿":5}'], ['a"b\\c\n\u0001 é😀', '"a\\"b\\\\c\\n\\u0001 é😀"'],
      [[1e21, 1e-7, 0.1, -0, 123456789012345680000, 1.5, 4294967296], '[1e+21,1e-7,0.1,0,123456789012345680000,1.5,4294967296]'], [Object.assign(Object.create(null), { k: 'v' }), '{"k":"v"}'], [null, 'null'], ['', '""'], [{}, '{}'],
    ];
    const wrong = vectors.filter(([v, text]) => keys.canon(v) !== text || C(v) !== text);
    t('canon(): keys sorted by code unit, no spaces, numbers and text as JSON writes them (fixed vectors)', wrong.length === 0, wrong.map(([, text]) => text).join(' | '));
    class Thing { constructor() { this.a = 1; } }
    const sparse = [1, , 3], hidden = Object.defineProperty({ a: 1 }, 'b', { value: 2, enumerable: false }), deep = n => { let v = 1; for (let i = 0; i < n; i++) v = [v]; return v; };
    const noForm = { 'undefined': undefined, 'a key holding undefined': { a: undefined }, 'NaN': NaN, 'Infinity': Infinity, 'minus Infinity': [-Infinity], 'a lone surrogate in text': { a: 'x\ud800' }, 'a lone surrogate in a key': { '\udfff': 1 }, 'a function': { f() {} }, 'a symbol': Symbol('x'), 'a bigint': 10n,
      'a Date': new Date(0), 'a Map': new Map(), 'a Set': new Set(), 'a typed array': new Uint8Array(2), 'an instance of a class': new Thing(), 'a list with a hole': sparse, 'a list with an extra key': Object.assign([1], { x: 1 }), 'a symbol key': { [Symbol.iterator]: 1 }, 'a hidden key': hidden, 'nested 65 deep': deep(65) };
    const let_ = []; for (const [what, v] of Object.entries(noForm)) if ((await kc(() => keys.canon(v))) !== 'format') let_.push(what);
    t('canon() refuses what has no one form or is not plain data', let_.length === 0 && keys.canon(deep(64)).length === 129, 'let through: ' + let_.join(', '));
    const entry = { n: 1, body: { x: [1, 2] }, sig: 'one' };
    t('hashOf(): the whole b64u SHA-256 (43 characters) of the canonical text without `sig`', (await keys.hashOf(entry)) === b64u.enc(await sha(te.encode('{"body":{"x":[1,2]},"n":1}'))) && (await keys.hashOf(entry)).length === 43 && (await keys.hashOf({ ...entry, sig: 'two' })) === (await keys.hashOf(entry)) && (await keys.hashOf({ ...entry, n: 2 })) !== (await keys.hashOf(entry))
      && (await kc(() => keys.hashOf([1]))) === 'format' && eq(await keys.sha256(new Uint8Array(0)), await sha(new Uint8Array(0))));
  }
  /* ------------------------------------------------ devices and signatures ------------------------------------------------ */
  {
    const made = await keys.newDevice(), me = await keys.openDevice(made.jwk, made.pub), other = await dev();
    const raw = { sign: b64u.dec(made.pub.sign), dh: b64u.dec(made.pub.dh) };
    t('a device: two P-256 public keys as the 65 bytes of the uncompressed point, private keys as JWK with nothing but the curve and its numbers', raw.sign.length === 65 && raw.sign[0] === 4 && raw.dh.length === 65 && raw.dh[0] === 4 && made.pub.sign !== made.pub.dh && ['sign', 'dh'].every(k => Object.keys(made.jwk[k]).sort().join() === 'crv,d,kty,x,y' && b64u.dec(made.jwk[k].d).length === 32));
    t('didOf(): d_ and the first 22 characters of b64u(SHA-256(sign ‖ dh))', made.did === 'd_' + b64u.enc(await sha(cat(raw.sign, raw.dh))).slice(0, 22) && (await keys.didOf(made.pub)) === made.did && me.did === made.did && (await keys.didOf({ sign: made.pub.dh, dh: made.pub.sign })) !== made.did);
    const off = b64u.enc(new Uint8Array(65).fill(4)), short = b64u.enc(raw.sign.subarray(0, 64)), compressed = b64u.enc(cat(new Uint8Array([2]), raw.sign.subarray(1, 33)));
    const badPubs = [{ sign: off, dh: made.pub.dh }, { sign: made.pub.sign, dh: off }, { sign: short, dh: made.pub.dh }, { sign: made.pub.sign, dh: compressed }, { sign: made.pub.sign }, null, { sign: 5, dh: 5 }];
    const badRes = []; for (const p of badPubs) badRes.push(await kc(() => keys.didOf(p)));
    t('didOf() refuses keys that are not points on the curve, not 65 bytes, compressed, or missing', badRes.every(c => c === 'format'), badRes.join());
    t('a Device in use: its id, its public keys and sign(); frozen; no private key can be read out of it', Object.keys(me).sort().join() === 'did,pub,sign' && Object.isFrozen(me) && Object.isFrozen(me.pub) && typeof me.sign === 'function' && !JSON.stringify(me).includes(made.jwk.sign.d) && Object.getOwnPropertySymbols(me).length === 0);
    const thing = { t: 't_x', n: 7, body: { a: [1, 2] } }, sig = await me.sign('log', thing);
    t('sign() and verify(): the 64 raw bytes r ‖ s, over the purpose line and the canonical text', b64u.dec(sig).length === 64 && (await keys.verify(made.pub.sign, 'log', thing, sig)) === true && (await keys.verify(made.pub.sign, 'log', { body: { a: [1, 2] }, n: 7, t: 't_x' }, sig)) === true
      && (await S.verify({ name: 'ECDSA', hash: 'SHA-256' }, await S.importKey('raw', raw.sign, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']), b64u.dec(sig), te.encode('vdex-org log v1\n' + C(thing)))) === true);
    t('…what is signed leaves `sig` out, so a thing can be checked as it travels, with its signature in it', (await keys.verify(made.pub.sign, 'log', { ...thing, sig }, sig)) === true && (await me.sign('log', { ...thing, sig: 'anything' })).length === 86 && (await keys.verify(made.pub.sign, 'log', { ...thing, sig: 'x' }, await me.sign('log', { ...thing, sig: 'y' }))) === true);
    const purposes = Object.keys(proto.SIGN), cross = [];
    for (const p of purposes) { const s = await me.sign(p, thing); for (const q of purposes) if ((await keys.verify(made.pub.sign, q, thing, s)) !== (p === q)) cross.push(p + ' as ' + q); }
    t('a signature made for one purpose never counts for another (every pair of the purposes, fifteen or more: B2 added share, and act and actkey for the activity log; B3a gout for a gear check-out; B3b gear, for who wrote an equipment log entry; B4b appr, a step of an approval)', cross.length === 0 && purposes.length >= 15 && purposes.includes('appr') && purposes.includes('gout') && purposes.includes('gear') && purposes.includes('act') && purposes.includes('actkey') && purposes.includes('share'), cross.join(', '));
    t('…and a purpose the protocol does not have is refused, in signing and in checking', (await kc(() => me.sign('other', thing))) === 'format' && (await kc(() => keys.verify(made.pub.sign, 'other', thing, sig))) === 'format' && (await kc(() => me.sign('toString', thing))) === 'format');
    const der = b64u.enc(cat(new Uint8Array([0x30, 0x44, 0x02, 0x20]), b64u.dec(sig).subarray(0, 32), new Uint8Array([0x02, 0x20]), b64u.dec(sig).subarray(32)));
    const falses = [await keys.verify(other.pub.sign, 'log', thing, sig), await keys.verify(made.pub.sign, 'log', { ...thing, n: 8 }, sig), await keys.verify(made.pub.sign, 'log', thing, sig.slice(0, 84)), await keys.verify(made.pub.sign, 'log', thing, der), await keys.verify(made.pub.dh, 'log', thing, sig) && false,
      await keys.verify(off, 'log', thing, sig), await keys.verify(made.pub.sign, 'log', thing, null), await keys.verify(null, 'log', thing, sig), await keys.verify(made.pub.sign, 'log', { a: undefined }, sig), await keys.verify(made.pub.sign, 'log', thing, sig + '=')];
    t('verify() is false, never a throw, for another key, another thing, a signature of another length or in DER, a key off the curve, or anything malformed', falses.every(v => v === false), falses.join());
    t('openDevice(): refuses private keys that are not those of the public keys named', (await kc(() => keys.openDevice(made.jwk, other.pub))) === 'format' && (await kc(() => keys.openDevice({ sign: made.jwk.dh, dh: made.jwk.sign }, made.pub))) === 'format' && (await kc(() => keys.openDevice({ sign: made.jwk.sign }, made.pub))) === 'format' && (await kc(() => keys.openDevice(made.jwk, { sign: off, dh: off }))) === 'format');
    const bloated = { sign: { ...made.jwk.sign, key_ops: ['verify'], ext: false, alg: 'ES512', use: 'enc' }, dh: { ...made.jwk.dh, key_ops: [], alg: 'ECDH-ES' } }, slim = { sign: { d: made.jwk.sign.d }, dh: { d: made.jwk.dh.d } };
    t('openDevice(): takes the number `d` and the public key named; the fields engines add to a JWK are not used', (await keys.verify(made.pub.sign, 'rec', thing, await (await keys.openDevice(bloated, made.pub)).sign('rec', thing))) && (await keys.verify(made.pub.sign, 'rec', thing, await (await keys.openDevice(slim, made.pub)).sign('rec', thing))));
  }
  /* ------------------------------------------- scope keys, key checks, blind ids ------------------------------------------- */
  {
    const sc = keys.newScope(), sc2 = keys.newScope();
    t('newScope(): 32 random bytes for the key and 32 for the blind key', sc.key.length === 32 && sc.blind.length === 32 && !eq(sc.key, sc.blind) && !eq(sc.key, sc2.key));
    t('kcOf(): 22 characters, b64u(HKDF-SHA-256(K ‖ B, no salt, "vdex-org kc v1", 16 bytes)): the check covers the key and the blind key', (await keys.kcOf(sc.key, sc.blind)) === b64u.enc(await hkdf(cat(sc.key, sc.blind), NONE, 'vdex-org kc v1', 16)) && (await keys.kcOf(sc.key, sc.blind)).length === 22 && (await keys.kcOf(sc.key, sc.blind)) !== (await keys.kcOf(sc2.key, sc.blind)) && (await keys.kcOf(sc.key, sc.blind)) !== (await keys.kcOf(sc.key, sc2.blind)) && (await keys.kcOf(sc.key, sc.blind)) !== (await keys.kcOf(sc.blind, sc.key))
      && (await kc(() => keys.kcOf(sc.key.subarray(1), sc.blind))) === 'format' && (await kc(() => keys.kcOf('k', sc.blind))) === 'format' && (await kc(() => keys.kcOf(sc.key))) === 'format' && (await kc(() => keys.kcOf(sc.key, sc.blind.subarray(1)))) === 'format');
    const mac = async (k, text) => new Uint8Array(await S.sign('HMAC', await S.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), te.encode(text)));
    t('blindOf(): the first 22 characters of b64u(HMAC-SHA-256(B, utf8(rid)))', (await keys.blindOf(sc.blind, 'booking:k3f9')) === b64u.enc(await mac(sc.blind, 'booking:k3f9')).slice(0, 22) && (await keys.blindOf(sc.blind, 'booking:k3f9')) !== (await keys.blindOf(sc.blind, 'booking:k3fa')) && (await keys.blindOf(sc.blind, 'booking:k3f9')) !== (await keys.blindOf(sc2.blind, 'booking:k3f9')) && (await kc(() => keys.blindOf(sc.blind, 'x\ud800'))) === 'format');
    const tid = newTid(), did = newDid(), codeText = await keys.safetyCode(tid, did), h = await sha(te.encode('vdex-org safety v1\n' + tid + '\n' + did));
    t('safetyCode(): 25 digits in five groups, each the 16-bit number at bytes 2i and 2i+1 of the hash, as 5 digits', /^\d{5}( \d{5}){4}$/.test(codeText) && codeText === [0, 1, 2, 3, 4].map(i => String(h[2 * i] * 256 + h[2 * i + 1]).padStart(5, '0')).join(' ') && (await keys.safetyCode(tid, newDid())) !== codeText && (await keys.safetyCode(newTid(), did)) !== codeText, codeText);
  }
  /* ------------------------------------------------------- wraps ------------------------------------------------------- */
  {
    const a = await keys.newDevice(), A = await keys.openDevice(a.jwk, a.pub), b = await keys.newDevice(), B = await keys.openDevice(b.jwk, b.pub), stranger = await dev();
    const tid = newTid(), sc = keys.newScope(), kcOk = await keys.kcOf(sc.key, sc.blind), other = keys.newScope();
    const args = { tid, s: 'money', e: 3, key: sc.key, blind: sc.blind, to: B.did, toDh: B.pub.dh, by: A }, w = await keys.wrap(args), ctx = { tid, me: B, byPub: A.pub.sign, kc: kcOk };
    const opened = await keys.unwrap(w, ctx), byHand = await rawUnwrap(w, tid, b.jwk.dh, b.pub.dh);
    t('a wrap opens for its recipient and gives the scope\'s key and blind key', eq(opened.key, sc.key) && eq(opened.blind, sc.blind) && same(Object.keys(w).sort(), ['by', 'ct', 'e', 's', 'sig', 'to']) && w.by === A.did && w.to === B.did && w.s === 'money' && w.e === 3);
    t('a wrap\'s bytes: VXW1, the scope\'s number, the epoch, an ephemeral key, a nonce, 80 sealed bytes: 166 in all; opened by hand from the design\'s layout it gives the same', byHand.length === 166 && byHand.magic === 'VXW1' && byHand.scope === SCOPE_ID.money && byHand.epoch === 3 && eq(byHand.key, sc.key) && eq(byHand.blind, sc.blind) && b64u.dec(w.ct).length <= LIMITS.wrapSealed);
    t('…and its signature is the sender\'s, over the team, scope, epoch, recipient, sender and the hash of its bytes', await keys.verify(A.pub.sign, 'wrap', { t: tid, s: 'money', e: 3, to: B.did, by: A.did, h: b64u.enc(await sha(b64u.dec(w.ct))) }, w.sig));
    const w2 = await keys.wrap(args);
    t('two wraps of one key share no bytes after the header (a fresh ephemeral key and nonce each time)', w2.ct !== w.ct && w2.ct.slice(12, 40) !== w.ct.slice(12, 40) && eq((await keys.unwrap(w2, ctx)).key, sc.key));
    // a wrap re-signed by its sender after a change: what the signature alone would not stop
    const resign = async (wrap, by = A, t2 = tid) => ({ ...wrap, sig: await by.sign('wrap', { t: t2, s: wrap.s, e: wrap.e, to: wrap.to, by: wrap.by, h: b64u.enc(await sha(b64u.dec(wrap.ct))) }) });
    const un = (wrap, over = {}) => kc(() => keys.unwrap(wrap, { ...ctx, ...over }));
    t('wrong recipient: another device cannot open it, as it is or relabelled for itself', (await un(w, { me: stranger })) === 'open' && (await un({ ...w, to: stranger.did }, { me: stranger })) === 'sig' && (await un(await resign({ ...w, to: stranger.did }), { me: stranger })) === 'open' && (await un(w, { me: A })) === 'open');
    t('wrong team: a wrap made for one team is refused in another, by its signature and by its sealing', (await un(w, { tid: newTid() })) === 'sig' && (await un(await resign(w, A, 't_other'), { tid: 't_other' })) === 'open');
    t('wrong scope: relabelled, refused by its signature; signed so by its sender, by its header; made so by a holder, by the log\'s key check', (await un({ ...w, s: 'bookings' })) === 'sig' && (await un(await resign({ ...w, s: 'bookings' }))) === 'open' && (await un(await keys.wrap({ ...args, s: 'bookings' }), { kc: await keys.kcOf(other.key, sc.blind) })) === 'kc');
    t('wrong epoch: the same three ways', (await un({ ...w, e: 4 })) === 'sig' && (await un(await resign({ ...w, e: 4 }))) === 'open' && (await un(await keys.wrap({ ...args, e: 4 }), { kc: await keys.kcOf(other.key, sc.blind) })) === 'kc');
    const flip = at => { const x = b64u.dec(w.ct); x[at] ^= 1; return b64u.enc(x); };
    const altered = []; for (const at of [0, 4, 8, 20, 80, 100, 165]) altered.push(await un({ ...w, ct: flip(at) }), await un(await resign({ ...w, ct: flip(at) })));
    t('altered bytes: any byte changed is refused by the signature, and, signed again by the sender, does not open', altered.every((c, i) => c === (i % 2 ? 'open' : 'sig')), altered.join());
    t('…and bytes cut short or made longer', (await un(await resign({ ...w, ct: b64u.enc(b64u.dec(w.ct).subarray(0, 165)) }))) === 'open' && (await un(await resign({ ...w, ct: b64u.enc(cat(b64u.dec(w.ct), new Uint8Array(1))) }))) === 'open' && (await un({ ...w, ct: 'not base64url!' })) === 'open' && (await un(null)) === 'open');
    let leaked = null; const wrongKc = await kc(async () => { leaked = await keys.unwrap(w, { ...ctx, kc: await keys.kcOf(other.key, sc.blind) }); });
    t('wrong kc: a key that is not the one the log names is refused, and no key comes back', wrongKc === 'kc' && leaked === null && (await un(w, { kc: undefined })) === 'kc' && (await un(w, { kc: kcOk.slice(0, 21) })) === 'kc' && (await un(w, { kc: '' })) === 'kc');
    // the blind key: what the server files records under. The log's check covers it with the key, so no holder can hand on another.
    let leakedB = null; const wrongBlind = await keys.wrap({ ...args, blind: other.blind }), blindCode = await kc(async () => { leakedB = await keys.unwrap(wrongBlind, ctx); });
    t('wrong blind key: a wrap with the right key and another blind key is refused like a wrong key, and nothing comes back', blindCode === 'kc' && leakedB === null && (await un(await keys.wrap({ ...args, key: other.key }))) === 'kc' && (await un(await keys.wrap(args))) === 'ok', blindCode);
    // A device's keys of a scope. The blind key is the one that came with the lowest epoch it holds; an epoch made with another keeps it beside its key, for handing on.
    const k2 = keys.newScope(), k3 = keys.newScope(), r1 = keys.ringWith(null, 1, sc.key, sc.blind), r2 = keys.ringWith(r1, 2, k2.key, sc.blind), r3 = keys.ringWith(r2, 3, k3.key, k3.blind);
    const up = keys.ringWith(keys.ringWith(null, 3, k3.key, k3.blind), 1, sc.key, sc.blind);
    t('ringWith(): each epoch\'s key is added; the scope\'s blind key is the lowest epoch\'s, whatever order they came in; an epoch made with another blind key keeps it for blindAt()', eq(r1.blind, sc.blind) && !r1.blinds && eq(r2.keys[1], sc.key) && eq(r2.keys[2], k2.key) && !r2.blinds && eq(r3.blind, sc.blind) && eq(keys.blindAt(r3, 3), k3.blind) && eq(keys.blindAt(r3, 2), sc.blind) && eq(keys.blindAt(r3, 1), sc.blind) && same(Object.keys(r3.blinds), ['3'])
      && eq(up.blind, sc.blind) && eq(keys.blindAt(up, 3), k3.blind) && eq(keys.blindAt(up, 1), sc.blind) && eq(r1.keys[1], sc.key) && r1.keys[2] === undefined);
    t('a signature by another than the sender named: refused', (await un(await resign(w, stranger))) === 'sig' && (await un(w, { byPub: stranger.pub.sign })) === 'sig' && (await un({ ...w, by: stranger.did })) === 'sig' && (await un(await resign({ ...w, by: stranger.did }, stranger), { byPub: stranger.pub.sign })) === 'open');
    t('wrap() refuses a scope the protocol does not have, an epoch below 1, keys that are not 32 bytes, a recipient key off the curve, and a sender that is not a Device', (await kc(() => keys.wrap({ ...args, s: 'nope' }))) === 'format' && (await kc(() => keys.wrap({ ...args, e: 0 }))) === 'format' && (await kc(() => keys.wrap({ ...args, key: sc.key.subarray(1) }))) === 'format'
      && (await kc(() => keys.wrap({ ...args, toDh: b64u.enc(new Uint8Array(65).fill(4)) }))) === 'format' && (await kc(() => keys.wrap({ ...args, by: { did: A.did, pub: A.pub, sign: A.sign } }))) === 'format' && (await kc(() => keys.unwrap(w, { ...ctx, me: { did: B.did, pub: B.pub } }))) === 'format');
  }
  /* ------------------------------------------ the recovery key and its bundle ------------------------------------------ */
  {
    const r = await keys.newRecovery(), r2 = await keys.newRecovery(), flat = r.secret.replace(/ /g, '');
    t('newRecovery(): the secret is 32 characters of Crockford base32 in 8 groups of 4; the bundle is 112 bytes; the key check is 22 characters', /^([0-9A-HJKMNP-TV-Z]{4} ){7}[0-9A-HJKMNP-TV-Z]{4}$/.test(r.secret) && b64u.dec(r.bundle).length === 112 && b64u.dec(r.bundle).length <= LIMITS.bundleSealed && r.kc.length === 22 && r.secret !== r2.secret && Object.keys(r).sort().join() === 'bundle,kc,pub,secret');
    const byHand = await rawPair(r.bundle, uncrock(r.secret), 'vdex-org recovery v1');
    t('the bundle by hand: VXB1, a salt, a nonce, and the two private numbers sealed under HKDF(secret, salt, "vdex-org recovery v1"); the key check is the secret\'s', byHand.magic === 'VXB1' && byHand.length === 112 && b64u.dec(byHand.sign).length === 32 && r.kc === b64u.enc(await hkdf(uncrock(r.secret), NONE, 'vdex-org kc v1', 16))
      && (await S.importKey('jwk', privJwk(byHand.sign, r.pub.sign), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])).type === 'private');
    const typed = [r.secret, r.secret.toLowerCase(), flat, flat.match(/.{8}/g).join('-'), '  ' + r.secret.replace(/ /g, '\t\n') + ' ', flat.replace(/0/g, 'O').replace(/1/g, 'l'), flat.replace(/0/g, 'o').replace(/1/g, 'I'), flat.replace(/1/g, 'i')];
    t('readSecret(): any spacing, hyphens and case; O read as 0, I and L as 1', typed.every(x => keys.readSecret(x) === r.secret), typed.filter(x => keys.readSecret(x) !== r.secret).join(' | '));
    const fixed = '0123 4567 89AB CDEF GHJK MNPQ RSTV W1Y0';
    t('readSecret(): a fixed case: "o", "O", "i", "I", "l", "L" are read as the digits they look like', ['o123-4567-89ab-cdef-ghjk-mnpq-rstv-wiyO', 'OI234567 89ABCDEF GHJKMNPQ RSTVWLYo', '0l23 4567 89AB CDEF GHJK MNPQ RSTV WLY0'].every(x => keys.readSecret(x) === fixed) && keys.readSecret(fixed) === fixed);
    t('readSecret(): null for anything that is not 32 characters of the alphabet', [flat.slice(1), flat + '0', flat.slice(0, 31) + 'U', flat.slice(0, 31) + '!', '', null, 5].every(x => keys.readSecret(x) === null));
    const paper = await keys.openRecovery(r.secret.toLowerCase().replace(/ /g, '-'), r.bundle, r.pub), thing = { n: 1 };
    t('openRecovery(): the right secret gives a Device named "recovery" that signs as the log\'s recovery key', paper.did === 'recovery' && paper.pub.sign === r.pub.sign && (await keys.verify(r.pub.sign, 'log', thing, await paper.sign('log', thing))) && Object.isFrozen(paper));
    const admin = await dev(), tid = newTid(), sc = keys.newScope(), w = await keys.wrap({ tid, s: 'team', e: 1, key: sc.key, blind: sc.blind, to: 'recovery', toDh: r.pub.dh, by: admin });
    t('…and opens the wraps made for "recovery"', eq((await keys.unwrap(w, { tid, me: paper, byPub: admin.pub.sign, kc: await keys.kcOf(sc.key, sc.blind) })).key, sc.key));
    t('openRecovery(): also with the bundle as bytes, and with the log\'s key check beside the public keys', (await keys.openRecovery(r.secret, b64u.dec(r.bundle), { ...r.pub, kc: r.kc })).did === 'recovery');
    const or = (secret, bundle, p) => kc(() => keys.openRecovery(secret, bundle, p));
    t('a wrong secret does not open the bundle', (await or(r2.secret, r.bundle, r.pub)) === 'open' && (await or(flat.slice(0, 31) + (flat[31] === '0' ? '1' : '0'), r.bundle, r.pub)) === 'open' && (await or('not a secret', r.bundle, r.pub)) === 'open' && (await or(r.secret, r.bundle, { ...r.pub, kc: r2.kc })) === 'open');
    const cut = b64u.dec(r.bundle); cut[50] ^= 1;
    t('an altered bundle, another team\'s bundle, or a package in its place does not open', (await or(r.secret, b64u.enc(cut), r.pub)) === 'open' && (await or(r.secret, r2.bundle, r.pub)) === 'open' && (await or(r.secret, r.bundle.slice(4), r.pub)) === 'open' && (await or(r.secret, 'VXP1' + r.bundle.slice(4), r.pub)) === 'open');
    // An engine that does not compare a private number with the public numbers beside it at import (not every one
    // does) is stood in for here: the import is given the right public numbers whatever was asked. The proof in
    // keys.js must then catch each mismatched half by itself.
    const real = S.importKey, truth = { [byHand.sign]: privJwk(byHand.sign, r.pub.sign), [byHand.dh]: privJwk(byHand.dh, r.pub.dh) };
    let lenient = 0, viaProof = [];
    try {
      S.importKey = function (format, key, ...rest) { if (format === 'jwk' && key && truth[key.d]) { lenient++; return real.call(S, format, truth[key.d], ...rest); } return real.call(S, format, key, ...rest); };
      viaProof = [await or(r.secret, r.bundle, { sign: r2.pub.sign, dh: r.pub.dh }), await or(r.secret, r.bundle, { sign: r.pub.sign, dh: r2.pub.dh }), await or(r.secret, r.bundle, r.pub),
        await kc(() => keys.openDevice({ sign: { d: byHand.sign }, dh: { d: byHand.dh } }, { sign: r2.pub.sign, dh: r.pub.dh })), await kc(() => keys.openDevice({ sign: { d: byHand.sign }, dh: { d: byHand.dh } }, { sign: r.pub.sign, dh: r2.pub.dh })), await kc(() => keys.openDevice({ sign: { d: byHand.sign }, dh: { d: byHand.dh } }, r.pub))];
    } catch (e) { viaProof = ['could not stand in: ' + (e && e.message)]; } finally { delete S.importKey; if (S.importKey !== real) S.importKey = real; }
    t('…also where the engine would import them without looking: a signature and a key agreement prove each half, for a bundle and for a device\'s own keys', lenient >= 8 && same(viaProof, ['open', 'open', 'ok', 'format', 'format', 'ok']), viaProof.join() + ' (' + lenient + ' lenient imports)');
    t('mismatched public halves: the numbers in the bundle must be the private halves of the keys the log names, each of them', (await or(r.secret, r.bundle, { sign: r2.pub.sign, dh: r.pub.dh })) === 'open' && (await or(r.secret, r.bundle, { sign: r.pub.sign, dh: r2.pub.dh })) === 'open' && (await or(r.secret, r.bundle, { sign: r.pub.dh, dh: r.pub.sign })) === 'open' && (await or(r.secret, r.bundle, null)) === 'open');
  }
  /* ------------------------------------------------- the join link ------------------------------------------------- */
  {
    const tid = newTid(), mid = newMid(), l = await keys.newLink({ tid, mid }), l2 = await keys.newLink({ tid, mid }), frag = l.url.slice(l.url.indexOf('#')), read = keys.readLink(frag);
    t('newLink(): an address whose fragment carries the team, the member and a 16-byte secret; a 112-byte package; a Device named for the invitation', l.url.startsWith('https://vdex.crowmade.app/index.html#team=') && read.tid === tid && read.mid === mid && read.secret.length === 16 && b64u.dec(l.pack).length === 112 && l.device.did === 'link:' + mid && l.device.pub.sign === l.pub.sign && eq(b64u.dec(frag.slice(6)).subarray(0, 24), ascii(tid)));
    t('readLink(): with or without the #; null for #team=start, #team=join, another fragment, or anything cut or malformed', same(keys.readLink(frag.slice(1)).secret.length, 16) && [proto.HASH.link + 'start', proto.HASH.link + 'join', '#add=abc', frag.slice(0, -2), frag + 'AA', '#team=' + b64u.enc(rndBytes(58)), '', null].every(x => keys.readLink(x) === null));
    const byHand = await rawPair(l.pack, read.secret, 'vdex-org link v1'), opened = await keys.openLink(read.secret, l.pack, l.pub, mid), thing = { t: tid, mid, did: newDid(), prev: 'p' };
    t('the package by hand: VXP1, laid out as the bundle, sealed under HKDF(secret, salt, "vdex-org link v1")', byHand.magic === 'VXP1' && byHand.length === 112 && b64u.dec(byHand.dh).length === 32);
    t('openLink(): the link\'s secret gives a Device named link:<mid> that signs as the invitation\'s link key', opened.did === 'link:' + mid && (await keys.verify(l.pub.sign, 'link', thing, await opened.sign('link', thing))) && (await keys.verify(l.pub.sign, 'link', thing, await log.linkProof(l.device, { tid, mid, did: thing.did, prev: 'p' }))) && (await keys.openLink(b64u.enc(read.secret), b64u.dec(l.pack), l.pub, mid)).did === 'link:' + mid);
    const admin = await dev(), sc = keys.newScope(), w = await keys.wrap({ tid, s: 'bookings', e: 2, key: sc.key, blind: sc.blind, to: 'link:' + mid, toDh: l.pub.dh, by: admin });
    t('…and opens the wraps made for the link', eq((await keys.unwrap(w, { tid, me: opened, byPub: admin.pub.sign, kc: await keys.kcOf(sc.key, sc.blind) })).blind, sc.blind));
    const ol = (secret, pack, p, m = mid) => kc(() => keys.openLink(secret, pack, p, m));
    t('a wrong secret, another link\'s package, an altered package, or a bundle in its place does not open', (await ol(rndBytes(16), l.pack, l.pub)) === 'open' && (await ol(read.secret, l2.pack, l.pub)) === 'open' && (await ol(read.secret, l.pack.slice(0, -4) + 'AAAA', l.pub)) === 'open' && (await ol(read.secret, 'VXB1' + l.pack.slice(4), l.pub)) === 'open' && (await ol(read.secret.subarray(1), l.pack, l.pub)) === 'open' && (await ol(read.secret, l.pack, l.pub, 'sam')) === 'open');
    t('mismatched public halves: the package\'s numbers must be the private halves of the keys in the log\'s invitation', (await ol(read.secret, l.pack, { sign: l2.pub.sign, dh: l.pub.dh })) === 'open' && (await ol(read.secret, l.pack, { sign: l.pub.sign, dh: l2.pub.dh })) === 'open');
    t('newLink() refuses ids that are not a team\'s and a member\'s', (await kc(() => keys.newLink({ tid: 'team', mid }))) === 'format' && (await kc(() => keys.newLink({ tid, mid: 'm_short' }))) === 'format');
  }

  /* ==================================================== envelope.js ==================================================== */
  const w = await team(), sam = await w.member(['bookings', 'crew']), pat = await w.member(['crew']), stranger = await dev(), otherTeam = await team();
  const blindB1 = await keys.blindOf(w.ring.bookings.blind, 'booking:b1'), ROOM = proto.roomOfBooking(blindB1);
  /* ------------------------------------------------ records: sealing ------------------------------------------------ */
  {
    const body = { id: 'b1', date: '2026-12-02', title: 'Harbour Brewing brand film', crew: ['c1', 'c2'], notes: 'é😀' };
    const item = await env.sealRecord({ tid: w.tid, me: sam.d, head: w.head(), ring: sam.ring, rid: 'booking:b1', ver: 1, pv: '', body, at: T0 });
    const inner = await env.openRecord(item, w.ctx());
    t('a record sealed by a member opens on another device: the row is { s, k, ver, e, f, ct }, the inner names its writer, its head and its version', same(Object.keys(item).sort(), ['ct', 'e', 'f', 'k', 's', 'ver']) && item.s === 'bookings' && item.k === blindB1 && item.ver === 1 && item.e === 1 && item.f === 0 && same(inner.body, body)
      && inner.v === 1 && inner.t === w.tid && inner.rid === 'booking:b1' && inner.ver === 1 && inner.pv === '' && inner.by === sam.d.did && inner.at === T0 && inner.hn === w.state.n && inner.hh === w.state.head.slice(0, 22) && same(Object.keys(inner).sort(), ['at', 'body', 'by', 'hh', 'hn', 'pv', 'rid', 'sig', 't', 'v', 'ver']));
    const raw = await rawOpen(item.ct, w.ring.bookings.keys[1], 'vdex-org rec key v1', { t: w.tid, k: item.k, v: 1, f: 0 });
    t('its bytes, opened by hand from the design\'s layout: VXR1, flags, the scope\'s number, the epoch, the canonical inner, 0x80 and zeros', raw.magic === 'VXR1' && raw.flags === 0 && raw.scope === SCOPE_ID.bookings && raw.epoch === 1 && raw.terminator === 0x80 && raw.text === C(JSON.parse(raw.text)) && same(JSON.parse(raw.text).body, body)
      && (await keys.verify(sam.d.pub.sign, 'rec', JSON.parse(raw.text), JSON.parse(raw.text).sig)));
    t('what this file seals by hand is what sealRecord() seals: it opens', (await ec(async () => env.openRecord(await forge(w), w.ctx()))) === 'ok' && (await ec(async () => env.openRecord(await forge(w, { by: sam.d }), w.ctx({}, sam.ring)))) === 'ok');
    const tomb = await env.sealRecord({ tid: w.tid, me: sam.d, head: w.head(), ring: sam.ring, rid: 'booking:b1', ver: 2, pv: await env.pvOf(item.ct), body: null, at: T0 + 1 });
    const gone = await env.openRecord(tomb, w.ctx({ floor: () => 1, held: () => ({ ver: 1, hn: inner.hn, ct: item.ct }) }));
    // (512 bytes, not the 256 the design says: the inner alone, with its 86-character signature, is about 280)
    t('a tombstone: the flag set, no body, 512 bytes, the next version; it names the sealed bytes it replaces', tomb.f === 1 && tomb.ver === 2 && b64u.dec(tomb.ct).length === 512 && !('body' in gone) && gone.pv === (await env.pvOf(item.ct)) && gone.ver === 2, b64u.dec(tomb.ct).length);
    t('pvOf(): the first 16 characters of b64u(SHA-256(the sealed bytes)), from text or from bytes', (await env.pvOf(item.ct)) === b64u.enc(await sha(b64u.dec(item.ct))).slice(0, 16) && (await env.pvOf(b64u.dec(item.ct))) === (await env.pvOf(item.ct)) && (await env.pvOf(item.ct)).length === 16);
    // padding and the sealed limit
    const sizes = proto.padSizes(LIMITS.recordSealed), wrongSize = [];
    t('the sizes a sealed record may have: 256 doubling to 32 KiB, then steps of 64 KiB up to 1 MiB', sizes[0] === 256 && sizes[7] === 32768 && sizes[8] === 65536 && sizes[9] === 131072 && sizes[sizes.length - 1] === LIMITS.recordSealed && sizes.length === 24 && same(proto.padSizes(LIMITS.messageSealed), [256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]));
    // (a timecode log with its script: the largest thing a team keeps in one record)
    const sealNotes = n => env.sealRecord({ tid: w.tid, me: w.admin, head: w.head(), ring: w.ring, rid: 'log:l9', ver: 1, pv: '', body: { id: 'l9', title: 'Day 1', notes: [], script: { text: 'n'.repeat(n) } }, at: T0 });
    const empty = await sealNotes(0), base = (await rawOpen(empty.ct, w.ring.tcnotes.keys[1], 'vdex-org rec key v1', { t: w.tid, k: empty.k, v: 1, f: 0 })).plainBytes;
    for (const total of [512, 1024, 32768, 65536, 131072]) for (const d of [0, 1]) { // the text fills the size exactly (with its one byte of 0x80), then is one byte too long for it
      const it = await sealNotes(total - 39 - base + d), len = b64u.dec(it.ct).length;
      if (len !== (d ? sizes[sizes.indexOf(total) + 1] : total) || (await ec(() => env.openRecord(it, w.ctx()))) !== 'ok') wrongSize.push(total + '+' + d + ' → ' + len);
    }
    t('padding: a text that just fits a size is sealed at that size, and one byte more at the next; every one opens', wrongSize.length === 0, wrongSize.join(', '));
    const most = LIMITS.recordSealed - 39 - base, full = await sealNotes(most), opensFull = await ec(() => env.openRecord(full, w.ctx()));
    t('the sealed limit at its boundary: a record that seals to exactly 1 MiB is taken, and one byte more is refused as size', b64u.dec(full.ct).length === LIMITS.recordSealed && opensFull === 'ok' && (await ec(() => sealNotes(most + 1))) === 'size', opensFull);
    // what sealRecord() will not seal
    const sr = over => ec(() => env.sealRecord({ tid: w.tid, me: sam.d, head: w.head(), ring: sam.ring, rid: 'booking:b1', ver: 1, pv: '', body, at: T0, ...over }));
    t('sealRecord() refuses: no key for the scope (epoch), a kind that does not exist (kind), a body no reader would take (shape), and what is not a record at all (format)', (await sr({ rid: 'gear:g1', body: { id: 'g1' } })) === 'epoch' && (await sr({ ring: {} })) === 'epoch' && (await sr({ rid: 'film:b1' })) === 'kind' && (await sr({ body: { ...body, crew: 'everyone' } })) === 'shape' && (await sr({ body: { ...body, id: 'b2' } })) === 'shape'
      && (await sr({ rid: 'booking' })) === 'format' && (await sr({ ver: 0 })) === 'format' && (await sr({ ver: 2 })) === 'format' && (await sr({ pv: 'x'.repeat(16) })) === 'format' && (await sr({ head: { n: 1 } })) === 'format' && (await sr({ rid: 'billing:other', ring: w.ring, body: {} })) === 'format' && (await sr({ at: 1.5 })) === 'format');
    const cutEmoji = await env.sealRecord({ tid: w.tid, me: sam.d, head: w.head(), ring: sam.ring, rid: 'booking:b1', ver: 1, pv: '', body: { ...body, title: 'Shortened \ud83d' }, at: T0 });
    t('a body with half a character pair in it (a quote cut through an emoji) is sealed with U+FFFD in its place, not refused', (await env.openRecord(cutEmoji, w.ctx())).body.title === 'Shortened �');
    t('sealRecord() seals with the newest key the device holds for the scope', (await env.sealRecord({ tid: w.tid, me: w.admin, head: w.head(), ring: { ...w.ring, crew: { blind: w.ring.crew.blind, keys: { 1: w.ring.crew.keys[1], 2: keys.newScope().key, 10: keys.newScope().key } } }, rid: 'crew:c1', ver: 1, pv: '', body: { id: 'c1', name: 'Sam' }, at: T0 })).e === 10);
  }
  /* ------------------------------------- records: every step of opening (§8.3) ------------------------------------- */
  {
    const P = proves(forge, env.openRecord), pv16 = id22().slice(0, 16);
    // step 1: the header, the size, the row, the key, the tag, the padding
    await P('step 1, magic: a record that says it is a message is refused', 'format', w, { magic: 'VXM1' });
    await P('step 1, size: sealed bytes that are not one of the sizes are refused, though they open', 'size', w, { size: 513 }, {}, { size: 1024 });
    await P('step 1, the row: an epoch in the row that is not the header\'s', 'format', w, { rowE: 2 });
    await P('step 1, the row: flags in the row that are not the header\'s', 'format', w, { rowF: 1 });
    await P('step 1, the row: a scope in the row that is not the header\'s (a record moved to another scope\'s list)', 'format', w, { rowS: 'crew' });
    await P('step 1, flags: a bit the protocol does not have', 'format', w, { flags: 2, rowF: 2 });
    await w.rotate(w.admin, 'venues'); // venues is at epoch 2 from here
    const old = w.ringFor(SCOPES); delete old.venues.keys[2];
    await P('step 1, epoch: a device that lacks the key of that epoch cannot open it, and says so', 'epoch', w, { rid: 'venue:v1', body: { id: 'v1', name: 'Taproom' } }, {}, { rid: 'venue:v1', body: { id: 'v1', name: 'Taproom' }, epoch: 1, head: w.head(w.state.n - 1) }, {}, old);
    t('…the same record opens where the key is held', (await ec(async () => env.openRecord(await forge(w, { rid: 'venue:v1', body: { id: 'v1', name: 'Taproom' } }), w.ctx()))) === 'ok');
    const honest = await forge(w), flipAt = at => { const b = b64u.dec(honest.ct); b[at] ^= 1; return { ...honest, ct: b64u.enc(b) }; };
    const flips = []; for (const at of [10, 21, 22, 100, 255]) flips.push(await ec(() => env.openRecord(flipAt(at), w.ctx())));
    t('step 1, the tag: one bit changed in the nonce, the text or the tag', flips.every(c => c === 'format'), flips.join());
    await P('step 1, the tag covers the team', 'format', w, { aad: { t: otherTeam.tid } });
    await P('step 1, the tag covers the blind id the record is filed under', 'format', w, { aad: { k: id22() } });
    await P('step 1, the tag covers the version it is filed as', 'format', w, { aad: { v: 2 } });
    await P('step 1, the tag covers the flags', 'format', w, { aad: { f: 1 } });
    t('…so the server cannot flip the tombstone flag, give the record another version or file it elsewhere', (await ec(() => env.openRecord({ ...flipAt(4), f: 1 }, w.ctx()))) === 'format' && (await ec(() => env.openRecord({ ...honest, ver: 2 }, w.ctx()))) === 'format' && (await ec(() => env.openRecord({ ...honest, k: id22() }, w.ctx()))) === 'format' && (await ec(() => env.openRecord(honest, w.ctx()))) === 'ok');
    t('step 1, across teams: a record of one team shown to a device as another team\'s, whose scope key is the same, is refused', (await ec(() => env.openRecord(honest, { ...w.ctx(), tid: otherTeam.tid }))) === 'format');
    await P('step 1, the key: a record sealed with the message key is no record', 'format', w, { info: 'vdex-org msg key v1' });
    await P('step 1, padding: no 0x80 after the text', 'format', w, { pad: 'none' });
    await P('step 1, the text: an inner that is not in canonical form (its keys as written, not sorted)', 'format', w, { text: i => JSON.stringify(i) });
    await P('step 1, the text: not JSON at all', 'format', w, { text: () => 'VXR1' });
    // step 2
    await P('step 2: an inner of another version', 'format', w, { inner: i => { i.v = 2; } });
    await P('step 2: an inner with a key the protocol does not have', 'format', w, { inner: i => { i.extra = 1; } });
    await P('step 2: an inner with a key missing', 'format', w, { inner: i => { delete i.at; } });
    await P('step 2, across teams: an inner made for another team, sealed into this one by someone with the scope\'s key', 'format', w, { inner: i => { i.t = otherTeam.tid; } });
    await P('step 2, across record ids: a signed inner for one record filed under another record\'s blind id', 'format', w, { rid: 'booking:b2', filedRid: 'booking:b1' }, {}, { rid: 'booking:b2' });
    await P('step 2: a signed inner of one version filed as another', 'format', w, { ver: 5, pv: pv16, filedVer: 6 }, {}, { ver: 5, pv: pv16 });
    await P('step 2, the tombstone flag: set, with a body', 'format', w, { flags: 1 });
    await P('step 2, the tombstone flag: clear, with no body', 'format', w, { gone: true, flags: 0 }, {}, { gone: true });
    await P('step 2: a first version that names one before it', 'format', w, { pv: pv16 });
    await P('step 2: a later version that names none before it', 'format', w, { ver: 2, pv: '' }, {}, { ver: 2, pv: pv16 });
    await P('step 2: a record id with no kind or no id', 'format', w, { inner: i => { i.rid = 'booking:'; } });
    await P('step 2: a kind that has one record, under another id', 'format', w, { rid: 'pricelist:spare', body: {} }, {}, { rid: 'pricelist:main', body: {} });
    // step 3
    const money = { budget: { lines: [], updatedAt: 1 } };
    await P('step 3, kind: a money part sealed under the bookings key by a member without Money is refused', 'kind', w, { by: sam.d, rid: 'bmoney:b1', scope: 'bookings', body: money }, {}, { rid: 'bmoney:b1', body: money });
    await P('step 3, kind: a booking sealed under the crew key', 'kind', w, { by: sam.d, scope: 'crew' }, {}, { by: sam.d });
    await P('step 3, kind: a kind the protocol does not have', 'kind', w, { rid: 'film:b1', scope: 'bookings' });
    // step 4
    await P('step 4, ahead: a record that names a head above this device\'s is not opened yet', 'ahead', w, { head: { n: w.state.n + 1, h: id22() + id22().slice(0, 21) } });
    await P('step 4, the head: the hash named is not the one this device has at that number (two histories)', 'writer', w, { inner: i => { i.hh = id22(); } });
    await P('step 4, the writer: a device that is not in the team, though it has the key', 'writer', w, { by: stranger });
    await P('step 4, the writer: a member who does not hold the scope, though they have the key', 'writer', w, { by: pat.d }, {}, { by: sam.d });
    await P('step 4, the writer: a kind only the admin may write, from a member', 'writer', w, { by: sam.d, rid: 'tpl:t1', body: { id: 't1', name: 'Wedding' } }, {}, { rid: 'tpl:t1', body: { id: 't1', name: 'Wedding' } });
    await P('step 4, the writer: the team\'s own record, from a member', 'writer', w, { by: sam.d, rid: 'team:main', body: { name: 'Ours now' } }, {}, { rid: 'team:main', body: { name: 'Harbour Films' } });
    await P('step 4, the writer: a device\'s record written by another device', 'writer', w, { by: sam.d, rid: 'dev:' + pat.d.did, body: { label: 'Pat\'s phone', kind: 'web' } }, {}, { by: sam.d, rid: 'dev:' + sam.d.did, body: { label: 'Sam\'s phone', kind: 'web' } });
    const before = w.state.n; await w.rotate(w.admin, 'crew'); const after = w.state.n; // crew: epoch 1 up to `before`, epoch 2 from `after`
    const c1 = { rid: 'crew:c1', body: { id: 'c1', name: 'Jo Chen' } };
    await P('step 4, across epochs: sealed with the old key, naming a head where the scope has the new one', 'writer', w, { ...c1, epoch: 1, head: w.head(after) }, {}, { ...c1, epoch: 1, head: w.head(before) });
    await P('step 4, across epochs: sealed with the new key, naming a head from before it', 'writer', w, { ...c1, epoch: 2, head: w.head(before) }, {}, { ...c1, epoch: 2, head: w.head(after) });
    const lee = await w.member(['bookings']), joined = w.state.n;
    await P('step 4, the writer: a member, naming a head from before they were let in', 'writer', w, { by: lee.d, head: w.head(joined - 2) }, {}, { by: lee.d, head: w.head(joined) });
    await w.add(w.admin, 'remove', { mid: lee.mid }); const removed = w.state.n;
    await P('step 4, the writer: a removed member, naming a head from after the removal', 'writer', w, { by: lee.d, head: w.head(removed) }, {}, { by: lee.d, head: w.head(joined) });
    t('(the stated limit, §3.4 point 4: a removed member\'s record that names a head from before the removal, sealed with that time\'s key, opens where no newer version is held)', (await ec(async () => env.openRecord(await forge(w, { by: lee.d, head: w.head(joined) }), w.ctx()))) === 'ok');
    await w.rotate(w.admin, 'bookings'); await w.rotate(w.admin, 'team');
    // step 5
    await P('step 5, sig: an inner under a member\'s name, signed with another key', 'sig', w, { by: sam.d, signer: stranger }, {}, { by: sam.d });
    await P('step 5, sig: an inner changed after it was signed', 'sig', w, { signed: i => { i.at += 1; } });
    await P('step 5, across kinds of signature: the same inner signed as a message does not count as a record', 'sig', w, { purpose: 'msg' });
    // steps 6 to 8: what this device has seen and holds
    await P('step 6, replay: a version this device has already seen is refused', 'replay', w, {}, { floor: () => 1 }, {}, { floor: () => 0 });
    await P('step 6, replay: an older version too (a deleted record cannot be brought back)', 'replay', w, { ver: 3, pv: pv16 }, { floor: () => 7 }, { ver: 3, pv: pv16 }, { floor: () => 2 });
    const v1 = await forge(w), v1b = await forge(w, { body: { id: 'b1', date: '2026-12-03', title: 'Another version 1' } }), pv1 = await env.pvOf(v1.ct), pv1b = await env.pvOf(v1b.ct);
    const holds = { floor: () => 1, held: () => ({ ver: 1, hn: w.state.n, ct: v1.ct }) };
    await P('step 7, stale-head: a newer version that names an older head than the version held', 'stale-head', w, { ver: 2, pv: pv1, head: w.head(w.state.n - 1) }, holds, { ver: 2, pv: pv1 });
    await P('step 8, chain: a version 2 that replaces another version 1 than the one this device holds (two version 1s were handed out)', 'chain', w, { ver: 2, pv: pv1b }, holds, { ver: 2, pv: pv1 });
    t('step 8: where the version before is not held, there is nothing to compare', (await ec(async () => env.openRecord(await forge(w, { ver: 3, pv: pv1b }), w.ctx(holds)))) === 'ok' && (await ec(async () => env.openRecord(await forge(w, { ver: 2, pv: pv1b }), w.ctx({ floor: () => 1 })))) === 'ok');
    // What a record says about history is its writer's word: the signature is checked first, and the refusal names the signer.
    const errOf = async fn => { try { await fn(); return { code: 'ok' }; } catch (e) { return { code: e.code, detail: e.detail, by: e.by }; } };
    const wrongHh = { inner: i => { i.hh = id22(); } };
    const hhSigned = await errOf(async () => env.openRecord(await forge(w, { by: sam.d, ...wrongHh }), w.ctx())), hhForged = await errOf(async () => env.openRecord(await forge(w, { by: sam.d, signer: stranger, ...wrongHh }), w.ctx())), hhAltered = await errOf(async () => env.openRecord(await forge(w, { by: sam.d, signed: i => { i.hh = id22(); } }), w.ctx()));
    t('a record that names another hash for a number this device holds: with its writer\'s signature it is refused as `writer` (head) and the error names the signing device; with the hash put in by anyone else it is only a bad signature', hhSigned.code === 'writer' && hhSigned.detail === 'head' && hhSigned.by === sam.d.did && hhForged.code === 'sig' && hhForged.by === undefined && hhAltered.code === 'sig' && hhAltered.by === undefined, JSON.stringify([hhSigned, hhForged, hhAltered]));
    const pvSigned = await errOf(async () => env.openRecord(await forge(w, { by: sam.d, ver: 2, pv: pv1b }), w.ctx(holds))), pvForged = await errOf(async () => env.openRecord(await forge(w, { by: sam.d, ver: 2, pv: pv1b, signer: stranger }), w.ctx(holds)));
    t('…and a version that replaces another than the one held: `chain`, naming the signing device; without the writer\'s signature, a bad signature', pvSigned.code === 'chain' && pvSigned.by === sam.d.did && pvForged.code === 'sig' && pvForged.by === undefined, JSON.stringify([pvSigned, pvForged]));
    const plainNo = [await errOf(async () => env.openRecord(await forge(w, { by: stranger }), w.ctx())), await errOf(async () => env.openRecord(await forge(w, { by: pat.d }), w.ctx())), await errOf(async () => env.openRecord(await forge(w, { ver: 2, pv: pv1, head: w.head(w.state.n - 1) }), w.ctx(holds))), await errOf(async () => env.openRecord(await forge(w, { body: { id: 'b1', date: '2026-12-02', crew: 'everyone' } }), w.ctx()))];
    t('…while a refusal that is not about history names nobody (a stranger, a member without the scope, an older head, a bad body)', plainNo.map(e => e.code).join() === 'writer,writer,stale-head,shape' && plainNo.every(e => e.by === undefined), JSON.stringify(plainNo));
    // step 9
    await P('step 9, shape: a body the kind\'s shape refuses (a booking whose crew is not a list)', 'shape', w, { body: { id: 'b1', date: '2026-12-02', crew: 'everyone' } });
    await P('step 9, shape: a body that is another record than its id names', 'shape', w, { body: { id: 'b2', date: '2026-12-02' } });
    const inert = await env.openRecord(await forge(w, { body: JSON.parse('{"id":"b1","date":"2026-12-02","__proto__":{"polluted":true},"callSheet":{"constructor":1,"prototype":2,"notes":"kept"}}') }), w.ctx());
    t('inert keys (__proto__, constructor, prototype) are dropped from the body that comes back, whatever was signed', same(inert.body, { id: 'b1', date: '2026-12-02', callSheet: { notes: 'kept' } }) && ({}).polluted === undefined && !Object.prototype.hasOwnProperty.call(inert.body, '__proto__'));
    t('openRecord() refuses a row that is not one, as format', (await ec(() => env.openRecord(null, w.ctx()))) === 'format' && (await ec(() => env.openRecord({ ...honest, ct: 'no' }, w.ctx()))) === 'format' && (await ec(() => env.openRecord({ ...honest, k: undefined }, w.ctx()))) === 'format' && (await ec(() => env.openRecord({ ...honest, ver: '1' }, w.ctx()))) === 'format' && (await ec(() => env.openRecord(honest, null))) === 'format');
  }
  /* ------------------------------------------------------ messages ------------------------------------------------------ */
  {
    const P = proves(forgeMsg, env.openMessage), row = { seq: 5, mid: sam.mid };
    const sealed = await env.sealMessage({ tid: w.tid, me: sam.d, head: w.head(), ring: w.ringFor(['team', 'bookings']), room: ROOM, id: MSG, ver: 1, after: [4, id22(), pat.mid], mid: sam.mid, text: 'Call time moved to 07:00 @Pat', mentions: [pat.mid], files: [{ fid: 'f_1', name: 'callsheet.pdf', type: 'application/pdf', size: 123456, n: 1, key: rnd(32), nonce: rnd(8) }], reply: id22(), at: T0 });
    const inner = await env.openMessage({ ...sealed, ...row }, w.ctx());
    t('a message sealed by a member opens on another device: the row is { room, id, ver, e, f, ct }; the inner names its writer, its author and the message before it', same(Object.keys(sealed).sort(), ['ct', 'e', 'f', 'id', 'room', 'ver']) && sealed.e === w.state.scopes.bookings.e && sealed.f === 0 && inner.text === 'Call time moved to 07:00 @Pat' && same(inner.mentions, [pat.mid]) && inner.files[0].name === 'callsheet.pdf'
      && inner.by === sam.d.did && inner.mid === sam.mid && inner.room === ROOM && inner.after[0] === 4 && inner.hn === w.state.n && proto.padSizes(LIMITS.messageSealed).includes(b64u.dec(sealed.ct).length));
    const raw = await rawOpen(sealed.ct, w.ring.bookings.keys[sealed.e], 'vdex-org msg key v1', { t: w.tid, room: ROOM, id: MSG, v: 1, f: 0 });
    t('its bytes by hand: VXM1, the message key of the room\'s scope, the room, id and version in the additional data; signed for the purpose "msg"', raw.magic === 'VXM1' && raw.scope === SCOPE_ID.bookings && raw.terminator === 0x80 && (await keys.verify(sam.d.pub.sign, 'msg', JSON.parse(raw.text), JSON.parse(raw.text).sig)) && !(await keys.verify(sam.d.pub.sign, 'rec', JSON.parse(raw.text), JSON.parse(raw.text).sig)));
    t('what this file seals by hand is what sealMessage() seals: it opens', (await ec(async () => env.openMessage(await forgeMsg(w), w.ctx()))) === 'ok' && (await ec(async () => env.openMessage(await forgeMsg(w, { by: sam.d, room: ROOM }), w.ctx()))) === 'ok');
    const general = await env.sealMessage({ tid: w.tid, me: pat.d, head: w.head(), ring: w.ringFor(['team', 'crew']), room: 'g', id: id22(), ver: 1, after: [0, '', ''], mid: pat.mid, at: T0 });
    t('the general room is sealed with the team scope\'s key, which every member holds; a booking\'s room with the bookings key', general.e === w.state.scopes.team.e && (await env.openMessage({ ...general, seq: 1, mid: pat.mid }, w.ctx({}, w.ringFor(['team', 'bookings', 'crew'])))).text === '' && SCOPE_ID[proto.scopeOfRoom(ROOM)] === raw.scope);
    // the steps a message shares with a record
    await P('message, step 1: a message that says it is a record', 'format', w, { magic: 'VXR1' });
    t('…and a sealed record shown as a message, or a sealed message shown as a record', (await ec(async () => env.openMessage({ room: 'g', seq: 5, id: MSG, ver: 1, mid: w.adminMid, e: w.state.scopes.bookings.e, f: 0, ct: (await forge(w)).ct }, w.ctx()))) === 'format' && (await ec(async () => { const m = await forgeMsg(w); return env.openRecord({ s: 'team', k: id22(), ver: 1, e: m.e, f: 0, ct: m.ct }, w.ctx()); })) === 'format');
    await P('message, step 1: sealed with the record key', 'format', w, { info: 'vdex-org rec key v1' });
    await P('message, step 1, size: a size a message may not have (a record\'s size above 64 KiB)', 'size', w, { size: 131072 }, {}, { size: 65536 });
    await P('message, step 1: the tag covers the room', 'format', w, { aad: { room: ROOM } });
    await P('message, step 1: the tag covers the message id', 'format', w, { aad: { id: id22() } });
    await P('message, step 1: the tag covers the version', 'format', w, { aad: { v: 2 } });
    await P('message, step 1: the tag covers the flags', 'format', w, { aad: { f: 1 } });
    const honest = await forgeMsg(w, { by: sam.d, room: ROOM });
    t('…so the server cannot show a message in another room, under another id or version, or as deleted', (await ec(() => env.openMessage({ ...honest, room: proto.roomOfBooking(id22()) }, w.ctx()))) === 'format' && (await ec(() => env.openMessage({ ...honest, id: id22() }, w.ctx()))) === 'format' && (await ec(() => env.openMessage({ ...honest, ver: 2 }, w.ctx()))) === 'format' && (await ec(() => env.openMessage({ ...honest, f: 1 }, w.ctx()))) === 'format' && (await ec(() => env.openMessage(honest, w.ctx()))) === 'ok');
    await P('message, step 2, across rooms: a signed inner for one room sealed into another room of the same scope', 'format', w, { by: sam.d, room: ROOM, filedRoom: proto.roomOfBooking(id22()) }, {}, { by: sam.d, room: ROOM });
    await P('message, step 2: a signed inner filed under another message\'s id', 'format', w, { filedId: id22() });
    await P('message, step 2: a signed inner of one version filed as another', 'format', w, { filedVer: 2 });
    await P('message, step 2, across teams: an inner made for another team', 'format', w, { inner: i => { i.t = otherTeam.tid; } });
    await P('message, step 2, the tombstone flag: set, with text', 'format', w, { flags: 1 });
    await P('message, step 2, the tombstone flag: clear, with no text and no files', 'format', w, { gone: true, flags: 0, ver: 2 }, { floorMsg: () => 1 }, { gone: true, ver: 2 });
    await P('message, step 2: an inner with a key the protocol does not have', 'format', w, { inner: i => { i.pinned = true; } });
    await P('message, step 3, kind: a booking room\'s message sealed with the team key (by a member without Bookings)', 'kind', w, { by: pat.d, room: ROOM, scope: 'team' }, {}, { by: sam.d, room: ROOM });
    await P('message, step 3, kind: the general room\'s message sealed with the bookings key', 'kind', w, { room: 'g', scope: 'bookings' });
    await P('message, step 3, kind: a room that is no room', 'kind', w, { room: 'lobby', scope: 'team' });
    await P('message, step 4, ahead: it names a head above this device\'s', 'ahead', w, { head: { n: w.state.n + 3, h: id22() + id22().slice(0, 21) } });
    await P('message, step 4: the head it names is not this device\'s at that number', 'writer', w, { inner: i => { i.hh = id22(); } });
    await P('message, step 4: a writer that is not in the team', 'writer', w, { by: stranger, mid: sam.mid, rowMid: sam.mid });
    await P('message, step 4: a member without Bookings writing in a booking\'s room, though they have the key', 'writer', w, { by: pat.d, room: ROOM }, {}, { by: sam.d, room: ROOM });
    const n0 = w.state.n; await w.rotate(w.admin, 'team');
    await P('message, step 4, across epochs: sealed with the old key, naming a head where the scope has a newer one', 'writer', w, { epoch: w.states[n0].scopes.team.e, head: w.head() }, {}, { epoch: w.states[n0].scopes.team.e, head: w.head(n0) });
    await P('message, step 5, sig: signed with another key', 'sig', w, { by: sam.d, signer: stranger }, {}, { by: sam.d });
    await P('message, step 5, across kinds of signature: signed as a record', 'sig', w, { purpose: 'rec' });
    await P('message, step 6, replay: a version already seen cannot be shown again (SEC-10)', 'replay', w, {}, { floorMsg: () => 1 }, {}, {});
    // a message's own steps (§9.2, §9.5)
    await P('message: the author named is not the signer\'s member', 'writer', w, { by: sam.d, mid: pat.mid }, {}, { by: sam.d });
    await P('message: the author in the row is not the author signed', 'writer', w, { by: sam.d, rowMid: pat.mid }, {}, { by: sam.d });
    await P('message: not even the admin writes a first version under another member\'s name', 'writer', w, { by: w.admin, mid: sam.mid });
    const first = { ver: 1, mid: sam.mid, after: [0, '', ''] }, seen = { floorMsg: () => 1, heldMsg: () => first }, at = T0 + 60000;
    t('an edit by the author, an edit by the admin, and a deletion by either open', (await ec(async () => env.openMessage(await forgeMsg(w, { by: sam.d, ver: 2, edited: { by: sam.mid, at } }), w.ctx(seen)))) === 'ok' && (await ec(async () => env.openMessage(await forgeMsg(w, { by: w.admin, mid: sam.mid, ver: 2, edited: { by: w.adminMid, at } }), w.ctx(seen)))) === 'ok'
      && (await ec(async () => env.openMessage(await forgeMsg(w, { by: sam.d, ver: 2, gone: true }), w.ctx(seen)))) === 'ok' && (await ec(async () => env.openMessage(await forgeMsg(w, { by: w.admin, mid: sam.mid, ver: 2, gone: true }), w.ctx(seen)))) === 'ok');
    await P('message, edit: a member cannot edit another member\'s message', 'writer', w, { by: pat.d, mid: sam.mid, ver: 2, edited: { by: pat.mid, at } }, seen, { by: sam.d, ver: 2, edited: { by: sam.mid, at } });
    await P('message, delete: a member cannot delete another member\'s message', 'writer', w, { by: pat.d, mid: sam.mid, ver: 2, gone: true }, seen, { by: w.admin, mid: sam.mid, ver: 2, gone: true });
    await P('message, edit: the edit says who made it, and that is its signer', 'writer', w, { by: w.admin, mid: sam.mid, ver: 2, edited: { by: sam.mid, at } }, seen, { by: w.admin, mid: sam.mid, ver: 2, edited: { by: w.adminMid, at } });
    await P('message, edit: the author never changes between versions (the admin cannot take a message over)', 'writer', w, { by: w.admin, mid: w.adminMid, ver: 2, edited: { by: w.adminMid, at } }, seen, { by: w.admin, mid: sam.mid, ver: 2, edited: { by: w.adminMid, at } });
    await P('message, edit: the place never changes between versions', 'chain', w, { by: sam.d, ver: 2, edited: { by: sam.mid, at }, after: [3, MSG.slice(1) + 'A', pat.mid] }, seen, { by: sam.d, ver: 2, edited: { by: sam.mid, at } });
    // after: the message before it that its writer held
    const prevId = id22(), prev = [4, prevId, pat.mid];
    await P('after: it names a message at its own place or later', 'chain', w, { after: [5, prevId, pat.mid] }, {}, { after: prev });
    await P('after: this device holds another message at that place (swapped or reordered)', 'chain', w, { after: prev }, { heldAt: () => ({ id: id22(), mid: pat.mid }) }, { after: prev }, { heldAt: () => ({ id: prevId, mid: pat.mid }) });
    await P('after: this device holds that message there, by another author', 'chain', w, { after: prev }, { heldAt: () => ({ id: prevId, mid: sam.mid }) }, { after: prev }, { heldAt: () => ({ id: prevId, mid: pat.mid }) });
    await P('after: this device has fetched that part of the room and nothing is there (left out): hole', 'hole', w, { after: prev }, { heldAt: () => null }, { after: prev }, { heldAt: () => undefined });
    // the same for a message: signature first; then the hash it names, its place and the message before it, each naming the signer
    const mErr = async (o, over = {}) => { try { await env.openMessage(await forgeMsg(w, o), w.ctx(over)); return { code: 'ok' }; } catch (e) { return { code: e.code, detail: e.detail, by: e.by }; } };
    const mh = await mErr({ by: sam.d, room: ROOM, inner: i => { i.hh = id22(); } }), mhForged = await mErr({ by: sam.d, room: ROOM, signer: stranger, inner: i => { i.hh = id22(); } });
    const ma = [await mErr({ by: sam.d, room: ROOM, after: [5, prevId, pat.mid] }), await mErr({ by: sam.d, room: ROOM, after: prev }, { heldAt: () => ({ id: id22(), mid: pat.mid }) }), await mErr({ by: sam.d, room: ROOM, after: prev }, { heldAt: () => null }), await mErr({ by: sam.d, ver: 2, edited: { by: sam.mid, at }, after: [3, MSG.slice(1) + 'A', pat.mid] }, seen)];
    const maForged = [await mErr({ by: sam.d, room: ROOM, after: prev, signer: stranger }, { heldAt: () => ({ id: id22(), mid: pat.mid }) }), await mErr({ by: sam.d, room: ROOM, after: prev, signer: stranger }, { heldAt: () => null })];
    t('a message that names another hash for a number this device holds, another message before it, or another place than its version before: refused as before (`writer` head, `chain`), and each error names the signing device', mh.code === 'writer' && mh.detail === 'head' && mh.by === sam.d.did && ma.map(e => e.code).join() === 'chain,chain,hole,chain' && [ma[0], ma[1], ma[3]].every(e => e.by === sam.d.did), JSON.stringify([mh, ma]));
    t('…but one that names a place where this device holds nothing (`hole`) names nobody: the server numbers the messages, so a place left out is never its writer\'s word', ma[2].code === 'hole' && ma[2].by === undefined, JSON.stringify(ma[2]));
    t('…and without its writer\'s signature each is only a bad signature, naming nobody', mhForged.code === 'sig' && mhForged.by === undefined && maForged.every(e => e.code === 'sig' && e.by === undefined), JSON.stringify([mhForged, maForged]));
    let asked = null; await env.openMessage(await forgeMsg(w, { by: sam.d, room: ROOM, after: prev }), w.ctx({ heldAt: (room, seq) => { asked = [room, seq]; return { id: prevId, mid: pat.mid }; } }));
    t('after: the device is asked for the room and the number the message names', same(asked, [ROOM, 4]));
    await P('after: malformed (a number with no message, or a message at number 0)', 'format', w, { after: [4, '', ''] }, {}, { after: [0, '', ''] });
    // shape
    const sm = over => ec(() => env.sealMessage({ tid: w.tid, me: sam.d, head: w.head(), ring: w.ringFor(['team', 'bookings']), room: ROOM, id: MSG, ver: 1, after: [0, '', ''], mid: sam.mid, text: 'x', at: T0, ...over }));
    const file = { fid: 'f_1', name: 'a.jpg', type: 'image/jpeg', size: 10, n: 1, key: rnd(32), nonce: rnd(8) };
    const bad = [['text over 4,000 characters', { text: 'x'.repeat(4001) }], ['51 mentions', { mentions: Array.from({ length: 51 }, newMid) }], ['a mention twice', { mentions: [pat.mid, pat.mid] }], ['11 files', { files: Array.from({ length: 11 }, () => file) }], ['a file with a field the protocol does not have', { files: [{ ...file, path: '/etc' }] }],
      ['a file of no chunks', { files: [{ ...file, n: 0 }] }], ['a file over 200 MiB', { files: [{ ...file, size: LIMITS.fileBytes + 1 }] }], ['a file key of another length', { files: [{ ...file, key: rnd(16) }] }], ['thumbnails over their share', { files: [{ ...file, thumb: 'x'.repeat(42000) }] }], ['an edit mark on a first version', { edited: { by: sam.mid, at } }],
      ['a later version with no edit mark', { ver: 2 }], ['a system word that is not one', { sys: 'Joined!' }], ['a reply to nothing', { reply: 'x' }], ['text that is not text', { text: 5 }]];
    const let_ = []; for (const [what, over] of bad) if ((await sm(over)) !== 'shape') let_.push(what + ': ' + await sm(over));
    t('sealMessage() refuses, as shape, what no reader would take', let_.length === 0 && (await sm({ text: 'x'.repeat(4000) })) === 'ok' && (await sm({ text: '😀'.repeat(4000) })) === 'ok' && (await sm({ files: Array.from({ length: 10 }, () => file), mentions: Array.from({ length: 50 }, newMid) })) === 'ok', let_.join('; '));
    await P('message, shape on opening: text over the limit, though sealed and signed', 'shape', w, { inner: i => { i.text = 'x'.repeat(4001); } });
    await P('message, shape on opening: a deleted message that still carries a reply', 'shape', w, { gone: true, ver: 2, inner: i => { i.reply = prevId; } }, { floorMsg: () => 1 }, { gone: true, ver: 2 });
    t('sealMessage() refuses a room that is none (kind), a missing key (epoch) and what is not a message (format); a cut emoji is sealed as U+FFFD', (await sm({ room: 'lobby' })) === 'kind' && (await sm({ ring: {} })) === 'epoch' && (await sm({ id: 'short' })) === 'format' && (await sm({ after: [1, '', ''] })) === 'format' && (await sm({ mid: 'sam' })) === 'format'
      && (await env.openMessage({ ...(await env.sealMessage({ tid: w.tid, me: sam.d, head: w.head(), ring: w.ringFor(['team', 'bookings']), room: ROOM, id: MSG, ver: 1, after: [0, '', ''], mid: sam.mid, text: 'cut \ud83d', at: T0 })), ...row }, w.ctx())).text === 'cut �');
    const sizes = []; for (const n of [0, 150, 151, 1000, 4000]) sizes.push(b64u.dec((await env.sealMessage({ tid: w.tid, me: sam.d, head: w.head(), ring: w.ringFor(['team', 'bookings']), room: ROOM, id: MSG, ver: 1, after: [0, '', ''], mid: sam.mid, text: '😀'.repeat(n), at: T0 })).ct).length);
    t('a sealed message is always one of the sizes up to 64 KiB', sizes.every(n => proto.padSizes(LIMITS.messageSealed).includes(n)) && sizes[0] === 512 && sizes[4] === 32768, sizes.join());
  }
  /* ---------------------------------------------------- file chunks ---------------------------------------------------- */
  {
    const f = env.newFile(), g = env.newFile(), fid = 'f_' + id22(), data = [rndBytes(1000), rndBytes(1000), rndBytes(10)], n = 3;
    const sealed = []; for (let i = 0; i < n; i++) sealed.push(await env.sealChunk(f, fid, i, n, data[i]));
    const opened = []; for (let i = 0; i < n; i++) opened.push(await env.openChunk(f, fid, i, n, sealed[i]));
    t('a file: a key of 32 bytes and a nonce prefix of 8, as text for the message; each chunk sealed is its bytes and a 16-byte tag, and opens', b64u.dec(f.key).length === 32 && b64u.dec(f.nonce).length === 8 && f.key !== g.key && sealed.every((s, i) => s.length === data[i].length + 16) && opened.every((o, i) => eq(o, data[i])));
    const iv = cat(b64u.dec(f.nonce), new Uint8Array([0, 0, 0, 1]));
    t('a chunk by hand: AES-256-GCM, nonce = prefix ‖ u32(i), additional data "vdex-org file v1\\n<fid>\\n<i>/<n>"', eq(await gcm('decrypt', b64u.dec(f.key), iv, te.encode('vdex-org file v1\n' + fid + '\n1/3'), sealed[1]), data[1]));
    const oc = (file, id, i, total, bytes) => ec(() => env.openChunk(file, id, i, total, bytes));
    t('chunks swapped: a chunk does not open at another place', (await oc(f, fid, 1, n, sealed[0])) === 'format' && (await oc(f, fid, 0, n, sealed[1])) === 'format');
    t('a file cut short: a chunk of 3 does not open as a chunk of 2, nor the reverse', (await oc(f, fid, 0, 2, sealed[0])) === 'format' && (await oc(f, fid, 1, 2, sealed[1])) === 'format' && (await oc(f, fid, 0, 4, sealed[0])) === 'format');
    const cut = new Uint8Array(sealed[0]); cut[5] ^= 1;
    t('a chunk of another file, under another key, altered, or cut does not open', (await oc(f, 'f_other', 0, n, sealed[0])) === 'format' && (await oc(g, fid, 0, n, sealed[0])) === 'format' && (await oc(f, fid, 0, n, cut)) === 'format' && (await oc(f, fid, 0, n, sealed[0].subarray(0, 500))) === 'format' && (await oc({ key: f.key, nonce: g.nonce }, fid, 0, n, sealed[0])) === 'format');
    t('a chunk number outside the file, more chunks than a file may have, or more than 4 MiB in a chunk is refused', (await oc(f, fid, 3, n, sealed[0])) === 'format' && (await ec(() => env.sealChunk(f, fid, -1, n, data[0]))) === 'format' && (await ec(() => env.sealChunk(f, fid, 0, LIMITS.fileChunks + 1, data[0]))) === 'format'
      && (await ec(() => env.sealChunk(f, fid, 0, 1, new Uint8Array(LIMITS.chunk + 1)))) === 'size' && (await env.sealChunk(f, fid, 0, 1, new Uint8Array(LIMITS.chunk))).length === LIMITS.chunkSealed && (await ec(() => env.openChunk(f, fid, 0, 1, new Uint8Array(LIMITS.chunkSealed + 1)))) === 'size');
  }

  /* ============================================ split.js, merge3.js, shape.js ============================================ */
  {
    const booking = { id: 'b1', date: '2026-12-02', title: 'Harbour', crew: ['c1'], gear: ['g1'], gearQty: { g1: 2 }, venueId: 'v1', quote: { number: 'Q-1', lines: [{ id: 'l1', desc: 'Shoot day', qty: 1, price: 900 }], updatedAt: 5 }, invoiceGoneAt: 9, budget: { lines: [{ id: 'x', desc: 'Van', rate: 80 }], updatedAt: 6 },
      hires: [{ id: 'h1', name: 'Sam Rivera', role: 'Sound', rate: 450, rateUnit: 'day', days: 2 }, { id: 'h2', name: 'Jo Chen', role: '1st AC' }], rentals: [{ id: 'r1', item: 'Easyrig', from: 'Dock Rentals', cost: 60 }], licences: [{ id: 'm1', kind: 'Music', title: 'Slow Pour', cost: 0 }], updatedAt: 7 };
    const frozen = JSON.stringify(booking), { core, money } = split.split('booking', booking);
    const coreText = JSON.stringify(core), leak = proto.MONEY_SPLIT.booking.fields.filter(f => f in core).concat(Object.entries(proto.MONEY_SPLIT.booking.rows).flatMap(([list, fs]) => core[list].flatMap(r => fs.filter(f => f in r).map(f => list + '.' + f))));
    t('split(booking): the core holds no money field at all, in the record or in any row; what it was given is not changed', leak.length === 0 && !/450|Q-1|"cost"|"rate"|"days"|"budget"/.test(coreText) && JSON.stringify(booking) === frozen && core.title === 'Harbour' && core.hires[0].name === 'Sam Rivera' && core.updatedAt === 7, leak.join());
    t('…and the money part holds the quote, the invoice\'s deletion mark, the budget, and each row\'s money by the row\'s id', same(money, { quote: booking.quote, invoiceGoneAt: 9, budget: booking.budget, rows: { hires: { h1: { rate: 450, rateUnit: 'day', days: 2 } }, rentals: { r1: { cost: 60 } }, licences: { m1: { cost: 0 } } } }));
    t('join(): the two parts make the record again', same(split.join('booking', core, money).record, booking) && split.join('booking', core, money).dropped.length === 0);
    const planted = { ...core, budget: { lines: [{ id: 'evil', desc: 'Bribe', rate: 1e6 }] }, quoteGoneAt: 1, hires: [{ ...core.hires[0], rate: 1 }, { ...core.hires[1], rate: 9999, days: 30 }], rentals: [{ ...core.rentals[0], cost: 1 }] };
    const j = split.join('booking', planted, money), jNone = split.join('booking', planted, null);
    t('join() takes money from the money part only: money planted in a core is dropped and named, and the real money stands', same(j.record, booking) && same([...j.dropped].sort(), ['budget', 'hires.days', 'hires.rate', 'quoteGoneAt', 'rentals.cost']) && !('budget' in jNone.record) && !('rate' in jNone.record.hires[1]) && jNone.dropped.length === 5);
    t('join() takes nothing but money from the money part, and nothing for a row the core does not have', same(split.join('booking', core, { ...money, title: 'Renamed', crew: [], rows: { hires: { h1: { rate: 450, name: 'Mallory' }, ghost: { rate: 1 } } } }).record.hires.map(h => h.name + ':' + h.rate), ['Sam Rivera:450', 'Jo Chen:undefined']) && split.join('booking', core, { title: 'Renamed' }).record.title === 'Harbour');
    const person = { id: 'c1', name: 'Sam Rivera', role: 'Sound', rate: 450, rateUnit: 'day', notes: '' }, sp = split.split('crew', person);
    t('split(crew): the person\'s rate and its unit leave; join() puts them back, and drops a rate planted in the core', same(sp.core, { id: 'c1', name: 'Sam Rivera', role: 'Sound', notes: '' }) && same(sp.money, { rate: 450, rateUnit: 'day' }) && same(split.join('crew', sp.core, sp.money).record, person) && same(split.join('crew', { ...sp.core, rate: 1 }, sp.money), { record: person, dropped: ['rate'] }));
    t('split(): money is null where there is nothing to move, and for a kind that has no money part', split.split('booking', { id: 'b2', date: '2026-12-02', hires: [{ id: 'h', name: 'Jo' }] }).money === null && split.split('gear', { id: 'g1', name: 'Lens' }).money === null && split.split('venue', { id: 'v', rate: 1 }).money === null && same(split.join('venue', { id: 'v' }, { rate: 1 }), { record: { id: 'v' }, dropped: [] }));
    // (an owner's decision: an item's value and price are money, in its money part, VALUE_READS)
    t('split(): an item\'s value and price go to its money part', same(split.split('gear', { id: 'g1', value: 6000, price: 5000 }), { core: { id: 'g1' }, money: { value: 6000, price: 5000 }, client: null }) && same(split.join('gear', { id: 'g1', value: 1 }, { value: 6000 }), { record: { id: 'g1', value: 6000 }, dropped: ['value'] }));
    const hostile = JSON.parse('{"id":"b3","date":"2026-12-02","hires":[{"id":"__proto__","name":"x","rate":5},{"id":"constructor","rate":6}],"__proto__":{"polluted":1}}'), hs = split.split('booking', hostile);
    t('split() and join() are not moved by inert names: a row called __proto__ plants nothing', ({}).polluted === undefined && ({}).rate === undefined && hs.core.hires.every(h => !('rate' in h)) && Object.keys((hs.money || {}).rows || {}).length === 0 && split.join('booking', hs.core, JSON.parse('{"rows":{"hires":{"__proto__":{"rate":7}}}}')).record.hires.every(h => !('rate' in h)));
    // foreign(): fields of pages the device lacks stay as they were
    const before = { id: 'b1', date: '2026-12-02', title: 'Harbour', crew: ['c1', 'c2'], crewStatus: { c1: 'confirmed' }, crewCall: { c1: '07:00' }, gear: ['g1'], gearQty: { g1: 2 }, kits: ['k1'], venueId: 'v1' }, saved = { id: 'b1', date: '2026-12-03', title: 'Harbour, day 2', crew: [], gear: [], kits: [], venueId: '' };
    t('foreign(): a member with Bookings alone saves a booking, and its crew, kit and venue are as they were', same(split.foreign('booking', saved, before, ['team', 'bookings']), { ...before, date: '2026-12-03', title: 'Harbour, day 2' }));
    t('foreign(): only the pages the device lacks are put back', same(split.foreign('booking', saved, before, ['team', 'bookings', 'crew', 'venues']), { ...saved, gear: ['g1'], gearQty: { g1: 2 }, kits: ['k1'] }) && same(split.foreign('booking', saved, before, ['team', 'bookings', 'crew', 'gear', 'venues']), saved));
    t('foreign(): a field the copy before did not have, on a page the device lacks, is not let in', same(split.foreign('booking', { id: 'b1', date: '2026-12-02', crew: ['c9'], venueId: 'v9', kits: ['k9'] }, { id: 'b1', date: '2026-12-02' }, ['team', 'bookings']), { id: 'b1', date: '2026-12-02' }));
    // crewStatus and crewCall are keyed by crew ids and by the booking's own hire rows' ids: the hire rows' entries are the member's to change
    const hb = { id: 'b1', date: '2026-12-02', crew: ['c1'], hires: [{ id: 'h1', name: 'Sam' }, { id: 'h2', name: 'Jo' }], crewStatus: { c1: 'confirmed', h1: 'asked', h2: 'asked' }, crewCall: { c1: '07:00', h2: '06:30' } }, noCrew = ['team', 'bookings'];
    const hs1 = split.foreign('booking', { ...hb, crewStatus: { c1: 'confirmed', h1: 'confirmed', h2: 'asked' }, crewCall: { c1: '07:00', h1: '08:00', h2: '06:30' } }, hb, noCrew);
    t('foreign(): without Crew, a hired person\'s status and call time changed by the member stand', same(hs1.crewStatus, { c1: 'confirmed', h1: 'confirmed', h2: 'asked' }) && same(hs1.crewCall, { c1: '07:00', h1: '08:00', h2: '06:30' }));
    const hs2 = split.foreign('booking', { ...hb, crew: [], crewStatus: { c1: 'declined', c9: 'confirmed', h1: 'asked', h2: 'asked' }, crewCall: { h2: '06:30' } }, hb, noCrew);
    t('foreign(): without Crew, a crew member\'s status and call time are put back as they were, and none is let in', same(hs2.crewStatus, hb.crewStatus) && same(hs2.crewCall, hb.crewCall) && same(hs2.crew, ['c1']));
    const hs3 = split.foreign('booking', { ...hb, hires: [hb.hires[0]], crewStatus: { c1: 'confirmed', h1: 'asked' }, crewCall: { c1: '07:00' } }, hb, noCrew);
    t('foreign(): without Crew, a hire row deleted takes its status and call time with it, and the crew\'s stay', same(hs3.crewStatus, { c1: 'confirmed', h1: 'asked' }) && same(hs3.crewCall, { c1: '07:00' }) && hs3.hires.length === 1);
    const hs4 = split.foreign('booking', { ...hb, hires: [...hb.hires, { id: 'h3', name: 'Mika' }], crewStatus: { h1: 'asked', h2: 'asked', h3: 'confirmed' }, crewCall: { h3: '09:00' } }, hb, noCrew);
    t('foreign(): without Crew, a hire row added brings its own status and call time; a form that wrote no crew entries wipes none', same(hs4.crewStatus, { c1: 'confirmed', h1: 'asked', h2: 'asked', h3: 'confirmed' }) && same(hs4.crewCall, { c1: '07:00', h3: '09:00' }));
    t('foreign(): with Crew, both maps are the member\'s as written; a hire row called __proto__ plants nothing', same(split.foreign('booking', { ...hb, crewStatus: {} }, hb, ['team', 'bookings', 'crew']).crewStatus, {}) && split.foreign('booking', JSON.parse('{"id":"b1","hires":[{"id":"__proto__"}],"crewStatus":{"__proto__":{"polluted":1}}}'), hb, noCrew).crewStatus.polluted === undefined && ({}).polluted === undefined);
    t('foreign(): a log keeps its booking for a member without Bookings; a record made new is left as written; other kinds have nothing foreign', same(split.foreign('log', { id: 'l', title: 't' }, { id: 'l', bookingId: 'b1' }, ['team', 'tcnotes']), { id: 'l', title: 't', bookingId: 'b1' }) && same(split.foreign('booking', saved, null, ['team', 'bookings']), saved) && same(split.foreign('crew', { id: 'c' }, { id: 'c', x: 1 }, []), { id: 'c' }));
    t('kindOfList() and listOfKind(): the store\'s lists and their kinds', Object.entries(proto.LIST_KIND).every(([list, kind]) => split.kindOfList(list) === kind && split.listOfKind(kind) === list) && split.kindOfList('shifts') === null && split.listOfKind('bmoney') === null && split.kindOfList('__proto__') === null);
  }
  {
    const merge = (kind, b, m, th) => m3.merge3(kind, b, m, th), mc = fn => code('MergeError', fn);
    const base = { id: 'b1', date: '2026-12-02', title: 'Harbour', start: '07:30', notes: 'n', crew: ['c1'], gearQty: { g1: 1, g2: 1 }, shots: [{ id: 's1', text: 'Wide' }, { id: 's2', text: 'Interview' }, { id: 's3', text: 'Keg roll' }], stakeholders: [{ name: 'Ana' }], updatedAt: 10 };
    const r1 = merge('booking', base, { ...base, title: 'Harbour film', updatedAt: 20 }, { ...base, start: '07:00', gearQty: { g1: 2, g2: 1 }, updatedAt: 30 });
    t('merge3: changed on one side only, that side\'s value; objects merge key by key; the time of the last change is the later one', same(r1.merged, { ...base, title: 'Harbour film', start: '07:00', gearQty: { g1: 2, g2: 1 }, updatedAt: 30 }) && r1.conflicts.length === 0 && r1.gone === null);
    const r2 = merge('booking', base, { ...base, start: '08:00', notes: 'same' }, { ...base, start: '07:00', notes: 'same' });
    t('merge3: changed on both to the same, that value; to different values, mine is kept and the place is noted with theirs', r2.merged.notes === 'same' && r2.merged.start === '08:00' && same(r2.conflicts, [{ path: ['start'], mine: '08:00', theirs: '07:00' }]));
    const mineShots = [{ id: 's1', text: 'Wide, at dawn' }, { id: 's3', text: 'Keg roll' }, { id: 's4', text: 'Mine' }], theirShots = [{ id: 's1', text: 'Wide' }, { id: 's2', text: 'Interview' }, { id: 's3', text: 'Keg roll, tracking' }, { id: 's5', text: 'Theirs' }];
    const r3 = merge('booking', base, { ...base, shots: mineShots }, { ...base, shots: theirShots });
    t('merge3: a list of things with ids merges by id: a row added on either side stays, a row deleted on one side and untouched on the other goes, rows changed on one side each keep their change', same(r3.merged.shots, [{ id: 's1', text: 'Wide, at dawn' }, { id: 's3', text: 'Keg roll, tracking' }, { id: 's4', text: 'Mine' }, { id: 's5', text: 'Theirs' }]) && r3.conflicts.length === 0);
    const r4 = merge('booking', base, { ...base, shots: base.shots.filter(x => x.id !== 's2') }, { ...base, shots: base.shots.map(x => (x.id === 's2' ? { ...x, text: 'Interview, two lights' } : x.id === 's1' ? { ...x, text: 'Theirs' } : x)) });
    const r5 = merge('booking', base, { ...base, shots: base.shots.map(x => (x.id === 's1' ? { ...x, text: 'Mine', done: true } : x)) }, { ...base, shots: base.shots.map(x => (x.id === 's1' ? { ...x, text: 'Theirs', lens: '50mm' } : x)).filter(x => x.id !== 's3') });
    t('merge3: a row I deleted and they changed stays deleted, noted; a row changed on both merges field by field, mine kept where both changed', !r4.merged.shots.some(x => x.id === 's2') && r4.conflicts.length === 1 && r4.conflicts[0].path.join('/') === 'shots/s2' && r4.conflicts[0].mine === undefined && r4.conflicts[0].theirs.text === 'Interview, two lights' && r4.merged.shots[0].text === 'Theirs'
      && same(r5.merged.shots, [{ id: 's1', text: 'Mine', done: true, lens: '50mm' }, { id: 's2', text: 'Interview' }]) && same(r5.conflicts, [{ path: ['shots', 's1', 'text'], mine: 'Mine', theirs: 'Theirs' }]));
    const r6 = merge('booking', base, { ...base, crew: ['c1', 'c2'], stakeholders: [{ name: 'Ana' }, { name: 'Tom' }] }, { ...base, crew: ['c1', 'c3'], stakeholders: [{ name: 'Dee' }] });
    t('merge3: other lists (ids alone, rows without ids) are taken whole: mine kept, theirs noted', same(r6.merged.crew, ['c1', 'c2']) && same(r6.merged.stakeholders, [{ name: 'Ana' }, { name: 'Tom' }]) && same(r6.conflicts.map(c => c.path.join('/')).sort(), ['crew', 'stakeholders']) && same(r6.conflicts.find(c => c.path[0] === 'crew').theirs, ['c1', 'c3']));
    const r7 = merge('booking', base, { ...base, shots: [base.shots[2], base.shots[0], base.shots[1]] }, { ...base, shots: base.shots.map(x => (x.id === 's2' ? { ...x, text: 'Changed' } : x)) });
    const r8 = merge('booking', base, { ...base, title: 'Mine' }, { ...base, shots: [base.shots[1], base.shots[0], base.shots[2]] });
    const r8b = merge('booking', base, { ...base, shots: base.shots.map(x => (x.id === 's1' ? { ...x, text: 'Mine' } : x)) }, { ...base, shots: [base.shots[1], base.shots[0], base.shots[2]] });
    t('merge3: the order of a list is mine where I changed it, else theirs', same(r7.merged.shots.map(x => x.id + x.text), ['s3Keg roll', 's1Wide', 's2Changed']) && same(r8.merged.shots.map(x => x.id), ['s2', 's1', 's3']) && r8.merged.title === 'Mine' && same(r8b.merged.shots.map(x => x.id + x.text), ['s2Interview', 's1Mine', 's3Keg roll']));
    // deletions
    const edited = { ...base, title: 'Edited' };
    t('merge3: deleted by them and edited by me: mine comes back with gone "theirs" (restore it?)', same(merge('booking', base, edited, null), { merged: edited, conflicts: [], gone: 'theirs' }));
    t('merge3: edited by them and deleted by me: the deletion wins, gone "mine"', same(merge('booking', base, null, edited), { merged: null, conflicts: [], gone: 'mine' }));
    t('merge3: deleted on one side and untouched on the other, or on both: gone, with nothing to ask', same(merge('booking', base, base, null), { merged: null, conflicts: [], gone: null }) && same(merge('booking', base, null, { ...base }), { merged: null, conflicts: [], gone: null }) && same(merge('booking', base, null, null), { merged: null, conflicts: [], gone: null }));
    const role = merge('role', null, { id: 'gaffer', name: 'Gaffer', updatedAt: 5 }, { id: 'gaffer', name: 'gaffer', updatedAt: 9 });
    t('merge3: no base (the same record made on two devices): what both have stays, mine where they differ', role.merged.name === 'Gaffer' && role.merged.updatedAt === 9 && role.conflicts.length === 1 && role.conflicts[0].theirs === 'gaffer');
    // hostile and broken input
    const evil = JSON.parse('{"id":"b1","date":"2026-12-02","__proto__":{"polluted":1},"gearQty":{"__proto__":{"polluted":2},"constructor":{"prototype":{"polluted":3}}},"shots":[{"id":"__proto__","text":"x"}]}');
    const r9 = merge('booking', base, evil, { ...base, gearQty: JSON.parse('{"constructor":5,"g9":1}') });
    t('merge3: __proto__, constructor and prototype are inert: nothing is planted, and they are not in what comes back', ({}).polluted === undefined && Object.getPrototypeOf(r9.merged) === Object.prototype && !JSON.stringify(r9.merged).includes('polluted') && !Object.prototype.hasOwnProperty.call(r9.merged, '__proto__') && r9.merged.gearQty.g9 === 1 && !Object.prototype.hasOwnProperty.call(r9.merged.gearQty, 'constructor'));
    const nest = n => { let v = { leaf: 1 }; for (let i = 0; i < n; i++) v = { k: v }; return v; };
    t('merge3: nesting too deep is refused as a MergeError, not a crash; so is what is not plain data', (await mc(() => merge('booking', base, { ...base, x: nest(40) }, base))) === 'depth' && (await mc(() => merge('booking', base, { ...base, x: nest(20000) }, base))) === 'depth' && merge('booking', base, { ...base, x: nest(20) }, base).merged.x.k !== undefined
      && (await mc(() => merge('booking', base, { ...base, when: new Date(0) }, base))) === 'shape' && (await mc(() => merge('booking', base, { ...base, f() {} }, base))) === 'shape' && (await mc(() => merge('booking', base, [1], base))) === 'shape' && (await mc(() => merge('booking', 'text', base, base))) === 'shape' && (await mc(() => merge('booking', base, { ...base, n: NaN }, base))) === 'shape');
    const strips = merge('booking', { ...base, shared: { rows: { strips: ['a'] } } }, { ...base, shared: { rows: { strips: ['a', 'b'] } } }, { ...base, shared: { rows: { strips: ['a', 'c'] } } });
    t('merge3: a booking\'s list of strips a shared link made is joined, as the store joins it', same(strips.merged.shared.rows.strips, ['a', 'b', 'c']) && strips.conflicts.length === 0);
    const frozenBase = JSON.stringify(base); merge('booking', base, { ...base, title: 'x' }, { ...base, notes: 'y' }).merged.shots[0].text = 'changed in the result';
    t('merge3: what it is given is never changed, and what it returns shares nothing with it', JSON.stringify(base) === frozenBase);
    // a timecode log, as store.mergeLog() merges it
    const note = (id, text, upd) => ({ id, frames: 100, text, at: '2026-12-02T10:00:00.000Z', upd });
    const logBase = { id: 'l1', title: 'Day 1', rate: '25', notes: [note('n1', 'one', 1), note('n2', 'two', 1), note('n3', 'three', 1)], script: { name: 'v1' }, scriptAt: 5, updatedAt: 10 };
    const logMine = { ...logBase, title: 'Day 1, A cam', notes: [note('n1', 'one, mine', 7), note('n3', 'three', 1), note('n4', 'mine', 3)], dead: { n2: 50 }, updatedAt: 40 };
    const logTheirs = { ...logBase, notes: [note('n1', 'one, theirs', 9), note('n2', 'two, edited before it was deleted elsewhere', 20), note('n3', 'three', 1), note('n5', 'theirs', 4)], script: { name: 'v2' }, scriptAt: 8, updatedAt: 30 };
    const lg = merge('log', logBase, logMine, logTheirs), byId = Object.fromEntries(lg.merged.notes.map(x => [x.id, x.text]));
    t('merge3(log): notes are the union by id, each by its own time; a note deleted on one side stays deleted by the log\'s own mark; the script goes by its time', same(byId, { n1: 'one, theirs', n3: 'three', n4: 'mine', n5: 'theirs' }) && lg.merged.script.name === 'v2' && lg.merged.scriptAt === 8 && same(lg.merged.dead, { n2: 50 }) && lg.merged.title === 'Day 1, A cam' && lg.merged.updatedAt === 40 && lg.conflicts.length === 0 && lg.gone === null);
    t('merge3(log): a log whose notes are not things with ids is refused', (await mc(() => merge('log', logBase, { ...logMine, notes: [{ text: 'no id' }] }, logTheirs))) === 'shape');
    logCase = { logBase, logMine, logTheirs };
  }
  {
    const okBody = { booking: { id: 'b1', date: '2026-12-02', title: 'Harbour', endDate: '2026-12-04', start: '07:30', crew: ['c1'], gear: [], gearQty: { g1: 2 }, editDays: [{ date: '2026-12-10', start: '09:00', end: '17:00' }], stakeholders: [{ name: 'Ana', phone: '' }], shots: [{ id: 's1', text: 'Wide', done: false }], breakMinutes: '', checks: { 'confirmed:deposit-received': 1 }, hires: [{ id: 'h1', name: 'Sam' }], updatedAt: T0 },
      tpl: { id: 't1', name: 'Wedding', base: 'wedding', icon: '💍', gear: ['g1'], deliverables: [{ name: 'Film', dueDays: 30 }] }, chk: { wedding: { confirmed: ['Deposit received'] } }, crew: { id: 'c1', name: 'Sam Rivera', role: 'Sound', phone: '+1 555 0101', notes: '' },
      gear: { id: 'g1', name: 'Sony FX6', category: 'Camera', value: 6000, qty: 1, purchased: '2024-01-31', warranty: '', serviceEvery: '', log: [{ id: 'x', date: '2026-01-01', kind: 'Service', cost: 120, note: '' }] }, kit: { id: 'k1', name: 'Interview set', gear: ['g1'], gearQty: { g1: 2 } },
      venue: { id: 'v1', name: 'Taproom', geo: { lat: 51.5, lon: -0.11 }, perms: { tripods: 'allowed' }, checked: '2026-11-12' }, policy: { id: 'p1', type: 'Equipment', provider: 'ProShield', cover: 12000, premium: 640, renewal: '2026-12-23' },
      log: { id: 'l1', title: 'Day 1', created: '2026-12-02', rate: '23.976', mode: 'free', notes: [{ id: 'n1', frames: 1200, text: 'Take 1', at: '2026-12-02T10:00:00.000Z', kind: 'roll', take: 1 }], sync: null, take: 1, autoTakes: true, script: null, scriptAt: 0, dead: { n0: T0 } },
      role: { id: 'gaffer', name: 'Gaffer', updatedAt: T0 }, team: { name: 'Harbour Films', notes: 'Read the code out when you let someone in.' }, dir: { name: 'Sam Rivera', email: 'sam@example.com' }, dev: { label: 'Sam\'s phone', kind: 'ios' }, arch: { id: 'b0', title: 'Old job', date: '2025-01-01', where: 'drive', at: T0 },
      billing: { taxRate: 20, prefix: 'INV-', updatedAt: T0 }, pricelist: { list: [{ id: 'p', desc: 'Shoot day', cat: 'Crew', unit: 'day', price: 900 }], region: 'UK', updatedAt: T0 },
      bmoney: { quote: { number: 'Q-1', date: '2026-12-02', lines: [{ id: 'l', desc: 'Shoot day', qty: '1', price: '900' }], taxRate: 20, status: 'Draft', deposit: '' }, invoiceGoneAt: T0, budget: { lines: [{ id: 'x', desc: 'Van', rate: 80 }], updatedAt: T0 }, rows: { hires: { h1: { rate: 450, rateUnit: 'day', days: 2 } }, rentals: { r1: { cost: 60 } }, licences: {} } },
      cmoney: { rate: 450, rateUnit: 'day' }, gmoney: { rows: { log: { x: { cost: 120 } } } } }; // (gmoney: B3, idea 15)
    okBody.project = { id: 'p1', name: 'Harbour series', status: 'Active', statusAt: T0, colour: '#2e9d6a', links: [{ id: 'l1', label: 'Brief', url: 'https://example.com' }] }; // (B4a, idea 5)
    okBody.ttpl = { id: 't1', name: 'Interview day', what: 'booking', days: 2, gear: ['g1'], hires: [{ id: 'h', role: 'Sound', name: '' }] }; okBody.tmoney = { quote: { lines: [{ id: 'l', desc: 'Day', qty: 1, price: 900 }] }, rows: { hires: { h: { rate: 450, rateUnit: 'day' } } } }; // (B4a, idea 13)
    okBody.avail = { id: 'm1', days: [{ id: 's1', from: '2026-12-02', to: '2026-12-03', part: '', busy: true }], box: { d1: 'x' }, by: 'm1', updatedAt: T0 }; // (B4b, idea 2)
    okBody.appr = { id: 'a1', what: 'confirm', ref: 'b1', mid: 'm1', want: 'Confirmed', from: 'Hold', steps: [{ id: 's1', op: 'ask', mid: 'm1', did: 'd1', at: T0, note: '', hn: 3, sig: 'x' }], updatedAt: T0 }; // (B4b, idea 3)
    okBody.claim = { id: 'm1.c1', mid: 'm1', at: T0, ct: 'sealed', box: { d1: 'x' }, by: 'm1', updatedAt: T0 }; okBody.gwish = { id: 'w1', name: 'Second FX6', why: 'B camera', prio: 'high', by: 'm1', mid: 'm1', want: '2027-03-01', state: 'wish', at: T0 }; okBody.gwmoney = { price: 6000, saved: 500, hire: 180 }; // (Team Budget)
    okBody.rcard = { id: 'rc1', name: 'Standard', currency: 'GBP', tax: 20, isDefault: true, defAt: T0, clients: ['Harbour Co'], rows: [{ id: 'r', what: 'role', ref: 'Camera operator', day: 650, half: 375 }] }; // (B4c, idea 7)
    okBody.tpay = { id: 'p1', type: 'salary', name: 'Kim Producer', crewId: 'c3', cat: 'Production', amount: 3000, every: 'month', from: '2026-01-01', to: '', currency: 'GBP', region: 'GB-SCT', dept: 'd1', projectId: null, note: '', by: 'm1', updatedAt: T0 }; // (Team Budget, §15.17)
    okBody.cli = { id: 'c9', name: 'Ana Ortiz', kind: 'client', jobTitle: 'Producer', companies: ['co1'], phone: '+1 555 0199', billingAddress: '9 Lane', taxNumber: 'GB9' }; okBody.cteam = { id: 't1', name: 'Camera team', notes: '' }; okBody.comp = { id: 'co1', name: 'Harbour Co', phone: '', email: 'hello@example.com', website: 'https://example.com', billingAddress: '1 Quay St', taxNumber: 'GB123', notes: '' }; // (Contacts, clients scope)
    const missing = Object.keys(proto.KINDS).filter(k => !okBody[k]), refusedGood = Object.keys(okBody).filter(k => !shape.check(k, okBody[k]).ok).map(k => k + ' (' + shape.check(k, okBody[k]).why + ')');
    t('shape: every kind of the protocol has a shape, and a good body of each kind passes and comes back as an equal copy', missing.length === 0 && refusedGood.length === 0 && Object.keys(okBody).every(k => same(shape.check(k, okBody[k]).body, okBody[k]) && shape.check(k, okBody[k]).body !== okBody[k]), missing.concat(refusedGood).join(', '));
    const b = okBody.booking, bad = {
      'booking: no id': ['booking', { ...b, id: undefined }], 'booking: an id that is not text': ['booking', { ...b, id: 5 }], 'booking: no date': ['booking', { ...b, date: '' }], 'booking: a date that is no day': ['booking', { ...b, date: '2026-02-30' }], 'booking: a date as a number': ['booking', { ...b, date: 20261202 }],
      'booking: an end more than 5 years after the start': ['booking', { ...b, endDate: '2032-01-01' }], 'booking: over 400 edit days': ['booking', { ...b, editDays: Array.from({ length: 401 }, () => ({ date: '2026-12-10' })) }], 'booking: crew that is not a list': ['booking', { ...b, crew: 'c1' }], 'booking: crew ids that are not text': ['booking', { ...b, crew: [1] }],
      'booking: quantities that are not an object': ['booking', { ...b, gearQty: [2] }], 'booking: a row that is not an object': ['booking', { ...b, shots: ['Wide'] }], 'booking: a row whose id is not text': ['booking', { ...b, hires: [{ id: 7, name: 'Sam' }] }], 'booking: a title that is not text': ['booking', { ...b, title: { toString: 1 } }],
      'booking: a time that is no time': ['booking', { ...b, start: 'early' }], 'booking: a number that is an object': ['booking', { ...b, breakMinutes: { n: 1 } }], 'booking: text over its length': ['booking', { ...b, title: 'x'.repeat(5001) }], 'booking: nested too deep': ['booking', { ...b, x: Array.from({ length: 40 }).reduce(v => [v], 1) }],
      'booking: something that is not data': ['booking', { ...b, when: new Date(0) }], 'crew: no id': ['crew', { name: 'Sam' }], 'gear: a purchase date that is no date': ['gear', { id: 'g', purchased: 'last year' }], 'kit: gear that is not a list': ['kit', { id: 'k', gear: { g1: 1 } }], 'venue: a place that is not an object': ['venue', { id: 'v', geo: '51.5,-0.11' }],
      'policy: a renewal that is no date': ['policy', { id: 'p', renewal: '23/12/2026' }], 'log: notes that are not a list': ['log', { id: 'l', notes: {} }], 'log: a note with no id': ['log', { id: 'l', notes: [{ text: 'x' }] }], 'log: two notes with one id': ['log', { id: 'l', notes: [{ id: 'n' }, { id: 'n' }] }], 'log: a script that is text': ['log', { id: 'l', script: 'INT. KITCHEN' }],
      'role: no name': ['role', { id: 'r', name: '  ' }], 'dir: a name over 80 characters': ['dir', { name: 'x'.repeat(81) }], 'dev: a kind of device that does not exist': ['dev', { label: 'x', kind: 'fridge' }], 'dev: a label over 40 characters': ['dev', { label: 'x'.repeat(41), kind: 'web' }],
      'bmoney: a field that is not money': ['bmoney', { title: 'Renamed' }], 'bmoney: a row field that is not money': ['bmoney', { rows: { hires: { h1: { name: 'Mallory' } } } }], 'bmoney: rows of a list that has no money': ['bmoney', { rows: { shots: { s1: { cost: 1 } } } }], 'bmoney: a quote that is text': ['bmoney', { quote: 'Q-1' }],
      'cmoney: a field that is not money': ['cmoney', { rate: 1, name: 'Sam' }], 'cmoney: a client\'s billing address (client data, sealed with the clients key)': ['cmoney', { rate: 1, billingAddress: '1 Quay St' }], 'pricelist: a list that is an object': ['pricelist', { list: {} }], 'a kind that does not exist': ['film', { id: 'x' }], 'an inherited name as a kind': ['constructor', {}], 'a body that is a list': ['booking', [b]], 'no body': ['crew', null] };
    const let_ = Object.keys(bad).filter(k => { const r = shape.check(...bad[k]); return r.ok !== false || typeof r.why !== 'string' || !r.why; });
    t('shape: a body that would break a page or a merge is refused, with the place that did not pass', let_.length === 0 && shape.check('booking', { ...b, crew: 'c1' }).why === 'booking.crew' && shape.check('booking', { ...b, endDate: '2032-01-01' }).why === 'booking.endDate', 'let through: ' + let_.join(', '));
    const messy = shape.check('booking', JSON.parse('{"id":"b1","date":"2026-12-02","__proto__":{"a":1},"constructor":2,"callSheet":{"prototype":3,"notes":"kept"},"new":{"field":[1,{"deep":true}]}}'));
    t('shape: inert keys are dropped at every depth; a field no table names is let through as plain data; undefined is left out as JSON leaves it out', messy.ok && same(messy.body, { id: 'b1', date: '2026-12-02', callSheet: { notes: 'kept' }, new: { field: [1, { deep: true }] } }) && same(shape.check('crew', { id: 'c', role: undefined }).body, { id: 'c' }) && ({}).a === undefined);
    let threw = false; for (const v of [undefined, null, 5, 'x', [], () => 1, Symbol('s'), new Date(0)]) for (const k of [undefined, null, 5, 'booking', {}, 'toString']) { try { const r = shape.check(k, v); if (r.ok) threw = true; } catch { threw = true; } }
    t('shape: check() never throws and passes nothing that is not a body', !threw);
    const every = [...proto.MONEY_SPLIT.booking.fields.map(f => ['bmoney', { [f]: f.endsWith('At') ? 1 : { updatedAt: 1 } }]), ...Object.entries(proto.MONEY_SPLIT.booking.rows).map(([list, fs]) => ['bmoney', { rows: { [list]: { r: Object.fromEntries(fs.map(f => [f, f === 'rateUnit' ? 'day' : 1])) } } }]), ...proto.MONEY_SPLIT.crew.fields.map(f => ['cmoney', { [f]: f === 'rateUnit' ? 'day' : 1 }])]; // (a client's billing details are client data, not money: proto.js BILLING_FIELDS, Contacts)
    t('shape: every field of MONEY_SPLIT has its place in the money parts\' shapes', every.every(([k, v]) => shape.check(k, v).ok), every.filter(([k, v]) => !shape.check(k, v).ok).map(([, v]) => JSON.stringify(v)).join());
  }

  /* ------------------------------ agreement with js/store.js (where a page can load it) ------------------------------ */
  if (arg.store) {
    const store = await import(arg.store), { logBase, logMine, logTheirs } = logCase;
    const blank = more => ({ version: 1, updatedAt: 0, profile: {}, bookings: [], crew: [], gear: [], insurance: [], kits: [], venues: [], logs: [], shifts: [], deleted: {}, calSync: { events: {} }, templates: {}, projectTemplates: [], billing: { updatedAt: 0 }, priceList: { list: null, region: '', updatedAt: 0 }, myRoles: [], ...more });
    const tidy = l => ({ ...l, notes: [...l.notes].sort((a, b) => (a.id < b.id ? -1 : 1)) }); // the order of notes is each device's own (js/store.js sameCopy)
    const viaStore = store.mergeLog(logMine, logTheirs, {}), viaDb = store.mergeDb(blank({ logs: [logMine] }), blank({ logs: [logTheirs] })).logs[0], viaMerge3 = m3.merge3('log', logBase, logMine, logTheirs).merged;
    t('[store] a log changed on two devices (notes added, edited and deleted on each, a new script on one, a new title on the other): merge3 gives what store.mergeLog and store.mergeDb give', same(tidy(viaMerge3), tidy(viaStore)) && same(tidy(viaMerge3), tidy(viaDb)), keys.canon(tidy(viaMerge3)).slice(0, 300) + ' ≠ ' + keys.canon(tidy(viaStore)).slice(0, 300));
    const back = m3.merge3('log', logBase, logTheirs, logMine).merged, backStore = store.mergeLog(logTheirs, logMine, {});
    t('[store] …and from the other device\'s side, where merge3 and the store both end with the same notes, script and marks', same(tidy(back).notes, tidy(backStore).notes) && same(back.script, backStore.script) && back.scriptAt === backStore.scriptAt && same(back.dead, backStore.dead) && same(tidy(back).notes, tidy(viaMerge3).notes));
    const tie = (a, b) => [m3.merge3('log', logBase, { ...logBase, notes: [a] }, { ...logBase, notes: [b] }).merged.notes[0].text, store.mergeLog({ ...logBase, notes: [a] }, { ...logBase, notes: [b] }, {}).notes[0].text];
    const n = (text, upd, more = {}) => ({ id: 'n1', frames: 1, text, at: '2026-12-02T10:00:00.000Z', upd, ...more }), ties = [tie(n('a', 5), n('b', 5)), tie(n('b', 5), n('a', 5)), tie(n('a', 0), n('b', 0)), tie(n('same', 5, { z: 1 }), n('same', 5, { z: 1 }))];
    t('[store] two copies of a note with the same time are settled as the store settles them, the same from either side', ties.every(([mine, theirs]) => mine === theirs) && ties[0][0] === ties[1][0], JSON.stringify(ties));
    // a booking: one device edits its notes, the other its budget and its stripboard; and a quote deleted on one
    const bBase = { id: 'b1', date: '2026-12-02', title: 'Harbour', notes: '', crew: ['c1'], hires: [{ id: 'h1', name: 'Sam', rate: 400, rateUnit: 'day' }], budget: { lines: [{ id: 'x', desc: 'Van', rate: 80 }], updatedAt: 10 }, board: { list: [{ id: 's1' }], cast: [], updatedAt: 10 }, quote: { number: 'Q-1', lines: [], updatedAt: 10 }, updatedAt: 10 };
    const bMine = { ...bBase, notes: 'Bring the long lens', title: 'Harbour Brewing', updatedAt: 50 };
    const bTheirs = { ...bBase, budget: { lines: [{ id: 'x', desc: 'Van', rate: 95 }, { id: 'y', desc: 'Parking', rate: 20 }], updatedAt: 30 }, board: { list: [{ id: 's1' }, { id: 's2' }], cast: ['ANA'], updatedAt: 30 }, updatedAt: 30 };
    const dbBooking = store.mergeDb(blank({ bookings: [bMine] }), blank({ bookings: [bTheirs] })).bookings[0];
    const parts = x => split.split('booking', x), core = m3.merge3('booking', parts(bBase).core, parts(bMine).core, parts(bTheirs).core), money = m3.merge3('bmoney', parts(bBase).money, parts(bMine).money, parts(bTheirs).money);
    const joined = split.join('booking', core.merged, money.merged).record;
    t('[store] a booking changed on two devices (notes and title on one, budget and stripboard on the other): split, merge3 on each part and join give what store.mergeDb gives', same(joined, dbBooking) && core.conflicts.length === 0 && money.conflicts.length === 0, keys.canon(joined).slice(0, 400) + ' ≠ ' + keys.canon(dbBooking).slice(0, 400));
    // where they differ on purpose: the store takes the newer copy whole; merge3 keeps both sides' fields
    const s1 = { ...bBase, title: 'Mine', updatedAt: 50 }, s2 = { ...bBase, notes: 'Theirs', updatedAt: 60 };
    t('[store] (where the store would take the newer copy whole, merge3 keeps both devices\' fields: the reason the team space has it)', store.mergeDb(blank({ bookings: [s1] }), blank({ bookings: [s2] })).bookings[0].title === 'Harbour' && m3.merge3('booking', bBase, s1, s2).merged.title === 'Mine' && m3.merge3('booking', bBase, s1, s2).merged.notes === 'Theirs');
    // shape.js against the store's own data: every example record passes under its kind, whole or split
    store.loadSample();
    const refused = [];
    for (const [list, kind] of Object.entries(proto.LIST_KIND)) for (const rec of store.db[list] || []) {
      const p = split.split(kind, JSON.parse(JSON.stringify(rec))), c = p.core === null ? { ok: true, body: null } : shape.check(kind, p.core), mk = proto.MONEY_SPLIT[kind] && proto.MONEY_SPLIT[kind].into;
      if (!c.ok) refused.push(list + ': ' + c.why); else if (!same(c.body, p.core)) refused.push(list + ': changed by the check');
      if (p.money) { const m = shape.check(mk, p.money); if (!m.ok) refused.push(mk + ': ' + m.why); }
      if (p.client) { const k = proto.CLIENT_SPLIT[kind].into, c2 = shape.check(k, p.client); if (!c2.ok) refused.push(k + ': ' + c2.why); }
      if (!same(split.join(kind, p.core, p.money, p.client).record, JSON.parse(JSON.stringify(rec)))) refused.push(list + ': split and join lose something');
    }
    for (const [key, rid] of Object.entries(proto.SINGLE_KIND)) { const c = shape.check(rid.split(':')[0], JSON.parse(JSON.stringify(store.db[key]))); if (!c.ok) refused.push(key + ': ' + c.why); }
    t('[store] every example record of the store (loadSample) passes its kind\'s shape unchanged, whole or as core and money, and split and join lose nothing', refused.length === 0 && store.db.bookings.length > 5 && store.db.crew.length > 2, refused.join('; '));
    const bad = [{ id: '', date: '2026-12-02' }, { date: '2026-12-02' }, { id: 'x' }, { id: 'x', date: 5 }];
    t('[store] what the store leaves out of a list on load (a thing with no id, a booking with no date) is what the shape refuses', bad.every(x => !shape.check('booking', x).ok));
  }

  /* ----------------------------------- what this engine made, for the others to open ----------------------------------- */
  // …and the same, made once and kept at the end of this file as fixed vectors.
  async function make() {
    const d = await keys.newDevice(), me = await keys.openDevice(d.jwk, d.pub), r = await keys.newRecovery(), tm = await team();
    const tid = tm.tid, mid = newMid(), l = await keys.newLink({ tid, mid }), sc = keys.newScope(), obj = { n: 7, op: 'vector', body: { text: 'é😀', list: [1, 2.5, null, true] } };
    const rid = 'booking:k3f9', body = { id: 'k3f9', date: '2026-12-02', title: 'Harbour Brewing brand film' };
    const record = await env.sealRecord({ tid, me: tm.admin, head: tm.head(), ring: tm.ring, rid, ver: 1, pv: '', body, at: T0 });
    const tomb = await env.sealRecord({ tid, me: tm.admin, head: tm.head(), ring: tm.ring, rid, ver: 2, pv: await env.pvOf(record.ct), body: null, at: T0 + 1 });
    const msg = await env.sealMessage({ tid, me: tm.admin, head: tm.head(), ring: tm.ring, room: 'g', id: id22(), ver: 1, after: [0, '', ''], mid: tm.adminMid, text: 'Call time moved to 07:00', at: T0 });
    const file = env.newFile(), plain = rndBytes(40);
    return { device: { did: d.did, pub: d.pub, jwk: d.jwk }, signed: { obj, sig: await me.sign('log', obj), hash: await keys.hashOf(obj), canon: keys.canon(obj) }, safety: await keys.safetyCode(tid, d.did),
      recovery: { secret: r.secret, bundle: r.bundle, pub: r.pub, kc: r.kc }, link: { url: l.url, pack: l.pack, pub: l.pub, tid, mid },
      scope: { key: b64u.enc(sc.key), blind: b64u.enc(sc.blind), kc: await keys.kcOf(sc.key, sc.blind), rid, k: await keys.blindOf(sc.blind, rid) },
      wrap: await keys.wrap({ tid, s: 'money', e: 3, key: sc.key, blind: sc.blind, to: d.did, toDh: d.pub.dh, by: tm.admin }), wrapBy: tm.admin.pub.sign,
      wrapR: await keys.wrap({ tid, s: 'team', e: 1, key: sc.key, blind: sc.blind, to: 'recovery', toDh: r.pub.dh, by: tm.admin }),
      team: { tid, genesis: tm.entries[0], ring: Object.fromEntries(SCOPES.map(s => [s, { blind: b64u.enc(tm.ring[s].blind), keys: { 1: b64u.enc(tm.ring[s].keys[1]) } }])), rid, body, record, tomb, msg: { ...msg, seq: 1, mid: tm.adminMid } },
      chunk: { file, fid: 'f_vector', i: 1, n: 3, sealed: b64u.enc(await env.sealChunk(file, 'f_vector', 1, 3, plain)), plain: b64u.enc(plain) } };
  }
  async function opens(f, from) {
    const bad = [], must = (what, cond) => { if (!cond) bad.push(what); };
    const run = async (what, fn) => { try { must(what, await fn()); } catch (e) { bad.push(what + ' (' + (e && e.message) + ')'); } };
    await run('the device\'s keys, carried as d and imported as JWK', async () => { const me = await keys.openDevice(f.device.jwk, f.device.pub); return me.did === f.device.did && (await keys.verify(f.device.pub.sign, 'rec', f.signed.obj, await me.sign('rec', f.signed.obj))); });
    await run('its id', async () => (await keys.didOf(f.device.pub)) === f.device.did && f.device.did === 'd_' + b64u.enc(await sha(cat(b64u.dec(f.device.pub.sign), b64u.dec(f.device.pub.dh)))).slice(0, 22));
    await run('its signature, its canonical text and its hash', async () => (await keys.verify(f.device.pub.sign, 'log', f.signed.obj, f.signed.sig)) && keys.canon(f.signed.obj) === f.signed.canon && C(f.signed.obj) === f.signed.canon && (await keys.hashOf(f.signed.obj)) === f.signed.hash);
    await run('its safety code', async () => (await keys.safetyCode(f.team.tid, f.device.did)) === f.safety);
    await run('the recovery bundle', async () => { const p = await keys.openRecovery(f.recovery.secret, f.recovery.bundle, { ...f.recovery.pub, kc: f.recovery.kc }); const k = await keys.unwrap(f.wrapR, { tid: f.team.tid, me: p, byPub: f.wrapBy, kc: f.scope.kc }); return p.did === 'recovery' && b64u.enc(k.key) === f.scope.key && (await keys.verify(f.recovery.pub.sign, 'log', f.signed.obj, await p.sign('log', f.signed.obj))); });
    await run('the recovery bundle, by hand', async () => { const p = await rawPair(f.recovery.bundle, uncrock(f.recovery.secret), 'vdex-org recovery v1'); return p.magic === 'VXB1' && eq((await rawUnwrap(f.wrapR, f.team.tid, privJwk(p.dh, f.recovery.pub.dh), f.recovery.pub.dh)).blind, b64u.dec(f.scope.blind)); });
    await run('the join link and its package', async () => { const rl = keys.readLink(f.link.url.slice(f.link.url.indexOf('#'))); const p = await keys.openLink(rl.secret, f.link.pack, f.link.pub, rl.mid); return rl.tid === f.link.tid && rl.mid === f.link.mid && p.did === 'link:' + f.link.mid && (await keys.verify(f.link.pub.sign, 'link', f.signed.obj, await p.sign('link', f.signed.obj))); });
    await run('the scope\'s key check and blind id', async () => (await keys.kcOf(b64u.dec(f.scope.key), b64u.dec(f.scope.blind))) === f.scope.kc && (await keys.blindOf(b64u.dec(f.scope.blind), f.scope.rid)) === f.scope.k);
    await run('the wrap', async () => { const k = await keys.unwrap(f.wrap, { tid: f.team.tid, me: await keys.openDevice(f.device.jwk, f.device.pub), byPub: f.wrapBy, kc: f.scope.kc }); return b64u.enc(k.key) === f.scope.key && b64u.enc(k.blind) === f.scope.blind; });
    await run('the wrap, by hand', async () => { const k = await rawUnwrap(f.wrap, f.team.tid, privJwk(f.device.jwk.dh.d, f.device.pub.dh), f.device.pub.dh); return k.magic === 'VXW1' && k.scope === 5 && k.epoch === 3 && k.length === 166 && b64u.enc(k.key) === f.scope.key; });
    const ring = Object.fromEntries(Object.entries(f.team.ring).map(([s, r]) => [s, { blind: b64u.dec(r.blind), keys: { 1: b64u.dec(r.keys[1]) } }]));
    let state = null; await run('the genesis and the team\'s id', async () => { state = await log.verify([f.team.genesis], f.team.tid); return state.tid === f.team.tid && f.team.tid === 't_' + b64u.enc(await sha(te.encode(C((({ sig, ...rest }) => rest)(f.team.genesis))))).slice(0, 22); });
    const ctx = { tid: f.team.tid, ring, stateAt: n => (n === 0 ? state : null), headAt: n => (n === 0 ? state.head : null), floor: () => 0, held: () => null, heldAt: () => undefined, heldMsg: () => null, floorMsg: () => 0 };
    await run('the sealed record', async () => { const i = await env.openRecord(f.team.record, ctx); return same(i.body, f.team.body) && i.rid === f.team.rid && f.team.record.k === (await keys.blindOf(ring.bookings.blind, f.team.rid)); });
    await run('the sealed record, by hand', async () => { const o = await rawOpen(f.team.record.ct, ring.bookings.keys[1], 'vdex-org rec key v1', { t: f.team.tid, k: f.team.record.k, v: 1, f: 0 }); return o.magic === 'VXR1' && o.scope === 1 && o.epoch === 1 && o.flags === 0 && o.terminator === 0x80 && same(JSON.parse(o.text).body, f.team.body) && o.length === 512; });
    await run('the tombstone', async () => { const i = await env.openRecord(f.team.tomb, { ...ctx, floor: () => 1, held: () => ({ ver: 1, hn: 0, ct: f.team.record.ct }) }); return !('body' in i) && i.ver === 2 && i.pv === b64u.enc(await sha(b64u.dec(f.team.record.ct))).slice(0, 16); });
    await run('the sealed message', async () => (await env.openMessage(f.team.msg, ctx)).text === 'Call time moved to 07:00');
    await run('the file chunk', async () => b64u.enc(await env.openChunk(f.chunk.file, f.chunk.fid, f.chunk.i, f.chunk.n, b64u.dec(f.chunk.sealed))) === f.chunk.plain);
    t(`what ${from} made opens here: keys carried as d and imported as JWK, a signature, ids, a safety code, the recovery bundle, the join link, a wrap, a record, a tombstone, a message, a file chunk`, bad.length === 0, 'not: ' + bad.join('; '));
  }
  const mine = await make();
  await opens(mine, 'this engine itself');
  for (const f of arg.made || []) await opens(f, f.from);
  return { results: R, made: mine };
}
module.exports = { cases, MODULES, nodeCopy, nodeArg: async () => ({ made: VECTORS }) };

/* ------------------------------------------------------ the run ------------------------------------------------------ */
async function main() {
  const report = (where, res) => { if (!res || res.crashed) return ok(`[${where}] the cases ran`, false, res ? res.crashed : 'no answer'); for (const [name, passed, extra] of res.results) ok(`[${where}] ${name}`, passed, extra); };
  const dir = nodeCopy(ROOT), base = pathToFileURL(dir).href + '/';
  // Node first: what it makes goes to the page and to the Worker; what they make comes back to it
  let node, chrome, worker;
  try { node = await cases({ base, made: VECTORS }); report('node', node); } catch (e) { ok('[node] the cases ran', false, e && e.stack); }
  const { chromium } = require('playwright');
  const browser = await chromium.launch(), errors = [];
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.addInitScript(() => { localStorage.setItem('logi-tour', 'done'); });
    await ctx.addInitScript(acceptTerms());
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE); await page.waitForSelector('#rolodex .drum-btn');
    chrome = await page.evaluate(cases, { base: BASE + 'js/org/', store: BASE + 'js/store.js', made: [...VECTORS, ...(node ? [{ ...node.made, from: 'Node, in this run' }] : [])] });
    report('chromium', chrome);
  } catch (e) { ok('[chromium] the cases ran', false, e && e.stack); }
  await browser.close();
  ok('no script errors in the page', errors.length === 0, errors.join(' | '));
  const others = [...(node ? [{ ...node.made, from: 'Node, in this run' }] : []), ...(chrome ? [{ ...chrome.made, from: 'Chromium, in this run' }] : [])];
  try {
    worker = await inWorkerd(ROOT, cases, MODULES, { made: [...VECTORS, ...others] });
    if (worker === null) ok('[workerd] the cases ran', false, 'needs Wrangler\'s runtime: npm ci --prefix cloudflare');
    else report('workerd', worker);
  } catch (e) { ok('[workerd] the cases ran', false, e && e.stack); }
  // …and back in Node: what the page and the Worker made
  try {
    const back = [...(chrome ? [{ ...chrome.made, from: 'Chromium, in this run' }] : []), ...(worker && worker.made ? [{ ...worker.made, from: 'workerd, in this run' }] : [])];
    const res = await cases({ base, made: back, only: 'made' });
    for (const r of res.results.filter(x => /^what (Chromium|workerd)/.test(x[0]))) ok('[node] ' + r[0], r[1], r[2]);
    ok('each engine opened what the two others made', back.length === 2 && res.results.filter(x => /^what (Chromium|workerd)/.test(x[0])).length === 2);
  } catch (e) { ok('[node] what the others made', false, e && e.stack); }
  console.log('NOTE  keys made in Safari and in Firefox are not among the fixed vectors yet: the import of `d` as JWK is proven here for keys made by Node (OpenSSL), Chromium (BoringSSL) and workerd. Until someone supplies them, that case stays on the owner beta\'s list (§20.4).');
  fs.rmSync(dir, { recursive: true, force: true });
}

// TEST VECTORS. Things made once by Node (OpenSSL) and by Chromium (BoringSSL) with this code, kept so that any
// engine, and any later version of these files, can be checked against them. Every key, secret and recovery key
// below is a test vector made for this file: it protects nothing, belongs to no team, and must never be used for a
// real team.
const VECTORS = [
  {
    "from": "Node 22.23.5 (OpenSSL 3.5.9), the fixed vector",
    "device": {
      "did": "d_XjiqF4PsVuZE6FTTT8MEdz",
      "pub": {"sign": "BEW__D9ZkxQGAQ2e5_KGleGPwBfHxc5DJvZIw9nt7TeNUHTJTt07091AvksMCgQ3lXsi5vZp11yFFs79wdYf-Zo", "dh": "BAj4OeigPLk-n9yz_V-b0YTvgUzcsAH--HYb4bTE7QRaVGdRewxAyVLDzTMAmuldm-CCeIDTwUB7PmmUoPoeD7Q"},
      "jwk": {"sign": {"kty": "EC", "crv": "P-256", "d": "872tUAYFr6XR6YYK5M6myLmWLb2VCWs_PjuWWypJ7YM", "x": "Rb_8P1mTFAYBDZ7n8oaV4Y_AF8fFzkMm9kjD2e3tN40", "y": "UHTJTt07091AvksMCgQ3lXsi5vZp11yFFs79wdYf-Zo"}, "dh": {"kty": "EC", "crv": "P-256", "d": "Z5Q7z9u8p0OBueWFt4vfARdsG4UxKjk02IH1YJxAd4Y", "x": "CPg56KA8uT6f3LP9X5vRhO-BTNywAf74dhvhtMTtBFo", "y": "VGdRewxAyVLDzTMAmuldm-CCeIDTwUB7PmmUoPoeD7Q"}} },
    "signed": {
      "obj": {"n": 7, "op": "vector", "body": {"text": "é😀", "list": [1, 2.5, null, true]}},
      "sig": "uB7flJ57BiiR9cuPo8YNtBgPKvxXbHDOe-H2e5GSsujCvmKqeWGWnzsJcTw-v3keKaFgoercPAV1IOA5p8B_5g",
      "hash": "JfAZhS_FctrGJr5I8gFCX-TfnG0aM318VZvOTvrxgNM",
      "canon": "{\"body\":{\"list\":[1,2.5,null,true],\"text\":\"é😀\"},\"n\":7,\"op\":\"vector\"}" },
    "safety": "20199 44273 21460 52082 38228",
    "recovery": {
      "secret": "HPT7 CMBG JRNN DPXD Z8YV RNKM CC20 9QG2",
      "bundle": "VlhCMe7Cc8Otoeo_Ltr1y5IfzPAjGeteZEWQf6kJS-MQJ0se8-P0L8SYl08VAMMdJgjckypeHBkJUs6MZ9ekX4dM2LxCgemxxVsM08IhKxufycOV38rXdeBnfEFtwQSfYeUAPCXMPGaltdfqo25cDw",
      "pub": {"sign": "BNvlEmh8LajENHd3pEBcTCRDZHRSYOlKiOlXSNFd29c92yYwNQ0_J0Sx-lf__gSGxOKqiOgUb1tPHlUkIvlDA8c", "dh": "BBFlAgkv_7iR7JlncMR2ffTbN2qogMgn_ASLmYcdKhjzkk3vrXdesavTq-vNRqv2QSm8n2MIAvZ84xc7yvIM0AU"},
      "kc": "lrCFwCLJYg-HOjJD1ffSaA" },
    "link": {
      "url": "https://vdex.crowmade.app/index.html#team=dF9EU0Mxcm9GUmxyVENtVzVzZ2YyWHM3bV85NG5VemJuYlU5S1hsa3JarmNC9XtBkSpTOQZcX8ipuA",
      "pack": "VlhQMVI5ten_JU4CyQvamEkng5slQR4EyUlovRIJYdDPaB85xI65NFL_pWPe0vkersqC8wrwpIWyW9a-E9WUdQxHCChU2LpYdLM_GmlcaCc2zxQec_RjdmaoLju3FenAu2OJeAupbELsZcMJKWRQ1Q",
      "pub": {"sign": "BM42EyT9sBUqEnWxmOrXjhM_M37b3DTorHWs7dUvvYzuz4J1WQz2CdAMQDN3VpSvUnoVzQa__zcCoHNcTYWxgvY", "dh": "BHQAwRIrtgGf8oRAFwtr6qvyPahCSiN9zlVf_gJBsuXuLTXovF4QtkYHrab7rbqoGngMzRyTAKYqz7NUQglwZXQ"},
      "tid": "t_DSC1roFRlrTCmW5sgf2Xs7",
      "mid": "m_94nUzbnbU9KXlkrZ" },
    "scope": {"key": "x3b2K3vN4FxINwGHjycCchjZN4WisDlBM5fMP4YDch8", "blind": "UHnmI5o7ljOg852wWuMP8EBJpE1I8k74YzIzd0ykmFM", "kc": "_gV3FU8eusyw2xUWU6Bb2w", "rid": "booking:k3f9", "k": "Ckae-znqkEWs3P1vCFoB5X"},
    "wrap": {
      "s": "money",
      "e": 3,
      "to": "d_XjiqF4PsVuZE6FTTT8MEdz",
      "by": "d_CCWfab232uIewgpUVIZGWw",
      "ct": "VlhXMQUAAAADBKr663t8m8nojr6RVaRCc0gk9quBvSc5O_U8vhqrHhL3Zx_q5rJzHxDHOGYLqPBn4yXRzmoueCU6KS_51xAvyPt7XYqYHQYeew8bA2NtYkqtIRTS_cm0P8OlKKToDHuxe6xsaE5_qaAtULFwsymrrx2nR_6ALlHQsKtHrZJGJ8mn-Q4YUbgfzDBCggoZX6khshlUnT7HxskWHP25SQ",
      "sig": "cz26IvouJ10YS029H9ghcMZ1gsS6NI3TLBHRmwlqwP3Zd1C3GCD8h6SqzWlEV9Rsf9Cca3jAg3V-KNaSkvI1jQ" },
    "wrapBy": "BCg9QN-N7UpmtXNcrzijZexpsYvVRsr1RDt701Y1IKKQRuJcCtG2lkZELiSYxOV4ybBwH9qcOEZeF-xrIoGMIUQ",
    "wrapR": {
      "s": "team",
      "e": 1,
      "to": "recovery",
      "by": "d_CCWfab232uIewgpUVIZGWw",
      "ct": "VlhXMQAAAAABBIlxl0fBhV2B2jBgo2Ht4t7FRK915Qz20v2Vd6uZ8kpHy81vywQjELeAk0I7rhxXDLS-nP0fYSyJXWyIBrowL0TzCcHUCAjIpg04teDxOg3GSh01SpLvmoVvRPNn0fEDviMkmDX9gEFp229PFzi6wC8VIeFUWVsdRxcnpsNjpiiLWou95cQnwmSloqCuk9a1U8wUL12JzE8pFWQfpw",
      "sig": "ZPBrDjJtLVUURAmdVo29HW-PZImsUISmSyTPmOVLPu2Vhk_rvSrEIWA9jD6h4tZt1S5UnfQVBOSgHKRuGl2BTA" },
    "team": {
      "tid": "t_DSC1roFRlrTCmW5sgf2Xs7",
      "genesis": {"v": 1, "t": "", "n": 0, "prev": "", "at": 1796212345678, "by": "d_CCWfab232uIewgpUVIZGWw", "op": "genesis", "body": {"admin": {"mid": "m_VoMKGjlziH7BjABq", "ah": "84yN6zF7FB2wponbDEHL7_"}, "device": {"did": "d_CCWfab232uIewgpUVIZGWw", "sign": "BCg9QN-N7UpmtXNcrzijZexpsYvVRsr1RDt701Y1IKKQRuJcCtG2lkZELiSYxOV4ybBwH9qcOEZeF-xrIoGMIUQ", "dh": "BPQb8cLT6kjRNCOPkixGN9Ixhjcd0XC9e1yG76Ai75oTyMM28LeM1YIPp4koRaQNGpNvv7hPzNXg8pir2Hn_xjI"}, "recovery": {"sign": "BOmjnVbnUndVAvB7a20qNcMW5a025A2EkWjio2Ycz-OrXiz1AQsI4LjcW9_BcLEMksgPVXGedRQQQTo2nlwjkyM", "dh": "BMpXxF6NMuJVTH2PH9O_Nx6Bz2C4OsodMnIfzLMACjrLpeK-RsqeF11Ufgrh31dXQy3H7buImTbcOeoqjfGRipo", "kc": "ZTRL2c3vKcrdO5suGoNnlA"}, "scopes": {"team": {"kc": "--HdZXG3aG7eRbYQ4Zn-5g"}, "bookings": {"kc": "srTAXfQ_k19NgNp4oqYj0w"}, "crew": {"kc": "JEkZuT-PkXnCHt1MGDJffw"}, "gear": {"kc": "WZ8sv6Tk27aNKcHztbd4tg"}, "venues": {"kc": "l6srYlV0EIPX0oNyX-8X2g"}, "money": {"kc": "XpXbZoOdWX_xW-CUeeSS8w"}, "insurance": {"kc": "NxpT0iSAWT6Ei4fu4rPjbQ"}, "tcnotes": {"kc": "XIe9uTN1ng7IllbTLwAgLg"}}, "admit": "auto", "terms": "draft-2026-12-02"}, "sig": "HZFAL38-tX19FR7xcfzLWelaIB6Z4qw8GoCY9M65TwMjkygKHW5MKUfa1vaS1WF7L8kTgFcPRsXelQqK1xScDw"},
      "ring": {"team": {"blind": "0m2R0-x5FQ2-usAdCYfWAHhRCSomYpW7308IWfg0e5E", "keys": {"1": "zlA1DePh_mL4L68UXWSIdOCEsIqa0SXxeq7VnOijTuo"}}, "bookings": {"blind": "_iHP8mVJQZOy_-QOp77NdAjZC7fUTLBkvrh7JQsPfU0", "keys": {"1": "ymyDVmARllW-xTx9cfr78FYOVU-MhC-SW6xA3b4ZxFw"}}, "crew": {"blind": "G6e9FDFg9N4GR_gya8xfoZhACpEuukESAT0JeS4PyMg", "keys": {"1": "vhg1nD6sYu3lt6zT0-79ShfQFsO7hI3_FwYbIwHWBNk"}}, "gear": {"blind": "oSthGupVygwhhhJOLK33GiIj433Ztg51Doynl9X-m5E", "keys": {"1": "sZ9rA0-qUphJ_ueyO9LBoolOi3uFJyCzcWvT47_nw6Y"}}, "venues": {"blind": "QllqEqB_o9pya2Wz88AS8AaAg04wZ6gkD4XR8NqqIN8", "keys": {"1": "KfBBZ2OJYD8Zk6LzAj9lxjFuUC9fAUQdjMR-oZbJeq8"}}, "money": {"blind": "MUknEQYgORW4IBWI_WKSPwSksxp-NKvnW4DHwU25g8c", "keys": {"1": "lw9QwZQMrXDZaJrurcxLkhhVXE12SEMRZ4HEwPXchzg"}}, "insurance": {"blind": "LQuinL7yxTSpRREx_5KLI3XbvyDM4jA47nte5rBEzCA", "keys": {"1": "QnxbWWvKOyNf-tvJ9wGMC89tkLCL6YGOUdt06mmuGSs"}}, "tcnotes": {"blind": "h-rBqD-Mfd8tYChSEzhWLcSNzRY67ESd4qWZ5YwKUI0", "keys": {"1": "aopB9wjMZpjLLoWNWn9pEl9RbVbs58v0Ri8H-XTfzLc"}}},
      "rid": "booking:k3f9",
      "body": {"id": "k3f9", "date": "2026-12-02", "title": "Harbour Brewing brand film"},
      "record": {"s": "bookings", "k": "ClLbaoHtfbdyFNr_FGW2ne", "ver": 1, "e": 1, "f": 0, "ct": "VlhSMQABAAAAAWaz3KRs4KBQCT871vkrEFVjyoIKZIDwyQ35yh1eYG6PKT7wWSedBh_-zCugdzy1l4lsRAMdS48D0fuCXgJ3yReOceulvrFzLgNroxemecq4Q4jjvAIIcxVHG7bT_8_EubQKT5PnV_aHdV02KBZIbXudhhiC_BZr43LLnpxXh4_rJvnenjRYbneonBdiQR4oEZRaEk03KNIlQWiMX5Z2mspdL97LTezB7An5qwBgeleiCp0bxOxoVii81VdpJ1Slp9BnL08gjQww0ksAaxCqO-l1xXDDdtSx-s4aymEo7rvSBCFi86IywEj6H1ATDpUmAFu4uxyKbTwojnGnKSI1caL9dqyjzwnOmjlLqp_834_qzQSyZvP4KkPhZCdUMJ3qrflFZhdb2pfA01XniO7KVSfS-94l_yghJ8hWzd-Q5WzM1ltNX2g8ir0-UxHYNLdLF6XM55J-s_UkG1QDnj92rnpvvmq453ZzK9qWgwqj9KmVYljMNcjsXgNrU6SXBcFTzsjLp4EIQ1a-5ElpEbC6AtWBc7CeLMVvmapysK9B1Hn94H156HJh1RoZhEcjERC8ete4xD9QBc_IMG095zKjSanqCEUILxLFZyphIxEMcuakFYaghp92hKUKKH8jvFsRsX6u0t21kN4K3nMZmkJdNnj0HiGZMUY"},
      "tomb": {"s": "bookings", "k": "ClLbaoHtfbdyFNr_FGW2ne", "ver": 2, "e": 1, "f": 1, "ct": "VlhSMQEBAAAAAVCeguQHeUutQvKv-Lzd_WvVJQD24-rmyvdliSgeKzB_v1XTSNUaJGfyeDTyh3mCYODR2c7VbH13RgN5jMIVLwj7Fm-f_2yZwOSqTk7RlFIgrh1GLJUf26oehyGM_ADI8FcSahzU0g0OKP6fU7Lu_CdBpZv9ILUweXAZc4PPGOO6mMnc58NRxKYdtQ1qd7pSk9AMCIkIuEOK__FIaksLTsERZcNSjOtLruRJGNb-4W6jSgB5JrLI7PKiLh0qHacjCh7u4EVuU-i9HrTdxNWUEJ04fYQPmr3DGoIggXZA60E9It71j7O8HBL6ziVglOHDGxcMTTpsLt-5lhTE66f5tRvaxh1H2ptg8Dq0-M45F67DYb4P1K86Z3ybeusurS7mqyUDrnKUzkbwEl4Qn80woyedQx08u9VbPv0i5TX1hP_iYg6H52Eb9ZrdIElK-xUCnm13SwU4gll45m_pBXO3OyTiRNvDNiYuDTv7vb43525pmB04rBkkLoXKdeMxEw7bWmrC4R5K-xB6_A0moCvkGjC1Gtf3YVfziVr5E96HUeleWgZy0W2m_CQFKGB8R8RpCi1BySivU1sRx8J8YnkrELLnZ7gyd2rD0Z3hiSKL-k5gAaYpmfY0bgjFwhCHvdItTXJj4PCWvcpsZhQgqVRTQnqI4C_1aKo"},
      "msg": {"room": "g", "id": "VVrR2v76-PX4SzV7CRqCYe", "ver": 1, "e": 1, "f": 0, "ct": "VlhNMQAAAAAAAWBsWq3cGMtvHXseTOFjU789bZEXGmSF2qMD6FRmyryAxhvpmSbtjzpiov_XyRH3Y8BGhmHPFvjU-Ktvatid1u0lA1CDZUFe46o67ubB0J5cJQajn1sLoZuAF-BTCdcsynIX2e7YxjGuoV6hzuWbNEYd56m_jv1SPVEKfmAeHcOhT6QPnMTj2jjkDAMQIx7yZwjXOGRa3QX1kMpUe5lZq0Bl0p8lhTgXqumK4F5xaqN6bgwliZmxHYGBh_zSrXnvwofVZ2zWpX6ZT8knskZOqBuQufSc4gOTHxwAYVnRI7Xp3PxQfT19qLGNn41MZZtJJNrUwa5jITAp-duH0-sie0i9bcJTYHdY4R-e8CRFh4VZTybG_60Yo5_pI1fqwrrZot70DNZNraskXnE9HA7zcPcvQ1k5rv-svicLBf7g4lqq7_EP75I1UQhcHYLZhPaptDAZYSKihAVLhuvPDI3Fyga6_3i5LdsZZLnz2tpmh532CrAfGAyssJrAondLi_9Id6fbqtvO3bS6NgutqX_IgGbHAqcO8hjHt9rMOVJ1y7ketouItT494FLTZHD9Bb7ADDHpHx68hbN_bvVro1vF7Yi30030nyFg3Usu6Bg7-t1SAV275XLz9R764DaNMH8yENlTaaCQqxNN_vePh--wvAsrgFyi8uk", "seq": 1, "mid": "m_VoMKGjlziH7BjABq"} },
    "chunk": {"file": {"key": "r9bYMnQJkYNvqu3259K-oyY9F4jqhYjqAcISSHG8VX4", "nonce": "710KPeosofw"}, "fid": "f_vector", "i": 1, "n": 3, "sealed": "hjbl1Tu1asO4t4Mc_8VEeYhpPjKVw44DUM6yArVAh7LPM9Ckv5ZIq9uZZX0bY4yMlWrLA-2daTI", "plain": "8opOwX8L2-S1O9oUUvoIymdTo6XE7JMF1cw7pYOxw4FJ0EP-t9KE2w"} },
  {
    "from": "Chromium 158.0.8127.36 (BoringSSL), the fixed vector",
    "device": {
      "did": "d_dbBRXJjdZWXvfDvFCcdDzm",
      "pub": {"sign": "BHl9RTzCgqP4-rv9eg6fX2gl6h8z9-remueP0KCYPzvqCyZU6QkHERjAtKI0BXPuM68d2H1i4CR7S2Zv07noUJo", "dh": "BO4nkIAPL6Zd9oi2fPEJajzNOJKL2Pfopvv9oR8Qllk-qKwECpRhNiWexwxCt_Gd_FLVyajIi2HGqW8OnZEr9GY"},
      "jwk": {"sign": {"kty": "EC", "crv": "P-256", "d": "yln59T8EDiRLn1kW5KlfmzE9g_ITknZTuIP7gKBwYwk", "x": "eX1FPMKCo_j6u_16Dp9faCXqHzP36t6a54_QoJg_O-o", "y": "CyZU6QkHERjAtKI0BXPuM68d2H1i4CR7S2Zv07noUJo"}, "dh": {"kty": "EC", "crv": "P-256", "d": "M125v-a8XFX_7N7EWvHkYBEMZrkWVrIbqygzYG_rNnI", "x": "7ieQgA8vpl32iLZ88QlqPM04kovY9-im-_2hHxCWWT4", "y": "qKwECpRhNiWexwxCt_Gd_FLVyajIi2HGqW8OnZEr9GY"}} },
    "signed": {
      "obj": {"n": 7, "op": "vector", "body": {"text": "é😀", "list": [1, 2.5, null, true]}},
      "sig": "F3AmDR8qSbkuiVPye48A-uXT5x6TAaME0AvfcowO508rX7mGws6zLZ6A5_HHKMyaQjdyP9IX0z1pNwz_6YbSFw",
      "hash": "JfAZhS_FctrGJr5I8gFCX-TfnG0aM318VZvOTvrxgNM",
      "canon": "{\"body\":{\"list\":[1,2.5,null,true],\"text\":\"é😀\"},\"n\":7,\"op\":\"vector\"}" },
    "safety": "07874 62109 30537 36804 04317",
    "recovery": {
      "secret": "6GSJ MCPD 37F2 XS7Z S644 YD72 Y8W5 PJ7N",
      "bundle": "VlhCMeClKk95cpiU6RcgxnrjcOP3IVJNHVMdQDO6cPyiOMUxB5EwryQxH779CLdez7XDxvlcbiF3MDJISND4QpUt74koeHYIcwad1h6SrNb6ezop5TwXfhGOGqnNhJMu0UUeVNR3KaFx-RHaQQK5nw",
      "pub": {"sign": "BPfcL_3QMwXaRi1iuu127BwtB98FiQnXzHUgLSF4Pu3n4r1H-N6wfVlrO9qOWlemGekaa6SMJ9m6StMy3zHBaVU", "dh": "BD1ByDb-ACwkIpub1c6Ngc0F1a2-aSRDUfsfjlrGrnVxH21jNxXf3rtnV2dhergRKN295qc-iqTPOmOWbnRIbNY"},
      "kc": "dLcaQEfwPwlrKXyCFM_xtQ" },
    "link": {
      "url": "https://vdex.crowmade.app/index.html#team=dF9hdTZQdFBRNW9jNDN1Y01oWjdSOFY2bV9uMXRQUnpic0dKZHlGQWp1hhvL6In_LqNsfs17H2vPIw",
      "pack": "VlhQMQ2sl224LwhdqwJDUF-rnSG_TFGn5jhiOqQYWmoO_t6kGIKPJmp8GfJtxqHsIME9p8Dsu-DDWZNxFswgbjnUYviYyq8LwNIJRVlgFEEBw-VxLvjRSRygGp9GZAzftn7bZq3WqpEEbhLpTpvIyw",
      "pub": {"sign": "BNgjwYkPeOo8UjXmqm5K5ff48cc2XZ93yJ1Q4GQU64K-XawRTBsigxt_GAHg30HtY6dTQpgxrCMwBgvR-nO4Yaw", "dh": "BF7IFB554_NRkL8H9gxupWAlLnv9ptQ9vL4XyFmeERTtgWsJxxuu7CIHCahKgnG-xkd9HmuTSP5aXOY-GVMcswY"},
      "tid": "t_au6PtPQ5oc43ucMhZ7R8V6",
      "mid": "m_n1tPRzbsGJdyFAju" },
    "scope": {"key": "DG0hGEqPrmplu_gl-aZeflwHQUPOwFEwaw0N9p1e868", "blind": "xsFWnBuuwT2rRQKc_GJcbHLPBXpT-xYdI_7eb0Q0-6A", "kc": "hgJvGHBglRC8gdKqebCWzQ", "rid": "booking:k3f9", "k": "6664ROSKIwayt8BtldOFkm"},
    "wrap": {
      "s": "money",
      "e": 3,
      "to": "d_dbBRXJjdZWXvfDvFCcdDzm",
      "by": "d_g6vKDQFuyYOXoL-sm3N3WU",
      "ct": "VlhXMQUAAAADBJXv5jJjyjU4mQuteXGQvPmZGw8kqWPtcBZRPl23h7-Mz5kwrQljGsJOgQkx6Ck0eKZW7ghyDlSwBmDU4Ghu5XVjNO1zHu2ak8j6fW-18HT_Oi9W65vwXEkvl8txXj-l-3XaPv2ZkSR8KxZiAjc1DpAOSRKB0TrNYsjgaS_eN3CeWyOGVbYYha04xPUFE7a3OGHPdJ-9A1WV1fXWgw",
      "sig": "6gsaWSMJShLj7Vux-rPlTzEuWizAhrma36OE__OLTdbCz2WQoJxw7dykhfpkuxad-16yzXoNK6slNhcaUGuIrA" },
    "wrapBy": "BBa3h9sIztVLq04f9VIPhbXlZ3SHFuroPo47SqiwIO8TzmOZtLL6dgX2ZoqCUzS6PAr5aVDLqbnTrohFQdd9PqE",
    "wrapR": {
      "s": "team",
      "e": 1,
      "to": "recovery",
      "by": "d_g6vKDQFuyYOXoL-sm3N3WU",
      "ct": "VlhXMQAAAAABBIlcJmkQ-fgjLDAlxbaKeTeYrMkxT0avAJVRPbL7xZ0mKZyC7jfi0Dkp4lzD7CX61wvuK5JoH6FpLhyGMZGmj0FUO0pHSWvAPAMczRo9zxzBEm7j5UMOq3KMU8hTK6y__UyMauSxdil5z9itBaanqjD2VV84IHSBhB4soKJYJzopI0NpFeBVnFpmdOu391O2q1u3iRkiU8u9VgTWZQ",
      "sig": "nGjotsG-37tQTohBejAiSTQm_lw9o7AVjfuCWcNr1MNe9JjMl_rq4BT5nB5owCcymO5ZL8qLCadYsf87qU_r5Q" },
    "team": {
      "tid": "t_au6PtPQ5oc43ucMhZ7R8V6",
      "genesis": {"v": 1, "t": "", "n": 0, "prev": "", "at": 1796212345678, "by": "d_g6vKDQFuyYOXoL-sm3N3WU", "op": "genesis", "body": {"admin": {"mid": "m_QkTM9pxAiYVm4Ra9", "ah": "FTLFoNBz9rrz7-txvkWRr1"}, "device": {"did": "d_g6vKDQFuyYOXoL-sm3N3WU", "sign": "BBa3h9sIztVLq04f9VIPhbXlZ3SHFuroPo47SqiwIO8TzmOZtLL6dgX2ZoqCUzS6PAr5aVDLqbnTrohFQdd9PqE", "dh": "BMip_R0eVWfylS9_pVzTidL7aLEn9gas-xNNrj0wR8eYFhQsgXeQak-eH-FI5uksSHFMRs2PHTJD2mmxi0fXuBY"}, "recovery": {"sign": "BHFB-_UbHyCXJd2uqgZh5MZaSmsLaXsRTcmmbIX7Fbs4qlNhsbDVTVoyzrRp75xDOt_vReVmeOTHkXmZzDQrqik", "dh": "BOQvQilhl_GYCotcZmgRql5sjPVTb4vVSmOEnbgdpiJ3pfORXFe1LoAj0L85czbaBDZlXPgeDt4EtBe11hVPUI0", "kc": "k2XR-WLNyt2YAZYXYO8j9A"}, "scopes": {"team": {"kc": "N6IuxcQjHevwbeyGe8W7HQ"}, "bookings": {"kc": "hCt3qGFYbV4gfgFZdAA49g"}, "crew": {"kc": "TeHydJyBkeur-GBK4NBtLw"}, "gear": {"kc": "-Tfgh2vZAbOHUPe5P1CYSQ"}, "venues": {"kc": "RILFZdYsobMqIptCK1jvww"}, "money": {"kc": "1k_NSbJQrH_PL4hez3CEYg"}, "insurance": {"kc": "qrlRrBk2j8bgcBXw74gkfA"}, "tcnotes": {"kc": "1tIb9_Rh59D2ERQ8ZI-vAQ"}}, "admit": "auto", "terms": "draft-2026-12-02"}, "sig": "P70jdkmgZ4ZvKZfsVDMmP6zK7iQnRjtVTLieNHaqjvySlq128y-uXX2nfpCURLA7HmDuRtj4Nkj2PBHHpa4IPA"},
      "ring": {"team": {"blind": "asJpCYCB4oieJ6DmVqLH5v6V6k8WuFHZunNtXp4sWjw", "keys": {"1": "eWQAO_-6TyjeJlXKsyJcCr7hCa9PPIoPnEXBhkyEu1Q"}}, "bookings": {"blind": "IEcEI1_ibYXhqEh-1Q93FTwGByZ3EDV2E1mQldTSKjs", "keys": {"1": "zU2pNLTOSwfOX86Hwrjk1eqJCVaXplzbQNSms7OiQak"}}, "crew": {"blind": "Ha2z6qDrHPw2xZpIhBODq3tY834febdpGrMx4ENZb9w", "keys": {"1": "EEXdjcMmuL8rX_YQzgwXxhvsQY4CWPfeG0C1tqGJ7OY"}}, "gear": {"blind": "wKGCml6cI6jRxWax6KsyPELEpyz-6pnKklTdS43D9ag", "keys": {"1": "MP8_PUDSZb7ibhCeLiZO6tdFt9zZqwIcLq_wfJxg-Xc"}}, "venues": {"blind": "2FvZ0SFgsQNz6Z-b8SJF6YyH_vpOn6vU7jnqRSJv_ss", "keys": {"1": "ltp4pz8y43txWYu3Lk7hFEsJDZm_6tO63DvL4YSJGJ0"}}, "money": {"blind": "4hnkPj3PSiUjqrMeBB6dNTRAXRiRc4pK6F6vuWWTyGU", "keys": {"1": "FqFwCdYh8Xh_XNHHruD2hOBgT3rN9TJ5tjiC-pTGn4A"}}, "insurance": {"blind": "ho2Gc5KXASn_xmI8xYCnY2XhCDdkLFS6vgPfL9YpAcc", "keys": {"1": "jqnLzDyimVuJWknczFCfdaF_XL12JlkE_GxvC5ZI7qU"}}, "tcnotes": {"blind": "lf9909aQ6CxMaX24ohN5MZ6qNv7MT-rHyuCf2sICN98", "keys": {"1": "Ba3PzTMzkFppfR3RiRMrlLEONcRMddg1WMszxoUYXEE"}}},
      "rid": "booking:k3f9",
      "body": {"id": "k3f9", "date": "2026-12-02", "title": "Harbour Brewing brand film"},
      "record": {"s": "bookings", "k": "oHD2XCOMPNl4caVjtV6Lz7", "ver": 1, "e": 1, "f": 0, "ct": "VlhSMQABAAAAAZtpsmpxAcz6cbeev2uEBTtgrvkFI14yVmkk2Le1i2ybn6MqBXNogo8TwVNvEZD1rp3aRknDsRROF5PTwfwjngeGILJGHQbXltuYL7FesZDOcJGcxLErLunBLRmbgBnmXnvXANN4R6zcsxudTx8crpYFdZ2b35NahsdCwwoZlGl4QW-KK2neyeHv-_GJYjWQ5f7jb6dnL-pz9znWCkffvrTktaGwrUUSQs7fh1rOlS6s0ivN2_B1tzUV95Ew2BOuZi3B-H0n6WI8GCO6oko2jIX7DwreaMuUgAA4kI97bTMHeOeGWgcLoe9Fn3umxNB-AH4KbR6rQmmnwHYqVfqknoxpuJPgiwHhpvpNlYI3_Al8FlS5rMs8DGccDGZeefAuLMOjg2WhN48k1PBddhGkmZJ1f5bG3CDa-FIRMGEjtj0e4sqkuKq_CCpmfVe4-EA1U2syRFWDz_9BsDY9BjUoVGnW-F58AQZFMNzCtWNfpBOk0ZcZxxkvfhG0NV-W4X3MgqcttKsmf6qMFZUQW637FgNM_OS8SO_6bDLE09XddK9dXzze3OoXVuHehZ6vbv5nCT5xmiqZcjyeZwz1WFGxMVeGVkS-wYnn0CHcjSHze6i_5M2Xb4HlG4rh6Ei7mQ-uOJYCrjkO2VhiTs8coA2qhYLXUCZX79Q"},
      "tomb": {"s": "bookings", "k": "oHD2XCOMPNl4caVjtV6Lz7", "ver": 2, "e": 1, "f": 1, "ct": "VlhSMQEBAAAAAU8dKYqV7E-ngg0RIFcEkWDl-6dDbv-Vqi1tkKo4sjNNTnHVwHdzeix96SSwjtpobWUl-h6mSMJf9X1dBUnOBznfH7GhppSBKJnfOW4bpumGB7F-DAD2jnOVzwGgzykgluby49IKVknzONt45nyZx5e603RCSq3Qcxt7r1yq2kis8RBBTTsnowVft43agxmKHo4HIY0C_RuyNp4BJJrCPzf_1sNpxnxTiW7-vOzBrCCxwH21aKh5cncu9Jqmzkt81pImhnfzFN18iqfk19n9M-OIhu48A7r64TzDM__Lvb2jdXQCL8XdL2211hNpZIMvAsffQtrzr0KQt9L_ZiT7qIhu4baRD9Ja8KqAgtUhNaqovdCCtgJwWYUTR_MJ1s221pl3zNfSdorR1PWSlREbCTWP84ZB7c4sqXKmT5nbg000_IuWToV4JwWotFBDGRDDOk0lT9gofgS9Y72R7kFgETw_EMnGbig164bARuNtkeEdvtf3dmmMkAyQQG5dLi-nKnCpe4RUAbGLCqVHiLJ9PsV0o_9pJSbj2t7GwTNA69L6rs9IrCo0OKxBGWpa8jBMykrdnZHHd-QvTQABs6TAjh2TKfOyIlYKErUfuTy0YwszaBqABhQDg2HhTSvm5rYXmkn0E0RBcusimzcp_DfZTHOgSfJT4HE"},
      "msg": {"room": "g", "id": "OGatS1kdcnUtp08gRQ-n-q", "ver": 1, "e": 1, "f": 0, "ct": "VlhNMQAAAAAAAckaPcynuqZkOaljDnkeCHCB63rCQTrztNYZ6SSZpwOhE-z7V05h1PNeEgdHswvawSrb_crdlvay0nLLtfCZIzH7NzA43ZmD6Gzt2kZ2NKq2nPpFFZ1iNcGVUuiT-Sn-20m11nl9SWzBnSH6pnj7vtoQqRc-rUQ5Y778NPNrh8OdGz9BWHfLSthrU52XeFRr-DxKi9zjGzH4fhDrTXu0-XpIvZixdpeG-kF5EPOt-OJawcJ5msq0B2ifUVH1xUnZSXf4aCyMYkKnkKmofjjIXiJnsTFlXsE5DNoZv4NAHUU_bykKfZe1G6m_EZ-J_xS7MEeNu94f2g7JOlDLzjJR16t1ngcEzNcKiZroRDxHXBPqlpnL9Q2PfS6Uiw_L1TlilAiPSe-lq3LbDDld9aeTWESUooqxTovzkwCwR-EIGA88qKnLo1OGMq6RtEq01Mna7mKvR8wRw1Trsr1hP76z0T5H0mYlbkPhKnnDvQCCAqQYWyh-CoQjtSMvnyP28-bLV-2oDnL3Jf4r44gRplQB_dshJaOSxpibqdRLvaxybZG671GrMKh1AgWiPbwh3yzTF2R6P6fXyDBxROfH9tZkgt5n_eF9QMB5lu2YSHQQnp4dF6omToI1uwI8S8nm2OW9QQK-B-VHL7UVcDiugq6I4AUtecfTUbU", "seq": 1, "mid": "m_QkTM9pxAiYVm4Ra9"} },
    "chunk": {"file": {"key": "-zzREi1SN49-02nInsflDR--v7xDwbPB17SNLPIjaPk", "nonce": "FVhmLHtcAlk"}, "fid": "f_vector", "i": 1, "n": 3, "sealed": "w4yGXT2_xO0Nd1SFgvwoDKCOn6vblH5ziagpBqiFNMz0RitJNGaDV2K4ELhQ2fMDYF6HSfbkkmw", "plain": "CfyARUUFAGjTWIvcDirsVEfuGoeyLGlOnmlZ0AK0-jvO1qWDeRhJdQ"} },
];

if (require.main === module) main().catch(e => { console.log('FAIL the spec crashed — ' + (e && e.stack)); process.exit(1); });
