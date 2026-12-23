// Vdex for Organisations, the server: its settings, its clock and the keys it makes from its two secrets
// (docs/organisations-design.md §4.4, §6.2, §10.3). A leaf module: the Worker and the three objects all import it, and
// it imports only what devices run too (js/org/proto.js, js/org/keys.js).
//
//   ORG_SECRET        never changed. From it: k_addr (address hashes, trial names, requester tags), k_mail (the seal
//                     on an address that waits in a mail queue, and on the admin's address) and k_sso (the seal on a
//                     company sign-in's state and on its client secret).
//   ORG_TOKEN_SECRET  can be changed (every device then signs in again). From it: k_token (sign-in tokens) and
//                     k_ticket (socket tickets, purchase tickets, the "don't invite this address again" link).
//   ORG_TOKEN_SECRET_OLD  only while ORG_TOKEN_SECRET is being changed gracefully (docs/organisations.md): the old
//                     value. What was signed with its two keys is still taken; nothing is ever signed with them.
//
// Each is 32 random bytes or more, base64. Their values are written nowhere in the repository; the tests make their
// own at run time. None of the five keys leaves this module.
import { ERR, LIMITS, PLACES } from '../../js/org/proto.js';
import { b64u, canon, utf8, sha256 } from '../../js/org/keys.js';

/* ------------------------------------------- settings, clock, limits ------------------------------------------- */
// The one seam the tests reach through (tests/org-worker-entry.mjs, and nothing else, writes to it): a clock that can
// be moved, Worker variables that can be changed while the Worker runs, and limits that can be made small enough to
// reach. Live, all three stay empty, and every answer below is the real one.
// `anyPlace`: the local runtime cannot place an object in a jurisdiction, so there (and only there) ORG_PLACE may be `auto`.
export const testing = { skew: 0, vars: {}, limits: {}, anyPlace: false };
export const now = () => Date.now() + testing.skew;
export const conf = (env, name) => (Object.prototype.hasOwnProperty.call(testing.vars, name) ? testing.vars[name] : env[name]);
export const limit = (name, real) => (Object.prototype.hasOwnProperty.call(testing.limits, name) ? testing.limits[name] : real === undefined ? LIMITS[name] : real);
export const DAY = 86400e3;
export const dayOf = (t = now()) => new Date(t).toISOString().slice(0, 10);
export const untilTomorrow = (t = now()) => DAY - (t % DAY);
// ORG: unset (or anything unknown) is off.
export function modeOf(env) { const m = String(conf(env, 'ORG') || '').trim(); return m === 'beta' || m === 'on' || m === 'closed' ? m : 'off'; }
export const appsOf = env => (String(conf(env, 'ORG_APPS') || '').trim() === 'on' ? 'on' : 'join');
export const planOf = env => (String(conf(env, 'ORG_PLAN') || '').trim() === 'paid' ? 'paid' : 'free');
export const placeOf = env => (conf(env, 'ORG_PLACE') === 'eu' ? PLACES[0] : PLACES[1]);
// The place is part of being ready (§10.1): exactly `eu`, as the privacy notice promises. Unset, `EU`, ` eu ` or any
// other value keeps organisations off, so no team is ever made outside the EU, and none is stranded by a fix later.
export const placeSet = env => conf(env, 'ORG_PLACE') === 'eu' || (testing.anyPlace === true && conf(env, 'ORG_PLACE') === 'auto');
export const numberOf = (env, name, fallback) => { const raw = conf(env, name), v = Number(raw); return raw === undefined || raw === null || raw === '' || !Number.isFinite(v) || v < 0 ? fallback : Math.floor(v); };

/* -------------------------------------------------- answers -------------------------------------------------- */
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
export const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...headers } });
// A refusal: { error: <code>, … } with the status ERR gives. ERR is the only source of status codes.
export const no = (code, extra = {}) => reply({ error: code, ...extra }, ERR[code] || 500);
// Thrown anywhere inside a handler, and turned into the refusal at its edge.
export class Refusal extends Error { constructor(code, extra = {}) { super(code); this.code = code; this.extra = extra; } }
export const refuse = (code, extra) => { throw new Refusal(code, extra); };

/* ---------------------------------------------------- objects ---------------------------------------------------- */
// Where an object is looked for (§10.1): in the EU jurisdiction when ORG_PLACE is eu, plainly otherwise. The two are
// different objects, which is why ORG_PLACE is set once and never changed.
export function stubOf(env, binding, name) {
  const ns = env[binding], eu = placeOf(env) === 'eu';
  if (eu && typeof ns.jurisdiction !== 'function' && !testing.anyPlace) throw new Error('no jurisdiction'); // never quietly elsewhere
  const place = eu && typeof ns.jurisdiction === 'function' ? ns.jurisdiction('eu') : ns;
  return place.get(place.idFromName(name));
}
// One call into an object: an operation's name and plain data in, { status, body } out.
export async function call(env, binding, name, op, body = {}) {
  const res = await stubOf(env, binding, name).fetch('https://object/' + op, { method: 'POST', body: JSON.stringify(body) });
  let data = null; try { data = await res.json(); } catch { /* not JSON: an error page from the runtime */ }
  return { status: res.status, body: data || { error: 'server' } };
}
export const mailbox = (env, ah, op, body) => call(env, 'MAILBOX', 'a:' + ah, op, body);
export const trialbox = (env, th, op, body) => call(env, 'MAILBOX', 'n:' + th, op, body); // the trial mark's own Mailbox (§10.5)
export const meter = (env, op, body) => call(env, 'METER', 'meter', op, body);
export const team = (env, tid, op, body) => call(env, 'TEAM', tid, op, body);

/* ------------------------------------------------------ keys ------------------------------------------------------ */
const subtle = () => crypto.subtle;
function secretBytes(text) {
  const t = String(text || '').trim().replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!t || !/^[A-Za-z0-9+/]+$/.test(t)) return null;
  let bin; try { bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); } catch { return null; }
  if (bin.length < 32) return null;
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const derive = async (secret, label, alg, uses) => {
  const bits = await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(label) }, await subtle().importKey('raw', secret, 'HKDF', false, ['deriveBits']), 256);
  return subtle().importKey('raw', bits, alg, false, uses);
};
const HMAC = { name: 'HMAC', hash: 'SHA-256' };
const made = new Map(); // by the secrets' text: one set of keys an isolate
function keys(env) {
  const a = String(conf(env, 'ORG_SECRET') || ''), b = String(conf(env, 'ORG_TOKEN_SECRET') || ''), o = String(conf(env, 'ORG_TOKEN_SECRET_OLD') || ''), id = a + '\n' + b + '\n' + o;
  if (!made.has(id)) {
    if (made.size > 4) made.clear();
    made.set(id, (async () => {
      const s = secretBytes(a), t = secretBytes(b), old = o.trim() ? secretBytes(o) : null;
      if (!s || !t) return null;
      // An old value that is not a key (too short, not base64) is ignored, and said once a copy of the Worker: the
      // server stays on with the new key alone (devices still on the old one sign in again).
      if (o.trim() && !old) console.error('org token secret old unusable');
      const k = { addr: await derive(s, 'vdex-org k_addr v1', HMAC, ['sign']), mail: await derive(s, 'vdex-org k_mail v1', 'AES-GCM', ['encrypt', 'decrypt']), sso: await derive(s, 'vdex-org k_sso v1', 'AES-GCM', ['encrypt', 'decrypt']), token: await derive(t, 'vdex-org k_token v1', HMAC, ['sign']), ticket: await derive(t, 'vdex-org k_ticket v1', HMAC, ['sign']) };
      // What verification takes: the new key first, then the old one while it is set. Signing uses k.token and
      // k.ticket only.
      k.tokens = [k.token]; k.tickets = [k.ticket];
      if (old) { k.tokens.push(await derive(old, 'vdex-org k_token v1', HMAC, ['sign'])); k.tickets.push(await derive(old, 'vdex-org k_ticket v1', HMAC, ['sign'])); }
      return k;
    })());
  }
  return made.get(id);
}
// Both secrets are there and long enough, the place is set, and ORG_SECRET is the one the server started with.
// Without them every route answers not-ready.
export const ready = async env => placeSet(env) && !!(await keys(env)) && !!env.TEAM && !!env.MAILBOX && !!env.METER && !!env.ORG_FILES && (await sameSecret(env));
// ORG_SECRET is never changed: every address's hash, trial name and sealed address is made from it, so another value
// would quietly lose who is in which team. Its fingerprint (a MAC of a fixed text under k_addr, which says nothing of
// the secret) is kept by the first server that runs, in one Mailbox of its own; a server whose secret gives another
// fingerprint is not ready, and says why in the log, until the old value is put back. Asked once a copy of the Worker
// (again a minute after an answer that is not the same, or none).
const printed = new Map();
async function sameSecret(env, t = now()) {
  const fp = b64u.enc(await mac((await keys(env)).addr, 'fingerprint|v1')).slice(0, 22), was = printed.get(fp);
  if (was && (was.same || t < was.until)) return was.same;
  let ok = false, why = 'unchecked'; // (the Mailbox could not be asked: not ready either, and asked again in a minute)
  try { const r = await call(env, 'MAILBOX', 'fingerprint', 'print', { fp }); if (r.status === 200) { ok = r.body.same === true; why = 'changed'; } } catch { /* unchecked */ }
  if (!ok) console.error('org secret ' + why);
  if (printed.size > 4) printed.clear();
  printed.set(fp, { same: ok, until: t + 60e3 });
  return ok;
}
const mac = async (key, text) => new Uint8Array(await subtle().sign('HMAC', key, utf8(text)));
// Every character is looked at, so the time taken does not say where two values first differ.
export const same = (a, b) => { a = String(a); b = String(b); let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

/* ---------------------------------------------------- addresses ---------------------------------------------------- */
// An address's hash (§6.1): what a team's log and every object know an address by.
export async function ahOf(env, email) { return b64u.enc(await mac((await keys(env)).addr, 'ah|' + String(email).toLowerCase())).slice(0, 22); }
// The trial name (§10.5, SEC-03): the address lower-cased with a +tag taken off, and for Gmail's two domains the dots
// taken out. A domain that is not a public mail service counts as one name whatever stands before the @ (§22.5): its
// owner can make any number of addresses there.
export const PUBLIC_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'mail.com', 'zoho.com', 'yandex.com', 'yandex.ru', 'fastmail.com', 'hey.com', 'tutanota.com', 'tuta.com', 'qq.com', '163.com', 'btinternet.com', 'orange.fr', 'free.fr', 't-online.de', 'comcast.net', 'verizon.net', 'att.net', 'seznam.cz', 'wp.pl', 'libero.it', 'laposte.net', 'bigpond.com', 'rediffmail.com', 'naver.com', 'mail.ru',
  'mail.de', 'mail.ee', 'mail.bg', 'abv.bg', 'ya.ru', 'bk.ru', 'inbox.ru', 'list.ru', 'rambler.ru', 'ukr.net', 'tuta.io', 'tutamail.com', 'keemail.me', 'zohomail.com', 'fastmail.fm', 'posteo.de', 'posteo.net', 'mailbox.org', 'freenet.de', 'arcor.de', 'email.cz', 'centrum.cz', 'onet.pl', 'o2.pl', 'interia.pl', 'tlen.pl', 'virgilio.it', 'tin.it', 'alice.it', 'tiscali.it', 'wanadoo.fr', 'sfr.fr', 'neuf.fr', 'bbox.fr', 'bluewin.ch', 'hispavista.com', 'telenet.be', 'skynet.be', 'ziggo.nl', 'kpnmail.nl', 'planet.nl', 'xs4all.nl', 'home.nl', 'telia.com', 'online.no', 'sapo.pt', 'freemail.hu', 'citromail.hu',
  'sky.com', 'virginmedia.com', 'talktalk.net', 'ntlworld.com', 'blueyonder.co.uk', 'tiscali.co.uk', 'btopenworld.com', 'plusnet.com', 'eircom.net', 'optonline.net', 'cox.net', 'charter.net', 'sbcglobal.net', 'bellsouth.net', 'earthlink.net', 'juno.com', 'rogers.com', 'shaw.ca', 'sympatico.ca', 'videotron.ca', 'telus.net', 'optusnet.com.au', 'iinet.net.au', 'xtra.co.nz', '126.com', 'yeah.net', 'sina.com', 'sohu.com', 'foxmail.com', 'daum.net', 'hanmail.net', 'nate.com', 'docomo.ne.jp', 'ezweb.ne.jp', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'walla.co.il', 'inbox.com', 'inbox.lv', 'hushmail.com', 'lycos.com', 'windowslive.com', 'rocketmail.com', 'myyahoo.com']);
// …and the names the big ones have in each country (hotmail.co.uk, outlook.fr, gmx.at): the brand and a country's ending,
// nothing else before, between or after. An ending sold to anyone for its look (live.tv) may well be somebody's company.
const FAMILY = /^(?:hotmail|live|outlook|msn|yahoo|ymail|rocketmail|aol|gmx|gmail|icloud|yandex|zoho|tutanota|tuta|protonmail)\.(?:(?:com?|ne)\.[a-z]{2}|(?!(?:tv|io|co|me|ai|fm|cc|gg|to|ws)$)[a-z]{2})$/;
export const publicMail = domain => PUBLIC_MAIL.has(domain) || FAMILY.test(domain);
export function trialName(email) {
  const e = String(email).toLowerCase(), at = e.lastIndexOf('@'); let local = e.slice(0, at), domain = e.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (!publicMail(domain)) return '@' + domain;
  local = local.split('+')[0];
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return local + '@' + domain;
}
export async function thOf(env, email) { return b64u.enc(await mac((await keys(env)).addr, 'trial|' + trialName(email))).slice(0, 22); }
// A company's email domain, as its lock's Mailbox is named (B6: domainlock.mjs): scrambled, like an address.
export async function domOf(env, domain) { return b64u.enc(await mac((await keys(env)).addr, 'dom|' + String(domain).toLowerCase())).slice(0, 22); }
// A person's account at their company's provider (B6: company sign-in), scrambled: the provider's own id for them is kept
// nowhere. It is one for the issuer and the app: a provider may give the same person another id in another app.
export async function subOf(env, iss, clientId, sub) { return b64u.enc(await mac((await keys(env)).addr, 'sub|' + iss + '|' + clientId + '|' + sub)).slice(0, 22); }
// The set of links a setup's sign-ins belong to: another issuer, app or connection is another set, which starts empty. For
// SAML also another `key` (saml.mjs): whoever may sign for the company's people can say to be any of them, so once that may
// be somebody else, everyone shows again that they read their own mail.
export async function linkSet(setup) { return b64u.enc(await sha256(utf8(canon([setup.issuer, setup.clientId, setup.connection || '', ...(setup.provider === 'auth0' ? [(setup.saml && setup.saml.key) || ''] : [])])))).slice(0, 22); }
// The app that an account's own row is under (subOf `clientId`). SAML's is the set as well: the links from before a new
// certificate are kept while it can be taken back, beside those made since for the same accounts.
export const appOf = async setup => (setup.provider === 'auth0' ? setup.clientId + '|' + (await linkSet(setup)) : setup.clientId);
// A requester, as the Meter and the Mailboxes know it: never the internet address itself. `salt` is the day (most
// counts) or a 30-day window (trial starts).
export async function tagOf(env, who, salt) { return b64u.enc(await mac((await keys(env)).addr, 'req|' + salt + '|' + who)).slice(0, 16); }

/* --------------------------------------------- tokens and tickets --------------------------------------------- */
// v1.<b64u(canon(payload))>.<b64u(HMAC(key, purpose + '\n' + that))>. A token's purpose is 'token'; a ticket's is
// its kind ('live', 'buy', 'no-invites'), so one never counts as another.
async function signed(key, purpose, payload) {
  const body = b64u.enc(utf8(canon(payload)));
  return 'v1.' + body + '.' + b64u.enc(await mac(key, purpose + '\n' + body));
}
// `list`: the keys it may have been signed with (the current one, and the old one during a change of ORG_TOKEN_SECRET).
async function opened(list, purpose, text) {
  if (typeof text !== 'string' || text.length > 2000) return null;
  const m = /^v1\.([A-Za-z0-9_-]{2,1500})\.([A-Za-z0-9_-]{43})$/.exec(text); if (!m) return null;
  let good = false;
  for (const key of list) if (same(b64u.enc(await mac(key, purpose + '\n' + m[1])), m[2])) good = true;
  if (!good) return null;
  try { const v = JSON.parse(new TextDecoder().decode(b64u.dec(m[1]))); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}
export const signToken = async (env, payload) => signed((await keys(env)).token, 'token', payload);
// A token that is whole, signed by this server and not run out. Whether its device is still in a team, and whether it
// was issued before its address's floor, is for the object that is asked next.
export async function readToken(env, text) {
  const v = await opened((await keys(env)).tokens, 'token', text);
  return v && typeof v.ah === 'string' && typeof v.did === 'string' && Number.isFinite(v.exp) && now() < v.exp ? v : null;
}
export const signTicket = async (env, kind, payload) => signed((await keys(env)).ticket, kind, payload);
export async function readTicket(env, kind, text) {
  const v = await opened((await keys(env)).tickets, kind, text);
  return v && (v.exp === undefined || (Number.isFinite(v.exp) && now() < v.exp)) ? v : null;
}

/* ------------------------------------------------- the mail seal ------------------------------------------------- */
// An address that waits (a queued email, the admin's address for notices) is sealed with k_mail: the server can open
// it, its storage alone cannot be read for it.
export async function sealText(env, text) {
  const nonce = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, (await keys(env)).mail, utf8(text)));
  const out = new Uint8Array(12 + ct.length); out.set(nonce); out.set(ct, 12); return b64u.enc(out);
}
export async function openText(env, sealed) {
  try { const b = b64u.dec(sealed); return new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, (await keys(env)).mail, b.subarray(12))); } catch { return null; }
}
// Company sign-in's seal (B6, Part B; oidc.mjs), under k_sso. `what` says what the text is and whose ('state|<rid>',
// 'secret|<tid>'), and is part of the seal: a text sealed as one thing, or for one team, never opens as another.
const ssoAad = what => utf8('vdex-org sso v1\n' + what);
export async function sealSso(env, what, text) {
  const nonce = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce, additionalData: ssoAad(what) }, (await keys(env)).sso, utf8(text)));
  const out = new Uint8Array(12 + ct.length); out.set(nonce); out.set(ct, 12); return b64u.enc(out);
}
export async function openSso(env, what, sealed) {
  try { const b = b64u.dec(sealed); return new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: ssoAad(what) }, (await keys(env)).sso, b.subarray(12))); } catch { return null; }
}
export const randomId = (bytes = 16) => b64u.enc(crypto.getRandomValues(new Uint8Array(bytes)));
