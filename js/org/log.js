// Vdex for Organisations: the team log, signed and ordered membership (docs/organisations-design.md §7, §25.3).
// The same file runs on every device and in the Worker, and both must reach the same state from the same entries:
// it is pure. No clock, no randomness, no storage, no network; the only thing it awaits is Web Crypto, through keys.js.
// A state is plain frozen data, and reduce() never changes the one it is given.
//
// The state, beyond what §7.3 lists: `at`, the time of the last entry (rule 1 and append() need it), and
// `recovery.did`, the recovered device, while `recovery.used` is true (rule 9 needs it). `since` is the `at` of the
// entry that made the thing.
//
// Admins (B6, Enterprise): `admin` is the primary admin, one member id as before (the founder until they step down). A
// team may have up to ENTERPRISE.admins members whose role is `admin`, the primary among them, made and unmade only by
// the `admins` operation. Any admin's device signs what an admin signs; the recovery key, ending the team, new terms
// and the primary's own devices stay with the primary. `handover`: true from the primary's step-down until the heir's
// new recovery key is in (the entry after it, in the same batch).
import { LOG_V, LOG_OPS, ADMIT_VIA, ADMISSION, SCOPES, BASE_SCOPES, SCOPE_ID, PAGES, LIMITS, TIMES, CHARS, MAGIC, MONEY, ENTERPRISE, cleanPages, pagesOk, scopesFor } from './proto.js';
import { b64u, canon, utf8, sha256, hashOf, verify as verifySig, didOf } from './keys.js';

export class OrgLogError extends Error {
  constructor(code, message) { super(message || code); this.name = 'OrgLogError'; this.code = code; }
}
const bad = (code, message) => { throw new OrgLogError(code, message); };

/* ---------------------------------------------------- shapes ---------------------------------------------------- */
const DID = /^d_[A-Za-z0-9_-]{22}$/, TID = /^t_[A-Za-z0-9_-]{22}$/, MID = /^m_[A-Za-z0-9_-]{16}$/;
const HASH43 = /^[A-Za-z0-9_-]{43}$/, ID22 = /^[A-Za-z0-9_-]{22}$/, PUB = /^[A-Za-z0-9_-]{87}$/, SIG = /^[A-Za-z0-9_-]{86}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, re) => typeof v === 'string' && re.test(v);
const time = v => Number.isSafeInteger(v) && v > 0;
// Exactly these keys: `need` all there, `may` allowed, nothing else.
const keysAre = (o, need, may = []) => isObj(o) && need.every(k => Object.prototype.hasOwnProperty.call(o, k)) && Object.keys(o).every(k => need.includes(k) || may.includes(k));
const isPair = (o, more = []) => keysAre(o, ['sign', 'dh', ...more]) && str(o.sign, PUB) && str(o.dh, PUB);
const isDevice = o => isPair(o, ['did']) && str(o.did, DID);
const format = (cond, what) => { if (!cond) bad('format', what); };
// Both keys are points on the curve (a device nobody could ever wrap a key for is refused here, not met later).
const points = async pair => { try { return await didOf({ sign: pair.sign, dh: pair.dh }); } catch { return bad('format', 'not P-256 public keys'); } };

function entryShape(e) {
  format(keysAre(e, ['v', 't', 'n', 'prev', 'at', 'by', 'op', 'body', 'sig']), 'an entry\'s keys');
  format(e.v === LOG_V && Number.isSafeInteger(e.n) && e.n >= 0 && time(e.at) && typeof e.t === 'string' && typeof e.prev === 'string' && typeof e.by === 'string', 'an entry\'s values');
  format(typeof e.op === 'string' && Object.prototype.hasOwnProperty.call(LOG_OPS, e.op) && isObj(e.body) && str(e.sig, SIG), 'an entry\'s operation');
  let size; try { size = utf8(canon(e)).length; } catch { size = Infinity; }
  format(size <= LIMITS.logEntry, 'an entry is at most 8 KiB of plain data');
}
// A body's shape, by operation. Whether the entry is allowed is decided after this, from the state.
const BODY = {
  genesis: b => keysAre(b, ['admin', 'device', 'recovery', 'scopes', 'admit', 'terms']) && keysAre(b.admin, ['mid', 'ah']) && str(b.admin.mid, MID) && str(b.admin.ah, ID22)
    && isDevice(b.device) && isPair(b.recovery, ['kc']) && str(b.recovery.kc, ID22)
    && (keysAre(b.scopes, SCOPES) || keysAre(b.scopes, BASE_SCOPES)) && Object.keys(b.scopes).every(s => keysAre(b.scopes[s], ['kc']) && str(b.scopes[s].kc, ID22)) && b.admit === 'auto' && isTerms(b.terms),
  invite: b => keysAre(b, ['mid', 'ah', 'pages', 'exp'], ['link', ...ROLE_KEYS]) && str(b.mid, MID) && str(b.ah, ID22) && Array.isArray(b.pages) && b.pages.every(p => typeof p === 'string') && time(b.exp) && (b.link === undefined || isPair(b.link)) && roleShape(b),
  uninvite: b => keysAre(b, ['mid']) && str(b.mid, MID),
  lapse: b => keysAre(b, ['mid']) && str(b.mid, MID),
  admit: b => keysAre(b, ['mid', 'device', 'via'], ['req', 'proof']) && str(b.mid, MID) && isDevice(b.device) && ADMIT_VIA.includes(b.via)
    && (b.via === 'link' ? str(b.proof, SIG) : b.proof === undefined) && (b.via === 'auto' || b.via === 'admin' || b.req === undefined),
  drop: b => keysAre(b, ['did']) && str(b.did, DID),
  remove: b => keysAre(b, ['mid']) && str(b.mid, MID),
  leave: b => keysAre(b, []),
  pages: b => keysAre(b, ['mid', 'pages'], ROLE_KEYS) && str(b.mid, MID) && Array.isArray(b.pages) && b.pages.every(p => typeof p === 'string') && roleShape(b),
  rotate: b => keysAre(b, ['s', 'e', 'kc']) && SCOPES.includes(b.s) && Number.isSafeInteger(b.e) && b.e >= 1 && b.e <= 0xffffffff && str(b.kc, ID22),
  settings: b => keysAre(b, ['admit']) && ADMISSION.includes(b.admit),
  recovery: b => isPair(b, ['kc']) && str(b.kc, ID22),
  terms: b => keysAre(b, ['v']) && isTerms(b.v),
  end: b => keysAre(b, []),
  admins: b => keysAre(b, ['mid', 'admin'], ['pages', 'heir']) && str(b.mid, MID) && typeof b.admin === 'boolean' && (b.pages === undefined ? b.admin : !b.admin && Array.isArray(b.pages) && b.pages.every(p => typeof p === 'string')) && (b.heir === undefined || (!b.admin && str(b.heir, MID))),
};
const isTerms = v => typeof v === 'string' && v.length >= 1 && v.length <= 64;
// Roles (B2, idea 4): an invitation and a change of pages may name the role (absent: a member), whether a freelancer
// has the team's chat, and until when a guest is in. Each only where it means something.
const ROLE_KEYS = ['role', 'chat', 'until'], ROLE_GIVEN = ['member', 'freelancer', 'guest'];
const roleShape = b => (b.role === undefined || ROLE_GIVEN.includes(b.role)) && (b.chat === undefined || (b.chat === true && b.role === 'freelancer')) && (b.until === undefined ? b.role !== 'guest' : b.role === 'guest' && time(b.until));
// What a role may be given, judged at the entry's time: a freelancer no page, a guest no Money and at most guestDays
// from the entry (guestDaysWas for an entry signed before guestDaysCut, which stands). `kept`: a guest's end as it is
// now, which a change of their pages may keep as it is however far away it is (an end given before the change).
export const guestDaysAt = at => (at < LIMITS.guestDaysCut ? LIMITS.guestDaysWas : LIMITS.guestDays);
function roleOk(b, at, kept = 0) {
  const role = b.role || 'member';
  if (!pagesOk(b.pages)) bad('pages');
  if (role === 'freelancer' && b.pages.length) bad('pages', 'a freelancer is given no page');
  if (role === 'guest' && b.pages.includes(MONEY)) bad('pages', 'a guest is never given Money');
  if (role === 'guest' && !(b.until > at && (b.until === kept || b.until <= at + guestDaysAt(at) * TIMES.day))) bad('expired', 'a guest is in for at most ' + guestDaysAt(at) + ' days');
  return { role, pages: cleanPages(b.pages), ...(b.chat ? { chat: true } : {}), ...(b.until ? { until: b.until } : {}) };
}
const JOIN_KEYS = ['t', 'mid', 'did', 'sign', 'dh', 'at', 'terms', 'sig'];

/* --------------------------------------------------- questions --------------------------------------------------- */
const owner = (state, did) => { if (!state || typeof did !== 'string') return null; for (const mid of Object.keys(state.members)) if (Object.prototype.hasOwnProperty.call(state.members[mid].devices, did)) return mid; return null; };
const grants = m => scopesFor(m.role, m.pages, m.chat);
// The scopes a team has: all of SCOPES, or those of a team made before the clients scope (its genesis names them).
const hasScope = (state, s) => !!state && !!state.scopes && Object.prototype.hasOwnProperty.call(state.scopes, s);
const openLink = m => m.state === 'invited' && !!m.link && !m.link.used;
const recovering = state => state.recovery.used;
const isAdminMember = m => !!m && m.role === 'admin' && m.state === 'member';
// The team's admins (B6): the members whose role is `admin`, the primary (state.admin) always among them. → [mid]
export function admins(state) { return state ? Object.keys(state.members).filter(mid => isAdminMember(state.members[mid])).sort() : []; }
export const primaryOf = state => (state ? state.admin : null);
// Does every admin's and member's device of the team read level `n` (its own record's `reads`)? One whose record is not
// there, once a whole pull is in (x.full), counts as reading it: every Vdex a team was ever offered in says its level in
// the first thing it writes, so it is a device that joined and was closed before that was sent, and it must not hold
// the team back for good. A lower level said counts as an older Vdex. `sure`: only what was said counts.
export const allRead = (x, n, sure = false) => Object.values(x.state.members).every(m => m.state === 'gone' || m.role === 'freelancer' || m.role === 'guest' || Object.keys(m.devices).every(did => { const d = x.devs && x.devs.get(did); return d ? d.reads >= n : !sure && !!(x.full && x.full.team); }));
export const memberOf = (state, did) => owner(state, did);
export function roleOf(state, did) { const mid = owner(state, did); return mid ? state.members[mid].role : null; }
export function scopesOf(state, did) { const mid = owner(state, did); return mid ? grants(state.members[mid]).filter(s => hasScope(state, s)) : []; }
// Where a key for `id` is wrapped to: a device, 'recovery' (while its key is not used up), or an open join link.
export function recipient(state, id) {
  if (!state || typeof id !== 'string') return null;
  if (id === 'recovery') return recovering(state) ? null : { dh: state.recovery.dh };
  if (id.startsWith('link:')) { const m = Object.prototype.hasOwnProperty.call(state.members, id.slice(5)) ? state.members[id.slice(5)] : null; return m && openLink(m) ? { dh: m.link.dh } : null; }
  const mid = owner(state, id); return mid ? { dh: state.members[mid].devices[id].dh } : null;
}
// Everything a scope's key is wrapped for: the devices of members who hold it, the recovery key, open links that carry it.
export function holders(state, scope) {
  if (!state || state.ended || !SCOPES.includes(scope) || !hasScope(state, scope)) return [];
  const devices = [], links = [];
  for (const mid of Object.keys(state.members)) {
    const m = state.members[mid]; if (!grants(m).includes(scope)) continue;
    if (m.state === 'member') devices.push(...Object.keys(m.devices));
    if (openLink(m)) links.push('link:' + mid);
  }
  return [...devices.sort(), ...(recovering(state) ? [] : ['recovery']), ...links.sort()];
}
// What this device should append before it sends anything: `lapse` for invitations past their time by `now` (the
// device's own clock, never the log's), then `rotate` for the due scopes it holds. Nothing while a recovery waits for
// its new key: the recovered device appends `recovery` first, by the person's hand.
export function dueFor(state, did, now) {
  if (!state || state.ended || recovering(state) || !owner(state, did)) return [];
  const mine = scopesOf(state, did), out = [];
  for (const mid of Object.keys(state.members).sort()) { const m = state.members[mid]; if ((m.state === 'invited' && now > m.exp) || (m.state === 'member' && m.until && now > m.until)) out.push({ do: 'lapse', mid }); }
  for (const s of SCOPES) if (hasScope(state, s) && state.scopes[s].due && mine.includes(s)) out.push({ do: 'rotate', s });
  return out;
}
// The guests in the team whose end comes within LIMITS.guestRemindDays of `now` (the device's own clock) and has not
// come yet, soonest first: their admin is asked to extend it or remove them (B2: js/org/guest-ends.js). → [{ mid, until }]
export function guestsEnding(state, now) {
  if (!state || state.ended) return [];
  return Object.keys(state.members).map(mid => ({ mid, m: state.members[mid] }))
    .filter(({ m }) => m.role === 'guest' && m.state === 'member' && m.until > now && m.until - now <= LIMITS.guestRemindDays * TIMES.day)
    .map(({ mid, m }) => ({ mid, until: m.until })).sort((a, b) => a.until - b.until || (a.mid < b.mid ? -1 : 1));
}
// The wraps that are missing: every epoch of every scope, for everything that holds it. `have`: the wraps (and keys)
// that exist already, as { s, e, to }.
export function needs(state, have) {
  if (!state || state.ended) return [];
  const got = new Set((Array.isArray(have) ? have : []).filter(isObj).map(w => w.s + '|' + w.e + '|' + w.to)), out = [];
  for (const s of SCOPES) if (hasScope(state, s)) for (const to of holders(state, s)) for (let e = 1; e <= state.scopes[s].e; e++) if (!got.has(s + '|' + e + '|' + to)) out.push({ s, e, to });
  return out;
}
// A wrap as the server and a receiving device judge it without opening it (§6.4): its sender is a device that holds
// the scope, its recipient holds the scope, its epoch is one the scope has had, it is laid out as a wrap of that scope
// and epoch, and the sender signed it. Throws OrgLogError('bad-wrap'), with `why`: 'sig' for the signature, 'writer'
// for the rest (the words a device reports a refusal in, WRAP_REFUSALS).
export async function checkWrap(state, wrap) {
  const no = (why, message) => { const e = new OrgLogError('bad-wrap', message); e.why = why; throw e; };
  if (!state || !keysAre(wrap, ['s', 'e', 'to', 'by', 'ct', 'sig']) || !SCOPES.includes(wrap.s) || !Number.isSafeInteger(wrap.e) || typeof wrap.to !== 'string' || typeof wrap.by !== 'string') no('writer', 'not a wrap');
  if (!scopesOf(state, wrap.by).includes(wrap.s)) no('writer', 'the sender does not hold the scope');
  if (!holders(state, wrap.s).includes(wrap.to)) no('writer', 'the recipient does not hold the scope');
  if (wrap.e < 1 || wrap.e > state.scopes[wrap.s].e) no('writer', 'the scope has had no such epoch');
  let ct; try { ct = b64u.dec(wrap.ct); } catch { no('writer', 'not a wrap'); }
  if (ct.length !== 166 || String.fromCharCode(...ct.subarray(0, 4)) !== MAGIC.wrap || ct[4] !== SCOPE_ID[wrap.s] || new DataView(ct.buffer, ct.byteOffset).getUint32(5) !== wrap.e) no('writer', 'not laid out as a wrap of that scope and epoch');
  const sender = state.members[owner(state, wrap.by)].devices[wrap.by];
  if (!(await verifySig(sender.sign, 'wrap', { t: state.tid, s: wrap.s, e: wrap.e, to: wrap.to, by: wrap.by, h: b64u.enc(await sha256(ct)) }, wrap.sig))) no('sig', 'the sender did not sign it');
  return true;
}

/* ------------------------------------------------- join requests ------------------------------------------------- */
// A new device's own signed request to be let in as `mid` (§11.3). An admission by `auto` or `admin` carries it.
export async function joinRequest(me, { tid, mid, terms, at }) {
  const req = { t: tid, mid, did: me.did, sign: me.pub.sign, dh: me.pub.dh, at, terms };
  return { ...req, sig: await me.sign('join', req) };
}
// The request is whole, its id is the id of its keys, and those keys signed it.
export async function checkJoin(req) {
  if (!keysAre(req, JOIN_KEYS) || !str(req.t, TID) || !str(req.mid, MID) || !isDevice({ did: req.did, sign: req.sign, dh: req.dh }) || !time(req.at) || !isTerms(req.terms) || !str(req.sig, SIG)) return false;
  try { if ((await didOf(req)) !== req.did) return false; } catch { return false; }
  return verifySig(req.sign, 'join', req, req.sig);
}
// A join link's proof for an admission (§6.7): it names the device and the place in the log, so it is good once.
export const linkProof = (link, { tid, mid, did, prev }) => link.sign('link', { t: tid, mid, did, prev });

/* ---------------------------------------------------- writing ---------------------------------------------------- */
export async function genesis({ me, admin, recovery, kcs, terms, at }) {
  const body = { admin: { mid: admin.mid, ah: admin.ah }, device: { did: me.did, sign: me.pub.sign, dh: me.pub.dh },
    recovery: { sign: recovery.sign, dh: recovery.dh, kc: recovery.kc }, scopes: Object.fromEntries(SCOPES.filter(s => kcs[s] !== undefined).map(s => [s, { kc: kcs[s] }])), admit: 'auto', terms }; // (a team of the scopes given keys: all of them, or BASE_SCOPES as a team made before the clients scope)
  const entry = { v: LOG_V, t: '', n: 0, prev: '', at, by: me.did, op: LOG_OPS.genesis, body };
  entry.sig = await me.sign('log', entry);
  return { entry, tid: 't_' + (await hashOf(entry)).slice(0, CHARS.id) };
}
// The next entry, signed by `me`: a device, the recovery Device (an admission via recovery), or the new device itself
// (an admission via link). `at` is the signer's clock, or one past the entry before where the clock is behind that.
export async function append(state, me, op, body, at) {
  const entry = { v: LOG_V, t: state.tid, n: state.n + 1, prev: state.head, at: Math.max(Math.floor(Number(at)) || 0, state.at + 1), by: me.did, op, body };
  entry.sig = await me.sign('log', entry);
  return entry;
}

/* -------------------------------------------------- the reducer -------------------------------------------------- */
const freeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
const due = (s, scopes) => { for (const x of scopes) if (hasScope(s, x)) s.scopes[x].due = true; };
const member = (s, mid) => (Object.prototype.hasOwnProperty.call(s.members, mid) ? s.members[mid] : null);

async function first(entry) {
  const b = entry.body;
  if (entry.op !== LOG_OPS.genesis || entry.n !== 0 || entry.prev !== '' || entry.t !== '') bad('chain', 'a log starts with its genesis');
  format(BODY.genesis(b), 'the genesis');
  if (entry.by !== b.device.did) bad('signer', 'the genesis is signed by the device it names');
  if ((await points(b.device)) !== b.device.did) bad('format', 'the device\'s id is not the id of its keys');
  await points(b.recovery);
  if (!(await verifySig(b.device.sign, 'log', entry, entry.sig))) bad('sig');
  const head = await hashOf(entry), at = entry.at;
  return freeze({
    tid: 't_' + head.slice(0, CHARS.id), n: 0, head, at, admin: b.admin.mid, admit: b.admit,
    members: { [b.admin.mid]: { ah: b.admin.ah, role: 'admin', pages: [...PAGES], state: 'member', since: at, devices: { [b.device.did]: { sign: b.device.sign, dh: b.device.dh, since: at } } } },
    seen: { [b.device.did]: true },
    scopes: Object.fromEntries(SCOPES.filter(s => hasScope(b, s)).map(s => [s, { e: 1, kc: b.scopes[s].kc, since: at, due: false }])),
    kcs: Object.fromEntries(SCOPES.filter(s => hasScope(b, s)).map(s => [s, { 1: b.scopes[s].kc }])),
    recovery: { sign: b.recovery.sign, dh: b.recovery.dh, kc: b.recovery.kc, used: false },
    terms: b.terms, ended: false,
  });
}

// reduce(state, entry) → the state after the entry, or throws OrgLogError. The rules are §7.3's, by number.
export async function reduce(state, entry) {
  entryShape(entry);
  if (state === null || state === undefined) return first(entry);
  // 10. After `end`, nothing.
  if (state.ended) bad('ended');
  // 1. The chain.
  if (entry.n !== state.n + 1) bad('chain', 'n');
  if (entry.prev !== state.head) bad('chain', 'prev');
  if (entry.t !== state.tid) bad('chain', 't');
  if (!(entry.at > state.at)) bad('time', 'an entry is later than the one before');
  if (entry.op === LOG_OPS.genesis) bad('chain', 'a log has one genesis');
  const b = entry.body, op = entry.op, at = entry.at;
  format(BODY[op](b), 'the body of ' + op);
  // 2. The signer, and its signature.
  let key, by = null; // by: the signing device's member, where a device of the state signed
  if (op === 'admit' && b.via === 'link') { if (entry.by !== b.device.did) bad('signer', 'a link admission is signed by the device it admits'); key = b.device.sign; }
  else if (op === 'admit' && b.via === 'recovery') { if (entry.by !== 'recovery') bad('signer', 'a recovery admission is signed by the recovery key'); key = state.recovery.sign; }
  else { by = owner(state, entry.by); if (!by) bad('signer', 'the signer is not a device of this team'); key = state.members[by].devices[entry.by].sign; }
  if (!(await verifySig(key, 'log', entry, entry.sig))) bad('sig');
  // An admin's device: a device of any member whose role is `admin` (B6); the primary admin's: of state.admin.
  const isAdmin = by !== null && isAdminMember(state.members[by]), isPrimary = by !== null && by === state.admin;
  // 9. After a recovery admission: only `recovery` and `rotate`, only from the recovered device, until the new key is in.
  if (recovering(state) && !((op === 'recovery' || op === 'rotate') && entry.by === state.recovery.did)) bad('recovering');
  // After a step-down (B6): only the new primary's `recovery`, the very next entry, so the former primary's words open nothing written after it.
  if (state.handover && !(op === 'recovery' && isPrimary)) bad('handover');
  // 3. What only an admin device signs; and what only the primary admin's (B6).
  if (['invite', 'uninvite', 'remove', 'pages', 'settings', 'recovery', 'terms', 'end', 'admins'].includes(op) && !isAdmin) bad('admin');
  if (['recovery', 'terms', 'end'].includes(op) && !isPrimary) bad('primary-only');

  const s = JSON.parse(JSON.stringify(state));
  if (op === 'invite') {
    // 4. A new member id, pages that go together, at most 14 days.
    if (member(s, b.mid)) bad('member', 'the member id is not new');
    const r = roleOk(b, at);
    if (b.exp > at + LIMITS.invitationDays * TIMES.day) bad('expired', 'an invitation lasts at most 14 days');
    if (b.link) await points(b.link);
    s.members[b.mid] = { ah: b.ah, ...r, state: 'invited', since: at, exp: b.exp, ...(b.link ? { link: { sign: b.link.sign, dh: b.link.dh, used: false } } : {}), devices: {} };
  } else if (op === 'uninvite' || op === 'lapse') {
    // 7. An invitation cancelled or run out; a link's scopes fall due.
    const m = member(s, b.mid);
    // …or a guest's time ran out (B2): they go as a removed member does.
    if (op === 'lapse' && m && m.state === 'member' && m.until) { if (!(at > m.until)) bad('time', 'the guest\'s time has not run out'); if (Object.keys(m.devices).length) due(s, grants(m)); m.devices = {}; m.state = 'gone'; }
    else {
    if (!m || m.state !== 'invited') bad('member', 'no such invitation');
    if (op === 'lapse' && !(at > m.exp)) bad('time', 'the invitation has not run out');
    if (openLink(m)) due(s, grants(m));
    m.state = 'gone';
    }
  } else if (op === 'admit') {
    // 5. Letting a device in.
    const m = member(s, b.mid), d = b.device;
    if (!m || (m.state !== 'invited' && m.state !== 'member')) bad('member', 'no such member');
    if (b.via === 'auto' && s.admit !== 'auto') bad('via', 'this team lets devices in by its admin only');
    if (b.via === 'auto' && m.role === 'admin') bad('via', 'an admin device is never let in automatically');
    if (b.via === 'admin' && !isAdmin) bad('admin');
    if (b.via === 'link' && !openLink(m)) bad('via', 'no open link for this member');
    if (b.via === 'recovery' && b.mid !== s.admin) bad('via', 'recovery lets in the admin only');
    if ((await points(d)) !== d.did) bad('format', 'the device\'s id is not the id of its keys');
    if (Object.prototype.hasOwnProperty.call(s.seen, d.did)) bad('known-device');
    if (b.via !== 'recovery' && Object.keys(m.devices).length >= LIMITS.devicesPerMember) bad('devices');
    if (m.state === 'invited' && at > m.exp) bad('expired', 'the invitation has run out');
    if (b.via === 'auto' || b.via === 'admin') {
      const r = b.req;
      if (!(await checkJoin(r)) || r.t !== s.tid || r.mid !== b.mid || r.did !== d.did || r.sign !== d.sign || r.dh !== d.dh) bad('req', 'the device did not ask for exactly this');
    }
    if (b.via === 'link' && !(await verifySig(m.link.sign, 'link', { t: s.tid, mid: b.mid, did: d.did, prev: entry.prev }, b.proof))) bad('proof');
    // The first admission ends the invitation. A link it carried is closed whichever way the member came in, and its
    // scopes fall due: the link went through a channel Vdex does not control, and the server holds its wraps.
    if (m.state === 'invited') { if (openLink(m)) { due(s, grants(m)); m.link.used = true; } m.state = 'member'; delete m.exp; }
    if (b.via === 'recovery') { m.devices = {}; due(s, SCOPES); s.recovery.used = true; s.recovery.did = d.did; } // every other device of the admin goes
    m.devices[d.did] = { sign: d.sign, dh: d.dh, since: at };
    s.seen[d.did] = true;
  } else if (op === 'drop') {
    // 6. A device taken out, by its own member or the admin.
    const mid = owner(s, b.did);
    if (!mid) bad('member', 'no such device');
    if (mid !== by && !isAdmin) bad('admin', 'a device is dropped by its own member or the admin');
    if (mid === s.admin && by !== s.admin) bad('primary-only', 'the primary admin\'s devices are dropped by the primary admin'); // (B6)
    due(s, grants(s.members[mid]));
    delete s.members[mid].devices[b.did];
  } else if (op === 'remove' || op === 'leave') {
    const mid = op === 'remove' ? b.mid : by, m = member(s, mid);
    if (mid === s.admin) bad('admin', 'the admin cannot be removed and cannot leave');
    if (!m || m.state !== 'member') bad('member', 'no such member');
    if (Object.keys(m.devices).length) due(s, grants(m));
    m.devices = {}; m.state = 'gone';
  } else if (op === 'pages') {
    const m = member(s, b.mid);
    if (m && m.role === 'admin') bad('admin', 'an admin has every page'); // (B6: an admin's role changes only through `admins`)
    if (!m || (m.state !== 'invited' && m.state !== 'member')) bad('member', 'no such member');
    const r = roleOk(b, at, m.role === 'guest' ? m.until : 0), had = grants(m), lost = had.filter(x => !grants(r).includes(x));
    if (lost.length && (Object.keys(m.devices).length || openLink(m))) due(s, lost); // 6. a page taken away (or a role's keys)
    delete m.chat; delete m.until;
    Object.assign(m, r);
  } else if (op === 'rotate') {
    // 8. A new key for a scope.
    if (!hasScope(s, b.s)) bad('format', 'the team has no such scope');
    const sc = s.scopes[b.s];
    if (!scopesOf(state, entry.by).includes(b.s)) bad('signer', 'the signer does not hold the scope');
    if (!sc.due && !isAdmin) bad('not-due');
    if (b.e !== sc.e + 1) bad('epoch');
    s.scopes[b.s] = { e: b.e, kc: b.kc, since: at, due: false };
    s.kcs[b.s][b.e] = b.kc;
  } else if (op === 'settings') {
    s.admit = b.admit;
  } else if (op === 'recovery') {
    // 9. A new recovery key: the old paper, with the server's old bundle and wraps, must open nothing written next.
    await points(b);
    if (b.sign === s.recovery.sign || b.dh === s.recovery.dh) bad('format', 'a new recovery key is a new key');
    s.recovery = { sign: b.sign, dh: b.dh, kc: b.kc, used: false };
    delete s.handover; // (B6: the heir's new key, after a step-down)
    due(s, SCOPES);
  } else if (op === 'terms') {
    s.terms = b.v;
  } else if (op === 'end') {
    s.ended = true;
  } else if (op === 'admins') {
    // B6: up to ENTERPRISE.admins admins. Whether the team is on Enterprise, and whether every device reads this, the server judges.
    const m = member(s, b.mid);
    if (b.admin) {
      // Promote: a member (a freelancer or guest is made a member first), to an admin with every page.
      if (!m || m.state !== 'member' || m.role !== 'member') bad('member', 'only a member is made an admin');
      if (admins(s).length >= ENTERPRISE.admins) bad('admins-max');
      delete m.chat; delete m.until;
      Object.assign(m, { role: 'admin', pages: [...PAGES] });
    } else {
      if (!isAdminMember(m)) bad('member', 'no such admin');
      const r = roleOk({ role: 'member', pages: b.pages }, at), lost = grants(m).filter(x => !grants(r).includes(x));
      if (b.mid === s.admin) {
        // Step down: the primary's own device, naming an heir who is an admin with a device; the heir's `recovery` follows.
        if (!isPrimary) bad('primary-only', 'the primary admin steps down by their own device');
        const h = b.heir === undefined ? null : member(s, b.heir);
        if (!isAdminMember(h) || b.heir === s.admin || !Object.keys(h.devices).length) bad('member', 'the heir is another admin with a device');
        s.admin = b.heir; s.handover = true;
      } else if (b.heir !== undefined) bad('format', 'only the primary admin names an heir');
      if (lost.length && Object.keys(m.devices).length) due(s, lost); // the scopes they lose fall due
      Object.assign(m, r);
    }
  } else bad('format', 'no such operation');
  s.n = entry.n; s.head = await hashOf(entry); s.at = at;
  return freeze(s);
}

// The whole chain from the genesis, for the team a device joined: its id is the hash of its first entry.
export async function verify(entries, tid) {
  if (!Array.isArray(entries) || !entries.length) bad('chain', 'no log');
  let state = null;
  for (const entry of entries) { state = await reduce(state, entry); if (state.tid !== tid) bad('chain', 'not this team\'s log'); }
  return state;
}
// The state as it was once entry `n` was in: for judging what an old writer held.
export async function stateAt(entries, n) {
  if (!Array.isArray(entries) || !Number.isSafeInteger(n) || n < 0 || n >= entries.length) bad('chain', 'no such entry');
  let state = null;
  for (let i = 0; i <= n; i++) state = await reduce(state, entries[i]);
  return state;
}
