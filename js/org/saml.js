// Vdex for Organisations: reading what a company's SAML provider gives an admin (B6, Part D): its metadata, or its
// sign-in address and signing certificate. Pure (no storage, no network), and the same file on both sides: the device
// shows what it found before anything is saved, and the server reads it again. Only the provider's name (`entity`), its
// sign-in address and its certificate ever leave here. Loaded with import() only, by the screens of SAML's setup.
//
// Every refusal is a SamlError whose `why` is one of SAML_WHY; nothing that was given is ever in it.
// `ours`: the hosts Vdex's own sign-in service answers at, which are never a company's. `at`: the time now.
import { b64u, sha256 } from './keys.js';

export const SAML = Object.freeze({ metaBytes: 512 * 1024, certBytes: 8 * 1024, urlMax: 500, backDays: 7, draftDays: 14, newPerDay: 3, warnDays: Object.freeze([30, 7, 1]), forgetMin: 10, forget: true });
export const SAML_WHY = Object.freeze(['saml-page', 'saml-ours', 'saml-app', 'saml-url', 'saml-large', 'saml-xml', 'saml-cert', 'saml-key', 'saml-weak']);
// …and why a save, a new certificate or putting the old one back can fail beside those (cloudflare/org/saml.mjs): no room for
// another setup, too many new ones today, details Auth0 does not take, no answer from it, nothing to put back.
export const SAML_SAVE_WHY = Object.freeze(['saml-full', 'saml-day', 'saml-refused', 'saml-down', 'saml-back']);
export class SamlError extends Error { constructor(why) { super(why); this.name = 'SamlError'; this.why = why; } }
const no = why => { throw new SamlError(why); };

const MD = 'urn:oasis:names:tc:SAML:2.0:metadata', DS = 'http://www.w3.org/2000/09/xmldsig#', BIND = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-';
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/; // names only, never an address in numbers
const KEY = /PRIVATE KEY/, PAGE = /<html[\s>]|<!doctype\s+html/i;

// Text, or a file's bytes: UTF-8, or UTF-16 with its mark. A private key is refused before anything else is looked at.
function textOf(v, bad) {
  let s = v;
  if (ArrayBuffer.isView(v)) {
    const two = v[0] * 256 + v[1], as = two === 0xfffe ? 'utf-16le' : two === 0xfeff ? 'utf-16be' : 'utf-8';
    if (KEY.test(new TextDecoder(as).decode(v))) no('saml-key'); // also in a file that is not whole text
    try { s = new TextDecoder(as, { fatal: true }).decode(v); } catch { no(bad); }
  }
  if (typeof s !== 'string') no(bad);
  if (KEY.test(s)) no('saml-key');
  if (s.length > SAML.metaBytes) no('saml-large');
  if (PAGE.test(s)) no('saml-page');
  return s.replace(/^\uFEFF/, '');
}
// `asked`: Vdex's server will fetch it, so it must also be on the internet (a company's sign-in page need not be).
function address(v, ours = [], asked = false) {
  const s = typeof v === 'string' ? v.trim() : ''; let u = null;
  if (s.length <= SAML.urlMax && /^https:\/\/[\x21-\x7e]+$/i.test(s) && !/[\\#"<>]/.test(s)) try { u = new URL(s); } catch { /* not one */ }
  if (!u || u.username || u.password || !HOST.test(u.hostname) || (asked && /\.(local|localhost|internal)$/.test(u.hostname))) no('saml-url');
  if (/(^|\.)crowmade\.app$/.test(u.hostname) || ours.includes(u.hostname)) no('saml-ours');
  return s;
}
const nameOf = v => (typeof v === 'string' && v.trim() && v.length <= 1024 && !/[\0-\x1f\x7f]/.test(v) ? v.trim() : no('saml-xml'));

/* ------------------------------------------------------- the XML ------------------------------------------------------- */
const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plain = v => (v === undefined ? v : v.replace(/&(?:(#x[0-9a-f]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos);)?/gi, (_, n) => {
  if (!n) no('saml-xml');
  if (n[0] !== '#') return NAMED[n] || no('saml-xml');
  try { return String.fromCodePoint(/^#x/i.test(n) ? parseInt(n.slice(2), 16) : Number(n.slice(1))); } catch { return no('saml-xml'); }
}));
// Every element, in order, each with its parent, namespace, attributes and text. One pass, forward only; whatever is not
// whole stops it at once. Comments are skipped, and what is in CDATA is text, never an element. Of the text only a
// certificate's is ever used, so only there are references read (some writers end its lines with &#13;).
function elements(s) {
  if (/<!(DOCTYPE|ENTITY)|[\0-\x08\x0b\x0c\x0e-\x1f]/i.test(s)) no('saml-xml');
  const all = [], word = /[^\s<>/="'&!?]+/y, gap = /\s*/y; let i = 0, top = null, depth = 0;
  const to = end => { const j = s.indexOf(end, i), t = s.slice(i, j); if (j < 0) no('saml-xml'); i = j + end.length; return t; };
  const run = re => { re.lastIndex = i; const m = re.exec(s); if (!m) no('saml-xml'); i += m[0].length; return m[0]; };
  while (i < s.length) {
    if (s[i] !== '<') { const j = s.indexOf('<', i), t = s.slice(i, j < 0 ? s.length : j); i += t.length; if (top) top.text += top.name === 'X509Certificate' ? plain(t) : t; else if (t.trim()) no('saml-xml'); }
    else if (s.startsWith('<!--', i)) { i += 4; to('-->'); }
    else if (s.startsWith('<?', i)) { i += 2; to('?>'); }
    else if (s.startsWith('<![CDATA[', i)) { i += 9; const t = to(']]>'); if (!top) no('saml-xml'); top.text += t; }
    else if (s[i + 1] === '/') { i += 2; if (!top || to('>').trimEnd() !== top.tag) no('saml-xml'); top = top.parent; depth--; }
    else {
      i++; if ((!top && all.length) || depth > 40) no('saml-xml');
      const tag = run(word), at = Object.create(null); let ns = top ? top.ns : Object.create(null), own = !top;
      for (;;) {
        const space = run(gap); if (s[i] === '>' || s[i] === '/') break;
        const k = run(word); if (!space || k in at) no('saml-xml');
        run(gap); if (s[i++] !== '=') no('saml-xml'); run(gap);
        const q = s[i++]; if (q !== '"' && q !== "'") no('saml-xml');
        at[k] = to(q); if (at[k].includes('<')) no('saml-xml');
        if (k === 'xmlns' || k.startsWith('xmlns:')) { if (!own) { ns = Object.create(ns); own = true; } ns[k.slice(6)] = at[k]; }
      }
      const c = tag.indexOf(':'), e = { tag, ns, uri: ns[c < 0 ? '' : tag.slice(0, c)], name: tag.slice(c + 1), at, text: '', parent: top }; all.push(e);
      if (c >= 0 && e.uri === undefined) no('saml-xml');
      if (s[i] === '/') { if (s[i + 1] !== '>') no('saml-xml'); i += 2; } else { i++; top = e; depth++; }
    }
  }
  if (top || !all.length) no('saml-xml');
  return all;
}
const is = (e, uri, name) => !!e && e.uri === uri && e.name === name;

// A provider's metadata → { entity, signIn, bind: 'redirect'|'post', certs: [{ cert, ends, mark, over }] }, the one that
// lasts longest first. Exactly one provider: a list of several is nobody's own.
export async function readMetadata(text, { ours = [], at = Date.now() } = {}) {
  const all = elements(textOf(text, 'saml-xml')), idps = all.filter(e => is(e, MD, 'IDPSSODescriptor')), idp = idps[0];
  if (!idp) no(all.some(e => is(e, MD, 'SPSSODescriptor')) ? 'saml-app' : 'saml-xml');
  if (idps.length > 1 || !is(idp.parent, MD, 'EntityDescriptor')) no('saml-xml');
  const entity = nameOf(plain(idp.parent.at.entityID)), doors = all.filter(e => is(e, MD, 'SingleSignOnService') && e.parent === idp);
  const way = w => doors.find(e => plain(e.at.Binding) === BIND + w), door = way('Redirect') || way('POST') || no('saml-xml');
  const signIn = address(plain(door.at.Location), ours), found = new Map(); // by its text without spaces, so that one given twice is one
  const signing = e => { for (let k = e.parent; k; k = k.parent) if (is(k, MD, 'KeyDescriptor')) return k.parent === idp && (k.at.use === undefined || k.at.use === 'signing'); return false; };
  for (const e of all) if (is(e, DS, 'X509Certificate') && signing(e)) found.set(e.text.replace(/\s+/g, ''), e.text);
  if (found.size > 10) no('saml-xml');
  // One that cannot be used (an old, short key) does not stop the others; with none left, the first one's reason is given.
  const certs = new Map(); let why = 'saml-cert', bad = 0;
  for (const t of found.values()) try { const c = await readCert(t, { at }); certs.set(c.cert, c); } catch (e) { if (!(e instanceof SamlError)) throw e; if (!bad++) why = e.why; }
  if (!certs.size) no(why);
  return { entity, signIn, bind: way('Redirect') ? 'redirect' : 'post', certs: [...certs.values()].sort((a, b) => b.ends - a.ends) };
}

/* --------------------------------------------------- the certificate --------------------------------------------------- */
// One DER value, its length checked against what holds it; and the values inside one.
function der(b, i, end) {
  let n = b[i + 1], from = i + 2; if (from > end) no('saml-cert');
  if (n > 127) { const k = n - 128; if (k < 1 || k > 3 || from + k > end) no('saml-cert'); n = 0; for (let j = 0; j < k; j++) n = n * 256 + b[from++]; if (n < (k === 1 ? 128 : 256 ** (k - 1))) no('saml-cert'); }
  return from + n > end ? no('saml-cert') : { tag: b[i], from, to: from + n };
}
const inside = (b, v) => { const out = []; for (let i = v.from; i < v.to; i = out[out.length - 1].to) out.push(der(b, i, v.to)); return out; };
const tags = (list, ...want) => (want.every((t, i) => list[i] && list[i].tag === t) ? list : no('saml-cert'));
const hex = (b, v) => [...b.subarray(v.from, v.to)].map(x => x.toString(16).padStart(2, '0')).join('');
function timeOf(b, v) {
  const s = String.fromCharCode(...b.subarray(v.from, v.to)), full = v.tag === 0x17 ? (s < '50' ? '20' : '19') + s : v.tag === 0x18 ? s : '', m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/.exec(full);
  const t = m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : NaN;
  return m && new Date(t).toISOString().replace(/\D/g, '').slice(0, 14) === full.slice(0, 14) ? t : no('saml-cert');
}
const CURVES = { '2a8648ce3d030107': 32, '2b81040022': 48, '2b81040023': 66 }; // P-256, P-384, P-521: the bytes in half a point
// RSA of 2048 to 8192 bits (and an exponent that is one), or one of the three curves.
function strong(b, spki) {
  const [alg, key] = tags(inside(b, spki), 0x30, 0x03), [id, more] = tags(inside(b, alg), 0x06), kind = hex(b, id);
  if (kind === '2a864886f70d010101') {
    const [n, e] = tags(inside(b, der(b, key.from + 1, key.to)), 0x02, 0x02); let i = n.from; while (i < n.to && !b[i]) i++;
    const bits = (n.to - i) * 8 - (Math.clz32(b[i]) - 24);
    return bits >= 2048 && bits <= 8192 && parseInt(hex(b, e) || '0', 16) > 2;
  }
  return kind === '2a8648ce3d0201' && !!more && more.tag === 0x06 && key.to - key.from === 2 + 2 * CURVES[hex(b, more)];
}
// A certificate as text (PEM, or its base64 alone) or as a file's bytes → { cert: its base64 on one line, ends (ms),
// mark: the start of its fingerprint, over: past its end }. Past its end is said, not refused: some providers go on
// using one. Of a chain, the first: the certificate itself comes before those that vouch for it.
export async function readCert(v, { at = Date.now() } = {}) {
  let b = v;
  if (!ArrayBuffer.isView(v) || v[0] !== 0x30) {
    let s = textOf(v, 'saml-cert'); const m = /-----BEGIN (X509 )?CERTIFICATE-----/.exec(s);
    if (m) { const from = m.index + m[0].length, to = s.indexOf('-----END ', from); if (to < 0) no('saml-cert'); s = s.slice(from, to); }
    s = s.replace(/\s+/g, ''); if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) no('saml-cert');
    try { b = b64u.dec(s.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')); } catch { no('saml-cert'); }
  }
  if (b.length > SAML.certBytes) no('saml-cert');
  const whole = der(b, 0, b.length); if (whole.tag !== 0x30 || whole.to !== b.length) no('saml-cert');
  const parts = inside(b, whole); if (parts[0] && parts[0].tag === 0x02 && parts[0].to - parts[0].from === 1) no('saml-key'); // a key's file starts with a version, a certificate's never
  const [body] = tags(parts, 0x30, 0x30, 0x03), f = inside(b, body); if (f[0] && f[0].tag === 0xa0) f.shift();
  tags(f, 0x02, 0x30, 0x30, 0x30, 0x30, 0x30);
  const time = inside(b, f[3]); if (time.length !== 2) no('saml-cert');
  const ends = timeOf(b, time[1]); if (!strong(b, f[5])) no('saml-weak');
  const text = b64u.enc(new Uint8Array(b)).replace(/-/g, '+').replace(/_/g, '/'), sum = await sha256(new Uint8Array(b));
  return { cert: text + '='.repeat((4 - (text.length % 4)) % 4), ends, mark: hex(sum, { from: 0, to: 4 }), over: ends <= at };
}

// What a device sends to be saved: { url, pick? } (a metadata address, and the mark of the certificate chosen) or
// { signIn, cert, entity?, bind? } → the same, whole: the first as it is, the second with the certificate's `ends`,
// `mark` and `over`. Anything else beside them is refused, never dropped.
export async function cleanSaml(v, { ours = [], at = Date.now() } = {}) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) no('saml-xml');
  if (Object.values(v).some(x => typeof x === 'string' && KEY.test(x))) no('saml-key');
  const only = (...k) => { if (!Object.keys(v).every(x => k.includes(x))) no('saml-xml'); };
  if ('url' in v) {
    only('url', 'pick'); const url = address(v.url, ours, true);
    return v.pick === undefined ? { url } : /^[0-9a-f]{8}$/.test(v.pick) ? { url, pick: String(v.pick) } : no('saml-cert');
  }
  only('signIn', 'cert', 'entity', 'bind');
  const bind = v.bind === undefined ? 'redirect' : v.bind; if (bind !== 'redirect' && bind !== 'post') no('saml-xml');
  const signIn = address(v.signIn, ours), entity = v.entity === undefined || v.entity === null || v.entity === '' ? null : nameOf(v.entity);
  return { signIn, entity, bind, ...(await readCert(v.cert, { at })) };
}
