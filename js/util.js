// Small DOM + date helpers shared by every page.

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'for') el.htmlFor = v;
    else if (k === 'style' || k === 'list' || k.startsWith('aria-') || k.startsWith('data-')) el.setAttribute(k, v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// Children for replaceChildren/append with h()'s rules: skip null/false, flatten arrays, strings become text.
export const nodes = (...kids) => kids.flat(Infinity).filter(k => k != null && k !== false && k !== '').map(k => (k.nodeType ? k : document.createTextNode(String(k))));

// A short mark of a text that is the same on every device and in every version (FNV-1a over its characters): for
// telling whether something changed, and for an id of a line that has no letters to make one from.
export const shortHash = t => { let n = 2166136261; for (const ch of String(t)) { n ^= ch.codePointAt(0); n = Math.imul(n, 16777619); } return (n >>> 0).toString(36); };
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => ymd(new Date());
export const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
// A written day in words. The formatter is made once, on first use: making one takes far longer than using it. The day
// is read and written in UTC, so it is the day that was written in every time zone.
const dayIn = opts => { let f = null; return s => { const [y, m, d] = s.split('-').map(Number), t = Date.UTC(y, m - 1, d); return isNaN(t) ? 'Invalid Date' : (f ||= new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' })).format(t); }; };
export const fmtLong = dayIn({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const fmtShort = dayIn({ weekday: 'short', day: 'numeric', month: 'short' });
export const fmtTime = d => d instanceof Date && !isNaN(d) ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
// Text in a calendar file (RFC 5545): a backslash before a backslash, a semicolon and a comma, and \n for a new line;
// and a line folded at 75 bytes, counted over whole characters, so no letter or emoji is ever cut in half
// (what a character takes in UTF-8 follows from its number; under 25 of them always fit).
export const icsText = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
export const icsFold = line => { if (line.length < 25) return line; const out = []; let cur = '', bytes = 0; for (const ch of line) { const c = ch.codePointAt(0), n = c < 128 ? 1 : c < 2048 ? 2 : c < 65536 ? 3 : 4; if (bytes + n > 74) { out.push(cur); cur = ' '; bytes = 1; } cur += ch; bytes += n; } out.push(cur); return out.join('\r\n'); };
export const daysUntil = s => Math.round((parseISO(s) - parseISO(todayISO())) / 864e5);

let WHOLE = null;
export function money(n, sym = '$') {
  const v = Number(n);
  if (!isFinite(v)) return '—';
  return sym + (WHOLE ||= new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })).format(v);
}

export function groupBy(arr, keyFn) {
  const m = new Map();
  for (const x of arr) {
    const k = keyFn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

// While Vdex is read-only (js/licence.js), a refused change must not be followed by its "Saved".
let toastsOffUntil = 0;
export const muteToasts = ms => { toastsOffUntil = Date.now() + ms; };
export function toast(msg) {
  if (Date.now() < toastsOffUntil) return;
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 2200);
  setTimeout(() => t.remove(), 2700);
}

// Vdex's icons for the modules that are there from the start. Their names and how they are used are in js/icons.js, which
// is fetched for the first one that is not in the page yet: its place is kept, and filled when the file has come.
let marks = null;
export function icon(name, key) {
  if (marks) return marks.icon(name, key);
  if (!name || !/^[a-z]+(-[a-z]+)*$/.test(name)) return name || '';
  const at = document.querySelector(`svg.vi[data-i=${name}]:not(:empty)`), svg = at ? at.cloneNode(true) : document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const set = (k, v) => svg.setAttribute(k, v);
  set('class', key ? 'vi vi-key' : 'vi'); set('data-i', name); set('aria-hidden', 'true'); set('viewBox', key ? '0 0 24 24' : '2 2 20 20');
  if (!at) import('./icons.js').then(m => { marks = m; const d = m.icon(name, key); if (!d.nodeType) return svg.replaceWith(d); for (const a of d.attributes) if (a.name !== 'class') set(a.name, a.value); svg.replaceChildren(...d.childNodes); }, () => {});
  return svg;
}

// Screen-reader announcements.
export function announce(msg) {
  let r = document.getElementById('sr-live');
  if (!r) { r = h('div', { id: 'sr-live', class: 'sr-only', role: 'status', 'aria-live': 'polite' }); document.body.append(r); }
  r.textContent = '';
  setTimeout(() => { r.textContent = msg; }, 50);
}

// The page (#app) is out of reach while anything is open over it: a sheet, a walkthrough, the menu, the search, the
// teleprompter, or a full screen (the lock, the PIN set-up, the offer of a longer PIN, the terms). Whatever closes one of those calls this,
// which looks at what is on the page now. A flag remembered from when the thing opened can be out of date by then:
// what was underneath may have closed meanwhile, and writing the flag back would leave the page dead with nothing open.
export function settleApp() {
  const app = document.getElementById('app'); if (!app) return;
  app.inert = !!document.querySelector('.sheet-back, .tour, .prompter, body > .lock, body > .terms-gate') || document.body.classList.contains('menu-open') || document.body.classList.contains('search-open');
  // "Skip to content" leads into the page, so it is out of reach whenever the page is: Shift+Tab from a dialog must not
  // land on a link that then does nothing.
  const skip = document.querySelector('a.skip'); if (skip) skip.inert = app.inert;
}

// A full screen that covers everything else is up: the lock screen, the PIN set-up or the offer of a longer PIN
// (coverAll in js/lock.js makes what is on the page at that moment inert and hides the sheets).
export const covered = () => !!document.querySelector('body > .lock');
// Something code adds to the page while such a screen is up (the update bar, the licence bar) was not there to be
// covered: it starts out of reach like the rest, marked data-covered, and the screen's way out gives it back.
export const underCover = el => { if (covered()) { el.inert = true; el.dataset.covered = ''; } return el; };

// A page drawn again from the store replaces every control on it, and the page is drawn again after every change
// (also one that arrives by itself: a calendar or a cloud sync). What identifies a control across that is its kind,
// its id or label and the text around it (a checklist box is known by its line), and, where several share all of that
// (the "add an item" box of each stage), its place among them. The same control in the new page gets the focus back,
// so ticking by keyboard stays in place, and a box that was being typed in keeps what was typed and where the cursor was.
const CONTROLS = 'button, input, select, textarea, a[href], summary, [tabindex]';
// A fold's summary with a data-fk is known by it alone: its line changes as the facts in it do (a clock ticking).
const controlKey = el => el.tagName === 'SUMMARY' && el.dataset.fk ? 'S|' + el.dataset.fk : [el.tagName, el.type || '', el.id || el.getAttribute('aria-label') || el.name || '', ((el.closest('label') || el).textContent || '').trim().slice(0, 80)].join('|');
// typed: false leaves the redrawn box with what the page drew in it (after a change that was refused).
export function redrawKeeping(root, draw, { typed: keep = true } = {}) {
  const el = document.activeElement, mine = el && el !== document.body && root.contains(el), key = mine ? controlKey(el) : null;
  const twins = key ? [...root.querySelectorAll(CONTROLS)].filter(x => controlKey(x) === key) : [], at = twins.indexOf(el);
  const typing = mine && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'file', 'button', 'submit', 'range', 'color'].includes(el.type)));
  const typed = typing && keep ? { value: el.value, start: null, end: null } : null;
  if (typed) try { typed.start = el.selectionStart; typed.end = el.selectionEnd; } catch { /* a date or time box has no cursor to keep */ }
  draw();
  if (!key) return;
  const now = [...root.querySelectorAll(CONTROLS)].filter(x => controlKey(x) === key), sure = now.length === twins.length && at >= 0, again = sure ? now[at] : now[0];
  if (!again) return;
  again.focus({ preventScroll: true });
  // The cursor and the selection come back also when the text is the same: a new box has neither, so a name selected
  // to be typed over would otherwise be added to (a box chosen with Tab, or tapped and selected, as a sync redraws it).
  if (typed && sure) { if (again.value !== typed.value) again.value = typed.value; if (typed.start != null) try { again.setSelectionRange(typed.start, typed.end); } catch { /* no cursor in this kind of box */ } }
}

// Not under a press: a page or part drawn again between a press and its release takes the pressed control away, so the
// click never comes (and a box that saves as it is left, left by that press, shows what is stored). unpressed(draw)
// draws now, or once the press has ended, once however often it was asked; never held past 0.7 s from the latest press
// (the timer belongs to its press). A press is each pointer down and Space held on a button. A lift that can be a tap
// (the only finger or pen down, kept within 8 px, Android's tap slop, its moves not taken by the page for a drag) clicks
// after it, where it was: the draw waits for that click (or 0.3 s), so it cannot move another control under the finger
// first. Any other lift releases at once: no click comes for it (Chromium sends none while another finger is down).
let downAt = 0, heldTimer = 0, tapWait = 0; const held = new Set(), down = new Map();
const drawHeld = () => { for (const f of [...held]) { held.delete(f); try { unpressed(f); } catch (e) { setTimeout(() => { throw e; }); } } };
const release = () => { downAt = 0; down.clear(); clearTimeout(heldTimer); heldTimer = 0; clearTimeout(tapWait); tapWait = 0; if (held.size) setTimeout(drawHeld, 0); };
const press = (id, first, e) => {
  clearTimeout(tapWait); tapWait = 0; if (first) down.clear();
  down.set(id, e ? [e.clientX, e.clientY] : []); downAt = Date.now();
  if (held.size) { clearTimeout(heldTimer); heldTimer = setTimeout(release, 700); }
};
const far = (e, p) => Math.hypot(e.clientX - p[0], e.clientY - p[1]) > 8;
const lift = (id, e) => {
  const p = down.get(id); if (!down.delete(id) && id === 'key') return;
  if (!e || !/touch|pen/.test(e.pointerType) || !p?.length || far(e, p) || down.size) return release();
  clearTimeout(heldTimer); heldTimer = 0; clearTimeout(tapWait); tapWait = setTimeout(release, Math.min(300, 700 - (Date.now() - downAt)));
};
document.addEventListener('pointerdown', e => press(e.pointerId, e.isPrimary, e), true);
// a move the page took for a drag (a strip picked up on the stripboard: its listener on the window runs first) is no tap
// however little the finger went: the board scrolls under a finger held in the screen's edge
document.addEventListener('pointermove', e => { const p = down.get(e.pointerId); if (p && (e.defaultPrevented || far(e, p))) p.length = 0; }, true);
document.addEventListener('pointerup', e => lift(e.pointerId, e), true);
document.addEventListener('pointercancel', e => lift(e.pointerId), true);
document.addEventListener('click', () => { if (tapWait) release(); }, true);
const SPACED = 'button, summary, [role=button], input[type=checkbox], input[type=radio], input[type=button], input[type=submit], input[type=reset], input[type=file], input[type=color]';
document.addEventListener('keydown', e => { if (e.key === ' ' && !e.repeat && e.target.matches && e.target.matches(SPACED)) press('key'); }, true);
document.addEventListener('keyup', e => { if (e.key === ' ') lift('key'); }, true);
document.addEventListener('focusout', () => { if (down.has('key')) lift('key'); }, true);
export function unpressed(draw) {
  if ((tapWait || down.size) && Date.now() - downAt < 700) { held.add(draw); if (!heldTimer && !tapWait) heldTimer = setTimeout(release, 700 - (Date.now() - downAt)); return; }
  held.delete(draw); draw();
}

// "More": a page's less-used tools in a menu under one button, so the top of the page stays clean. items: { ico, label,
// sub (a line on what it does), onclick, fk } (falsy ones left out). The menu is the page's: it opens under the button
// (above it where there is no room below), never off the side of a narrow screen; the arrows, Home and End move in it,
// Escape closes it and puts the focus back on the button, Tab or a tap anywhere else closes it. Choosing a tool closes
// the menu and puts the focus on the button first, so a sheet the tool opens gives the focus back to it (data-fk finds
// the button again after a redraw).
let moreOpen = null, moreSubs = 0;
export function closeMore(focus = false) {
  const m = moreOpen; if (!m) return; moreOpen = null;
  if (!focus && m.el.contains(document.activeElement)) focus = true; // the focus is never left on a menu that is gone
  m.off(); m.el.remove(); m.btn.setAttribute('aria-expanded', 'false');
  if (focus) { const b = m.btn.isConnected ? m.btn : m.fk && document.querySelector(`[data-fk="${CSS.escape(m.fk)}"]`); if (b) b.focus({ preventScroll: true }); }
}
// `on` (true or false): the item is one choice of several, and which one holds now is said and has the focus first.
export function openMore(btn, list, name) {
  if (moreOpen && moreOpen.btn === btn) return closeMore(true);
  closeMore(false);
  const fk = btn.dataset.fk || '';
  const el = h('div', { class: 'more-menu', role: 'menu', 'aria-label': name },
    list.map(it => { const n = ++moreSubs, sid = it.sub ? `more-sub-${n}` : null; // the item's name is its name alone; the line under it describes it
      return h('button', { class: 'more-item', type: 'button', role: it.on == null ? 'menuitem' : 'menuitemradio', 'aria-checked': it.on == null ? null : String(it.on), tabindex: '-1', 'data-fk': it.fk || null, 'aria-labelledby': `more-name-${n}`, 'aria-describedby': sid, onclick: () => { closeMore(true); it.onclick(); } },
        h('span', { class: 'more-ico', 'aria-hidden': 'true' }, it.ico || ''),
        h('span', { class: 'more-text' }, h('span', { class: 'more-name', id: `more-name-${n}` }, it.label), it.sub && h('span', { class: 'more-sub', id: sid }, it.sub))); }));
  const items = () => [...el.children], to = it => { it.focus({ preventScroll: true }); el.scrollTop = it.offsetTop + it.offsetHeight + 8 - el.clientHeight; }; // (in sight in a menu taller than its place)
  el.addEventListener('keydown', e => {
    const all = items(), at = all.indexOf(document.activeElement);
    e.stopPropagation(); // every key in the menu is the menu's: ← and → must not turn the drum to another page under it
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMore(true); }
    else if (e.key === 'Tab') { e.preventDefault(); closeMore(true); }
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); to(all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]); }
  });
  // A scroll closes it only when the page (or a box holding More) really moved since it opened: a scroll event still on
  // its way from a scroll that ended just before the tap (the page brought More into view) is not a move.
  const where = () => { let s = 0; for (let p = btn; p; p = p.parentElement) s += p.scrollLeft + p.scrollTop; return s; }, was = where();
  const away = e => { if (!el.contains(e.target) && !btn.contains(e.target)) closeMore(false); };
  const gone = () => closeMore(false);
  const scrolled = () => { if (Math.abs(where() - was) > 2) closeMore(false); };
  // Its button drawn again (a sync, a change in the store) or gone (another page): the menu goes with it.
  let watch = 0; const look = () => { if (!btn.isConnected) closeMore(false); else watch = requestAnimationFrame(look); };
  document.addEventListener('pointerdown', away, true); addEventListener('resize', gone); addEventListener('blur', gone); addEventListener('scroll', scrolled, { passive: true, capture: true });
  const off = () => { cancelAnimationFrame(watch); document.removeEventListener('pointerdown', away, true); removeEventListener('resize', gone); removeEventListener('blur', gone); removeEventListener('scroll', scrolled, { capture: true }); };
  moreOpen = { el, btn, fk, off };
  if (covered()) el.inert = true;
  document.body.append(el);
  const r = btn.getBoundingClientRect(), w = el.offsetWidth, hgt = el.offsetHeight, below = innerHeight - r.bottom - 8, above = r.top - 8;
  const up = hgt > below && above > below;
  el.style.maxHeight = `${Math.max(120, Math.floor((up ? above : below) - 6))}px`;
  el.style.top = up ? `${Math.round(Math.max(8, r.top - 6 - Math.min(hgt, above - 6)))}px` : `${Math.round(r.bottom + 6)}px`;
  el.style.left = `${Math.round(Math.max(8, Math.min(r.right - w, innerWidth - w - 8)))}px`;
  btn.setAttribute('aria-expanded', 'true');
  to(el.querySelector('[aria-checked=true]') || el.firstChild);
  watch = requestAnimationFrame(look);
}
window.logiMore = { close: closeMore, isOpen: () => !!moreOpen }; // the lock, the menu, the search and a page change close it
export function moreButton(items, { name = 'More tools', fk = null } = {}) {
  const list = items.filter(Boolean);
  if (!list.length) return null;
  const btn = h('button', { class: 'btn ghost more-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': name, 'data-fk': fk, onclick: () => openMore(btn, list, name),
    onkeydown: e => { if (e.key === 'ArrowDown' && !moreOpen) { e.preventDefault(); openMore(btn, list, name); } } },
    h('span', { class: 'more-dots', 'aria-hidden': 'true' }, icon('more')), 'More');
  return btn;
}

const sheetStack = []; // open sheets, newest last: only the top one answers Escape and keeps Tab inside it
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])';

// Modal bottom sheet: traps focus, restores it on close, hides the page from assistive tech while open.
export function sheet(title, body, { onClose, dismissOnBackdrop = true } = {}) {
  window.logiMenu?.close(); window.logiSearch?.close(); closeMore(false); // a sheet never opens over the menu or the search: they close first, and the focus comes back to their button
  const opener = document.activeElement;
  // If a redraw replaces the opener while the sheet is open, its stand-in (same data-fk) gets the focus back.
  const fk = opener && opener.closest && opener.closest('[data-fk]') ? opener.closest('[data-fk]').dataset.fk : null;
  // data-keeps: a sheet that a tap beside it does not close, because what was entered or chosen in it is work to lose.
  // Whatever would close it on the way to something else asks first (overForm in js/tutorials.js).
  const back = h('div', { class: 'sheet-back', 'data-keeps': dismissOnBackdrop ? null : '' });
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    back.remove(); document.removeEventListener('keydown', keys);
    const at = sheetStack.indexOf(back); if (at >= 0) sheetStack.splice(at, 1);
    settleApp(); // the page comes back only when nothing else is over it: not under a walkthrough, and not behind the lock
    if (opener && opener.isConnected) opener.focus();
    else if (fk) { const twin = document.querySelector(`[data-fk="${CSS.escape(fk)}"]`); if (twin) twin.focus({ preventScroll: true }); }
    onClose && onClose();
  };
  const keys = e => {
    // A sheet opened over this one handles the key. And a sheet that is out of reach answers no keys at all: under the
    // lock screen or the offer of a longer PIN, Escape belongs to that screen and must not close what is underneath.
    // The same for a key that screen has just used on its way out (it marks the key as taken): by the time the key
    // gets here the sheet is in reach again, and would close on the Escape that closed the offer.
    if (e.defaultPrevented || back.inert || sheetStack[sheetStack.length - 1] !== back) return;
    if (e.key === 'Escape') return close();
    if (e.key !== 'Tab') return;
    const items = [...box.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1], at = document.activeElement;
    // From the sheet itself (where the focus is put as it opens) or from anywhere outside it, Tab goes into the sheet.
    if (!box.contains(at) || at === box) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };
  const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-head' }, h('h2', null, title), h('div', { class: 'sheet-tools' }, window.logiHelp && h('button', { class: 'icon-btn sheet-help', 'aria-label': 'Tutorial for this', title: 'Tutorial', onclick: () => window.logiHelp() }, icon('help')), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('close')))),
    h('div', { class: 'sheet-body' }, body));
  back.append(box);
  // A tap beside the sheet closes it, on the whole tap and not on its first touch (as the menu and the search do): the
  // page is given back the moment the sheet closes, and a tap that closed it on the way down would finish on whatever
  // lies under the finger there (the lock button, a Rolodex tab, a line of a checklist) and press that as well.
  if (dismissOnBackdrop) { let downOnBack = false; back.addEventListener('pointerdown', e => { downOnBack = e.target === back; }); back.addEventListener('click', e => { if (e.target === back && downOnBack) close(); }); }
  document.addEventListener('keydown', keys);
  // Opened by code while the lock screen or the offer of a longer PIN is up (a save that finished, a file that arrived):
  // the sheet starts as everything else under that screen is, out of reach and out of sight, so no key pressed on that
  // screen reaches it. The screen's way out (coverAll in js/lock.js) gives it back with the rest.
  if (covered()) { back.inert = true; back.classList.add('behind-lock'); back.dataset.covered = ''; }
  document.body.append(back);
  sheetStack.push(back);
  settleApp();
  // The keyboard focus moves into the dialog as it opens, so a screen reader announces it and Tab starts inside it: on
  // the sheet itself, not on a button (someone still typing must not press one by accident). A caller that wants a
  // field focused does so right after.
  if (!back.inert && !box.contains(document.activeElement)) { box.tabIndex = -1; box.focus({ preventScroll: true }); }
  return { el: box, close };
}

export const mapsUrl = addr => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
export const telUrl = p => 'tel:' + String(p).replace(/[^\d+]/g, '');
export const safeUrl = u => {
  if (!u) return '';
  const s = /^[a-z][a-z0-9+.-]*:/i.test(u) ? u : 'https://' + u;
  return /^https?:/i.test(s) ? s : '';
};

export const empty = (msg, action) => h('div', { class: 'empty' }, h('p', null, msg), action);

// The button that goes back up a level (day → calendar, booking → day, call sheet → booking): a clear return mark in
// a ring, with a shine when it appears and a pulse under the pointer. The text keeps the ‹ so its name reads as before.
export const backBtn = (label, onclick) => h('button', { class: 'btn ghost small back-btn', type: 'button', onclick }, h('span', { class: 'back-arrow' }, icon('back')), ' ' + label);

/* ----------------------------------- rates ----------------------------------- */
// A rate typed freely: "450", "$450/day", "£55 an hour", "$500/day, OT $60/hr", "1.200,50 €". The amount that counts
// is the one per day (or with no unit); an hourly amount is used only when there is nothing else. A weekly rate, or
// nothing readable, gives '' so the line is left for the person to fill in.
const toNumber = t => { const m = t.match(/^(.*?)(?:[.,](\d{1,2}))?$/), whole = m[1].replace(/[.,\s]/g, ''); return Number(whole + (m[2] ? '.' + m[2] : '')); };
const RATE_UNIT = /^\s*(?:(?:\/|per\b|an?\b|each\b)\s*(hours?|hrs?|h|days?|d|weeks?|wk)|(hourly|daily|weekly))\b/i;
const COUNT = /^\s*(hours?|hrs?|h|days?|d|weeks?|wk|people|persons?|crew)\b/i; // "2 days at 450", "10hr day": a count, not a price
export function parseRate(r) {
  const s = String(r ?? ''), found = [], re = /\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?(?!\d)/g;
  for (let m; (m = re.exec(s));) {
    let rest = s.slice(m.index + m[0].length), n = toNumber(m[0]);
    if (/^k\b/i.test(rest)) { n *= 1000; rest = rest.slice(1); } // "$1k/day"
    const um = rest.match(RATE_UNIT), u = ((um && (um[1] || um[2])) || '').toLowerCase();
    if (!um && COUNT.test(rest)) continue;
    found.push({ n, unit: u[0] === 'h' ? 'hour' : u[0] === 'w' ? 'week' : u[0] === 'd' ? 'day' : '' });
  }
  const pick = found.find(f => f.unit === 'day') || found.find(f => f.unit === '') || found.find(f => f.unit === 'hour');
  return pick && Number.isFinite(pick.n) ? { amount: pick.n, hourly: pick.unit === 'hour' } : { amount: '', hourly: false };
}
// A person's rate (crew, or someone hired for a job): the amount and whether it is per hour. New records carry the
// amount as a number with rateUnit 'day' or 'hour'; older ones hold whatever was typed, read as above.
export const hasUnit = c => !!(c && typeof c === 'object' && (c.rateUnit === 'day' || c.rateUnit === 'hour') && c.rate !== '' && c.rate != null && Number.isFinite(Number(c.rate)));
export const personRate = c => (hasUnit(c) ? { amount: Number(c.rate), hourly: c.rateUnit === 'hour' }
  : c && typeof c === 'object' && (c.rate === '' || c.rate == null) && (c.rateUnit === 'day' || c.rateUnit === 'hour') ? { amount: '', hourly: c.rateUnit === 'hour' } // a unit chosen, no amount yet: the line is still an hours line
  : parseRate(c && typeof c === 'object' ? c.rate : c));
// The rate as shown on a card: "$450/day", "$55/hour"; an older typed rate is shown as it was typed.
export const rateText = (c, sym = '$') => { if (!hasUnit(c)) return String((c && typeof c === 'object' ? c.rate : c) ?? '').trim(); const n = Number(c.rate); return `${sym}${Number.isInteger(n) ? n : n.toFixed(2)}/${c.rateUnit}`; };
// Saving the form of an older record that held a typed rate: a blank amount keeps the typed text as it was; an amount
// replaces it, and anything the text said beyond an amount and a unit ("$500/day, OT $60/hr") goes into the notes.
const PLAIN_RATE = /^[^\d]{0,3}\d[\d.,\s]*(?:k\b)?\s*(?:\/|per\b|an?\b|each\b)?\s*(?:hours?|hrs?|h|days?|d|hourly|daily)?\s*\.?$/i;
export const typedRate = c => (c && !hasUnit(c) && typeof c.rate === 'string' && c.rate.trim() ? c.rate.trim() : '');
export function keepTypedRate(c, v) {
  const typed = typedRate(c); if (!typed) return v;
  if (v.rate === '' || v.rate == null) return { ...v, rate: typed, rateUnit: undefined };
  if (PLAIN_RATE.test(typed) || String(v.notes || '').includes(typed)) return v;
  return { ...v, notes: [v.notes, 'Rate as typed: ' + typed].filter(Boolean).join('\n') };
}
// The hint under the Rate box of such a record.
export const typedRateHint = c => { const typed = typedRate(c); if (!typed) return ''; return `Typed before: “${typed}”. ` + (personRate(c).amount === '' ? 'It stays as it is until an amount replaces it. ' : 'The amount and unit read from it are filled in; anything more it said goes into the notes when you save. '); };

/* ------------------------------- press and hold ------------------------------- */
// Hold a finger or the mouse button on an element for `ms` without moving and fn runs; the tap that would follow is
// swallowed. Moving (a scroll), lifting or losing the pointer first cancels. The element carries class 'holding'
// meanwhile, for a fill that shows the wait, and controls inside it (buttons, links, fields) are left alone.
export function hold(el, ms, fn, { ignore = 'button, a, input, select, textarea, summary' } = {}) {
  let timer = null, x = 0, y = 0;
  const stop = () => { if (timer) { clearTimeout(timer); timer = null; } el.classList.remove('holding'); };
  el.addEventListener('pointerdown', e => {
    if (timer || e.button !== 0 || (ignore && e.target !== el && e.target.closest(ignore) && e.target.closest(ignore) !== el)) return;
    x = e.clientX; y = e.clientY;
    el.classList.add('holding');
    timer = setTimeout(() => { timer = null; el.classList.remove('holding'); if (!el.isConnected) return; /* redrawn under the finger: its lift went to the new copy */ el.dataset.held = '1'; setTimeout(() => { delete el.dataset.held; }, 1500); fn(e); }, ms);
  });
  el.addEventListener('pointermove', e => { if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(t, stop);
  el.addEventListener('contextmenu', e => { if (timer || el.dataset.held) e.preventDefault(); }); // the browser's own long-press menu would end the hold early
}
export const wasHeld = el => { if (!el.dataset.held) return false; delete el.dataset.held; return true; };
// Phones: press and hold an item for three seconds to delete it, after an "Are you sure?", as a booking card does.
// what: 'crew member'; name: what it is called; del: deletes it. Elsewhere its Delete buttons are the way.
export function holdDelete(el, what, name, del) {
  if (!matchMedia('(pointer: coarse)').matches) return el;
  el.classList.add('hold-del');
  hold(el, 3000, () => { navigator.vibrate?.(20);
    const { close } = sheet(`Delete this ${what}?`, h('div', { class: 'stack' }, name && h('p', null, h('strong', null, name)), h('p', { class: 'small muted' }, 'Are you sure? This cannot be undone.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'button', onclick: () => { close(); if (del() !== false) toast(`${what[0].toUpperCase() + what.slice(1)} deleted`); } }, icon('bin'), ' Delete'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => close() }, 'Keep it')))); });
  // The tap the hold ends in goes nowhere: caught on the document, ahead of every listener on the element itself.
  if (!holdDelete.on) { holdDelete.on = 1; document.addEventListener('click', e => { const t = e.target.closest?.('.hold-del'); if (t && wasHeld(t)) { e.stopImmediatePropagation(); e.preventDefault(); } }, true); }
  return el;
}
