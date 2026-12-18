// Spotlight walkthrough: dims the page, cuts a hole over the thing being explained, moves the Rolodex as it goes.
// A step can carry a form (its body) that is saved on Next, so a walkthrough can set things up as well as point.
import { h, nodes, settleApp, covered } from './util.js';

// The short tour: the fallback when the set-up walkthrough in tutorials.js cannot be fetched. Its stops follow the drum.
const STEPS = [
  { title: 'Welcome to Vdex', text: 'Your whole production in one deck: bookings, crew and clients, kit, venues, insurance, your budget, field tools and timecode notes. This tour takes about a minute. Tap Skip any time.' },
  { go: 'bookings', target: ['.binder'], title: 'The Rolodex', text: 'Spin it to move between sections: drag it, tap ▲ ▼, use the arrow keys, or scroll on it.' },
  { go: 'bookings', target: ['.bk-month .page-head', '.page-head'], title: 'Bookings', text: 'Tap a date to see the day, then a booking for its address, contacts, crew and kit. Multi-day shoots span their days.' },
  { go: 'budget', target: ['.page-head'], title: 'Budget', text: 'What you earn, spend and keep: payments received, costs, tax to set aside at your own rate, gear to save for. Comes with a licence; works in the free trial.' },
  { go: 'crew', target: ['.page-head'], title: 'Contacts', text: 'Your crew and your clients: crew teams to add to a booking in one tap, companies with the billing details your quotes and invoices need.' },
  { go: 'gear', target: ['.seg[role=tablist]', '.page-head'], title: 'Equipment & kits', text: 'Log everything you own, with quantities. Save kits for the shoots you do most and tick one on a booking to load its gear.' },
  { go: 'field', target: ['.seg.tools'], title: 'Field tools', text: 'Sun and golden hour, Polaris, white balance, a noise meter and a range finder.' },
  { go: 'settings', target: ['.page-head'], title: 'Settings', text: 'General (display, your profile, About & Licence and this tour again), Work & billing (templates, quotes and invoices, hours), calendar links, field-tool defaults, storage, sync and backups (your data stays on this device until you link Google Drive, iCloud or another storage), the PIN, and installing.' },
  { go: 'tcnotes', target: ['.page-head'], title: 'Timecode notes', text: 'Sync once to your camera’s timecode and every note is stamped for the edit. Link your laptop to write on both at once.' },
  { go: 'venues', target: ['.page-head'], title: 'Venues', text: 'Rules, permits, contacts and a map pin for every place you shoot. A booking warns if your kit breaks a venue’s rules.' },
];
const RESUME = 'logi-tour-at'; // the step to resume at when a step leaves the page (a calendar sign-in that redirects)
const done = () => { try { localStorage.setItem('logi-tour', 'done'); } catch { /* ignore */ } };
export const tourSeen = () => { try { return !!localStorage.getItem('logi-tour'); } catch { return true; } };
export const resumeTourAt = n => { try { if (n == null) localStorage.removeItem(RESUME); else localStorage.setItem(RESUME, String(n)); } catch { /* ignore */ } };

let active = null;
export const tourActive = () => !!active;
// The lock screen closes the menu and the search when it comes up. A walkthrough that was pointing into one of them
// shows that step again after the unlock, so its card is not left pointing at nothing.
export const refreshTour = () => { if (active) active.again(); };
// The first-run set-up walkthrough lives with the other tutorials and loads when it runs (it is never needed at
// start-up otherwise); the short tour above stands in if that file cannot be fetched.
export function startTour(from = 0) {
  let at = from; try { const saved = Number(localStorage.getItem(RESUME)); if (!from && saved) at = saved; localStorage.removeItem(RESUME); } catch { /* ignore */ }
  return import('./tutorials.js').then(m => m.openSetup(at)).catch(() => runTour(STEPS, { remember: true, from: at }));
}
// Runs any list of steps: { title, text, target: [selectors], go?: tabId, menu?: true, search?: true, before?: fn, body?: ctx => node, onNext?: fn }.
// Steps whose target is not on screen are skipped. A body is a form inside the card (saved by onNext, which may return
// false to stay on the step); ctx has refresh(), next(), stop() and index. A step with menu: true is about something
// inside the menu: the menu is shown open for it (to look at, not to use), and closed again for every other step.
// A step with search: true does the same with the search panel.
export function runTour(steps, { remember = false, from = 0, footer = null, root = null } = {}) {
  if (active) return;
  const STEPS = steps;
  const app = document.getElementById('app');
  const spot = h('div', { class: 'tour-spot', 'aria-hidden': 'true' });
  const card = h('div', { class: 'tour-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title' });
  const layer = h('div', { class: 'tour' }, spot, card);
  window.logiMenu?.close(); window.logiSearch?.close(); // never left open under the tour
  window.logiShowNav?.(); // the Rolodex bar may be slid away: the tour points at it
  // Started while the lock screen or the offer of a longer PIN is up (the timer of the first-run walkthrough, or a
  // tutorial chosen a moment before the app was put away): it starts as everything else under that screen is, out of
  // reach, so it takes no focus and answers no keys there. The screen's way out (coverAll in js/lock.js) gives it back.
  if (covered()) { layer.inert = true; layer.dataset.covered = ''; }
  const opener = document.activeElement; // what had the keyboard focus gets it back when the walkthrough ends
  document.body.append(layer); settleApp();
  let i = from, target = null, dir = 1;
  const seen = new Set(); // steps already shown: they keep their place in the count when going back
  // On the way out the page is given back only if nothing else is over it by now: a step may have closed the form the
  // walkthrough was started from, or opened a sheet of its own (settleApp looks at what is there).
  const stop = () => {
    if (active !== me) return; active = null; layer.remove(); window.logiMenu?.close(); window.logiSearch?.close(); settleApp(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); document.removeEventListener('keydown', keys, true); if (remember) done();
    // The card had the focus and is gone: it goes back to where it was before the walkthrough, or to the page, never nowhere.
    if (!covered() && (!document.activeElement || document.activeElement === document.body)) { const to = opener && opener !== document.body && opener.isConnected && !opener.closest('[inert]') ? opener : document.getElementById('page'); to && to.focus({ preventScroll: true }); }
  };
  // again: only a step that shows the menu or the search is shown again. One with a form in its card would lose what was
  // typed: there, and on any other card, the focus is put back into the card when it is nowhere (after the lock screen).
  const me = active = { stop, again: () => { const s = STEPS[i]; if (s && (s.menu || s.search)) show(i); else if (!layer.inert && (!document.activeElement || document.activeElement === document.body)) (card.querySelector('.tour-form input, .tour-form textarea, .tour-form select') || card.querySelector('.tour-actions .btn.primary'))?.focus(); } };
  // Arrow keys move between steps, except while typing in a field of the card; Escape always leaves. Under the lock
  // screen or the offer of a longer PIN the walkthrough is out of reach, and so are its keys.
  let goOn = () => next(); // the shown step's own way forward (its form's save first, Done on the last card): → does what Next does
  // Tab stays inside the card: from its last control to its first, and back, and into it from anywhere else. The key
  // goes no further: a sheet the walkthrough runs over keeps Tab inside itself the same way, and would take it.
  const trap = e => { e.stopPropagation(); const items = [...card.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea')].filter(el => el.offsetParent !== null); if (!items.length) return; const first = items[0], last = items[items.length - 1], at = document.activeElement; if (!card.contains(at)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); } else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); } };
  const keys = e => { if (layer.inert) return; if (e.key === 'Tab') return trap(e); const t = e.target; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && e.key !== 'Escape') return; if (e.key === 'Escape') { e.stopPropagation(); stop(); } else if (e.key === 'ArrowRight') { e.stopPropagation(); goOn(); } else if (e.key === 'ArrowLeft') { e.stopPropagation(); dir = -1; show(i - 1); } };
  const place = () => {
    // Nothing to point at: the card in the middle and no spotlight. What the step before set by hand (the card's top,
    // the spotlight's box) goes, or it would outrank the class: the card pushed off the top, the old box still lit.
    if (!target) { spot.classList.add('center'); card.classList.add('center'); card.style.top = ''; spot.style.top = spot.style.left = spot.style.width = spot.style.height = ''; return; }
    spot.classList.remove('center'); card.classList.remove('center');
    const r = target.getBoundingClientRect(), pad = 8;
    Object.assign(spot.style, { top: r.top - pad + 'px', left: r.left - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    card.style.left = '';
    const below = r.bottom + 16, cardH = card.offsetHeight, fits = below + cardH + 16 < innerHeight;
    card.style.top = (fits ? below : Math.max(16, r.top - 16 - cardH)) + 'px';
  };
  let busy = false; // a tap during a transition must not double-advance
  const show = async n => { if (busy) return; busy = true; try { await step(n); } finally { busy = false; } };
  // The steps that will actually show: a step whose box is not on screen is skipped, so it must not be counted either
  // (a booking with no venue has no venue box). Steps that move to a page or prepare something first are counted, as
  // their box only appears then. Worked out again at every step, so the count and "Done" are always right.
  const find = s => { const scope = (root && root()) || document; return s.target ? s.target.map(sel => { try { return scope.querySelector(sel); } catch { return null; } }).find(el => el && el.offsetParent !== null) || null : null; };
  const willShow = s => !s.target || !!s.go || !!s.before || !!s.menu || !!s.search || !!find(s);
  const step = async n => {
    if (n < 0) return;
    if (n >= STEPS.length) return stop();
    i = n; const s = STEPS[n];
    // The walkthrough may be left (Skip, Escape) during any of the waits below. A step that was on its way then stops
    // where it is: its hook does not run and it opens nothing. The menu and the search are in files fetched on first
    // use, so the file is waited for here first, and the panel is opened only if the walkthrough is still this one.
    // Whatever the person has opened meanwhile (the menu, the search, another walkthrough) is theirs and is left alone.
    if (s.go) { window.logiGo?.(s.go); await new Promise(r => setTimeout(r, 650)); if (active !== me) return; }
    if (s.menu) { await import('./menu.js').catch(() => {}); if (active !== me) return; await window.logiMenu?.open({ show: true }); } else window.logiMenu?.close();
    if (s.search) { await import('./search.js').catch(() => {}); if (active !== me) return; await window.logiSearch?.open({ show: true, query: '' }); } else window.logiSearch?.close();
    // Left in the moment between the file and the panel: the panel this step has just put up for show goes again (the
    // walkthrough's own way out ran before it was there). One that is open for use is not this step's.
    if (active !== me) { if (!active) { if (document.querySelector('#menuBack.shown')) window.logiMenu?.close(); if (document.querySelector('#searchBack.shown')) window.logiSearch?.close(); settleApp(); } return; }
    if (s.before) { try { await s.before(); } catch { /* the step still shows */ } await new Promise(r => setTimeout(r, 250)); if (active !== me) return; }
    target = find(s);
    if (s.target && !target) return step(n + dir); // nothing to point at here, skip
    if (target) { target.scrollIntoView({ block: 'center', inline: 'nearest' }); await new Promise(r => setTimeout(r, 250)); if (active !== me) return; }
    const shown = STEPS.map((x, k) => (k === n || (k > n ? willShow(x) : seen.has(k)) ? k : -1)).filter(k => k >= 0), pos = shown.indexOf(n), isLast = pos === shown.length - 1;
    seen.add(n);
    // Leaving the step forwards runs its onNext first (a form's save); Back never saves.
    const advance = async fn => { if (s.onNext) { try { if ((await s.onNext()) === false) return; } catch { /* carry on */ } } fn(); };
    const forward = () => advance(isLast ? stop : next);
    goOn = forward;
    const body = s.body ? s.body({ refresh: () => show(n), next: forward, stop, index: n }) : null;
    card.replaceChildren(...nodes(
      h('div', { class: 'tour-step muted small' }, `${pos + 1} / ${shown.length}`),
      h('h2', { id: 'tour-title' }, s.title), h('p', null, s.text),
      body && h('form', { class: 'tour-form', noValidate: true, onsubmit: e => { e.preventDefault(); forward(); } }, body),
      h('div', { class: 'tour-actions' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: stop }, 'Skip'), footer && footer(n, stop), h('span', { class: 'spacer' }),
        pos > 0 && h('button', { class: 'btn ghost', type: 'button', onclick: () => { dir = -1; show(n - 1); } }, 'Back'),
        h('button', { class: 'btn primary', type: 'button', onclick: forward }, isLast ? 'Done' : 'Next'))));
    spot.classList.remove('tour-pulse'); void spot.offsetWidth; spot.classList.add('tour-pulse');
    place();
    ((body && card.querySelector('.tour-form input, .tour-form textarea, .tour-form select')) || card.querySelector('.tour-actions .btn.primary'))?.focus();
  };
  const next = () => { dir = 1; show(i + 1); };
  window.addEventListener('resize', place); window.addEventListener('scroll', place, true); document.addEventListener('keydown', keys, true);
  show(i);
  return stop;
}
