// Vdex for Organisations, the server: the team's server-held policy (B6, A3). It holds the session length and
// whether staff must sign in with their company (`ssoOnly`, below). The session length is how many days (js/org/proto.js
// SESSION) everyone in the team may go between real sign-ins (an email code), counted from their last one, whatever they
// do in between. It is never a log entry, so an older Vdex reduces nothing new: the server keeps it (kv `policy`),
// because the server is what issues and takes tokens.
//
// Any admin sets it, from their device, which signs the value (SIGN.policy over { t, policy, at }). The signature is
// kept with the value and every device checks it before it shows it, so a server without an admin device's key cannot
// make a change that devices would show as an admin's. The server never rewrites a signed value.
//
// What follows from it here:
//  - a token is refused at once past its last real sign-in (`aat`, or its `iat` for a token from before B6) plus the
//    session (team.mjs device(): `unauthorised`, why `session`), so a shorter session applies at once;
//  - the sockets of devices past the new length are closed (`bye` `closed`, why `session`) as it is set, and any socket
//    past its length is closed as the next frame goes to it (team.mjs broadcast());
//  - while "company sign-in only" holds, a token of a person it covers that was not made by a company sign-in is refused
//    the same way (`unauthorised`, why `sso`), and their sockets are closed (why `sso`): ssoGate(), cutOff(), below;
//  - auth.mjs asks policyFor() at a sign-in and a renewal, so a token never runs past `aat` + the session.
// These are methods of the Team object (team.mjs adds them to its prototype), kept here so the team's own file changes
// little.
import { SESSION, TIMES, sessionDays, claimDays } from '../../js/org/proto.js';
import { verify as verifySig } from '../../js/org/keys.js';
import { now, DAY, refuse } from './secrets.mjs';
import { hooks } from './index.mjs';

const isInt = v => Number.isSafeInteger(v);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const DID = /^d_[A-Za-z0-9_-]{22}$/, SIG = /^[A-Za-z0-9_-]{86}$/;
// What applies (B6, A4): the stored value, signed by an admin, is never rewritten; what needs Enterprise is worked out
// beside it. "Company sign-in only" (`ssoOnly`) applies only while the team is on Enterprise (its 30 days' grace
// included), a company sign-in is live and a domain it signs in stands: without one of them it is paused, `paused` names the first
// that is missing, and email codes work again; when it is back, so is the switch, from the same signed value. The session
// length is every team's, and is unchanged. `p`: the stored policy, or null.
export function effective(p, { ent, live, domains } = {}) {
  const out = { session: sessionDays(p && p.session) };
  if (p && p.ssoOnly === true) { const paused = !ent ? 'enterprise' : !live ? 'setup' : !domains ? 'domain' : ''; out.ssoOnly = !paused; if (paused) out.paused = paused; }
  return out;
}
// Whom "company sign-in only" covers: members and admins at a domain the live setup signs in (ssosetup.mjs ssoReach()), but not the primary admin (who
// must be able to put a broken setup right with an emailed code), nor freelancers and guests. It is worked out at every
// request and kept nowhere, so a lapse, a lost domain or another role holds from the next one. `set`: ssoNow() below;
// `dom`: the domain of the address that signed in; a token too old to say it counts as covered.
export function covered(st, mid, dom, set) {
  const m = set && st && mid !== st.admin && Object.prototype.hasOwnProperty.call(st.members, mid) ? st.members[mid] : null;
  return !!m && (m.role === 'member' || m.role === 'admin') && (typeof dom !== 'string' || set.has(dom));
}

// The domain that is compared with the proven ones: what follows the last @ of a cleaned address, as it is written, which is
// also how a company sign-in looks its team up and what its provider's address is held to (sso.mjs). An international name
// typed in its own letters is therefore not the proven `xn--…`: company sign-in could not let that address in, so it is not
// covered and keeps emailed codes.
export const mailDomain = email => email.slice(email.lastIndexOf('@') + 1);

// When a sign-in was last real: a token's `aat`, or its `iat` for a token made before B6 (refresh copies `aat`).
export const aatOf = x => (isInt(x.aat) ? x.aat : isInt(x.iat) ? x.iat : null);
// The end of a session that began at `aat`, for a session of `days` (daysOf() below: a team's 1, 7 or 30, or a company's own).
export const sessionEnd = (aat, days) => aat + days * DAY;

// The session length of a company sign-in: the company's own (`cd`, from its `vdex_session_days`), when it sent one,
// longer or shorter than the team's; or the team's.
export const ssoDays = (cd, days) => claimDays(cd) ?? days;

// How a sign-in was made, as its token says it: what a socket's ticket and the socket carry on, so that both are held to
// the same rules as its requests.
export const madeBy = x => ({ ...(typeof x.via === 'string' ? { via: x.via } : {}), ...(typeof x.dom === 'string' ? { dom: x.dom } : {}), ...(claimDays(x.cd) !== null ? { cd: x.cd } : {}) });

export const policyOps = {
  // The policy as stored: { session, at, by, sig }, or null (the defaults: SESSION.dflt days).
  policy() { const p = this.kv('policy'); return isObj(p) ? p : null; },
  sessionDays(p = this.policy()) { return sessionDays(p && p.session); },
  effective(p = this.policy()) { return p && p.ssoOnly === true ? effective(p, { ent: hooks.isEnterprise(this.face()), live: !!this.ssoLive(), domains: this.ssoReach().length > 0 }) : effective(p); }, // (A4)
  // "Company sign-in only" as it holds now: the domains it covers, or null. (A team without it reads its policy and no more.)
  ssoNow(p = this.policy()) { return this.effective(p).ssoOnly ? new Set(this.ssoReach()) : null; },
  // The length of one sign-in's session: `x` is a token's payload, a socket's ticket or its attachment, which all say how
  // it was made (`via`) and what the company sent (`cd`).
  daysOf(x, days = this.sessionDays()) { return x.via === 'sso' ? ssoDays(x.cd, days) : days; },
  // A request's token (x: its payload) past its session: refused at once, whatever the token's own `exp` says.
  sessionGate(x) {
    const aat = aatOf(x); if (aat === null) return;
    if (now() > sessionEnd(aat, this.daysOf(x))) refuse('unauthorised', { why: 'session' });
  },
  // A request's token of a person `mid` who must sign in with their company, made another way: refused at once. It stands
  // beside every sessionGate(), after it. (x.via: a company's token has been held to this team already, team.mjs fetch().)
  ssoGate(x, st, mid) { if (x.via !== 'sso' && covered(st, mid, x.dom, this.ssoNow())) refuse('unauthorised', { why: 'sso' }); },
  // Somebody the company's staff list has locked out (scim.mjs): refused at once, whatever their sign-in. It stands before the
  // two above at every door, and before a guest's end: they are told what is so, and never to sign in another way. Not
  // `removed`: they are in the team's log still, and a device takes that word only with the entry that took it out.
  heldGate(mid) { if (this.isHeld(mid)) refuse('unauthorised', { why: 'held' }); },
  // A socket's attachment past its session (its ticket carried the sign-in's `aat`, `via` and `cd`). `days`: the team's.
  pastSession(a, days = this.sessionDays()) { return !!a && isInt(a.aat) && now() > sessionEnd(a.aat, this.daysOf(a, days)); },
  // Why a socket is to be closed: `session` or `sso`, by the same two rules, or ''. cutter(): for many at once, with what
  // the rules go by read once.
  cutOff(a, st, set, days) { return this.pastSession(a, days) ? 'session' : !!a && a.via !== 'sso' && covered(st, a.mid, a.dom, set) ? 'sso' : ''; },
  cutter() { const p = this.policy(), st = this.log(), set = this.ssoNow(p), days = this.sessionDays(p); return a => this.cutOff(a, st, set, days); },
  closeSession(ws, why = 'session') { this.frame(ws, { t: 'bye', code: 'closed', why }); try { ws.close(1000, 'closed'); } catch { /* gone */ } },
  // GET /t/:t/policy → { policy: { session, ssoOnly?, at, by, sig } | null, session, effective }: every device of the team
  // (each checks the signature against the log's admin devices before it shows who set it). POST, an admin's device:
  // { policy: { session, ssoOnly? }, at, sig, was?, act? }, signed over { t, policy, at } with the purpose `policy`, exactly
  // as sent. `at` is the device's clock, within TIMES.clockSkewMs of the server's (`clock`), and later than the stored one's
  // (`replay`): a value signed before is never taken again. `was`: the `at` of the value the admin changed, null (or 0) where
  // none was set; if another has been set since, `conflict`. It is one value, so whoever changes the length says what becomes
  // of the switch: a value without `ssoOnly` while it is on is an older Vdex's, which does not know of it (`proto`, why `policy`).
  // Turning the switch on needs Enterprise (`enterprise`), and `sso-only` says what else is missing: why `setup` (none is
  // live), `domain` (none it signs in stands), or `signin` (company sign-in has not worked on this admin's device in the last hour, or
  // would not be taken with the length being set, so that nobody shuts the team in behind one that does
  // not). Turning it off, and the length, need nothing but an admin.
  async op_policy(b, x) {
    if (b.policy === undefined) { this.count(this.device(x)); return this.policyPub(); }
    const me = this.count(this.admin(x)), p = b.policy, was = b.was === null ? 0 : b.was;
    if (!isObj(p) || Object.keys(p).some(k => k !== 'session' && k !== 'ssoOnly') || !SESSION.days.includes(p.session) || ('ssoOnly' in p && typeof p.ssoOnly !== 'boolean') || !isInt(b.at) || (was !== undefined && !isInt(was)) || typeof b.sig !== 'string' || !SIG.test(b.sig) || Object.keys(b).some(k => !['policy', 'at', 'sig', 'was', 'act'].includes(k))) refuse('bad-request');
    const value = { session: p.session, ...('ssoOnly' in p ? { ssoOnly: p.ssoOnly } : {}) };
    if (!(await verifySig(me.sign, 'policy', { t: this.tid, policy: value, at: b.at }, b.sig))) refuse('forbidden');
    if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
    return this.serial(async () => {
      const worked = value.ssoOnly === true && (await this.ssoRecent(this.admin(x), x, value.session)); // (from here nothing waits until it is written)
      this.admin(x); const old = this.policy(), on = !!old && old.ssoOnly === true;
      if (was !== undefined && was !== (old && isInt(old.at) ? old.at : 0)) refuse('conflict');
      if (old && isInt(old.at) && !(b.at > old.at)) refuse('replay');
      if (on && value.ssoOnly === undefined) refuse('proto', { why: 'policy' });
      if (value.ssoOnly && !on) {
        const { paused } = this.effective(value);
        if (paused === 'enterprise') refuse('enterprise');
        if (paused || !worked) refuse('sso-only', { why: paused || 'signin' });
      }
      this.put('policy', { ...value, at: b.at, by: me.did, sig: b.sig });
      if (DID.test(me.did) && this.actTake) this.actTake(b.act, null, me.did); // its activity entry (activity.mjs)
      // The sockets it cuts off are closed now, as their next request is refused: past a shorter session, or of people who
      // have to sign in with their company from here on.
      const cut = this.cutter(); this.each((ws, a) => { const why = cut(a); if (why) this.closeSession(ws, why); });
      this.ssoTell('policy', me.did);
      return this.policyPub();
    });
  },
  policyPub() { return { policy: this.policy(), session: this.sessionDays(), effective: this.effective() }; },
  // Whether the switch is signed on, in force or paused: while it is, the setup is not turned off or removed (ssosetup.mjs),
  // or the switch would come back to life with the next setup, by surprise.
  ssoSwitched() { const p = this.policy(); return !!p && p.ssoOnly === true; },
  // Inside the Worker only (auth.mjs, at a sign-in and a renewal): what the team's policy says for the address `ah`.
  // `covered`: whether "company sign-in only" holds for that address, at the domain `dom`, in the role it has or is
  // invited to. `held`: whether the company's staff list has locked it out (scim.mjs). No route reaches it (index.mjs TEAM_OPS names none). An id that is no team, or one that ended: the defaults.
  op_policyFor(b) {
    if (!this.exists() || !this.log() || this.log().ended) return { session: SESSION.dflt };
    const st = this.log(), mid = typeof b.ah === 'string' ? Object.keys(st.members).find(m => st.members[m].ah === b.ah && st.members[m].state !== 'gone') : null;
    const e = this.effective(); // (A4: "company sign-in only" only as it applies now, paused after Enterprise's grace)
    return { session: e.session, ...(e.ssoOnly !== undefined ? { ssoOnly: e.ssoOnly } : {}), ...(mid ? { ...(this.isHeld(mid) ? { held: true } : {}), role: st.members[mid].role, primary: st.admin === mid, covered: covered(st, mid, typeof b.dom === 'string' ? b.dom : undefined, this.ssoNow()) } : {}) };
  },
};
