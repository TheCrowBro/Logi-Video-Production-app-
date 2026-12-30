// Vdex for Organisations: which app this is, and what the server's switches allow in it (docs/organisations-design.md
// §4.4, §12.9). It imports nothing, so the first-use question, which everyone meets once where teams are on, costs
// a personal user this file, the question's own (js/org/first-use.js) and its styles, once, and no more.
//
// The app is told as js/install.js and js/licence-web.js tell it: the desktop app by its bridge, the iPhone app by
// Capacitor, the Google Play app by the `src=play` mark in its start address, by where it was opened from, or by the
// mark js/licence-web.js keeps once it has seen either. That mark lives in storage Chrome shares with the Play app, so
// Chrome on a phone that once opened the Play app counts as the Play app here too (§12.9).
const STATUS = 'vdex-org-status';

// app() → 'web' | 'play' | 'ios' | 'desktop' (the names of proto.js DEVICE_KINDS: what the server is told at a sign-in)
export function app() {
  if (window.vdexDesktop) return 'desktop';
  const cap = window.Capacitor;
  if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'ios') return 'ios';
  let kept = {}; try { kept = JSON.parse(localStorage.getItem('vdex-licence')) || {}; } catch { /* nothing kept */ }
  if (/[?&]src=play(&|$)/.test(location.search) || /^android-app:\/\/app\.crowmade\.vdex/.test(document.referrer) || kept.play) return 'play';
  return kept.ios ? 'ios' : 'web';
}
// A store app: nothing about buying is ever drawn in it, and it starts a team only where the server's switch says so.
export const storeApp = () => { const a = app(); return a === 'play' || a === 'ios'; };

// switches() → { mode: 'on' | 'beta' | 'off', apps: 'join' | 'on' }: what this device last heard of the server's
// switches (js/licence-web.js keeps it on the website and in the store apps; js/org/boot.js in the desktop app).
export function switches() {
  let s = null; try { s = JSON.parse(localStorage.getItem(STATUS)); } catch { /* unreadable: as off */ }
  return { mode: s && (s.mode === 'on' || s.mode === 'beta') ? s.mode : 'off', apps: s && s.apps === 'on' ? 'on' : 'join' };
}
// keep(mode, apps): what a device learnt for itself, kept for its next start: `beta`, once it has signed in from a
// team's link while teams are in their beta (the status answer of the licence says nothing then); an `on` that is
// already kept is left as it is.
export function keep(mode, apps) {
  if (mode !== 'on' && mode !== 'beta') return;
  if (mode === 'beta' && switches().mode === 'on') return;
  try { localStorage.setItem(STATUS, JSON.stringify({ mode, apps: apps === 'on' ? 'on' : 'join', at: Date.now() })); } catch { /* blocked storage */ }
}

// Starting a team: anywhere but the store apps, and in those once the server's ORG_APPS is `on`.
// `apps`: the switch as just heard from the server, where the caller has it; else what is kept.
export const mayStart = apps => !storeApp() || (apps || switches().apps) === 'on';
// Prices, Buy and seats: never in a store app, in any state (§12.9). The screens are U2's; this is the one answer.
export const maySell = () => !storeApp();

// css(name) → Promise: one <link rel="stylesheet"> for js/org/<name>.css, added once; resolves when it has loaded,
// and also when it could not be (a screen without its own styles still works, in the app's).
const sheets = new Map();
export function css(name) {
  if (!sheets.has(name)) sheets.set(name, new Promise(res => {
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = new URL(`./${name}.css`, import.meta.url).href; link.dataset.org = name;
    link.onload = () => res(true); link.onerror = () => { sheets.delete(name); link.remove(); res(false); };
    document.head.append(link);
  }));
  return sheets.get(name);
}
// What a person is told once their company's staff list no longer has them (B6, docs/organisations-design.md §12.11), on every
// screen that says it. Nothing they can do in Vdex opens the team again; `team`: its name, where it is known.
export const STOPPED = (team = 'this team') => `Your company has stopped your access to ${team}. Nothing goes to the team or comes from it. Ask your admin: only they can let you back in.`;
// Every fold around an element opened (the Team page's groups), so that it can be scrolled to and given the focus.
export const unfold = el => { for (let d = el && el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true; };
