// Vdex for Organisations, the server: Auth0's Management API (B6, Part D). A team whose provider speaks only SAML signs
// in through Auth0 by Okta, in the European Union: one connection and one organization there for each setup, both under
// one name that Vdex makes up and that says nothing of the team or the customer. This module makes, changes and removes
// them, and deletes the people Auth0 noted at a sign-in. It keeps nothing and knows no team: what exists there is the
// Meter's list (samlmeter.mjs).
//
// Nothing Auth0 answers, and no secret or token, is ever in an error, an answer or a log: a failure is an Auth0Error
// whose `why` is `saml-refused` (it will not take these details) or `saml-down` (anything else), and one log line,
// `org auth0 <step> <status>`.
//
// The last argument of each call that asks Auth0, all optional:
//   tell(kind, name)   the owner should know: `keys` (Auth0 refuses Vdex's own keys), `odd` (something there is not what
//                      Vdex made, and was left alone). Left out: the Meter emails the owner (auth0-tell)
//   pace()             waited for before each request
//   busy()             Auth0 has had enough requests, or does not answer: leave the rest for later
import { b64u, sha256, utf8 } from '../../js/org/keys.js';
import { conf, limit, numberOf, meter } from './secrets.mjs';

export class Auth0Error extends Error { constructor(why) { super(why); this.name = 'Auth0Error'; this.why = why; } }
const down = () => { throw new Auth0Error('saml-down'); };
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const CON = /^con_[A-Za-z0-9]{1,64}$/, ORG = /^org_[A-Za-z0-9]{1,64}$/;
export const NAME = /^vdex-[0-9a-f]{16}$/;

/* ------------------------------------------------------ settings ------------------------------------------------------ */
// The owner's Auth0 settings, or null unless every one is there and the tenant is in the European Union (the public list
// of sub-processors promises it). `host`: the tenant's own address, where the Management API is. `signin`: where people
// pass through, which is the same unless the owner has given it an address of ours (ORG_AUTH0_SIGNIN).
export function auth0(env) {
  const v = n => String(conf(env, 'ORG_AUTH0_' + n) || '').trim(), host = v('DOMAIN'), m = /^([a-z0-9-]{1,63})\.eu(-\d)?\.auth0\.com$/.exec(host), signin = v('SIGNIN') || host;
  const [clientId, secret, mgmtId, mgmtSecret] = ['CLIENT_ID', 'CLIENT_SECRET', 'MGMT_CLIENT_ID', 'MGMT_CLIENT_SECRET'].map(v);
  if (!m || !HOST.test(signin) || !clientId || !secret || !mgmtId || !mgmtSecret) return null;
  return { tenant: m[1], host, signin, issuer: 'https://' + signin + '/', clientId, secret, mgmtId, mgmtSecret, max: numberOf(env, 'ORG_AUTH0_MAX', 1) };
}
export const newName = () => 'vdex-' + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
// The two addresses a customer's own provider asks for. They follow from the name alone, so an admin can be shown them
// before anything is made at Auth0.
export const shownFor = (a, name) => ({ acs: 'https://' + a.signin + '/login/callback?connection=' + name, entity: 'urn:auth0:' + a.tenant + ':' + name });

const CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/';
// The whole of a connection's options, every time: Auth0 replaces them all, and fills whatever is left out with its own
// choices. `s`: { signIn, cert, bind } (js/org/saml.js cleanSaml).
export function optionsFrom(a, name, s) {
  const pem = '-----BEGIN CERTIFICATE-----\n' + s.cert.match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n';
  return {
    signInEndpoint: s.signIn, signingCert: btoa(pem), protocolBinding: 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-' + (s.bind === 'post' ? 'POST' : 'Redirect'), entityId: shownFor(a, name).entity,
    signSAMLRequest: true, signatureAlgorithm: 'rsa-sha256', digestAlgorithm: 'sha256', disableSignout: true, debug: false, idpinitiated: { enabled: false },
    user_id_attribute: CLAIM + 'nameidentifier', fieldsMap: { email: ['email', CLAIM + 'emailaddress'] },
  };
}

/* ------------------------------------------------------- asking ------------------------------------------------------- */
const BODY_MAX = 512 * 1024, sleep = ms => new Promise(r => setTimeout(r, ms));
const wait = () => limit('auth0Ms', 8000);
// One request → { status, body, headers }; status 0 when there was no whole answer in time. A redirect is not followed.
async function ask(url, init) {
  try {
    const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(wait()) }), parts = []; let size = 0;
    if (res.body) { const reader = res.body.getReader(); for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > BODY_MAX) { await reader.cancel().catch(() => {}); return { status: 0, body: null }; } parts.push(value); } }
    const all = new Uint8Array(size); let i = 0; for (const p of parts) { all.set(p, i); i += p.length; }
    let body = null; try { body = JSON.parse(new TextDecoder().decode(all)); } catch { /* none, or not JSON */ }
    return { status: res.status, body, headers: res.headers };
  } catch { return { status: 0, body: null }; }
}
const failed = (step, status) => console.error('org auth0 ' + step + ' ' + status);
const tellOwner = env => (kind, name) => meter(env, 'auth0-tell', { kind, ...(name ? { name } : {}) }).catch(() => null);

// The Management API's token, kept in this copy of the Worker until a minute before it runs out. Those who ask at once
// share one request; nobody waits for another's longer than for their own.
const tokens = new Map();
async function tokenFor(env, a, on, fresh) {
  const id = a.host + '|' + a.mgmtId + '|' + b64u.enc(await sha256(utf8(a.mgmtSecret))), had = tokens.get(id);
  if (had && had.token && had.token !== fresh && Date.now() < had.until) return had.token;
  if (had && !had.token && Date.now() < had.until) { let timer; const t = await Promise.race([had.asked, new Promise(done => { timer = setTimeout(done, wait() + 500); })]); clearTimeout(timer); if (t) return t; if (t === null) down(); }
  if (tokens.size > 8) tokens.clear();
  const slot = { until: Date.now() + wait() + 500, token: null, asked: null }; tokens.set(id, slot);
  slot.asked = (async () => {
    if (on.pace) await on.pace();
    const r = await ask('https://' + a.host + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: a.mgmtId, client_secret: a.mgmtSecret, audience: 'https://' + a.host + '/api/v2/' }) });
    const t = r.status === 200 && r.body && typeof r.body.access_token === 'string' && /^[\x21-\x7e]{1,16000}$/.test(r.body.access_token) ? r.body.access_token : null;
    if (t) { slot.token = t; slot.until = Date.now() + (Number(r.body.expires_in) || 0) * 1000 - 60e3; return t; }
    if (tokens.get(id) === slot) tokens.delete(id);
    failed('token', r.status); if (r.status === 401 || r.status === 403) await (on.tell || tellOwner(env))('keys'); if (on.busy) on.busy();
    return null;
  })();
  return (await slot.asked) || down();
}
// A token Auth0 has refused is kept for a minute more at most: what it may do was fixed when it was given, so a scope the
// owner adds afterwards needs a new one. Not dropped at once, as each new one counts against the plan's number of them.
const refused = token => { for (const s of tokens.values()) if (s.token === token) s.until = Math.min(s.until, Date.now() + 60e3); };
// One request to the Management API → its answer, when that is a yes, or one of the refusals the caller can use (400,
// 404, 409). 401: a new token, once. 429: once more when Auth0 says, within 2 seconds. Anything else is `saml-down`.
async function talk(env, a, on, step, method, path, body) {
  let token = await tokenFor(env, a, on), again = true, slower = true;
  for (;;) {
    if (on.pace) await on.pace();
    const r = await ask('https://' + a.host + '/api/v2/' + path, { method, headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (r.status >= 200 && r.status < 300) return r;
    if (r.status === 401 && again) { again = false; token = await tokenFor(env, a, on, token); continue; }
    if (r.status === 429 && slower) { slower = false; const max = limit('auth0WaitMs', 2000), at = Number(r.headers.get('x-ratelimit-reset') || NaN) * 1000 - Date.now(); await sleep(at < max ? Math.max(0, at) : max); continue; }
    if (r.status !== 404 && r.status !== 409) failed(step, r.status);
    if ([400, 404, 409].includes(r.status)) return r;
    if (r.status === 401 || r.status === 403) { refused(token); await (on.tell || tellOwner(env))('keys'); }
    else if (on.busy) on.busy();
    down();
  }
}
const yes = r => (r.status < 300 ? r : down());

/* ------------------------------------------------- made, changed, removed ------------------------------------------------- */
// What is there under an id Vdex wrote down: true if it is the one Vdex made, false if it is gone. Anything else under
// that id is somebody else's: the owner is told, and it is not touched.
async function ours(env, a, on, row, kind) {
  const con = kind === 'con', id = row[kind], good = (con ? CON : ORG).test(id), r = good ? await talk(env, a, on, kind + '-read', 'GET', (con ? 'connections/' : 'organizations/') + id) : null;
  if (r && r.status === 404) return false;
  const b = r && r.status < 300 && r.body;
  if (r && !b) down();
  if (b && b.name === row.name && NAME.test(row.name) && (!con || b.strategy === 'samlp')) return true;
  failed(kind + '-odd', r ? r.status : 0); await (on.tell || tellOwner(env))('odd', row.name); return down();
}
// …and its id, looked up by the name, for when Auth0 made it and its answer was lost. Null: there is none.
async function find(env, a, on, name, kind) {
  if (!NAME.test(name)) down();
  const con = kind === 'con', r = await talk(env, a, on, kind + '-find', 'GET', con ? 'connections?strategy=samlp&name=' + name : 'organizations/name/' + name);
  if (!con && r.status === 404) return null;
  const hit = con ? (Array.isArray(yes(r).body) ? r.body : down()).find(c => c && c.name === name && c.strategy === 'samlp') : yes(r).body || down();
  if (!hit) return null;
  return hit.name === name && (con ? CON : ORG).test(hit.id) ? hit.id : down();
}
const change = async (env, a, on, con, name, s) => { const r = await talk(env, a, on, 'con-set', 'PATCH', 'connections/' + con, { options: optionsFrom(a, name, s) }); if (r.status === 400) throw new Auth0Error('saml-refused'); yes(r); };

// Makes what is missing of a setup, and gives what is there these details. `row`: { name, con, org } as the Meter has
// it; `wrote({ con })`, `wrote({ org })` is waited for after each is made, so that nothing made is ever forgotten, and
// may answer false to stop there (the setup was thrown away meanwhile). Safe to repeat after any failure. → { con, org }
export async function ensure(env, row, s, wrote = async () => {}, on = {}) {
  const a = auth0(env) || down(), name = NAME.test(row.name) ? row.name : down(), keep = async ids => { if ((await wrote(ids)) === false) down(); };
  let { con = null, org = null } = row, made = false;
  if (con && !(await ours(env, a, on, row, 'con'))) con = null;
  if (!con) {
    const r = await talk(env, a, on, 'con-make', 'POST', 'connections', { name, strategy: 'samlp', options: optionsFrom(a, name, s) });
    if (r.status === 400) throw new Auth0Error('saml-refused');
    if (r.status === 409) con = (await find(env, a, on, name, 'con')) || down(); // made before, its answer lost (or one of that name is still being deleted: later)
    else { con = yes(r).body && CON.test(r.body.id) ? r.body.id : down(); made = true; }
    await keep({ con });
  }
  if (!made) await change(env, a, on, con, name, s);
  yes(await talk(env, a, on, 'con-app', 'PATCH', 'connections/' + con + '/clients', [{ client_id: a.clientId, status: true }]));
  if (org && !(await ours(env, a, on, { name, org }, 'org'))) org = null;
  // Membership at sign-in: without it Auth0 lets in only people somebody has put in its organization by hand. It gives
  // nobody a place in the team, which is Vdex's to say.
  const link = { connection_id: con, assign_membership_on_login: true, show_as_button: false };
  let linked = false;
  if (!org) {
    const r = await talk(env, a, on, 'org-make', 'POST', 'organizations', { name, display_name: name, enabled_connections: [link] });
    if (r.status === 409) org = (await find(env, a, on, name, 'org')) || down();
    else { org = yes(r).body && ORG.test(r.body.id) ? r.body.id : down(); linked = true; }
    await keep({ org });
  }
  // One that was there already may be without this connection (deleted by hand and made again above, or an earlier Save
  // stopped here), and then nobody can sign in. Sent every time; 409 says that it has it.
  if (!linked) { const r = await talk(env, a, on, 'org-add', 'POST', 'organizations/' + org + '/enabled_connections', link); if (r.status !== 409) yes(r); }
  return { con, org };
}
// Other details for a connection that is there.
export async function update(env, row, s, on = {}) {
  const a = auth0(env) || down();
  if (!row.con || !(await ours(env, a, on, row, 'con'))) down();
  await change(env, a, on, row.con, row.name, s);
}
// Takes a setup away, the connection first: that ends sign-in through it, and its cost. → { con, org }: what is now gone.
export async function removeOne(env, row, on = {}) {
  const out = { con: false, org: false }, a = auth0(env); if (!a) return out;
  try {
    for (const kind of ['con', 'org']) {
      const id = row[kind] ? ((await ours(env, a, on, row, kind)) ? row[kind] : null) : await find(env, a, on, row.name, kind);
      if (id) { const r = await talk(env, a, on, kind + '-drop', 'DELETE', (kind === 'con' ? 'connections/' : 'organizations/') + id); if (r.status !== 404) yes(r); }
      out[kind] = true;
    }
  } catch (e) { if (!(e instanceof Auth0Error)) throw e; }
  return out;
}
// Deletes what Auth0 noted of a person at a sign-in. → whether it is gone. Only people who came through one of Vdex's own
// connections: any other id is nobody Vdex has to do with, and is not asked about.
export async function forgetUser(env, sub, on = {}) {
  const a = auth0(env); if (!a) return false;
  if (typeof sub !== 'string' || !/^samlp\|vdex-[0-9a-f]{16}\|./.test(sub)) return true;
  try { const r = await talk(env, a, on, 'who-drop', 'DELETE', 'users/' + encodeURIComponent(sub)); return r.status < 300 || r.status === 404; } catch (e) { if (e instanceof Auth0Error) return false; throw e; }
}
