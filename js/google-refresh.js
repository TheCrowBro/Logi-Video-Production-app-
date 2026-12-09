// Google Drive stays signed in. Google gives a page an hour's access at a time, and Vdex used to ask the person again
// each hour. Now a sign-in asks Google for a one-time code instead, and Vdex's server (cloudflare/google-token.mjs,
// which holds the client secret of Vdex's Google client) turns it into an hour's access and a renewal key. The key
// stays on this device; when the hour is up, js/providers.js googleToken() sends it to the server for a new hour, with
// no window and no tap, until the person disconnects Google in Vdex or removes Vdex from their Google account.
//  - Only with Vdex's own Google client (a developer's own has no secret on Vdex's server), and only while the server
//    says renewals are on: without its secret it answers 'off', and Vdex signs in as before, an hour at a time.
//  - The key is kept under logi-google-refresh, on this device only: never in the database, so never in a backup,
//    a copy in the cloud, a team's data, a share link or a report. The lock seals it with the other sign-ins
//    (js/lock.js), and Erase all data and Disconnect give it back to Google.
//  - Google's sign-in always shows its consent screen when it gives a code (Google's own sign-in script asks for it),
//    which is the only time Google hands out a renewal key; so the code is asked for only when no key covers what is
//    needed, and the hour-at-a-time sign-ins of before are asked once more, then never again.
import * as native from './native.js';
import { SITE } from './version.js';

const KEY = 'logi-google-refresh'; // { token, scopes }: the renewal key and the permissions it covers
const LS = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const held = () => { try { const h = JSON.parse(LS.get(KEY)); return h && typeof h.token === 'string' && h.token ? { token: h.token, scopes: String(h.scopes || '') } : null; } catch { return null; } };
const hold = h => (h ? LS.set(KEY, JSON.stringify(h)) : LS.del(KEY));
const list = s => String(s || '').split(' ').filter(Boolean);
const covers = (have, want) => { const h = new Set(list(have)); return list(want).every(p => h.has(p)); };
const both = (a, b) => { const h = new Set(list(b)); return list(a).filter(p => h.has(p)).join(' '); };
// The server: the site's own address on the website and in the phone apps, which are the website; the live site from
// the desktop app, whose page is at http://localhost:47831 (the server answers that page's requests, CORS and all).
// The desktop app on a stand-in port (another program held its usual one) is not one of Vdex's pages to the server:
// there nothing is asked, and Google's sign-in is refused as before (js/providers.js desktopAway).
const DESKTOP = 'http://localhost:47831';
const at = () => (window.vdexDesktop ? SITE : location.origin + '/') + 'google/token';
const away = () => !!window.vdexDesktop && location.origin !== DESKTOP;
async function ask(body, keepalive) {
  if (away()) throw new Error('not from the desktop app\'s own address');
  const r = await fetch(at(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'omit', keepalive: !!keepalive });
  let j = null; try { j = await r.json(); } catch { /* not an answer */ }
  return j && typeof j === 'object' ? j : { error: 'upstream' };
}
const notNow = () => { const e = new Error('Google Drive could not be reached to renew the sign-in. Vdex tries again by itself; Sign in works too.'); e.name = 'NotAllowedError'; return e; };

// Whether the server renews: asked once per visit (as Google's sign-in script loads, so the answer is in before a tap
// opens Google's window). No answer is asked again next time; 'off' stands until the page is opened again.
let isOn = null;
export const on = () => isOn || (away() ? Promise.resolve(false) : (isOn = ask({ check: true }).then(j => j.on === true, () => { isOn = null; return false; })));

// A new hour for these permissions, if the key covers them. → Google's answer ({ access_token, expires_in, scope }),
// or null: no key, a key that does not cover them, a key Google no longer honours (dropped here), or renewals off.
// Throws a NotAllowedError, keeping the key, when the server or Google could not be reached. One renewal at a time:
// a second caller while one is on its way waits for the same answer.
let running = null;
export async function renew(scope) {
  const h = held();
  if (!h || !covers(h.scopes, scope) || away()) return null;
  const j = await (running || (running = (async () => {
    let r; try { r = await ask({ refresh: h.token }); } catch { throw notNow(); }
    if (typeof r.access_token === 'string' && r.access_token) {
      // What Vdex uses now, not when it asked: a Disconnect on the way let go of a part (or of the key: then no hour
      // is handed out for a sign-in just given back). Of that, only what Google says the key covers.
      const now = held(), same = now && now.token === h.token, base = same ? now.scopes : h.scopes;
      if (!now) return null;
      const scopes = list(r.scope).length ? both(base, r.scope) : base;
      if (same) hold({ token: r.refresh_token || h.token, scopes });
      return { access_token: r.access_token, expires_in: r.expires_in, scope: scopes };
    }
    if (r.error === 'invalid_grant') { const now = held(); if (now && now.token === h.token) hold(null); return null; } // removed in the Google account, or run out
    if (r.error === 'off') { isOn = Promise.resolve(false); return null; } // turned off since: the next tap signs in as before, with no code window
    throw notNow();
  })().finally(() => { running = null; })));
  return j && covers(j.scope, scope) ? j : null;
}

// The one-time code from Google's sign-in, made into an hour's access and a renewal key (kept). → Google's answer as
// the sign-in of before gave it, or { error }. A server that cannot do it now makes the next tap sign in as before.
async function exchange(code, redirect, verifier, asked) {
  let r; try { r = await ask({ code, redirect_uri: redirect, ...(verifier ? { code_verifier: verifier } : {}) }); } catch { r = { error: 'failed' }; }
  if (typeof r.access_token !== 'string' || !r.access_token) { if (r.error !== 'invalid_grant') isOn = Promise.resolve(false); return { error: 'failed' }; } // invalid_grant: a code too old, or used already
  const scope = r.scope || asked;
  if (r.refresh_token) hold({ token: r.refresh_token, scopes: both(scope, asked) }); // only what Vdex asked for, though Google may name more it was given before
  return { access_token: r.access_token, expires_in: r.expires_in, scope };
}

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));

// Google's sign-in for a code, wherever Vdex runs: the desktop app's page in the web browser, Vdex's own page in the
// iPhone app's sign-in window (signin-google.html), and Google's window on the website and in the Google Play app.
// → Google's answer as the sign-in of before gave it, or { error }, or null when the phone's window was closed.
export async function signIn(client, scope, hint) {
  if (window.vdexDesktop && window.vdexDesktop.googleSignIn) {
    const r = (await window.vdexDesktop.googleSignIn({ client, scope, hint, code: true })) || { error: 'failed' };
    return r.code ? exchange(String(r.code), 'postmessage', '', scope) : r;
  }
  if (native.auth.available()) {
    // The page's other way (Google's page and back to signin-google.html) carries a challenge whose answer only this
    // page holds (PKCE), so a code read on its way back is no use to anyone else.
    const verifier = random(48), challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))), state = random(16);
    const q = new URLSearchParams({ client, scope, code: '1', state, challenge });
    const back = await native.auth.start(`${location.origin}${location.pathname.replace(/[^/]*$/, '')}signin-google.html?${q}${hint ? '#hint=' + encodeURIComponent(hint) : ''}`);
    if (!back) return null;
    const r = Object.fromEntries(new URL(back).searchParams);
    if (!r.code) return r; // a refusal
    if (r.state !== state) return { error: 'failed' }; // not the sign-in this tap started: 'Tap again to retry'
    const redirect = r.redirect_uri === 'postmessage' ? 'postmessage' : String(r.redirect_uri || '');
    return exchange(r.code, redirect, redirect === 'postmessage' ? '' : verifier, scope);
  }
  return new Promise(res => {
    window.google.accounts.oauth2.initCodeClient({
      client_id: client, scope, ux_mode: 'popup', include_granted_scopes: true, ...(hint ? { login_hint: hint } : {}),
      callback: r => res(r && r.code ? exchange(r.code, 'postmessage', '', scope) : { error: (r && r.error) || 'failed' }),
      error_callback: e => res({ error: (e && e.type) || 'failed' }),
    }).requestCode();
  });
}

// Vdex lets go of these permissions (Disconnect): once it uses none of what the key covers, the key is dropped.
export function letGo(scope) {
  const h = held(); if (!h) return;
  const drop = new Set(list(scope)), left = list(h.scopes).filter(p => !drop.has(p));
  if (left.length) hold({ token: h.token, scopes: left.join(' ') }); else forget();
}
// Erase all data, and the last Disconnect: the key is dropped from this device only. It is NOT given back to Google:
// giving one back ends the whole sign-in for that Google account, which would sign out Vdex on the person's other
// devices too. Google ends a key left unused for about six months; anyone can end them all at once in their Google
// account (Security → Third-party connections → Vdex).
export function forget() { hold(null); }
