// Vdex for Organisations: the team's copy on this device, IndexedDB `logi-team` (docs/organisations-design.md §5.4,
// §5.5, §25.8). Nothing of a team is ever written in plain: every value in every store is { iv, ct, at }, AES-256-GCM
// under the cache key, with the store's name and the value's own key as additional data, so a value moved to another
// key, or to another store, does not open.
//
// The cache key is lock.orgKey(): made from the lock's data key, which a change of PIN keeps. A device with no PIN has
// no data key (the specs' `logi-lock-setup = skip`, and the one visit where a first PIN could not be stored): there a
// stand-in is used, an AES key that cannot be exported, kept in the database itself (`meta.standin`, the one value
// that is not sealed). When a PIN exists at a later open, everything is sealed again under orgKey() and the stand-in
// is deleted, in one transaction.
//
// The keys values are filed under are not secret and hold nothing of a record: a name from META_KEYS, a record's
// scrambled id, a log entry's number, a room's id and a message's number, a file's id and a chunk's number.
import * as lock from '../lock.js';
import { STORAGE, CACHE_V } from './proto.js';

export class CacheError extends Error {
  constructor(code, message) { super(message || code); this.name = 'CacheError'; this.code = code; }
}
const NAME = STORAGE.idb, STORES = STORAGE.stores;
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
const done = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const ended = tr => new Promise((res, rej) => { tr.oncomplete = () => res(); tr.onabort = tr.onerror = () => rej(tr.error || new Error('the cache would not take it')); });
const aad = (store, key) => enc.encode(store + '\n' + JSON.stringify(key));
const isBytes = v => Object.prototype.toString.call(v) === '[object Uint8Array]';

// A value as bytes: plain data as JSON, or bytes as they are (a sealed chunk is 4 MiB: no base64).
function pack(value) {
  if (isBytes(value)) { const out = new Uint8Array(value.length + 1); out[0] = 1; out.set(value, 1); return out; }
  const text = enc.encode(JSON.stringify(value)), out = new Uint8Array(text.length + 1); out.set(text, 1); return out;
}
const unpack = bytes => (bytes[0] === 1 ? bytes.slice(1) : JSON.parse(dec.decode(bytes.subarray(1))));
async function seal(key, store, k, value) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  return { iv, ct: await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(store, k) }, key, pack(value)), at: Date.now() };
}
// A value that does not open was sealed under another key (the PIN was taken off and a new one made), or was moved:
// this device's copy cannot be read any more.
async function unseal(key, store, k, box) {
  if (box === undefined) return undefined;
  try { return unpack(new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: box.iv, additionalData: aad(store, k) }, key, box.ct))); } catch { throw new CacheError('gone', 'this device\'s copy of the team cannot be read'); }
}

let conn = null; // { idb, key, db } while the database is open in this tab
const connect = () => new Promise((res, rej) => {
  const r = indexedDB.open(NAME, CACHE_V);
  r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => {};
});
// Sealed under the stand-in, sealed again under the PIN's key: read, opened and sealed outside any transaction (Web
// Crypto would let one end), then written in a single one, with the stand-in deleted in it.
async function reseal(idb, from, to) {
  const out = [];
  for (const s of STORES) {
    const tr = idb.transaction(s, 'readonly'), os = tr.objectStore(s), [ks, vs] = await Promise.all([done(os.getAllKeys()), done(os.getAll())]);
    for (let i = 0; i < ks.length; i++) { if (s === 'meta' && ks[i] === 'standin') continue; const box = await seal(to, s, ks[i], await unseal(from, s, ks[i], vs[i])); out.push([s, ks[i], { ...box, at: vs[i].at || box.at }]); }
  }
  const tr = idb.transaction(STORES, 'readwrite');
  for (const [s, k, box] of out) tr.objectStore(s).put(box, k);
  tr.objectStore('meta').delete('standin');
  await ended(tr);
}
async function cacheKey(idb) {
  const real = lock.orgKey ? await lock.orgKey() : null;
  const kept = await done(idb.transaction('meta', 'readonly').objectStore('meta').get('standin'));
  if (real) { if (kept) await reseal(idb, kept.key, real); return real; }
  if (lock.enabled()) throw new CacheError('locked', 'Vdex is locked');
  if (kept) return kept.key;
  const key = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const tr = idb.transaction('meta', 'readwrite'); tr.objectStore('meta').put({ key }, 'standin'); await ended(tr);
  return key;
}

function handle(c) {
  const live = () => { if (c.closed) throw new CacheError('gone', 'this device\'s copy of the team was closed or deleted'); return c.idb; };
  const range = ({ from, to } = {}) => (from !== undefined && to !== undefined ? IDBKeyRange.bound(from, to) : from !== undefined ? IDBKeyRange.lowerBound(from) : to !== undefined ? IDBKeyRange.upperBound(to) : null);
  const write = async ops => {
    const sealed = await Promise.all(ops.map(async ([op, s, k, v]) => (op === 'put' ? [op, s, k, await seal(c.key, s, k, v)] : [op, s, k])));
    if (!sealed.length) return;
    const tr = live().transaction([...new Set(sealed.map(o => o[1]))], 'readwrite');
    for (const [op, s, k, box] of sealed) { if (op === 'put') tr.objectStore(s).put(box, k); else tr.objectStore(s).delete(k); }
    await ended(tr);
  };
  const db = {
    async get(store, key) { return unseal(c.key, store, key, await done(live().transaction(store, 'readonly').objectStore(store).get(key))); },
    put: (store, key, value) => write([['put', store, key, value]]),
    del: (store, key) => write([['del', store, key]]),
    // The values of a store in the order of their keys. `keys: true` gives each key with its sealed size and the time
    // it was written, and opens nothing (what a tidy of `blobs` needs).
    async all(store, { from, to, limit = Infinity, reverse = false, keys = false } = {}) {
      const rows = await new Promise((res, rej) => {
        const out = [], req = live().transaction(store, 'readonly').objectStore(store).openCursor(range({ from, to }), reverse ? 'prev' : 'next');
        req.onerror = () => rej(req.error);
        req.onsuccess = () => { const cur = req.result; if (!cur || out.length >= limit) return res(out); if (!(store === 'meta' && cur.key === 'standin')) out.push([cur.key, cur.value]); cur.continue(); };
      });
      if (keys) return rows.map(([key, box]) => ({ key, size: box.ct.byteLength, at: box.at || 0 }));
      return Promise.all(rows.map(async ([key, box]) => ({ key, value: await unseal(c.key, store, key, box) })));
    },
    // One transaction for everything fn writes: its puts and deletions are kept, sealed when fn is done, and written
    // together or not at all. Its reads see what it has written so far. (IndexedDB ends a transaction that is left
    // waiting for Web Crypto, so the sealing cannot happen inside one.)
    async tx(stores, fn) {
      const ops = [], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const t = {
        get: (s, k) => { for (let i = ops.length - 1; i >= 0; i--) if (ops[i][1] === s && same(ops[i][2], k)) return Promise.resolve(ops[i][0] === 'put' ? ops[i][3] : undefined); return db.get(s, k); },
        put: (s, k, v) => { ops.push(['put', s, k, v]); }, del: (s, k) => { ops.push(['del', s, k]); },
      };
      const result = await fn(t);
      await write(ops);
      return result;
    },
    close() { if (c.closed) return; c.closed = true; try { c.idb.close(); } catch { /* closed */ } if (conn === c) conn = null; },
  };
  return db;
}

// open() → Db: the one connection this tab has, opened when first asked for. CacheError('locked'): a PIN exists and
// Vdex has not been unlocked. A Db whose database was deleted (here, or by another tab) answers CacheError('gone').
let opening = null;
export function open() {
  if (conn && !conn.closed) return Promise.resolve(conn.db);
  return opening || (opening = (async () => {
    const idb = await connect();
    try {
      const c = { idb, key: await cacheKey(idb), closed: false };
      // Another tab is deleting the database (Leave team, an erase, a wipe): let go at once, so it is not held up.
      idb.onversionchange = () => { c.closed = true; try { idb.close(); } catch { /* closed */ } if (conn === c) conn = null; };
      idb.onclose = () => { c.closed = true; if (conn === c) conn = null; };
      c.db = handle(c); conn = c;
      return c.db;
    } catch (e) { try { idb.close(); } catch { /* closed */ } throw e; }
  })().finally(() => { opening = null; }));
}
// Deletes logi-team. Every tab's Db closes (each hears `versionchange`), and this one's first.
export async function destroy() {
  if (opening) await opening.catch(() => {});
  if (conn) conn.db.close();
  await new Promise(res => { let t = 0; const r = indexedDB.deleteDatabase(NAME), end = () => { clearTimeout(t); res(); }; r.onsuccess = r.onerror = end; r.onblocked = () => { t = setTimeout(end, 3000); }; });
}
// Whether logi-team is there, without making it: an open of a database that is not there starts by creating it, and
// that is stopped before anything is.
export function exists() {
  if (conn && !conn.closed) return Promise.resolve(true);
  return new Promise(res => {
    let made = false; const r = indexedDB.open(NAME);
    r.onupgradeneeded = () => { made = true; try { r.transaction.abort(); } catch { /* gone */ } };
    r.onsuccess = () => { try { r.result.close(); } catch { /* closed */ } res(!made); };
    r.onerror = e => { if (e && e.preventDefault) e.preventDefault(); res(false); };
  });
}
