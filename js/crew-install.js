// Install first, browser as fallback: what a crew link shows to someone who does not have Vdex. Before the shoot
// info, a screen offers to install Vdex (one tap where the browser has an install prompt; the browser's own steps
// where it has not, and on an iPhone or iPad the Add to Home Screen steps), and the link then opens in the installed
// app. "Just view it in the browser" under it shows the crew page as it always was, and this device remembers that
// choice for later crew links, with a way back on the page. Nothing here goes online: the packed shoot stays in the
// address's fragment, and what is kept is kept in this browser's own storage, on this device only.
//
// How the link reaches the installed app, per platform:
// - Chrome or Edge on a computer moves the tab into the new app's window: the page sees its display mode change and
//   shows the shoot there.
// - Chrome on Android installs an app that shares Chrome's storage: the tap on Install keeps the packed link here
//   (WAITING, for three days at most), and the app's first start opens it (crewWaiting() in js/install.js).
// - An iPhone or iPad's Home Screen app keeps storage of its own, which no page in Safari reaches, so the link is
//   copied and pasted under Add from a link; the desktop app takes it the same way. The screen says so.
// Who gets the screen at all: nobody inside Vdex (an installed app's window, the Play app, the desktop app, the
// iPhone app), nobody who uses Vdex in this browser already (they agreed to its terms here: Add to my Vdex opens it),
// and nobody who chose the browser on this device.
import { h } from './util.js';

const VIEW = 'vdex-crew-view';       // 'browser': this device reads crew links in the browser
export const WAITING = 'logi-crew-pending'; // { p: the packed link, at: when }: the link the installed app opens at its start
const MARK = 'vdex-installed';      // left by the installed app (js/install.js), in the storage it shares with Chrome
const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* a browser that keeps nothing: the choice lasts this visit */ } };
const MODES = ['standalone', 'window-controls-overlay', 'minimal-ui', 'fullscreen'];
export const appWindow = () => MODES.some(m => matchMedia(`(display-mode: ${m})`).matches) || navigator.standalone === true;
const cap = window.Capacitor;
export const inApp = () => appWindow() || /\bElectron\//.test(navigator.userAgent) || !!(cap && cap.isNativePlatform && cap.isNativePlatform())
  || /[?&]src=play(&|$)/.test(location.search) || /^android-app:\/\/app\.crowmade\.vdex/.test(document.referrer);
// What was kept is let go: a link kept more than three days ago, which no app opens any more, and, in an app's window,
// the link now on screen (opened here, by the browser's Open in app say, so the app's next start must not open it again).
{ let w; try { w = JSON.parse(get(WAITING)); } catch { w = {}; }
  if (w && (!(Date.now() - w.at < 2592e5) || (inApp() && w.p === location.hash.slice(1)))) set(WAITING, null); }
const usesVdexHere = () => !!get('logi-terms');
export const choseBrowser = () => get(VIEW) === 'browser';
export const askFirst = () => !inApp() && !usesVdexHere() && !choseBrowser();
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isPhone = () => /Android|Mobi/i.test(navigator.userAgent);

// The browser's install prompt comes a moment after the page has loaded, and only where it can install (Chrome, Edge,
// Samsung Internet) and Vdex is not installed already: so its arrival also clears an old mark of an app since removed.
let prompt = null, onPrompt = () => {};
addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; set(MARK, null); onPrompt(); });

// The installed app is known by the browser where it can say (getInstalledRelatedApps, from the manifest's
// related_applications: Chrome on Android and Windows), and its answer stands, removed apps included; only where it
// cannot say does the mark the app leaves count, and should that app have been removed, the install prompt that then
// comes clears the mark.
async function installed() {
  if (navigator.getInstalledRelatedApps) try { return (await navigator.getInstalledRelatedApps()).length > 0; } catch { /* not said: the mark */ }
  return !!get(MARK);
}

// The way back from the browser: a line under the page's buttons, on a device that chose the browser.
export function wayBack(again) {
  return h('p', { class: 'elsewhere crew-way-back' }, 'You chose to read crew links in this browser. ',
    h('button', { class: 'linkish', type: 'button', onclick: () => { set(VIEW, null); again(); } }, 'Install Vdex instead'));
}

const copyButton = label => {
  const said = h('span', { class: 'copied', role: 'status' });
  const b = h('button', { class: 'btn', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(location.href); said.textContent = 'Link copied.'; }
    catch { said.textContent = 'Could not copy it here: copy this page’s address from the address bar instead.'; }
  } }, label);
  return [b, ' ', said];
};
const steps = list => h('ol', { class: 'steps' }, list.map(([t, d]) => h('li', null, h('b', null, t), d && h('div', { class: 'muted' }, d))));
const DESKTOP_APP = 'https://download.crowmade.app/vdex/';

// The screen. snap: the shoot (its title, date and sender only, for the heading); packed: the link's packed text;
// show: draws the crew page (the browser fallback, and the shoot once it is in the app's window).
export function installScreen(box, snap, packed, show) {
  const status = h('p', { class: 'status', role: 'status' });
  const keep = () => set(WAITING, JSON.stringify({ p: packed, at: Date.now() }));
  const browser = () => { set(VIEW, 'browser'); set(WAITING, null); stop(); show(); };
  // Chrome or Edge on a computer moves this tab into the app's own window once it is installed.
  const mq = matchMedia('(display-mode: standalone)');
  const moved = () => { if (appWindow()) { set(WAITING, null); stop(); show(); } };
  const stop = () => { onPrompt = () => {}; mq.removeEventListener && mq.removeEventListener('change', moved); removeEventListener('appinstalled', done); };
  mq.addEventListener && mq.addEventListener('change', moved);
  const done = () => {
    status.textContent = isPhone()
      ? 'Vdex is installed. Open Vdex from your home screen or app list: this shoot opens there first.'
      : 'Vdex is installed. If it has not opened in its own window with this shoot, open Vdex from your apps: the shoot opens there first.';
  };
  addEventListener('appinstalled', done);

  const who = snap.producer ? `${snap.producer} sent you` : 'You were sent';
  const intro = h('p', null, `${who} the shoot info for “${snap.title || 'a shoot'}”. It opens in Vdex, an organiser for people who film: install it and the shoot opens in the app, where you can keep it with your bookings. Installing is free, and reading a crew link needs no account and no licence.`);
  const later = h('p', { class: 'muted small' }, h('button', { class: 'linkish just-browser', type: 'button', onclick: browser }, 'Just view it in the browser'),
    ' — this device will remember, and the page keeps a way back.');
  const card = (...kids) => box.replaceChildren(h('div', { class: 'msg install-first', role: 'region', 'aria-labelledby': 'if-title' },
    h('h1', { id: 'if-title' }, 'Open this shoot in Vdex'), intro, ...kids, status, later));

  if (isIOS()) {
    // No button installs on an iPhone or iPad, and the Home Screen app does not share Safari's storage.
    return card(h('p', null, 'On an iPhone or iPad, Vdex goes on your Home Screen from Safari’s Share menu. The Home Screen app keeps its own storage, apart from Safari, so this page cannot hand the shoot to it: copy the link first, and paste it in the app.'),
      steps([['Copy this link', h('span', null, ...copyButton('Copy link'))],
        ['In Safari, tap ⋯ (or the Share button), then Share → “Add to Home Screen”, then Add', 'The ⋯ button is at the bottom right of the screen; on an older iPhone, or an iPad, the Share button (a square with an arrow) is at the bottom or the top.'],
        ['Open Vdex from your Home Screen', 'Go to Bookings, open More and choose Add from a link, then paste. Vdex shows the shoot before anything is added.']]));
  }

  const go = h('button', { class: 'btn primary', type: 'button', id: 'if-install' }, 'Install Vdex');
  const howto = h('div', { class: 'if-howto', hidden: true }, steps(isPhone()
    ? [['Chrome, Edge or Samsung Internet', 'Menu ⋮ → “Install app” or “Add to Home screen”.'], ['Firefox', 'Menu ⋮ → “Install” or “Add app to Home screen”.'], ['Then open Vdex', 'From your home screen: this shoot opens there first. If it does not, come back to this link, copy it, and use Add from a link on Vdex’s Bookings page.']]
    : [['Chrome or Edge', 'The install icon at the right of the address bar, or the menu → “Install Vdex” (in Edge: Apps → “Install this site as an app”). The shoot then opens in Vdex’s own window.'], ['Other browsers', 'Firefox cannot install apps; Safari’s Add to Dock makes an app that cannot receive this shoot: use the desktop app, Chrome or Edge, or copy the link and use Add from a link.']]));
  const ask = async () => {
    // The installed app opens this link at its first start: kept only where an app can read it (a phone's browser,
    // which shares its storage with the app it installs, or a browser with an install prompt); a computer's Firefox or
    // Safari installs nothing that could, so nothing is kept there.
    if (prompt || isPhone()) keep();
    if (!prompt) { howto.hidden = false; status.textContent = 'This browser installs from its own menu: the steps are below.'; return; }
    const p = prompt; prompt = null; p.prompt();
    const { outcome } = await p.userChoice.catch(() => ({ outcome: 'dismissed' }));
    if (outcome !== 'accepted') { set(WAITING, null); status.textContent = 'Not installed. You can try again, or view it in the browser.'; }
  };
  go.addEventListener('click', ask);
  const open = h('button', { class: 'btn primary', type: 'button', id: 'if-open' }, 'Open in the Vdex app');
  open.addEventListener('click', () => { keep(); status.textContent = isPhone()
    ? 'Open Vdex from your home screen or app list (or with “Open in app” in this browser’s menu, where it has one): this shoot opens there first.'
    : 'Open Vdex from your apps (or with the “Open in app” button in the address bar, where it has one): this shoot opens there first.'; });
  const desktop = !isPhone() && h('div', { class: 'if-desktop' }, h('h2', null, 'Or the desktop app'),
    h('p', null, 'Vdex for Windows, Mac and Linux keeps its own window and storage, and no link opens it: download it, then copy this link and use Add from a link on its Bookings page. '),
    h('p', { class: 'acts' }, h('a', { class: 'btn', href: DESKTOP_APP, rel: 'noopener' }, 'Get the desktop app'), ' ', ...copyButton('Copy link')));
  const draw = has => card(has
    ? h('p', null, 'Vdex is installed on this device. ', open)
    : h('p', null, go), howto, desktop);
  draw(false);
  onPrompt = () => draw(false); // the prompt arrived: not installed, and one tap installs
  installed().then(has => { if (has && !prompt) draw(true); });
}
