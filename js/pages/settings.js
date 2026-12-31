// Settings: everything that isn't a record. Two fold-down groups first (General: display, profile, about and the
// licence; Work & billing: templates, quotes and invoices, hours and breaks), then the sections used while working, in
// the order people reach for them: calendar, field tools, storage and backups, security, and installing.
import { icon } from '../icons.js';
import { h, toast, nodes } from '../util.js';
import { acceptance } from '../terms.js';
import { db, update } from '../store.js';
import * as store from '../store.js';
import { storagePanel, backupPanel } from '../storage-ui.js';
import { displayPanel, prefsSummary } from '../a11y.js';
import { calendarPanel, calState, phoneLink, phoneState } from '../calendar.js';
import { openInstallHelp, installState } from '../install.js';
import { startTour } from '../tour.js';
import { VERSION, BUILD, BUILT } from '../version.js';
import { updateState, desktop, onChange, checkForUpdates, reloadNow } from '../update.js';
import * as notify from '../notify.js';
import { templatesPanel, projectTemplatesPanel, projectTemplates } from '../workflow.js';
import { billingPanel, billing } from '../money.js';
import { securityPanel, enabled as lockEnabled, config as lockConfig } from '../lock.js';
import { health as backupHealth } from '../backup.js';
import { openForm } from '../form.js';

const LS = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null || v === '' ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } } };
const loc = () => { try { return JSON.parse(LS.get('logi-loc')); } catch { return null; } };

const OPEN = new Set();
export const GENERAL = 'General', WORK = 'Work & billing', STORAGE = 'Storage, sync & backups', ABOUT = 'About & Licence';

// Opens a section by its title, and the group it sits in, wherever it is: reveal('About & Licence').
export function reveal(title) {
  const d = [...document.querySelectorAll('#page details.settings-section, #page details.settings-group')].find(x => x.querySelector(':scope > summary .ss-title')?.textContent === title);
  if (!d) return false;
  for (let p = d; p; p = p.parentElement && p.parentElement.closest('details')) p.open = true;
  d.scrollIntoView({ block: 'start' }); // under the sticky Rolodex bar, not behind it (the page's scroll-padding-top, set in js/app.js)
  d.querySelector(':scope > summary')?.focus({ preventScroll: true });
  return true;
}
// From any page: go to Settings and open that section. Resolves once it is on screen.
export async function openSettingsSection(title) {
  await window.logiGo('settings');
  await new Promise(r => setTimeout(r, 50));
  return reveal(title);
}

// The card of one project template in Settings → Work & billing → Project templates, once that section is on the page
// (the search lands on it). The cards are listed in the order of projectTemplates(). null when there is no such template.
export function templateCard(id) {
  const at = projectTemplates().findIndex(t => t.id === id);
  return at < 0 ? null : document.querySelectorAll('#page details[data-s="Project templates"] .ss-body .list > .card')[at] || null;
}

// Your name, business and contact details: one form, reached from Settings → General → Profile only.
export function editProfile() {
  openForm({
    title: 'Your details',
    values: db.profile,
    fields: [
      { key: 'name', label: 'Full name', required: true },
      { key: 'business', label: 'Business name' },
      { key: 'title', label: 'Job title', placeholder: 'Videographer / DOP' },
      { key: 'phone', label: 'Phone', type: 'tel' },
      { key: 'email', label: 'Email', type: 'email' },
      { key: 'website', label: 'Website', type: 'url', placeholder: 'https://yourwebsite.com' },
      { key: 'location', label: 'Based in' },
      { key: 'bio', label: 'Short bio', type: 'textarea' },
    ],
    onSave: v => update(d => { d.profile = { ...d.profile, ...v, updatedAt: Date.now() }; }),
  });
}

/* ------------------------ About & Licence → Updates ------------------------ */
// A block of its own, above the licence: where this copy stands, and a button to check now. The check is the main
// button, unless there is something to do with a new version (restart, reload or download): then that one is.
export function updatePanel() {
  const el = h('div', { class: 'stack updates-box', role: 'group', 'aria-labelledby': 'updates-title' });
  let busy = false;
  const draw = () => {
    const st = updateState(), d = desktop(), ds = st.desktop;
    const when = st.lastCheck ? new Date(st.lastCheck).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    let line, actions = [];
    if (d) {
      const s = ds ? ds.status : 'idle';
      line = s === 'dev' ? 'Development run: updates are only checked in the installed app.'
        : s === 'checking' ? 'Checking for updates…'
        : s === 'downloading' ? `Downloading Vdex ${ds.available}… ${ds.progress || 0}%`
        : s === 'ready' ? `Vdex ${ds.available} is ready to install.`
        : s === 'available' ? `Vdex ${ds.available} is available to download.`
        : s === 'current' ? `Up to date${when ? ' · checked ' + when : ''}.`
        : s === 'error' ? `Could not check for updates (${ds.error || 'no connection'}).`
        : s === 'store' ? 'Updates come from the store this copy was installed from.'
        : 'Vdex checks for new versions when it starts and every few hours.';
      if (s === 'ready') actions.push(h('button', { class: 'btn primary', onclick: () => d.installUpdate() }, icon('refresh'), ' Restart to update'));
      if (s === 'available') actions.push(h('button', { class: 'btn primary', onclick: () => d.openDownload() }, icon('download'), ' Download the new version'));
      if (s === 'error') actions.push(h('button', { class: 'btn ghost', onclick: () => d.openDownload() }, 'Open the download page')); // no new version is known: the page lists what there is
    } else {
      line = st.ready ? 'A new version has been downloaded. Reload to use it.'
        : !st.supported ? 'Updates arrive when the site is reloaded (this browser keeps no offline copy).'
        : st.coming ? 'A new version is downloading…'
        : st.failed ? `Could not check for updates (no connection).${when ? ' Last checked ' + when + '.' : ''}`
        : `Up to date${when ? ' · checked ' + when : ''}. New versions are fetched in the background whenever you open Vdex.`;
      if (st.ready) actions.push(h('button', { class: 'btn primary', onclick: reloadNow }, icon('refresh'), ' Reload now'));
    }
    const showCheck = d ? (ds ? !['dev', 'store'].includes(ds.status) : true) : st.supported && !st.ready;
    const main = !actions.some(b => b.classList.contains('primary'));
    if (showCheck) actions.unshift(h('button', { class: 'btn ' + (main ? 'primary' : 'ghost') + ' update-check', type: 'button', disabled: busy, onclick: async () => { busy = true; draw(); try { await checkForUpdates(); } finally { busy = false; draw(); } } }, icon('refresh'), busy ? ' Checking…' : ' Check for updates'));
    if (!main) actions.sort((a, b) => b.classList.contains('primary') - a.classList.contains('primary')); // the thing to do first
    el.replaceChildren(h('h3', { class: 'licence-title', id: 'updates-title' }, 'Updates'), h('p', { class: 'small muted update-line' }, line), actions.length ? h('div', { class: 'actions' }, ...actions) : '');
  };
  draw();
  const off = onChange(draw);
  return { el, destroy: off };
}

export const settings = {
  id: 'settings', label: 'Settings',
  render(root) {
    const panels = [storagePanel(), calendarPanel(), securityPanel(), updatePanel()];
    // The licence (js/licence.js): it shows itself only once licences are switched on.
    const licenceSlot = h('div', { class: 'licence-slot' });
    let licence = null, gone = false;
    import('../licence.js').then(m => { if (gone) return; licence = m.licencePanel(); licenceSlot.replaceChildren(licence.el); }).catch(() => {});
    const display = displayPanel({ onTour: () => startTour() });
    // While a team shows (docs/organisations-design.md §15.2): what is the team's and what stays the person's own.
    const team = store.spaceShown ? store.spaceShown() : null, can = w => (store.can ? store.can(w) : true), backups = !team && backupPanel();
    // Its contents (js/org/account.js) are fetched when it is first opened, not when Settings is.
    const account = () => {
      if (!window.vdexOrg) return null;
      const body = h('div'), el = section('Account', team ? 'in a team' : 'personal', body);
      const fill = () => { if (el.open && !body.firstChild) body.append(window.vdexOrg.account()); };
      el.addEventListener('toggle', fill); fill();
      return el;
    };
    // Told that teams are on while this page is open (a team's link, the first-use question): Account comes in then.
    const told = () => { const a = !root.querySelector('details[data-s="Account"]') && account(); if (a) root.querySelector('.feedback-card')?.after(a); };
    addEventListener('org-change', told);
    // Sections and groups remember whether you opened or closed them, so a saved setting or a sync does not fold the
    // page up. Opening a section inside a closed group opens the group too, so a link straight to it always lands.
    const fold = (cls, title, status, body, open) => {
      const el = h('details', { class: cls, 'data-s': title, open: OPEN.has(title) || (open && !OPEN.has('!' + title)) },
        h('summary', null, h('span', { class: 'ss-title' }, title), status && h('span', { class: 'ss-status muted small' }, status)),
        h('div', { class: cls === 'settings-group' ? 'sg-body' : 'ss-body' }, body));
      // The browser also fires toggle for a details drawn open: that one is not a change of mind, so a group someone
      // folded up stays folded across the redraws a saved setting or a sync causes.
      let known = el.open;
      el.addEventListener('toggle', () => {
        if (el.open === known) return;
        known = el.open;
        if (el.open) { OPEN.add(title); OPEN.delete('!' + title); for (let p = el.parentElement && el.parentElement.closest('details'); p; p = p.parentElement && p.parentElement.closest('details')) p.open = true; }
        else { OPEN.delete(title); OPEN.add('!' + title); }
      });
      return el;
    };
    const section = (title, status, body, open = false) => fold('settings-section', title, status, body, open);
    const group = (title, status, sections, open = false) => fold('settings-group', title, status, sections, open);
    const c = store.cloud, cs = db.calSync || {}, l = loc();
    const calStatus = [cs.provider && cs.provider !== 'apple' && `${cs.provider === 'google' ? 'Google' : 'Microsoft'} · ${calState.status}`, phoneLink() && `this phone · ${phoneState.status}`].filter(Boolean).join(', ') || (cs.feed ? 'live feed on' : 'not linked');
    const storageStatus = () => [`${db.bookings.length} bookings · ${db.gear.length} items`, c.adapter ? `${c.adapter.label} · ${c.paused ? 'paused' : c.status}` : 'this device only', !store.isPaid() ? 'backups with a licence' : backupHealth().level === 'ok' ? `copy ${backupHealth().when}` : backupHealth().level === 'empty' ? '' : [icon('warn'), ' no recent copy']].filter(Boolean).map((x, i) => (i ? [' · ', x] : x));
    const rate = billing().dayRate, nTemplates = projectTemplates().length;
    // (every box for the setting on screen follows a change, the notes' own included: js/whats-new.js setAutoOpen)
    const whatsNewAuto = h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-wn-auto': '', checked: LS.get('vdex-whats-new') !== 'off', onchange: e => { LS.set('vdex-whats-new', e.target.checked ? null : 'off'); document.querySelectorAll('input[data-wn-auto]').forEach(i => { i.checked = e.target.checked; }); } }), 'Show what’s new by itself after a big update');
    root.append(
      h('div', { class: 'page-head' }, h('h1', null, 'Settings')),
      team ? teamNote() : '',
      // Its own button above the fold-downs, so that nobody has to look for it (js/feedback.js, fetched on the first tap).
      h('div', { class: 'card feedback-card' },
        h('button', { class: 'btn primary feedback-btn', type: 'button', 'data-fk': 'feedback', onclick: () => import('../feedback.js').then(m => m.openFeedback(), e => { console.error(e); toast('Could not open it. Check the connection and try again, or write to support@crowmade.app'); }) }, icon('feedback'), ' Report a problem or send feedback'),
        h('p', { class: 'small muted' }, 'Something not working, or an idea? It opens an email to us with your Vdex version and device already in it.')),
      // Settings → Account: only once this device was told that teams are on (js/org/boot.js), in both Vdexes.
      account() || '',
      group(GENERAL, team ? prefsSummary() : db.profile.name || 'profile not set', [
        section('Display & accessibility', prefsSummary(), display.el),
        !team && section('Profile', db.profile.name || 'not set', profilePanel()),
        section(ABOUT, 'v' + VERSION + (BUILD !== 'dev' ? ' · ' + BUILD : ''), h('div', { class: 'stack' },
          h('p', { class: 'small muted' }, `Vdex ${VERSION}${BUILD !== 'dev' ? ` · build ${BUILD}${BUILT ? ' (' + BUILT + ')' : ''}` : ''}. Bookings, crew and clients, kit, venues, insurance, field tools and timecode notes for freelance videographers. Runs entirely in your browser; your data stays on your device and in the storage you link.`),
          panels[3].el, // Updates: a block of its own, above the licence
          acceptance() && h('p', { class: 'small muted' }, `You agreed to the terms of service on this device on ${new Date(acceptance().at || Date.now()).toLocaleDateString()}.`),
          licenceSlot,
          team && h('p', { class: 'small muted org-licence-note' }, 'Your team’s licence is separate from this one.'),
          // What's new (js/whats-new.js): every version's notes, and whether they open by themselves after a big update.
          whatsNewAuto,
          h('div', { class: 'actions' },
            h('button', { class: 'btn ghost', type: 'button', 'data-fk': 'whats-new', onclick: () => import('../whats-new.js').then(m => m.openWhatsNew(), e => { console.error(e); toast('Could not open the notes. Check the connection and try again.'); }) }, icon('sparkle'), ' What’s new'),
            h('button', { class: 'btn ghost', onclick: () => startTour() }, icon('tour'), ' Take the tour'),
            h('a', { class: 'btn ghost', href: 'terms.html', target: '_blank', rel: 'noopener' }, 'Terms of service'),
            h('a', { class: 'btn ghost', href: 'privacy.html', target: '_blank', rel: 'noopener' }, 'Privacy policy'),
            h('a', { class: 'btn ghost', href: 'vendor/LICENSES.md', target: '_blank', rel: 'noopener' }, 'Open-source licences')))),
      ]),
      group(WORK, [can('money') && (rate ? `day rate ${db.profile.currency || '$'}${rate}` : 'rates not set'), nTemplates ? `${nTemplates} template${nTemplates === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '), [
        section('Project templates', nTemplates ? `${nTemplates} ${team ? 'in the team' : 'of yours'}` : 'none yet', projectTemplatesPanel()),
        section('Workflow templates', Object.keys(db.templates || {}).filter(k => k !== 'updatedAt').length ? 'customised' : 'defaults', templatesPanel()),
        can('money') && section('Quotes & invoices', rate ? `day rate ${db.profile.currency || '$'}${rate}` : 'rates not set', h('div', { class: 'stack' }, billingPanel(), team && can('admin') && numberBoxes())),
        !team && section('Hours & breaks', `${LS.get('logi-stdday') || 10}h day · ${LS.get('logi-breakdefault') || 30} min break`, h('div', { class: 'stack' },
          h('div', { class: 'field' }, h('label', null, 'Standard day (hours)'), h('input', { type: 'number', min: 1, max: 24, step: 0.5, value: LS.get('logi-stdday') || 10, 'aria-label': 'Standard day in hours', onchange: e => { const n = Number(e.target.value); if (!(n >= 1 && n <= 24)) { e.target.value = LS.get('logi-stdday') || 10; return toast('Between 1 and 24 hours'); } LS.set('logi-stdday', String(n)); toast('Saved'); } }), h('small', { class: 'muted' }, 'Anything beyond this on a day counts as overtime in the statistics, and a crew member with an hourly rate is quoted for this many hours per shoot day.')),
          notifyPanel(),
          h('div', { class: 'field' }, h('label', null, 'Default approved break (minutes per day)'), h('input', { type: 'number', min: 0, step: 5, value: LS.get('logi-breakdefault') || 30, 'aria-label': 'Default approved break in minutes', onchange: e => { LS.set('logi-breakdefault', e.target.value); toast('Saved'); } }), h('small', { class: 'muted' }, 'Used when a booking doesn’t set its own.')))),
      ]),
      team ? '' : section('Calendar & email', calStatus, panels[1].el),
      section('Field tool defaults', [l ? `${l.lat.toFixed(2)}°, ${l.lon.toFixed(2)}°` : 'no location', LS.get('logi-units') === 'ft' ? 'feet' : 'metres'].join(' · '), fieldDefaults()),
      team ? section(STORAGE, 'on the team’s server', h('div', { class: 'stack org-storage' }, h('p', null, 'Your team’s copy is kept on the team’s server. Your own Vdex’s storage and backups are under My Vdex.'), window.vdexTeam && window.vdexTeam.everythingButton()))
        : section(STORAGE, storageStatus(), h('div', { class: 'stack' }, panels[0].el, h('h3', { class: 'ss-sub' }, 'Backups'), backups)),
      section('Security', lockEnabled() ? `PIN set${(lockConfig() || {}).bio ? ' · fingerprint / face' : ''}` : [icon('warn'), ' no PIN'], panels[2].el),
      installState().standalone ? '' : section('Install', installState().canPrompt ? 'ready to install' : 'see how', h('div', { class: 'stack' },
        h('p', { class: 'small muted' }, 'Vdex runs in the browser as it is. Installing adds an icon to your home screen or desktop, opens it full-screen and keeps it available offline.'),
        h('button', { class: 'btn primary', onclick: () => { const b = document.getElementById('installBtn'); if (b && !b.hidden) b.click(); else openInstallHelp(); } }, icon('install'), ' Install Vdex'))));
    // A sign-in changes what the backups can do: update that summary in place (the page is not redrawn).
    const unPaid = store.subscribe(reason => {
      if (reason !== 'licence' || team) return;
      const s = [...root.querySelectorAll('details.settings-section')].find(x => x.querySelector('.ss-title')?.textContent === STORAGE);
      const st = s && s.querySelector('.ss-status'); if (st) st.replaceChildren(...nodes(storageStatus()));
    });
    return () => { gone = true; unPaid(); removeEventListener('org-change', told); panels.forEach(p => p.destroy && p.destroy()); if (backups && backups.destroy) backups.destroy(); if (licence) licence.destroy(); };
  },
};

// While a team shows: one plain paragraph on what this page changes, the team's or the person's own.
function teamNote() {
  return h('div', { class: 'card settings-note org-settings-note' },
    h('p', null, 'You are looking at your team’s Vdex. Its templates, price list, quote and invoice settings and numbers are the team’s, the same for everyone in it: ' + (store.can && store.can('admin') ? 'you change them as its admin.' : 'only your admin changes them.') + ' Its business details are under Team.'),
    h('p', { class: 'small muted' }, 'The lock, display, field tools and installing are your own on this device, whichever Vdex shows. Your own profile, hours, calendars, storage and backups are under My Vdex, and nothing of the team goes into them.'));
}
// The admin's two counters (§8.7): where the team's quote and invoice numbers go on from. The server keeps them, so two
// members never take the same number; a counter only goes forward.
// The last answer, for a minute: a sync can redraw the page while the server answers, and the answer must still show.
let said = { t: '', at: 0 };
const READONLY = ['read-only', 'over-seats', 'unpaid'];
function numberBoxes() {
  const T = window.vdexTeam, msg = h('p', { class: 'small muted', role: 'status' }, Date.now() - said.at < 60000 ? said.t : 'The next number each new quote or invoice in the team takes. A number already taken cannot be given again.');
  const say = t => { said = { t, at: Date.now() }; for (const m of [msg, ...document.querySelectorAll('.org-numbers [role=status]')]) m.textContent = t; };
  // A team that cannot be changed (read-only, or this device out of it) is said as that, before the server is asked and
  // when it refuses: never as a server that could not be reached.
  const ro = () => `${T.name || 'Your team'} is read-only, so its numbers cannot be changed until it can be edited again.`;
  const shut = () => { const w = T.team.allows('edit'); if (w === true) return false; say(/read-only/.test(w) ? ro() : w); return true; };
  const box = (kind, label) => {
    const el = h('input', { type: 'number', min: 1, step: 1, inputMode: 'numeric', 'aria-label': label, placeholder: 'as it is' });
    const set = h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
      const n = Math.floor(Number(el.value));
      if (!(n >= 1)) { say('Type a whole number, 1 or more.'); return el.focus(); }
      if (shut()) return;
      set.disabled = true;
      try { await T.team.numbers.set(kind, n - 1); el.value = ''; say(`The next ${kind} takes number ${n}.`); toast('Saved'); }
      catch (e) { const c = e && e.code; if (!shut()) say(c === 'bad-request' ? `Number ${n} or a later one has been taken already: type a higher number.` : READONLY.includes(c) ? ro() : c === 'forbidden' ? 'Only your team’s admin can change its numbers.' : c === 'offline' || c === 'timeout' ? 'Vdex could not reach your team’s server. Try again when you are online.' : 'Your team’s server could not do that just now. Try again in a moment.'); }
      finally { set.disabled = false; }
    } }, 'Set');
    return h('div', { class: 'field' }, h('label', null, label), h('div', { class: 'row-edit' }, el, set));
  };
  return T && T.team && T.team.numbers ? h('div', { class: 'stack org-numbers' }, h('h4', { class: 'pay-head' }, 'Numbers'), h('div', { class: 'grid2' }, box('quote', 'Next quote number'), box('invoice', 'Next invoice number')), msg) : null;
}

function notifyPanel() {
  const wrap = h('div', { class: 'stack' });
  const draw = () => {
    const perm = notify.permission(), p = notify.notifyPrefs();
    const row = (label, key, hint, disabled) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!p[key], disabled, onchange: e => { notify.setNotifyPrefs({ [key]: e.target.checked }); draw(); } }), h('span', null, label, h('em', null, ' ' + hint)));
    wrap.replaceChildren(...nodes(
      h('div', { class: 'pref-label' }, 'Break notifications'),
      perm === 'unsupported' ? h('p', { class: 'small muted' }, 'This browser has no notifications.')
        : perm === 'denied' ? h('p', { class: 'warn small' }, 'Notifications are blocked for this site. Allow them in the browser’s site settings, then come back here.')
          : perm !== 'granted' ? h('button', { class: 'btn primary', onclick: async () => { await notify.requestPermission(); draw(); } }, icon('bell'), ' Turn on break notifications')
            : [row('Notify me when a timed break is up', 'enabled', 'a system notification with a Back to work button', false),
              row('Also warn two minutes before', 'early', 'for breaks of 10 minutes or more', !p.enabled),
              !notify.closedToo() && 'wakeLock' in navigator && row('Keep the screen on during breaks', 'wake', 'phones suspend the app in the background after a few minutes; a lit screen keeps the countdown alive', !p.enabled)],
      h('p', { class: 'small muted' }, notify.closedToo() ? 'The phone itself keeps the time, so the alert arrives even with Vdex closed or the phone locked, with Back to work and 5 more minutes on it.'
        : 'Works while the app is open on a computer, or in the background on a phone for the first few minutes (or for the whole break with the screen kept on). If the phone has suspended the app, the notification arrives the moment you return to it.')));
  };
  draw();
  return wrap;
}

function fieldDefaults() {
  const l = loc() || {};
  const lat = h('input', { type: 'number', step: 'any', min: -90, max: 90, placeholder: 'Latitude', 'aria-label': 'Latitude', value: l.lat ?? '' });
  const lon = h('input', { type: 'number', step: 'any', min: -180, max: 180, placeholder: 'Longitude', 'aria-label': 'Longitude', value: l.lon ?? '' });
  const saveLoc = () => { const a = parseFloat(lat.value), o = parseFloat(lon.value); if (a >= -90 && a <= 90 && o >= -180 && o <= 180) { LS.set('logi-loc', JSON.stringify({ lat: a, lon: o })); toast('Location saved'); } else if (!lat.value && !lon.value) { LS.set('logi-loc', null); } else toast('Enter a valid latitude and longitude'); };
  const gps = () => { if (!navigator.geolocation) return toast('Location is not available here'); navigator.geolocation.getCurrentPosition(p => { lat.value = +p.coords.latitude.toFixed(4); lon.value = +p.coords.longitude.toFixed(4); saveLoc(); }, () => toast('Could not get your location'), { timeout: 10000 }); };
  const num = (key, label, hint, attrs = {}) => h('div', { class: 'field' }, h('label', null, label), h('input', { type: 'number', step: 'any', value: LS.get(key) ?? '', 'aria-label': label, ...attrs, onchange: e => { LS.set(key, e.target.value); toast('Saved'); } }), h('small', { class: 'muted' }, hint));
  const units = LS.get('logi-units') || 'm', wx = ['c', 'f'].includes(LS.get('logi-wx-units')) ? LS.get('logi-wx-units') : '';
  return h('div', { class: 'stack' },
    h('div', { class: 'field' }, h('label', null, 'Location for the sun and Polaris tools'), h('div', { class: 'row-edit' }, lat, lon), h('div', { class: 'actions' }, h('button', { class: 'btn ghost small', onclick: saveLoc }, 'Save'), h('button', { class: 'btn ghost small', onclick: gps }, 'Use GPS'))),
    h('div', { class: 'field' }, h('label', null, 'Distance units'), h('div', { class: 'seg' }, [['m', 'Metres'], ['ft', 'Feet']].map(([v, t]) => h('button', { type: 'button', class: units === v ? 'on' : '', 'aria-pressed': units === v, onclick: e => { LS.set('logi-units', v); e.target.parentNode.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b === e.target); b.setAttribute('aria-pressed', b === e.target); }); } }, t)))),
    // The forecast on a booking follows the distance units (feet: °F and mph) unless it is given units of its own here.
    h('div', { class: 'field wx-units' }, h('label', null, 'Weather forecast units'), h('div', { class: 'seg', role: 'group', 'aria-label': 'Weather forecast units' }, [['', 'As distances'], ['c', '°C, km/h'], ['f', '°F, mph']].map(([v, t]) => h('button', { type: 'button', class: wx === v ? 'on' : '', 'aria-pressed': wx === v, onclick: e => { LS.set('logi-wx-units', v); e.target.parentNode.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b === e.target); b.setAttribute('aria-pressed', b === e.target); }); } }, t))), h('small', { class: 'muted' }, 'As distances: metres give °C and km/h, feet give °F and mph.')),
    num('logi-decl', 'Magnetic declination (°, east positive)', 'Lets the compass pointer show true north. Look yours up for your area.'),
    num('logi-eyeh', 'Camera height for the range finder (m)', 'Height of the phone above the ground when you measure.', { min: 0.1 }),
    num('logi-cal', 'Noise meter calibration offset (dB)', 'Adjust once against a reference meter. Default 94.'));
}

// Profile: what is on file, the one place to change it, and the currency everything is priced in.
function profilePanel() {
  const p = db.profile;
  const line = (label, value) => value && h('div', null, h('span', { class: 'muted' }, label), h('span', null, value));
  const cur = h('input', { type: 'text', value: p.currency || '$', 'aria-label': 'Currency symbol', maxLength: 4, onchange: e => { const v = e.target.value.trim() || '$'; e.target.value = v; setTimeout(() => { update(d => { d.profile = { ...d.profile, currency: v, updatedAt: Date.now() }; }); toast('Saved'); }, 0); } }); // the box shows what is stored (the page drawn again keeps what the box holds); saved a moment later, once the focus has moved on
  return h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Your details go on call sheets, quotes and invoices, and make the contact card and QR code on the Me page.'),
    p.name || p.business || p.phone || p.email
      ? h('div', { class: 'card kv profile-kv' }, line('Name', p.name), line('Business', p.business), line('Title', p.title), line('Phone', p.phone), line('Email', p.email), line('Website', p.website), line('Based in', p.location))
      : h('p', { class: 'muted' }, 'No details yet.'),
    p.bio && h('p', { class: 'small prewrap' }, p.bio),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', onclick: editProfile }, p.name ? [icon('edit'), ' Edit your details'] : '+ Add your details'),
      h('button', { class: 'btn ghost', onclick: () => window.logiGo('me') }, 'Contact card and QR code ', icon('next'))),
    h('div', { class: 'field' }, h('label', null, 'Currency symbol'), cur, h('small', { class: 'muted' }, 'Used for gear values, kit totals, insurance figures, quotes and invoices.')));
}
