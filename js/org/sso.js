// Vdex for Organisations: company sign-in as the team's admins set it up (B6; docs/organisations-design.md §12.11). A card
// of the Team page, in a place of its own, so that another part drawn again takes nothing typed here away: the team's
// email domains (js/org/domains.js), the provider's settings, trying them and turning them on, the people linked, and
// "company sign-in only" (kept with the session length: js/org/session-ui.js). One part is open at a time, the first that
// is not done. Every change is signed by this device; the server keeps the settings, tries them against the provider
// and never gives the client secret back (cloudflare/org/ssosetup.mjs).
//
//   card(el, team, o) → off()   o.out(): why nothing can be changed from this device just now ('' if it can);
//                               o.changed(): the notices below may be others; o.settled(): company sign-in is on now, or off,
//                               or the company's own session length is another (team._.company: { on, days }, which
//                               session-ui.js and members.js read as they draw)
//   rows(team)                  the Notices card's rows of what an admin has to look at, as last read
//   show(part)                  goes to the card, at that part: 'domains' | 'provider' | 'try' | 'people' | 'saml' (the setup in use, if it is that)
//
// What is typed and not saved yet, but for the secret, is kept in the team's sealed cache (meta.ssoTyped).
import { h, toast, announce, redrawKeeping } from '../util.js';
import * as U from '../util.js';
import { SSO, SESSION } from './proto.js';
import { b64u, sha256, utf8 } from './keys.js';
import { seal } from './act.js';
import * as api from './api.js';
import * as live from './live.js';
import * as D from './domains.js';
import { guideUrl, guideLink } from './guides.js';
import * as P from './session-ui.js';
import { say, flow, act, said, field, closeBtn, pinOk, dateOf, plural } from './members.js';
import { app, storeApp, css } from './where.js';
import { ssoSay } from './company-words.js';
import { entWhere } from './billing.js';

// SAML's half of the card (js/org/saml-ui.js), fetched when a setup is SAML's or an admin chooses it.
let saml = null;
const samlUi = async () => (saml = saml || (await import('./saml-ui.js')));

const DAY = 86400e3, MIN = 60e3, SOON = 30 * DAY;
const unpressed = f => (U.unpressed ? U.unpressed(f) : f());
const day = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const names = (l, most = 6) => (l.length <= most ? l.join(', ') : `${l.slice(0, most - 1).join(', ')} and ${l.length - most + 1} more`);
const list = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast(`Could not copy. Select the ${what.toLowerCase()} and copy it yourself.`); } };

/* ------------------------------------------------ the providers ------------------------------------------------ */
// What an admin does at each, in order, and what they bring back. `{address}`: the redirect address, with its Copy button.
const SECRET = { k: 'secret', label: 'Client secret', type: 'password' };
export const PROVIDERS = {
  okta: { name: 'Okta', steps: [
    'In the Okta Admin Console open Applications, choose Create App Integration (and Classic experience, if it asks), then OIDC – OpenID Connect and Web Application.',
    'Under Sign-in redirect URIs, replace what is there with this address: {address}',
    'Choose who can use Vdex under Assignments, and save.',
    'Copy these from the app’s General tab:'],
  boxes: [{ k: 'issuer', label: 'Okta address', hint: 'Such as acme.okta.com.', inputmode: 'url' }, { k: 'clientId', label: 'Client ID' }, SECRET] },
  entra: { name: 'Microsoft Entra', steps: [
    'In the Microsoft Entra admin center open App registrations and choose New registration. Choose Single tenant only.',
    'Under Authentication, choose Add Redirect URI, then Web, and put in this address: {address}',
    'Under Certificates & secrets make a client secret. Copy its Value now: Microsoft shows it once.',
    'Under Token configuration add these optional claims to the ID token: auth_time and acct. People’s sign-in names must be at a domain you have proven, and be the addresses they were invited at.',
    'Copy these from the app’s Overview, and the secret from step 3:'],
  boxes: [{ k: 'tenant', label: 'Directory (tenant) ID' }, { k: 'clientId', label: 'Application (client) ID' }, { ...SECRET, label: 'Client secret (the Value)' }, { k: 'ends', label: 'The secret runs out on', hint: 'You can leave this empty. With a date, Vdex reminds the admins 30 days before.', type: 'date' }] },
  google: { name: 'Google Workspace', steps: ['Nothing to set up at Google. Choose your company’s domain there:'], boxes: [{ k: 'hd', label: 'Your Google Workspace domain' }],
    after: 'Google keeps its own sign-in length, so Vdex counts from each time someone signs in to Vdex with Google.' },
  oidc: { name: 'Another (OpenID Connect)', steps: [
    'Make a web application for Vdex at your provider. It must support OpenID Connect with a sign-in code and PKCE.',
    'Give it this redirect address: {address}',
    'Copy these from it:'],
  boxes: [{ k: 'issuer', label: 'Issuer address', hint: 'Such as https://login.acme.com.', inputmode: 'url' }, { k: 'clientId', label: 'Client ID' }, SECRET] },
  auth0: { name: 'Another provider (SAML)', hint: 'OneLogin, JumpCloud, Ping, AD FS and others', steps: [], boxes: [] },   // (all of it is js/org/saml-ui.js)
};
const isSaml = r => !!r && r.provider === 'auth0', unknown = r => !!r && !Object.prototype.hasOwnProperty.call(PROVIDERS, r.provider);
const nameOf = p => (p === 'oidc' || p === 'auth0' ? 'your provider' : (PROVIDERS[p] || { name: 'your provider' }).name);
const hostOf = r => { try { return r.provider === 'google' ? r.hd : isSaml(r) ? (r.saml || {}).host || '' : new URL(r.issuer).host; } catch { return ''; } };
// The public guide to a provider's steps (js/org/guides.js), and where it says what to check: '' while it is not published.
const fullSteps = p => guideUrl(p === 'auth0' ? 'saml' : 'sso', p === 'auth0' ? '' : p), toCheck = r => guideUrl(isSaml(r) ? 'saml' : 'sso', 'trouble');
const VDEX_ONLY = 'Add a DNS record for Vdex only for a team your own company runs.';

/* ------------------------------------------------ the words ------------------------------------------------ */
// A refused save: under which box, and what to do.
const BAD = {
  issuer: ['issuer', 'There is no sign-in at that address, or it calls itself something else. Copy the address again.'],
  'discovery-origin': ['issuer', 'That provider keeps parts of its sign-in at another address, which Vdex does not allow.'],
  'discovery-support': ['issuer', 'That provider does not offer the kind of sign-in Vdex needs.'],
  'provider-kind': ['issuer', 'For Google or Microsoft, choose them in the list above.'],
  unreachable: ['issuer', 'That address did not answer. Check it, or try again in a few minutes.'],
  client: ['clientId', 'Check the client ID and secret: one of them is empty or not complete.'],
  secret: ['secret', 'Type the client secret. Vdex keeps a saved one only for the same address and client ID.'],
  tenant: ['tenant', 'That is not a directory ID. It looks like 1234abcd-12ab-34cd-56ef-1234567890ab.'],
  'personal-tenant': ['tenant', 'That is Microsoft’s directory for personal accounts. Use your company’s.'],
  hd: ['hd', 'Choose a domain you have proven.'],
};
BAD['discovery-issuer'] = BAD.issuer;
// A test that did not work: the cause, as an admin can use it. The provider's own text is never shown.
const TEST = {
  'client-refused': 'Your provider refused the client ID or secret. Copy both again. On Microsoft, copy the secret’s Value, not its ID; it may also have run out.',
  denied: 'Your provider did not let you in. Check that you are given the Vdex app there.',
  'auth-time-missing': 'Your provider did not say when you signed in. On Microsoft, add the optional claim auth_time to the ID token.',
  email: 'Your provider did not confirm the email address. On Okta, check the address is verified. On Microsoft, use a sign-in name at a proven domain.',
  domain: 'You signed in with an address that is not at a domain your team has proven.',
  guest: 'That account is a guest, or belongs to another company. Use a normal account of your company.',
  iss: 'The answer did not come from the provider in these settings. Check the address.',
  expired: 'It took too long, so it has run out. Try again.',
  unreachable: 'Your provider did not answer. Try again in a few minutes.',
  off: 'The settings were changed while you were trying them. Try again.',
  none: 'You came back before it finished. If your provider showed an error about the redirect address, copy the address in step 2 again.',
};
Object.assign(TEST, { 'email-unverified': TEST.email, 'other-company': TEST.guest, hd: TEST.guest, 'mix-up': TEST.iss, 'auth-time-old': 'Your provider said you signed in there longer ago than your team allows. Test it again: this time Vdex asks for a new sign-in. If that changes nothing, sign out there first.' });
const CLOSED = 'The sign-in window was closed before it finished. Nothing was changed. If your provider showed an error about the redirect address, copy the address in step 2 again.';
export const testWords = why => (Object.prototype.hasOwnProperty.call(TEST, why) ? TEST[why] : `Your provider’s answer could not be checked (${String(why).slice(0, 40)}).`);
// Any other refusal of these calls.
const ONLY = { setup: 'Set up company sign-in and turn it on first.', domain: 'Prove a domain first.', signin: `Try company sign-in first: it must have worked on this device in the last hour.`, on: 'Company sign-in only is on, so this cannot be turned off. Turn that off first.' };
// `mine`: it was about SAML's settings.
function words(e, team, mine = false) {
  const c = (e && e.code) || '', b = (e && e.body) || {}, now = (last.get(team) || {}).got;
  if (c === 'sso-only' && b.why === 'setup' && now && isSaml(now.live)) return (now.live.saml || {}).down ? 'Company sign-in is off just now: this is on Vdex’s side. Try again later.' : 'The new certificate has not been tested yet. Test it first.';
  if (c === 'bad-request' && mine && saml && saml.saveWords(b.why)) return saml.saveWords(b.why);
  if (c === 'sso-only' && ONLY[b.why]) return ONLY[b.why];
  if (c === 'bad-request' && b.why === 'test') return 'Try it again first: a test counts for a day, and only for exactly these settings.';
  if (c === 'bad-request' && BAD[b.why]) return BAD[b.why][1];
  if (c === 'domain-proof') return 'Prove a domain first.';
  if (c === 'strict-needed') return 'Company sign-in needs an admin to let each new device in. Turn that on first.';
  if (c === 'not-ready') return 'Vdex cannot be used with that provider just now.';
  if (c === 'conflict' || c === 'replay') return 'The settings have changed since you looked. Check them, then try again.';
  return P.setSay(e) || say(e, { team });
}
const TELL = 'You can now sign in to Vdex with your company account. Next time Vdex asks, type your work address and choose Sign in with your company. The first time, Vdex also emails you a code.';

/* ------------------------------------------------ the calls ------------------------------------------------ */
const read = team => team._.req('sso', { quiet: true });
// One signed act on the settings; `got`: them as last read. `log`: its line in the activity log ({ do, p }, `t` a name).
async function send(team, got, what, more = {}, log = null) {
  const x = team._, sso = { do: what, ...more }, at = Math.max(Date.now(), ...[got.live, got.next].map(r => (r ? r.at + 1 : 0)));
  const mark = async t => b64u.enc(await sha256(utf8(t))), signed = { ...sso, ...(more.secret === undefined ? {} : { secret: await mark(more.secret) }), ...(more.saml && more.saml.cert !== undefined ? { saml: { ...more.saml, cert: await mark(more.saml.cert) } } : {}) };
  const entry = log ? await seal(x, [{ op: 'policy', k: 'team', r: 'sso', t: log.t || 'Company sign-in', x: { do: log.do, ...(log.p ? { p: log.p } : {}) } }]) : '';
  const body = { ...sso, at, sig: await x.me.sign('policy', { t: x.tid, sso: signed, at }), ...(entry ? { act: entry } : {}) };
  if (!more.saml && !['renew', 'back'].includes(what)) return x.req('sso', { body });
  // (SAML's settings are made at Auth0 as well, which can take a minute. If the answer never came, they may be saved all the same: that is looked up)
  try { return await x.req('sso', { body, ms: 120e3 }); } catch (e) {
    if (!e || !['timeout', 'offline'].includes(e.code)) throw e;
    const g = await read(team).catch(() => null), r = g && (what === 'save' ? g.next : g.live); if (r && r.at === at) return g;
    throw e;
  }
}
// A test, on its way: signed as a sign-in is (js/org/api.js signIn.company), and it lets nobody in. `again`: 'fresh' asks
// the provider for a sign-in made now.
async function startTest(team, isLive, again = '') {
  const x = team._, way = api.signIn.company.way(), kind = app(), mine = String((team.member(team.me.mid) || {}).email || ''), email = /^[\x21-\x7e]{3,254}$/.test(mine) ? mine : '', at = Date.now();
  if (!way) throw said('Update Vdex on this device to try company sign-in, or try it in a web browser.');
  const d = x.state.members[team.me.mid].devices[x.me.did];
  return x.req('sso', { body: { do: 'test', device: { did: x.me.did, sign: d.sign, dh: d.dh, kind }, ...way, at, ...(email ? { email } : {}), ...(again ? { again } : {}), ...(isLive ? { live: true } : {}), proof: await x.me.sign('sso', { email, did: x.me.did, at, back: way.back, kind, again }) } });
}

/* ------------------------------------------------ who it is about ------------------------------------------------ */
// The people of the team as "company sign-in only" sees them (cloudflare/org/policy.mjs covered()), by the addresses this
// device knows: the server knows none. An address counts by its domain as it is written, as on the server: one typed with
// an international name in its own letters is not at the proven `xn--…`, so it keeps emailed codes.
const written = email => { const e = String(email || '').trim().toLowerCase(); return e.slice(e.lastIndexOf('@') + 1); };
export function whom(team, domains) {
  const all = team.members().filter(m => m.state === 'member'), at = m => domains.includes(written(m.email)), primary = team.primary(), staff = all.filter(m => m.mid !== primary && (m.role === 'member' || m.role === 'admin'));
  return { covered: staff.filter(at), primary: all.find(m => m.mid === primary) || null, outside: all.filter(m => m.role === 'freelancer' || m.role === 'guest'), elsewhere: staff.filter(m => !at(m)), here: all.filter(at) };
}
const called = m => (m && (m.name || m.email)) || 'a member';

/* ------------------------------------------------ the notices ------------------------------------------------ */
const last = new WeakMap(); // team → { got, pol, doms } as last read
let want = '', mounted = null;
// show(part): the card is on the page already, or draws itself as the Team page opens and goes there then.
export function show(part) { want = part; if (mounted) mounted(); else if (window.logiGo) window.logiGo('team'); }
// The 30 days after Enterprise has ended: until when, or 0. And what follows for the switch and for a setup that fails.
const graceOf = team => { const b = team.billing || {}; return b.ent !== true && Number(b.entGrace) > Date.now() ? Number(b.entGrace) : 0; };
const THEN = 'everyone can sign in with an email code again.', REPAIR = 'Its settings can be changed again only with Enterprise. Everyone can sign in with an email code.';
export function rows(team) {
  const { got, doms, pol } = last.get(team) || {}, out = [], now = Date.now(); if (!got || !team.can('admin')) return out;
  const row = (kind, text, part) => out.push(h('li', { class: 'org-notice', 'data-kind': kind }, h('p', null, text), h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Open Company sign-in', onclick: () => show(part) }, 'Open'))));
  if (got.live && got.fail) row('sso-fail', `Company sign-in stopped working at ${clock(got.fail.at)} on ${day(got.fail.at)}` + (!got.ent ? `. ${REPAIR}` : ': ' + (got.fail.why === 'client-refused' ? 'your provider no longer accepts Vdex’s client secret. Make a new secret there and type it in Company sign-in.' : 'your provider did not answer. Vdex goes on trying as people sign in. If it does not come back, check the address in Company sign-in.')), 'provider');
  const grace = graceOf(team); if (grace && pol && (pol.ssoOnly || pol.unsure) && !pol.paused) row('sso-grace', `Enterprise has ended, so Company sign-in only is paused after ${dateOf(grace)}: ${THEN}`, 'try');
  const ends = got.live && got.live.secretEnds; if (ends && ends - now < SOON) row('sso-secret', `The client secret for company sign-in ${ends > now ? 'runs' : 'ran'} out on ${day(ends)}. ${got.ent ? `Make a new one at ${nameOf(got.live.provider)} and type it in Company sign-in.` : 'The settings can be changed again only with Enterprise.'}`, 'provider');
  if (saml && isSaml(got.live)) for (const r of saml.rows(got)) row(r.kind, r.text, r.part);
  for (const r of doms || []) {
    const d = r.domain;
    if (r.taking) row('dom-taking', `Another team has proven ${d} by a DNS record. It becomes theirs on ${day(r.taking.from)} unless you add the DNS record first.`, 'domains');
    else if (r.stands && r.failing) row('dom-failing', `Vdex can no longer find the DNS record for ${d}. Put it back by ${day(r.lapse)}, or company sign-in stops for its addresses.`, 'domains');
    else if (r.stands && r.how === 'mail' && r.until - now < SOON) row('dom-ending', `The proof of ${d} runs out on ${day(r.until)}. Renew it, or use a DNS record, which does not run out.`, 'domains');
    else if (r.lapsed && !r.stands && !r.pending && got.live) row('dom-lapsed', `${d} is no longer proven, so its people sign in with an email code.`, 'domains');
  }
  return out;
}

/* ------------------------------------------------ the card ------------------------------------------------ */
const PARTS = [['domains', 'Your email domains'], ['provider', 'Your provider'], ['try', 'Test it'], ['people', 'People']];
const id = k => 'org-sso-' + k;
export function card(el, team, { out = () => '', changed = () => {}, settled = () => {} } = {}) {
  let on = true, S = null, samlBad = false, got = null, pol = null, failed = '', busy = false, stale = false, trip = null, secret = '', none = false, first = true, whoOpen = false, keepT = 0, draftT = 0, offDom = null;
  let typed = {}, errs = {}, told = {}; const me = team._.me.did, x = team._, offs = [];
  css('people');
  const box = { domains: h('div'), saml: h('div', { class: 'stack' }), switch: h('div', { class: 'stack' }), more: h('div', { class: 'actions' }) }, open = {}, note = {};
  const state = h('p', { class: 'org-state', 'data-sso-state': '' }), extra = h('div', { class: 'stack' });
  for (const [k, title] of PARTS) {
    box[k] = box[k] || h('div', { class: 'stack' }); note[k] = h('span', { class: 'muted' });
    open[k] = h('details', { class: 'org-sso-part', 'data-sso': k }, h('summary', { id: id('s-' + k) }, title, note[k]), box[k]);
  }
  // (made once: it has nothing that changes, so it stays open or closed as the admin left it)
  const own = h('details', { class: 'org-sso-part' }, h('summary', null, 'Use your company’s own sign-in length'), h('p', { class: 'small' }, `If your provider sends a claim called ${SESSION.claim} with a whole number from 1 to ${SESSION.claimMax}, Vdex uses it instead of the team’s setting.`));
  const root = h('section', { class: 'card org-card org-sso', 'aria-labelledby': id('h') });
  const inner = [h('h2', { id: id('h') }, 'Company sign-in'), state, extra, box.saml, open.domains, open.provider, open.try, box.switch, open.people, box.more];

  /* ---- what is known ---- */
  const base = () => got.next || got.live, isOn = () => !!pol && !!(pol.ssoOnly || pol.unsure);
  const saved = r => !!r && r.saved, started = r => saved(r) || isSaml(r), withSaml = () => [got && got.live, got && got.next].some(isSaml) || chosen() === 'auth0', target = () => (saved(got.next) ? got.next : got.live), chosen = () => typed.p || (base() || {}).provider || '';
  const val = k => { if (typed[k] !== undefined) return typed[k]; const b = base(); if (!b || b.provider !== chosen()) return ''; return k === 'ends' ? (b.secretEnds ? new Date(b.secretEnds).toISOString().slice(0, 10) : '') : b[k] || ''; };
  // The proven domains a setup signs people in at: for Google only the one it names (cloudflare/org/ssosetup.mjs ssoReach()).
  const google = r => !!r && r.provider === 'google', reach = (r = got.live || target()) => (google(r) ? got.domains.filter(d => d === r.hd) : got.domains);
  // The one it lacks, where others are proven: a Google setup's own.
  const lacks = () => (google(got.live) && got.domains.length && !reach().length ? got.live.hd : '');
  const domWords = (r = got.live || target()) => list(reach(r)), may = () => got.ent, strict = () => team.state.admit === 'strict';
  const lately = () => { const t = got.test, l = got.links.find(r => r.mid === team.me.mid), since = Date.now() - SSO.recentMin * MIN; return !!got.live && got.recent === true && ((!!t && t.live && t.by === me && !t.why && t.at >= since) || (!!l && l.seen >= since)); };
  const tested = () => saved(got.next) && got.next.testedAt > Date.now() - DAY;
  const ofLive = () => target() === got.live, result = () => { const t = got.test; return t && target() && t.live === ofLive() ? t : null; };
  // What the settings are, for "has another admin changed them since this was drawn?"
  const mark = () => [got.live, saved(got.next) ? got.next : null].map(r => (r ? r.at + ' ' + r.by : '')).join('|') + '|' + isOn();
  // The first part that is not done.
  const stage = () => (!reach(target()).length ? 'domains' : !target() || !strict() ? 'provider' : target() === got.next ? 'try' : '');

  /* ---- drawing ---- */
  const btn = (label, k, fn, cls = 'ghost', o = {}) => h('button', { type: 'button', id: id(k), class: `btn ${cls}`, 'data-sso-do': k, onclick: fn, ...o }, label);
  const line = k => h('p', { class: 'small' + (told[k] && told[k].bad ? ' warn' : ''), 'data-sso-said': k }, told[k] ? told[k].text : '');
  const tell = (k, text, bad = false, aloud = true) => { told[k] = text ? { text, bad } : null; if (text && aloud) announce(text); };
  const focusOn = k => { const f = document.getElementById(id(k)); if (f && root.contains(f)) f.focus(); };
  const put = (k, kids) => redrawKeeping(box[k], () => box[k].replaceChildren(...kids.flat(Infinity).filter(Boolean)));
  const retry = async () => { await load(); if (!got && failed) announce(failed); focusOn(got ? 's-' + (stage() || 'try') : 'load'); };
  // adds(domain): the people "company sign-in only" takes in as that domain is proven (js/org/domains.js says so first).
  const adds = d => { const c = isOn() && (!pol.paused || pol.paused === 'domain') && got.live && !got.domains.includes(d) && (!google(got.live) || got.live.hd === d) ? whom(team, [d]).covered : []; return { n: c.length, me: c.some(m => m.mid === team.me.mid) }; };
  const draw = () => {
    if (!on) return;
    const why = out(); if (why) stale = true;
    if (!team.can('admin') || (!got && !failed && !(why && !storeApp())) || (got && !why && storeApp() && !got.ent && !got.live && !got.next && !isOn())) { root.remove(); return; }
    if (why || !got) { root.replaceChildren(inner[0], h('p', { class: why ? 'org-out-line' : 'muted small' }, why || failed), why ? '' : h('div', { class: 'actions' }, btn('Try again', 'load', retry))); if (!root.isConnected) el.append(root); return; }
    const begun = !!(got.live || got.next || isOn());
    if (!got.ent && !begun) { root.replaceChildren(inner[0], h('p', { class: 'small', 'data-sso-state': 'enterprise' }, 'Your people can sign in to Vdex with your company’s sign-in: Okta, Microsoft Entra, Google Workspace or another. ' + entWhere(team))); if (!root.isConnected) el.append(root); return; }
    if (state.parentNode !== root) root.replaceChildren(...inner);
    if (!root.isConnected) el.append(root);
    const down = isSaml(got.live) && !!(got.live.saml || {}).down;
    state.textContent = !got.live ? (saved(got.next) ? (tested() ? 'Tested, not on yet' : 'Set up, not tested yet') : isSaml(got.next) ? 'Not finished yet. Next: the details from your provider.' : 'Not set up')
      : down ? 'Off just now: this is on Vdex’s side. Everyone can sign in with an email code.' : !reach().length ? (lacks() ? `Off: ${lacks()} is not proven` : 'Off: no proven domain') : got.fail ? 'On, but something needs you' : pol && pol.ssoOnly && !pol.paused ? 'On, and the only way in for staff' : `On. People at ${domWords()} can use it.`;
    state.dataset.ssoState = !got.live ? 'off' : 'on';
    const grace = graceOf(team), broken = !!(got.live && got.fail);
    extra.replaceChildren(...[grace ? `Enterprise has ended. Company sign-in carries on, and its settings can be changed until ${dateOf(grace)}.${isOn() && !pol.paused ? ' After that, Company sign-in only is paused: ' + THEN : ''}` : !got.ent && broken ? `Enterprise has ended, and company sign-in has stopped working. ${REPAIR}` : !got.ent ? `Enterprise has ended, so these settings cannot be changed.${got.live ? ' Company sign-in still works.' : ''}` : '',
      broken && got.ent ? (got.fail.why === 'client-refused' ? 'Your provider no longer accepts Vdex’s client secret. Make a new secret there and type it below.' : 'Your provider did not answer. Check the address below, or try it again.') : ''].filter(Boolean).map(t => h('p', { class: 'small' }, t)), ...[broken && got.ent && !isSaml(got.live) && got.fail.why === 'client-refused' ? guideLink(h, guideUrl('sso', 'renew'), 'How to renew the secret') : null].filter(Boolean).map(a => h('div', { class: 'actions' }, a)));
    if (!offDom) offDom = D.card(box.domains, team, { changed: g => { doms(g); }, last: d => (isOn() && got.live && reach().join() === d ? whom(team, reach()).covered.length : 0), adds });
    const all = ((last.get(team) || {}).doms || []).length, n = got.domains.length;
    note.domains.textContent = !n ? ', prove a domain first' : all > n ? `, ${n} of ${all} proven` : `, ${domWords()} ${n === 1 ? 'is' : 'are'} proven`;
    note.provider.textContent = target() && strict() ? `, ${target().provider === 'oidc' || unknown(target()) ? '' : isSaml(target()) ? 'SAML, ' : nameOf(target().provider) + ', '}done` : ', not done';
    note.try.textContent = saved(got.next) ? (tested() ? ', it works' : ', not tested') : got.live && reach().length && !down ? ', on' : '';
    const w = whom(team, reach()), linked = w.here.filter(m => got.links.some(l => l.mid === m.mid));
    note.people.textContent = got.live || got.links.length ? `, ${linked.length} of ${w.here.length}` : '';
    open.people.hidden = !got.live && !got.links.length;
    need(); put('saml', S ? S.live() : []); put('provider', provider()); put('try', trying()); put('switch', theSwitch()); put('people', people(w, linked)); put('more', more());
  };

  /* ---- 2: the provider ---- */
  const provider = () => {
    const p = chosen(), b = base(), P0 = PROVIDERS[p], mine = b && b.provider === p ? b : null, address = mine ? mine.redirect : '', kids = [], lost = started(got.next) && p && got.next.provider !== p, old = lost && isSaml(got.next), back = old && (got.live || {}).provider === p;
    if (!strict()) kids.push(h('div', { class: 'stack', 'data-sso-strict': '' }, h('p', { class: 'small' }, 'Company sign-in needs an admin to let each new device in. That is what keeps your team’s keys safe if your company’s sign-in is ever broken into.'),
      h('div', { class: 'actions' }, btn('Turn that on', 'strict', () => run('provider', async () => { await team.admin.settings({ admit: 'strict' }); tell('provider', 'An admin now lets each new device in.'); return got; }), 'primary'))));
    if (got.live) kids.push(h('p', { class: 'small', 'data-sso-live': '' }, `In use now: ${isSaml(got.live) ? `${hostOf(got.live) || 'your provider'} (SAML)` : [nameOf(got.live.provider), hostOf(got.live)].filter(Boolean).join(', ')}.`, saved(got.next) ? ' The settings below are not in use until you have tried them and turned them on.' : ''));
    if ([got.live, got.next].some(unknown)) kids.push(h('p', { class: 'small', 'data-sso-newer': '' }, 'Set up on a newer Vdex. Update this one to change it.'));
    if (!may() || [got.live, got.next].some(unknown)) return [...kids, line('provider')];
    kids.push(h('fieldset', { class: 'org-sso-which' }, h('legend', null, 'Which sign-in does your company use?'), Object.entries(PROVIDERS).filter(([k]) => k !== 'auth0' || got.saml || withSaml()).map(([k, v]) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: id('p'), id: id('p-' + k), value: k, checked: k === p, disabled: k === 'google' && !got.google, onchange: () => choose(k) }), h('span', null, v.name, k === 'google' && !got.google ? h('span', { class: 'muted' }, ', not available yet') : null, v.hint ? h('span', { class: 'muted small org-sso-hint' }, v.hint) : null)))));
    if (!P0) return [...kids, line('provider')];
    if (p === 'auth0') return [...kids, lost ? h('p', { class: 'small' }, `This takes the place of the ${got.next.provider === 'oidc' ? '' : nameOf(got.next.provider) + ' '}settings you saved and have not turned on.`) : null, S ? S.provider(lost) : [h('p', { class: 'small' }, samlBad ? 'This part could not be fetched. Check the connection.' : 'One moment…'), samlBad ? h('div', { class: 'actions' }, btn('Try again', 'saml-load', () => { samlBad = false; draw(); })) : null], line('provider')];
    kids.push(h('div', { class: 'actions' }, btn('Send these steps to someone', 'send', () => sendSteps(P0, address, fullSteps(p))), guideLink(h, fullSteps(p), `Full steps for ${p === 'oidc' ? 'another provider' : P0.name}`)),
      h('p', { class: 'muted small' }, 'You can do this on a phone, but copying between Vdex and your provider is easier on a computer. What you type is kept on this device, but not the secret.'));
    if (lost) kids.push(h('div', { class: 'stack' }, h('p', { class: 'small', 'data-sso-lost': '' }, old ? `${back ? 'This forgets' : 'This takes the place of'} the SAML setup you started. The two addresses you were given stop being used.` : `This takes the place of the ${got.next.provider === 'oidc' ? '' : nameOf(got.next.provider) + ' '}settings you saved and have not turned on.`), h('div', { class: 'actions' }, btn(`${back ? 'Go back to' : 'Start with'} ${nameOf(p)}`, 'start', () => run('provider', () => draft(p)), 'primary'))));
    const where = () => (address ? h('span', { class: 'org-dom-value' }, h('code', { class: 'org-dom-text', id: id('address') }, address), btn('Copy', 'copy', () => copy(address, 'Redirect address'), 'ghost small', { 'aria-label': 'Copy the redirect address' }))
      : lost ? h('span', { class: 'muted' }, 'Vdex shows it once you have started.') : h('span', { class: 'org-dom-value' }, h('span', { class: 'muted' }, 'Vdex is making the address…'), told.provider && told.provider.bad ? btn('Try again', 'again', () => run('provider', () => draft(p)), 'ghost small') : null));
    kids.push(h('ol', { class: 'org-sso-steps' }, P0.steps.map(t => { const [a, z] = t.split('{address}'); return h('li', null, a, z === undefined ? null : where()); })));
    if (!lost) kids.push(h('form', { class: 'stack', novalidate: true, onsubmit: e => { e.preventDefault(); save(); } },
      P0.boxes.map(b0 => boxOf(b0, mine)), P0.after ? h('p', { class: 'muted small' }, P0.after) : null,
      h('div', { class: 'actions' }, h('button', { type: 'submit', id: id('save'), class: 'btn ' + (stage() === 'provider' ? 'primary' : 'ghost'), 'data-sso-do': 'save' }, 'Save and check'), got.live && saved(got.next) ? btn('Forget these changes', 'discard', () => run('provider', async () => { await still(mark()); const g = await send(team, got, 'discard'); clean(); tell('provider', 'The changes are gone. What was in use is still in use.'); return g; })) : null)));
    return [...kids, line('provider'), own];
  };
  const boxOf = (b0, mine) => {
    const k = b0.k, bid = id(k), bad = errs[k], keeps = k === 'secret' && !!mine && mine.secret, hint = keeps ? 'A secret is saved. Type a new one to replace it.' : b0.hint, by = [bad ? bid + '-bad' : '', hint ? bid + '-hint' : ''].filter(Boolean).join(' ');
    const set = e => { if (k === 'secret') { secret = e.target.value; return; } typed[k] = e.target.value; if (!typed.p) typed.p = chosen(); keep(); };
    const attrs = { id: bid, 'data-sso-box': k, ...(bad ? { 'aria-invalid': 'true' } : {}), ...(by ? { 'aria-describedby': by } : {}) };
    const input = k === 'hd' ? h('select', { ...attrs, onchange: set }, h('option', { value: '' }, 'Choose…'), [...new Set([...got.domains, val('hd')])].filter(Boolean).map(d => h('option', { value: d, selected: d === val('hd') }, d)))
      : h('input', { ...attrs, type: b0.type || 'text', value: k === 'secret' ? secret : val(k), autocomplete: k === 'secret' ? 'new-password' : 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '500', ...(b0.inputmode ? { inputmode: b0.inputmode } : {}), oninput: set });
    return h('div', { class: 'field wide' }, h('label', { for: bid }, b0.label), input, bad ? h('span', { class: 'small warn', id: bid + '-bad' }, bad) : null, hint ? h('span', { class: 'muted small', id: bid + '-hint' }, hint) : null);
  };
  const keep = () => { clearTimeout(keepT); keepT = setTimeout(() => { x.db.put('meta', 'ssoTyped', typed).catch(() => {}); }, 400); };
  const clean = () => { typed = {}; secret = ''; errs = {}; if (S) S.clean(); keep(); };
  // A provider chosen: its steps at once, and its redirect address as soon as the server has made one (not while somebody
  // goes through the list with the arrow keys, nor over settings that were saved, nor over a SAML setup that was only
  // started: its two addresses may be with somebody already. Those take a press, and so does starting one).
  const choose = p => { typed = p === (base() || {}).provider ? {} : { p }; secret = ''; errs = {}; told.provider = null; keep(); draw(); clearTimeout(draftT); if (p !== 'google' && typed.p && !started(got.next) && (p !== 'auth0' || (isSaml(got.live) && got.next))) draftT = setTimeout(() => { if (chosen() === p) run('provider', () => draft(p), false); }, 600); };
  // (back to the provider in use: the other's draft, never saved, is dropped, and the form is about the live settings again)
  const draft = async p => ((base() || {}).provider === p ? got : !saved(got.next) && got.live && got.live.provider === p ? send(team, got, 'discard') : send(team, got, 'draft', { provider: p }));
  const save = () => {
    const p = chosen(), b0 = base(), mine = b0 && b0.provider === p ? b0 : null, need = PROVIDERS[p].boxes.filter(b => b.k !== 'ends' && !(b.k === 'secret' && mine && mine.secret)), v = k => String(val(k)).trim(); errs = {};
    if (!strict()) { tell('provider', words({ code: 'strict-needed' }), true); draw(); focusOn('strict'); return; }
    if (!got.domains.length) { tell('provider', 'Prove a domain first.', true); draw(); return; }
    const EMPTY = { issuer: p === 'okta' ? 'Type your Okta address, such as acme.okta.com.' : 'Type the issuer address.', clientId: 'Type the client ID.', secret: 'Type the client secret.', tenant: 'Type the directory ID.', hd: BAD.hd[1] };
    for (const b of need) if (!(b.k === 'secret' ? secret.trim() : v(b.k))) errs[b.k] = EMPTY[b.k];
    if (Object.keys(errs).length) { told.provider = null; draw(); focusOn(need.find(b => errs[b.k]).k); return; }
    if (mine && mine.saved && !secret && PROVIDERS[p].boxes.every(b => b.k === 'secret' || typed[b.k] === undefined || typed[b.k] === '' + ({ ...mine, ends: mine.secretEnds ? new Date(mine.secretEnds).toISOString().slice(0, 10) : '' }[b.k] || ''))) { tell('provider', 'These are the settings that are saved already.'); draw(); return; }
    // (what people paste: Okta's address with no https, or the one of its admin console)
    const address = () => { const t = v('issuer'); if (p !== 'okta') return t; return (/^https?:\/\//i.test(t) ? t : 'https://' + t).replace(/-admin\.(okta|oktapreview|okta-emea)\.com/i, '.$1.com'); };
    const ends = p === 'entra' && v('ends') ? Date.parse(v('ends') + 'T12:00:00Z') : NaN;
    run('provider', async () => {
      if (!mine) got = await draft(p);
      const was = base().redirect, body = { ...(p === 'google' ? { hd: v('hd') } : { clientId: v('clientId'), ...(p === 'entra' ? { tenant: v('tenant') } : { issuer: address() }), ...(secret ? { secret: secret.trim() } : {}), ...(ends > 0 ? { secretEnds: ends } : {}) }) };
      const g = await send(team, got, 'save', body, { do: got.live || saved(got.next) ? 'save' : 'new', p }); clean();
      tell('try', p !== 'google' && g.next.redirect !== was ? 'Saved. This is another app, so it has a redirect address of its own: copy the new address in step 2 and put it in at your provider. Then try it.' : 'Saved, and your provider answered. Now try it.');
      return g;
    });
  };
  const sendSteps = async (P0, address, url) => {
    const text = [`Company sign-in for Vdex, with ${P0.name}`, ...P0.steps.map((t, i) => `${i + 1}. ${t.replace('{address}', address || '(copy it from Vdex)')}`), ...(P0.steps.length > 1 ? P0.boxes.filter(b => b.k !== 'ends').map(b => `- ${b.label}`) : []), 'Give the secret to your Vdex admin in a safe way, not by email.', VDEX_ONLY, ...(url ? [`The full guide: ${url}`] : [])].join('\n');
    if (navigator.share) try { await navigator.share({ title: 'Company sign-in for Vdex', text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    copy(text, 'Steps');
  };

  /* ---- 3: test it, turn it on ---- */
  const trying = () => {
    const w = target(), t = result(), kids = [];
    if (!w) return [h('p', { class: 'small' }, 'Save your provider’s settings first.'), line('try')];
    const off = isSaml(w) && !!(w.saml || {}).down; // (Vdex's own side of it is: there is nothing to try, nor to tell anybody)
    if (off) return [h('p', { class: 'small' }, w === got.live ? 'Company sign-in is off just now: this is on Vdex’s side. Try again later.' : 'These settings cannot be tried just now: this is on Vdex’s side. Try again later.'), line('try')];
    kids.push(h('p', { class: 'small' }, w === got.live ? (reach().length ? `Company sign-in is on.${may() ? ' You can try it at any time: it signs nobody in or out.' : ''}` : `Company sign-in is off until ${lacks() || 'a domain'} is proven.`) : isSaml(w) && S ? S.trying(w) : 'Sign in once yourself. Nobody else can use these settings until this works and you turn them on.'));
    if (trip) return [...kids, h('p', { class: 'small', role: 'status', 'data-sso-trip': '' }, 'Vdex opened ', h('strong', null, trip.host), trip.to ? [' in your web browser, which takes you on to ', h('strong', null, trip.to)] : ' in your web browser', '. Sign in there, and Vdex carries on by itself.'),
      h('div', { class: 'actions' }, btn('Open the page again', 'trip-open', () => { const t0 = trip; if (Date.now() - t0.began > 8 * MIN) goTest(t0.isLive); else t0.open(); }), btn('Cancel', 'trip-stop', () => { trip.stop(); })), line('try')];
    // (the switch below tries the settings in use, also while new ones wait here: that answer is shown as theirs)
    const other = !t && got.test && got.test.live && got.live ? got.test : null, how = verdict(t), good = how === 'ok', bad = good ? '' : how;
    kids.push(answer(t, how, w), check(bad, w));
    const ready = w === got.next && tested(), use = got.live && reach().length && !(isSaml(got.live) && (got.live.saml || {}).down);
    kids.push(h('div', { class: 'actions' }, ready && may() ? btn('Turn it on', 'on', turnOn, 'primary') : null, may() ? btn(good || bad ? 'Test it again' : 'Test it', 'test', () => goTest(ofLive()), ready || (ofLive() && !bad && !got.fail) ? 'ghost' : 'primary') : null,
      use ? btn('Tell your team', 'tell', () => copy(TELL, 'Text')) : null));
    if (other && verdict(other)) kids.push(h('p', { class: 'small' }, 'The settings in use now:'), answer(other, verdict(other), got.live), check(verdict(other) === 'ok' ? '' : verdict(other), got.live));
    if (use) kids.push(h('p', { class: 'muted small' }, `Tell your team copies this: “${TELL}”`));
    return [...kids, line('try')];
  };
  // How a test went: 'ok', why it did not, or '' while nothing is known (one that worked says nothing of a setup that has
  // stopped working since). And that in words.
  const verdict = t => (!t || (t.live && t.at && !t.why && got.fail) ? '' : t.at ? t.why || 'ok' : t.by === me && none ? 'none' : '');
  const answer = (t, how, r) => (!how ? null : isSaml(r) && S ? S.answer(t, how, r) : how === 'ok' ? h('div', { class: 'org-sso-result', 'data-sso-result': 'ok' }, h('h3', { id: id('result'), tabindex: '-1' }, 'It works.'),
    h('p', { class: 'small' }, 'Signed in', t.email ? [' as ', h('strong', null, t.email)] : '', ` at ${clock(t.at)}${Date.now() - t.at > DAY / 2 ? ' on ' + day(t.at) : ''}. ${t.email && got.domains.includes(written(t.email)) ? `${written(t.email)} is proven. ` : ''}Your company’s sign-in length: ${t.days ? P.daysWords(t.days) + '.' : 'not sent, or not a whole number from 1 to 30, so the team’s own setting is used.'}`))
    : h('div', { class: 'org-sso-result', 'data-sso-result': how }, h('h3', { id: id('result'), tabindex: '-1' }, 'It did not work, so nothing has changed.'), h('p', { class: 'small' }, how === 'domain' && t.email ? `You signed in as ${t.email}, which is not at a domain your team has proven.` : testWords(how))));
  const check = (bad, r) => { const a = bad && guideLink(h, toCheck(r), 'What to check'); return a ? h('div', { class: 'actions' }, a) : null; };
  // To the provider and back (js/org/company.js go()). In a web browser this page is left and opened again by the answer,
  // and the card then reads the result (arrive()); the desktop and iPhone apps come back to it here. The desktop app's is
  // in the person's own web browser for up to ten minutes, and may never come back: the card says so and stays usable.
  const goTest = isLive => run('try', async () => {
    const t = got.test, to = await startTest(team, isLive, t && t.live === isLive && t.why === 'auth-time-old' ? 'fresh' : ''), company = await import('./company.js'), leave = () => company.go(to.url, { purpose: 'test', email: '', host: to.host }); none = false; about = isLive ? got.live : target();
    clearTimeout(keepT); await x.db.put('meta', 'ssoTyped', typed);
    if (api.signIn.company.way().back === 'desktop') { browser(to, isLive, leave); return got; }
    return back(await leave());
  });
  let about = null; // the setup that is being tried
  const back = async r => {
    const e = r && r.error, mine = isSaml(about) && !!saml, say = w => (mine ? saml.testWords(w) : w === 'closed' ? CLOSED : testWords(w));
    if (['unfinished', 'browser-late', 'cancelled'].includes(e)) none = true; else if (e && e !== 'replaced') throw said(e === 'closed' || e === 'unknown' ? say(e) : (ssoSay(e) || {}).text || say(e));
    const g = await read(team); if (pol && pol.paused === 'setup') await held();
    if (r) want = 'result'; return g;
  };
  const browser = ({ host, to = '' }, isLive, leave) => {
    const t0 = trip = { host, to, isLive, began: Date.now(), n: 0 };
    const done = async r => { if (trip !== t0 || !on) return; trip = null; while (busy && on) await new Promise(q => setTimeout(q, 100)); if (on) run('try', () => back(r)); };
    t0.open = async () => { const n = ++t0.n, r = await leave().catch(() => ({ error: 'unknown' })); if (n === t0.n && !(r && r.error === 'replaced')) done(r); };
    t0.stop = () => { done({ error: 'cancelled' }); window.vdexDesktop.cancelCompanySignIn().catch(() => {}); };
    announce(`Vdex opened ${host} in your web browser.`); t0.open();
  };
  // While "company sign-in only" waits for a setup, turning one on brings it back into force: that is said first.
  const turnOn = () => {
    const n = got.next, held = isOn() && !!pol.paused, go = async () => {
      const g = await send(team, got, 'on', { v: n.v }, { do: 'on', p: n.provider }), text = held ? 'Company sign-in is on, and company sign-in only applies again.' : 'Company sign-in is on.';
      if (isOn()) pol = await P.read(team).catch(e => { cut(e); return { ...pol, paused: '' }; });
      if (isSaml(n)) clean();
      tell('try', text); toast(text); return g;
    };
    if (!got.live && !held) { run('try', go); return; }
    const other = got.live && (isSaml(got.live) || isSaml(n) || got.live.issuer !== n.issuer || got.live.clientId !== n.clientId), title = got.live ? 'Use the new settings?' : 'Turn on company sign-in?', before = isOn() && !pol.paused ? whom(team, reach()).covered.map(m => m.mid) : [], c = isOn() ? whom(team, reach(n)).covered.filter(m => !before.includes(m.mid)) : [], F = flow(title);
    F.step(title, got.live ? h('p', null, `The new settings are used from now on.${held || c.length ? '' : ' Nobody is signed out.'}`) : null,
      held ? h('p', null, 'Company sign-in only applies again as soon as this is on. ', mustNow(c, n)) : c.length ? h('p', null, mustNow(c, n)) : null, other ? h('p', null, 'Everyone does the first sign-in again, with an emailed code.') : null,
      h('div', { class: 'actions' }, act(F, 'Turn it on', async () => { await sure(go); F.close(); focusOn('result'); }), closeBtn(F, 'Not now')));
  };

  /* ---- company sign-in only ---- */
  const setBy = () => (pol.by === team.me.mid ? 'you' : called(team.member(pol.by)));
  const theSwitch = () => {
    if (!pol || (!got.live && !isOn())) return [];
    const ison = isOn(), ready = lately(), pm = team.primary(), who = pm === team.me.mid ? 'You' : called(team.member(pm));
    const text = pol.unsure ? 'Vdex could not check who set this. Set it again to be sure.' : !ison ? '' : pol.paused === 'domain' ? `On, paused: ${lacks() ? lacks() + ' is not proven' : 'no email domain is proven'}. Everyone can sign in with an email code.`
      : pol.paused === 'enterprise' ? 'On, paused: Enterprise ended. Everyone can sign in with an email code until the team is on Enterprise again.' : pol.paused === 'setup' && isSaml(got.live) ? ((got.live.saml || {}).down ? 'On, paused: this is on Vdex’s side. Everyone can sign in with an email code.' : 'On, paused until the new certificate has worked. Everyone can sign in with an email code.') : pol.paused === 'setup' ? 'On, paused: company sign-in is not set up. Everyone can sign in with an email code.' : `On. The sign-in settings were last changed by ${setBy()} on ${day(pol.at)}.`;
    return [h('label', { class: 'check', for: id('only') }, h('input', { type: 'checkbox', id: id('only'), checked: ison, disabled: !ison && (!ready || !may() || !reach().length), 'aria-describedby': id('only-hint'), onchange: e => { const to = e.target.checked; e.target.checked = ison; if (to) onlySheet(); else onlyOff(); } }), h('span', null, 'Company sign-in only')),
      h('p', { class: 'muted small', id: id('only-hint') }, `Staff at ${google(got.live) ? got.live.hd : 'your proven domains'} must use company sign-in. The primary admin (${who}), freelancers, guests and people at other domains keep email codes.`),
      text ? h('p', { class: 'small', 'data-sso-only': pol.unsure ? 'unsure' : pol.paused || 'on' }, text) : null,
      pol.unsure ? h('div', { class: 'actions' }, btn('Set it again', 'only-again', () => pinOk('set company sign-in only').then(ok => ok && run('switch', () => only(true))))) : null,
      !ison && may() && reach().length && !ready && !(isSaml(got.live) && (got.live.saml || {}).down) ? [h('p', { class: 'small', 'data-sso-only': 'untested' }, 'Try company sign-in first (it must have worked in the last hour).'), h('div', { class: 'actions' }, btn('Test it', 'only-test', () => goTest(true)))] : null, line('switch')];
  };
  // Set: from there on it stands, whatever becomes of reading the settings again. It may sign this very device out, if its
  // person is one of those who have to sign in with the company now.
  const only = async to => { pol = await P.set(team, { ssoOnly: to }); if (!to) tell('switch', 'Everyone can use an email code again.'); else told.switch = null; return read(team).catch(e => { if (to) cut(e); return got; }); };
  const cut = e => { if (e && e.code === 'unauthorised') { const t = 'Company sign-in only is on. Sign in again with your company.'; toast(t); announce(t); } };
  const mustNow = (c, r) => [h('strong', null, plural(c.length, 'person', 'people')), ` at ${domWords(r)} ${c.length === 1 ? 'signs' : 'sign'} in with your company from now on. ${c.length === 1 ? 'If they signed in with an email code, they' : 'Those who signed in with an email code'} are signed out now. What they have changed on their devices is kept, and goes to the team once they are in.${c.some(m => m.mid === team.me.mid) ? ' You are one of them.' : ''}`];
  const onlyOff = async () => { if (await pinOk('turn off company sign-in only')) run('switch', () => only(false)); };
  const onlySheet = () => {
    const w = whom(team, reach()), at = google(got.live) ? got.live.hd : 'a proven domain', c = w.covered, unused = c.filter(m => !got.links.some(l => l.mid === m.mid)), F = flow('Only company sign-in?'), p = w.primary || {};
    const keepers = [w.primary ? `${called(p)} (primary admin)` : '', w.outside.length ? `${w.outside.length} ${w.outside.length === 1 ? 'freelancer or guest' : 'freelancers and guests'}` : '',
      w.elsewhere.length ? (w.elsewhere.length === 1 ? `${called(w.elsewhere[0])}, whose address is not at ${at}` : `${called(w.elsewhere[0])} and ${w.elsewhere.length - 1} more, whose addresses are not at ${at}`) : ''].filter(Boolean).join('; ');
    F.step('Only company sign-in?',
      h('p', null, mustNow(c)),
      h('p', null, h('strong', null, 'These keep email codes: '), keepers + '.'),
      unused.length ? h('p', null, `${unused.length} of the ${c.length} ${unused.length === 1 ? 'has' : 'have'} not used company sign-in yet: ${names(unused.map(called))}. Check they are given Vdex at your provider.`) : null,
      h('p', null, 'Anyone on an older Vdex has to update it to sign in.'),
      h('p', null, `If your company’s sign-in stops working, ${p.email || 'the primary admin'} can still sign in with an email code and turn this off. Make sure that inbox opens without your company’s sign-in.`),
      h('div', { class: 'actions' }, act(F, 'Turn it on', async () => { if (!(await pinOk('turn on company sign-in only'))) return; await sure(() => only(true)); F.close(); focusOn('only'); if (!out()) announce('Company sign-in only is on.'); }), closeBtn(F, 'Not now')));
  };

  /* ---- 4: people ---- */
  const people = (w, linked) => {
    const rest = w.here.filter(m => !linked.includes(m)), who = l => called(team.member(l.mid));
    return [h('p', { class: 'small' }, `${linked.length} of ${w.here.length} ${w.here.length === 1 ? 'person' : 'people'} at ${domWords() || 'your domains'} ${linked.length === 1 ? 'has' : 'have'} used company sign-in.`),
      rest.length ? h('details', { class: 'org-sso-part', open: whoOpen, ontoggle: e => { whoOpen = e.target.open; } }, h('summary', { 'data-fk': 'sso-who' }, 'Who has not?'), h('ul', { class: 'org-list' }, rest.map(m => h('li', null, called(m))))) : null,
      h('ul', { class: 'org-list' }, [...got.links].sort((a, b) => who(a).localeCompare(who(b))).map(l => h('li', { class: 'org-device', 'data-sso-link': l.mid }, h('p', null, `${who(l)}, since ${day(l.at)}`), h('div', { class: 'actions' }, btn('Unlink', 'unlink-' + l.mid, () => unlink(l), 'ghost small', { 'aria-label': `Unlink ${who(l)}’s company account` }))))),
      isSaml(got.live) ? h('p', { class: 'muted small' }, 'If Vdex stops several people because their company account has changed, your provider’s Name ID changes each time. Set it to something that does not change.') : null, line('people')];
  };
  const unlink = l => {
    const n = called(team.member(l.mid)), F = flow(`Unlink ${n}’s company account?`);
    F.step(`Unlink ${n}’s company account?`, h('p', null, 'Do this if their company account was made again or their address changed. They stay signed in; next time they do the first sign-in again, with an emailed code.'),
      h('div', { class: 'actions' }, act(F, 'Unlink', async () => { await sure(async () => { const g = await send(team, got, 'unlink', { mid: l.mid }, { do: 'unlink', t: n }); tell('people', `${n}’s company account is unlinked.`); return g; }); F.close(); focusOn(open.people.hidden ? 's-try' : 's-people'); }), closeBtn(F, 'Cancel')));
  };

  /* ---- off, and gone ---- */
  const more = () => [got.live ? btn('Turn it off', 'off', () => away(false)) : null, got.live || started(got.next) || isOn() ? btn('Remove company sign-in', 'remove', () => away(true), 'danger') : null];
  // Turns it off, or removes it: "company sign-in only" first, if that is on, and then what is left. If the second does not go
  // through, the first stands, and is said.
  const away = gone => {
    const title = gone ? 'Remove company sign-in?' : 'Turn off company sign-in?', F = flow(title);
    // (drawn again, and asked again, if the settings turn out to be others than those it was about)
    const ask = () => {
      const m = mark();
      F.step(title,
        h('p', null, !got.live ? 'The settings you saved are deleted. Nobody signs in with them now.' : `People at ${domWords() || 'your domains'} sign in with an emailed code from their next sign-in. Nobody is signed out now${gone ? ', and links to company accounts are forgotten' : '. The settings are kept, so it can be turned on again'}.`),
        !gone && got.live && started(got.next) ? h('p', null, h('strong', null, isSaml(got.next) ? 'The other SAML setup you started is deleted, and its two addresses stop being used.' : 'The new settings you saved and have not turned on are deleted.')) : null,
        gone && withSaml() ? h('p', null, 'Setting SAML up again gives you new addresses. The app at your provider stops working: delete it there too.') : null,
        isOn() ? h('p', null, 'Company sign-in only is turned off too.') : null,
        h('div', { class: 'actions' }, act(F, gone ? 'Remove it' : 'Turn it off', async () => {
          if (!(await pinOk(gone ? 'remove company sign-in' : 'turn off company sign-in'))) return;
          let half = false;
          try {
            await sure(async () => {
              await still(m);
              if (isOn()) { const g = await only(false); half = true; told.switch = null; const now = mark(); got = tidy(g); if (mark() !== now) throw CHANGED(); }
              const g = await send(team, got, gone ? 'clear' : 'off', {}, { do: gone ? 'clear' : 'off' }); if (gone) clean(); told.try = null; return g;
            });
          } catch (e) {
            if (!got.live && !(gone && (started(got.next) || isOn()))) { F.close(); toast(`${half ? 'Company sign-in only is off now. ' : ''}The settings have changed since you looked.`); return; }
            if (mark() !== m) ask();
            throw half ? said(`Company sign-in only is off now, but the rest did not go through. ${e.message}`) : e;
          }
          const t = gone ? 'Company sign-in is removed.' : 'Company sign-in is off.'; toast(t); F.close(); announce(t); focusOn('s-' + (stage() || 'try'));
        }, gone ? 'btn danger' : 'btn primary'), closeBtn(F, 'Not now')));
    };
    ask();
  };

  /* ---- doing things ---- */
  // Turning off, removing and forgetting name no version to the server, so the settings are read again just before: another
  // admin may have turned on what this card still shows as a draft.
  const CHANGED = () => Object.assign(new Error('conflict'), { code: 'conflict' });
  const still = async m => { const [g, p] = await Promise.all([read(team), P.read(team)]); got = tidy(g); pol = p; if (mark() !== m) throw CHANGED(); };
  // One thing at a time: `fn` answers the settings as they are after it. sure(): for a sheet, which says itself what went wrong.
  const take = g => { const before = stage(); got = tidy(g); const now = stage(); learnt(); if (now !== before && now) to(now); return now !== before ? now : ''; };
  const sure = async fn => {
    if (busy) throw said('Vdex is still busy with the last change. Try again in a moment.'); busy = true;
    try { take(await fn()); } catch (e) { if (e && e.said) throw e; const text = words(e, team, withSaml()); await load(true); throw Object.assign(said(text), { why: (e && e.body && e.body.why) || '' }); } finally { busy = false; draw(); }
  };
  const run = async (part, fn, moves = true) => {
    if (busy) return; busy = true; told[part] = { text: 'One moment…' }; errs = {}; root.setAttribute('aria-busy', 'true'); draw();
    let went = '';
    try { const g = await fn(); if (told[part] && told[part].text === 'One moment…') told[part] = null; went = take(g); }
    catch (e) {
      if (!on) return;
      const b = (e && e.body) || {}, at = e && e.code === 'bad-request' && BAD[b.why], under = at && PROVIDERS[chosen()] && (PROVIDERS[chosen()].boxes.find(q => q.k === at[0]) || PROVIDERS[chosen()].boxes[0]);
      const boxed = part === 'provider' && S && chosen() === 'auth0' && e && e.code === 'bad-request' ? S.under(b.why) : '';
      if (boxed) told[part] = null; else if (part === 'provider' && under) { errs[under.k] = at[1]; told[part] = null; } else tell(part, e && e.said ? e.message : words(e, team, withSaml()), true);
      if (e && ['conflict', 'replay', 'sso-only', 'bad-request', 'enterprise', 'not-found'].includes(e.code)) await load(true);
      went = Object.keys(errs)[0] || '';
      busy = false; root.removeAttribute('aria-busy'); draw(); if (errs[went]) focusOn(went); else if (boxed) { const f = document.getElementById(boxed); if (f) f.focus(); }
      return;
    }
    busy = false; root.removeAttribute('aria-busy'); draw(); if (went && moves) focusOn('s-' + went); else if (moves && (!document.activeElement || document.activeElement === document.body)) focusOn(part === 'switch' ? 'only' : 's-' + part); go();
  };
  // The parts open and closed as the work moves on to `k` ('': all done).
  const to = k => { for (const [p] of PARTS) open[p].open = p === k; };
  // SAML's half, once something here is SAML's: this answers at once, and the card is drawn again when it has come.
  const c = { got: () => got, team, run, sure: fn => sure(fn), send, draft: p => draft(p), tell, line, btn, flow, typed: () => typed, keep: () => keep(), clean: () => clean(), still: m => still(m), mark: () => mark(), may, focusOn, draw: () => draw(), again: () => held(), busy: () => busy, isOn, test: isLive => goTest(isLive), go: part => { want = part; } };
  const need = () => { if (S || samlBad || !withSaml()) return; samlUi().then(m => { S = S || m.parts(c); }, () => { samlBad = true; }).then(() => { if (on && got) { unpressed(draw); go(); changed(); } }); };
  const tidy = g => ({ ...g, links: g.links || [], domains: g.domains || [] });
  const doms = g => { last.set(team, { ...last.get(team), doms: g.list }); const now = g.list.filter(r => r.stands).map(r => r.domain); if (got && now.join() !== got.domains.join() && !busy) { load(); return; } draw(); changed(); };
  const learnt = () => {
    const l = [...got.links].sort((a, b) => b.seen - a.seen).find(r => r.days), t = got.test, was = x.company || {}, now = { on: !!got.live, only: isOn(), days: (got.live && t && t.live && !t.why && t.days) || (l ? l.days : 0) };
    last.set(team, { ...last.get(team), got, pol }); x.company = now; if (!!was.on !== now.on || !!was.only !== now.only || (now.on && (was.days || 0) !== now.days)) settled();
    changed();
  };
  const load = async (inside = false) => {
    if (!team.can('admin') || out() || (busy && !inside)) { draw(); return; }
    try {
      const [g, p] = await Promise.all([read(team), P.read(team)]); if (!on) return;
      if (pol && pol.ssoOnly && pol.paused === 'enterprise' && p.ssoOnly && !p.paused) { toast('Company sign-in only applies again.'); announce('Company sign-in only applies again.'); }
      got = tidy(g); pol = p; failed = ''; stale = false; if (!S && withSaml()) { const m = await samlUi().catch(() => null); if (!on) return; if (m) S = S || m.parts(c); } learnt();
    } catch (e) { if (!on) return; if (!got) failed = e && e.code === 'offline' ? 'Company sign-in could not be fetched. Check the connection.' : words(e, team); draw(); return; }
    if (first) await arrive();
    unpressed(draw); go();
  };
  // As the page opens: what was typed before, and a test that was under way: its result, or that it came back with nothing.
  const arrive = async () => {
    first = false; to(stage());
    const [t0, seen, going] = await Promise.all(['ssoTyped', 'ssoSeen', 'ssoGoing'].map(k => x.db.get('meta', k).catch(() => null)));
    if (t0 && typeof t0 === 'object' && t0.p && PROVIDERS[t0.p]) typed = t0;
    const t = got.test, mine = t && t.by === me;
    if (going && going.purpose === 'test' && !going.shown) { x.db.put('meta', 'ssoGoing', { ...going, shown: true }).catch(() => {}); if (mine && !t.at && Date.now() < going.until) none = true; }
    if (mine && ((t.at && t.at !== seen && Date.now() - t.at < 5 * MIN) || none) && !want) { want = 'result'; x.db.put('meta', 'ssoSeen', t.at || 0).catch(() => {}); }
  };
  // (a new certificate pauses "company sign-in only", and one that works, or the old one back, ends that: read after each)
  const held = async () => { if (isOn()) pol = await P.read(team).catch(e => { cut(e); return pol; }); };
  // Where show() or the way back from a test wants the person.
  const go = () => {
    if (!want || !got || !root.isConnected || state.parentNode !== root) return; const k = want === 'result' ? 'try' : want, f = want; want = '';
    if (k === 'saml' ? !box.saml.firstChild : !open[k]) return; if (open[k]) open[k].open = true;
    // (not behind the PIN: Vdex gives the page back first, and moves the focus as it does)
    const look = () => { if (!on) return; if (U.covered()) { setTimeout(look, 200); return; } setTimeout(() => { const e = document.getElementById(id(f === 'result' ? 'result' : 's-' + k)); if (on && e && !U.covered()) { const g = e.closest('.org-group'); if (g) g.open = true; e.scrollIntoView({ block: 'center' }); e.focus(); } }, 120); };
    look();
  };
  mounted = go;
  const ent = () => { const b = team.billing || {}; return [b.ent, b.entGrace, b.entEnded].join(); }; let was = ent();
  // (signed in again, let in again, or reachable again: what could not be read before is read now)
  const soft = () => { if (!out() && (stale || (!got && failed))) load(); else unpressed(draw); }, again = () => { if (document.visibilityState === 'visible' && got && got.test && got.test.by === me && !got.test.at) load(); };
  addEventListener('org-change', soft); document.addEventListener('visibilitychange', again);
  offs.push(() => { removeEventListener('org-change', soft); document.removeEventListener('visibilitychange', again); clearTimeout(keepT); clearTimeout(draftT); if (Object.keys(typed).length) x.db.put('meta', 'ssoTyped', typed).catch(() => {}); if (offDom) offDom(); if (mounted === go) mounted = null; },
    live.on('domainNotice', () => load()), team.on('billing', () => { if (ent() !== was) { was = ent(); load(); } }), team.on('change', e => { if (e && e.log) soft(); }), team.on('sync', () => { if (!got && failed) load(); }), team.on('gone', soft), team.on('alert', soft));
  load();
  return () => { on = false; for (const f of offs) try { f(); } catch { /* gone */ } root.remove(); };
}
