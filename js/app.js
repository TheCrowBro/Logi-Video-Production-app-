import { h, sheet, toast, redrawKeeping, unpressed } from './util.js';
import { createRolodex } from './rolodex.js';
import * as store from './store.js';
import { storagePanel, backupPanel } from './storage-ui.js';
import { applyPrefs, openDisplaySettings } from './a11y.js';
import { initInstall, crewWaiting } from './install.js';
import { startTour, tourSeen } from './tour.js';
import './calendar.js'; // registers the feed writer and the auto-push to a linked calendar
import { initClockBar } from './clock.js';
import * as lock from './lock.js';
import * as backup from './backup.js';
import { initUpdates, updateState } from './update.js';
import { termsGate } from './terms.js';
import * as native from './native.js';

// The last few errors met since Vdex opened, in memory only and never sent anywhere: Settings → Report a problem puts
// them in the email the person writes (js/feedback.js), where they see them before they send it. The message and the
// file and line it came from, nothing more.
window.__vdexErrors = window.__vdexErrors || [];
{ const note = text => { const a = window.__vdexErrors, t = String(text).replace(/\s+/g, ' ').slice(0, 200); if (t && a[a.length - 1] !== t) a.push(t); if (a.length > 5) a.shift(); };
  addEventListener('error', e => { if (e && e.message) note(e.message + (e.filename ? ` (${String(e.filename).split('?')[0].split('/').pop()}:${e.lineno || 0})` : '')); });
  addEventListener('unhandledrejection', e => { try { const r = e && e.reason; note(r && r.message ? `${r.name || 'Error'}: ${r.message}` : `Unhandled: ${r}`); } catch { /* a reason that cannot be put in words */ } }); }

applyPrefs();
// A shared Vdex link opened in the app (index.html#add=…, from "Add to my Vdex" on a shared page): taken out of the
// address bar at once and kept for this tab, through the lock, the terms, the PIN set-up and any sign-in on the way.
const parkAdd = () => { const m = /^#add=(.+)/.exec(location.hash); if (!m) return false; try { sessionStorage.setItem('vdex-add', m[1]); } catch { window.__vdexAdd = m[1]; } history.replaceState(null, '', location.pathname + location.search); return true; };
parkAdd();
// A team's link (#team=…) leaves the address bar at once as well, and is kept in memory only: it can hold a secret.
const parkTeam = () => { const m = /^#team=(.+)/.exec(location.hash); if (m) { window.__vdexLink = m[1]; history.replaceState(null, '', location.pathname + location.search); } return !!m; };
const teamLink = parkTeam();
// A crew link that Install Vdex on its page kept for the installed app opens here first, once (js/crew-install.js).
{ const p = !teamLink && crewWaiting(); if (p) { location.replace('crew.html#' + p); await new Promise(() => {}); } }
await lock.gate(); // with a PIN set, nothing below runs until the lock screen is passed
lock.init();
await termsGate(); // nor until the terms of service and privacy policy are accepted on this device
await lock.ensurePin(); // and everyone uses Vdex with a PIN: a device without one sets it up here, before anything else
{ const why = lock.notice(); if (why) setTimeout(() => toast(why), 500); } // a word no gate has shown yet (the device was erased, a PIN was set elsewhere)
const lockBtn = document.getElementById('lockBtn');
const paintLock = () => { if (lockBtn) lockBtn.hidden = !lock.enabled(); };
paintLock(); lock.onChange(paintLock);
lockBtn && lockBtn.addEventListener('click', () => lock.lockNow());
// The hamburger at the top right opens the menu (js/menu.js, fetched on the first tap): the page's tutorial, Install,
// text size and theme, and storage are its rows. They are in index.html from the start, so they are wired here as the
// top bar's buttons were; the menu closes itself before a row does its work. Sheets, walkthroughs and the lock close
// it through window.logiMenu before they open, so it is never left open underneath one of them.
const menuBtn = document.getElementById('menuBtn');
let menu = null;
// A part loaded later that fails: when a new version of Vdex has arrived since this page opened (its files may no longer
// fit the ones already running), reloading is the cure, not the connection.
const notLoaded = what => toast(updateState().ready ? `Vdex has been updated: reload to open ${what}.` : `${what[0].toUpperCase() + what.slice(1)} could not be loaded. Check the connection and try again.`);
const openMenu = opts => (window.logiMore?.close(), import('./menu.js')).then(m => { menu = m; m.openMenu(opts); }, e => { console.error(e); notLoaded('the menu'); });
menuBtn.addEventListener('click', () => openMenu());
window.logiMenu = { open: openMenu, close: () => { if (menu) menu.closeMenu(); }, isOpen: () => !!menu && menu.isOpen() };
// The search control beside it opens the search across everything (js/search.js, fetched on first use). "/" when not
// typing, and Ctrl+K, open it too (⌘K on Apple devices, where Control+K in a text box is the system's own "delete to
// the end of the line" and is left alone), but only while the page itself can be used: not under a sheet, the menu, a
// walkthrough or the lock, each of which closes the search first, as it does the menu (the lock also makes it forget).
const searchBtn = document.getElementById('searchBtn');
let search = null;
const openSearch = opts => import('./search.js').then(m => { search = m; m.openSearch(opts); }, e => { console.error(e); notLoaded('the search'); });
searchBtn.addEventListener('click', () => openSearch());
window.logiSearch = { open: openSearch, close: forget => { if (search) search.closeSearch(forget); }, isOpen: () => !!search && search.isOpen() };
const apple = /Mac|iPhone|iPad/.test(navigator.platform || '');
searchBtn.setAttribute('aria-keyshortcuts', apple ? '/ Meta+K' : '/ Control+K');
document.addEventListener('keydown', e => {
  const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey, k = (apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey && (e.key || '').toLowerCase() === 'k';
  if ((!slash && !k) || e.isComposing || e.defaultPrevented || document.getElementById('app').inert || lock.isLocked()) return;
  const t = e.target;
  if (slash && t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return; // a / being typed somewhere
  e.preventDefault(); openSearch();
});
document.getElementById('displayBtn')?.addEventListener('click', openDisplaySettings);
const help = () => import('./tutorials.js').then(m => m.openTutorial()); // the tutorials load on first use
document.getElementById('helpBtn')?.addEventListener('click', help);
window.logiHelp = help; // sheets show a ? too
initInstall(document.getElementById('installBtn'));
initClockBar(document.getElementById('clockbar'));
import { bookings } from './pages/bookings.js';

// The Bookings card is the usual start, so it loads with the app. Every other section is fetched and parsed the first
// time it is opened (the service worker keeps them all offline regardless), which keeps the start-up parse small.
const section = (id, label, icon, load) => ({ id, label, icon, load });
// In alphabetical order of the names shown (1.7.14): a new section goes where its name falls.
const mine = [
  { id: bookings.id, label: bookings.label, icon: bookings.icon, page: bookings },
  section('budget', 'Budget', '📊', () => import('./pages/budget.js').then(m => m.budget)),
  section('crew', 'Contacts', '👥', () => import('./pages/crew.js').then(m => m.crew)),
  section('gear', 'Equipment', '🎥', () => import('./pages/gear.js').then(m => m.gear)),
  section('field', 'Field', '☀️', () => import('./pages/field.js').then(m => m.field)),
  section('insurance', 'Insurance', '🛡️', () => import('./pages/insurance.js').then(m => m.insurance)),
  section('me', 'Me', '🪪', () => import('./pages/me.js').then(m => m.me)),
  section('settings', 'Settings', '⚙️', () => import('./pages/settings.js').then(m => m.settings)),
  section('tcnotes', 'TC Notes', '⏱️', () => import('./pages/tcnotes.js').then(m => m.tcnotes)),
  section('venues', 'Venues', '📍', () => import('./pages/venues.js').then(m => m.venues)),
];
let tabs = mine; // the sections on the drum: these, or a team's (window.logiShell, below)
const pageOf = t => (t.page ? Promise.resolve(t.page) : (t.loading || (t.loading = t.load().then(p => { t.page = p; return p; }))));
const page = document.getElementById('page');
let current = -1;
let cleanup = null;

let showing = Promise.resolve(), showToken = 0;
function show(i, dir = 0) {
  window.logiMore?.close(); // a page's More menu goes with its page
  const token = ++showToken;
  current = i;
  if (tabs === mine) try { localStorage.setItem('logi-tab', tabs[i].id); } catch { /* private mode */ }
  shows.forEach(fn => fn(tabs[i].id));
  showing = pageOf(tabs[i]).then(p => {
    if (token !== showToken) return; // the drum moved on while this section was loading
    cleanup && cleanup();
    cleanup = null; page.style.cssText = ''; // (another page: the hold of drawPage() ends)
    const holder = h('section', { class: 'page-card' + (dir ? ' fade-in' : ''), 'aria-label': p.label });
    page.replaceChildren(holder);
    cleanup = p.render(holder) || null;
  }).catch(e => { console.error(e); notLoaded('that section'); });
  return showing;
}

// Re-render the active page when data changes (field tools keep their own live state).
// Redraws are coalesced: a burst of changes in one go (an import, a template applied, a merge) draws the page once.
let redrawQueued = false, asStored = false, hold = 0;
// The control that had the focus has it again afterwards, with what was being typed in it (redrawKeeping in js/util.js);
// not after a change that was refused (store.redraw()): the box then shows what is stored, not what was typed.
// Not under a press (unpressed in js/util.js): a box that saves as it is left (a call time, a rate in Settings) is left
// by the press on the next control, whose click must still come (a tick box ticked, an Add that adds).
const redraw = () => { redrawQueued = false; unpressed(drawPage); };
function drawPage() {
  const typed = !asStored; asStored = false;
  const p = current >= 0 && tabs[current] && tabs[current].page;
  if (!p || p.static) return; // a section still loading draws itself fresh when it arrives
  const y = window.scrollY;
  const holder = page.firstElementChild;
  if (!holder) return;
  page.style.cssText = `min-height:${page.offsetHeight}px;overflow-anchor:none`; // (no jump as late parts arrive)
  redrawKeeping(holder, () => {
    cleanup && cleanup();
    holder.replaceChildren();
    cleanup = p.render(holder) || null;
    window.scrollTo(0, y);
  }, { typed });
  clearTimeout(hold); hold = setTimeout(() => { page.style.cssText = ''; }, 600); // (from the latest)
}
store.subscribe(reason => {
  if (!rolodex) return; // a team opened before the first page is drawn: the lines below draw it all
  paintCloud();
  if (reason === 'licence') return; // the licence changed what may be linked or saved: the panels concerned redraw themselves
  if (reason === 'status' && tabs[current] && tabs[current].id !== 'settings') return; // sync status alone is not worth redrawing a page for
  if (reason === 'stored') asStored = true;
  if (!redrawQueued) { redrawQueued = true; queueMicrotask(redraw); }
});

// The section last shown, by its id; a number is where it stood on the drum before Budget came (1.7.12 and earlier),
// in the order the drum had then (not today's alphabetical one).
const startAt = () => { try { const v = localStorage.getItem('logi-tab') || ''; const id = /^\d+$/.test(v) ? ['bookings', 'crew', 'gear', 'venues', 'insurance', 'me', 'field', 'tcnotes', 'settings'][v] : v; return Math.max(0, mine.findIndex(t => t.id === id)); } catch { return 0; } };
const nav = document.getElementById('rolodex');
const navSearch = h('button', { id: 'navSearch', class: 'nav-search', type: 'button', hidden: true, 'aria-label': 'Search everything', title: 'Search everything', 'aria-haspopup': 'dialog', onclick: () => openSearch() }, searchBtn.querySelector('svg').cloneNode(true));
// The drum can be made again for another list of sections (a team has its own: js/org/shell.js, through
// window.logiShell). A list given before the first drum exists is kept, and that drum is made from it.
let rolodex = null, kept = null;
const shows = new Set(), firstStart = !tourSeen();
function drum(list, at) {
  if (rolodex) rolodex.destroy();
  tabs = list;
  rolodex = createRolodex(nav, tabs, { start: at, onSelect: (i, dir) => { showNav(); show(i, dir); } });
  nav.querySelector('.binder').append(navSearch);
  show(at);
}
window.logiShell = {
  first: firstStart, // this start holds the set-up walkthrough back for a question (below); false once it lets it go
  tabs: () => tabs.map(({ id, label, icon }) => ({ id, label, icon })),
  retab(list, id) { const at = Math.max(0, list.findIndex(t => t.id === id)); if (rolodex) drum(list, at); else kept = [list, at]; },
  personal: () => drum(mine, startAt()),
  current: () => (tabs[current] || {}).id,
  badge: (id, text) => rolodex && rolodex.badge(id, text),
  onShow: fn => { shows.add(fn); return () => shows.delete(fn); },
};
// Vdex for Organisations. Nothing is fetched unless this device is in a team, was told teams are on, or was opened
// by a team link. Only a device in a team waits, and only for its own cache (its files are kept offline).
const orgAt = k => { try { return localStorage.getItem(k); } catch { return null; } };
const inTeam = !!orgAt('logi-space');
const orgBoot = () => { const get = () => import('./org/boot.js'); return (window.vdexTwice ? window.vdexTwice(get, window.__vdexLink) : get()).then(m => m.boot(), () => null); };   // (a file that did not come is asked for once more)
let org = inTeam || orgAt('vdex-org-status') || teamLink || (window.vdexDesktop && window.vdexDesktop.org) ? orgBoot() : null;
if (inTeam) await Promise.race([org, new Promise(r => setTimeout(r, 1500))]);
if (orgAt('logi-favs') || orgAt('logi-team-favs')) await Promise.race([import('./favs.js').then(m => m.ready).catch(() => {}), new Promise(r => setTimeout(r, 800))]); // the favourites bar, there with the first page
drum(...(kept || [mine, startAt()]));
// The Rolodex bar: hidden by a slide while the page scrolls down, back the moment it scrolls up, and always there near
// the top, when a section changes, when something in it takes the focus, when a tour starts, and when Vdex itself has
// just jumped down the page to something (a search result): showNav(true) keeps the bar through that jump, which is
// not the person scrolling down.
let navHeld = 0;
function showNav(hold) { nav.classList.remove('tucked'); if (hold === true) navHeld = performance.now() + 600; }
window.logiShowNav = showNav;
// Whatever the browser scrolls into view lands below the Rolodex bar, not under it: a control reached with Shift+Tab
// (the upward scroll is what brings the bar back), a section a line of the checklist jumps to, a search result. The
// bar's height changes with the window's width and the text size, so it is measured whenever it changes.
{ const clear = () => { document.documentElement.style.scrollPaddingTop = `calc(${nav.offsetHeight + 12}px + var(--fav-top, 0px))`; }; clear(); if (window.ResizeObserver) new ResizeObserver(clear).observe(nav); else window.addEventListener('resize', clear); }
// The top bar scrolls away with the page and the Rolodex bar does not, so once the top bar's search control is out of
// sight the Rolodex bar carries a magnifier of its own: the search (and the results just left) stay one tap away from
// deep in a long list. It comes and goes with the bar it sits on.
{
  let lastY = window.scrollY, ticking = false;
  const look = () => { navSearch.hidden = searchBtn.getBoundingClientRect().bottom > 0; };
  window.addEventListener('scroll', () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = window.scrollY, dy = y - lastY; lastY = y;
      look();
      if (y <= nav.offsetHeight || dy < -6) showNav();
      else if (dy > 6 && performance.now() > navHeld && !document.querySelector('.sheet-back')) nav.classList.add('tucked');
    });
  }, { passive: true });
  nav.addEventListener('focusin', showNav);
  look();
}
window.logiGo = i => { if (typeof i === 'string') i = tabs.findIndex(t => t.id === i); if (i >= 0) rolodex.go(i); return showing; }; // lets pages jump between sections (one that is not on the drum: nowhere); resolves once the section is drawn
window.logiPage = () => (tabs[current] ? tabs[current].id : null); // which section is open (the page tutorials use it)

// The parked link, if any: js/share-add.js waits for Vdex to be ready (unlocked, no walkthrough running), shows what the
// link holds and adds it only on a tap. A link put in the address of a page that is already open comes the same way.
const showAdd = () => { let link = window.__vdexAdd || ''; window.__vdexAdd = ''; try { link = link || sessionStorage.getItem('vdex-add') || ''; } catch { /* kept in memory only */ } if (link) import('./share-add.js').then(m => m.arrived(link)).catch(() => toast('The shared link could not be opened. Check the connection and try again.')); };
showAdd();
addEventListener('hashchange', () => { if (parkAdd()) showAdd(); if (parkTeam()) orgBoot(); });

// A file handed to Vdex: the iPhone app gets it from the phone ("Copy to Vdex"); on Android the share sheet's file is
// parked by the service worker. Either way js/share-in.js asks what it is.
if (native.isApp) native.files.onShared(file => import('./share-in.js').then(m => m.arrived(file)));
// The parked file is looked for at every start, which is always an unlocked one (this runs after the PIN), and not
// only at the start the share itself made: a file shared while Vdex was locked, and never unlocked on that page, would
// otherwise stay parked in plain form for good. caches.has() comes first, so no empty cache is made at every start.
// A share of several files parks each under a key of its own ('shared-file', 'shared-file-1', …: sw.js): each is asked
// about on a sheet of its own, the first one on top.
if ('caches' in window) {
  if (new URLSearchParams(location.search).get('share') === '1') history.replaceState(null, '', location.pathname);
  caches.has('logi-share').then(has => has && caches.open('logi-share')).then(async c => {
    if (!c) return;
    const nth = k => Number((/-(\d+)$/.exec(k) || [0, 0])[1]);
    const keys = (await c.keys()).map(q => new URL(q.url).pathname.split('/').pop()).filter(k => /^shared-file(-\d+)?$/.test(k)).sort((a, b) => nth(a) - nth(b)), files = [];
    for (const k of keys) {
      const r = await c.match(k); if (!r) continue;
      files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('X-Name') || 'shared.docx'), { type: r.headers.get('Content-Type') || '' }));
      await c.delete(k);
    }
    if (!files.length) return;
    const m = await import('./share-in.js');
    for (const file of files.reverse()) await m.arrived(file);
  }).catch(() => {});
}

/* ----------------------- storage / sync sheet ----------------------- */
const cloudBtn = document.getElementById('cloudBtn');
const cloudLabel = document.getElementById('cloudLabel');

// The sync state, in three places: a word on the menu's storage row, the full sentence at the top of the menu, and a
// dot on the hamburger, since the menu is closed most of the time. No dot when all is well (synced, or kept on this
// device only), amber while saving or when it needs the person (paused, sign in again), red when a save failed; the
// hamburger's name says the same in words. The sentence at the top of the menu is plain words when all is well, and
// a button that opens the storage sheet in every other state, where there is something to see or do there.
const SYNC = {
  off: ['Local', '', () => 'Kept on this device only', () => 'No cloud storage is linked. Storage, sync & backups, below, links one.'],
  synced: ['Synced', '', n => `Synced with ${n}`, () => 'Everything is up to date.'],
  saving: ['Saving…', 'amber', n => `Saving to ${n}…`, () => 'Your changes are being copied.'],
  paused: ['Paused', 'amber', n => `Sync with ${n} is paused`, () => 'Nothing is copied until this device has a licence. Your changes are safe on this device.'],
  'needs-permission': ['Sign in', 'amber', n => `${n} needs you to sign in again`, () => 'Tap here to open Storage, sync & backups, then tap Sign in again. Your changes are safe on this device.'],
  error: ['Sync error', 'red', n => `Could not sync with ${n}`, c => [c.error, 'Your changes are safe on this device.'].filter(Boolean).join(' · ')],
  // A file in a synced folder has no sign-in: after a restart the browser wants the person to allow Vdex the file again.
  'file-permission': ['Allow access', 'amber', n => `Vdex needs your permission to use ${n} again`, () => 'Tap here to open Storage, sync & backups, then tap Allow access again. Your changes are safe on this device.'],
};
function paintCloud() {
  const c = store.cloud, s = c.status, [word, dot, title, text] = SYNC[s === 'needs-permission' && c.adapter && c.adapter.id === 'file' ? 'file-permission' : s] || SYNC.off;
  const where = c.adapter ? c.adapter.label : 'your storage', headline = title(where);
  cloudLabel.textContent = word;
  cloudBtn.dataset.state = s;
  let status = document.getElementById('menuStatus');
  const tappable = s !== 'synced' && s !== 'off';
  if ((status.tagName === 'BUTTON') !== tappable) { // the same words in the other kind of element; the menu's own listeners find it by its id
    const next = h(tappable ? 'button' : 'div', { id: 'menuStatus', class: 'menu-status', type: tappable ? 'button' : null }), focused = document.activeElement === status;
    next.append(...status.childNodes); status.replaceWith(next); status = next;
    if (focused) document.querySelector('#menu .menu-row:not([hidden])')?.focus(); // it was the button and is one no longer: the first row takes the focus
  }
  status.dataset.state = s;
  document.getElementById('menuStatusTitle').textContent = headline;
  document.getElementById('menuStatusText').textContent = text(c);
  // While a storage is linked, unseen under those words, the words of both halves of a save (synced, saving): a save
  // starting or finishing while the menu is open changes neither the status's height nor where the rows under it are
  // (styles.css, .menu-room). Kept on this device only, there are no saves to make room for.
  status.querySelectorAll('.menu-room').forEach((room, i) => {
    const [, , t, x] = SYNC[i ? 'saving' : 'synced'];
    room.firstChild.textContent = c.adapter ? t(where) : ''; room.lastChild.textContent = c.adapter ? x(c) : '';
  });
  menuBtn.dataset.state = s;
  if (dot) menuBtn.dataset.dot = dot; else delete menuBtn.dataset.dot;
  const name = dot ? `Menu. ${headline}` : 'Menu';
  menuBtn.setAttribute('aria-label', name); menuBtn.title = name;
}
paintCloud();

cloudBtn.addEventListener('click', () => openStorage());
// The status at the top of the menu, while it is a button: the menu has closed by now (js/menu.js), as for a row.
document.getElementById('menu').addEventListener('click', e => { if (e.target.closest('button.menu-status')) openStorage(); });

function openStorage() {
  const panel = storagePanel();
  sheet((store.spaceShown() ? 'Your own Vdex: s' : 'S') + 'torage, sync & backups', h('div', null, panel.el, h('h3', { class: 'ss-sub' }, 'Backups'), backupPanel()), { onClose: panel.destroy });
}

store.initCloud();
backup.nudgeIfStale();
const idle = window.requestIdleCallback ? fn => requestIdleCallback(fn, { timeout: 2500 }) : fn => setTimeout(fn, 1200);
idle(() => { import('./pages/gear.js').then(m => m.serviceNudge()); import('./money.js').then(m => m.moneyNudge()); });
// Google's sign-in window has to open straight from a tap, so have its library ready before anyone taps "Sign in again".
let provider = null; try { provider = localStorage.getItem('logi-provider'); } catch { /* blocked storage */ }
if (provider === 'gdrive' || store.personalDb().calSync?.provider === 'google') import('./providers.js').then(p => p.signIn.available('google') && p.loadGIS()).catch(() => {}); // service and overdue-invoice reminders, once the first paint is out of the way
// First launch: the set-up walkthrough (your details, calendar, sample people), once the licence's answer is in, 2 s at
// most: where it says teams are on, the question "Personal or Organisation?" comes first, and a team has no walkthrough.
if (firstStart) { const t0 = Date.now(); Promise.race([store.licenceKnown(), new Promise(r => setTimeout(r, 2000))]).then(async () => {
  if (!org && orgAt('vdex-org-status')) org = orgBoot();
  const o = org && await Promise.race([org, new Promise(r => setTimeout(r, 2000 + t0 - Date.now()))]); if (o && o.flow) await o.flow;
  window.logiShell.first = false;
  setTimeout(() => store.spaceShown() || startTour(), Math.max(0, 700 - (Date.now() - t0))); }); }
// What's new (js/whats-new.js): after a big update its notes open once by themselves, when nothing else is on screen;
// a first start opens nothing.
idle(() => import('./whats-new.js').then(m => m.afterStart({ first: firstStart })).catch(() => {}));
initUpdates(); // service worker, offline copy, and the "new version" bar
idle(() => store.loadLicence()); // the trial and licence (desktop app, website and Play app); read-only while it cannot be loaded
