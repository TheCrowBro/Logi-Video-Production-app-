// Vdex for Organisations, the server: the staff list a company's provider (Okta, Entra) keeps for a team (B6, Part C).
// scim-proto.mjs is the protocol; this is what stands behind it: the provider's road in (scimRoute, for the Worker), the
// rows and what follows from a change of one, and the admins' side of it (GET and POST /t/:t/people).
//
// The provider's word lets nobody in: a new person waits until an admin invites them. It does lock people out: a member
// switched off or deleted at the provider is `held` in the same step as the write, when they are a plain member (or
// invited as one) and their address is at a domain the team has proven. An admin, a freelancer, a guest or anyone at
// another domain is never held: they are `told`, and the admins are asked to look.
//
// Table scim_users, a row a person: `uk`, `xh`: their userName and externalId, scrambled; `ah`: their address's hash;
// `uh`: their userName's, when that is an address (a company sign-in may go by it, so someone may be invited at either);
// `mid`: the member they are, once known (tied); `dom`: the proven domain of the address they were tied by; `active`: as
// the provider last said; `quiet` 1: dealt with, let back in, or taken out of the team; 2: left out by an admin; `rev`: +1
// a write; `sealed`: the whole person.
// Team kv:
//   scim       the token's record (scim-proto.mjs; never the token), and with it: did, was, revokeNow, sig (the admin device's
//              signed word for it), used (it has been used at all), oldAt (when the one before it was last used)
//   scimOff    why there is no token: { why: 'hand' | 'maker', mid, at }      scimAt    the newest signed time taken for a token
//   scimSet    { provider }      scimMiss  { n, last }: calls refused while the team is not on Enterprise
//   held       { [mid]: { id, at } }: locked out. It ends by an admin's signed word that names the id (`lift`), or as the
//              log takes the person out; never by anything the provider says
//   told       { [mid]: { at, dom, seen? } }: switched off at the provider, and not locked out. seen: an admin, dealt with
//              for now: shown no more, and locked out still as they stop being one
//
// The token is made on an admin's device, which sends its hash alone, signed (SIGN.policy over { t, scim: { do, … }, at }).
//
// How the admins hear of what it did: scimtell.mjs. These are methods of the Team object. What the team's own files ask of them: isHeld(mid) at every door (policy.mjs
// heldGate()); scimLeft(mid, ah, op, st) in the transaction that takes someone out; scimStaff(mid, tx, after) for whoever
// becomes a plain member; scimInvited(mid, ah, st) as someone is invited; SCIM_TABLES with the team's indexes; scimForget()
// as the team ends.
import { SCIM, LIMITS, TIMES } from '../../js/org/proto.js';
import { b64u, utf8, verify as verifySig } from '../../js/org/keys.js';
import { cleanDomain } from '../../js/org/domain-name.js';
import { now, limit, ready, refuse, Refusal, randomId, ahOf, subOf, sealText, openText, team as inTeam } from './secrets.mjs';
import { readText, logRefusal } from './router.mjs';
import { teamOfRid } from './rid.mjs';
import { SITE } from './mail.mjs';
import { scim, ScimError, refusalOf, toResponse, readBearer, tokenCheck, tokenUsed, tokenRotate, tokenRevoke, tokenShown, addressOf, userKey } from './scim-proto.mjs';
import { hooks } from './index.mjs';

const MIN = 60e3, DAYS30 = 30 * 86400e3;
const isInt = v => Number.isSafeInteger(v), isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const SIG = /^[A-Za-z0-9_-]{86}$/, HASH = /^[A-Za-z0-9_-]{43}$/, MID = /^m_[A-Za-z0-9_-]{16}$/, HOLD = /^[A-Za-z0-9_-]{12}$/, UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const scimBase = rid => SITE + '/org/scim/v2/' + rid;
// A provider's own words for a person, scrambled as a company sign-in's are (secrets.mjs subOf; `scim` is no issuer).
const scimOf = (env, kind, text) => subOf(env, 'scim', kind, text);

/* ------------------------------------------------ the provider's road ------------------------------------------------ */
// A token is taken as `Bearer vsc1.…`, alone, or with the word twice: whether a provider's box adds the word is not the
// same everywhere, and the token says the same either way.
const bearerOf = header => readBearer('Bearer ' + String(header || '').trim().replace(/^(?:Bearer +)+/i, ''));
// Counted in the Worker's memory, as router.mjs's are. Wrong tries, by requester and minute. Okta's customers share their
// internet addresses, and so do Entra's, so one company's wrong tries never hold up another's: a whole token at the
// address it names is counted with that team's number (where there is such a team), and only the rest (no token, one that
// is cut, another address's) by requester alone. Numbers that no team has are looked up, so they have a bound of their
// own, far above what a mistake makes. And for each routing number the hashes last found good (two: while a token is
// changed over both are in use), so a request with one of those is never held up at all.
const LOST = 600; // numbers no team has, a requester and minute
const tries = new Map(), good = new Map();
const triesOf = who => { const m = Math.floor(now() / MIN), r = tries.get(who); return r && r.m === m ? r.n : 0; };
const countTry = who => { if (tries.size > 20000) tries.clear(); tries.set(who, { m: Math.floor(now() / MIN), n: triesOf(who) + 1 }); };
const isGood = b => (good.get(b.rid) || []).includes(b.hash);
function noteGood(b, yes) {
  const rest = (good.get(b.rid) || []).filter(h => h !== b.hash); if (good.size > 5000) good.clear();
  if (yes) good.set(b.rid, [b.hash, ...rest].slice(0, 2)); else if (rest.length) good.set(b.rid, rest); else good.delete(b.rid);
}
// /org/scim/v2/:rid… → a Response in SCIM's form, whatever happens. While organisations are off index.mjs never asks this.
// Everything that does not open the team is one same 401: no token, a wrong one, another team's, no such number, an ended team.
export async function scimRoute(request, env, { params, url, who, mode }) {
  const say = (code, extra) => { logRefusal('scim', code, '', who); return toResponse(refusalOf(code, extra)); };
  try {
    if (mode === 'closed') return say('closed', { retry: 10 * MIN });
    if (!(await ready(env))) return say('not-ready');
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return say('method');
    const b = await bearerOf(request.headers.get('Authorization')), whole = !!b && b.rid === params.rid, bad = by => { countTry(by); return say('unauthorised'); };
    const by = whole ? who + '|' + b.rid : who, lost = who + '|';
    if (!(whole && isGood(b)) && (triesOf(by) >= limit('scimBadMin', SCIM.badMin) || (whole && triesOf(lost) >= limit('scimLostMin', LOST)))) return say('busy', { retry: MIN - (now() % MIN) });
    if (!whole) return bad(by);
    const body = await readText(request, SCIM.bodyBytes);
    const tid = await teamOfRid(env, b.rid); if (!tid) return bad(lost);
    const r = await inTeam(env, tid, 'scim', { x: { tid }, b: { rid: b.rid, hash: b.hash, method: request.method, path: params.rest || '', search: url.search, type: request.headers.get('Content-Type') || '', body } });
    if (r.status !== 200) {
      const code = r.body.error;
      if (code === 'unauthorised') { noteGood(b, false); return bad(by); }
      return say(code, { retry: r.body.retry });
    }
    noteGood(b, true);
    if (r.body.code) logRefusal('scim', r.body.code, '', who);
    return toResponse(r.body.answer);
  } catch (e) {
    if (e instanceof Refusal) return say(e.code, e.extra);
    console.error('org scim server ' + String((e && e.stack) || '').split('\n').slice(1, 2).join('').trim()); // where, never what
    return toResponse(refusalOf('server'));
  }
}

/* --------------------------------------------------- the team's part --------------------------------------------------- */
export const SCIM_TABLES = [
  'CREATE TABLE IF NOT EXISTS scim_users (id TEXT PRIMARY KEY, uk TEXT UNIQUE, xh TEXT, ah TEXT, uh TEXT, mid TEXT, dom TEXT, active INTEGER, quiet INTEGER, rev INTEGER, at INTEGER, upd INTEGER, sealed TEXT)',
  'CREATE INDEX IF NOT EXISTS scim_at ON scim_users (at, id)', 'CREATE INDEX IF NOT EXISTS scim_xh ON scim_users (xh)',
  'CREATE INDEX IF NOT EXISTS scim_ah ON scim_users (ah)', 'CREATE INDEX IF NOT EXISTS scim_uh ON scim_users (uh)', 'CREATE INDEX IF NOT EXISTS scim_mid ON scim_users (mid)',
];
const KV = ['scim', 'scimOff', 'scimAt', 'scimSet', 'scimMiss', 'scimSaid', 'held', 'told'];
const AT = "mid = ? OR (ah = ? AND ah != '') OR (uh = ? AND uh != '')"; // rows of a member, by their id and (twice) their address's hash
const SEALED_MAX = 4096; // a person, as JSON
const alive = m => !!m && m.state !== 'gone';
const signsAs = u => addressOf({ userName: u.userName, emails: [] }); // the userName, when it is an address, or ''
// The token's record once this member may not have made one (scim-proto.mjs), and what goes with the older token.
function revoked(rec, mid) { const r = tokenRevoke(rec, mid); if (r && r !== rec && !r.prev) delete r.oldAt; return r; }
// A name that is too long is cut between characters, never inside one.
const nameOf = u => [...(u.name.formatted || [u.name.givenName, u.name.familyName].filter(Boolean).join(' ') || '').trim()].slice(0, LIMITS.nameChars).join('');

export const scimOps = {
  /* ---- the provider ---- */
  // Inside the Worker only (scimRoute; no route names it). → { answer, code? }: SCIM's answer, whatever it is; a refusal
  // of this server's own only for `unauthorised` and faults. Nothing here counts against the team's day, and it goes on
  // while the team is read-only: someone who has left must still be locked out.
  async op_scim(b) {
    const t = now(); let st;
    try { st = this.alive(); } catch (e) { if (e instanceof Refusal && e.code !== 'not-ready') refuse('unauthorised'); throw e; }
    // (no await from here until the record is written: scim-proto.mjs tokenCheck)
    const cred = { rid: b.rid, hash: b.hash }, rec = this.kv('scim'), which = tokenCheck(rec, cred, this.kv('rid'), t);
    if (!which || st.ended || this.kv('going') || this.down()) refuse('unauthorised');
    if (this.ending()) return { code: 'busy', answer: refusalOf('busy', { retry: MIN }) }; // (it may yet stay: a 401 would have the provider give up on it)
    const used = tokenUsed(rec, t), more = { ...(which === 'now' && !rec.used ? { used: true } : {}), ...(which === 'prev' && !(rec.oldAt && t - rec.oldAt < MIN) ? { oldAt: t } : {}) };
    if (used !== rec || Object.keys(more).length) { this.put('scim', { ...used, ...more }); if (more.used) this.scimSay(); }
    const m = Math.floor(t / MIN), r = this.scimRate && this.scimRate.m === m ? this.scimRate : (this.scimRate = { m, n: 0 });
    // Past the minute's requests, changes have some room of their own: one of them may be a removal.
    const max = limit('scimPerMin', SCIM.perMin) + (['PATCH', 'PUT', 'DELETE'].includes(b.method) ? limit('scimLeaveMin', SCIM.leaveMin) : 0);
    if (r.n >= max) return { code: 'busy', answer: refusalOf('busy', { retry: MIN - (t % MIN) }) };
    r.n++;
    if (!hooks.isEnterprise(this.face())) { const miss = this.kv('scimMiss'); this.put('scimMiss', { n: ((miss && miss.n) || 0) + 1, last: t }); return { code: 'enterprise', answer: refusalOf('enterprise') }; }
    return { answer: await scim({ method: b.method, path: b.path, search: b.search, type: b.type, body: b.body, base: scimBase(b.rid) }, this.scimStore(cred)) };
  },
  // The store scim-proto.mjs asks. Scrambling and sealing come first; then, in the team's queue (a batch of log entries is
  // tested and written in it, waiting on other objects between, and a lock-out must not fall into that gap), one
  // transaction in which nothing waits: the token is good still, the row is the one that was read, the write, and what
  // follows from it.
  scimStore(cred) {
    const read = async r => { const text = r && (await openText(this.env, r.sealed)); if (r && !text) throw new Error('unreadable'); return r ? { id: r.id, u: JSON.parse(text), rev: r.rev, at: r.at, upd: r.upd } : null; };
    const made = async (u, f) => {
      const text = JSON.stringify(u); if (utf8(text).length > SEALED_MAX) throw new ScimError(413, '', 'That person has more details than Vdex can keep.');
      return { uk: await scimOf(this.env, 'u', f.key), xh: u.externalId ? await scimOf(this.env, 'x', u.externalId) : '', ah: f.address ? await ahOf(this.env, f.address) : '', uh: signsAs(u) ? await ahOf(this.env, signsAs(u)) : '', sealed: await sealText(this.env, text), active: u.active ? 1 : 0 };
    };
    const step = fn => this.serial(() => {
      const after = [], t = now(); let out;
      try {
        this.state.storage.transactionSync(() => {
          const st = this.log();
          if (!st || st.ended || this.kv('going') || !tokenCheck(this.kv('scim'), cred, this.kv('rid'), t)) refuse('unauthorised');
          out = fn(t, after);
        });
      } catch (e) { this.heldNow = undefined; this.actU = null; throw e; } // (what is kept in memory of what was not written)
      for (const f of after) f();
      return out;
    });
    const byId = id => this.one('SELECT * FROM scim_users WHERE id = ?', id), taken = (uk, id = '') => !!this.one('SELECT id FROM scim_users WHERE uk = ? AND id != ?', uk, id);
    return {
      get: async id => read(byId(id)),
      find: async ({ key, ext, skip, take }) => {
        const by = [], args = [];
        if (key !== undefined) { by.push('uk = ?'); args.push(await scimOf(this.env, 'u', key)); }
        if (ext !== undefined) { by.push('xh = ?'); args.push(await scimOf(this.env, 'x', ext)); }
        const where = by.length ? ' WHERE ' + by.join(' AND ') : '';
        const total = this.one('SELECT COUNT(*) AS n FROM scim_users' + where, ...args).n, rows = this.all('SELECT * FROM scim_users' + where + ' ORDER BY at, id LIMIT ? OFFSET ?', ...args, take, skip);
        return { total, rows: await Promise.all(rows.map(read)) };
      },
      create: async (u, f) => {
        const n = await made(u, f), id = crypto.randomUUID();
        return step((t, after) => {
          if (taken(n.uk)) return { no: 'exists' };
          if (this.one('SELECT COUNT(*) AS n FROM scim_users').n >= limit('scimUsers', SCIM.users)) return { no: 'full' };
          const row = { id, ...n, mid: null, dom: '', quiet: 0, rev: 1, at: t, upd: t };
          this.scimAct(row, [[n.ah, f.address], [n.uh, signsAs(u)]], f, t, after); this.scimKeep(row);
          return { id, u, rev: 1, at: t, upd: t };
        });
      },
      save: async (was, u, f) => {
        const n = await made(u, f);
        return step((t, after) => {
          const old = byId(was.id); if (!old) return { no: 'gone' };
          if (old.rev !== was.rev) return { no: 'changed' };
          if (taken(n.uk, old.id)) return { no: 'exists' };
          const row = { ...old, ...n, rev: old.rev + 1, upd: t };
          this.scimAct(row, [[old.ah, f.was], [old.uh, signsAs(was.u)]], f, t, after); this.scimKeep(row);
          return { id: row.id, u, rev: row.rev, at: row.at, upd: t };
        });
      },
      remove: (was, f) => step((t, after) => {
        const row = byId(was.id); if (!row) return false;
        if (row.rev !== was.rev) return { no: 'changed' };
        this.scimAct(row, [[row.ah, f.was], [row.uh, signsAs(was.u)]], f, t, after); this.sql.exec('DELETE FROM scim_users WHERE id = ?', row.id); after.push(() => this.scimDone());
        return true;
      }),
    };
  },
  scimKeep(r) { this.sql.exec('INSERT OR REPLACE INTO scim_users (id, uk, xh, ah, uh, mid, dom, active, quiet, rev, at, upd, sealed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', r.id, r.uk, r.xh, r.ah, r.uh, r.mid, r.dom, r.active, r.quiet, r.rev, r.at, r.upd, r.sealed); },
  // Whom a row is of, while they are in the team: the member it is tied to, then whoever is at its address and at its
  // userName. More than one while someone changes address: the old membership and the new one. `but`: someone going.
  scimPeople(r, st = this.log(), but = '') {
    const out = r.mid && own(st.members, r.mid) && alive(st.members[r.mid]) ? [r.mid] : [];
    for (const h of [r.ah, r.uh]) if (h) for (const m of Object.keys(st.members)) if (st.members[m].ah === h && alive(st.members[m]) && !out.includes(m)) out.push(m);
    return out.filter(m => m !== but);
  },
  // The rows that may be of a member: tied to them, or at their address. (AT: the same, for an UPDATE.)
  scimRows(mid, ah) { return this.all('SELECT id, ah, uh, mid, active, quiet FROM scim_users WHERE ' + AT, mid, ah || '', ah || ''); },
  // Switched off at the provider before they were invited here (or given this address): nobody could be locked out then,
  // so the admins are asked to look, as for anyone `told`. Not once dealt with, nor while another row has them on.
  scimLate(mid, st = this.log()) {
    const m = own(st.members, mid) && st.members[mid]; if (!alive(m) || this.isHeld(mid) || own(this.kv('told') || {}, mid)) return false;
    const rows = this.scimRows(mid, m.ah).filter(r => this.scimPeople(r, st).includes(mid)); return rows.some(r => !r.active && !r.quiet) && !rows.some(r => r.active);
  },
  // What follows from a change, in the row's own transaction. `row`: as it will be; `at`: [[hash, address]], the address
  // and the userName the row had until now (a new row: those it has). Whoever is at an address it changes to is never
  // acted on: one request can switch a person off and change their address. Everyone the row is of is: a hold on the old
  // membership alone would leave the new one in.
  scimAct(row, at, f, t, after) {
    const st = this.log(), who = this.scimPeople({ mid: row.mid, ah: at[0][0], uh: at[1][0] }, st), tied = row.mid, dom = row.dom;
    // The domain that counts is the one of the member's own address: this one while it is theirs, else as it was noted
    // when they were tied. So a row given another address since neither locks out nor saves anyone by it.
    const theirs = mid => at.find(([h]) => h && h === st.members[mid].ah), had = mid => { const a = theirs(mid); return a ? this.scimProven(a[1]) : mid === tied && dom ? this.scimProven('x@' + dom) : ''; };
    if (who.length) { row.mid = who[0]; row.dom = had(who[0]) || (theirs(who[0]) ? '' : dom || ''); }
    if (f.change === 'on' || f.change === 'off') row.quiet = 0;
    // Deleted there and made again, switched on, is switched on again: but not while another row still has them off.
    const anew = mid => f.change !== 'off' && row.rev === 1 && row.active && !this.scimRows(mid, st.members[mid].ah).some(r => r.id !== row.id && !r.active && this.scimPeople(r, st).includes(mid));
    for (const mid of who) {
      if (f.change === 'on' || anew(mid)) { if (this.isHeld(mid)) { this.scimNote('back', mid); this.scimLog('back', { mid }); } else this.scimUnnote(mid); this.scimTold(mid, null); after.push(() => this.scimDone()); }
      else if (f.change === 'off') {
        if (st.members[mid].role === 'member' && had(mid)) this.scimHold(mid, t, after);
        else { this.scimTold(mid, { at: t, dom: had(mid) }); this.scimUnnote(mid); this.scimNote('told', mid); this.scimLog('told', { mid }); this.scimOwed(); after.push(() => this.scimGone(mid)); }
      }
    }
    if (row.active && (row.rev === 1 || (f.change === 'on' && !who.length))) { this.scimAdded(); if (!who.length) this.scimNote('waiting'); }
    if (row.rev === 1 || f.change === 'on' || f.change === 'off' || f.moved) after.push(() => this.scimSay(...who));
  },
  // The proven domain an address is at, or ''. An international name counts in either spelling, its own letters or `xn--…`
  // (company sign-in, which could not let the first in, takes the second alone: policy.mjs mailDomain): it is the same company.
  scimProven(address) { const d = address ? cleanDomain(address.slice(address.lastIndexOf('@') + 1)) : ''; return d && this.provenDomains().some(p => p.domain === d) ? d : ''; },

  /* ---- locked out ---- */
  // Asked at every door, so kept in memory; each write of it makes it be read again.
  isHeld(mid) { if (this.heldNow === undefined) this.heldNow = (this.exists() && this.kv('held')) || {}; return own(this.heldNow, String(mid)); },
  scimPut(k, all) { this.put(k, Object.keys(all).length ? all : null); if (k === 'held') this.heldNow = undefined; },
  scimTold(mid, v) { const all = this.kv('told') || {}; if (!v && !own(all, mid)) return; if (v) all[mid] = v; else delete all[mid]; this.scimPut('told', all); },
  // In a transaction; the sockets are closed straight after it (`removed`: the word on which every Vdex asks at once, and
  // is then told). One already held stays as it is, with its id.
  scimHold(mid, t, after) {
    const all = this.kv('held') || {}; this.scimTold(mid, null);
    if (own(all, mid)) { if (this.scimUnnote(mid, 'back')) this.scimNote('held', mid); return; } // (put back there, and switched off again)
    all[mid] = { id: randomId(9), at: t }; this.scimPut('held', all);
    this.sql.exec('DELETE FROM joins WHERE mid = ?', mid); this.scimUnnote(mid); this.scimNote('held', mid); this.scimLog('held', { mid }); this.scimOwed();
    after.push(() => { this.bye(a => a.mid === mid, 'removed'); this.scimGone(mid); });
  },
  // The log takes someone out (`op`: remove, leave, uninvite, lapse), in its own transaction: nothing is left to finish.
  // An invitation that ran out leaves them waiting again; otherwise they wait only once the provider puts them back.
  // A row that is of someone else in the team too stays theirs: they are still to be found by it. `st`: the log's state after
  // that entry. (this.log() is the one before its batch, which may take out both of a person's memberships.)
  scimLeft(mid, ah, op, st = this.log()) {
    if (!this.scimUsed()) return;
    const all = this.kv('held') || {}; if (own(all, mid)) { delete all[mid]; this.scimPut('held', all); }
    this.scimTold(mid, null);
    for (const r of this.scimRows(mid, ah)) if (!this.scimPeople(r, st, mid).length) this.sql.exec('UPDATE scim_users SET mid = ?, quiet = ? WHERE id = ?', mid, op === 'lapse' ? r.quiet : 1, r.id);
    this.scimUnnote(mid); this.scimDone(st); this.scimMakerGone(mid); this.scimSay(mid);
  },
  // Whether the team has ever had anything to do with a staff list: most never do, and are asked nothing more.
  scimUsed() { return !!(this.kv('scimSet') || this.kv('scimAt')); },
  // Someone is invited, in that entry's own transaction (`st`: the state after it). If the provider has them switched off,
  // that is to be looked at anew, though it was dealt with when they last left: they show as `late`. Not refused: someone
  // may be coming back before the provider has them on again.
  scimInvited(mid, ah, st) {
    if (!this.scimUsed()) return;
    this.sql.exec("UPDATE scim_users SET quiet = 0 WHERE active = 0 AND quiet != 0 AND ((ah = ? AND ah != '') OR (uh = ? AND uh != ''))", ah, ah);
    if (this.scimLate(mid, st)) { this.scimNote('told', mid); this.scimOwed(); }
    this.scimSay(mid);
  },
  // Someone becomes a plain member (`tx`, `after`: the entry's, team.mjs verify()). Whom that locks out is off the team's
  // sockets with the first of what follows, which waits on nothing.
  scimStaff(mid, tx, after) { const then = []; tx.push(() => this.scimDemoted(mid, then)); after.push(() => { for (const f of then) f(); }); },
  // Someone is a plain member from now on (an admin made one again, a freelancer or guest given a member's role), in the
  // transaction that makes them so: one who was switched off before, and could not be locked out then, is now.
  // `after`: what is to be done once it is written.
  scimDemoted(mid, after = []) {
    if (!this.scimUsed()) return after;
    this.scimMakerGone(mid);
    const told = (this.kv('told') || {})[mid]; if (told && told.dom && this.scimProven('x@' + told.dom)) this.scimHold(mid, now(), after);
    else if (told && told.seen) { this.scimTold(mid, { at: told.at, dom: told.dom }); this.scimNote('told', mid); this.scimOwed(); } // (still in, and an admin no more: to be looked at again)
    this.scimSay(mid); return after;
  },
  // A token is only as good as the admin who made it: they may still have it.
  scimMakerGone(mid) {
    const rec = this.kv('scim'), r = revoked(rec, mid); if (r === rec) return;
    this.put('scim', r); if (r) return;
    this.put('scimOff', { why: 'maker', mid, at: now() }); this.scimNote('token'); this.scimLog('off'); this.scimStopped();
  },
  // The team ends.
  scimForget() { this.sql.exec('DELETE FROM scim_users'); for (const k of KV) this.put(k, null); this.heldNow = undefined; },

  /* ---- the admins' side ---- */
  // GET  /t/:t/people?after=&id=, an admin's device → scimList(). POST: { do }, and with it exactly
  //   setup  { provider }                              its routing number is made
  //   make   { hash, was, revokeNow, at, sig }         a token made on the device, by its hash. `was`: the `at` of the record it
  //                                                    was shown (0: none). The same hash again: the same answer (one was lost)
  //   revoke { was, at, sig }                          both tokens are off
  //   lift   { mid, hold, at, sig }                    let back in, signed (SIGN.scimLift) over { t, mid, hold, at }
  //   hide   { id, on } | { mid }                      left out, or put back; or: told, and dealt with. `not-found` for the
  //                                                    asker's own, whatever stands: see scimList
  // Each answers as GET does. revoke, lift and hide go on without Enterprise, while the team is read-only and past its day.
  async op_people(b, x, p) {
    if (b.do === undefined) { const me = this.count(this.admin(x), 'read'); return this.scimList(me, p); }
    const keys = { setup: ['provider'], make: ['hash', 'was', 'revokeNow', 'at', 'sig'], revoke: ['was', 'at', 'sig'], lift: ['mid', 'hold', 'at', 'sig'], hide: b.id !== undefined ? ['id', 'on'] : ['mid'] };
    const free = b.do === 'revoke' || b.do === 'lift' || b.do === 'hide', me = this.count(this.admin(x), free);
    if (typeof b.do !== 'string' || !own(keys, b.do) || Object.keys(b).length !== keys[b.do].length + 1 || keys[b.do].some(k => b[k] === undefined)) refuse('bad-request');
    // What waits comes first (its signature, the routing number); then, in the team's queue, what it goes by is read and it is
    // written with nothing between: a batch of the log, which waits on other objects between its test and its writing, may be
    // turning automatic admission on, or taking this admin out.
    const write = await this['people_' + b.do](b, me);
    await this.serial(() => { this.admin(x); if (!free) this.notEnding(); return write(); });
    this.scimSay(); return this.scimList(me, {});
  },
  async people_setup(b) {
    if (!SCIM.providers.includes(b.provider)) refuse('bad-request');
    if (!hooks.isEnterprise(this.face())) refuse('enterprise');
    this.notEnding(); await this.rid(true); return () => this.put('scimSet', { provider: b.provider });
  },
  // The device's word, as policy.mjs's: its own, for this team, now.
  async scimSigned(b, me, purpose, said) {
    if (!isInt(b.at) || typeof b.sig !== 'string' || !SIG.test(b.sig)) refuse('bad-request');
    if (!(await verifySig(me.sign, purpose, { t: this.tid, ...said, at: b.at }, b.sig))) refuse('forbidden');
    if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
  },
  async people_make(b, me) {
    if (typeof b.hash !== 'string' || !HASH.test(b.hash) || !isInt(b.was) || typeof b.revokeNow !== 'boolean') refuse('bad-request');
    this.notEnding(); await this.rid(true);
    await this.scimSigned(b, me, 'policy', { scim: { do: 'make', hash: b.hash, was: b.was, revokeNow: b.revokeNow } });
    return () => {
      const t = now(), rec = this.kv('scim'); if (rec && rec.hash === b.hash) return;
      if (!hooks.isEnterprise(this.face())) refuse('enterprise');
      // With automatic admission a mailbox made at the company would be let in with nobody looking.
      if (this.log().admit !== 'strict') refuse('strict-needed');
      if (!this.provenDomains().length) refuse('domain-proof', { why: 'none' });
      if ((rec ? rec.at : 0) !== b.was) refuse('conflict', { why: 'token' });
      if (!(b.at > (this.kv('scimAt') || 0))) refuse('replay'); // (one signed before the last, or before it was switched off, never comes back)
      // Made twice before the first was ever pasted in: the new one takes its place, and the one in use goes on.
      const spare = rec && !rec.used && rec.prev && t < rec.prevUntil && !b.revokeNow;
      const next = spare ? { hash: b.hash, by: me.mid, at: b.at, last: rec.last, prev: rec.prev, prevBy: rec.prevBy, prevUntil: rec.prevUntil, ...(rec.oldAt ? { oldAt: rec.oldAt } : {}) } : tokenRotate(rec, { hash: b.hash, by: me.mid, at: b.at, revokeNow: b.revokeNow });
      this.put('scim', { ...next, did: me.did, was: b.was, revokeNow: b.revokeNow, sig: b.sig, used: false });
      this.put('scimAt', b.at); this.put('scimOff', null); this.put('scimMiss', null); this.scimLog('token', { by: me.mid });
    };
  },
  async people_revoke(b, me) {
    if (!isInt(b.was)) refuse('bad-request');
    await this.scimSigned(b, me, 'policy', { scim: { do: 'revoke', was: b.was } });
    return () => {
      const rec = this.kv('scim'); if (!rec) return;
      if (rec.at !== b.was) refuse('conflict', { why: 'token' });
      this.put('scim', null); this.put('scimOff', { why: 'hand', mid: me.mid, at: now() }); this.put('scimAt', Math.max(b.at, rec.at)); this.scimLog('off', { by: me.mid });
    };
  },
  // Let back in. What the provider says again and again of them (`still-off`) then does nothing: only a new `off`, after an
  // `on`, locks them out again.
  async people_lift(b, me) {
    if (typeof b.mid !== 'string' || !MID.test(b.mid) || typeof b.hold !== 'string' || !HOLD.test(b.hold)) refuse('bad-request');
    await this.scimSigned(b, me, 'scimLift', { mid: b.mid, hold: b.hold });
    return () => {
      const all = this.kv('held') || {}, m = this.log().members[b.mid]; if (!own(all, b.mid)) refuse('not-found');
      if (all[b.mid].id !== b.hold) refuse('conflict', { why: 'hold' });
      this.state.storage.transactionSync(() => {
        delete all[b.mid]; this.scimPut('held', all);
        this.sql.exec("UPDATE scim_users SET quiet = 1 WHERE active = 0 AND (" + AT + ')', b.mid, m ? m.ah : '', m ? m.ah : '');
      });
      this.scimUnnote(b.mid); this.scimDone(); this.scimLog('lift', { mid: b.mid, by: me.mid });
    };
  },
  people_hide(b, me) {
    if (b.id !== undefined) {
      if (typeof b.id !== 'string' || !UUID.test(b.id) || typeof b.on !== 'boolean') refuse('bad-request');
      return () => {
        const row = this.one('SELECT mid, ah, uh FROM scim_users WHERE id = ?', b.id); if (!row || this.scimPeople(row).some(m => m === me.mid || this.isHeld(m))) refuse('not-found');
        this.sql.exec('UPDATE scim_users SET quiet = ? WHERE id = ?', b.on ? 2 : 0, b.id);
      };
    }
    if (typeof b.mid !== 'string' || !MID.test(b.mid)) refuse('bad-request');
    if (b.mid === me.mid) refuse('not-found');
    return () => {
      const told = (this.kv('told') || {})[b.mid], m = this.log().members[b.mid]; if (!(told && !told.seen) && !this.scimLate(b.mid)) refuse('not-found');
      if (told) this.scimTold(b.mid, alive(m) && m.role === 'admin' ? { ...told, seen: true } : null);
      this.sql.exec('UPDATE scim_users SET quiet = 1 WHERE active = 0 AND (' + AT + ')', b.mid, m ? m.ah : '', m ? m.ah : ''); this.scimUnnote(b.mid); this.scimDone();
    };
  },
  // What an admin's device is shown:
  //   { provider, base, token, off, missed, ent, entUntil, strict, domains, counts, mailLeft, openLeft, floor, rows, next }
  // token: { by, at, last, used, prevBy?, prevUntil?, oldAt?, made } or null (prev…: the one before, while it still works); `made` is the signed word for it, which the device checks
  // before it names who made it. floor: a new token must be signed at a later time than this. counts: held (`back` among
  // them), told, waiting, left (left out, or no longer in the team), all. The asking admin's own row is neither shown nor
  // counted: nobody learns from Vdex that their own provider has let them go.
  // rows: { id, name, address, state, at, upd, mid?, hold?, twin?, proven, plain, moved?, was?, how?, also?, late? }, those that
  // need something first (whoever has another address there by now, `moved`, is after them), then those waiting, then the
  // rest, each the newest first. `id` '' for someone held or told whose row the provider has deleted, or whose row
  // stands for another member too. was, how: when and how (remove, leave; uninvite: never in the team) they went. late: told
  // of because they were switched off already when they were invited. state: as scimState().
  async scimList(me, { after, id } = {}) {
    const t = now(), st = this.log(), held = this.kv('held') || {}, told = this.kv('told') || {}, rec = this.kv('scim'), rid = this.kv('rid'), bill = this.billing(), miss = this.kv('scimMiss');
    const raw = this.all('SELECT id, ah, uh, mid, active, quiet, at, upd FROM scim_users'), living = new Map(), same = new Map(), of = new Map(), on = new Set();
    for (const m of Object.keys(st.members)) if (alive(st.members[m])) living.set(st.members[m].ah, m);
    for (const r of raw) if (r.ah) same.set(r.ah, (same.get(r.ah) || 0) + 1);
    // (whom each is of: as scimPeople(), for all of them at once; on: those a row has as active)
    for (const r of raw) { const tied = r.mid && own(st.members, r.mid) && alive(st.members[r.mid]) ? r.mid : null; r.who = [...new Set([tied, living.get(r.ah), living.get(r.uh)].filter(Boolean))]; if (r.active) for (const m of r.who) on.add(m); }
    let list = raw.filter(r => !r.who.includes(me.mid)).map(r => ({ ...r, m: r.who[0] || null, ...scimState(r, r.who[0] || null, st, held, told, on), twin: !!r.ah && same.get(r.ah) > 1 }));
    // One line for each person who needs something: of two rows the one switched off, or the newer.
    for (const r of list) if (r.m && RANK[r.state] < 3) { const o = of.get(r.m); if (!o || (o.active - r.active || r.at - o.at) > 0) of.set(r.m, r); }
    list = list.filter(r => !(r.m && RANK[r.state] < 3 && of.get(r.m) !== r));
    const add = (m, state, at, late = false) => { if (m === me.mid || of.has(m)) return; const r = { id: '', ah: '', uh: '', m, state, at, upd: at, late }; of.set(m, r); list.push(r); };
    for (const m of Object.keys(held)) add(m, on.has(m) ? 'back' : 'held', held[m].at);
    for (const m of Object.keys(told)) if (!told[m].seen) add(m, 'told', told[m].at);
    for (const r of raw) for (const m of r.who) if (scimState(r, m, st, held, told, on).late) add(m, 'told', r.upd, true);
    const n = (...s) => list.filter(r => s.includes(r.state)).length;
    const counts = { waiting: n('waiting'), held: n('held', 'back'), told: n('told'), left: n('left-out', 'removed'), all: raw.length };
    list = id !== undefined ? list.filter(r => r.id && r.id === id) : list.filter(r => r.state !== 'gone');
    for (const r of list) r.moved = !!(r.m && r.ah && ![r.ah, r.uh].includes(st.members[r.m].ah));
    const key = r => [r.moved && r.state === 'member' ? MOVED : RANK[r.state], -r.at, r.id || r.m], less = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };
    list.sort((a, b) => less(key(a), key(b)));
    if (after !== undefined) { const c = cursor(after); list = list.filter(r => less(key(r), c) > 0); }
    const max = limit('scimList', SCIM.list), page = list.slice(0, max), rows = [];
    for (const r of page) {
      const text = r.id ? (this.one('SELECT sealed FROM scim_users WHERE id = ?', r.id) || {}).sealed : null, u = text ? JSON.parse((await openText(this.env, text)) || 'null') : null;
      const address = u ? addressOf(u) : '', name = u ? nameOf(u) : '', signs = u ? userKey(u.userName).trim() : '', gone = r.state === 'removed' || (r.state === 'waiting' && r.mid) ? this.scimWent(r.mid) : null;
      rows.push({
        id: r.id, name, address, state: r.state, at: r.at, upd: r.upd, ...(r.m ? { mid: r.m } : {}), ...(own(held, r.m) ? { hold: held[r.m] } : {}), ...(r.twin ? { twin: true } : {}),
        proven: !!this.scimProven(address), plain: /^[\x21-\x7e]+$/.test(address), ...(r.moved ? { moved: true } : {}), ...(gone && (gone.was || r.state === 'removed') ? gone : {}), ...(r.late ? { late: true } : {}),
        ...(signs !== address && /^[^\s@]+@[^\s@]+$/.test(signs) && this.scimProven(signs) ? { also: signs } : {}),
      });
    }
    const ent = !!hooks.isEnterprise(this.face());
    return {
      provider: (this.kv('scimSet') || {}).provider || null, base: rid ? scimBase(rid) : null,
      token: rec ? { ...tokenShown(rec, t), used: !!rec.used, ...(rec.prev && t < rec.prevUntil && rec.oldAt ? { oldAt: rec.oldAt } : {}), made: { did: rec.did, at: rec.at, hash: rec.hash, was: rec.was, revokeNow: rec.revokeNow, sig: rec.sig } } : null,
      off: rec ? null : this.kv('scimOff'), missed: miss && (!ent || t - miss.last < DAYS30) ? miss : null, ent, entUntil: bill.entGrace || null, strict: st.admit === 'strict', domains: this.provenDomains().map(d => d.domain),
      counts, mailLeft: Math.max(0, this.inviteMailsDay() - (this.daily().inv || 0)), openLeft: Math.max(0, LIMITS.invitationsOpen - this.counts(st).invitations), floor: Math.max(this.kv('scimAt') || 0, rec ? rec.at : 0),
      rows, next: list.length > max ? b64u.enc(utf8(JSON.stringify(key(page[page.length - 1])))) : null,
    };
  },
  // When someone went and how, from the entry that took their devices out; one who never had any was only ever invited.
  scimWent(mid) {
    if (mid && !this.one('SELECT did FROM devs WHERE mid = ? LIMIT 1', mid)) return { how: 'uninvite' };
    const r = mid && this.one('SELECT l.entry AS e FROM devs d JOIN log l ON l.n = d.out WHERE d.mid = ? ORDER BY d.out DESC LIMIT 1', mid), e = r ? JSON.parse(r.e) : null;
    return e && ['remove', 'leave', 'lapse'].includes(e.op) ? { was: e.at, how: e.op } : null;
  },
};
const RANK = { held: 0, back: 1, told: 2, waiting: 4, invited: 5, member: 5, removed: 5, 'left-out': 5, gone: 6 }, MOVED = 3;
function cursor(text) {
  let c; try { c = JSON.parse(new TextDecoder().decode(b64u.dec(String(text)))); } catch { c = null; }
  return Array.isArray(c) && c.length === 3 && isInt(c[0]) && isInt(c[1]) && typeof c[2] === 'string' ? c : refuse('bad-request');
}
// How a row stands, worked out from the log each time and never kept. `m`: a member it is of; `on`: those a row has as active.
//   held      locked out                          back    locked out still, though the provider has put them back
//   told      switched off, and not locked out     gone    off, and nobody's, or dealt with (not listed)
//             (`late`: before they were invited)
//   invited, member                               waiting for an admin to invite them
//   removed   was in the team; still at the provider       left-out  an admin does not want them asked about
function scimState(r, m, st, held, told, on) {
  if (m && own(held, m)) return { state: r.active ? 'back' : 'held' };
  if (m && own(told, m) && !told[m].seen) return { state: 'told' };
  if (!r.active) return m && !r.quiet && !own(told, m) && !on.has(m) ? { state: 'told', late: true } : { state: 'gone' };
  if (m) return { state: st.members[m].state };
  if (!r.quiet) return { state: 'waiting' };
  return { state: r.quiet === 1 && r.mid && own(st.members, r.mid) ? 'removed' : 'left-out' };
}
