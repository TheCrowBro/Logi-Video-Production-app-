// Vdex for Organisations, the server: the team's server-held policy (B6, A3). Today it holds one thing, the session
// length: how many days (js/org/proto.js SESSION) everyone in the team may go between real sign-ins (an email code),
// counted from their last one, whatever they do in between. It is never a log entry, so an older Vdex reduces nothing
// new: the server keeps it (kv `policy`), because the server is what issues and takes tokens.
//
// Any admin sets it, from their device, which signs the value (SIGN.policy over { t, policy, at }). The signature is
// kept with the value and every device checks it before it shows it, so a server without an admin device's key cannot
// make a change that devices would show as an admin's. The server never rewrites a signed value.
//
// What follows from it here:
//  - a token is refused at once past its last real sign-in (`aat`, or its `iat` for a token from before B6) plus the
//    session (team.mjs device(): `unauthorised`, why `session`), so a shorter session applies at once;
//  - the sockets of devices past the new length are closed (`bye` `closed`, why `session`) when it is shortened, and any
//    socket past its length is closed as the next frame goes to it (team.mjs broadcast());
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
// beside it. "Company sign-in only" (`ssoOnly`, kept by Part B's route) applies only while the team is on Enterprise
// (its 30 days' grace included): after that it is paused, so email codes work again, and the app shows it as "On,
// paused: Enterprise ended". The session length is every team's, and is unchanged. `p`: the stored policy, or null.
export function effective(p, ent) {
  const out = { session: sessionDays(p && p.session) };
  if (p && p.ssoOnly === true) { out.ssoOnly = !!ent; if (!ent) out.paused = 'enterprise'; }
  return out;
}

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
  sessionDays() { const p = this.policy(); return sessionDays(p && p.session); },
  effective() { return effective(this.policy(), hooks.isEnterprise(this.face())); }, // (A4)
  // The length of one sign-in's session: `x` is a token's payload, a socket's ticket or its attachment, which all say how
  // it was made (`via`) and what the company sent (`cd`).
  daysOf(x, days = this.sessionDays()) { return x.via === 'sso' ? ssoDays(x.cd, days) : days; },
  // A request's token (x: its payload) past its session: refused at once, whatever the token's own `exp` says.
  sessionGate(x) {
    const aat = aatOf(x); if (aat === null) return;
    if (now() > sessionEnd(aat, this.daysOf(x))) refuse('unauthorised', { why: 'session' });
  },
  // A socket's attachment past its session (its ticket carried the sign-in's `aat`, `via` and `cd`). `days`: the team's.
  pastSession(a, days = this.sessionDays()) { return !!a && isInt(a.aat) && now() > sessionEnd(a.aat, this.daysOf(a, days)); },
  closeSession(ws) { this.frame(ws, { t: 'bye', code: 'closed', why: 'session' }); try { ws.close(1000, 'closed'); } catch { /* gone */ } },
  // GET /t/:t/policy → { policy: { session, at, by, sig } | null, session, effective }: every device of the team (each checks the
  // signature against the log's admin devices before it shows who set it). POST, an admin's device, signed over
  // { t, policy: { session }, at } with the purpose `policy`: { policy: { session }, at, sig, act? }. `at` is the device's
  // clock, within TIMES.clockSkewMs of the server's (`clock`), and later than the stored one's (`replay`): a value
  // signed before is never taken again.
  async op_policy(b, x) {
    if (b.policy === undefined) { this.count(this.device(x)); return { policy: this.policy(), session: this.sessionDays(), effective: this.effective() }; }
    const me = this.count(this.admin(x)), p = b.policy;
    if (!isObj(p) || Object.keys(p).length !== 1 || !SESSION.days.includes(p.session) || !isInt(b.at) || typeof b.sig !== 'string' || !SIG.test(b.sig) || Object.keys(b).some(k => !['policy', 'at', 'sig', 'act'].includes(k))) refuse('bad-request');
    if (!(await verifySig(me.sign, 'policy', { t: this.tid, policy: { session: p.session }, at: b.at }, b.sig))) refuse('forbidden');
    if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
    const was = this.policy(); if (was && isInt(was.at) && !(b.at > was.at)) refuse('replay');
    const before = this.sessionDays();
    this.put('policy', { session: p.session, at: b.at, by: me.did, sig: b.sig });
    if (DID.test(me.did) && this.actTake) this.actTake(b.act, null, me.did); // its activity entry (activity.mjs)
    // Shortened: the sockets of devices past it are closed now, as their next request is refused.
    if (p.session < before) this.each((ws, a) => { if (this.pastSession(a, p.session)) this.closeSession(ws); });
    return { policy: this.policy(), session: this.sessionDays(), effective: this.effective() };
  },
  // Inside the Worker only (auth.mjs, at a sign-in and a renewal): what the team's policy says for the address `ah`.
  // No route reaches it (index.mjs TEAM_OPS names none). An id that is no team, or one that ended: the defaults.
  op_policyFor(b) {
    if (!this.exists() || !this.log() || this.log().ended) return { session: SESSION.dflt };
    const st = this.log(), mid = typeof b.ah === 'string' ? Object.keys(st.members).find(m => st.members[m].ah === b.ah && st.members[m].state !== 'gone') : null;
    const e = this.effective(); // (A4: "company sign-in only" only as it applies now, paused after Enterprise's grace)
    return { session: e.session, ...(e.ssoOnly !== undefined ? { ssoOnly: e.ssoOnly } : {}), ...(mid ? { role: st.members[mid].role, primary: st.admin === mid } : {}) };
  },
};
