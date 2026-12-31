// Favourites: a bar of the person's own choosing that stays on every page. Under the top bar on a wide screen, along the
// bottom edge on a phone. It holds pages of the Rolodex, single sections of Settings and of the Team page, and "new …"
// actions, in the order the person puts them in. The person's own Vdex and a team each have a list.
//
// The lists are kept on this device alone, as the display settings are: in no backup, no cloud storage and nothing a team
// shares. An erase from Settings leaves the person's own list and takes the team's; leaving a team takes the team's.
// js/app.js fetches this file at a start only where a list is kept, and otherwise when Favourites is tapped in the menu.
// Each entry is a word for what it opens: 'p:gear' (a page, by its id), 'n:booking' (something new), 's:Security' (a
// section of Settings, by its data-s) or 't:members' (one of the Team page). One that is not there now (a page the person
// was not given, a word from a newer Vdex) stays in the list and is left out of the bar.
import { h, sheet, toast, announce } from './util.js';
import * as store from './store.js';
import * as U from './util.js';

const shell = window.logiShell, OWN = 'logi-favs', TEAM = 'logi-team-favs';
const inTeam = () => !!(store.spaceShown && store.spaceShown());
const can = w => !inTeam() || !!(store.can && store.can(w));
const me = () => ((window.vdexTeam && window.vdexTeam.team) || {}).me || {};
const outside = () => ['guest', 'freelancer'].includes(me().role);

/* ------------------------------------------------ the lists ------------------------------------------------ */
const held = {}; // where the browser keeps nothing (blocked, or full), a list changed lasts as long as the page
const key = () => (inTeam() ? TEAM : OWN);
function read(k = key()) {
  let v = held[k]; if (!v) try { v = JSON.parse(localStorage.getItem(k)); } catch { /* blocked, or not a list */ }
  return Array.isArray(v) ? [...new Set(v.filter(x => typeof x === 'string'))] : [];
}
function write(list) {
  const k = key(); held[k] = list;
  try { if (list.length) localStorage.setItem(k, JSON.stringify(list)); else localStorage.removeItem(k); delete held[k]; } catch { /* kept above */ }
  draw();
}

/* ------------------------------------------------ what can be kept ------------------------------------------------ */
// New things: [id, name, its page, how it opens once that page shows, who may (nobody named: whoever has the page)].
const NEW = [
  ['booking', 'New booking', 'bookings', () => import('./pages/bookings.js').then(m => m.newBookingFrom())],
  ['contact', 'New contact', 'crew', () => import('./pages/crew.js').then(m => m.addNew())],
  ['cost', 'New cost', 'budget', () => import('./pages/budget.js').then(m => m.addNew()), () => !inTeam()],
  ['item', 'New equipment item', 'gear', () => import('./pages/gear.js').then(m => m.addNew())],
  ['policy', 'New insurance policy', 'insurance', () => import('./pages/insurance.js').then(m => m.addNew())],
  ['log', 'New timecode log', 'tcnotes', () => import('./pages/tcnotes.js').then(m => m.addNew())],
  ['venue', 'New venue', 'venues', () => import('./pages/venues.js').then(m => m.editVenue())],
];
// The sections of Settings by title (their data-s), and who has them.
const own = () => !inTeam();
const SETTINGS = [
  ['About & Licence'], ['Account', () => !!window.vdexOrg], ['Calendar & email', own], ['Display & accessibility'], ['Field tool defaults'], ['Hours & breaks', own],
  ['Profile', own], ['Project templates'], ['Quotes & invoices', () => can('money')], ['Security'], ['Storage, sync & backups'], ['Workflow templates'],
];
// The sections of the Team page (not Email summary and Staff list, which most teams do not have): its id for each, the heading it stands under, and who has it.
const admin = () => can('admin'), inside = () => !outside(), page = p => () => inside() && can(p), notGuest = () => me().role !== 'guest';
const SECTIONS = [
  ['activity', 'Activity log', admin], ['approvals', 'Approvals', notGuest], ['archive', 'Archive'], ['availability', 'Availability', notGuest], ['clinks', 'Client links', page('bookings')],
  ['sso', 'Company sign-in', admin], ['depts', 'Departments', inside], ['lock', 'Device lock', admin], ['devices', 'Devices'], ['everything', 'Download everything'],
  ['claims', 'Expense claims', notGuest], ['wishes', 'Gear wish list', page('gear')], ['general', 'General chat'], ['keeping', 'Keeping'], ['members', 'Members', inside], ['feed', 'My calendar feed'],
  ['notices', 'Notices'], ['projects', 'Projects'], ['numbers', 'Quote and invoice numbers', () => admin() && can('money')], ['rates', 'Rate cards', page('money')], ['reports', 'Reports', page('bookings')],
  ['shared', 'Shared with you', outside], ['storage', 'Storage'], ['settings', 'Team settings', admin], ['templates', 'Templates', page('bookings')], ['usage', 'Usage'],
];
const ok = may => { try { return !may || !!may(); } catch { return false; } };
// what('s:Security') → { label, ico, why, open }: `why` names what it is for a screen reader; null when it is not here now.
function what(id) {
  const kind = id.slice(0, 2), rest = id.slice(2), tabs = shell.tabs(), tab = p => tabs.find(t => t.id === p);
  if (kind === 'p:') { const t = tab(rest); return t ? { label: t.label, ico: named(t), open: () => openPage(rest) } : null; }
  if (kind === 'n:') { const n = NEW.find(x => x[0] === rest); return n && tab(n[2]) && ok(n[4]) ? { label: n[1], ico: 'plus', open: async () => { await window.logiGo(n[2]); if (window.logiPage() === n[2]) await n[3](); } } : null; }
  if (kind === 's:') { const s = SETTINGS.find(x => x[0] === rest), t = tab('settings'); return s && t && ok(s[1]) ? { label: rest, ico: named(t), why: 'in Settings', open: async () => (await import('./pages/settings.js')).openSettingsSection(rest) } : null; }
  if (kind === 't:') { const s = SECTIONS.find(x => x[0] === rest), t = inTeam() && tab('team'); return s && t && ok(s[2]) ? { label: s[1], ico: named(t), why: 'on the Team page', open: () => openSection(...s) } : null; }
  return null;
}
// (a page open since before util.js had icon() shows the signs of then; not awaited here, as this file is asked for from
// several places at once, which some versions of Safari do not manage for a module that waits while it loads)
const icon = U.icon || (n => ({ plus: '＋', check: '✓', close: '✕', up: '▲', down: '▼', more: '…', edit: '✎', star: '★', 'star-off': '☆' }[n] || n));
// A page's own icon by its name (the tab holds the drawing), or as it is where the page open is one from before the drawings.
const named = t => (t.icon && t.icon.dataset ? t.icon.dataset.i : t.icon);
const pic = (i, key) => h('span', { class: 'fav-ico', 'aria-hidden': 'true' }, icon(i, key));

/* ------------------------------------------------ opening one ------------------------------------------------ */
let going = 0;
async function open(id) {
  const it = what(id), n = ++going; if (!it) return draw(); // (theirs no longer: it leaves the bar)
  let done; try { done = await it.open(); } catch (e) { console.error(e); toast(`${it.label} could not be opened. Check the connection and try again.`); return; }
  if (done === false && n === going) toast(`${it.label} is not ${id[0] === 's' ? 'in Settings' : 'on the Team page'} just now.`);
  if (id[0] === 's' || id[0] === 't') window.logiShowNav?.(true); // the jump is Vdex's own: the Rolodex stays in sight
}
async function openPage(id) { await window.logiGo(id); window.scrollTo(0, 0); window.logiShowNav?.(); }
// The Team page finds its own sections (reveal, js/pages/team.js). One from before it could is searched for the heading,
// for as long as its cards are still arriving, and kept in place while those above it do.
async function openSection(id, title) {
  await window.logiGo('team');
  const m = await import('./pages/team.js');
  if (m.reveal) return m.reveal(id);
  const said = title === 'General chat' ? 'General' : title, until = Date.now() + 5000;
  const find = () => [...document.querySelectorAll('#page h2')].find(x => x.offsetParent && x.firstChild && x.firstChild.textContent.trim() === said);
  let el; while (!(el = find())) { if (Date.now() > until) return false; if (window.logiPage() !== 'team') return true; await new Promise(r => setTimeout(r, 100)); }
  let on = true; const evs = ['pointerdown', 'wheel', 'keydown'], stop = () => { on = false; evs.forEach(e => removeEventListener(e, stop, true)); };
  const put = () => { const t = on && window.logiPage() === 'team' && find(); if (t) t.scrollIntoView({ block: 'start' }); };
  evs.forEach(e => addEventListener(e, stop, true));
  put(); el.tabIndex = -1; el.focus({ preventScroll: true }); setTimeout(put, 300); setTimeout(() => { put(); stop(); }, 1000);
  return true;
}

/* ------------------------------------------------ the bar ------------------------------------------------ */
const list = h('ul', { class: 'fav-list' });
const star = h('button', { class: 'fav-btn fav-star', type: 'button', onclick: () => { const id = 'p:' + shell.current(), on = read().includes(id); toggle(id); toast(on ? 'Taken out of your favourites' : 'Added to your favourites'); if (!bar.isConnected) document.getElementById('menuBtn')?.focus(); } });
const edit = h('button', { class: 'fav-btn fav-edit', type: 'button', 'aria-label': 'Change your favourites', title: 'Change your favourites', 'aria-haspopup': 'dialog', onclick: () => editFavs() }, icon('edit'));
const bar = h('nav', { id: 'favs', class: 'favs', 'aria-label': 'Favourites' }, h('div', { class: 'fav-in' }, list, star, edit));
// The bar's height, for what has to keep clear of it (js/favs.css). The ends of a long list fade while there is more that way.
const measure = () => { if (bar.isConnected) document.documentElement.style.setProperty('--fav-h', bar.offsetHeight + 'px'); };
const ends = () => { const x = Math.abs(list.scrollLeft), room = list.scrollWidth - list.clientWidth; list.classList.toggle('more-start', x > 4); list.classList.toggle('more-end', room - x > 4); };
list.addEventListener('scroll', ends, { passive: true });
// A mouse's wheel turns the row where it holds more than fits (a phone swipes it).
list.addEventListener('wheel', e => { if (e.ctrlKey || e.shiftKey || e.deltaX || list.scrollWidth <= list.clientWidth) return; e.preventDefault(); list.scrollLeft += e.deltaY * (e.deltaMode ? 30 : 1); }, { passive: false });
if (window.ResizeObserver) { const r = new ResizeObserver(() => { measure(); ends(); }); r.observe(bar); r.observe(list); }

const toggle = (id, l = read()) => write(l.includes(id) ? l.filter(x => x !== id) : [...l, id]);
let drawn = '';
function draw() {
  const now = shell.current(), has = read(), shown = has.map(id => [id, what(id)]).filter(x => x[1]);
  // (a list of nothing that is here now still shows the bar, so that it can be changed)
  if (!has.length || !now) { bar.remove(); document.body.classList.remove('has-favs'); return; }
  const sig = JSON.stringify([key(), shown.map(([id, w]) => [id, w.label])]);
  if (sig !== drawn) {
    drawn = sig;
    list.replaceChildren(...shown.map(([id, w]) => h('li', null, h('button', { class: 'fav', type: 'button', 'data-fav': id, title: w.why ? `${w.label}, ${w.why}` : null, onclick: () => open(id) }, pic(w.ico, 'key'), h('span', { class: 'fav-name' }, w.label), w.why && h('span', { class: 'sr-only' }, ', ' + w.why)))));
  }
  for (const b of list.querySelectorAll('.fav')) { if (b.dataset.fav === 'p:' + now) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  const on = has.includes('p:' + now), t = shell.tabs().find(x => x.id === now), say = on ? `Take ${t.label} out of your favourites` : `Add ${t.label} to your favourites`;
  star.classList.toggle('on', on); star.replaceChildren(icon(on ? 'star' : 'star-off')); star.setAttribute('aria-label', say); star.title = say;
  if (!bar.isConnected) { document.getElementById('rolodex').before(bar); document.body.classList.add('has-favs'); }
  measure(); ends();
}

/* ------------------------------------------------ changing them ------------------------------------------------ */
let repaint = () => {};
export function editFavs() {
  const top = h('div'), more = h('div', { class: 'stack' }), about = h('p', { class: 'muted small' }), unfolded = new Set();
  // focus: the button that has the focus once it is all drawn again, as the one pressed has gone.
  const paint = focus => {
    const team = inTeam(), has = read(), named = has.map(id => [id, what(id)]), move = (i, to) => { const l = read(); l.splice(to, 0, ...l.splice(i, 1)); write(l); announce(`${named[i][1] ? named[i][1].label : 'Moved'}, now ${to + 1} of ${l.length}`); };
    const row = ([id, w], i) => {
      const name = w ? w.label : 'Something not here now', btn = (act, label, sign, off, fn) => h('button', { class: 'icon-btn', type: 'button', 'data-at': act + id, 'aria-label': label, title: label, disabled: off, onclick: fn }, sign);
      return h('li', { class: 'fav-row' }, pic(w ? w.ico : 'more', 'key'), h('span', { class: 'grow' }, name, (!w || w.why) && h('span', { class: 'muted small' }, w ? ' ' + w.why : ' (it stays in your list)')),
        btn('up', `Move ${name} up`, icon('up'), !i, () => { move(i, i - 1); paint((i > 1 ? 'up' : 'down') + id); }),
        btn('down', `Move ${name} down`, icon('down'), i === has.length - 1, () => { move(i, i + 1); paint((i < has.length - 2 ? 'down' : 'up') + id); }),
        btn('off', `Remove ${name}`, icon('close'), false, () => { toggle(id); announce(`${name} removed`); const l = read(); paint(l.length ? 'off' + l[Math.min(i, l.length - 1)] : ''); }));
    };
    about.textContent = `What you choose stays in a bar on every page of ${team ? 'your team’s Vdex. Only you see it, on this device. My Vdex has a list of its own.' : 'My Vdex, on this device.'}`;
    top.replaceChildren(has.length ? h('ol', { class: 'fav-rows', 'aria-label': 'Your favourites, in order' }, named.map(row)) : h('p', { class: 'muted fav-none' }, 'None yet. Tap one below to add it.'));
    const chip = id => { const w = what(id), on = has.includes(id); return w && h('button', { class: 'chip fav-add' + (on ? ' on' : ''), type: 'button', 'data-at': id, 'aria-pressed': String(on), onclick: () => { toggle(id); paint(id); } }, pic(on ? 'check' : w.ico), w.label, id === 'p:' + shell.current() ? h('span', { class: 'fav-here' }, '(this page)') : null); };
    const set = (title, ids, fold) => {
      const chips = ids.map(chip).filter(Boolean); if (!chips.length) return null;
      const box = h('div', { class: 'fav-set', role: 'group', 'aria-label': title }, chips);
      if (!fold) return h('div', null, h('h3', null, title), box);
      const n = chips.filter(c => c.classList.contains('on')).length;
      return h('details', { class: 'fav-fold', open: unfolded.has(title), ontoggle: e => { if (e.target.isConnected) unfolded[e.target.open ? 'add' : 'delete'](title); } }, h('summary', { 'data-at': title }, title, h('span', { class: 'muted small' }, n ? ` ${n} chosen` : '')), box);
    };
    more.replaceChildren(...[set('Pages', shell.tabs().map(t => 'p:' + t.id)), set('Start something new', NEW.map(n => 'n:' + n[0])),
      team && set('Sections of the Team page', SECTIONS.map(s => 't:' + s[0]), true), set('Sections of Settings', SETTINGS.map(s => 's:' + s[0]), true)].filter(Boolean));
    if (focus != null) (el.querySelector(`[data-at="${CSS.escape(focus)}"]:not([disabled])`) || el.querySelector('[data-at]:not([disabled])'))?.focus({ preventScroll: true });
  };
  const el = h('div', { class: 'stack fav-sheet' }, about, top, more);
  paint();
  // changed under it, in another window or by a change of team: drawn again, or a press would act on the list as it was
  repaint = () => { if (!el.isConnected) return; const f = document.activeElement; paint(el.contains(f) ? f.dataset.at || '' : null); };
  styled.then(() => sheet('Favourites', el));
}

/* ------------------------------------------------ starting ------------------------------------------------ */
// The styles come first, so the bar is never drawn without them. (Not there: the bar still works, in the app's own.)
const styled = new Promise(res => { const l = h('link', { rel: 'stylesheet', href: new URL('./favs.css', import.meta.url).href }); l.onload = l.onerror = () => res(); document.head.append(l); });
export const ready = styled.then(() => { shell.onShow(() => { draw(); repaint(); }); if (shell.current()) draw(); });
addEventListener('storage', e => { if (e.key === OWN || e.key === TEAM || e.key === null) { delete held[e.key]; draw(); repaint(); } }); // changed in another window
