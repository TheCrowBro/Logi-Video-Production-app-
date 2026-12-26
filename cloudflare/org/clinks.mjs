// Vdex for Organisations, the server: client share links (B5a, idea 18; docs/organisations-design.md §15.18).
// A read-only page for someone outside the team (a client, an agency, a venue). The maker's device seals a snapshot of
// one booking, of only what they ticked, under a key of its own that lives only in the link's #fragment: a browser never
// sends a fragment, so the key never reaches this server, its logs or a Referer. What the server keeps for a link
// (table `clinks`, in the team's own object): its random id (`cid`, 128 bits), who made it and when, when it ends, the
// names of what it shows (`parts`), the booking's room (the record's own server key, which the server knows already),
// the sealed snapshot (`ct`), the sizes of its sealed files (in R2 under t/<tid>/cl/<cid>/<i>), a count of reads
// (`views`: a number, never who or from where), the maker's own sealed note of the link (`mk`, sealed to their devices:
// the key, so their devices can show the link again and keep it up to date) and a hash of the link's proof (`ph`).
//
// The proof: the client page derives it from the fragment's key (and the passcode, where there is one) and sends it with
// every read; the server compares its hash. So an address seen in a log, without its fragment, opens nothing, and a
// passcode can be tried only through the server, which lets CLINK.triesHour and triesDay wrong proofs a link and then
// none until later. A wrong proof and a link that is none, or is gone, get the same answer (`not-found`), so the answer
// says nothing more than that this proof does not open a link.
//
// Who: an admin, or a member who holds the Bookings key, makes a link; Money may be in it only when its maker holds the
// Money key (the server checks both). Freelancers and guests make none. The maker changes their own link; the maker or
// any admin revokes one (deleted at once, files and all). A link stops being served, and is deleted, when it ends, when
// its booking is deleted or archived, or while its maker is in the team, when they no longer hold what it needs (a role
// or pages changed); every link goes with the team. When its maker leaves or is removed, their links stay (the owner's
// decision, after B5a; a guest never holds one): served until they end, frozen (the key is sealed only to the maker's
// devices, so no one can write them again), seen and revoked by the admins; Money ones too, made while the maker held
// Money. What they held when they went is what is kept: one that was no longer theirs to keep goes then (`clinkDepart`).
// While the team is read-only (unpaid, or over its seats) its links are frozen: still served as they were last written,
// until they end, and still revoked at will; none is made or written.
// These are methods of the Team object (team.mjs adds them to its prototype), and the Worker's side of the two public
// addresses, kept here so the team's own file changes little.
import { now, limit, refuse, reply, no, team as inTeam, dayOf, untilTomorrow, same } from './secrets.mjs';
import { CLINK, scopesFor, textQuota } from '../../js/org/proto.js';
import { b64u, utf8 } from '../../js/org/keys.js';
import { removePrefix } from './files.mjs';
import { hooks } from './index.mjs';

const ID = /^[A-Za-z0-9_-]{22}$/, PH = /^[A-Za-z0-9_-]{43}$/, ROOM = /^b\.[A-Za-z0-9_-]{22}$/, B64 = /^[A-Za-z0-9_-]*$/;
const DAY = 86400e3, HOUR = 3600e3;
const isInt = v => Number.isSafeInteger(v);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
export const clinkPrefix = (tid, cid) => `t/${tid}/cl/${cid}/`;
export const clinkKey = (tid, cid, i) => `t/${tid}/cl/${cid}/${i}`;
// The hash the server keeps of a link's proof. The proof itself is sent only by a reader.
export const proofHash = async proof => b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8('vdex-org client proof v1\n' + proof))));
const partsOk = v => Array.isArray(v) && v.length <= CLINK.parts.length && v.every(p => CLINK.parts.includes(p)) && new Set(v).size === v.length;
const sizesOk = v => Array.isArray(v) && v.length <= limit('clinkFiles', CLINK.files) && v.every(n => isInt(n) && n > 16 && n <= limit('clinkFileBytes', CLINK.fileBytes) + 64) && v.reduce((a, n) => a + n, 0) <= limit('clinkLinkBytes', CLINK.linkBytes) + 64 * v.length;
const sealedOk = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[\x20-\x7e]*$/.test(v);
const json = (text, fallback) => { try { const v = JSON.parse(text); return v == null ? fallback : v; } catch { return fallback; } };
// May this member make (and keep) a link: in the team, an admin or a member, with the Bookings key, and with the Money key
// when it shows money. A guest past their end, before any device wrote their lapse, may not.
export function mayShare(st, mid, money) {
  const m = st && st.members ? st.members[mid] : null;
  if (!m || m.state !== 'member' || (m.until && m.until <= now()) || (m.role !== 'admin' && m.role !== 'member')) return false;
  return holds(m, money);
}
const holds = (m, money) => { const sc = scopesFor(m.role, m.pages, m.chat); return sc.includes('bookings') && (!money || sc.includes('money')); };
// Has this link's maker gone from the team (left or removed: the log's `gone`)? Their links are
// then kept as `clinkDepart` left them, frozen: served on the strength of having been made while they had the right.
// (Not a guest past their time whose lapse no device has written yet: a guest holds no link, so mayShare drops one.)
export function departed(st, mid) {
  const m = st && st.members ? st.members[mid] : null;
  return !!m && m.state === 'gone';
}
// May this link still be served: in time, of a live booking, and its maker still holding what it needs, or gone from
// the team (frozen).
const servable = (team, st, r, t) => r.exp > t && (departed(st, r.mid) || mayShare(st, r.mid, !!r.money)) && team.clinkRoomLive(r.room);
const TABLE = 'CREATE TABLE IF NOT EXISTS clinks (cid TEXT PRIMARY KEY, mid TEXT, at INTEGER, up INTEGER, exp INTEGER, ph TEXT, pass INTEGER, money INTEGER, parts TEXT, room TEXT, fsizes TEXT, fhave TEXT, size INTEGER, views INTEGER, mk TEXT, ct TEXT, day TEXT, n INTEGER, tries TEXT, kh TEXT)';
const COLS = 'cid, mid, at, up, exp, ph, pass, money, parts, room, fsizes, fhave, size, views, mk, ct, day, n, tries, kh';
const fbytesOf = r => Object.values(json(r.fhave, {})).reduce((a, n) => a + (isInt(n) ? n : 0), 0);
// What a link holds of the team's files quota: every file's size, from when the link names it (make or put), whether
// sent yet or not, so uploads started at once cannot pass the quota between the check and the bytes (review).
const heldOf = sizes => sizes.reduce((a, n) => a + (isInt(n) ? n : 0), 0);
// What a device is shown of a link: never its sealed snapshot or its proof's hash; the maker's own note only to the maker.
const shown = (r, mid, st) => ({ cid: r.cid, mid: r.mid, ...(departed(st, r.mid) ? { gone: true } : {}), at: r.at, up: r.up, exp: r.exp, pass: !!r.pass, money: !!r.money, parts: json(r.parts, []), room: r.room || '', files: json(r.fsizes, []).length, size: r.size, fbytes: fbytesOf(r), views: r.views || 0, ...(r.mid === mid ? { mk: r.mk } : {}) });

export const clinkOps = {
  clinkTable() { if (this.clinksMade) return; this.sql.exec(TABLE); this.clinksMade = true; },
  clinkRow(cid) { this.clinkTable(); return ID.test(String(cid)) ? this.one('SELECT ' + COLS + ' FROM clinks WHERE cid = ?', String(cid)) : null; },
  // Deletes links (their rows at once, their files in the bucket soon after) and takes what they held off the team's
  // usage. `rows`: those to delete.
  clinkDrop(rows) {
    if (!rows.length) return;
    let text = 0, files = 0;
    for (const r of rows) { this.sql.exec('DELETE FROM clinks WHERE cid = ?', r.cid); text += r.size || 0; files += heldOf(json(r.fsizes, [])); }
    this.addUsage(-text, -files);
    const tid = this.tid, env = this.env;
    this.state.waitUntil(Promise.all(rows.map(r => removePrefix(env, clinkPrefix(tid, r.cid)).catch(() => {}))));
  },
  // Is `room` a booking the server holds: its record there, not deleted (a tombstone) and not archived? A link is of one.
  clinkRoomLive(room) {
    if (!ROOM.test(String(room))) return false;
    const r = this.one("SELECT f FROM recs WHERE s = 'bookings' AND k = ?", String(room).slice(2));
    return !!r && !(r.f & 1) && !this.archived(String(room));
  },
  // Links that are over: ended, or whose maker may no longer keep them. Looked at on every road to the links.
  clinkSweep() {
    this.clinkTable();
    const st = this.log(), t = now();
    this.clinkDrop(this.all('SELECT ' + COLS + ' FROM clinks').filter(r => !servable(this, st, r, t)));
  },
  // A booking deleted (its record's tombstone taken) or archived: its links go with it, at once (team.mjs op_push, op_archive).
  clinkRoomGone(rooms) {
    if (!rooms.length) return; this.clinkTable();
    this.clinkDrop(rooms.flatMap(room => this.all('SELECT ' + COLS + ' FROM clinks WHERE room = ?', room)));
  },
  // GET /t/:t/clinks → { links }: an admin sees every link of the team, a member with the Bookings key only the links
  // they made (so no one else's link id, booking or reads), each with who made it, when, what it shows, when it ends and
  // how often it was read.
  // POST { do: 'make' | 'put' | 'revoke', … }.
  async op_clinks(b, x) {
    const me = this.count(this.device(x));
    if (me.role !== 'admin' && !(me.role === 'member' && me.scopes.includes('bookings'))) refuse('forbidden');
    this.clinkSweep();
    const teamCap = () => (hooks.quota(this.face()).text === textQuota('trial') ? limit('clinkTrialTeam', CLINK.trialTeam) : limit('clinkPerTeam', CLINK.perTeam)); // (a team on its trial, or unpaid, has the smaller cap: §16.3)
    const list = () => ({ links: (me.admin ? this.all('SELECT ' + COLS + ' FROM clinks ORDER BY at') : this.all('SELECT ' + COLS + ' FROM clinks WHERE mid = ? ORDER BY at', me.mid)).map(r => shown(r, me.mid, me.st)), cap: { perTeam: teamCap(), perBooking: limit('clinkPerBooking', CLINK.perBooking) } });
    if (b.do === undefined) return list();
    if (b.do === 'revoke') {
      const r = this.clinkRow(b.cid); if (!r) refuse('not-found');
      if (r.mid !== me.mid && !me.admin) refuse('forbidden');
      this.clinkDrop([r]);
      return list();
    }
    if (b.do !== 'make' && b.do !== 'put') refuse('bad-request');
    const t = now(), keys = ['do', 'cid', 'ph', 'kh', 'pass', 'money', 'parts', 'room', 'exp', 'ct', 'mk', 'fsizes'];
    if (Object.keys(b).some(k => !keys.includes(k)) || !ID.test(String(b.cid)) || typeof b.money !== 'boolean' || !partsOk(b.parts) || !sizesOk(b.fsizes)
      || !isInt(b.exp) || !sealedOk(b.ct, limit('clinkSnapBytes', CLINK.snapBytes)) || !sealedOk(b.mk, CLINK.metaSealed) || !ROOM.test(String(b.room))) refuse('bad-request'); // (a link is of one booking: its room, always)
    if (b.money !== b.parts.includes('money') || b.fsizes.length !== 0 !== b.parts.includes('files')) refuse('bad-request');
    if (b.exp <= t || b.exp > t + limit('clinkMaxDays', CLINK.maxDays) * DAY + 5 * 60e3) refuse('bad-request', { why: 'exp' });
    if (!mayShare(me.st, me.mid, b.money)) refuse('forbidden');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may === 'over-seats' ? 'read-only' : may); // (frozen while the team is read-only)
    const quota = hooks.quota(this.face());
    if (b.do === 'make') {
      if (!PH.test(String(b.ph)) || typeof b.pass !== 'boolean' || (b.pass ? !PH.test(String(b.kh)) : b.kh !== undefined)) refuse('bad-request'); // (kh: a passcode link's holder proof's hash)
      if (this.clinkRow(b.cid)) refuse('conflict');
      if (!this.clinkRoomLive(b.room)) refuse('not-found', { why: 'booking' }); // (a room that is no booking here: so no cap is got round)
      if (this.one('SELECT COUNT(*) AS n FROM clinks').n >= teamCap()) refuse('links-full', { why: 'team' });
      if (this.one('SELECT COUNT(*) AS n FROM clinks WHERE room = ?', b.room).n >= limit('clinkPerBooking', CLINK.perBooking)) refuse('links-full', { why: 'booking' });
      if (this.usage().text + b.ct.length > limit('quotaText', quota.text)) refuse('quota-text');
      if (this.usage().files + heldOf(b.fsizes) > limit('quotaFiles', quota.files)) refuse('quota-files');
      this.sql.exec('INSERT INTO clinks (' + COLS + ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', b.cid, me.mid, t, t, b.exp, b.ph, b.pass ? 1 : 0, b.money ? 1 : 0, JSON.stringify(b.parts), b.room, JSON.stringify(b.fsizes), '{}', b.ct.length, 0, b.mk, b.ct, dayOf(t), 1, null, b.pass ? b.kh : null);
      this.addUsage(b.ct.length, heldOf(b.fsizes));
      return { link: shown(this.clinkRow(b.cid), me.mid, me.st), ...list() };
    }
    // put: the maker writes their link again (a new snapshot, the same address). A file whose size changed, and one past
    // the new count, goes from the bucket; the device sends the new ones.
    const r = this.clinkRow(b.cid); if (!r) refuse('not-found');
    if (r.mid !== me.mid) refuse('forbidden');
    if (b.ph !== undefined || b.pass !== undefined || b.kh !== undefined) refuse('bad-request'); // (a passcode is the link's own: another needs a new link)
    if (b.room !== (r.room || '')) refuse('bad-request');
    const day = dayOf(t), n = r.day === day ? r.n : 0;
    if (n >= limit('clinkPutsDay', CLINK.putsDay)) refuse('busy-day', { why: 'clink', retry: untilTomorrow(t) });
    if (this.usage().text + b.ct.length - r.size > limit('quotaText', quota.text)) refuse('quota-text');
    const was = json(r.fsizes, []), have = json(r.fhave, {}), gone = [], held = heldOf(b.fsizes) - heldOf(was);
    if (held > 0 && this.usage().files + held > limit('quotaFiles', quota.files)) refuse('quota-files');
    for (const i of Object.keys(have)) if (!(Number(i) < b.fsizes.length) || b.fsizes[Number(i)] !== was[Number(i)]) { gone.push(Number(i)); }
    for (const i of gone) delete have[i];
    this.sql.exec('UPDATE clinks SET up = ?, exp = ?, money = ?, parts = ?, fsizes = ?, fhave = ?, size = ?, mk = ?, ct = ?, day = ?, n = ? WHERE cid = ?', t, b.exp, b.money ? 1 : 0, JSON.stringify(b.parts), JSON.stringify(b.fsizes), JSON.stringify(have), b.ct.length, b.mk, b.ct, day, n + 1, r.cid);
    this.addUsage(b.ct.length - r.size, held);
    if (gone.length) { const env = this.env, tid = this.tid; this.state.waitUntil(Promise.all(gone.map(i => env.ORG_FILES.delete(clinkKey(tid, r.cid, i)).catch(() => {})))); }
    return { link: shown(this.clinkRow(r.cid), me.mid, me.st), ...list() };
  },
  // PUT /t/:t/clinks/:cid/:i (the Worker asks first, with the length, then streams the body to the bucket, then tells).
  op_clinkFileOk(b, x, p) {
    const me = this.count(this.device(x)), r = this.clinkRow(p.cid);
    if (!r) refuse('not-found');
    if (r.mid !== me.mid) refuse('forbidden');
    const may = this.mayWrite(me.mid); if (may !== true) refuse(may === 'over-seats' ? 'read-only' : may);
    const sizes = json(r.fsizes, []);
    if (!isInt(p.i) || p.i < 0 || p.i >= sizes.length || p.len !== sizes[p.i]) refuse('bad-request');
    return { ok: true };   // (its size was held against the quota when the link named it)
  },
  op_clinkFileDone(b, x, p) {
    const me = this.device(x), r = this.clinkRow(p.cid);
    if (!r || r.mid !== me.mid) return { kept: false };   // (revoked or gone while the body was on its way: the Worker deletes it)
    const sizes = json(r.fsizes, []), have = json(r.fhave, {});
    if (!isInt(p.i) || p.len !== sizes[p.i]) return { kept: false };
    have[p.i] = p.len;
    this.sql.exec('UPDATE clinks SET fhave = ? WHERE cid = ?', JSON.stringify(have), r.cid);
    return { kept: true };
  },
  // From the Worker, for the public address: { cid, ph, kh, file } → the snapshot (and `views` counted), or for `file`,
  // its index's size. A link with a passcode asks first for its holder's proof (`kh`, made from the key alone): without
  // it, `not-found` as for no link, and nothing counted, so someone with only the address (seen in a log) can neither
  // tell a passcode link from none nor use up its tries. A wrong proof from a holder counts against the link's tries;
  // then the same `not-found`; past them, `busy` (said only to a holder, who knows the link is there).
  op_clientGet(b) {
    if (!this.exists() || !ID.test(String(b.cid)) || !PH.test(String(b.ph))) refuse('not-found');
    const st = this.log(); if (!st || st.ended) refuse('not-found');
    this.clinkTable();
    const r = this.clinkRow(b.cid); if (!r) refuse('not-found');
    const t = now();
    if (!servable(this, st, r, t)) { this.clinkDrop([r]); refuse('not-found'); }
    if (r.pass && !(PH.test(String(b.kh)) && same(b.kh, r.kh))) refuse('not-found', { miss: true });
    const tries = json(r.tries, null) || {}, hour = Math.floor(t / HOUR), day = dayOf(t);
    if (tries.d !== day) { tries.d = day; tries.dn = 0; }
    if (tries.h !== hour) { tries.h = hour; tries.hn = 0; }
    if (r.pass && (tries.dn >= limit('clinkTriesDay', CLINK.triesDay) || tries.hn >= limit('clinkTriesHour', CLINK.triesHour))) refuse('busy', { retry: tries.dn >= limit('clinkTriesDay', CLINK.triesDay) ? untilTomorrow(t) : HOUR - (t % HOUR) });
    if (!same(b.ph, r.ph)) {
      if (r.pass) { tries.dn++; tries.hn++; this.sql.exec('UPDATE clinks SET tries = ? WHERE cid = ?', JSON.stringify(tries), r.cid); }
      refuse('not-found', { miss: true });
    }
    if (b.file !== undefined) {
      const sizes = json(r.fsizes, []), have = json(r.fhave, {});
      if (!isInt(b.file) || b.file < 0 || b.file >= sizes.length || have[b.file] !== sizes[b.file]) refuse('not-found');
      return { size: sizes[b.file] };
    }
    this.sql.exec('UPDATE clinks SET views = views + 1 WHERE cid = ?', r.cid);
    return { ct: r.ct, exp: r.exp, up: r.up };
  },
};
// Every link, when the team is deleted (their files go with the team's whole prefix).
export function clinkForget(t) {
  t.clinkTable();
  t.sql.exec('DELETE FROM clinks');
}
// A member leaves, is removed or their guest time ends (team.mjs, with the log's state before they went, `st`): their
// links stay, frozen, but only those they could still keep then (so a guest's none) (a Bookings or Money taken away before anything read
// or listed them goes now, as it would have on that read; a guest holds none). A file a kept link names but that was not
// sent before they went can never come now (only the maker sends one): its size is given back to the team's storage and
// it is named with none, so the client page says it could not be opened (review).
export function clinkDepart(t, mid, st) {
  t.clinkTable();
  const m = st && st.members ? st.members[mid] : null, rows = t.all('SELECT ' + COLS + ' FROM clinks WHERE mid = ?', String(mid));
  const keeps = r => !!m && m.state === 'member' && (m.role === 'admin' || m.role === 'member') && holds(m, !!r.money);
  t.clinkDrop(rows.filter(r => !keeps(r)));
  let back = 0;
  for (const r of rows.filter(keeps)) {
    const sizes = json(r.fsizes, []), have = json(r.fhave, {}), left = sizes.map((n, i) => (have[i] === n ? n : 0)), less = heldOf(sizes) - heldOf(left);
    if (less > 0) { t.sql.exec('UPDATE clinks SET fsizes = ? WHERE cid = ?', JSON.stringify(left), r.cid); back += less; }
  }
  if (back) t.addUsage(0, -back);
}

/* ------------------------------------------------ the Worker's side ------------------------------------------------ */
// PUT /org/t/:t/clinks/:cid/:i: the length is checked before a byte is read; the body goes to the bucket as a stream.
export async function putClinkFile(request, env, auth, { t, cid, i }) {
  const len = Number(request.headers.get('Content-Length'));
  if (!isInt(len) || len < 1) return no('bad-request');
  if (len > limit('clinkFileBytes', CLINK.fileBytes) + 64) return no('too-large');
  const p = { cid, i: Number(i), len };
  const r = await inTeam(env, t, 'clinkFileOk', { x: auth, p });
  if (r.status !== 200) return reply(r.body, r.status);
  await env.ORG_FILES.put(clinkKey(t, cid, p.i), request.body);
  const kept = await inTeam(env, t, 'clinkFileDone', { x: auth, p });
  if (kept.status !== 200 || kept.body.kept !== true) { await env.ORG_FILES.delete(clinkKey(t, cid, p.i)).catch(() => {}); return no('not-found'); }
  return reply({ ok: true });
}
// GET /org/c/:t/:cid and /org/c/:t/:cid/:i, for the client page. Counted in this copy of the Worker's memory (as feeds
// are): each link's reads by the hour and the day, and each requester's misses, so guessing costs the guesser.
const reads = new Map(), misses = new Map();
const bounded = (map, max = 20000) => { if (map.size > max) map.clear(); return map; };
const HEADERS = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };
export async function clientGet(request, env, params, who) {
  const t = now(), hour = Math.floor(t / HOUR), day = dayOf(t);
  let m = bounded(misses).get(who); if (!m || m.hour !== hour) { m = { hour, n: 0 }; misses.set(who, m); }
  if (m.n >= limit('clinkMissesHour', CLINK.missesHour)) refuse('busy', { retry: HOUR - (t % HOUR) });
  const proof = String(request.headers.get('X-Vdex-Proof') || ''), holder = String(request.headers.get('X-Vdex-Holder') || '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(proof)) { m.n++; return no('not-found'); }
  const key = params.t + '|' + params.cid;
  let r = bounded(reads).get(key); if (!r || r.day !== day) { r = { day, n: 0, hour, h: 0 }; reads.set(key, r); }
  if (r.hour !== hour) { r.hour = hour; r.h = 0; }
  if (r.n >= limit('clinkGetsDay', CLINK.getsDay)) refuse('busy', { retry: untilTomorrow(t) });
  if (r.h >= limit('clinkGetsHour', CLINK.getsHour)) refuse('busy', { retry: HOUR - (t % HOUR) });
  const file = params.i === undefined ? undefined : Number(params.i);
  const got = await inTeam(env, params.t, 'clientGet', { x: { tid: params.t }, b: { cid: params.cid, ph: await proofHash(proof), ...(PH.test(holder) ? { kh: await proofHash(holder) } : {}), ...(file === undefined ? {} : { file }) } });
  if (got.status === 429) return reply(got.body, 429, HEADERS);
  if (got.status !== 200 || !got.body) { m.n++; return reply({ error: 'not-found' }, 404, HEADERS); }
  r.n++; r.h++;
  if (file === undefined) return reply({ ct: got.body.ct, exp: got.body.exp, up: got.body.up }, 200, HEADERS);
  const o = await env.ORG_FILES.get(clinkKey(params.t, params.cid, file));
  if (!o) return reply({ error: 'not-found' }, 404, HEADERS);
  return new Response(request.method === 'HEAD' ? null : o.body, { headers: { ...HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': String(o.size), 'Content-Disposition': 'attachment' } });
}
