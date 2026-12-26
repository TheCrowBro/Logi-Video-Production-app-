// Vdex for Organisations: the sealing of a client share link (B5a, idea 18; docs/organisations-design.md §15.18). Used by
// the maker's device (js/org/clinks.js) and by the client page (js/org/client-page.js), which loads nothing else of Vdex.
// No imports: the page someone outside the team opens stays small.
//
// The link: client.html#<team id>.<link id>.<key>[.p]. `key` is 32 random bytes made on the maker's device; a browser
// never sends what follows #, so the server never sees it. `.p`: the link has a passcode, which the reader types.
//   pass   = PBKDF2-SHA256(passcode, 'vdex-org client pass v1|<tid>|<cid>', CLINK.pbkdf rounds) (none: empty)
//   enc    = HKDF-SHA256(key | pass, salt <cid>, 'vdex-org client key v1')    seals the snapshot (AES-256-GCM)
//   proof  = HMAC-SHA256(HKDF(… 'vdex-org client proof v1'), 'proof|<tid>|<cid>')   sent with every read; the server keeps
//            only a hash of it, so it serves the sealed snapshot only to someone who holds the key (and the passcode)
//   holder = HMAC-SHA256(HKDF(key alone, … 'vdex-org client holder v1'), 'holder|<tid>|<cid>')   sent too: a passcode link
//            counts wrong passcodes only from someone who holds the key, so its address alone can lock no one out
// Each file has a key and a nonce of its own, carried inside the sealed snapshot.
const subtle = () => globalThis.crypto.subtle;
const te = new TextEncoder();
export const utf8 = s => te.encode(String(s));
export const b64u = {
  enc: bytes => { let s = ''; const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  dec: text => { if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('format'); const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; },
};
export const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const TID = /^t_[A-Za-z0-9_-]{22}$/, CID = /^[A-Za-z0-9_-]{22}$/, KEY = /^[A-Za-z0-9_-]{43}$/;

// The fragment of a link → { tid, cid, key, pass } or null.
export function readFragment(hash) {
  const parts = String(hash || '').replace(/^#/, '').split('.');
  if (parts.length < 3 || parts.length > 4 || !TID.test(parts[0]) || !CID.test(parts[1]) || !KEY.test(parts[2]) || (parts.length === 4 && parts[3] !== 'p')) return null;
  return { tid: parts[0], cid: parts[1], key: parts[2], pass: parts.length === 4 };
}
export const fragmentOf = ({ tid, cid, key, pass }) => '#' + tid + '.' + cid + '.' + key + (pass ? '.p' : '');

// → { enc: Uint8Array(32), proof: 43 characters, holder: 43 characters }. `rounds`: PBKDF2's (proto.js CLINK.pbkdf).
export async function derive({ tid, cid, key, passcode = '', rounds }) {
  const raw = b64u.dec(key); if (raw.length !== 32) throw new Error('format');
  let pass = new Uint8Array(0);
  if (passcode) {
    const pk = await subtle().importKey('raw', utf8(String(passcode).normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
    pass = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf8('vdex-org client pass v1|' + tid + '|' + cid), iterations: rounds }, pk, 256));
  }
  const hh = await subtle().importKey('raw', raw, 'HKDF', false, ['deriveBits']);
  const hm = await subtle().importKey('raw', new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(cid), info: utf8('vdex-org client holder v1') }, hh, 256)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const holder = b64u.enc(new Uint8Array(await subtle().sign('HMAC', hm, utf8('holder|' + tid + '|' + cid))));
  const ikm = new Uint8Array(32 + pass.length); ikm.set(raw); ikm.set(pass, 32);
  const hk = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = async info => new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(cid), info: utf8(info) }, hk, 256));
  const enc = await bits('vdex-org client key v1'), pk = await bits('vdex-org client proof v1');
  const mac = await subtle().importKey('raw', pk, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return { enc, proof: b64u.enc(new Uint8Array(await subtle().sign('HMAC', mac, utf8('proof|' + tid + '|' + cid)))), holder };
}
// The server's hash of a proof (cloudflare/org/clinks.mjs proofHash): what the maker's device sends when it makes a link.
export async function proofHash(proof) { return b64u.enc(new Uint8Array(await subtle().digest('SHA-256', utf8('vdex-org client proof v1\n' + proof)))); }

const gcm = async (raw, use) => subtle().importKey('raw', raw, 'AES-GCM', false, [use]);
const aadSnap = (tid, cid) => utf8('vdex-org client v1|' + tid + '|' + cid);
const aadFile = (tid, cid, i) => utf8('vdex-org client file v1|' + tid + '|' + cid + '|' + i);
// The snapshot (a plain object) → its sealed text, as the server keeps it.
export async function sealSnapshot({ enc, tid, cid, content }) {
  const n = random(12), box = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: n, additionalData: aadSnap(tid, cid) }, await gcm(enc, 'encrypt'), utf8(JSON.stringify(content))));
  return JSON.stringify({ v: 1, n: b64u.enc(n), box: b64u.enc(box) });
}
// → the snapshot, or null when it does not open (another key, another passcode, or changed on the way).
export async function openSnapshot({ enc, tid, cid, ct }) {
  try {
    const c = JSON.parse(ct); if (!c || c.v !== 1 || typeof c.n !== 'string' || typeof c.box !== 'string') return null;
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: b64u.dec(c.n), additionalData: aadSnap(tid, cid) }, await gcm(enc, 'decrypt'), b64u.dec(c.box));
    const v = JSON.parse(new TextDecoder().decode(plain));
    return v && typeof v === 'object' && !Array.isArray(v) && v.kind === 'client' ? v : null;
  } catch { return null; }
}
// One file: a key and a nonce of its own (in the snapshot), its place in the link bound in.
export async function sealFile({ tid, cid, i, bytes }) {
  const key = random(32), n = random(12);
  const box = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: n, additionalData: aadFile(tid, cid, i) }, await gcm(key, 'encrypt'), bytes));
  return { key: b64u.enc(key), n: b64u.enc(n), box };
}
export async function openFile({ tid, cid, i, key, n, box }) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b64u.dec(n), additionalData: aadFile(tid, cid, i) }, await gcm(b64u.dec(key), 'decrypt'), box));
}
