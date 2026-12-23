// Vdex for Organisations, the server: signing in with one's company (B6; docs/organisations-design.md §12.11): start, the
// provider's answer, and the device's finish. The protocol is oidc.mjs, the setup ssosetup.mjs, the token auth.mjs
// issue(). The Team's tables (team.mjs indexes()):
//   sso_ids  who is linked: `k` the account at the provider (secrets.mjs subOf), `ls` the set of links it belongs to
//            (linkSet), `ah` the address; when it was linked and last used, on which device, and the length the company sent
//   ssoback  hand-backs waiting for the device that started them: the hash of its number, when it runs out, how far it
//            is (`stage`: new, code, relink, done; `tries`, `sends`, `done`), and the rest sealed
//
// The road: POST /org/sso/start says where the person's company signs them in, and keeps nothing: the sign-in travels
// sealed in the provider's `state`. The provider sends the browser to GET /org/sso/callback/:cfg; the team checks the
// answer, leaves a hand-back, and the browser goes on to Vdex with the hand-back's ticket: after the `#`, where no server
// or log sees it, or to the app on the same device. POST /org/sso/finish, signed by the device that started, turns it
// into a token. The ticket alone is nothing: only that device's key finishes it, and every rule is asked again as the team
// stands by then.
import { SSO, TIMES, FRAMES, DEVICE_KINDS, ORG_TERMS_ACCEPTED } from '../../js/org/proto.js';
import { b64u, utf8, sha256, didOf, verify as verifySig } from '../../js/org/keys.js';
import { memberOf } from '../../js/org/log.js';
import { now, dayOf, DAY, untilTomorrow, limit, refuse, reply, team, mailbox, meter, ahOf, subOf, appOf, linkSet, signTicket, readTicket, sealSso, openSso, randomId, same } from './secrets.mjs';
import { readJson, openLimit, forTeam } from './router.mjs';
import { send, codeMail, ssoPage, SITE } from './mail.mjs';
import { cleanEmail } from '../worker.mjs';
import { cleanTag, CONTACT } from './check.mjs';
import { issue } from './auth.mjs';
import { shareOf } from './meter.mjs';
import { ssoDays, mailDomain } from './policy.mjs';
import { holderOf } from './domainlock.mjs';
import { teamOfRid } from './rid.mjs';
import { startFlow, openState, finishFlow, SsoError } from './oidc.mjs';
import * as ssoSetup from './ssosetup.mjs'; // (which setup is live, its secret, the ages asked for, and what an answer says of it)

const TRIES = 5;          // wrong codes a mailed code takes
const SENDS = 3;          // codes a hand-back may ask for
const SENDS_DAY = 5;      // …and one person in a day
const teamDay = env => Math.max(1, Math.floor(shareOf(env, 'code') / 2)); // …and one team: half of the day's emailed codes, which every team shares
const FINISHES = 3;       // times one hand-back signs its device in (an answer can be lost on a phone)
const START_MS = 300;     // no answer of start is quicker
const TOLD = ['saml-certificate', 'saml-audience', 'saml-started', 'email', 'denied']; // what the admins' card says of the last SAML sign-in that failed: what they can put right
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = v => Number.isSafeInteger(v);
const DID = /^d_[A-Za-z0-9_-]{22}$/, SIG = /^[A-Za-z0-9_-]{86}$/;
const hashText = async text => b64u.enc(await sha256(utf8(text)));
const codeHash = (salt, h, code) => hashText(salt + '|' + h + '|' + code);
const pause = ms => new Promise(done => setTimeout(done, Math.max(0, ms)));

/* -------------------------------------------------- open routes -------------------------------------------------- */
// The three open routes. `who`: the requester (router.mjs), whom ssoLimit() has counted already. Whatever does not check
// (a proof, a state, a hand-back this server did not make) is counted by openLimit(who) too.

// POST /org/sso/start { email, device: { did, sign, dh, kind }, back, port?, terms, again?, at, proof } → { sso: true, url, host, to? },
// or { sso: false }: that address signs in with an emailed code. `proof` is the device's signature over 'vdex-org sso v1\n'
// + canon({ email, did, at, back, kind, again: again || '' }), with the email as sent. It says that a domain uses company
// sign-in, and never anything about the address; whatever fails, the answer is the emailed code's. `back`: web, android,
// ios, or desktop with the `port` the desktop app listens on (ssosetup.mjs backOk()). `to`: the company's own address, where
// `host` is only on the way to it (SAML, through Auth0), so that the person can be told where they will sign in.
export async function ssoStart(request, env, ctx, who) {
  const began = Date.now(), b = await readJson(request), email = cleanEmail(b.email), dev = b.device, again = b.again === undefined ? '' : b.again;
  if (!email || typeof b.email !== 'string' || !isObj(dev) || !DEVICE_KINDS.includes(dev.kind) || !ssoSetup.backOk(b, dev.kind) || !['', 'fresh', 'other'].includes(again) || !isInt(b.at)) refuse('bad-request');
  let did = ''; try { did = await didOf(dev); } catch { /* refused below */ }
  if (!did || did !== dev.did || !(await verifySig(dev.sign, 'sso', { email: b.email, did, at: b.at, back: b.back, kind: dev.kind, again }, b.proof))) { openLimit(who); refuse('bad-request'); }
  if (!ORG_TERMS_ACCEPTED.includes(b.terms)) refuse('terms');
  if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
  let url = null, to = null;
  try {
    const held = await holderOf(env, mailDomain(email)), r = held ? await team(env, held.tid, 'ssoStart', { x: forTeam(null, held.tid), b: { domain: mailDomain(email) } }) : null;
    if (r && r.status === 200 && r.body.sso === true) {
      const { rid, setup, meta, maxAge, oldest } = r.body;
      url = (await startFlow(env, { rid, setup, meta, device: { did, sign: dev.sign, dh: dev.dh, kind: dev.kind }, back: b.back, port: b.port, email, maxAge, oldest, prompt: ssoSetup.promptOf(setup.provider, again) })).url; to = r.body.to;
    }
  } catch { /* an object, or a setup, that cannot be asked: the emailed code */ }
  await pause(limit('ssoStartMs', START_MS) - (Date.now() - began));
  return reply(url ? { sso: true, url, host: new URL(url).host, ...(to ? { to } : {}) } : { sso: false });
}

// GET /org/sso/callback/:cfg?state=&code=&iss=&error=&error_description=: the provider's answer, in the person's browser. A state this
// server did not make, or that ran out, or was meant for another setup's address, is answered with the plain page before
// any object is asked. Every other answer goes to Vdex, as one word: a hand-back's ticket, `x.<why>`, or `t` for an admin's
// test. Where to is what the device asked for when it started, sealed in the state; nothing in the request chooses it, and
// what the provider wrote is not repeated:
//   web, android   https://vdex.crowmade.app/index.html#team=sso.<word>
//   desktop        http://127.0.0.1:<port>/?sso=<word>&n=<n>, in the person's web browser: the app itself listens there.
//   ios            vdex://signin?sso=<word>&n=<n>, which ends the phone's sign-in window
// `n`, the first 22 characters of the state's hash, says which sign-in it is for: the app knows the state from the address it
// opened, and takes no other answer. A page that guesses at the port, or an answer to an earlier trip, does not have it.
// A ticket read on the way is worth nothing without the key of the device that started.
const whereTo = async (flow, state, what) => {
  if (flow.back !== 'desktop' && flow.back !== 'ios') return SITE + '/index.html#team=sso.' + what;
  return (flow.back === 'ios' ? 'vdex://signin' : `http://127.0.0.1:${flow.port}/`) + `?sso=${what}&n=${(await hashText(state)).slice(0, 22)}`;
};
const goBack = async (...a) => new Response(null, { status: 303, headers: { Location: await whereTo(...a), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' } });
export async function ssoCallback(request, env, ctx, params, who) {
  const q = new URL(request.url).searchParams, get = k => (q.has(k) ? q.get(k) : undefined), state = get('state');
  let flow; try { flow = await openState(env, state); } catch (e) { if (!(e instanceof SsoError)) throw e; }
  if (!flow || flow.cfg !== params.cfg) { openLimit(who); return ssoPage(400); }
  const tid = await teamOfRid(env, flow.rid); if (!tid) return goBack(flow, state, 'x.off'); // (the team ended meanwhile)
  const cut = (k, n) => { const v = get(k); return v === undefined ? v : v.slice(0, n); };
  const r = await team(env, tid, 'ssoBack', { x: forTeam(null, tid), b: { state, path: params.cfg, code: get('code'), iss: get('iss'), error: cut('error', 100), detail: cut('error_description', 500) } });
  if (r.status !== 200) return goBack(flow, state, 'x.unknown');
  if (r.body.why) return goBack(flow, state, 'x.' + r.body.why);
  if (r.body.test) return goBack(flow, state, 't');
  return goBack(flow, state, await signTicket(env, 'sso-hand', { r: flow.rid, i: r.body.i, exp: now() + SSO.linkMin * 60e3 + SSO.handbackSec * 1e3 })); // (the row's own end is the one that counts)
}

// POST /org/sso/finish { h, did, at, proof, send?, code? }: the hand-back, by the device that started it. `proof` is its
// signature over 'vdex-org sso-finish v1\n' + canon({ h, did, at }). → as authVerify answers, and `email` (the address the
// company gave, which the device may not have typed); or
//   { again: true }            signed in at the company too long ago for this team's sessions: start with `again: 'fresh'`
//   { link: 'code', email }    the first time: send `{ send: true }` for a code to that address ({ link: 'sent', email }),
//                              then `{ code }`. Nothing is mailed until then, so a wrong account is seen first
// Refusals: expired, forbidden (another device: nothing is spent), clock, not-invited, removed, banned, other-team, code, tries,
// mail-cap, sso-relink, sso-link (why: off, changed, primary). not-invited, other-team, sso-relink and
// removed (why: held, locked out by the company's staff list) carry `email` too: the
// company may have signed in another account than the person thinks, and the admin has to know which address to invite.
export async function ssoFinish(request, env, ctx, who) {
  const b = await readJson(request), code = b.code === undefined ? undefined : String(b.code).replace(/\D/g, '');
  if (typeof b.h !== 'string' || typeof b.did !== 'string' || !DID.test(b.did) || !isInt(b.at) || typeof b.proof !== 'string' || !SIG.test(b.proof) || (b.send !== undefined && b.send !== true) || (code !== undefined && (b.send || code.length !== 6))) refuse('bad-request');
  const v = await readTicket(env, 'sso-hand', b.h); if (!v || typeof v.i !== 'string') { openLimit(who); refuse('expired'); }
  const tid = await teamOfRid(env, v.r); if (!tid) refuse('expired');
  const r = await team(env, tid, 'ssoFinish', { x: forTeam(null, tid), b: { i: v.i, h: b.h, did: b.did, at: b.at, proof: b.proof, send: b.send === true, code, it: cleanTag(request.headers.get('X-Vdex-Install')) } });
  if (r.status !== 200) { const { error, ...more } = r.body; if (error === 'forbidden') openLimit(who); refuse(error || 'server', more); }
  if (!r.body.signed) return reply(r.body);
  return issue(env, ctx, { ...r.body.signed, via: 'sso', tid });
}

/* ------------------------------------------------- the team's part ------------------------------------------------- */
const banned = async (env, { ah, did, it }) => { const r = await meter(env, 'ban-peek', { keys: ['a:' + ah, 'd:' + did, ...(it ? ['i:' + it] : [])] }).catch(() => null); return !!r && r.status === 200 && r.body.banned === true; }; // (as auth.mjs: if the Meter cannot be asked, nobody is refused for it)

// Added to the Team's prototype by team.mjs. No route names the operations: only the three above ask them, and none
// counts against the team's day, which strangers could otherwise use up.
export const ssoOps = {
  // The team's log while it is a team that people sign in to, or null.
  ssoTeam() { if (!this.exists() || !this.log() || this.log().ended || this.kv('going')) return null; return this.alive(); },

  // { domain } → { sso: true, rid, setup, meta, maxAge, oldest, to? }, or { sso: false }. (How lately a person is asked to have
  // signed in is one for the whole team: one person's own would tell a stranger that they are linked.)
  async op_ssoStart(b) {
    const off = { sso: false }; if (!this.ssoTeam()) return off;
    const rec = this.ssoLive(), rid = this.kv('rid'); if (!rec || !rid || !this.ssoReach(rec).includes(b.domain)) return off;
    const { secret, meta, saml, was, last, ...setup } = rec, ages = await this.ssoAges(rec), to = ssoSetup.goesTo(rec); void [secret, saml, was, last]; // (nothing Vdex need not know to send somebody there)
    this.state.waitUntil(this.ssoFreshen().catch(() => {}));
    return { sso: true, rid, setup, meta, ...ages, ...(to ? { to } : {}) };
  },

  // The provider's answer: { state, path, code, iss, error, detail } → { i } a hand-back's number, { test: true }, or { why }.
  // The provider is asked outside the team's queue; what came of it is kept only if the setup is still the same.
  // For SAML the provider is Auth0, which is Vdex's to look after and no company's: that it does not answer, or does not take
  // Vdex's own secret, is never told to a team's admins as if it were theirs to put right; the second the owner is told.
  async op_ssoBack(b) {
    if (!this.ssoTeam()) return { why: 'off' };
    const { test, rec } = await this.ssoPick(b.state), saml = !!rec && rec.provider === 'auth0'; let person = null, why = '', forgot = null;
    try {
      if (!rec) why = 'off';
      else person = await finishFlow(this.env, {
        state: b.state, path: b.path, code: b.code, iss: b.iss, error: b.error, detail: b.detail, setup: rec, meta: rec.meta, secret: await this.ssoSecret(rec), cache: this.ssoKeys(), isProvenDomain: d => this.ssoProven(d),
        once: async (id, exp) => { const k = 'sso:' + (await hashText(id)); if (this.one('SELECT id FROM tickets WHERE id = ?', k)) return false; this.sql.exec('INSERT INTO tickets VALUES (?, ?, ?, 1)', k, 'sso', exp); return true; },
        since: saml && !test ? rec.saml.since : null,
        // What Auth0 noted of them is to go, let in or not; never of anybody who came through another connection than this one.
        seen: sub => { if (saml && sub.startsWith('samlp|' + rec.connection + '|')) forgot = this.samlSeen(rec, sub, test).catch(() => {}); },
      });
    } catch (e) { if (!(e instanceof SsoError)) throw e; why = e.why; }
    if (forgot) this.state.waitUntil(forgot);
    if (saml && why === 'client-refused') this.state.waitUntil(meter(this.env, 'auth0-tell', { kind: 'client' }).catch(() => {}));
    // An admin's test: what came of it is noted, and nobody is signed in, linked or handed anything. (The same answer
    // brought twice is not noted: the first may still be on its way.)
    if (test && why === 'used') return { why };
    if (test && forgot) await forgot; // (so that the second test is of somebody Auth0 has never seen)
    if (test) { const bad = await this.ssoTested(b.state, person ? { email: person.email, days: person.days, aat: person.aat, ...(saml ? { k: await subOf(this.env, person.iss, await appOf(rec), person.sub) } : {}) } : { why }); return why || bad ? { why: why || bad } : { test: true }; }
    if (!person) { if (saml) { if (TOLD.includes(why)) await this.samlLast(rec, why).catch(() => {}); } else if (rec) await this.ssoBroken(rec, why); return { why }; }
    await this.ssoWorks(rec);
    const { flow } = person, i = randomId(16), h = await hashText(i), was = await ssoSetup.setupHash(rec), t = now();
    const data = await this.ssoSeal({ iss: person.iss, sub: person.sub, email: person.email, aat: person.aat, days: person.days, did: flow.did, sign: flow.sign, kind: flow.kind, ls: await linkSet(rec), ...(saml ? { con: rec.connection } : {}) });
    const live = this.ssoLive(), stands = !!live && (await ssoSetup.setupHash(live)) === was; if (!stands || !this.ssoTeam()) return { why: saml && !!live && live.connection === rec.connection && this.ssoTeam() ? 'changed' : 'off' };
    if (saml && (live.fresh || live.last)) await this.serial(async () => { const l = this.ssoLive(); if (l && this.ssoTeam() && (await ssoSetup.setupHash(l)) === was) this.ssoFine(); });
    this.sql.exec('INSERT INTO ssoback VALUES (?, ?, ?, 0, 0, 0, ?)', h, t + SSO.handbackSec * 1e3, 'new', data);
    await this.wake(Date.now() + SSO.handbackSec * 1e3 + 1e3);
    return { i };
  },
  // Today's first-link codes: { day, n, by: { address (scrambled): how many } }.
  ssoToday() { const m = this.kv('ssoMails'), day = dayOf(); return m && m.day === day ? { n: 0, by: {}, ...m } : { day, n: 0, by: {} }; },
  ssoSeal(v) { return sealSso(this.env, 'back|' + this.tid, JSON.stringify(v)); },
  ssoRow(h) { const r = this.one('SELECT * FROM ssoback WHERE h = ?', h); return r && now() < r.exp ? r : refuse('expired'); },

  // The team as it stands now, for the person a hand-back is for: the live setup it came through, the member, and whether
  // they may sign in. Asked before anything is mailed, and again before anything is written.
  // (`rec`: the setup `ls` was worked out from, a moment ago.)
  ssoFor(d, ah, rec, ls) {
    const st = this.ssoTeam(), t = now(), live = this.ssoLive();
    // (`changed`: the same SAML setup, but who may sign for the company is not what it was when they came back from it)
    if (!st || !live || !rec || ['issuer', 'clientId', 'connection'].some(k => live[k] !== rec[k]) || (live.saml || {}).key !== (rec.saml || {}).key || ls !== d.ls || !this.ssoProven(mailDomain(d.email))) refuse('sso-link', { why: st && live && d.con && live.connection === d.con && this.ssoProven(mailDomain(d.email)) ? 'changed' : 'off' });
    const mid = Object.keys(st.members).find(k => { const m = st.members[k]; return m.ah === ah && !(m.until && m.until <= t) && (m.state === 'member' || (m.state === 'invited' && t <= m.exp)); });
    if (!mid) refuse('not-invited', { email: d.email });
    // Locked out by the company's staff list (scim.mjs): told so before anything is mailed, whatever else is so. They have
    // signed in at the company, so it is theirs to know. (`removed`, as at the end of an emailed code: auth.mjs.)
    if (this.isHeld(mid)) refuse('removed', { why: 'held', email: d.email });
    // The primary admin adds a device, and takes the team back, with an emailed code: whoever runs the company's
    // sign-in is not them (team.mjs op_join).
    if (mid === st.admin && memberOf(st, d.did) !== mid) refuse('sso-link', { why: 'primary', email: d.email });
    return mid;
  },
  // One account at the provider is one address's, and one address has one account, in a set of links. → the link, or null.
  // Another account, or another's: refused, and the admins told once for each hand-back.
  ssoLinked(h, k, ls, ah, mid, email) {
    const byK = this.one('SELECT * FROM sso_ids WHERE k = ? AND ls = ?', k, ls), byAh = this.one('SELECT * FROM sso_ids WHERE ls = ? AND ah = ?', ls, ah);
    if ((!byK || byK.ah === ah) && (!byAh || byAh.k === k)) return byK;
    const row = this.ssoRow(h);
    if (row.stage !== 'relink') {
      this.sql.exec("UPDATE ssoback SET stage = 'relink' WHERE h = ?", h);
      this.broadcast({ t: FRAMES.domainNotice, domain: (this.provenDomains()[0] || {}).domain || '', what: 'sso-relink', mid }, a => a.admin);
      this.actNote({ k: 'sso', w: 'relink', mid });
    }
    return refuse('sso-relink', { email });
  },
  // { i, h, did, at, proof, send, code, it } → { signed: … } for issue(), { again: true }, or { link, email }.
  // The row's own columns change without a wait in between (a try is counted before its code is looked at), and after
  // every wait the row, the setup and the member are looked at again.
  async op_ssoFinish(b) {
    if (!this.ssoTeam()) refuse('expired');
    const h = await hashText(b.i), tid = this.tid; let row = this.ssoRow(h);
    const read = async r => { try { return JSON.parse(await openSso(this.env, 'back|' + tid, r.data)); } catch { return null; } };
    const d = await read(row); if (!isObj(d)) refuse('expired');
    if (d.did !== b.did || !(await verifySig(d.sign, 'ssoFinish', { h: b.h, did: b.did, at: b.at }, b.proof))) refuse('forbidden');
    if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
    const ah = await ahOf(this.env, d.email), it = d.kind === 'desktop' ? b.it : '';
    const look = async () => { const rec = this.ssoLive(); return rec ? { rec, ls: await linkSet(rec), k: await subOf(this.env, d.iss, await appOf(rec), d.sub) } : {}; };
    let { rec, ls, k } = await look();
    if (this.ssoRow(h).done >= FINISHES) refuse('expired');
    this.ssoFor(d, ah, rec, ls);
    if (await banned(this.env, { ah, did: d.did, it })) refuse('banned', { contact: CONTACT });
    ({ rec, ls, k } = await look());
    row = this.ssoRow(h); const mid = this.ssoFor(d, ah, rec, ls);

    const days = ssoDays(d.days, this.sessionDays()), linked = () => this.ssoLinked(h, k, ls, ah, mid, d.email), was = linked();
    if (d.aat + days * DAY <= now()) { if (was) this.sql.exec('UPDATE sso_ids SET days = ? WHERE k = ? AND ls = ?', d.days, k, ls); return { again: true }; } // (kept, so that the next start asks for one recent enough)
    if (!was) {
      if (row.stage !== 'code') this.sql.exec("UPDATE ssoback SET stage = 'code', exp = ? WHERE h = ?", row.stage === 'new' ? now() + SSO.linkMin * 60e3 : row.exp, h); // (its 15 minutes are set once)
      if (b.send) return this.ssoSend(h, d, ah);
      if (b.code === undefined) return { link: 'code', email: d.email };
      if (row.tries >= TRIES) refuse('tries');
      this.sql.exec('UPDATE ssoback SET tries = tries + 1 WHERE h = ?', h);
      const c = ((await read(this.ssoRow(h))) || {}).code; // (as it is now: a new one replaces it)
      if (!c || !same(await codeHash(c.salt, h, b.code), c.h)) refuse('code');
    }
    // The address's own object, last: only now is it known that whoever this is reads that address's mail, or did once.
    const box = await mailbox(this.env, ah, 'ssoIn', { ah, did: d.did, sign: d.sign, kind: d.kind, tid });
    if (box.status !== 200) { if (box.body.error === 'other-team') refuse('other-team', { email: d.email }); refuse('server'); }
    ({ rec, ls, k } = await look());
    if (this.ssoRow(h).done >= FINISHES) refuse('expired');
    if (this.ssoFor(d, ah, rec, ls) !== mid) refuse('not-invited', { email: d.email });
    const t = now(), link = linked();
    if (link) this.sql.exec('UPDATE sso_ids SET seen = ?, did = ?, days = ? WHERE k = ? AND ls = ?', t, d.did, d.days, k, ls);
    else if (was) refuse('expired'); // (an admin unlinked them this moment: they start again)
    else { this.sql.exec('DELETE FROM sso_ids WHERE k = ? AND ls <> ?', k, ls); this.sql.exec('INSERT INTO sso_ids VALUES (?, ?, ?, ?, ?, ?, ?)', k, ls, ah, t, t, d.did, d.days); }
    this.sql.exec("UPDATE ssoback SET stage = 'done', done = done + 1, tries = ? WHERE h = ?", TRIES, h); // (its code is used up)
    const at = box.body.in, iat = box.body.iat;
    return { signed: { ah, did: d.did, kind: d.kind, it, iat, aat: Math.min(d.aat, iat), at: at ? { tid: at.tid, mid: at.mid, role: at.role } : null, cd: d.days, days, email: d.email, invitations: box.body.invitations } };
  },
  // A first link's code to the address, held by this hand-back alone: never in the address's Mailbox, where anyone's
  // asking for an ordinary code would replace it. Its places in the counts are taken before the day's share is asked for,
  // and given back if there is none. A new code replaces the one before it, and has tries of its own.
  async ssoSend(h, d, ah) {
    const m = this.ssoToday(), mine = m.by[ah] || 0;
    if (this.ssoRow(h).sends >= SENDS) refuse('mail-cap', { why: 'sends' });
    if (mine >= limit('ssoCodesPersonDay', SENDS_DAY)) refuse('mail-cap', { why: 'day', retry: untilTomorrow() });
    if (m.n >= limit('ssoCodesTeamDay', teamDay(this.env))) refuse('mail-cap', { why: 'day', retry: untilTomorrow() }); // (however many addresses it has, the other teams keep theirs)
    const count = n => { const c = this.ssoToday(); if (c.day === m.day) this.put('ssoMails', { ...c, n: Math.max(0, c.n + n), by: { ...c.by, [ah]: Math.max(0, (c.by[ah] || 0) + n) } }); this.sql.exec('UPDATE ssoback SET sends = MAX(0, sends + ?) WHERE h = ?', n, h); };
    count(1);
    const room = await meter(this.env, 'mail-take', { cls: 'code', teams: [this.tid] }).catch(() => null);
    if (!room || room.status !== 200 || !room.body.ok) { count(-1); refuse(room && room.status === 200 ? 'mail-cap' : 'server', room && room.status === 200 ? { why: 'day', retry: untilTomorrow() } : {}); }
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)), salt = randomId(12), data = await this.ssoSeal({ ...d, code: { salt, h: await codeHash(salt, h, code) } });
    this.ssoRow(h); this.sql.exec('UPDATE ssoback SET data = ?, tries = 0 WHERE h = ?', data, h);
    this.state.waitUntil(send(this.env, { to: d.email, ...codeMail(code, 'link') }));
    return { link: 'sent', email: d.email };
  },
  // The alarm's part: hand-backs that ran out go, and yesterday's count of codes sent. → when it is next wanted, or null.
  ssoTick(t) {
    this.sql.exec('DELETE FROM ssoback WHERE exp <= ?', t);
    const m = this.kv('ssoMails'); if (m && m.day !== dayOf(t)) this.put('ssoMails', null);
    const next = (this.one('SELECT MIN(exp) AS e FROM ssoback') || {}).e;
    return next ? next + 1e3 : null;
  },
};
