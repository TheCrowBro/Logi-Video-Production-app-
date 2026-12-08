// Google's sign-in for the iPhone app (js/providers.js googleToken): Google refuses to sign in inside an app's web
// view, so the app opens this page of the website in the phone's own sign-in window. The page asks Google the way the
// website does (its sign-in window), and hands the answer to the app on the vdex:// address, where the sign-in window
// ends. If Google's window cannot open here, the other way sends the page to Google and back (that way needs this
// page's address registered with Google: docs/turn-on-sign-in.md).
// Asked with code=1 (js/google-refresh.js), the answer is a one-time code, which the app has Vdex's server make into
// an hour's access and a renewal key, so Google Drive stays signed in. The other way then asks for the code with the
// challenge the app sent (PKCE: only the app holds its answer) and comes back with it in the address. Asked without,
// as an app from before 1.7.9 asks, the answer is an hour's access, as it always was.
(function () {
  var q = new URLSearchParams(location.search), client = q.get('client') || '', scope = q.get('scope') || '';
  var wantCode = q.get('code') === '1', appState = q.get('state') || '', challenge = q.get('challenge') || '';
  var h0 = new URLSearchParams(location.hash.slice(1)), hint = h0.has('state') ? '' : h0.get('hint') || ''; // the account's address comes after the #
  if (hint) history.replaceState(null, '', location.pathname + location.search);
  var t = document.getElementById('t'), go = document.getElementById('go'), alt = document.getElementById('alt'), other = document.getElementById('other');
  var back = function (r) { (window.__vdexSignin || function (u) { location.replace(u); })('vdex://signin?' + new URLSearchParams(Object.assign({ google: '1' }, r))); };
  var rand = function () { var a = new Uint8Array(16); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return b.toString(16).padStart(2, '0'); }).join(''); };
  var here = location.origin + location.pathname;
  // Back from Google the other way with a code: in the address, for the sign-in this page started.
  if (q.get('state') && /^vdexg-/.test(q.get('state')) && (q.has('code') || q.has('error'))) {
    var mine = {}; try { mine = JSON.parse(sessionStorage.getItem('vdex-google-code')) || {}; } catch (e) { /* none */ }
    sessionStorage.removeItem('vdex-google-code');
    history.replaceState(null, '', location.pathname);
    if (mine.s && q.get('state') === mine.s) { back(q.get('code') ? { code: q.get('code'), scope: q.get('scope') || mine.scope || '', state: mine.app || '', redirect_uri: here } : { error: q.get('error') || 'failed' }); return; }
    t.textContent = 'That sign-in was out of date. Go back to Vdex and tap Connect again.'; go.hidden = true; return;
  }
  // Back from Google the other way: the answer is after the #, for the sign-in this page started.
  if (location.hash.length > 1 && h0.has('state')) {
    var h = h0, want = sessionStorage.getItem('vdex-google-state');
    sessionStorage.removeItem('vdex-google-state');
    history.replaceState(null, '', location.pathname + location.search);
    if (want && h.get('state') === want) { back(h.get('access_token') ? { access_token: h.get('access_token'), expires_in: h.get('expires_in') || '3600', scope: h.get('scope') || scope } : { error: h.get('error') || 'failed' }); return; }
  }
  if (!client || !scope || (wantCode && (!appState || !challenge))) { t.textContent = 'The Vdex app opens this page when you connect Google Drive or Google Calendar; on its own it does nothing.'; go.hidden = true; return; }
  var failed = function (why) { alt.hidden = false; t.textContent = why; go.disabled = false; };
  var refused = function (e) { var why = e && e.type; if (why === 'popup_failed_to_open' || why === 'popup_closed') failed(why === 'popup_closed' ? 'The Google window was closed before signing in. Try again, or sign in the other way.' : 'Google’s window could not open here. Sign in the other way.'); else back({ error: why || 'failed' }); };
  go.onclick = function () {
    go.disabled = true;
    if (!(window.google && google.accounts && google.accounts.oauth2)) return failed('Google’s sign-in did not load. Check the connection and try again, or sign in the other way.');
    if (wantCode) {
      var c = { client_id: client, scope: scope, ux_mode: 'popup', include_granted_scopes: true, error_callback: refused,
        callback: function (r) { r.error || !r.code ? back({ error: r.error || 'failed' }) : back({ code: r.code, scope: r.scope || scope, state: appState, redirect_uri: 'postmessage' }); } };
      if (hint) c.login_hint = hint;
      return google.accounts.oauth2.initCodeClient(c).requestCode();
    }
    google.accounts.oauth2.initTokenClient({
      client_id: client, scope: scope,
      callback: function (r) { r.error ? back({ error: r.error }) : back({ access_token: r.access_token, expires_in: String(r.expires_in || 3600), scope: r.scope || scope }); },
      error_callback: refused,
    }).requestAccessToken(hint ? { prompt: '', login_hint: hint } : { prompt: '' });
  };
  other.onclick = function () {
    var state = 'vdexg-' + rand(), p;
    if (wantCode) {
      sessionStorage.setItem('vdex-google-code', JSON.stringify({ s: state, app: appState, scope: scope }));
      // Offline access and Google's consent screen: the only way Google hands out a renewal key.
      p = new URLSearchParams({ client_id: client, redirect_uri: here, response_type: 'code', scope: scope, include_granted_scopes: 'true', access_type: 'offline', prompt: 'consent', state: state, code_challenge: challenge, code_challenge_method: 'S256' });
    } else {
      sessionStorage.setItem('vdex-google-state', state);
      p = new URLSearchParams({ client_id: client, redirect_uri: here, response_type: 'token', scope: scope, include_granted_scopes: 'true', state: state, prompt: '' });
    }
    if (hint) p.set('login_hint', hint);
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p;
  };
  go.disabled = false;
})();
