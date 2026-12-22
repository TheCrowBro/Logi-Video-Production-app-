// Vdex for Organisations, the server: setting up a team's company sign-in (B6; docs/organisations-design.md §12.11): what
// an admin saves, tests and turns on. The sign-in itself is sso.mjs, the protocol oidc.mjs. Team kv:
//   sso, ssoNext  the setup that is live, and the draft beside it: { provider, issuer, clientId, tenant?, hd?, org?,
//                 connection?, auth?, cfg, secret (sealed), meta, metaAt, secretEnds?, testedAt, testedBy, at, by, sig,
//                 used?, saml? … (SAML's own fields: saml.mjs) }. Before the first save a draft is { provider, cfg, at, by, sig }: its redirect address is wanted
//                 while the provider's own app is being made. `at`, `by`, `sig`: the last signed act on it. `used`: a test
//                 with its `cfg` has passed once
//   ssoTest       the last test of either: { s (the hash of its state), slot, v (setupHash of what was tested), mid, did,
//                 exp, at?, email? (sealed), days?, aat? (when that account signed in there), why? }.
//                 It passed if it has `at` and no `why`
//   ssoFail       why the live one stopped working: { at (since when), why }
//   daily         (the day's counts, team.mjs) `ssoOn`: emails that it was turned on or off; `ssoFail`: the admins were told
//                 today that it stopped working
//   jwks:<…>      its provider's public keys, as oidc.mjs keeps them
//
// And in `tickets`, kind `ssotest`: every test started lately, by the hash of its state, so that its answer is known for a
// test's also once another test, or another setup, has taken its place.
//
// A SAML draft is tested twice, by the same person: ssoTest keeps `first`: { v, ah, k } of the first good one (whose address
// and whose account there, both scrambled), and only a second with the same account counts as tested. A provider that gives
// a new identifier every time passes once, and would then stop everybody at their second sign-in. After one that differs
// both begin again, so what has been put right there meanwhile passes with the next two.
//
// Two slots, so that a new secret or another provider is tried while people go on signing in with the live setup. What
// waits on the provider is done outside the team's queue, and its result is written inside it after everything has been
// checked again. Making, saving, testing and turning on need Enterprise; signing in, turning off, removing and unlinking
// do not (B6, A4).
//
// For sso.mjs (methods of the Team object, team.mjs adds them to its prototype):
//   ssoLive()                 the setup that signs people in now, or null
//   ssoTried()                …and somebody has got in since who may sign for the company last changed (SAML: saml.mjs `fresh`)
//   ssoSecret(rec)            the client secret of a setup, opened
//   ssoAges(rec)              → { maxAge, oldest } in seconds, for startFlow()
//   ssoPick(state)            the setup an answer is for: { test, slot, rec }; `rec` null: it is there no longer
//   ssoTested(state, result)  a test's answer: { email, days, aat, k (subOf; SAML's) } or { why } → '' or why it does not count
//   ssoBroken(rec, why), ssoWorks(rec)   the live setup's provider refused Vdex or could not be reached; and answered well
//   ssoRecent(me, x, days)    whether it worked on this admin's device in the last hour, and still does (policy.mjs asks)
//   ssoKeys()                 the `cache` of finishFlow()       ssoFreshen()  its addresses read again once a day
import { SESSION, FRAMES, SSO, TIMES } from '../../js/org/proto.js';
import { b64u, canon, sha256, utf8, verify as verifySig } from '../../js/org/keys.js';
import { now, DAY, conf, limit, untilTomorrow, refuse, ahOf, linkSet, sealText, openText } from './secrets.mjs';
import { cleanSetup, discover, newCfg, redirectUri, sealSecret, openSecret, secretOk, startFlow, jwksKey, SsoError } from './oidc.mjs';
import { auth0 } from './auth0.mjs';
import { hooks } from './index.mjs';
import { ssoDays, sessionEnd } from './policy.mjs';

const TESTED_FOR = DAY, META_FOR = DAY; // a test counts for turning on this long; the provider's document is read again after this long
const MAILS_DAY = 3; // emails a day that say it was turned on or off; the last word of a busier day goes the day after
const BROKEN = ['client-refused', 'unreachable']; // what is wrong with the setup itself, and an admin can put right
const SIG = /^[A-Za-z0-9_-]{86}$/;
const isInt = v => Number.isSafeInteger(v), isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const hash = async text => b64u.enc(await sha256(utf8(text)));
const pick = (o, names) => Object.fromEntries(names.filter(k => o[k] !== undefined && o[k] !== null).map(k => [k, o[k]]));

// What a setup is, for "was exactly this tested?": everything that decides where a person is sent and what is taken from
// there. Not its provider's document, which is read again each day, nor the marks of the test and the admin.
const IS = ['provider', 'issuer', 'clientId', 'tenant', 'hd', 'org', 'connection', 'auth', 'cfg', 'secret'], IS_SAML = ['signIn', 'entity', 'bind', 'cert', 'url', 'key'];
export const setupHash = async rec => (await hash(canon({ ...pick(rec, IS), ...(rec.saml ? { saml: pick(rec.saml, IS_SAML) } : {}) }))).slice(0, 22);
// Vdex's own client at a provider that has one for all teams, from the Worker's settings, or null. Never kept in a setup,
// nor taken from what an admin typed.
export function vdexClient(env, provider) {
  if (provider === 'auth0') { const a = auth0(env); return a ? { clientId: a.clientId, secret: a.secret, issuer: a.issuer } : null; } // (SAML)
  if (provider !== 'google') return null;
  const clientId = String(conf(env, 'ORG_GOOGLE_CLIENT_ID') || '').trim(), secret = String(conf(env, 'ORG_GOOGLE_CLIENT_SECRET') || '').trim();
  return clientId && secretOk(secret) ? { clientId, secret } : null;
}
const OWN = ['google', 'auth0']; // the providers Vdex has a client of its own at
// Whether a saved setup can be used at all: for one of those, only while Vdex's client is there and is the one it was saved
// with. (For SAML that is also the one switch for the day Auth0 fails: without its settings everyone has emailed codes.)
const usable = (env, rec) => { if (!OWN.includes(rec.provider)) return true; const c = vdexClient(env, rec.provider); return !!c && c.clientId === rec.clientId && (c.issuer === undefined || c.issuer === rec.issuer); };
// The provider's document, for any setup: Auth0 may answer at an address of Vdex's own (auth0.mjs `signin`).
export const metaOf = (env, rec) => discover(rec, rec.provider === 'auth0' ? { ours: (auth0(env) || {}).signin } : {});
// "Sign in again" and "another account", as each provider understands them (oidc.mjs startFlow `prompt`). Google never
// signs a person in again when asked; its list of accounts is the nearest it has.
export const promptOf = (provider, again) => (again === 'fresh' ? (provider === 'google' ? 'select_account' : 'login') : again === 'other' ? (provider === 'google' || provider === 'entra' ? 'select_account' : 'login') : '');
// Where a sign-in, or a test, may be sent back to (sso.mjs goBack()): Vdex's own page for the web and Android; the desktop
// app's own address on that computer, by its `port`; or the iPhone app's own kind of address. The last two only for a
// device of that kind, which is part of what it signs.
export const backOk = ({ back, port }, kind) => (back === 'desktop' ? kind === 'desktop' && isInt(port) && port >= 1024 && port <= 65535 : port === undefined && (back === 'web' || back === 'android' || (back === 'ios' && kind === 'ios')));
// The company's own address behind Auth0, for a person to be told where they are going (SAML), or null.
export const goesTo = rec => (rec.saml ? new URL(rec.saml.signIn).host : null);
const same = (a, b) => !!a && !!b && a.provider === b.provider && a.issuer === b.issuer && a.clientId === b.clientId;
// What each `do` carries beside at, sig and act; and what a saved setup may say, by its provider.
const DO = { draft: ['provider'], save: ['issuer', 'clientId', 'secret', 'tenant', 'hd', 'auth', 'secretEnds', 'saml'], renew: ['saml'], back: [], on: ['v'], off: [], discard: [], clear: [], unlink: ['mid'] };
const SAYS = { okta: ['issuer', 'clientId', 'auth'], oidc: ['issuer', 'clientId', 'auth'], entra: ['tenant', 'clientId', 'auth'], google: ['hd'], auth0: [] };
// SAML's settings, as they come: only these, each a text. What is in them is saml.mjs's to look at.
const samlish = v => isObj(v) && Object.keys(v).length > 0 && Object.entries(v).every(([k, s]) => ['url', 'pick', 'signIn', 'cert', 'entity', 'bind'].includes(k) && typeof s === 'string' && s.length <= 32768);
const typeOk = (k, v) => (k === 'saml' ? samlish(v) : typeof v === (k === 'secretEnds' ? 'number' : 'string'));
const no = why => refuse('bad-request', { why });

export const ssoSetupOps = {
  // GET  /t/:t/sso, an admin's device → { ent, strict, domains, google, saml, live, next, test, fail, links, recent }, never a secret.
  // `google`, `saml`: whether Vdex has a client there. A SAML setup has `saml` (samlPub()) and neither `issuer`, `clientId` nor `redirect`.
  // `recent`: company sign-in has worked on this device in the last hour, which "company sign-in only" asks for (ssoRecent()).
  // `next.v` says which setup the draft is; `on` brings it back, so what is turned on is what the admin saw and nothing else.
  // POST { do, …, at, sig, act? } (above), signed by the admin's device with the purpose `policy` over
  //      { t, sso: { do, …, secret: its hash, saml: { …, cert: its hash } }, at }. `save`, `renew` and `back` of SAML's: saml.mjs; `renew` may leave
  //      `saml` out, to give Auth0 again what it has not said it has, and answers `same: true` beside the rest when nothing was changed.
  //      { do: 'test', device, back, port?, at, proof, email?, again?, live? } is not:
  //      its `proof` is a sign-in's (sso.mjs), and it answers { url, host, to? } as start does. Every other answers as GET does.
  // Refusals: `enterprise`, `strict-needed`, `domain-proof` (none stands), `not-ready` (Vdex has no client at that
  // provider), `conflict` (changed meanwhile: also a draft that is not the one `on` names), `sso-only` with why `on` (off
  // and clear, while company sign-in only is signed on), and `bad-request` with `why`: one of oidc.mjs WHY, `secret` (it
  // must be typed), `provider`, `test` (not tested, or too long ago, or changed since).
  async op_sso(b, x) {
    const me = this.count(this.admin(x)); if (b.do === undefined) return this.ssoPub(me, x);
    this.notEnding();
    if (b.do === 'test') return this.serial(() => this.ssoTry(b, this.admin(x)));
    if (typeof b.do !== 'string' || !own(DO, b.do) || Object.keys(b).some(k => !['do', 'at', 'sig', 'act', ...DO[b.do]].includes(k)) || DO[b.do].some(k => b[k] !== undefined && !typeOk(k, b[k]))) refuse('bad-request');
    if (b.saml && DO.save.some(k => k !== 'saml' && b[k] !== undefined)) refuse('bad-request');
    await this.ssoSigned(b, me);
    let more = {};
    if (b.do === 'renew') more = await this.samlRenew(b, x);
    else if (b.do === 'back') await this.samlBack(b, x);
    else if (b.do === 'save') await (this.samlSaves(b) ? this.samlSave(b, x) : this.ssoSave(b, x));
    else await this.serial(async () => {
      const still = this.ssoStill(b, x);
      await this['sso_' + b.do](b, still);
      if (this.actTake) this.actTake(b.act, null, still.did);
    });
    if (['draft', 'on', 'off', 'discard', 'clear'].includes(b.do)) this.state.waitUntil(this.samlSync()); // (a setup may be gone)
    this.ssoTell('setup', me.did);
    return { ...(await this.ssoPub(me, x)), ...more };
  },
  // Whether a save is of SAML's settings. They go into a SAML draft and nowhere else: the live setup's are changed with
  // `renew`, and no other provider's draft takes them, nor this one theirs.
  samlSaves(b) {
    const n = this.kv('ssoNext'), base = n || this.kv('sso'), is = !!base && base.provider === 'auth0'; if (!b.saml && !is) return false;
    this.ssoEnt(); if (!n) refuse('not-found'); if (!b.saml || !is) no('setup');
    return true;
  },
  // Each save asks an address an admin typed: not a stream of them. → the time now.
  ssoRest() {
    const every = limit('ssoAskMs', 2000), t = now();
    if (this.ssoAsked !== undefined && t >= this.ssoAsked && t - this.ssoAsked < every) refuse('busy', { retry: every - (t - this.ssoAsked) });
    return (this.ssoAsked = t);
  },
  // The device's word: its own, for this team and now.
  async ssoSigned(b, me) {
    if (!isInt(b.at) || typeof b.sig !== 'string' || !SIG.test(b.sig)) refuse('bad-request');
    const said = pick(b, ['do', ...DO[b.do]]); if (said.secret !== undefined) said.secret = await hash(said.secret);
    if (said.saml !== undefined && said.saml.cert !== undefined) said.saml = { ...said.saml, cert: await hash(said.saml.cert) };
    if (!(await verifySig(me.sign, 'policy', { t: this.tid, sso: said, at: b.at }, b.sig))) refuse('forbidden');
    if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
  },
  // Asked in the queue, just before anything is written: still an admin's device, of a team that goes on, and a word
  // later than the last one kept.
  ssoStill(b, x) {
    const me = this.admin(x); this.notEnding();
    for (const slot of ['sso', 'ssoNext']) { const r = this.kv(slot); if (r && !(b.at > r.at)) refuse('replay'); }
    return me;
  },
  ssoEnt() { if (!hooks.isEnterprise(this.face())) refuse('enterprise'); },
  // What company sign-in rests on: each new device let in by an admin, and a domain the team has proven (for Google, the
  // very one its setup names).
  ssoMay(hd) {
    if (this.log().admit !== 'strict') refuse('strict-needed');
    if (!this.provenDomains().length || (hd && !this.ssoProven(hd))) refuse('domain-proof');
  },
  ssoProven(domain) { return this.provenDomains().some(d => d.domain === domain); },
  ssoNames() { return this.provenDomains().map(d => d.domain); },
  // The proven domains that a setup can sign people in at: all of them, but for Google only the one it names, as an account
  // of any other is refused (oidc.mjs `other-company`). Its people sign in with the company, and the others with a code.
  ssoReach(rec = this.ssoLive()) { return this.ssoNames().filter(d => !rec || rec.provider !== 'google' || d === rec.hd); },
  // The other admins' open Vdex: the policy or the setup is not what their card shows. It says nothing, and only reads again.
  ssoTell(what, did) { this.broadcast({ t: FRAMES.domainNotice, domain: '', what }, a => a.admin && a.did !== did); },
  ssoDrop(slot) { this.put(slot, null); const t = this.kv('ssoTest'); if (t && t.slot === slot) this.put('ssoTest', null); },

  /* --------------------------------------------- what an admin does --------------------------------------------- */
  // A provider is chosen: the draft has its redirect address from now on. The same one again changes nothing.
  async sso_draft(b, me) {
    this.ssoEnt();
    if (!own(SAYS, b.provider)) no('provider');
    const client = vdexClient(this.env, b.provider); if (OWN.includes(b.provider) && !client) refuse('not-ready');
    await this.rid(true); // (the state of every sign-in names the team by it)
    const n = this.kv('ssoNext'); if (n && n.provider === b.provider) return;
    if (b.provider === 'auth0') return this.samlDraft(b, me);
    this.ssoDrop('ssoNext');
    this.put('ssoNext', { provider: b.provider, cfg: await newCfg(b.provider, client ? client.clientId : ''), at: b.at, by: me.did, sig: b.sig });
  },
  // A redirect address stands for one app at one provider: once a sign-in through it has worked it is never given to
  // another. Until then a typing mistake put right keeps the address the admin has already pasted there.
  async ssoCfg(rec, n, live) {
    if (rec.provider === 'google') return newCfg('google', rec.clientId);
    if (same(rec, live)) return live.cfg;
    if (n && n.provider === rec.provider && !(live && live.cfg === n.cfg) && (!n.used || same(rec, n))) return n.cfg;
    return newCfg(rec.provider);
  },
  async ssoSave(b, x) {
    const slots = () => [this.kv('ssoNext'), this.kv('sso')], print = l => JSON.stringify(l.map(r => (r ? [r.at, r.cfg] : null)));
    const [n, live] = slots(), base = n || live, seen = print([n, live]);
    this.ssoEnt(); if (!base) refuse('not-found');
    const p = base.provider, client = vdexClient(this.env, p);
    if (!own(SAYS, p)) no('provider');
    if (p === 'google' && !client) refuse('not-ready');
    if (b.secret !== undefined && (p === 'google' || !secretOk(b.secret))) no('secret');
    if (['issuer', 'clientId', 'tenant', 'hd', 'auth'].some(k => b[k] !== undefined && !SAYS[p].includes(k))) no(b.clientId !== undefined && p === 'google' ? 'client' : 'setup');
    if (b.secretEnds !== undefined && !(isInt(b.secretEnds) && b.secretEnds > 0 && b.secretEnds < now() + 20 * 365 * DAY)) no('setup');
    this.ssoMay();
    let rec, meta, t;
    try {
      rec = await cleanSetup({ provider: p, ...pick(b, SAYS[p]), ...(client ? { clientId: client.clientId } : {}) }, { isProvenDomain: d => this.ssoProven(d) });
      // A secret is kept without being typed again only for the very app it was made for: never sent to another issuer.
      const from = b.secret === undefined && !client ? [n, live].find(r => r && r.secret && same(rec, r)) : null;
      if (b.secret === undefined && !client && !from) no('secret');
      rec.secret = client ? null : from ? from.secret : await sealSecret(this.env, this.tid, b.secret);
      if (b.secretEnds !== undefined) rec.secretEnds = b.secretEnds; else if (from && from.secretEnds) rec.secretEnds = from.secretEnds;
      t = this.ssoRest();
      meta = await metaOf(this.env, rec);
    } catch (e) { if (e instanceof SsoError) no(e.why); throw e; }
    await this.serial(async () => {
      const me = this.ssoStill(b, x); this.ssoEnt(); this.ssoMay(rec.hd);
      const [n2, live2] = slots(); if (print([n2, live2]) !== seen) refuse('conflict');
      const cfg = await this.ssoCfg(rec, n2, live2), used = [n2, live2].some(r => r && r.used && r.cfg === cfg);
      await this.rid(true);
      this.ssoDrop('ssoNext');
      this.put('ssoNext', { ...rec, cfg, meta, metaAt: t, ...(used ? { used: 1 } : {}), at: b.at, by: me.did, sig: b.sig });
      if (this.actTake) this.actTake(b.act, null, me.did);
    });
  },
  // A sign-in that lets nobody in: it shows that the setup works, and who it says somebody is.
  async ssoTry(b, me) {
    this.ssoEnt(); this.notEnding();
    if (Object.keys(b).some(k => !['do', 'device', 'back', 'port', 'at', 'proof', 'email', 'again', 'live'].includes(k)) || !isObj(b.device) || !isInt(b.at) || typeof b.proof !== 'string' || !SIG.test(b.proof) || !backOk(b, b.device.kind)
      || (b.email !== undefined && (typeof b.email !== 'string' || !/^[\x21-\x7e]{3,254}$/.test(b.email))) || ![undefined, '', 'fresh', 'other'].includes(b.again)) refuse('bad-request');
    const at = me.st.members[me.mid].devices[me.did], d = { did: me.did, sign: at.sign, dh: at.dh, kind: b.device.kind }, email = b.email || '', again = b.again || '';
    if (b.device.did !== d.did || b.device.sign !== d.sign || b.device.dh !== d.dh) refuse('forbidden');
    if (!(await verifySig(d.sign, 'sso', { email, did: d.did, at: b.at, back: b.back, kind: d.kind, again }, b.proof))) refuse('forbidden');
    if (Math.abs(b.at - now()) > TIMES.clockSkewMs) refuse('clock');
    const slot = b.live !== true && (this.kv('ssoNext') || {}).meta ? 'ssoNext' : 'sso', rec = this.kv(slot);
    if (!rec || !rec.meta) refuse('not-found');
    if (!usable(this.env, rec)) refuse('not-ready');
    let flow; try { flow = await startFlow(this.env, { rid: await this.rid(true), setup: rec, meta: rec.meta, device: d, back: b.back, port: b.port, email, prompt: promptOf(rec.provider, again), ...(await this.ssoAges(rec)) }); } catch (e) { if (e instanceof SsoError) refuse('bad-request', { why: e.why }); throw e; }
    const v = await setupHash(rec), was = this.kv('ssoTest'), first = was && was.v === v ? was.first : null; // (the first of SAML's two)
    this.put('ssoTest', { s: await hash(flow.state), slot, v, mid: me.mid, did: me.did, exp: flow.exp, ...(first ? { first } : {}) });
    this.sql.exec("DELETE FROM tickets WHERE kind = 'ssotest' AND exp <= ?", now()); this.sql.exec("INSERT OR REPLACE INTO tickets VALUES (?, 'ssotest', ?, 0)", 'ssotest:' + (await hash(flow.state)), flow.exp);
    if (slot === 'sso') this.state.waitUntil(this.ssoFreshen());
    const to = goesTo(rec); return { url: flow.url, host: new URL(flow.url).host, ...(to ? { to } : {}) };
  },
  async sso_on(b, me) {
    const n = this.kv('ssoNext'), t = now(); this.ssoEnt(); if (!n || !n.meta) refuse('not-found');
    if (b.v === undefined) refuse('bad-request'); if (b.v !== (await setupHash(n))) refuse('conflict');
    this.ssoMay(n.hd);
    if (!usable(this.env, n)) refuse('not-ready');
    if (!n.testedAt || t - n.testedAt > TESTED_FOR) no('test');
    const ls = await linkSet(n), keys = await jwksKey(n.issuer), test = this.kv('ssoTest'); // (from here nothing waits until all of it is written)
    this.put('sso', { ...n, ...(n.provider === 'auth0' ? { lived: true } : {}), at: b.at, by: me.did, sig: b.sig }); this.put('ssoNext', null); this.put('ssoFail', null);
    if (test) { if (test.slot === 'ssoNext') this.put('ssoTest', { ...test, slot: 'sso' }); else this.put('ssoTest', null); }
    this.sql.exec('DELETE FROM sso_ids WHERE ls != ?', ls); this.sql.exec("DELETE FROM kv WHERE k LIKE 'jwks:%' AND k != ?", keys); // (another provider's, or another app's: everybody links again)
    await this.ssoMailed('sso-on', { provider: n.provider, domains: this.ssoReach(n) });
  },
  // Off, and ready to be turned on again: it takes the draft's place, still tested; but one that had stopped working is to
  // be tested first, or off and on again would make it look sound. So is a SAML one whose certificate nobody has got in with
  // yet (`fresh`), and one that Auth0 may not have as it is here (`open`) is to be saved again.
  async sso_off(b, me) {
    this.ssoStays(); const live = this.kv('sso'); if (!live) return;
    const { testedAt, testedBy, fresh, open, was, last, ...rest } = live, failed = !!(this.kv('ssoFail') || fresh || open); void was; void last;
    if (open) delete rest.meta;
    this.ssoDrop('ssoNext'); this.put('ssoNext', { ...rest, ...(failed ? {} : { testedAt, testedBy }), at: b.at, by: me.did, sig: b.sig }); this.put('sso', null); this.put('ssoFail', null);
    const test = this.kv('ssoTest'); if (test) this.put('ssoTest', failed ? null : { ...test, slot: 'ssoNext' });
    await this.ssoMailed('sso-off', { provider: live.provider, domains: this.ssoReach(live) });
  },
  // Not while "company sign-in only" is signed on (policy.mjs): the admin's device turns that off first.
  ssoStays() { if (this.ssoSwitched()) refuse('sso-only', { why: 'on' }); },
  sso_discard() { this.ssoDrop('ssoNext'); if (!this.kv('sso')) this.sql.exec("DELETE FROM kv WHERE k LIKE 'jwks:%'"); },
  // Everything of it, but the routing number (the staff list's address uses it too).
  async sso_clear() {
    this.ssoStays(); const live = this.kv('sso'), mails = this.kv('ssoMails'); this.ssoForget(); this.put('ssoMails', mails); // (the day's count of codes stands)
    this.sql.exec('DELETE FROM sso_ids'); this.sql.exec('DELETE FROM ssoback');
    if (live) await this.ssoMailed('sso-off', { provider: live.provider, domains: this.ssoReach(live) });
  },
  // The primary admin has the last word of these two by email: one still waiting is replaced, and past the day's few the
  // last one waits for tomorrow, so that turning it on and off over and over takes no other notice's place in the day.
  async ssoMailed(kind, data) {
    const d = this.daily(), n = d.ssoOn || 0, full = n >= limit('ssoMailsTeamDay', MAILS_DAY); if (!full) { d.ssoOn = n + 1; this.put('daily', d); }
    this.sql.exec("DELETE FROM mailq WHERE kind IN ('sso-on', 'sso-off', 'saml-ends')"); // (the last: another certificate is in use now, or none)
    await this.mailAdmin(kind, data, full ? now() + untilTomorrow() + 60e3 : now());
  },
  sso_unlink(b, me) { const m = own(me.st.members, b.mid || '') ? me.st.members[b.mid] : null; if (!m) refuse('not-found'); this.ssoUnlink(m.ah); },

  // What an admin's device sees.
  async ssoPub(me, x) {
    const st = this.log(), t = this.kv('ssoTest'), f = this.kv('ssoFail'), mids = new Map(Object.keys(st.members).filter(m => st.members[m].state !== 'gone').map(m => [st.members[m].ah, m]));
    const live = this.kv('sso'), next = this.kv('ssoNext'), v = next && next.meta ? await setupHash(next) : '';
    const seen = (r, slot) => (r ? { ...pick(r, ['provider', ...(r.provider === 'auth0' ? [] : ['issuer', 'clientId']), 'tenant', 'hd', 'auth', 'secretEnds', 'testedAt', 'testedBy', 'at', 'by', 'sig']), ...(r.provider === 'auth0' ? { saml: this.samlPub(r, slot) } : { redirect: redirectUri(r.cfg) }), secret: !!r.secret, saved: !!r.meta } : null);
    // (who can sign in through the setup in use, or, while it is off, the one that would be turned on again: links kept in case a certificate is put back are not of it)
    const of = live || (v ? next : null), ls = of ? await linkSet(of) : '';
    const links = this.all('SELECT ah, MIN(at) AS at, MAX(seen) AS seen, days FROM sso_ids WHERE ls = ? GROUP BY ah', ls).filter(r => mids.has(r.ah)).map(r => ({ mid: mids.get(r.ah), at: r.at, seen: r.seen, days: r.days }));
    const test = t ? { live: t.slot === 'sso', by: t.did, exp: t.exp, ...pick(t, ['at', 'days', 'why']), ...(t.email ? { email: await openText(this.env, t.email) } : {}) } : null;
    return { ent: !!hooks.isEnterprise(this.face()), strict: st.admit === 'strict', domains: this.ssoNames(), google: !!vdexClient(this.env, 'google'), saml: !!vdexClient(this.env, 'auth0'), live: seen(live, 'sso'), next: next ? { ...seen(next, 'ssoNext'), ...(v ? { v } : {}) } : null, test, fail: f ? { at: f.at, why: f.why } : null, links, recent: await this.ssoRecent(me, x, this.sessionDays()) };
  },

  /* ----------------------------------------------- for the sign-in ----------------------------------------------- */
  // The setup that signs people in now, or null: none, or one Vdex's own client at that provider is not there for. It
  // says nothing of the domains, which are asked beside it.
  ssoLive() {
    const r = this.exists() ? this.kv('sso') : null;
    return r && usable(this.env, r) ? r : null;
  },
  ssoTried() { const r = this.ssoLive(); return !!r && !r.fresh; },
  async ssoSecret(rec) { const c = vdexClient(this.env, rec.provider); return c ? c.secret : rec.secret ? openSecret(this.env, this.tid, rec.secret) : null; },
  // How lately a person is asked to have signed in at their company: half the shortest session in play (the team's, and
  // every one the company sent with a link of this set), so that signing in again always moves the session on, and the
  // address says nothing of one person. What is taken is longer (`oldest`): sso.mjs judges it by the person's own.
  async ssoAges(rec) {
    const least = (this.one('SELECT MIN(days) AS d FROM sso_ids WHERE ls = ?', await linkSet(rec)) || {}).d;
    return { maxAge: Math.floor(Math.min(this.sessionDays(), isInt(least) && least > 0 ? least : Infinity) * 43200), oldest: SESSION.claimMax * 86400 };
  },
  // Found by the state itself and not by the address it came to, which a draft with a new secret shares with the live one.
  async ssoPick(state) {
    const s = await hash(String(state)), t = this.exists() ? this.kv('ssoTest') : null;
    if (!t || t.s !== s) { // (a test whose place was taken lets nobody in either)
      const old = this.exists() && !!this.one("SELECT id FROM tickets WHERE id = ? AND kind = 'ssotest'", 'ssotest:' + s);
      return old ? { test: true, slot: 'sso', rec: null } : { test: false, slot: 'sso', rec: this.ssoLive() };
    }
    const rec = this.kv(t.slot); return { test: true, slot: t.slot, rec: rec && rec.meta && (await setupHash(rec)) === t.v ? rec : null };
  },
  // A test writes this and nothing else: no session, no link, nothing in any Mailbox. It counts only for what was tested,
  // and only if a sign-in with that answer would be taken (sso.mjs op_ssoFinish): one from longer ago than a session is not.
  async ssoTested(state, { email = '', days = null, aat = 0, k = '', why = '' } = {}) {
    const s = await hash(String(state)), ah = email ? await ahOf(this.env, email) : '', sealed = !why && email ? await sealText(this.env, email) : '';
    return this.serial(async () => {
      const st = this.log(), t = st && !st.ended && !this.kv('going') ? this.kv('ssoTest') : null; if (!t || t.s !== s) return 'off';
      if (t.at) return t.why || ''; // (its answer is in: the same one brought again changes nothing)
      const at = now(), rec = this.kv(t.slot), fits = !!rec && (await setupHash(rec)) === t.v, old = sessionEnd(aat, ssoDays(days, this.sessionDays())) <= at;
      const two = fits && rec.provider === 'auth0' && t.slot === 'ssoNext', first = two && t.first && t.first.ah === ah ? t.first : null; // (SAML's draft: one good test is half of it)
      const bad = why || (!fits ? 'off' : old ? 'auth-time-old' : first && first.k !== k ? 'saml-name' : '');
      this.put('ssoTest', { ...pick(t, ['s', 'slot', 'v', 'mid', 'did', 'exp', ...(bad === 'saml-name' ? [] : ['first'])]), ...(two && !bad ? { first: { v: t.v, ah, k } } : {}), at, ...(bad ? { why: bad } : { ...(sealed ? { email: sealed } : {}), ...(days ? { days } : {}), aat }) });
      if (bad === 'saml-name') this.put(t.slot, { ...rec, testedAt: undefined, testedBy: undefined }); // (whatever it showed before)
      if (!bad && (!two || first)) this.put(t.slot, { ...rec, testedAt: at, testedBy: t.did, used: 1 });
      if (!bad && t.slot === 'sso') { this.put('ssoFail', null); this.ssoFine(); } // (it works again)
      return bad;
    });
  },
  // Only what an admin can put right, and only of the live setup: `client-refused` and `unreachable`. The admins' open
  // Vdex and the activity log are told, and the primary admin gets an email, at most once a day,
  // also when it works in between. Nothing is turned off.
  async ssoBroken(rec, why) {
    if (!BROKEN.includes(why)) return;
    const v = await setupHash(rec);
    await this.serial(async () => {
      const live = this.ssoLive(); if (!live || this.kv('going') || (await setupHash(live)) !== v) return;
      const f = this.kv('ssoFail'), d = this.daily(), names = this.ssoReach(live);
      this.put('ssoFail', { at: f ? f.at : now(), why });
      if (d.ssoFail) return;
      d.ssoFail = true; this.put('daily', d);
      this.broadcast({ t: FRAMES.domainNotice, domain: names[0] || '', what: 'sso-failing' }, a => a.admin);
      if (this.actNote) this.actNote({ k: 'sso', w: 'failing' });
      await this.mailAdmin('sso-failing', { provider: live.provider, domains: names, why, ...(this.ssoNow() ? { only: true } : {}) });
    });
  },
  async ssoWorks(rec) { if (!this.kv('ssoFail')) return; const v = await setupHash(rec), live = this.ssoLive(); if (live && (await setupHash(live)) === v) this.put('ssoFail', null); },
  // In the queue, once somebody has got in through the live SAML setup as it is now: its certificate is tried, so "company
  // sign-in only" holds again (everybody's open Vdex is looked at anew), and the last failure is over.
  ssoFine() {
    const live = this.kv('sso'); if (!live || !(live.fresh || live.last)) return;
    this.put('sso', { ...live, fresh: undefined, last: undefined }); if (live.fresh) this.ssoTell('policy', '');
  },
  // Whether company sign-in, as the live setup has it, worked on this admin's device in the last hour: their test of exactly
  // that setup, or the company sign-in that this request's own token (`x`) is from. By the server's clock and records, not
  // by when the company says they signed in there, which may be hours ago; and it need not be their own address that was
  // tried, as a founder may be at another domain. It does not count if the setup has stopped working since, nor if the same
  // answer would not be taken in a team whose session is `days`, the length being set with the switch.
  async ssoRecent(me, x, days) {
    const live = this.ssoLive(); if (!live || live.fresh) return false;
    const v = await setupHash(live), ls = await linkSet(live); // (from here nothing waits)
    if (this.kv('ssoFail')) return false;
    const t = this.kv('ssoTest'), since = now() - SSO.recentMin * 60e3, taken = (aat, cd) => sessionEnd(aat, ssoDays(cd, days)) > now();
    if (t && t.did === me.did && t.v === v && !t.why && t.at >= since && taken(t.aat, t.days)) return true;
    const link = x.via === 'sso' ? this.one('SELECT seen FROM sso_ids WHERE ls = ? AND ah = ? AND did = ?', ls, me.st.members[me.mid].ah, me.did) : null;
    if (!link || link.seen < since || !taken(x.aat, x.cd)) return false;
    return !(t && t.v === v && BROKEN.includes(t.why) && t.at >= link.seen); // (a test since then says otherwise)
  },
  ssoKeys() { return { get: k => this.kv(k), put: (k, v) => { if (this.exists() && !this.kv('going') && (this.kv('sso') || this.kv('ssoNext'))) this.put(k, v); } }; },
  // The live setup's provider may move an endpoint: its document is read again once it is a day old, after somebody has
  // been sent on their way. While that fails, or gives what a save would refuse, the last good one stays (an hour's rest
  // between tries).
  async ssoFreshen() {
    const live = this.ssoLive(), t = now(); if (!live || t - live.metaAt < META_FOR || (this.ssoTriedAt !== undefined && t >= this.ssoTriedAt && t - this.ssoTriedAt < limit('ssoFreshMs', 3600e3))) return;
    this.ssoTriedAt = t;
    const v = await setupHash(live), meta = await metaOf(this.env, live).catch(() => null); if (!meta) return;
    await this.serial(async () => { const r = this.kv('sso'); if (r && !this.kv('going') && (await setupHash(r)) === v) this.put('sso', { ...r, meta, metaAt: t }); });
  },
  // The team ends: its setups (with their sealed secrets), the test, the failure and the provider's keys go at once.
  // (Its links and sign-ins on their way are tables: team.mjs destroy().)
  ssoForget() {
    this.put('sso', null); this.put('ssoNext', null); this.put('ssoTest', null); this.put('ssoFail', null); this.put('ssoMails', null);
    this.sql.exec("DELETE FROM kv WHERE k LIKE 'jwks:%'");
  },
};
