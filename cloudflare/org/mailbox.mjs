// Vdex for Organisations, the server: the Mailbox object (docs/organisations-design.md §10.3, §10.5). One for each
// address, named by the address's hash (`ah`); the address itself is never kept here. It holds:
//   code         the current sign-in code: its hash, expiry, tries and purpose (or no hash at all, for an address that
//                was sent nothing: an unknown address then behaves exactly as a known one)
//   sent, asks   when codes were recorded for the address, and how often each requester asked today
//   by           how many of today's codes went to each requester's asks
//   in           { tid, mid, role, since }: the one team this address is in. Only the person's own verified start or
//                join writes it (claim), so one team a person is one atomic step, and an invitation claims nothing
//   invitations  up to 5 open ones { tid, mid, exp }
//   noInvites    the person followed "Don't invite this address again"
//   floor        tokens issued before it are void (Delete my organisation sign-in, a removal)
//   sess         each signed-in device's public signing key, so a token can be renewed by a signed challenge (kept
//                while its token could still be good)
//   th           the hash of the address's trial name, so a team's start can find the trial mark
// A second kind of Mailbox, named by the trial name's hash, holds only the trial mark { at, tid }; and one named
// `fingerprint` holds only ORG_SECRET's fingerprint { print } (secrets.mjs sameSecret()). A third kind, named by a
// company domain's hash, holds only which team has proven that domain { dom } (B6: domainlock.mjs).
// A fourth, named by a team's routing number, holds only which team that is { route } (B6: rid.mjs).
// Nothing is stored for an address nobody did anything with: reads never write.
import { LIMITS } from '../../js/org/proto.js';
import { b64u, utf8, sha256, verify as verifySig } from '../../js/org/keys.js';
import { now, dayOf, DAY, limit, reply, no, same, randomId } from './secrets.mjs';
import { domainLockOps, domHeld, domBusy } from './domainlock.mjs';
import { ridBoxOps } from './rid.mjs';

const MIN = 60e3;
const codeHash = async (salt, ah, code) => b64u.enc(await sha256(utf8(salt + '|' + ah + '|' + code)));
const sixDigits = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));

export class Mailbox {
  constructor(state, env) { this.state = state; this.env = env; this.m = undefined; }
  get sql() { return this.state.storage.sql; }
  load() {
    if (this.m !== undefined) return this.m;
    if (![...this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'kv'")].length) return (this.m = null);
    const row = [...this.sql.exec("SELECT v FROM kv WHERE k = 'm'")][0];
    return (this.m = row ? JSON.parse(row.v) : null);
  }
  save(m) {
    this.m = m;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec("INSERT OR REPLACE INTO kv VALUES ('m', ?)", JSON.stringify(m));
  }
  open(m, t) { return (m && Array.isArray(m.invitations) ? m.invitations : []).filter(i => i.exp > t); }
  live(m, t) { return !!m && !!m.sess && Object.values(m.sess).some(s => t - s.at < LIMITS.tokenDays * DAY); } // a device is signed in
  holds(m, t) { return !!m && !!(m.in || this.open(m, t).length || m.noInvites || this.live(m, t)); }
  alive(m, iat) { return !(m && m.floor && !(iat >= m.floor)); }

  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1), b = await request.json().catch(() => ({})), t = now();
    try {
      const fn = this['op_' + op.replace(/-/g, '_')];
      return fn ? await fn.call(this, b, t) : no('not-found');
    } catch (e) { console.error('org mailbox ' + op + ' server'); return no('server'); }
  }

  /* ------------------------------------------------- signing in ------------------------------------------------- */
  // A code is asked for. The ask is counted, whoever the address is. For an address that is sent nothing whatever it
  // asks (it is in no team and holds no invitation), a code that nothing matches is recorded at once, and counted: so
  // typing codes at it is answered exactly as at an address that was sent one. For an address that may be sent one,
  // nothing more is written here: its code is made by `issue`, once the email's share of the day has been taken.
  // One requester is sent at most all but one of the address's codes for a day (`by`): the last is kept for an ask from
  // anywhere else, so whoever knows an address cannot spend its day from one place and lock its owner out.
  askable(m, b, t) {
    const day = dayOf(t), sent = (Array.isArray(m.sent) ? m.sent : []).filter(x => t - x < DAY);
    const mine = b.tag && m.by && m.by.day === day ? m.by.n[b.tag] || 0 : 0, perRequester = limit('codesPerAddressPerRequesterDay', limit('codesPerAddressDay') - 1);
    const room = sent.filter(x => t - x < 60 * MIN).length < limit('codesPerAddressHour') && sent.filter(x => dayOf(x) === day).length < limit('codesPerAddressDay') && mine < perRequester;
    const known = b.purpose === 'start' ? true : b.purpose === 'forget' ? this.holds(m, t) : !!(m.in || this.open(m, t).length);
    return { sent, room, known };
  }
  phantom(b, t) { return { h: '', salt: randomId(12), exp: t + LIMITS.codeMinutes * MIN, tries: 0, purpose: b.purpose }; }
  async op_start(b, t) {
    const m = this.load() || {}, day = dayOf(t);
    if (!m.asks || m.asks.day !== day) m.asks = { day, by: {} };
    const asked = (m.asks.by[b.tag] || 0) + 1, left = Math.max(0, limit('codesPerAddressDay') - asked);
    if (Object.keys(m.asks.by).length < 200 || m.asks.by[b.tag]) m.asks.by[b.tag] = asked;
    const a = this.askable(m, b, t), send = a.room && a.known;
    if (a.room && !a.known) { m.code = this.phantom(b, t); m.sent = [...a.sent, t]; }
    this.save(m);
    await this.tidyLater(t);
    // (inside the Worker only: `teams`, whose share of the day the email counts in, and `in`, which of them it is a member of)
    return reply({ send, left, in: m.in ? m.in.tid : null, teams: send ? [...(m.in ? [m.in.tid] : []), ...this.open(m, t).map(i => i.tid)] : [] });
  }
  // The email's share of the day has been taken (`b.took`): now the code is made and recorded, in place of the one
  // before it, and counted against what this address is sent in an hour and a day. It was not: the ask spends nothing
  // of the address's. The code it holds stays good, with the tries it has left, and nothing is counted; only where it
  // holds none is one that nothing matches recorded, as for an address that is never sent any.
  async op_issue(b, t) {
    const m = this.load() || {}, a = this.askable(m, b, t), c = m.code;
    if (!b.took || !a.room || !a.known) {
      const live = c && ((c.h && t <= c.exp) || (c.ok && t < c.ok.until));
      if (!live) { m.code = this.phantom(b, t); this.save(m); await this.tidyLater(t); }
      return reply({ code: null });
    }
    const code = sixDigits(), salt = randomId(12);
    m.code = { h: await codeHash(salt, b.ah, code), salt, exp: t + LIMITS.codeMinutes * MIN, tries: 0, purpose: b.purpose };
    m.sent = [...a.sent, t];
    if (b.tag) { const day = dayOf(t); if (!m.by || m.by.day !== day) m.by = { day, n: {} }; if (Object.keys(m.by.n).length < 50 || m.by.n[b.tag]) m.by.n[b.tag] = (m.by.n[b.tag] || 0) + 1; }
    this.save(m);
    await this.tidyLater(t);
    return reply({ code });
  }
  // Is this the code? One answer for every failure but too many tries, whoever the address is.
  async judge(m, b, t) {
    const c = m && m.code;
    if (!c) return 'code';
    if (c.ok && c.ok.did === b.did && t < c.ok.until && c.purpose === b.purpose && same(await codeHash(c.salt, b.ah, b.code), c.ok.h)) return 'ok'; // the answer was lost: the same device, the same code (PPL-07)
    if (t > c.exp) return 'code';
    if (c.tries >= LIMITS.codeTries) return 'tries';
    if (c.h && c.purpose === b.purpose && same(await codeHash(c.salt, b.ah, b.code), c.h)) {
      c.ok = { did: b.did, h: c.h, until: t + LIMITS.verifyAgainMinutes * MIN }; c.h = ''; // used up
      return 'ok';
    }
    c.tries++; this.save(m);
    return 'code';
  }
  async op_verify(b, t) {
    let m = this.load();
    if (!b.trusted) { const r = await this.judge(m, b, t); if (r !== 'ok') return no(r); } // trusted: the store reviewers' fixed code, checked by the Worker
    m = m || {};
    if (b.th) m.th = b.th;
    if (b.purpose === 'join') delete m.noInvites;
    this.session(m, b, t); m.invitations = this.open(m, t);
    this.save(m);
    return reply({ ok: true, iat: Math.max(t, (m.floor || 0)), in: m.in || null, invitations: m.invitations });
  }
  // A device is signed in: its public signing key, so that it can renew its token. The newest 20 are kept.
  session(m, b, t) {
    const sess = m.sess || {}; sess[b.did] = { sign: b.sign, kind: b.kind, at: t, last: 0 };
    for (const d of Object.keys(sess)) if (t - sess[d].at > LIMITS.tokenDays * DAY) delete sess[d];
    for (const d of Object.keys(sess).sort((x, y) => sess[x].at - sess[y].at).slice(0, -20)) delete sess[d];
    m.sess = sess;
  }
  // A sign-in with the person's company (B6: sso.mjs), which the team `tid` has checked: { did, sign, kind, tid }. It is
  // less than a code typed: it says nothing about the address outside that team. So an address in another team is refused
  // with nothing written; only this team's invitations are answered; and the code, "Don't invite this address again" and
  // the trial name stay as they are.
  async op_ssoIn(b, t) {
    if (typeof b.tid !== 'string' || !b.tid || typeof b.did !== 'string' || typeof b.sign !== 'string') return no('bad-request');
    const m = this.load() || {}; if (m.in && m.in.tid !== b.tid) return no('other-team');
    this.session(m, b, t); this.save(m);
    await this.tidyLater(t);
    return reply({ ok: true, iat: Math.max(t, (m.floor || 0)), in: m.in || null, invitations: this.open(m, t).filter(i => i.tid === b.tid) });
  }
  // A code typed for something other than signing in (deleting a team).
  async op_code(b, t) {
    const m = this.load(); if (!this.alive(m, b.iat)) return no('unauthorised');
    const r = await this.judge(m, b, t); if (r !== 'ok') return no(r);
    this.save(m); return reply({ ok: true });
  }
  // A new token for a device that signs a challenge with the key it signed in with. `at` only ever goes up, so a
  // challenge seen once is not taken again; no clock is compared.
  async op_refresh(b, t) {
    const m = this.load(), s = m && m.sess && m.sess[b.did];
    if (!this.alive(m, b.iat)) return no(m.floorWhy === 'removed' ? 'removed' : 'unauthorised');
    if (!s || !Number.isSafeInteger(b.at) || !(b.at > (s.last || 0)) || !(await verifySig(s.sign, 'auth', { token: b.token, at: b.at }, b.sig))) return no('unauthorised');
    s.last = b.at; s.at = t; this.save(m);
    return reply({ ok: true, kind: s.kind, iat: t, in: m.in || null }); // (in: the team whose session length caps the new token, B6 A3)
  }
  op_peek(b, t) {
    const m = this.load(); if (!this.alive(m, b.iat)) return no('unauthorised');
    return reply({ in: (m && m.in) || null, invitations: this.open(m, t), th: (m && m.th) || '', known: this.holds(m, t), noInvites: !!(m && m.noInvites) });
  }
  // Delete my organisation sign-in: everything here goes at once, and every token made before now is void.
  async op_forget(b, t) {
    const m = this.load(); if (!this.alive(m, b.iat)) return no('unauthorised');
    if (m && m.in) return no('in-team');
    const r = await this.judge(m, { ...b, purpose: 'forget' }, t); if (r !== 'ok') return no(r);
    // "Don't invite this address again" is the person's word, not part of their sign-in: it stays.
    this.save({ floor: t + 1, ...(m && m.noInvites ? { noInvites: true } : {}) });
    await this.tidyLater(t);
    return reply({ ok: true });
  }

  /* ------------------------------------------- teams and invitations ------------------------------------------- */
  // The one atomic claim (decision 7): this address is in this team, unless another team already has it.
  op_claim(b, t) {
    const m = this.load() || {};
    if (m.in && m.in.tid !== b.tid) return no('other-team');
    if (!m.in) m.in = { tid: b.tid, mid: b.mid, role: b.role, since: t };
    m.invitations = this.open(m, t).filter(i => i.tid !== b.tid);
    this.save(m);
    return reply({ ok: true, th: m.th || '' });
  }
  // The address's role in its team follows the log (B6: an admin made, unmade, or the primary stepping down): the
  // Worker gives the primary admin's address to the team at each sign-in while this says `admin` (auth.mjs).
  op_role(b) {
    const m = this.load(); if (!m || !m.in || m.in.tid !== b.tid || !['admin', 'member'].includes(b.role)) return reply({ ok: true });
    if (m.in.role !== b.role) { m.in.role = b.role; this.save(m); }
    return reply({ ok: true });
  }
  // The team let this address go (it left, was removed, or the team ended). Removed: its tokens are void.
  op_release(b, t) {
    const m = this.load(); if (!m || !m.in || m.in.tid !== b.tid) return reply({ ok: true });
    delete m.in;
    if (b.why === 'removed') { m.floor = t + 1; m.floorWhy = 'removed'; }
    this.save(m);
    return reply({ ok: true });
  }
  // An invitation claims nothing (SEC-01). An address that holds five open ones already is not listed and not
  // emailed for a sixth: that does stand in the new invitation's way, so the team is told (`full`) and its admin can
  // send the join link instead. One that asked not to be invited again is listed (so the person can still join by
  // signing in themselves, which is also what lifts it) and is not emailed; that is told to nobody.
  op_invite(b, t) {
    const m = this.load() || {};
    const open = this.open(m, t).filter(i => !(i.tid === b.tid && i.mid === b.mid));
    if (open.length >= LIMITS.invitationsPerAddress) return reply({ ok: false, mail: false, full: true });
    m.invitations = [...open, { tid: b.tid, mid: b.mid, exp: b.exp }];
    this.save(m);
    this.state.waitUntil(this.tidyLater(t).catch(() => {})); // an invitation that runs out unused leaves nothing behind
    return reply({ ok: true, mail: !m.noInvites });
  }
  op_uninvite(b, t) {
    const m = this.load(); if (!m) return reply({ ok: true });
    const open = this.open(m, t), kept = open.filter(i => !(i.tid === b.tid && (!b.mid || i.mid === b.mid)));
    if (kept.length !== (m.invitations || []).length) { m.invitations = kept; this.save(m); }
    return reply({ ok: true });
  }
  op_no_invites() { const m = this.load() || {}; m.noInvites = true; this.save(m); return reply({ ok: true }); }

  /* ------------------------------------------------ the trial mark ------------------------------------------------ */
  // In the Mailbox named by the trial name. Taking it is one step, so two starts at one moment cannot both be free.
  op_trial_take(b, t) {
    const m = this.load() || {};
    if (m.trial && m.trial.tid !== b.tid) return reply({ trial: 'used' });
    if (!m.trial) { m.trial = { at: t, tid: b.tid }; this.save(m); }
    return reply({ trial: 'free' });
  }
  // The first fingerprint asked about is kept for good; each later one is answered whether it is the same.
  op_print(b) {
    if (typeof b.fp !== 'string' || !b.fp) return no('bad-request');
    const m = this.load(); if (m && m.print) return reply({ same: same(m.print, b.fp) });
    this.save({ print: b.fp }); return reply({ same: true });
  }
  op_trial_peek(b) { const m = this.load(); return reply({ trial: m && m.trial && m.trial.tid !== b.tid ? 'used' : 'free' }); }
  // Given back when the team could not have a trial after all (every place was taken): the address had none.
  op_trial_release(b) { const m = this.load(); if (m && m.trial && m.trial.tid === b.tid) { delete m.trial; this.save(m); } return reply({ ok: true }); }
  // The owner's "Allow one more start" (S2's tools).
  op_trial_clear() { const m = this.load(); if (m && m.trial) { delete m.trial; this.save(m); } return reply({ ok: true }); }

  /* --------------------------------------------------- tidying --------------------------------------------------- */
  // A Mailbox that holds nothing but a run-out code (someone typed an address and nothing came of it) is emptied.
  async tidyLater(t) { if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(Date.now() + 2 * DAY); }
  async alarm() {
    const m = this.load(), t = now(); if (!m) return;
    const busy = (m.code && t < m.code.exp + DAY) || (Array.isArray(m.sent) && m.sent.some(x => t - x < DAY)) || (m.floor && t - m.floor < (LIMITS.tokenDays + 1) * DAY) || domBusy(m, t);
    if (!this.holds(m, t) && !m.trial && !m.route && !domHeld(m) && !busy) { this.m = undefined; await this.state.storage.deleteAlarm(); await this.state.storage.deleteAll(); return; }
    if (busy || (m.dom && m.dom.next) || (!m.in && !m.trial && (this.live(m, t) || this.open(m, t).length))) await this.state.storage.setAlarm(Date.now() + 2 * DAY);
  }
}
Object.assign(Mailbox.prototype, domainLockOps); // (B6, B1: one team a company domain)
Object.assign(Mailbox.prototype, ridBoxOps); // (B6: a team's routing number)
