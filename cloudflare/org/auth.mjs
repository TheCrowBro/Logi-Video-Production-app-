// Vdex for Organisations, the server: signing in (docs/organisations-design.md §10.3, §10.5, §11.2, §11.5). The same
// 6-digit code by email the website's licence uses, with records and limits of its own. What holds everywhere here:
//  - neither an answer nor its timing says whether an address is known: `auth/start` answers { sent: true, left } half
//    a second after it was asked, whoever the address is, and the email (if one goes) is sent after the answer;
//  - a sign-in is bound to a device: the device signs for the address, the purpose and its own id with the key it
//    sends, and the token names that device. A token is renewed only by a challenge that device signs;
//  - the address itself is used in passing (to hash it, and to send to it) and kept nowhere.
// The code's own record (hash, expiry, tries) is the address's Mailbox (mailbox.mjs).
import { ORG_TERMS_ACCEPTED, DEVICE_KINDS, LIMITS, SESSION, sessionDays, claimDays } from '../../js/org/proto.js';
import { didOf, hashOf, verify as verifySig } from '../../js/org/keys.js';
import { now, dayOf, DAY, untilTomorrow, conf, limit, modeOf, appsOf, reply, no, refuse, mailbox, trialbox, meter, team, ahOf, thOf, tagOf, signToken, readToken, readTicket, randomId } from './secrets.mjs';
import { readJson, readText, joinLimit, forTeam } from './router.mjs';
import { send, codeMail, ssoOnlyMail, heldMail, plainPage } from './mail.mjs';
import { cleanEmail, isReview, checkReview, requesterOf } from '../worker.mjs';
import { cleanTag, CONTACT } from './check.mjs';
import { ssoDays, mailDomain } from './policy.mjs';

// The weekly licence check's bans (check.mjs, §10.13): an address, a device or a desktop computer's install tag that
// is on the list signs in to no team, renews no sign-in, and joins or starts no team, until the owner lifts it. (The
// Meter is asked only on those few roads; a team refuses its own banned members' devices itself.) If the Meter cannot
// be asked, nobody is refused for it.
const banKeys = ({ ah, did, it }) => ['a:' + ah, 'd:' + did, ...(cleanTag(it) ? ['i:' + it] : [])];
async function notBanned(env, who, peek = false) { const r = await meter(env, 'ban-peek', { keys: banKeys(who) }).catch(() => null); if (r && r.status === 200 && r.body.banned) { if (peek) return false; refuse('banned', { contact: CONTACT }); } return true; }
// A banned person may still delete their organisation sign-in (org-privacy.html §8): a code asked for with purpose
// `forget` gives them a sign-in marked `only: 'forget'`, which index.mjs lets reach Delete my organisation sign-in alone.
// So does a person who must sign in with their company (`onlyWhy: 'sso'`), and one the company's staff list has locked out
// (`onlyWhy: 'held'`; standing() below).

const PURPOSES = ['start', 'join', 'recover', 'forget'];
// The session length of the team an address is in (B6, A3: policy.mjs), asked of the team only after a code was checked
// or a renewal's challenge was, never before an answer that must not say whether an address is known. Kept a minute in
// each running copy of the Worker; a team that cannot be asked counts as the default (the team itself still refuses a
// token past its session at once: team.mjs device()).
const policies = new Map();
export async function sessionFor(env, tid) {
  if (!tid) return SESSION.dflt;
  const t = now(), c = policies.get(tid);
  if (c && t - c.at >= 0 && t - c.at < limit('policyCacheMs', 60e3)) return c.days;
  const r = await team(env, tid, 'policyFor', { x: { tid }, b: {} }).catch(() => null), days = r && r.status === 200 ? sessionDays(r.body.session) : SESSION.dflt;
  if (r && r.status === 200) { if (policies.size > 20000) policies.clear(); policies.set(tid, { at: t, days }); }
  return days;
}
// How an address stands with the team it is in (`tid`), or, for somebody in none who asks to join or to come back, with
// every team that invites it (`invited`): 'held', locked out by the company's staff list (B6: scim.mjs); 'sso', covered by
// "company sign-in only" (policy.mjs); or ''. For the words and emails here alone: the team refuses such a person itself, at
// every door. Of several teams all must say so, for one team's switch or lock-out must not stop a stranger's codes, another
// team's invitation, nor anybody's starting a team: 'held' if each holds them, 'sso' if each does one or the other. Asked
// anew each time, and never before an answer that must not say whether an address is known. A team that cannot be asked
// says nothing of anybody.
async function standing(env, { ah, email, tid, invited = [], purpose }) {
  const says = async t => { const r = await team(env, t, 'policyFor', { x: { tid: t }, b: { ah, dom: mailDomain(email) } }).catch(() => null), v = r && r.status === 200 ? r.body : {}; return v.held === true ? 'held' : v.covered === true ? 'sso' : ''; };
  if (tid) return says(tid);
  if (!['join', 'recover'].includes(purpose) || !invited.length) return '';
  const all = await Promise.all(invited.map(says)); return !all.every(Boolean) ? '' : all.every(v => v === 'held') ? 'held' : 'sso';
}
// A token's end: its 30 days, or its last real sign-in (`aat`) plus the session, whichever comes first.
const endOf = (iat, aat, days) => Math.min(iat + LIMITS.tokenDays * DAY, aat + days * DAY);
// The one place a sign-in's token is made (authVerify, and company sign-in: sso.mjs) → the Response the device keeps.
//   ah, did, kind, it   the address (hashed), the device, its kind, and a desktop's install tag ('' for none)
//   only, onlyWhy       'forget' for a sign-in that may do nothing else; 'sso' where that is for company sign-in only, 'held'
//                       for someone the company's staff list has locked out
//   iat, aat, days      when it is made, the last real sign-in, and the session's length: it ends at endOf()
//   at, invitations     what the address's Mailbox says it is in ({ tid, mid, role } or null) and is invited to
//   via, tid, cd        how they signed in; for a company sign-in (`sso`), the one team it is good for, and the session
//                       length the company sent (or null)
//   email               the address itself: for the admin's notices, and in a company sign-in's answer (the device did not
//                       type it, or typed another). The token carries its domain (`dom`), as "company sign-in only" goes
//                       by it and the team knows addresses by their hash alone; it is on the device that knows the address
// The answer says `only` for a sign-in that is good for one thing (to delete itself), so that the device does not keep it.
// A company sign-in's says `own` when the length is the company's and not the team's.
export async function issue(env, ctx, { ah, did, kind, it = '', only = null, onlyWhy = '', iat, aat, at = null, via, tid, cd = null, days, email, invitations }) {
  const exp = endOf(iat, aat, days), sso = via === 'sso';
  // The admin's address is given to their team after each sign-in, for notices (§10.9); it is kept sealed there.
  if (at && at.role === 'admin') ctx.waitUntil(team(env, at.tid, 'adminMail', { x: { ah, tid: at.tid }, b: { email, via } }));
  return reply({ token: await signToken(env, { ah, did, kind, ...(it ? { it } : {}), ...(only ? { only, ...(onlyWhy ? { onlyWhy } : {}) } : {}), iat, exp, aat, via, ...(sso ? { tid } : {}), ...(sso && cd ? { cd } : {}), dom: mailDomain(email), jti: randomId(9) }), exp, aat, days, ...(sso && claimDays(cd) !== null ? { own: true } : {}), ...(only ? { only } : {}), ah, ...(at ? { in: { tid: at.tid, mid: at.mid, role: at.role } } : {}), invitations, ...(sso ? { email } : {}) });
}
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const pass = r => reply(r.body, r.status);
const reviewer = (env, email) => !!env.LICENCES && isReview(env, email); // the store reviewers' fixed address and code, as for the licence

// `Authorization: Bearer <token>` → the token's payload, or null.
export async function bearer(request, env) {
  const m = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') || '');
  return m ? readToken(env, m[1]) : null;
}
// ORG=beta: only the addresses the owner listed can start a team (those a beta team invites sign in to join).
const betaTags = new Map();
export async function betaListed(env, ah) {
  if (modeOf(env) !== 'beta') return true;
  const list = String(conf(env, 'ORG_BETA_EMAILS') || '');
  if (!betaTags.has(list)) { if (betaTags.size > 4) betaTags.clear(); betaTags.set(list, Promise.all(list.split(',').map(cleanEmail).filter(Boolean).map(e => ahOf(env, e)))); }
  return (await betaTags.get(list)).includes(ah);
}
// The requester's tags for trial starts: this 30-day window's and the one before, so 30 days slide (meter.mjs).
const trialTags = async (env, who) => { const w = Math.floor(Date.now() / (30 * DAY)); return [await tagOf(env, who, 'w' + w), await tagOf(env, who, 'w' + (w - 1))]; };

// The check a person passes before a code to start a team is sent (Cloudflare Turnstile). Any address may be sent one,
// so without it strangers could use up the day's share for everyone. On only while both of its keys are set (the owner's
// step, docs/organisations.md): the status answer then names the site key for the app to show the check with.
export function checkSite(env) {
  const site = String(conf(env, 'ORG_TURNSTILE_SITE') || '').trim(), secret = String(conf(env, 'ORG_TURNSTILE_SECRET') || '').trim();
  return site && secret ? site : '';
}
async function passCheck(env, check, request) {
  if (!checkSite(env)) return;
  if (typeof check !== 'string' || !check || check.length > 2048) refuse('forbidden', { check: true });
  let r;
  try { r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: String(conf(env, 'ORG_TURNSTILE_SECRET')).trim(), response: check, remoteip: String(request.headers.get('CF-Connecting-IP') || '').slice(0, 64) }) }); } catch { refuse('server'); }
  if (!r.ok) refuse('server');
  const v = await r.json().catch(() => null);
  if (!v || v.success !== true) refuse('forbidden', { check: true });
}

/* -------------------------------------------------- open routes -------------------------------------------------- */
// POST /org/auth/start { email, purpose, terms } → { sent: true, left }.
export async function authStart(request, env, ctx, who) {
  const began = Date.now(), b = await readJson(request), email = cleanEmail(b.email), purpose = b.purpose;
  if (!email || !PURPOSES.includes(purpose)) refuse('bad-request');
  if (modeOf(env) === 'closed' && purpose !== 'forget') refuse('closed'); // while closed, only a code to delete (index.mjs)
  if ((purpose === 'start' || purpose === 'join') && !ORG_TERMS_ACCEPTED.includes(b.terms)) refuse('terms');
  const ah = await ahOf(env, email);
  if (purpose === 'start' && !(await betaListed(env, ah))) refuse('beta');
  if (purpose === 'start') await passCheck(env, b.check, request);
  // The requester's own count and the day's share come first, so neither says anything about the address.
  const ask = await meter(env, 'code-ask', { tag: await tagOf(env, who, dayOf()), purpose });
  if (ask.status !== 200) refuse('server');
  if (!ask.body.ok) refuse('busy', { retry: ask.body.retry, why: 'codes' }); // (this requester's own day, not the service's)
  if (!ask.body.room) refuse('mail-cap', { retry: untilTomorrow() });
  let left = ask.body.left;
  if (!reviewer(env, email)) { // that address is never emailed a code and nothing is stored for it
    const r = await mailbox(env, ah, 'start', { ah, purpose, tag: await tagOf(env, who, dayOf()) });
    if (r.status !== 200) refuse('server');
    left = Math.min(left, r.body.left);
    if (r.body.send) ctx.waitUntil(sendCode(env, email, ah, purpose, { teams: r.body.teams, tid: r.body.in }, await tagOf(env, who, dayOf())));
  }
  await new Promise(done => setTimeout(done, Math.max(0, limit('authStartMs', 500) - (Date.now() - began))));
  return reply({ sent: true, left });
}
// The email goes after the answer, if its class still has room in the day's share (and, for a team that has not paid,
// in that team's three a day). Only then is the code made and recorded in the address's Mailbox: an ask that finds no
// room spends nothing of the address's, and the code it holds stays good.
// Somebody who must sign in with their company, or whom its staff list has locked out, is told so in place of the code, which
// nobody then has: everything else,
// the counts, the tries and what a wrong code is answered, is as for anyone, and the code sent before it stops working.
async function sendCode(env, email, ah, purpose, { teams, tid }, tag) {
  const stands = purpose !== 'forget' ? await standing(env, { ah, email, tid, invited: teams, purpose }) : '', company = stands === 'sso';
  const room = await meter(env, 'mail-take', { cls: purpose === 'start' ? 'start' : 'code', teams: purpose === 'start' ? [] : teams });
  const made = await mailbox(env, ah, 'issue', { ah, purpose, tag, took: room.status === 200 && room.body.ok === true });
  if (made.status === 200 && made.body.code) await send(env, { to: email, ...(stands === 'held' ? heldMail() : company ? ssoOnlyMail() : codeMail(made.body.code, purpose)) });
}
// POST /org/auth/verify { email, code, purpose, device: { did, sign, dh, kind }, at, proof } → { token, exp, ah, only?, in?, invitations }.
// `proof` is the device's signature over 'vdex-org auth v1\n' + canon({ email, purpose, did, at }), with the email as sent.
export async function authVerify(request, env, ctx) {
  const b = await readJson(request), email = cleanEmail(b.email), purpose = b.purpose, code = String(b.code || '').replace(/\D/g, ''), dev = b.device;
  if (!email || typeof b.email !== 'string' || !PURPOSES.includes(purpose) || code.length !== 6 || !isObj(dev) || !DEVICE_KINDS.includes(dev.kind) || !Number.isSafeInteger(b.at)) refuse('bad-request');
  if (modeOf(env) === 'closed' && purpose !== 'forget') refuse('closed');
  let did; try { did = await didOf(dev); } catch { refuse('bad-request'); }
  if (did !== dev.did || !(await verifySig(dev.sign, 'auth', { email: b.email, purpose, did, at: b.at }, b.proof))) refuse('bad-request');
  const ah = await ahOf(env, email), th = await thOf(env, email), who = { ah, purpose, did, sign: dev.sign, kind: dev.kind, th };
  let r;
  if (reviewer(env, email)) { if (!(await checkReview(env, code, requesterOf(request)))) refuse('code'); r = await mailbox(env, ah, 'verify', { ...who, trusted: true }); }
  else r = await mailbox(env, ah, 'verify', { ...who, code });
  if (r.status !== 200) refuse(r.body.error === 'tries' ? 'tries' : r.body.error === 'code' ? 'code' : 'server');
  // The desktop app names its computer's install tag (desktop/main.js), for the weekly licence check's bans.
  const it = dev.kind === 'desktop' ? cleanTag(request.headers.get('X-Vdex-Install')) : '';
  let only = purpose === 'forget' && !(await notBanned(env, { ah, did, it }, true)) ? 'forget' : null, onlyWhy = '';
  if (!only) await notBanned(env, { ah, did, it });
  // Who must sign in with their company, or is locked out by its staff list (`removed`, why `held`), is told so once the code
  // was right, and never before; to delete their sign-in, a code is enough. (A code from before it was turned on, one sent anyway, or the reviewers' fixed one.)
  const iat = r.body.iat, at = r.body.in;
  const stands = only ? '' : await standing(env, { ah, email, tid: at && at.tid, invited: r.body.invitations.map(i => i.tid), purpose });
  if (stands) { if (purpose !== 'forget') refuse(...(stands === 'held' ? ['removed', { why: 'held' }] : ['sso-only'])); only = 'forget'; onlyWhy = stands; }
  const aat = iat, days = await sessionFor(env, at && at.tid); // (aat: this is a real sign-in; via: how, B6 A3)
  return issue(env, ctx, { ah, did, kind: dev.kind, it, only, onlyWhy, iat, aat, at, via: reviewer(env, email) ? 'trusted' : 'code', days, email, invitations: r.body.invitations });
}
// POST /org/auth/refresh { token, at, sig }: the device signs 'vdex-org auth v1\n' + canon({ token, at }).
export async function authRefresh(request, env) {
  const b = await readJson(request), v = typeof b.token === 'string' ? await readToken(env, b.token) : null;
  if (!v || v.only) refuse('unauthorised'); // (`only`: a sign-in for one action. It is not renewed: the new token would be a whole one, B6)
  const sso = v.via === 'sso'; if (sso !== (typeof v.tid === 'string')) refuse('unauthorised'); // (a company's sign-in names its team, and no other does)
  await notBanned(env, v);
  const r = await mailbox(env, v.ah, 'refresh', { did: v.did, iat: v.iat, token: b.token, at: b.at, sig: b.sig });
  if (r.status !== 200) refuse(r.body.error === 'removed' ? 'removed' : 'unauthorised');
  // The last real sign-in is copied from the old token and never moved (one from before B6 has none: its `iat` stands
  // for it), and so are how it was made (`via`), the address's domain (`dom`), the one team a company's sign-in is good
  // for (`tid`) and the length its company sent (`cd`). Past its session, no renewal. A company's sign-in is held to that length,
  // or to its own team's, and is over once the address is in another team.
  if (sso && r.body.in && r.body.in.tid !== v.tid) refuse('unauthorised');
  const aat = Number.isSafeInteger(v.aat) ? v.aat : v.iat, own = await sessionFor(env, sso ? v.tid : r.body.in && r.body.in.tid), days = sso ? ssoDays(v.cd, own) : own, exp = endOf(r.body.iat, aat, days);
  if (!Number.isSafeInteger(aat) || !(exp > now())) refuse('unauthorised', { why: 'session' });
  return reply({ token: await signToken(env, { ah: v.ah, did: v.did, kind: v.kind, ...(cleanTag(v.it) ? { it: v.it } : {}), iat: r.body.iat, exp, aat, ...(typeof v.via === 'string' ? { via: v.via } : {}), ...(typeof v.dom === 'string' ? { dom: v.dom } : {}), ...(sso ? { tid: v.tid, ...(v.cd !== undefined ? { cd: v.cd } : {}) } : {}), jti: randomId(9) }), exp, aat, days });
}
// The link in an invitation email. GET shows one button and changes nothing; POST is the button.
export async function noInvites(request, env) {
  const url = new URL(request.url);
  const k = request.method === 'GET' ? url.searchParams.get('k') : new URLSearchParams(await readText(request, 4096)).get('k');
  const v = k ? await readTicket(env, 'no-invites', k) : null;
  if (!v || typeof v.ah !== 'string') refuse('not-found');
  if (request.method === 'GET') return plainPage(200, 'Vdex invitations', `<h1>Invitations to teams on Vdex</h1><p>Press the button and this email address will not be invited to a team on Vdex again.</p><form method="post" action="/org/no-invites"><input type="hidden" name="k" value="${k.replace(/[^A-Za-z0-9._-]/g, '')}"><button type="submit">Don't invite this address again</button></form>`);
  await mailbox(env, v.ah, 'no-invites', {});
  return plainPage(200, 'Vdex invitations', '<h1>This address will not be invited again.</h1><p>If you change your mind, sign in on the join screen of Vdex with this address.</p>');
}

/* ------------------------------------------------ signed-in routes ------------------------------------------------ */
// A token made before its address's floor (Delete my organisation sign-in, a removal) is void: the routes that start
// something for the address ask its mailbox first, as GET /org/me does.
async function live(env, auth) { const r = await mailbox(env, auth.ah, 'peek', { iat: auth.iat }); if (r.status !== 200) refuse('unauthorised'); }
// GET /org/me → { ah, in?, invitations, trial }. A company's sign-in is told of its own team alone, and nothing of a
// trial (B6): the company is told of no other team through it.
export async function me(request, env, ctx, auth) {
  const r = await mailbox(env, auth.ah, 'peek', { iat: auth.iat });
  if (r.status !== 200) refuse('unauthorised');
  if (auth.tid !== undefined) { const own = r.body.in && r.body.in.tid === auth.tid ? r.body.in : null; return reply({ ah: auth.ah, ...(own ? { in: { tid: own.tid, mid: own.mid, role: own.role } } : {}), invitations: r.body.invitations.filter(i => i.tid === auth.tid) }); }
  const mark = r.body.th ? await trialbox(env, r.body.th, 'trial-peek', {}) : null, at = r.body.in;
  return reply({ ah: auth.ah, ...(at ? { in: { tid: at.tid, mid: at.mid, role: at.role } } : {}), invitations: r.body.invitations, trial: mark && mark.body.trial === 'used' ? 'used' : 'free' });
}
// POST /org/auth/forget { code }: Delete my organisation sign-in. What stays is the trial mark, and nothing else.
export async function authForget(request, env, ctx, auth) {
  const b = await readJson(request);
  const r = await mailbox(env, auth.ah, 'forget', { ah: auth.ah, iat: auth.iat, did: auth.did, code: String(b.code || '').replace(/\D/g, '') });
  if (r.status !== 200) refuse(['in-team', 'code', 'tries', 'unauthorised'].includes(r.body.error) ? r.body.error : 'server');
  return reply({ ok: true, kept: ['trial-mark'] });
}
// The Meter's answer to a trial-peek, kept a minute in each running copy of the Worker for each requester's tags:
// the check is only shown before a start, and may be asked again and again, while the one Meter must not sit on that
// path (§10.6). The start itself asks the Meter, exactly (team.mjs).
const peeked = new Map();
async function trialRoom(env, tags) {
  const key = tags.join('|'), t = now(), r = peeked.get(key);
  if (r && t - r.at >= 0 && t - r.at < limit('trialPeekMs', 60e3)) return r.trial;
  const room = await meter(env, 'trial-peek', { tags }), trial = room.status === 200 && room.body.trial === 'free' ? 'free' : 'full';
  if (room.status === 200) { if (peeked.size > 20000) peeked.clear(); peeked.set(key, { at: t, trial }); }
  return trial;
}
// POST /org/teams/check → { trial: 'free' | 'used' | 'full', apps }.
export async function teamsCheck(request, env, ctx, auth, who) {
  if (!(await betaListed(env, auth.ah))) refuse('beta');
  const r = await mailbox(env, auth.ah, 'peek', { iat: auth.iat });
  if (r.status !== 200) refuse('unauthorised');
  if (r.body.in) refuse('other-team');
  const mark = r.body.th ? await trialbox(env, r.body.th, 'trial-peek', {}) : null;
  let trial = !mark || mark.body.trial === 'used' ? 'used' : 'free';
  if (trial === 'free') trial = await trialRoom(env, await trialTags(env, who));
  return reply({ trial, apps: appsOf(env) });
}
// POST /org/teams { genesis, bundle, wraps, terms, email? } → 201 { tid, billing }; the same genesis again → 200.
export async function teamsStart(request, env, ctx, auth, who) {
  const b = await readJson(request, 256 * 1024);
  // Starting a team in the Play and iPhone apps is off until the owner switches it on (decision 1).
  if ((auth.kind === 'play' || auth.kind === 'ios') && appsOf(env) !== 'on') refuse('apps');
  if (!(await betaListed(env, auth.ah))) refuse('beta');
  await live(env, auth);
  await notBanned(env, auth);
  if (!ORG_TERMS_ACCEPTED.includes(b.terms)) refuse('terms');
  if (!isObj(b.genesis)) refuse('bad-request');
  let tid; try { tid = 't_' + (await hashOf(b.genesis)).slice(0, 22); } catch { refuse('bad-request'); }
  return pass(await team(env, tid, 'start', { x: forTeam(auth, tid, { tags: await trialTags(env, who) }), b }));
}
// POST /org/join { tid, mid, req, email? } → { state }. GET /org/join[?tid=] → { state, log?, wraps? }. A company's
// sign-in asks for its own team alone (`forbidden` for another named; none but its own is looked at, B6).
export async function join(request, env, ctx, auth, who) {
  const url = new URL(request.url);
  if (request.method === 'POST') {
    const b = await readJson(request);
    if (typeof b.tid !== 'string' || !/^t_[A-Za-z0-9_-]{22}$/.test(b.tid)) refuse('bad-request');
    if (auth.tid !== undefined && b.tid !== auth.tid) refuse('forbidden');
    joinLimit(who, false);
    await live(env, auth);
    await notBanned(env, auth);
    const r = await team(env, b.tid, 'join', { x: forTeam(auth, b.tid), b });
    if (r.status === 200 && r.body.fresh) joinLimit(who, true); // a repeat is no new request
    if (r.status === 200) delete r.body.fresh;
    return pass(r);
  }
  const from = Number(url.searchParams.get('from')) || 0; let tids = [url.searchParams.get('tid')].filter(t => t && /^t_[A-Za-z0-9_-]{22}$/.test(t));
  if (auth.tid !== undefined && tids.some(t => t !== auth.tid)) refuse('forbidden');
  if (!tids.length) {
    const box = await mailbox(env, auth.ah, 'peek', { iat: auth.iat });
    if (box.status !== 200) refuse('unauthorised');
    tids = [...(box.body.in ? [box.body.in.tid] : []), ...box.body.invitations.map(i => i.tid)].filter(t => auth.tid === undefined || t === auth.tid).slice(0, 6);
  }
  // (a team that knows this device but refuses it, its session length run out or its Vdex too old to read the log: that
  // answer, so the device is told why; B6. After every one was asked: another that has invited them may let them in)
  let why = null;
  for (const tid of tids) { const r = await team(env, tid, 'joinState', { x: forTeam(auth, tid), b: { from } }); if (r.status === 200) return pass(r); if (!why && r.body && ['unauthorised', 'proto', 'expired'].includes(r.body.error)) why = r; }
  return why ? pass(why) : no('not-invited');
}
