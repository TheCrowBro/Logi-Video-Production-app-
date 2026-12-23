// Vdex for Organisations, the server: SCIM 2.0 (RFC 7643, RFC 7644), what a company's identity provider (Okta, Entra)
// says to keep a team's list of people (B6, Part C). This file is the protocol alone: it reads a request, asks a store
// it is given, and says the answer. It knows nothing of teams, routes, storage, holds or screens, and calls nothing.
//
//   scim(request, store)   one request, its token already checked → { status, headers, body }
//   toResponse, refusalOf  that answer, or a refusal of the server's own (js/org/proto.js ERR), as a Response in SCIM's form
//   readBearer, token*     the bearer token: made, read, checked, rotated, revoked
//
// The store (every method may be async; `u` is a whole person as readUser() gives them):
//   get(id)                        → row | null                    row: { id, u, rev, at, upd }   (rev: any value that
//   find({ key, ext, skip, take }) → { total, rows }                changes at each save; at, upd: ms)
//   create(u, facts)               → row | { no: 'exists' | 'full' }
//   save(row, u, facts)            → row | { no: 'exists' | 'changed' | 'gone' }   'changed': row.rev is not the stored one
//   remove(row, facts)             → true | false (it was not there) | { no: 'changed' }
// `facts` is { key, address, was, change, moved }:
//   key      the userName as it is compared (one row a key: the store must look and write in one step, or two requests
//            at once make two rows)
//   address  the person's email address, lower-cased, or '' when none of what was sent is one (or the row is going)
//   was      the address the row had before this, '' when it had none or there was no row
//   change   'off' the provider switched the person off, 'on' switched them on again, 'still-off' said off again of one
//            who is off, '' none of these. The store acts on it in the same step as the write, so a lock-out is never
//            lost between the two. Removing a row of someone who is active is 'off' too
//            Whom it acts on, in save() and remove(): the member tied to the row, or with none tied the one at `was`;
//            never the one at `address`, who may be someone else (one request can switch a person off and change their
//            address). Neither: nobody. Only in create(), where there was no row, is it the one at `address`
//            Acting on someone ties them to the row: at the next request `was` is the new address, and an 'on' or a
//            'still-off' is still of the one who was switched off
//   moved    the address is not the one the row had
// find()'s order must not change between pages (by `at`, then id); `key` and `ext` are given only when asked for, and
// both must match. People switched off are still found and read: Entra needs that. A removed person is not.
import { ERR } from '../../js/org/proto.js';
import { b64u, sha256, utf8 } from '../../js/org/keys.js';
import { DAY, same } from './secrets.mjs';

export const TYPE = 'application/scim+json';
export const URN = Object.freeze({
  user: 'urn:ietf:params:scim:schemas:core:2.0:User',
  schema: 'urn:ietf:params:scim:schemas:core:2.0:Schema',
  resourceType: 'urn:ietf:params:scim:schemas:core:2.0:ResourceType',
  config: 'urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig',
  list: 'urn:ietf:params:scim:api:messages:2.0:ListResponse',
  patch: 'urn:ietf:params:scim:api:messages:2.0:PatchOp',
  error: 'urn:ietf:params:scim:api:messages:2.0:Error',
});
const MAX = Object.freeze({ page: 200, text: 254, ext: 256, emails: 10, ops: 100, filter: 4000, path: 1000 });

/* ---------------------------------------------------- refusals ---------------------------------------------------- */
// `detail` is for the company's IT admin, in their provider's own log: it never repeats what was sent (a name, an address).
export class ScimError extends Error { constructor(status, scimType, detail, headers = {}) { super(detail); this.status = status; this.scimType = scimType; this.headers = headers; } }
const no = (status, scimType, detail, headers) => { throw new ScimError(status, scimType, detail, headers); };
const HEADERS = { 'Content-Type': TYPE + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const answer = (status, body = null, headers = {}) => ({ status, headers: { ...HEADERS, ...headers }, body });
const errorAnswer = e => answer(e.status, { schemas: [URN.error], ...(e.scimType ? { scimType: e.scimType } : {}), detail: e.message, status: String(e.status) }, e.headers);
const WORDS = {
  unauthorised: 'The token is missing, wrong or no longer valid. Make a new one in Vdex and paste it into your provider.',
  enterprise: 'This team is not on Vdex Enterprise, so its people cannot be managed by a provider.',
  busy: 'Too many requests. Try again shortly.', 'busy-day': 'Too many requests today. Try again tomorrow.',
  'too-large': 'The request is too large.', 'not-found': 'Not found.', method: 'That method is not supported here.',
  'bad-request': 'The request could not be read.', closed: 'Vdex for Organisations is closed for maintenance. Try again later.',
  'not-ready': 'Vdex for Organisations is not available.', ended: 'This team has ended.',
};
// A refusal of the server's own (a code of ERR, and `retry` in ms with 429) in SCIM's form. Enterprise is 403 here: the
// one asking is the provider, which cannot pay.
export function refusalOf(code, { retry } = {}) {
  const status = code === 'enterprise' ? 403 : ERR[code] || 500;
  return errorAnswer(new ScimError(status, '', WORDS[code] || (status >= 500 ? 'Something went wrong. Try again later.' : 'The request was refused.'),
    { ...(status === 401 ? { 'WWW-Authenticate': 'Bearer realm="vdex"' } : {}), ...(retry > 0 ? { 'Retry-After': String(Math.ceil(retry / 1000)) } : {}) }));
}
export const toResponse = a => { const headers = { ...a.headers }; if (a.body === null) delete headers['Content-Type']; return new Response(a.body === null ? null : JSON.stringify(a.body), { status: a.status, headers }); };

/* ------------------------------------------------- the bearer token ------------------------------------------------- */
// vsc1.<rid>.<32 random bytes>: `rid` is the team's routing id, the same as in the address, so a token is no use at
// another team's. It is shown once; the server keeps only its SHA-256, in one record a team:
//   { hash, by, at, last, prev?, prevBy?, prevUntil? }     by, prevBy: the members who made each; last: when it was last used
export const RID = /^[0-9a-f]{32}$/;
export const OVERLAP = 7 * DAY;
const TOKEN = /^vsc1\.([0-9a-f]{32})\.[A-Za-z0-9_-]{43}$/;
export const newRid = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
export const tokenHash = async token => b64u.enc(await sha256(utf8(token)));
export async function newToken(rid) {
  if (!RID.test(rid)) throw new Error('rid');
  const token = 'vsc1.' + rid + '.' + b64u.enc(crypto.getRandomValues(new Uint8Array(32)));
  return { token, hash: await tokenHash(token) };
}
// The Authorization header → { rid, hash }, or null for anything that is not one of these tokens (none, Basic, a cut one).
export async function readBearer(header) {
  const m = /^Bearer +(\S{1,200}) *$/i.exec(String(header || '')), t = m && TOKEN.exec(m[1]);
  return t ? { rid: t[1], hash: await tokenHash(m[1]) } : null;
}
// Which of the record's tokens this is (`b`: what readBearer gave): 'now', 'prev' (the one before, while both are taken) or
// null. `rid` is the address's.
// It waits for nothing, and nor may its caller: await readBearer first, then read the record, check it and write
// tokenUsed's in one step. A record read before an await may have been changed over or revoked since, and writing it back
// would bring the old token to life again.
// Both are always compared, whole, so the time taken says nothing of how near a guess was, nor of whether the
// team has a token.
const NONE = 'A'.repeat(43);
export function tokenCheck(record, b, rid, now) {
  if (!b) return null;
  const r = record || {}, own = same(b.rid, rid);
  const cur = same(b.hash, r.hash || NONE) && !!r.hash, prev = same(b.hash, r.prev || NONE) && !!r.prev && now < r.prevUntil;
  return !own ? null : cur ? 'now' : prev ? 'prev' : null;
}
// The record with a new token in it. The token before it is taken for 7 more days, so the company can change it over
// without a gap, unless `revokeNow`; that is also what happens when nobody chose and the change follows a removal.
export function tokenRotate(record, { hash, by, at, afterRemoval = false, revokeNow = afterRemoval }) {
  return { hash, by, at, last: null, ...(record && record.hash && !revokeNow ? { prev: record.hash, prevBy: record.by, prevUntil: at + OVERLAP } : {}) };
}
// The record once this member is held, removed or no longer an admin: they may still have the tokens they made. The
// token they made last goes with any before it (null: the team has none, and the admins are asked for a new one); one
// they made earlier goes alone.
export function tokenRevoke(record, mid) {
  if (!record || record.by === mid) return null;
  if (record.prevBy !== mid) return record;
  const { prev, prevBy, prevUntil, ...rest } = record; return rest;
}
// Used: the same record when `last` is within the minute (nothing to write), so a sync of thousands is not a write each.
// In the same step as tokenCheck, on the same record (above).
export const tokenUsed = (record, now) => (record.last && now - record.last < 60e3 ? record : { ...record, last: now });
// What an admin's screen is told: never a hash.
export const tokenShown = (record, now) => (record ? { by: record.by, at: record.at, last: record.last, ...(record.prev && now < record.prevUntil ? { prevBy: record.prevBy, prevUntil: record.prevUntil } : {}) } : null);

/* ------------------------------------------------------ values ------------------------------------------------------ */
// Attribute names are read in any casing (RFC 7643 §2.1), with or without the User schema's URN before them.
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const noUrn = k => (k.slice(0, URN.user.length + 1).toLowerCase() === URN.user.toLowerCase() + ':' ? k.slice(URN.user.length + 1) : k);
const plainName = k => noUrn(k).toLowerCase();
// An object's members by their plain names, in a Map (so `__proto__` is only a name). One given twice in two casings has
// two values, and which counts would be a guess.
function members(o) {
  const m = new Map();
  for (const [k, v] of Object.entries(o)) { const n = plainName(k); if (m.has(n)) no(400, 'invalidSyntax', 'An attribute is given more than once.'); m.set(n, v); }
  return m;
}
const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cs}]/u; // control characters, line breaks, half a surrogate pair
// Text as it was sent, '' when there is none (absent, null or blank).
function text(v, what, max = MAX.text) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.length > max || BAD_TEXT.test(v)) no(400, 'invalidValue', what + ' must be a line of text of at most ' + max + ' characters.');
  return v.trim() ? v : '';
}
// true, false, or Entra's "True" and "False". Anything else is refused: a guess would lock someone out, or let them in.
function bool(v, what) {
  if (typeof v === 'boolean') return v;
  const s = typeof v === 'string' ? v.toLowerCase() : '';
  return s === 'true' ? true : s === 'false' ? false : no(400, 'invalidValue', what + ' must be true or false.');
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // (as cloudflare/worker.mjs cleanEmail)
const asEmail = v => { const e = String(v || '').trim().toLowerCase(); return e.length <= MAX.text && EMAIL.test(e) ? e : ''; };
const nameOf = { givenname: 'givenName', familyname: 'familyName', formatted: 'formatted' };

/* ------------------------------------------------------ a person ------------------------------------------------------ */
// What is kept of a person, and nothing else: { userName, externalId, name: { givenName, familyName, formatted }, emails:
// [{ value, type, primary }], active }. Every member is always there, '' for none, so two can be compared as JSON.
const named = n => ({ givenName: n.givenName || '', familyName: n.familyName || '', formatted: n.formatted || '' });
export const userKey = userName => String(userName).toLowerCase(); // a userName is one name whatever its casing (RFC 7643 §4.1.1)
// The address someone is invited by: the primary email, else the work one, else the first, else a userName that is one.
export function addressOf(u) {
  const list = u.emails.filter(e => asEmail(e.value));
  return asEmail((list.find(e => e.primary) || list.find(e => e.type.toLowerCase() === 'work') || list[0] || {}).value) || asEmail(u.userName);
}
function email(v) {
  if (!isObj(v)) no(400, 'invalidValue', 'Each of emails must have a value.');
  const m = members(v);
  return { value: text(m.get('value'), 'An email address'), type: text(m.get('type'), 'An email address\'s type'), primary: m.get('primary') === undefined || m.get('primary') === null ? false : bool(m.get('primary'), 'primary') };
}
const emailList = v => (v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).map(email));
// At most one is primary: the one said last by a change (`at`), else the first. One with no address is no entry.
function tidyEmails(list, at = null) {
  const kept = list.filter(e => e.value); if (kept.length > MAX.emails) no(400, 'invalidValue', 'At most ' + MAX.emails + ' email addresses.');
  const main = at && at.primary && kept.includes(at) ? at : kept.find(e => e.primary);
  return kept.map(e => ({ value: e.value, type: e.type, primary: e === main }));
}
function nameFrom(v, was = named({})) {
  if (!isObj(v)) no(400, 'invalidValue', 'name must hold givenName and familyName.');
  const n = { ...was };
  for (const [k, val] of members(v)) if (Object.hasOwn(nameOf, k)) n[nameOf[k]] = text(val, 'name.' + nameOf[k]);
  return n;
}
// A whole name sent earlier would go stale when a later request changes its parts alone: it is made from them again.
const reformat = (n, was) => (n.formatted && (n.givenName !== was.givenName || n.familyName !== was.familyName) ? { ...n, formatted: [n.givenName, n.familyName].filter(Boolean).join(' ') } : n);
function schemas(m, urn) {
  const s = m.get('schemas'); if (s === undefined) return;
  if (!Array.isArray(s) || !s.some(x => typeof x === 'string' && x.toLowerCase() === urn.toLowerCase())) no(400, 'invalidSyntax', 'schemas must name ' + urn + '.');
}
// A POST's or PUT's body → the person. What Vdex does not keep (a password, a phone, groups, an extension) is not
// looked at. `was`: the person a PUT replaces: one that does not say `active` leaves it as it was.
export function readUser(body, was = null) {
  if (!isObj(body)) no(400, 'invalidSyntax', 'The body must be a JSON object.');
  const m = members(body); schemas(m, URN.user);
  const userName = text(m.get('username'), 'userName'); if (!userName) no(400, 'invalidValue', 'userName is required.');
  const a = m.get('active'), n = m.get('name');
  return {
    userName, externalId: text(m.get('externalid'), 'externalId', MAX.ext), name: n === undefined || n === null ? named({}) : nameFrom(n),
    emails: tidyEmails(emailList(m.get('emails'))), active: a === undefined || a === null ? (was ? was.active : true) : bool(a, 'active'),
  };
}
const iso = t => new Date(t).toISOString();
// A row as SCIM shows it. What there is none of is left out (never null).
export function showUser(row, base) {
  const { u } = row, name = Object.fromEntries(Object.entries(u.name).filter(([, v]) => v));
  return {
    schemas: [URN.user], id: row.id, ...(u.externalId ? { externalId: u.externalId } : {}), userName: u.userName, ...(Object.keys(name).length ? { name } : {}),
    ...(u.emails.length ? { emails: u.emails.map(e => ({ value: e.value, ...(e.type ? { type: e.type } : {}), primary: e.primary })) } : {}),
    active: u.active, meta: { resourceType: 'User', created: iso(row.at), lastModified: iso(row.upd), location: base + '/Users/' + row.id },
  };
}

/* ------------------------------------------------- filters and paths ------------------------------------------------- */
// `<name> eq <value>`, joined by `and`: all that Okta and Entra send. → [{ name, value }], or null for anything else.
function terms(s) {
  const one = /\s*([A-Za-z][\w$.:-]*)\s+eq\s+("(?:[^"\\]|\\.)*"|true|false)\s*/iy, and = /and(?=\s)/iy, out = [];
  for (let at = 0; ;) {
    one.lastIndex = at; const m = one.exec(s); if (!m) return null;
    let value; try { value = JSON.parse(m[2][0] === '"' ? m[2] : m[2].toLowerCase()); } catch { return null; }
    out.push({ name: plainName(m[1]), value }); at = one.lastIndex;
    if (at === s.length) return out;
    and.lastIndex = at; if (!/\s/.test(s[at - 1]) || !and.test(s)) return null;
    at = and.lastIndex;
  }
}
// A list's filter → { key, ext } (either or both), or { none: true } when nobody can match: one thing asked to be two
// values, or to be blank (someone with no externalId has none, not a blank one).
export function readFilter(s) {
  const list = s.length <= MAX.filter ? terms(s) : null, out = {};
  if (!list) no(400, 'invalidFilter', 'Only userName eq "…" and externalId eq "…", joined by and, can be asked for.');
  for (const { name, value } of list) {
    const as = name === 'username' ? 'key' : name === 'externalid' ? 'ext' : no(400, 'invalidFilter', 'Only userName and externalId can be asked for.');
    if (typeof value !== 'string') no(400, 'invalidFilter', 'userName and externalId are text.');
    const v = as === 'key' ? userKey(value) : value;
    if (!v.trim() || (as in out && out[as] !== v)) out.none = true;
    out[as] = v;
  }
  return out;
}
// A path of a PATCH: `active`, `name.givenName`, `emails`, `emails[type eq "work"]`, `emails[type eq "work"].value`.
// → { attr, sub, filter } (sub '' and filter null when there is none), or null when it names what Vdex does not keep.
const KEPT = new Set(['username', 'externalid', 'name', 'emails', 'active', 'id']);
function readPath(p) {
  const bad = () => no(400, 'invalidPath', 'That path could not be read.');
  if (typeof p !== 'string' || p.length > MAX.path) bad();
  const s = noUrn(p.trim()); if (/^urn:/i.test(s)) return null; // an extension's
  const m = /^([A-Za-z][\w$-]*)(?:\[([^]*)\])?(?:\.([A-Za-z$][\w$-]*))?$/.exec(s); if (!m) bad();
  const attr = m[1].toLowerCase(), sub = (m[3] || '').toLowerCase(), filter = m[2] === undefined ? null : terms(m[2]) || bad();
  if (!KEPT.has(attr)) return null;
  if (filter && (attr !== 'emails' || filter.some(t => !['type', 'value', 'primary'].includes(t.name)))) bad();
  if (sub && attr !== 'name' && attr !== 'emails') bad();
  return { attr, sub, filter };
}

/* ------------------------------------------------------- PATCH ------------------------------------------------------- */
// The person after a PATCH's operations, in order; all of them, or (by a refusal) none. → { u, said } (`said`: it said
// `active: false`). Taken as Okta and Entra send them: `op` in any casing; with a path, or without one and an object of
// values, whose names may themselves be paths ("name.givenName"); "False" as text.
export function patchUser(was, body) {
  if (!isObj(body)) no(400, 'invalidSyntax', 'The body must be a JSON object.');
  const m = members(body), ops = m.get('operations'); schemas(m, URN.patch);
  if (!Array.isArray(ops) || !ops.length || ops.length > MAX.ops) no(400, 'invalidSyntax', 'Operations must be a list of 1 to ' + MAX.ops + '.');
  const s = { u: { ...was, name: { ...was.name }, emails: was.emails.map(e => ({ ...e })) }, said: false, whole: false }; // (whole: it said name.formatted)
  for (const one of ops) {
    if (!isObj(one)) no(400, 'invalidSyntax', 'Each operation must be an object.');
    const o = members(one), op = typeof o.get('op') === 'string' ? o.get('op').toLowerCase() : '', path = o.get('path'), value = o.get('value');
    if (!['add', 'replace', 'remove'].includes(op)) no(400, 'invalidSyntax', 'op must be add, replace or remove.');
    if (path !== undefined && path !== null && path !== '') {
      const p = readPath(path); if (!p) continue;
      if (p.attr === 'id') no(400, 'mutability', 'id cannot be changed.');
      apply(s, op, p, value); continue;
    }
    if (op === 'remove') no(400, 'noTarget', 'remove needs a path.');
    if (!isObj(value)) no(400, 'invalidValue', 'An operation with no path needs an object of values.');
    const seen = new Set(); // (as members(): one said twice in two casings would be a guess)
    for (const [k, v] of Object.entries(value)) { const p = readPath(k), n = plainName(k.trim()); if (seen.has(n)) no(400, 'invalidSyntax', 'An attribute is given more than once.'); seen.add(n); if (p && p.attr !== 'id') apply(s, op, p, v); }
  }
  if (!s.whole) s.u.name = reformat(s.u.name, was.name);
  return { u: s.u, said: s.said };
}
function apply(s, op, p, value) {
  const { u } = s, gone = op === 'remove' || value === null; // null and "nothing" are the same (RFC 7643 §2.5)
  if (!gone && value === undefined) no(400, 'invalidValue', 'An operation has no value.');
  switch (p.attr) {
    case 'active':
      if (gone) no(400, 'mutability', 'active must be true or false.');
      u.active = bool(value, 'active'); s.said = !u.active; return;
    case 'username': {
      const v = gone ? '' : text(value, 'userName'); if (!v) no(400, gone ? 'mutability' : 'invalidValue', 'userName is required.');
      u.userName = v; return;
    }
    case 'externalid': u.externalId = gone ? '' : text(value, 'externalId', MAX.ext); return;
    case 'name':
      if (p.sub === 'formatted' || (!p.sub && isObj(value) && members(value).has('formatted'))) s.whole = true;
      if (!p.sub) { u.name = gone ? named({}) : nameFrom(value, u.name); return; }
      if (Object.hasOwn(nameOf, p.sub)) u.name = nameFrom({ [p.sub]: gone ? '' : value }, u.name);
      return;
    default: u.emails = patchEmails(u.emails, op, p, value, gone);
  }
}
const meets = (e, filter) => filter.every(t => (t.name === 'primary' ? String(t.value).toLowerCase() === String(e.primary) : String(t.value).toLowerCase() === e[t.name].toLowerCase()));
function patchEmails(list, op, { sub, filter }, value, gone) {
  if (!filter && !sub) {
    if (gone) { // the whole list, or (as Entra removes from a list) the entries it names
      const some = op === 'remove' && value !== undefined && value !== null ? emailList(value).map(e => e.value.toLowerCase()) : null;
      return some ? list.filter(e => !some.includes(e.value.toLowerCase())) : [];
    }
    const more = emailList(value); if (op === 'replace') return tidyEmails(more);
    // One already there (the same address, of the same type) stays as it is (RFC 7644 §3.5.2.1), but for a `primary` that is said.
    const all = [...list], raw = Array.isArray(value) ? value : [value]; let main = null;
    more.forEach((n, i) => {
      let e = all.find(x => x.value.toLowerCase() === n.value.toLowerCase() && x.type.toLowerCase() === n.type.toLowerCase());
      if (!e) all.push(e = n); else if ((members(raw[i]).get('primary') ?? null) !== null) e.primary = n.primary;
      if (n.primary && !main) main = e;
    });
    return tidyEmails(all, main);
  }
  if (!filter && list.length > 1) no(400, 'invalidPath', 'Say which of the emails: emails[type eq "work"].' + sub + '.');
  if (sub && !['value', 'type', 'primary'].includes(sub)) return list; // (a display name: not kept)
  let hit = list.filter(e => !filter || meets(e, filter));
  if (gone) {
    if (!sub || sub === 'value') return list.filter(e => !hit.includes(e));
    for (const e of hit) e[sub] = sub === 'primary' ? false : ''; return tidyEmails(list);
  }
  let all = list;
  if (!hit.length) {
    // Entra replaces a work address that is not there yet. What the filter asks for is what the new one is.
    if (filter && filter.some(t => t.name === 'value')) no(400, 'noTarget', 'No email address matches that path.');
    const e = { value: '', type: '', primary: false }; for (const t of filter || []) e[t.name] = t.name === 'primary' ? bool(t.value, 'primary') : text(t.value, 'type');
    hit = [e]; all = [...list, e];
  }
  for (const e of hit) {
    if (sub) e[sub] = sub === 'primary' ? bool(value, 'primary') : text(value, 'An email address\'s ' + sub);
    else { if (!isObj(value)) no(400, 'invalidValue', 'An email address must be an object.'); const n = email(value), has = members(value); for (const k of ['value', 'type', 'primary']) if (has.has(k)) e[k] = n[k]; }
  }
  return tidyEmails(all, hit.find(e => e.primary));
}

/* ------------------------------------------------- what Vdex supports ------------------------------------------------- */
const attr = (name, description, extra = {}) => ({ name, type: 'string', multiValued: false, description, required: false, caseExact: false, mutability: 'readWrite', returned: 'default', uniqueness: 'none', ...extra });
const userSchema = base => ({
  schemas: [URN.schema], id: URN.user, name: 'User', description: 'A person of the company',
  attributes: [
    attr('userName', 'The name the person signs in to the provider with, usually their email address', { required: true, uniqueness: 'server' }),
    attr('name', 'The person\'s name', { type: 'complex', subAttributes: [attr('formatted', 'The whole name'), attr('givenName', 'First name'), attr('familyName', 'Last name')] }),
    attr('emails', 'The person\'s email addresses. The primary one is the one Vdex invites', { type: 'complex', multiValued: true, subAttributes: [attr('value', 'The address'), attr('type', 'What it is for', { canonicalValues: ['work', 'home', 'other'] }), attr('primary', 'Whether it is the main one', { type: 'boolean' })] }),
    attr('active', 'Whether the person still works with the company', { type: 'boolean' }),
  ],
  meta: { resourceType: 'Schema', location: base + '/Schemas/' + URN.user },
});
const userType = base => ({ schemas: [URN.resourceType], id: 'User', name: 'User', endpoint: '/Users', description: 'People', schema: URN.user, meta: { resourceType: 'ResourceType', location: base + '/ResourceTypes/User' } });
const config = base => ({
  schemas: [URN.config], patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 }, filter: { supported: true, maxResults: MAX.page },
  changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
  authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'The token an admin makes in Vdex', primary: true }],
  meta: { resourceType: 'ServiceProviderConfig', location: base + '/ServiceProviderConfig' },
});
const listed = (items, total = items.length, start = 1) => ({ schemas: [URN.list], totalResults: total, startIndex: start, itemsPerPage: items.length, Resources: items });

/* ------------------------------------------------------ a request ------------------------------------------------------ */
// The address's query. A client that writes a space as %20 means a `+` as itself (as in ada+test@…), which a plain
// reading of a query would turn into a space.
export function readQuery(search) {
  const s = String(search || '').replace(/^\?/, '');
  return new Map(new URLSearchParams(/%20/.test(s) ? s.replace(/\+/g, '%2B') : s));
}
// (a huge count is only "all of them": it is cut, not refused)
const whole = (v, dflt, what) => (v === undefined || v === '' ? dflt : /^-?\d+$/.test(v) ? Math.max(-1e9, Math.min(1e9, Number(v))) : no(400, 'invalidValue', what + ' must be a whole number.'));
function readBody(type, body) {
  if (!/^application\/(scim\+)?json\s*(;|$)/i.test(type || '')) no(415, '', 'The body must be ' + TYPE + '.');
  try { return JSON.parse(body); } catch { return no(400, 'invalidSyntax', 'The body is not JSON.'); }
}
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const missing = () => no(404, '', 'No such person.');
const TAKEN = [409, 'uniqueness', 'Someone with that userName is already there.'];
const facts = (u, was = null, said = false) => ({
  key: userKey(u.userName), address: addressOf(u), was: was ? addressOf(was) : '', moved: !!was && addressOf(u) !== addressOf(was),
  change: u.active ? (was && !was.active ? 'on' : '') : !was || was.active ? 'off' : said ? 'still-off' : '',
});
const goneFacts = was => ({ key: userKey(was.userName), address: '', was: addressOf(was), moved: false, change: was.active ? 'off' : '' });

// method; path (what follows the base: '/Users/…'); search (the query, as in the address); type (the Content-Type) and
// body (text) of what was sent; base (the whole address before `path`, no slash at its end: it goes in `location`).
export async function scim(request, store) {
  try { return await route({ ...request, method: request.method.toUpperCase() }, store); } catch (e) { if (e instanceof ScimError) return errorAnswer(e); throw e; }
}
async function route(r, store) {
  const { method, base } = r, q = readQuery(r.search), parts = r.path.split('/').filter(Boolean), id = parts[1], top = (parts[0] || '').toLowerCase();
  const only = (...allowed) => { if (!allowed.includes(method)) no(405, '', WORDS.method, { Allow: allowed.join(', ') }); };
  const unsupported = what => no(501, '', what + ' are not supported.');
  if (top === 'bulk') unsupported('Bulk requests');
  if (top === 'me') unsupported('Requests for /Me');
  if (parts.length > 2 && top !== 'groups') no(404, '', WORDS['not-found']);
  if (parts[parts.length - 1] === '.search') unsupported('Searches by POST');
  switch (top) {
    case 'serviceproviderconfig': only('GET'); if (id) break; return answer(200, config(base));
    case 'resourcetypes': case 'schemas': {
      only('GET'); if (q.has('filter')) no(403, '', 'This list cannot be filtered.'); // (RFC 7644 §4)
      const one = top === 'schemas' ? userSchema(base) : userType(base);
      if (id === undefined) return answer(200, listed([one]));
      let asked = id; try { asked = decodeURIComponent(id); } catch { /* not a name of ours either way */ }
      if (asked.toLowerCase() !== one.id.toLowerCase()) break;
      return answer(200, one);
    }
    case 'groups':
      if (method !== 'GET') unsupported('Groups');
      if (id) no(404, '', 'Groups are not supported, so there are none.');
      return answer(200, listed([]));
    case 'users': return id === undefined ? people(r, q, store, only) : person(r, id, store, only);
  }
  return no(404, '', WORDS['not-found']);
}
async function people(r, q, store, only) {
  only('GET', 'POST');
  if (r.method === 'POST') {
    const u = readUser(readBody(r.type, r.body)), row = await store.create(u, facts(u));
    if (row.no === 'full') no(403, '', 'The team\'s list of people is full.');
    if (row.no) no(...TAKEN);
    const shown = showUser(row, r.base); return answer(201, shown, { Location: shown.meta.location });
  }
  const start = Math.max(1, whole(q.get('startIndex'), 1, 'startIndex')), take = Math.min(MAX.page, Math.max(0, whole(q.get('count'), 100, 'count')));
  const { none, ...asked } = q.get('filter') ? readFilter(q.get('filter')) : {};
  const { total, rows } = none ? { total: 0, rows: [] } : await store.find({ ...asked, skip: start - 1, take });
  return answer(200, listed(rows.map(row => showUser(row, r.base)), total, start));
}
async function person(r, id, store, only) {
  only('GET', 'PUT', 'PATCH', 'DELETE'); if (!UUID.test(id)) missing();
  const body = r.method === 'PUT' || r.method === 'PATCH' ? readBody(r.type, r.body) : null;
  // A change is worked out from the row as read, and taken only if it is still that row: another request may have
  // changed it meanwhile, and then it is worked out again from what that one left.
  for (let tries = 0; tries < 5; tries++) {
    const row = await store.get(id.toLowerCase()); if (!row) missing();
    if (r.method === 'GET') return answer(200, showUser(row, r.base));
    if (r.method === 'DELETE') { const done = await store.remove(row, goneFacts(row.u)); if (!done) missing(); if (done.no) continue; return answer(204); }
    let u, said;
    if (r.method === 'PUT') { u = readUser(body, row.u); const a = members(body).get('active'); said = !u.active && a !== undefined && a !== null; }
    else ({ u, said } = patchUser(row.u, body));
    const f = facts(u, row.u, said);
    if (!f.change && JSON.stringify(u) === JSON.stringify(row.u)) return answer(200, showUser(row, r.base)); // nothing new: nothing written
    const saved = await store.save(row, u, f);
    if (!saved.no) return answer(200, showUser(saved, r.base));
    if (saved.no === 'exists') no(...TAKEN);
    if (saved.no === 'gone') missing();
  }
  return no(503, '', 'Another change is being made to this person. Try again.', { 'Retry-After': '1' });
}
