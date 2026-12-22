// Vdex for Organisations, the server: the admin activity log (B2, idea 9). Who did what and when, for the team's admins:
// each entry is sealed on the device that did the thing, to the team's activity key, whose private half only admin
// devices hold (js/org/act.js, js/org/activity.js). The server opens nothing. It keeps, for each entry, its sealed bytes,
// the time it came, its size and, for a push, which of the push's records were taken (`ok`: the server's own answers,
// so an entry never claims an edit that was refused); for the key, each admin device's sealed copy (a box per device and
// sender). Beside them, the server's own events that involve no content: payments, seats and extra storage, as the
// team's billing record already holds them. Membership changes are not kept here: every device reads them from the
// signed log.
//
// An entry comes with the request that did the thing (`act` in the body of push, msg, archive and keep), never on a
// request of its own, so the log costs no request. A malformed or missing `act` is left out quietly: the action stands.
// What a push took is noted all the same, with or without an entry (`by`, the device that sent it, and `its`, each
// record's scrambled id and version): the admin's device checks an entry's claims against it, and names, from the signed
// versions it holds, what a device that wrote no entry (an older Vdex) created, edited or deleted.
// Bounded three ways: LIMITS.activityRows and activityBytes (the oldest go first) and the team's keeping setting
// (`act`, days: keeping.mjs), applied by the team's alarm (actTick()). These are methods of the Team object (team.mjs
// adds them to its prototype), kept here so the team's own file changes little.
import { LIMITS, ACT, padSizes } from '../../js/org/proto.js';
import { b64u, verify as verifySig, boxN, sha256 } from '../../js/org/keys.js';
import { DAY, limit, now, refuse } from './secrets.mjs';

const MIN = 60e3;
const TABLES = ['CREATE TABLE IF NOT EXISTS act (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, size INTEGER, ok TEXT, ct BLOB, ev TEXT, by TEXT, its TEXT)',
  'CREATE TABLE IF NOT EXISTS actkeys (did TEXT, by TEXT, n INTEGER, kc TEXT, ct TEXT, sig TEXT, at INTEGER, PRIMARY KEY (did, by))'];
const B22 = /^[A-Za-z0-9_-]{22}$/, DID = /^d_[A-Za-z0-9_-]{22}$/, SIG = /^[A-Za-z0-9_-]{86}$/;
const isInt = v => Number.isSafeInteger(v);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const bytesOf = text => { try { return b64u.dec(text); } catch { return null; } };
const dayMs = () => limit('keepDayMs', DAY);
// The devices of the team's admins, as the log has it now: the only devices that hold the key or read the entries.
export const adminDevices = st => Object.keys(st.members).filter(mid => st.members[mid].role === 'admin' && st.members[mid].state === 'member').flatMap(mid => Object.keys(st.members[mid].devices));

export const actOps = {
  actReady() { if (!this.actMade) { for (const q of TABLES) this.sql.exec(q); this.actMade = true; } },
  actUse() { return this.actU || (this.actU = this.kv('actuse') || { n: 0, bytes: 0 }); },
  actAdd(n, bytes) { const u = this.actUse(); u.n = Math.max(0, u.n + n); u.bytes = Math.max(0, u.bytes + bytes); this.put('actuse', u); },
  // Over either cap, the oldest entries go (a hundred at a time, so one insert never scans the table).
  actTrim() {
    const rows = limit('activityRows'), bytes = limit('activityBytes');
    for (let i = 0; i < 100; i++) {
      const u = this.actUse(); if (u.n <= rows && u.bytes <= bytes) return;
      const old = this.all('SELECT seq, size FROM act ORDER BY seq LIMIT 100');
      if (!old.length) { this.put('actuse', (this.actU = { n: 0, bytes: 0 })); return; }
      let k = 0, n = u.n, b = u.bytes; while (k < old.length && (n > rows || b > bytes)) { n--; b -= old[k].size; k++; }
      this.sql.exec('DELETE FROM act WHERE seq <= ?', old[k - 1].seq);
      this.actAdd(-k, -old.slice(0, k).reduce((s, r) => s + r.size, 0));
    }
  },
  // A device's entry, with the request that did the thing, from the device `by`. `results` and `items`: a push's answers
  // and its items: kept only if one was taken, with which ones were and what they were, entry or none. → whether kept.
  actTake(text, results = null, by = null, items = null) {
    const ct = typeof text === 'string' && text && text.length <= Math.ceil(LIMITS.activitySealed * 4 / 3) + 4 ? bytesOf(text) : null;
    const good = !!ct && !!boxN(ct, ACT.magic) && padSizes(LIMITS.activitySealed).includes(ct.length);
    let ok = null, its = null;
    if (results) { if (!results.some(r => r && r.ok)) return false; ok = results.map(r => (r && r.ok ? '1' : '0')).join(''); its = (items || []).map(it => (isObj(it) && B22.test(String(it.k)) && isInt(it.ver) ? it.k + '.' + it.ver : '')).join(','); }
    if (!good && !its) return false;
    const size = (good ? ct.length : 0) + (its ? its.length : 0) + (by ? by.length : 0);
    this.actReady();
    this.sql.exec('INSERT INTO act (at, size, ok, ct, ev, by, its) VALUES (?, ?, ?, ?, NULL, ?, ?)', now(), size, ok, good ? ct : null, by, its);
    this.actAdd(1, size); this.actTrim();
    return good;
  },
  // The server's own event (billing.mjs change(); domains.mjs: a domain proven, lapsing or taken over; sso.mjs; scimtell.mjs):
  // no content, only what the team's billing record, its list of domains, its sign-in or its staff list holds.
  actNote(ev) {
    if (!this.exists() || !this.log()) return;
    const text = JSON.stringify(ev); this.actReady();
    this.sql.exec('INSERT INTO act (at, size, ok, ct, ev) VALUES (?, ?, NULL, NULL, ?)', now(), text.length, text);
    this.actAdd(1, text.length); this.actTrim();
  },
  // What changed in the team's billing, as the admin sees it (`a` before, `b` after): its state, its seats, its extra
  // storage, a payment (the paid period moved on) and a cancellation at the period's end.
  actBill(a, b) {
    if (!a || !b) return;
    const ev = { k: 'bill' }, base = v => (v.base ? !!v.base.cancelAtEnd : false);
    if (a.state !== b.state) ev.state = [a.state, b.state];
    if (a.seats !== b.seats) ev.seats = [a.seats, b.seats];
    if ((a.storage || 0) !== (b.storage || 0)) ev.storage = [a.storage || 0, b.storage || 0];
    if (b.paidUntil && b.paidUntil !== a.paidUntil) ev.paid = b.paidUntil;
    if (base(a) !== base(b)) ev.cancel = base(b);
    if (!!a.ent !== !!b.ent) ev.ent = !!b.ent; // Enterprise started or ended (B6)
    if (Object.keys(ev).length > 1) this.actNote(ev);
  },
  // Boxes of the key for a device that is no longer an admin's, or from one, go (a device keeps its own copy of what it
  // was given: js/org/activity.js boxes its whole ring to itself).
  actPrune(st) {
    const admins = new Set(adminDevices(st));
    for (const r of this.all('SELECT did, by FROM actkeys')) if (!admins.has(r.did) || !admins.has(r.by)) this.sql.exec('DELETE FROM actkeys WHERE did = ? AND by = ?', r.did, r.by);
  },
  // GET /t/:t/activity?before=<seq>&limit=<n>, an admin's device: the newest entries before `before`, the boxes of the key
  // for this device, which devices hold one from whom, and how long entries are kept. POST { keys: [{ to, n, kc, ct, sig }] }:
  // this device's boxes of the key for admin devices, each signed over { t, to, by, n, kc, h } with the purpose `actkey`.
  async op_activity(b, x, p) {
    const me = this.count(this.admin(x), 'read'); this.actReady();
    if (b.keys !== undefined) return this.actKeys(me, b.keys);
    const before = /^\d{1,15}$/.test(String(p.before || '')) ? Number(p.before) : Number.MAX_SAFE_INTEGER;
    const n = /^\d{1,4}$/.test(String(p.limit === undefined ? '' : p.limit)) ? Math.min(LIMITS.activityPage, Number(p.limit)) : LIMITS.activityPage;
    // (An admin is not told here what the staff list says of them: scimtell.mjs. Everyone else sees it.)
    const rows = n ? this.all('SELECT seq, at, ok, ct, ev, by, its FROM act WHERE seq < ? AND (ev IS NULL OR json_extract(ev, \'$.k\') IS NOT \'scim\' OR json_extract(ev, \'$.mid\') IS NOT ?) ORDER BY seq DESC LIMIT ?', before, me.mid, n + 1) : [];
    this.actPrune(me.st);
    const boxes = this.all('SELECT did, by, n, kc, ct, sig FROM actkeys');
    return {
      entries: rows.slice(0, n).map(r => ({ seq: r.seq, at: r.at, ...(r.ct ? { ct: b64u.enc(new Uint8Array(r.ct)) } : {}), ...(r.ok ? { ok: r.ok } : {}), ...(r.ev ? { ev: JSON.parse(r.ev) } : {}), ...(r.by ? { by: r.by } : {}), ...(r.its ? { its: r.its } : {}) })),
      more: rows.length > n,
      mine: boxes.filter(r => r.did === me.did).map(r => ({ by: r.by, n: r.n, kc: r.kc, ct: r.ct, sig: r.sig })),
      held: boxes.map(r => ({ did: r.did, by: r.by, n: r.n, kc: r.kc })),
      keep: this.keeping().act,
    };
  },
  async actKeys(me, keys) {
    if (!Array.isArray(keys) || !keys.length || keys.length > ACT.boxes) refuse('bad-request');
    const admins = new Set(adminDevices(me.st)), t = now(), ok = [];
    for (const k of keys) {
      if (!isObj(k) || !DID.test(k.to) || !isInt(k.n) || k.n < 1 || !B22.test(String(k.kc)) || typeof k.ct !== 'string' || k.ct.length > 64 * 1024 || !SIG.test(String(k.sig))) refuse('bad-request');
      if (!admins.has(k.to)) refuse('forbidden');
      const ct = bytesOf(k.ct); if (!ct || boxN(ct, ACT.box) !== k.n) refuse('bad-request');
      if (!(await verifySig(me.sign, 'actkey', { t: this.tid, to: k.to, by: me.did, n: k.n, kc: k.kc, h: b64u.enc(await sha256(ct)) }, k.sig))) refuse('forbidden');
      ok.push(k);
    }
    this.actPrune(me.st);
    const have = new Set(this.all('SELECT did, by FROM actkeys').map(r => r.did + '|' + r.by)), add = ok.filter(k => !have.has(k.to + '|' + me.did)).length;
    if (have.size + add > ACT.boxes) refuse('busy');
    for (const k of ok) this.sql.exec('INSERT OR REPLACE INTO actkeys VALUES (?, ?, ?, ?, ?, ?, ?)', k.to, me.did, k.n, k.kc, k.ct, k.sig, t);
    return { ok: true };
  },
  // The alarm's part (team.mjs tick()): entries older than the team keeps them go, a run at a time. → when it wants the
  // alarm again (a day on; a minute on while more wait), or null when there is nothing to keep.
  actTick(t) {
    const u = this.actUse(); if (!u.n) return null;
    this.actReady();
    const d = dayMs(), cut = t - this.keeping().act * d, max = limit('keepPerRun', 500);
    const old = this.all('SELECT seq, size FROM act WHERE at < ? ORDER BY seq LIMIT ?', cut, max + 1);
    if (old.length) {
      const gone = old.slice(0, max);
      this.sql.exec('DELETE FROM act WHERE seq <= ? AND at < ?', gone[gone.length - 1].seq, cut);
      this.actAdd(-gone.length, -gone.reduce((s, r) => s + r.size, 0));
    }
    if (old.length > max) return t + Math.min(MIN, d);
    const first = this.one('SELECT MIN(at) AS a FROM act');
    return first && first.a ? Math.max(t + Math.min(MIN, d), first.a + this.keeping().act * d + 1) : null;
  },
  // The team is deleted: its entries and boxes with the rest of its content.
  actForget() { this.actReady(); this.sql.exec('DELETE FROM act'); this.sql.exec('DELETE FROM actkeys'); this.put('actuse', null); this.actU = null; },
};
